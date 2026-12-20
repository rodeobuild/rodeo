// Checks geom.wasm's extract tools (../rust/src/extract.rs, module 8: ops 802 to 812) against extractShapes.ts's *Ts
// bodies: the same values to the bit on seeded made-up meshes (boxes, capped and open cylinders, spheres, open sheets,
// random soups, each with degenerate triangles, duplicated triangles and repeated corners), on picks at faces and at
// random points (u and v, tangent and not), on circles and near-circles, and on lists with repeated points. Each case
// compares the module's own answer (wasm.strict) with the TypeScript, keys in order; where both throw it counts as
// agreeing. Then times the TypeScript's slow bodies once each and the module best of five on a realistic run (8,000 triangles). Run from web/:
//   npx tsx packages/geom/src/extractToolsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  allFacesTs,
  circleCentreTs,
  edgeLoci,
  edgeLociTs,
  facesAtTs,
  isoCurveTs,
  nearestPieceTs,
  onePerPlaceTs,
  piecesTs,
  ringsOfTs,
  trianglesOfTs,
  wholeEdgesTs,
  type WholeEdge,
} from "./extractShapes.ts";
import { faceArgs, faceOf, type FacePick, type FaceWire, type SolidEdge, type SolidFace } from "./solidOps.ts";

type V = [number, number, number];

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let bothThrow = 0;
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

/** A face as plain data, its sets as arrays in their order. */
function faceJson(f: SolidFace): unknown {
  return {
    mesh: {
      points: f.mesh.points,
      triangles: f.mesh.triangles,
      planes: f.mesh.planes,
      planeOf: f.mesh.planeOf,
      planesAt: Array.from(f.mesh.planesAt, (s) => [...(s ?? [])]),
      tol: f.mesh.tol,
    },
    triangles: [...f.triangles],
    flat: f.flat,
    plane: f.plane,
    normal: f.normal,
    point: f.point,
    rings: f.rings,
    carried: [...f.carried],
  };
}

/**
 * Runs the TypeScript body and the module on one input and compares them. Both throwing counts as agreeing; one
 * throwing alone is a failure.
 */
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

/** Edges as the module reads them: 19 numbers each. */
const edgeFlat = (edges: readonly SolidEdge[]): Float64Array =>
  Float64Array.from(edges.flatMap((e) => [...e.a, ...e.b, ...e.n1, ...e.n2, ...e.d1, ...e.d2, e.convex ? 1 : 0]));

/** Points as the module reads them: three numbers each. */
const pointFlat = (points: readonly (readonly number[])[]): Float64Array => Float64Array.from(points.flatMap((p) => [...p]));

const pickFlat = (p: FacePick): Float64Array => Float64Array.from([...p.point, ...p.normal]);

// made-up meshes: corners as flat triangles of nine numbers

function at(out: number[], a: V, b: V, c: V): void {
  out.push(...a, ...b, ...c);
}

function boxMesh(o: V, s: V): number[] {
  const corner = (i: number): V => [o[0] + (i & 1 ? s[0] : 0), o[1] + (i & 2 ? s[1] : 0), o[2] + (i & 4 ? s[2] : 0)];
  const quads = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) {
    at(out, corner(a), corner(b), corner(c));
    at(out, corner(a), corner(c), corner(d));
  }
  return out;
}

function cylinderMesh(r: number, h: number, n: number, caps: boolean): number[] {
  const ring = (k: number, z: number): V => [r * Math.cos((2 * Math.PI * k) / n), r * Math.sin((2 * Math.PI * k) / n), z];
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const [a0, a1, b0, b1] = [ring(k, 0), ring(k, h), ring(k + 1, 0), ring(k + 1, h)];
    at(out, a0, b0, b1);
    at(out, a0, b1, a1);
    if (caps) {
      at(out, [0, 0, 0], b0, a0);
      at(out, [0, 0, h], a1, b1);
    }
  }
  return out;
}

