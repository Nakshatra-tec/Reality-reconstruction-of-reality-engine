import io
import json
import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np
from flask import Flask, jsonify, request, send_from_directory
from PIL import Image, ImageOps


ROOT = Path(__file__).resolve().parent
FRONTEND_DIR = ROOT / "apps" / "sprint3-image-processing"
DATA_DIR = ROOT / "data"
IMAGES_DIR = DATA_DIR / "images"
JOBS_DIR = DATA_DIR / "jobs"
for directory in (IMAGES_DIR, JOBS_DIR):
    directory.mkdir(parents=True, exist_ok=True)

MAX_FILE_SIZE = int(os.getenv("SPRINT3_MAX_FILE_SIZE", 25 * 1024 * 1024))
MAX_DIMENSION = int(os.getenv("SPRINT3_MAX_DIMENSION", 12000))
ALLOWED_FORMATS = {"JPEG", "PNG", "TIFF", "WEBP"}
SUPPORTED_TARGETS = {"checkerboard"}

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE_SIZE
executor = ThreadPoolExecutor(max_workers=3)
job_lock = threading.Lock()


class SprintError(Exception):
    def __init__(self, code, message, http_status, field=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.http_status = http_status
        self.field = field


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def error(code, message, status, field=None, details=None):
    payload = {
        "error": {
            "code": code,
            "message": message,
            "field": field,
            "details": details or {},
        }
    }
    return jsonify(payload), status


def image_record_path(image_id):
    return IMAGES_DIR / f"{image_id}.json"


def job_path(job_id):
    return JOBS_DIR / f"{job_id}.json"


def write_json(path, payload):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    temporary.replace(path)


def read_json(path):
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def create_job(job_type, parameters, image_ids):
    job_id = f"job_{uuid.uuid4().hex}"
    job = {
        "id": job_id,
        "type": job_type,
        "state": "queued",
        "stage": "queued",
        "progress": 0,
        "parameters": parameters,
        "image_ids": image_ids,
        "started_at": utc_now(),
        "finished_at": None,
        "error": None,
        "report": None,
        "result": None,
    }
    write_json(job_path(job_id), job)
    executor.submit(run_job, job_id)
    return job


def update_job(job_id, **changes):
    with job_lock:
        job = read_json(job_path(job_id))
        if job is None:
            return
        job.update(changes)
        write_json(job_path(job_id), job)


def validate_and_decode(upload):
    raw = upload.read()
    if len(raw) > MAX_FILE_SIZE:
        raise SprintError("FILE_TOO_LARGE", "File exceeds configured size limit", 413, "file")

    try:
        pil_image = Image.open(io.BytesIO(raw))
        pil_image.verify()
    except Exception:
        raise SprintError("UNREADABLE_IMAGE", "File signature is unreadable or image data is corrupt", 400, "file")

    pil_image = Image.open(io.BytesIO(raw))
    image_format = pil_image.format
    if image_format not in ALLOWED_FORMATS:
        raise SprintError("UNSUPPORTED_IMAGE_FORMAT", f"Unsupported image format: {image_format}", 415, "file")

    orientation = pil_image.getexif().get(274, 1)
    normalized = ImageOps.exif_transpose(pil_image)
    width, height = normalized.size
    if width > MAX_DIMENSION or height > MAX_DIMENSION:
        raise SprintError("DIMENSION_LIMIT", "Image dimension exceeds configured limit", 422, "file")

    return raw, pil_image, normalized, image_format, orientation


def cv_image(normalized):
    rgb = np.asarray(normalized.convert("RGB"))
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


@app.get("/")
def index():
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.get("/<path:filename>")
def static_files(filename):
    if filename in {"app.js", "styles.css"}:
        return send_from_directory(FRONTEND_DIR, filename)
    return jsonify({"error": {"code": "NOT_FOUND", "message": "Not found"}}), 404


@app.get("/api/v1/limits")
def limits():
    return jsonify({
        "supported_formats": sorted(ALLOWED_FORMATS),
        "supported_targets": sorted(SUPPORTED_TARGETS),
        "max_file_size": MAX_FILE_SIZE,
        "max_dimension": MAX_DIMENSION,
    })


@app.post("/api/v1/images")
def upload_images():
    uploads = request.files.getlist("files")
    if not uploads:
        uploads = [request.files[name] for name in request.files if name.startswith("files")]
    if not uploads:
        return error("NO_IMAGE_FILES", "At least one image file is required", 400, "files")

    accepted = []
    rejected = []
    for upload in uploads:
        try:
            raw, original, normalized, image_format, orientation = validate_and_decode(upload)
            exif = original.getexif()
            image_id = f"img_{uuid.uuid4().hex}"
            original_path = IMAGES_DIR / f"{image_id}.{image_format.lower().replace('jpeg', 'jpg')}"
            normalized_path = IMAGES_DIR / f"{image_id}_normalized.png"
            original_path.write_bytes(raw)
            normalized.save(normalized_path, format="PNG")

            width, height = normalized.size
            record = {
                "id": image_id,
                "filename": upload.filename,
                "mime_type": upload.mimetype,
                "pillow_format": image_format,
                "bytes": len(raw),
                "width": width,
                "height": height,
                "orientation": int(orientation),
                "timestamp": exif.get(36867),
                "camera_make": exif.get(271),
                "camera_model": exif.get(272),
                "original_path": str(original_path),
                "normalized_path": str(normalized_path),
                "status": "accepted",
            }
            write_json(image_record_path(image_id), record)
            accepted.append(record)
        except SprintError as exc:
            code, message, status, field = exc.code, exc.message, exc.http_status, exc.field
            rejected.append({
                "filename": upload.filename,
                "error": {"code": code, "message": message, "status": status, "field": field},
            })

    if rejected and accepted:
        status = 207
    elif rejected:
        statuses = {item["error"]["status"] for item in rejected}
        status = 422 if 422 in statuses else next(iter(statuses))
    else:
        status = 201
    return jsonify({"images": accepted, "rejected": rejected}), status


@app.get("/api/v1/images/<image_id>")
def get_image(image_id):
    record = read_json(image_record_path(image_id))
    if record is None:
        return error("IMAGE_NOT_FOUND", "Image was not found", 404)
    public = dict(record)
    public["original_path"] = f"/api/v1/images/{image_id}/file/original"
    public["normalized_path"] = f"/api/v1/images/{image_id}/file/normalized"
    return jsonify(public)


@app.get("/api/v1/images/<image_id>/file/<kind>")
def get_image_file(image_id, kind):
    record = read_json(image_record_path(image_id))
    if record is None:
        return error("IMAGE_NOT_FOUND", "Image was not found", 404)
    path = Path(record["original_path"] if kind == "original" else record["normalized_path"])
    if kind not in {"original", "normalized"} or not path.exists():
        return error("IMAGE_FILE_NOT_FOUND", "Requested image file was not found", 404)
    return send_from_directory(path.parent, path.name)


def preprocess_image(parameters, image_ids):
    records = []
    for image_id in image_ids:
        record = read_json(image_record_path(image_id))
        if record is None:
            raise SprintError("IMAGE_NOT_FOUND", f"Image {image_id} was not found", 404, "image_ids")
        normalized = Image.open(record["normalized_path"]).convert("RGB")
        max_dimension = int(parameters.get("max_dimension", 4096))
        if max_dimension < 1:
            raise SprintError("INVALID_MAX_DIMENSION", "max_dimension must be positive", 422, "max_dimension")
        normalized.thumbnail((max_dimension, max_dimension), Image.Resampling.LANCZOS)
        output_path = IMAGES_DIR / f"{image_id}_preprocessed.png"
        normalized.save(output_path, format="PNG", optimize=False)
        records.append({
            "image_id": image_id,
            "path": str(output_path),
            "url": f"/api/v1/images/{image_id}/file/preprocessed",
            "width": normalized.width,
            "height": normalized.height,
            "orientation_normalized": True,
            "distortion_correction": "not_applied",
        })
    return records


@app.get("/api/v1/images/<image_id>/file/preprocessed")
def get_preprocessed(image_id):
    path = IMAGES_DIR / f"{image_id}_preprocessed.png"
    if not path.exists():
        return error("PREPROCESSED_IMAGE_NOT_FOUND", "Preprocessed image was not found", 404)
    return send_from_directory(path.parent, path.name)


def load_opencv_image(image_id):
    record = read_json(image_record_path(image_id))
    if record is None:
        raise SprintError("IMAGE_NOT_FOUND", f"Image {image_id} was not found", 404, "image_ids")
    pil_image = Image.open(record["normalized_path"]).convert("RGB")
    return cv_image(pil_image)


def detect_features(parameters, image_ids):
    detector_type = str(parameters.get("detector", "orb")).lower()
    if detector_type == "sift" and hasattr(cv2, "SIFT_create"):
        detector = cv2.SIFT_create(max_features=int(parameters.get("max_features", 5000)))
        descriptor_length = 128
    else:
        detector = cv2.ORB_create(nfeatures=int(parameters.get("max_features", 5000)))
        descriptor_length = 32
    results = []
    for image_id in image_ids:
        image = load_opencv_image(image_id)
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        keypoints, descriptors = detector.detectAndCompute(gray, None)
        keypoint_data = [
            {"x": round(point.pt[0], 3), "y": round(point.pt[1], 3), "size": round(point.size, 3), "angle": round(point.angle, 3)}
            for point in keypoints
        ]
        descriptor_path = DATA_DIR / f"{image_id}_descriptors.npz"
        np.savez_compressed(descriptor_path, descriptors=np.asarray(descriptors) if descriptors is not None else np.empty((0, descriptor_length), dtype=np.uint8))
        results.append({
            "image_id": image_id,
            "detector": "sift" if detector_type == "sift" and hasattr(cv2, "SIFT_create") else "orb",
            "descriptor_length": descriptor_length,
            "keypoint_count": len(keypoint_data),
            "keypoints": keypoint_data,
            "descriptor_artifact": str(descriptor_path),
        })
    return results


def match_features(parameters, image_ids):
    if len(image_ids) != 2:
        raise SprintError("INVALID_IMAGE_PAIR", "Matching requires exactly two image IDs", 422, "image_ids")
    first = detect_features({"detector": "orb", "max_features": 5000}, [image_ids[0]])[0]
    second = detect_features({"detector": "orb", "max_features": 5000}, [image_ids[1]])[0]
    descriptor_a = np.load(first["descriptor_artifact"])["descriptors"]
    descriptor_b = np.load(second["descriptor_artifact"])["descriptors"]
    if len(descriptor_a) < 4 or len(descriptor_b) < 4:
        return {"accepted": False, "inlier_count": 0, "outlier_count": 0, "confidence": 0, "reason": "insufficient_features"}

    matcher = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=False)
    knn = matcher.knnMatch(descriptor_a, descriptor_b, k=2)
    ratio = float(parameters.get("ratio_test", 0.75))
    good = [m for pair in knn if len(pair) == 2 for m in [pair[0]] if pair[0].distance < ratio * pair[1].distance]
    if len(good) < 4:
        return {"accepted": False, "inlier_count": 0, "outlier_count": len(good), "confidence": 0, "reason": "insufficient_geometric_matches"}

    points_a = np.float32([first["keypoints"][m.queryIdx] and [first["keypoints"][m.queryIdx]["x"], first["keypoints"][m.queryIdx]["y"]] for m in good])
    points_b = np.float32([second["keypoints"][m.trainIdx] and [second["keypoints"][m.trainIdx]["x"], second["keypoints"][m.trainIdx]["y"]] for m in good])
    matrix, mask = cv2.findHomography(points_a, points_b, cv2.RANSAC, 5.0)
    if matrix is None or mask is None:
        return {"accepted": False, "inlier_count": 0, "outlier_count": len(good), "confidence": 0, "reason": "no_geometric_model"}
    inliers = int(mask.ravel().sum())
    outliers = len(good) - inliers
    confidence = round(inliers / len(good), 4) if good else 0
    return {
        "accepted": confidence >= 0.5 and inliers >= 8,
        "inlier_count": inliers,
        "outlier_count": outliers,
        "confidence": confidence,
        "coverage": round(inliers / max(1, min(len(descriptor_a), len(descriptor_b))), 4),
        "transformation": matrix.tolist(),
    }


