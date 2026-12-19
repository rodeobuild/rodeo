// Checks raster.wasm (rust/src/content_picture.rs, module 18, ops 1801 to 1803) against the TypeScript bodies of
// contentMoveMath.ts (movePictureTs, maskRectTs, shiftRasterTs) on seeded made-up pictures, masks and offsets: sizes
// from 1 × 1 to 36 × 28 and odd ones, pictures of wild, gradient, flat and checker colours, masks empty, full, blocks,
// random, single pixels and soft values, offsets inside, at and past the picture, Structure 0 to 9, colours from -1 to
// 11, Move (fill) and Extend, with and without a same-size sample. The TypeScript answers are computed with wasm.use(null)
// (so movePicture's inpaint and blend are TypeScript too); the routed exports run with wasm.strict, so a trap or a
// hand-off fails here rather than falling back, and every routed case must have reached the module. Non-integer offsets
// stay in TypeScript (they must not reach the module). It then times both bodies on a made-up 1024 × 768 picture (best
// of three, warm). Run from web/:
//   npx tsx packages/raster/src/contentPictureWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newMask, newRaster, type Mask, type Raster } from "./types.ts";
import {
  maskRect,
  maskRectTs,
  movePatchBlend,
  movePatchBlendTs,
  movePicture,
  movePictureTs,
  shiftRaster,
  shiftRasterTs,
  type MoveOpts,
} from "./contentMoveMath.ts";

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

// count the module's calls for ops 1801 to 1803, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if ((op === 1204 || (op >= 1801 && op <= 1803)) && wasm.inUse()) {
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
const rnd = prng(20261219);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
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
  return rnd() < 0.6 ? pick(SIZES) : [int(1, 36), int(1, 28)];
}

function raster(w: number, h: number): Raster {
  const r = newRaster(w, h);
  const kind = int(0, 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (kind === 0) for (let c = 0; c < 4; c++) r.data[i + c] = int(0, 255);
      else if (kind === 1) {
        r.data[i] = Math.round((x * 255) / Math.max(1, w - 1));
        r.data[i + 1] = Math.round((y * 255) / Math.max(1, h - 1));
        r.data[i + 2] = 90;
        r.data[i + 3] = 255;
      } else if (kind === 2) {
        r.data[i] = 120;
        r.data[i + 1] = 40;
        r.data[i + 2] = 200;
        r.data[i + 3] = 255;
      } else {
        const on = (x + y) % 2 === 0;
        r.data[i] = on ? 10 : 245;
        r.data[i + 1] = on ? 200 : 30;
        r.data[i + 2] = on ? 60 : 130;
        r.data[i + 3] = 255;
      }
    }
  }
  return r;
}

function mask(w: number, h: number): Mask {
  const m = newMask(w, h);
  const kind = int(0, 5);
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
      else if (kind === 3) v = rnd() < 0.35 ? 255 : 0;
      else if (kind === 4) v = x === x0 && y === y0 ? 255 : 0;
      else v = rnd() < 0.5 ? int(1, 255) : 0;
      m.data[y * w + x] = v;
    }
  }
  return m;
}

function offset(w: number, h: number): [number, number] {
  return rnd() < 0.15 ? [0, 0] : [int(-w - 2, w + 2), int(-h - 2, h + 2)];
}

// ---- movePicture: the TypeScript answers first (wasm not in use), then the module's, each compared byte for byte ----
interface MoveCase {
  src: Raster;
  mask: Mask;
  dx: number;
  dy: number;
  opts: MoveOpts;
}
const moveCases: MoveCase[] = [];
for (let i = 0; i < 1000; i++) {
  const [w, h] = randomSize();
  const [dx, dy] = offset(w, h);
  const sample = rnd() < 0.4 ? raster(w, h) : undefined;
  moveCases.push({
    src: raster(w, h),
    mask: mask(w, h),
    dx,
    dy,
    opts: { fill: rnd() < 0.6, structure: int(0, 9), color: int(-1, 11), sample },
  });
}
await wasm.use(null);
const moveTs = moveCases.map((c) => movePictureTs(c.src, c.mask, c.dx, c.dy, c.opts));
await wasm.use(bytes);

function sameRaster(a: Raster, b: Raster): boolean {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
  return true;
}
let moveCompared = 0;
let moveFill = 0;
moveCases.forEach((c, k) => {
  const srcBefore = Uint8ClampedArray.from(c.src.data);
  const before = calls(1801);
  const out = movePicture(c.src, c.mask, c.dx, c.dy, c.opts);
  // offsets past one picture's size are TypeScript's (see the huge-offset section below)
  const routable = Math.abs(c.dx) <= c.src.width && Math.abs(c.dy) <= c.src.height;
  check(calls(1801) === before + (routable ? 1 : 0), `movePicture case ${k} ${routable ? "reached" : "stayed out of"} the module`);
  check(sameRaster(out, moveTs[k]), `movePicture case ${k} (${c.src.width}x${c.src.height}, dx ${c.dx}, dy ${c.dy}, fill ${c.opts.fill}) matches the TypeScript`);
  check(c.src.data.every((v, i) => v === srcBefore[i]), `movePicture case ${k} leaves its picture unchanged`);
  moveCompared++;
  if (c.opts.fill) moveFill++;
});
console.log(`movePicture: ${moveCompared} compared (${moveFill} with the fill step)`);
check(moveCompared >= 1000, "movePicture has at least 1,000 compared cases");

