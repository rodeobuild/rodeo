// Checks raster.wasm (rust/src/retouch.rs, module 37, ops 3701 to 3705) against the TypeScript bodies in retouchHeal.ts
// (spotDabTs, healDabTs, redEyeTs, movedMaskTs, shiftedEdgeTs). Strokes of several dabs go on made-up pictures of sizes
// 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and 64 × 48, three pictures each, plus 512 × 512 once: each dab is
// taken at a point inside, on the edges and outside the picture, at sizes from 1 to 50 and hardness 0 to 100, with and
// without a selection, and the healing dabs with offsets inside, past the edges and wider than the picture. The hole the
// strokes build is compared as well as the picture, every byte with Object.is, and every returned box. Red Eye clicks
// go on pictures with red pupils (and clicks off them) with pupil and darken from 0 to 150, with and without a selection.
// Movers (movedMask, shiftedEdge) run with offsets inside, past and beyond the picture. Every routed call runs with
// wasm.strict and must reach the module. Then it times a 100-dab spot stroke, a 100-dab heal stroke, a red eye click,
// movedMask and shiftedEdge on a made-up 2048 × 2048 picture, the TypeScript against the module (best of two, warm). Run
// from web/:
//   npx tsx packages/raster/src/paint/retouchHealWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { newMask, type Mask, type PixelRect, type Raster } from "../types.ts";
import { healDab, healDabTs, movedMask, movedMaskTs, redEye, redEyeTs, shiftedEdge, shiftedEdgeTs, spotDab, spotDabTs } from "./retouchHeal.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 3701 && op <= 3705 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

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
// The module is on for every routed call below (the TypeScript bodies never touch it).
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const rnd = prng(20261222);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** A straight picture: a random ground, sometimes with red pupils (discs of red) on it. */
function picture(w: number, h: number, reds: boolean): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const mood = int(0, 2);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = mood === 0 ? int(0, 255) : mood === 1 ? int(100, 255) : int(0, 90);
    data[i * 4 + 3] = rnd() < 0.15 ? int(0, 255) : 255;
  }
  if (reds) {
    const discs = int(1, 3);
    for (let d = 0; d < discs; d++) {
      const cx = int(0, w - 1);
      const cy = int(0, h - 1);
      const r = int(1, Math.max(2, Math.floor(Math.min(w, h) / 3)));
      for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) {
        for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) {
          if (Math.hypot(x - cx, y - cy) > r) continue;
          const i = (y * w + x) * 4;
          data[i] = int(190, 255);
          data[i + 1] = int(0, 60);
          data[i + 2] = int(0, 60);
        }
      }
    }
  }
  return { width: w, height: h, data };
}

/** A random selection: mostly on, mostly off, or patchy. */
function selection(w: number, h: number): Mask {
  const m = newMask(w, h);
  const mood = int(0, 2);
  for (let p = 0; p < w * h; p++) m.data[p] = mood === 0 ? 255 : mood === 1 ? (rnd() < 0.5 ? 0 : 255) : int(0, 255);
  return m;
}

