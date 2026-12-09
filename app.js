const canvas = document.getElementById("sceneCanvas");
const ctx = canvas.getContext("2d");
const viewport = document.getElementById("viewport");

let angleX = -0.38;
let angleY = 0.58;
let zoom = 1;
let isDragging = false;
let lastX = 0;
let lastY = 0;
let currentMode = "dense";

const sections = {
  evidence: `
    <div class="sidebar-group"><h3>Evidence sources</h3>
      <button class="asset-row active" data-view="evidence"><span class="asset-icon">&#9638;</span><span>RGB images<small>248 images</small></span></button>
      <button class="asset-row" data-view="evidence"><span class="asset-icon">&#9654;</span><span>Videos<small>4 sequences</small></span></button>
      <button class="asset-row" data-view="cameras"><span class="asset-icon">&#9672;</span><span>Sensor data<small>LiDAR / IMU</small></span></button>
      <button class="asset-row" data-view="cameras"><span class="asset-icon">&#8707;</span><span>Calibration<small>Camera rig A</small></span></button>
    </div>
  `,
  reconstruction: `
    <div class="sidebar-group"><h3>Reconstruction</h3>
      <button class="asset-row" data-view="cameras"><span class="asset-icon">&#9672;</span><span>Camera poses<small>24 registered</small></span></button>
      <button class="asset-row" data-view="sparse"><span class="asset-icon">&#183;</span><span>Sparse point cloud<small>186,402 points</small></span></button>
      <button class="asset-row active" data-view="dense"><span class="asset-icon">&#9638;</span><span>Dense point cloud<small>1.84M points</small></span></button>
      <button class="asset-row" data-view="mesh"><span class="asset-icon">&#9651;</span><span>Mesh<small>842,188 faces</small></span></button>
      <button class="asset-row" data-view="analysis"><span class="asset-icon">&#8669;</span><span>Motion trajectories<small>Dynamic objects</small></span></button>
    </div>
  `,
  analysis: `
    <div class="sidebar-group"><h3>Analysis</h3>
      <button class="asset-row active" data-view="analysis"><span class="asset-icon">R</span><span>Measurements<small>12 dimensions</small></span></button>
      <button class="asset-row" data-view="analysis"><span class="asset-icon">&#9678;</span><span>Object tracking<small>6 trajectories</span></span></button>
      <button class="asset-row" data-view="analysis"><span class="asset-icon">&#10003;</span><span>Validation<small>RMSE 7.8 mm</small></span></button>
      <button class="asset-row" data-view="analysis"><span class="asset-icon">&#177;</span><span>Uncertainty<small>Mean 0.94 confidence</small></span></button>
    </div>
  `
};

const bottomPanels = {
  timeline: `
    <div class="timeline">
      <div class="timeline-item">Evidence ingest<small>248 frames · 08:42</small></div>
      <div class="timeline-item">Calibration<small>24 cameras · 08:48</small></div>
      <div class="timeline-item">Sparse reconstruction<small>186K points · 09:16</small></div>
      <div class="timeline-item">Dense reconstruction<small>1.84M points · 09:51</small></div>
      <div class="timeline-item pending">Mesh refinement<small>Queued</small></div>
    </div>
  `,
  logs: `
    <table class="log-table">
      <tr><td>09:51:08</td><td class="log-ok">Dense reconstruction completed</td><td>1,842,604 points</td></tr>
      <tr><td>09:48:32</td><td>Bundle adjustment converged</td><td>RMSE 7.8 mm</td></tr>
      <tr><td>09:16:14</td><td>Sparse feature matching completed</td><td>186,402 points</td></tr>
    </table>
  `,
  graphs: `
    <div class="graph-layout">
      <div class="mini-chart"><h4>Reconstruction error (mm)</h4><div class="bars"><i style="height:36%"></i><i style="height:52%"></i><i style="height:44%"></i><i style="height:70%"></i><i style="height:58%"></i><i style="height:82%"></i><i style="height:64%"></i><i style="height:48%"></i></div></div>
      <div class="mini-chart"><h4>Camera confidence</h4><div class="bars"><i style="height:62%;background:#72e0bd"></i><i style="height:74%;background:#72e0bd"></i><i style="height:68%;background:#72e0bd"></i><i style="height:88%;background:#72e0bd"></i><i style="height:76%;background:#72e0bd"></i><i style="height:91%;background:#72e0bd"></i><i style="height:84%;background:#72e0bd"></i><i style="height:94%;background:#72e0bd"></i></div></div>
    </div>
  `,
  measurements: `
    <table class="log-table">
      <tr><td>Width</td><td>2.40 m</td><td class="log-ok">Within tolerance</td></tr>
      <tr><td>Height</td><td>1.18 m</td><td class="log-ok">Within tolerance</td></tr>
      <tr><td>Depth</td><td>1.04 m</td><td>Uncertainty ±8 mm</td></tr>
    </table>
  `,
  validation: `
    <table class="log-table">
      <tr><td>RMSE</td><td>7.8 mm</td><td class="log-ok">Passed</td></tr>
      <tr><td>Camera coverage</td><td>96.4%</td><td class="log-ok">Passed</td></tr>
      <tr><td>Mesh manifold</td><td>98.1%</td><td class="log-ok">Passed</td></tr>
    </table>
  `
};

