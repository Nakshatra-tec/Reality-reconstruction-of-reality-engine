from __future__ import annotations

from dataclasses import dataclass, field
from math import atan2, degrees, hypot


@dataclass
class Track:
    track_id: int
    center: tuple[float, float]
    missed_frames: int = 0
    points: list[dict[str, float | int]] = field(default_factory=list)


class CentroidTracker:
    def __init__(self, max_distance: float = 80, max_missed_frames: int = 8) -> None:
        self.max_distance = max_distance
        self.max_missed_frames = max_missed_frames
        self.tracks: dict[int, Track] = {}
        self.completed_tracks: list[Track] = []
        self.next_id = 1

    def update(
        self,
        detections: list[dict[str, float | int]],
        frame_index: int,
        timestamp: float,
        sample: bool,
    ) -> list[dict[str, float | int]]:
        candidates: list[tuple[float, int, int]] = []
        for track_id, track in self.tracks.items():
            track.missed_frames += 1
            if track.missed_frames > self.max_missed_frames:
                continue
            for detection_index, detection in enumerate(detections):
                distance = hypot(
                    track.center[0] - float(detection["x"]),
                    track.center[1] - float(detection["y"]),
                )
                if distance <= self.max_distance:
                    candidates.append((distance, track_id, detection_index))

        candidates.sort()
        matched_tracks: set[int] = set()
        matched_detections: set[int] = set()
        assignments: dict[int, int] = {}
        for _, track_id, detection_index in candidates:
            if track_id not in matched_tracks and detection_index not in matched_detections:
                assignments[detection_index] = track_id
                matched_tracks.add(track_id)
                matched_detections.add(detection_index)

        for detection_index, detection in enumerate(detections):
            track_id = assignments.get(detection_index)
            if track_id is None:
                track_id = self.next_id
                self.next_id += 1
                self.tracks[track_id] = Track(track_id, (float(detection["x"]), float(detection["y"])))

            track = self.tracks[track_id]
            track.center = (float(detection["x"]), float(detection["y"]))
            track.missed_frames = 0
            if sample:
                point: dict[str, float | int] = {
                    "frame_index": frame_index,
                    "time": round(timestamp, 4),
                    "x": round(track.center[0], 2),
                    "y": round(track.center[1], 2),
                    "vx": 0.0,
                    "vy": 0.0,
                    "speed": 0.0,
                    "direction": 0.0,
                }
                if track.points:
                    previous = track.points[-1]
                    elapsed = timestamp - float(previous["time"])
                    if elapsed > 0:
                        vx = (track.center[0] - float(previous["x"])) / elapsed
                        vy = (track.center[1] - float(previous["y"])) / elapsed
                        point.update(
                            vx=round(vx, 2),
                            vy=round(vy, 2),
                            speed=round(hypot(vx, vy), 2),
                            direction=round(degrees(atan2(vy, vx)), 2),
                        )
                track.points.append(point)
            detection["track_id"] = track_id

        expired = [
            track_id
            for track_id, track in self.tracks.items()
            if track.missed_frames > self.max_missed_frames
        ]
        for track_id in expired:
            self.completed_tracks.append(self.tracks.pop(track_id))

        return detections
