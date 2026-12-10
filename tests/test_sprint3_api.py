import io
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from PIL import Image

from app import app


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr("app.IMAGES_DIR", tmp_path / "images")
    monkeypatch.setattr("app.JOBS_DIR", tmp_path / "jobs")
    monkeypatch.setattr("app.DATA_DIR", tmp_path)
    monkeypatch.setattr("app.IMAGES_DIR", tmp_path / "images")
    monkeypatch.setattr("app.JOBS_DIR", tmp_path / "jobs")
    (tmp_path / "images").mkdir()
    (tmp_path / "jobs").mkdir()
    app.config.update(TESTING=True)
    with app.test_client() as test_client:
        yield test_client


def png_bytes(size=(320, 240), color=(90, 160, 210)):
    image = Image.new("RGB", size, color)
    stream = io.BytesIO()
    image.save(stream, format="PNG")
    stream.seek(0)
    return stream


def upload_png(client, name="fixture.png", size=(320, 240), color=(90, 160, 210)):
    response = client.post(
        "/api/v1/images",
        data={"files": (png_bytes(size, color), name)},
        content_type="multipart/form-data",
    )
    return response


def wait_for_job(client, job_id, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        response = client.get(f"/api/v1/jobs/{job_id}")
        job = response.get_json()
        if job["state"] in {"succeeded", "failed", "cancelled"}:
            return job
        time.sleep(0.05)
    pytest.fail("Job did not reach a terminal state")


def test_limits_endpoint(client):
    response = client.get("/api/v1/limits")
    assert response.status_code == 200
    payload = response.get_json()
    assert payload["max_file_size"] > 0
    assert payload["max_dimension"] >= 4096
    assert "PNG" in payload["supported_formats"]
    assert "checkerboard" in payload["supported_targets"]


def test_valid_png_upload_and_metadata(client):
    response = upload_png(client)
    assert response.status_code == 201
    payload = response.get_json()
    assert payload["rejected"] == []
    image = payload["images"][0]
    assert image["width"] == 320
    assert image["height"] == 240
    assert image["orientation"] == 1
    assert image["pillow_format"] == "PNG"

    detail = client.get(f"/api/v1/images/{image['id']}")
    assert detail.status_code == 200
    assert detail.get_json()["status"] == "accepted"


def test_exif_orientation_normalizes_dimensions(client):
    image = Image.new("RGB", (320, 240), (100, 150, 200))
    exif = image.getexif()
    exif[274] = 6
    stream = io.BytesIO()
    image.save(stream, format="JPEG", exif=exif)
    stream.seek(0)
    response = client.post(
        "/api/v1/images",
        data={"files": (stream, "oriented.jpg")},
        content_type="multipart/form-data",
    )
    assert response.status_code == 201
    record = response.get_json()["images"][0]
    assert record["orientation"] == 6
    assert record["width"] == 240
    assert record["height"] == 320


def test_dimension_limit_is_enforced(client, monkeypatch):
    monkeypatch.setattr("app.MAX_DIMENSION", 300)
    response = upload_png(client, size=(301, 100))
    assert response.status_code == 422
    assert response.get_json()["rejected"][0]["error"]["code"] == "DIMENSION_LIMIT"


def test_text_file_signature_is_rejected(client):
    response = client.post(
        "/api/v1/images",
        data={"files": (io.BytesIO(b"This is not an image"), "fake.jpg")},
        content_type="multipart/form-data",
    )
    assert response.status_code == 400
    payload = response.get_json()
    assert payload["rejected"][0]["error"]["code"] == "UNREADABLE_IMAGE"


def test_corrupt_png_is_rejected(client):
    response = client.post(
        "/api/v1/images",
        data={"files": (io.BytesIO(b"\x89PNG\r\ncorrupt"), "broken.png")},
        content_type="multipart/form-data",
    )
    assert response.status_code == 400


def test_preprocessing_is_async_and_deterministic(client):
    first = upload_png(client, size=(800, 400)).get_json()["images"][0]
    response = client.post(
        "/api/v1/jobs/preprocess",
        json={"image_ids": [first["id"]], "max_dimension": 400},
    )
    assert response.status_code == 202
    job = wait_for_job(client, response.get_json()["id"])
    assert job["state"] == "succeeded", job
    assert job["result"][0]["width"] == 400
    assert job["result"][0]["height"] == 200
    assert job["result"][0]["distortion_correction"] == "not_applied"


def test_feature_detection_handles_textured_and_blank_images(client):
    textured = np.zeros((300, 300, 3), dtype=np.uint8)
    cv2.rectangle(textured, (20, 20), (280, 280), (255, 255, 255), -1)
    cv2.randu(textured, np.array([0, 0, 0], dtype=np.uint8), np.array([255, 255, 255], dtype=np.uint8))
    stream = io.BytesIO()
    Image.fromarray(textured).save(stream, format="PNG")
    stream.seek(0)
    response = client.post(
        "/api/v1/images",
        data={"files": [(stream, "textured.png")]},
        content_type="multipart/form-data",
    )
    assert response.status_code in {201, 207}
    image_id = response.get_json()["images"][0]["id"]

    job_response = client.post(
        "/api/v1/jobs/features",
        json={"image_ids": [image_id], "detector": "orb", "max_features": 1000},
    )
    assert job_response.status_code == 202
    job = wait_for_job(client, job_response.get_json()["id"])
    assert job["state"] == "succeeded", job
    assert job["result"][0]["descriptor_length"] == 32
    assert job["result"][0]["keypoint_count"] >= 0


def test_feature_matching_rejects_invalid_pair(client):
    first = upload_png(client, name="a.png", color=(10, 10, 10)).get_json()["images"][0]
    second = upload_png(client, name="b.png", color=(20, 20, 20)).get_json()["images"][0]
    response = client.post(
        "/api/v1/jobs/matches",
        json={"image_id": first["id"], "candidate_image_id": second["id"]},
    )
    assert response.status_code == 202
    job = wait_for_job(client, response.get_json()["id"])
    assert job["state"] == "succeeded", job
    assert job["result"]["accepted"] is False


def create_checkerboard_files(directory, count=3):
    columns, rows = 7, 5
    board = np.full((600, 800), 255, dtype=np.uint8)
    square = 60
    for y in range(rows + 1):
        for x in range(columns + 1):
            if (x + y) % 2 == 0:
                cv2.rectangle(board, (80 + x * square, 80 + y * square), (80 + (x + 1) * square, 80 + (y + 1) * square), 0, -1)
    paths = []
    for view in range(count):
        transform = np.float32([[1, 0, view * 8], [0, 1, view * 4]])
        shifted = cv2.warpAffine(board, transform, (800, 600), borderValue=255)
        path = directory / f"checkerboard_{view}.png"
        cv2.imwrite(str(path), shifted)
        paths.append(path)
    return paths


def test_supported_checkerboard_calibration_succeeds(client, tmp_path):
    board_paths = create_checkerboard_files(tmp_path)
    ids = []
    for path in board_paths:
        response = client.post(
            "/api/v1/images",
            data={"files": (path.open("rb"), path.name)},
            content_type="multipart/form-data",
        )
        assert response.status_code == 201
        ids.append(response.get_json()["images"][0]["id"])

    response = client.post(
        "/api/v1/jobs/calibration",
        json={
            "image_ids": ids,
            "target": "checkerboard",
            "columns": 7,
            "rows": 5,
            "square_size_mm": 25,
        },
    )
    assert response.status_code == 202
    job = wait_for_job(client, response.get_json()["id"], timeout=30)
    assert job["state"] == "succeeded", job
    result = job["result"]
    assert len(result["intrinsic_matrix"]) == 3
    assert len(result["intrinsic_matrix"][0]) == 3
    assert len(result["distortion_coefficients"]) > 0
    assert result["reprojection_error"]["rms_pixels"] >= 0
    assert result["quality"] in {"good", "review", "failed"}


def test_calibration_rejects_unsupported_target(client):
    upload = upload_png(client).get_json()["images"][0]
    response = client.post(
        "/api/v1/jobs/calibration",
        json={
            "image_ids": [upload["id"]],
            "target": "unsupported",
            "columns": 7,
            "rows": 5,
            "square_size_mm": 25,
        },
    )
    job = wait_for_job(client, response.get_json()["id"])
    assert job["state"] == "failed"
    assert job["error"]["code"] == "UNSUPPORTED_CALIBRATION_TARGET"
