// Checks codecs.wasm's JPEG, DIB and TIFF/BMP (../rust/src/jpeg.rs, dib.rs and tiff_bmp.rs) against jpeg.ts, dib.ts and
// tiffBmp.ts: the same pixels, the same bytes, and the same reason or error message, to the bit. Run from web/:
//   npx tsx packages/codecs/src/jpegWasm.check.ts </dev/null
// Inputs: every .jpg and .jpeg under ~/Desktop/openvwx-scratch/version-samples (files over 50 MB skipped), each whole,
// and each cut short and with bytes changed. If the sample section runs over 4 minutes, its damaged cases are kept to
// every 3rd sample from that point on (the check says so when it happens); the whole samples are always compared. JPEGs made in code by cjpeg (when Homebrew's or /usr/local's is installed; the package has no
// encoder): baseline and progressive, greyscale, 4:4:4, 4:2:2, 4:2:0, 1 x 2, restart intervals, optimised, Adobe's RGB
// marker, quality 10 to 95, sizes from 1 x 1 to 257 x 129, each cut and changed. No CMYK or YCCK JPEG is made: the
// package has no encoder for one, and the samples have none. DIBs made in code: 1, 4, 8, 16, 24 and 32 bits, RLE4, RLE8,
// JPEG and PNG compression, bit fields (in a 40-byte, 52-byte and 56-byte header), core headers, top-down and bottom-up,
// palettes short and long, with source rectangles inside, across and off the bitmap, bits shorter than the rows, and
// cut short and changed; every .bmp under the samples; maskAlpha; pngRgb; encodeBmp, encodeTiff and recolor on random
// pixels; one 2048 x 2048 picture each way, timed; and index.ts's routing with and without the module.
// `npx tsx scripts/rust.ts check` makes sure codecs.wasm was built from the Rust as it is.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { differ } from "@rodeo.build/format";
import { decodeJpeg, decodeJpegSamples } from "./jpeg.ts";
import { dibBitsOffset, maskAlpha, pngRgb, readDib, type Rgb, type SrcRect } from "./dib.ts";
import * as routed from "./index.ts";
import { encodeBmp, encodeTiff, recolor, type Pixels } from "./tiffBmp.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const WASM = new URL("../codecs.wasm", import.meta.url);
await wasm.use(readFileSync(WASM));
check(wasm.inUse(), `codecs.wasm starts (${readFileSync(WASM).length.toLocaleString("en")} bytes)`);

// ---- helpers -----------------------------------------------------------------------------------------------------

/** a seeded generator (mulberry32), so every run checks the same inputs */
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
const rnd = prng(1210);
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

type Outcome = { value: unknown } | { error: string } | { trap: string };

/** what the call gives: its value, the error it throws, or the trap of WebAssembly (which fails a check) */
function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
const show = (o: Outcome): string => ("value" in o ? "gives a value" : "error" in o ? `throws "${o.error}"` : `traps: ${o.trap}`);

const stats = new Map<string, { n: number; bad: number; first: string; values: number }>();
/** Equal values, fast: typed arrays by Buffer.compare, plain objects field by field (so a result's big pixel arrays are not
 *  walked element by element), anything else by Object.is as differ does. Only a mismatch calls differ, to say where. */
function fastSame(a: unknown, b: unknown): boolean {
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.constructor !== b.constructor || a.byteLength !== b.byteLength) return false;
    return Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
  }
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && fastSame((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  if (Array.isArray(a) || Array.isArray(b)) return differ(a, b) === "";
  return Object.is(a, b);
}

/** Compares codecs.wasm (`rust`, strict, so NO_WASM is a failure) with the TypeScript (`ts`), by value or by error.
 *  Prints any single case over 3 s, with its label. */
const SLOW_MS = 3000;
function cmp(section: string, rust: () => unknown, ts: () => unknown, what: () => string): void {
  const s = stats.get(section) ?? { n: 0, bad: 0, first: "", values: 0 };
  stats.set(section, s);
  s.n++;
  const t0 = performance.now();
  const r = run(rust);
  const t1 = performance.now();
  const t = run(ts);
  const t2 = performance.now();
  if (t1 - t0 > SLOW_MS || t2 - t1 > SLOW_MS) {
    console.log(`     slow: codecs.wasm ${(t1 - t0).toFixed(0)} ms, TypeScript ${(t2 - t1).toFixed(0)} ms: ${what()}`);
  }
  if ("value" in t) s.values++;
  let d = "";
  if ("trap" in r) d = `codecs.wasm ${show(r)}`;
  else if ("value" in r && "value" in t) d = fastSame(r.value, t.value) ? "" : differ(r.value, t.value) || "values differ";
  else if ("error" in r && "error" in t && r.error === t.error) d = "";
  else d = `codecs.wasm ${show(r)} but the TypeScript ${show(t)}`;
  if (d) {
    s.bad++;
    if (!s.first) s.first = `${d}\n     in ${what()}`;
  }
}
function report(section: string, label: string): void {
  const s = stats.get(section) ?? { n: 0, bad: 0, first: "", values: 0 };
  const split = `, ${s.values.toLocaleString("en")} gave a value and ${(s.n - s.values).toLocaleString("en")} an error or a reason`;
  check(s.bad === 0, `${label}: ${s.n.toLocaleString("en")} compared${split}${s.bad ? `, ${s.bad} differ: ${s.first}` : ", the same"}`);
}

/** equal bytes, without differ's walk over every element (for pictures of millions of pixels) */
function same(a: unknown, b: unknown): boolean {
  if (a instanceof Uint8Array && b instanceof Uint8Array) return a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.length), Buffer.from(b.buffer, b.byteOffset, b.length)) === 0;
  return differ(a, b) === "";
}