function copyRaster(r: Raster): Raster {
  return { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) };
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function sameBox(a: PixelRect | null, b: PixelRect | null): boolean {
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

const SIZES: [number, number][] = [
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [3, 5],
  [17, 9],
  [33, 21],
  [64, 48],
];
const BRUSHES = [1, 3, 9, 19, 50];
const HARDNESS = [0, 50, 100];

let compared = 0;
const perOp = new Map<number, number>();
function count(op: number): void {
  perOp.set(op, (perOp.get(op) ?? 0) + 1);
  compared++;
}

/** Spot and heal strokes: one picture, its strokes' dabs run on the TypeScript and on the module side by side. */
function strokes(w: number, h: number, before: Raster, healing: boolean): void {
  const sel = rnd() < 0.5 ? selection(w, h) : null;
  const tsRaster = copyRaster(before);
  const modRaster = copyRaster(before);
  const tsHole = new Uint8Array(w * h);
  const modHole = new Uint8Array(w * h);
  const dx = healing ? int(-w - 2, w + 2) : 0;
  const dy = healing ? int(-h - 2, h + 2) : 0;
  const size = BRUSHES[int(0, BRUSHES.length - 1)];
  const hardness = HARDNESS[int(0, HARDNESS.length - 1)];
  for (let d = 0; d < 6; d++) {
    const cx = int(-3, w + 2) + (rnd() < 0.5 ? 0.5 : 0);
    const cy = int(-3, h + 2) + (rnd() < 0.5 ? 0.25 : 0);
    const sz = rnd() < 0.7 ? size : BRUSHES[int(0, BRUSHES.length - 1)];
    const hd = rnd() < 0.7 ? hardness : HARDNESS[int(0, HARDNESS.length - 1)];
    const name = `${healing ? "heal" : "spot"} ${w}×${h} dab ${d} at ${cx},${cy} size ${sz} hardness ${hd} dx ${dx} dy ${dy} selection ${sel !== null}`;
    const before0 = moduleCalls;
    let tsBox: PixelRect | null;
    let modBox: PixelRect | null;
    if (healing) {
      tsBox = healDabTs(tsRaster, before, tsHole, sel, cx, cy, sz, hd, dx, dy);
      modBox = healDab(modRaster, before, modHole, sel, cx, cy, sz, hd, dx, dy);
    } else {
      tsBox = spotDabTs(tsRaster, before, tsHole, sel, cx, cy, sz, hd);
      modBox = spotDab(modRaster, before, modHole, sel, cx, cy, sz, hd);
    }
    const op = healing ? 3702 : 3701;
    check(moduleCalls === before0 + 1 || tsBox === null, `${name} reached the module`);
    check(sameBytes(modRaster.data, tsRaster.data), `${name}: the picture matches the TypeScript`);
    check(sameBytes(modHole, tsHole), `${name}: the hole matches the TypeScript`);
    check(sameBox(modBox, tsBox), `${name}: the box matches the TypeScript`);
    count(op);
  }
}

for (const [w, h] of SIZES) {
  for (let k = 0; k < 3; k++) {
    const before = picture(w, h, k !== 2);
    for (let s = 0; s < 4; s++) strokes(w, h, before, false);
    for (let s = 0; s < 4; s++) strokes(w, h, before, true);
  }
}
{
  const before = picture(512, 512, true);
  strokes(512, 512, before, false);
  strokes(512, 512, before, true);
}

// ---- Red Eye clicks: the TypeScript and the module on the same pictures -------------------------------------------
const PUPILS = [0, 50, 100, 150];
const DARKENS = [0, 50, 100, 150];
function redEyeCases(w: number, h: number, before: Raster): void {
  const sel = rnd() < 0.5 ? selection(w, h) : null;
  for (let c = 0; c < 6; c++) {
    const x = c === 0 ? -1 : c === 1 ? w + 0.5 : int(0, w - 1) + (rnd() < 0.5 ? 0.3 : 0.9);
    const y = c === 0 ? 0 : c === 1 ? 0 : int(0, h - 1) + (rnd() < 0.5 ? 0.7 : 0.1);
    const pupil = PUPILS[int(0, PUPILS.length - 1)];
    const darken = DARKENS[int(0, DARKENS.length - 1)];
    const tsRaster = copyRaster(before);
    const modRaster = copyRaster(before);
    const name = `red eye ${w}×${h} click ${c} at ${x},${y} pupil ${pupil} darken ${darken} selection ${sel !== null}`;
    const before0 = moduleCalls;
    const tsBox = redEyeTs(before, tsRaster, sel, x, y, pupil, darken);
    const modBox = redEye(before, modRaster, sel, x, y, pupil, darken);
    check(sameBytes(modRaster.data, tsRaster.data), `${name}: the picture matches the TypeScript`);
    check(sameBox(modBox, tsBox), `${name}: the box matches the TypeScript`);
    check(moduleCalls === before0 + 1, `${name} reached the module`);
    count(3703);
  }
}
for (const [w, h] of SIZES) {
  for (let k = 0; k < 3; k++) redEyeCases(w, h, picture(w, h, true));
}
redEyeCases(512, 512, picture(512, 512, true));

// ---- movers: movedMask and shiftedEdge -----------------------------------------------------------------------------
function moverCases(w: number, h: number): void {
  const m = selection(w, h);
  const r = picture(w, h, false);
  for (let c = 0; c < 6; c++) {
    const ox = c === 0 ? 0 : int(-w - 3, w + 3);
    const oy = c === 0 ? 0 : int(-h - 3, h + 3);
    const name = `movers ${w}×${h} offset ${ox},${oy}`;
    const mt = movedMaskTs(m, ox, oy);
    const mm = movedMask(m, ox, oy);
    check(sameBytes(mm.data, mt.data), `${name}: movedMask matches the TypeScript`);
    count(3704);
    const rt = shiftedEdgeTs(r, ox, oy);
    const rm = shiftedEdge(r, ox, oy);
    check(sameBytes(rm.data, rt.data), `${name}: shiftedEdge matches the TypeScript`);
    count(3705);
  }
}
for (const [w, h] of SIZES) {
  for (let k = 0; k < 3; k++) moverCases(w, h);
}
moverCases(512, 512);

console.log(`retouch: ${compared} compared, per op ${[...perOp].map(([o, n]) => `${o}: ${n}`).join(", ")}, module calls ${moduleCalls}`);
check(compared >= 500, "retouch has at least 500 compared cases");
check(moduleCalls >= 500, "the module answered at least 500 routed calls");

// ---- timing, 2048 × 2048, the TypeScript against the module, best of two warm --------------------------------------
const big = picture(2048, 2048, true);
/** Runs `run` twice with the module off (TypeScript) or on, and returns the better time in ms. */
async function timeIt(useModule: boolean, run: () => void): Promise<number> {
  await wasm.use(useModule ? bytes : null);
  let best = Infinity;
  for (let r = 0; r < 2; r++) {
    const t0 = performance.now();
    run();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

/** 100 dabs of 50 px at spread points (hardness 80), from the picture as it is, its hole fresh. */
function strokeRun(healing: boolean, useTs: boolean, raster: Raster, hole: Uint8Array): void {
  raster.data.set(big.data);
  hole.fill(0);
  for (let d = 0; d < 100; d++) {
    const cx = 100 + ((d * 37) % 1800);
    const cy = 120 + ((d * 53) % 1700);
    if (healing) {
      if (useTs) healDabTs(raster, big, hole, null, cx, cy, 50, 80, 37, -12);
      else healDab(raster, big, hole, null, cx, cy, 50, 80, 37, -12);
    } else if (useTs) spotDabTs(raster, big, hole, null, cx, cy, 50, 80);
    else spotDab(raster, big, hole, null, cx, cy, 50, 80);
  }
}

const tRaster = copyRaster(big);
const tHole = new Uint8Array(big.width * big.height);
for (const healing of [false, true]) {
  const name = healing ? "heal stroke, 100 dabs of 50 px" : "spot stroke, 100 dabs of 50 px";
  const ts = await timeIt(false, () => strokeRun(healing, true, tRaster, tHole));
  const mod = await timeIt(true, () => strokeRun(healing, false, tRaster, tHole));
  console.log(`2048 × 2048 ${name}: TypeScript ${ts.toFixed(1)} ms, module ${mod.toFixed(1)} ms`);
}
{
  const ts = await timeIt(false, () => shiftedEdgeTs(big, 37, -12));
  const mod = await timeIt(true, () => shiftedEdge(big, 37, -12));
  console.log(`2048 × 2048 shiftedEdge: TypeScript ${ts.toFixed(1)} ms, module ${mod.toFixed(1)} ms`);
}
{
  const m = selection(2048, 2048);
  const ts = await timeIt(false, () => movedMaskTs(m, 37, -12));
  const mod = await timeIt(true, () => movedMask(m, 37, -12));
  console.log(`2048 × 2048 movedMask: TypeScript ${ts.toFixed(1)} ms, module ${mod.toFixed(1)} ms`);
}
{
  const out = copyRaster(big);
  const ts = await timeIt(false, () => redEyeTs(big, out, null, 300, 300, 50, 50));
  const mod = await timeIt(true, () => redEye(big, out, null, 300, 300, 50, 50));
  console.log(`2048 × 2048 red eye click: TypeScript ${ts.toFixed(1)} ms, module ${mod.toFixed(1)} ms`);
}

if (failures === 0) console.log("retouchHealWasm: all checks pass");
else console.log(`retouchHealWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
