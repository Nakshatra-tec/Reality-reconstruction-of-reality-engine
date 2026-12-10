import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.main import app


def test_video_analysis_extracts_frames_and_tracks_motion(tmp_path) -> None:
    video_path = str(tmp_path / "moving-object.avi")
    writer = cv2.VideoWriter(video_path, cv2.VideoWriter_fourcc(*"MJPG"), 10, (100, 100))
    assert writer.isOpened()
    for frame_index in range(12):
        frame = np.zeros((100, 100, 3), dtype=np.uint8)
        left = 10 + frame_index * 3
        cv2.rectangle(frame, (left, 35), (left + 20, 55), (255, 255, 255), -1)
        writer.write(frame)
    writer.release()

    with open(video_path, "rb") as video_file:
        response = TestClient(app).post(
            "/api/analyze-video?frame_stride=2",
            files={"file": ("moving-object.avi", video_file, "video/x-msvideo")},
        )
    assert response.status_code == 200
    analysis = response.json()

    assert analysis["frame_count"] == 12
    assert len(analysis["frames"]) == 6
    assert analysis["width"] == 100
    assert analysis["height"] == 100
    assert analysis["trajectories"]
    assert any(point["speed"] > 0 for point in analysis["trajectories"][0]["points"])


def test_invalid_video_returns_readable_error() -> None:
    response = TestClient(app).post(
        "/api/analyze-video",
        files={"file": ("not-a-video.mp4", b"invalid video", "video/mp4")},
    )

    assert response.status_code == 422
    assert "could not be decoded" in response.json()["detail"]
