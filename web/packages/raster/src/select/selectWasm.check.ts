// Checks raster.wasm (the Rust in ../../rust, module 1: select.rs) against select/ops.ts's TypeScript bodies: the same
// bytes (and the same Float64s, to the bit) for distanceTo, expand, contract, band, border, smooth, feather and
// combine, on seeded made-up masks of many sizes and on edge parameters (0, fractions, NaN, a huge radius, every
// combining mode, a missing existing mask). Run from web/:
//   npx tsx packages/raster/src/select/selectWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { newMask, type Mask } from "../types.ts";
import {
  band,
  bandTs,
  border,
  borderTs,
  combine,
  combineTs,
  contract,
  contractTs,
  distanceTo,
  distanceToTs,
  expand,
  expandTs,
  feather,
  featherTs,
  smooth,
  smoothTs,
  type SelOp,
} from "./ops.ts";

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
const rnd = prng(2024);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up mask: solid blobs, a few stray pixels, and noise, so edges, holes and islands all occur */
function randMask(w: number, h: number): Mask {
  const m = newMask(w, h);
  const blobs = 1 + int(4);
  for (let b = 0; b < blobs; b++) {
    const cx = int(w);
    const cy = int(h);
    const r = 1 + int(Math.max(2, Math.floor(Math.min(w, h) / 2)));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) m.data[y * w + x] = 255;
      }
    }
  }
  for (let p = 0; p < m.data.length; p++) {
    const v = rnd();
    if (v < 0.05) m.data[p] = 255 - (m.data[p] ?? 0);
    else if (v < 0.08) m.data[p] = int(256);
  }
  return m;
}

/** the first index where two typed arrays differ (NaN equal to NaN, -0 apart from 0), or -1 */
function firstDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

/** Compares the module (strict: a fallback or a trap fails) with the TypeScript body, and counts the case. */
function compare(what: string, rust: () => ArrayLike<number>, ts: () => ArrayLike<number>): void {
  cases++;
  let r: ArrayLike<number>;
  try {
    r = rust();
  } catch (e) {
    check(false, `${what}: the module threw ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const t = ts();
  const i = firstDiff(r, t);
  if (i !== -1) check(false, `${what}: differs at ${i} (${r[i]} against ${t[i]})`);
  else check(true, what);
}

const SIZES: readonly (readonly [number, number])[] = [
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [13, 7],
  [31, 17],
  [64, 48],
  [257, 129],
];

const RADII = [0, 0.5, 1, 2, 3.5, 5, 30, NaN, 1e9];

// ---- distanceTo (op 101) -------------------------------------------------------------------------------------------

for (const [w, h] of SIZES) {
  const seed = randMask(w, h).data;
  compare(`distanceTo ${w}×${h}`, () => wasm.strict(101, [seed, w, h]) as Float64Array, () => distanceToTs(w, h, seed));
  const none = new Uint8Array(w * h);
  compare(`distanceTo ${w}×${h} with no seed (1e10)`, () => wasm.strict(101, [none, w, h]) as Float64Array, () => distanceToTs(w, h, none));
}

// ---- expand (102), contract (103), smooth (106), feather (107), band and border (104) ------------------------------

for (const [w, h] of SIZES) {
  const m = randMask(w, h);
  for (const r of RADII) {
    compare(`expand ${w}×${h} by ${r}`, () => wasm.strict(102, [m.data, w, h, r]) as Uint8Array, () => expandTs(m, r).data);
    compare(`contract ${w}×${h} by ${r}`, () => wasm.strict(103, [m.data, w, h, r]) as Uint8Array, () => contractTs(m, r).data);
  }
  for (const r of [0, 1, 2, 3, 7, 0.4, NaN, -2]) {
    compare(`smooth ${w}×${h} by ${r}`, () => wasm.strict(106, [m.data, w, h, r]) as Uint8Array, () => smoothTs(m, r).data);
  }
  for (const r of [0, -1, 0.5, 1, 3, 10, NaN]) {
    compare(`feather ${w}×${h} by ${r}`, () => wasm.strict(107, [m.data, w, h, r]) as Uint8Array, () => featherTs(m, r).data);
  }
  for (const width of [0, 1, 2, 3.5, 10, NaN]) {
    for (const loc of ["inside", "center", "outside"] as const) {
      compare(`band ${w}×${h} ${loc} width ${width}`, () => wasm.strict(104, [m.data, w, h, width, loc]) as Uint8Array, () => bandTs(m, width, loc).data);
    }
    compare(`border ${w}×${h} width ${width}`, () => wasm.strict(104, [m.data, w, h, width, "center"]) as Uint8Array, () => borderTs(m, width).data);
  }
}

// ---- combine (108) --------------------------------------------------------------------------------------------------

const OPS: readonly SelOp[] = ["new", "add", "subtract", "intersect"];
for (const [w, h] of SIZES) {
  const a = randMask(w, h);
  const b = randMask(w, h);
  for (const op of OPS) {
    compare(`combine ${op} ${w}×${h} with an existing mask`, () => wasm.strict(108, [op, a.data, b.data, w, h]) as Uint8Array, () => combineTs(op, a, b).data);
    compare(`combine ${op} ${w}×${h} with no existing mask`, () => wasm.strict(108, [op, null, b.data, w, h]) as Uint8Array, () => combineTs(op, null, b).data);
  }
}

// ---- the routed functions (the exports of ops.ts) agree with their TypeScript bodies ----------------------------------

{
  const w = 40;
  const h = 26;
  const m = randMask(w, h);
  const b = randMask(w, h);
  compare("distanceTo (routed)", () => distanceTo(w, h, m.data), () => distanceToTs(w, h, m.data));
  compare("expand (routed) by 2", () => expand(m, 2).data, () => expandTs(m, 2).data);
  compare("contract (routed) by 2", () => contract(m, 2).data, () => contractTs(m, 2).data);
  compare("band (routed) inside 3", () => band(m, 3, "inside").data, () => bandTs(m, 3, "inside").data);
  compare("border (routed) 3", () => border(m, 3).data, () => borderTs(m, 3).data);
  compare("smooth (routed) 2", () => smooth(m, 2).data, () => smoothTs(m, 2).data);
  compare("feather (routed) 4", () => feather(m, 4).data, () => featherTs(m, 4).data);
  compare("combine (routed) add", () => combine("add", m, b).data, () => combineTs("add", m, b).data);
  // a mask the module does not take (its bytes not w × h) stays in the TypeScript
  const short: Mask = { width: 4, height: 4, data: new Uint8Array(10) };
  check(expand(short, 1).data.length === 16, "a mask of the wrong length goes to the TypeScript");
}

// ---- timings: 2048 × 2048, the TypeScript against the module -----------------------------------------------------------------------------

{
  const w = 2048;
  const h = 2048;
  const m = randMask(w, h);
  const time = (f: () => unknown): number => {
    f();
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const tsMs = time(() => expandTs(m, 4));
  const wasmMs = time(() => expand(m, 4));
  console.log(`expand 2048×2048 by 4 (warm, one run): TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
  const tsF = time(() => featherTs(m, 6));
  const wasmF = time(() => feather(m, 6));
  console.log(`feather 2048×2048 by 6 (warm, one run): TypeScript ${tsF.toFixed(1)} ms, module ${wasmF.toFixed(1)} ms`);
  check(true, "timings printed");
}

console.log(`${cases} cases compared`);
console.log(failures === 0 ? "selectWasm.check: all checks passed" : `selectWasm.check: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
