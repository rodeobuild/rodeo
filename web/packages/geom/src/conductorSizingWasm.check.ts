// Checks geom.wasm (rust/src/conductor.rs, module 29, ops 2901 to 2903) against the TypeScript bodies of the editor's conductor
// sizing maths (conductorSizing.ts: kAtTs, approxAwgNumberTs, solveConductorTs), and all of them against main's frozen copy
// (conductorSizingMain.ref.ts). Seeded made-up input: temperatures and coefficients, areas from zero to a million circular mils
// and the AWG and kcmil sizes, every calculation with its values set, missing, zero, negative, NaN and Infinity, and the
// percentage of the voltage given or not. Each case is answered the same way. The routed exports run strictly, so a trap or a
// hand-off throws; every case must reach the module. Then times the TypeScript against the module on a made-up conductor.
// Run from web/:
//   npx tsx packages/geom/src/conductorSizingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  approxAwg,
  approxAwgNumber,
  approxAwgNumberTs,
  awgCmil,
  kAt,
  kAtTs,
  solveConductor,
  solveConductorTs,
  type Conductor,
  type ConductorCalc,
} from "./conductorSizing.ts";
import * as main from "./conductorSizingMain.ref.ts";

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
  if (op >= 2901 && op <= 2903 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// kAt (2901), approxAwgNumber (2903) answer on the fast lane (wasm.fastNumber) and solveConductor (2902) on wasm.fastInto
// (2026-12-21): counted and run strictly
const numWasm = wasm as unknown as { fastNumber: (op: number, input: unknown, strict?: boolean) => unknown };
const realFastNumber = numWasm.fastNumber;
numWasm.fastNumber = (op: number, input: unknown, strict?: boolean): unknown => {
  if ((op === 2901 || op === 2903) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastNumber.call(wasm, op, input, true);
  }
  return realFastNumber.call(wasm, op, input, strict);
};
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op === 2902 && wasm.inUse()) {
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
const rnd = prng(20261223);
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

// ---- kAt: 2,000 cases --------------------------------------------------------------------------------------------------
let kCompared = 0;
for (let k = 0; k < 2000; k++) {
  const k75 = rnd() < 0.5 ? pick([12.9, 21.2, 10.37]) : num(30);
  const alpha = rnd() < 0.5 ? pick([0.00323, 0.0033, 0.00393]) : num(0.01);
  const t = rnd() < 0.5 ? int(-40, 150) : num(300);
  const before = calls(2901);
  const got = kAt(k75, alpha, t);
  check(calls(2901) === before + 1, `kAt case ${k} reached the module`);
  check(same(got, kAtTs(k75, alpha, t)) && same(got, main.kAt(k75, alpha, t)), `kAt case ${k} (${k75}, ${alpha}, ${t})`);
  kCompared++;
}
console.log(`kAt: ${kCompared} cases`);
check(kCompared >= 2000, "kAt has at least 2,000 compared cases");

// ---- approxAwg: 2,000 areas, the listed gauges included -------------------------------------------------------------------
let awgCompared = 0;
for (let k = 0; k < 2000; k++) {
  const cmil = k < 60 ? awgCmil(-3 + (k % 22)) : rnd() < 0.5 ? rnd() * 2e6 : num(1e6);
  const before = calls(2903);
  const got = approxAwgNumber(cmil);
  check(calls(2903) === before + 1, `approxAwgNumber case ${k} reached the module`);
  check(same(got, approxAwgNumberTs(cmil)), `approxAwgNumber case ${k} (${cmil}) matches the TypeScript`);
  check(same(approxAwg(cmil), main.approxAwg(cmil)), `approxAwg case ${k} (${cmil}) matches main's copy`);
  awgCompared++;
}
console.log(`approxAwg: ${awgCompared} areas`);
check(awgCompared >= 2000, "approxAwg has at least 2,000 compared cases");

// ---- solveConductor: 4,000 cases over the seven calculations ---------------------------------------------------------
const CALCS: ConductorCalc[] = ["size", "k", "drop", "phase", "voltage", "amps", "length"];
const KEYS = ["phase", "k", "cm", "amps", "length", "drop"] as const;
function value(scale: number): number | undefined {
  const roll = rnd();
  if (roll < 0.06) return undefined;
  return num(scale);
}
let solveCompared = 0;
let solveAnswers = 0;
for (let k = 0; k < 4000; k++) {
  const calc = pick(CALCS);
  const v: Partial<Conductor> = {};
  for (const key of KEYS) {
    const x = value(key === "phase" ? 3 : key === "k" ? 30 : key === "cm" ? 1e5 : key === "amps" ? 200 : key === "length" ? 500 : 20);
    if (x !== undefined) v[key] = x;
  }
  // sometimes a real set of values, so the answers are numbers
  if (rnd() < 0.5) {
    v.phase = pick([2, 1.732]);
    v.k = 12.9 * (1 + 0.00323 * (rnd() * 100 - 25));
    v.cm = 1 + rnd() * 1e5;
    v.amps = 1 + rnd() * 200;
    v.length = 1 + rnd() * 500;
    v.drop = 0.5 + rnd() * 10;
  }
  const pct = rnd() < 0.4 ? undefined : rnd() < 0.8 ? rnd() * 10 : num(100);
  const before = calls(2902);
  const got = solveConductor(calc, v, pct);
  check(calls(2902) === before + 1, `solveConductor case ${k} reached the module`);
  check(same(got, solveConductorTs(calc, v, pct)), `solveConductor case ${k} (${calc}) matches the TypeScript`);
  check(same(got, main.solveConductor(calc, v, pct)), `solveConductor case ${k} (${calc}) matches main's copy`);
  if (got !== null) solveAnswers++;
  solveCompared++;
}
console.log(`solveConductor: ${solveCompared} cases (${solveAnswers} answers, the rest none)`);
check(solveCompared >= 4000, "solveConductor has at least 4,000 compared cases");
check(solveAnswers >= 500, "solveConductor has at least 500 answers");

// ---- timing: one solve of each kind, 20,000 calls each, best of three -----------------------------------------------
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 20000; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 20000);
  }
  return best;
}
const v: Partial<Conductor> = { phase: 2, k: 12.9, cm: 211600, amps: 40, length: 150, drop: 3 };
const tt = time(() => solveConductorTs("voltage", v, 3));
const mt = time(() => solveConductor("voltage", v, 3));
console.log(`solveConductor (voltage): TypeScript ${(tt * 1e6).toFixed(1)} ns, module ${(mt * 1e6).toFixed(1)} ns`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
