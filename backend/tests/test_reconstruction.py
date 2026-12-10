from pathlib import Path

import pytest

from backend.app import reconstruction
from backend.app.models import ReconstructionConfig, ReconstructionJob, new_job_stages
from backend.app.reconstruction import JobStore, ReconstructionFailure, build_pipeline


def test_pipeline_includes_sparse_and_dense_stages(tmp_path: Path) -> None:
    commands = build_pipeline("colmap", tmp_path, ReconstructionConfig(use_gpu=False))

    assert [(stage, name) for stage, name, _ in commands] == [
        ("feature_extraction", "feature_extractor"),
        ("feature_matching", "exhaustive_matcher"),
        ("camera_estimation", "mapper"),
        ("sparse_export", "model_converter"),
        ("image_undistortion", "image_undistorter"),
        ("dense_reconstruction", "patch_match_stereo"),
        ("dense_reconstruction", "stereo_fusion"),
    ]
    assert commands[0][2][-2:] == ["--FeatureExtraction.use_gpu", "0"]
    assert "--FeatureExtraction.max_image_size" in commands[0][2]
    assert "--FeatureMatching.skip_geometric_verification" in commands[1][2]
    assert commands[2][2][1] == "mapper"
    assert Path(commands[-1][2][-1]).name == "dense_point_cloud.ply"


def test_sequential_matching_strategy_is_configurable(tmp_path: Path) -> None:
    config = ReconstructionConfig(matching_strategy="sequential")

    commands = build_pipeline("colmap", tmp_path, config)

    assert commands[1][1] == "sequential_matcher"
    assert "--SequentialMatching.overlap" in commands[1][2]


def test_sparse_results_are_saved_before_dense_stage_failure(tmp_path: Path, monkeypatch) -> None:
    now = reconstruction.timestamp()
    job = ReconstructionJob(
        id="sparsepartial123",
        status="queued",
        progress=4,
        current_step="Queued",
        created_at=now,
        updated_at=now,
        image_count=2,
        image_names=["front.jpg", "side.jpg"],
        config=ReconstructionConfig(),
        stages=new_job_stages(),
    )
    job_dir = tmp_path / "job"
    (job_dir / "images").mkdir(parents=True)
    executable = tmp_path / "colmap.exe"
    executable.write_text("", encoding="utf-8")
    store = JobStore(tmp_path / "jobs")
    store.add(job)

    monkeypatch.setattr(
        reconstruction.subprocess,
        "run",
        lambda *args, **kwargs: reconstruction.subprocess.CompletedProcess(
            args[0], 0, stdout="COLMAP 4.2.1 (with CUDA)", stderr=""
        ),
    )

    def write_text_model(_executable, _model_path, text_path, *_args) -> None:
        text_path.mkdir(parents=True, exist_ok=True)
        (text_path / "images.txt").write_text(
            "# Image list with two lines per image\n"
            "1 1 0 0 0 0 0 0 1 front.jpg\n2406 226 -1 2368 240 -1\n"
            "2 1 0 0 0 0 0 0 1 side.jpg\n2817 154 -1 2331 156 84899\n",
            encoding="utf-8",
        )
        (text_path / "points3D.txt").write_text(
            "# 3D point list\n1 0 0 0 255 255 255 0.5 1 0\n",
            encoding="utf-8",
        )

    def run_command(command, _executable, *_args) -> None:
        if command[1] == "mapper":
            model_path = job_dir / "sparse" / "0"
            model_path.mkdir(parents=True, exist_ok=True)
            (model_path / "images.bin").write_bytes(b"model")
        elif command[1] == "model_converter":
            output_path = Path(command[command.index("--output_path") + 1])
            output_path.write_bytes(
                b"ply\nformat ascii 1.0\nelement vertex 1\n"
                b"property float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n"
            )
        elif command[1] == "patch_match_stereo":
            raise ReconstructionFailure("colmap_execution", "Simulated dense-stage crash.")

    monkeypatch.setattr(reconstruction, "_write_camera_text_model", write_text_model)
    monkeypatch.setattr(reconstruction, "_run_command", run_command)

    with pytest.raises(ReconstructionFailure, match="Simulated dense-stage crash"):
        reconstruction.run_reconstruction(
            job,
            job_dir,
            lambda **changes: store.update(job.id, **changes),
            lambda _process: None,
            lambda: False,
            executable=str(executable),
        )

    partial = store.get(job.id)
    assert partial is not None
    assert partial.registered_images == 2
    assert partial.registered_cameras == 1
    assert partial.sparse_verified
    assert partial.sparse_point_count == 1
    assert partial.reprojection_error_mean == 0.5
    assert (job_dir / "results" / "camera_poses.csv").is_file()
    metadata = (job_dir / "results" / "reconstruction_metadata.json").read_text(encoding="utf-8")
    assert '"status": "sparse_complete"' in metadata
