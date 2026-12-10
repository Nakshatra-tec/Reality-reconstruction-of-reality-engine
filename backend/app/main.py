import json
import logging
import shutil
import threading
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError

from .config import ALLOWED_IMAGE_EXTENSIONS, COLMAP_EXECUTABLE, DATA_DIR, MAX_UPLOAD_BYTES
from .models import JobStage, ReconstructionConfig, ReconstructionJob, ResultFile, new_job_stages
from .reconstruction import JobStore, process_job, timestamp
from .results import inspect_ply

logging.basicConfig(level=logging.INFO)
app = FastAPI(title="Static 3D Reconstruction", version="0.2.0")
store = JobStore(DATA_DIR)
EXPECTED_IMAGE_FORMATS = {
    ".jpg": {"JPEG"},
    ".jpeg": {"JPEG"},
    ".png": {"PNG"},
    ".tif": {"TIFF"},
    ".tiff": {"TIFF"},
}


def job_directory(job_id: str) -> Path:
    if not job_id.isalnum():
        raise HTTPException(status_code=404, detail="Reconstruction job not found.")
    directory = (store.data_dir / job_id).resolve()
    if not directory.is_relative_to(store.data_dir.resolve()):
        raise HTTPException(status_code=404, detail="Reconstruction job not found.")
    return directory


def get_job(job_id: str) -> ReconstructionJob:
    job = store.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Reconstruction job not found.")
    return job


def launch_job_worker(job_id: str, directory: Path) -> None:
    threading.Thread(target=process_job, args=(job_id, directory, store), daemon=True).start()


def _read_reconstruction_metadata(results_dir: Path) -> dict[str, object]:
    path = results_dir / "reconstruction_metadata.json"
    if not path.is_file():
        return {}
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _create_job_record(
    job_id: str,
    image_count: int,
    image_names: list[str],
    config: ReconstructionConfig,
) -> ReconstructionJob:
    now = timestamp()
    stages = new_job_stages()
    upload_stage = next(stage for stage in stages if stage.key == "upload")
    upload_stage.status = "completed"
    upload_stage.progress = 100
    upload_stage.started_at = now
    upload_stage.completed_at = now
    job = ReconstructionJob(
        id=job_id,
        status="queued",
        progress=4,
        current_step="Queued",
        created_at=now,
        updated_at=now,
        image_count=image_count,
        image_names=image_names,
        config=config,
        stages=stages,
    )
    store.add(job)
    return job


async def _save_uploads(files: list[UploadFile], images_dir: Path) -> tuple[list[str], int]:
    names: list[str] = []
    total_bytes = 0
    for index, upload in enumerate(files, start=1):
        original_name = Path(upload.filename or "").name
        suffix = Path(original_name).suffix.lower()
        if suffix not in ALLOWED_IMAGE_EXTENSIONS:
            raise HTTPException(status_code=400, detail=f"Unsupported image type: {suffix or '(no extension)'}")
        destination = images_dir / f"image_{index:04d}{suffix}"
        with destination.open("wb") as target:
            while chunk := await upload.read(1024 * 1024):
                total_bytes += len(chunk)
                if total_bytes > MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="The combined upload exceeds the 500 MB limit.")
                target.write(chunk)
        try:
            with Image.open(destination) as image:
                if image.format not in EXPECTED_IMAGE_FORMATS[suffix]:
                    raise HTTPException(status_code=400, detail=f"The uploaded file {original_name} does not match its extension.")
                image.verify()
        except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError) as error:
            raise HTTPException(status_code=400, detail=f"The uploaded file {original_name} is not a valid image.") from error
        names.append(original_name)
        await upload.close()
    return names, total_bytes


@app.get("/api/health")
def health() -> dict[str, object]:
    return {
        "status": "ok",
        "colmap_available": COLMAP_EXECUTABLE is not None and Path(COLMAP_EXECUTABLE).is_file(),
        "colmap_executable": COLMAP_EXECUTABLE,
        "active_jobs": sum(job.status in {"queued", "processing", "cancelling"} for job in store.all()),
    }


@app.get("/api/jobs", response_model=list[ReconstructionJob])
def list_jobs() -> list[ReconstructionJob]:
    return store.all()