function sphereMesh(r: number, rings: number, seg: number): number[] {
  const p = (i: number, j: number): V => {
    const th = (Math.PI * i) / rings;
    const ph = (2 * Math.PI * j) / seg;
    return [r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r * Math.cos(th)];
  };
  const out: number[] = [];
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < seg; j++) {
      at(out, p(i, j), p(i + 1, j), p(i + 1, j + 1));
      at(out, p(i, j), p(i + 1, j + 1), p(i, j + 1));
    }
  }
  return out;
}

function gridMesh(nx: number, ny: number, s: number, height: (x: number, y: number) => number): number[] {
  const p = (i: number, j: number): V => [i * s, j * s, height(i * s, j * s)];
  const out: number[] = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      at(out, p(i, j), p(i + 1, j), p(i + 1, j + 1));
      at(out, p(i, j), p(i + 1, j + 1), p(i, j + 1));
    }
  }
  return out;
}

/** random triangles in a box: a soup of open triangles that may cross */
function soupMesh(rnd: () => number, n: number): number[] {
  const out: number[] = [];
  const pt = (): V => [rnd() * 60, rnd() * 60, rnd() * 20];
  for (let i = 0; i < n; i++) at(out, pt(), pt(), pt());
  return out;
}

/** the same mesh with a zero-area triangle, a triangle with a corner repeated, and a triangle twice */
function degenerate(m: number[]): number[] {
  const first = m.slice(0, 9);
  const p: V = [m[0] ?? 0, m[1] ?? 0, m[2] ?? 0];
  const q: V = [m[3] ?? 0, m[4] ?? 0, m[5] ?? 0];
  return [...m, ...p, ...p, ...p, ...p, ...q, ...p, ...first];
}

function sizeOf(m: number[]): number {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < m.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, m[i + k]!);
      hi[k] = Math.max(hi[k]!, m[i + k]!);
    }
  }
  return Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!, 1);
}

function pointIn(rnd: () => number, m: number[]): V {
  const size = sizeOf(m);
  return [(rnd() - 0.3) * size, (rnd() - 0.3) * size, (rnd() - 0.3) * size];
}

function unitRandom(rnd: () => number): V {
  const v: V = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5];
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

/** every extract tool on one mesh, its edges, its whole edges and its faces, with picks at faces and at random points */
function meshCases(name: string, m: number[], rnd: () => number): void {
  const size = sizeOf(m);
  const mesh = Float64Array.from(m);
  compare(`${name} pieces`, () => piecesTs(m), () => wasm.strict(802, [mesh]) as SolidEdge[]);
  const edges = piecesTs(m);
  for (let k = 0; k < 4; k++) {
    const p = pointIn(rnd, m);
    compare(`${name} nearestPiece`, () => nearestPieceTs(edges, p), () => wasm.strict(803, [edgeFlat(edges), Float64Array.from(p)]) as number | null);
  }
  compare(`${name} wholeEdges`, () => wholeEdgesTs(edges, size), () => wasm.strict(804, [edgeFlat(edges), size]) as WholeEdge[]);
  for (const we of wholeEdgesTs(edges, size)) {
    compare(`${name} edgeLoci`, () => edgeLociTs(we), () => wasm.strict(806, [pointFlat(we.points), we.closed ? 1 : 0]) as V[]);
    compare(`${name} circleCentre`, () => circleCentreTs(we.points), () => wasm.strict(805, [pointFlat(we.points)]) as V | null);
  }
  const lists = wholeEdgesTs(edges, size).map((w) => w.points);
  compare(`${name} onePerPlace`, () => onePerPlaceTs(lists, size), () => wasm.strict(807, [pointFlat(lists.flat()), size]) as V[]);
  compare(`${name} onePerPlace size 0`, () => onePerPlaceTs(lists, 0), () => wasm.strict(807, [pointFlat(lists.flat()), 0]) as V[]);

  // the faces: only small meshes, since allFaces asks the solid's face for each triangle
  if (m.length > 9 * 60) return;
  const faces = allFacesTs(m);
  compare(`${name} allFaces`, () => faces.map((f) => faceJson(f)), () => (wasm.strict(811, [mesh]) as FaceWire[]).map((w) => faceJson(faceOf(w))));
  for (const face of faces.slice(0, 4)) {
    compare(`${name} trianglesOf`, () => trianglesOfTs(face), () => wasm.strict(808, [...faceArgs(face)]) as number[]);
    compare(`${name} ringsOf`, () => ringsOfTs(face), () => wasm.strict(809, [...faceArgs(face)]) as { points: V[]; closed: boolean }[]);
  }
  const picks: FacePick[] = faces.slice(0, 4).map((f) => ({ point: f.point, normal: f.normal }));
  for (let k = 0; k < 3; k++) picks.push({ point: pointIn(rnd, m), normal: unitRandom(rnd) });
  for (const pick of picks) {
    for (const tangent of [false, true]) {
      compare(`${name} facesAt ${tangent}`, () => facesAtTs(m, pick, tangent).map((f) => faceJson(f)), () =>
        (wasm.strict(810, [mesh, pickFlat(pick), tangent ? 1 : 0]) as FaceWire[]).map((w) => faceJson(faceOf(w))),
      );
    }
    for (const way of ["u", "v"] as const) {
      compare(`${name} isoCurve ${way}`, () => isoCurveTs(m, pick, way), () => (wasm.strict(812, [mesh, pickFlat(pick), way === "v" ? 1 : 0]) as [number, unknown])[1]);
    }
  }
}

