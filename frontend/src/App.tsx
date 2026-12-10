import { ChangeEvent, FormEvent, lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";

const PointCloudViewer = lazy(() => import("./PointCloudViewer"));
import type { PointCloudFile } from "./PointCloudViewer";

type JobStatus = "queued" | "processing" | "cancelling" | "completed" | "failed" | "cancelled";
type ReconstructionConfig = {
  camera_model: "SIMPLE_RADIAL" | "RADIAL" | "OPENCV";
  matching_strategy: "exhaustive" | "sequential";
  max_image_size: number;
  use_gpu: boolean;
  single_camera: boolean;
  sequential_overlap: number;
};
type Stage = {
  key: string;
  label: string;
  weight: number;
  status: "pending" | "processing" | "completed" | "failed" | "blocked" | "cancelled";
  progress: number;
  elapsed_seconds: number;
};
type Job = {
  id: string;
  status: JobStatus;
  progress: number;
  current_step: string;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  elapsed_seconds: number;
  peak_memory_bytes: number;
  peak_gpu_memory_bytes: number | null;
  image_count: number;
  image_names: string[];
  config: ReconstructionConfig;
  stages: Stage[];
  logs: string[];
  error: string | null;
  error_code: string | null;
  warnings: string[];
  sparse_verified: boolean;
  verified_pair_count: number;
  registered_images: number;
  registered_cameras: number;
  sparse_point_count: number;
  dense_point_count: number;
  reprojection_error_mean: number | null;
  reconstruction_dimensions: { width: number; height: number; depth: number } | null;
};
type ResultFile = {
  name: string;
  path: string;
  size_bytes: number;
  download_url: string;
  kind: "sparse" | "dense" | "model" | "metadata" | "other";
  format: string;
  point_count: number | null;
  dimensions: { width: number; height: number; depth: number } | null;
};
type Health = {
  status: string;
  colmap_available: boolean;
  colmap_executable: string | null;
};

const initialConfig: ReconstructionConfig = {
  camera_model: "SIMPLE_RADIAL",
  matching_strategy: "exhaustive",
  max_image_size: 3200,
  use_gpu: true,
  single_camera: true,
  sequential_overlap: 10,
};

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatDuration(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours}h ${minutes.toString().padStart(2, "0")}m`
    : `${minutes}m ${remainder.toString().padStart(2, "0")}s`;
}

function uploadJob(form: FormData, onProgress: (progress: number) => void): Promise<Job> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/jobs");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round(event.loaded * 100 / event.total));
    };
    request.onerror = () => reject(new Error("Upload failed. Check your connection to the local API."));
    request.onload = () => {
      let payload: Job & { detail?: string };
      try {
        payload = JSON.parse(request.responseText) as Job & { detail?: string };
      } catch {
        reject(new Error(`The API returned an invalid response (HTTP ${request.status}).`));
        return;
      }
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(payload.detail ?? `Could not start reconstruction (HTTP ${request.status}).`));
        return;
      }
      resolve(payload);
    };
    request.send(form);
  });
}

function SelectedImage({ file, status, onRemove }: { file: File; status: string; onRemove: () => void }) {
  const [preview, setPreview] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className="selected-image">
      {preview && <img src={preview} alt="" />}
      <span className="selected-image-name"><strong>{file.name}</strong><small>{formatBytes(file.size)}</small></span>
      <span className="upload-file-status">{status}</span>
      <button type="button" className="text-button" aria-label={`Remove ${file.name}`} onClick={onRemove}>×</button>
    </div>
  );
}

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [config, setConfig] = useState(initialConfig);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [resultFiles, setResultFiles] = useState<ResultFile[]>([]);
  const [uploadOpen, setUploadOpen] = useState(true);
  const [now, setNow] = useState(Date.now());

  const selectedJob = useMemo(
    () => jobs.find((job) => job.id === selectedId) ?? null,
    [jobs, selectedId],
  );
  const sparseResult = resultFiles.find((file) => file.kind === "sparse");
  const denseResult = resultFiles.find((file) => file.kind === "dense");
  const toViewerFile = (file?: ResultFile): PointCloudFile | undefined => file && ({
    fileUrl: file.download_url,
    pointCount: file.point_count,
    dimensions: file.dimensions,
    sizeBytes: file.size_bytes,
    format: file.format,
  });

  const refreshJobs = useCallback(async () => {
    const response = await fetch("/api/jobs");
    if (!response.ok) throw new Error("Could not load reconstruction jobs.");
    const items: Job[] = await response.json();
    setJobs(items);
    setSelectedId((current) => current ?? items[0]?.id ?? null);
  }, []);

  useEffect(() => {
    fetch("/api/health")
      .then(async (response) => {
        if (!response.ok) throw new Error("API unavailable");
        setHealth(await response.json());
      })
      .catch(() => setHealthError(true));
    refreshJobs().catch(() => setHealthError(true));
  }, [refreshJobs]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setResultFiles([]);
      return;
    }
    let cancelled = false;
    const refresh = async () => {
      try {
        const [jobResponse, fileResponse] = await Promise.all([
          fetch(`/api/jobs/${selectedId}`),
          fetch(`/api/jobs/${selectedId}/files`),
        ]);
        if (!jobResponse.ok) return;
        const job: Job = await jobResponse.json();
        const nextFiles: ResultFile[] = fileResponse.ok ? await fileResponse.json() : [];
        if (!cancelled) {
          setJobs((current) => [job, ...current.filter((item) => item.id !== job.id)]);
          setResultFiles(nextFiles);
        }
      } catch {
        if (!cancelled) setError("Unable to refresh the selected reconstruction.");
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1800);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedId]);

  const acceptFiles = (incoming: FileList | File[]) => {
    const images = Array.from(incoming).filter((file) => file.type.startsWith("image/"));
    setFiles((current) => {
      const combined = [...current, ...images];
      return combined.filter((file, index) => combined.findIndex((other) => other.name === file.name && other.size === file.size) === index);
    });
    setError(null);
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) acceptFiles(event.target.files);
    event.target.value = "";
  };

  const updateConfig = <K extends keyof ReconstructionConfig>(key: K, value: ReconstructionConfig[K]) => {
    setConfig((current) => ({ ...current, [key]: value }));
  };

  const submitJob = async (event: FormEvent) => {
    event.preventDefault();
    if (files.length < 2) {
      setError("Choose at least two images to start a reconstruction.");
      return;
    }
    setSubmitting(true);
    setError(null);
    const form = new FormData();
    files.forEach((file) => form.append("files", file, file.name));
    form.append("config", JSON.stringify(config));
    try {
      const job = await uploadJob(form, setUploadProgress);
      setJobs((current) => [job, ...current.filter((item) => item.id !== job.id)]);
      setSelectedId(job.id);
      setFiles([]);
      setUploadOpen(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not start reconstruction.");
    } finally {
      setSubmitting(false);
      setUploadProgress(0);
    }
  };

  const cancelJob = async () => {
    if (!selectedJob) return;
    setError(null);
    try {
      const response = await fetch(`/api/jobs/${selectedJob.id}/cancel`, { method: "POST" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail ?? "Could not cancel the reconstruction.");
      setJobs((current) => current.map((job) => job.id === selectedJob.id ? payload as Job : job));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not cancel the reconstruction.");
    }
  };

  const retryJob = async () => {
    if (!selectedJob) return;
    setError(null);
    try {
      const response = await fetch(`/api/jobs/${selectedJob.id}/retry`, { method: "POST" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail ?? "Could not retry the reconstruction.");
      const job = payload as Job;
      setJobs((current) => [job, ...current.filter((item) => item.id !== job.id)]);
      setSelectedId(job.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not retry the reconstruction.");
    }
  };

  const elapsedSeconds = selectedJob
    ? selectedJob.started_at && !["completed", "failed", "cancelled"].includes(selectedJob.status)
      ? Math.max(0, (now - new Date(selectedJob.started_at).getTime()) / 1000)
      : selectedJob.elapsed_seconds
    : 0;
  const completedCount = jobs.filter((job) => job.status === "completed").length;
  const activeCount = jobs.filter((job) => job.status === "processing" || job.status === "queued").length;

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Fieldwork home">
          <span className="brand-mark">F</span>
          <span>FIELDWORK <small>RECONSTRUCTION LAB</small></span>
        </a>
        <div className="topbar-right">
          <span className="local-badge"><span /> LOCAL WORKSPACE</span>
          <div className={`service-status ${health?.colmap_available ? "online" : "offline"}`} title={health?.colmap_executable ?? "COLMAP not detected"}>
            <span className="service-dot" />
            {healthError ? "API unavailable" : health?.colmap_available ? "COLMAP ready" : "COLMAP missing"}
          </div>
        </div>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <div className="sidebar-label">WORKSPACE</div>
          <div className="workspace-card">
            <div className="workspace-avatar">S</div>
            <div><strong>Static reconstruction</strong><small>Photogrammetry project</small></div>
            <span className="chevron">⌄</span>
          </div>

          <div className="section-heading">
            <span>RECONSTRUCTIONS</span>
            <button className="icon-button" aria-label="New reconstruction" onClick={() => setUploadOpen((value) => !value)}>+</button>
          </div>
          <div className="job-list">
            {jobs.length === 0 && <p className="empty-sidebar">Your scene jobs will appear here.</p>}
            {jobs.map((job, index) => (
              <button className={`job-item ${selectedId === job.id ? "selected" : ""}`} key={job.id} onClick={() => setSelectedId(job.id)}>
                <span className={`job-glyph ${job.status}`}>{job.status === "completed" ? "◆" : job.status === "failed" ? "!" : job.status === "processing" || job.status === "cancelling" ? "◌" : "◇"}</span>
                <span className="job-item-text"><strong>Scene {String(jobs.length - index).padStart(2, "0")}</strong><small>{job.image_count} photos · {job.status}</small></span>
                {job.status === "processing" && <span className="mini-spinner" />}
              </button>
            ))}
          </div>

          <div className="sidebar-bottom">
            <div className="storage-label"><span>LOCAL STORAGE</span><strong>Private by default</strong></div>
            <div className="storage-track"><span style={{ width: `${Math.min(jobs.length * 8, 100)}%` }} /></div>
            <small>Uploads and results stay on this machine.</small>
          </div>
        </aside>

        <section className="main-panel">
          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> PHOTOGRAMMETRY WORKSPACE</div>
              <h1>Reconstruct a <em>place.</em></h1>
              <p>Turn overlapping photographs into a navigable 3D point cloud.</p>
            </div>
            <div className="summary-stats">
              <div><strong>{jobs.length.toString().padStart(2, "0")}</strong><span>SCENES</span></div>
              <div><strong>{completedCount.toString().padStart(2, "0")}</strong><span>COMPLETE</span></div>
              <div><strong>{activeCount.toString().padStart(2, "0")}</strong><span>IN QUEUE</span></div>
            </div>
          </div>

          {healthError && <div className="notice error-notice">Could not reach the API. Start the backend with <code>uvicorn app.main:app --reload</code> from the backend folder.</div>}
          {health && !health.colmap_available && <div className="notice warning-notice">COLMAP is required to run jobs. Install it and add its executable to PATH, then restart the backend.</div>}

          {uploadOpen && (
            <form className="create-card" onSubmit={submitJob}>
              <div className="card-title-row">
                <div><span className="step-number">01</span><div><h2>Start a reconstruction</h2><p>Upload an overlapping set of photographs from one scene.</p></div></div>
                <span className="required-label">MIN. 2 IMAGES</span>
              </div>
              <label
                className={`drop-zone ${dragging ? "dragging" : ""}`}
                onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => { event.preventDefault(); setDragging(false); acceptFiles(event.dataTransfer.files); }}
              >
                <input type="file" accept="image/*" multiple onChange={onFileChange} />
                <span className="upload-icon">↑</span>
                <strong>Drop your photos here <span>or browse</span></strong>
                <small>JPG, PNG, or TIFF · Up to 500 MB per scene</small>
              </label>
              {files.length > 0 && (
                <div className="file-selection">
                  <div className="selected-images">
                    <div className="selected-images-heading"><span>{files.length} photos selected · {formatBytes(files.reduce((sum, file) => sum + file.size, 0))}</span><button type="button" className="text-button" onClick={() => setFiles([])}>Clear all</button></div>
                    {files.map((file, index) => <SelectedImage key={`${file.name}-${file.size}-${index}`} file={file} status={submitting ? `UPLOADING ${uploadProgress}%` : "READY"} onRemove={() => setFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))} />)}
                  </div>
                  {submitting && <div className="upload-progress"><span style={{ width: `${uploadProgress}%` }} /><small>Uploading photographs · {uploadProgress}%</small></div>}
                </div>
              )}
              <div className="config-grid">
                <label>CAMERA MODEL
                  <select value={config.camera_model} onChange={(event) => updateConfig("camera_model", event.target.value as ReconstructionConfig["camera_model"])}>
                    <option value="SIMPLE_RADIAL">Simple radial (recommended)</option>
                    <option value="RADIAL">Radial</option>
                    <option value="OPENCV">OpenCV / calibrated</option>
                  </select>
                </label>
                <label>FEATURE MATCHING
                  <select value={config.matching_strategy} onChange={(event) => updateConfig("matching_strategy", event.target.value as ReconstructionConfig["matching_strategy"])}>
                    <option value="exhaustive">Exhaustive · unordered sets</option>
                    <option value="sequential">Sequential · ordered capture</option>
                  </select>
                </label>
                <label>MAX FEATURE IMAGE SIZE
                  <select value={config.max_image_size} onChange={(event) => updateConfig("max_image_size", Number(event.target.value))}>
                    <option value={1600}>1600 px · faster</option>
                    <option value={3200}>3200 px · balanced</option>
                    <option value={5000}>5000 px · detailed</option>
                    <option value={8000}>8000 px · high detail</option>
                  </select>
                </label>
                <label className="camera-toggle">
                  <span>SHARE CAMERA INTRINSICS<small>Enable when all images use the same camera and zoom</small></span>
                  <input type="checkbox" checked={config.single_camera} onChange={(event) => updateConfig("single_camera", event.target.checked)} />
                </label>
                {config.matching_strategy === "sequential" && <label>SEQUENTIAL OVERLAP
                  <select value={config.sequential_overlap} onChange={(event) => updateConfig("sequential_overlap", Number(event.target.value))}>
                    <option value={5}>5 images</option>
                    <option value={10}>10 images</option>
                    <option value={20}>20 images</option>
                    <option value={30}>30 images</option>
                  </select>
                </label>}
                <label className="gpu-toggle">
                  <span>GPU FOR FEATURE MATCHING<small>SIFT stages only · dense stereo needs CUDA</small></span>
                  <input type="checkbox" checked={config.use_gpu} onChange={(event) => updateConfig("use_gpu", event.target.checked)} />
                </label>
              </div>
              {error && <div className="inline-error">{error}</div>}
              <div className="create-footer">
                <span>Feature extraction → matching → sparse + dense model</span>
                <button className="primary-button" type="submit" disabled={submitting || !health?.colmap_available}>
                  {submitting ? "Preparing upload…" : "Build 3D scene"} <span>↗</span>
                </button>
              </div>
            </form>
          )}

          <div className="results-heading">
            <div><span className="step-number">02</span><div><h2>Scene workspace</h2><p>{selectedJob ? `Created ${formatDate(selectedJob.created_at)}` : "Choose a reconstruction or start a new one."}</p></div></div>
            {!uploadOpen && <button className="secondary-button" onClick={() => setUploadOpen(true)}>+ New reconstruction</button>}
          </div>

          {selectedJob ? (
            <div className="scene-layout">
              <section className="viewer-card">
                <div className="viewer-toolbar">
                  <div><span className="live-dot" /> SCENE PREVIEW</div>
                  <div className="viewer-toolbar-right">
                    <span className={`status-pill ${selectedJob.status}`}>{selectedJob.status}</span>
                    {selectedJob.status === "processing" && <button className="download-button" onClick={() => void cancelJob()}>Cancel job</button>}
                    {["failed", "cancelled"].includes(selectedJob.status) && <button className="download-button" onClick={() => void retryJob()}>Retry job ↻</button>}
                    {denseResult && <a className="download-button" href={denseResult.download_url}>Download dense PLY ↓</a>}
                  </div>
                </div>
                {selectedJob.status === "completed" || sparseResult || denseResult ? (
                  <Suspense fallback={<div className="viewer-placeholder"><strong>Loading point-cloud viewer…</strong></div>}>
                    <PointCloudViewer sparse={toViewerFile(sparseResult)} dense={toViewerFile(denseResult)} />
                  </Suspense>
                ) : (
                  <div className="viewer-placeholder">
                    <div className="wireframe"><span /><i /><b /></div>
                    <strong>{selectedJob.status === "failed" ? "Reconstruction stopped" : selectedJob.current_step}</strong>
                    <small>{selectedJob.status === "failed" ? "Review the error details below." : selectedJob.status === "queued" ? "The worker will begin shortly." : "Your scene preview will appear when processing is complete."}</small>
                    {(selectedJob.status === "queued" || selectedJob.status === "processing") && <div className="large-progress"><span style={{ width: `${selectedJob.progress}%` }} /></div>}
                    <span className="progress-caption">
                      {selectedJob.progress}% {selectedJob.status === "failed" || selectedJob.status === "cancelled" ? "STOPPED" : "IN PROGRESS"}
                    </span>
                  </div>
                )}
              </section>

              <aside className="details-column">
                <section className="detail-card">
                  <div className="detail-heading">
                    <h3>{selectedJob.status === "failed" ? "Reconstruction stopped" : selectedJob.status === "cancelled" ? "Reconstruction cancelled" : "Processing"}</h3>
                    <span>{selectedJob.status === "failed" || selectedJob.status === "cancelled" ? `${selectedJob.progress}% · STOPPED` : `${selectedJob.progress}%`}</span>
                  </div>
                  <div className="progress-track"><span style={{ width: `${selectedJob.progress}%` }} /></div>
                  <div className="processing-step"><span className={`step-indicator ${selectedJob.status}`} />{selectedJob.current_step}</div>
                  <div className="metadata-row"><span>Elapsed</span><strong>{formatDuration(elapsedSeconds)}</strong></div>
                  <div className="pipeline-list">
                    {selectedJob.stages.map((stage) => (
                      <div className="pipeline-stage" key={stage.key}>
                        <span className={`stage-mark ${stage.status}`}>{stage.status === "completed" ? "✓" : stage.status === "processing" ? "◌" : stage.status === "failed" || stage.status === "blocked" ? "!" : "·"}</span>
                        <span className="stage-name">{stage.label}</span>
                        {stage.status === "blocked" && <span className="stage-percent">BLOCKED</span>}
                        {stage.status === "processing" && <span className="stage-percent">{stage.progress}%</span>}
                      </div>
                    ))}
                  </div>
                </section>
                <section className="detail-card">
                  <div className="detail-heading"><h3>Capture set</h3><span>{selectedJob.image_count} images</span></div>
                  <div className="metadata-row"><span>Job ID</span><strong className="job-id">{selectedJob.id}</strong></div>
                  {selectedJob.sparse_verified && <div className="metadata-row"><span>Sparse reconstruction</span><strong>Verified</strong></div>}
                  <div className="metadata-row"><span>Camera model</span><strong>{selectedJob.config.camera_model}</strong></div>
                  <div className="metadata-row"><span>Matching</span><strong>{selectedJob.config.matching_strategy}</strong></div>
                  <div className="metadata-row"><span>Feature size</span><strong>{selectedJob.config.max_image_size}px</strong></div>
                  <div className="metadata-row"><span>Acceleration</span><strong>{selectedJob.config.use_gpu ? "GPU" : "CPU"}</strong></div>
                  <div className="metadata-row"><span>Registered images</span><strong>{selectedJob.registered_images} / {selectedJob.image_count}</strong></div>
                  <div className="metadata-row"><span>Camera models</span><strong>{selectedJob.registered_cameras}</strong></div>
                  {selectedJob.verified_pair_count > 0 && <div className="metadata-row"><span>Verified pairs</span><strong>{selectedJob.verified_pair_count}</strong></div>}
                  {selectedJob.reprojection_error_mean !== null && <div className="metadata-row"><span>Mean reprojection error</span><strong>{selectedJob.reprojection_error_mean.toFixed(3)} px</strong></div>}
                  {selectedJob.reconstruction_dimensions && <div className="metadata-row"><span>{selectedJob.dense_point_count > 0 ? "Dense dimensions" : "Sparse dimensions"}</span><strong>{Object.values(selectedJob.reconstruction_dimensions).map((dimension) => dimension.toFixed(2)).join(" × ")}</strong></div>}
                  {selectedJob.peak_memory_bytes > 0 && <div className="metadata-row"><span>Peak process RAM</span><strong>{formatBytes(selectedJob.peak_memory_bytes)}</strong></div>}
                  {selectedJob.peak_gpu_memory_bytes !== null && selectedJob.peak_gpu_memory_bytes > 0 && <div className="metadata-row"><span>Peak system GPU memory</span><strong>{formatBytes(selectedJob.peak_gpu_memory_bytes)}</strong></div>}
                </section>
                {selectedJob.error && <section className="detail-card failure-card"><div className="detail-heading"><h3>What went wrong</h3><span>{(selectedJob.error_code ?? "ERROR").replaceAll("_", " ")}</span></div><p>{selectedJob.error}</p>{selectedJob.status === "failed" && <button className="secondary-button retry-button" onClick={() => void retryJob()}>Retry from saved images</button>}</section>}
                {selectedJob.warnings.map((warning) => <div className="notice warning-notice" key={warning}>{warning}</div>)}
                {resultFiles.length > 0 && <section className="detail-card files-card">
                  <div className="detail-heading"><h3>Result files</h3><span>{resultFiles.length}</span></div>
                  {resultFiles.map((file) => <a className="result-file" key={file.path} href={file.download_url}><span className="file-icon">↧</span><span><strong>{file.name}</strong><small>{formatBytes(file.size_bytes)} · {file.format}{file.point_count !== null ? ` · ${file.point_count.toLocaleString()} points` : ""}</small></span><b>↓</b></a>)}
                </section>}
              </aside>
            </div>
          ) : (
            <div className="empty-state"><div className="empty-orbit">◉</div><strong>Your reconstruction workspace is ready.</strong><span>Add a set of overlapping images to generate a sparse and dense 3D scene.</span></div>
          )}

          {selectedJob && selectedJob.logs.length > 0 && <details className="log-panel">
            <summary><span>PROCESS LOG</span><span>{selectedJob.logs.length} entries <b>⌄</b></span></summary>
            <pre>{selectedJob.logs.join("\n")}</pre>
          </details>}

          <footer className="page-footer"><span>FIELDWORK / STATIC RECONSTRUCTION</span><span>LOCAL PROCESSING · COLMAP ENGINE</span></footer>
        </section>
      </div>
    </main>
  );
}
