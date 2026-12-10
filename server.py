"""Reality Reconstruction Engine - single application server.

Runs every module of the project behind ONE address (http://127.0.0.1:8000):

    /                         Portal (start page linking every module)
    /workspace/               Final interface (index.html at the repo root)
    /home/                    Home screen
    /shell/                   Reconstruction workspace shell
    /calibration/             Sprint 3 image processing + camera calibration  (Flask API /api/v1/*)
    /static-reconstruction/   Sprint 4 static 3D reconstruction (COLMAP)      (FastAPI /api/jobs*, /api/health)
    /dynamic/                 Dynamic (video) reconstruction                   (FastAPI /api/analyze-video)
    /geometry/                Geometry viewer (React/Three.js)
    /validation/              Scientific validation dashboard

Start it with:  python server.py
"""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

from starlette.applications import Starlette
try:
    from a2wsgi import WSGIMiddleware  # recommended bridge for the Flask module
except ImportError:  # fall back to Starlette's built-in (deprecated) bridge
    from starlette.middleware.wsgi import WSGIMiddleware
from starlette.responses import FileResponse, HTMLResponse, JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# Built React apps: (url prefix, dist folder, title)
REACT_APPS = [
    ("/static-reconstruction", ROOT / "frontend" / "dist", "Static 3D reconstruction"),
    ("/dynamic", ROOT / "apps" / "dynamic-reconstruction" / "frontend" / "dist", "Dynamic reconstruction"),
    ("/geometry", ROOT / "apps" / "geometry-viewer" / "dist", "Geometry viewer"),
]

# Plain HTML apps that need no build step: (url prefix, folder)
STATIC_APPS = [
    ("/home", ROOT / "apps" / "home-screen"),
    ("/shell", ROOT / "apps" / "reconstruction-shell"),
    ("/calibration", ROOT / "apps" / "sprint3-image-processing"),
    ("/validation", ROOT / "apps" / "validation-dashboard"),
]

# Which backend owns which /api path.
#   "calibration"    -> Flask app in app.py            (/api/v1/...)
#   "dynamic"        -> apps/dynamic-reconstruction     (/api/analyze-video)
#   "reconstruction" -> backend/app (COLMAP jobs)       (/api/jobs..., /api/health)
def backend_for(path: str) -> str | None:
    if path == "/api/v1" or path.startswith("/api/v1/"):
        return "calibration"
    if path == "/api/analyze-video" or path.startswith("/api/dynamic/"):
        return "dynamic"
    if path.startswith("/api/"):
        return "reconstruction"
    return None


def _load_dynamic_app():
    """Load apps/dynamic-reconstruction/backend/app as package 'dynamic_reconstruction'.

    It is also called 'app' on disk, which would clash with the root app.py
    and with backend/app, so it is loaded under its own name.
    """
    package_dir = ROOT / "apps" / "dynamic-reconstruction" / "backend" / "app"
    spec = importlib.util.spec_from_file_location(
        "dynamic_reconstruction", package_dir / "__init__.py", submodule_search_locations=[str(package_dir)]
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules["dynamic_reconstruction"] = module
    spec.loader.exec_module(module)
    from dynamic_reconstruction.main import app as dynamic_app  # noqa: E402

    return dynamic_app


def _load_backends() -> dict:
    backends: dict = {}
    errors: dict = {}

    try:
        from backend.app.main import app as reconstruction_app

        backends["reconstruction"] = reconstruction_app
    except Exception as exc:  # keep the rest of the app usable
        errors["reconstruction"] = repr(exc)

    try:
        backends["dynamic"] = _load_dynamic_app()
    except Exception as exc:
        errors["dynamic"] = repr(exc)

    try:
        import app as calibration_module  # root app.py (Flask)

        backends["calibration"] = WSGIMiddleware(calibration_module.app)
    except Exception as exc:
        errors["calibration"] = repr(exc)

    return backends, errors


class ApiRouter:
    """ASGI app that forwards each /api request to the backend that owns it."""

    def __init__(self, backends: dict, errors: dict):
        self.backends = backends
        self.errors = errors

    async def __call__(self, scope, receive, send):
        path = scope["path"]
        name = backend_for(path)
        target = self.backends.get(name) if name else None
        if target is None:
            reason = self.errors.get(name, "no backend handles this path") if name else "no backend handles this path"
            response = JSONResponse({"error": f"backend '{name}' unavailable", "detail": reason}, status_code=503)
            await response(scope, receive, send)
            return
        # Sub-apps expect the full /api/... path with no mount prefix.
        inner = dict(scope)
        inner["path"] = path
        inner["root_path"] = ""
        inner["raw_path"] = path.encode()
        await target(inner, receive, send)


def _not_built_page(title: str, folder: Path) -> HTMLResponse:
    rel = folder.parent.relative_to(ROOT).as_posix()
    return HTMLResponse(
        f"""<!doctype html><meta charset="utf-8"><title>{title}</title>
<body style="font-family:system-ui;max-width:640px;margin:60px auto;padding:0 16px">
<h1>{title} isn't built yet</h1>
<p>Run <code>npm run build</code> in the repository root once (it builds every React app),
then reload this page.</p><p>Or build only this one: <code>npm --prefix {rel} install &amp;&amp; npm --prefix {rel} run build</code></p>
<p><a href="/">&larr; Back to the portal</a></p></body>""",
        status_code=503,
    )


def build_app():
    backends, errors = _load_backends()
    for name, err in errors.items():
        print(f"[warning] {name} backend not loaded: {err}", file=sys.stderr)

    async def portal(request):
        return FileResponse(ROOT / "portal" / "index.html")

    async def status(request):
        return JSONResponse(
            {
                "backends": {n: ("ok" if n in backends else f"error: {errors.get(n)}") for n in ("calibration", "reconstruction", "dynamic")},
                "frontends": {prefix: (dist / "index.html").is_file() for prefix, dist, _ in REACT_APPS},
            }
        )

    async def workspace_file(request):
        name = request.path_params.get("name") or "index.html"
        if name not in {"index.html", "app.js", "styles.css"}:
            return JSONResponse({"error": "not found"}, status_code=404)
        return FileResponse(ROOT / name)

    routes = [
        Route("/", portal),
        Route("/portal/status", status),
        Route("/workspace/", workspace_file),
        Route("/workspace/{name}", workspace_file),
    ]

    for prefix, dist, title in REACT_APPS:
        if (dist / "index.html").is_file():
            routes.append(Mount(prefix, app=StaticFiles(directory=dist, html=True)))
        else:
            async def missing(request, _t=title, _d=dist):
                return _not_built_page(_t, _d)

            routes.append(Route(prefix + "/{rest:path}", missing))
            routes.append(Route(prefix, missing))

    for prefix, folder in STATIC_APPS:
        routes.append(Mount(prefix, app=StaticFiles(directory=folder, html=True)))

    site = Starlette(routes=routes)
    api = ApiRouter(backends, errors)

    async def application(scope, receive, send):
        # /api/... goes to the backends; everything else to the pages.
        if scope["type"] in {"http", "websocket"} and backend_for(scope["path"]):
            await api(scope, receive, send)
        else:
            await site(scope, receive, send)

    return application


app = build_app()


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", 8000))
    print(f"Reality Reconstruction Engine running at http://127.0.0.1:{port}")
    uvicorn.run(app, host="127.0.0.1", port=port)
