# Reality Reconstruction Engine

This repository integrates the completed interface and reconstruction implementations produced across the coordinated engineering sessions.

## Integrated applications

- **Final interface:** `index.html` at the repository root
- **Sprint 3 image processing and camera calibration:** `apps/sprint3-image-processing/index.html`
- **Home screen:** `apps/home-screen/index.html`
- **Reconstruction workspace shell:** `apps/reconstruction-shell/index.html`
- **React/Three.js geometry viewer:** `apps/geometry-viewer`
- **React/FastAPI/OpenCV dynamic reconstruction:** `apps/dynamic-reconstruction`
- **Scientific validation dashboard:** `apps/validation-dashboard`

## Run the final interface

Open `index.html` directly or serve the repository:

```powershell
python -m http.server 4173
```

Then open `http://127.0.0.1:4173`.

## Run the other applications

### Reconstruction workspace shell

Open `apps/reconstruction-shell/index.html` directly.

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
