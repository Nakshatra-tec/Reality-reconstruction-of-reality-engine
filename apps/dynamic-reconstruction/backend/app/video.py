from __future__ import annotations

import os
import tempfile
from typing import Any

import cv2

from app.tracking import CentroidTracker


MAX_UPLOAD_BYTES = 200 * 1024 * 1024
MAX_VIDEO_FRAMES = 30000
MIN_CONTOUR_AREA = 80


class InvalidVideoError(ValueError):
    pass


class UploadTooLargeError(ValueError):
    pass


def _detect_motion(mask: Any, width: int, height: int) -> list[dict[str, float | int]]:
    closing_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (19, 5))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, closing_kernel)
    cleaned = cv2.morphologyEx(closed, cv2.MORPH_OPEN, kernel)
    contours, _ = cv2.findContours(cleaned, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    detections = []
    for contour in contours:
        area = cv2.contourArea(contour)
        if area < MIN_CONTOUR_AREA or area > width * height * 0.3:
            continue
        x, y, box_width, box_height = cv2.boundingRect(contour)
        moments = cv2.moments(contour)
        if moments["m00"] == 0:
            continue
        detections.append({
            "x": moments["m10"] / moments["m00"],
            "y": moments["m01"] / moments["m00"],
            "bbox_x": x,
            "bbox_y": y,
            "bbox_width": box_width,
            "bbox_height": box_height,
        })
    return detections


def analyze_video(path: str, frame_stride: int = 3) -> dict[str, Any]:
    capture = cv2.VideoCapture(path)
    if not capture.isOpened():
        capture.release()
        raise InvalidVideoError("The uploaded file could not be decoded as a video.")

    fps = float(capture.get(cv2.CAP_PROP_FPS))
    fps = fps if fps > 0 else 30.0
    tracker = CentroidTracker()
    subtractor = cv2.createBackgroundSubtractorMOG2(
        history=300,
        varThreshold=24,
        detectShadows=False,
    )
    frames: list[dict[str, Any]] = []
    frame_count = 0
    width = 0
    height = 0

    try:
        while frame_count < MAX_VIDEO_FRAMES:
            success, frame = capture.read()
            if not success:
                break
            height, width = frame.shape[:2]
            is_sample = frame_count % frame_stride == 0
            if frame_count == 0:
                subtractor.apply(frame, learningRate=1.0)
                detections: list[dict[str, float | int]] = []
            else:
                foreground = subtractor.apply(frame)
                detections = _detect_motion(foreground, width, height)

            tracked = tracker.update(
                detections,
                frame_count,
                frame_count / fps,
                is_sample,
            )
            if is_sample:
                objects = [
                    {
                        "track_id": int(detection["track_id"]),
                        "x": round(float(detection["x"]), 2),
                        "y": round(float(detection["y"]), 2),
                        "bbox": [
                            int(detection["bbox_x"]),
                            int(detection["bbox_y"]),
                            int(detection["bbox_width"]),
                            int(detection["bbox_height"]),
                        ],
                    }
                    for detection in tracked
                ]
                frames.append({
                    "frame_index": frame_count,
                    "time": round(frame_count / fps, 4),
                    "objects": objects,
                })
            frame_count += 1
        if frame_count == MAX_VIDEO_FRAMES:
            has_more_frames, _ = capture.read()
            if has_more_frames:
                raise InvalidVideoError(
                    f"Videos may not exceed {MAX_VIDEO_FRAMES} frames."
                )
    finally:
        capture.release()

    if frame_count == 0:
        raise InvalidVideoError("The uploaded file contains no readable video frames.")

    trajectories = [
        {"track_id": track.track_id, "points": track.points}
        for track in [*tracker.completed_tracks, *tracker.tracks.values()]
        if track.points
    ]
    trajectories.sort(key=lambda trajectory: trajectory["track_id"])
    return {
        "width": width,
        "height": height,
        "fps": round(fps, 3),
        "frame_count": frame_count,
        "duration": round(frame_count / fps, 4),
        "sample_stride": frame_stride,
        "frames": frames,
        "trajectories": trajectories,
    }


async def store_upload(upload: Any) -> str:
    requested_suffix = os.path.splitext(upload.filename or "")[1].lower()
    safe_suffixes = {".mp4", ".mov", ".webm", ".avi", ".mkv"}
    suffix = requested_suffix if requested_suffix in safe_suffixes else ".mp4"
    file_descriptor, path = tempfile.mkstemp(suffix=suffix)
    size = 0
    try:
        with os.fdopen(file_descriptor, "wb") as target:
            while chunk := await upload.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise UploadTooLargeError("Video uploads are limited to 200 MB.")
                target.write(chunk)
    except Exception:
        os.unlink(path)
        raise
    return path
