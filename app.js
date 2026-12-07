import {
  isGifBytes,
  decodeGif,
  encodeGif,
  applyInnerBorderToGif,
} from "./gif-codec.js";
import { buildZipBytes } from "./zip-writer.js";
import {
  analyzeBorderNeedFromRgba,
  analyzeGifFramesBorderNeed,
} from "./border-analyzer.js";

const PRESET_COLORS = {
  black: "#000000",
  gray: "#808080",
};

const BATCH_MAX_FILES = 10;
const DEFAULT_BATCH_BORDER_PX = 1;
const DEFAULT_BATCH_COLOR_HEX = "#808080";

// Tabs
const tabButtons = Array.from(document.querySelectorAll(".mode-tab"));
const tabPanels = {
  single: document.getElementById("panel-single"),
  batch: document.getElementById("panel-batch"),
  analyzer: document.getElementById("panel-analyzer"),
};

const dragOverlay = document.getElementById("drag-overlay");
const dragOverlayText = document.getElementById("drag-overlay-text");

// Tab 1: Single Editor
const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("file-input");
const uploadBtn = document.getElementById("upload-btn");
const sampleGifBtn = document.getElementById("sample-gif-btn");
const replaceBtn = document.getElementById("replace-btn");
const editorPanel = document.getElementById("editor-panel");

const fileNameEl = document.getElementById("file-name");
const fileDetailsEl = document.getElementById("file-details");
const singleDiagPill = document.getElementById("single-diag-pill");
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

// Tab 2: Batch Processor
const batchDropzone = document.getElementById("batch-dropzone");
const batchFileInput = document.getElementById("batch-file-input");
const batchUploadBtn = document.getElementById("batch-upload-btn");
const batchPanel = document.getElementById("batch-panel");
const batchCountLabel = document.getElementById("batch-count-label");
const batchAddBtn = document.getElementById("batch-add-btn");
const batchClearBtn = document.getElementById("batch-clear-btn");
const batchListEl = document.getElementById("batch-list");
const batchOnlyNeededEl = document.getElementById("batch-only-needed");
const batchApplyBtn = document.getElementById("batch-apply-btn");
const batchStatusBar = document.getElementById("batch-status-bar");
const batchProgressTrack = document.getElementById("batch-progress-track");
const batchProgressFill = document.getElementById("batch-progress-fill");
const batchStatusText = document.getElementById("batch-status-text");

// Tab 3: Border Necessity Analyzer
const analyzerDropzone = document.getElementById("analyzer-dropzone");
const analyzerFileInput = document.getElementById("analyzer-file-input");
const analyzerUploadBtn = document.getElementById("analyzer-upload-btn");
const analyzerPanel = document.getElementById("analyzer-panel");
const analyzerReplaceBtn = document.getElementById("analyzer-replace-btn");
const verdictBadge = document.getElementById("verdict-badge");
const analyzerFileMeta = document.getElementById("analyzer-file-meta");
const verdictReasonsEl = document.getElementById("verdict-reasons");
const sidesGridEl = document.getElementById("sides-grid");
const analyzerPreviewBorderEl = document.getElementById("analyzer-preview-border");
const analyzerQuickFixBtn = document.getElementById("analyzer-quick-fix-btn");
const analyzerFileNameEl = document.getElementById("analyzer-file-name");
const analyzerPreviewImg = document.getElementById("analyzer-preview-img");
const analyzerBorderOverlay = document.getElementById("analyzer-border-overlay");
const analyzerStatusBar = document.getElementById("analyzer-status-bar");
const analyzerProgressTrack = document.getElementById("analyzer-progress-track");
const analyzerProgressFill = document.getElementById("analyzer-progress-fill");
const analyzerStatusText = document.getElementById("analyzer-status-text");

let activeTab = "single";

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

const batchState = {
  items: [],
  processing: false,
  nextId: 1,
};

const analyzerState = {
  file: null,
  bytes: null,
  objectUrl: null,
  img: null,
  isGif: false,
  frameCount: 1,
  width: 0,
  height: 0,
  analysis: null,
  processing: false,
};

