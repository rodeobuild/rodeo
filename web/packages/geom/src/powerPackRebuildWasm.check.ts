// Checks geom.wasm's rebuiltCurve (../rust/src/power.rs, module 6, op 611) and rebuiltSurface (op 612) against
// powerPackShapes.ts's *Ts bodies: the same values to the bit on seeded made-up input. Curves: open and closed polylines,
// repeated and collinear points, a single point, none, NaN, and counts that are whole, fractional, one, zero and NaN.
// Surfaces: grids with warped points (four sides), tubes left open at both ends (two rings), boxes with no open rim (a
// sentence), random triangles, and degenerate ones. Each case compares the routed export with its TypeScript body, keys
// in order; where both throw it counts as agreeing. The module hands some inputs to the TypeScript (a count that is not a
// whole number of two or more, a point that is not finite, an edge with too few points): those are counted, not compared.
// Then times the TypeScript against the module on a realistic run (a warm call, best of five). Run from web/:
//   npx tsx packages/geom/src/powerPackRebuildWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { LoftCurve, Point3 } from "./loftShapes.ts";
import { wasm } from "./wasm.ts";
import { rebuiltCurve, rebuiltCurveTs, rebuiltSurface, rebuiltSurfaceTs } from "./powerPackShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let bothThrow = 0;
let sentences = 0;
let handOffs = 0;
function fail(what: string): void {
  console.log(`FAIL ${what}`);
  failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) fail(`geom.wasm starts (${bytes.length} bytes)`);

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Whether two answers agree to the bit, keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => same(v, b[i]));
  }
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    if (ka.join() !== Object.keys(b).join()) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** Runs f, giving its answer or the error it threw. */
function answer<T>(f: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** Compares the routed export with its TypeScript body on one call. */
function compare(what: string, routed: () => unknown, ts: () => unknown): void {
  cases++;
  const r = answer(routed);
  const t = answer(ts);
  if (!r.ok && !t.ok) {
    bothThrow++;
    return;
  }
  if (!r.ok || !t.ok) return fail(`${what}: one side threw (${r.ok ? "" : r.error}${t.ok ? "" : t.error})`);
  if (typeof t.value === "string") sentences++;
  else nonEmpty++;
  if (!same(r.value, t.value)) fail(`${what}: module differs from the TypeScript`);
}

/** Counts a call the module hands to the TypeScript (probe calls the module direct), and checks the TypeScript's answer. */
function handOff(what: string, probe: () => unknown, routed: () => unknown, ts: () => unknown): void {
  if (probe() === NO_WASM) handOffs++;
  else fail(`${what}: expected a hand-off`);
  compare(what, routed, ts);
}

const curveArgs = (c: LoftCurve, count: number): unknown[] => [Float64Array.from(c.points.flatMap((p) => [...p])), c.closed ? 1 : 0, count];

const pt = (r: () => number): Point3 => [r() * 10 - 5, r() * 10 - 5, r() * 10 - 5];

function curveOf(r: () => number, kind: number): LoftCurve {
  const n = 2 + Math.floor(r() * 10);
  if (kind === 0) return { points: Array.from({ length: n }, () => pt(r)), closed: false };
  if (kind === 1) return { points: Array.from({ length: Math.max(3, n) }, () => pt(r)), closed: true };
  if (kind === 2) {
    // repeated and collinear points on a line
    const a = pt(r);
    const b = pt(r);
    const points: Point3[] = [a];
    for (let i = 0; i < n; i++) points.push(r() < 0.3 ? points[points.length - 1] : [a[0] + (b[0] - a[0]) * (i / n), a[1] + (b[1] - a[1]) * (i / n), a[2]]);
    return { points, closed: r() < 0.5 };
  }
  if (kind === 3) {
    // a bent circle, closed or open
    const m = 3 + Math.floor(r() * 30);
    const points = Array.from({ length: m }, (_, i) => [Math.cos((i / m) * Math.PI * 2) * 4, Math.sin((i / m) * Math.PI * 2) * 4, i * 0.1] as Point3);
    return { points, closed: r() < 0.5 };
  }
  if (kind === 4) return { points: [pt(r)], closed: false };
  if (kind === 5) return { points: [pt(r), pt(r)], closed: r() < 0.5 };
  // the same point over and over
  const p = pt(r);
  return { points: Array.from({ length: n }, () => [...p] as Point3), closed: r() < 0.5 };
}

// Curves: 6 kinds, counts from 2 to 25, 0 and 1, fractional, NaN, and a non-finite point.
for (let seed = 1; seed <= 240; seed++) {
  const r = prng(seed * 7919);
  const c = curveOf(r, seed % 7);
  const counts = [2 + Math.floor(r() * 24), 2, 3, 25, 1, 0, 2.5, NaN];
  for (const count of counts) {
    if (count !== Math.floor(count) || count < 2) {
      handOff(`curve ${seed} count ${count}`, () => wasm.call(611, curveArgs(c, count)), () => rebuiltCurve(c, count), () => rebuiltCurveTs(c, count));
    } else {
      compare(`curve ${seed} count ${count}`, () => rebuiltCurve(c, count), () => rebuiltCurveTs(c, count));
    }
  }
}
// a point that is not finite: the module hands it to the TypeScript
{
  const bad: LoftCurve = { points: [[0, 0, 0], [NaN, 1, 0], [2, 2, 0]], closed: false };
  handOff("curve with NaN", () => wasm.call(611, curveArgs(bad, 5)), () => rebuiltCurve(bad, 5), () => rebuiltCurveTs(bad, 5));
}
// no points at all
{
  const none: LoftCurve = { points: [], closed: false };
  compare("curve with no points", () => rebuiltCurve(none, 4), () => rebuiltCurveTs(none, 4));
}

// Surfaces: grids (four sides), tubes (two open rings), boxes (no open rim), random triangles, degenerate ones.
function triangleFlat(points: Point3[], tris: [number, number, number][]): Float64Array {
  return Float64Array.from(tris.flatMap((t) => t.flatMap((i) => points[i])));
}

function gridOf(r: () => number, nu: number, nv: number, warp: number): { points: Point3[]; tris: [number, number, number][] } {
  const points: Point3[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) points.push([i + (r() - 0.5) * warp, j + (r() - 0.5) * warp, (r() - 0.5) * warp * 2]);
  const idx = (i: number, j: number) => j * (nu + 1) + i;
  const tris: [number, number, number][] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) tris.push([idx(i, j), idx(i + 1, j), idx(i + 1, j + 1)], [idx(i, j), idx(i + 1, j + 1), idx(i, j + 1)]);
  return { points, tris };
}

