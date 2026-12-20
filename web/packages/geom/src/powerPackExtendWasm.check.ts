// Checks geom.wasm's extendedCurve (../rust/src/power.rs, module 6, op 609) and surfaceExtension (op 610) against
// powerPackShapes.ts's *Ts bodies: the same values to the bit on seeded made-up input: curves open, closed, with repeated
// and collinear points, bent on a circle, one point, none, and NaN, carried on at either end, linear or smooth, by
// nothing, a little and a lot; surfaces from grids with holes, tubes and cones left open, random triangles, and the
// rim edges of each (which the TypeScript's openSurface gives). Each case compares the routed export with its TypeScript
// body, keys in order; where both throw it counts as agreeing. The module hands some inputs to the TypeScript (an edge
// with no points, a NaN coordinate): those are counted, not compared. Then times the TypeScript against the module on a
// realistic run (a warm call, best of five). Run from web/:
//   npx tsx packages/geom/src/powerPackExtendWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { LoftCurve, Point3 } from "./loftShapes.ts";
import { wasm } from "./wasm.ts";
import {
  extendedCurve,
  extendedCurveTs,
  openSurface,
  surfaceExtension,
  surfaceExtensionTs,
  type ExtendKind,
  type OpenSurface,
  type RimEdge,
} from "./powerPackShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    if (ka.join() !== Object.keys(b).join()) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** Runs the TypeScript body and the routed export on one input. Both throwing counts as agreeing; one throwing alone fails. */
function compare(what: string, ts: () => unknown, mod: () => unknown, handedOff: () => boolean): void {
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
  if (handedOff()) handOffs++;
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
  if (Array.isArray(t) ? t.length > 0 : t !== null && t !== undefined && t !== "") nonEmpty++;
}

const flatOf = (pts: readonly (readonly number[])[]): Float64Array => Float64Array.from(pts.flatMap((p) => [...p]));

// the seeded curves: open, closed, repeated and collinear points, bent on a circle, and each way of going wrong
const KINDS: ExtendKind[] = ["linear", "smooth"];
const DISTANCES = [0, 0.5, 3, 40, -2];
for (let seed = 1; seed <= 150; seed++) {
  const rnd = prng(seed * 1237);
  const n = 1 + Math.floor(rnd() * 9);
  let pts: Point3[];
  if (seed % 3 === 0) {
    // points on a circle, a bent curve to carry on round
    const r = 2 + rnd() * 30;
    const span = rnd() * Math.PI * 1.5;
    pts = Array.from({ length: n + 2 }, (_, i) => [r * Math.cos((span * i) / (n + 1)), r * Math.sin((span * i) / (n + 1)), 0] as Point3);
  } else if (seed % 3 === 1) {
    // a wandering curve, with a repeat now and then and one collinear run
    pts = Array.from({ length: n + 1 }, () => [rnd() * 20, rnd() * 20, rnd() * 4] as Point3);
    if (rnd() < 0.3 && pts.length > 1) pts.push([...pts[pts.length - 1]!] as Point3);
    if (rnd() < 0.3) pts.push([pts[0]![0] * 2 - pts[0]![0] + 1, pts[0]![1], 0]);
  } else {
    // a straight run, with its points on a line
    pts = Array.from({ length: n + 1 }, (_, i) => [i * (1 + rnd()), 2 * i, 0] as Point3);
  }
  const curve: LoftCurve = { points: pts, closed: rnd() < 0.15 };
  const atStart = rnd() < 0.5;
  const distance = DISTANCES[Math.floor(rnd() * DISTANCES.length)]!;
  const kind = KINDS[Math.floor(rnd() * 2)]!;
  const handed = () => wasm.call(609, [flatOf(curve.points), curve.closed ? 1 : 0, atStart ? 1 : 0, distance, kind === "smooth" ? 1 : 0]) === NO_WASM;
  compare(
    `extendedCurve ${seed}`,
    () => extendedCurveTs(curve, atStart, distance, kind),
    () => extendedCurve(curve, atStart, distance, kind),
    handed,
  );
}
// the edge cases: each goes the way the TypeScript goes
const edgeCurves: [string, LoftCurve][] = [
  ["empty", { points: [], closed: false }],
  ["one point", { points: [[1, 2, 3]], closed: false }],
  ["repeated only", { points: [[1, 1, 0], [1, 1, 0]], closed: false }],
  ["closed", { points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], closed: true }],
  ["nan", { points: [[0, 0, 0], [Number.NaN, 0, 0], [1, 1, 0]], closed: false }],
  ["two", { points: [[0, 0, 0], [5, 0, 0]], closed: false }],
];
for (const [name, c] of edgeCurves) {
  for (const atStart of [false, true]) {
    for (const kind of KINDS) {
      const handed = () => wasm.call(609, [flatOf(c.points), c.closed ? 1 : 0, atStart ? 1 : 0, 4, kind === "smooth" ? 1 : 0]) === NO_WASM;
      compare(`extendedCurve ${name} ${atStart ? "start" : "end"} ${kind}`, () => extendedCurveTs(c, atStart, 4, kind), () => extendedCurve(c, atStart, 4, kind), handed);
    }
  }
}

