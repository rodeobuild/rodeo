// Checks geom.wasm (rust/src/scale_objects.rs, module 34, ops 3401 and 3402) against the TypeScript bodies of the Scale Objects
// maths (scaleObjects.ts: scaleAboutTs, distanceFactorTs, isFactor), and all of them against main's frozen copy
// (scaleObjectsMain.ref.ts). Seeded made-up input: factors from tiny to large, zero, negative, NaN and Infinity; centres from
// zero to far away and negative; distances of every sign and size, including zero, NaN, Infinity, and pairs whose quotient
// overflows or underflows. Each case is answered the same way. The routed exports run strictly, so a trap or a hand-off throws;
// every case must reach the module. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/scaleObjectsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { distanceFactor, distanceFactorTs, isFactor, scaleAbout, scaleAboutTs } from "./scaleObjects.ts";
import * as main from "./scaleObjectsMain.ref.ts";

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
  if ((op === 3401 || op === 3402) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// the fast lane (3401, 3402): counted, and run strictly
const fastWasm = wasm as unknown as { fast: (op: number, input: unknown, strict?: boolean) => unknown; fastNumber: (op: number, input: unknown, strict?: boolean) => unknown };
const realFast = fastWasm.fast;
const realFastNumber = fastWasm.fastNumber;
fastWasm.fast = (op: number, input: unknown, strict?: boolean): unknown => {
  if ((op === 3401 || op === 3402) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFast.call(wasm, op, input, true);
  }
  return realFast.call(wasm, op, input, strict);
};
fastWasm.fastNumber = (op: number, input: unknown, strict?: boolean): unknown => {
  if ((op === 3401 || op === 3402) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastNumber.call(wasm, op, input, true);
  }
  return realFastNumber.call(wasm, op, input, strict);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

// the kept-buffer fast lane (wasm.fastInto, 2026-12-21): the same ops, counted and run strictly
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op === 3401 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastInto.call(wasm, op, input, out, true);
  }
  return realFastInto.call(wasm, op, input, out, strict);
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
const rnd = prng(20261227);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** Object.is for numbers and strings, element by element for arrays, key by key (in order) for objects. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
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

const SPECIAL = [0, -0, 1, -1, 0.5, 2, 3, 1e-300, 1e300, NaN, Infinity, -Infinity];
function num(scale: number): number {
  const roll = rnd();
  if (roll < 0.1) return pick(SPECIAL);
  if (roll < 0.15) return int(-3, 6);
  return (rnd() * 2 - 1) * scale;
}

// ---- scaleAbout: 3,000 cases ----------------------------------------------------------------------------------------------
let affineCompared = 0;
for (let k = 0; k < 3000; k++) {
  const fx = num(4);
  const fy = rnd() < 0.3 ? fx : num(4);
  const centre = { x: num(1e5), y: num(1e5) };
  const before = calls(3401);
  const got = scaleAbout(fx, fy, centre);
  check(calls(3401) === before + 1, `scaleAbout case ${k} reached the module`);
  check(same(got, scaleAboutTs(fx, fy, centre)), `scaleAbout case ${k} (${fx}, ${fy}) matches the TypeScript`);
  check(same(got, main.scaleAbout(fx, fy, centre)), `scaleAbout case ${k} (${fx}, ${fy}) matches main's copy`);
  affineCompared++;
}
console.log(`scaleAbout: ${affineCompared} cases`);
check(affineCompared >= 3000, "scaleAbout has at least 3,000 compared cases");

// ---- distanceFactor: 3,000 cases, and isFactor on the same numbers ------------------------------------------------------
let factorCompared = 0;
let factors = 0;
for (let k = 0; k < 3000; k++) {
  const current = num(500);
  const next = rnd() < 0.2 ? current * (rnd() * 4) : num(500);
  const before = calls(3402);
  const got = distanceFactor(current, next);
  check(calls(3402) === before + 1, `distanceFactor case ${k} reached the module`);
  check(same(got, distanceFactorTs(current, next)), `distanceFactor case ${k} (${current}, ${next}) matches the TypeScript`);
  check(same(got, main.distanceFactor(current, next)), `distanceFactor case ${k} (${current}, ${next}) matches main's copy`);
  check(isFactor(current) === main.isFactor(current) && isFactor(next) === main.isFactor(next), `isFactor case ${k}`);
  if (got !== null) factors++;
  factorCompared++;
}
console.log(`distanceFactor: ${factorCompared} cases (${factors} factors, the rest none)`);
check(factorCompared >= 3000, "distanceFactor has at least 3,000 compared cases");
check(factors >= 300, "distanceFactor has at least 300 factors");

// ---- timing: one affine and one factor, 20,000 calls each, best of three ------------------------------------------------
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 20000; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 20000);
  }
  return best;
}
const tA = time(() => scaleAboutTs(1.5, 0.5, { x: 120, y: 40 }));
const mA = time(() => scaleAbout(1.5, 0.5, { x: 120, y: 40 }));
const tF = time(() => distanceFactorTs(100, 250));
const mF = time(() => distanceFactor(100, 250));
console.log(`scaleAbout: TypeScript ${(tA * 1e6).toFixed(1)} ns, module ${(mA * 1e6).toFixed(1)} ns`);
console.log(`distanceFactor: TypeScript ${(tF * 1e6).toFixed(1)} ns, module ${(mF * 1e6).toFixed(1)} ns`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
