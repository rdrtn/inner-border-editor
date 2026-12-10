/**
 * Pure-JavaScript GIF89a Decoder, Frame Compositor, Inner-Border Renderer,
 * Color Quantizer, and LZW Encoder.
 *
 * Zero external dependencies. Runs identically in browsers and Node.js.
 */

// ---------------------------------------------------------------------------
// GIF Detection
// ---------------------------------------------------------------------------

/**
 * Checks whether a byte buffer starts with a valid GIF87a or GIF89a signature.
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function isGifBytes(bytes) {
  return (
    bytes.length >= 6 &&
    bytes[0] === 0x47 && // G
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x38 && // 8
    (bytes[4] === 0x37 || bytes[4] === 0x39) && // 7 or 9
    bytes[5] === 0x61 // a
  );
}

// ---------------------------------------------------------------------------
// GIF89a Decoder + Full-Frame Compositor
// ---------------------------------------------------------------------------

/**
 * Decompresses GIF LZW image data into palette indices.
 * @param {number} minCodeSize
 * @param {Uint8Array} data
 * @param {number} pixelCount
 * @returns {Uint8Array}
 */
function lzwDecode(minCodeSize, data, pixelCount) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const output = new Uint8Array(pixelCount);

  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);

  let codeSize = minCodeSize + 1;
  let codeMask = (1 << codeSize) - 1;
  let nextCode = eoiCode + 1;

  let bitBuf = 0;
  let bitCount = 0;
  let bytePos = 0;
  const dataLen = data.length;

  let outPos = 0;
  let prevCode = -1;
  let firstChar = 0;

  while (outPos < pixelCount) {
    while (bitCount < codeSize) {
      if (bytePos >= dataLen) {
        return output;
      }
      bitBuf |= data[bytePos++] << bitCount;
      bitCount += 8;
    }

    const code = bitBuf & codeMask;
    bitBuf >>= codeSize;
    bitCount -= codeSize;

    if (code === clearCode) {
      codeSize = minCodeSize + 1;
      codeMask = (1 << codeSize) - 1;
      nextCode = eoiCode + 1;
      prevCode = -1;
      continue;
    }

    if (code === eoiCode) {
      break;
    }

    if (prevCode === -1) {
      if (code < clearCode) {
        output[outPos++] = code;
        firstChar = code;
        prevCode = code;
      }
      continue;
    }

    let inCode = code;
    let stackPos = 0;

    if (code >= nextCode) {
      if (code > nextCode) {
        // Malformed stream guard
        break;
      }
      stack[stackPos++] = firstChar;
      inCode = prevCode;
    }

    while (inCode >= clearCode) {
      if (stackPos >= 4096) break;
      stack[stackPos++] = suffix[inCode];
      inCode = prefix[inCode];
    }

    firstChar = inCode;
    stack[stackPos++] = firstChar;

    while (stackPos > 0 && outPos < pixelCount) {
      output[outPos++] = stack[--stackPos];
    }

    if (nextCode < 4096) {
      prefix[nextCode] = prevCode;
      suffix[nextCode] = firstChar;
      nextCode++;
      if (nextCode === (1 << codeSize) && codeSize < 12) {
        codeSize++;
        codeMask = (1 << codeSize) - 1;
      }
    }

    prevCode = code;
  }

  return output;
}

/**
 * Reorders interlaced GIF rows into linear top-to-bottom order.
 * @param {Uint8Array} pixels
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
function deinterlace(pixels, width, height) {
  const result = new Uint8Array(pixels.length);
  const starts = [0, 4, 2, 1];
  const steps = [8, 8, 4, 2];
  let srcRow = 0;

  for (let pass = 0; pass < 4; pass++) {
    for (let dstRow = starts[pass]; dstRow < height; dstRow += steps[pass]) {
      const srcOffset = srcRow * width;
      const dstOffset = dstRow * width;
      result.set(pixels.subarray(srcOffset, srcOffset + width), dstOffset);
      srcRow++;
    }
  }
  return result;
}

/**
 * Decodes a GIF87a/GIF89a byte stream into fully composited RGBA frames.
 * Preserves per-frame delays, disposal semantics, transparency, and loop count.
 *
 * @param {Uint8Array} bytes
 * @returns {{
 *   width: number,
 *   height: number,
 *   loopCount: number,
 *   frames: Array<{ rgba: Uint8ClampedArray, delay: number }>
 * }}
 */