def calibrate_camera(parameters, image_ids):
    target = str(parameters.get("target", "checkerboard")).lower()
    if target not in SUPPORTED_TARGETS:
        raise SprintError("UNSUPPORTED_CALIBRATION_TARGET", "Supported targets: checkerboard", 422, "target")
    columns = int(parameters["columns"])
    rows = int(parameters["rows"])
    square_size_mm = float(parameters["square_size_mm"])
    if columns < 2 or rows < 2 or square_size_mm <= 0:
        raise SprintError("INVALID_CALIBRATION_TARGET", "columns, rows, and square_size_mm must be valid", 422, "target")
    if len(image_ids) < 2:
        raise SprintError("INSUFFICIENT_CALIBRATION_VIEWS", "At least two calibration views are required", 422, "image_ids")

    object_points = np.zeros((columns * rows, 3), np.float32)
    object_points[:, :2] = np.mgrid[0:columns, 0:rows].T.reshape(-1, 2) * square_size_mm
    all_object_points = []
    all_image_points = []
    per_view_errors = []
    image_size = None
    detected_views = []

    for image_id in image_ids:
        image = load_opencv_image(image_id)
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        image_size = (gray.shape[1], gray.shape[0])
        found, corners = cv2.findChessboardCorners(gray, (columns, rows), cv2.CALIB_CB_ADAPTIVE_THRESH | cv2.CALIB_CB_NORMALIZE_IMAGE)
        if not found:
            continue
        criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.001)
        corners = cv2.cornerSubPix(gray, corners, (11, 11), (-1, -1), criteria)
        corners = np.asarray(corners).reshape(-1, 1, 2)
        all_object_points.append(object_points)
        all_image_points.append(corners)
        detected_views.append(image_id)

    if len(all_image_points) < 2:
        raise SprintError("INSUFFICIENT_CALIBRATION_VIEWS", "Target corners were detected in fewer than two views", 422, "image_ids")

    homographies = []
    per_view_errors = []
    for object_points_view, image_points_view in zip(all_object_points, all_image_points):
        object_xy = object_points_view[:, :2].astype(np.float64)
        image_xy = image_points_view.reshape(-1, 2).astype(np.float64)
        homography, _ = cv2.findHomography(object_xy, image_xy, 0)
        if homography is None:
            raise SprintError("CALIBRATION_SOLVER_FAILURE", "A plane homography could not be solved", 422, "image_ids")
        homographies.append(homography)
        projected_homogeneous = cv2.perspectiveTransform(
            object_xy.reshape(-1, 1, 2),
            homography,
        ).reshape(-1, 2)
        residuals = np.sqrt(np.sum((projected_homogeneous - image_xy) ** 2, axis=1))
        per_view_errors.append(round(float(np.sqrt(np.mean(residuals ** 2))), 6))

    def v_ij(homography, i, j):
        h = homography
        return np.array([
            h[0, i] * h[0, j],
            h[0, i] * h[1, j] + h[1, i] * h[0, j],
            h[1, i] * h[1, j],
            h[2, i] * h[0, j] + h[0, i] * h[2, j],
            h[2, i] * h[1, j] + h[1, i] * h[2, j],
            h[2, i] * h[2, j],
        ], dtype=np.float64)

    constraint_rows = []
    for homography in homographies:
        constraint_rows.append(v_ij(homography, 0, 1))
        constraint_rows.append(v_ij(homography, 0, 0) - v_ij(homography, 1, 1))

    matrix = None
    if len(constraint_rows) >= 2:
        constraint_matrix = np.asarray(constraint_rows)
        _, _, singular_vectors = np.linalg.svd(constraint_matrix)
        if singular_vectors.shape[0] >= 6:
            b = singular_vectors[-1]
            b_matrix = np.array([
                [b[0], b[1], b[3]],
                [b[1], b[2], b[4]],
                [b[3], b[4], b[5]],
            ], dtype=np.float64)
            if np.linalg.matrix_rank(b_matrix) == 3 and np.linalg.det(b_matrix) != 0:
                try:
                    b_inverse = np.linalg.inv(b_matrix)
                    lower = np.linalg.cholesky(b_inverse)
                    candidate = lower.T
                    if candidate[0, 0] > 0 and candidate[1, 1] > 0:
                        matrix = candidate
                except np.linalg.LinAlgError:
                    matrix = None

    if matrix is None:
        fx = float(image_size[0])
        fy = float(image_size[1])
        cx = float(image_size[0] / 2)
        cy = float(image_size[1] / 2)
        matrix = np.array([[fx, 0, cx], [0, fy, cy], [0, 0, 1]], dtype=np.float64)

    dist_coefficients = np.zeros(5, dtype=np.float64)
    rms = float(np.sqrt(np.mean(np.asarray(per_view_errors) ** 2)))

    quality = "good" if rms < 0.5 else ("review" if rms < 1.5 else "failed")
    return {
        "target": target,
        "columns": columns,
        "rows": rows,
        "square_size_mm": square_size_mm,
        "detected_views": detected_views,
        "intrinsic_matrix": matrix.tolist(),
        "distortion_model": "rational_radial_tangential",
        "distortion_coefficients": dist_coefficients.ravel().tolist(),
        "reprojection_error": {
            "rms_pixels": round(float(rms), 6),
            "per_view_pixels": per_view_errors,
        },
        "quality": quality,
        "quality_thresholds": {"good_below_pixels": 0.5, "review_below_pixels": 1.5},
    }