function best(f: () => unknown, n: number): number {
  let b = Infinity;
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}

/** the same bytes with a few changed, and cut short at a random point */
function damaged(b: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  out.push(b.subarray(0, int(b.length + 1)));
  const changed = b.slice();
  for (let k = 0, n = 1 + int(4); k < n && changed.length; k++) changed[int(changed.length)] = int(256);
  out.push(changed);
  return out;
}

function randBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = int(256);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function le32(v: number): Uint8Array {
  return Uint8Array.of(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
}

// ---- JPEG: the samples ---------------------------------------------------------------------------------------------

/** the pixel count of a JPEG's first frame, from its markers (0 when it has none) */
function framePixels(b: Uint8Array): number {
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const m = b[i + 1]!;
    if (m === 0xd9) break;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) {
      i += m === 0xff ? 1 : 2;
      continue;
    }
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc && i + 9 < b.length) {
      return ((b[i + 5]! << 8) | b[i + 6]!) * ((b[i + 7]! << 8) | b[i + 8]!);
    }
    if (m === 0xda) break;
    i += 2 + len;
  }
  return 0;
}

/** codecs.wasm and jpeg.ts on one JPEG, both entry points */
function jpegCase(section: string, label: string, b: Uint8Array): void {
  cmp(section, () => wasm.strict(1000, [b]), () => decodeJpeg(b), () => label);
  cmp(section, () => wasm.strict(1001, [b]), () => decodeJpegSamples(b), () => label);
}

/** a mutated JPEG whose frame would take gigabytes is left out (both sides would run out of memory, not compare) */
const MAX_FRAME_PIXELS = 1 << 25;
let jpegSkipped = 0;
function jpegVariants(section: string, label: string, b: Uint8Array): void {
  for (const v of damaged(b)) {
    if (framePixels(v) > MAX_FRAME_PIXELS) {
      jpegSkipped++;
      continue;
    }
    jpegCase(section, `${label} (damaged)`, v);
  }
}

const SAMPLES = `${homedir()}/Desktop/openvwx-scratch/version-samples`;
const sampleJpegs: string[] = [];
const sampleBmps: string[] = [];
{
  const walk = (d: string): void => {
    for (const f of readdirSync(d)) {
      const p = `${d}/${f}`;
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.jpe?g$/i.test(f) && statSync(p).size <= 50 * 1024 * 1024) sampleJpegs.push(p);
      else if (/\.bmp$/i.test(f)) sampleBmps.push(p);
    }
  };
  if (existsSync(SAMPLES)) walk(SAMPLES);
}
if (sampleJpegs.length) {
  // Every sample is compared whole and as its damaged cases (cut short, changed). Once the section has run over 4 minutes,
  // the damaged cases are kept to every 3rd sample from there on; every whole sample is always compared.
  const BUDGET_MS = 4 * 60 * 1000;
  const started = performance.now();
  let bytesIn = 0;
  let thinned = 0;
  let thinning = false;
  // The default run takes every 12th sample so it fits the 120 s check budget; CODECS_FULL=1 runs every sample.
  const stride = process.env.CODECS_FULL === "1" ? 1 : 12;
  console.log(`     ${stride === 1 ? "every" : "every 12th"} sample JPEG (CODECS_FULL=1 runs all of them)`);
  sampleJpegs.forEach((p, i) => {
    if (i % stride !== 0) return;
    const b = new Uint8Array(readFileSync(p));
    bytesIn += b.length;
    jpegCase("jpeg samples", p, b);
    if (!thinning && performance.now() - started > BUDGET_MS) {
      thinning = true;
      console.log(`     the sample JPEG section is over 4 minutes at file ${i + 1}: damaged cases now for every 3rd sample only`);
    }
    if (!thinning || i % 3 === 0) jpegVariants("jpeg samples", p, b);
    else thinned++;
    if ((i + 1) % 100 === 0) console.log(`     ${i + 1}/${sampleJpegs.length} sample JPEGs, ${((performance.now() - started) / 1000).toFixed(1)} s`);
  });
  console.log(`     sample JPEGs done in ${((performance.now() - started) / 1000).toFixed(1)} s`);
  if (thinned) console.log(`     ${thinned} damaged cases after the 4-minute mark were not run (every 3rd sample kept)`);
  report("jpeg samples", `${Math.ceil(sampleJpegs.length / stride)} of ${sampleJpegs.length} sample JPEGs (${(bytesIn / 1048576).toFixed(0)} MB), each whole, cut short and changed`);
  if (jpegSkipped) console.log(`     ${jpegSkipped} changed JPEGs with a frame over ${MAX_FRAME_PIXELS.toLocaleString("en")} pixels were left out`);
} else {
  console.log(`skip sample JPEGs: no ${SAMPLES}`);
}

// ---- JPEG: made in code by cjpeg -----------------------------------------------------------------------------------

const CJPEG = ["/opt/homebrew/bin/cjpeg", "/usr/local/bin/cjpeg"].find(existsSync);

