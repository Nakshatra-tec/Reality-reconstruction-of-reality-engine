# Sprint 3 - Part 2 Acceptance Criteria

## 1. Repository and implementation baseline

The inspected repository currently contains a dependency-free static browser application:

- `index.html` provides the page structure and input controls.
- `styles.css` provides the visual layout.
- `app.js` provides client-side image analysis and calibration interactions.
- No backend framework, API server, database, package manifest, or automated test suite is present.
- No existing image-processing data models or API conventions were found.

Sprint 3 must not be marked complete based on code presence alone. The static implementation is the frontend baseline, but backend APIs and browser-hosted computer-vision work must be explicitly implemented or backed by a separately documented runtime.

## 2. General definitions

- **Acceptance benchmark**: a required result that is guaranteed for the implementation to pass.
- **Engineering target**: a suggested quality objective that should be reported but is not guaranteed unless explicitly marked as a required benchmark.
- **Failed job**: a job that produces no usable result or whose validation and quality checks reject it.
- **Job state**: `queued`, `processing`, `succeeded`, `failed`, or `cancelled`.
- **Supported image formats**: JPEG, PNG, TIFF, and WebP where supported by the browser and selected server runtime.

### 2.1 Severity and priority

- **P0**: blocks core upload, processing, calibration, or data integrity.
- **P1**: required for a complete workflow or accurate reporting.
- **P2**: useful enhancement or secondary diagnostic.

## 3. Acceptance criteria

