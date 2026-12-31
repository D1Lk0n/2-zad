import { PoseLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0";

const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const video = document.getElementById("video");
const statusEl = document.getElementById("status");

const tintCanvas = document.createElement("canvas");
const tintCtx = tintCanvas.getContext("2d");

const GARMENT_SPRITES = {
  tee: "./assets/tee.png",
  hoodie: "./assets/hoodie.png",
  vest: "./assets/vest.png"
};
const loadedSprites = {};

let currentItem = "tee";
let sourceImg = null;
let lastObjectUrl = null;
let cameraActive = false;
let cameraRafId = null;
let landmarker = null;
let lastLandmarks = null;
let smoothLeft = null;
let smoothRight = null;

let panX = 0;
let panY = 0;
let isPanning = false;
let lastPointerX = 0;
let lastPointerY = 0;

const getScale = () => parseFloat(document.getElementById("scale").value);
const getOffset = () => parseFloat(document.getElementById("offset").value);
const getRotationRad = () => (parseFloat(document.getElementById("rotation").value) * Math.PI) / 180;
const getZoom = () => parseFloat(document.getElementById("zoom").value);
const getColor = () => document.getElementById("color").value;
const getAutoTilt = () => document.getElementById("auto-tilt").checked;
const showPoints = () => document.getElementById("show-points").checked;

function syncLabels() {
  document.getElementById("v-scale").textContent = getScale().toFixed(2);
  document.getElementById("v-offset").textContent = getOffset().toFixed(2);
  document.getElementById("v-rotation").textContent = `${parseInt(document.getElementById("rotation").value, 10)}°`;
  document.getElementById("v-zoom").textContent = `${getZoom().toFixed(2)}x`;
}

function preloadSprites() {
  Object.entries(GARMENT_SPRITES).forEach(([key, src]) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      loadedSprites[key] = img;
      renderFrame();
    };
    img.onerror = () => {
      loadedSprites[key] = null;
    };
    img.src = src;
  });
}

["scale", "offset", "rotation", "zoom"].forEach(id => {
  document.getElementById(id).addEventListener("input", () => {
    syncLabels();
    renderFrame();
  });
});

["color", "auto-tilt", "show-points"].forEach(id => {
  document.getElementById(id).addEventListener("input", renderFrame);
  document.getElementById(id).addEventListener("change", renderFrame);
});

document.querySelectorAll(".item-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".item-btn").forEach(b => (b.className = "item-btn secondary"));
    btn.className = "item-btn active";
    currentItem = btn.dataset.item;
    renderFrame();
  });
});

document.getElementById("reset-btn").addEventListener("click", () => {
  document.getElementById("scale").value = "1.20";
  document.getElementById("offset").value = "0.06";
  document.getElementById("rotation").value = "0";
  document.getElementById("zoom").value = "1.00";
  document.getElementById("color").value = "#2563eb";
  document.getElementById("auto-tilt").checked = false;
  panX = 0;
  panY = 0;
  smoothLeft = null;
  smoothRight = null;
  syncLabels();
  renderFrame();
});

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const zoomInput = document.getElementById("zoom");
  const delta = e.deltaY < 0 ? 0.15 : -0.15;
  const next = Math.min(3.5, Math.max(1.0, +(getZoom() + delta).toFixed(2)));
  zoomInput.value = next.toFixed(2);
  if (next === 1.0) {
    panX = 0;
    panY = 0;
  }
  syncLabels();
  renderFrame();
}, { passive: false });

