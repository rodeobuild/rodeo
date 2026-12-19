// Checks geom.wasm's surface tools (../rust/src/power.rs, module 6: ops 603 to 606) against powerPackShapes.ts's *Ts
// bodies: the same values to the bit on seeded made-up input: triangles over a region with degenerate, duplicated and
// zero-area triangles and an empty list (drapeFaces); a straight axis, a profile in a plane with it and a rail round it,
// with each way of going wrong (railedRevolve); curves meeting end to end, closed or open, reversed, enclosing nothing
// and repeated (joinedSides); flat rings, four-sided patches, non-planar rings, and the sentences for what's wrong
// (surfaceFromCurves). Each case compares the module's own answer (wasm.strict) with the TypeScript, keys in order;
// where both throw it counts as agreeing. Then times the TypeScript against the module on a realistic run (a warm
// call, best of five). Run from web/:
//   npx tsx packages/geom/src/powerPackSurfacesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  drapeFaces,
  drapeFacesTs,
  joinedSides,
  joinedSidesTs,
  railedRevolve,
  railedRevolveTs,
  stitchAndTrimTs,
  surfaceFromCurves,
  surfaceFromCurvesTs,
  type DrapeOptions,
} from "./powerPackShapes.ts";
import type { LoftCurve, Point3 } from "./loftShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let bothThrow = 0;
let stitchHandOffs = 0;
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

/** Runs the TypeScript body and the module on one input. Both throwing counts as agreeing; one throwing alone fails. */
function compare(what: string, ts: () => unknown, mod: () => unknown): void {
  cases++;
  let t: unknown;
  let tErr: unknown;
  let m: unknown;
  let mErr: unknown;
  try {
    t = ts();
  } catch (e) {
    tErr = e;
  }
  try {
    m = mod();
  } catch (e) {
    mErr = e;
  }
  if (tErr !== undefined || mErr !== undefined) {
    if (tErr !== undefined && mErr !== undefined) {
      bothThrow++;
      return;
    }
    fail(`${what}: ${tErr !== undefined ? "the TypeScript" : "the module"} throws alone`);
    return;
  }
  if (!same(m, t)) fail(`${what}: differs`);
  if (Array.isArray(t) ? t.length > 0 : t !== null && t !== undefined) nonEmpty++;
}

const flatPoints = (pts: readonly (readonly number[])[]): Float64Array => Float64Array.from(pts.flatMap((p) => [...p]));

/** a curve's module arguments: its points flat, then whether it closes */
const curveArgs = (c: LoftCurve): unknown[] => [flatPoints(c.points), c.closed ? 1 : 0];

/** a list of curves' module arguments: all points flat, the count of each, and each closed flag */
const curvesArgs = (curves: readonly LoftCurve[]): unknown[] => [
  flatPoints(curves.flatMap((c) => c.points)),
  Float64Array.from(curves.map((c) => c.points.length)),
  Float64Array.from(curves.map((c) => (c.closed ? 1 : 0))),
];

// drapeFaces

function randomTriangles(rnd: () => number, n: number, span: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = [rnd() * span, rnd() * span, rnd() * span * 0.3];
    for (let k = 0; k < 3; k++) out.push(c[0]! + (rnd() - 0.5) * span * 0.4, c[1]! + (rnd() - 0.5) * span * 0.4, c[2]! + (rnd() - 0.5) * 5);
  }
  return out;
}