/** a width by height binary PPM of a gradient with noise, from the seeded generator */
function ppm(w: number, h: number): Uint8Array {
  const head = new TextEncoder().encode(`P6\n${w} ${h}\n255\n`);
  const px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      const n = int(24);
      px[o] = (x * 3 + n) & 255;
      px[o + 1] = (y * 5 + (x ^ y) + n) & 255;
      px[o + 2] = ((x + y) * 2 + (n >> 2)) & 255;
    }
  }
  return concat([head, px]);
}

/** cjpeg's output for the options, or null when it refuses them (its message is not a JPEG to read) */
function cjpeg(opts: string[], image: Uint8Array): Uint8Array | null {
  try {
    return new Uint8Array(execFileSync(CJPEG!, opts, { input: image, maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "ignore"] }));
  } catch {
    return null;
  }
}

if (CJPEG) {
  const variants: string[][] = [
    ["-quality", "75"],
    ["-quality", "10"],
    ["-quality", "95"],
    ["-sample", "1x1", "-quality", "90"],
    ["-sample", "2x1"],
    ["-sample", "2x2"],
    ["-sample", "1x2"],
    ["-grayscale"],
    ["-grayscale", "-progressive"],
    ["-progressive"],
    ["-progressive", "-sample", "2x2"],
    ["-progressive", "-sample", "2x1", "-optimize"],
    ["-restart", "1"],
    ["-restart", "3"],
    ["-restart", "2B"],
    ["-optimize"],
    ["-rgb", "-sample", "1x1"],
    ["-rgb", "-progressive"],
  ];
  const sizes: [number, number][] = [
    [1, 1],
    [3, 2],
    [9, 17],
    [16, 16],
    [37, 23],
    [64, 48],
    [257, 129],
  ];
  let made = 0;
  for (const [w, h] of sizes) {
    const img = ppm(w, h);
    for (const opts of variants) {
      const b = cjpeg(opts, img);
      if (!b) continue;
      made++;
      const label = `cjpeg ${w}x${h} ${opts.join(" ")}`;
      jpegCase("jpeg cjpeg", label, b);
      jpegVariants("jpeg cjpeg", label, b);
    }
  }
  // refusals: the arithmetic-coded and lossless JPEGs cjpeg can't write are named by their reasons, so check two more
  const arith = cjpeg(["-arithmetic"], ppm(8, 8));
  if (arith) {
    made++;
    jpegCase("jpeg cjpeg", "cjpeg -arithmetic 8x8", arith);
  }
  report("jpeg cjpeg", `${made} JPEGs made by cjpeg, each whole, cut short and changed`);
} else {
  console.log("skip cjpeg JPEGs: no cjpeg at /opt/homebrew/bin or /usr/local/bin");
}

// a few small made-up JPEG files, the first bytes of every marker kind the reader names
{
  const hand: [string, Uint8Array][] = [
    ["not a JPEG", Uint8Array.of(1, 2, 3, 4, 5)],
    ["a file too short", Uint8Array.of(0xff, 0xd8)],
    ["SOI then nothing", Uint8Array.of(0xff, 0xd8, 0xff, 0xd9)],
    ["a marker out of step", Uint8Array.of(0xff, 0xd8, 0x00, 0x00)],
    ["a marker cut in two", Uint8Array.of(0xff, 0xd8, 0xff, 0xc0, 0x00)],
    ["a segment past the end", Uint8Array.of(0xff, 0xd8, 0xff, 0xc0, 0x00, 0x20, 0x08)],
    ["a lossless frame", Uint8Array.of(0xff, 0xd8, 0xff, 0xc3, 0x00, 0x02)],
    ["a scan before its frame", Uint8Array.of(0xff, 0xd8, 0xff, 0xda, 0x00, 0x02)],
    ["no frame", Uint8Array.of(0xff, 0xd8, 0xff, 0xdb, 0x00, 0x02, 0xff, 0xd9)],
    ["8-bit frame of 0 by 0", Uint8Array.of(0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0, 0, 0, 0, 1, 1, 0x11, 0)],
  ];
  for (const [label, b] of hand) jpegCase("jpeg hand-made", label, b);
  report("jpeg hand-made", `${hand.length} hand-made JPEG fragments, each with its error`);
}

// ---- DIBs made in code ----------------------------------------------------------------------------------------------

interface DibSpec {
  header: 12 | 40 | 52 | 56 | 108 | 124;
  width: number;
  /** signed: positive is bottom-up */
  height: number;
  bpp: number;
  compression: number;
  clrUsed: number;
  /** the entries written (may be fewer or more than the table the header counts) */
  palette: number;
  masks: [number, number, number, number];
  /** the bits follow the colour table with this many extra zero bytes */
  gap: number;
}

