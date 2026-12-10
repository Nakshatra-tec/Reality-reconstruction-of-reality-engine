from fastapi.testclient import TestClient

from backend.app import main
from backend.app.models import ReconstructionConfig, ReconstructionJob
from backend.app.reconstruction import timestamp


def test_job_upload_is_stored_and_queued(tmp_path, monkeypatch) -> None:
    from backend.app.reconstruction import JobStore

    executable = tmp_path / "colmap.exe"
    executable.write_text("", encoding="ascii")
    monkeypatch.setattr(main, "COLMAP_EXECUTABLE", str(executable))
    monkeypatch.setattr(main, "store", JobStore(tmp_path))
    monkeypatch.setattr(main, "launch_job_worker", lambda job_id, directory: None)
    client = TestClient(main.app)

    response = client.post(
        "/api/jobs",
        files=[
            ("files", ("front.png", one_pixel_png(), "image/png")),
            ("files", ("side.jpg", one_pixel_jpeg(), "image/jpeg")),
        ],
        data={"config": '{"camera_model":"OPENCV","matching_strategy":"sequential"}'},
    )

    assert response.status_code == 202
    job = response.json()
    assert job["status"] == "queued"
    assert job["image_count"] == 2
    assert job["config"]["camera_model"] == "OPENCV"
    assert (tmp_path / job["id"] / "images" / "image_0001.png").read_bytes() == one_pixel_png()
    assert client.get(f"/api/jobs/{job['id']}").json()["current_step"] == "Queued"
    reloaded = JobStore(tmp_path).get(job["id"])
    assert reloaded is not None
    assert reloaded.image_names == ["front.png", "side.jpg"]


def test_job_creation_explains_missing_colmap(monkeypatch) -> None:
    monkeypatch.setattr(main, "COLMAP_EXECUTABLE", None)
    client = TestClient(main.app)

    response = client.post(
        "/api/jobs",
        files=[
            ("files", ("front.png", b"first image", "image/png")),
            ("files", ("side.jpg", b"second image", "image/jpeg")),
        ],
    )

    assert response.status_code == 503
    assert "COLMAP is unavailable" in response.json()["detail"]


def test_result_files_can_be_listed_and_downloaded(tmp_path, monkeypatch) -> None:
    from backend.app.reconstruction import JobStore

    job_id = "result123"
    monkeypatch.setattr(main, "store", JobStore(tmp_path))
    now = timestamp()
    main.store.add(
        ReconstructionJob(
            id=job_id,
            status="completed",
            progress=100,
            current_step="Reconstruction complete",
            created_at=now,
            updated_at=now,
            image_count=2,
            config=ReconstructionConfig(),
        )
    )
    result = tmp_path / job_id / "results" / "point_cloud.ply"
    result.parent.mkdir(parents=True)
    result.write_bytes(
        b"ply\nformat ascii 1.0\nelement vertex 1\n"
        b"property float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n"
    )
    client = TestClient(main.app)

    files_response = client.get(f"/api/jobs/{job_id}/files")
    download_response = client.get(f"/api/jobs/{job_id}/files/point_cloud.ply")
    traversal_response = client.get(f"/api/jobs/{job_id}/files/..%2F..%2FREADME.md")

    assert files_response.status_code == 200
    assert files_response.json()[0]["name"] == "point_cloud.ply"
    assert download_response.content.startswith(b"ply\n")
    assert traversal_response.status_code == 404


def one_pixel_png() -> bytes:
    from io import BytesIO
    from PIL import Image

    image = Image.new("RGBA", (1, 1), color="white")
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def one_pixel_jpeg() -> bytes:
    from PIL import Image
    from io import BytesIO

    image = Image.new("RGB", (1, 1), color="white")
    output = BytesIO()
    image.save(output, format="JPEG")
    return output.getvalue()