| ID | Expected behavior | Measurable output | Test method | Priority | Completion condition |
|---|---|---|---|---|---|
| IP-VAL-001 | Reject images that are not supported or unreadable | HTTP 415 for unsupported type or HTTP 400 for unreadable content; no persisted processing job | Automated API tests using text files, corrupt JPEGs, SVG, and valid JPEG/PNG/TIFF/WebP | P0 | Every invalid-input case returns the specified error and creates no output job |
| IP-VAL-002 | Enforce configured file and dimension limits | HTTP 413 for files above size limit; HTTP 422 for dimensions above configured limits; limits returned in API metadata | Unit and integration tests with exact boundary sizes and one-byte-over boundary | P0 | Limits are enforced consistently and documented |
| IP-META-001 | Extract validated image metadata | Filename, MIME type, byte size, width, height, EXIF orientation, timestamp if available, camera make/model if available | Unit tests with fixture images and JSON schema validation | P0 | Metadata succeeds for at least 95% of a repository-defined valid fixture set and 100% of required fields are present or explicitly null |
| IP-META-002 | Normalize EXIF orientation | Correct 8 valid orientation values and 1x width/height swap for 5 and 7 | Pixel-level fixture tests and metadata assertions | P0 | Zero known orientation fixtures render or process in wrong direction |
| IP-PRE-001 | Apply preprocessing deterministically | A reproducible normalized image with declared color profile, bit depth, and orientation | Run identical inputs twice and byte/hash-compare normalized outputs | P0 | Repeated runs produce the same result for deterministic settings |
| IP-PRE-002 | Resize images safely | Preserve aspect ratio, produce configured maximum dimension, and never enlarge unless requested | Boundary and fixture tests | P1 | Output dimensions satisfy configured constraints |
| IP-PRE-003 | Produce a distortion-corrected derivative only when calibration exists | Corrected image plus correction parameters, or explicit `not_applied` status | Synthetic lens distortion and undistortion fixture test | P1 | No correction is claimed unless calibration parameters are applicable |
| IP-FEA-001 | Detect features on valid photographs | Feature count and detector configuration in the processing report | Run a known textured fixture and flat-texture fixture | P0 | Textured fixture exceeds its configured minimum; flat fixture is handled without crash |
| IP-FEA-002 | Extract descriptors consistently | Descriptor arrays or persisted descriptor references include dimensions and algorithm version | API schema and fixture tests | P0 | Every detected result maps to valid descriptor data or an explicit error |
| IP-FEA-003 | Match photographs geometrically | Pairwise matches include keypoints, inlier/outlier counts, transformation, confidence, and coverage | Synthetic affine and homography fixtures | P0 | 95% or more of known corresponding synthetic points are geometrically verified where applicable |
| IP-FEA-004 | Reject weak or ambiguous matches | Low-inlier and ambiguous-pair fixtures receive a low-confidence or rejected status | Negative and threshold tests | P1 | No pair is reported as a successful match without the configured geometric checks |
| CC-CAL-001 | Accept only a supported calibration target | Checkerboard, ChArUco, or documented custom target; target dimensions and square size are validated | Valid target and malformed parameter tests | P0 | Unsupported target or malformed dimensions fail before image processing |
| CC-CAL-002 | Calculate camera intrinsic matrix | 3x3 intrinsic matrix includes focal lengths and principal point | Synthetic pinhole target images with known parameters | P0 | Estimated parameters are within a project-defined synthetic tolerance |
| CC-CAL-003 | Estimate lens distortion | Radial/tangential distortion coefficients for the selected model | Synthetic distorted image fixtures | P0 | Corrected result reduces reprojection error versus the uncalibrated result |
| CC-CAL-004 | Calculate reprojection error | RMS and per-view reprojection error plus residual points | Known synthetic calibration set and detector fixtures | P0 | RMS is returned in pixels and per-view values sum to valid observations |
| CC-CAL-005 | Reject low-quality calibration | Quality state `good`, `review`, or `failed` with threshold details | Controlled low-quality and high-quality calibration fixtures | P0 | No `good` result is emitted above configured rejection threshold |
| CC-CAL-006 | Support reference measurements | Two image points are mapped to physical units after a valid reference calibration | Synthetic 100 mm reference fixture | P1 | Measured length has no more than 2% relative error in a synthetic tolerance fixture |
| RP-001 | Produce a processing report | Report includes job ID, stages, timings, counts, warnings, errors, and final status | API and persisted-result tests | P1 | Report is retrievable after success and failure |
| API-001 | Integrate image operations through APIs | Upload, metadata, preprocessing, feature detection, matching, and calibration endpoints are authenticated and versioned consistently | Contract tests and OpenAPI validation | P0 | Every endpoint follows repository conventions and rejects invalid JSON/files |
| API-002 | Process expensive operations asynchronously | Job creation returns 202; status and result are available through separate retrieval endpoints | Integration test with queued and failed jobs | P0 | No blocking request waits for CV/calibration completion |
| UI-001 | Provide image upload and inspection | User can select or drag valid photographs and inspect metadata and previews | Browser automated test | P0 | Selected images display filename, preview, validation state, and metadata |
| UI-002 | Provide processing controls and progress | Processing options are explicit and progress/job state is visible | Playwright or equivalent test | P1 | User is never left with an ambiguous or infinite processing state |
| UI-003 | Display calibration setup and results | Target settings, reference points, intrinsic matrix, distortion, reprojection error, and quality state are visible | Component and browser tests | P0 | Calibration result remains visible and separate from input setup |
| UI-004 | Provide reference measurement interaction | User can select two points and see a physical distance with units | Synthetic calibration and browser test | P1 | Point selection and output complete or show a clear prerequisite error |
| ERR-001 | Recover from processing failures | User receives stage-specific error, retry option when safe, and persisted diagnostic | Failure injection tests | P0 | Failed state has a visible reason and no stale success remains displayed |

## 4. Suggested engineering targets

These are targets rather than guaranteed benchmark requirements until a gold-standard fixture set is approved:

| Area | Suggested target |
|---|---|
| Image validation | 99.5% classification accuracy on a labeled format/corruption fixture set |
| Metadata extraction | 99% success for EXIF-complete photographs |
| Feature detection | At least 500 detectable features on a designated textured 12 MP fixture |
| Feature matching | At least 50 geometrically verified matches for each approved overlap pair |
| Calibration | RMS reprojection error below 0.5 pixels on a controlled synthetic or laboratory fixture |
| API reliability | 99.9% successful response for valid requests in a 1000-job integration run |
| Frontend automated coverage | 80% statement coverage for client workflow logic |

The implementation must report fixture source, hardware/runtime, library versions, and whether a result is guaranteed or a suggested target.

## 5. User flows

### Flow 1: Upload and validate photographs

**User actions**
1. Select or drag photographs into the upload interface.
2. Review validation feedback.
3. Remove invalid or unwanted photographs.

**System responses**
- Validate MIME type, file signature, size, dimensions, decoding, and orientation.
- Store only accepted originals and expose a normalized preview.
- Present per-file errors without discarding the whole batch.

**Expected result**
- Accepted photographs enter the processing queue with metadata.
- Invalid photographs remain visible with a specific reason.

