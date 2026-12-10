/**
 * Display Ads Validator, Proportion Engine, Edge-Color Pad Sampler,
 * and Automatic File-Weight Optimizer (JPG for static, GIF89a for animated).
 *
 * Presets:
 *  - Billboard:       970 × 250 px | max 250 KB | soft stretch up to 7.0%
 *  - Retângulo Médio: 300 × 250 px | max 150 KB | soft stretch up to 5.0%
 *  - Mobile:          320 × 100 px | max 150 KB | soft stretch up to 3.5%
 */

import {
  drawInnerBorderRgba,
  encodeGif,
  parseHexColor,
} from "./gif-codec.js";

export const DISPLAY_AD_PRESETS = [
  {
    id: "billboard",
    label: "Billboard",
    width: 970,
    height: 250,
    maxKB: 250,
    maxBytes: 250 * 1024,
    safeTargetBytes: 248 * 1024,
    maxStretchPct: 7.0,
  },
  {
    id: "mrec",
    label: "Retângulo Médio",
    width: 300,
    height: 250,
    maxKB: 150,
    maxBytes: 150 * 1024,
    safeTargetBytes: 148 * 1024,
    maxStretchPct: 5.0,
  },
  {
    id: "mobile",
    label: "Mobile",
    width: 320,
    height: 100,
    maxKB: 150,
    maxBytes: 150 * 1024,
    safeTargetBytes: 148 * 1024,
    maxStretchPct: 3.5,
  },
];

export function getPresetById(id) {
  return DISPLAY_AD_PRESETS.find((p) => p.id === id) || DISPLAY_AD_PRESETS[0];
}

export function detectBestPreset(origW, origH) {
  const origRatio = origW / Math.max(1, origH);
  let best = DISPLAY_AD_PRESETS[0];
  let bestScore = Infinity;

  for (const preset of DISPLAY_AD_PRESETS) {
    const targetRatio = preset.width / preset.height;
    const ratioDist = Math.abs(Math.log(origRatio / targetRatio));
    const scaleDist = Math.abs(Math.log(origW / preset.width)) * 0.05;
    const score = ratioDist + scaleDist;
    if (score < bestScore) {
      bestScore = score;
      best = preset;
    }
  }

  return best;
}

export function evaluateFitPlan(origW, origH, preset) {
  const targetW = preset.width;
  const targetH = preset.height;
  const origRatio = origW / origH;
  const targetRatio = targetW / targetH;

  const ratioFactor = Math.max(origRatio / targetRatio, targetRatio / origRatio);
  const ratioDiffPct = (ratioFactor - 1) * 100;

  const isExactDimensions = origW === targetW && origH === targetH;
  const isExactRatio = ratioDiffPct <= 0.5;
  const isUpscale = origW < targetW || origH < targetH;
  const withinSoftStretch = ratioDiffPct <= preset.maxStretchPct;
  const isSevereMismatch = ratioDiffPct > 15;

  const coverScale = Math.max(targetW / origW, targetH / origH);
  const coverScaledW = origW * coverScale;
  const coverScaledH = origH * coverScale;
  const cropPxX = Math.max(0, Math.round(coverScaledW - targetW));
  const cropPxY = Math.max(0, Math.round(coverScaledH - targetH));
  const cropLossPct = Math.max(
    0,
    (1 - (targetW * targetH) / (coverScaledW * coverScaledH)) * 100
  );

  const containScale = Math.min(targetW / origW, targetH / origH);
  const containW = Math.min(targetW, Math.round(origW * containScale));
  const containH = Math.min(targetH, Math.round(origH * containScale));
  const padPxX = Math.max(0, targetW - containW);
  const padPxY = Math.max(0, targetH - containH);

  let recommendedMode;
  let recommendationReason;

  if (isExactRatio) {
    recommendedMode = "stretch";
    recommendationReason = isExactDimensions
      ? "Dimensões já estão exatamente no padrão do formato."
      : "Proporção exata compatível — basta redimensionar proporcionalmente sem corte nem distorção.";
  } else if (withinSoftStretch) {
    recommendedMode = "stretch";
    recommendationReason = `Desvio de proporção de ${ratioDiffPct.toFixed(1).replace(".", ",")}% está dentro do limite de stretch suave deste formato (até ${String(preset.maxStretchPct).replace(".", ",")}%). Você também pode comparar com Crop ou Preenchimento abaixo.`;
  } else {
    recommendedMode = "cover";
    recommendationReason = `Desvio de proporção de ${ratioDiffPct.toFixed(1).replace(".", ",")}% ultrapassa o limite de stretch suave (${String(preset.maxStretchPct).replace(".", ",")}%). Recomendamos Cover + Crop com ajuste de foco ou Encaixar + Preenchimento.`;
  }

  return {
    origW,
    origH,
    targetW,
    targetH,
    origRatio,
    targetRatio,
    ratioDiffPct,
    isExactDimensions,
    isExactRatio,
    isUpscale,
    withinSoftStretch,
    isSevereMismatch,
    cropPxX,
    cropPxY,
    cropLossPct,
    containW,
    containH,
    padPxX,
    padPxY,
    recommendedMode,
    recommendationReason,
  };
}

