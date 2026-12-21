// Checks geom.wasm (rust/src/calculator_maths.rs, module 24, ops 2401 to 2407) against the TypeScript bodies of the editor's
// calculator maths (calculatorMaths.ts: beltLengthTs, beltCenterTs, beltMinCenterTs, chainPitchesTs, chainCenterTs,
// solveTriangleTs, triangleAreaTs), and all of them against main's frozen copy (calculatorMathsMain.ref.ts). Seeded
// made-up inputs: pulleys and sprockets from equal to far apart, zero and negative values, centres from zero to thousands,
// chain pitches from the chain sizes of Rodeo's table and others, tooth counts from 1 to 120, NaN; triangles of each of the
// five cases with the known values chosen (valid, too short, angles of 180 and past, angles that sum past 180, the ambiguous
// ssa), some built from a real triangle and some made up. Each case is answered the same way. The routed exports run
// strictly, so a trap or a hand-off throws; every case must reach the module. Then times the TypeScript against the module
// on a made-up belt, chain and triangle. Run from web/:
//   npx tsx packages/geom/src/calculatorMathsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  beltCenter, beltCenterTs, beltLength, beltLengthTs, beltMinCenter, beltMinCenterTs,
  chainCenterOf, chainCenterTs, chainPitchesOf, chainPitchesTs, solveTriangle, solveTriangleTs, triangleAreaOf, triangleAreaTs,
  type TriangleKind, type TriangleSide,
} from "./calculatorMaths.ts";
import * as main from "./calculatorMathsMain.ref.ts";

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
  if (op >= 2401 && op <= 2407 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// the fast lane (beltCenter 2402, chainCenterOf 2405): counted, and run strictly
const fastWasm = wasm as unknown as { fastNumber: (op: number, input: unknown, strict?: boolean) => unknown };
const realFastNumber = fastWasm.fastNumber;
fastWasm.fastNumber = (op: number, input: unknown, strict?: boolean): unknown => {
  if (op >= 2401 && op <= 2407 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastNumber.call(wasm, op, input, true);
  }
  return realFastNumber.call(wasm, op, input, strict);
};
// solveTriangle (2406) answers on the fast lane (wasm.fastInto, 2026-12-21): counted; a problem is the fast lane's -1, handed to the
// TypeScript body, so this one is not strict
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op === 2406 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastInto.call(wasm, op, input, out, false);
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

const SPECIAL = [0, -0, 1, -1, 0.5, 2, 180, 179.9, 90, 1e6, NaN, Infinity];
function num(scale: number): number {
  const roll = rnd();
  if (roll < 0.04) return pick(SPECIAL);
  if (roll < 0.1) return int(0, 6);
  return rnd() * scale;
}

// ---- belts: 3,000 cases each for the length, the centre distance and the least centre ------------------------------
let beltCompared = 0;
for (let k = 0; k < 3000; k++) {
  const d1 = num(500);
  const d2 = rnd() < 0.2 ? d1 : num(500);
  const c = num(2000);
  const length = num(2500);
  const before = calls(2401);
  const got = beltLength(d1, d2, c);
  check(calls(2401) === before + 1, `beltLength case ${k} reached the module`);
  check(same(got, beltLengthTs(d1, d2, c)) && same(got, main.beltLength(d1, d2, c)), `beltLength case ${k} (${d1}, ${d2}, ${c})`);
  const b2 = calls(2402);
  const gc = beltCenter(d1, d2, length);
  check(calls(2402) === b2 + 1, `beltCenter case ${k} reached the module`);
  check(same(gc, beltCenterTs(d1, d2, length)) && same(gc, main.beltCenter(d1, d2, length)), `beltCenter case ${k} (${d1}, ${d2}, ${length})`);
  const b3 = calls(2403);
  const gm = beltMinCenter(d1, d2);
  check(calls(2403) === b3 + 1, `beltMinCenter case ${k} reached the module`);
  check(same(gm, beltMinCenterTs(d1, d2)) && same(gm, main.beltMinCenter(d1, d2)), `beltMinCenter case ${k} (${d1}, ${d2})`);
  beltCompared++;
}
console.log(`belts: ${beltCompared} cases (length, centre, least centre)`);
check(beltCompared >= 3000, "belts have at least 3,000 compared cases");

// ---- chains: 3,000 cases for the pitches and the centre distance --------------------------------------------------------
const CHAIN_PITCHES = [6.35, 9.525, 12.7, 15.875, 19.05, 25.4, 31.75, 38.1, 50.8, 3.5];
let chainCompared = 0;
for (let k = 0; k < 3000; k++) {
  const pitch = rnd() < 0.8 ? pick(CHAIN_PITCHES) : num(60);
  const chain = { pitch };
  const n1 = rnd() < 0.85 ? int(1, 120) : num(120);
  const n2 = rnd() < 0.85 ? int(1, 120) : num(120);
  const c = num(5000);
  const pitches = num(300);
  const minC = num(1000);
  const before = calls(2404);
  const gp = chainPitchesOf(pitch, n1, n2, c);
  check(calls(2404) === before + 1, `chainPitches case ${k} reached the module`);
  check(same(gp, chainPitchesTs(pitch, n1, n2, c)) && same(gp, main.chainPitches(chain, n1, n2, c)), `chainPitches case ${k} (${pitch}, ${n1}, ${n2}, ${c})`);
  const b5 = calls(2405);
  const gc = chainCenterOf(pitch, n1, n2, pitches, minC);
  check(calls(2405) === b5 + 1, `chainCenter case ${k} reached the module`);
  check(same(gc, chainCenterTs(pitch, n1, n2, pitches, minC)) && same(gc, main.chainCenter(chain, n1, n2, pitches, minC)), `chainCenter case ${k} (${pitch}, ${n1}, ${n2}, ${pitches}, ${minC})`);
  chainCompared++;
}
console.log(`chains: ${chainCompared} cases (pitches, centre distance)`);
check(chainCompared >= 3000, "chains have at least 3,000 compared cases");

// ---- triangles: 3,000 cases in each of the five kinds, and 3,000 areas -------------------------------------------------
const KINDS = main.TRIANGLE_CASES;
const SIDES: TriangleSide[] = ["a", "b", "c", "A", "B", "C"];
function angleValue(): number {
  return pick([30, 60, 90, 45, 179, 180, 181, 0, -10, 120, 100, 179.9, 1e-12, NaN]) + (rnd() < 0.3 ? rnd() * 20 : 0);
}
function sideValue(): number {
  return pick([0, -3, 1, 2, 3, 5, 10, 100, 1000, NaN, 1e-9, 4, 7.5]) + (rnd() < 0.3 ? rnd() * 5 : 0);
}
let triCompared = 0;
let triTriangles = 0;
let triProblems = 0;
for (let k = 0; k < 3000; k++) {
  const kindCase = pick(KINDS);
  const kind = kindCase.key as TriangleKind;
  const known = kindCase.known as TriangleSide[];
  const v: Record<string, number> = {};
  for (const s of SIDES) v[s] = s === s.toUpperCase() ? angleValue() : sideValue();
  // sometimes give a real triangle's values, so the answers are triangles
  if (rnd() < 0.4) {
    const [a, b, c] = [3 + rnd() * 9, 3 + rnd() * 9, 3 + rnd() * 9];
    v.a = a;
    v.b = b;
    v.c = c;
    v.A = (Math.acos(Math.max(-1, Math.min(1, (b * b + c * c - a * a) / (2 * b * c)))) * 180) / Math.PI;
    v.B = (Math.acos(Math.max(-1, Math.min(1, (a * a + c * c - b * b) / (2 * a * c)))) * 180) / Math.PI;
    v.C = 180 - v.A - v.B;
  }
  const before = calls(2406);
  const got = solveTriangle(kind, known, v);
  check(calls(2406) === before + 1, `solveTriangle case ${k} reached the module`);
  const want = solveTriangleTs(kind, known, v);
  const mainWant = main.solveTriangle(kind as main.TriangleCase, v);
  check(same(got, want), `solveTriangle case ${k} (${kind}) matches the TypeScript`);
  check(same(want, mainWant), `solveTriangle case ${k} (${kind}) matches main's copy`);
  if (typeof got === "string") triProblems++;
  else triTriangles += got.length;
  triCompared++;
}
console.log(`triangles: ${triCompared} cases (${triTriangles} triangles, ${triProblems} messages)`);
check(triCompared >= 3000, "triangles have at least 3,000 compared cases");

let areaCompared = 0;
for (let k = 0; k < 3000; k++) {
  const a = num(20);
  const b = num(20);
  const c = num(20);
  const before = calls(2407);
  const got = triangleAreaOf(a, b, c);
  check(calls(2407) === before + 1, `triangleArea case ${k} reached the module`);
  check(same(got, triangleAreaTs(a, b, c)) && same(got, main.triangleArea({ a, b, c, A: 0, B: 0, C: 0 })), `triangleArea case ${k} (${a}, ${b}, ${c})`);
  areaCompared++;
}
console.log(`areas: ${areaCompared} cases`);
check(areaCompared >= 3000, "areas have at least 3,000 compared cases");

// ---- timing: a belt, a chain and a triangle, 20,000 calls each, best of three ------------------------------------------
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 20000; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 20000);
  }
  return best;
}
const v = { a: 5, b: 6, c: 7, A: 40, B: 60, C: 80 };
const tb = time(() => beltCenterTs(120, 300, 1200));
const mb = time(() => beltCenter(120, 300, 1200));
const tc = time(() => chainCenterTs(12.7, 17, 35, 80, 30));
const mc = time(() => chainCenterOf(12.7, 17, 35, 80, 30));
const tt = time(() => solveTriangleTs("sss", ["a", "b", "c"], v));
const mt = time(() => solveTriangle("sss", ["a", "b", "c"], v));
console.log(`beltCenter: TypeScript ${(tb * 1e6).toFixed(1)} ns, module ${(mb * 1e6).toFixed(3)} ns`);
console.log(`chainCenter: TypeScript ${(tc * 1e6).toFixed(1)} ns, module ${(mc * 1e6).toFixed(3)} ns`);
console.log(`solveTriangle sss: TypeScript ${(tt * 1e6).toFixed(1)} ns, module ${(mt * 1e6).toFixed(3)} ns`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
