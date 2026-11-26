import {
  isGifBytes,
  decodeGif,
  encodeGif,
  applyInnerBorderToGif,
} from "./gif-codec.js";

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------

const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("file-input");
const uploadBtn = document.getElementById("upload-btn");
const sampleGifBtn = document.getElementById("sample-gif-btn");
const replaceBtn = document.getElementById("replace-btn");
const editorPanel = document.getElementById("editor-panel");

const fileNameEl = document.getElementById("file-name");
const fileDetailsEl = document.getElementById("file-details");
const previewImg = document.getElementById("preview-img");
const borderOverlay = document.getElementById("border-overlay");

const controlsForm = document.getElementById("controls-form");
const colorSelect = document.getElementById("color-select");
const colorDot = document.getElementById("color-dot");
const customHexGroup = document.getElementById("custom-hex-group");
const hexInputWrap = document.getElementById("hex-input-wrap");
const hexInput = document.getElementById("hex-input");
const colorPicker = document.getElementById("color-picker");
const hexError = document.getElementById("hex-error");

const widthRange = document.getElementById("width-range");
const widthNumber = document.getElementById("width-number");
const applyBtn = document.getElementById("apply-btn");

const statusBar = document.getElementById("status-bar");
const progressTrack = document.getElementById("progress-track");
const progressFill = document.getElementById("progress-fill");
const statusText = document.getElementById("status-text");
const dragOverlay = document.getElementById("drag-overlay");

// ---------------------------------------------------------------------------
// Application State
// ---------------------------------------------------------------------------

const PRESET_COLORS = {
  black: "#000000",
  gray: "#808080",
};

const state = {
  file: null,
  bytes: null,
  objectUrl: null,
  isGif: false,
  frameCount: 1,
  naturalWidth: 0,
  naturalHeight: 0,
  borderPx: 10,
  processing: false,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeHex(raw) {
  let s = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  }
  if (/^[0-9a-fA-F]{6}$/.test(s)) {
    return "#" + s.toUpperCase();
  }
  return null;
}

