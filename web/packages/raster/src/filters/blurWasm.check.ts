// Checks raster.wasm (rust/src/filters_blur.rs, module 30, ops 3001 to 3005) against the TypeScript bodies in
// blur.ts (averageFillTs, motionBlurTs, radialBlurTs, edgeAwareBlurTs, edgeMapTs), with the module off while the
// TypeScript runs, so its toPremul and writeStraight are the TypeScript's too. Made-up pictures of sizes 1 × 1, 1 × 9,
// 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and 64 × 48, every option the dialogs offer (motion angles and distances, radial
// amounts, spin and zoom, sample counts, centres, Smart and Surface Blur's radii, thresholds and qualities, Edge Only and
// Overlay Edge), plus 512 × 512 for each function. Every routed call runs with wasm.strict (a trap or hand-off throws)
// and must reach the module; each output byte is compared with Object.is. Then it times each function on a made-up
// 2048 × 2048 picture, the TypeScript against the module (best of two, warm). Run from web/:
//   npx tsx packages/raster/src/filters/blurWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import {
  averageFill,
  averageFillTs,
  edgeAwareBlur,
  edgeAwareBlurTs,
  edgeMap,
  edgeMapTs,
  motionBlur,
  motionBlurTs,
  radialBlur,
  radialBlurTs,
} from "./blur.ts";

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
  if (op >= 3001 && op <= 3005 && wasm.inUse()) {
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
const rnd = prng(20261221);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** A straight picture: alpha in one of four moods, colours anywhere 0 to 255, some clear, some opaque. */
function picture(w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const mood = int(0, 3);
  for (let i = 0; i < w * h; i++) {
    let a: number;
    if (mood === 0) a = rnd() < 0.5 ? 0 : 255;
    else if (mood === 1) a = 255;
    else if (mood === 2) a = int(1, 254);
    else a = rnd() < 0.3 ? int(0, 255) : int(1, 254);
    for (let c = 0; c < 3; c++) data[i * 4 + c] = rnd() < 0.5 ? int(0, 255) : int(0, 40) * 6;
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

const cases: Case[] = [];
for (const [w, h] of SIZES) {
  const src = picture(w, h);
  const tag = `${w}×${h}`;
  cases.push({ name: `average ${tag}`, op: 3001, src, ts: averageFillTs, route: averageFill });
  for (const angle of [-90, -30, 0, 45, 90]) {
    for (const distance of [1, 7, 40, 150]) {
      cases.push({
        name: `motion ${tag} ${angle}° ${distance}`,
        op: 3002,
        src,
        ts: (s, d) => motionBlurTs(s, d, angle, distance),
        route: (s, d) => motionBlur(s, d, angle, distance),
      });
    }
  }
  for (const amount of [1, 10, 100]) {
    for (const spin of [true, false]) {
      for (const n of [4, 10, 24]) {
        for (const [cx, cy] of [
          [50, 50],
          [0, 0],
          [100, 100],
          [37, 81],
        ] as [number, number][]) {
          cases.push({
            name: `radial ${tag} amount ${amount} spin ${spin} n ${n} c ${cx},${cy}`,
            op: 3003,
            src,
            ts: (s, d) => radialBlurTs(s, d, amount, spin, n, cx, cy),
            route: (s, d) => radialBlur(s, d, amount, spin, n, cx, cy),
          });
        }
      }
    }
  }
  for (const radius of [0.1, 1, 3, 12.5, 100]) {
    for (const quality of [1, 2]) {
      for (const threshold of [0.1, 25, 255]) {
        cases.push({
          name: `edge ${tag} r ${radius} q ${quality} t ${threshold}`,
          op: 3004,
          src,
          ts: (s, d) => edgeAwareBlurTs(s, d, radius, threshold, quality),
          route: (s, d) => edgeAwareBlur(s, d, radius, threshold, quality),
        });
      }
    }
  }
  for (const base of [0, 128]) {
    cases.push({ name: `edge map ${tag} base ${base}`, op: 3005, src, ts: (s, d) => edgeMapTs(s, d, base), route: (s, d) => edgeMap(s, d, base) });
  }
}

// 512 × 512 once for each function, at options a dialog would give
const big = picture(512, 512);
cases.push({ name: "average 512", op: 3001, src: big, ts: averageFillTs, route: averageFill });
cases.push({ name: "motion 512 30° 25", op: 3002, src: big, ts: (s, d) => motionBlurTs(s, d, 30, 25), route: (s, d) => motionBlur(s, d, 30, 25) });
cases.push({ name: "radial 512 spin 10 n 10", op: 3003, src: big, ts: (s, d) => radialBlurTs(s, d, 10, true, 10, 50, 50), route: (s, d) => radialBlur(s, d, 10, true, 10, 50, 50) });
cases.push({ name: "edge 512 r 3 q 1 t 25", op: 3004, src: big, ts: (s, d) => edgeAwareBlurTs(s, d, 3, 25, 1), route: (s, d) => edgeAwareBlur(s, d, 3, 25, 1) });
cases.push({ name: "edge map 512 base 128", op: 3005, src: big, ts: (s, d) => edgeMapTs(s, d, 128), route: (s, d) => edgeMap(s, d, 128) });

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
let changed = 0;
const perOp = new Map<number, number>();
for (let k = 0; k < cases.length; k++) {
  const c = cases[k];
  const d = blank(c.src.width, c.src.height);
  const before = moduleCalls;
  c.route(c.src, d);
  check(moduleCalls === before + 1, `${c.name} reached the module`);
  check(sameBytes(d.data, want[k]), `${c.name} matches the TypeScript`);
  if (!sameBytes(want[k], blank(c.src.width, c.src.height).data)) changed++;
  perOp.set(c.op, (perOp.get(c.op) ?? 0) + 1);
  compared++;
}
console.log(`blur: ${compared} compared (${changed} changed from the fill), per op ${[...perOp].map(([o, n]) => `${o}: ${n}`).join(", ")}`);
check(compared >= 1000, "blur has at least 1,000 compared cases");

// ---- timing, 2048 × 2048, the TypeScript against the module, best of two warm ----------------------------------------
const huge = picture(2048, 2048);
const timed: [string, number, (s: Raster, d: Raster) => void, (s: Raster, d: Raster) => void][] = [
  ["average", 3001, averageFillTs, averageFill],
  ["motion 45° 40", 3002, (s, d) => motionBlurTs(s, d, 45, 40), (s, d) => motionBlur(s, d, 45, 40)],
  ["radial spin 10 n 10", 3003, (s, d) => radialBlurTs(s, d, 10, true, 10, 50, 50), (s, d) => radialBlur(s, d, 10, true, 10, 50, 50)],
  ["edge r 3 q 1 t 25", 3004, (s, d) => edgeAwareBlurTs(s, d, 3, 25, 1), (s, d) => edgeAwareBlur(s, d, 3, 25, 1)],
  ["edge r 100 q 2 t 25", 3004, (s, d) => edgeAwareBlurTs(s, d, 100, 25, 2), (s, d) => edgeAwareBlur(s, d, 100, 25, 2)],
  ["edge map base 128", 3005, (s, d) => edgeMapTs(s, d, 128), (s, d) => edgeMap(s, d, 128)],
];
for (const [name, , ts, route] of timed) {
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

if (failures === 0) console.log("blurWasm: all checks pass");
else console.log(`blurWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
