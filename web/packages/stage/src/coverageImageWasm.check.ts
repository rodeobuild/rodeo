// Checks stage.wasm (rust/src/coverage_image.rs, module 3, op 306) against coverageRgbaTs (coverageImage.ts), the TypeScript
// body of the light coverage map's picture (features/theatre/beam/coverageMap.ts's paint), and against paintMain
// (coverageImageMain.ref.ts, main's frozen copy). Seeded made-up lux grids: sizes 1 × 1 to 96 × 64 and odd ones; lux
// with zeros, negatives, tiny and large values, cells above the top, NaN and infinities; tops from zero and negative
// through NaN and infinity to the grid's maximum. The routed export runs strictly, so a trap or a hand-off throws;
// every case must reach the module. Then it times the TypeScript against the module on a 96 × 64 map (best of three,
// warm). Run from web/:
//   npx tsx packages/stage/src/coverageImageWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { coverageRgba, coverageRgbaTs } from "./coverageImage.ts";
import { paintMain } from "./coverageImageMain.ref.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "stage.wasm starts");
console.log(`stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 306 && wasm.inUse()) {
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

const SIZES: [number, number][] = [
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [3, 5],
  [12, 8],
  [17, 9],
  [33, 21],
  [96, 64],
];

/** A lux grid of `n` cells in one of several moods; the top is the grid's largest finite cell most of the time. */
function grid(n: number): { lux: Float32Array; top: number } {
  const lux = new Float32Array(n);
  const mood = int(0, 5);
  for (let i = 0; i < n; i++) {
    let v: number;
    if (mood === 0) v = 0;
    else if (mood === 1) v = rnd() * 1000;
    else if (mood === 2) v = rnd() < 0.5 ? 0 : rnd() * 1e6;
    else if (mood === 3) v = rnd() * 2 - 1;
    else if (mood === 4) v = rnd() * 1e-6;
    else v = rnd() * 300;
    lux[i] = v;
  }
  if (mood === 5 && n > 0) {
    const roll = rnd();
    if (roll < 0.1) lux[int(0, n - 1)] = NaN;
    else if (roll < 0.2) lux[int(0, n - 1)] = Infinity;
    else if (roll < 0.3) lux[int(0, n - 1)] = -Infinity;
  }
  let top = 0;
  for (const v of lux) if (Number.isFinite(v) && v > top) top = v;
  const roll = rnd();
  if (roll < 0.05) top = 0;
  else if (roll < 0.1) top = -top;
  else if (roll < 0.13) top = NaN;
  else if (roll < 0.16) top = Infinity;
  else if (roll < 0.2) top = top * (0.5 + rnd());
  return { lux, top };
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

// ---- 1,200 maps: the module against the TypeScript and main's frozen copy ---------------------------------------------
let compared = 0;
let handedCount = 0;
for (let k = 0; k < 1200; k++) {
  const [cols, rows] = rnd() < 0.6 ? SIZES[int(0, SIZES.length - 1)] : [int(1, 96), int(1, 64)];
  const { lux, top } = grid(cols * rows);
  const want = coverageRgbaTs(lux, top);
  const main = paintMain(lux, top);
  const before = moduleCalls;
  let got: Uint8ClampedArray;
  try {
    got = coverageRgba(lux, top);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedCount++;
      check(false, `coverageRgba case ${k} was handed over`);
      continue;
    }
    throw e;
  }
  check(moduleCalls === before + 1, `coverageRgba case ${k} reached the module`);
  check(got.length === cols * rows * 4 && sameBytes(got, want), `coverageRgba case ${k} (${cols}x${rows}, top ${top}) matches the TypeScript`);
  check(sameBytes(want, main), `coverageRgba case ${k} (${cols}x${rows}, top ${top}) matches main's copy`);
  compared++;
}
console.log(`coverageRgba: ${compared} compared, ${handedCount} handed over`);
check(compared >= 1000, "coverageRgba has at least 1,000 compared cases");

// ---- an empty grid reaches the module and gives no bytes -----------------------------------------------------------------
const emptyBefore = moduleCalls;
const emptyGot = coverageRgba(new Float32Array(0), 1);
check(emptyGot.length === 0 && moduleCalls === emptyBefore + 1, "an empty grid reaches the module and gives no bytes");

// ---- timing: a 96 × 64 map, best of three, warm -----------------------------------------------------------------------
const big = grid(96 * 64);
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let n = 0; n < 200; n++) fn();
    best = Math.min(best, (performance.now() - t0) / 200);
  }
  return best;
}
time(() => coverageRgba(big.lux, big.top));
const tsMs = time(() => coverageRgbaTs(big.lux, big.top));
const wasmMs = time(() => coverageRgba(big.lux, big.top));
console.log(`96 x 64 timing: TypeScript ${tsMs.toFixed(4)} ms, module ${wasmMs.toFixed(4)} ms (best of three, warm, mean of 200)`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