function setSidebar(section) {
  document.getElementById("sidebarContent").innerHTML = sections[section];
  document.querySelectorAll(".sidebar-tab").forEach(tab => tab.classList.toggle("active", tab.dataset.section === section));
  document.querySelectorAll(".asset-row").forEach(row => {
    row.addEventListener("click", () => {
      document.querySelectorAll(".asset-row").forEach(item => item.classList.remove("active"));
      row.classList.add("active");
      setMode(row.dataset.view);
    });
  });
}

function setBottomPanel(panel) {
  document.getElementById("bottomContent").innerHTML = bottomPanels[panel];
  document.querySelectorAll(".bottom-tab").forEach(tab => tab.classList.toggle("active", tab.dataset.panel === panel));
}

function setMode(mode) {
  currentMode = mode;
  document.querySelectorAll(".view-modes button").forEach(button => button.classList.toggle("active", button.dataset.mode === mode));
  const labels = {
    evidence: ["Evidence frame", "RGB frame IMG_0426", "96%", "8.2 mm", "Original evidence"],
    cameras: ["Camera rig", "24 registered cameras", "96%", "7.4 mm", "Camera poses"],
    sparse: ["Sparse scene", "186,402 points", "91%", "12 mm", "Sparse point cloud"],
    dense: ["Turbine Housing", "Dense reconstruction", "94%", "8 mm", "Dense point cloud"],
    mesh: ["Turbine Housing", "Surface mesh", "97%", "5 mm", "Mesh geometry"],
    analysis: ["Turbine Housing", "Measurement analysis", "94%", "8 mm", "Measurement source"]
  };
  const [name, source, confidence, uncertainty, status] = labels[mode];
  document.getElementById("selectionName").textContent = name;
  document.getElementById("source").textContent = source;
  document.getElementById("confidence").textContent = confidence;
  document.getElementById("confidenceBar").style.width = confidence;
  document.getElementById("uncertainty").textContent = `± ${uncertainty}`;
  document.getElementById("pointCount").textContent = mode === "sparse" ? "186K" : mode === "evidence" ? "248" : "1.84M";
  document.getElementById("cameraCount").textContent = mode === "cameras" ? "24 active cameras" : "24 cameras";
  drawScene();
  showToast(status);
}

