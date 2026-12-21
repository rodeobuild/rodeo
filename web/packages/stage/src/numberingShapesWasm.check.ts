// Checks stage.wasm (the Rust in ../rust/src/numbering_order.rs, module 47, ops 4701 and 4702) against numberingShapes.ts's
// numberingOrderTs, on seeded made-up point sets: none to sixty objects, on rough grids (so they tie and line up in rows and
// columns, with some jitter), every primary and secondary direction (the secondary is resolved as the TypeScript does),
// zigzag on and off, tolerances from none to 600, and bad points (NaN). Compares the routed export with the TypeScript body,
// the same to the bit (the indexes, in order), and counts the module's answers and its hand-offs (through wasm.call). Then
// times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/numberingShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { DIRECTIONS, numberingOrder, numberingOrderTs, sequenceSteps, sequenceStepsTs, type Direction, type FieldNumbering, type Limit, LIMITS } from "./numberingShapes.ts";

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

const rnd = prng(47001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const TARGET = 1500;

function pointsCase(): { at: { x: number; y: number }[]; valid: boolean } {
  const valid = chance(0.92);
  const n = pick([0, 1, 2, 5, 9, 16, 24, 40, 60]);
  const spacing = pick([300, 600, 900]);
  const at: { x: number; y: number }[] = [];
  for (let k = 0; k < n; k++) {
    const col = Math.floor(rnd() * 8);
    const row = Math.floor(rnd() * 6);
    const jitter = valid && chance(0.3) ? Math.round((rnd() - 0.5) * 40) : 0;
    at.push(valid ? { x: col * spacing + jitter, y: -row * spacing + jitter } : { x: pick([NaN, col * spacing]), y: row * spacing });
  }
  return { at, valid };
}

let cases = 0;
let validCompared = 0;
let placed = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const c = pointsCase();
  const primary: Direction = pick(DIRECTIONS);
  const secondary: Direction = pick(DIRECTIONS);
  const zigzag = chance(0.5);
  const tolerance = c.valid ? pick([0, 100, 300, 600]) : pick([NaN, 0]);
  cases++;
  const before = moduleCalls.get(4701) ?? 0;
  const ts = numberingOrderTs(c.at, primary, secondary, zigzag, tolerance);
  const routed = numberingOrder(c.at, primary, secondary, zigzag, tolerance);
  check(same(routed, ts), `numberingOrder ${JSON.stringify([c.at, primary, secondary, zigzag, tolerance])}`);
  check((moduleCalls.get(4701) ?? 0) === before + 1, "numberingOrder went to the module");
  placed += ts.length;
  if (c.valid) validCompared++;
}

const typical = Array.from({ length: 60 }, (_, i) => ({ x: (i % 10) * 600, y: -Math.floor(i / 10) * 900 }));
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => numberingOrderTs(typical, "Left to Right", "Top to Bottom", true, 300));
const wasmTime = timeOf(() => numberingOrder(typical, "Left to Right", "Top to Bottom", true, 300));
check(same(numberingOrder(typical, "Left to Right", "Top to Bottom", true, 300), numberingOrderTs(typical, "Left to Right", "Top to Bottom", true, 300)), "the typical order agrees");
// sequenceSteps: a field's numbers over a run of objects, every limit, steps up and down and by more than one, a
// perValue above one, the same value for all, footprints (a DMX address into the next universe past 512), and a start
// near the top of a universe; compared with sequenceStepsTs to the bit (the numbers, the universes and where it stopped).
let seqCases = 0;
let seqStopped = 0;
let seqUniverses = 0;
for (let seed = 1; seed <= 1500; seed++) {
  const rnd = prng(seed + 9000);
  const pickOf = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const limit: Limit = pickOf(LIMITS);
  const step = pickOf([1, 2, -1, -3, 10, 0.5]);
  const o = {
    prefix: "",
    suffix: "",
    start: "1",
    step,
    same: rnd() < 0.1,
    limit,
    limitAt: pickOf([5, 40, -20, 300, 600, 1000]),
    perValue: pickOf([1, 1, 2, 3]),
    footprint: rnd() < 0.4,
  } as unknown as FieldNumbering;
  const count = Math.floor(rnd() * 120);
  const footprints = Array.from({ length: rnd() < 0.2 ? 0 : count }, () => pickOf([1, 2, 4, 6, 12, 24, 512, 0.4, NaN]));
  const start = pickOf([1, 0, -3, 480, 500, 511]);
  const universe = pickOf([1, 2]);
  seqCases++;
  const before = moduleCalls.get(4702) ?? 0;
  const ts = sequenceStepsTs(o, start, count, footprints, universe);
  const routed = sequenceSteps(o, start, count, footprints, universe);
  check(same(routed, ts), `sequenceSteps ${seed}`);
  check((moduleCalls.get(4702) ?? 0) === before + 1, `sequenceSteps ${seed} went to the module`);
  if (ts.stopped !== null) seqStopped++;
  if (ts.universes.some((x) => x > universe)) seqUniverses++;
}

console.log(`cases ${cases}, valid compared ${validCompared}, objects numbered ${placed}; sequence cases ${seqCases}, stopped ${seqStopped}, into a further universe ${seqUniverses}; module handed ${handed} of ${(moduleCalls.get(4701) ?? 0) + (moduleCalls.get(4702) ?? 0)} calls`);
console.log(`timing, numberingOrder typical (60 objects in 6 rows, zigzag): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
