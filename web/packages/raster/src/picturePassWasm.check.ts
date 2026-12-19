// Checks raster.wasm (rust/src/picture_pass.rs, module 19, ops 1901 to 1905) against the TypeScript bodies of the
// whole-picture passes: shiftMaskTs (contentMoveMath.ts), opaqueBoundsTs (transform.ts), toPremulTs and writeStraightTs
// (filters/convolve.ts), invertTs (select/ops.ts). Seeded made-up pictures, masks and buffers: sizes from 1 × 1 to 36 × 28
// and odd ones; masks empty, full, blocks, random and single pixels; offsets inside, at and past the picture; pictures
// with clear, opaque and partly clear pixels; float buffers with negatives, values past 255, zero and fractional alphas.
// The TypeScript answers are computed with wasm.use(null); the routed exports run with wasm.strict, so a trap or a
// hand-off fails here, and every routed case must have reached the module. It then times both bodies on a made-up
// 1024 × 768 picture (best of three, warm). Run from web/:
//   npx tsx packages/raster/src/picturePassWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newMask, newRaster, type Mask, type Raster } from "./types.ts";
import { shiftMask, shiftMaskTs } from "./contentMoveMath.ts";
import { opaqueBounds, opaqueBoundsTs } from "./transform.ts";
import { toPremul, toPremulTs, writeStraight, writeStraightTs, type Buf } from "./filters/convolve.ts";
import { invert, invertTs } from "./select/ops.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for ops 1901 to 1905, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 1901 && op <= 1905 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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
const rnd = prng(20261220);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

const SIZES: [number, number][] = [
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [3, 5],
  [8, 8],
  [17, 9],
  [33, 21],
  [36, 28],
  [25, 31],
];
function randomSize(): [number, number] {
  return rnd() < 0.6 ? SIZES[int(0, SIZES.length - 1)] : [int(1, 36), int(1, 28)];
}

function raster(w: number, h: number): Raster {
  const r = newRaster(w, h);
  const clearRate = rnd();
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) r.data[i * 4 + c] = int(0, 255);
    r.data[i * 4 + 3] = rnd() < clearRate ? 0 : int(1, 255);
  }
  return r;
}

function mask(w: number, h: number): Mask {
  const m = newMask(w, h);
  const kind = int(0, 4);
  const x0 = int(0, w - 1);
  const y0 = int(0, h - 1);
  const x1 = int(x0, w - 1);
  const y1 = int(y0, h - 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      if (kind === 0) v = 0;
      else if (kind === 1) v = 255;
      else if (kind === 2) v = x >= x0 && x <= x1 && y >= y0 && y <= y1 ? 255 : 0;
      else if (kind === 3) v = rnd() < 0.4 ? int(1, 255) : 0;
      else v = x === x0 && y === y0 ? 255 : 0;
      m.data[y * w + x] = v;
    }
  }
  return m;
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

// ---- shiftMask: 1,000 masks moved by whole offsets (inside, at and past the picture) ----------------------------
let shiftCompared = 0;
for (let k = 0; k < 1000; k++) {
  const [w, h] = randomSize();
  const m = mask(w, h);
  const dx = rnd() < 0.15 ? 0 : int(-w - 2, w + 2);
  const dy = rnd() < 0.15 ? 0 : int(-h - 2, h + 2);
  await wasm.use(null);
  const want = shiftMaskTs(m, dx, dy);
  await wasm.use(bytes);
  const before = calls(1901);
  const got = shiftMask(m, dx, dy);
  check(calls(1901) === before + 1, `shiftMask case ${k} reached the module`);
  check(got.width === want.width && got.height === want.height && sameBytes(got.data, want.data), `shiftMask case ${k} (${w}x${h}, dx ${dx}, dy ${dy}) matches the TypeScript`);
  shiftCompared++;
}
console.log(`shiftMask: ${shiftCompared} compared`);
check(shiftCompared >= 1000, "shiftMask has at least 1,000 compared cases");

// ---- opaqueBounds: 1,000 pictures, with clear ones among them -----------------------------------------------------
let boundsCompared = 0;
let boundsClear = 0;
for (let k = 0; k < 1000; k++) {
  const [w, h] = randomSize();
  const r = raster(w, h);
  await wasm.use(null);
  const want = opaqueBoundsTs(r);
  await wasm.use(bytes);
  const before = calls(1902);
  const got = opaqueBounds(r);
  check(calls(1902) === before + 1, `opaqueBounds case ${k} reached the module`);
  const same = want === null ? got === null : got !== null && got.x === want.x && got.y === want.y && got.w === want.w && got.h === want.h;
  check(same, `opaqueBounds case ${k} (${w}x${h}) matches the TypeScript`);
  if (want === null) boundsClear++;
  boundsCompared++;
}
console.log(`opaqueBounds: ${boundsCompared} compared (${boundsClear} clear)`);
check(boundsCompared >= 1000, "opaqueBounds has at least 1,000 compared cases");

