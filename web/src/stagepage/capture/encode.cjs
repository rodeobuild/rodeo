// node encode.cjs <captured-folder> [out-folder]
// Turns the pictures capture.cjs took into the stage page's WebP files at 2x (no wider than 2352 px, the
// page's column at 2x), each under 250 KB, and prints their sizes so the page's width and height match.
// Needs cwebp (Homebrew: brew install webp). The out folder defaults to web/public/stage beside this folder.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const PICTURES = ["3d-hero", "plan", "load-check", "3d-look", "paperwork"];
const MAX_WIDTH = 2352;
const LIMIT = 250 * 1024;

const from = process.argv[2];
if (!from) throw new Error("usage: node encode.cjs <captured-folder> [out-folder]");
const to = process.argv[3] || path.join(__dirname, "../../../public/stage");
fs.mkdirSync(to, { recursive: true });

for (const name of PICTURES) {
  const src = path.join(from, `${name}.png`);
  if (!fs.existsSync(src)) {
    console.log(`skip ${name}: no ${src}`);
    continue;
  }
  const out = path.join(to, `${name}.webp`);
  // quality falls until the file is under the limit; a picture narrower than MAX_WIDTH is never stretched
  const wide = pngWidth(fs.readFileSync(src)) > MAX_WIDTH;
  const resize = wide ? ["-resize", String(MAX_WIDTH), "0"] : [];
  let done = false;
  for (const q of [82, 76, 70, 64, 58]) {
    execFileSync("cwebp", ["-quiet", "-q", String(q), "-m", "6", ...resize, src, "-o", out]);
    if (fs.statSync(out).size <= LIMIT) {
      done = true;
      break;
    }
  }
  const size = fs.statSync(out).size;
  // the picture's pixel size, read from the WebP header (RIFF, VP8/VP8L/VP8X)
  const head = fs.readFileSync(out);
  const { w, h } = webpSize(head);
  console.log(`${name}.webp ${w}x${h} ${(size / 1024).toFixed(0)} KB${done ? "" : " (over 250 KB)"}`);
}

/** The width of a PNG, from its IHDR chunk. */
function pngWidth(b) {
  return b.readUInt32BE(16);
}

function webpSize(b) {
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  if (kind === "VP8L") {
    const bits = b.readUInt32LE(21);
    return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  return { w: 0, h: 0 };
}
