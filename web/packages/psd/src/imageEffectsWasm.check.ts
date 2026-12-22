// Checks applyEffects in psd.wasm (rust/src/image_effects.rs, op 11) against applyEffectsTs (imageEffects.ts), byte for byte.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/psd/src/imageEffectsWasm.check.ts </dev/null
// Made-up pictures from seeded random numbers: sizes 1 × 1, 1 × 9, 9 × 1, odd sizes up to 45 × 31, and 0 × 0 (empty);
// alpha fully solid, half clear, all clear, and random; effects from a random mix of zero, ±1, ±100, the extremes and
// fractions, with Invert on and off. Each result must equal the TypeScript's pixel for pixel, and the module must not hand
// any of them to the TypeScript. The timings at the end are 4096 × 4096 and 512 × 512, TypeScript against the module
// (median of three, warm), for three sets of effects: the colour effects alone, a blur, and every effect.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { applyEffects, applyEffectsTs, NO_EFFECTS, type ImageEffects } from "./imageEffects.ts";

await wasm.use(readFileSync(new URL("../psd.wasm", import.meta.url)));

// count the module's hand-overs: a made-up picture the module answers must not be handed over
let handed = 0;
const realCall = wasm.call.bind(wasm);
wasm.call = (op: number, input: unknown, options?: unknown) => {
  const r = realCall(op, input, options as never);
  if (op === 11 && r === NO_WASM && wasm.inUse()) handed++;
  return r;
};

let failures = 0;
function report(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sizes: [number, number][] = [
  [0, 0],
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [7, 5],
  [16, 16],
  [33, 17],
  [45, 31],
];
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const levels = [0, 0, 0, 1, -1, 100, -100, 37, -63, 0.5, -0.25, 99.9];

function randomEffects(r: () => number): ImageEffects {
  const slider = () => (r() < 0.4 ? 0 : pick(r, levels));
  const soft = r() < 0.4 ? 0 : pick(r, [1, 10, 50, 100, 0.25, 73]);
  return {
    exposure: slider(),
    contrast: slider(),
    highlights: slider(),
    shadows: slider(),
    saturation: slider(),
    temperature: slider(),
    sharpness: r() < 0.5 ? 0 : pick(r, [1, -1, 100, -100, 30, -30, 0.3, -0.3, 7]),
    sepia: r() < 0.6 ? 0 : pick(r, [0, 100, 50, 3]),
    softEdges: soft,
    invert: r() < 0.3,
  };
}

function picture(r: () => number, w: number, h: number, mode: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < px.length; i += 4) {
    const v = r();
    px[i] = v < 0.1 ? 0 : v < 0.2 ? 255 : Math.floor(r() * 256);
    px[i + 1] = Math.floor(r() * 256);
    px[i + 2] = r() < 0.3 ? px[i] : Math.floor(r() * 256);
    const alpha = mode === 0 ? 255 : mode === 1 ? (r() < 0.5 ? 255 : 0) : mode === 2 ? 0 : r() < 0.2 ? 255 : Math.floor(r() * 256);
    px[i + 3] = alpha;
  }
  return px;
}

