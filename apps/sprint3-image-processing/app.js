const state = {
  images: [],
  selectedImage: null,
  zoom: 1,
  calibrationImage: null,
  calibrationPoints: [],
  measurementPoints: [],
  homography: null,
  measuring: false,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}

function dHash(image) {
  const canvas = document.createElement("canvas");
  canvas.width = 9;
  canvas.height = 8;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0, 9, 8);
  const data = context.getImageData(0, 0, 9, 8).data;
  let hash = "";
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const a = y * 9 + x;
      const b = a + 1;
      const left = data[a * 4] * 0.299 + data[a * 4 + 1] * 0.587 + data[a * 4 + 2] * 0.114;
      const right = data[b * 4] * 0.299 + data[b * 4 + 1] * 0.587 + data[b * 4 + 2] * 0.114;
      hash += left > right ? "1" : "0";
    }
  }
  return hash;
}

function hammingDistance(a, b) {
  let distance = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) distance++;
  return distance;
}

function assessImage(image) {
  const width = 320;
  const height = Math.max(1, Math.round(image.height * width / image.width));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  const gray = new Float32Array(width * height);
  let luminanceSum = 0;
  let luminanceSqSum = 0;

  for (let i = 0; i < gray.length; i++) {
    const value = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
    gray[i] = value;
    luminanceSum += value;
    luminanceSqSum += value * value;
  }

  const mean = luminanceSum / gray.length;
  const luminanceVariance = luminanceSqSum / gray.length - mean * mean;
  let laplacianSum = 0;
  let laplacianSqSum = 0;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const laplacian =
        4 * gray[i] -
        gray[i - 1] -
        gray[i + 1] -
        gray[i - width] -
        gray[i + width];
      laplacianSum += laplacian;
      laplacianSqSum += laplacian * laplacian;
    }
  }

  const laplaceCount = (width - 2) * (height - 2);
  const laplaceMean = laplacianSum / laplaceCount;
  const sharpness = laplacianSqSum / laplaceCount - laplaceMean * laplaceMean;

  const exposure = mean < 55 ? "Underexposed" : mean > 205 ? "Overexposed" : "Well exposed";
  const sharpnessScore = Math.max(0, Math.min(100, 100 * (1 - Math.exp(-sharpness / 260))));
  const exposureScore = Math.max(0, 100 - Math.abs(mean - 128) / 1.28);
  const contrastScore = Math.max(0, Math.min(100, Math.sqrt(luminanceVariance) * 1.8));
  const quality = Math.round(sharpnessScore * 0.5 + exposureScore * 0.25 + contrastScore * 0.25);
  const blurred = sharpness < 100;

  return {
    sharpness: Math.round(sharpness),
    exposure,
    mean: Math.round(mean),
    blurred,
    quality,
    contrast: Math.round(Math.sqrt(luminanceVariance)),
  };
}

async function processFiles(files) {
  const validFiles = [...files].filter((file) => file.type.startsWith("image/"));
  if (!validFiles.length) return;
  $("#dropZone").hidden = true;
  $("#analysisWorkspace").hidden = false;
  syncImagesToApi(validFiles);

  for (const file of validFiles) {
    if (state.images.some((item) => item.file.name === file.name && item.file.size === file.size)) continue;
    const url = URL.createObjectURL(file);
    const image = await loadImage(url);
    const metrics = assessImage(image);
    state.images.push({ file, url, image, hash: dHash(image), metrics, duplicate: null });
  }

  async function syncImagesToApi(files) {
    if (location.protocol === "file:") return;
    const formData = new FormData();
    files.forEach((file) => formData.append("files", file));
    try {
      const response = await fetch("/api/v1/images", { method: "POST", body: formData });
      if (!response.ok) return;
      const payload = await response.json();
      (payload.images || []).forEach((record) => {
        const item = state.images.find((candidate) =>
          candidate.file.name === record.filename && candidate.apiId === undefined
        );
        if (item) item.apiId = record.id;
      });
    } catch (_) {
      // The browser prototype remains usable when the API server is not running.
    }
  }

  for (let i = 0; i < state.images.length; i++) {
    let duplicateIndex = null;
    for (let j = 0; j < i; j++) {
      if (hammingDistance(state.images[i].hash, state.images[j].hash) <= 8) {
        duplicateIndex = j;
        break;
      }
    }
    state.images[i].duplicate = duplicateIndex;
  }

  renderImageResults();
  if (!state.selectedImage && state.images.length) selectImage(state.images[0]);
}