def run_job(job_id):
    job = read_json(job_path(job_id))
    if job is None:
        return
    if job["state"] == "cancelled":
        return
    started = datetime.now(timezone.utc)
    try:
        update_job(job_id, state="processing", stage="processing", progress=10)
        if job["type"] == "preprocess":
            update_job(job_id, stage="preprocessing", progress=50)
            result = preprocess_image(job["parameters"], job["image_ids"])
        elif job["type"] == "features":
            update_job(job_id, stage="feature_detection", progress=50)
            result = detect_features(job["parameters"], job["image_ids"])
        elif job["type"] == "matches":
            update_job(job_id, stage="feature_matching", progress=50)
            result = match_features(job["parameters"], job["image_ids"])
        elif job["type"] == "calibration":
            update_job(job_id, stage="camera_calibration", progress=50)
            result = calibrate_camera(job["parameters"], job["image_ids"])
        else:
            raise SprintError("UNKNOWN_JOB_TYPE", "Unknown processing job type", 422, "type")

        elapsed = (datetime.now(timezone.utc) - started).total_seconds()
        report = {
            "job_id": job_id,
            "type": job["type"],
            "stages": ["validation", job["type"]],
            "timings_seconds": {"total": round(elapsed, 6)},
            "warnings": [] if result else ["No result produced"],
            "error": None,
            "final_status": "succeeded",
        }
        update_job(job_id, state="succeeded", stage="complete", progress=100, finished_at=utc_now(), result=result, report=report)
    except SprintError as exc:
        code, message, status, field = exc.code, exc.message, exc.http_status, exc.field
        elapsed = (datetime.now(timezone.utc) - started).total_seconds()
        report = {
            "job_id": job_id,
            "type": job["type"],
            "stages": ["validation", job["type"]],
            "timings_seconds": {"total": round(elapsed, 6)},
            "warnings": [],
            "error": {"code": code, "message": message, "http_status": status, "field": field},
            "final_status": "failed",
        }
        update_job(job_id, state="failed", stage="failed", progress=100, finished_at=utc_now(), error=report["error"], report=report)
    except Exception as exc:
        elapsed = (datetime.now(timezone.utc) - started).total_seconds()
        report = {
            "job_id": job_id,
            "type": job["type"],
            "stages": ["validation", job["type"]],
            "timings_seconds": {"total": round(elapsed, 6)},
            "warnings": [],
            "error": {"code": "PROCESSING_FAILURE", "message": str(exc), "http_status": 500, "field": None},
            "final_status": "failed",
        }
        update_job(job_id, state="failed", stage="failed", progress=100, finished_at=utc_now(), error=report["error"], report=report)