export function decodeGif(bytes) {
  if (!isGifBytes(bytes)) {
    throw new Error("Invalid GIF file header.");
  }

  let pos = 6;
  const width = bytes[pos] | (bytes[pos + 1] << 8);
  const height = bytes[pos + 2] | (bytes[pos + 3] << 8);
  const packed = bytes[pos + 4];
  pos += 7; // width(2), height(2), packed(1), bgIndex(1), aspect(1)

  const gctFlag = (packed & 0x80) !== 0;
  const gctSize = 1 << ((packed & 0x07) + 1);
  let globalColorTable = null;

  if (gctFlag) {
    globalColorTable = bytes.subarray(pos, pos + gctSize * 3);
    pos += gctSize * 3;
  }

  function readSubBlocks() {
    const chunks = [];
    let totalLen = 0;
    while (pos < bytes.length) {
      const len = bytes[pos++];
      if (len === 0) break;
      const end = Math.min(pos + len, bytes.length);
      chunks.push(bytes.subarray(pos, end));
      totalLen += end - pos;
      pos = end;
    }
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return merged;
  }

  let loopCount = 0;
  let gce = {
    disposal: 0,
    hasTransparency: false,
    delay: 10,
    transparentIndex: 0,
  };

  const frames = [];
  const canvas = new Uint8ClampedArray(width * height * 4);
  let prevFrameMeta = null;
  let prevBackup = null;

  while (pos < bytes.length) {
    const blockId = bytes[pos++];

    if (blockId === 0x3b) {
      // Trailer
      break;
    }

    if (blockId === 0x21) {
      // Extension block
      const label = bytes[pos++];
      if (label === 0xf9) {
        // Graphic Control Extension
        const data = readSubBlocks();
        if (data.length >= 4) {
          gce = {
            disposal: (data[0] >> 2) & 0x07,
            hasTransparency: (data[0] & 0x01) !== 0,
            delay: data[1] | (data[2] << 8),
            transparentIndex: data[3],
          };
        }
      } else if (label === 0xff) {
        // Application Extension
        const blockSize = bytes[pos++];
        const appId = String.fromCharCode(
          ...bytes.subarray(pos, pos + blockSize)
        );
        pos += blockSize;
        const appData = readSubBlocks();
        if (
          (appId === "NETSCAPE2.0" || appId === "ANIMEXTS1.0") &&
          appData.length >= 3 &&
          appData[0] === 1
        ) {
          loopCount = appData[1] | (appData[2] << 8);
        }
      } else {
        readSubBlocks();
      }
      continue;
    }

    if (blockId === 0x2c) {
      // Image Descriptor
      const left = bytes[pos] | (bytes[pos + 1] << 8);
      const top = bytes[pos + 2] | (bytes[pos + 3] << 8);
      const frameW = bytes[pos + 4] | (bytes[pos + 5] << 8);
      const frameH = bytes[pos + 6] | (bytes[pos + 7] << 8);
      const imgPacked = bytes[pos + 8];
      pos += 9;

      const lctFlag = (imgPacked & 0x80) !== 0;
      const interlaced = (imgPacked & 0x40) !== 0;
      const lctSize = 1 << ((imgPacked & 0x07) + 1);

      let colorTable = globalColorTable;
      if (lctFlag) {
        colorTable = bytes.subarray(pos, pos + lctSize * 3);
        pos += lctSize * 3;
      }

      const minCodeSize = bytes[pos++];
      const lzwData = readSubBlocks();

      // Apply previous frame's disposal method before drawing current frame
      if (prevFrameMeta) {
        if (prevFrameMeta.disposal === 2) {
          // Restore previous frame area to transparent
          const maxY = Math.min(height, prevFrameMeta.top + prevFrameMeta.height);
          const maxX = Math.min(width, prevFrameMeta.left + prevFrameMeta.width);
          for (let y = Math.max(0, prevFrameMeta.top); y < maxY; y++) {
            let idx = (y * width + Math.max(0, prevFrameMeta.left)) * 4;
            for (let x = Math.max(0, prevFrameMeta.left); x < maxX; x++) {
              canvas[idx] = 0;
              canvas[idx + 1] = 0;
              canvas[idx + 2] = 0;
              canvas[idx + 3] = 0;
              idx += 4;
            }
          }
        } else if (prevFrameMeta.disposal === 3 && prevBackup) {
          canvas.set(prevBackup);
        }
      }

      // If current frame uses disposal 3, snapshot canvas before drawing
      if (gce.disposal === 3) {
        prevBackup = new Uint8ClampedArray(canvas);
      } else {
        prevBackup = null;
      }

      let indices = lzwDecode(minCodeSize, lzwData, frameW * frameH);
      if (interlaced) {
        indices = deinterlace(indices, frameW, frameH);
      }

      if (colorTable) {
        const ctLen = colorTable.length;
        for (let y = 0; y < frameH; y++) {
          const dstY = top + y;
          if (dstY < 0 || dstY >= height) continue;
          const rowSrc = y * frameW;
          const rowDst = dstY * width;

          for (let x = 0; x < frameW; x++) {
            const dstX = left + x;
            if (dstX < 0 || dstX >= width) continue;

            const colorIdx = indices[rowSrc + x];
            if (gce.hasTransparency && colorIdx === gce.transparentIndex) {
              continue;
            }

            const ctOffset = colorIdx * 3;
            if (ctOffset + 2 < ctLen) {
              const dstOffset = (rowDst + dstX) * 4;
              canvas[dstOffset] = colorTable[ctOffset];
              canvas[dstOffset + 1] = colorTable[ctOffset + 1];
              canvas[dstOffset + 2] = colorTable[ctOffset + 2];
              canvas[dstOffset + 3] = 255;
            }
          }
        }
      }

      frames.push({
        rgba: new Uint8ClampedArray(canvas),
        delay: gce.delay,
      });

      prevFrameMeta = {
        left,
        top,
        width: frameW,
        height: frameH,
        disposal: gce.disposal,
      };

      // Reset GCE for next frame per GIF89a spec
      gce = {
        disposal: 0,
        hasTransparency: false,
        delay: 10,
        transparentIndex: 0,
      };
      continue;
    }

    // Unknown byte: stop cleanly
    break;
  }

  if (frames.length === 0) {
    throw new Error("No image frames found in GIF.");
  }

  return { width, height, loopCount, frames };
}