const meshes: [string, number[]][] = [
  ["box", boxMesh([0, 0, 0], [10, 20, 30])],
  ["box offset", boxMesh([-5, 3, 7], [4, 4, 4])],
  ["cylinder capped", cylinderMesh(10, 25, 12, true)],
  ["cylinder open", cylinderMesh(6, 15, 9, false)],
  ["sphere", sphereMesh(20, 6, 10)],
  ["sheet", gridMesh(6, 5, 3, (x, y) => (x * x - y * y) / 10)],
  ["flat sheet", gridMesh(5, 4, 4, () => 0)],
  ["box with degenerate triangles", degenerate(boxMesh([0, 0, 0], [6, 6, 6]))],
  ["open cylinder with degenerate triangles", degenerate(cylinderMesh(5, 8, 6, false))],
];
for (const [name, m] of meshes) meshCases(name, m, prng(name.length * 97));
for (let seed = 1; seed <= 40; seed++) {
  const rnd = prng(seed * 6563);
  meshCases(`soup ${seed}`, soupMesh(rnd, 3 + Math.floor(rnd() * 22)), rnd);
}

// circles and near-circles, straight lists, repeated points and too few points
function circleList(rnd: () => number, n: number, r: number, noise: number): V[] {
  const out: V[] = [];
  const tilt = rnd() * 2;
  for (let k = 0; k < n; k++) {
    const th = (2 * Math.PI * k) / n;
    const j = (rnd() - 0.5) * noise * r;
    out.push([
      10 + r * Math.cos(th) + j,
      20 + r * Math.sin(th) * Math.cos(tilt),
      5 + r * Math.sin(th) * Math.sin(tilt) + j,
    ]);
  }
  return out;
}
for (let seed = 1; seed <= 120; seed++) {
  const rnd = prng(seed * 1103);
  const n = [0, 1, 2, 3, 4, 5, 8, 16, 33, 64][Math.floor(rnd() * 10)]!;
  const noise = [0, 1e-5, 1e-3, 0.5][Math.floor(rnd() * 4)]!;
  const pts = circleList(rnd, n, 3 + rnd() * 40, noise);
  compare(`circle ${seed} centre`, () => circleCentreTs(pts), () => wasm.strict(805, [pointFlat(pts)]) as V | null);
  compare(`circle ${seed} loci open`, () => edgeLociTs({ pieces: [], points: pts, closed: false }), () => edgeLoci({ pieces: [], points: pts, closed: false }));
  compare(`circle ${seed} loci closed`, () => edgeLociTs({ pieces: [], points: pts, closed: true }), () => edgeLoci({ pieces: [], points: pts, closed: true }));
}
{
  // straight, collinear, repeated corner, empty
  const line: V[] = [];
  for (let i = 0; i < 6; i++) line.push([i * 2, 1, 0]);
  compare("collinear centre", () => circleCentreTs(line), () => wasm.strict(805, [pointFlat(line)]) as V | null);
  compare("collinear loci", () => edgeLociTs({ pieces: [], points: line, closed: false }), () => edgeLoci({ pieces: [], points: line, closed: false }));
  const same4: V[] = [[1, 2, 3], [1, 2, 3], [1, 2, 3], [1, 2, 3]];
  compare("repeated centre", () => circleCentreTs(same4), () => wasm.strict(805, [pointFlat(same4)]) as V | null);
  compare("repeated loci closed", () => edgeLociTs({ pieces: [], points: same4, closed: true }), () => edgeLoci({ pieces: [], points: same4, closed: true }));
  compare("empty list centre", () => circleCentreTs([]), () => wasm.strict(805, [pointFlat([])]) as V | null);
  const lists: V[][] = [[[1, 1, 1], [2, 2, 2], [1, 1, 1]], [[2, 2, 2]], [], [[3, 3, 3], [1, 1, 1 + 1e-12]]];
  compare("onePerPlace repeats", () => onePerPlaceTs(lists, 1), () => wasm.strict(807, [pointFlat(lists.flat()), 1]) as V[]);
  // an edge with no points: the module hands it to the TypeScript, which answers undefined; the export does the same
  compare("empty loci routed", () => edgeLociTs({ pieces: [], points: [], closed: false }), () => edgeLoci({ pieces: [], points: [], closed: false }));
}

