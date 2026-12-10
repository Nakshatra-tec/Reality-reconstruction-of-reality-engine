from pathlib import Path

from fastapi.testclient import TestClient

from backend.app import main, reconstruction
from backend.app.models import ReconstructionConfig, ReconstructionJob, new_job_stages
from backend.app.reconstruction import JobStore, ReconstructionFailure, process_job, timestamp


def make_job(job_id: str, status: str = "queued") -> ReconstructionJob:
    now = timestamp()
    return ReconstructionJob(
        id=job_id,
        status=status,  # type: ignore[arg-type]
        progress=4,
        current_step="Queued",
        created_at=now,
        updated_at=now,
        image_count=2,
        image_names=["front.jpg", "side.jpg"],
        config=ReconstructionConfig(),
        stages=new_job_stages(),
    )


def test_job_store_persists_progress_and_marks_interrupted_jobs_failed(tmp_path: Path) -> None:
    store = JobStore(tmp_path)
    job = make_job("persistent123", status="processing")
    job.started_at = timestamp()
    store.add(job)
    store.update(job.id, stage_key="feature_extraction", stage_status="processing", stage_progress=35)
    store.update(job.id, peak_memory_bytes=1024, peak_gpu_memory_bytes=2048)
    store.update(job.id, peak_memory_bytes=512, peak_gpu_memory_bytes=1024)

    restored = JobStore(tmp_path).get(job.id)

    assert restored is not None
    assert restored.status == "failed"
    assert restored.error_code == "interrupted"
    assert restored.stages[1].status == "failed"
    assert restored.peak_memory_bytes == 1024
    assert restored.peak_gpu_memory_bytes == 2048


def test_cancel_active_job_marks_it_cancelling(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(main, "store", JobStore(tmp_path))
    job = make_job("cancel123", status="processing")
    main.store.add(job)
    client = TestClient(main.app)

    response = client.post(f"/api/jobs/{job.id}/cancel")

    assert response.status_code == 200
    assert response.json()["status"] == "cancelling"
    assert main.store.is_cancelled(job.id)


def test_job_store_sets_processing_status_and_start_time(tmp_path: Path) -> None:
    store = JobStore(tmp_path)
    job = make_job("processing123")
    store.add(job)

    store.update(job.id, status="processing", current_step="Starting reconstruction")

    updated = store.get(job.id)
    assert updated is not None
    assert updated.status == "processing"
    assert updated.started_at is not None


def test_job_store_persists_failure_status_and_reason(tmp_path: Path) -> None:
    store = JobStore(tmp_path)
    job = make_job("failure123")
    store.add(job)

    store.update(job.id, status="failed", current_step="Reconstruction failed", error="COLMAP crashed.")

    restored = JobStore(tmp_path).get(job.id)
    assert restored is not None
    assert restored.status == "failed"
    assert restored.error == "COLMAP crashed."
    assert restored.completed_at is not None


def test_dense_failure_marks_stage_blocked_and_keeps_complete_console_log(
    tmp_path: Path, monkeypatch
) -> None:
    store = JobStore(tmp_path / "jobs")
    job = make_job("denseblocked123")
    store.add(job)
    job_dir = tmp_path / "workspace" / job.id

    def fail_in_dense(_job, _job_dir, update, *_args, **_kwargs) -> None:
        update(sparse_verified=True, registered_images=2, sparse_point_count=84514)
        update(stage_key="dense_reconstruction", stage_status="processing", stage_progress=99)
        for index in range(510):
            update(log_line=f"COLMAP console line {index}")
        raise ReconstructionFailure("colmap_execution", "PatchMatch failed with 0xC0000409.")

    monkeypatch.setattr(reconstruction, "run_reconstruction", fail_in_dense)

    process_job(job.id, job_dir, store)

    failed = JobStore(tmp_path / "jobs").get(job.id)
    assert failed is not None
    assert failed.status == "failed"
    assert failed.current_step == "Dense reconstruction blocked"
    assert failed.sparse_verified
    assert failed.registered_images == 2
    assert failed.sparse_point_count == 84514
    assert next(stage for stage in failed.stages if stage.key == "dense_reconstruction").status == "blocked"
    assert len(failed.logs) == 500
    full_log = (job_dir / "results" / "colmap-console.log").read_text(encoding="utf-8").splitlines()
    assert len(full_log) == 511
    assert full_log[0] == "COLMAP console line 0"
    assert full_log[-1] == "Dense reconstruction blocked: PatchMatch failed with 0xC0000409."


def test_retry_creates_a_new_job_with_saved_images(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(main, "store", JobStore(tmp_path))
    monkeypatch.setattr(main, "launch_job_worker", lambda job_id, directory: None)
    job = make_job("retry123", status="failed")
    main.store.add(job)
    images = tmp_path / job.id / "images"
    images.mkdir()
    (images / "image_0001.jpg").write_bytes(b"saved image")
    client = TestClient(main.app)

    response = client.post(f"/api/jobs/{job.id}/retry")

    assert response.status_code == 202
    retried = response.json()
    assert retried["id"] != job.id
    assert retried["status"] == "queued"
    assert (tmp_path / retried["id"] / "images" / "image_0001.jpg").read_bytes() == b"saved image"
