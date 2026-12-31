import { PoseLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0"; // Імпортуємо детектор пози та завантажувач WASM MediaPipe 1.5.0

const canvas = document.getElementById("canvas"); // Полотно для виведення фото/відео та одягу
const ctx = canvas.getContext("2d"); // 2D-контекст малювання
const video = document.getElementById("video"); // Елемент відеопотоку з камери
const statusEl = document.getElementById("status"); // Рядок статусу для користувача

const tintCanvas = document.createElement("canvas"); // Прихований буфер для тонування спрайтів
const tintCtx = tintCanvas.getContext("2d"); // 2D-контекст буфера тонування

const SPRITES = { // Шляхи до PNG-спрайтів одягу
  tee: "./assets/tee.png",
  hoodie: "./assets/hoodie.png",
  vest: "./assets/vest.png"
};
const sprites = {}; // Кеш завантажених зображень

const SPRITE_FIT = { // Базова геометрія спрайтів із нульовим вертикальним зміщенням
  tee:    { w: 1.68, h: 1.22, y: 0 },
  hoodie: { w: 1.85, h: 1.32, y: 0 },
  vest:   { w: 1.62, h: 1.20, y: 0 }
};

let currentItem = "tee"; // Активний елемент одягу
let sourceImg = null; // Завантажене фото
let cameraActive = false; // Чи увімкнена камера
let rafId = null; // ID кадру requestAnimationFrame
let landmarker = null; // Екземпляр PoseLandmarker
let lastLandmarks = null; // Останні ключові точки пози
let smoothLeft = null; // Згладжене ліве плече (landmark 11)
let smoothRight = null; // Згладжене праве плече (landmark 12)

let panX = 0; // Зсув полотна по X
let panY = 0; // Зсув полотна по Y
let isPanning = false; // Чи триває перетягування
let lastX = 0; // Попередня координата X курсора
let lastY = 0; // Попередня координата Y курсора

const val = (id) => parseFloat(document.getElementById(id).value); // Числове значення повзунка
const checked = (id) => document.getElementById(id).checked; // Стан чекбокса

function syncLabels() { // Оновлює підписи значень біля повзунків
  document.getElementById("v-scale").textContent = val("scale").toFixed(2);
  document.getElementById("v-offset").textContent = val("offset").toFixed(2);
  document.getElementById("v-rotation").textContent = `${parseInt(document.getElementById("rotation").value, 10)}°`;
  document.getElementById("v-zoom").textContent = `${val("zoom").toFixed(2)}x`;
}

function loadSprites() { // Завантажує спрайти та перемальовує кадр після готовності
  for (const [key, src] of Object.entries(SPRITES)) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      sprites[key] = img;
      renderFrame();
    };
    img.onerror = () => {
      sprites[key] = null;
    };
    img.src = src;
  }
}

["scale", "offset", "rotation", "zoom"].forEach((id) => { // Реакція на рух повзунків
  document.getElementById(id).addEventListener("input", () => {
    syncLabels();
    renderFrame();
  });
});

["color", "auto-tilt", "show-points"].forEach((id) => { // Реакція на зміну кольору та прапорців
  document.getElementById(id).addEventListener("input", renderFrame);
  document.getElementById(id).addEventListener("change", renderFrame);
});

document.querySelectorAll(".item-btn").forEach((btn) => { // Перемикання типу одягу
  btn.addEventListener("click", () => {
    document.querySelectorAll(".item-btn").forEach((b) => (b.className = "item-btn secondary"));
    btn.className = "item-btn active";
    currentItem = btn.dataset.item;
    renderFrame();
  });
});

document.getElementById("reset-btn").addEventListener("click", () => { // Скидання налаштувань і згладжування
  document.getElementById("scale").value = "1.15";
  document.getElementById("offset").value = "0.00";
  document.getElementById("rotation").value = "0";
  document.getElementById("zoom").value = "1.00";
  document.getElementById("color").value = "#2563eb";
  document.getElementById("auto-tilt").checked = true;
  panX = panY = 0;
  smoothLeft = smoothRight = null;
  syncLabels();
  renderFrame();
});

canvas.addEventListener("wheel", (e) => { // Масштабування коліщатком миші
  e.preventDefault();
  const zoomEl = document.getElementById("zoom");
  const next = Math.min(3.5, Math.max(1.0, +(val("zoom") + (e.deltaY < 0 ? 0.15 : -0.15)).toFixed(2)));
  zoomEl.value = next.toFixed(2);
  if (next === 1.0) panX = panY = 0;
  syncLabels();
  renderFrame();
}, { passive: false });