// ---------------------------------------------------------------------------
// Inner Border Drawing (In-Place on RGBA Buffer)
// ---------------------------------------------------------------------------

/**
 * Parses a #RGB or #RRGGBB hex string into [r, g, b].
 * @param {string} hex
 * @returns {[number, number, number]}
 */
export function parseHexColor(hex) {
  let clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

/**
 * Draws a crisp, solid inner border onto an RGBA buffer in place.
 *
 * @param {Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 * @param {number} borderPx
 * @param {[number, number, number]} rgb
 */
export function drawInnerBorderRgba(rgba, width, height, borderPx, rgb) {
  const maxBorder = Math.floor(Math.min(width, height) / 2);
  const t = Math.max(0, Math.min(Math.round(borderPx), maxBorder));
  if (t === 0) return;

  const [r, g, b] = rgb;

  // Top strip
  for (let y = 0; y < t; y++) {
    let idx = y * width * 4;
    for (let x = 0; x < width; x++) {
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
      idx += 4;
    }
  }

  // Bottom strip
  for (let y = height - t; y < height; y++) {
    let idx = y * width * 4;
    for (let x = 0; x < width; x++) {
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
      idx += 4;
    }
  }

  // Left & right strips (between top and bottom)
  for (let y = t; y < height - t; y++) {
    const rowStart = y * width * 4;
    // Left
    let leftIdx = rowStart;
    for (let x = 0; x < t; x++) {
      rgba[leftIdx] = r;
      rgba[leftIdx + 1] = g;
      rgba[leftIdx + 2] = b;
      rgba[leftIdx + 3] = 255;
      leftIdx += 4;
    }
    // Right
    let rightIdx = rowStart + (width - t) * 4;
    for (let x = 0; x < t; x++) {
      rgba[rightIdx] = r;
      rgba[rightIdx + 1] = g;
      rgba[rightIdx + 2] = b;
      rgba[rightIdx + 3] = 255;
      rightIdx += 4;
    }
  }
}

// ---------------------------------------------------------------------------
// Palette Quantization (Lossless Fast Path + Median-Cut Fallback)
// ---------------------------------------------------------------------------

/**
 * Quantizes an RGBA frame into an indexed palette (<= 256 colors),
 * pinning an optional exact RGB color (e.g., border color) at index 0
 * so the border never suffers color drift.
 *
 * @param {Uint8ClampedArray} rgba
 * @param {[number, number, number] | null} pinnedRgb
 * @returns {{
 *   palette: Uint8Array,
 *   indices: Uint8Array,
 *   colorTableBits: number,
 *   hasTransparency: boolean,
 *   transparentIndex: number
 * }}
 */
function quantizeFrame(rgba, pinnedRgb, maxColors = 256) {
  const pixelCount = rgba.length >> 2;
  const indices = new Uint8Array(pixelCount);

  // Detect transparency first
  let hasTransparency = false;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 128) {
      hasTransparency = true;
      break;
    }
  }

  const paletteCap = Math.max(2, Math.min(256, Math.round(maxColors) || 256));
  const maxOpaqueColors = hasTransparency ? Math.max(1, paletteCap - 1) : paletteCap;
  const exactMap = new Map();
  const exactColors = []; // [r, g, b, ...]

  if (pinnedRgb) {
    const key = (pinnedRgb[0] << 16) | (pinnedRgb[1] << 8) | pinnedRgb[2];
    exactMap.set(key, 0);
    exactColors.push(pinnedRgb[0], pinnedRgb[1], pinnedRgb[2]);
  }

  // Try lossless exact color collection first (covers ~95% of GIF frames)
  let overflow = false;
  for (let p = 0; p < pixelCount; p++) {
    const off = p * 4;
    if (rgba[off + 3] < 128) continue;
    const key = (rgba[off] << 16) | (rgba[off + 1] << 8) | rgba[off + 2];
    if (!exactMap.has(key)) {
      if (exactMap.size >= maxOpaqueColors) {
        overflow = true;
        break;
      }
      exactMap.set(key, exactMap.size);
      exactColors.push(rgba[off], rgba[off + 1], rgba[off + 2]);
    }
  }

  let paletteRgb;
  let numOpaque;

  if (!overflow) {
    numOpaque = exactMap.size;
    paletteRgb = exactColors;
    const transIdx = hasTransparency ? numOpaque : 0;

    for (let p = 0; p < pixelCount; p++) {
      const off = p * 4;
      if (rgba[off + 3] < 128) {
        indices[p] = transIdx;
      } else {
        const key = (rgba[off] << 16) | (rgba[off + 1] << 8) | rgba[off + 2];
        indices[p] = exactMap.get(key);
      }
    }
  } else {
    // 5-bit per channel histogram + Median-Cut quantization
    const histCount = new Uint32Array(32768);
    const histR = new Float64Array(32768);
    const histG = new Float64Array(32768);
    const histB = new Float64Array(32768);

    const pinnedKey24 = pinnedRgb
      ? (pinnedRgb[0] << 16) | (pinnedRgb[1] << 8) | pinnedRgb[2]
      : -1;

    for (let p = 0; p < pixelCount; p++) {
      const off = p * 4;
      if (rgba[off + 3] < 128) continue;
      const r = rgba[off];
      const g = rgba[off + 1];
      const b = rgba[off + 2];
      const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      histCount[bin]++;
      histR[bin] += r;
      histG[bin] += g;
      histB[bin] += b;
    }

    const bins = [];
    for (let i = 0; i < 32768; i++) {
      if (histCount[i] > 0) {
        bins.push({
          bin: i,
          r: (i >> 10) & 31,
          g: (i >> 5) & 31,
          b: i & 31,
          count: histCount[i],
        });
      }
    }

    const targetBoxes = pinnedRgb ? maxOpaqueColors - 1 : maxOpaqueColors;

    function makeBox(items) {
      let rMin = 31, rMax = 0;
      let gMin = 31, gMax = 0;
      let bMin = 31, bMax = 0;
      let total = 0;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.r < rMin) rMin = it.r;
        if (it.r > rMax) rMax = it.r;
        if (it.g < gMin) gMin = it.g;
        if (it.g > gMax) gMax = it.g;
        if (it.b < bMin) bMin = it.b;
        if (it.b > bMax) bMax = it.b;
        total += it.count;
      }
      const rSpan = rMax - rMin;
      const gSpan = gMax - gMin;
      const bSpan = bMax - bMin;
      const maxSpan = Math.max(rSpan, gSpan, bSpan);
      return { items, total, rSpan, gSpan, bSpan, maxSpan };
    }

    const boxes = bins.length > 0 ? [makeBox(bins)] : [];

    while (boxes.length < targetBoxes) {
      // Pick splittable box with highest priority (maxSpan * sqrt(total))
      let bestIdx = -1;
      let bestScore = -1;
      for (let i = 0; i < boxes.length; i++) {
        const bx = boxes[i];
        if (bx.items.length < 2 || bx.maxSpan === 0) continue;
        const score = bx.maxSpan * Math.sqrt(bx.total);
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;

      const box = boxes[bestIdx];
      const channel =
        box.gSpan >= box.rSpan && box.gSpan >= box.bSpan
          ? "g"
          : box.rSpan >= box.bSpan
          ? "r"
          : "b";

      box.items.sort((a, b) => a[channel] - b[channel]);

      const half = box.total / 2;
      let acc = 0;
      let splitAt = 1;
      for (let i = 0; i < box.items.length - 1; i++) {
        acc += box.items[i].count;
        if (acc >= half) {
          splitAt = i + 1;
          break;
        }
      }

      const left = box.items.slice(0, splitAt);
      const right = box.items.slice(splitAt);
      boxes.splice(bestIdx, 1, makeBox(left), makeBox(right));
    }

    paletteRgb = [];
    if (pinnedRgb) {
      paletteRgb.push(pinnedRgb[0], pinnedRgb[1], pinnedRgb[2]);
    }
    for (const bx of boxes) {
      let sumR = 0, sumG = 0, sumB = 0, count = 0;
      for (const it of bx.items) {
        sumR += histR[it.bin];
        sumG += histG[it.bin];
        sumB += histB[it.bin];
        count += it.count;
      }
      paletteRgb.push(
        Math.round(sumR / count),
        Math.round(sumG / count),
        Math.round(sumB / count)
      );
    }

    numOpaque = paletteRgb.length / 3;
    const transIdx = hasTransparency ? numOpaque : 0;

    // Fast cached nearest-color lookup in 15-bit RGB space
    const lut = new Int16Array(32768).fill(-1);

    for (let p = 0; p < pixelCount; p++) {
      const off = p * 4;
      if (rgba[off + 3] < 128) {
        indices[p] = transIdx;
        continue;
      }
      const r = rgba[off];
      const g = rgba[off + 1];
      const b = rgba[off + 2];

      if (pinnedRgb && ((r << 16) | (g << 8) | b) === pinnedKey24) {
        indices[p] = 0;
        continue;
      }

      const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let best = lut[bin];
      if (best === -1) {
        let minDist = Infinity;
        best = 0;
        for (let c = 0; c < numOpaque; c++) {
          const dr = r - paletteRgb[c * 3];
          const dg = g - paletteRgb[c * 3 + 1];
          const db = b - paletteRgb[c * 3 + 2];
          const dist = dr * dr + dg * dg + db * db;
          if (dist < minDist) {
            minDist = dist;
            best = c;
            if (dist === 0) break;
          }
        }
        lut[bin] = best;
      }
      indices[p] = best;
    }
  }

  const totalEntries = Math.max(2, hasTransparency ? numOpaque + 1 : numOpaque);
  let colorTableBits = 1;
  while ((1 << colorTableBits) < totalEntries && colorTableBits < 8) {
    colorTableBits++;
  }
  const tableSize = 1 << colorTableBits;
  const palette = new Uint8Array(tableSize * 3);
  for (let i = 0; i < paletteRgb.length && i < palette.length; i++) {
    palette[i] = paletteRgb[i];
  }

  return {
    palette,
    indices,
    colorTableBits,
    hasTransparency,
    transparentIndex: hasTransparency ? numOpaque : 0,
  };
}

