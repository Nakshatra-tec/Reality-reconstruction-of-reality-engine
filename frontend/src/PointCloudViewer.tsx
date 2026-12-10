import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export type PointCloudFile = {
  fileUrl: string;
  pointCount: number | null;
  dimensions: { width: number; height: number; depth: number } | null;
  sizeBytes: number;
  format: string;
};

type Props = {
  sparse?: PointCloudFile;
  dense?: PointCloudFile;
};

type WorkerAttribute = {
  buffer: ArrayBuffer;
  itemSize: number;
  normalized: boolean;
  constructorName: string;
};

type WorkerResponse = {
  attributes?: Record<string, WorkerAttribute>;
  index?: WorkerAttribute | null;
  error?: string;
};

type NumericArray = Float32Array | Float64Array | Uint8Array | Uint16Array | Uint32Array | Int8Array | Int16Array | Int32Array;
type CloudStatus = { progress: number; error: string | null; pointCount: number | null; dimensions: string | null };
type Viewport = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  clouds: Map<"sparse" | "dense", THREE.Points>;
};

const emptyStatus = (): CloudStatus => ({ progress: 0, error: null, pointCount: null, dimensions: null });

function typedArray(attribute: WorkerAttribute): NumericArray {
  switch (attribute.constructorName) {
    case "Float32Array": return new Float32Array(attribute.buffer);
    case "Float64Array": return new Float64Array(attribute.buffer);
    case "Uint8Array": return new Uint8Array(attribute.buffer);
    case "Uint16Array": return new Uint16Array(attribute.buffer);
    case "Uint32Array": return new Uint32Array(attribute.buffer);
    case "Int8Array": return new Int8Array(attribute.buffer);
    case "Int16Array": return new Int16Array(attribute.buffer);
    case "Int32Array": return new Int32Array(attribute.buffer);
    default: throw new Error("The point cloud uses an unsupported vertex data type.");
  }
}

function parsePointCloud(buffer: ArrayBuffer, worker: Worker): Promise<THREE.BufferGeometry> {
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      if (event.data.error) {
        reject(new Error(event.data.error));
        return;
      }
      try {
        const geometry = new THREE.BufferGeometry();
        for (const [name, attribute] of Object.entries(event.data.attributes ?? {})) {
          geometry.setAttribute(
            name,
            new THREE.BufferAttribute(typedArray(attribute), attribute.itemSize, attribute.normalized),
          );
        }
        if (event.data.index) {
          geometry.setIndex(new THREE.BufferAttribute(typedArray(event.data.index), 1));
        }
        const position = geometry.getAttribute("position");
        if (!position || position.itemSize < 3 || position.count === 0) {
          geometry.dispose();
          reject(new Error("The point cloud does not contain usable XYZ points."));
          return;
        }
        geometry.computeBoundingBox();
        resolve(geometry);
      } catch (error) {
        reject(error instanceof Error ? error : new Error("Could not read the point-cloud geometry."));
      }
    };
    worker.onerror = () => reject(new Error("The point-cloud parser worker failed."));
    worker.postMessage(buffer, [buffer]);
  });
}