// surfaces: grids with a hole, tubes and cones, random triangles, each cut open; the rim edges of each
function tri(out: number[], a: Point3, b: Point3, c: Point3): void {
  out.push(...a, ...b, ...c);
}
function grid(n: number, hole: boolean, bend: number): number[] {
  const out: number[] = [];
  const pt = (i: number, j: number): Point3 => [i, j, bend * Math.sin(i * 0.8) * Math.cos(j * 0.6)];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (hole && i >= 1 && i < 3 && j >= 1 && j < 3) continue;
      tri(out, pt(i, j), pt(i + 1, j), pt(i + 1, j + 1));
      tri(out, pt(i, j), pt(i + 1, j + 1), pt(i, j + 1));
    }
  }
  return out;
}
function tube(n: number, r: number, h: number, top: number): number[] {
  const out: number[] = [];
  const at = (i: number, z: number, rad: number): Point3 => [rad * Math.cos((2 * Math.PI * i) / n), rad * Math.sin((2 * Math.PI * i) / n), z];
  for (let i = 0; i < n; i++) {
    tri(out, at(i, 0, r), at(i + 1, 0, r), at(i + 1, h, top));
    tri(out, at(i, 0, r), at(i + 1, h, top), at(i, h, top));
  }
  return out;
}
function randomTriangles(rnd: () => number, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = [rnd() * 30, rnd() * 30, rnd() * 3];
    for (let k = 0; k < 3; k++) out.push(c[0]! + (rnd() - 0.5) * 12, c[1]! + (rnd() - 0.5) * 12, c[2]! + (rnd() - 0.5) * 2);
  }
  return out;
}

const surfaces: number[][] = [];
for (let seed = 1; seed <= 40; seed++) {
  const rnd = prng(seed * 6001);
  const kind = seed % 4;
  let tris: number[];
  if (kind === 0) tris = grid(3 + Math.floor(rnd() * 5), rnd() < 0.5, rnd() * 4);
  else if (kind === 1) tris = tube(4 + Math.floor(rnd() * 8), 3 + rnd() * 9, 2 + rnd() * 8, rnd() < 0.5 ? 0 : 1 + rnd() * 3);
  else if (kind === 2) tris = randomTriangles(rnd, 2 + Math.floor(rnd() * 15));
  else tris = tube(5 + Math.floor(rnd() * 5), 4, 4, 4);
  // cut a few triangles out so there are rims to extend from
  if (rnd() < 0.7) {
    const cut: number[] = [];
    for (let i = 0; i + 8 < tris.length; i += 9) if (rnd() >= 0.25) cut.push(...tris.slice(i, i + 9));
    tris = cut;
  }
  surfaces.push(tris);
}
let edgesChecked = 0;
surfaces.forEach((tris, s) => {
  let surface: OpenSurface;
  try {
    surface = openSurface(tris);
  } catch {
    return;
  }
  surface.edges.forEach((edge: RimEdge, e) => {
    edgesChecked++;
    for (const kind of KINDS) {
      const distance = [0, 1.5, 6][(s + e) % 3]!;
      const handed = () => {
        const { mesh } = surface;
        return wasm.call(610, [
          Float64Array.from(mesh.points.flat()),
          Float64Array.from(mesh.triangles.flat()),
          Float64Array.from(edge.points),
          edge.closed ? 1 : 0,
          distance,
          kind === "smooth" ? 1 : 0,
        ]) === NO_WASM;
      };
      compare(`surfaceExtension ${s}.${e} ${kind}`, () => surfaceExtensionTs(surface, edge, distance, kind), () => surfaceExtension(surface, edge, distance, kind), handed);
    }
  });
});

// timing: the TypeScript against the module on a realistic run (a warm call, best of five)
function best(f: () => unknown): number {
  f();
  let lo = Infinity;
  for (let k = 0; k < 5; k++) {
    const t0 = performance.now();
    f();
    lo = Math.min(lo, performance.now() - t0);
  }
  return lo;
}
const longCurve: LoftCurve = {
  points: Array.from({ length: 400 }, (_, i) => [Math.cos(i * 0.05) * 20, Math.sin(i * 0.05) * 20, i * 0.01] as Point3),
  closed: false,
};
const curveTs = best(() => extendedCurveTs(longCurve, false, 12, "smooth"));
const curveMod = best(() => extendedCurve(longCurve, false, 12, "smooth"));
const bigTris = grid(60, true, 2);
const bigSurface = openSurface(bigTris);
const bigEdge = bigSurface.edges.reduce((a, b) => (b.points.length > a.points.length ? b : a));
const surfTs = best(() => surfaceExtensionTs(bigSurface, bigEdge, 5, "smooth"));
const surfMod = best(() => surfaceExtension(bigSurface, bigEdge, 5, "smooth"));

console.log(`extend handed off to TypeScript on ${handOffs} of ${cases} inputs (${edgesChecked} rim edges checked)`);
console.log(`power extend check: ${cases} cases, ${nonEmpty} non-empty, ${bothThrow} where both throw, ${failures} failures`);
console.log(
  `timing (best of 5, warm): extendedCurve on a 400-point arc, smooth: TypeScript ${curveTs.toFixed(3)} ms, module ${curveMod.toFixed(3)} ms; ` +
    `surfaceExtension on a ${bigEdge.points.length}-point rim of a ${bigTris.length / 9}-triangle grid: TypeScript ${surfTs.toFixed(2)} ms, module ${surfMod.toFixed(2)} ms`,
);
if (failures) process.exit(1);