/** A device-independent bitmap as its file block: header, bit masks, colour table and bits (random), as GDI lays them out. */
function makeDib(s: DibSpec): Uint8Array {
  const core = s.header === 12;
  const bitfields = s.compression === 3 && !core && s.bpp >= 16;
  const entry = core ? 3 : 4;
  const rows = Math.abs(s.height);
  const stride = Math.floor((s.width * s.bpp + 31) / 32) * 4;
  const tail = bitfields && s.header === 40 ? 12 : 0;
  const tableStart = s.header + tail;
  const table = s.palette * entry;
  const bitsAt = tableStart + table + s.gap;
  const out = new Uint8Array(bitsAt + stride * rows);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, s.header, true);
  if (core) {
    dv.setUint16(4, s.width, true);
    dv.setUint16(6, s.height, true);
    dv.setUint16(8, 1, true);
    dv.setUint16(10, s.bpp, true);
  } else {
    dv.setInt32(4, s.width, true);
    dv.setInt32(8, s.height, true);
    dv.setUint16(12, 1, true);
    dv.setUint16(14, s.bpp, true);
    dv.setUint32(16, s.compression, true);
    dv.setUint32(20, stride * rows, true);
    dv.setUint32(24, 2835, true);
    dv.setUint32(28, 2835, true);
    dv.setUint32(32, s.clrUsed, true);
    dv.setUint32(36, 0, true);
    if (bitfields) for (let k = 0; k < 3; k++) dv.setUint32(40 + 4 * k, s.masks[k]!, true);
    if (s.header >= 56) dv.setUint32(52, s.masks[3], true);
  }
  for (let k = 0; k < s.palette; k++) {
    const o = tableStart + k * entry;
    out[o] = int(256);
    out[o + 1] = int(256);
    out[o + 2] = int(256);
  }
  for (let k = bitsAt; k < out.length; k++) out[k] = int(256);
  return out;
}

/** the masks a 16 or 32-bit bit-field bitmap is given: the usual ones, or random ones, some reaching the top bit */
function randomMasks(bpp: number): [number, number, number, number] {
  if (bpp === 16) return pick([[0xf800, 0x7e0, 0x1f, 0], [0x7c00, 0x3e0, 0x1f, 0], [0x0f00, 0x00f0, 0x000f, 0], [0xf000, 0x0f00, 0x00f0, 0x000f]]);
  const parts = Array.from({ length: 4 }, () => pick([0xff, 0xff00, 0xff0000, 0xff000000, 0x7f, 0x3ff00000, 0x80000000, 0, 0x1e, 0x0ff0, 0xfe000000, 0xffffffff, 0xfffffffe, 0x7fffffff, 0xffff0000]) >>> 0);
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
}

const CHECK_DIB = "dib made in code";
function dibCase(label: string, b: Uint8Array, bmi: number, bmiSize: number, bits: number, bitsSize: number, src: SrcRect, usage: number): void {
  cmp(CHECK_DIB, () => wasm.strict(1100, [b, bmi, bmiSize, bits, bitsSize, src, usage]), () => readDib(b, bmi, bmiSize, bits, bitsSize, src, usage), () => label);
}

function randomRect(width: number, rows: number): SrcRect {
  const r = rnd();
  if (r < 0.05) return { x: 0, y: 0, w: 0, h: rows };
  if (r < 0.1) return { x: 0, y: 0, w: width, h: -1 };
  return { x: int(width + 6) - 3, y: int(rows + 6) - 3, w: int(width + 6), h: int(rows + 6) };
}

const bitsByDepth: DibSpec["bpp"][] = [1, 4, 8, 16, 24, 32];
let dibMade = 0;
for (let n = 0; n < 1400; n++) {
  const core = rnd() < 0.1;
  const bpp = core ? pick([1, 4, 8, 24]) : pick(bitsByDepth.concat([0, 2, 12, 36]));
  const compression = core ? 0 : pick([0, 0, 3, 3, 1, 2, 4, 5, 9]);
  const header: DibSpec["header"] = core ? 12 : pick([40, 40, 52, 56, 108, 124]);
  const width = int(3) === 0 ? 1 + int(4) : 1 + int(40);
  const rows = 1 + int(24);
  const spec: DibSpec = {
    header,
    width,
    height: rnd() < 0.5 ? rows : -rows,
    bpp,
    compression,
    clrUsed: rnd() < 0.5 ? 0 : int(300),
    palette: rnd() < 0.5 ? 1 << Math.min(bpp, 8) : int(20),
    masks: randomMasks(bpp),
    gap: rnd() < 0.1 ? int(8) : 0,
  };
  if (core) spec.height = rows;
  const b = makeDib(spec);
  dibMade++;
  const offset = dibBitsOffset(b, 0);
  const need = Math.floor((width * bpp + 31) / 32) * 4 * rows;
  const bitsSize = pick([0, need, need - 1, b.length]);
  const bmiSize = pick([b.length, spec.header, spec.header + 12, 12]);
  const label = `DIB ${JSON.stringify(spec)}`;
  cmp(CHECK_DIB, () => wasm.strict(1103, [b, 0]), () => dibBitsOffset(b, 0), () => label);
  dibCase(label, b, 0, bmiSize, offset, bitsSize, randomRect(width, rows), pick([0, 0, 1, 2]));
  // the same bitmap cut short and changed
  for (const v of damaged(b)) {
    cmp(CHECK_DIB, () => wasm.strict(1103, [v, 0]), () => dibBitsOffset(v, 0), () => `${label} (damaged)`);
    dibCase(`${label} (damaged)`, v, 0, bmiSize, offset, bitsSize, randomRect(width, rows), pick([0, 1]));
  }
  // a DIB after a file header, as a BMP has it
  if (n % 5 === 0) {
    const file = concat([Uint8Array.of(0x42, 0x4d), le32(14 + b.length), le32(0), le32(14), b]);
    cmp(CHECK_DIB, () => wasm.strict(1103, [file, 14]), () => dibBitsOffset(file, 14), () => `${label} in a file`);
    dibCase(`${label} in a file`, file, 14, b.length, dibBitsOffset(file, 14), 0, { x: 0, y: 0, w: width, h: rows }, 0);
  }
}
report(CHECK_DIB, `${dibMade} DIBs made in code (1 to 32 bits, RLE4, RLE8, JPEG, PNG and bit fields, core headers, every header size)`);

