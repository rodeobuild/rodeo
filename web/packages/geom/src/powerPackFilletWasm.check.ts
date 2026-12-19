// Checks geom.wasm's filletSurface (../rust/src/power.rs, module 6, op 613) against powerPackShapes.ts's filletSurfaceTs
// body: the same values to the bit on seeded made-up input. Surfaces: two grids of planes meeting at angles from 20 to
// 160 degrees, with noise, flips and radii from a sliver to a lot; two tubes crossing (a closed centre line); random
// triangles; single triangles, collinear and repeated points, an empty surface, two surfaces that never come close (a
// sentence). Each of the four section kinds is run. Each case compares the routed export with its TypeScript body, keys
// in order; where both throw it counts as agreeing. A surface with a coordinate that is not finite is handed to the
// TypeScript and counted. Then times the TypeScript against the module on two 1,800-triangle grids that cross (warm,
// best of five). Run from web/:
//   npx tsx packages/geom/src/powerPackFilletWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Point3 } from "./loftShapes.ts";
import { wasm } from "./wasm.ts";
import { filletSurface, filletSurfaceTs, type FilletFit, type FilletSection } from "./powerPackShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let sentences = 0;
let bothThrow = 0;
let handOffs = 0;
let closedChains = 0;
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

/** A fillet answer as keys in order, or the sentence. */
const keyed = (f: FilletFit | string): unknown => (typeof f === "string" ? f : [f.rings, f.closedChain, f.trimmedA, f.trimmedB]);

/** Compares the routed export with its TypeScript body on one call. */
function compare(what: string, routed: () => FilletFit | string, ts: () => FilletFit | string): void {
  cases++;
  const r = answer(routed);
  const t = answer(ts);
  if (!r.ok && !t.ok) {
    bothThrow++;
    return;
  }
  if (!r.ok || !t.ok) return fail(`${what}: one side threw (${r.ok ? "" : r.error}${t.ok ? "" : t.error})`);
  if (typeof t.value === "string") sentences++;
  else {
    nonEmpty++;
    if (t.value.closedChain) closedChains++;
  }
  if (!same(keyed(r.value), keyed(t.value))) fail(`${what}: module differs from the TypeScript`);
}

type Mesh = { points: Point3[]; tris: [number, number, number][] };

const flatOf = (m: Mesh): Float64Array => Float64Array.from(m.tris.flatMap((t) => t.flatMap((i) => m.points[i])));

/** A grid over origin + eu * i/nu + ev * j/nv, each corner moved by up to `noise`. */
function gridOf(r: () => number, origin: Point3, eu: Point3, ev: Point3, nu: number, nv: number, noise: number): Mesh {
  const points: Point3[] = [];
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const [u, v] = [i / nu, j / nv];
      points.push([
        origin[0] + eu[0] * u + ev[0] * v + (r() - 0.5) * noise,
        origin[1] + eu[1] * u + ev[1] * v + (r() - 0.5) * noise,
        origin[2] + eu[2] * u + ev[2] * v + (r() - 0.5) * noise,
      ]);
    }
  const idx = (i: number, j: number) => j * (nu + 1) + i;
  const tris: [number, number, number][] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) tris.push([idx(i, j), idx(i + 1, j), idx(i + 1, j + 1)], [idx(i, j), idx(i + 1, j + 1), idx(i, j + 1)]);
  return { points, tris };
}

/** A tube about the z axis through the origin, of radius `radius` and height 6; `axisX` turns it to run along x. */
function tubeOf(r: () => number, radius: number, sides: number, rows: number, axisX: boolean): Mesh {
  const points: Point3[] = [];
  for (let k = 0; k <= rows; k++)
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const p: Point3 = [Math.cos(a) * (radius + r() * 0.01), Math.sin(a) * radius, -3 + (k * 6) / rows];
      points.push(axisX ? [p[2], p[0], p[1]] : p);
    }
  const idx = (i: number, k: number) => k * sides + (i % sides);
  const tris: [number, number, number][] = [];
  for (let k = 0; k < rows; k++)
    for (let i = 0; i < sides; i++) tris.push([idx(i, k), idx(i + 1, k), idx(i + 1, k + 1)], [idx(i, k), idx(i + 1, k + 1), idx(i, k + 1)]);
  return { points, tris };
}

function randomTris(r: () => number, n: number): Mesh {
  const points: Point3[] = [];
  const tris: [number, number, number][] = [];
  for (let i = 0; i < n * 3; i++) points.push([r() * 4 - 2, r() * 4 - 2, r() * 4 - 2]);
  for (let i = 0; i < n; i++) tris.push([3 * i, 3 * i + 1, 3 * i + 2]);
  return { points, tris };
}

const KINDS: FilletSection[] = ["circular", "linear", "tangent", "curvature"];
const kindOf = (seed: number): FilletSection => KINDS[seed % 4];