**Error states**
- Unsupported format, unreadable file, size limit, dimension limit, and duplicate filename.

### Flow 2: View image metadata

**User actions**
1. Select an accepted photograph.
2. Open the metadata/detail panel.

**System responses**
- Retrieve persisted metadata and EXIF fields.
- Show missing values explicitly rather than using fabricated defaults.
- Display normalized orientation separately from stored EXIF orientation.

**Expected result**
- Metadata is accurate and tied to the selected image.

### Flow 3: Preprocess photographs

**User actions**
1. Select preprocessing options.
2. Submit the job.
3. Inspect normalized, resized, or distortion-corrected derivatives.

**System responses**
- Create and track an asynchronous job.
- Preserve original files.
- Persist output, stage status, parameters, warnings, and hashes.

**Error states**
- Invalid dimensions, unsupported color profile, processing timeout, or storage failure.

### Flow 4: Run feature detection

**User actions**
1. Select one or more accepted photographs.
2. Choose or confirm detector settings.
3. Start detection.

**System responses**
- Run detection as an asynchronous job.
- Display count and coverage.
- Persist descriptors or stable artifact references.

**Error states**
- No features detected, detector unavailable, invalid image state, or timeout.

### Flow 5: Match photographs

**User actions**
1. Select image pairs or a dataset.
2. Start matching.
3. Review inlier and outlier visualization.

**System responses**
- Extract or retrieve descriptors.
- Verify matches geometrically.
- Present confidence and coverage.

**Error states**
- Insufficient overlap, no descriptor result, ambiguous transformation, or invalid pair.

### Flow 6: Calibrate a camera

**User actions**
1. Upload a supported target image or image set.
2. Enter target type, dimensions, and physical square size.
3. Mark or verify detected reference points.
4. Run calibration.

**System responses**
- Validate calibration inputs.
- Detect points or accept user-selected reference corners.
- Return intrinsic matrix, distortion coefficients, reprojection error, and quality state.

**Error states**
- No target detected, insufficient views, invalid dimensions, singular matrix, or excessive reprojection error.

### Flow 7: View calibration results

**User actions**
1. Open a completed calibration job.
2. Review per-view errors and quality indicators.
3. Export or persist result data.

**Expected result**
- Matrix and coefficients are clearly labeled and units are identified.
- Quality state explains pass/fail reasons.

### Flow 8: Review processing reports

**User actions**
1. Open the report for a successful or failed job.
2. Review stages, timings, counts, parameters, and warnings.

**Expected result**
- Report is reproducible and references result artifacts.

### Flow 9: Handle failed processing jobs

**User actions**
1. Inspect the failure.
2. Correct inputs or retry.

**System responses**
- Preserve existing outputs.
- Retry only safe deterministic stages.
- Cancel a running job explicitly.

**Error states**
- Lost service, storage failure, timeout, invalid configuration, and partial result.

## 6. API acceptance criteria

The repository has no existing API conventions. The following is required as an implementation contract unless an existing application convention is introduced and documented before implementation.

### POST /api/v1/images

Upload one or more photographs.

```json
{
  "files": ["multipart/form-data"]
}
```

```json
{
  "images": [
    {
      "id": "img_123",
      "filename": "frame001.jpg",
      "mime_type": "image/jpeg",
      "bytes": 2481201,
      "width": 4032,
      "height": 3024,
      "orientation": 1,
      "status": "accepted"
    }
  ],
  "warnings": []
}
```

### GET /api/v1/images/{imageId}

Returns metadata, preview URL, processing status, and persisted derivatives.

### POST /api/v1/jobs/preprocess

```json
{
  "image_ids": ["img_123"],
  "max_dimension": 4096,
  "apply_orientation": true,
  "color_profile": "sRGB",
  "correct_distortion": false
}
```

### POST /api/v1/jobs/features

```json
{
  "image_ids": ["img_123", "img_124"],
  "detector": "sift",
  "max_features": 5000
}
```

### POST /api/v1/jobs/matches

```json
{
  "image_id": "img_123",
  "candidate_image_id": "img_124",
  "ratio_test": 0.75,
  "geometric_model": "homography"
}
```

### POST /api/v1/jobs/calibration

```json
{
  "image_ids": ["cal_001", "cal_002"],
  "target": "checkerboard",
  "columns": 8,
  "rows": 6,
  "square_size_mm": 25,
  "distortion_model": "radial-tangential"
}
```