function tubeOf(r: () => number, sides: number, rows: number, bend: number): { points: Point3[]; tris: [number, number, number][] } {
  const points: Point3[] = [];
  for (let k = 0; k <= rows; k++)
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      points.push([Math.cos(a) * 3 + (r() - 0.5) * bend, Math.sin(a) * 3, k * 2]);
    }
  const idx = (i: number, k: number) => k * sides + (i % sides);
  const tris: [number, number, number][] = [];
  for (let k = 0; k < rows; k++)
    for (let i = 0; i < sides; i++) tris.push([idx(i, k), idx(i + 1, k), idx(i + 1, k + 1)], [idx(i, k), idx(i + 1, k + 1), idx(i, k + 1)]);
  return { points, tris };
}

function boxOf(): { points: Point3[]; tris: [number, number, number][] } {
  const p: Point3[] = [
    [0, 0, 0],
    [2, 0, 0],
    [2, 2, 0],
    [0, 2, 0],
    [0, 0, 2],
    [2, 0, 2],
    [2, 2, 2],
    [0, 2, 2],
  ];
  const tris: [number, number, number][] = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ];
  return { points: p, tris };
}

function randomTriangles(r: () => number, n: number): { points: Point3[]; tris: [number, number, number][] } {
  const points = Array.from({ length: n * 3 }, () => pt(r));
  const tris: [number, number, number][] = Array.from({ length: n }, (_, i) => [i * 3, i * 3 + 1, i * 3 + 2]);
  return { points, tris };
}

