// Checks geom.wasm (rust/src/align_distribute.rs, module 33, ops 3301, 3302 and 3305 (distributeMoves, the dense form)) against the TypeScript bodies of the editor's
// align and distribute maths (alignDistribute.ts: alignAxisTs, distributeAxisTs), and both against main's frozen copy
// (alignDistributeMain.ref.ts). Seeded made-up items: one to fourteen objects in three dimensions, boxes with corners in any
// order, insertion points present or not (or NaN), loci (none, one, several), a reference object or none, a reference that is no
// item, every measure. Align and distribute cases include NaN and infinite corners. Maps are compared entry by entry in their
// insertion order. Each case is answered the same way. The routed exports run strictly, so a trap or a
// hand-off throws; every case must reach the module. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/alignDistributeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { alignAxis, alignAxisTs, distributeAxis, distributeAxisTs, distributeMoves, distributeMovesTs, type Item, type Measure } from "./alignDistribute.ts";
import * as main from "./alignDistributeMain.ref.ts";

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
  if ((op === 3301 || op === 3302) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// alignAxis, distributeAxis answer on the fast lane (wasm.fastInto, 2026-12-21): counted and run strictly the same way
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if ((op === 3301 || op === 3302 || op === 3305) && wasm.inUse()) {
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
const rnd = prng(20261225);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** Object.is for numbers and strings, element by element for arrays, key by key (in order) for objects and Maps. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a === null || b === null) return a === b;
  if (a instanceof Map || b instanceof Map) {
    // a Map compares entry by entry in its insertion order, as JavaScript iterates it
    if (!(a instanceof Map) || !(b instanceof Map)) return false;
    return same([...a.entries()], [...b.entries()]);
  }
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

const SPECIAL = [0, -0, 1, -1, 0.5, 2, 3, 1e-9, 1e6];
function coord(scale: number, allowNaN: boolean): number {
  const roll = rnd();
  if (roll < 0.04) return pick(allowNaN ? [...SPECIAL, NaN, Infinity] : SPECIAL);
  if (roll < 0.1) return int(0, 6);
  return (rnd() * 2 - 1) * scale;
}

/** A made-up selection of n items in three dimensions. */
function makeItems(n: number, allowNaN: boolean): Item[] {
  const out: Item[] = [];
  for (let i = 0; i < n; i++) {
    const lo = [coord(100, allowNaN), coord(100, allowNaN), coord(100, allowNaN)];
    const hi = lo.map((v) => v + coord(30, allowNaN));
    // corners in either order, as a box may come from anywhere
    if (rnd() < 0.2) for (let k = 0; k < 3; k++) [lo[k], hi[k]] = [hi[k], lo[k]];
    const insertion = rnd() < 0.5 ? null : [coord(100, allowNaN), coord(100, allowNaN), coord(100, allowNaN)];
    const locus = rnd() < 0.15 ? [coord(100, allowNaN), coord(100, allowNaN), coord(100, allowNaN)] : null;
    out.push({ id: `o${i}`, lo, hi, insertion, locus });
  }
  return out;
}

const MEASURES: Measure[] = ["min", "center", "max", "insertion", "spacing"];
const ALIGN_MEASURES: Measure[] = ["min", "center", "max", "insertion"];

// ---- alignAxis: 3,000 cases, with references, loci and NaN corners ----------------------------------------------------
let alignCompared = 0;
let alignMoved = 0;
for (let k = 0; k < 3000; k++) {
  const n = int(0, 14);
  const list = makeItems(n, true);
  const axis = int(0, 2);
  const by = pick(ALIGN_MEASURES);
  const roll = rnd();
  const reference = roll < 0.4 && n > 0 ? pick(list).id : roll < 0.5 ? "missing" : null;
  const before = calls(3301);
  const got = alignAxis(list, axis, by, reference);
  if (n > 0 || reference !== null) check(calls(3301) === before + 1, `alignAxis case ${k} reached the module`);
  const anchor = list.find((it) => it.id === reference) ?? (list.filter((it) => it.locus).length === 1 ? list.filter((it) => it.locus)[0] : null);
  const want = alignAxisTs(list, axis, by, anchor ?? null);
  check(same(got, want), `alignAxis case ${k} (n ${n}, axis ${axis}, ${by}) matches the TypeScript`);
  check(same(want, main.alignAxis(list, axis, by, reference)), `alignAxis case ${k} matches main's copy`);
  if (got.size > 0) alignMoved++;
  alignCompared++;
}
console.log(`alignAxis: ${alignCompared} cases (${alignMoved} with moves)`);
check(alignCompared >= 3000, "alignAxis has at least 3,000 compared cases");

// ---- distributeAxis: 3,000 cases, every measure, finite corners only ---------------------------------------------------
let distCompared = 0;
for (let k = 0; k < 3000; k++) {
  const n = int(1, 12);
  const list = makeItems(n, true);
  const axis = int(0, 2);
  const by = pick(MEASURES);
  const before = calls(3302);
  const got = distributeAxis(list, axis, by);
  check(calls(3302) === before + 1, `distributeAxis case ${k} reached the module`);
  check(same(got, distributeAxisTs(list, axis, by)), `distributeAxis case ${k} (n ${n}, axis ${axis}, ${by}) matches the TypeScript`);
  check(same(got, main.distributeAxis(list, axis, by)), `distributeAxis case ${k} matches main's copy`);
  // the dense form (distributeMoves: the move of item i at index i, no Map) against the Map, item by item
  const beforeDense = calls(3305);
  const dense = Array.from(distributeMoves(list, axis, by));
  check(calls(3305) === beforeDense + 1, `distributeMoves case ${k} reached the module`);
  const denseTs = Array.from(distributeMovesTs(list, axis, by));
  check(dense.length === list.length && denseTs.length === list.length, `distributeMoves case ${k} has one move an item`);
  for (let i = 0; i < list.length; i++) {
    const want = got.get(list[i]!.id);
    check(want !== undefined && Object.is(dense[i], want), `distributeMoves case ${k} item ${i} matches the Map`);
    check(want !== undefined && Object.is(denseTs[i], want), `distributeMovesTs case ${k} item ${i} matches the Map`);
  }
  distCompared++;
}
console.log(`distributeAxis: ${distCompared} cases`);
check(distCompared >= 3000, "distributeAxis has at least 3,000 compared cases");

// ---- timing: a dozen boxes, 20,000 calls each, best of three -------------------------------------------------------------
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 20000; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 20000);
  }
  return best;
}
const boxes: Item[] = Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, lo: [i * 13, 0, 0], hi: [i * 13 + 9, 5, 2], insertion: null, locus: null }));
const tAlign = time(() => alignAxisTs(boxes, 0, "min", null));
const mAlign = time(() => alignAxis(boxes, 0, "min", null));
const tDist = time(() => distributeAxisTs(boxes, 0, "spacing"));
const mDist = time(() => distributeAxis(boxes, 0, "spacing"));
console.log(`alignAxis (12 boxes): TypeScript ${(tAlign * 1e6).toFixed(1)} ns, module ${(mAlign * 1e6).toFixed(1)} ns`);
console.log(`distributeAxis spacing (12 boxes): TypeScript ${(tDist * 1e6).toFixed(1)} ns, module ${(mDist * 1e6).toFixed(1)} ns`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