### GET /api/v1/jobs/{jobId}

```json
{
  "id": "job_456",
  "state": "processing",
  "stage": "feature_detection",
  "progress": 68,
  "started_at": "2026-12-10T07:36:00Z",
  "finished_at": null,
  "error": null
}
```

### GET /api/v1/jobs/{jobId}/result

Returns stage-specific result data, artifact URLs, report URL, and checksum. The endpoint must return `409` until the job succeeds or fails.

### Shared job states

| State | API meaning |
|---|---|
| `queued` | Accepted and waiting for worker capacity |
| `processing` | One named stage is active |
| `succeeded` | Required stages completed and result validation passed |
| `failed` | Job could not produce usable output |
| `cancelled` | User or system cancelled the job |

Error responses must use a stable structure:

```json
{
  "error": {
    "code": "INVALID_CALIBRATION_TARGET",
    "message": "Rows and columns must be positive integers",
    "field": "rows",
    "details": {}
  }
}
```

## 7. Test cases

| Test ID | Feature | Input/precondition | Steps | Expected result | Pass/fail condition | Priority |
|---|---|---|---|---|---|---|
| TC-IP-001 | Validation | Valid JPEG, PNG, TIFF, and WebP | Upload each file | 200/202 and accepted status | All supported formats decode and return metadata | P0 |
| TC-IP-002 | Validation | Text file renamed `.jpg` | Upload file | HTTP 400 or 415 | File signature is detected and no job is created | P0 |
| TC-IP-003 | Validation | Truncated JPEG | Upload file | HTTP 400 | Decoder rejection is specific and recoverable | P0 |
| TC-IP-004 | Validation | File exactly at size limit | Upload file | Accepted | Boundary input succeeds | P0 |
| TC-IP-005 | Validation | File one byte over size limit | Upload file | HTTP 413 | Oversize input is rejected before processing | P0 |
| TC-IP-006 | Metadata | EXIF orientations 1-8 | Upload and retrieve metadata | Normalized orientation and dimensions | All 8 fixtures render with matching up direction | P0 |
| TC-IP-007 | Preprocessing | 8000x6000 image with max dimension 4096 | Submit preprocessing job | 4096x3072 or equivalent aspect ratio | Dimensions and aspect ratio meet configured rules | P1 |
| TC-IP-008 | Feature detection | Highly textured 12 MP fixture | Run detection | Count and descriptors returned | Count meets approved fixture minimum | P1 |
| TC-IP-009 | Feature detection | Blank white image | Run detection | Succeeded or explicit no-feature state | No crash and no false high-confidence output | P0 |
| TC-IP-010 | Feature matching | Two synthetic overlapping views | Run matching | Inliers and homography returned | Geometric inlier threshold passes | P0 |
| TC-IP-011 | Feature matching | Two unrelated photographs | Run matching | Rejected or low-confidence match | No successful match without required inliers | P0 |
| TC-IP-012 | Calibration | Synthetic checkerboard set | Submit calibration | 3x3 matrix, coefficients, RMS error | RMS and matrix exist and match synthetic tolerance | P0 |
| TC-IP-013 | Calibration | Two blurred calibration views | Submit calibration | Review/fail result | No `good` quality result | P0 |
| TC-IP-014 | Calibration | Invalid rows/columns | Submit calibration | HTTP 422 | No calibration job or result is created | P0 |
| TC-IP-015 | Calibration | Unsupported target | Submit calibration | HTTP 422 | Stable validation error returned | P1 |
| TC-IP-016 | Calibration quality | Known low reprojection-error fixture | Submit calibration | `good` or approved quality state | Threshold logic is deterministic | P0 |
| TC-IP-017 | Calibration quality | Known high reprojection-error fixture | Submit calibration | `review` or `failed` | No false pass | P0 |
| TC-IP-018 | Reference measurement | Calibrated 100 mm synthetic target | Select endpoints 100 mm apart | Distance near 100 mm | Relative error <= 2% for approved synthetic fixture | P1 |
| TC-IP-019 | Reports | Successful and failed jobs | Retrieve reports | Stage, timing, parameters, result/error | Reports pass JSON schema and persist | P1 |
| TC-IP-020 | API | 1000 valid metadata requests | Run integration batch | Stable HTTP responses | 99.9% success excluding explicitly induced failures | P1 |
| TC-IP-021 | Async API | Long calibration job | Poll status | Queued to processing to terminal state | UI/API never claim success before terminal result | P0 |
| TC-IP-022 | Retry/recovery | Worker or storage failure injected | Submit, fail, retry when safe | Stable job state and artifact integrity | No duplicate success or orphaned result | P0 |
| TC-IP-023 | Frontend | Upload invalid and valid files | Use browser workflow | Per-file feedback and valid preview | Invalid files do not block valid files | P0 |
| TC-IP-024 | Frontend | Cancel running job | Start and cancel job | UI reaches cancelled state | API and UI no later terminal success appears | P1 |

