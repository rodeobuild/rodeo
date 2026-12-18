// Checks raster.wasm (the Rust in ../../rust, colour_scalars.rs, module 9) against the TypeScript bodies in adjust/color.ts:
// rgbToHslTs, hslToRgbTs, rangeWeightsTs, chromaOfTs, smoothstepTs, noiseAtTs and boxBlurTs, on seeded made-up numbers:
// the 0 to 255 cube, greys and ties, hues from -720 to 720 degrees, saturations and lightnesses at 0, 0.5, 1 and past
// them, smoothsteps with a equal to b, noise indices negative and fractional, and Float32 pictures of 1×1 to 513×257
// with radii 0, fractions, negatives, and wider than the picture. Values are compared bit for bit (Object.is, so -0
// and NaN count). The check counts the module's calls for ops 901 to 907 and runs them with wasm.strict. Run from web/:
//   npx tsx packages/raster/src/adjust/colourScalarsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import {
  boxBlur,
  boxBlurTs,
  chromaOf,
  chromaOfTs,
  hslToRgb,
  hslToRgbTs,
  noiseAt,
  noiseAtTs,
  rangeWeights,
  rangeWeightsTs,
  rgbToHsl,
  rgbToHslTs,
  smoothstep,
  smoothstepTs,
} from "./color.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
const counted = new Map<number, number>();
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for ops 901 to 907, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 901 && op <= 907) {
    moduleCalls++;
    counted.set(op, (counted.get(op) ?? 0) + 1);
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
const rnd = prng(901);
const int = (n: number): number => Math.floor(rnd() * n);

/** bit-for-bit equality of two lists of numbers (-0 and NaN included) */
function same(what: string, a: ArrayLike<number>, b: ArrayLike<number>): void {
  cases++;
  let i = -1;
  if (a.length !== b.length) i = 0;
  for (let p = 0; i === -1 && p < a.length; p++) if (!Object.is(a[p], b[p])) i = p;
  check(i === -1, `${what}${i === -1 ? "" : ` differs at ${i} (${a[i]} against ${b[i]})`}`);
}

// ---- rgbToHsl and chromaOf ----------------------------------------------------------------------------------------

const rgbs: number[][] = [
  [0, 0, 0],
  [255, 255, 255],
  [128, 128, 128],
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [0, 255, 255],
  [255, 0, 255],
  [10, 10, 200],
  [200, 10, 10],
  [10, 200, 10],
  [7, 200, 9],
];
for (let k = 0; k < 4000; k++) rgbs.push([int(256), int(256), int(256)]);
for (const [r, g, b] of rgbs) {
  same(`rgbToHsl ${r},${g},${b}`, rgbToHsl(r, g, b), rgbToHslTs(r, g, b));
  same(`chromaOf ${r},${g},${b}`, [chromaOf(r, g, b)], [chromaOfTs(r, g, b)]);
}
// fractional channel values, as the callbacks may pass
for (let k = 0; k < 200; k++) {
  const r = rnd() * 255;
  const g = rnd() * 255;
  const b = rnd() * 255;
  same(`rgbToHsl fractional ${k}`, rgbToHsl(r, g, b), rgbToHslTs(r, g, b));
}

// ---- hslToRgb -----------------------------------------------------------------------------------------------------

const hsls: number[][] = [
  [0, 0, 0],
  [0, 0, 0.5],
  [0, 0, 1],
  [120, 1, 0.5],
  [240, 0.5, 0.25],
  [-30, 0.8, 0.7],
  [720, 0.3, 0.9],
  [360, 1, 0.5],
];
for (let k = 0; k < 3000; k++) hsls.push([rnd() * 1440 - 720, rnd() * 1.4, rnd() * 1.2]);
for (const [h, s, l] of hsls) {
  same(`hslToRgb ${h} ${s} ${l}`, hslToRgb(h, s, l), hslToRgbTs(h, s, l));
}

// ---- rangeWeights -------------------------------------------------------------------------------------------------

const hues = [-400, -180, -45, -15, 0, 14.9, 15, 15.1, 30, 45, 59.5, 60, 179.9, 180, 225, 300, 330, 359.9, 360, 720];
for (let k = 0; k < 2000; k++) hues.push(rnd() * 1440 - 720);
for (const hue of hues) {
  const mod = [0, 0, 0, 0, 0, 0];
  const ts = [0, 0, 0, 0, 0, 0];
  rangeWeights(hue, mod);
  rangeWeightsTs(hue, ts);
  same(`rangeWeights ${hue}`, mod, ts);
}

// ---- smoothstep and noiseAt ---------------------------------------------------------------------------------------

for (let k = 0; k < 3000; k++) {
  const a = rnd() * 2 - 0.5;
  const b = k % 7 === 0 ? a : rnd() * 2 - 0.5;
  const x = rnd() * 3 - 1;
  same(`smoothstep ${a} ${b} ${x}`, [smoothstep(a, b, x)], [smoothstepTs(a, b, x)]);
}
for (const [a, b, x] of [
  [0, 0.15, 0],
  [0, 0.15, 0.15],
  [0.6, 0.95, 1],
  [1, 0, 0.5],
]) {
  same(`smoothstep edge ${a} ${b} ${x}`, [smoothstep(a, b, x)], [smoothstepTs(a, b, x)]);
}
const noiseIn = [0, 1, -1, 2, 65535, 2 ** 31, -(2 ** 31), 2 ** 32 + 5, 0.5, -0.5, 123456789];
for (let k = 0; k < 4000; k++) noiseIn.push(int(2 ** 31) - (k % 2 ? 0 : 2 ** 30));
for (const i of noiseIn) {
  same(`noiseAt ${i}`, [noiseAt(i)], [noiseAtTs(i)]);
}

// ---- boxBlur ------------------------------------------------------------------------------------------------------

const sizes: [number, number][] = [
  [1, 1],
  [2, 1],
  [1, 9],
  [5, 3],
  [17, 9],
  [64, 33],
  [127, 40],
  [513, 257],
];
for (const [w, h] of sizes) {
  for (const radius of [0, 0.4, 1, 1.5, 2.5, 7, 100, -3]) {
    const a = new Float32Array(w * h);
    for (let p = 0; p < a.length; p++) a[p] = rnd() < 0.3 ? 0 : rnd() * 255;
    const mod = boxBlur(a, w, h, radius);
    const ts = boxBlurTs(a, w, h, radius);
    check(mod instanceof Float32Array, `boxBlur ${w}×${h} radius ${radius} returns a Float32Array`);
    same(`boxBlur ${w}×${h} radius ${radius}`, mod, ts);
  }
}

check(moduleCalls > 0, "the module ran ops 901 to 907");
for (const op of [901, 902, 903, 904, 905, 906, 907]) check((counted.get(op) ?? 0) > 0, `the module ran op ${op}`);
console.log(`module calls: ${moduleCalls} (${[...counted.entries()].map(([op, n]) => `${op} ${n}`).join(", ")})`);
console.log(`cases: ${cases}`);
console.log(failures === 0 ? `ok, ${cases} cases agree with the TypeScript bodies` : `${failures} failures`);
if (failures > 0) process.exitCode = 1;
