import csv
import json
import math
import re
import shutil
import sqlite3
import struct
from pathlib import Path
from typing import Any


_PLY_TYPES = {
    "char": "b",
    "int8": "b",
    "uchar": "B",
    "uint8": "B",
    "short": "h",
    "int16": "h",
    "ushort": "H",
    "uint16": "H",
    "int": "i",
    "int32": "i",
    "uint": "I",
    "uint32": "I",
    "float": "f",
    "float32": "f",
    "double": "d",
    "float64": "d",
}


def inspect_ply(path: Path) -> dict[str, Any]:
    if not path.is_file() or path.stat().st_size == 0:
        raise ValueError("The point-cloud file is missing or empty.")

    with path.open("rb") as source:
        header_lines: list[str] = []
        header_size = 0
        while header_size < 1024 * 1024:
            line = source.readline()
            if not line:
                raise ValueError("The point-cloud file has an incomplete PLY header.")
            header_size += len(line)
            try:
                decoded = line.decode("ascii").strip()
            except UnicodeDecodeError as error:
                raise ValueError("The point-cloud file has an invalid PLY header.") from error
            header_lines.append(decoded)
            if decoded == "end_header":
                break
        else:
            raise ValueError("The point-cloud PLY header exceeds 1 MB.")

        if not header_lines or header_lines[0] != "ply":
            raise ValueError("The result file is not a PLY point cloud.")
        file_format = next((line.split()[1] for line in header_lines if line.startswith("format ")), "")
        if file_format not in {"ascii", "binary_little_endian", "binary_big_endian"}:
            raise ValueError("The PLY file uses an unsupported format.")

        in_vertices = False
        vertex_count: int | None = None
        properties: list[tuple[str, str]] = []
        for line in header_lines:
            fields = line.split()
            if fields[:1] == ["element"]:
                in_vertices = len(fields) == 3 and fields[1] == "vertex"
                if in_vertices:
                    vertex_count = int(fields[2])
            elif in_vertices and fields[:1] == ["property"]:
                if len(fields) != 3 or fields[1] == "list":
                    raise ValueError("The PLY vertex properties are unsupported.")
                if fields[1] not in _PLY_TYPES:
                    raise ValueError("The PLY file declares an unsupported vertex data type.")
                properties.append((fields[1], fields[2]))

    if vertex_count is None or vertex_count <= 0:
        raise ValueError("The PLY file contains no points.")
    names = [name for _, name in properties]
    if not all(axis in names for axis in ("x", "y", "z")):
        raise ValueError("The PLY file has no complete XYZ position for each point.")
    axis_indices = [names.index(axis) for axis in ("x", "y", "z")]

    minimum = [math.inf, math.inf, math.inf]
    maximum = [-math.inf, -math.inf, -math.inf]
    if file_format == "ascii":
        with path.open("rb") as source:
            source.seek(header_size)
            for _ in range(vertex_count):
                row = source.readline().split()
                if len(row) < len(properties):
                    raise ValueError("The PLY point data is truncated.")
                try:
                    point = [float(row[index]) for index in axis_indices]
                except ValueError as error:
                    raise ValueError("The PLY point data contains invalid coordinates.") from error
                _extend_bounds(point, minimum, maximum)
    else:
        endian = "<" if file_format == "binary_little_endian" else ">"
        try:
            vertex_struct = struct.Struct(endian + "".join(_PLY_TYPES[kind] for kind, _ in properties))
        except struct.error as error:
            raise ValueError("The PLY vertex layout is invalid.") from error
        with path.open("rb") as source:
            source.seek(header_size)
            for _ in range(vertex_count):
                row = source.read(vertex_struct.size)
                if len(row) != vertex_struct.size:
                    raise ValueError("The PLY point data is truncated.")
                point_row = vertex_struct.unpack(row)
                point = [float(point_row[index]) for index in axis_indices]
                _extend_bounds(point, minimum, maximum)

    dimensions = {
        "width": maximum[0] - minimum[0],
        "height": maximum[1] - minimum[1],
        "depth": maximum[2] - minimum[2],
    }
    return {
        "point_count": vertex_count,
        "format": file_format,
        "dimensions": dimensions,
    }


def _extend_bounds(point: list[float], minimum: list[float], maximum: list[float]) -> None:
    if not all(math.isfinite(value) for value in point):
        raise ValueError("The PLY point data contains non-finite coordinates.")
    for axis, value in enumerate(point):
        minimum[axis] = min(minimum[axis], value)
        maximum[axis] = max(maximum[axis], value)


def count_verified_pairs(database: Path) -> int:
    if not database.is_file():
        return 0
    with sqlite3.connect(f"file:{database.as_posix()}?mode=ro", uri=True) as connection:
        table = connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='two_view_geometries'"
        ).fetchone()
        if table is None:
            return 0
        return int(connection.execute("SELECT COUNT(*) FROM two_view_geometries").fetchone()[0])


def export_camera_poses(text_model: Path, destination: Path) -> tuple[int, int, float | None]:
    images_path = text_model / "images.txt"
    points_path = text_model / "points3D.txt"
    if not images_path.is_file() or not points_path.is_file():
        raise ValueError("COLMAP did not export the camera and point model in text format.")

    image_lines = [
        line.strip()
        for line in images_path.read_text(encoding="utf-8").splitlines()
        if not line.lstrip().startswith("#")
    ]
    registered: list[list[str]] = []
    for index in range(0, len(image_lines), 2):
        fields = image_lines[index].split()
        if len(fields) < 10:
            continue
        try:
            int(fields[0])
            for value in fields[1:8]:
                float(value)
            int(fields[8])
        except ValueError:
            continue
        registered.append(fields[:10])

    errors: list[float] = []
    for line in points_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        fields = line.split()
        if len(fields) >= 8:
            try:
                errors.append(float(fields[7]))
            except ValueError:
                continue

    with destination.open("w", newline="", encoding="utf-8") as output:
        writer = csv.writer(output)
        writer.writerow(["image_id", "qw", "qx", "qy", "qz", "tx", "ty", "tz", "camera_id", "name"])
        for fields in registered:
            image_id, qw, qx, qy, qz, tx, ty, tz, camera_id, *name = fields
            writer.writerow([image_id, qw, qx, qy, qz, tx, ty, tz, camera_id, " ".join(name)])

    registered_camera_ids = {row[8] for row in registered}
    return len(registered), len(registered_camera_ids), (sum(errors) / len(errors) if errors else None)


def copy_binary_models(sparse_model: Path, destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    for name in ("cameras.bin", "images.bin", "points3D.bin", "rigs.bin", "frames.bin"):
        source = sparse_model / name
        if source.is_file():
            shutil.copy2(source, destination / name)


def safe_log_line(line: str, data_dir: Path, executable: str) -> str:
    sanitized = re.sub(re.escape(str(data_dir)), "<reconstruction-data>", line, flags=re.IGNORECASE)
    return sanitized.replace(executable, "COLMAP") if executable else sanitized


def write_metadata(path: Path, metadata: dict[str, Any]) -> None:
    path.write_text(json.dumps(metadata, indent=2, allow_nan=False), encoding="utf-8")
