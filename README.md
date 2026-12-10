# Reality Reconstruction Engine

Reality Reconstruction Engine is a collection of local-first tools for turning image and video evidence into inspectable digital reconstructions. The repository currently brings together evidence inspection and calibration, static photogrammetry, geometry viewing, dynamic-motion analysis, and scientific validation.

All modules run together from one server (`server.py`) behind a single start page. Each module keeps its own frontend and can still be run on its own. The repository-root interface is a standalone workspace prototype, while the processing workflows run in their corresponding module.

## Run the whole application (one server, one address)

Every module now runs together behind `server.py` at **http://127.0.0.1:8000**.

One-time setup, in PowerShell from the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm.cmd run build        # installs and builds the three React apps
```

Start it:

```powershell
.\.venv\Scripts\python.exe server.py
```

If port 8000 is already in use, run `$env:PORT = 8080` first and open http://127.0.0.1:8080 instead.

Open http://127.0.0.1:8000. The start page links to every module and shows whether each one is ready:

| Address | Module | Backend |
|---|---|---|
| `/workspace/` | Final interface | none |
| `/calibration/` | Sprint 3 image processing and calibration | Flask, `/api/v1/*` |
| `/static-reconstruction/` | Sprint 4 static 3D reconstruction (COLMAP) | FastAPI, `/api/jobs*`, `/api/health` |
| `/dynamic/` | Dynamic video reconstruction | FastAPI, `/api/analyze-video` |
| `/geometry/` | Geometry viewer | none |
| `/validation/` | Scientific validation dashboard | none |
| `/home/`, `/shell/` | Home screen, workspace shell | none |

Static reconstruction still needs COLMAP installed (see below). Rerun `npm.cmd run build` after you change any React app.
Tests: `.\.venv\Scripts\python.exe -m pytest tests backend\tests`.

The sections below describe each module and how to run it on its own.

## Architecture and modules

| Module | Purpose | Main technologies |
| --- | --- | --- |
| Root workspace (`index.html`, `styles.css`, `app.js`) | Standalone reconstruction workspace interface and interactive viewport prototype | HTML, CSS, JavaScript, Canvas |
| Home screen (`apps/home-screen`) | Project entry screen | HTML |
| Reconstruction shell (`apps/reconstruction-shell`) | Workspace layout and reconstruction panels | HTML, CSS, JavaScript |
| Sprint 3 image processing (`app.py`, `apps/sprint3-image-processing`) | Local image upload, quality checks, preprocessing, feature/match operations, and camera calibration APIs and UI | Flask, OpenCV, NumPy, Pillow; browser JavaScript |
| Sprint 4 static reconstruction (`backend`, `frontend`) | Local COLMAP jobs for feature extraction, matching, camera estimation, bundle adjustment, sparse output, and a separate dense PatchMatch stage; inspect job results and PLY output | FastAPI, Python, COLMAP; React, TypeScript, Vite, Three.js |
| Geometry viewer (`apps/geometry-viewer`) | Separate interactive geometry and point-cloud viewing application | React, Three.js, React Three Fiber, Drei, Vite |
| Dynamic reconstruction (`apps/dynamic-reconstruction`) | Analyze fixed-camera video, detect and track moving foreground objects, and review image-space motion | FastAPI, OpenCV, NumPy; React, TypeScript, Vite |
| Scientific validation (`apps/validation-dashboard`) | Compare measurements and calculate reconstruction-quality statistics | Node.js, browser JavaScript |

Sprint 3's documented acceptance scope is in [`SPRINT3_PART2_ACCEPTANCE_CRITERIA.md`](SPRINT3_PART2_ACCEPTANCE_CRITERIA.md). Sprint 4 keeps uploaded images, job records, logs, and outputs locally under `.reconstruction-data\` by default. Its API persists job metadata as JSON; the frontend polls job status and displays available results.

## Main workflows

### Image inspection and calibration (Sprint 3)

Open the image-processing UI, upload supported photographs, inspect validation and image-quality feedback, then run available preprocessing, feature, matching, or checkerboard-calibration jobs. The Flask API exposes versioned routes under `/api/v1`.

### Static 3D reconstruction (Sprint 4)

Upload overlapping images, configure and run a COLMAP job, monitor its stages, and inspect camera poses and verified sparse results. Dense reconstruction is a separate PatchMatch stage and is currently blocked in the reference run; see [Current status and limitations](#current-status-and-limitations) before treating a job as a complete reconstruction.

### Dynamic reconstruction (Sprint 6)

Upload a fixed-camera video to the module's local API. The workflow samples frames, uses background subtraction and centroid association to track foreground motion, then presents frame overlays, trajectories, and image-space velocity estimates. This is motion analysis, not a metric 3D dynamic reconstruction.

### Scientific validation (Sprint 7)

Use the dashboard's geometry and uncertainty calculations to compare measurements and review reconstruction-quality indicators. Its calculation tests are run with Node's built-in test runner.

## Requirements and dependencies

- Windows PowerShell examples are provided below; the modules can also be run in compatible environments.
- Python 3.10+ and Node.js are required by the Python and JavaScript applications.
- Sprint 3 uses the root `requirements.txt` (Flask, Pillow, NumPy, OpenCV).
- Sprint 4 uses `backend\requirements-dev.txt` / `backend\requirements.txt` (FastAPI, Uvicorn, Pillow, and psutil) and the lockfile in `frontend`. COLMAP must be installed separately and available on `PATH`, or configured with `COLMAP_EXECUTABLE`.
- Sprint 4's dense PatchMatch stage requires a CUDA-capable GPU and compatible NVIDIA driver supported by the installed COLMAP build. Standard COLMAP does not provide a CPU PatchMatch fallback.
- The geometry viewer and dynamic-reconstruction frontend have independent npm manifests and lockfiles. Install their dependencies from their respective module directories.
- The validation dashboard uses Node.js built-ins and does not require third-party npm runtime packages.

The root `requirements.txt` installs everything the combined server needs. If you run a module on its own, you can still use that module's own requirements file in a separate environment.

## Run locally

### Repository-root workspace prototype

From the repository root, serve the static files:

```powershell
python -m http.server 4173
```

Open `http://127.0.0.1:4173`. This is a UI prototype; it does not itself run the reconstruction pipelines.

### Sprint 3 image processing and calibration

From the repository root:

```powershell
python -m venv .venv-sprint3
.\.venv-sprint3\Scripts\python.exe -m pip install -r requirements.txt
.\.venv-sprint3\Scripts\python.exe -m flask --app app run --host 127.0.0.1 --port 5000
```

Open `http://127.0.0.1:5000`.

### Sprint 4 static 3D reconstruction

Install backend and frontend dependencies from the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
npm.cmd --prefix frontend ci
```

If COLMAP is not on `PATH`, set its executable before starting the API:

```powershell
$env:COLMAP_EXECUTABLE = "C:\path\to\COLMAP\bin\colmap.exe"
```

Start the backend and frontend in separate PowerShell terminals, both from the repository root:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

```powershell
npm.cmd --prefix frontend run dev
```

Open the Vite URL printed in the frontend terminal (normally `http://127.0.0.1:5173`). The Vite development server proxies API requests to the backend at `http://127.0.0.1:8000`.

### Geometry viewer

```powershell
Set-Location apps\geometry-viewer
npm.cmd ci
npm.cmd run dev
```

### Dynamic reconstruction

Start its backend from the repository root:

```powershell
Set-Location apps\dynamic-reconstruction
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

In another terminal:

```powershell
Set-Location apps\dynamic-reconstruction\frontend
npm.cmd ci
npm.cmd run dev
```

### Scientific validation dashboard

```powershell
Set-Location apps\validation-dashboard
npm.cmd start
```

The local server prints the URL to open.

## Checks

Run checks from each module's directory as applicable:

```powershell
# Sprint 3 API tests (from repository root, after installing requirements.txt)
.\.venv-sprint3\Scripts\python.exe -m pytest tests

# Sprint 4 backend tests and frontend production build (from repository root)
.\.venv\Scripts\python.exe -m pytest backend\tests
npm.cmd --prefix frontend run build

# Geometry viewer production build and source lint
Set-Location apps\geometry-viewer
npm.cmd run build
npm.cmd run lint

# Dynamic reconstruction backend tests (from apps\dynamic-reconstruction)
Set-Location apps\dynamic-reconstruction
.\.venv\Scripts\python.exe -m pytest backend\tests

# Scientific validation tests (from apps\validation-dashboard)
Set-Location apps\validation-dashboard
npm.cmd test
```

## Current status and limitations

- **Sprint 4 is incomplete.** In the recorded South Building reference run, COLMAP registered 128/128 images, exported 84,514 sparse points, and measured 0.611 px mean reprojection error. Dense PatchMatch Stereo did not complete: COLMAP 4.2.1 exited on Windows with code `0xC0000409`, and Windows Error Reporting recorded a BEX64 crash in `ucrtbase.dll`. No dense point cloud was produced.
- The cause of the PatchMatch crash has not been established; GPU out-of-memory was not demonstrated. Sparse output remains available and verified for that job, while the job is failed and the dense stage is blocked. Do not treat sparse output or a missing dense PLY as a successful dense reconstruction.
- Sprint 4's reference acceptance targets—including at least 10,000 dense points and successful job completion—remain unmet. The original run's full console output was not retained; only its final 500-line tail is available. The project does not install or switch COLMAP builds automatically.
- `server.py` runs every module from one address, but the modules do not yet share a session or data model, and results are not handed off automatically from one module to the next.
- Sprint 6 tracking assumes a mostly stationary camera; camera motion, shadows, and overlapping objects can affect foreground detection. Velocity and direction are image-space estimates.
- Sprint 3's acceptance criteria document is a specification; its presence is not by itself evidence that every listed criterion is met.

For the COLMAP reference dataset and workflow background, see the [South Building dataset](https://colmap.github.io/datasets.html) and [COLMAP tutorial](https://colmap.github.io/tutorial.html).

