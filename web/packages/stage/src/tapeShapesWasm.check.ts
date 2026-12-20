// Checks stage.wasm (the Rust in ../rust/src/tape_shapes.rs, module 25, op 2501) against tapeShapes.ts's dimensionTapeTs,
// on seeded made-up tapes: every direction (across the quarter turns and beyond), numbers above or below, negative,
// from the centre or not, subdivisions from 0 to 4 (and a fraction), spacings, and bad numbers (handed to the
// TypeScript, which answers the same message-free null). Compares the routed export with the TypeScript body, the same
// to the bit, and counts the module's answers (through wasm.call). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/tapeShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { dimensionTape, dimensionTapeTs, type DimensionTape, type TapeNumbers } from "./tapeShapes.ts";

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
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  return realCall(op, args as never);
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

const rnd = prng(25001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;

const COORDS = [0, 300, -450, 1200.5, 2400, -80, 5000];
const SPACINGS = [100, 250, 300.5, 1000, 0, -20, NaN];
const SUBDIVISIONS = [0, 1, 2, 3, 4, 2.6, -1, NaN];
const HEIGHTS = [40, 120, 300, 0, -5];
const TEXT_HEIGHTS = [50, 100, 180.5, 0, NaN];
const OFFSETS = [0, 250, -400, 1200];
const LABEL = (mm: number): string => mm.toFixed(2);
const TARGET = 1500;

function tapeCase(): { a: { x: number; y: number }; b: { x: number; y: number }; t: DimensionTape; h: number } {
  const valid = chance(0.85);
  const numbers: TapeNumbers = pick(["above", "below"]);
  return {
    a: { x: pick(COORDS), y: pick(COORDS) },
    b: valid && chance(0.9) ? { x: pick(COORDS), y: pick(COORDS) } : { x: pick([NaN, 0]), y: pick([0, NaN]) },
    t: {
      spacing: valid ? pick([100, 250, 300.5, 1000]) : pick(SPACINGS),
      subdivisions: valid ? pick([0, 1, 2, 3, 4, 2.6]) : pick(SUBDIVISIONS),
      hashHeight: pick(HEIGHTS),
      subdivisionHeight: pick(HEIGHTS),
      negative: chance(0.4),
      numbers,
      fromCentre: chance(0.4),
      centreOffset: pick(OFFSETS),
    },
    h: valid ? pick([50, 100, 180.5]) : pick(TEXT_HEIGHTS),
  };
}

let cases = 0;
let drawn = 0;
let refused = 0;
let validCompared = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const c = tapeCase();
  cases++;
  const before = moduleCalls.get(2501) ?? 0;
  const ts = dimensionTapeTs(c.a, c.b, c.t, c.h, LABEL);
  const routed = dimensionTape(c.a, c.b, c.t, c.h, LABEL);
  check(same(routed, ts), `dimensionTape ${JSON.stringify([c.a, c.b, c.t, c.h])}`);
  if (ts === null) {
    refused++;
  } else {
    drawn++;
    check((moduleCalls.get(2501) ?? 0) === before + 1, "dimensionTape went to the module");
  }
  if ([c.a.x, c.a.y, c.b.x, c.b.y, c.t.spacing, c.t.subdivisions, c.t.hashHeight, c.t.subdivisionHeight, c.t.centreOffset, c.h].every(Number.isFinite)) validCompared++;
}

const typicalTape: DimensionTape = { spacing: 500, subdivisions: 4, hashHeight: 120, subdivisionHeight: 60, negative: false, numbers: "above", fromCentre: false, centreOffset: 0 };
const typical = { a: { x: 0, y: 0 }, b: { x: 6000, y: 1500 } };
const reps = 400;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => dimensionTapeTs(typical.a, typical.b, typicalTape, 100, LABEL));
const wasmTime = timeOf(() => dimensionTape(typical.a, typical.b, typicalTape, 100, LABEL));
check(same(dimensionTape(typical.a, typical.b, typicalTape, 100, LABEL), dimensionTapeTs(typical.a, typical.b, typicalTape, 100, LABEL)), "the typical tape agrees");
console.log(`timing, dimensionTape typical (6 m, 500 mm spacing, 4 subdivisions, 12 hashes): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`dimensionTape: ${cases} cases, ${drawn} drawn, ${refused} refused, ${validCompared} valid compared (finite inputs), module calls ${moduleCalls.get(2501) ?? 0}, failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
