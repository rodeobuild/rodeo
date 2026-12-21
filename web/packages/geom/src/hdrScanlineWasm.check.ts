// Checks geom.wasm (rust/src/hdr_scanline.rs, module 42, op 4201 encodeScanline) against the TypeScript body of the Radiance
// scanline encoder (hdrScanline.ts: encodeScanlineTs) on made-up linear rows: widths 1 to 40 (the run-length coding and the
// flat rows under 8), a few wider rows (the coded ones, long runs of equal bytes, a row of one colour), and the two ends of
// the exponent range (values near 1e-38 and 1e38, zero, negative, NaN, infinite). Each row's bytes must match the
// TypeScript's to the byte, with the same length. The routed call runs strictly, so a trap or a hand-off throws; every
// case must reach the module. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/hdrScanlineWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { encodeScanline, encodeScanlineTs } from "./hdrScanline.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 4201 && wasm.inUse()) {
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
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const SPECIAL = [0, -0, 1e-38, 1e-45, 1e38, 3.4e38, -1, NaN, Infinity, -Infinity, 0.5, 1, 2, 255, 256];

function value(mode: number): number {
  if (mode === 0) return rnd() < 0.8 ? rnd() * 4 : pick(SPECIAL);
  if (mode === 1) return rnd() < 0.5 ? 0.25 : rnd() * 1e-3;
  return rnd() < 0.7 ? Math.exp((rnd() - 0.5) * 180) : pick(SPECIAL);
}

/** A row of `width` pixels of RGBA floats: random, flat (one colour, so long runs), or half equal, half random. */
function rowCase(width: number): Float32Array {
  const row = new Float32Array(width * 4);
  const kind = int(0, 3);
  const mode = int(0, 2);
  const flat = [value(mode), value(mode), value(mode), 1];
  for (let x = 0; x < width; x++) {
    for (let c = 0; c < 4; c++) {
      if (kind === 0) row[x * 4 + c] = flat[c];
      else if (kind === 1 && x < width / 2) row[x * 4 + c] = flat[c];
      else row[x * 4 + c] = c === 3 ? 1 : value(mode);
    }
  }
  return row;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

let cases = 0;
let coded = 0;
let total = 0;
const widths: number[] = [];
for (let w = 1; w <= 40; w++) widths.push(w);
widths.push(63, 127, 128, 129, 255, 256, 257, 1000, 4096, 32767, 32768);
for (let rep = 0; rep < 60; rep++) {
  for (const w of widths) {
    const row = rowCase(w);
    const routed = encodeScanline(row, w);
    const ts = encodeScanlineTs(row, w);
    check(same(routed, ts), `width ${w} rep ${rep}: module and TypeScript differ (${routed.length} and ${ts.length} bytes)`);
    if (w >= 8 && w <= 32767) coded++;
    total += ts.length;
    cases++;
  }
}
// a row shorter than its width: the missing pixels read as NaN, black, in both
for (let i = 0; i < 200; i++) {
  const w = int(1, 30);
  const row = rowCase(w).subarray(0, int(0, w * 4));
  const routed = encodeScanline(row, w);
  const ts = encodeScanlineTs(row, w);
  check(same(routed, ts), `short row ${i} (width ${w}, ${row.length} floats): module and TypeScript differ`);
  cases++;
}
// the module takes 2 to the power e from its bits (rust/src/hdr_scanline.rs pow2): the engine's 2 ** e must be that exact power for
// every exponent in the normal range, or the module's scale would differ from the TypeScript's
const powBits = new DataView(new ArrayBuffer(8));
for (let e = -1022; e <= 1023; e++) {
  powBits.setBigUint64(0, BigInt(e + 1023) << 52n);
  check(Object.is(powBits.getFloat64(0), 2 ** e), `2 ** ${e} is the exact power of two`);
}
check(moduleCalls === cases, `the module answered every case (${moduleCalls} of ${cases})`);
console.log(`${cases.toLocaleString("en")} rows compared (${coded} coded, ${total.toLocaleString("en")} bytes out)`);

function time(label: string, fn: () => void, reps: number): number {
  fn();
  const t0 = performance.now();
  for (let r = 0; r < reps; r++) fn();
  const ms = performance.now() - t0;
  console.log(`${label}: ${ms.toFixed(1)} ms for ${reps.toLocaleString("en")} calls`);
  return ms;
}
const wide = 4096;
const wideRow = rowCase(wide);
const tsTime = time("encodeScanline TypeScript, 4,096 pixels", () => encodeScanlineTs(wideRow, wide), 300);
const modTime = time("encodeScanline module, 4,096 pixels", () => encodeScanline(wideRow, wide), 300);
console.log(`ratio: ${(modTime / tsTime).toFixed(2)}x (module over TypeScript)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("HDR scanline matches the TypeScript on every row");