function resizeCanvas() {
  const rect = viewport.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  canvas.style.width = `${rect.width}px`;
  canvas.style.height = `${rect.height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawScene();
}

function rotatePoint(point) {
  let [x, y, z] = point;
  const cy = Math.cos(angleY), sy = Math.sin(angleY);
  let x1 = x * cy - z * sy;
  let z1 = x * sy + z * cy;
  const cx = Math.cos(angleX), sx = Math.sin(angleX);
  let y1 = y * cx - z1 * sx;
  let z2 = y * sx + z1 * cx;
  return [x1, y1, z2];
}

function project(point) {
  const [x, y, z] = rotatePoint(point);
  const rect = viewport.getBoundingClientRect();
  const perspective = 480 / (480 + z);
  const scale = Math.min(rect.width, rect.height) * 0.115 * zoom * perspective;
  return [rect.width * 0.52 + x * scale, rect.height * 0.49 + y * scale, z];
}

function seededRandom(seed) {
  const value = Math.sin(seed * 12.9898) * 43758.5453;
  return value - Math.floor(value);
}

function drawScene() {
  const rect = viewport.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  ctx.clearRect(0, 0, rect.width, rect.height);

  ctx.save();
  ctx.strokeStyle = "rgba(118, 137, 147, 0.09)";
  ctx.lineWidth = 1;
  for (let i = -5; i <= 5; i++) {
    const a = project([i * 0.55, 2.15, -3]);
    const b = project([i * 0.55, 2.15, 3]);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  for (let i = -5; i <= 5; i++) {
    const a = project([-3.5, 2.15, i * 0.55]);
    const b = project([3.5, 2.15, i * 0.55]);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  ctx.restore();

  if (currentMode === "evidence") {
    drawEvidenceFrame(rect);
  } else if (currentMode === "cameras") {
    drawCameras();
  } else if (currentMode === "sparse") {
    drawSparseCloud();
  } else if (currentMode === "dense") {
    drawDenseCloud();
  } else if (currentMode === "mesh") {
    drawMesh();
  } else {
    drawDenseCloud();
    drawMeasurements();
  }
}

function drawEvidenceFrame(rect) {
  ctx.save();
  ctx.translate(rect.width * 0.5, rect.height * 0.5);
  ctx.fillStyle = "#252e32";
  ctx.strokeStyle = "#66777a";
  ctx.lineWidth = 2;
  ctx.fillRect(-rect.width * 0.27, -rect.height * 0.34, rect.width * 0.54, rect.height * 0.68);
  ctx.strokeRect(-rect.width * 0.27, -rect.height * 0.34, rect.width * 0.54, rect.height * 0.68);
  ctx.fillStyle = "#69777a";
  ctx.beginPath();
  ctx.moveTo(-rect.width * 0.21, rect.height * 0.24);
  ctx.lineTo(-rect.width * 0.06, -rect.height * 0.12);
  ctx.lineTo(rect.width * 0.03, rect.height * 0.06);
  ctx.lineTo(rect.width * 0.16, -rect.height * 0.18);
  ctx.lineTo(rect.width * 0.22, rect.height * 0.24);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "#72e0bd";
  ctx.setLineDash([5, 5]);
  ctx.strokeRect(-rect.width * 0.08, -rect.height * 0.12, rect.width * 0.22, rect.height * 0.25);
  ctx.restore();
}

function drawCameras() {
  for (let i = 0; i < 24; i++) {
    const angle = i / 24 * Math.PI * 2;
    const radius = i % 3 === 0 ? 2.7 : 2.2;
    const p = project([Math.cos(angle) * radius, -1.1 + (i % 5) * 0.25, Math.sin(angle) * radius]);
    ctx.save();
    ctx.translate(p[0], p[1]);
    ctx.fillStyle = i % 4 === 0 ? "#72e0bd" : "#55a9dd";
    ctx.strokeStyle = "rgba(220,235,238,.7)";
    ctx.beginPath();
    ctx.moveTo(-7, -4); ctx.lineTo(7, -4); ctx.lineTo(5, 6); ctx.lineTo(-5, 6); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  drawSparseCloud(true);
}

function drawSparseCloud(cameraOnly = false) {
  for (let i = 0; i < 550; i++) {
    const theta = seededRandom(i + 1) * Math.PI * 2;
    const radius = 0.8 + seededRandom(i + 31) * 1.55;
    const y = 1.6 - seededRandom(i + 72) * 3.2;
    const p = project([Math.cos(theta) * radius, y, Math.sin(theta) * radius]);
    ctx.fillStyle = cameraOnly ? "rgba(174,197,203,.75)" : "rgba(114,224,189,.9)";
    ctx.fillRect(p[0], p[1], 1.2, 1.2);
  }
}

function drawDenseCloud() {
  for (let i = 0; i < 2300; i++) {
    const x = (seededRandom(i + 4) - 0.5) * 4.2;
    const z = (seededRandom(i + 19) - 0.5) * 3.2;
    const y = 1.5 - seededRandom(i + 48) * 3.2;
    const shell = Math.abs(x) < 1.7 && Math.abs(z) < 1.35;
    if (!shell) continue;
    const p = project([x, y, z]);
    const depth = Math.max(0.25, 1 - p[2] / 6);
    const color = Math.floor(145 + seededRandom(i + 91) * 70);
    ctx.fillStyle = `rgba(${color - 24},${color + 8},${color + 1},${0.48 + depth * 0.45})`;
    ctx.fillRect(p[0], p[1], 1.25, 1.25);
  }
  drawHousingHighlight();
}

function drawHousingHighlight() {
  const center = project([0.15, -0.2, 0.05]);
  ctx.save();
  ctx.strokeStyle = "#72e0bd";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(center[0] - 54, center[1] - 38, 108, 76);
  ctx.setLineDash([]);
  ctx.fillStyle = "#72e0bd";
  ctx.beginPath();
  ctx.arc(center[0] - 54, center[1] - 38, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawMesh() {
  const vertices = [
    [-1.6,-1.1,-1.2],[1.6,-1.1,-1.2],[1.6,-1.1,1.2],[-1.6,-1.1,1.2],
    [-1.35,1.15,-1],[1.35,1.15,-1],[1.35,1.15,1],[-1.35,1.15,1]
  ];
  const faces = [[0,1,2],[0,2,3],[4,6,5],[4,7,6],[0,4,5],[0,5,1],[1,5,6],[1,6,2],[2,6,7],[2,7,3],[3,7,4],[3,4,0]];
  faces.forEach((face, index) => {
    ctx.beginPath();
    face.forEach((v, i) => {
      const p = project(vertices[v]);
      if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
    });
    ctx.closePath();
    ctx.fillStyle = index % 3 === 0 ? "rgba(100,156,154,.16)" : "rgba(76,121,133,.12)";
    ctx.strokeStyle = "rgba(166,206,207,.48)";
    ctx.fill();
    ctx.stroke();
  });
  drawHousingHighlight();
}

function drawMeasurements() {
  const a = project([-1.6, 1.25, 0]);
  const b = project([1.6, 1.25, 0]);
  ctx.strokeStyle = "#e4bd67";
  ctx.fillStyle = "#e4bd67";
  ctx.setLineDash([4,3]);
  ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillText("2.40 m", (a[0] + b[0]) / 2 - 20, a[1] - 10);
  const c = project([1.75, -1.15, 0]);
  const d = project([1.75, 1.15, 0]);
  ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.stroke();
  ctx.fillText("2.30 m", d[0] + 8, (c[1] + d[1]) / 2);
}

canvas.addEventListener("pointerdown", event => {
  isDragging = true;
  lastX = event.clientX;
  lastY = event.clientY;
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", event => {
  if (!isDragging) return;
  angleY += (event.clientX - lastX) * 0.006;
  angleX += (event.clientY - lastY) * 0.006;
  angleX = Math.max(-1.2, Math.min(0.8, angleX));
  lastX = event.clientX;
  lastY = event.clientY;
  drawScene();
});
canvas.addEventListener("pointerup", () => { isDragging = false; });
canvas.addEventListener("wheel", event => {
  event.preventDefault();
  zoom *= event.deltaY > 0 ? 0.92 : 1.08;
  zoom = Math.max(0.55, Math.min(2.2, zoom));
  drawScene();
});

document.querySelectorAll(".sidebar-tab").forEach(tab => tab.addEventListener("click", () => setSidebar(tab.dataset.section)));
document.querySelectorAll(".bottom-tab").forEach(tab => tab.addEventListener("click", () => setBottomPanel(tab.dataset.panel)));
document.querySelectorAll(".view-modes button").forEach(button => button.addEventListener("click", () => setMode(button.dataset.mode)));
document.querySelectorAll(".tool-btn").forEach(button => button.addEventListener("click", () => {
  document.querySelectorAll(".tool-btn").forEach(item => item.classList.remove("active"));
  button.classList.add("active");
}));

document.getElementById("saveBtn").addEventListener("click", () => showToast("Project saved"));
document.getElementById("exportBtn").addEventListener("click", () => showToast("Export prepared"));
document.getElementById("undoBtn").addEventListener("click", () => showToast("Undo"));
document.getElementById("redoBtn").addEventListener("click", () => showToast("Redo"));
document.getElementById("aiBtn").addEventListener("click", () => showToast(`AI context: ${document.getElementById("selectionName").textContent}`));

let toastTimer;
function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1800);
}

window.addEventListener("resize", resizeCanvas);
setSidebar("evidence");
setBottomPanel("timeline");
resizeCanvas();