function renderImageResults() {
  const images = state.images;
  const blurCount = images.filter((item) => item.metrics.blurred).length;
  const duplicateIndexes = new Set(images.filter((item) => item.duplicate !== null).map((item) => item.duplicate));
  const average = images.length
    ? Math.round(images.reduce((sum, item) => sum + item.metrics.quality, 0) / images.length)
    : 0;

  $("#totalCount").textContent = images.length;
  $("#blurCount").textContent = blurCount;
  $("#blurPercent").textContent = `${images.length ? Math.round(blurCount / images.length * 100) : 0}% of set`;
  $("#duplicateCount").textContent = duplicateIndexes.size;
  $("#averageQuality").textContent = average;
  $("#resultCount").textContent = `${images.length} image${images.length === 1 ? "" : "s"}`;

  $("#imageTable").innerHTML = images.map((item, index) => `
    <tr data-index="${index}" class="${state.selectedImage === item ? "selected" : ""}">
      <td>
        <div class="table-image">
          <img src="${item.url}" alt="" />
          <span>${escapeHtml(item.file.name)}</span>
        </div>
      </td>
      <td><strong>${item.metrics.quality}</strong>/100</td>
      <td>${item.metrics.sharpness}</td>
      <td>${item.metrics.exposure}</td>
      <td><span class="badge ${item.metrics.blurred ? "bad" : ""}">${item.metrics.blurred ? "Blur" : "Sharp"}</span></td>
      <td>${item.duplicate === null ? '<span class="badge">Unique</span>' : `<span class="badge warning">Duplicate #${item.duplicate + 1}</span>`}</td>
    </tr>
  `).join("");

  $$("#imageTable tr").forEach((row) => {
    row.addEventListener("click", () => selectImage(state.images[Number(row.dataset.index)]));
  });
}

function escapeHtml(value) {
  const element = document.createElement("span");
  element.textContent = value;
  return element.innerHTML;
}

function selectImage(item) {
  state.selectedImage = item;
  state.zoom = 1;
  $("#selectedName").textContent = item.file.name;
  $("#zoomValue").textContent = "100%";
  drawInspectionImage();
  renderQualityReport(item);
  renderImageResults();
}

function drawInspectionImage() {
  if (!state.selectedImage) return;
  const canvas = $("#inspectionCanvas");
  const context = canvas.getContext("2d");
  const image = state.selectedImage.image;
  canvas.width = Math.round(image.naturalWidth * state.zoom);
  canvas.height = Math.round(image.naturalHeight * state.zoom);
  const stage = $("#imageStage");
  const maxWidth = stage.clientWidth - 30;
  const maxHeight = stage.clientHeight - 30;
  const scale = Math.min(maxWidth / canvas.width, maxHeight / canvas.height, 1);
  canvas.style.width = `${canvas.width * scale}px`;
  canvas.style.height = `${canvas.height * scale}px`;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
}

function renderQualityReport(item) {
  const metrics = item.metrics;
  $("#qualityReport").innerHTML = `
    <div class="quality-score">
      <div class="score-ring">${metrics.quality}</div>
      <div>
        <strong>${metrics.quality >= 75 ? "Good image" : metrics.quality >= 50 ? "Acceptable image" : "Low quality"}</strong>
        <span>${metrics.blurred ? "Blur correction recommended" : "Sharpness acceptable"}</span>
      </div>
    </div>
    <div class="report-row"><span>Sharpness variance</span><strong>${metrics.sharpness}</strong></div>
    <div class="report-row"><span>Blur status</span><strong class="${metrics.blurred ? "bad" : "good"}">${metrics.blurred ? "Detected" : "Not detected"}</strong></div>
    <div class="report-row"><span>Exposure</span><strong>${metrics.exposure}</strong></div>
    <div class="report-row"><span>Luminance</span><strong>${metrics.mean}/255</strong></div>
    <div class="report-row"><span>Contrast</span><strong>${metrics.contrast}</strong></div>
  `;
}

function clearImages() {
  state.images.forEach((item) => URL.revokeObjectURL(item.url));
  state.images = [];
  state.selectedImage = null;
  $("#imageTable").innerHTML = "";
  $("#dropZone").hidden = false;
  $("#analysisWorkspace").hidden = true;
  $("#imageInput").value = "";
}

function exportCsv() {
  if (!state.images.length) return;
  const rows = [
    ["Image", "Quality", "Sharpness", "Exposure", "Blur", "Duplicate"],
    ...state.images.map((item) => [
      item.file.name,
      item.metrics.quality,
      item.metrics.sharpness,
      item.metrics.exposure,
      item.metrics.blurred ? "Yes" : "No",
      item.duplicate === null ? "Unique" : `Duplicate of ${item.duplicate + 1}`,
    ]),
  ];
  const csv = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "image-quality-results.csv";
  link.click();
  URL.revokeObjectURL(url);
}

async function loadCalibrationImage(file) {
  if (!file) return;
  if (state.calibrationImage?.url) URL.revokeObjectURL(state.calibrationImage.url);
  const url = URL.createObjectURL(file);
  const image = await loadImage(url);
  state.calibrationImage = { file, url, image };
  state.calibrationPoints = [];
  state.measurementPoints = [];
  state.homography = null;
  state.measuring = false;
  $("#calibrationFileName").textContent = file.name;
  $("#emptyCalibration").hidden = true;
  $("#calibrationCanvas").style.display = "block";
  resetCalibrationResult();
  drawCalibrationCanvas();
  renderCalibrationPoints();
}

function drawCalibrationCanvas() {
  if (!state.calibrationImage) return;
  const canvas = $("#calibrationCanvas");
  const context = canvas.getContext("2d");
  const image = state.calibrationImage.image;
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;

  const stage = $("#calibrationStage");
  const scale = Math.min((stage.clientWidth - 20) / canvas.width, (stage.clientHeight - 20) / canvas.height, 1);
  canvas.style.width = `${canvas.width * scale}px`;
  canvas.style.height = `${canvas.height * scale}px`;

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0);
  drawCalibrationOverlay(context);
}

function drawCalibrationOverlay(context) {
  const points = state.calibrationPoints;
  if (points.length > 1) {
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) context.lineTo(points[i].x, points[i].y);
    if (points.length === 4) context.closePath();
    context.strokeStyle = "#64b89d";
    context.lineWidth = Math.max(3, context.canvas.width / 500);
    context.stroke();
  }
  points.forEach((point, index) => {
    const radius = Math.max(7, context.canvas.width / 150);
    context.beginPath();
    context.arc(point.x, point.y, radius, 0, Math.PI * 2);
    context.fillStyle = "#147d64";
    context.fill();
    context.strokeStyle = "white";
    context.lineWidth = 3;
    context.stroke();
    context.fillStyle = "white";
    context.font = `bold ${radius * 1.25}px sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(String(index + 1), point.x, point.y);
  });

  if (state.measurementPoints.length) {
    context.strokeStyle = "#f2b84b";
    context.lineWidth = Math.max(3, context.canvas.width / 500);
    context.beginPath();
    state.measurementPoints.forEach((point, index) => {
      if (index === 0) context.moveTo(point.x, point.y);
      else context.lineTo(point.x, point.y);
    });
    context.stroke();
    state.measurementPoints.forEach((point) => {
      context.beginPath();
      context.arc(point.x, point.y, Math.max(8, context.canvas.width / 140), 0, Math.PI * 2);
      context.fillStyle = "#f2b84b";
      context.fill();
    });
  }
}