// ---- maskRect: 1,500 masks, including empty ones -----------------------------------------------------------------
let rectCompared = 0;
let rectEmpty = 0;
for (let k = 0; k < 1500; k++) {
  const [w, h] = randomSize();
  const m = mask(w, h);
  await wasm.use(null);
  const want = maskRectTs(m);
  await wasm.use(bytes);
  const before = calls(1802);
  const got = maskRect(m);
  check(calls(1802) === before + 1, `maskRect case ${k} reached the module`);
  const same = want === null ? got === null : got !== null && got.x0 === want.x0 && got.y0 === want.y0 && got.x1 === want.x1 && got.y1 === want.y1;
  check(same, `maskRect case ${k} (${w}x${h}) matches the TypeScript`);
  if (want === null) rectEmpty++;
  rectCompared++;
}
console.log(`maskRect: ${rectCompared} compared (${rectEmpty} empty)`);
check(rectCompared >= 1000, "maskRect has at least 1,000 compared cases");

// ---- shiftRaster: 1,200 pictures moved by whole offsets, plus 20 with fractional ones (which must stay in TypeScript) ----
let shiftCompared = 0;
for (let k = 0; k < 1200; k++) {
  const [w, h] = randomSize();
  const r = raster(w, h);
  const [dx, dy] = offset(w, h);
  await wasm.use(null);
  const want = shiftRasterTs(r, dx, dy);
  await wasm.use(bytes);
  const before = calls(1803);
  const got = shiftRaster(r, dx, dy);
  check(calls(1803) === before + 1, `shiftRaster case ${k} reached the module`);
  check(sameRaster(got, want), `shiftRaster case ${k} (${w}x${h}, dx ${dx}, dy ${dy}) matches the TypeScript`);
  shiftCompared++;
}
for (let k = 0; k < 20; k++) {
  const [w, h] = randomSize();
  const r = raster(w, h);
  const dx = int(-w, w) + 0.5;
  const dy = int(-h, h);
  await wasm.use(null);
  const want = shiftRasterTs(r, dx, dy);
  await wasm.use(bytes);
  const before = calls(1803);
  const got = shiftRaster(r, dx, dy);
  check(calls(1803) === before, `fractional shiftRaster case ${k} stays in TypeScript`);
  check(sameRaster(got, want), `fractional shiftRaster case ${k} matches the TypeScript`);
  shiftCompared++;
}
console.log(`shiftRaster: ${shiftCompared} compared (20 with fractional offsets, kept in TypeScript)`);
check(shiftCompared >= 1000, "shiftRaster has at least 1,000 compared cases");

// ---- offsets past one picture's size (up to 2^53): they stay in TypeScript and match it -----------------------------
// movePicture and movePatchBlend move nothing there (the module's 64-bit offsets are only routed inside one picture)
{
  const HUGE: [number, number][] = [
    [1e15, 0],
    [0, -1e15],
    [2 ** 53, 3],
    [-(2 ** 53), -(2 ** 53)],
    [1e300, 2],
  ];
  let hugeCompared = 0;
  for (const [w, h] of [[9, 7], [1, 1], [33, 21]] as const) {
    for (const [dx, dy] of HUGE) {
      const src = raster(w, h);
      const m = mask(w, h);
      const opts: MoveOpts = { fill: false, structure: 3, color: 4 };
      await wasm.use(null);
      const wantMove = movePictureTs(src, m, dx, dy, opts);
      const wantBlend = movePatchBlendTs(src, src, m, dx, dy, 4, 4);
      await wasm.use(bytes);
      const before1801 = calls(1801);
      const before1204 = calls(1204);
      const gotMove = movePicture(src, m, dx, dy, opts);
      const gotBlend = movePatchBlend(src, src, m, dx, dy, 4, 4);
      check(calls(1801) === before1801 && calls(1204) === before1204, `huge offset ${dx},${dy} stays in TypeScript`);
      check(sameRaster(gotMove, wantMove) && sameRaster(gotBlend, wantBlend), `huge offset ${dx},${dy} on ${w}x${h} matches the TypeScript`);
      hugeCompared++;
    }
  }
  console.log(`huge offsets: ${hugeCompared} compared, kept in TypeScript`);
}

// ---- timing: a made-up 1024 × 768 picture, best of three, warm -----------------------------------------------------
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
const bigMask = newMask(BW, BH);
for (let y = 200; y < 320; y++) for (let x = 300; x < 460; x++) bigMask.data[y * BW + x] = 255;
const bigOpts: MoveOpts = { fill: true, structure: 3, color: 4 };
const timed = {
  move: [best(() => movePicture(big, bigMask, 40, -25, bigOpts)), 0],
  rect: [best(() => maskRect(bigMask)), 0],
  shift: [best(() => shiftRaster(big, 37, -21)), 0],
};
await wasm.use(null);
timed.move[1] = best(() => movePictureTs(big, bigMask, 40, -25, bigOpts));
timed.rect[1] = best(() => maskRectTs(bigMask));
timed.shift[1] = best(() => shiftRasterTs(big, 37, -21));
await wasm.use(bytes);
console.log(`timing 1024 x 768, best of three: movePicture (fill, 160 x 120 hole) TS ${timed.move[1].toFixed(2)} ms, module ${timed.move[0].toFixed(2)} ms`);
console.log(`timing 1024 x 768, best of three: maskRect TS ${timed.rect[1].toFixed(2)} ms, module ${timed.rect[0].toFixed(2)} ms`);
console.log(`timing 1024 x 768, best of three: shiftRaster TS ${timed.shift[1].toFixed(2)} ms, module ${timed.shift[0].toFixed(2)} ms`);

for (const op of [1801, 1802, 1803]) check(calls(op) > 0, `op ${op} reached the module`);
check(failures === 0, "no failures");
console.log(failures === 0 ? "content picture checks: all passed" : `content picture checks: ${failures} failure(s)`);
