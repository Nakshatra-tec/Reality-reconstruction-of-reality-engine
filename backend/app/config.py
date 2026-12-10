import os
import shutil
from pathlib import Path


def find_colmap() -> str | None:
    configured = os.environ.get("COLMAP_EXECUTABLE")
    if configured:
        candidate = Path(configured).expanduser()
        if candidate.is_file():
            return str(candidate.resolve())
        return shutil.which(configured)
    return shutil.which("colmap")


DATA_DIR = Path(os.environ.get("RECONSTRUCTION_DATA_DIR", ".reconstruction-data")).resolve()
COLMAP_EXECUTABLE = find_colmap()
MAX_UPLOAD_BYTES = 500 * 1024 * 1024
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".tif", ".tiff"}
