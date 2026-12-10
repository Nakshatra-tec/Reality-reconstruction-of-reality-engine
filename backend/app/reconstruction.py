import logging
import os
import re
import shutil
import sqlite3
import struct
import subprocess
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import psutil

from .config import COLMAP_EXECUTABLE, DATA_DIR
from .models import ReconstructionConfig, ReconstructionJob
from .results import (
    copy_binary_models,
    count_verified_pairs,
    export_camera_poses,
    inspect_ply,
    safe_log_line,
    write_metadata,
)

logger = logging.getLogger(__name__)
LogCallback = Callable[[str], None]


class ReconstructionFailure(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class JobCancelled(RuntimeError):
    pass


def build_pipeline(
    executable: str,
    job_dir: Path,
    config: ReconstructionConfig,
) -> list[tuple[str, str, list[str]]]:
    database = job_dir / "database.db"
    images = job_dir / "images"
    sparse = job_dir / "sparse"
    dense = job_dir / "dense"
    results = job_dir / "results"
    gpu = "1" if config.use_gpu else "0"
    image_size = str(config.max_image_size)
    matcher = (
        "exhaustive_matcher"
        if config.matching_strategy == "exhaustive"
        else "sequential_matcher"
    )
    match_options = [
        executable,
        matcher,
        "--database_path", str(database),
        "--FeatureMatching.use_gpu", gpu,
        "--FeatureMatching.skip_geometric_verification", "0",
    ]
    if config.matching_strategy == "sequential":
        match_options.extend(["--SequentialMatching.overlap", str(config.sequential_overlap)])

    return [
        (
            "feature_extraction",
            "feature_extractor",
            [
                executable, "feature_extractor",
                "--database_path", str(database),
                "--image_path", str(images),
                "--ImageReader.camera_model", config.camera_model,
                "--ImageReader.single_camera", "1" if config.single_camera else "0",
                "--FeatureExtraction.max_image_size", image_size,
                "--FeatureExtraction.use_gpu", gpu,
            ],
        ),
        ("feature_matching", matcher, match_options),
        (
            "camera_estimation",
            "mapper",
            [
                executable, "mapper",
                "--database_path", str(database),
                "--image_path", str(images),
                "--output_path", str(sparse),
            ],
        ),
        (
            "sparse_export",
            "model_converter",
            [
                executable, "model_converter",
                "--input_path", str(sparse / "0"),
                "--output_path", str(results / "sparse_point_cloud.ply"),
                "--output_type", "PLY",
            ],
        ),
        (
            "image_undistortion",
            "image_undistorter",
            [
                executable, "image_undistorter",
                "--image_path", str(images),
                "--input_path", str(sparse / "0"),
                "--output_path", str(dense),
                "--output_type", "COLMAP",
                "--max_image_size", image_size,
            ],
        ),
        (
            "dense_reconstruction",
            "patch_match_stereo",
            [
                executable, "patch_match_stereo",
                "--workspace_path", str(dense),
                "--workspace_format", "COLMAP",
                "--PatchMatchStereo.geom_consistency", "true",
            ],
        ),
        (
            "dense_reconstruction",
            "stereo_fusion",
            [
                executable, "stereo_fusion",
                "--workspace_path", str(dense),
                "--workspace_format", "COLMAP",
                "--input_type", "geometric",
                "--output_path", str(results / "dense_point_cloud.ply"),
            ],
        ),
    ]


def _launcher(command: list[str]) -> list[str]:
    if os.name == "nt" and Path(command[0]).suffix.lower() in {".bat", ".cmd"}:
        return [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/c", "call", *command]
    return command


def _run_command(
    command: list[str],
    executable: str,
    on_log: LogCallback,
    on_progress: Callable[[int], None],
    register_process: Callable[[subprocess.Popen[str] | None], None],
    is_cancelled: Callable[[], bool],
    update_resources: Callable[[int, int | None], None],
) -> None:
    rendered_command = subprocess.list2cmdline(_launcher(command))
    on_log(safe_log_line(f"COMMAND {rendered_command}", DATA_DIR, executable))
    creation_flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    process = subprocess.Popen(
        _launcher(command),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        creationflags=creation_flags,
    )
    register_process(process)
    assert process.stdout is not None
    stop_sampling = threading.Event()
    sampler = threading.Thread(
        target=_sample_resources,
        args=(process.pid, stop_sampling, update_resources),
        daemon=True,
    )
    sampler.start()
    cuda_error = False
    try:
        for line in process.stdout:
            if is_cancelled():
                process.terminate()
                break
            message = safe_log_line(line.rstrip(), DATA_DIR, executable)
            if message:
                on_log(message)
                lowered = message.lower()
                if re.search(r"(cuda|gpu).*(error|failed|unavailable|no device)|(error|failed).*(cuda|gpu)", lowered):
                    cuda_error = True
            match = re.search(r"\b(\d+)\s*/\s*(\d+)\b", line)
            if match and int(match.group(2)) > 0:
                on_progress(min(99, round(int(match.group(1)) * 100 / int(match.group(2)))))
        if is_cancelled() and process.poll() is None:
            process.terminate()
        return_code = process.wait()
    finally:
        stop_sampling.set()
        sampler.join(timeout=2)
        register_process(None)
        process.stdout.close()
    if is_cancelled():
        raise JobCancelled()
    if return_code:
        exit_detail = (
            f"Windows exit code 0x{return_code & 0xFFFFFFFF:08X}"
            if os.name == "nt"
            else f"exit code {return_code}"
        )
        raise ReconstructionFailure(
            "cuda_error" if cuda_error else "colmap_execution",
            (
                "COLMAP reported a GPU/CUDA error. Check the NVIDIA driver and available GPU memory."
                if cuda_error
                else f"COLMAP {command[1]} exited with {exit_detail}. Review the sanitized job log."
            ),
        )


def _sample_resources(
    process_id: int,
    stop: threading.Event,
    update: Callable[[int, int | None], None],
) -> None:
    try:
        process = psutil.Process(process_id)
    except psutil.Error:
        return
    nvidia_smi = shutil.which("nvidia-smi")
    while not stop.wait(1):
        memory_bytes = 0
        try:
            memory_bytes = process.memory_info().rss + sum(child.memory_info().rss for child in process.children(recursive=True))
        except (psutil.Error, OSError):
            pass
        gpu_bytes: int | None = None
        if nvidia_smi:
            try:
                result = subprocess.run(
                    [nvidia_smi, "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                    capture_output=True,
                    text=True,
                    timeout=2,
                    check=False,
                )
                used_mib = [int(value.strip()) for value in result.stdout.splitlines() if value.strip().isdigit()]
                if result.returncode == 0 and used_mib:
                    gpu_bytes = sum(used_mib) * 1024 * 1024
            except (OSError, subprocess.TimeoutExpired, ValueError):
                pass
        if memory_bytes or gpu_bytes is not None:
            update(memory_bytes, gpu_bytes)


def _model_directory(sparse: Path) -> Path:
    models = [
        path for path in sparse.iterdir()
        if path.is_dir() and any((path / name).is_file() for name in ("images.bin", "images.txt"))
    ]
    if not models:
        raise ReconstructionFailure(
            "sparse_reconstruction_failed",
            "COLMAP did not register a camera model. Add more overlapping, textured photographs and retry.",
        )
    return max(models, key=lambda path: int(path.name) if path.name.isdigit() else -1)


def _replace_sparse_model(command: list[str], model_path: Path, default_path: Path) -> list[str]:
    return [part.replace(str(default_path), str(model_path)) for part in command]


def _write_camera_text_model(
    executable: str,
    model_path: Path,
    text_path: Path,
    on_log: LogCallback,
    register_process: Callable[[subprocess.Popen[str] | None], None],
    is_cancelled: Callable[[], bool],
) -> None:
    command = [
        executable, "model_converter",
        "--input_path", str(model_path),
        "--output_path", str(text_path),
        "--output_type", "TXT",
    ]
    text_path.mkdir(parents=True, exist_ok=True)
    _run_command(
        command,
        executable,
        on_log,
        lambda _: None,
        register_process,
        is_cancelled,
        lambda _memory, _gpu: None,
    )


def run_reconstruction(
    job: ReconstructionJob,
    job_dir: Path,
    update_job: Callable[..., None],
    register_process: Callable[[subprocess.Popen[str] | None], None],
    is_cancelled: Callable[[], bool],
    executable: str | None = None,
) -> None:
    colmap = executable or COLMAP_EXECUTABLE
    if not colmap or not Path(colmap).is_file():
        raise ReconstructionFailure("colmap_unavailable", "COLMAP executable is unavailable.")

    try:
        version = subprocess.run(
            _launcher([colmap, "-h"]),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ReconstructionFailure("colmap_unavailable", "Could not start the configured COLMAP executable.") from error
    version_text = f"{version.stdout}\n{version.stderr}"
    if version.returncode != 0:
        raise ReconstructionFailure("colmap_unavailable", "The configured COLMAP executable failed its health check.")
    if "with CUDA" not in version_text or "without CUDA" in version_text:
        raise ReconstructionFailure(
            "cuda_unavailable",
            "Dense reconstruction requires a COLMAP build with CUDA support. Install the CUDA-enabled build and retry.",
        )
    if not job_dir.joinpath("images").is_dir():
        raise ReconstructionFailure("invalid_input", "Uploaded images were not found for this reconstruction.")

    sparse = job_dir / "sparse"
    dense = job_dir / "dense"
    results = job_dir / "results"
    sparse.mkdir(exist_ok=True)
    results.mkdir(exist_ok=True)
    commands = build_pipeline(colmap, job_dir, job.config)

    def log(message: str) -> None:
        update_job(log_line=message)

    def progress(key: str, value: int) -> None:
        update_job(stage_key=key, stage_progress=value)

    model_path: Path | None = None
    sparse_info: dict[str, object] = {}
    registered_images = 0
    registered_cameras = 0
    mean_error: float | None = None
    for key, _, command in commands:
        if is_cancelled():
            raise JobCancelled()
        if key in {"sparse_export", "image_undistortion"}:
            model_path = _model_directory(sparse)
            command = _replace_sparse_model(command, model_path, sparse / "0")

        update_job(stage_key=key, stage_status="processing")
        _run_command(
            command,
            colmap,
            log,
            lambda value, stage_key=key: progress(stage_key, value),
            register_process,
            is_cancelled,
            lambda memory, gpu: update_job(
                peak_memory_bytes=memory,
                peak_gpu_memory_bytes=gpu,
            ),
        )
        if key == "camera_estimation":
            model_path = _model_directory(sparse)
            update_job(stage_key=key, stage_progress=100, registered_cameras=0)
        elif key == "sparse_export":
            if model_path is None:
                model_path = _model_directory(sparse)
            text_model = results / "model_text"
            _write_camera_text_model(colmap, model_path, text_model, log, register_process, is_cancelled)
            copy_binary_models(model_path, results / "model_binary")
            try:
                sparse_info = inspect_ply(results / "sparse_point_cloud.ply")
                registered_images, registered_cameras, mean_error = export_camera_poses(
                    text_model,
                    results / "camera_poses.csv",
                )
            except (OSError, ValueError, struct.error) as error:
                raise ReconstructionFailure(
                    "invalid_output",
                    f"COLMAP produced an invalid sparse model export: {error}",
                ) from error
            try:
                pair_count = count_verified_pairs(job_dir / "database.db")
            except sqlite3.Error:
                pair_count = 0
            update_job(
                registered_images=registered_images,
                registered_cameras=registered_cameras,
                verified_pair_count=pair_count,
                reprojection_error_mean=mean_error,
                sparse_point_count=sparse_info["point_count"],
                reconstruction_dimensions=sparse_info["dimensions"],
                sparse_verified=True,
                stage_key=key,
                stage_progress=100,
            )
            write_metadata(
                results / "reconstruction_metadata.json",
                {
                    "job_id": job.id,
                    "colmap_version": next(
                        (line.strip() for line in version_text.splitlines() if "COLMAP " in line),
                        "COLMAP",
                    ),
                    "status": "sparse_complete",
                    "input_image_count": job.image_count,
                    "registered_image_count": registered_images,
                    "registered_camera_count": registered_cameras,
                    "verified_image_pair_count": pair_count,
                    "mean_reprojection_error_pixels": mean_error,
                    "elapsed_seconds": _elapsed_seconds(job),
                    "peak_process_memory_bytes": job.peak_memory_bytes,
                    "peak_system_gpu_memory_bytes": job.peak_gpu_memory_bytes,
                    "config": job.config.model_dump(),
                    "sparse_verified": True,
                    "sparse_point_cloud": {"path": "sparse_point_cloud.ply", **sparse_info},
                    "dense_point_cloud": None,
                },
            )
        elif key == "dense_reconstruction" and Path(command[1]) == Path("patch_match_stereo"):
            update_job(stage_key=key, stage_progress=70)
            continue
        elif key == "dense_reconstruction" and Path(command[1]) == Path("stereo_fusion"):
            update_job(stage_key=key, stage_progress=100)
        else:
            update_job(stage_key=key, stage_progress=100)
        update_job(stage_key=key, stage_status="completed")

    if model_path is None:
        model_path = _model_directory(sparse)
    dense_path = results / "dense_point_cloud.ply"
    try:
        dense_info = inspect_ply(dense_path)
    except (OSError, ValueError, struct.error) as error:
        raise ReconstructionFailure("invalid_output", f"COLMAP produced an invalid point-cloud export: {error}") from error

    warnings: list[str] = []
    if registered_images < max(2, round(job.image_count * 0.8)):
        warnings.append(f"Only {registered_images} of {job.image_count} input images were registered.")
    if mean_error is not None and mean_error > 1.0:
        warnings.append(f"Mean reprojection error is {mean_error:.3f} pixels, above the 1.0-pixel target.")

    try:
        verified_pairs = count_verified_pairs(job_dir / "database.db")
    except sqlite3.Error:
        verified_pairs = 0
    update_job(stage_key="final_output", stage_status="processing")
    elapsed_seconds = _elapsed_seconds(job)
    metadata = {
        "job_id": job.id,
        "colmap_version": next((line.strip() for line in version_text.splitlines() if "COLMAP " in line), "COLMAP"),
        "status": "completed",
        "input_image_count": job.image_count,
        "registered_image_count": registered_images,
        "registered_camera_count": registered_cameras,
        "verified_image_pair_count": verified_pairs,
        "mean_reprojection_error_pixels": mean_error,
        "elapsed_seconds": elapsed_seconds,
        "peak_process_memory_bytes": job.peak_memory_bytes,
        "peak_system_gpu_memory_bytes": job.peak_gpu_memory_bytes,
        "config": job.config.model_dump(),
        "sparse_verified": True,
        "sparse_point_cloud": {"path": "sparse_point_cloud.ply", **sparse_info},
        "dense_point_cloud": {"path": "dense_point_cloud.ply", **dense_info},
        "warnings": warnings,
    }
    write_metadata(results / "reconstruction_metadata.json", metadata)
    update_job(
        registered_cameras=registered_cameras,
        registered_images=registered_images,
        verified_pair_count=verified_pairs,
        reprojection_error_mean=mean_error,
        sparse_point_count=sparse_info["point_count"],
        dense_point_count=dense_info["point_count"],
        reconstruction_dimensions=dense_info["dimensions"],
        warnings=warnings,
        stage_key="final_output",
        stage_progress=100,
        stage_status="completed",
        status="completed",
        current_step="Reconstruction complete",
        error=None,
        error_code=None,
    )


def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def _elapsed_seconds(job: ReconstructionJob, now: datetime | None = None) -> float:
    if not job.started_at:
        return job.elapsed_seconds
    started = datetime.fromisoformat(job.started_at)
    stopped = datetime.fromisoformat(job.completed_at) if job.completed_at else (now or datetime.now(timezone.utc))
    return max(0.0, (stopped - started).total_seconds())


class JobStore:
    def __init__(self, data_dir: Path = DATA_DIR) -> None:
        self.data_dir = data_dir
        self._jobs: dict[str, ReconstructionJob] = {}
        self._processes: dict[str, subprocess.Popen[str] | None] = {}
        self._cancel_events: dict[str, threading.Event] = {}
        self._lock = threading.RLock()
        self._load()

    def _job_path(self, job_id: str) -> Path:
        return self.data_dir / job_id / "job.json"

    def _save(self, job: ReconstructionJob) -> None:
        path = self._job_path(job.id)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".json.tmp")
        temporary.write_text(job.model_dump_json(indent=2), encoding="utf-8")
        temporary.replace(path)

    def _load(self) -> None:
        if not self.data_dir.is_dir():
            return
        for path in self.data_dir.glob("*/job.json"):
            try:
                job = ReconstructionJob.model_validate_json(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                logger.warning("Skipping unreadable reconstruction job metadata at %s", path)
                continue
            if job.status in {"queued", "processing", "cancelling"}:
                interrupted = job.error is None
                job.status = "failed"
                if interrupted:
                    job.current_step = "Processing stopped when the API restarted"
                    job.error_code = "interrupted"
                    job.error = "The API stopped while this job was running. Retry the reconstruction."
                job.completed_at = job.completed_at or timestamp()
                job.elapsed_seconds = _elapsed_seconds(job)
                for stage in job.stages:
                    if stage.status == "processing":
                        stage.status = "failed"
                self._save(job)
            self._jobs[job.id] = job
            self._cancel_events[job.id] = threading.Event()

    def add(self, job: ReconstructionJob) -> None:
        with self._lock:
            self._jobs[job.id] = job
            self._cancel_events[job.id] = threading.Event()
            self._save(job)

    def get(self, job_id: str) -> ReconstructionJob | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job:
                job.elapsed_seconds = _elapsed_seconds(job)
            return job

    def all(self) -> list[ReconstructionJob]:
        with self._lock:
            for job in self._jobs.values():
                job.elapsed_seconds = _elapsed_seconds(job)
            return sorted(self._jobs.values(), key=lambda job: job.created_at, reverse=True)

    def update(self, job_id: str, **changes: object) -> None:
        with self._lock:
            job = self._jobs[job_id]
            log_line = changes.pop("log_line", None)
            if log_line is not None:
                job.logs.append(str(log_line))
                del job.logs[:-500]
            stage_key = changes.pop("stage_key", None)
            stage_progress = changes.pop("stage_progress", None)
            stage_status = changes.pop("stage_status", None)
            if stage_key is not None:
                stage = next((item for item in job.stages if item.key == stage_key), None)
                if stage:
                    if stage_status == "processing" and stage.status != "processing":
                        stage.started_at = timestamp()
                    if stage_progress is not None:
                        stage.progress = max(0, min(100, int(stage_progress)))
                    if stage_status is not None:
                        stage.status = stage_status  # type: ignore[assignment]
                    if stage.status in {"completed", "failed", "blocked", "cancelled"}:
                        stage.progress = 100 if stage.status == "completed" else stage.progress
                        stage.completed_at = timestamp()
                        if stage.started_at:
                            stage.elapsed_seconds = max(
                                0.0,
                                (datetime.fromisoformat(stage.completed_at) - datetime.fromisoformat(stage.started_at)).total_seconds(),
                            )
            for key, value in changes.items():
                if key == "status":
                    if value in {"completed", "failed", "cancelled"}:
                        job.completed_at = timestamp()
                        if job.started_at:
                            job.elapsed_seconds = _elapsed_seconds(job, datetime.fromisoformat(job.completed_at))
                    elif value == "processing" and job.started_at is None:
                        job.started_at = timestamp()
                    job.status = value  # type: ignore[assignment]
                elif key == "progress":
                    job.progress = max(0, min(100, int(value)))
                elif key == "peak_memory_bytes":
                    job.peak_memory_bytes = max(job.peak_memory_bytes, int(value))
                elif key == "peak_gpu_memory_bytes" and value is not None:
                    job.peak_gpu_memory_bytes = max(job.peak_gpu_memory_bytes or 0, int(value))
                else:
                    setattr(job, key, value)
            job.progress = round(
                sum(stage.weight * stage.progress / 100 for stage in job.stages)
            )
            if job.status == "completed":
                job.progress = 100
            job.updated_at = timestamp()
            self._save(job)

    def register_process(self, job_id: str, process: subprocess.Popen[str] | None) -> None:
        with self._lock:
            self._processes[job_id] = process

    def is_cancelled(self, job_id: str) -> bool:
        with self._lock:
            return self._cancel_events[job_id].is_set()

    def cancel(self, job_id: str) -> None:
        with self._lock:
            event = self._cancel_events[job_id]
            event.set()
            process = self._processes.get(job_id)
            self.update(job_id, status="cancelling", current_step="Stopping the active COLMAP process")
        if process and process.poll() is None:
            try:
                parent = psutil.Process(process.pid)
                for child in parent.children(recursive=True):
                    child.terminate()
            except psutil.Error:
                pass
            process.terminate()


def process_job(job_id: str, job_dir: Path, store: JobStore) -> None:
    store.update(job_id, status="processing", current_step="Starting reconstruction")
    job = store.get(job_id)
    if job is None:
        logger.error("Queued reconstruction job %s was not found", job_id)
        return
    log_path = job_dir / "results" / "colmap-console.log"

    def update(**changes: object) -> None:
        message = changes.get("log_line")
        if message is not None:
            log_path.parent.mkdir(parents=True, exist_ok=True)
            with log_path.open("a", encoding="utf-8") as output:
                output.write(f"{message}\n")
        store.update(job_id, **changes)

    try:
        run_reconstruction(
            job,
            job_dir,
            update,
            lambda process: store.register_process(job_id, process),
            lambda: store.is_cancelled(job_id),
        )
    except JobCancelled:
        active_stage = next((stage for stage in job.stages if stage.status == "processing"), None)
        if active_stage:
            store.update(job_id, stage_key=active_stage.key, stage_status="cancelled")
        store.update(
            job_id,
            status="cancelled",
            current_step="Reconstruction cancelled",
            error="The reconstruction was cancelled.",
            error_code="cancelled",
        )
    except ReconstructionFailure as error:
        logger.warning("Reconstruction job %s failed: %s", job_id, error)
        active_stage = next((stage for stage in job.stages if stage.status == "processing"), None)
        current_step = "Reconstruction failed"
        if active_stage:
            stage_status = "blocked" if active_stage.key == "dense_reconstruction" else "failed"
            current_step = "Dense reconstruction blocked" if stage_status == "blocked" else current_step
            store.update(job_id, stage_key=active_stage.key, stage_status=stage_status)
        update(
            status="failed",
            current_step=current_step,
            error=str(error),
            error_code=error.code,
            log_line=f"{current_step}: {error}",
        )
    except Exception:
        logger.exception("Reconstruction job %s failed unexpectedly", job_id)
        active_stage = next((stage for stage in job.stages if stage.status == "processing"), None)
        current_step = "Reconstruction failed"
        if active_stage:
            stage_status = "blocked" if active_stage.key == "dense_reconstruction" else "failed"
            current_step = "Dense reconstruction blocked" if stage_status == "blocked" else current_step
            store.update(job_id, stage_key=active_stage.key, stage_status=stage_status)
        update(
            status="failed",
            current_step=current_step,
            error="An unexpected processing error occurred. Review the sanitized job log and retry.",
            error_code="processing_failed",
            log_line=f"{current_step}: An unexpected processing error occurred.",
        )