export function computeDrawRects(
  origW,
  origH,
  targetW,
  targetH,
  mode = "stretch",
  anchor = "center"
) {
  if (mode === "stretch") {
    return { sx: 0, sy: 0, sw: origW, sh: origH, dx: 0, dy: 0, dw: targetW, dh: targetH };
  }

  const alignX = anchor === "left" ? 0 : anchor === "right" ? 1 : 0.5;
  const alignY = anchor === "top" ? 0 : anchor === "bottom" ? 1 : 0.5;

  if (mode === "cover") {
    const scale = Math.max(targetW / origW, targetH / origH);
    const sw = Math.min(origW, targetW / scale);
    const sh = Math.min(origH, targetH / scale);
    const sx = (origW - sw) * alignX;
    const sy = (origH - sh) * alignY;
    return { sx, sy, sw, sh, dx: 0, dy: 0, dw: targetW, dh: targetH };
  }

  const scale = Math.min(targetW / origW, targetH / origH);
  const dw = Math.round(origW * scale);
  const dh = Math.round(origH * scale);
  const dx = Math.round((targetW - dw) * alignX);
  const dy = Math.round((targetH - dh) * alignY);
  return { sx: 0, sy: 0, sw: origW, sh: origH, dx, dy, dw, dh };
}

export function sampleDominantEdgeColor(rgba, width, height) {
  const bins = new Map();

  function addPixel(x, y) {
    const off = (y * width + x) * 4;
    const a = rgba[off + 3] / 255;
    const inv = 1 - a;
    const r = Math.round(rgba[off] * a + 255 * inv);
    const g = Math.round(rgba[off + 1] * a + 255 * inv);
    const b = Math.round(rgba[off + 2] * a + 255 * inv);

    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let bucket = bins.get(key);
    if (!bucket) {
      bucket = { count: 0, sr: 0, sg: 0, sb: 0 };
      bins.set(key, bucket);
    }
    bucket.count++;
    bucket.sr += r;
    bucket.sg += g;
    bucket.sb += b;
  }

  const stepX = Math.max(1, Math.floor(width / 120));
  const stepY = Math.max(1, Math.floor(height / 120));

  for (let x = 0; x < width; x += stepX) {
    addPixel(x, 0);
    addPixel(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += stepY) {
    addPixel(0, y);
    addPixel(width - 1, y);
  }

  let best = null;
  for (const bucket of bins.values()) {
    if (!best || bucket.count > best.count) best = bucket;
  }

  if (!best || best.count === 0) return "#FFFFFF";

  const r = Math.round(best.sr / best.count);
  const g = Math.round(best.sg / best.count);
  const b = Math.round(best.sb / best.count);
  const toHex = (n) => n.toString(16).padStart(2, "0").toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function renderAdToCanvas(targetCanvas, source, origW, origH, opts) {
  const {
    targetW,
    targetH,
    mode,
    anchor = "center",
    padColorHex = "#FFFFFF",
    addBorder = false,
    borderColorHex = "#808080",
    borderPx = 1,
  } = opts;

  targetCanvas.width = targetW;
  targetCanvas.height = targetH;
  const ctx = targetCanvas.getContext("2d", { willReadFrequently: true });

  ctx.fillStyle = mode === "contain" ? padColorHex : "#FFFFFF";
  ctx.fillRect(0, 0, targetW, targetH);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const r = computeDrawRects(origW, origH, targetW, targetH, mode, anchor);
  ctx.drawImage(source, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);

  if (addBorder && borderPx > 0) {
    const t = Math.max(1, Math.round(borderPx));
    ctx.fillStyle = borderColorHex;
    ctx.fillRect(0, 0, targetW, t);
    ctx.fillRect(0, targetH - t, targetW, t);
    ctx.fillRect(0, t, t, targetH - t * 2);
    ctx.fillRect(targetW - t, t, t, targetH - t * 2);
  }

  return ctx;
}

export async function optimizeStaticJpg(canvas, safeTargetBytes, hardMaxBytes) {
  function encodeAt(q) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Falha ao codificar JPEG."))),
        "image/jpeg",
        q
      );
    });
  }

  const highBlob = await encodeAt(0.92);
  if (highBlob.size <= safeTargetBytes) {
    return { blob: highBlob, quality: 0.92, withinLimit: true };
  }

  let low = 0.35;
  let high = 0.92;
  const lowBlob = await encodeAt(low);
  if (lowBlob.size > hardMaxBytes) {
    const minBlob = await encodeAt(0.25);
    return { blob: minBlob, quality: 0.25, withinLimit: minBlob.size <= hardMaxBytes };
  }

  let bestBlob = lowBlob;
  let bestQ = low;

  for (let i = 0; i < 7; i++) {
    const mid = (low + high) / 2;
    const blob = await encodeAt(mid);
    if (blob.size <= safeTargetBytes) {
      bestBlob = blob;
      bestQ = mid;
      low = mid;
    } else {
      high = mid;
    }
  }

  return { blob: bestBlob, quality: bestQ, withinLimit: bestBlob.size <= hardMaxBytes };
}

