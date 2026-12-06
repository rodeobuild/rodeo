// Checks the PNG decoder (glbPng.ts) that reads a glTF texture's alpha. Run from web/:
//   npx tsx src/import/gltfPng.check.ts
// Built in code, with no files needed: the inflater is checked against Node's zlib on random data at four
// levels (stored, fast, default, best), and PNGs are written here (with zlib and the five row filters) in every
// colour type and bit depth a glTF texture comes in, with a palette and tRNS transparency; each must decode to
// the RGBA pixels the test computed. An interlaced PNG must be refused. The Khronos AlphaBlendModeTest image
// was also checked against Pillow, byte for byte, outside this file (see the ledger page).

import { deflateSync, inflateSync, crc32 } from "node:zlib";
import { decodePng, inflateZlib } from "./glbPng.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---- inflate against zlib ------------------------------------------------------------------------

{
  const next = rng(7);
  let bad = 0;
  let bytes = 0;
  for (let t = 0; t < 12; t++) {
    const n = 1 + Math.floor(next() * 150000);
    const data = Buffer.alloc(n);
    for (let i = 0; i < n; i++) data[i] = next() < 0.7 ? i % 37 : Math.floor(next() * 256);
    for (const level of [0, 1, 6, 9] as const) {
      const z = deflateSync(data, { level });
      bytes += n;
      if (Buffer.compare(Buffer.from(inflateZlib(new Uint8Array(z))), inflateSync(z)) !== 0) bad++;
    }
  }
  check(bad === 0, `the inflater reads 48 zlib streams (stored, fast, default, best; ${bytes} bytes) exactly as zlib does`);
}

// ---- PNGs written here ------------------------------------------------------------------------------

const be32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

function chunk(kind: string, body: number[]): number[] {
  const type = Buffer.from(kind, "latin1");
  const crc = crc32(Buffer.concat([type, Buffer.from(body)]));
  return [...be32(body.length), ...type, ...body, ...be32(crc)];
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** A PNG of `samples` (row-major, channels per pixel, each sample at `depth` bits), filtered by row with `filterOf(y)`. */
function writePng(width: number, height: number, colorType: number, depth: number, samples: number[], filterOf: (y: number) => number, extra: { palette?: number[]; trns?: number[]; interlace?: number } = {}): Uint8Array {
  const channels = CHANNELS[colorType];
  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, bitsPerPixel >> 3);
  // the unfiltered rows: samples packed at their depth (16-bit samples are two bytes, high first)
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) {
    const row = new Array<number>(stride).fill(0);
    for (let i = 0; i < width * channels; i++) {
      const v = samples[y * width * channels + i];
      if (depth === 16) {
        row[2 * i] = v >> 8;
        row[2 * i + 1] = v & 255;
      } else if (depth === 8) row[i] = v;
      else {
        const bit = i * depth;
        row[bit >> 3] |= v << (8 - depth - (bit & 7));
      }
    }
    rows.push(row);
  }
  const filtered: number[] = [];
  for (let y = 0; y < height; y++) {
    const f = filterOf(y);
    filtered.push(f);
    const row = rows[y];
    const prior = y > 0 ? rows[y - 1] : new Array<number>(stride).fill(0);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0;
      const b = prior[x];
      const c = x >= bpp ? prior[x - bpp] : 0;
      let p = 0;
      if (f === 1) p = a;
      else if (f === 2) p = b;
      else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) {
        const est = a + b - c;
        const pa = Math.abs(est - a);
        const pb = Math.abs(est - b);
        const pc = Math.abs(est - c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      filtered.push((row[x] - p) & 255);
    }
  }
  // the filter bytes are per row, so the filtered list above has them in order: row, then its stride bytes
  const body: number[] = [];
  for (let y = 0; y < height; y++) body.push(...filtered.slice(y * (stride + 1), (y + 1) * (stride + 1)));
  const z = deflateSync(Buffer.from(body), { level: 9 });
  const ihdr = [...be32(width), ...be32(height), depth, colorType, 0, 0, extra.interlace ?? 0];
  const out: number[] = [137, 80, 78, 71, 13, 10, 26, 10, ...chunk("IHDR", ihdr)];
  if (extra.palette) out.push(...chunk("PLTE", extra.palette));
  if (extra.trns) out.push(...chunk("tRNS", extra.trns));
  out.push(...chunk("IDAT", [...z]), ...chunk("IEND", []));
  return Uint8Array.from(out);
}

/** The RGBA the test expects for a sample at its depth (16-bit: its high byte; below 8: scaled to 0..255). */
function scaled(v: number, depth: number): number {
  if (depth === 16) return v >> 8;
  if (depth === 8) return v;
  return Math.round((v * 255) / ((1 << depth) - 1));
}

