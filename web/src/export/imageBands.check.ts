// Checks that the TIFF and BMP files written a band of rows at a time (imageBands.ts) are the same bytes as
// the whole-picture writers make, for every colour choice, band height and size, and that a band's colour
// change (recolor) is the same band by band. Run from web/:
//   node --import tsx src/export/imageBands.check.ts

import { encodeBmp, encodeTiff, recolor, type ImageColor, type Pixels } from "@rodeo.build/codecs";
import { bandedBmp, bandedTiff, bandRows } from "./imageBands.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** a seeded generator (mulberry32), so every run checks the same pictures */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rnd = prng(7);
function picture(width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(rnd() * 256);
  return { width, height, data };
}

/** rows y0 … y0+n of a picture, as a band (a copy, as getImageData gives) */
function band(px: Pixels, y0: number, n: number): Pixels {
  return { width: px.width, height: n, data: px.data.slice(y0 * px.width * 4, (y0 + n) * px.width * 4) };
}

function bytesOf(parts: BlobPart[]): Uint8Array {
  const chunks = parts.map((p) => p as Uint8Array);
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.from(a).every((v, i) => v === b[i]);

// the picture is recoloured the way the export does it, then written whole or in bands
const SIZES: [number, number][] = [
  [1, 1],
  [7, 5],
  [33, 17],
  [160, 130],
  [129, 300],
];
const COLORS: ImageColor[] = ["full", "gray", "bw"];
let tiffSame = 0;
let bmpSame = 0;
let tiffCases = 0;
let bmpCases = 0;
for (const [width, height] of SIZES) {
  const px = picture(width, height);
  for (const color of COLORS) {
    // the whole picture, recoloured as the export recolours a canvas
    const whole = { width, height, data: new Uint8ClampedArray(px.data) };
    recolor(whole.data, color);
    for (const rows of [1, 2, 5, height]) {
      for (const alpha of [false, true]) {
        const gray = color !== "full";
        if (gray && alpha) continue;
        const opts = { alpha: alpha && !gray, gray, dpi: 300 };
        // the bands are the picture's rows, each recoloured on its own, as the export does
        const source = (y0: number, n: number): Pixels => {
          const b = band(px, y0, n);
          recolor(b.data, color);
          return b;
        };
        const parts = bandedTiff(width, height, opts, source, rows);
        const want = encodeTiff(whole, opts);
        tiffCases++;
        if (same(bytesOf(parts), want)) tiffSame++;
        else console.log(`  tiff differs: ${width}x${height} ${color} rows ${rows} alpha ${opts.alpha}`);
      }
      const bmpParts = bandedBmp(width, height, 150, (y0, n) => {
        const b = band(px, y0, n);
        recolor(b.data, color);
        return b;
      }, rows);
      bmpCases++;
      if (same(bytesOf(bmpParts), encodeBmp(whole, 150))) bmpSame++;
      else console.log(`  bmp differs: ${width}x${height} ${color} rows ${rows}`);
    }
  }
}
check(tiffSame === tiffCases, `a TIFF written in bands is the same bytes as the whole picture's (${tiffSame} of ${tiffCases} cases)`);
check(bmpSame === bmpCases, `a BMP written in bands is the same bytes as the whole picture's (${bmpSame} of ${bmpCases} cases)`);

// a band's colour change is the whole picture's, row for row
{
  const px = picture(64, 40);
  const whole = { width: 64, height: 40, data: new Uint8ClampedArray(px.data) };
  recolor(whole.data, "bw");
  const banded = new Uint8ClampedArray(px.data);
  for (let y0 = 0; y0 < 40; y0 += 9) {
    const n = Math.min(9, 40 - y0);
    const b = banded.subarray(y0 * 64 * 4, (y0 + n) * 64 * 4);
    recolor(b, "bw");
  }
  check(same(banded, whole.data), "recolouring by bands gives the whole picture's colours");
}

check(bandRows(1000) === Math.floor((16 * 1024 * 1024) / 4000) && bandRows(10_000_000) === 1, "a band is about 16 MB of pixels, at least one row");

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
