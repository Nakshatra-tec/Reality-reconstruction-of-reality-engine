# Reality Reconstruction Engine

Local photogrammetry workspace for turning overlapping photographs into sparse and dense 3D reconstructions with COLMAP.

## Sprint 4: Static 3D Reconstruction

The app has a React/TypeScript frontend and a Python/FastAPI backend. It creates durable, cancellable local jobs; configures COLMAP SIFT extraction, feature matching/geometric verification, camera estimation and bundle adjustment; exports sparse and dense point clouds, COLMAP models, camera poses and metadata; and previews both clouds in the Three.js viewer.

Job metadata is saved under `.reconstruction-data\<job-id>\job.json`, so completed jobs and processing outcomes survive browser refreshes and API restarts. If the API restarts during a running job, it marks that job interrupted and offers a retry using its retained input images.

Each job retains the complete sanitized COLMAP command/output in `results\colmap-console.log`; the UI keeps only the most recent 500 lines. If dense PatchMatch fails after sparse export, the overall job remains failed, the dense stage is marked blocked, and verified sparse models, camera poses, point cloud, and metadata remain available. A missing dense PLY is never treated as a successful reconstruction.

### Current reference-run status

The Sprint 4 South Building run verified sparse reconstruction: 128/128 images registered, 84,514 sparse points exported, and 0.611 px mean reprojection error. Dense PatchMatch Stereo is blocked after COLMAP 4.2.1 exited with Windows code `0xC0000409`; Windows Error Reporting recorded a BEX64 failure in `ucrtbase.dll`. No dense point cloud was produced. The underlying cause is not established.

The job remains failed with the dense stage marked `blocked`; its sparse result is marked verified and remains available. Sprint 4 is incomplete: the dense-output and successful-completion acceptance targets below have not passed. This status is not evidence that dense reconstruction is functional. The original run's complete console output was not retained; only the last 500 lines are available. No alternate COLMAP build or installation is included or claimed by this project state.

## Requirements

- Python 3.10 or newer
- Node.js 20 or newer
- [COLMAP installed locally](https://colmap.github.io/install.html) and available as `colmap` on `PATH`
- A CUDA-capable GPU and compatible NVIDIA driver are required for COLMAP PatchMatch dense reconstruction. Feature extraction and matching can use CPU; standard COLMAP does not provide a CPU PatchMatch fallback.

Uploads and output files are stored locally in `.reconstruction-data\`. The app does not upload project data to a hosted service.

## Windows setup

From the repository root in PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
npm.cmd --prefix frontend install
```

Install a CUDA-enabled COLMAP Windows release. Set `COLMAP_EXECUTABLE` to the full path of `bin\colmap.exe` before starting the backend if it is not on `PATH`:

```powershell
$env:COLMAP_EXECUTABLE = "C:\path\to\COLMAP\bin\colmap.exe"
```

The backend validates uploads as real JPEG/PNG/TIFF images, enforces a combined 500 MB upload cap, and stores each job's images, model files and outputs under its unique ID. Outputs include `sparse_point_cloud.ply`, `dense_point_cloud.ply`, binary and text COLMAP models, `camera_poses.csv`, and `reconstruction_metadata.json`.

The job UI reports per-stage status/progress, elapsed time, registered images/camera models, verified image pairs, reprojection error, warnings, and sampled peak process RAM/GPU memory. The viewer can load sparse and dense PLYs separately in Web Workers, report their point counts and dimensions, and control visibility, point size, orbit, pan, zoom, reset and fit-to-view.

Start the backend and frontend in separate PowerShell terminals:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

```powershell
npm.cmd --prefix frontend run dev
```

Open the local address printed by Vite (normally `http://127.0.0.1:5173`). The backend health indicator reports whether COLMAP was found when the API started.

## Checks

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests
npm.cmd --prefix frontend run build
```

The public [COLMAP South Building dataset](https://colmap.github.io/datasets.html) contains 128 images and is the documented end-to-end reference set. The acceptance targets are at least 103 registered images, mean reprojection error at or below 1.0 pixel, at least 1,000 sparse points, at least 10,000 dense points, valid non-empty PLY/model exports, and completion within 60 minutes on the designated CUDA laptop. Record actual wall time and peak process/GPU memory for each reference run; hardware/resource values are measurements rather than universal guarantees. COLMAP's [tutorial](https://colmap.github.io/tutorial.html) documents feature extraction, matching with geometric verification, incremental SfM, and dense MVS stages.
