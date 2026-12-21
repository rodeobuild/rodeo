// Checks raster.wasm (rust/src/filters_noise.rs, module 31, ops 3101 to 3105) against the TypeScript bodies in noise.ts
// (medianPictureTs, despeckleTs, dustPictureTs, addNoiseTs, reduceNoiseTs), with the module off while the TypeScript
// runs. Made-up pictures of sizes 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and 64 × 48; the destination
// starts as 77 everywhere, so the bytes a pass leaves alone (alpha, for the noise passes) are checked too. Every option
// the dialogs offer: median radii 0 to 9, Dust & Scratches' radii and thresholds, Add Noise's amounts, distributions and
// monochrome, Reduce Noise's strengths, preserve, colour and sharpen. Plus 512 × 512 once per function. Every routed call
// runs with wasm.strict and must reach the module; each output byte is compared with Object.is. Then it times each
// function on a made-up 2048 × 2048 picture, the TypeScript against the module (best of two, warm). Run from web/:
//   npx tsx packages/raster/src/filters/noiseWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import {
  addNoisePass,
  addNoiseTs,
  despeckle,
  despeckleTs,
  dustPicture,
  dustPictureTs,
  medianPicture,
  medianPictureTs,
  reduceNoisePass,
  reduceNoiseTs,
} from "./noise.ts";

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
  if (op >= 3101 && op <= 3105 && wasm.inUse()) {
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
const rnd = prng(20261222);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** A straight picture: alpha in one of four moods, colours anywhere, some flat runs and specks so medians move. */
function picture(w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const mood = int(0, 3);
  const base = [int(0, 255), int(0, 255), int(0, 255), 0];
  for (let i = 0; i < w * h; i++) {
    let a: number;
    if (mood === 0) a = rnd() < 0.5 ? 0 : 255;
    else if (mood === 1) a = 255;
    else if (mood === 2) a = int(1, 254);
    else a = rnd() < 0.3 ? int(0, 255) : int(1, 254);
    const speck = rnd() < 0.15;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = speck ? int(0, 255) : rnd() < 0.6 ? base[c] : int(0, 255);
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

/** One case: the TypeScript body and the routed call, each writing a picture of the source's size. */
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
  // the median returns a new picture, so its case compares the picture it returns
  for (const r of [0, 1, 2, 3, 5, 9]) {
    cases.push({
      name: `median ${tag} r ${r}`,
      op: 3101,
      src,
      ts: (s, d) => d.data.set(medianPictureTs(s, r)),
      route: (s, d) => d.data.set(medianPicture(s, r)),
    });
  }
  cases.push({ name: `despeckle ${tag}`, op: 3102, src, ts: despeckleTs, route: despeckle });
  for (const r of [1, 2, 5]) {
    for (const t of [0, 10, 40, 255]) {
      cases.push({
        name: `dust ${tag} r ${r} t ${t}`,
        op: 3103,
        src,
        ts: (s, d) => dustPictureTs(s, d, r, t),
        route: (s, d) => dustPicture(s, d, r, t),
      });
    }
  }
  for (const amount of [0.1, 12.5, 100, 400]) {
    for (const gaussian of [false, true]) {
      for (const mono of [false, true]) {
        cases.push({
          name: `add noise ${tag} ${amount}% gaussian ${gaussian} mono ${mono}`,
          op: 3104,
          src,
          ts: (s, d) => addNoiseTs(s, d, amount, gaussian, mono),
          route: (s, d) => addNoisePass(s, d, amount, gaussian, mono),
        });
      }
    }
  }
  for (const strength of [0, 6, 10]) {
    for (const preserve of [0, 100]) {
      for (const colour of [0, 100]) {
        for (const sharpen of [0, 100]) {
          cases.push({
            name: `reduce noise ${tag} s ${strength} p ${preserve} c ${colour} sh ${sharpen}`,
            op: 3105,
            src,
            ts: (s, d) => reduceNoiseTs(s, d, strength, preserve, colour, sharpen),
            route: (s, d) => reduceNoisePass(s, d, strength, preserve, colour, sharpen),
          });
        }
      }
    }
  }
}

for (const [w, h] of SIZES) {
  addSet(picture(w, h), `${w}×${h}`);
  addSet(picture(w, h), `${w}×${h} (second picture)`);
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
console.log(`noise: ${compared} compared, per op ${[...perOp].map(([o, n]) => `${o}: ${n}`).join(", ")}`);
check(compared >= 1000, "noise has at least 1,000 compared cases");

// ---- timing, 2048 × 2048, the TypeScript against the module, best of two warm ----------------------------------------
const huge = picture(2048, 2048);
const timed: [string, (s: Raster, d: Raster) => void, (s: Raster, d: Raster) => void][] = [
  ["median r 4", (s, d) => d.data.set(medianPictureTs(s, 4)), (s, d) => d.data.set(medianPicture(s, 4))],
  ["despeckle", despeckleTs, despeckle],
  ["dust r 3 t 25", (s, d) => dustPictureTs(s, d, 3, 25), (s, d) => dustPicture(s, d, 3, 25)],
  ["add noise gaussian mono", (s, d) => addNoiseTs(s, d, 12.5, true, true), (s, d) => addNoisePass(s, d, 12.5, true, true)],
  ["reduce noise 6 60 45 25", (s, d) => reduceNoiseTs(s, d, 6, 60, 45, 25), (s, d) => reduceNoisePass(s, d, 6, 60, 45, 25)],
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

if (failures === 0) console.log("noiseWasm: all checks pass");
else console.log(`noiseWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