async function fetchPointCloud(
  file: PointCloudFile,
  signal: AbortSignal,
  onProgress: (value: number) => void,
  worker: Worker,
): Promise<THREE.BufferGeometry> {
  const response = await fetch(file.fileUrl, { signal });
  if (!response.ok || !response.body) {
    throw new Error(`Could not load the point-cloud file (HTTP ${response.status}).`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  const total = Number(response.headers.get("content-length")) || file.sizeBytes;
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks.push(value);
    received += value.byteLength;
    onProgress(total > 0 ? Math.min(95, Math.round(received * 95 / total)) : 10);
  }
  if (received === 0) throw new Error("The point-cloud file is empty.");
  const buffer = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  onProgress(98);
  const geometry = await parsePointCloud(buffer.buffer, worker);
  onProgress(100);
  return geometry;
}

function formatDimensions(dimensions: THREE.Vector3): string {
  return `${dimensions.x.toFixed(2)} × ${dimensions.y.toFixed(2)} × ${dimensions.z.toFixed(2)}`;
}

export default function PointCloudViewer({ sparse, dense }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<Viewport | null>(null);
  const [sparseVisible, setSparseVisible] = useState(true);
  const [denseVisible, setDenseVisible] = useState(true);
  const [pointSize, setPointSize] = useState(1.5);
  const pointSizeRef = useRef(pointSize);
  const visibilityRef = useRef({ sparse: sparseVisible, dense: denseVisible });
  const [sparseStatus, setSparseStatus] = useState<CloudStatus>(emptyStatus);
  const [denseStatus, setDenseStatus] = useState<CloudStatus>(emptyStatus);
  pointSizeRef.current = pointSize;
  visibilityRef.current = { sparse: sparseVisible, dense: denseVisible };

  const fitToView = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const bounds = new THREE.Box3();
    for (const points of viewport.clouds.values()) {
      if (points.visible && points.geometry.boundingBox) bounds.union(points.geometry.boundingBox);
    }
    if (bounds.isEmpty()) return;
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 0.05);
    viewport.camera.position.set(center.x + radius * 2.4, center.y + radius * 1.4, center.z + radius * 2.8);
    viewport.camera.near = Math.max(radius / 1000, 0.001);
    viewport.camera.far = Math.max(radius * 100, 100);
    viewport.camera.updateProjectionMatrix();
    viewport.controls.target.copy(center);
    viewport.controls.update();
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: "high-performance" });
    } catch {
      setSparseStatus((current) => ({ ...current, error: "WebGL is unavailable in this browser." }));
      setDenseStatus((current) => ({ ...current, error: "WebGL is unavailable in this browser." }));
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x101619);
    host.replaceChildren(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 100000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enablePan = true;
    const clouds = new Map<"sparse" | "dense", THREE.Points>();
    const workers: Worker[] = [];
    const controllers: AbortController[] = [];
    const viewport: Viewport = { renderer, scene, camera, controls, clouds };
    viewportRef.current = viewport;

    const resize = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    const load = (kind: "sparse" | "dense", file?: PointCloudFile) => {
      if (!file) return;
      const update = kind === "sparse" ? setSparseStatus : setDenseStatus;
      update({ progress: 1, error: null, pointCount: null, dimensions: null });
      const worker = new Worker(new URL("./plyWorker.ts", import.meta.url), { type: "module" });
      const controller = new AbortController();
      workers.push(worker);
      controllers.push(controller);
      void fetchPointCloud(
        file,
        controller.signal,
        (progress) => update((current) => ({ ...current, progress })),
        worker,
      ).then((geometry) => {
        if (controller.signal.aborted) {
          geometry.dispose();
          return;
        }
        const material = new THREE.PointsMaterial({
          color: geometry.getAttribute("color") ? 0xffffff : kind === "sparse" ? 0xe7bd70 : 0x91d5bd,
          size: pointSizeRef.current,
          sizeAttenuation: true,
          vertexColors: Boolean(geometry.getAttribute("color")),
        });
        const points = new THREE.Points(geometry, material);
        points.visible = visibilityRef.current[kind];
        clouds.set(kind, points);
        scene.add(points);
        geometry.computeBoundingBox();
        const size = geometry.boundingBox?.getSize(new THREE.Vector3()) ?? new THREE.Vector3();
        const pointCount = geometry.getAttribute("position").count;
        const mismatch = file.pointCount !== null && file.pointCount !== pointCount;
        update({
          progress: 100,
          error: mismatch ? `Metadata reports ${file.pointCount} points; the loaded file contains ${pointCount}.` : null,
          pointCount,
          dimensions: formatDimensions(size),
        });
        fitToView();
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        update({
          progress: 0,
          error: error instanceof Error ? error.message : "The point cloud could not be loaded.",
          pointCount: null,
          dimensions: null,
        });
      }).finally(() => worker.terminate());
    };
    load("sparse", sparse);
    load("dense", dense);

    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controllers.forEach((controller) => controller.abort());
      workers.forEach((worker) => worker.terminate());
      controls.dispose();
      for (const points of clouds.values()) {
        points.geometry.dispose();
        const materials = Array.isArray(points.material) ? points.material : [points.material];
        materials.forEach((material) => material.dispose());
      }
      renderer.dispose();
      host.replaceChildren();
      viewportRef.current = null;
    };
  }, [sparse?.fileUrl, dense?.fileUrl, fitToView]);

  useEffect(() => {
    for (const [kind, points] of viewportRef.current?.clouds ?? []) {
      points.visible = kind === "sparse" ? sparseVisible : denseVisible;
    }
  }, [sparseVisible, denseVisible]);

  useEffect(() => {
    for (const points of viewportRef.current?.clouds.values() ?? []) {
      (points.material as THREE.PointsMaterial).size = pointSize;
    }
  }, [pointSize]);

  const resetCamera = () => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.controls.target.set(0, 0, 0);
    viewport.camera.position.set(6, 4, 8);
    viewport.camera.near = 0.01;
    viewport.camera.far = 100000;
    viewport.camera.updateProjectionMatrix();
    viewport.controls.update();
  };
  const busy = sparseStatus.progress > 0 && sparseStatus.progress < 100
    || denseStatus.progress > 0 && denseStatus.progress < 100;

  return (
    <div className="viewer-shell">
      <div className="point-cloud-controls">
        <label className="cloud-visibility sparse-toggle">
          <input type="checkbox" checked={sparseVisible} disabled={!sparse} onChange={(event) => setSparseVisible(event.target.checked)} />
          Sparse
        </label>
        <label className="cloud-visibility dense-toggle">
          <input type="checkbox" checked={Boolean(dense) && denseVisible} disabled={!dense} onChange={(event) => setDenseVisible(event.target.checked)} />
          Dense
        </label>
        <label className="point-size-control">POINT SIZE
          <input type="range" min="0.5" max="6" step="0.5" value={pointSize} onChange={(event) => setPointSize(Number(event.target.value))} />
          <span>{pointSize.toFixed(1)} px</span>
        </label>
        <button type="button" className="viewer-action" onClick={fitToView}>Fit to view</button>
        <button type="button" className="viewer-action" onClick={resetCamera}>Reset</button>
      </div>
      <div className="viewer-canvas" ref={hostRef} />
      {busy && <div className="viewer-loading"><span className="mini-spinner" /> Loading point cloud…</div>}
      {(sparseStatus.error || denseStatus.error) && (
        <div className="viewer-error">{sparseStatus.error || denseStatus.error}</div>
      )}
      <div className="viewer-stats">
        {sparse && <span><i className="sparse-key" /> Sparse: {sparseStatus.pointCount?.toLocaleString() ?? "—"} points</span>}
        {dense && <span><i className="dense-key" /> Dense: {denseStatus.pointCount?.toLocaleString() ?? "—"} points</span>}
        {sparseStatus.dimensions && <span>Sparse bounds: {sparseStatus.dimensions}</span>}
        {denseStatus.dimensions && <span>Dense bounds: {denseStatus.dimensions}</span>}
        {dense && <span>{dense.format} · {(dense.sizeBytes / (1024 * 1024)).toFixed(1)} MB</span>}
      </div>
      <div className="viewer-hint">Drag to orbit · Right-drag to pan · Scroll to zoom</div>
    </div>
  );
}