function getActiveHex() {
  const mode = colorSelect.value;
  if (mode === "black") return PRESET_COLORS.black;
  if (mode === "gray") return PRESET_COLORS.gray;
  return normalizeHex(hexInput.value);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function setStatus(message, { progress = null, tone = "neutral" } = {}) {
  statusBar.hidden = false;
  statusText.textContent = message;
  statusText.classList.remove("is-success", "is-error");
  if (tone === "success") statusText.classList.add("is-success");
  if (tone === "error") statusText.classList.add("is-error");

  if (progress === null) {
    progressTrack.hidden = true;
  } else {
    progressTrack.hidden = false;
    progressFill.style.width = `${Math.max(0, Math.min(100, progress))}%`;
  }
}

function clearStatus() {
  statusBar.hidden = true;
  statusText.textContent = "";
  progressFill.style.width = "0%";
}

function updatePreviewOverlay() {
  if (!state.naturalWidth || !previewImg.clientWidth) return;

  const activeHex = getActiveHex();
  const isValid = activeHex !== null;

  hexInputWrap.classList.toggle("is-invalid", !isValid && colorSelect.value === "custom");
  hexError.hidden = isValid || colorSelect.value !== "custom";
  applyBtn.disabled = state.processing || !isValid || !state.file;

  if (!isValid) return;

  colorDot.style.backgroundColor = activeHex;

  // Scale border width proportionally from natural image pixels to rendered preview pixels
  const scale = previewImg.clientWidth / state.naturalWidth;
  const renderedBorder = state.borderPx * scale;

  borderOverlay.style.borderColor = activeHex;
  borderOverlay.style.borderWidth = `${renderedBorder}px`;
}

function setBorderWidth(px) {
  const maxBorder = Math.max(
    1,
    Math.floor(Math.min(state.naturalWidth || 200, state.naturalHeight || 200) / 2)
  );
  const clamped = Math.max(1, Math.min(Math.round(px) || 1, maxBorder));
  state.borderPx = clamped;
  widthRange.max = String(Math.min(maxBorder, 120));
  widthNumber.max = String(maxBorder);
  widthRange.value = String(Math.min(clamped, Number(widthRange.max)));
  widthNumber.value = String(clamped);
  updatePreviewOverlay();
}

// ---------------------------------------------------------------------------
// File Loading
// ---------------------------------------------------------------------------

async function loadImageFile(file) {
  if (!file) return;
  if (!file.type.startsWith("image/") && !/\.gif$/i.test(file.name)) {
    setStatus("Please choose a valid image file (PNG, JPEG, WebP, or GIF).", {
      tone: "error",
    });
    return;
  }

  clearStatus();

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const gif = isGifBytes(bytes);

  let frameCount = 1;
  if (gif) {
    try {
      const parsed = decodeGif(bytes);
      frameCount = parsed.frames.length;
    } catch (err) {
      setStatus(`Could not parse GIF: ${err.message}`, { tone: "error" });
      return;
    }
  }

  if (state.objectUrl) {
    URL.revokeObjectURL(state.objectUrl);
  }

  const objectUrl = URL.createObjectURL(file);

  // Load image into preview element to obtain natural dimensions
  await new Promise((resolve, reject) => {
    previewImg.onload = resolve;
    previewImg.onerror = () => reject(new Error("Browser could not decode this image."));
    previewImg.src = objectUrl;
  }).catch((err) => {
    URL.revokeObjectURL(objectUrl);
    setStatus(err.message, { tone: "error" });
    throw err;
  });

  state.file = file;
  state.bytes = bytes;
  state.objectUrl = objectUrl;
  state.isGif = gif;
  state.frameCount = frameCount;
  state.naturalWidth = previewImg.naturalWidth;
  state.naturalHeight = previewImg.naturalHeight;

  // Smart default border width (~3% of shorter side, clamped 6..24px)
  const shorter = Math.min(state.naturalWidth, state.naturalHeight);
  const defaultBorder = Math.max(4, Math.min(24, Math.round(shorter * 0.035)));

  fileNameEl.textContent = file.name;
  const formatLabel = gif
    ? frameCount > 1
      ? `Animated GIF · ${frameCount} frames`
      : "GIF · 1 frame"
    : (file.type.replace("image/", "").toUpperCase() || "IMAGE");
  fileDetailsEl.textContent = `${state.naturalWidth} × ${state.naturalHeight} px · ${formatLabel} · ${formatBytes(file.size)}`;

  dropzone.hidden = true;
  editorPanel.hidden = false;

  setBorderWidth(defaultBorder);
  requestAnimationFrame(updatePreviewOverlay);
}

// ---------------------------------------------------------------------------
// Export & Download
// ---------------------------------------------------------------------------

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function buildOutputFilename(originalName, forcedExt = null) {
  const dot = originalName.lastIndexOf(".");
  const base = dot > 0 ? originalName.slice(0, dot) : originalName;
  const ext = forcedExt || (dot > 0 ? originalName.slice(dot + 1) : "png");
  return `${base}-bordered.${ext}`;
}

async function exportStaticImage(hexColor, borderPx) {
  const w = state.naturalWidth;
  const h = state.naturalHeight;
  const t = Math.max(1, Math.min(borderPx, Math.floor(Math.min(w, h) / 2)));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  ctx.drawImage(previewImg, 0, 0, w, h);

  // Draw crisp pixel-aligned inner border rectangles
  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, w, t); // Top
  ctx.fillRect(0, h - t, w, t); // Bottom
  ctx.fillRect(0, t, t, h - t * 2); // Left
  ctx.fillRect(w - t, t, t, h - t * 2); // Right

  const mime =
    state.file.type === "image/jpeg" || state.file.type === "image/webp"
      ? state.file.type
      : "image/png";
  const ext = mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png";

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Failed to export canvas."))),
      mime,
      0.95
    );
  });

  triggerDownload(blob, buildOutputFilename(state.file.name, ext));
  return blob.size;
}

async function handleApplyBorder(event) {
  event.preventDefault();
  if (!state.file || state.processing) return;

  const hexColor = getActiveHex();
  if (!hexColor) {
    updatePreviewOverlay();
    hexInput.focus();
    return;
  }

  state.processing = true;
  applyBtn.disabled = true;
  applyBtn.textContent = state.isGif ? "Encoding GIF…" : "Applying…";

  try {
    if (state.isGif) {
      setStatus(`Encoding animated GIF (${state.frameCount} frames)…`, {
        progress: 2,
      });

      const result = await applyInnerBorderToGif(state.bytes, {
        borderPx: state.borderPx,
        colorHex: hexColor,
        onProgress(current, total) {
          const pct = Math.round((current / total) * 100);
          setStatus(`Encoding frame ${current} of ${total}…`, { progress: pct });
        },
      });

      const blob = new Blob([result.bytes], { type: "image/gif" });
      triggerDownload(blob, buildOutputFilename(state.file.name, "gif"));
      setStatus(
        `Downloaded bordered GIF (${result.frameCount} frames, ${formatBytes(blob.size)}).`,
        { tone: "success" }
      );
    } else {
      setStatus("Rendering bordered image…");
      const outSize = await exportStaticImage(hexColor, state.borderPx);
      setStatus(`Downloaded bordered image (${formatBytes(outSize)}).`, {
        tone: "success",
      });
    }
  } catch (err) {
    console.error(err);
    setStatus(`Export failed: ${err.message}`, { tone: "error" });
  } finally {
    state.processing = false;
    applyBtn.textContent = "Apply Border";
    updatePreviewOverlay();
  }
}

