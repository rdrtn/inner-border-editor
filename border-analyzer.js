/**
 * Perceptual edge contrast & white-bleed analyzer to test whether an image
 * (static or animated GIF) needs a border when displayed on a white page (#FFFFFF).
 */

const LINEAR_LUT = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  LINEAR_LUT[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

const WHITE_CR_MAX = 1.12;
const LOW_CONTRAST_CR_MAX = 1.60;
const EXISTING_BORDER_MIN_CR = 2.0;

export function contrastAgainstWhite(r, g, b, a = 255) {
  let cr = r;
  let cg = g;
  let cb = b;
  if (a < 255) {
    const alpha = a / 255;
    const inv = 1 - alpha;
    cr = Math.round(r * alpha + 255 * inv);
    cg = Math.round(g * alpha + 255 * inv);
    cb = Math.round(b * alpha + 255 * inv);
  }
  const lum =
    0.2126 * LINEAR_LUT[cr] +
    0.7152 * LINEAR_LUT[cg] +
    0.0722 * LINEAR_LUT[cb];
  return 1.05 / (lum + 0.05);
}

function measureRegion(rgba, width, x0, y0, x1, y1) {
  let count = 0;
  let whiteCount = 0;
  let lowContrastCount = 0;
  let sumCR = 0;

  for (let y = y0; y < y1; y++) {
    let off = (y * width + x0) * 4;
    for (let x = x0; x < x1; x++) {
      const cr = contrastAgainstWhite(
        rgba[off],
        rgba[off + 1],
        rgba[off + 2],
        rgba[off + 3]
      );
      count++;
      sumCR += cr;
      if (cr <= WHITE_CR_MAX) whiteCount++;
      if (cr < LOW_CONTRAST_CR_MAX) lowContrastCount++;
      off += 4;
    }
  }

  if (count === 0) {
    return { count: 0, whiteRatio: 0, lowContrastRatio: 0, meanCR: 21 };
  }

  return {
    count,
    whiteRatio: whiteCount / count,
    lowContrastRatio: lowContrastCount / count,
    meanCR: sumCR / count,
  };
}

export function analyzeBorderNeedFromRgba(rgba, width, height) {
  const band = Math.max(1, Math.min(3, Math.floor(Math.min(width, height) / 4) || 1));

  const sideDefs = [
    { key: "top", label: "Topo", outer: [0, 0, width, 1], band: [0, 0, width, band] },
    { key: "right", label: "Direita", outer: [width - 1, 0, width, height], band: [width - band, 0, width, height] },
    { key: "bottom", label: "Base", outer: [0, height - 1, width, height], band: [0, height - band, width, height] },
    { key: "left", label: "Esquerda", outer: [0, 0, 1, height], band: [0, 0, band, height] },
  ];

  const sides = {};
  let totalOuterPixels = 0;
  let totalOuterWhite = 0;
  let totalOuterLow = 0;
  let totalOuterCR = 0;

  let totalBandPixels = 0;
  let totalBandLow = 0;
  let totalBandCR = 0;

  let allSidesHaveCrispOuterBorder = true;

  for (const def of sideDefs) {
    const o = measureRegion(rgba, width, ...def.outer);
    const b = measureRegion(rgba, width, ...def.band);

    totalOuterPixels += o.count;
    totalOuterWhite += o.whiteRatio * o.count;
    totalOuterLow += o.lowContrastRatio * o.count;
    totalOuterCR += o.meanCR * o.count;

    totalBandPixels += b.count;
    totalBandLow += b.lowContrastRatio * b.count;
    totalBandCR += b.meanCR * b.count;

    const sideHasCrispOuterBorder =
      o.meanCR >= EXISTING_BORDER_MIN_CR && o.lowContrastRatio <= 0.15;
    if (!sideHasCrispOuterBorder) {
      allSidesHaveCrispOuterBorder = false;
    }

    const sideWhite = !sideHasCrispOuterBorder && o.whiteRatio >= 0.45;
    const sideLowContrast =
      !sideHasCrispOuterBorder &&
      (b.lowContrastRatio >= 0.45 || b.meanCR < LOW_CONTRAST_CR_MAX || o.lowContrastRatio >= 0.45);

    const sideNeeds = sideWhite || sideLowContrast;
    const status = sideWhite ? "white" : sideLowContrast ? "low-contrast" : "ok";

    sides[def.key] = {
      label: def.label,
      outerWhiteRatio: o.whiteRatio,
      outerMeanCR: o.meanCR,
      bandLowContrastRatio: b.lowContrastRatio,
      bandMeanCR: b.meanCR,
      needsBorder: sideNeeds,
      status,
    };
  }

  const overallWhiteRatio = totalOuterPixels ? totalOuterWhite / totalOuterPixels : 0;
  const overallOuterLowRatio = totalOuterPixels ? totalOuterLow / totalOuterPixels : 0;
  const overallOuterMeanCR = totalOuterPixels ? totalOuterCR / totalOuterPixels : 21;
  const overallBandLowRatio = totalBandPixels ? totalBandLow / totalBandPixels : 0;
  const overallBandMeanCR = totalBandPixels ? totalBandCR / totalBandPixels : 21;

  const sideList = Object.values(sides);
  const whiteSides = sideList.filter((s) => s.status === "white");
  const lowContrastSides = sideList.filter((s) => s.status === "low-contrast");

  const hasWhiteToEdge =
    !allSidesHaveCrispOuterBorder &&
    (overallWhiteRatio >= 0.25 || whiteSides.length > 0);

  const hasLowContrastEdge =
    !allSidesHaveCrispOuterBorder &&
    (overallBandLowRatio >= 0.30 ||
      overallOuterLowRatio >= 0.30 ||
      overallBandMeanCR < LOW_CONTRAST_CR_MAX ||
      lowContrastSides.length > 0);

  const needsBorder = hasWhiteToEdge || hasLowContrastEdge;

  const reasons = [];
  if (hasWhiteToEdge) {
    const pct = Math.round(overallWhiteRatio * 100);
    const affected = whiteSides.map((s) => s.label).join(", ");
    reasons.push(
      affected
        ? `Fundo branco/quase branco atinge a última linha de pixels (${pct}% do perímetro; lados afetados: ${affected}).`
        : `Fundo branco/quase branco atinge a última linha de pixels (${pct}% do perímetro).`
    );
  }
  if (hasLowContrastEdge) {
    const pct = Math.round(Math.max(overallBandLowRatio, overallOuterLowRatio) * 100);
    const crStr = Math.min(overallOuterMeanCR, overallBandMeanCR).toFixed(2).replace(".", ",");
    reasons.push(
      `Baixo contraste nas últimas linhas de pixels com o fundo branco (${pct}% das bordas com contraste abaixo de 1,60:1; média ${crStr}:1).`
    );
  }
  if (!needsBorder) {
    const crStr = overallOuterMeanCR.toFixed(2).replace(".", ",");
    if (allSidesHaveCrispOuterBorder && overallBandLowRatio >= 0.30) {
      reasons.push(
        `A imagem já possui uma borda externa definida em todos os lados (contraste médio na linha externa: ${crStr}:1).`
      );
    } else {
      reasons.push(
        `Todos os 4 lados têm boa separação visual em relação ao fundo branco (contraste médio nas bordas: ${crStr}:1).`
      );
    }
  }

  return {
    needsBorder,
    hasWhiteToEdge,
    hasLowContrastEdge,
    alreadyBordered: allSidesHaveCrispOuterBorder && overallBandLowRatio >= 0.30,
    overallWhiteRatio,
    overallLowContrastRatio: Math.max(overallBandLowRatio, overallOuterLowRatio),
    overallMeanCR: allSidesHaveCrispOuterBorder ? overallOuterMeanCR : Math.min(overallOuterMeanCR, overallBandMeanCR),
    reasons,
    sides,
  };
}

export function analyzeGifFramesBorderNeed(frames, width, height) {
  const maxSamples = Math.min(frames.length, 5);
  let worst = null;

  for (let i = 0; i < maxSamples; i++) {
    const idx =
      maxSamples === 1
        ? 0
        : Math.round((i / (maxSamples - 1)) * (frames.length - 1));
    const report = analyzeBorderNeedFromRgba(frames[idx].rgba, width, height);
    if (!worst) {
      worst = report;
      continue;
    }
    const worstScore =
      (worst.needsBorder ? 10 : 0) +
      worst.overallWhiteRatio * 2 +
      worst.overallLowContrastRatio;
    const curScore =
      (report.needsBorder ? 10 : 0) +
      report.overallWhiteRatio * 2 +
      report.overallLowContrastRatio;
    if (curScore > worstScore) {
      worst = report;
    }
  }

  return worst;
}
