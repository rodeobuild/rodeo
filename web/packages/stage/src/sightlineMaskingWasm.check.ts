// Checks stage.wasm (the Rust in ../rust/src/sightline_masking.rs, module 44, op 4401) against sightlineMasking.ts's
// solveMaskingTs, on seeded made-up stages and seats: proscenium and stage sizes in the tools' default ranges, zero to eight
// leg pairs (fractional counts too), seats on either side and far into the house, and bad numbers (NaN and infinite counts
// and sizes, which the two bodies answer alike). Compares the routed export with the TypeScript body, the same to the bit
// (the flags, the pleated lines and the rays included), and counts the module's answers and its hand-offs (through wasm.call).
// Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/sightlineMaskingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { solveMasking, solveMaskingTs, type MaskingInput } from "./sightlineMasking.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const moduleCalls = new Map<number, number>();
let handed = 0;
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out === NO_WASM) handed++;
  return out;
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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const rnd = prng(44001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const between = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const TARGET = 1500;

function maskingCase(): MaskingInput & { valid: boolean } {
  const valid = chance(0.9);
  const sign = chance(0.5) ? 1 : -1;
  return {
    valid,
    prosWidthMm: valid ? Math.round(between(6000, 24000)) : pick([NaN, -4000, 0]),
    prosHeightMm: valid ? Math.round(between(4000, 9000)) : pick([NaN, 0]),
    stageDepthMm: valid ? Math.round(between(6000, 20000)) : pick([NaN, -3000]),
    legs: valid ? pick([0, 1, 2, 3, 4, 5, 6, 8, 2.6]) : pick([NaN, Infinity, -2]),
    firstLegUpMm: valid ? Math.round(between(1000, 4000)) : pick([NaN, 0]),
    performingWidthMm: valid ? Math.round(between(4000, 12000)) : pick([NaN, 0]),
    performingHeightMm: valid ? Math.round(between(2000, 6000)) : pick([NaN, 0]),
    wingWidthMm: valid ? Math.round(between(1500, 5000)) : pick([NaN, 0]),
    minLegWidthMm: valid ? pick([0, 600, 1500, 900.5]) : pick([NaN, -100]),
    wantedTrimMm: valid ? Math.round(between(2000, 6000)) : pick([NaN, 0]),
    gridHeightMm: valid ? Math.round(between(8000, 14000)) : pick([NaN, 0]),
    seatAcrossMm: valid ? sign * Math.round(between(0, 6000)) : pick([NaN, 0]),
    seatDownMm: valid ? Math.round(between(3000, 15000)) : pick([NaN, 0, -20]),
    frontEyeMm: valid ? Math.round(between(800, 3000)) : pick([NaN, -500]),
  };
}

function strip(c: MaskingInput & { valid: boolean }): MaskingInput {
  const { valid: _valid, ...input } = c;
  return input;
}

let cases = 0;
let validCompared = 0;
let legsTotal = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const c = maskingCase();
  const input = strip(c);
  cases++;
  const before = moduleCalls.get(4401) ?? 0;
  const ts = solveMaskingTs(input);
  const routed = solveMasking(input);
  check(same(routed, ts), `solveMasking ${JSON.stringify(input)}`);
  check((moduleCalls.get(4401) ?? 0) === before + 1, "solveMasking went to the module");
  legsTotal += ts.legs.length;
  if (c.valid && Object.values(input).every(Number.isFinite)) validCompared++;
}

const typical: MaskingInput = {
  prosWidthMm: 12000,
  prosHeightMm: 7000,
  stageDepthMm: 14000,
  legs: 6,
  firstLegUpMm: 2000,
  performingWidthMm: 9000,
  performingHeightMm: 4500,
  wingWidthMm: 3000,
  minLegWidthMm: 900,
  wantedTrimMm: 5000,
  gridHeightMm: 12000,
  seatAcrossMm: 3000,
  seatDownMm: 9000,
  frontEyeMm: 1500,
};
const reps = 400;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => solveMaskingTs(typical));
const wasmTime = timeOf(() => solveMasking(typical));
check(same(solveMasking(typical), solveMaskingTs(typical)), "the typical masking agrees");
console.log(`cases ${cases}, valid compared ${validCompared}, legs compared ${legsTotal}, module handed ${handed} of ${moduleCalls.get(4401) ?? 0} calls`);
console.log(`timing, solveMasking typical (12 m proscenium, six legs, borders to the grid): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