function same(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  if (a.length !== b.length) return Math.abs(a.length - b.length) + 1;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

// ---- made-up pictures and effects ----
const r = rng(20261221);
let inputs = 0;
let differences = 0;
for (let round = 0; round < 360; round++) {
  const [w, h] = round < sizes.length ? sizes[round] : pick(r, sizes);
  const mode = round % 4;
  const base = picture(r, w, h, mode);
  const e = round % 9 === 0 ? { ...NO_EFFECTS, invert: true } : randomEffects(r);
  const viaModule = new Uint8ClampedArray(base);
  const viaTs = new Uint8ClampedArray(base);
  applyEffects(viaModule, w, h, e);
  applyEffectsTs(viaTs, w, h, e);
  inputs++;
  const d = same(viaModule, viaTs);
  if (d) differences++;
  if (d && differences < 5) console.log(`  differs at ${w} × ${h}: ${JSON.stringify(e)}`);
}
report(differences === 0, `${inputs} made-up pictures and effect sets, ${differences} differences`);
report(handed === 0, `the module answered every one (${handed} handed to the TypeScript)`);

// the named cases: every effect on its own, at both ends
for (const key of ["exposure", "contrast", "highlights", "shadows", "saturation", "temperature", "sharpness", "sepia", "softEdges"] as const) {
  for (const v of [100, -100, 1, -1]) {
    if (key === "sepia" && v < 0) continue;
    if (key === "softEdges" && v < 0) continue;
    const w = 23;
    const h = 19;
    const base = picture(rng(v * 7 + key.length), w, h, 1);
    const e = { ...NO_EFFECTS, [key]: v };
    const a = new Uint8ClampedArray(base);
    const b = new Uint8ClampedArray(base);
    applyEffects(a, w, h, e);
    applyEffectsTs(b, w, h, e);
    report(same(a, b) === 0, `${key} ${v}`);
  }
}

// ---- timings ----
function median(xs: number[]): number {
  const s = [...xs].sort((p, q) => p - q);
  return s[1];
}
function time(w: number, h: number, e: ImageEffects, label: string): void {
  const base = picture(rng(w + h), w, h, 0);
  const px = new Uint8ClampedArray(base.length);
  const run = (f: (p: Uint8ClampedArray) => void): number[] => {
    const out: number[] = [];
    for (let k = 0; k < 3; k++) {
      px.set(base);
      const t0 = performance.now();
      f(px);
      out.push(performance.now() - t0);
    }
    return out;
  };
  run((p) => applyEffects(p, w, h, e));
  const ts = median(run((p) => applyEffectsTs(p, w, h, e)));
  const mod = median(run((p) => applyEffects(p, w, h, e)));
  console.log(`${label} ${w} × ${h}: TypeScript ${ts.toFixed(1)} ms, module ${mod.toFixed(1)} ms (${(ts / mod).toFixed(2)} times faster)`);
}
const colour: ImageEffects = { ...NO_EFFECTS, exposure: 20, contrast: 15, highlights: 10, shadows: -10, saturation: 25, temperature: 10 };
const blur: ImageEffects = { ...NO_EFFECTS, sharpness: -60 };
const every: ImageEffects = { exposure: 20, contrast: 20, highlights: 10, shadows: 10, saturation: 20, temperature: 10, sharpness: -60, sepia: 10, softEdges: 20, invert: false };
for (const [w, h] of [
  [4096, 4096],
  [512, 512],
] as const) {
  time(w, h, colour, "colour");
  time(w, h, blur, "blur");
  time(w, h, every, "every effect");
}

console.log(failures ? `imageEffects wasm: ${failures} failures` : "imageEffects wasm: all checks passed");
if (failures) process.exit(1);

// the tone paths: a table of each channel's bytes when no step mixes the channels (separable), and the pixel loop with
// Highlights or Shadows, Saturation and Sepia each in or out (the mixed paths), with and without Invert, at extremes
const pathSets: ImageEffects[] = [];
for (const invert of [false, true])
  for (const [exposure, contrast, temperature] of [
    [0, 0, 0],
    [100, -100, 100],
    [-100, 100, -100],
    [37, -62, 9],
    [-1, 1, 1],
  ])
    pathSets.push({ ...NO_EFFECTS, exposure, contrast, temperature, invert }); // separable
for (const invert of [false, true])
  for (const [highlights, shadows, saturation, sepia] of [
    [100, 0, 0, 0],
    [0, -100, 0, 0],
    [40, -30, 0, 0],
    [0, 0, 100, 0],
    [0, 0, -100, 0],
    [0, 0, 0, 100],
    [60, 0, 30, 0],
    [0, -50, 0, 50],
    [20, 20, -40, 70],
    [0, 0, NaN, 0],
    [1, 0, 1, 0],
  ])
    pathSets.push({ ...NO_EFFECTS, exposure: 15, contrast: -20, temperature: -15, highlights, shadows, saturation, sepia, invert });
let pathDiffs = 0;
let pathCases = 0;
for (const e of pathSets)
  for (let mode = 0; mode < 4; mode++) {
    const w = 37;
    const h = 29;
    const base = picture(rng(pathCases * 13 + 5), w, h, mode);
    const a = new Uint8ClampedArray(base);
    const b = new Uint8ClampedArray(base);
    applyEffects(a, w, h, e);
    applyEffectsTs(b, w, h, e);
    pathCases++;
    if (same(a, b)) pathDiffs++;
  }
report(pathDiffs === 0, `${pathCases} tone-path cases (separable, and each mixed set), ${pathDiffs} differences`);
