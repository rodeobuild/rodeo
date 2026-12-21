// Checks raster.wasm (rust/src/filters_pixelate.rs, module 32, ops 3201 to 3206) against the TypeScript bodies in
// pixelate.ts (colorHalftoneTs, crystallizeTs, fragmentTs, mezzotintTs, mosaicTs, pointillizeTs), with the module off
// while the TypeScript runs. Made-up pictures of sizes 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and 64 × 48,
// three pictures each; the destination starts as 77 everywhere. Every option the dialogs offer: halftone radii and
// angle sets, crystallize and pointillize cells, the ten mezzotint types, mosaic cells (1 and up), pointillize's
// background colours. Plus 512 × 512 once per function. Every routed call runs with wasm.strict and must reach the
// module; each output byte is compared with Object.is. Then it times each function on a made-up 2048 × 2048 picture,
// the TypeScript against the module (best of two, warm). Run from web/:
//   npx tsx packages/raster/src/filters/pixelateWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import {
  colorHalftonePass,
  colorHalftoneTs,
  crystallizePass,
  crystallizeTs,
  fragment,
  fragmentTs,
  mezzotintPass,
  mezzotintTs,
  MEZZO_KIND,
  mosaicPass,
  mosaicTs,
  pointillizePass,
  pointillizeTs,
} from "./pixelate.ts";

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
  if (op >= 3201 && op <= 3206 && wasm.inUse()) {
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
const rnd = prng(20261223);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** A straight picture: alpha in one of four moods, colours anywhere, flat runs so the averages differ from the pixels. */
function picture(w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const mood = int(0, 3);
  const base = [int(0, 255), int(0, 255), int(0, 255)];
  for (let i = 0; i < w * h; i++) {
    let a: number;
    if (mood === 0) a = rnd() < 0.5 ? 0 : 255;
    else if (mood === 1) a = 255;
    else if (mood === 2) a = int(1, 254);
    else a = rnd() < 0.3 ? int(0, 255) : int(1, 254);
    for (let c = 0; c < 3; c++) data[i * 4 + c] = rnd() < 0.6 ? base[c] : int(0, 255);
    data[i * 4 + 3] = a;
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

const MEZZO_TYPES: [number, number][] = [
  [MEZZO_KIND.dots, 2],
  [MEZZO_KIND.dots, 4],
  [MEZZO_KIND.grain, 1],
  [MEZZO_KIND.dots, 8],
  [MEZZO_KIND.lines, 4],
  [MEZZO_KIND.lines, 8],
  [MEZZO_KIND.lines, 16],
  [MEZZO_KIND.strokes, 6],
  [MEZZO_KIND.strokes, 12],
  [MEZZO_KIND.strokes, 24],
];
const BACKGROUNDS = [
  { r: 255, g: 255, b: 255 },
  { r: 0, g: 0, b: 0 },
  { r: 12.5, g: 300, b: -4 },
];

const cases: Case[] = [];
function addSet(src: Raster, tag: string): void {
  for (const maxR of [4, 8, 17, 127]) {
    for (const angles of [
      [108, 162, 90, 45],
      [0, 0, 0, 0],
      [30, 60, 90, 120],
      [359.5, 1, 200, -45],
    ] as [number, number, number, number][]) {
      cases.push({
        name: `halftone ${tag} r ${maxR} a ${angles.join(",")}`,
        op: 3201,
        src,
        ts: (s, d) => colorHalftoneTs(s, d, maxR, angles),
        route: (s, d) => colorHalftonePass(s, d, maxR, angles),
      });
    }
  }
  for (const cell of [3, 10, 37, 300]) {
    cases.push({ name: `crystallize ${tag} cell ${cell}`, op: 3202, src, ts: (s, d) => crystallizeTs(s, d, cell), route: (s, d) => crystallizePass(s, d, cell) });
  }
  cases.push({ name: `fragment ${tag}`, op: 3203, src, ts: fragmentTs, route: fragment });
  for (const [kind, size] of MEZZO_TYPES) {
    cases.push({ name: `mezzotint ${tag} kind ${kind} size ${size}`, op: 3204, src, ts: (s, d) => mezzotintTs(s, d, kind, size), route: (s, d) => mezzotintPass(s, d, kind, size) });
  }
  for (const cell of [1, 2, 3, 7, 10, 200]) {
    cases.push({ name: `mosaic ${tag} cell ${cell}`, op: 3205, src, ts: (s, d) => mosaicTs(s, d, cell), route: (s, d) => mosaicPass(s, d, cell) });
  }
  for (const cell of [3, 5, 17, 300]) {
    for (const bg of BACKGROUNDS) {
      cases.push({
        name: `pointillize ${tag} cell ${cell} bg ${bg.r},${bg.g},${bg.b}`,
        op: 3206,
        src,
        ts: (s, d) => pointillizeTs(s, d, cell, bg),
        route: (s, d) => pointillizePass(s, d, cell, bg),
      });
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
const perOp = new Map<number, number>();
for (let k = 0; k < cases.length; k++) {
  const c = cases[k];
  const d = blank(c.src.width, c.src.height);
  const before = moduleCalls;
  c.route(c.src, d);
  check(moduleCalls === before + 1, `${c.name} reached the module`);
  check(sameBytes(d.data, want[k]), `${c.name} matches the TypeScript`);
  perOp.set(c.op, (perOp.get(c.op) ?? 0) + 1);
  compared++;
}
console.log(`pixelate: ${compared} compared, per op ${[...perOp].map(([o, n]) => `${o}: ${n}`).join(", ")}`);
check(compared >= 500, "pixelate has at least 500 compared cases");

// ---- timing, 2048 × 2048, the TypeScript against the module, best of two warm ----------------------------------------
const huge = picture(2048, 2048);
const timed: [string, (s: Raster, d: Raster) => void, (s: Raster, d: Raster) => void][] = [
  ["halftone r 8", (s, d) => colorHalftoneTs(s, d, 8, [108, 162, 90, 45]), (s, d) => colorHalftonePass(s, d, 8, [108, 162, 90, 45])],
  ["crystallize 10", (s, d) => crystallizeTs(s, d, 10), (s, d) => crystallizePass(s, d, 10)],
  ["fragment", fragmentTs, fragment],
  ["mezzotint medium dots", (s, d) => mezzotintTs(s, d, MEZZO_KIND.dots, 4), (s, d) => mezzotintPass(s, d, MEZZO_KIND.dots, 4)],
  ["mosaic 10", (s, d) => mosaicTs(s, d, 10), (s, d) => mosaicPass(s, d, 10)],
  ["pointillize 5", (s, d) => pointillizeTs(s, d, 5, BACKGROUNDS[0]), (s, d) => pointillizePass(s, d, 5, BACKGROUNDS[0])],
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

if (failures === 0) console.log("pixelateWasm: all checks pass");
else console.log(`pixelateWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
