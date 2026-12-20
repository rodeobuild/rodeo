// Checks stage.wasm (the Rust in ../rust/src/sightline_rake.rs, module 45, op 4502) against sightlineRake.ts's rakeSectionTs,
// on the rakes solveRakeTs solves for seeded made-up inputs: rows from one to twenty (and fractional counts), spacings,
// eye heights, stage and focal heights, clearances and steps from none to large, and bad numbers. A rake with no rows
// makes both bodies throw (the TypeScript reads its last row), and must do so in both. Compares the routed rakeSection
// with rakeSectionTs, the same to the bit (every floor point, the rays' ends, the objects' keys in order), and counts the
// module's answers and its hand-offs (through wasm.call). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/sightlineRakeSectionWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { rakeSection, rakeSectionTs, solveRakeTs, type RakeInput } from "./sightlineRake.ts";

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

const rnd = prng(45002);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const between = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const TARGET = 1500;

function rakeCase(): RakeInput & { valid: boolean } {
  const valid = rnd() < 0.92;
  return {
    valid,
    rows: valid ? pick([1, 2, 3, 5, 8, 12, 20, 4.6]) : pick([NaN, 0, -3]),
    firstRowMm: valid ? Math.round(between(500, 6000)) : pick([NaN, 0]),
    spacingMm: valid ? pick([300, 600, 750, 900.5, 1200]) : pick([NaN, 0]),
    seatedEyeMm: valid ? Math.round(between(600, 1400)) : pick([NaN, 0]),
    stageHeightMm: valid ? Math.round(between(0, 1500)) : pick([NaN, 0]),
    focalHeightMm: valid ? Math.round(between(0, 1200)) : pick([NaN, 0]),
    clearanceMm: valid ? pick([60, 100, 150, 200.5]) : pick([NaN, -10]),
    stepMm: valid ? pick([0, 1, 50, 150, 190, 200]) : pick([NaN, -4]),
  };
}

function strip(c: RakeInput & { valid: boolean }): RakeInput {
  const { valid: _valid, ...input } = c;
  return input;
}

/** The section, or the error it throws. */
function answer(f: () => unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

let cases = 0;
let validCompared = 0;
let bothThrew = 0;
let rowsTotal = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const c = rakeCase();
  const input = strip(c);
  const rake = answer(() => solveRakeTs(input));
  cases++;
  if (!rake.ok) continue;
  const solved = rake.value as ReturnType<typeof solveRakeTs>;
  const before = moduleCalls.get(4502) ?? 0;
  const ts = answer(() => rakeSectionTs(solved, input));
  const routed = answer(() => rakeSection(solved, input));
  if (!ts.ok || !routed.ok) {
    check(!ts.ok && !routed.ok && ts.error === routed.error, `rakeSection throws the same in both bodies ${JSON.stringify(input)}`);
    bothThrew++;
    continue;
  }
  check(same(routed.value, ts.value), `rakeSection ${JSON.stringify(input)}`);
  check((moduleCalls.get(4502) ?? 0) === before + 1, "rakeSection went to the module");
  rowsTotal += solved.rows.length;
  if (c.valid && Object.values(input).every(Number.isFinite)) validCompared++;
}

const typical: RakeInput = {
  firstRowMm: 2400,
  spacingMm: 900,
  rows: 12,
  seatedEyeMm: 1100,
  stageHeightMm: 900,
  focalHeightMm: 1000,
  clearanceMm: 120,
  stepMm: 150,
};
const typicalRake = solveRakeTs(typical);
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => rakeSectionTs(typicalRake, typical));
const wasmTime = timeOf(() => rakeSection(typicalRake, typical));
console.log(`timing, rakeSection (12 rows): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`rakeSection cases ${cases}, valid compared ${validCompared}, rows compared ${rowsTotal}, both bodies threw ${bothThrew}`);
console.log(`module handed ${handed} of ${moduleCalls.get(4502) ?? 0} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