function isSupportedImageFile(file) {
  return Boolean(file && (file.type.startsWith("image/") || /\.gif$/i.test(file.name)));
}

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

function buildOutputFilename(originalName, forcedExt = null) {
  const dot = originalName.lastIndexOf(".");
  const base = dot > 0 ? originalName.slice(0, dot) : originalName;
  const ext = forcedExt || (dot > 0 ? originalName.slice(dot + 1) : "png");
  return `${base}-bordered.${ext}`;
}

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

function updateStatusBar(
  { bar, track, fill, text },
  message,
  { progress = null, tone = "neutral" } = {}
) {
  bar.hidden = false;
  text.textContent = message;
  text.classList.remove("is-success", "is-error");
  if (tone === "success") text.classList.add("is-success");
  if (tone === "error") text.classList.add("is-error");

  if (progress === null) {
    track.hidden = true;
  } else {
    track.hidden = false;
    fill.style.width = `${Math.max(0, Math.min(100, progress))}%`;
  }
}

function clearStatusBar({ bar, fill, text }) {
  bar.hidden = true;
  text.textContent = "";
  fill.style.width = "0%";
}

const singleStatusEls = { bar: statusBar, track: progressTrack, fill: progressFill, text: statusText };
const batchStatusEls = { bar: batchStatusBar, track: batchProgressTrack, fill: batchProgressFill, text: batchStatusText };
const analyzerStatusEls = { bar: analyzerStatusBar, track: analyzerProgressTrack, fill: analyzerProgressFill, text: analyzerStatusText };

async function inspectImageFile(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const gif = isGifBytes(bytes);

  let decodedGif = null;
  let frameCount = 1;
  if (gif) {
    decodedGif = decodeGif(bytes);
    frameCount = decodedGif.frames.length;
  }

  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () =>
      reject(new Error("O navegador não conseguiu decodificar esta imagem."));
    img.src = objectUrl;
  }).catch((err) => {
    URL.revokeObjectURL(objectUrl);
    throw err;
  });

  const width = img.naturalWidth;
  const height = img.naturalHeight;

  let analysis;
  if (decodedGif) {
    analysis = analyzeGifFramesBorderNeed(decodedGif.frames, width, height);
  } else {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    analysis = analyzeBorderNeedFromRgba(data, width, height);
  }

  return { file, bytes, objectUrl, img, isGif: gif, frameCount, width, height, analysis };
}

async function renderBorderedStaticBlob(img, file, width, height, hexColor, borderPx) {
  const t = Math.max(1, Math.min(borderPx, Math.floor(Math.min(width, height) / 2)));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  ctx.drawImage(img, 0, 0, width, height);
  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, width, t);
  ctx.fillRect(0, height - t, width, t);
  ctx.fillRect(0, t, t, height - t * 2);
  ctx.fillRect(width - t, t, t, height - t * 2);

  const mime =
    file.type === "image/jpeg" || file.type === "image/webp"
      ? file.type
      : "image/png";
  const ext = mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png";

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Falha ao exportar a imagem."))),
      mime,
      0.95
    );
  });

  return { blob, ext };
}

async function renderBorderedItem(item, { borderPx, colorHex, onGifProgress = null }) {
  if (item.isGif) {
    const result = await applyInnerBorderToGif(item.bytes, {
      borderPx,
      colorHex,
      onProgress: onGifProgress,
    });
    const blob = new Blob([result.bytes], { type: "image/gif" });
    return { blob, filename: buildOutputFilename(item.file.name, "gif"), frameCount: result.frameCount };
  }

  const { blob, ext } = await renderBorderedStaticBlob(
    item.img,
    item.file,
    item.width,
    item.height,
    colorHex,
    borderPx
  );
  return { blob, filename: buildOutputFilename(item.file.name, ext), frameCount: 1 };
}