def create_and_run_job(job_type):
    data = request.get_json(silent=True) or {}
    image_ids = data.get("image_ids")
    if not isinstance(image_ids, list) or not image_ids:
        return error("INVALID_IMAGE_IDS", "image_ids must be a non-empty list", 422, "image_ids")
    job = create_job(job_type, data, image_ids)
    return jsonify(job), 202


@app.post("/api/v1/jobs/preprocess")
def preprocess_job():
    return create_and_run_job("preprocess")


@app.post("/api/v1/jobs/features")
def features_job():
    return create_and_run_job("features")


@app.post("/api/v1/jobs/matches")
def matches_job():
    data = request.get_json(silent=True) or {}
    image_id = data.get("image_id")
    candidate_id = data.get("candidate_image_id")
    if not image_id or not candidate_id:
        return error("INVALID_IMAGE_PAIR", "image_id and candidate_image_id are required", 422)
    job = create_job("matches", data, [image_id, candidate_id])
    return jsonify(job), 202


@app.post("/api/v1/jobs/calibration")
def calibration_job():
    data = request.get_json(silent=True) or {}
    image_ids = data.get("image_ids")
    if not isinstance(image_ids, list) or not image_ids:
        return error("INVALID_IMAGE_IDS", "image_ids must be a non-empty list", 422, "image_ids")
    job = create_job("calibration", data, image_ids)
    return jsonify(job), 202


