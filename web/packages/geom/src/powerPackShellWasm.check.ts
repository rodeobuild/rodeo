// Checks geom.wasm's thickenedSurface (../rust/src/power.rs, module 6, op 614) and ringSheet (op 615) against
// powerPackShapes.ts's *Ts bodies: the same values to the bit on seeded made-up input. Surfaces: grids and tubes left
// open, cones, single triangles, boxes with a face missing, random triangles, a side shared by three faces (a sentence),
// and degenerate ones; thicknesses of nothing, a little, a lot and NaN; inside and outside. Rings: regular and random
// polygons, collinear and repeated points, two and three points, none; facing up, down, sideways and not at all. Each
// case compares the routed export with its TypeScript body, keys in order; where both throw it counts as agreeing. The
// module hands some inputs to the TypeScript (a surface with a coordinate that is not finite, a ring of fewer than three
// points): those are counted, not compared. Then times the TypeScript against the module on a realistic run (a warm
// call, best of five). Run from web/:
//   npx tsx packages/geom/src/powerPackShellWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Point3 } from "./loftShapes.ts";
import { wasm } from "./wasm.ts";
import { ringSheet, ringSheetTs, thickenedSurface, thickenedSurfaceTs } from "./powerPackShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let sentences = 0;
let bothThrow = 0;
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

const flatOf = (points: Point3[], tris: [number, number, number][]): Float64Array =>
  Float64Array.from(tris.flatMap((t) => t.flatMap((i) => points[i])));

function gridOf(r: () => number, nu: number, nv: number, warp: number): { points: Point3[]; tris: [number, number, number][] } {
  const points: Point3[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) points.push([i + (r() - 0.5) * warp, j + (r() - 0.5) * warp, (r() - 0.5) * warp * 2]);
  const idx = (i: number, j: number) => j * (nu + 1) + i;
  const tris: [number, number, number][] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) tris.push([idx(i, j), idx(i + 1, j), idx(i + 1, j + 1)], [idx(i, j), idx(i + 1, j + 1), idx(i, j + 1)]);
  return { points, tris };
}

function tubeOf(r: () => number, sides: number, rows: number): { points: Point3[]; tris: [number, number, number][] } {
  const points: Point3[] = [];
  for (let k = 0; k <= rows; k++)
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      points.push([Math.cos(a) * (3 + r() * 0.2), Math.sin(a) * 3, k * 2 + r() * 0.1]);
    }
  const idx = (i: number, k: number) => k * sides + (i % sides);
  const tris: [number, number, number][] = [];
  for (let k = 0; k < rows; k++)
    for (let i = 0; i < sides; i++) tris.push([idx(i, k), idx(i + 1, k), idx(i + 1, k + 1)], [idx(i, k), idx(i + 1, k + 1), idx(i, k + 1)]);
  return { points, tris };
}

function coneOf(r: () => number, sides: number): { points: Point3[]; tris: [number, number, number][] } {
  const points: Point3[] = [[0, 0, 4 + r()]];
  for (let i = 0; i < sides; i++) points.push([Math.cos((i / sides) * Math.PI * 2) * 3, Math.sin((i / sides) * Math.PI * 2) * 3, 0]);
  const tris: [number, number, number][] = [];
  for (let i = 0; i < sides; i++) tris.push([0, 1 + i, 1 + ((i + 1) % sides)]);
  return { points, tris };
}

function boxOpenOne(): { points: Point3[]; tris: [number, number, number][] } {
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
  return { points: p, tris: tris.slice(1) };
}

function randomTriangles(r: () => number, n: number): { points: Point3[]; tris: [number, number, number][] } {
  const points: Point3[] = Array.from({ length: n * 3 }, () => [r() * 10 - 5, r() * 10 - 5, r() * 10 - 5]);
  const tris: [number, number, number][] = Array.from({ length: n }, (_, i) => [i * 3, i * 3 + 1, i * 3 + 2]);
  return { points, tris };
}

// A side shared by three faces: the TypeScript sentence path.
const three = {
  points: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, -1, 1],
    [0, 0, 2],
  ] as Point3[],
  tris: [
    [0, 1, 2],
    [0, 1, 3],
    [0, 1, 4],
  ] as [number, number, number][],
};