function formatImageMeta(item) {
  const formatLabel = item.isGif
    ? item.frameCount > 1
      ? `GIF animado · ${item.frameCount} quadros`
      : "GIF · 1 quadro"
    : item.file.type.replace("image/", "").toUpperCase() || "IMAGEM";
  return `${item.width} × ${item.height} px · ${formatLabel} · ${formatBytes(item.file.size)}`;
}

// Mode Tab Switching
function switchTab(tabName) {
  if (!tabPanels[tabName]) return;
  activeTab = tabName;

  for (const btn of tabButtons) {
    const isActive = btn.dataset.tab === tabName;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
  }

  for (const [key, panel] of Object.entries(tabPanels)) {
    panel.hidden = key !== tabName;
  }

  if (tabName === "single") {
    requestAnimationFrame(updatePreviewOverlay);
  } else if (tabName === "analyzer") {
    requestAnimationFrame(updateAnalyzerPreviewOverlay);
  }
}

for (const btn of tabButtons) {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
}

// TAB 1: Single Image Editor
function updatePreviewOverlay() {
  if (!state.naturalWidth || !previewImg.clientWidth) return;

  const activeHex = getActiveHex();
  const isValid = activeHex !== null;

  hexInputWrap.classList.toggle("is-invalid", !isValid && colorSelect.value === "custom");
  hexError.hidden = isValid || colorSelect.value !== "custom";
  applyBtn.disabled = state.processing || !isValid || !state.file;

  if (!isValid) return;

  colorDot.style.backgroundColor = activeHex;
  const scale = previewImg.clientWidth / state.naturalWidth;
  borderOverlay.style.borderColor = activeHex;
  borderOverlay.style.borderWidth = `${state.borderPx * scale}px`;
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

async function loadImageFile(file) {
  if (!file) return;
  if (!isSupportedImageFile(file)) {
    updateStatusBar(
      singleStatusEls,
      "Por favor, escolha um arquivo de imagem válido (PNG, JPEG, WebP ou GIF).",
      { tone: "error" }
    );
    return;
  }

  clearStatusBar(singleStatusEls);

  let inspected;
  try {
    inspected = await inspectImageFile(file);
  } catch (err) {
    updateStatusBar(singleStatusEls, `Não foi possível carregar: ${err.message}`, { tone: "error" });
    return;
  }

  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);

  previewImg.src = inspected.objectUrl;
  state.file = inspected.file;
  state.bytes = inspected.bytes;
  state.objectUrl = inspected.objectUrl;
  state.isGif = inspected.isGif;
  state.frameCount = inspected.frameCount;
  state.naturalWidth = inspected.width;
  state.naturalHeight = inspected.height;

  const shorter = Math.min(state.naturalWidth, state.naturalHeight);
  const defaultBorder = Math.max(4, Math.min(24, Math.round(shorter * 0.035)));

  fileNameEl.textContent = file.name;
  fileDetailsEl.textContent = formatImageMeta(inspected);

  if (singleDiagPill) {
    singleDiagPill.hidden = false;
    singleDiagPill.classList.remove("is-needed", "is-ok");
    if (inspected.analysis.needsBorder) {
      singleDiagPill.classList.add("is-needed");
      singleDiagPill.textContent = "Precisa de borda";
    } else {
      singleDiagPill.classList.add("is-ok");
      singleDiagPill.textContent = "Bom contraste no branco";
    }
  }

  dropzone.hidden = true;
  editorPanel.hidden = false;
  setBorderWidth(defaultBorder);
  requestAnimationFrame(updatePreviewOverlay);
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
  applyBtn.textContent = state.isGif ? "Codificando GIF…" : "Aplicando…";

  try {
    if (state.isGif) {
      updateStatusBar(singleStatusEls, `Codificando GIF animado (${state.frameCount} quadros)…`, { progress: 2 });
      const result = await applyInnerBorderToGif(state.bytes, {
        borderPx: state.borderPx,
        colorHex: hexColor,
        onProgress(current, total) {
          updateStatusBar(singleStatusEls, `Codificando quadro ${current} de ${total}…`, {
            progress: Math.round((current / total) * 100),
          });
        },
      });
      const blob = new Blob([result.bytes], { type: "image/gif" });
      triggerDownload(blob, buildOutputFilename(state.file.name, "gif"));
      updateStatusBar(singleStatusEls, `GIF com borda baixado (${result.frameCount} quadros, ${formatBytes(blob.size)}).`, {
        tone: "success",
      });
    } else {
      updateStatusBar(singleStatusEls, "Renderizando imagem com borda…");
      const { blob, ext } = await renderBorderedStaticBlob(
        previewImg,
        state.file,
        state.naturalWidth,
        state.naturalHeight,
        hexColor,
        state.borderPx
      );
      triggerDownload(blob, buildOutputFilename(state.file.name, ext));
      updateStatusBar(singleStatusEls, `Imagem com borda baixada (${formatBytes(blob.size)}).`, {
        tone: "success",
      });
    }
  } catch (err) {
    console.error(err);
    updateStatusBar(singleStatusEls, `Falha ao exportar: ${err.message}`, { tone: "error" });
  } finally {
    state.processing = false;
    applyBtn.textContent = "Aplicar Borda";
    updatePreviewOverlay();
  }
}

