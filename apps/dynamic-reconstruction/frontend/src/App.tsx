import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleHelp,
  Clapperboard,
  Crosshair,
  Gauge,
  Maximize,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Upload,
} from "lucide-react";

type TrajectoryPoint = {
  frame_index: number;
  time: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  speed: number;
  direction: number;
};

type Trajectory = { track_id: number; points: TrajectoryPoint[] };
type FrameObject = {
  track_id: number;
  x: number;
  y: number;
  bbox: [number, number, number, number];
};
type Frame = { frame_index: number; time: number; objects: FrameObject[] };
type Analysis = {
  width: number;
  height: number;
  fps: number;
  frame_count: number;
  duration: number;
  sample_stride: number;
  frames: Frame[];
  trajectories: Trajectory[];
};

const colors = ["#7c9cff", "#4fd1b5", "#ffb454", "#e987c6", "#9d8aff", "#f07878"];
const colorFor = (id: number) => colors[(id - 1) % colors.length];
const formatTime = (time: number) => {
  const minutes = Math.floor(time / 60).toString().padStart(2, "0");
  const seconds = Math.floor(time % 60).toString().padStart(2, "0");
  const tenths = Math.floor((time % 1) * 10);
  return `${minutes}:${seconds}.${tenths}`;
};

function App() {
  const [file, setFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState("");
  const [playbackRate, setPlaybackRate] = useState(1);
  const videoRef = useRef<HTMLVideoElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file) {
      setVideoUrl("");
      return;
    }
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const activeFrame = useMemo(() => {
    if (!analysis?.frames.length) return null;
    let active = analysis.frames[0];
    for (const frame of analysis.frames) {
      if (frame.time > currentTime) break;
      active = frame;
    }
    return active;
  }, [analysis, currentTime]);

  const totalTracks = analysis?.trajectories.length ?? 0;
  const maxSpeed = useMemo(() => {
    let maximum = 0;
    for (const trajectory of analysis?.trajectories ?? []) {
      for (const point of trajectory.points) maximum = Math.max(maximum, point.speed);
    }
    return maximum;
  }, [analysis]);

  const selectFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (!selected) return;
    setFile(selected);
    setAnalysis(null);
    setCurrentTime(0);
    setError("");
    setIsAnalyzing(true);

    const body = new FormData();
    body.append("file", selected);
    try {
      const response = await fetch("/api/analyze-video?frame_stride=3", { method: "POST", body });
      if (!response.ok) {
        const detail = (await response.json()) as { detail?: string };
        throw new Error(detail.detail || "Video analysis failed.");
      }
      const result = (await response.json()) as Analysis;
      setAnalysis(result);
      setDuration(result.duration);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to analyze this video.");
    } finally {
      setIsAnalyzing(false);
      event.target.value = "";
    }
  };

  const seek = (time: number) => {
    const video = videoRef.current;
    if (video) video.currentTime = time;
    setCurrentTime(time);
  };

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play();
    else video.pause();
  };

  const toggleFullscreen = () => {
    const video = videoRef.current;
    if (!video) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void video.parentElement?.requestFullscreen();
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon"><Crosshair size={19} /></div>
          <span>REALITY<span className="brand-separator">/</span>LAB</span>
          <span className="topbar-divider" />
          <span className="workspace-label">Dynamic Reconstruction</span>
        </div>
        <div className="topbar-meta"><span className="live-dot" /> LOCAL WORKSPACE <span className="version-pill">SPRINT 06</span></div>
      </header>

      <section className="page-heading">
        <div>
          <div className="eyebrow"><span>VIDEO ANALYSIS</span><span className="eyebrow-line" /></div>
          <h1>Motion reconstruction<span className="heading-period">.</span></h1>
          <p>Extract object trajectories and motion from a video sequence.</p>
        </div>
        <button className="help-button" title="Motion-based tracking detects moving foreground objects in a fixed-camera video.">
          <CircleHelp size={15} /> HOW IT WORKS
        </button>
      </section>

      {!file ? (
        <section className="empty-upload">
          <div className="upload-orbit"><div className="upload-orbit-center"><Clapperboard size={24} /></div></div>
          <h2>Start with a video</h2>
          <p>Upload a clip to extract frames, track moving objects, and reconstruct their trajectories.</p>
          <button className="primary-button" onClick={() => uploadRef.current?.click()}><Upload size={16} /> Choose video</button>
          <span className="upload-hint">MP4, MOV, WEBM · up to 200 MB</span>
        </section>
      ) : (
        <>
          <section className="analysis-grid">
            <div className="panel viewer-panel">
              <div className="panel-heading">
                <div className="panel-title"><span className="panel-index">01</span><span>Sequence viewer</span></div>
                <div className="file-name"><span className="file-status" />{file.name}</div>
              </div>
              <div className="video-stage">
                <video
                  ref={videoRef}
                  src={videoUrl}
                  onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || 0)}
                  onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onRateChange={(event) => setPlaybackRate(event.currentTarget.playbackRate)}
                />
                {analysis && (
                  <svg className="tracking-overlay" viewBox={`0 0 ${analysis.width} ${analysis.height}`} preserveAspectRatio="xMidYMid meet">
                    {analysis.trajectories.map((trajectory) => {
                      const visiblePoints = trajectory.points.filter((point) => point.time <= currentTime);
                      if (visiblePoints.length < 2) return null;
                      return <polyline key={`path-${trajectory.track_id}`} points={visiblePoints.map((point) => `${point.x},${point.y}`).join(" ")} fill="none" stroke={colorFor(trajectory.track_id)} strokeWidth={Math.max(1.5, analysis.width / 550)} strokeOpacity=".7" />;
                    })}
                    {activeFrame?.objects.map((object) => {
                      const [x, y, width, height] = object.bbox;
                      const color = colorFor(object.track_id);
                      return (
                        <g key={object.track_id}>
                          <rect x={x} y={y} width={width} height={height} rx={2} fill="none" stroke={color} strokeWidth={Math.max(2, analysis.width / 500)} />
                          <circle cx={object.x} cy={object.y} r={Math.max(3, analysis.width / 180)} fill={color} />
                          <text x={x} y={Math.max(15, y - 7)} fill={color} fontSize={Math.max(14, analysis.width / 55)} fontWeight="600">TRACK {object.track_id.toString().padStart(2, "0")}</text>
                        </g>
                      );
                    })}
                  </svg>
                )}
                {!analysis && !isAnalyzing && <div className="overlay-waiting">ANALYSIS PENDING</div>}
                {isAnalyzing && <div className="analysis-badge"><span className="spinner" /> ANALYZING MOTION</div>}
                <button className="fullscreen-button" title="Toggle fullscreen" onClick={toggleFullscreen}><Maximize size={15} /></button>
              </div>

              <div className="timeline-section">
                <div className="timeline-header"><span>FRAME TIMELINE</span><span>{analysis ? `${analysis.frames.length} SAMPLED FRAMES` : "WAITING FOR ANALYSIS"}</span></div>
                <div className="timeline-ruler">
                  {analysis?.frames.map((frame) => (
                    <button
                      key={frame.frame_index}
                      className={`frame-tick ${frame.objects.length ? "has-detection" : ""} ${Math.abs(frame.time - currentTime) < (analysis.sample_stride / analysis.fps) / 2 ? "selected" : ""}`}
                      title={`Frame ${frame.frame_index + 1} · ${formatTime(frame.time)} · ${frame.objects.length} tracks`}
                      onClick={() => seek(frame.time)}
                      aria-label={`Seek to frame ${frame.frame_index + 1}`}
                    />
                  ))}
                  {!analysis && <div className="timeline-placeholder" />}
                </div>
                <div className="scrubber-row">
                  <span className="timecode">{formatTime(currentTime)}</span>
                  <input aria-label="Seek video" type="range" min="0" max={duration || 0} step="0.01" value={Math.min(currentTime, duration || 0)} onChange={(event) => seek(Number(event.target.value))} />
                  <span className="timecode timecode-muted">{formatTime(duration)}</span>
                </div>
              </div>

              <div className="transport">
                <div className="transport-group">
                  <button className="icon-button" title="Restart" onClick={() => seek(0)}><RotateCcw size={15} /></button>
                  <button className="icon-button" title="Previous frame" onClick={() => seek(Math.max(0, currentTime - 1 / (analysis?.fps || 30)))}><SkipBack size={16} /></button>
                  <button className="play-button" title={isPlaying ? "Pause" : "Play"} onClick={togglePlayback}>{isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button>
                  <button className="icon-button" title="Next frame" onClick={() => seek(Math.min(duration, currentTime + 1 / (analysis?.fps || 30)))}><SkipForward size={16} /></button>
                  <span className="transport-time">{formatTime(currentTime)} <span>/ {formatTime(duration)}</span></span>
                </div>
                <div className="transport-group">
                  <label className="speed-select"><Gauge size={14} /><select aria-label="Playback speed" value={playbackRate} onChange={(event) => { const rate = Number(event.target.value); setPlaybackRate(rate); if (videoRef.current) videoRef.current.playbackRate = rate; }}><option value="0.5">0.5×</option><option value="1">1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select><ChevronDown size={12} /></label>
                  <button className="icon-button muted-icon" title="Upload another video" onClick={() => uploadRef.current?.click()}><Upload size={15} /></button>
                </div>
              </div>
            </div>

            <aside className="side-column">
              <div className="panel stats-panel">
                <div className="panel-heading">
                  <div className="panel-title"><span className="panel-index">02</span><span>Motion summary</span></div>
                  <span className={`status-chip ${analysis ? "complete" : "pending"}`}>{analysis ? <><Check size={11} /> READY</> : <><span className="status-dot" /> PENDING</>}</span>
                </div>
                <div className="stat-grid">
                  <div className="stat-cell"><span className="stat-label">TRACKED OBJECTS</span><strong>{analysis ? totalTracks.toString().padStart(2, "0") : "--"}</strong><span className="stat-unit">unique tracks</span></div>
                  <div className="stat-cell"><span className="stat-label">PEAK VELOCITY</span><strong>{analysis ? maxSpeed.toFixed(1) : "--"}</strong><span className="stat-unit">pixels / second</span></div>
                  <div className="stat-cell"><span className="stat-label">FRAME RATE</span><strong>{analysis ? analysis.fps.toFixed(1) : "--"}</strong><span className="stat-unit">frames / second</span></div>
                  <div className="stat-cell"><span className="stat-label">SAMPLED FRAMES</span><strong>{analysis ? analysis.frames.length.toString().padStart(2, "0") : "--"}</strong><span className="stat-unit">stride {analysis?.sample_stride ?? "—"}</span></div>
                </div>
                {error && <div className="error-message"><AlertCircle size={15} /><span>{error}</span></div>}
                {!analysis && !error && <div className="method-note"><Activity size={14} /><span>Automatic foreground motion detection · fixed-camera video recommended</span></div>}
                {analysis && <div className="method-note"><Check size={14} /><span>Centroid-based object matching · velocity from displacement over time</span></div>}
              </div>

              <div className="panel trajectory-panel">
                <div className="panel-heading">
                  <div className="panel-title"><span className="panel-index">03</span><span>Trajectory graph</span></div>
                  <span className="graph-unit">X / Y · PIXELS</span>
                </div>
                {analysis && totalTracks ? (
                  <TrajectoryGraph analysis={analysis} />
                ) : (
                  <div className="graph-empty"><div className="graph-empty-icon"><Activity size={20} /></div><span>TRAJECTORIES WILL APPEAR HERE</span></div>
                )}
                {analysis && totalTracks > 0 && (
                  <div className="legend">
                    {analysis.trajectories.slice(0, 5).map((trajectory) => <span key={trajectory.track_id}><i style={{ backgroundColor: colorFor(trajectory.track_id) }} />Track {trajectory.track_id}</span>)}
                    {totalTracks > 5 && <span className="legend-more">+{totalTracks - 5} more</span>}
                  </div>
                )}
              </div>
            </aside>
          </section>

          <div className="bottom-note"><span><ArrowUpRight size={13} /> {analysis ? "Analysis runs locally on your machine." : "Choose another video any time using the upload control."}</span><span>OBJECT MOTION · TRAJECTORY EXTRACTION</span></div>
        </>
      )}

      <input ref={uploadRef} className="visually-hidden" type="file" accept="video/*" onChange={selectFile} />
      {file && <button className="change-video" onClick={() => uploadRef.current?.click()}><Upload size={14} /> CHANGE VIDEO</button>}
    </main>
  );
}