// Two planes meeting along a line at an angle: A lies flat, B rises from its edge at `angle`.
for (let seed = 1; seed <= 120; seed++) {
  const r = prng(seed * 3187);
  const angle = ((20 + (seed * 37) % 141) * Math.PI) / 180;
  const nu = 3 + (seed % 5);
  const nv = 2 + (seed % 4);
  const a = gridOf(r, [0, -2, 0], [4, 0, 0], [0, 4, 0], nu, nv, seed % 3 === 0 ? 0 : 0.05);
  const b = gridOf(r, [2, -2, 0], [0, 4, 0], [3 * Math.cos(angle), 0, 3 * Math.sin(angle)], nu + 1, nv, 0.04);
  const fa = flatOf(a);
  const fb = flatOf(b);
  const o = { radius: [0.05, 0.2, 0.6, 1.2][seed % 4], section: kindOf(seed), flipA: seed % 6 === 0, flipB: seed % 7 === 0 };
  compare(`planes ${seed} angle ${Math.round((angle * 180) / Math.PI)} ${o.section} radius ${o.radius}`, () => filletSurface(fa, fb, o), () => filletSurfaceTs(fa, fb, o));
}

// Two tubes crossing: the centre line of the fillet runs round on itself.
for (let seed = 1; seed <= 20; seed++) {
  const r = prng(seed * 911);
  const ta = tubeOf(r, 3, 24, 8, false);
  const tb = tubeOf(r, 3, 24, 8, true);
  const fa = flatOf(ta);
  const fb = flatOf(tb);
  const o = { radius: 0.4 + (seed % 3) * 0.2, section: kindOf(seed), flipA: false, flipB: seed % 2 === 0 };
  compare(`tubes ${seed} ${o.section}`, () => filletSurface(fa, fb, o), () => filletSurfaceTs(fa, fb, o));
}

// Random triangles, with a fillet and without.
for (let seed = 1; seed <= 60; seed++) {
  const r = prng(seed * 6091);
  const fa = flatOf(randomTris(r, 2 + (seed % 6)));
  const fb = flatOf(randomTris(r, 2 + (seed % 5)));
  const o = { radius: [0.5, 1.5, 3][seed % 3], section: kindOf(seed), flipA: seed % 2 === 0, flipB: seed % 3 === 0 };
  compare(`random ${seed} ${o.section}`, () => filletSurface(fa, fb, o), () => filletSurfaceTs(fa, fb, o));
}

// Degenerate: a single triangle each, collinear and repeated points, an empty surface, two that never come close.
const plain = { radius: 0.5, section: "circular" as FilletSection, flipA: false, flipB: false };
const tri: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
const single = Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const singleB = Float64Array.from([0, 0, 0.2, 1, 0, 0.2, 0, 1, 0.2]);
compare("single triangles touching", () => filletSurface(single, singleB, plain), () => filletSurfaceTs(single, singleB, plain));
compare("empty surfaces", () => filletSurface(new Float64Array(0), new Float64Array(0), plain), () => filletSurfaceTs(new Float64Array(0), new Float64Array(0), plain));
const line = Float64Array.from([0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0, 0, 2, 0, 0]);
compare("collinear and repeated points", () => filletSurface(line, singleB, plain), () => filletSurfaceTs(line, singleB, plain));
const far = Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const farB = Float64Array.from([50, 50, 50, 51, 50, 50, 50, 51, 50]);
compare("never close", () => filletSurface(far, farB, plain), () => filletSurfaceTs(far, farB, plain));
compare("same plane", () => filletSurface(flatOf({ points: tri, tris: [[0, 1, 2]] }), flatOf({ points: tri, tris: [[0, 1, 2]] }), plain), () =>
  filletSurfaceTs(flatOf({ points: tri, tris: [[0, 1, 2]] }), flatOf({ points: tri, tris: [[0, 1, 2]] }), plain),
);

// A surface with a coordinate that is not finite: the module hands it to the TypeScript.
const bad = Float64Array.from([0, 0, 0, 1, 0, 0, 0, Number.NaN, 0]);
const probeBad = wasm.call(613, [bad, single, 0.5, 0, 0, 0]);
if (probeBad === NO_WASM) handOffs++;
else fail("a coordinate that is not finite: expected a hand-off");
compare("not finite", () => filletSurface(bad, single, plain), () => filletSurfaceTs(bad, single, plain));

// Timing: best of five, warm, two 1,800-triangle grids that cross (a fillet of radius 0.2).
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
const r = prng(7);
const ga = flatOf(gridOf(r, [0, -2, 0], [4, 0, 0], [0, 4, 0], 30, 30, 0.02));
const gb = flatOf(gridOf(r, [2, -2, 0], [0, 4, 0], [0, 0, 3], 30, 30, 0.02));
const big = { radius: 0.2, section: "circular" as FilletSection, flipA: false, flipB: false };
const tsT = best(() => filletSurfaceTs(ga, gb, big));
const msT = best(() => filletSurface(ga, gb, big));
console.log(`timing filletSurface two 1,800-triangle grids crossing, radius 0.2: TS ${tsT.toFixed(2)} ms, module ${msT.toFixed(2)} ms`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, sentences ${sentences}, closed chains ${closedChains}, both throw ${bothThrow}, hand-offs ${handOffs}, failures ${failures}`);
if (failures) process.exit(1);
