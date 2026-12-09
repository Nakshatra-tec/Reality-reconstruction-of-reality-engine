from app.tracking import CentroidTracker


def test_tracker_keeps_identity_and_estimates_velocity() -> None:
    tracker = CentroidTracker(max_distance=20)
    first = tracker.update([{"x": 10, "y": 5}], 0, 0.0, True)
    second = tracker.update([{"x": 16, "y": 9}], 1, 2.0, True)

    assert first[0]["track_id"] == second[0]["track_id"]
    point = tracker.tracks[1].points[-1]
    assert point["vx"] == 3.0
    assert point["vy"] == 2.0
    assert point["speed"] == 3.61


def test_tracker_assigns_new_identity_after_distance_limit() -> None:
    tracker = CentroidTracker(max_distance=5)
    tracker.update([{"x": 0, "y": 0}], 0, 0.0, True)
    detections = tracker.update([{"x": 100, "y": 100}], 1, 1.0, True)

    assert detections[0]["track_id"] == 2