function TrajectoryGraph({ analysis }: { analysis: Analysis }) {
  const width = 560;
  const height = 190;
  const padding = { top: 12, right: 12, bottom: 24, left: 34 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const maxX = Math.max(1, analysis.width);
  const maxY = Math.max(1, analysis.height);
  const pathFor = (trajectory: Trajectory) => trajectory.points.map((point, index) => {
    const x = padding.left + (point.x / maxX) * plotWidth;
    const y = padding.top + (point.y / maxY) * plotHeight;
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(" ");

  return (
    <svg className="trajectory-graph" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Top-down object trajectory graph">
      {[0, 0.25, 0.5, 0.75, 1].map((fraction) => <g key={fraction}>
        <line x1={padding.left} x2={width - padding.right} y1={padding.top + fraction * plotHeight} y2={padding.top + fraction * plotHeight} className="graph-gridline" />
        <line x1={padding.left + fraction * plotWidth} x2={padding.left + fraction * plotWidth} y1={padding.top} y2={height - padding.bottom} className="graph-gridline" />
      </g>)}
      <text x={padding.left} y={height - 5} className="graph-axis">0</text>
      <text x={width - padding.right} y={height - 5} textAnchor="end" className="graph-axis">{analysis.width}px</text>
      <text x={padding.left - 7} y={padding.top + 6} textAnchor="end" className="graph-axis">{analysis.height}px</text>
      {analysis.trajectories.map((trajectory) => <path key={trajectory.track_id} d={pathFor(trajectory)} fill="none" stroke={colorFor(trajectory.track_id)} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />)}
      {analysis.trajectories.flatMap((trajectory) => trajectory.points.length ? [trajectory.points[0]].map((point) => <circle key={`start-${trajectory.track_id}`} cx={padding.left + (point.x / maxX) * plotWidth} cy={padding.top + (point.y / maxY) * plotHeight} r="3" fill={colorFor(trajectory.track_id)} />) : [])}
    </svg>
  );
}

export default App;