// ---------------------------------------------------------------------------
// GIF89a LZW Encoder
// ---------------------------------------------------------------------------

/**
 * Dynamic byte buffer writer for GIF binary generation.
 */
class ByteWriter {
  constructor(initialCapacity = 65536) {
    this.buf = new Uint8Array(initialCapacity);
    this.len = 0;
  }

  ensure(extra) {
    if (this.len + extra <= this.buf.length) return;
    let newSize = this.buf.length * 2;
    while (newSize < this.len + extra) newSize *= 2;
    const next = new Uint8Array(newSize);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  writeByte(b) {
    this.ensure(1);
    this.buf[this.len++] = b & 0xff;
  }

  writeUint16(v) {
    this.ensure(2);
    this.buf[this.len++] = v & 0xff;
    this.buf[this.len++] = (v >> 8) & 0xff;
  }

  writeBytes(arr) {
    this.ensure(arr.length);
    this.buf.set(arr, this.len);
    this.len += arr.length;
  }

  writeAscii(str) {
    this.ensure(str.length);
    for (let i = 0; i < str.length; i++) {
      this.buf[this.len++] = str.charCodeAt(i) & 0xff;
    }
  }

  toUint8Array() {
    return this.buf.slice(0, this.len);
  }
}

/**
 * LZW-compresses an array of palette indices and writes GIF sub-blocks.
 *
 * @param {Uint8Array} indices
 * @param {number} minCodeSize
 * @param {ByteWriter} writer
 */
function lzwEncode(indices, minCodeSize, writer) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;