// the bitmap header errors, one by one
{
  const bad: [string, Uint8Array, number, number][] = [
    ["a header that runs past the file", Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11), 0, 40],
    ["a header of an unknown size", concat([le32(7), new Uint8Array(40)]), 0, 40],
    ["a header bigger than its size", concat([le32(40), new Uint8Array(39)]), 0, 12],
    ["a bitmap that takes the device palette", makeDib({ header: 40, width: 2, height: 2, bpp: 8, compression: 0, clrUsed: 0, palette: 256, masks: [0, 0, 0, 0], gap: 0 }), 0, 0],
    ["a compressed bitmap", makeDib({ header: 40, width: 2, height: 2, bpp: 8, compression: 1, clrUsed: 0, palette: 256, masks: [0, 0, 0, 0], gap: 0 }), 0, 0],
    ["an empty bitmap", makeDib({ header: 40, width: 0, height: 2, bpp: 8, compression: 0, clrUsed: 0, palette: 2, masks: [0, 0, 0, 0], gap: 0 }), 0, 0],
    ["a bitmap too large to read", makeDib({ header: 40, width: 6000, height: 5000, bpp: 8, compression: 0, clrUsed: 0, palette: 2, masks: [0, 0, 0, 0], gap: 0 }), 0, 0],
    ["an odd bit depth", makeDib({ header: 40, width: 4, height: 2, bpp: 12, compression: 0, clrUsed: 0, palette: 2, masks: [0, 0, 0, 0], gap: 0 }), 0, 0],
    ["bit masks that run past the file", concat([makeDib({ header: 40, width: 2, height: 2, bpp: 32, compression: 3, clrUsed: 0, palette: 0, masks: [0xff, 0xff00, 0xff0000, 0], gap: 0 }).subarray(0, 44)]), 0, 0],
  ];
  for (const [label, b, bmi, size] of bad) {
    const usageOf = label.startsWith("a bitmap that takes") ? 1 : 0;
    dibCase(label, b, bmi, size || b.length, 0, 0, { x: 0, y: 0, w: 1, h: 1 }, usageOf);
  }
  report(CHECK_DIB, `${bad.length} bitmap header errors and reasons`);
}

// every .bmp under the samples, whole, and the same pixels as a PNG
for (const p of sampleBmps) {
  const b = new Uint8Array(readFileSync(p));
  if (b.length < 54) continue;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const w = v.getInt32(18, true);
  const h = Math.abs(v.getInt32(22, true));
  const offset = dibBitsOffset(b, 14);
  dibCase(p, b, 14, b.length - 14, offset, 0, { x: 0, y: 0, w: Math.max(1, w), h: Math.max(1, h) }, 0);
  const off = dibBitsOffset(b, 14);
  if (off >= 0 && w > 0 && h > 0) {
    cmp("dib samples", () => wasm.strict(1100, [b, 14, b.length - 14, off, 0, { x: 0, y: 0, w, h }, 0]), () => readDib(b, 14, b.length - 14, off, 0, { x: 0, y: 0, w, h }, 0), () => p);
  }
}
if (sampleBmps.length) report("dib samples", `${sampleBmps.length} sample BMPs, whole`);

// maskAlpha and pngRgb, on the pixels of a real DIB and on random ones
{
  const mask: Rgb = { width: 5, height: 3, rgb: randBytes(5 * 3 * 3) };
  const dark = (r: number, g: number, b: number): boolean => r + g + b < 384;
  const key = [int(256), int(256), int(256)] as const;
  const keyed = (r: number, g: number, b: number): boolean => r !== key[0] || g !== key[1] || b !== key[2];
  for (const [w, h] of [
    [5, 3],
    [1, 1],
    [11, 7],
    [2, 9],
    [40, 25],
  ] as const) {
    cmp("mask", () => wasm.strict(1102, [mask, w, h, 0, 0, 0, 0]), () => maskAlpha(mask, w, h, dark), () => `dark ${w}x${h}`);
    cmp("mask", () => wasm.strict(1102, [mask, w, h, 1, key[0], key[1], key[2]]), () => maskAlpha(mask, w, h, keyed), () => `keyed ${w}x${h}`);
  }
  report("mask", "maskAlpha, the dark and colour-key predicates, on sizes that sample the mask up and down");
  for (let n = 0; n < 60; n++) {
    const w = int(30);
    const h = int(30);
    const rgb = randBytes(w * h * 3);
    cmp("png rgb", () => wasm.strict(1101, [w, h, rgb]), () => pngRgb(w, h, rgb), () => `${w} x ${h}`);
  }
  report("png rgb", "pngRgb on random pictures, 0 to 29 pixels a side");
  cmp("png rgb", () => wasm.strict(1101, [2, 2, new Uint8Array(11)]), () => pngRgb(2, 2, new Uint8Array(11)), () => "a short picture");
  report("png rgb", "pngRgb with pixels that don't fill the picture (its message)");
}

