// Checks raster.wasm (rust/src/mode.rs, module 36, ops 3601 to 3603) against the TypeScript bodies in mode.ts
// (bitmapThresholdTs, bitmapPatternTs, bitmapDiffusionTs, bitmapHalftoneTs, indexedColorTs). Made-up pictures of sizes
// 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and 64 × 48, three pictures each; the destination starts as 77
// everywhere, so the alpha the TypeScript keeps is checked too. Every option the dialogs offer: Bitmap's three methods,
// Halftone's frequencies, angles, shapes and dpi, Indexed Color's palettes (local, web, uniform) with colour counts from
// 2 to 256 (and 1000, clamped), the three dithers, and amounts from 0 to 150 (at 75 for every count, and at all five
// amounts for counts 8 and 256). Plus 512 × 512 once per function. Every
// routed call runs with wasm.strict and must reach the module; each output byte is compared with Object.is. Then it times
// each function on a made-up 2048 × 2048 picture, the TypeScript against the module (best of two, warm). Run from web/:
//   npx tsx packages/raster/src/adjust/modeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import {
  bitmapDiffusion,
  bitmapDiffusionTs,
  bitmapHalftone,
  bitmapHalftoneTs,
  bitmapPattern,
  bitmapPatternTs,
  bitmapThreshold,
  bitmapThresholdTs,
  indexedColor,
  indexedColorTs,
  type DitherKind,
  type PaletteKind,
} from "./mode.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
const callWasm = wasm as unknown as { call: (op: number, input: unknown, options?: { into?: ArrayBufferView }) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
// answers that went straight into the destination's bytes (DecodeOptions.into), not through a copy
let intoAnswers = 0;
callWasm.call = (op: number, input: unknown, options?: { into?: ArrayBufferView }): unknown => {
  if (op >= 3601 && op <= 3603 && wasm.inUse()) {
    moduleCalls++;
    const out = wasm.strict(op, input, options);
    if (options?.into !== undefined && out === options.into) intoAnswers++;
    return out;
  }
  return realCall(op, input, options);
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
const rnd = prng(20261221);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** A straight picture: colours in one of four moods (dark, light, full range, a few flat runs), alpha in four moods. */
function picture(w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const mood = int(0, 3);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) {
      if (mood === 0) data[i * 4 + c] = int(0, 110);
      else if (mood === 1) data[i * 4 + c] = int(140, 255);
      else if (mood === 2) data[i * 4 + c] = int(0, 255);
      else data[i * 4 + c] = rnd() < 0.4 ? 128 : int(0, 255);
    }
    data[i * 4 + 3] = rnd() < 0.2 ? 0 : rnd() < 0.5 ? 255 : int(0, 255);
  }
  return { width: w, height: h, data };
}

function blank(w: number, h: number): Raster {
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(77) };
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

type Case = { name: string; op: number; src: Raster; ts: (s: Raster, d: Raster) => void; route: (s: Raster, d: Raster) => void };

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

const PALETTES: PaletteKind[] = ["local", "web", "uniform"];
const DITHERS: DitherKind[] = ["none", "diffusion", "pattern"];
const COLOURS = [2, 3, 4, 8, 16, 27, 64, 256, 1000];

const cases: Case[] = [];
function addSet(src: Raster, tag: string): void {
  cases.push({ name: `threshold ${tag}`, op: 3601, src, ts: bitmapThresholdTs, route: bitmapThreshold });
  cases.push({ name: `pattern ${tag}`, op: 3601, src, ts: bitmapPatternTs, route: bitmapPattern });
  cases.push({ name: `diffusion ${tag}`, op: 3601, src, ts: bitmapDiffusionTs, route: bitmapDiffusion });
  for (const frequency of [0.5, 10, 45, 150]) {
    for (const angle of [0, 45, -30, 137.5]) {
      for (const shape of ["round", "line"] as const) {
        for (const dpi of [1, 72, 300]) {
          cases.push({
            name: `halftone ${tag} f ${frequency} a ${angle} ${shape} dpi ${dpi}`,
            op: 3602,
            src,
            ts: (s, d) => bitmapHalftoneTs(s, d, frequency, angle, shape, dpi),
            route: (s, d) => bitmapHalftone(s, d, frequency, angle, shape, dpi),
          });
        }
      }
    }
  }
  for (const palette of PALETTES) {
    for (const colors of COLOURS) {
      for (const dither of DITHERS) {
        for (const amount of [0, 50, 75, 100, 150]) {
          if (amount !== 75 && colors !== 8 && colors !== 256) continue;
          cases.push({
            name: `indexed ${tag} ${palette} ${colors} ${dither} ${amount}`,
            op: 3603,
            src,
            ts: (s, d) => indexedColorTs(s, d, palette, colors, dither, amount),
            route: (s, d) => indexedColor(s, d, palette, colors, dither, amount),
          });
        }
      }
    }
  }
}

