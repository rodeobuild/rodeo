// Checks citygml.wasm's ops 1 (triangulate) and 2 (newell) against read.ts's triangulate and newell, to the bit: the same
// triangles (or the same nothing) and the same normal, on the check's own rings (convex, concave, holes, degenerate,
// collinear, duplicate points, non-planar in 3D, NaN, -0, infinities, huge and tiny coordinates), on seeded made-up rings
// (a few thousand, every kind above, with and without holes and flips), and times both per call and on a batch. Run from web/:
//   npx tsx packages/citygml/src/citygmlGeometryWasm.check.ts </dev/null
// Routing: index.ts re-exports read.ts's triangulate and newell, so nothing here is routed; the timings say why.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { newell, triangulate, type Ring } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../citygml.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `citygml.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type V = [number, number, number];

/** read.ts's value, or the error text; a trap is a failure (strict throws). */
function run(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { thrown: (e as Error).message };
  }
}

/**
 * The module's answer for one call, strictly (no fallback). A hand-over to the TypeScript is counted and returns null;
 * an error the module raises is its message, a trap is its message too (it never equals read.ts's, so it fails).
 */
function fromModule(op: number, input: unknown[]): unknown | null {
  try {
    return wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return null;
    }
    return { thrown: (e as Error).message };
  }
}

/** Compares read.ts's triangulate with the module's op 1 on one ring. */
function triCase(ring: Ring, flip: boolean, label: string): boolean {
  const want = run(() => triangulate(ring, flip));
  const got = fromModule(1, [ring, flip]);
  compared++;
  if (got === null) return true;
  const d = differ(got, want);
  if (d) {
    failures++;
    console.log(`FAIL triangulate ${label}: ${d}`);
    return false;
  }
  return true;
}

/** Compares read.ts's newell with the module's op 2 on one ring's points. */
function newellCase(pts: number[][], label: string): boolean {
  const want = run(() => newell(pts));
  const got = fromModule(2, [pts]);
  compared++;
  if (got === null) return true;
  const d = differ(got, want);
  if (d) {
    failures++;
    console.log(`FAIL newell ${label}: ${d}`);
    return false;
  }
  return true;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const R = rng(20261213);
const int = (lo: number, hi: number): number => lo + Math.floor(R() * (hi - lo + 1));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(R() * xs.length)]!;

/** Points on a circle (convex), or a star (concave) with a radius that wobbles, in a plane tilted by a random rotation, with z noise for non-planar. */
function ringPts(n: number, star: boolean, nonPlanar: boolean, scale: number, offset: V): V[] {
  const out: V[] = [];
  const tilt = R() * Math.PI;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const rad = star ? (i % 2 ? 0.4 : 1) : 1;
    const x = Math.cos(a) * rad * scale;
    const y = Math.sin(a) * rad * scale;
    const z = nonPlanar ? (R() - 0.5) * scale * 0.7 : 0;
    const xt = x * Math.cos(tilt) - z * Math.sin(tilt);
    const zt = x * Math.sin(tilt) + z * Math.cos(tilt);
    out.push([xt + offset[0], y + offset[1], zt + offset[2]]);
  }
  return out;
}

/** A random ring with 0 to 3 holes inside the outer, each point possibly repeated, NaN, -0 or huge. */
function randomRing(): Ring {
  const n = int(3, 40);
  const scale = pick([1, 10, 1e4, 1e-3, 1e150, 1e-150]);
  const off: V = [R() * 5, R() * 5, R() * 5];
  const outer = ringPts(n, R() < 0.5, R() < 0.3, scale, off);
  const holes: V[][] = [];
  const h = int(0, 3);
  for (let k = 0; k < h; k++) holes.push(ringPts(int(3, 8), R() < 0.3, false, scale * 0.2, off));
  // damage now and then: a repeat, a NaN, a -0, an infinity
  const damage = int(0, 9);
  if (damage === 0 && outer.length) outer.push([...outer[0]] as V);
  if (damage === 1 && outer.length) outer[int(0, outer.length - 1)]![int(0, 2)] = NaN;
  if (damage === 2 && outer.length) outer[int(0, outer.length - 1)]![int(0, 2)] = -0;
  if (damage === 3 && outer.length) outer[int(0, outer.length - 1)]![int(0, 2)] = Infinity;
  if (damage === 4) outer.splice(0, 0, [...outer[outer.length - 1]!] as V);
  return { outer, holes };
}

// ---- the check's own rings ------------------------------------------------------------------------------------------------