## 8. Two-developer work division

### Developer 1 - Backend and Computer Vision

- Image validation and metadata extraction.
- EXIF normalization and preprocessing.
- Feature detection and descriptor extraction.
- Pairwise feature matching and geometric verification.
- Camera calibration, intrinsic/extrinsic parameters, distortion coefficients, reprojection error.
- Asynchronous jobs, storage, API integration, and result persistence.
- Backend unit, synthetic image, API contract, and integration tests.

### Developer 2 - Frontend and Integration

- Upload, drag/drop, image preview, validation feedback.
- Metadata and preprocessing controls.
- Progress and job-status views.
- Calibration interface and target/reference input.
- Intrinsic, distortion, reprojection, and quality visualization.
- Reference measurement interaction.
- Processing report and error/retry views.
- Frontend component and browser tests.

### Shared interfaces

Both developers should agree on:

- Stable image and job identifiers.
- Job-state enum and result schemas.
- API routes and error structure.
- Image MIME and metadata fields.
- Calibration result units and quality thresholds.
- Mock API fixtures and representative success/failure responses.

The frontend can proceed with mock data immediately; the backend can proceed independently with fixture and API tests.

## 9. Definition of Done

### Functional

- [ ] Supported valid files are accepted and metadata is extracted.
- [ ] Invalid/corrupt files are rejected without stale state or data loss.
- [ ] Preprocessing is deterministic and preserves originals.
- [ ] Feature detection and matching produce persisted, validated results.
- [ ] Camera calibration returns matrix, distortion, reprojection error, and quality status.
- [ ] Reference measurement uses calibrated physical units.
- [ ] Processing reports expose stages and failures.

### Frontend

- [ ] Upload, preview, metadata, processing, calibration, results, measurement, and error flows are implemented.
- [ ] Progress and terminal states are clear.
- [ ] Layout is usable at the documented supported viewport sizes.
- [ ] Automated browser tests cover success and failure flows.

### Backend

- [ ] APIs and schemas are documented and contract-tested.
- [ ] Expensive operations use asynchronous jobs.
- [ ] Jobs persist terminal results and recover safely.
- [ ] Storage, worker, and API failures are handled.
- [ ] Calibration and matching reject untrustworthy results.

### Testing

- [ ] Normal, edge, invalid, timeout, cancellation, and recovery tests exist.
- [ ] Synthetic calibration fixtures and known reprojection-error fixtures are included.
- [ ] Automated tests run through a documented command.
- [ ] Coverage and benchmarks distinguish measured results from engineering targets.

### Documentation

- [ ] API contract and example payloads are documented.
- [ ] Supported formats and calibration targets are documented.
- [ ] Quality thresholds and units are documented.
- [ ] Setup and test commands are documented.

### Integration

- [ ] Frontend and backend use deployed/mock contract consistently.
- [ ] Terminal success is not shown until persisted validation succeeds.
- [ ] Sprint 4 handoff artifacts exist and are verifiable.

## 10. Sprint 4 handoff

Sprint 3 must deliver the following to Sprint 4:

1. Validated, normalized photograph set.
2. Original and normalized image manifests with stable identifiers and hashes.
3. Metadata including dimensions, EXIF orientation, source, timestamp, and available camera information.
4. Preprocessing report and optional distortion-corrected derivatives.
5. Feature descriptors or stable artifact references.
6. Pairwise feature match manifests with geometric verification and confidence.
7. Camera parameters when calibration exists:
   - 3x3 intrinsic matrix.
   - Distortion model and coefficients.
   - Extrinsic estimates where available.
   - Reprojection error and quality state.
8. Processing report and failure log.
9. API/export manifest mapping all artifact types to stable file references.

The handoff is incomplete if any artifact is missing its image identifier, calibration applicability, units, schema version, or generation status.
