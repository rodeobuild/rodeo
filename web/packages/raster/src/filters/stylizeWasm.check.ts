// Checks raster.wasm (rust/src/filters_stylize.rs, module 33, ops 3301 to 3308) against the TypeScript bodies in
// stylize.ts (diffuseTs, embossTs, findEdgesTs, oilPaintTs, solarizeTs, tilesTs, traceContourTs, windTs), with the module
// off while the TypeScript runs. Made-up pictures of sizes 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and
// 64 × 48, three pictures each; the destination starts as 77 everywhere. Every option the dialogs offer: Diffuse's four
// modes, Emboss's angles, heights and amounts, Oil Paint's stylization, cleanliness, scale, bristle, lighting, angle and
// shine, Tiles' counts, offsets and fills, Trace Contour's levels and ranges, Wind's methods and directions. Plus 512 × 512
// once per function. Every routed call runs with wasm.strict and must reach the module; each output byte is compared with
// Object.is. Then it times each function on a made-up 2048 × 2048 picture, the TypeScript against the module (best of two,
// warm). Run from web/:
//   npx tsx packages/raster/src/filters/stylizeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import type { Raster, Rgb } from "../types.ts";
import {
  diffusePass,
  diffuseTs,
  embossPass,
  embossTs,
  findEdgesPass,
  findEdgesTs,
  oilPaintPass,
  oilPaintTs,
  solarizePass,
  solarizeTs,
  tilesPass,
  tilesTs,
  traceContourPass,
  traceContourTs,
  TILE_FILL,
  windPass,
  windTs,
  type OilOptions,
} from "./stylize.ts";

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
  if (op >= 3301 && op <= 3308 && wasm.inUse()) {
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
const rnd = prng(20261224);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** A straight picture: alpha in one of four moods, colours anywhere, flat runs and hard edges. */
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
    const x = i % w;
    const edge = x * 2 > w;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = rnd() < 0.5 ? base[c] : edge ? int(200, 255) : int(0, 60);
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

const FG: Rgb = { r: 10, g: 200, b: 255 };
const BG: Rgb = { r: 255, g: 255, b: 255 };
const OIL: OilOptions[] = [
  { stylization: 5, cleanliness: 5, scale: 1, bristle: 5, lighting: true, angle: -60, shine: 1 },
  { stylization: 0.1, cleanliness: 0, scale: 0.1, bristle: 0, lighting: false, angle: 0, shine: 0 },
  { stylization: 10, cleanliness: 10, scale: 10, bristle: 10, lighting: true, angle: 135, shine: 10 },
  { stylization: 2.5, cleanliness: 0.5, scale: 3, bristle: 7.5, lighting: true, angle: 45, shine: 4 },
];

const cases: Case[] = [];
function addSet(src: Raster, tag: string): void {
  for (const mode of [0, 1, 2, 3]) {
    cases.push({ name: `diffuse ${tag} mode ${mode}`, op: 3301, src, ts: (s, d) => diffuseTs(s, d, mode), route: (s, d) => diffusePass(s, d, mode) });
  }
  for (const [angle, height, amount] of [
    [135, 3, 100],
    [-180, 1, 1],
    [0, 100, 500],
    [-45.5, 7, 33.3],
  ]) {
    cases.push({
      name: `emboss ${tag} ${angle} ${height} ${amount}`,
      op: 3302,
      src,
      ts: (s, d) => embossTs(s, d, angle, height, amount),
      route: (s, d) => embossPass(s, d, angle, height, amount),
    });
  }
  cases.push({ name: `find edges ${tag}`, op: 3303, src, ts: findEdgesTs, route: findEdgesPass });
  for (const o of OIL) {
    cases.push({ name: `oil paint ${tag} ${JSON.stringify(o)}`, op: 3304, src, ts: (s, d) => oilPaintTs(s, d, o), route: (s, d) => oilPaintPass(s, d, o) });
  }
  cases.push({ name: `solarize ${tag}`, op: 3305, src, ts: solarizeTs, route: solarizePass });
  for (const n of [1, 2, 10, 99]) {
    for (const offset of [1, 10, 99]) {
      for (const fill of [TILE_FILL.background, TILE_FILL.foreground, TILE_FILL.inverse, TILE_FILL.unaltered]) {
        cases.push({
          name: `tiles ${tag} n ${n} off ${offset} fill ${fill}`,
          op: 3306,
          src,
          ts: (s, d) => tilesTs(s, d, n, offset, fill, FG, BG),
          route: (s, d) => tilesPass(s, d, n, offset, fill, FG, BG),
        });
      }
    }
  }
  for (const [level, lo, hi] of [
    [128, 0, 255],
    [0, 0, 255],
    [255, 0, 255],
    [90, 40, 200],
    [200, 150, 150],
  ]) {
    cases.push({
      name: `trace contour ${tag} ${level} ${lo} ${hi}`,
      op: 3307,
      src,
      ts: (s, d) => traceContourTs(s, d, level, lo, hi),
      route: (s, d) => traceContourPass(s, d, level, lo, hi),
    });
  }
  for (const method of [0, 1, 2]) {
    for (const dir of [1, -1]) {
      cases.push({ name: `wind ${tag} method ${method} dir ${dir}`, op: 3308, src, ts: (s, d) => windTs(s, d, method, dir), route: (s, d) => windPass(s, d, method, dir) });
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
console.log(`stylize: ${compared} compared, per op ${[...perOp].map(([o, n]) => `${o}: ${n}`).join(", ")}`);
check(compared >= 500, "stylize has at least 500 compared cases");

// ---- timing, 2048 × 2048, the TypeScript against the module, best of two warm ----------------------------------------
const huge = picture(2048, 2048);
const timed: [string, (s: Raster, d: Raster) => void, (s: Raster, d: Raster) => void][] = [
  ["diffuse normal", (s, d) => diffuseTs(s, d, 0), (s, d) => diffusePass(s, d, 0)],
  ["emboss", (s, d) => embossTs(s, d, 135, 3, 100), (s, d) => embossPass(s, d, 135, 3, 100)],
  ["find edges", findEdgesTs, findEdgesPass],
  ["oil paint default", (s, d) => oilPaintTs(s, d, OIL[0]), (s, d) => oilPaintPass(s, d, OIL[0])],
  ["solarize", solarizeTs, solarizePass],
  ["tiles 10", (s, d) => tilesTs(s, d, 10, 10, TILE_FILL.background, FG, BG), (s, d) => tilesPass(s, d, 10, 10, TILE_FILL.background, FG, BG)],
  ["trace contour", (s, d) => traceContourTs(s, d, 128, 0, 255), (s, d) => traceContourPass(s, d, 128, 0, 255)],
  ["wind", (s, d) => windTs(s, d, 0, -1), (s, d) => windPass(s, d, 0, -1)],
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

if (failures === 0) console.log("stylizeWasm: all checks pass");
else console.log(`stylizeWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