const square: V[] = [
  [0, 0, 0],
  [10, 0, 0],
  [10, 10, 0],
  [0, 10, 0],
];
const hole: V[] = [
  [3, 3, 0],
  [7, 3, 0],
  [7, 7, 0],
  [3, 7, 0],
];
const lShape: V[] = [
  [0, 0, 0],
  [6, 0, 0],
  [6, 2, 0],
  [2, 2, 0],
  [2, 6, 0],
  [0, 6, 0],
];
const cases: [string, Ring, boolean][] = [
  ["square", { outer: square, holes: [] }, false],
  ["square, flipped", { outer: square, holes: [] }, true],
  ["square, clockwise", { outer: [...square].reverse(), holes: [] }, false],
  ["square with a hole", { outer: square, holes: [hole] }, false],
  ["square with a hole, flipped", { outer: square, holes: [hole] }, true],
  ["square with two holes", { outer: square, holes: [hole, hole.map((p) => [p[0] - 2, p[1] - 2, p[2]] as V)] }, false],
  ["L-shape (concave)", { outer: lShape, holes: [] }, false],
  ["star", { outer: ringPts(10, true, false, 5, [0, 0, 0]), holes: [] }, false],
  ["regular 60-gon", { outer: ringPts(60, false, false, 3, [1, 2, 3]), holes: [] }, false],
  ["non-planar (tilted, z noise)", { outer: ringPts(9, false, true, 4, [0, 0, 0]), holes: [] }, false],
  ["non-planar with a hole", { outer: ringPts(8, false, true, 4, [0, 0, 0]), holes: [ringPts(4, false, true, 1, [0, 0, 0])] }, true],
  ["triangle", { outer: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], holes: [] }, false],
  ["repeated closing point", { outer: [...square, [0, 0, 0]], holes: [] }, false],
  ["duplicate points", { outer: [[0, 0, 0], [0, 0, 0], [10, 0, 0], [10, 10, 0], [10, 10, 0], [0, 10, 0]], holes: [] }, false],
  ["collinear points", { outer: [[0, 0, 0], [5, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], holes: [] }, false],
  ["all collinear (zero area)", { outer: [[0, 0, 0], [5, 0, 0], [10, 0, 0]], holes: [] }, false],
  ["zero area, diagonal", { outer: [[0, 0, 0], [5, 5, 5], [10, 10, 10]], holes: [] }, false],
  ["two points", { outer: [[0, 0, 0], [1, 0, 0]], holes: [] }, false],
  ["empty outer", { outer: [], holes: [] }, false],
  ["empty outer, with a hole", { outer: [], holes: [square] }, false],
  ["hole with no points", { outer: square, holes: [[]] }, false],
  ["hole of two points", { outer: square, holes: [[[3, 3, 0], [4, 4, 0]]] }, false],
  ["NaN coordinate", { outer: [[0, 0, 0], [NaN, 0, 0], [10, 10, 0], [0, 10, 0]], holes: [] }, false],
  ["-0 coordinates", { outer: [[-0, -0, -0], [10, -0, 0], [10, 10, -0], [-0, 10, 0]], holes: [] }, false],
  ["infinite coordinate", { outer: [[0, 0, 0], [Infinity, 0, 0], [10, 10, 0], [0, 10, 0]], holes: [] }, false],
  ["huge coordinates (1e150)", { outer: square.map((p) => p.map((c) => c * 1e149) as V), holes: [] }, false],
  ["tiny coordinates (1e-150)", { outer: square.map((p) => p.map((c) => c * 1e-151) as V), holes: [] }, false],
  ["short points (missing z)", { outer: [[0, 0], [10, 0], [10, 10], [0, 10]] as unknown as V[], holes: [] }, false],
];
let ownOk = 0;
for (const [label, ring, flip] of cases) if (triCase(ring, flip, label)) ownOk++;
check(ownOk === cases.length, `triangulate: the check's ${cases.length} rings agree (${handed} handed to TypeScript so far)`);

let newellOk = 0;
for (const [label, ring] of cases) if (newellCase(ring.outer, label)) newellOk++;
check(newellOk === cases.length, `newell: the same ${cases.length} rings' points agree`);

// ---- seeded made-up rings ----------------------------------------------------------------------------------------------------

const ROUNDS = Number(process.env.CITYGML_GEOM_ROUNDS ?? 3000);
let madeOk = 0;
for (let k = 0; k < ROUNDS; k++) {
  const ring = randomRing();
  const flip = R() < 0.5;
  if (triCase(ring, flip, `seeded round ${k}`)) madeOk++;
  if (newellCase(ring.outer, `seeded round ${k}`)) madeOk++;
}
check(madeOk === ROUNDS * 2, `made-up rings: ${ROUNDS} seeded rounds, triangulate and newell (${compared} comparisons, ${handed} handed to TypeScript)`);

// ---- timing: per call, and on a batch -----------------------------------------------------------------------------------------

function best(f: () => unknown): number {
  let t = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    f();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
}

const typical: Ring = { outer: ringPts(12, true, false, 5, [0, 0, 0]), holes: [ringPts(6, false, false, 1, [0, 0, 0])] };
const CALLS = 20000;
const perTs = best(() => {
  for (let i = 0; i < CALLS; i++) triangulate(typical, false);
}) / CALLS;
const perWasm = best(() => {
  for (let i = 0; i < CALLS; i++) wasm.strict(1, [typical, false]);
}) / CALLS;
console.log(`timing, one 12-point ring with a hole (per call, best of three over ${CALLS}): TypeScript ${(perTs * 1000).toFixed(2)} µs, module ${(perWasm * 1000).toFixed(2)} µs`);

const batch: Ring[] = Array.from({ length: 5000 }, () => randomRing());
const batchTs = best(() => {
  for (const r of batch) triangulate(r, false);
});
const batchWasm = best(() => {
  for (const r of batch) wasm.strict(1, [r, false]);
});
console.log(`timing, a batch of ${batch.length} made-up rings (best of three): TypeScript ${batchTs.toFixed(1)} ms, module ${batchWasm.toFixed(1)} ms`);

const newTs = best(() => {
  for (let i = 0; i < CALLS; i++) newell(typical.outer);
}) / CALLS;
const newWasm = best(() => {
  for (let i = 0; i < CALLS; i++) wasm.strict(2, [typical.outer]);
}) / CALLS;
console.log(`timing, newell of the same ring (per call): TypeScript ${(newTs * 1000).toFixed(2)} µs, module ${(newWasm * 1000).toFixed(2)} µs`);

check(failures === 0, `${compared} comparisons, ${handed} handed to TypeScript, ${failures} failures`);
if (failures) process.exit(1);