function renderCalibrationPoints() {
  $("#pointCount").textContent = `${state.calibrationPoints.length} / 4`;
  $$("#pointList button").forEach((button, index) => {
    const point = state.calibrationPoints[index];
    button.classList.toggle("set", Boolean(point));
    button.disabled = true;
    button.querySelector("b").textContent = point
      ? `${Math.round(point.x)}, ${Math.round(point.y)}`
      : "—";
  });
}

function calibrationPointFromEvent(event) {
  const canvas = $("#calibrationCanvas");
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * canvas.width / rect.width,
    y: (event.clientY - rect.top) * canvas.height / rect.height,
  };
}

function solveLinearSystem(matrix, vector) {
  const n = vector.length;
  const augmented = matrix.map((row, i) => [...row, vector[i]]);
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(augmented[r][i]) > Math.abs(augmented[pivot][i])) pivot = r;
    }
    [augmented[i], augmented[pivot]] = [augmented[pivot], augmented[i]];
    const divisor = augmented[i][i];
    if (Math.abs(divisor) < 1e-12) return null;
    for (let c = i; c <= n; c++) augmented[i][c] /= divisor;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const factor = augmented[r][i];
      for (let c = i; c <= n; c++) augmented[r][c] -= factor * augmented[i][c];
    }
  }
  return augmented.map((row) => row[n]);
}

