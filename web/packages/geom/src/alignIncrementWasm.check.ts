// Checks geom.wasm (rust/src/align_distribute.rs, module 33, op 3303) against the TypeScript body of the editor's Align by
// Increment maths (alignIncrement.ts: incrementMovesTs), and both against main's frozen copy (alignIncrementMain.ref.ts).
// Seeded made-up input: points from zero to large, negative and halves (so the rounding goes both ways, and -0 comes up), the
// increment from tiny to large, zero and infinite, NaN points, heights present or none, every combination of axes ticked.
// Each case is answered the same way. The routed export runs strictly, so a trap or a hand-off throws; every case must reach
// the module. Then times the TypeScript against the module on a made-up selection. Run from web/:
//   npx tsx packages/geom/src/alignIncrementWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  incrementInput,
  incrementMoves,
  incrementMovesFlat,
  incrementMovesFromInput,
  incrementMovesIntoTs,
  incrementMovesNumbersTs,
  incrementMovesTs,
  setIncrementRow,
  type IncrementRow,
} from "./alignIncrement.ts";
import * as main from "./alignIncrementMain.ref.ts";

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
  if (op === 3303 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

// incrementMoves answers on the fast lane (wasm.fastInto, 2026-12-21): counted and run strictly
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op === 3303 && wasm.inUse()) {
    moduleCalls++;
    return realFastInto.call(wasm, op, input, out, true);
  }
  return realFastInto.call(wasm, op, input, out, strict);
};
// the kept input's own form (incrementInput gives the lane's buffer with a module that has the lane): run strictly
const runWasm = wasm as unknown as { fastRunIn: (op: number, n: number, strict?: boolean) => number };
const realFastRunIn = runWasm.fastRunIn;
runWasm.fastRunIn = (op: number, n: number, strict?: boolean): number => {
  if (op === 3303 && wasm.inUse()) {
    moduleCalls++;
    return realFastRunIn.call(wasm, op, n, true);
  }
  return realFastRunIn.call(wasm, op, n, strict);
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
const rnd = prng(20261226);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** Object.is for numbers, element by element for arrays, key by key (in order) for objects. */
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

const SPECIAL = [0, -0, 0.5, -0.5, 1, -1, 2.5, 1e6, -1e6];
function point(scale: number): number {
  const roll = rnd();
  if (roll < 0.05) return pick(SPECIAL);
  if (roll < 0.07) return pick([NaN, Infinity, -Infinity]);
  if (roll < 0.15) return int(-20, 20) / 2;
  return (rnd() * 2 - 1) * scale;
}
function increment(): number {
  const roll = rnd();
  if (roll < 0.05) return pick([0, -0, NaN, Infinity]);
  if (roll < 0.25) return pick([152.4, 304.8, 25.4, 100, 1, 0.5]);
  return rnd() * 2000;
}

// ---- moves: 4,000 cases, each with rows and every combination of axes ticked --------------------------------------
let compared = 0;
let moved = 0;
for (let k = 0; k < 4000; k++) {
  const n = int(0, 12);
  const rows: IncrementRow[] = [];
  for (let i = 0; i < n; i++) {
    const z = rnd() < 0.4 ? null : point(5000);
    rows.push({ atX: point(20000), atY: point(20000), z });
  }
  const axes = { x: rnd() < 0.7, y: rnd() < 0.7, z: rnd() < 0.4, plan: increment(), step: increment() };
  const before = moduleCalls;
  const got = incrementMoves(rows, axes);
  check(moduleCalls === before + 1, `incrementMoves case ${k} reached the module`);
  check(same(got, incrementMovesTs(rows, axes)), `incrementMoves case ${k} (${n} rows) matches the TypeScript`);
  check(same(got, main.incrementMoves(rows, axes)), `incrementMoves case ${k} (${n} rows) matches main's copy`);
  // the flat form (what the editor reads): the kept answer, first 3n numbers, the same as the objects and as the TypeScript's flat body
  const flat = incrementMovesFlat(rows, axes);
  const flatTs = new Float64Array(3 * n);
  incrementMovesIntoTs(rows, axes, flatTs);
  let flatDiff = 0;
  for (let i = 0; i < n; i++) {
    const want = [got[i]!.dx, got[i]!.dy, got[i]!.dz];
    for (let c = 0; c < 3; c++) {
      if (!Object.is(flat[3 * i + c], want[c]) || !Object.is(flat[3 * i + c], flatTs[3 * i + c])) flatDiff++;
    }
  }
  check(flatDiff === 0, `incrementMovesFlat case ${k} (${n} rows) matches the objects and the TypeScript`);
  // the kept input the editor writes (incrementInput, setIncrementRow): the module's answer and the TypeScript body that reads the
  // same numbers, both against the objects' moves
  const IN = incrementInput(n, axes);
  for (let i = 0; i < n; i++) setIncrementRow(IN, i, rows[i]!.atX, rows[i]!.atY, rows[i]!.z);
  // the TypeScript first: the module's answer is written over the input's start (in the lane's buffer it is the input itself)
  const numbersTs = new Float64Array(3 * n);
  incrementMovesNumbersTs(IN, n, numbersTs);
  const routedIn = Array.from(incrementMovesFromInput(IN, n)).slice(0, 3 * n);
  let inDiff = routedIn.length === 3 * n ? 0 : 1;
  for (let i = 0; i < n; i++) {
    const want = [got[i]!.dx, got[i]!.dy, got[i]!.dz];
    for (let c = 0; c < 3; c++) {
      if (!Object.is(routedIn[3 * i + c], want[c]) || !Object.is(numbersTs[3 * i + c], want[c])) inDiff++;
    }
  }
  check(inDiff === 0, `incrementMovesFromInput case ${k} (${n} rows) matches the objects and the numbers' TypeScript`);
  if (got.some((m) => m.dx !== 0 || m.dy !== 0 || m.dz !== 0)) moved++;
  compared++;
}
console.log(`incrementMoves: ${compared} cases (${moved} with moves)`);
check(compared >= 4000, "incrementMoves has at least 4,000 compared cases");

// ---- timing: 200 objects, 2,000 calls each, best of three ---------------------------------------------------------------
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 2000);
  }
  return best;
}
const sel: IncrementRow[] = Array.from({ length: 200 }, (_, i) => ({ atX: i * 137.3, atY: i * 51.7, z: i % 3 === 0 ? null : i * 9.1 }));
const ax = { x: true, y: true, z: true, plan: 152.4, step: 152.4 };
const tt = time(() => incrementMovesTs(sel, ax));
const mt = time(() => incrementMoves(sel, ax));
console.log(`incrementMoves (200 objects): TypeScript ${(tt * 1e3).toFixed(3)} ms, module ${(mt * 1e3).toFixed(3)} ms`);
const flatOut = new Float64Array(600);
const ft = time(() => incrementMovesIntoTs(sel, ax, flatOut));
const fm = time(() => incrementMovesFlat(sel, ax));
console.log(`incrementMovesFlat (200 rows): TypeScript ${(ft * 1e3).toFixed(3)} ms, module ${(fm * 1e3).toFixed(3)} ms`);
console.log(`module calls: ${moduleCalls}`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