export function thinGifFrames(frames, step = 2) {
  if (step <= 1 || frames.length <= 2) return frames;
  const out = [];
  for (let i = 0; i < frames.length; i += step) {
    let combinedDelay = 0;
    for (let j = i; j < Math.min(i + step, frames.length); j++) {
      combinedDelay += Math.max(2, frames[j].delay || 10);
    }
    out.push({ rgba: frames[i].rgba, delay: Math.min(65535, combinedDelay) });
  }
  return out;
}

export async function optimizeResizedGifFrames({
  frames,
  width,
  height,
  loopCount = 0,
  safeTargetBytes,
  hardMaxBytes,
  pinnedRgb = null,
  onStage = null,
}) {
  const attempts = [
    { label: "paleta completa (256 cores)", maxColors: 256, step: 1 },
    { label: "paleta reduzida (128 cores)", maxColors: 128, step: 1 },
    { label: "paleta reduzida (64 cores)", maxColors: 64, step: 1 },
    { label: "paleta compacta (32 cores)", maxColors: 32, step: 1 },
  ];

  if (frames.length >= 6) {
    attempts.push(
      { label: "64 cores + 50% dos quadros (velocidade mantida)", maxColors: 64, step: 2 },
      { label: "32 cores + 50% dos quadros (velocidade mantida)", maxColors: 32, step: 2 }
    );
  }
  if (frames.length >= 9) {
    attempts.push({
      label: "32 cores + 33% dos quadros (velocidade mantida)",
      maxColors: 32,
      step: 3,
    });
  }

  let bestResult = null;

  for (let a = 0; a < attempts.length; a++) {
    const cfg = attempts[a];
    const candidateFrames = cfg.step > 1 ? thinGifFrames(frames, cfg.step) : frames;

    if (onStage) {
      onStage(`Otimizando GIF (${cfg.label})…`, Math.round(((a + 0.1) / attempts.length) * 100));
    }

    const bytes = await encodeGif({
      width,
      height,
      loopCount,
      frames: candidateFrames,
      pinnedRgb,
      maxColors: cfg.maxColors,
      onProgress(cur, total) {
        if (onStage) {
          const frac = (a + cur / total) / attempts.length;
          onStage(`Codificando GIF (${cfg.label} · quadro ${cur}/${total})…`, Math.round(frac * 100));
        }
      },
    });

    const result = {
      bytes,
      width,
      height,
      frameCount: candidateFrames.length,
      originalFrameCount: frames.length,
      maxColors: cfg.maxColors,
      frameStep: cfg.step,
      strategyLabel: cfg.label,
      withinLimit: bytes.length <= hardMaxBytes,
    };

    if (!bestResult || bytes.length < bestResult.bytes.length) bestResult = result;
    if (bytes.length <= safeTargetBytes) return result;
  }

  return bestResult;
}

export async function adaptAnimatedGifToPreset(decodedGif, preset, opts) {
  const {
    mode,
    anchor = "center",
    padColorHex = "#FFFFFF",
    addBorder = false,
    borderColorHex = "#808080",
    borderPx = 1,
    onProgress = null,
  } = opts;

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = decodedGif.width;
  srcCanvas.height = decodedGif.height;
  const srcCtx = srcCanvas.getContext("2d");

  const dstCanvas = document.createElement("canvas");
  dstCanvas.width = preset.width;
  dstCanvas.height = preset.height;

  const borderRgb = addBorder ? parseHexColor(borderColorHex) : null;
  const resizedFrames = [];

  for (let i = 0; i < decodedGif.frames.length; i++) {
    const f = decodedGif.frames[i];
    srcCtx.putImageData(new ImageData(f.rgba, decodedGif.width, decodedGif.height), 0, 0);

    const dstCtx = renderAdToCanvas(dstCanvas, srcCanvas, decodedGif.width, decodedGif.height, {
      targetW: preset.width,
      targetH: preset.height,
      mode,
      anchor,
      padColorHex,
      addBorder: false,
    });

    const outRgba = new Uint8ClampedArray(
      dstCtx.getImageData(0, 0, preset.width, preset.height).data
    );
    if (addBorder && borderRgb) {
      drawInnerBorderRgba(outRgba, preset.width, preset.height, borderPx, borderRgb);
    }

    resizedFrames.push({ rgba: outRgba, delay: f.delay });

    if (onProgress) {
      onProgress(
        `Redimensionando quadro ${i + 1} de ${decodedGif.frames.length}…`,
        Math.round(((i + 1) / decodedGif.frames.length) * 30)
      );
    }
    if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
  }

  return optimizeResizedGifFrames({
    frames: resizedFrames,
    width: preset.width,
    height: preset.height,
    loopCount: decodedGif.loopCount,
    safeTargetBytes: preset.safeTargetBytes,
    hardMaxBytes: preset.maxBytes,
    pinnedRgb: borderRgb,
    onStage(msg, pct) {
      if (onProgress) onProgress(msg, 30 + Math.round(pct * 0.7));
    },
  });
}