async function createSampleAnimatedGif() {
  const width = 320;
  const height = 220;
  const frameCount = 16;
  const frames = [];

  for (let f = 0; f < frameCount; f++) {
    const rgba = new Uint8ClampedArray(width * height * 4);
    const phase = (f / frameCount) * Math.PI * 2;
    const cx = Math.round(width / 2 + Math.cos(phase) * 78);
    const cy = Math.round(height / 2 + Math.sin(phase) * 46);
    const sx = Math.round(width / 2 - Math.cos(phase) * 78);
    const sy = Math.round(height / 2 - Math.sin(phase) * 46);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const off = (y * width + x) * 4;
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= 676) {
          rgba[off] = 214; rgba[off + 1] = 90; rgba[off + 2] = 58; rgba[off + 3] = 255;
        } else if (Math.abs(x - sx) <= 20 && Math.abs(y - sy) <= 20) {
          rgba[off] = 44; rgba[off + 1] = 94; rgba[off + 2] = 122; rgba[off + 3] = 255;
        } else {
          rgba[off] = 244; rgba[off + 1] = 240; rgba[off + 2] = 232; rgba[off + 3] = 255;
        }
      }
    }
    frames.push({ rgba, delay: 7 });
  }

  const gifBytes = await encodeGif({ width, height, loopCount: 0, frames });
  return new File([gifBytes], "sample-orbit.gif", { type: "image/gif" });
}

// TAB 2: Batch Processor
function renderBatchQueue() {
  const count = batchState.items.length;
  batchPanel.hidden = count === 0;
  batchDropzone.hidden = count > 0;
  batchCountLabel.textContent = `${count} de ${BATCH_MAX_FILES} ${count === 1 ? "imagem" : "imagens"}`;
  batchAddBtn.disabled = batchState.processing || count >= BATCH_MAX_FILES;
  batchClearBtn.disabled = batchState.processing;
  batchApplyBtn.disabled = batchState.processing || count === 0;

  batchListEl.innerHTML = "";

  for (const item of batchState.items) {
    const li = document.createElement("li");
    li.className = "batch-item";

    const thumbWrap = document.createElement("div");
    thumbWrap.className = "batch-thumb-wrap";
    const thumb = document.createElement("img");
    thumb.className = "batch-thumb";
    thumb.src = item.objectUrl;
    thumb.alt = item.file.name;
    thumbWrap.appendChild(thumb);

    const info = document.createElement("div");
    info.className = "batch-item-info";
    const nameEl = document.createElement("span");
    nameEl.className = "batch-item-name";
    nameEl.textContent = item.file.name;
    const metaEl = document.createElement("span");
    metaEl.className = "batch-item-meta";
    metaEl.textContent = formatImageMeta(item);
    info.append(nameEl, metaEl);

    const actions = document.createElement("div");
    actions.className = "batch-item-actions";

    const pill = document.createElement("span");
    pill.className = `diag-pill ${item.analysis.needsBorder ? "is-needed" : "is-ok"}`;
    pill.textContent = item.analysis.needsBorder ? "Precisa de borda" : "Contraste OK";

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn-icon-remove";
    removeBtn.title = "Remover da fila";
    removeBtn.setAttribute("aria-label", `Remover ${item.file.name}`);
    removeBtn.textContent = "×";
    removeBtn.disabled = batchState.processing;
    removeBtn.addEventListener("click", () => removeBatchItem(item.id));

    actions.append(pill, removeBtn);
    li.append(thumbWrap, info, actions);
    batchListEl.appendChild(li);
  }
}