for (let seed = 1; seed <= 90; seed++) {
  const rnd = prng(seed * 311);
  const tris = randomTriangles(rnd, 1 + Math.floor(rnd() * 30), 10 + rnd() * 200);
  if (rnd() < 0.2) tris.push(...tris.slice(0, 9)); // a duplicate
  if (rnd() < 0.2) tris.push(5, 5, 0, 5, 5, 0, 5, 5, 0); // a zero-area triangle
  const u = [4, 5, 7, 12, 3][Math.floor(rnd() * 5)]!;
  const v = [4, 6, 9, 3][Math.floor(rnd() * 4)]!;
  const o: DrapeOptions = { u, v, planeZ: [0, -5, 3, 1e3][Math.floor(rnd() * 4)]! };
  compare(`drape ${seed}`, () => drapeFacesTs(tris, o), () => wasm.strict(603, [Float64Array.from(tris), o.u, o.v, o.planeZ]));
  compare(`drape ${seed} routed`, () => drapeFacesTs(tris, o), () => drapeFaces(tris, o));
}
compare("drape empty", () => drapeFacesTs([], { u: 4, v: 4, planeZ: 0 }), () => wasm.strict(603, [Float64Array.from([]), 4, 4, 0]));
// a count that isn't whole: the module hands it to the TypeScript, so the export is compared
compare("drape fraction", () => drapeFacesTs([0, 0, 0, 1, 1, 1, 2, 0, 0], { u: 4.5, v: 4, planeZ: 0 }), () => drapeFaces([0, 0, 0, 1, 1, 1, 2, 0, 0], { u: 4.5, v: 4, planeZ: 0 }));

// railedRevolve: an axis up the z line, a profile in the plane through it, a rail of points round it

type Mutable = { points: Point3[]; closed: boolean };

function railCase(rnd: () => number, variant: number): [Mutable, Mutable, Mutable] {
  const h = 10 + rnd() * 20;
  const axis: Mutable = { points: [[0, 0, 0], [0, 0, h]], closed: false };
  const r = 3 + rnd() * 10;
  const profile: Mutable = {
    points: [[r * 0.2, 0, 0], [r, 0, h * 0.2], [r * 0.9, 0, h * 0.6], [r * 0.4, 0, h]],
    closed: rnd() < 0.3,
  };
  const n = 3 + Math.floor(rnd() * 12);
  const rail: Point3[] = [];
  const rad = r * (0.6 + rnd());
  for (let k = 0; k < n; k++) {
    const th = (2 * Math.PI * k) / n + (variant === 1 ? rnd() * 0.5 : 0);
    rail.push([rad * Math.cos(th), rad * Math.sin(th), h * 0.5 + (variant === 2 ? rnd() * 3 : 0)]);
  }
  const rails: Mutable = { points: rail, closed: rnd() < 0.3 };
  if (variant === 3) axis.points.splice(1, 0, [0, 0, h / 2 + 2]); // a bent axis
  if (variant === 4) profile.points.push([0, 0, h * 2]); // a profile off the plane
  if (variant === 5) rails.points = [[1, 0, 1]]; // a rail too short
  if (variant === 6) rails.points = rails.points.map(([x, y, z]) => [x * 0.001, y * 0.001, z]) as Point3[]; // a rail touching the axis
  if (variant === 7) rails.points = Array.from({ length: n }, (_, k) => [k, 0, 1] as Point3); // a rail on a line
  if (variant === 8) axis.closed = true;
  return [axis, profile, rails];
}
for (let seed = 1; seed <= 160; seed++) {
  const rnd = prng(seed * 7919);
  const [axis, profile, rail] = railCase(rnd, seed % 9);
  compare(`railedRevolve ${seed}`, () => railedRevolveTs(axis, profile, rail), () => (wasm.strict(604, [...curveArgs(axis), ...curveArgs(profile), ...curveArgs(rail)]) as [number, unknown])[1]);
  compare(`railedRevolve ${seed} routed`, () => railedRevolveTs(axis, profile, rail), () => railedRevolve(axis, profile, rail));
}

// joinedSides and surfaceFromCurves: curves meeting end to end, closed or open, and sets that don't

function chainOf(rnd: () => number, from: Point3, to: Point3, n: number, bulge: number): Point3[] {
  const out: Point3[] = [from];
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const b = bulge * Math.sin(Math.PI * t) * (rnd() - 0.5);
    out.push([from[0] + (to[0] - from[0]) * t + b, from[1] + (to[1] - from[1]) * t - b, from[2] + (to[2] - from[2]) * t + b]);
  }
  out.push(to);
  return out;
}