@app.post("/api/jobs", response_model=ReconstructionJob, status_code=202)
async def create_job(
    files: list[UploadFile] = File(...),
    config: str = Form("{}"),
) -> ReconstructionJob:
    if not COLMAP_EXECUTABLE or not Path(COLMAP_EXECUTABLE).is_file():
        raise HTTPException(
            status_code=503,
            detail="COLMAP is unavailable. Check COLMAP_EXECUTABLE and restart the API.",
        )
    if len(files) < 2:
        raise HTTPException(status_code=400, detail="Upload at least two images to reconstruct a scene.")
    try:
        reconstruction_config = ReconstructionConfig.model_validate_json(config)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=f"Invalid reconstruction configuration: {error}") from error

    job_id = uuid4().hex
    directory = job_directory(job_id)
    images_dir = directory / "images"
    images_dir.mkdir(parents=True)
    try:
        image_names, _ = await _save_uploads(files, images_dir)
    except Exception:
        shutil.rmtree(directory, ignore_errors=True)
        raise
    job = _create_job_record(job_id, len(image_names), image_names, reconstruction_config)
    try:
        launch_job_worker(job_id, directory)
    except Exception:
        store.update(
            job_id,
            status="failed",
            current_step="Could not start reconstruction",
            error="The reconstruction worker could not be started.",
            error_code="worker_start_failed",
        )
        raise HTTPException(status_code=503, detail="The reconstruction worker could not be started.")
    return job


@app.get("/api/jobs/{job_id}", response_model=ReconstructionJob)
def job_status(job_id: str) -> ReconstructionJob:
    return get_job(job_id)


@app.post("/api/jobs/{job_id}/cancel", response_model=ReconstructionJob)
def cancel_job(job_id: str) -> ReconstructionJob:
    job = get_job(job_id)
    if job.status not in {"queued", "processing", "cancelling"}:
        raise HTTPException(status_code=409, detail="Only queued or processing jobs can be cancelled.")
    if job.status != "cancelling":
        store.cancel(job_id)
    updated = store.get(job_id)
    assert updated is not None
    return updated


@app.post("/api/jobs/{job_id}/retry", response_model=ReconstructionJob, status_code=202)
def retry_job(job_id: str) -> ReconstructionJob:
    source = get_job(job_id)
    if source.status not in {"failed", "cancelled"}:
        raise HTTPException(status_code=409, detail="Only failed or cancelled jobs can be retried.")
    source_dir = job_directory(job_id) / "images"
    if not source_dir.is_dir() or not any(source_dir.iterdir()):
        raise HTTPException(status_code=409, detail="The original job images are unavailable; upload them again.")
    new_id = uuid4().hex
    directory = job_directory(new_id)
    shutil.copytree(source_dir, directory / "images")
    job = _create_job_record(new_id, source.image_count, source.image_names, source.config)
    launch_job_worker(new_id, directory)
    return job


@app.get("/api/jobs/{job_id}/files", response_model=list[ResultFile])
def list_result_files(job_id: str) -> list[ResultFile]:
    get_job(job_id)
    results_dir = job_directory(job_id) / "results"
    if not results_dir.is_dir():
        return []
    metadata = _read_reconstruction_metadata(results_dir)
    cloud_metadata = {
        "sparse_point_cloud.ply": metadata.get("sparse_point_cloud"),
        "dense_point_cloud.ply": metadata.get("dense_point_cloud"),
    }
    files: list[ResultFile] = []
    for path in sorted(results_dir.rglob("*")):
        if not path.is_file() or path.name.endswith(".tmp"):
            continue
        relative = path.relative_to(results_dir).as_posix()
        suffix = path.suffix.lower()
        info: dict[str, object] = {}
        if path.name in cloud_metadata and isinstance(cloud_metadata[path.name], dict):
            info = cloud_metadata[path.name]
        elif suffix == ".ply":
            try:
                info = inspect_ply(path)
            except (OSError, ValueError):
                continue
        kind = (
            "sparse" if path.name == "sparse_point_cloud.ply"
            else "dense" if path.name == "dense_point_cloud.ply"
            else "metadata" if suffix in {".json", ".csv"}
            else "model" if path.is_relative_to(results_dir / "model_binary") or path.is_relative_to(results_dir / "model_text")
            else "other"
        )
        files.append(
            ResultFile(
                name=path.name,
                path=relative,
                size_bytes=path.stat().st_size,
                download_url=f"/api/jobs/{job_id}/files/{relative}",
                kind=kind,
                format=suffix.removeprefix(".").upper() or "UNKNOWN",
                point_count=info.get("point_count"),
                dimensions=info.get("dimensions"),
            )
        )
    return files


@app.get("/api/jobs/{job_id}/files/{file_path:path}")
def download_result_file(job_id: str, file_path: str) -> FileResponse:
    get_job(job_id)
    results_dir = (job_directory(job_id) / "results").resolve()
    requested = (results_dir / file_path).resolve()
    if not requested.is_relative_to(results_dir) or not requested.is_file():
        raise HTTPException(status_code=404, detail="Result file not found.")
    return FileResponse(requested, filename=requested.name)