canvas.addEventListener("pointerdown", (e) => { // Початок перетягування полотна
  isPanning = true;
  lastX = e.clientX;
  lastY = e.clientY;
  canvas.classList.add("dragging");
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener("pointermove", (e) => { // Переміщення полотна в координатах canvas
  if (!isPanning) return;
  const rect = canvas.getBoundingClientRect();
  panX += (e.clientX - lastX) * (canvas.width / (rect.width || 1));
  panY += (e.clientY - lastY) * (canvas.height / (rect.height || 1));
  lastX = e.clientX;
  lastY = e.clientY;
  renderFrame();
});

function stopPan(e) { // Завершення перетягування
  if (!isPanning) return;
  isPanning = false;
  canvas.classList.remove("dragging");
  if (e && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
}
canvas.addEventListener("pointerup", stopPan);
canvas.addEventListener("pointercancel", stopPan);

async function initPose() { // Ініціалізує MediaPipe PoseLandmarker 1.5.0
  try {
    statusEl.textContent = "Ініціалізація MediaPipe PoseLandmarker (1.5.0)...";
    const vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm"
    );
    landmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
        delegate: "GPU"
      },
      runningMode: "IMAGE",
      numPoses: 1
    });
    statusEl.textContent = "Модель готова (1.5.0). Завантажте фото або увімкніть камеру.";
  } catch (err) {
    console.error(err);
    statusEl.textContent = "Помилка завантаження MediaPipe 1.5.0.";
  }
}

function smooth(prev, next, alpha = 0.35) { // Експоненційне згладжування точок плечей
  if (!next) return prev;
  if (!prev) return { x: next.x, y: next.y };
  return { x: prev.x + (next.x - prev.x) * alpha, y: prev.y + (next.y - prev.y) * alpha };
}

function fitRect(w, h) { // Вписує медіа в canvas без спотворення пропорцій
  if (!w || !h) return { x: 0, y: 0, w: canvas.width, h: canvas.height };
  const s = Math.min(canvas.width / w, canvas.height / h);
  return { x: (canvas.width - w * s) / 2, y: (canvas.height - h * s) / 2, w: w * s, h: h * s };
}

function drawSprite(sprite, x, y, w, h, color) { // Малює спрайт і тонує його через multiply зі збереженням фактури
  const tw = Math.max(1, Math.round(w));
  const th = Math.max(1, Math.round(h));
  if (tintCanvas.width !== tw || tintCanvas.height !== th) {
    tintCanvas.width = tw;
    tintCanvas.height = th;
  }
  tintCtx.clearRect(0, 0, tw, th);
  tintCtx.globalCompositeOperation = "source-over";
  tintCtx.drawImage(sprite, 0, 0, tw, th);
  tintCtx.globalCompositeOperation = "source-atop";
  tintCtx.fillStyle = color;
  tintCtx.globalAlpha = 0.35;
  tintCtx.fillRect(0, 0, tw, th);
  tintCtx.globalAlpha = 1;

  ctx.save();
  ctx.drawImage(sprite, x, y, w, h);
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = 0.55;
  ctx.drawImage(tintCanvas, x, y, w, h);
  ctx.restore();
}

