// Checks geom.wasm (rust/src/conductor.rs, module 29, ops 2904 and 2905) against the TypeScript bodies of the editor's conduit
// sizing maths (conduitSizing.ts: suggestedFillTs, conduitForTs), and both against main's frozen copy (conduitSizingMain.ref.ts).
// Seeded made-up input: wires and conduits from none to many, whole and fractional, zero, negative, NaN; wire areas from zero
// to large; fills from zero to over a hundred; conduit kinds with the trade sizes of the NEC tables (made up beyond their
// areas), so the answers hit a size, pass the largest, or find none. Each case is answered the same way. The routed exports
// run strictly, so a trap or a hand-off throws; every case must reach the module. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/geom/src/conduitSizingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { conduitFor, conduitForTs, suggestedFill, suggestedFillTs, type ConduitSizes } from "./conduitSizing.ts";
import * as main from "./conduitSizingMain.ref.ts";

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
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if ((op === 2904 || op === 2905) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// conduitFor (2905) answers on the fast lane (wasm.fastInto, 2026-12-21): counted and run strictly
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op === 2905 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastInto.call(wasm, op, input, out, true);
  }
  return realFastInto.call(wasm, op, input, out, strict);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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
const rnd = prng(20261224);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** Object.is for numbers and strings, element by element for arrays, key by key (in order) for objects. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => same(x, b[i]));
  }
  if (typeof a === "object" && typeof b === "object" && a && b) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

const SPECIAL = [0, -0, 1, -1, 0.5, 2, 3, 1e-9, 1e6, NaN, Infinity];
function num(scale: number): number {
  const roll = rnd();
  if (roll < 0.05) return pick(SPECIAL);
  if (roll < 0.12) return int(0, 6);
  return rnd() * scale;
}

// ---- suggestedFill: 2,000 cases -----------------------------------------------------------------------------------------
let fillCompared = 0;
for (let k = 0; k < 2000; k++) {
  const wires = rnd() < 0.8 ? int(0, 30) : num(30);
  const conduits = rnd() < 0.8 ? int(0, 6) : num(6);
  const before = calls(2904);
  const got = suggestedFill(wires, conduits);
  check(calls(2904) === before + 1, `suggestedFill case ${k} reached the module`);
  check(same(got, suggestedFillTs(wires, conduits)) && same(got, main.suggestedFill(wires, conduits)), `suggestedFill case ${k} (${wires}, ${conduits})`);
  fillCompared++;
}
console.log(`suggestedFill: ${fillCompared} cases`);
check(fillCompared >= 2000, "suggestedFill has at least 2,000 compared cases");

// ---- conduitFor: 3,000 cases over three made-up kinds of trade sizes ---------------------------------------------------
const KINDS: ConduitSizes[] = [
  { sizes: [0.304, 0.533, 0.864, 1.496, 2.036, 3.356, 5.858, 8.846, 11.545, 14.753].map((a, i) => [`t${i}`, 16 + 5 * i, a] as const) },
  { sizes: [0.285, 0.508, 0.832, 1.453, 1.986, 3.291].map((a, i) => [`s${i}`, 20 + i, a] as const) },
  { sizes: [0.01, 0.02, 0.5, 2].map((a, i) => [`u${i}`, 10 + i, a] as const) },
];
let conduitCompared = 0;
let hits = 0;
let misses = 0;
let nones = 0;
for (let k = 0; k < 3000; k++) {
  const kind = pick(KINDS);
  const wireArea = rnd() < 0.8 ? rnd() * 3 : num(3);
  const conduits = rnd() < 0.8 ? int(1, 5) : num(5);
  const fill = rnd() < 0.8 ? pick([31, 40, 53, 60, 100, 1 + rnd() * 99]) : num(120);
  const before = calls(2905);
  const got = conduitFor(wireArea, conduits, fill, kind);
  check(calls(2905) === before + 1, `conduitFor case ${k} reached the module`);
  check(same(got, conduitForTs(wireArea, conduits, fill, kind)), `conduitFor case ${k} matches the TypeScript`);
  check(same(got, main.conduitFor(wireArea, conduits, fill, kind)), `conduitFor case ${k} matches main's copy`);
  if (got === null) nones++;
  else if (got.trade === null) misses++;
  else hits++;
  conduitCompared++;
}
console.log(`conduitFor: ${conduitCompared} cases (${hits} with a trade size, ${misses} past the largest, ${nones} out of range)`);
check(conduitCompared >= 3000, "conduitFor has at least 3,000 compared cases");
check(hits >= 500 && misses >= 50 && nones >= 50, "conduitFor covers hits, misses and out-of-range values");

// ---- timing: one conduit, 20,000 calls each, best of three ------------------------------------------------------------
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 20000; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 20000);
  }
  return best;
}
const emt = KINDS[0];
const tt = time(() => conduitForTs(0.2, 2, 40, emt));
const mt = time(() => conduitFor(0.2, 2, 40, emt));
console.log(`conduitFor: TypeScript ${(tt * 1e6).toFixed(1)} ns, module ${(mt * 1e6).toFixed(1)} ns`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
