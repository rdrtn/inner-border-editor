import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyInnerBorderToGif, decodeGif } from "../gif-codec.js";

const [, , inPath, outPath, borderPxStr, colorHex] = process.argv;
if (!inPath || !outPath || !borderPxStr || !colorHex) {
  console.error("Usage: node tests/run_codec.mjs <in.gif> <out.gif> <borderPx> <hexColor>");
  process.exit(1);
}

const input = new Uint8Array(fs.readFileSync(inPath));
const decoded = decodeGif(input);
const result = await applyInnerBorderToGif(input, {
  borderPx: Number(borderPxStr),
  colorHex,
});

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, result.bytes);

console.log(
  JSON.stringify({
    inFrames: decoded.frames.length,
    outFrames: result.frameCount,
    width: result.width,
    height: result.height,
    loopCount: decoded.loopCount,
    outBytes: result.bytes.length,
  })
);
