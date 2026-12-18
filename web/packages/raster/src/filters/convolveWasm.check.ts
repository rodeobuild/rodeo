// Checks raster.wasm (the Rust in ../../rust, module 0: convolve.rs) against convolve.ts's TypeScript bodies: the same
// Float32Array to the bit (NaN as NaN, -0 as -0), on seeded random buffers of many sizes and on edge parameters (radius
// 0, a huge radius, fractions, NaN, an empty kernel). Run from web/:
//   npx tsx packages/raster/src/filters/convolveWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import {
  boxBlur,
  boxBlurTs,
  convolve3x3,
  convolve3x3Ts,
  convolveSeparable,
  convolveSeparableTs,
  gaussianBlur,
  gaussianBlurTs,
  type Buf,
} from "./convolve.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- helpers ------------------------------------------------------------------------------------------------------

/** a seeded generator (mulberry32), so every run checks the same inputs */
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
const rnd = prng(1208);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up premultiplied picture: whole colours, fractions, zeros and full alpha, as toPremul makes them */
function randBuf(w: number, h: number): Buf {
  const b = new Float32Array(w * h * 4);
  for (let i = 0; i < b.length; i += 4) {
    const a = rnd() < 0.2 ? 0 : rnd() < 0.3 ? 255 : int(256);
    const k = a / 255;
    b[i] = int(256) * k;
    b[i + 1] = rnd() < 0.5 ? int(256) * k : rnd() * 255 * k;
    b[i + 2] = int(256) * k;
    b[i + 3] = a;
  }
  return b;
}