function sideSets(rnd: () => number): LoftCurve[][] {
  const corners: Point3[] = [
    [0, 0, 0],
    [40, 0, 3],
    [42, 30, -2],
    [0, 28, 1],
  ];
  const ring: LoftCurve[] = corners.map((c, i) => ({ points: chainOf(rnd, c, corners[(i + 1) % 4]!, 2 + Math.floor(rnd() * 5), 2), closed: false }));
  const sets: LoftCurve[][] = [];
  sets.push(ring); // four sides, end to end, not planar
  sets.push(ring.map((c) => ({ points: c.points.slice(0, -1), closed: c.closed }))); // gaps
  sets.push([ring[0]!, { points: [...ring[1]!.points].reverse(), closed: false }, ring[2]!, ring[3]!]); // one reversed
  sets.push([ring[0]!, ring[2]!]); // two apart: doesn't enclose
  sets.push([{ points: ring.flatMap((c) => c.points.slice(0, -1)), closed: true }]); // one closed loop, non-planar
  sets.push([{ points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], closed: true }]); // one closed planar loop
  sets.push([{ points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], closed: false }]); // open, not closing
  sets.push([{ points: [[0, 0, 0], [10, 0, 0], [0, 10, 0]], closed: false }, { points: [[10, 0, 0], [0, 10, 0], [0, 0, 0]], closed: false }]); // a triangle in two
  sets.push([{ points: [[0, 0, 0], [5, 0, 0], [0, 0, 0]], closed: false }]); // a fold back on itself
  sets.push([{ points: [[0, 0, 0], [10, 0, 0]], closed: true }, { points: [[1, 1, 0], [2, 2, 0]], closed: false }]); // closed with another
  sets.push([{ points: [[0, 0, 0], [10, 0, 0], [0, 0, 0]], closed: false }]); // a degenerate loop
  sets.push([]);
  sets.push([{ points: [[0, 0, 0], [0, 0, 0], [3, 0, 0], [3, 3, 0], [0, 3, 0]], closed: true }]); // a repeated corner
  sets.push([{ points: [[0, 0, 0], [1e-12, 0, 0], [3, 0, 0], [3, 3, 0], [0, 3, 0], [0, 0, 1e-13]], closed: true }]); // tiny gaps
  return sets;
}

for (let seed = 1; seed <= 60; seed++) {
  const rnd = prng(seed * 4241);
  for (const set of sideSets(rnd)) {
    compare(`joinedSides ${seed}`, () => joinedSidesTs(set), () => (wasm.strict(605, curvesArgs(set)) as [number, unknown])[1]);
    compare(`joinedSides ${seed} routed`, () => joinedSidesTs(set), () => joinedSides(set));
    compare(`surfaceFromCurves ${seed}`, () => surfaceFromCurvesTs(set), () => (wasm.strict(606, curvesArgs(set)) as [number, unknown])[1]);
    compare(`surfaceFromCurves ${seed} routed`, () => surfaceFromCurvesTs(set), () => surfaceFromCurves(set));
  }
}

// a flat ring, a hollow film of a bent ring (many points), and a single open curve
{
  const square: LoftCurve = { points: [[0, 0, 0], [8, 0, 0], [8, 8, 0], [0, 8, 0]], closed: true };
  compare("flat ring", () => surfaceFromCurvesTs([square]), () => (wasm.strict(606, curvesArgs([square])) as [number, unknown])[1]);
  const bent: LoftCurve = { points: Array.from({ length: 9 }, (_, k) => [10 * Math.cos((2 * Math.PI * k) / 9), 10 * Math.sin((2 * Math.PI * k) / 9), 2 * Math.sin(k)] as Point3), closed: true };
  compare("bent ring", () => surfaceFromCurvesTs([bent]), () => (wasm.strict(606, curvesArgs([bent])) as [number, unknown])[1]);
}

