# Reality Reconstruction Engine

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

The per-module instructions below still work if you want to run a single module on its own.


This repository integrates the completed interface and reconstruction implementations produced across the coordinated engineering sessions.

## Integrated applications

- **Final interface:** `index.html` at the repository root
- **Sprint 3 image processing and camera calibration:** `apps/sprint3-image-processing/index.html`
- **Home screen:** `apps/home-screen/index.html`
- **Reconstruction workspace shell:** `apps/reconstruction-shell/index.html`
- **React/Three.js geometry viewer:** `apps/geometry-viewer`
- **React/FastAPI/OpenCV dynamic reconstruction:** `apps/dynamic-reconstruction`
- **Scientific validation dashboard:** `apps/validation-dashboard`
- **Static 3D reconstruction (Sprint 4):** `backend` and `frontend` at the repository root

## Run the final interface

Open `index.html` directly or serve the repository:

```powershell
python -m http.server 4173
```

Then open `http://127.0.0.1:4173`.

## Run the other applications

### Reconstruction workspace shell

Open `apps/reconstruction-shell/index.html` directly.

### Static 3D reconstruction (Sprint 4)

The React/TypeScript frontend and Python/FastAPI backend implement local COLMAP jobs for feature extraction, matching and geometric verification, camera estimation and bundle adjustment, sparse export, and dense reconstruction. Jobs persist under `.reconstruction-data\<job-id>\job.json`; interrupted jobs can be retried from retained input images. Outputs include COLMAP models, camera poses, metadata and PLY files. The Three.js viewer loads sparse and dense PLYs separately.

Each job writes a sanitized COLMAP command/output log to `results\colmap-console.log`; the UI retains the last 500 lines. If PatchMatch fails after sparse export, the job remains failed, the dense stage is marked blocked, and verified sparse outputs remain available. A missing dense PLY is not treated as a successful reconstruction.

#### Current reference-run status

The South Building run registered 128/128 images, exported 84,514 sparse points, and measured 0.611 px mean reprojection error. Dense PatchMatch Stereo is blocked after COLMAP 4.2.1 exited with Windows code `0xC0000409`; Windows Error Reporting recorded a BEX64 crash in `ucrtbase.dll`. No dense point cloud was produced. The underlying cause is not established, and GPU out-of-memory was not demonstrated.

The job is failed, the sparse reconstruction is marked verified, and the dense stage is blocked. **Sprint 4 remains incomplete:** the dense-output and successful-completion acceptance targets below have not passed. These results do not establish that dense reconstruction is functional. The original run's complete console output was not retained; only its final 500-line tail is available. This change does not install or switch COLMAP builds. The local reconstruction data is excluded from this source PR.

#### Requirements and Windows setup

- Python 3.10 or newer
- Node.js 20 or newer
- COLMAP installed locally and available as `colmap` on `PATH`
- A CUDA-capable GPU and compatible NVIDIA driver for COLMAP PatchMatch dense reconstruction. Feature extraction and matching can use CPU; standard COLMAP has no CPU PatchMatch fallback.

Uploads and output files stay on the local machine in `.reconstruction-data\`.

From the repository root in PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
npm.cmd --prefix frontend install
```

If COLMAP is not on `PATH`, set `COLMAP_EXECUTABLE` before starting the backend:

```powershell
$env:COLMAP_EXECUTABLE = "C:\path\to\COLMAP\bin\colmap.exe"
```

Start the backend and frontend in separate terminals:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

```powershell
npm.cmd --prefix frontend run dev
```

Open the Vite address, normally `http://127.0.0.1:5173`.

#### Checks

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests
npm.cmd --prefix frontend run build
```

The public [COLMAP South Building dataset](https://colmap.github.io/datasets.html) contains 128 images and is the reference set. The acceptance targets remain at least 103 registered images, mean reprojection error at or below 1.0 pixel, at least 1,000 sparse points, at least 10,000 dense points, valid non-empty PLY/model exports, and completion within 60 minutes on the designated CUDA laptop. Record actual wall time and peak process/GPU memory for each reference run; hardware/resource values are measurements rather than universal guarantees. COLMAP's [tutorial](https://colmap.github.io/tutorial.html) documents feature extraction, matching with geometric verification, incremental SfM, and dense MVS stages.

### Geometry viewer

```powershell
Set-Location apps/geometry-viewer
npm install
npm run dev
npm run build
npm run lint
```

### Dynamic reconstruction

```powershell
Set-Location apps/dynamic-reconstruction
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

In a second terminal:

```powershell
Set-Location apps/dynamic-reconstruction/frontend
npm install
npm run dev
```

Backend tests:

```powershell
Set-Location apps/dynamic-reconstruction
.\.venv\Scripts\python.exe -m pytest backend/tests
```

### Scientific validation dashboard

```powershell
Set-Location apps/validation-dashboard
npm install
npm start
npm test
```