// timing: a realistic run, a capped cylinder of 2,000 sides (8,000 triangles, 2,000 creases)
/** Best of five rounds of `per` calls each, per call in ms. */
function best(f: () => unknown, per = 3): number {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let k = 0; k < per; k++) f();
    b = Math.min(b, (performance.now() - t0) / per);
  }
  return b;
}
const big = cylinderMesh(50, 100, 2000, true);
const bigMesh = Float64Array.from(big);
const bigSize = sizeOf(big);
// The TypeScript's slow bodies (pieces, wholeEdges) are timed once each at the full 8,000 triangles: the pieces run
// is the one that builds bigEdges, and wholeEdges runs once after it. The module's calls are best of five.
let t0 = performance.now();
const bigEdges = piecesTs(big);
const pieceTs = performance.now() - t0;
const probes: V[] = [];
{
  const rnd = prng(7);
  for (let k = 0; k < 200; k++) probes.push(pointIn(rnd, big));
}
const pieceMod = best(() => wasm.call(802, [bigMesh]), 1);
t0 = performance.now();
wholeEdgesTs(bigEdges, bigSize);
const wholeTs = performance.now() - t0;
const wholeMod = best(() => wasm.call(804, [edgeFlat(bigEdges), bigSize]));
const nearTs = best(() => probes.map((p) => nearestPieceTs(bigEdges, p)));
const nearMod = best(() => probes.map((p) => wasm.call(803, [edgeFlat(bigEdges), Float64Array.from(p)])));

console.log(
  `extract tools check: ${cases} cases, ${nonEmpty} non-empty, ${bothThrow} where both throw, ${failures} failures`,
);
console.log(
  `timing (TypeScript: one run each at 8,000 triangles; module: best of 5, warm): pieces on ${big.length / 9} triangles: TypeScript ${pieceTs.toFixed(2)} ms, module ${pieceMod.toFixed(2)} ms; ` +
    `wholeEdges on ${bigEdges.length} edges: TypeScript ${wholeTs.toFixed(2)} ms, module ${wholeMod.toFixed(2)} ms; ` +
    `nearestPiece x200: TypeScript ${nearTs.toFixed(2)} ms, module ${nearMod.toFixed(2)} ms`,
);
if (failures) process.exit(1);