function computeHomography(source, squareSize) {
  const boardColumns = Math.max(1, Number($("#boardColumns").value));
  const boardRows = Math.max(1, Number($("#boardRows").value));
  const width = (boardColumns - 1) * squareSize;
  const height = (boardRows - 1) * squareSize;
  const destination = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const matrix = [];
  const vector = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = source[i];
    const u = destination[i].x;
    const v = destination[i].y;
    matrix.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    vector.push(u);
    matrix.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    vector.push(v);
  }
  const h = solveLinearSystem(matrix, vector);
  if (!h) return null;
  return [...h, 1];
}

function transformPoint(h, point) {
  const denominator = h[6] * point.x + h[7] * point.y + h[8];
  return {
    x: (h[0] * point.x + h[1] * point.y + h[2]) / denominator,
    y: (h[3] * point.x + h[4] * point.y + h[5]) / denominator,
  };
}

function invertHomography(h) {
  const a = h[0], b = h[1], c = h[2];
  const d = h[3], e = h[4], f = h[5];
  const g = h[6], i = h[7], j = h[8];
  const det =
    a * (e * j - f * i) -
    b * (d * j - f * g) +
    c * (d * i - e * g);
  if (Math.abs(det) < 1e-12) return null;
  return [
    (e * j - f * i) / det,
    (c * i - b * j) / det,
    (b * f - c * e) / det,
    (f * g - d * j) / det,
    (a * j - c * g) / det,
    (c * d - a * f) / det,
    (d * i - e * g) / det,
    (b * g - a * i) / det,
    (a * e - b * d) / det,
  ];
}

function calculateCalibration() {
  if (state.calibrationPoints.length !== 4) {
    alert("Place all four reference corner points before calculating.");
    return;
  }
  const squareSize = Number($("#squareSize").value);
  if (!squareSize || squareSize <= 0) {
    alert("Enter a valid square size.");
    return;
  }
  const h = computeHomography(state.calibrationPoints, squareSize);
  if (!h) {
    alert("Calibration could not be solved. Reset and place the four corners again.");
    return;
  }
  state.homography = h;
  const inverse = invertHomography(h);
  if (!inverse) return;

  const squarePixelCorners = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ].map((point) => transformPoint(inverse, point));

  const boardColumns = Math.max(1, Number($("#boardColumns").value));
  const boardRows = Math.max(1, Number($("#boardRows").value));
  const destWidth = (boardColumns - 1) * squareSize;
  const destHeight = (boardRows - 1) * squareSize;

  let error = 0;
  const source = state.calibrationPoints;
  const destination = [
    { x: 0, y: 0 },
    { x: destWidth, y: 0 },
    { x: destWidth, y: destHeight },
    { x: 0, y: destHeight },
  ];
  source.forEach((point, i) => {
    const projected = transformPoint(h, point);
    error += Math.hypot(projected.x - destination[i].x, projected.y - destination[i].y);
  });
  error /= 4;

  const scaleX = destWidth / (Math.hypot(
    state.calibrationPoints[1].x - state.calibrationPoints[0].x,
    state.calibrationPoints[1].y - state.calibrationPoints[0].y
  ));
  const scaleY = destHeight / (Math.hypot(
    state.calibrationPoints[3].x - state.calibrationPoints[0].x,
    state.calibrationPoints[3].y - state.calibrationPoints[0].y
  ));

  $("#resultState").innerHTML = `
    <div class="result-ring success">✓</div>
    <strong>Calibration complete</strong>
    <span>Reference mapping is ready.</span>
  `;
  $("#calibrationMetrics").hidden = false;
  $("#scaleX").textContent = `${scaleX.toFixed(4)} mm/px`;
  $("#scaleY").textContent = `${scaleY.toFixed(4)} mm/px`;
  $("#reprojectionError").textContent = `${error.toFixed(3)} mm`;
  $("#startMeasurement").disabled = false;
  $("#measurementStatus").textContent = "Ready";
  state.measuring = false;
  state.measurementPoints = [];
  drawCalibrationCanvas();
}