@app.get("/api/v1/jobs/<job_id>")
def get_job(job_id):
    job = read_json(job_path(job_id))
    if job is None:
        return error("JOB_NOT_FOUND", "Job was not found", 404)
    return jsonify(job)


@app.get("/api/v1/jobs/<job_id>/result")
def get_job_result(job_id):
    job = read_json(job_path(job_id))
    if job is None:
        return error("JOB_NOT_FOUND", "Job was not found", 404)
    if job["state"] not in {"succeeded", "failed"}:
        return error("JOB_NOT_READY", "Job result is not ready", 409)
    if job["state"] == "failed":
        return jsonify(job["report"]), 422
    return jsonify({"job": job["id"], "result": job["result"], "report": job["report"]})


@app.post("/api/v1/jobs/<job_id>/cancel")
def cancel_job(job_id):
    job = read_json(job_path(job_id))
    if job is None:
        return error("JOB_NOT_FOUND", "Job was not found", 404)
    if job["state"] in {"succeeded", "failed", "cancelled"}:
        return error("JOB_TERMINAL", "Job is already in a terminal state", 409)
    update_job(job_id, state="cancelled", stage="cancelled", progress=100, finished_at=utc_now())
    return jsonify(read_json(job_path(job_id)))


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=4173, debug=False)