/** the first index where two Float32Arrays differ (NaN equal to NaN, -0 apart from 0), or -1 */
function firstDiff(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

/** Compares the module (strict: a fallback or a trap fails) with the TypeScript body, and counts the case. */
function compare(what: string, rust: () => unknown, ts: () => Buf): void {
  cases++;
  let r: unknown;
  try {
    r = rust();
  } catch (e) {
    check(false, `${what}: the module threw ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const t = ts();
  const i = firstDiff(r as Float32Array, t);
  if (i !== -1) check(false, `${what}: differs at ${i} (${(r as Float32Array)[i]} against ${t[i]})`);
  else check(true, what);
}

// The edge cases checked, one dimension set each: 1 × 1, a single row and column, odd sizes, a picture past one
// workgroup of the TypeScript's loops, and 513 × 257.
const SIZES: readonly (readonly [number, number])[] = [
  [1, 1],
  [1, 7],
  [7, 1],
  [2, 2],
  [3, 5],
  [31, 17],
  [64, 9],
  [513, 257],
];

// ---- gaussianBlur (op 1) ------------------------------------------------------------------------------------------

const SIGMAS = [0, -1, 0.3, 0.5, 1, 1.7, 2.5, 4, 10, 37.5, NaN];
for (const [w, h] of SIZES) {
  const buf = randBuf(w, h);
  for (const s of SIGMAS) {
    compare(`gaussianBlur ${w}×${h} sigma ${s}`, () => wasm.strict(1, [buf, w, h, s]), () => gaussianBlurTs(buf, w, h, s));
  }
}

// ---- boxBlur (op 2) -----------------------------------------------------------------------------------------------

const RADII = [0, 1, 2, 3, 7, 0.5, 1.5, -1, NaN];
for (const [w, h] of SIZES) {
  const buf = randBuf(w, h);
  for (const rx of RADII) {
    for (const ry of [0, 2, NaN]) {
      compare(`boxBlur ${w}×${h} rx ${rx} ry ${ry}`, () => wasm.strict(2, [buf, w, h, rx, ry]), () => boxBlurTs(buf, w, h, rx, ry));
    }
  }
}
// a huge radius (past the picture on every side: the window is the whole line, edges repeated)
{
  const buf = randBuf(9, 6);
  compare("boxBlur 9×6 radius 1000", () => wasm.strict(2, [buf, 9, 6, 1000, 1000]), () => boxBlurTs(buf, 9, 6, 1000, 1000));
  const one = randBuf(1, 1);
  compare("boxBlur 1×1 radius 1e6", () => wasm.strict(2, [one, 1, 1, 1e6, 1e6]), () => boxBlurTs(one, 1, 1, 1e6, 1e6));
}

// ---- convolveSeparable (op 3) -------------------------------------------------------------------------------------

const KERNELS: readonly (readonly number[])[] = [
  [1],
  [0.25, 0.5, 0.25],
  [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16],
  [0.1, 0.2, 0.4, 0.2, 0.1, 0.05, 0.05],
  [0.5, 0.5, 0, 0],
  [],
  [0.2, NaN, 0.2],
];
for (const [w, h] of SIZES) {
  const buf = randBuf(w, h);
  for (const k of KERNELS) {
    compare(`convolveSeparable ${w}×${h} kernel of ${k.length}`, () => wasm.strict(3, [buf, w, h, k]), () => convolveSeparableTs(buf, w, h, k));
  }
}

// ---- convolve3x3 (op 4) -------------------------------------------------------------------------------------------

const K9: readonly (readonly number[])[] = [
  [0, -1, 0, -1, 5, -1, 0, -1, 0],
  [1, 2, 1, 2, 4, 2, 1, 2, 1],
  [-1, -1, -1, -1, 8, -1, -1, -1, -1],
  [0, 0, 0, 0, 1, 0, 0, 0, 0],
  [1, 2, 3],
];
for (const [w, h] of SIZES) {
  const buf = randBuf(w, h);
  for (const k of K9) {
    for (const div of [1, 16, 0.5, 0, NaN]) {
      compare(`convolve3x3 ${w}×${h} kernel of ${k.length} divided by ${div}`, () => wasm.strict(4, [buf, w, h, k, div]), () => convolve3x3Ts(buf, w, h, k, div));
    }
  }
}

// ---- the routed functions (index of convolve.ts) agree with the module and with no module --------------------------

{
  const buf = randBuf(64, 48);
  const routedG = gaussianBlur(buf, 64, 48, 2.5);
  compare("gaussianBlur (routed) 64×48 sigma 2.5", () => routedG, () => gaussianBlurTs(buf, 64, 48, 2.5));
  const routedB = boxBlur(buf, 64, 48, 3, 2);
  compare("boxBlur (routed) 64×48 radii 3, 2", () => routedB, () => boxBlurTs(buf, 64, 48, 3, 2));
  const k = [0.25, 0.5, 0.25];
  const routedS = convolveSeparable(buf, 64, 48, k);
  compare("convolveSeparable (routed) 64×48", () => routedS, () => convolveSeparableTs(buf, 64, 48, k));
  const routedC = convolve3x3(buf, 64, 48, K9[0]!, 1);
  compare("convolve3x3 (routed) 64×48", () => routedC, () => convolve3x3Ts(buf, 64, 48, K9[0]!, 1));
  // a picture the module does not take (a length that is not w × h × 4) stays in the TypeScript
  const odd = new Float32Array(10);
  check(gaussianBlur(odd, 2, 2, 1).length === 10 && boxBlur(odd, 2, 2, 1, 1).length === 10, "a buffer of the wrong length goes to the TypeScript");
}

// ---- timings: 2048 × 2048, the TypeScript against the module ----------------------------------------------------------

{
  const w = 2048;
  const h = 2048;
  const buf = randBuf(w, h);
  const time = (f: () => unknown): number => {
    f();
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const tsMs = time(() => gaussianBlurTs(buf, w, h, 3));
  const wasmMs = time(() => wasm.strict(1, [buf, w, h, 3]));
  console.log(`gaussianBlur 2048×2048 sigma 3 (warm, one run): TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
  const tsC = time(() => convolve3x3Ts(buf, w, h, K9[1]!, 16));
  const wasmC = time(() => wasm.strict(4, [buf, w, h, K9[1]!, 16]));
  console.log(`convolve3x3 2048×2048 (warm, one run): TypeScript ${tsC.toFixed(1)} ms, module ${wasmC.toFixed(1)} ms`);
  check(true, "timings printed");
}

console.log(`${cases} cases compared`);
console.log(failures === 0 ? "convolveWasm.check: all checks passed" : `convolveWasm.check: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