// ---- toPremul: 1,000 pictures -----------------------------------------------------------------------------------
let premulCompared = 0;
for (let k = 0; k < 1000; k++) {
  const [w, h] = randomSize();
  const r = raster(w, h);
  await wasm.use(null);
  const want = toPremulTs(r);
  await wasm.use(bytes);
  const before = calls(1903);
  const got = toPremul(r);
  check(calls(1903) === before + 1, `toPremul case ${k} reached the module`);
  check(got instanceof Float32Array && sameBytes(got, want), `toPremul case ${k} (${w}x${h}) matches the TypeScript`);
  premulCompared++;
}
console.log(`toPremul: ${premulCompared} compared`);
check(premulCompared >= 1000, "toPremul has at least 1,000 compared cases");

// ---- writeStraight: 1,000 float buffers: negatives, past 255, zero and fractional alphas ----------------------------
let straightCompared = 0;
for (let k = 0; k < 1000; k++) {
  const [w, h] = randomSize();
  const buf: Buf = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) buf[i * 4 + c] = rnd() < 0.1 ? -rnd() * 40 : rnd() * 300;
    const alpha = rnd() < 0.15 ? 0 : rnd() < 0.1 ? -rnd() * 3 : rnd() * 260;
    buf[i * 4 + 3] = alpha;
  }
  const dstWant = newRaster(w, h);
  dstWant.data.fill(7);
  await wasm.use(null);
  writeStraightTs(buf, dstWant);
  await wasm.use(bytes);
  const dstGot = newRaster(w, h);
  dstGot.data.fill(7);
  const before = calls(1904);
  writeStraight(buf, dstGot);
  check(calls(1904) === before + 1, `writeStraight case ${k} reached the module`);
  check(sameBytes(dstGot.data, dstWant.data), `writeStraight case ${k} (${w}x${h}) matches the TypeScript`);
  straightCompared++;
}
console.log(`writeStraight: ${straightCompared} compared`);
check(straightCompared >= 1000, "writeStraight has at least 1,000 compared cases");

// ---- invert: 1,000 masks ---------------------------------------------------------------------------------------
let invertCompared = 0;
for (let k = 0; k < 1000; k++) {
  const [w, h] = randomSize();
  const m = mask(w, h);
  await wasm.use(null);
  const want = invertTs(m);
  await wasm.use(bytes);
  const before = calls(1905);
  const got = invert(m);
  check(calls(1905) === before + 1, `invert case ${k} reached the module`);
  check(got.width === want.width && got.height === want.height && sameBytes(got.data, want.data), `invert case ${k} (${w}x${h}) matches the TypeScript`);
  invertCompared++;
}
console.log(`invert: ${invertCompared} compared`);
check(invertCompared >= 1000, "invert has at least 1,000 compared cases");

// ---- timing: a made-up 1024 × 768 picture, best of three, warm ----------------------------------------------------
function best(fn: () => unknown): number {
  fn();
  let b = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const BW = 1024;
const BH = 768;
const big = raster(BW, BH);
const bigMask = mask(BW, BH);
const bigBuf: Buf = toPremulTs(big);
const bigDst = newRaster(BW, BH);
const ms = { shift: [0, 0], bounds: [0, 0], premul: [0, 0], straight: [0, 0], invert: [0, 0] };
const runs = (): void => {
  ms.shift[0] = best(() => shiftMask(bigMask, 37, -21));
  ms.bounds[0] = best(() => opaqueBounds(big));
  ms.premul[0] = best(() => toPremul(big));
  ms.straight[0] = best(() => writeStraight(bigBuf, bigDst));
  ms.invert[0] = best(() => invert(bigMask));
};
runs();
await wasm.use(null);
ms.shift[1] = best(() => shiftMaskTs(bigMask, 37, -21));
ms.bounds[1] = best(() => opaqueBoundsTs(big));
ms.premul[1] = best(() => toPremulTs(big));
ms.straight[1] = best(() => writeStraightTs(bigBuf, bigDst));
ms.invert[1] = best(() => invertTs(bigMask));
await wasm.use(bytes);
const line = (name: string, p: number[]): string => `${name} TS ${p[1].toFixed(2)} ms, module ${p[0].toFixed(2)} ms`;
console.log(`timing 1024 x 768, best of three: ${line("shiftMask", ms.shift)}; ${line("opaqueBounds", ms.bounds)}`);
console.log(`timing 1024 x 768, best of three: ${line("toPremul", ms.premul)}; ${line("writeStraight", ms.straight)}; ${line("invert", ms.invert)}`);

for (const op of [1901, 1902, 1903, 1904, 1905]) check(calls(op) > 0, `op ${op} reached the module`);
check(failures === 0, "no failures");
console.log(failures === 0 ? "picture pass checks: all passed" : `picture pass checks: ${failures} failure(s)`);
