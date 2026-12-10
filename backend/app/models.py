from typing import Literal

from pydantic import BaseModel, Field

StageState = Literal["pending", "processing", "completed", "failed", "blocked", "cancelled"]
JobState = Literal["queued", "processing", "cancelling", "completed", "failed", "cancelled"]

class ReconstructionConfig(BaseModel):
    camera_model: Literal["SIMPLE_RADIAL", "RADIAL", "OPENCV"] = "SIMPLE_RADIAL"
    matching_strategy: Literal["exhaustive", "sequential"] = "exhaustive"
    max_image_size: int = Field(default=3200, ge=640, le=12000)
    use_gpu: bool = True
    single_camera: bool = True
    sequential_overlap: int = Field(default=10, ge=2, le=100)


class JobStage(BaseModel):
    key: str
    label: str
    weight: int
    status: StageState = "pending"
    progress: int = Field(default=0, ge=0, le=100)
    started_at: str | None = None
    completed_at: str | None = None
    elapsed_seconds: float = 0


def new_job_stages() -> list[JobStage]:
    definitions = [
        ("upload", "Image upload", 4),
        ("feature_extraction", "Feature extraction", 14),
        ("feature_matching", "Feature matching and geometric verification", 18),
        ("camera_estimation", "Camera estimation and bundle adjustment", 22),
        ("sparse_export", "Sparse model and point cloud export", 8),
        ("image_undistortion", "Image undistortion", 8),
        ("dense_reconstruction", "Dense stereo and fusion", 22),
        ("final_output", "Final output generation", 4),
    ]
    return [JobStage(key=key, label=label, weight=weight) for key, label, weight in definitions]


class ReconstructionJob(BaseModel):
    id: str
    status: JobState
    progress: int = Field(ge=0, le=100)
    current_step: str
    created_at: str
    updated_at: str
    started_at: str | None = None
    completed_at: str | None = None
    elapsed_seconds: float = 0
    peak_memory_bytes: int = 0
    peak_gpu_memory_bytes: int | None = None
    image_count: int
    image_names: list[str] = Field(default_factory=list)
    config: ReconstructionConfig
    stages: list[JobStage] = Field(default_factory=new_job_stages)
    logs: list[str] = Field(default_factory=list)
    error: str | None = None
    error_code: str | None = None
    warnings: list[str] = Field(default_factory=list)
    sparse_verified: bool = False
    verified_pair_count: int = 0
    registered_images: int = 0
    registered_cameras: int = 0
    sparse_point_count: int = 0
    dense_point_count: int = 0
    reprojection_error_mean: float | None = None
    reconstruction_dimensions: dict[str, float] | None = None


class ResultFile(BaseModel):
    name: str
    path: str
    size_bytes: int
    download_url: str
    kind: Literal["sparse", "dense", "model", "metadata", "other"] = "other"
    format: str
    point_count: int | None = None
    dimensions: dict[str, float] | None = None
