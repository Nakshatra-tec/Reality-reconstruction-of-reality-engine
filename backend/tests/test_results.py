import struct
from pathlib import Path

import pytest

from backend.app.results import inspect_ply


def test_inspect_ascii_ply_counts_points_and_dimensions(tmp_path: Path) -> None:
    path = tmp_path / "cloud.ply"
    path.write_text(
        "ply\nformat ascii 1.0\nelement vertex 2\n"
        "property float x\nproperty float y\nproperty float z\nend_header\n"
        "1 2 3\n4 6 8\n",
        encoding="ascii",
    )

    metadata = inspect_ply(path)

    assert metadata == {
        "point_count": 2,
        "format": "ascii",
        "dimensions": {"width": 3.0, "height": 4.0, "depth": 5.0},
    }


def test_inspect_binary_ply_supports_half_million_vertices(tmp_path: Path) -> None:
    path = tmp_path / "large.ply"
    count = 500_000
    with path.open("wb") as output:
        output.write(
            f"ply\nformat binary_little_endian 1.0\nelement vertex {count}\n"
            "property float x\nproperty float y\nproperty float z\nend_header\n".encode("ascii")
        )
        row = struct.pack("<fff", 1.0, -2.0, 3.0)
        output.write(row * count)

    metadata = inspect_ply(path)

    assert metadata["point_count"] == count
    assert metadata["dimensions"] == {"width": 0.0, "height": 0.0, "depth": 0.0}


@pytest.mark.parametrize(
    "content",
    [
        b"",
        b"not a point cloud",
        b"ply\nformat ascii 1.0\nelement vertex 0\nend_header\n",
        b"ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header\n1\n",
    ],
)
def test_inspect_ply_rejects_invalid_files(tmp_path: Path, content: bytes) -> None:
    path = tmp_path / "invalid.ply"
    path.write_bytes(content)

    with pytest.raises(ValueError):
        inspect_ply(path)
