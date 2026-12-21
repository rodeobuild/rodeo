// Checks pointsBox.ts's box (op 1470, vwx/rust/src/points_box.rs) against pointsBoxTs, to the bit, in node:
//
//   cd web && perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/vwx/src/pointsBoxWasm.check.ts </dev/null
//
// Parts: (1) made-up arrays of Float32Array and Float64Array (one to three per call, lengths 0 to 300 and some not whole
// triples), seeded: random values, zeros of both signs, NaN, Infinity and -Infinity, tiny and huge values; each case
// compared as the module gives it (wasm.strict on op 1470, so a hand-over fails) with pointsBoxTs, every number by
// Object.is; (2) pointsBox (the routed call) against pointsBoxTs on the same cases; (3) timings, best of three, on
// 20,000 triangles and 20,000 edges (9 and 6 floats a record), TypeScript against the routed call.
// Prints counts and timings only.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { pointsBox, pointsBoxMessage, pointsBoxRoom, pointsBoxTs } from "./pointsBox.ts";
import type { PointsBox } from "./pointsBox.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

let seed = 0x5eed1;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};

const SPECIAL = [0, -0, NaN, Infinity, -Infinity, 1e-310, -1e-310, 3.4e38, -3.4e38, 1, -1];

/** One made-up array: `n` values, from a random mix of kinds, as Float32Array or Float64Array. */
function made(n: number, wide: boolean): Float32Array | Float64Array {
  const a = wide ? new Float64Array(n) : new Float32Array(n);
  const special = rnd() < 0.5;
  for (let i = 0; i < n; i++) {
    a[i] = special && rnd() < 0.2 ? SPECIAL[Math.floor(rnd() * SPECIAL.length)] : (rnd() - 0.5) * (rnd() < 0.1 ? 2e6 : 200);
  }
  return a;
}

const SIZES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 27, 99, 300];
const cases: (Float32Array | Float64Array)[][] = [];
for (let c = 0; c < 2000; c++) {
  const count = 1 + Math.floor(rnd() * 3);
  const arrays: (Float32Array | Float64Array)[] = [];
  for (let k = 0; k < count; k++) {
    const n = SIZES[Math.floor(rnd() * SIZES.length)];
    arrays.push(made(n, rnd() < 0.5));
  }
  cases.push(arrays);
}
// the zeros of both signs alone, and all-NaN and all-infinite arrays
cases.push([new Float64Array([0, -0, 0])], [new Float64Array([-0, -0, -0])], [new Float64Array([NaN, 1, 2, 3])], [new Float32Array([Infinity, -Infinity, 0])]);
cases.push([new Float64Array([]), new Float32Array([])], [new Float64Array([1, 2, 3, 4, 5])]);

const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

let compared = 0;
let diffs = 0;
let routedDiffs = 0;
let nonEmpty = 0;
for (const arrays of cases) {
  // the module on the same input: the flat list as the routed call makes it
  let n = 0;
  for (const a of arrays) n += a.length - (a.length % 3);
  const xyz = new Float64Array(n);
  let at = 0;
  for (const a of arrays) {
    const m = a.length - (a.length % 3);
    for (let i = 0; i < m; i++) xyz[at++] = a[i];
  }
  const ts = pointsBoxTs(arrays);
  const tsFlat = [...ts.lo, ...ts.hi];
  let rust: number[];
  if (n === 0) {
    rust = tsFlat;
  } else {
    const out = wasm.strict(1470, [xyz]) as Float64Array;
    rust = Array.from(out);
    if (rust.length !== 6) throw new Error(`op 1470 gave ${rust.length} numbers`);
    nonEmpty++;
  }
  compared++;
  if (!same(rust, tsFlat)) diffs++;
  const routed = pointsBox(arrays);
  if (!same([...routed.lo, ...routed.hi], tsFlat)) routedDiffs++;
}
console.log(`pointsBox: ${compared} made-up cases compared (${nonEmpty} through the module), ${diffs} differences; routed call: ${routedDiffs} differences`);

// (2b) the room path forced (pointsBoxRoom, op 1478) on every all-Float32Array case: a case with points must give a box,
// a case with none must give null; then the fallback forced by making wasm.room give nothing: pointsBoxRoom gives null, and
// pointsBox and pointsBoxMessage (op 1470) still match the TypeScript.
const flatOf = (b: PointsBox): number[] => [...b.lo, ...b.hi];
let roomCases = 0;
let roomCompared = 0;
let roomDiffs = 0;
let roomNullOk = 0;
let roomBad = 0;
for (const arrays of cases) {
  if (!arrays.every((a) => a instanceof Float32Array)) continue;
  roomCases++;
  const f32 = arrays as Float32Array[];
  const points = f32.reduce((acc, a) => acc + a.length - (a.length % 3), 0);
  const ts = flatOf(pointsBoxTs(f32));
  const room = pointsBoxRoom(f32);
  if (points === 0) {
    if (room === null) roomNullOk++;
    else roomBad++;
    continue;
  }
  if (room === null) {
    roomBad++;
    continue;
  }
  roomCompared++;
  if (!same(flatOf(room), ts)) roomDiffs++;
}
console.log(`pointsBoxRoom (op 1478, forced): ${roomCompared} Float32 cases with points compared, ${roomDiffs} differences; ${roomNullOk} with no points gave null; ${roomBad} unexpected nulls or boxes`);

const realRoom = wasm.room;
let fallbackCompared = 0;
let fallbackDiffs = 0;
let fallbackNull = 0;
wasm.room = () => null;
try {
  for (const arrays of cases) {
    const ts = flatOf(pointsBoxTs(arrays));
    if (arrays.every((a) => a instanceof Float32Array) && arrays.some((a) => a.length >= 3)) {
      if (pointsBoxRoom(arrays as Float32Array[]) === null) fallbackNull++;
    }
    fallbackCompared++;
    if (!same(flatOf(pointsBox(arrays)), ts)) fallbackDiffs++;
    if (!same(flatOf(pointsBoxMessage(arrays)), ts)) fallbackDiffs++;
  }
} finally {
  wasm.room = realRoom;
}
console.log(`pointsBox with no room (forced fallback): ${fallbackCompared} cases, ${fallbackDiffs} differences; room refused ${fallbackNull} times`);
if (roomDiffs > 0 || roomBad > 0 || fallbackDiffs > 0) throw new Error(`room path differs: ${roomDiffs} room, ${roomBad} unexpected, ${fallbackDiffs} fallback`);

// (3) timings: 20,000 triangles (9 floats each) and 20,000 edges (6 each), warm, best of three
const tris = new Float32Array(20000 * 9).map(() => (rnd() - 0.5) * 1000);
const edges = new Float32Array(20000 * 6).map(() => (rnd() - 0.5) * 1000);
const arrays = [tris, edges];
const best = (f: () => void): number => {
  let t = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    f();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
};
const tsMs = best(() => pointsBoxTs(arrays));
const rustMs = best(() => pointsBox(arrays));
const messageMs = best(() => pointsBoxMessage(arrays));
console.log(`timing, 20,000 triangles and 20,000 edges: TypeScript ${tsMs.toFixed(2)} ms, routed call (room) ${rustMs.toFixed(2)} ms, message path ${messageMs.toFixed(2)} ms`);
if (diffs > 0 || routedDiffs > 0) throw new Error(`pointsBox differs: ${diffs} direct, ${routedDiffs} routed`);
console.log("pointsBoxWasm: ok");
