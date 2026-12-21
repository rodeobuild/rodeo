// Checks raster.wasm (rust/src/filters_other.rs, module 35, ops 3501 to 3505) against the TypeScript bodies in other.ts
// (customTs, highPassTs, hsbTs, morphTs, offsetTs), with the module off while the TypeScript runs (highPassPass with the
// module off is the TypeScript blur and combination). Made-up pictures of sizes 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9,
// 33 × 21 and 64 × 48, three pictures each; the destination starts as 77 everywhere. Every option the dialogs offer: Custom's
// grids, scales and offsets; High Pass's radii; HSB and HSL; Maximum and Minimum with square and round shapes and radii 1 to 7;
// Offset's shifts (inside, past the edges and wider than the picture) in all three modes. Plus 512 × 512 once per function.
// Every routed call runs with wasm.strict and must reach the module; each output byte is compared with Object.is. Then it
// times each function on a made-up 2048 × 2048 picture, the TypeScript against the module (best of two, warm). Run from web/:
//   npx tsx packages/raster/src/filters/otherWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import { customPass, customTs, highPassPass, highPassTs, hsbPass, hsbTs, morphPass, morphTs, offsetPass, offsetTs } from "./other.ts";
import { gaussianBlur, fromPremul, toPremul } from "./convolve.ts";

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
  if (op >= 3501 && op <= 3505 && wasm.inUse()) {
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
const rnd = prng(20261226);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** A straight picture: alpha in one of four moods, colours anywhere, some hard edges and some clear runs. */
function picture(w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const mood = int(0, 3);
  for (let i = 0; i < w * h; i++) {
    let a: number;
    if (mood === 0) a = rnd() < 0.5 ? 0 : 255;
    else if (mood === 1) a = 255;
    else if (mood === 2) a = int(1, 254);
    else a = rnd() < 0.3 ? int(0, 255) : int(1, 254);
    const bright = rnd() < 0.5;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = bright ? int(180, 255) : int(0, 90);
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

const GRIDS: number[][] = [
  Array.from({ length: 25 }, (_, i) => (i === 12 ? 1 : 0)),
  Array.from({ length: 25 }, () => int(-9, 9)),
  Array.from({ length: 25 }, () => int(-999, 999)),
  Array.from({ length: 25 }, (_, i) => (i % 7) - 3),
];

const cases: Case[] = [];
function addSet(src: Raster, tag: string): void {
  for (const grid of GRIDS) {
    for (const scale of [1, 3, 9999]) {
      for (const offset of [-9999, 0, 128]) {
        cases.push({
          name: `custom ${tag} grid ${grid[0]} scale ${scale} offset ${offset}`,
          op: 3501,
          src,
          ts: (s, d) => customTs(s, d, grid, scale, offset),
          route: (s, d) => customPass(s, d, grid, scale, offset),
        });
      }
    }
  }
  for (const radius of [0.1, 1, 3, 10]) {
    cases.push({ name: `high pass ${tag} r ${radius}`, op: 3502, src, ts: (s, d) => highPassPass(s, d, radius), route: (s, d) => highPassPass(s, d, radius) });
  }
  for (const hsl of [false, true]) {
    cases.push({ name: `hsb ${tag} hsl ${hsl}`, op: 3503, src, ts: (s, d) => hsbTs(s, d, hsl), route: (s, d) => hsbPass(s, d, hsl) });
  }
  for (const r of [1, 2, 3, 7]) {
    for (const isMax of [true, false]) {
      for (const round of [false, true]) {
        cases.push({
          name: `morph ${tag} r ${r} max ${isMax} round ${round}`,
          op: 3504,
          src,
          ts: (s, d) => morphTs(s, d, r, isMax, round),
          route: (s, d) => morphPass(s, d, r, isMax, round),
        });
      }
    }
  }
  for (const [dx, dy] of [
    [0, 0],
    [1, -1],
    [3, 2],
    [-17, 40],
  ] as [number, number][]) {
    for (const mode of [0, 1, 2]) {
      cases.push({
        name: `offset ${tag} ${dx},${dy} mode ${mode}`,
        op: 3505,
        src,
        ts: (s, d) => offsetTs(s, d, dx, dy, mode),
        route: (s, d) => offsetPass(s, d, dx, dy, mode),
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
console.log(`other: ${compared} compared, per op ${[...perOp].map(([o, n]) => `${o}: ${n}`).join(", ")}`);
check(compared >= 500, "other has at least 500 compared cases");

// ---- timing, 2048 × 2048, the TypeScript against the module, best of two warm ----------------------------------------
const huge = picture(2048, 2048);
const grid5 = GRIDS[1];
const timed: [string, (s: Raster, d: Raster) => void, (s: Raster, d: Raster) => void][] = [
  ["custom 5 × 5", (s, d) => customTs(s, d, grid5, 3, 0), (s, d) => customPass(s, d, grid5, 3, 0)],
  [
    "high pass r 10",
    (s, d) => {
      const blur = fromPremul(gaussianBlur(toPremul(s), s.width, s.height, 10), s.width, s.height).data;
      highPassTs(s, d, blur);
    },
    (s, d) => highPassPass(s, d, 10),
  ],
  ["hsb", (s, d) => hsbTs(s, d, false), (s, d) => hsbPass(s, d, false)],
  ["maximum square r 5", (s, d) => morphTs(s, d, 5, true, false), (s, d) => morphPass(s, d, 5, true, false)],
  ["minimum round r 5", (s, d) => morphTs(s, d, 5, false, true), (s, d) => morphPass(s, d, 5, false, true)],
  ["offset wrap 37,-12", (s, d) => offsetTs(s, d, 37, -12, 2), (s, d) => offsetPass(s, d, 37, -12, 2)],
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

if (failures === 0) console.log("otherWasm: all checks pass");
else console.log(`otherWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
