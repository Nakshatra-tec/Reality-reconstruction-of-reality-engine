import {
  chamferDistance,
  estimateUncertainty,
  hausdorffDistance,
  reconstructionQuality
} from "./scientific.js";

const reference = [100, 100.4, 99.7, 100.8, 99.9, 101.1, 100.2, 99.6];
const measured = [99.9, 100.8, 99.3, 101.2, 100.1, 100.7, 100.6, 99.4];
const referencePoints = reference.map((value, index) => [index, value]);
const measuredPoints = measured.map((value, index) => [index, value]);

const evidence = [
  { id: "EV-01", title: "Laser scan A", meta: "8 observations · 12 Dec", detail: "LiDAR capture at 2.4 mm nominal resolution. Instrument error: 0.08 mm. Linked to reconstruction run RV-104." },
  { id: "EV-02", title: "Ground control point", meta: "3 anchors · 11 Dec", detail: "Survey-grade anchors used as the reference baseline. Maximum control deviation: 0.12 mm." },
  { id: "EV-03", title: "Stereo reconstruction", meta: "Run RV-104 · 12 Dec", detail: "Photogrammetric mesh generated from 42 calibrated images. Measurement comparison is scoped to the point set above." }
];

function format(value, digits = 3) {
  return Number(value).toFixed(digits);
}

function drawChart() {
  const canvas = document.querySelector("#comparison-chart");
  const context = canvas.getContext("2d");
  const bounds = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = bounds.width * ratio;
  canvas.height = bounds.height * ratio;
  context.scale(ratio, ratio);

  const width = bounds.width;
  const height = bounds.height;
  const padding = { left: 48, right: 18, top: 18, bottom: 32 };
  const all = [...reference, ...measured];
  const low = Math.floor(Math.min(...all) - 0.5);
  const high = Math.ceil(Math.max(...all) + 0.5);
  const x = (index) => padding.left + index * (width - padding.left - padding.right) / (reference.length - 1);
  const y = (value) => padding.top + (high - value) * (height - padding.top - padding.bottom) / (high - low);

  context.clearRect(0, 0, width, height);
  context.font = "12px Segoe UI";
  context.fillStyle = "#94a8c1";
  context.textAlign = "right";
  for (let value = low; value <= high; value++) {
    const yPosition = y(value);
    context.beginPath();
    context.moveTo(padding.left, yPosition);
    context.lineTo(width - padding.right, yPosition);
    context.strokeStyle = "#26384f";
    context.stroke();
    context.fillText(String(value), padding.left - 8, yPosition + 4);
  }

  function line(values, color) {
    context.beginPath();
    values.forEach((value, index) => {
      const pointX = x(index);
      const pointY = y(value);
      if (index === 0) context.moveTo(pointX, pointY);
      else context.lineTo(pointX, pointY);
    });
    context.strokeStyle = color;
    context.lineWidth = 2.5;
    context.stroke();
  }

  line(reference, "#67d4ff");
  line(measured, "#ffc778");

  measured.forEach((value, index) => {
    context.beginPath();
    context.arc(x(index), y(value), 4, 0, Math.PI * 2);
    context.fillStyle = "#ffc778";
    context.fill();
  });
}

function update() {
  const instrumentError = Math.max(0, Number(document.querySelector("#instrument-error").value) || 0);
  const quality = reconstructionQuality(measured, reference);
  const uncertainty = estimateUncertainty(measured, instrumentError);

  document.querySelector("#accuracy").textContent = `${format(quality.accuracy, 1)}%`;
  document.querySelector("#rmse").textContent = format(quality.rmse, 3);
  document.querySelector("#max-error").textContent = format(quality.maxAbsError, 3);
  document.querySelector("#uncertainty").textContent = `±${format(uncertainty.expanded, 3)}`;
  document.querySelector("#chamfer").textContent = format(chamferDistance(measuredPoints, referencePoints), 3);
  document.querySelector("#hausdorff").textContent = format(hausdorffDistance(measuredPoints, referencePoints), 3);
  drawChart();
}

function renderEvidence() {
  const list = document.querySelector("#evidence-list");
  document.querySelector("#evidence-count").textContent = evidence.length;
  evidence.forEach((item, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "evidence-item";
    button.innerHTML = `<strong>${item.id} · ${item.title}</strong><span>${item.meta}</span>`;
    button.addEventListener("click", () => {
      document.querySelectorAll(".evidence-item").forEach((node) => node.classList.remove("active"));
      button.classList.add("active");
      const detail = document.querySelector("#evidence-detail");
      detail.hidden = false;
      detail.textContent = item.detail;
      document.querySelector(".comparison-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    list.append(button);
  });
}

document.querySelector("#instrument-error").addEventListener("input", update);
document.querySelector("#export-button").addEventListener("click", () => {
  const quality = reconstructionQuality(measured, reference);
  const uncertainty = estimateUncertainty(measured, Number(document.querySelector("#instrument-error").value) || 0);
  const report = { quality, uncertainty, chamferDistance: chamferDistance(measuredPoints, referencePoints), hausdorffDistance: hausdorffDistance(measuredPoints, referencePoints), evidence };
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  link.download = "scientific-validation-evidence.json";
  link.click();
  URL.revokeObjectURL(link.href);
});

window.addEventListener("resize", drawChart);
renderEvidence();
update();