function drawVector(w, h, color) { // Векторний запасний контур, якщо PNG не завантажився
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

function drawGarment(landmarks, rect) { // Позиціонує та малює одяг і маркери плечей
  let cx = canvas.width * 0.5;
  let cy = canvas.height * 0.52;
  let shoulderW = canvas.width * 0.34;
  let autoAngle = 0;

  const ls = landmarks?.[11];
  const rs = landmarks?.[12];
  if (ls && rs && (ls.visibility ?? 1) > 0.45 && (rs.visibility ?? 1) > 0.45) {
    smoothLeft = smooth(smoothLeft, {
      x: rect.x + (cameraActive ? 1 - ls.x : ls.x) * rect.w,
      y: rect.y + ls.y * rect.h
    });
    smoothRight = smooth(smoothRight, {
      x: rect.x + (cameraActive ? 1 - rs.x : rs.x) * rect.w,
      y: rect.y + rs.y * rect.h
    });

    const dx = smoothRight.x - smoothLeft.x;
    const dy = smoothRight.y - smoothLeft.y;
    const dist = Math.hypot(dx, dy);

    if (dist > rect.w * 0.08 && dist < rect.w * 0.95) {
      cx = (smoothLeft.x + smoothRight.x) / 2;
      cy = (smoothLeft.y + smoothRight.y) / 2;
      shoulderW = dist;
      if (checked("auto-tilt")) autoAngle = Math.max(-0.5, Math.min(0.5, Math.atan2(dy, dx)));
    }
  }

  const fit = SPRITE_FIT[currentItem] || SPRITE_FIT.tee; // Геометрія активного спрайта
  const w = shoulderW * val("scale"); // Ширина одягу з урахуванням масштабу
  const h = w * (currentItem === "hoodie" ? 1.18 : 1.02); // Висота одягу
  const yShift = canvas.height * (val("offset") * 0.85) + h * fit.y; // Збільшений хід вертикального зсуву
  const color = document.getElementById("color").value;

  ctx.save();
  ctx.translate(cx, cy + yShift);
  ctx.rotate(autoAngle + (val("rotation") * Math.PI) / 180);
  ctx.globalAlpha = currentItem === "hoodie" ? 0.62 : 0.78;

  const sprite = sprites[currentItem];
  if (sprite) {
    const drawW = w * fit.w;
    const drawH = h * fit.h;
    drawSprite(sprite, -drawW / 2, 0, drawW, drawH, color);
  } else {
    ctx.globalAlpha = 0.45;
    drawVector(w, h, color);
  }
  ctx.restore();

  if (checked("show-points") && smoothLeft && smoothRight) { // Маркери плечей поверх одягу
    ctx.save();
    ctx.fillStyle = "#22c55e";
    for (const pt of [smoothLeft, smoothRight]) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function renderFrame() { // Рендерить фон, фото/відео та одяг
  const zoom = val("zoom");
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2 + panX, canvas.height / 2 + panY);
  ctx.scale(zoom, zoom);
  ctx.translate(-canvas.width / 2, -canvas.height / 2);

  ctx.fillStyle = "#1f2937";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let rect = { x: 0, y: 0, w: canvas.width, h: canvas.height };
  if (cameraActive && video.readyState >= 2) {
    rect = fitRect(video.videoWidth, video.videoHeight);
    ctx.save();
    ctx.translate(rect.x + rect.w, rect.y);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, rect.w, rect.h);
    ctx.restore();
  } else if (sourceImg) {
    rect = fitRect(sourceImg.naturalWidth || sourceImg.width, sourceImg.naturalHeight || sourceImg.height);
    ctx.drawImage(sourceImg, rect.x, rect.y, rect.w, rect.h);
  }

  drawGarment(lastLandmarks, rect);
  ctx.restore();
}

function stopCamera() { // Зупиняє камеру та цикл кадрів
  cameraActive = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  (video.srcObject?.getTracks() || []).forEach((t) => t.stop());
}

document.getElementById("file-input").addEventListener("change", (e) => { // Завантаження фото та детекція пози
  const file = e.target.files?.[0];
  if (!file) return;
  stopCamera();
  smoothLeft = smoothRight = null;
  panX = panY = 0;

  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = async () => {
    URL.revokeObjectURL(url);
    const ratio = Math.min(640 / img.width, 480 / img.height, 1);
    canvas.width = Math.round(img.width * ratio);
    canvas.height = Math.round(img.height * ratio);
    sourceImg = img;
    lastLandmarks = null;

    if (landmarker) {
      await landmarker.setOptions({ runningMode: "IMAGE" });
      lastLandmarks = landmarker.detect(img).landmarks?.[0] || null;
    }
    renderFrame();
  };
  img.src = url;
});

document.getElementById("cam-btn").addEventListener("click", async () => { // Увімкнення/вимкнення камери
  if (!cameraActive) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      video.srcObject = stream;
      await video.play();
      cameraActive = true;
      sourceImg = null;
      smoothLeft = smoothRight = null;
      panX = panY = 0;
      if (landmarker) await landmarker.setOptions({ runningMode: "VIDEO" });
      statusEl.textContent = "Камера активна.";
      loopCamera();
    } catch {
      statusEl.textContent = "Не вдалося отримати доступ до камери.";
    }
  } else {
    stopCamera();
    statusEl.textContent = "Камеру вимкнено.";
  }
});

async function loopCamera() { // Цикл розпізнавання пози на відеопотоці
  if (!cameraActive) return;
  if (video.readyState >= 2) {
    canvas.width = 640;
    canvas.height = 480;
    if (landmarker) lastLandmarks = landmarker.detectForVideo(video, performance.now()).landmarks?.[0] || null;
    renderFrame();
  }
  rafId = requestAnimationFrame(loopCamera);
}

loadSprites();
syncLabels();
initPose();
renderFrame();
