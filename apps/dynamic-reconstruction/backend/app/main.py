from __future__ import annotations

import os
import tempfile
from typing import Any

from fastapi import FastAPI, File, HTTPException, Query, UploadFile

from app.video import UploadTooLargeError, analyze_video, store_upload

app = FastAPI(title="Dynamic Reconstruction API", version="1.0.0")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/analyze-video")
async def analyze(
    file: UploadFile = File(...),
    frame_stride: int = Query(default=3, ge=1, le=30),
) -> dict[str, Any]:
    path: str | None = None
    try:
        path = await store_upload(file)
        return analyze_video(path, frame_stride=frame_stride)
    except UploadTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        await file.close()
        if path and os.path.exists(path):
            os.unlink(path)