function removeBatchItem(id) {
  if (batchState.processing) return;
  const idx = batchState.items.findIndex((it) => it.id === id);
  if (idx === -1) return;
  URL.revokeObjectURL(batchState.items[idx].objectUrl);
  batchState.items.splice(idx, 1);
  clearStatusBar(batchStatusEls);
  renderBatchQueue();
}

function clearBatchQueue() {
  if (batchState.processing) return;
  for (const it of batchState.items) URL.revokeObjectURL(it.objectUrl);
  batchState.items = [];
  clearStatusBar(batchStatusEls);
  renderBatchQueue();
}

async function addFilesToBatch(fileList) {
  if (batchState.processing || !fileList || fileList.length === 0) return;

  const validFiles = Array.from(fileList).filter(isSupportedImageFile);
  if (validFiles.length === 0) {
    updateStatusBar(batchStatusEls, "Nenhum arquivo de imagem válido foi selecionado (PNG, JPEG, WebP ou GIF).", {
      tone: "error",
    });
    return;
  }

  const remaining = BATCH_MAX_FILES - batchState.items.length;
  if (remaining <= 0) {
    updateStatusBar(batchStatusEls, `Limite máximo de ${BATCH_MAX_FILES} imagens atingido. Remova alguma para adicionar novas.`, {
      tone: "error",
    });
    return;
  }

  const filesToLoad = validFiles.slice(0, remaining);
  const skippedCount = validFiles.length - filesToLoad.length;
  clearStatusBar(batchStatusEls);

  let failed = 0;
  for (const file of filesToLoad) {
    try {
      const inspected = await inspectImageFile(file);
      batchState.items.push({ id: batchState.nextId++, ...inspected });
    } catch (err) {
      console.error(`Erro ao carregar ${file.name}:`, err);
      failed++;
    }
  }

  renderBatchQueue();

  if (skippedCount > 0) {
    updateStatusBar(batchStatusEls, `Limite de ${BATCH_MAX_FILES} imagens aplicado: ${skippedCount} arquivo(s) excedente(s) foram ignorados.`);
  } else if (failed > 0) {
    updateStatusBar(batchStatusEls, `${failed} arquivo(s) não puderam ser lidos e foram ignorados.`, { tone: "error" });
  }
}