// Surfaces: 120 seeds, thickness from none to a lot, inside and outside.
const thicknesses = [0, 0.05, 0.4, 3, NaN];
for (let seed = 1; seed <= 120; seed++) {
  const r = prng(seed * 6151);
  const kind = seed % 6;
  const shape =
    kind === 0 ? gridOf(r, 1 + Math.floor(r() * 5), 1 + Math.floor(r() * 5), r() * 0.2)
    : kind === 1 ? tubeOf(r, 4 + Math.floor(r() * 12), 1 + Math.floor(r() * 3))
    : kind === 2 ? coneOf(r, 3 + Math.floor(r() * 9))
    : kind === 3 ? (seed % 12 === 3 ? boxOpenOne() : gridOf(r, 2, 2, 0))
    : kind === 4 ? (seed % 12 === 4 ? three : randomTriangles(r, 1 + Math.floor(r() * 6)))
    : gridOf(r, 3, 2, 0.8);
  const flat = flatOf(shape.points, shape.tris);
  for (const t of thicknesses) {
    for (const inside of [true, false]) {
      compare(`surface ${seed} thickness ${t} inside ${inside}`, () => thickenedSurface(flat, t, inside), () => thickenedSurfaceTs(flat, t, inside));
    }
  }
}
// a coordinate that is not finite: the module hands it to the TypeScript
{
  const bad = flatOf(
    [
      [0, 0, 0],
      [NaN, 1, 0],
      [0, 2, 0],
    ],
    [[0, 1, 2]],
  );
  handOff(
    "surface with NaN",
    () => wasm.call(614, [bad, 0.5, 1]),
    () => thickenedSurface(bad, 0.5, true),
    () => thickenedSurfaceTs(bad, 0.5, true),
  );
}
// no triangles at all
compare("surface with no triangles", () => thickenedSurface(new Float64Array(0), 0.5, true), () => thickenedSurfaceTs(new Float64Array(0), 0.5, true));

// Rings: regular and random polygons, flat in any plane, with repeats and collinear points.
const UP: [number, number, number][] = [
  [0, 0, 1],
  [0, 0, -1],
  [1, 0, 0],
  [0.3, -0.7, 0.2],
  [0, 0, 0],
];
for (let seed = 1; seed <= 160; seed++) {
  const r = prng(seed * 2741);
  const n = 3 + Math.floor(r() * 14);
  const kind = seed % 5;
  let ring: Point3[];
  if (kind === 0) ring = Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * 2, Math.sin((i / n) * Math.PI * 2) * 2, 1]);
  else if (kind === 1) ring = Array.from({ length: n }, () => [r() * 4 - 2, r() * 4 - 2, 0]);
  else if (kind === 2) ring = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0], [0, 1, 0], [0, 1, 0]];
  else if (kind === 3) ring = Array.from({ length: n }, (_, i) => (i % 3 === 0 ? [1, 1, 1] : [r() * 3, r() * 3, 1]) as Point3);
  else ring = Array.from({ length: n }, (_, i) => [Math.cos(i) * (1 + r()), Math.sin(i) * (1 + r()), -1 - i * 0.01]);
  const up = UP[seed % UP.length];
  const counted = ring.length < 3;
  if (counted) {
    handOff(`ring ${seed} too short`, () => wasm.call(615, [Float64Array.from(ring.flat()), up[0], up[1], up[2]]), () => ringSheet(ring, up), () => ringSheetTs(ring, up));
  } else {
    compare(`ring ${seed} up ${up}`, () => ringSheet(ring, up), () => ringSheetTs(ring, up));
  }
}
compare("ring with no points", () => ringSheet([], [0, 0, 1]), () => ringSheetTs([], [0, 0, 1]));

// Timing: best of five, warm, on a 60 by 60 grid (a 7,200-triangle surface) and a 400-point ring.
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
const big = gridOf(prng(7), 60, 60, 0.02);
const bigFlat = flatOf(big.points, big.tris);
const tsT = best(() => thickenedSurfaceTs(bigFlat, 0.3, false));
const msT = best(() => thickenedSurface(bigFlat, 0.3, false));
const ring400: Point3[] = Array.from({ length: 400 }, (_, i) => [Math.cos((i / 400) * Math.PI * 2) * 5, Math.sin((i / 400) * Math.PI * 2) * 5, 0]);
const tsR = best(() => ringSheetTs(ring400, [0, 0, 1]));
const msR = best(() => ringSheet(ring400, [0, 0, 1]));
console.log(`timing thickenedSurface 7,200 triangles, 0.3 out: TS ${tsT.toFixed(2)} ms, module ${msT.toFixed(2)} ms`);
console.log(`timing ringSheet 400-point ring: TS ${tsR.toFixed(2)} ms, module ${msR.toFixed(2)} ms`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, sentences ${sentences}, both throw ${bothThrow}, hand-offs ${handOffs}, failures ${failures}`);
if (failures) process.exit(1);