  writer.writeByte(minCodeSize);

  const subBlock = new Uint8Array(255);
  let subLen = 0;
  let bitBuf = 0;
  let bitCount = 0;

  function flushSubBlock() {
    if (subLen > 0) {
      writer.writeByte(subLen);
      writer.writeBytes(subBlock.subarray(0, subLen));
      subLen = 0;
    }
  }

  function emitCode(code, bits) {
    bitBuf |= code << bitCount;
    bitCount += bits;
    while (bitCount >= 8) {
      subBlock[subLen++] = bitBuf & 0xff;
      bitBuf >>= 8;
      bitCount -= 8;
      if (subLen === 255) {
        flushSubBlock();
      }
    }
  }

  const HSIZE = 5003;
  const htab = new Int32Array(HSIZE);
  const codetab = new Int32Array(HSIZE);
  htab.fill(-1);

  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;

  emitCode(clearCode, codeSize);

  if (indices.length > 0) {
    let ent = indices[0];

    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const fcode = (ent << 8) | k;
      let h = ((k << 4) ^ ent) % HSIZE;
      if (h < 0) h += HSIZE;

      let found = false;
      if (htab[h] === fcode) {
        ent = codetab[h];
        found = true;
      } else if (htab[h] !== -1) {
        const disp = h === 0 ? 1 : HSIZE - h;
        while (true) {
          h -= disp;
          if (h < 0) h += HSIZE;
          if (htab[h] === fcode) {
            ent = codetab[h];
            found = true;
            break;
          }
          if (htab[h] === -1) break;
        }
      }

      if (!found) {
        emitCode(ent, codeSize);
        ent = k;

        if (nextCode < 4096) {
          htab[h] = fcode;
          codetab[h] = nextCode++;
          if (nextCode > (1 << codeSize) && codeSize < 12) {
            codeSize++;
          }
        } else {
          emitCode(clearCode, codeSize);
          htab.fill(-1);
          nextCode = eoiCode + 1;
          codeSize = minCodeSize + 1;
        }
      }
    }