async function handleBatchProcess() {
  if (batchState.processing || batchState.items.length === 0) return;

  batchState.processing = true;
  batchApplyBtn.textContent = "Processando lote…";
  renderBatchQueue();

  const onlyNeeded = batchOnlyNeededEl.checked;
  const total = batchState.items.length;
  const zipEntries = [];
  let borderedCount = 0;

  try {
    for (let i = 0; i < total; i++) {
      const item = batchState.items[i];
      const basePct = Math.round((i / total) * 100);
      const shouldBorder = !onlyNeeded || item.analysis.needsBorder;

      if (!shouldBorder) {
        updateStatusBar(batchStatusEls, `[${i + 1}/${total}] Mantendo ${item.file.name} sem alteração…`, { progress: basePct });
        zipEntries.push({ name: item.file.name, data: item.bytes });
        continue;
      }

      updateStatusBar(batchStatusEls, `[${i + 1}/${total}] Aplicando borda 1px cinza em ${item.file.name}…`, { progress: basePct });

      const rendered = await renderBorderedItem(item, {
        borderPx: DEFAULT_BATCH_BORDER_PX,
        colorHex: DEFAULT_BATCH_COLOR_HEX,
        onGifProgress(frameCur, frameTotal) {
          const itemFrac = (i + frameCur / frameTotal) / total;
          updateStatusBar(
            batchStatusEls,
            `[${i + 1}/${total}] Codificando GIF ${item.file.name} (quadro ${frameCur}/${frameTotal})…`,
            { progress: Math.round(itemFrac * 100) }
          );
        },
      });

      const outBytes = new Uint8Array(await rendered.blob.arrayBuffer());
      zipEntries.push({ name: rendered.filename, data: outBytes });
      borderedCount++;

      await new Promise((r) => setTimeout(r, 0));
    }

    updateStatusBar(batchStatusEls, "Compactando arquivos em imagens-com-borda.zip…", { progress: 98 });

    const zipBytes = buildZipBytes(zipEntries);
    const zipBlob = new Blob([zipBytes], { type: "application/zip" });
    triggerDownload(zipBlob, "imagens-com-borda.zip");

    const summary =
      onlyNeeded && borderedCount < total
        ? `ZIP baixado com ${total} arquivos (${borderedCount} receberam borda 1px cinza, ${total - borderedCount} mantidas originais · ${formatBytes(zipBlob.size)}).`
        : `ZIP baixado com ${borderedCount} ${borderedCount === 1 ? "imagem" : "imagens"} com borda 1px cinza (${formatBytes(zipBlob.size)}).`;

    updateStatusBar(batchStatusEls, summary, { tone: "success" });
  } catch (err) {
    console.error(err);
    updateStatusBar(batchStatusEls, `Falha ao processar lote: ${err.message}`, { tone: "error" });
  } finally {
    batchState.processing = false;
    batchApplyBtn.textContent = "Aplicar Borda e Baixar ZIP";
    renderBatchQueue();
  }
}

// TAB 3: Border Necessity Analyzer
function updateAnalyzerPreviewOverlay() {
  if (!analyzerState.width || !analyzerPreviewImg.clientWidth) return;
  if (!analyzerPreviewBorderEl.checked) {
    analyzerBorderOverlay.style.borderWidth = "0px";
    return;
  }
  const scale = analyzerPreviewImg.clientWidth / analyzerState.width;
  const renderedBorder = Math.max(1, DEFAULT_BATCH_BORDER_PX * scale);
  analyzerBorderOverlay.style.borderColor = DEFAULT_BATCH_COLOR_HEX;
  analyzerBorderOverlay.style.borderWidth = `${renderedBorder}px`;
}

function renderAnalyzerReport(inspected) {
  const { analysis } = inspected;

  analyzerFileNameEl.textContent = inspected.file.name;
  analyzerFileMeta.textContent = formatImageMeta(inspected);

  verdictBadge.classList.remove("is-needed", "is-ok");
  if (analysis.needsBorder) {
    verdictBadge.classList.add("is-needed");
    verdictBadge.textContent = "Precisa de borda";
  } else {
    verdictBadge.classList.add("is-ok");
    verdictBadge.textContent = "Não precisa de borda";
  }

  verdictReasonsEl.innerHTML = "";
  for (const reason of analysis.reasons) {
    const li = document.createElement("li");
    li.textContent = reason;
    verdictReasonsEl.appendChild(li);
  }

  sidesGridEl.innerHTML = "";
  for (const key of ["top", "right", "bottom", "left"]) {
    const side = analysis.sides[key];
    const box = document.createElement("div");
    box.className = `side-box${side.needsBorder ? " is-warn" : ""}`;

    const head = document.createElement("div");
    head.className = "side-box-head";
    const title = document.createElement("span");
    title.textContent = side.label;

    const tag = document.createElement("span");
    tag.className = `side-status-tag ${side.needsBorder ? "is-warn" : "is-ok"}`;
    tag.textContent =
      side.status === "white"
        ? "Branco na borda"
        : side.status === "low-contrast"
        ? "Baixo contraste"
        : "OK";
    head.append(title, tag);

    const whitePct = Math.round(side.outerWhiteRatio * 100);
    const crVal = Math.min(side.outerMeanCR, side.bandMeanCR).toFixed(2).replace(".", ",");

    const m1 = document.createElement("span");
    m1.className = "side-metric";
    m1.textContent = `Última linha branca: ${whitePct}%`;

    const m2 = document.createElement("span");
    m2.className = "side-metric";
    m2.textContent = `Contraste c/ branco: ${crVal}:1`;

    box.append(head, m1, m2);
    sidesGridEl.appendChild(box);
  }

  analyzerPreviewBorderEl.checked = false;
  analyzerQuickFixBtn.textContent = analysis.needsBorder
    ? "Aplicar borda 1px cinza e baixar"
    : "Baixar com borda 1px cinza mesmo assim";
}