for (let seed = 1; seed <= 90; seed++) {
  const r = prng(seed * 104729);
  const kind = seed % 4;
  const shape =
    kind === 0 ? gridOf(r, 2 + Math.floor(r() * 5), 2 + Math.floor(r() * 5), r() * 0.08)
    : kind === 1 ? tubeOf(r, 14 + Math.floor(r() * 17), 1 + Math.floor(r() * 4), r() * 0.02)
    : kind === 2 ? (seed % 8 === 2 ? boxOf() : gridOf(r, 1 + Math.floor(r() * 3), 1 + Math.floor(r() * 3), 0))
    : randomTriangles(r, 1 + Math.floor(r() * 8));
  const flat = triangleFlat(shape.points, shape.tris);
  const grids: [number, number][] = [
    [2, 2],
    [3 + Math.floor(r() * 4), 2 + Math.floor(r() * 4)],
    [5, 3],
  ];
  for (const [u, v] of grids) {
    compare(`surface ${seed} u ${u} v ${v}`, () => rebuiltSurface(flat, u, v), () => rebuiltSurfaceTs(flat, u, v));
  }
}
// counts the module hands to the TypeScript: not whole, or below two
{
  const g = gridOf(prng(5), 3, 3, 0.2);
  const flat = triangleFlat(g.points, g.tris);
  handOff("surface with u 2.5", () => wasm.call(612, [flat, 2.5, 3]), () => rebuiltSurface(flat, 2.5, 3), () => rebuiltSurfaceTs(flat, 2.5, 3));
  handOff("surface with v 1", () => wasm.call(612, [flat, 3, 1]), () => rebuiltSurface(flat, 3, 1), () => rebuiltSurfaceTs(flat, 3, 1));
}
// an empty surface: the TypeScript throws, the module hands it over
compare("surface with no triangles", () => rebuiltSurface(new Float64Array(0), 3, 3), () => rebuiltSurfaceTs(new Float64Array(0), 3, 3));

// Timing: best of five, warm, on a 2,000-point curve and a 30 by 30 warped grid rebuilt to 20 by 20.
function best(f: () => unknown): number {
  f();
  let min = Infinity;
  for (let k = 0; k < 5; k++) {
    const t0 = performance.now();
    f();
    min = Math.min(min, performance.now() - t0);
  }
  return min;
}
const r = prng(99);
const long: LoftCurve = { points: Array.from({ length: 2000 }, (_, i) => [Math.cos(i / 300) * 5, Math.sin(i / 300) * 5, i * 0.01 + r() * 0.001] as Point3), closed: false };
const big = gridOf(prng(42), 30, 30, 0.02);
const bigFlat = triangleFlat(big.points, big.tris);
const tc = best(() => rebuiltCurveTs(long, 400));
const mc = best(() => rebuiltCurve(long, 400));
const ts = best(() => rebuiltSurfaceTs(bigFlat, 20, 20));
const ms = best(() => rebuiltSurface(bigFlat, 20, 20));
console.log(`timing rebuiltCurve 2,000 points to 400: TS ${tc.toFixed(2)} ms, module ${mc.toFixed(2)} ms`);
const made = rebuiltSurfaceTs(bigFlat, 20, 20);
const shape = typeof made === "string" ? made : `${made.rings.length} x ${made.rings[0].length} points`;
console.log(`timing rebuiltSurface 1,800 triangles to 20 x 20 (${shape}): TS ${ts.toFixed(2)} ms, module ${ms.toFixed(2)} ms`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, sentences ${sentences}, both throw ${bothThrow}, hand-offs ${handOffs}, failures ${failures}`);
if (failures) process.exit(1);