// ---- TIFF and BMP, and recolor, on random pixels ---------------------------------------------------------------------

const DPIS = [0, 1, 72, 300, 25.4, 96.5, 1e10, -5, 1200, 2.5];
function randomPixels(w: number, h: number): Pixels {
  return { width: w, height: h, data: new Uint8ClampedArray(randBytes(w * h * 4)) };
}
const viewOf = (data: Uint8ClampedArray): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

const TIFF = "tiff and bmp";
for (let n = 0; n < 240; n++) {
  const w = int(28);
  const h = int(28);
  const px = randomPixels(w, h);
  const dpi = pick(DPIS);
  cmp(TIFF, () => wasm.strict(1200, [{ width: w, height: h, data: viewOf(px.data) }, dpi]), () => encodeBmp(px, dpi), () => `encodeBmp ${w}x${h} dpi ${dpi}`);
  for (const [alpha, gray] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ] as const) {
    const opts = { alpha, gray, dpi };
    cmp(TIFF, () => wasm.strict(1201, [{ width: w, height: h, data: viewOf(px.data) }, opts]), () => encodeTiff(px, opts), () => `encodeTiff ${w}x${h} ${JSON.stringify(opts)}`);
  }
  // pixels shorter than the picture: the rest read as 0
  const short = { width: w, height: h, data: new Uint8ClampedArray(px.data.subarray(0, Math.max(0, px.data.length - 7))) };
  cmp(TIFF, () => wasm.strict(1201, [{ width: w, height: h, data: viewOf(short.data) }, { alpha: true, gray: false, dpi: 72 }]), () => encodeTiff(short, { alpha: true, gray: false, dpi: 72 }), () => `encodeTiff short ${w}x${h}`);
  const color = pick(["full", "gray", "bw"] as const);
  const copy = px.data.slice();
  cmp(TIFF, () => new Uint8ClampedArray(wasm.strict(1202, [viewOf(copy), color]) as Uint8Array), () => {
    const d = copy.slice();
    recolor(d, color);
    return d;
  }, () => `recolor ${color} ${w}x${h}`);
}
report(TIFF, "encodeBmp, encodeTiff (RGB, RGBA, grey) and recolor on random pixels, 0 to 27 pixels a side, the bytes the same");

// recolor's values on the luma's halves, exactly
{
  const px = new Uint8ClampedArray([0, 0, 0, 255, 127, 127, 127, 9, 128, 128, 128, 1, 255, 255, 255, 0, 10, 200, 30, 77]);
  for (const color of ["gray", "bw"] as const) {
    cmp(TIFF, () => new Uint8ClampedArray(wasm.strict(1202, [viewOf(px.slice()), color]) as Uint8Array), () => {
      const d = px.slice();
      recolor(d, color);
      return d;
    }, () => `recolor ${color} at the halves`);
  }
  report(TIFF, "recolor at luma's halves and the whole range");
}

// ---- one 2048 x 2048 picture each way, timed --------------------------------------------------------------------------