function expectRgba(width: number, height: number, colorType: number, depth: number, samples: number[], palette?: number[], trns?: number[]): Uint8Array {
  const channels = CHANNELS[colorType];
  const out = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const s = samples.slice(p * channels, p * channels + channels);
    const o = p * 4;
    if (colorType === 3) {
      out[o] = palette![s[0] * 3];
      out[o + 1] = palette![s[0] * 3 + 1];
      out[o + 2] = palette![s[0] * 3 + 2];
      out[o + 3] = trns && s[0] < trns.length ? trns[s[0]] : 255;
    } else if (colorType === 0) {
      const g = scaled(s[0], depth);
      out[o] = out[o + 1] = out[o + 2] = g;
      out[o + 3] = 255;
    } else if (colorType === 4) {
      out[o] = out[o + 1] = out[o + 2] = scaled(s[0], depth);
      out[o + 3] = scaled(s[1], depth);
    } else if (colorType === 2) {
      out[o] = scaled(s[0], depth);
      out[o + 1] = scaled(s[1], depth);
      out[o + 2] = scaled(s[2], depth);
      out[o + 3] = 255;
    } else {
      out[o] = scaled(s[0], depth);
      out[o + 1] = scaled(s[1], depth);
      out[o + 2] = scaled(s[2], depth);
      out[o + 3] = scaled(s[3], depth);
    }
  }
  return out;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

{
  // every colour type and depth a glTF texture can come in, with each filter type in turn
  const W = 13;
  const H = 9;
  const next = rng(42);
  const cases: { name: string; colorType: number; depth: number; extra?: { palette: number[]; trns?: number[] } }[] = [
    { name: "gray 1 bit", colorType: 0, depth: 1 },
    { name: "gray 2 bit", colorType: 0, depth: 2 },
    { name: "gray 4 bit", colorType: 0, depth: 4 },
    { name: "gray 8 bit", colorType: 0, depth: 8 },
    { name: "gray 16 bit", colorType: 0, depth: 16 },
    { name: "RGB 8 bit", colorType: 2, depth: 8 },
    { name: "RGB 16 bit", colorType: 2, depth: 16 },
    { name: "palette 4 bit with tRNS", colorType: 3, depth: 4, extra: { palette: [255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9], trns: [0, 128] } },
    { name: "palette 8 bit, no tRNS", colorType: 3, depth: 8, extra: { palette: [1, 2, 3, 4, 5, 6] } },
    { name: "gray+alpha 8 bit", colorType: 4, depth: 8 },
    { name: "gray+alpha 16 bit", colorType: 4, depth: 16 },
    { name: "RGBA 8 bit", colorType: 6, depth: 8 },
    { name: "RGBA 16 bit", colorType: 6, depth: 16 },
  ];
  for (const c of cases) {
    const channels = CHANNELS[c.colorType];
    const max = c.colorType === 3 ? (c.extra!.palette.length / 3) : 1 << c.depth;
    const samples = Array.from({ length: W * H * channels }, () => Math.floor(next() * max));
    const filterOf = (y: number): number => y % 5;
    const png = writePng(W, H, c.colorType, c.depth, samples, filterOf, c.extra);
    const img = decodePng(png);
    const want = expectRgba(W, H, c.colorType, c.depth, samples, c.extra?.palette, c.extra?.trns);
    check(img.width === W && img.height === H && same(img.rgba, want), `${c.name}: ${W} x ${H}, filters 0 to 4 by row, decodes to the expected RGBA`);
  }
  const alpha = decodePng(writePng(4, 1, 6, 8, [0, 0, 0, 0, 1, 2, 3, 128, 5, 5, 5, 255, 9, 9, 9, 0], () => 0));
  check(alpha.hasAlpha && alpha.rgba[3] === 0 && alpha.rgba[7] === 128 && alpha.rgba[15] === 0, "an RGBA PNG reports its alpha channel (hasAlpha, and its 0, 128 and 0 values)");
  const keyed = decodePng(writePng(2, 1, 2, 8, [10, 20, 30, 40, 50, 60], () => 0, { trns: [0, 10, 0, 20, 0, 30] }));
  check(keyed.hasAlpha && keyed.rgba[3] === 0 && keyed.rgba[7] === 255, "an RGB PNG with a tRNS key makes its matching pixel see-through");
}

{
  const interlaced = writePng(4, 4, 6, 8, new Array(64).fill(1), () => 0, { interlace: 1 });
  let message = "";
  try {
    decodePng(interlaced);
  } catch (e) {
    message = e instanceof Error ? e.message : String(e);
  }
  check(message.includes("interlaced"), `an interlaced (Adam7) PNG is refused with a message: "${message}"`);
  let bad = "";
  try {
    decodePng(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]));
  } catch (e) {
    bad = e instanceof Error ? e.message : String(e);
  }
  check(bad.length > 0, "a file cut off after its signature is refused, not read");
}

console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exit(1);