async function loadAnalyzerFile(file) {
  if (!file) return;
  if (!isSupportedImageFile(file)) {
    updateStatusBar(analyzerStatusEls, "Por favor, escolha um arquivo de imagem válido (PNG, JPEG, WebP ou GIF).", {
      tone: "error",
    });
    return;
  }

  clearStatusBar(analyzerStatusEls);

  let inspected;
  try {
    inspected = await inspectImageFile(file);
  } catch (err) {
    updateStatusBar(analyzerStatusEls, `Erro ao analisar imagem: ${err.message}`, { tone: "error" });
    return;
  }

  if (analyzerState.objectUrl) URL.revokeObjectURL(analyzerState.objectUrl);

  Object.assign(analyzerState, inspected, { processing: false });
  analyzerPreviewImg.src = inspected.objectUrl;

  renderAnalyzerReport(inspected);
  analyzerDropzone.hidden = true;
  analyzerPanel.hidden = false;
  requestAnimationFrame(updateAnalyzerPreviewOverlay);
}

async function handleAnalyzerQuickFix() {
  if (!analyzerState.file || analyzerState.processing) return;

  analyzerState.processing = true;
  analyzerQuickFixBtn.disabled = true;
  analyzerQuickFixBtn.textContent = analyzerState.isGif ? "Codificando GIF…" : "Aplicando…";

  try {
    if (analyzerState.isGif) {
      updateStatusBar(analyzerStatusEls, `Codificando GIF animado (${analyzerState.frameCount} quadros)…`, { progress: 2 });
    } else {
      updateStatusBar(analyzerStatusEls, "Aplicando borda padrão (1px cinza)…");
    }

    const rendered = await renderBorderedItem(analyzerState, {
      borderPx: DEFAULT_BATCH_BORDER_PX,
      colorHex: DEFAULT_BATCH_COLOR_HEX,
      onGifProgress(cur, total) {
        updateStatusBar(analyzerStatusEls, `Codificando quadro ${cur} de ${total}…`, {
          progress: Math.round((cur / total) * 100),
        });
      },
    });

    triggerDownload(rendered.blob, rendered.filename);
    updateStatusBar(analyzerStatusEls, `Arquivo baixado com borda 1px cinza (${formatBytes(rendered.blob.size)}).`, {
      tone: "success",
    });
  } catch (err) {
    console.error(err);
    updateStatusBar(analyzerStatusEls, `Falha ao exportar: ${err.message}`, { tone: "error" });
  } finally {
    analyzerState.processing = false;
    analyzerQuickFixBtn.disabled = false;
    analyzerQuickFixBtn.textContent = analyzerState.analysis?.needsBorder
      ? "Aplicar borda 1px cinza e baixar"
      : "Baixar com borda 1px cinza mesmo assim";
  }
}

// Event Wiring
uploadBtn.addEventListener("click", (e) => { e.stopPropagation(); fileInput.click(); });
dropzone.addEventListener("click", (e) => { if (!e.target.closest("button")) fileInput.click(); });
replaceBtn.addEventListener("click", () => fileInput.click());

