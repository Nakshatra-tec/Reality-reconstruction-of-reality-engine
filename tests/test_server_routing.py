from server import backend_for


def test_api_paths_go_to_the_right_backend():
    assert backend_for("/api/v1/images") == "calibration"
    assert backend_for("/api/v1/jobs/abc/result") == "calibration"
    assert backend_for("/api/analyze-video") == "dynamic"
    assert backend_for("/api/jobs") == "reconstruction"
    assert backend_for("/api/jobs/123/files/x.ply") == "reconstruction"
    assert backend_for("/api/health") == "reconstruction"


def test_pages_are_not_api():
    for path in ("/", "/calibration/", "/dynamic/", "/workspace/app.js", "/apiary"):
        assert backend_for(path) is None