function resetCalibrationResult() {
  state.homography = null;
  $("#resultState").innerHTML = `
    <div class="result-ring pending">—</div>
    <strong>Not calibrated</strong>
    <span>Complete the reference setup.</span>
  `;
  $("#calibrationMetrics").hidden = true;
  $("#startMeasurement").disabled = true;
  $("#measurementStatus").textContent = "Disabled";
  $("#measurementOutput").innerHTML = "<span>Distance</span><strong>—</strong>";
}

function resetCalibration() {
  state.calibrationPoints = [];
  state.measurementPoints = [];
  state.measuring = false;
  resetCalibrationResult();
  renderCalibrationPoints();
  drawCalibrationCanvas();
}

$$(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    $$(".nav-item").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    $$(".view").forEach((view) => view.classList.remove("active"));
    if (button.dataset.view === "processing") {
      $("#processingView").classList.add("active");
      $("#eyebrow").textContent = "IMAGE PROCESSING";
      $("#pageTitle").textContent = "Image quality assessment";
    } else {
      $("#calibrationView").classList.add("active");
      $("#eyebrow").textContent = "CAMERA CALIBRATION";
      $("#pageTitle").textContent = "Calibration workspace";
      setTimeout(drawCalibrationCanvas, 0);
    }
  });
});

$("#themeButton").addEventListener("click", () => document.body.classList.toggle("dark"));
$("#imageInput").addEventListener("change", (event) => processFiles(event.target.files));
$("#clearImages").addEventListener("click", clearImages);
$("#exportCsv").addEventListener("click", exportCsv);
$("#calibrationInput").addEventListener("change", (event) => loadCalibrationImage(event.target.files[0]));

$("#zoomOut").addEventListener("click", () => {
  state.zoom = Math.max(.5, state.zoom - .25);
  $("#zoomValue").textContent = `${Math.round(state.zoom * 100)}%`;
  drawInspectionImage();
});
$("#zoomIn").addEventListener("click", () => {
  state.zoom = Math.min(4, state.zoom + .25);
  $("#zoomValue").textContent = `${Math.round(state.zoom * 100)}%`;
  drawInspectionImage();
});

const dropZone = $("#dropZone");
["dragenter", "dragover"].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("dragging");
  });
});
["dragleave", "drop"].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("dragging");
  });
});
dropZone.addEventListener("drop", (event) => processFiles(event.dataTransfer.files));

$("#calibrationCanvas").addEventListener("click", (event) => {
  if (!state.calibrationImage) return;
  const point = calibrationPointFromEvent(event);
  if (state.measuring && state.homography) {
    if (state.measurementPoints.length < 2) {
      state.measurementPoints.push(point);
      if (state.measurementPoints.length === 2) {
        const physicalA = transformPoint(state.homography, state.measurementPoints[0]);
        const physicalB = transformPoint(state.homography, state.measurementPoints[1]);
        const distance = Math.hypot(physicalB.x - physicalA.x, physicalB.y - physicalA.y);
        $("#measurementOutput").innerHTML = `<span>Distance</span><strong>${distance.toFixed(2)} mm</strong>`;
        state.measuring = false;
        $("#measurementStatus").textContent = "Complete";
      }
    }
  } else if (state.calibrationPoints.length < 4) {
    state.calibrationPoints.push(point);
  }
  renderCalibrationPoints();
  drawCalibrationCanvas();
});

$("#removeCalibrationPoint").addEventListener("click", () => {
  if (state.measuring) state.measurementPoints = [];
  else state.calibrationPoints.pop();
  renderCalibrationPoints();
  resetCalibrationResult();
  drawCalibrationCanvas();
});
$("#resetPoints").addEventListener("click", resetCalibration);
$("#calculateCalibration").addEventListener("click", calculateCalibration);
$("#fitCalibrationImage").addEventListener("click", drawCalibrationCanvas);
$("#startMeasurement").addEventListener("click", () => {
  state.measuring = true;
  state.measurementPoints = [];
  $("#measurementStatus").textContent = "Click 2 points";
  $("#measurementOutput").innerHTML = "<span>Distance</span><strong>—</strong>";
  drawCalibrationCanvas();
});
window.addEventListener("resize", () => {
  drawInspectionImage();
  drawCalibrationCanvas();
});