// timing: a realistic run, 2,000 triangles of drape over a field and a 400-point bent ring stretched into a film
const rndTime = prng(11);
const fieldTris = randomTriangles(rndTime, 2000, 500);
const drapeOpts: DrapeOptions = { u: 40, v: 40, planeZ: 0 };
const bentRing: LoftCurve = { points: Array.from({ length: 400 }, (_, k) => [30 * Math.cos((2 * Math.PI * k) / 400), 30 * Math.sin((2 * Math.PI * k) / 400), 4 * Math.sin(3 * k)] as Point3), closed: true };

function best(f: () => unknown): number {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let k = 0; k < 3; k++) f();
    b = Math.min(b, (performance.now() - t0) / 3);
  }
  return b;
}
const drapeTs = best(() => drapeFacesTs(fieldTris, drapeOpts));
const drapeMod = best(() => wasm.call(603, [Float64Array.from(fieldTris), drapeOpts.u, drapeOpts.v, drapeOpts.planeZ]));
const filmTs = best(() => surfaceFromCurvesTs([bentRing]));
const filmMod = best(() => wasm.call(606, curvesArgs([bentRing])));

// stitchAndTrim (608): a closed box, two boxes that cross, an open sheet, a box with a sheet, and seeded soups of
// triangles on a half-unit grid (so faces meet and cross often)
function boxFlat(c: number[], h: number): number[] {
  const p = (x: number, y: number, z: number): number[] => [c[0] + x * h, c[1] + y * h, c[2] + z * h];
  const corners = [p(-1, -1, -1), p(1, -1, -1), p(1, 1, -1), p(-1, 1, -1), p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)];
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
  return faces.flatMap((f) => f.flatMap((i) => corners[i]));
}
const boxA = boxFlat([0, 0, 0], 1);
const boxB = boxFlat([0.5, 0.5, 0.5], 1);
const sheetFlat = [0, 0, 0, 1, 0, 0, 0, 1, 0];
const stitchSets: number[][][] = [[boxA], [boxA, boxB], [sheetFlat], [boxA, sheetFlat]];
let stitchSeed = 12345;
const stitchRnd = (): number => {
  stitchSeed = (stitchSeed * 1103515245 + 12345) % 2147483648;
  return stitchSeed / 2147483648;
};
for (let k = 0; k < 40; k++) {
  const surfaces = 1 + Math.floor(stitchRnd() * 3);
  const set: number[][] = [];
  for (let s = 0; s < surfaces; s++) {
    const tris = 3 + Math.floor(stitchRnd() * 14);
    const flat: number[] = [];
    for (let i = 0; i < tris * 9; i++) flat.push(Math.round(stitchRnd() * 8) / 2 - 2);
    set.push(flat);
  }
  stitchSets.push(set);
}
// the module hands off a surface it can't stitch the way the TypeScript does (a spoke with no angle); the TypeScript
// answers those, and they're counted, not compared
const stitchModule = (set: number[][]): unknown => {
  const raw = wasm.call(608, [Float64Array.from(set.flat()), Float64Array.from(set.map((f) => f.length))]);
  if (raw === NO_WASM) {
    stitchHandOffs++;
    return stitchAndTrimTs(set);
  }
  return (raw as [number, unknown])[1];
};
stitchSets.forEach((set, k) => {
  compare(`stitchAndTrim ${k}`, () => stitchAndTrimTs(set), () => stitchModule(set));
});

console.log(`stitchAndTrim handed off to TypeScript on ${stitchHandOffs} of ${stitchSets.length} sets`);
console.log(`power surfaces check: ${cases} cases, ${nonEmpty} non-empty, ${bothThrow} where both throw, ${failures} failures`);
console.log(
  `timing (best of 5, warm): drapeFaces on ${fieldTris.length / 9} triangles to 40 by 40: TypeScript ${drapeTs.toFixed(2)} ms, module ${drapeMod.toFixed(2)} ms; ` +
    `surfaceFromCurves on a 400-point bent ring: TypeScript ${filmTs.toFixed(2)} ms, module ${filmMod.toFixed(2)} ms`,
);
if (failures) process.exit(1);