for (const [w, h] of SIZES) {
  for (let k = 0; k < 3; k++) addSet(picture(w, h), `${w}×${h} (picture ${k + 1})`);
}
addSet(picture(512, 512), "512×512");

// ---- the TypeScript answers, with the module off -------------------------------------------------------------------
await wasm.use(null);
check(!wasm.inUse(), "the module is off for the TypeScript answers");
const want: Uint8ClampedArray[] = [];
for (const c of cases) {
  const d = blank(c.src.width, c.src.height);
  c.ts(c.src, d);
  want.push(d.data);
}
console.log(`TypeScript answers: ${cases.length} cases`);

// ---- the module against them, every call through wasm.strict -------------------------------------------------------
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let compared = 0;
let differences = 0;
const perOp = new Map<number, number>();
for (let k = 0; k < cases.length; k++) {
  const c = cases[k];
  const d = blank(c.src.width, c.src.height);
  const before = moduleCalls;
  c.route(c.src, d);
  check(moduleCalls === before + 1, `${c.name} reached the module`);
  if (!sameBytes(d.data, want[k])) {
    differences++;
    check(false, `${c.name} matches the TypeScript`);
  }
  perOp.set(c.op, (perOp.get(c.op) ?? 0) + 1);
  compared++;
}
console.log(`mode: ${compared} compared, ${differences} differences, per op ${[...perOp].map(([o, n]) => `${o}: ${n}`).join(", ")}`);
check(compared >= 500, "mode has at least 500 compared cases");
check(intoAnswers === compared, `every answer went straight into the destination (${intoAnswers} of ${compared})`);

// ---- timing, 2048 × 2048, the TypeScript against the module, best of two warm ----------------------------------------
const huge = picture(2048, 2048);
const timed: [string, (s: Raster, d: Raster) => void, (s: Raster, d: Raster) => void][] = [
  ["threshold", bitmapThresholdTs, bitmapThreshold],
  ["pattern", bitmapPatternTs, bitmapPattern],
  ["diffusion", bitmapDiffusionTs, bitmapDiffusion],
  ["halftone round 45 lpi 300 dpi", (s, d) => bitmapHalftoneTs(s, d, 45, 30, "round", 300), (s, d) => bitmapHalftone(s, d, 45, 30, "round", 300)],
  ["indexed local 8 none", (s, d) => indexedColorTs(s, d, "local", 8, "none", 75), (s, d) => indexedColor(s, d, "local", 8, "none", 75)],
  ["indexed web diffusion", (s, d) => indexedColorTs(s, d, "web", 256, "diffusion", 75), (s, d) => indexedColor(s, d, "web", 256, "diffusion", 75)],
  ["indexed uniform 64 pattern", (s, d) => indexedColorTs(s, d, "uniform", 64, "pattern", 75), (s, d) => indexedColor(s, d, "uniform", 64, "pattern", 75)],
];
for (const [name, ts, route] of timed) {
  await wasm.use(null);
  let tsBest = Infinity;
  for (let r = 0; r < 2; r++) {
    const d = blank(huge.width, huge.height);
    const t0 = performance.now();
    ts(huge, d);
    tsBest = Math.min(tsBest, performance.now() - t0);
  }
  await wasm.use(bytes);
  let modBest = Infinity;
  for (let r = 0; r < 2; r++) {
    const d = blank(huge.width, huge.height);
    const t0 = performance.now();
    route(huge, d);
    modBest = Math.min(modBest, performance.now() - t0);
  }
  console.log(`2048 × 2048 ${name}: TypeScript ${tsBest.toFixed(1)} ms, module ${modBest.toFixed(1)} ms`);
}

if (failures === 0) console.log("modeWasm: all checks pass");
else console.log(`modeWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