// ---------------------------------------------------------------------------
// Built-in Sample Animated GIF Generator (for instant testing)
// ---------------------------------------------------------------------------

async function createSampleAnimatedGif() {
  const width = 320;
  const height = 220;
  const frameCount = 16;
  const frames = [];

  for (let f = 0; f < frameCount; f++) {
    const rgba = new Uint8ClampedArray(width * height * 4);
    const phase = (f / frameCount) * Math.PI * 2;

    // Warm paper background
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const off = (y * width + x) * 4;
        rgba[off] = 244;
        rgba[off + 1] = 240;
        rgba[off + 2] = 232;
        rgba[off + 3] = 255;
      }
    }

    // Orbiting terracotta circle & slate square
    const cx = Math.round(width / 2 + Math.cos(phase) * 78);
    const cy = Math.round(height / 2 + Math.sin(phase) * 46);
    const radius = 26;

    const sx = Math.round(width / 2 - Math.cos(phase) * 78);
    const sy = Math.round(height / 2 - Math.sin(phase) * 46);
    const half = 20;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const off = (y * width + x) * 4;
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= radius * radius) {
          rgba[off] = 214;
          rgba[off + 1] = 90;
          rgba[off + 2] = 58;
          rgba[off + 3] = 255;
        } else if (Math.abs(x - sx) <= half && Math.abs(y - sy) <= half) {
          rgba[off] = 44;
          rgba[off + 1] = 94;
          rgba[off + 2] = 122;
          rgba[off + 3] = 255;
        }
      }
    }

    frames.push({ rgba, delay: 7 }); // 70ms per frame
  }

  const gifBytes = await encodeGif({ width, height, loopCount: 0, frames });
  return new File([gifBytes], "sample-orbit.gif", { type: "image/gif" });
}

// ---------------------------------------------------------------------------
// Event Wiring
// ---------------------------------------------------------------------------

uploadBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  fileInput.click();
});

dropzone.addEventListener("click", (e) => {
  if (e.target.closest("button")) return;
  fileInput.click();
});

replaceBtn.addEventListener("click", () => fileInput.click());

sampleGifBtn.addEventListener("click", async (e) => {
  e.stopPropagation();
  sampleGifBtn.disabled = true;
  sampleGifBtn.textContent = "Generating sample…";
  try {
    const sampleFile = await createSampleAnimatedGif();
    await loadImageFile(sampleFile);
  } finally {
    sampleGifBtn.disabled = false;
    sampleGifBtn.textContent = "Try sample animated GIF";
  }
});

fileInput.addEventListener("change", () => {
  if (fileInput.files && fileInput.files[0]) {
    loadImageFile(fileInput.files[0]);
    fileInput.value = "";
  }
});

// Window-wide drag & drop
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
  dragDepth++;
  dragOverlay.hidden = false;
  dropzone.classList.add("is-dragover");
});

window.addEventListener("dragover", (e) => {
  if (!e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
});

window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dragOverlay.hidden = true;
    dropzone.classList.remove("is-dragover");
  }
});

window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  dragOverlay.hidden = true;
  dropzone.classList.remove("is-dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    loadImageFile(file);
  }
});

// Color dropdown & Custom Hex sync
colorSelect.addEventListener("change", () => {
  const isCustom = colorSelect.value === "custom";
  customHexGroup.hidden = !isCustom;
  updatePreviewOverlay();
  if (isCustom) {
    hexInput.focus();
    hexInput.select();
  }
});

hexInput.addEventListener("input", () => {
  const normalized = normalizeHex(hexInput.value);
  if (normalized) {
    colorPicker.value = normalized;
  }
  updatePreviewOverlay();
});

colorPicker.addEventListener("input", () => {
  hexInput.value = colorPicker.value.toUpperCase();
  updatePreviewOverlay();
});

// Border width sync
widthRange.addEventListener("input", () => {
  setBorderWidth(Number(widthRange.value));
});

widthNumber.addEventListener("input", () => {
  if (widthNumber.value === "") return;
  setBorderWidth(Number(widthNumber.value));
});

controlsForm.addEventListener("submit", handleApplyBorder);

// Keep preview overlay proportional when window/image resizes
const resizeObserver = new ResizeObserver(() => {
  updatePreviewOverlay();
});
resizeObserver.observe(previewImg);