    emitCode(ent, codeSize);
  }

  emitCode(eoiCode, codeSize);

  if (bitCount > 0) {
    subBlock[subLen++] = bitBuf & 0xff;
    if (subLen === 255) flushSubBlock();
  }
  flushSubBlock();
  writer.writeByte(0x00); // Block terminator
}

/**
 * Encodes an array of RGBA frames into a complete GIF89a Uint8Array.
 *
 * @param {{
 *   width: number,
 *   height: number,
 *   loopCount?: number,
 *   frames: Array<{ rgba: Uint8ClampedArray, delay: number }>,
 *   pinnedRgb?: [number, number, number] | null,
 *   onProgress?: (current: number, total: number) => void
 * }} options
 * @returns {Promise<Uint8Array>}
 */
export async function encodeGif({
  width,
  height,
  loopCount = 0,
  frames,
  pinnedRgb = null,
  maxColors = 256,
  onProgress = null,
}) {
  const writer = new ByteWriter(Math.max(65536, width * height * frames.length));

  // Header
  writer.writeAscii("GIF89a");

  // Logical Screen Descriptor (no global color table — each frame writes its own LCT)
  writer.writeUint16(width);
  writer.writeUint16(height);
  writer.writeByte(0x70); // Color resolution = 8 bits, no GCT
  writer.writeByte(0x00); // Background color index
  writer.writeByte(0x00); // Pixel aspect ratio

  // NETSCAPE2.0 Application Extension for looping (when animated)
  if (frames.length > 1) {
    writer.writeByte(0x21); // Extension Introducer
    writer.writeByte(0xff); // Application Extension
    writer.writeByte(0x0b); // Block size (11)
    writer.writeAscii("NETSCAPE2.0");
    writer.writeByte(0x03); // Sub-block size
    writer.writeByte(0x01); // Loop sub-block ID
    writer.writeUint16(loopCount); // 0 = infinite
    writer.writeByte(0x00); // Block terminator
  }

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const q = quantizeFrame(frame.rgba, pinnedRgb, maxColors);

    // Graphic Control Extension
    // Use disposal = 2 (restore to background/transparent) when frame has transparency
    // so full-frame composited transparent pixels never bleed from previous frames.
    const disposal = q.hasTransparency ? 2 : 1;
    const packedGce = (disposal << 2) | (q.hasTransparency ? 1 : 0);

    writer.writeByte(0x21);
    writer.writeByte(0xf9);
    writer.writeByte(0x04);
    writer.writeByte(packedGce);
    writer.writeUint16(frame.delay);
    writer.writeByte(q.transparentIndex);
    writer.writeByte(0x00);

    // Image Descriptor
    writer.writeByte(0x2c);
    writer.writeUint16(0); // left
    writer.writeUint16(0); // top
    writer.writeUint16(width);
    writer.writeUint16(height);
    // LCT flag (0x80) | (colorTableBits - 1)
    writer.writeByte(0x80 | (q.colorTableBits - 1));

    // Local Color Table
    writer.writeBytes(q.palette);

    // LZW Image Data
    const minCodeSize = Math.max(2, q.colorTableBits);
    lzwEncode(q.indices, minCodeSize, writer);

    if (onProgress) {
      onProgress(i + 1, frames.length);
    }

    // Yield periodically to keep browser UI responsive on long GIFs
    if (i % 3 === 2) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Trailer
  writer.writeByte(0x3b);

  return writer.toUint8Array();
}

/**
 * High-level helper: takes a GIF byte array, applies an inner border to every
 * frame while preserving animation timing & looping, and returns a new GIF byte array.
 *
 * @param {Uint8Array} gifBytes
 * @param {{
 *   borderPx: number,
 *   colorHex: string,
 *   onProgress?: (current: number, total: number) => void
 * }} options
 * @returns {Promise<{ bytes: Uint8Array, frameCount: number, width: number, height: number }>}
 */
export async function applyInnerBorderToGif(
  gifBytes,
  { borderPx, colorHex, onProgress = null }
) {
  const rgb = parseHexColor(colorHex);
  const decoded = decodeGif(gifBytes);

  for (const frame of decoded.frames) {
    drawInnerBorderRgba(frame.rgba, decoded.width, decoded.height, borderPx, rgb);
  }

  const outBytes = await encodeGif({
    width: decoded.width,
    height: decoded.height,
    loopCount: decoded.loopCount,
    frames: decoded.frames,
    pinnedRgb: rgb,
    onProgress,
  });

  return {
    bytes: outBytes,
    frameCount: decoded.frames.length,
    width: decoded.width,
    height: decoded.height,
  };
}