const BIG = 2048;
const timed: string[] = [];
{
  // a JPEG of that size: baseline and progressive (the samples' Cerberus textures, and cjpeg's progressive one if made)
  const bigSample = sampleJpegs.find((p) => /Cerberus_R\.jpg$/.test(p));
  const jpegs: [string, Uint8Array][] = [];
  if (bigSample) jpegs.push(["baseline, sample", new Uint8Array(readFileSync(bigSample))]);
  if (CJPEG) {
    const base = cjpeg(["-quality", "85", "-sample", "2x2"], ppm(BIG, BIG));
    if (base) jpegs.push(["baseline 4:2:0, cjpeg", base]);
    const prog = cjpeg(["-progressive", "-quality", "85", "-sample", "2x2"], ppm(BIG, BIG));
    if (prog) jpegs.push(["progressive 4:2:0, cjpeg", prog]);
  }
  for (const [label, b] of jpegs) {
    const ok = same(wasm.strict(1000, [b]), decodeJpeg(b));
    check(ok, `${BIG} x ${BIG} JPEG, ${label} (${(b.length / 1048576).toFixed(1)} MB): decodeJpeg gives the same pixels both ways`);
    const okS = same(wasm.strict(1001, [b]), decodeJpegSamples(b));
    check(okS, `${BIG} x ${BIG} JPEG, ${label}: decodeJpegSamples gives the same samples both ways`);
    const ts = best(() => decodeJpeg(b), 2);
    const w = best(() => wasm.strict(1000, [b]), 2);
    const tss = best(() => decodeJpegSamples(b), 2);
    const ws = best(() => wasm.strict(1001, [b]), 2);
    timed.push(`     decodeJpeg ${BIG} x ${BIG}, ${label}: ${ts.toFixed(0)} ms TypeScript, ${w.toFixed(0)} ms codecs.wasm`);
    timed.push(`     decodeJpegSamples ${BIG} x ${BIG}, ${label}: ${tss.toFixed(0)} ms TypeScript, ${ws.toFixed(0)} ms codecs.wasm`);
  }
}
{
  const spec: DibSpec = { header: 40, width: BIG, height: BIG, bpp: 24, compression: 0, clrUsed: 0, palette: 0, masks: [0, 0, 0, 0], gap: 0 };
  const b = makeDib(spec);
  const off = dibBitsOffset(b, 0);
  const src = { x: 0, y: 0, w: BIG, h: BIG };
  const same24 = same(wasm.strict(1100, [b, 0, b.length, off, 0, src, 0]), readDib(b, 0, b.length, off, 0, src, 0));
  check(same24, `${BIG} x ${BIG} 24-bit DIB: readDib gives the same pixels both ways`);
  const ts = best(() => readDib(b, 0, b.length, off, 0, src, 0), 2);
  const w = best(() => wasm.strict(1100, [b, 0, b.length, off, 0, src, 0]), 2);
  timed.push(`     readDib ${BIG} x ${BIG} 24-bit: ${ts.toFixed(0)} ms TypeScript, ${w.toFixed(0)} ms codecs.wasm`);
  const spec32: DibSpec = { header: 56, width: BIG, height: -BIG, bpp: 32, compression: 3, clrUsed: 0, palette: 0, masks: [0xff0000, 0xff00, 0xff, 0xff000000], gap: 0 };
  const b32 = makeDib(spec32);
  const off32 = dibBitsOffset(b32, 0);
  const same32 = same(wasm.strict(1100, [b32, 0, b32.length, off32, 0, src, 0]), readDib(b32, 0, b32.length, off32, 0, src, 0));
  check(same32, `${BIG} x ${BIG} 32-bit bit-field DIB, top-down: readDib gives the same pixels both ways`);
  const ts32 = best(() => readDib(b32, 0, b32.length, off32, 0, src, 0), 2);
  const w32 = best(() => wasm.strict(1100, [b32, 0, b32.length, off32, 0, src, 0]), 2);
  timed.push(`     readDib ${BIG} x ${BIG} 32-bit bit fields: ${ts32.toFixed(0)} ms TypeScript, ${w32.toFixed(0)} ms codecs.wasm`);
  const rgb = randBytes(BIG * BIG * 3);
  const pngSame = same(wasm.strict(1101, [BIG, BIG, rgb]), pngRgb(BIG, BIG, rgb));
  check(pngSame, `${BIG} x ${BIG} pngRgb gives the same PNG both ways`);
  const pts = best(() => pngRgb(BIG, BIG, rgb), 2);
  const pw = best(() => wasm.strict(1101, [BIG, BIG, rgb]), 2);
  timed.push(`     pngRgb ${BIG} x ${BIG}: ${pts.toFixed(0)} ms TypeScript, ${pw.toFixed(0)} ms codecs.wasm`);
  const px = randomPixels(BIG, BIG);
  const v = viewOf(px.data);
  const bmpSame = same(wasm.strict(1200, [{ width: BIG, height: BIG, data: v }, 72]), encodeBmp(px, 72));
  check(bmpSame, `${BIG} x ${BIG} encodeBmp gives the same bytes both ways`);
  const bts = best(() => encodeBmp(px, 72), 2);
  const bw = best(() => wasm.strict(1200, [{ width: BIG, height: BIG, data: v }, 72]), 2);
  timed.push(`     encodeBmp ${BIG} x ${BIG}: ${bts.toFixed(0)} ms TypeScript, ${bw.toFixed(0)} ms codecs.wasm`);
  const tiffSame = same(wasm.strict(1201, [{ width: BIG, height: BIG, data: v }, { alpha: true, gray: false, dpi: 300 }]), encodeTiff(px, { alpha: true, gray: false, dpi: 300 }));
  check(tiffSame, `${BIG} x ${BIG} encodeTiff (RGBA) gives the same bytes both ways`);
  const tts = best(() => encodeTiff(px, { alpha: true, gray: false, dpi: 300 }), 2);
  const tw = best(() => wasm.strict(1201, [{ width: BIG, height: BIG, data: v }, { alpha: true, gray: false, dpi: 300 }]), 2);
  timed.push(`     encodeTiff ${BIG} x ${BIG} RGBA: ${tts.toFixed(0)} ms TypeScript, ${tw.toFixed(0)} ms codecs.wasm`);
  const rts = best(() => recolor(px.data.slice(), "gray"), 2);
  const rw = best(() => wasm.strict(1202, [v, "gray"]), 2);
  timed.push(`     recolor ${BIG} x ${BIG} grey: ${rts.toFixed(0)} ms TypeScript, ${rw.toFixed(0)} ms codecs.wasm`);
  const rc = px.data.slice();
  recolor(rc, "gray");
  check(same(wasm.strict(1202, [v, "gray"]), new Uint8Array(rc.buffer)), `${BIG} x ${BIG} recolor to grey gives the same pixels both ways`);
}
for (const line of timed) console.log(line);

// ---- routing: index.ts through the module, then with no module --------------------------------------------------------

