// Checks raster.wasm (rust/src/filters_distort.rs, module 34, ops 3401 to 3407) against the TypeScript bodies in
// distort.ts (pinchTs, polarTs, rippleTs, spherizeTs, twirlTs, waveTs, zigzagTs), with the module off while the TypeScript
// runs. Made-up pictures of sizes 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and 64 × 48, three pictures each; the
// destination starts as 77 everywhere. Every option the dialogs offer: Pinch's amounts, Polar's two types, Ripple's sizes
// and amounts, Spherize's modes and amounts, Twirl's angles, Wave's generators, types, wavelengths, amplitudes, seeds and
// edges (the shifts come from waveShifts, the same arrays for both bodies), ZigZag's ridges, amounts and styles. Plus 512 × 512
// once per function. Every routed call runs with wasm.strict and must reach the module; each output byte is compared with
// Object.is. Then it times each function on a made-up 2048 × 2048 picture, the TypeScript against the module (best of two,
// warm). Run from web/:
//   npx tsx packages/raster/src/filters/distortWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import {
  pinchPass,
  pinchTs,
  polarPass,
  polarTs,
  ripplePass,
  rippleTs,
  spherizePass,
  spherizeTs,
  twirlPass,
  twirlTs,
  wavePass,
  waveShifts,
  waveTs,
  zigzagPass,
  zigzagTs,
} from "./distort.ts";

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
  if (op >= 3401 && op <= 3407 && wasm.inUse()) {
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
const rnd = prng(20261225);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** A straight picture: alpha in one of four moods, colours with a hard edge and a gradient, so the warps show. */
function picture(w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const mood = int(0, 3);
  for (let i = 0; i < w * h; i++) {
    let a: number;
    if (mood === 0) a = rnd() < 0.5 ? 0 : 255;
    else if (mood === 1) a = 255;
    else if (mood === 2) a = int(1, 254);
    else a = rnd() < 0.3 ? int(0, 255) : int(1, 254);
    const x = i % w;
    const y = Math.floor(i / w);
    data[i * 4] = (x * 255) / Math.max(1, w - 1);
    data[i * 4 + 1] = rnd() < 0.2 ? int(0, 255) : (y * 255) / Math.max(1, h - 1);
    data[i * 4 + 2] = (x + y) % 2 === 0 ? 30 : 220;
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
function addSet(src: Raster, tag: string): void {
  for (const amount of [-100, -50, 0, 50, 100]) {
    cases.push({ name: `pinch ${tag} ${amount}`, op: 3401, src, ts: (s, d) => pinchTs(s, d, amount / 100), route: (s, d) => pinchPass(s, d, amount) });
  }
  for (const kind of [0, 1]) {
    cases.push({ name: `polar ${tag} ${kind}`, op: 3402, src, ts: (s, d) => polarTs(s, d, kind), route: (s, d) => polarPass(s, d, kind) });
  }
  for (const amount of [-999, -100, 0, 100, 999]) {
    for (const period of [12, 24, 48]) {
      cases.push({
        name: `ripple ${tag} ${amount} ${period}`,
        op: 3403,
        src,
        ts: (s, d) => rippleTs(s, d, amount, period),
        route: (s, d) => ripplePass(s, d, amount, period),
      });
    }
  }
  for (const amount of [-100, -30, 0, 50, 100]) {
    for (const mode of [0, 1, 2]) {
      cases.push({
        name: `spherize ${tag} ${amount} mode ${mode}`,
        op: 3404,
        src,
        ts: (s, d) => spherizeTs(s, d, amount / 100, mode),
        route: (s, d) => spherizePass(s, d, amount, mode),
      });
    }
  }
  for (const angle of [-999, -90, 0, 50, 999]) {
    cases.push({ name: `twirl ${tag} ${angle}`, op: 3405, src, ts: (s, d) => twirlTs(s, d, angle), route: (s, d) => twirlPass(s, d, angle) });
  }
  for (const gens of [1, 5, 20]) {
    for (const type of ["sine", "triangle", "square"]) {
      for (const seed of [1, 77, 9999]) {
        for (const wrap of [false, true]) {
          const p = { gens, lmin: 10, lmax: 120, amin: 5, amax: 35, sh: 100, sv: 60, type, seed };
          const { dxRow, dyCol } = waveShifts(src.width, src.height, p);
          cases.push({
            name: `wave ${tag} gens ${gens} ${type} seed ${seed} wrap ${wrap}`,
            op: 3406,
            src,
            ts: (s, d) => waveTs(s, d, dxRow, dyCol, wrap),
            route: (s, d) => wavePass(s, d, dxRow, dyCol, wrap),
          });
        }
      }
    }
  }
  for (const ridges of [0, 1, 5, 20]) {
    for (const amount of [-100, 10, 100]) {
      for (const style of [0, 1, 2]) {
        cases.push({
          name: `zigzag ${tag} ridges ${ridges} ${amount} style ${style}`,
          op: 3407,
          src,
          ts: (s, d) => zigzagTs(s, d, ridges, amount, style),
          route: (s, d) => zigzagPass(s, d, ridges, amount, style),
        });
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
console.log(`distort: ${compared} compared, per op ${[...perOp].map(([o, n]) => `${o}: ${n}`).join(", ")}`);
check(compared >= 500, "distort has at least 500 compared cases");

// ---- timing, 2048 × 2048, the TypeScript against the module, best of two warm ----------------------------------------
const huge = picture(2048, 2048);
const waveP = waveShifts(huge.width, huge.height, { gens: 5, lmin: 10, lmax: 120, amin: 5, amax: 35, sh: 100, sv: 100, type: "sine", seed: 1 });
const timed: [string, (s: Raster, d: Raster) => void, (s: Raster, d: Raster) => void][] = [
  ["pinch 50", (s, d) => pinchTs(s, d, 0.5), (s, d) => pinchPass(s, d, 50)],
  ["polar rect to polar", (s, d) => polarTs(s, d, 0), (s, d) => polarPass(s, d, 0)],
  ["ripple 100 medium", (s, d) => rippleTs(s, d, 100, 24), (s, d) => ripplePass(s, d, 100, 24)],
  ["spherize 100 normal", (s, d) => spherizeTs(s, d, 1, 0), (s, d) => spherizePass(s, d, 100, 0)],
  ["twirl 50", (s, d) => twirlTs(s, d, 50), (s, d) => twirlPass(s, d, 50)],
  ["wave 5 sine wrap", (s, d) => waveTs(s, d, waveP.dxRow, waveP.dyCol, true), (s, d) => wavePass(s, d, waveP.dxRow, waveP.dyCol, true)],
  ["zigzag 5 10 around", (s, d) => zigzagTs(s, d, 5, 10, 0), (s, d) => zigzagPass(s, d, 5, 10, 0)],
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

if (failures === 0) console.log("distortWasm: all checks pass");
else console.log(`distortWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
