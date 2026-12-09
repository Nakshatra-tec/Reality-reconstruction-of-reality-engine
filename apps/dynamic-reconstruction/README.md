# Reality Reconstruction Engine

Dynamic Reconstruction analyzes a fixed-camera video, extracts sampled frames, detects moving foreground objects, tracks their centroids, and estimates image-space velocity and direction.

## Requirements

- Python 3.10+
- Node.js 20+
- OpenCV codec support for the uploaded video's format

## Run locally

Install the Python dependencies and start the API from the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

In another terminal, install the UI dependencies and start Vite:

```powershell
Set-Location frontend
npm.cmd install
npm.cmd run dev
```

Open the local URL printed by Vite. The development server proxies `/api` requests to the FastAPI server on port 8000.

## Workflow

Upload an MP4, MOV, or WebM clip (maximum 200 MB). The API decodes each source frame, applies MOG2 background subtraction, filters foreground contours, and associates detections between frames using nearest-centroid matching. Results include sampled frame timestamps and boxes, per-object trajectories, and velocity components, speed, and direction in pixels per second. Processing is limited to 30,000 source frames per upload.

The interface keeps playback in the browser and renders the analysis as an SVG tracking overlay, clickable frame timeline, playback controls, motion summary, and top-down trajectory graph. The upload is processed locally by the API; no video is sent to a third-party service.

Motion segmentation is designed for a mostly stationary camera and works best when tracked objects move against a relatively static background. It detects foreground motion rather than semantic object classes, so camera motion, shadows, or overlapping objects may affect the results.

## Checks

```powershell
python -m pytest backend\tests
Set-Location frontend
npm.cmd run build
```
