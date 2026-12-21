// Checks geom.wasm (rust/src/engineering.rs, module 27, op 2701) against the TypeScript bodies of the editor's simple beam
// calculator maths (simpleBeam.ts: solveBeamTs, loadsOfTs, supportsOfTs, beamProblemCode), and all of them against main's
// frozen copy (simpleBeamMain.ref.ts). Seeded made-up inputs: every case of the twelve, lengths, loads, distances and
// stiffnesses from zero to large, the point loads at the ends and past them, zero and negative values, NaN and Infinity.
// Each solve is answered the same way. The routed export runs strictly, so a trap or a hand-off throws; every case must
// reach the module. Then times the TypeScript against the module on a made-up beam. Run from web/:
//   npx tsx packages/geom/src/simpleBeamWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { BEAM_CASES, beamProblemCode, solveBeam, solveBeamTs, supportsOfTs, loadsOfTs, type BeamCase, type BeamInput } from "./simpleBeam.ts";
import * as main from "./simpleBeamMain.ref.ts";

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
  if (op === 2701 && wasm.inUse()) {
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
const rnd = prng(20261221);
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

// ---- beams: 2,000 cases over the twelve kinds, made-up values, a fair share of them valid ----------------------------
let compared = 0;
let solved = 0;
let problems = 0;
for (let k = 0; k < 2000; k++) {
  const c: BeamCase = pick(BEAM_CASES);
  const L = rnd() < 0.8 ? 0.5 + rnd() * 12 : num(40);
  const b: BeamInput = {
    L,
    P: rnd() < 0.8 ? 1000 * rnd() * 50 : num(1e6),
    a: rnd() < 0.6 ? rnd() * L : num(40),
    w: rnd() < 0.8 ? 100 + rnd() * 5000 : num(1e4),
    E: rnd() < 0.8 ? 2e8 + rnd() * 2e11 : num(1e12),
    I: rnd() < 0.8 ? 1e-6 + rnd() * 1e-3 : num(1e-2),
    S: rnd() < 0.8 ? 1e-5 + rnd() * 1e-3 : num(1e-2),
  };
  const before = moduleCalls;
  const got = solveBeam(c, b);
  check(moduleCalls === before + 1, `solveBeam case ${k} reached the module`);
  const want = solveBeamTs(c, b);
  const mainWant = main.solveBeam(c as main.BeamCase, b);
  check(same(got, want), `solveBeam case ${k} (${c.key}) matches the TypeScript`);
  check(same(want, mainWant), `solveBeam case ${k} (${c.key}) matches main's copy`);
  // the pieces the TypeScript keeps: the loads and supports, and the problem code against main's words
  check(same(supportsOfTs(c, b), main.supportsOf(c as main.BeamCase, b)), `supports case ${k} (${c.key})`);
  check(same(loadsOfTs(c, b), main.loadsOf(c as main.BeamCase, b)), `loads case ${k} (${c.key})`);
  const code = beamProblemCode(c, b);
  check((code === 0) === (main.beamProblem(c as main.BeamCase, b) === null), `problem case ${k} (${c.key}) valid or not`);
  if (code === 0) solved++;
  else problems++;
  compared++;
}
console.log(`beams: ${compared} cases (${solved} valid, ${problems} with a problem code)`);
check(compared >= 2000, "beams have at least 2,000 compared cases");
check(solved >= 200, "beams have at least 200 valid solves");

// ---- timing: one beam (two point loads over a fixed-fixed span), 20 solves, best of three --------------------------------
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 20);
  }
  return best;
}
const c = BEAM_CASES.find((x) => x.key === "fixed-point")!;
const b: BeamInput = { L: 6, P: 20000, a: 2, w: 0, E: 2e11, I: 8e-5, S: 6e-4 };
const tt = time(() => solveBeamTs(c, b));
const mt = time(() => solveBeam(c, b));
console.log(`solveBeam (fixed-point, 20,000 steps): TypeScript ${(tt * 1000).toFixed(3)} ms, module ${(mt * 1000).toFixed(3)} ms`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