canvas.addEventListener("pointerdown", (e) => {
  isPanning = true;
  lastPointerX = e.clientX;
  lastPointerY = e.clientY;
  canvas.classList.add("dragging");
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener("pointermove", (e) => {
  if (!isPanning) return;
  const rect = canvas.getBoundingClientRect();
  const ratioX = canvas.width / (rect.width || 1);
  const ratioY = canvas.height / (rect.height || 1);
  panX += (e.clientX - lastPointerX) * ratioX;
  panY += (e.clientY - lastPointerY) * ratioY;
  lastPointerX = e.clientX;
  lastPointerY = e.clientY;
  renderFrame();
});

function stopPan(e) {
  if (!isPanning) return;
  isPanning = false;
  canvas.classList.remove("dragging");
  if (e && canvas.hasPointerCapture(e.pointerId)) {
    canvas.releasePointerCapture(e.pointerId);
  }
}
canvas.addEventListener("pointerup", stopPan);
canvas.addEventListener("pointercancel", stopPan);

async function createLandmarkerFromVersion(version) {
  const vision = await FilesetResolver.forVisionTasks(
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${version}/wasm`
  );
  return PoseLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
      delegate: "GPU"
    },
    runningMode: "IMAGE",
    numPoses: 1
  });
}

async function initPose() {
  try {
    statusEl.textContent = "Ініціалізація MediaPipe PoseLandmarker (1.5.0)...";
    landmarker = await createLandmarkerFromVersion("1.5.0");
    statusEl.textContent = "Модель готова (1.5.0). Завантажте фото або увімкніть камеру.";
  } catch (primaryErr) {
    console.warn("Fallback to @mediapipe/tasks-vision@0.10.14:", primaryErr);
    try {
      const fallbackMod = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14");
      const vision = await fallbackMod.FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
      );
      landmarker = await fallbackMod.PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
          delegate: "GPU"
        },
        runningMode: "IMAGE",
        numPoses: 1
      });
      statusEl.textContent = "Модель готова (0.10.14 fallback). Завантажте фото або увімкніть камеру.";
    } catch (err) {
      console.error(err);
      statusEl.textContent = "MediaPipe не завантажився — доступне ручне накладання на полотні.";
    }
  }
}

function smoothPoint(prev, next, alpha = 0.35) {
  if (!next) return prev;
  if (!prev) return { x: next.x, y: next.y };
  return {
    x: prev.x + (next.x - prev.x) * alpha,
    y: prev.y + (next.y - prev.y) * alpha
  };
}

function drawTintedSprite(sprite, x, y, w, h, color) {
  const targetW = Math.max(1, Math.round(w));
  const targetH = Math.max(1, Math.round(h));
  if (tintCanvas.width !== targetW || tintCanvas.height !== targetH) {
    tintCanvas.width = targetW;
    tintCanvas.height = targetH;
  }
  tintCtx.clearRect(0, 0, targetW, targetH);
  tintCtx.globalCompositeOperation = "source-over";
  tintCtx.drawImage(sprite, 0, 0, targetW, targetH);
  tintCtx.globalCompositeOperation = "source-in";
  tintCtx.fillStyle = color;
  tintCtx.fillRect(0, 0, targetW, targetH);

  ctx.drawImage(sprite, x, y, w, h);
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.drawImage(tintCanvas, x, y, w, h);
  ctx.restore();
}

function drawVectorGarment(w, h, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = "rgba(15, 23, 42, 0.75)";
  ctx.lineWidth = 2;

  ctx.beginPath();
  if (currentItem === "tee") {
    ctx.moveTo(-w * 0.5, 0);
    ctx.lineTo(-w * 0.74, h * 0.20);
    ctx.lineTo(-w * 0.60, h * 0.34);
    ctx.lineTo(-w * 0.46, h * 0.24);
    ctx.lineTo(-w * 0.46, h * 0.92);
    ctx.lineTo(w * 0.46, h * 0.92);
    ctx.lineTo(w * 0.46, h * 0.24);
    ctx.lineTo(w * 0.60, h * 0.34);
    ctx.lineTo(w * 0.74, h * 0.20);
    ctx.lineTo(w * 0.5, 0);
    ctx.lineTo(w * 0.18, 0);
    ctx.quadraticCurveTo(0, h * 0.18, -w * 0.18, 0);
    ctx.closePath();
  } else if (currentItem === "hoodie") {
    ctx.roundRect(-w * 0.52, 0, w * 1.04, h, 24);
  } else {
    ctx.roundRect(-w * 0.48, 0, w * 0.26, h * 0.85, 10);
    ctx.roundRect(w * 0.22, 0, w * 0.26, h * 0.85, 10);
    ctx.roundRect(-w * 0.50, 0, w * 1.0, h * 0.18, 12);
  }
  ctx.fill();
  ctx.stroke();
}

function drawGarment(landmarks) {
  let cx = canvas.width * 0.5;
  let cy = canvas.height * 0.52;
  let shoulderWidth = canvas.width * 0.34;
  let autoAngle = 0;

  const ls = landmarks?.[11];
  const rs = landmarks?.[12];
  const visOk = ls && rs && (ls.visibility ?? 1) > 0.45 && (rs.visibility ?? 1) > 0.45;

  if (visOk) {
    const lxRaw = (cameraActive ? 1 - ls.x : ls.x) * canvas.width;
    const lyRaw = ls.y * canvas.height;
    const rxRaw = (cameraActive ? 1 - rs.x : rs.x) * canvas.width;
    const ryRaw = rs.y * canvas.height;

    smoothLeft = smoothPoint(smoothLeft, { x: lxRaw, y: lyRaw });
    smoothRight = smoothPoint(smoothRight, { x: rxRaw, y: ryRaw });

    const dx = smoothRight.x - smoothLeft.x;
    const dy = smoothRight.y - smoothLeft.y;
    const dist = Math.hypot(dx, dy);

    if (dist > canvas.width * 0.08 && dist < canvas.width * 0.9) {
      cx = (smoothLeft.x + smoothRight.x) / 2;
      cy = (smoothLeft.y + smoothRight.y) / 2;
      shoulderWidth = dist;
      if (getAutoTilt()) {
        autoAngle = Math.max(-0.5, Math.min(0.5, Math.atan2(dy, dx)));
      }
    }

    if (showPoints()) {
      ctx.save();
      ctx.fillStyle = "#22c55e";
      [smoothLeft, smoothRight].forEach(pt => {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    }
  }

  const scale = getScale();
  const w = shoulderWidth * scale;
  const h = w * (currentItem === "hoodie" ? 1.15 : 0.95);
  const yShift = canvas.height * (getOffset() * 0.45);
  const totalAngle = autoAngle + getRotationRad();
  const color = getColor();

  ctx.save();
  ctx.translate(cx, cy + yShift);
  ctx.rotate(totalAngle);
  ctx.globalAlpha = 0.85;

  const sprite = loadedSprites[currentItem];
  if (sprite) {
    const drawW = w * 1.32;
    const drawH = h * 1.08;
    drawTintedSprite(sprite, -drawW / 2, -h * 0.08, drawW, drawH, color);
  } else {
    ctx.globalAlpha = 0.62;
    drawVectorGarment(w, h, color);
  }

  ctx.restore();
}

function renderFrame() {
  const zoom = getZoom();
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2 + panX, canvas.height / 2 + panY);
  ctx.scale(zoom, zoom);
  ctx.translate(-canvas.width / 2, -canvas.height / 2);

  if (cameraActive && video.readyState >= 2) {
    ctx.save();
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    ctx.restore();
  } else if (sourceImg) {
    ctx.drawImage(sourceImg, 0, 0, canvas.width, canvas.height);
  } else {
    ctx.fillStyle = "#1f2937";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  drawGarment(lastLandmarks);
  ctx.restore();
}

document.getElementById("file-input").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  cameraActive = false;
  if (cameraRafId) {
    cancelAnimationFrame(cameraRafId);
    cameraRafId = null;
  }
  smoothLeft = null;
  smoothRight = null;
  panX = 0;
  panY = 0;

  if (lastObjectUrl) {
    URL.revokeObjectURL(lastObjectUrl);
  }
  const objectUrl = URL.createObjectURL(file);
  lastObjectUrl = objectUrl;

  const img = new Image();
  img.onload = async () => {
    const ratio = Math.min(640 / img.width, 480 / img.height, 1);
    canvas.width = Math.round(img.width * ratio);
    canvas.height = Math.round(img.height * ratio);
    sourceImg = img;
    lastLandmarks = null;

    if (landmarker) {
      await landmarker.setOptions({ runningMode: "IMAGE" });
      const res = landmarker.detect(img);
      lastLandmarks = res.landmarks?.[0] || null;
      statusEl.textContent = lastLandmarks
        ? "Позу розпізнано — увімкніть «Автонахил по плечах» або підлаштуйте поворот і зум вручну."
        : "Плечі не знайдено — використайте повзунки та перетягування для ручної примірки.";
    }
    renderFrame();
  };
  img.src = objectUrl;
});

document.getElementById("cam-btn").addEventListener("click", async () => {
  if (!cameraActive) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      video.srcObject = stream;
      await video.play();
      cameraActive = true;
      sourceImg = null;
      smoothLeft = null;
      smoothRight = null;
      panX = 0;
      panY = 0;
      if (landmarker) await landmarker.setOptions({ runningMode: "VIDEO" });
      statusEl.textContent = "Камера активна.";
      loopCamera();
    } catch (err) {
      statusEl.textContent = "Не вдалося отримати доступ до камери.";
    }
  } else {
    cameraActive = false;
    if (cameraRafId) {
      cancelAnimationFrame(cameraRafId);
      cameraRafId = null;
    }
    const tracks = video.srcObject?.getTracks() || [];
    tracks.forEach(t => t.stop());
    statusEl.textContent = "Камеру вимкнено.";
  }
});

async function loopCamera() {
  if (!cameraActive) return;
  if (video.readyState >= 2) {
    canvas.width = 640;
    canvas.height = 480;
    if (landmarker) {
      const res = landmarker.detectForVideo(video, performance.now());
      lastLandmarks = res.landmarks?.[0] || null;
    }
    renderFrame();
  }
  cameraRafId = requestAnimationFrame(loopCamera);
}

preloadSprites();
syncLabels();
initPose();
renderFrame();
