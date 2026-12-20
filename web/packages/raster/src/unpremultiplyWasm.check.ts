// Checks raster.wasm (rust/src/picture_pass.rs, module 19, op 1906) against unpremultiplyTs (unpremultiply.ts), the
// TypeScript body of render/passes.ts's unpremultiply, and against unpremultiplyMain (unpremultiplyMain.ref.ts, main's
// frozen copy). Seeded made-up premultiplied pictures: sizes 0 × 0 to 36 × 28 and odd ones; alphas all 0, all 255,
// full range 1 to 254, mixed; colours above their alpha (clamped), halves that round to even, zero colours. The routed
// export runs with wasm.strict, so a trap or hand-off throws; every whole-pixel case must reach the module. Then it times
// both bodies on a made-up 1024 × 768 picture (best of three, warm). Run from web/:
//   npx tsx packages/raster/src/unpremultiplyWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { unpremultiply, unpremultiplyTs } from "./unpremultiply.ts";
import { unpremultiplyMain } from "./unpremultiplyMain.ref.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 1906 && wasm.inUse()) {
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

/** A premultiplied picture of `px` pixels: alpha in one of four moods, colours sometimes past their alpha. */
function picture(px: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(px * 4);
  const mood = int(0, 3);
  for (let i = 0; i < px; i++) {
    let a: number;
    if (mood === 0) a = 0;
    else if (mood === 1) a = 255;
    else if (mood === 2) a = int(1, 254);
    else a = rnd() < 0.3 ? int(0, 255) : int(1, 254);
    const over = rnd() < 0.2;
    for (let c = 0; c < 3; c++) d[i * 4 + c] = over ? int(0, 255) : int(0, Math.max(a, 0));
    d[i * 4 + 3] = a;
  }
  return d;
}

const SIZES: [number, number][] = [
  [0, 0],
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [3, 5],
  [8, 8],
  [17, 9],
  [36, 28],
  [25, 31],
];
function randomPixels(): number {
  return rnd() < 0.5 ? SIZES[int(0, SIZES.length - 1)][0] * SIZES[int(0, SIZES.length - 1)][1] : int(1, 36 * 28);
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

// ---- 1,500 pictures, whole pixels: the module against the TypeScript and main's frozen copy ---------------------
let compared = 0;
let moved = 0;
for (let k = 0; k < 1500; k++) {
  const px = randomPixels();
  const src = picture(px);
  const want = new Uint8ClampedArray(src);
  unpremultiplyTs(want);
  const main = new Uint8ClampedArray(src);
  unpremultiplyMain(main);
  const got = new Uint8ClampedArray(src);
  const before = moduleCalls;
  unpremultiply(got);
  check(moduleCalls === before + 1, `unpremultiply case ${k} reached the module`);
  check(sameBytes(got, want), `unpremultiply case ${k} (${px} pixels) matches the TypeScript`);
  check(sameBytes(want, main), `unpremultiply case ${k} (${px} pixels) matches main's copy`);
  if (!sameBytes(got, src)) moved++;
  compared++;
}
console.log(`unpremultiply: ${compared} compared (${moved} changed)`);
check(compared >= 1000, "unpremultiply has at least 1,000 compared cases");

// ---- halves and clamping, by hand: 1 at alpha 2 is 127.5 (even: 128), 3 at alpha 2 is 382.5 (clamped to 255) -----
const hand = new Uint8ClampedArray([1, 3, 0, 2, 5, 7, 9, 3, 255, 255, 255, 0]);
const handWant = new Uint8ClampedArray(hand);
unpremultiplyTs(handWant);
const handGot = new Uint8ClampedArray(hand);
unpremultiply(handGot);
check(sameBytes(handGot, handWant), "halves and clamping match the TypeScript");
check(handGot[0] === 128 && handGot[1] === 255, "1 at alpha 2 rounds to 128 and 3 at alpha 2 clamps to 255");

// ---- empty and non-whole pictures: the empty one reaches the module, the odd one is the TypeScript's -------------
const empty = new Uint8ClampedArray(0);
const beforeEmpty = moduleCalls;
unpremultiply(empty);
check(empty.length === 0 && moduleCalls === beforeEmpty + 1, "an empty picture reaches the module and stays empty");
const odd = new Uint8ClampedArray([10, 20, 30, 40, 50]);
const oddWant = new Uint8ClampedArray(odd);
unpremultiplyTs(oddWant);
const oddGot = new Uint8ClampedArray(odd);
const beforeOdd = moduleCalls;
unpremultiply(oddGot);
check(moduleCalls === beforeOdd, "a picture that is not whole pixels is not handed over");
check(sameBytes(oddGot, oddWant), "a picture that is not whole pixels matches the TypeScript");

console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);

// ---- timing: a made-up 1024 × 768 picture, best of three, warm ----------------------------------------------------
const big = picture(1024 * 768);
function time(fn: (d: Uint8ClampedArray) => void): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const d = new Uint8ClampedArray(big);
    const t0 = performance.now();
    fn(d);
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
time(unpremultiply);
const tsMs = time(unpremultiplyTs);
const wasmMs = time(unpremultiply);
console.log(`1024 x 768 timing: TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms (best of three, warm)`);
if (failures > 0) process.exit(1);