if (sampleGifBtn) {
  sampleGifBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    sampleGifBtn.disabled = true;
    sampleGifBtn.textContent = "Gerando exemplo…";
    try {
      const sampleFile = await createSampleAnimatedGif();
      await loadImageFile(sampleFile);
    } finally {
      sampleGifBtn.disabled = false;
      sampleGifBtn.textContent = "Tente um GIF animado de exemplo";
    }
  });
}

fileInput.addEventListener("change", () => {
  if (fileInput.files && fileInput.files[0]) {
    loadImageFile(fileInput.files[0]);
    fileInput.value = "";
  }
});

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
  if (normalized) colorPicker.value = normalized;
  updatePreviewOverlay();
});

colorPicker.addEventListener("input", () => {
  hexInput.value = colorPicker.value.toUpperCase();
  updatePreviewOverlay();
});

widthRange.addEventListener("input", () => setBorderWidth(Number(widthRange.value)));
widthNumber.addEventListener("input", () => { if (widthNumber.value !== "") setBorderWidth(Number(widthNumber.value)); });
controlsForm.addEventListener("submit", handleApplyBorder);

batchUploadBtn.addEventListener("click", (e) => { e.stopPropagation(); batchFileInput.click(); });
batchDropzone.addEventListener("click", (e) => { if (!e.target.closest("button")) batchFileInput.click(); });
batchAddBtn.addEventListener("click", () => batchFileInput.click());
batchClearBtn.addEventListener("click", clearBatchQueue);
batchApplyBtn.addEventListener("click", handleBatchProcess);

batchFileInput.addEventListener("change", () => {
  if (batchFileInput.files && batchFileInput.files.length > 0) {
    addFilesToBatch(batchFileInput.files);
    batchFileInput.value = "";
  }
});

analyzerUploadBtn.addEventListener("click", (e) => { e.stopPropagation(); analyzerFileInput.click(); });
analyzerDropzone.addEventListener("click", (e) => { if (!e.target.closest("button")) analyzerFileInput.click(); });
analyzerReplaceBtn.addEventListener("click", () => analyzerFileInput.click());

analyzerFileInput.addEventListener("change", () => {
  if (analyzerFileInput.files && analyzerFileInput.files[0]) {
    loadAnalyzerFile(analyzerFileInput.files[0]);
    analyzerFileInput.value = "";
  }
});

analyzerPreviewBorderEl.addEventListener("change", updateAnalyzerPreviewOverlay);
analyzerQuickFixBtn.addEventListener("click", handleAnalyzerQuickFix);

let dragDepth = 0;

function getDropOverlayLabel() {
  if (activeTab === "batch") return "Solte até 10 imagens para adicionar ao lote";
  if (activeTab === "analyzer") return "Solte a imagem para testar necessidade de borda";
  return "Solte uma imagem (ou várias para o modo Lote)";
}

window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
  dragDepth++;
  if (dragOverlayText) dragOverlayText.textContent = getDropOverlayLabel();
  dragOverlay.hidden = false;
  dropzone.classList.add("is-dragover");
  batchDropzone.classList.add("is-dragover");
  analyzerDropzone.classList.add("is-dragover");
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
    batchDropzone.classList.remove("is-dragover");
    analyzerDropzone.classList.remove("is-dragover");
  }
});

window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  dragOverlay.hidden = true;
  dropzone.classList.remove("is-dragover");
  batchDropzone.classList.remove("is-dragover");
  analyzerDropzone.classList.remove("is-dragover");

  const files = e.dataTransfer?.files;
  if (!files || files.length === 0) return;

  if (activeTab === "batch") {
    addFilesToBatch(files);
  } else if (activeTab === "analyzer") {
    loadAnalyzerFile(files[0]);
  } else if (files.length > 1) {
    switchTab("batch");
    addFilesToBatch(files);
  } else {
    loadImageFile(files[0]);
  }
});

const resizeObserver = new ResizeObserver(() => {
  updatePreviewOverlay();
  updateAnalyzerPreviewOverlay();
});
resizeObserver.observe(previewImg);
resizeObserver.observe(analyzerPreviewImg);