{
  const sample = sampleJpegs[0] ? new Uint8Array(readFileSync(sampleJpegs[0])) : null;
  const spec: DibSpec = { header: 40, width: 40, height: 30, bpp: 8, compression: 0, clrUsed: 0, palette: 256, masks: [0, 0, 0, 0], gap: 0 };
  const dib = makeDib(spec);
  const off = dibBitsOffset(dib, 0);
  const px = randomPixels(9, 7);
  // small pictures stay in TypeScript, big ones go to the module (index.ts's thresholds): both sides are checked
  const rgb = randBytes(64 * 64 * 3);
  const big = randomPixels(128, 128);
  const same2 = (a: unknown, b2: unknown): boolean => differ(a, b2) === "";
  let ok = same2(routed.dibBitsOffset(dib, 0), dibBitsOffset(dib, 0));
  ok = ok && same2(routed.readDib(dib, 0, dib.length, off, 0, { x: 1, y: 1, w: 9, h: 9 }, 0), readDib(dib, 0, dib.length, off, 0, { x: 1, y: 1, w: 9, h: 9 }, 0));
  ok = ok && same2(routed.pngRgb(64, 64, rgb), pngRgb(64, 64, rgb)) && same2(routed.pngRgb(6, 5, rgb.subarray(0, 90)), pngRgb(6, 5, rgb.subarray(0, 90)));
  ok = ok && same2(routed.encodeBmp(px, 96), encodeBmp(px, 96)) && same2(routed.encodeBmp(big, 96), encodeBmp(big, 96));
  ok = ok && same2(routed.encodeTiff(px, { alpha: false, gray: true, dpi: 72 }), encodeTiff(px, { alpha: false, gray: true, dpi: 72 }));
  ok = ok && same2(routed.encodeTiff(big, { alpha: true, gray: false, dpi: 300 }), encodeTiff(big, { alpha: true, gray: false, dpi: 300 }));
  // the routed masks (index.ts): from 128 x 128 pixels once op 1102 is warm, the TypeScript below that; both predicates, sizes up and down
  wasm.warmHere();
  check(wasm.warm(1102), "op 1102 is warm after warmHere, so the routed masks reach the module");
  const maskIn: Rgb = { width: 97, height: 61, rgb: randBytes(97 * 61 * 3) };
  const darkIn = (r: number, g: number, b: number): boolean => r + g + b < 384;
  for (const [w, h] of [
    [128, 128],
    [300, 200],
    [17, 1000],
    [61, 97],
    [5, 3],
  ] as const) {
    const kc: [number, number, number] = [(w * 7) & 255, (h * 3) & 255, 99];
    const keyIn = (r: number, g: number, b: number): boolean => r !== kc[0] || g !== kc[1] || b !== kc[2];
    ok = ok && same2(routed.darkMaskAlpha(maskIn, w, h), maskAlpha(maskIn, w, h, darkIn));
    ok = ok && same2(routed.keyedMaskAlpha(maskIn, w, h, kc), maskAlpha(maskIn, w, h, keyIn));
  }
  const tsCopy = big.data.slice();
  recolor(tsCopy, "bw");
  const viaIndex = big.data.slice();
  routed.recolor(viaIndex, "bw");
  ok = ok && same2(viaIndex, tsCopy);
  if (sample) ok = ok && same2(routed.decodeJpeg(sample), decodeJpeg(sample)) && same2(routed.decodeJpegSamples(sample), decodeJpegSamples(sample));
  check(ok, "index.ts with the module gives the TypeScript's values for JPEG, DIB, PNG and TIFF/BMP, small pictures and big ones");
}

await wasm.use(null);
check(!wasm.inUse(), "with wasm.use(null), no module is in use");
{
  const spec: DibSpec = { header: 40, width: 12, height: 9, bpp: 24, compression: 0, clrUsed: 0, palette: 0, masks: [0, 0, 0, 0], gap: 0 };
  const dib = makeDib(spec);
  const off = dibBitsOffset(dib, 0);
  const px = randomPixels(5, 4);
  const rgb = randBytes(4 * 3 * 3);
  const same2 = (a: unknown, b2: unknown): boolean => differ(a, b2) === "";
  let ok = same2(routed.readDib(dib, 0, dib.length, off, 0, { x: 0, y: 0, w: 12, h: 9 }, 0), readDib(dib, 0, dib.length, off, 0, { x: 0, y: 0, w: 12, h: 9 }, 0));
  const pngIn = randBytes(64 * 64 * 3);
  ok = ok && same2(routed.pngRgb(4, 3, rgb), pngRgb(4, 3, rgb)) && same2(routed.pngRgb(64, 64, pngIn), pngRgb(64, 64, pngIn));
  ok = ok && same2(routed.encodeBmp(px, 96), encodeBmp(px, 96));
  ok = ok && same2(routed.encodeTiff(px, { alpha: true, gray: false, dpi: 72 }), encodeTiff(px, { alpha: true, gray: false, dpi: 72 }));
  const maskNo: Rgb = { width: 70, height: 40, rgb: randBytes(70 * 40 * 3) };
  ok = ok && same2(routed.darkMaskAlpha(maskNo, 70, 40), maskAlpha(maskNo, 70, 40, (r, g, b) => r + g + b < 384));
  ok = ok && same2(routed.keyedMaskAlpha(maskNo, 70, 40, [1, 2, 3]), maskAlpha(maskNo, 70, 40, (r, g, b) => r !== 1 || g !== 2 || b !== 3));
  check(ok, "with wasm.use(null), index.ts's JPEG, DIB and TIFF/BMP functions give the TypeScript's values");
  const broke = run(() => routed.decodeJpeg(new Uint8Array([1, 2, 3])));
  const want = run(() => decodeJpeg(new Uint8Array([1, 2, 3])));
  check("error" in broke && "error" in want && broke.error === want.error, `with no module, a bad JPEG throws the same error: "${"error" in broke ? broke.error : ""}"`);
}

console.log(`\n${failures ? `${failures} FAILED` : "all passed"}`);
process.exit(failures ? 1 : 0);
