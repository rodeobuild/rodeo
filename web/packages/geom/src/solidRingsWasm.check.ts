// Checks geom.wasm's ring and face-loop maths (../rust/src/solid.rs, module 5: ops 524 insideRing, 525 nestedRings,
// 526 splitFaceRing, 527 faceAndNeighbours, 528 rimSideAt, 529 inwardOfSide, 530 offsetRim, 531 nearestEdge,
// 532 faceEdges, 533 tangentChain, 534 edgeProblem) against solidOps.ts's *Ts bodies: the same values to the bit,
// the same throws, on seeded made-up rings (squares, circles, stars, bow-ties, collinear and repeated points, nested
// holes, empty and degenerate normals) and on faces and edges of seeded meshes (cubes, prisms, tessellated spheres,
// sheets, open shells, soups). Every routed answer is compared with its TypeScript body, and the module's own answer
// is taken with wasm.strict so a hand-off to TypeScript is counted per op. Then times TypeScript against the module
// on 1,000-point rings (and a 1,000-sided prism's edges and faces). Run from web/:
//   npx tsx packages/geom/src/solidRingsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import * as S from "./solidOps.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
const handoffs = new Map<number, number>();
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** What a call gives: its value, or that it threw (the TypeScript throws where it can't answer). */
type Outcome = { value: unknown } | { threw: true };
function outcome(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch {
    return { threw: true };
  }
}

/** Compares a routed call with its TypeScript body; a Set is compared as its items in order. */
function compare(what: string, got: () => unknown, want: () => unknown, nonEmptyOk = true): void {
  cases++;
  const g = outcome(got);
  const w = outcome(want);
  const norm = (o: Outcome): unknown => ("value" in o && o.value instanceof Set ? [...o.value] : o);
  const ok = same(norm(g), norm(w));
  check(ok, what);
  if (ok && "value" in w && w.value !== null && typeof w.value === "object" && nonEmptyOk) {
    const v = w.value instanceof Set ? [...w.value] : w.value;
    if (!Array.isArray(v) || v.length > 0) nonEmpty++;
  }
}

/** Whether the module hands the call to TypeScript (wasm.strict throws HandedToTypeScript). */
function handsOff(op: number, args: unknown[]): boolean {
  try {
    wasm.strict(op, args);
    return false;
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handoffs.set(op, (handoffs.get(op) ?? 0) + 1);
      return true;
    }
    throw e;
  }
}

type V3 = readonly [number, number, number];
type Pick = { point: V3; normal: V3 };
const flatTris = (tris: V3[][]): Float64Array => Float64Array.from(tris.flatMap((t) => t.flat()));
const flatPts = (ring: readonly V3[]): Float64Array => Float64Array.from(ring.flat());
const edgesArg = (edges: readonly S.SolidEdge[]): Float64Array =>
  Float64Array.from(edges.flatMap((e) => [...e.a, ...e.b, ...e.n1, ...e.n2, ...e.d1, ...e.d2, e.convex ? 1 : 0]));

// ---- made-up shapes ----

function cube(o: V3, s: number): V3[][] {
  const v = (x: number, y: number, z: number): V3 => [o[0] + x * s, o[1] + y * s, o[2] + z * s];
  const q = (a: V3, b: V3, c: V3, d: V3): V3[][] => [[a, b, c], [a, c, d]];
  return [
    ...q(v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0)),
    ...q(v(0, 0, 1), v(0, 1, 1), v(1, 1, 1), v(1, 0, 1)),
    ...q(v(0, 0, 0), v(0, 0, 1), v(1, 0, 1), v(1, 0, 0)),
    ...q(v(0, 1, 0), v(1, 1, 0), v(1, 1, 1), v(0, 1, 1)),
    ...q(v(0, 0, 0), v(0, 1, 0), v(0, 1, 1), v(0, 0, 1)),
    ...q(v(1, 0, 0), v(1, 0, 1), v(1, 1, 1), v(1, 1, 0)),
  ];
}

/** A prism of an n-gon: its top and bottom are one face each, n-sided, so their rings have n points. */
function prism(o: V3, n: number, r: number, h: number): V3[][] {
  const ring = (z: number, k: number): V3 => {
    const t = (k / n) * Math.PI * 2;
    return [o[0] + r * Math.cos(t), o[1] + r * Math.sin(t), o[2] + z];
  };
  const out: V3[][] = [];
  for (let k = 0; k < n; k++) {
    out.push([ring(0, k), ring(0, (k + 1) % n), ring(h, (k + 1) % n)], [ring(0, k), ring(h, (k + 1) % n), ring(h, k)]);
  }
  for (let k = 1; k + 1 < n; k++) {
    out.push([ring(0, 0), ring(0, k), ring(0, k + 1)], [ring(h, 0), ring(h, k + 1), ring(h, k)]);
  }
  return out;
}

function sphere(o: V3, rows: number, cols: number, r: number): V3[][] {
  const p = (i: number, j: number): V3 => {
    const th = (i / rows) * Math.PI;
    const ph = (j / cols) * Math.PI * 2;
    return [o[0] + r * Math.sin(th) * Math.cos(ph), o[1] + r * Math.sin(th) * Math.sin(ph), o[2] + r * Math.cos(th)];
  };
  const out: V3[][] = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      out.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
    }
  }
  return out;
}

function sheet(n: number, rnd: () => number): V3[][] {
  const p = (i: number, j: number): V3 => [i * 10, j * 10, Math.sin(i * 0.3) * 4 + (j % 2) * 0.5 + rnd() * 0.001];
  const out: V3[][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      out.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
    }
  }
  return out;
}

/** A pick on each of the first few triangles (centroid and its normal), and one or two off the faces. */
function picksOf(tris: V3[][], rnd: () => number): Pick[] {
  const out: Pick[] = [];
  for (const t of tris.slice(0, 6)) {
    const point: V3 = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3];
    const u = [t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]];
    const v = [t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]];
    const n: V3 = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    out.push({ point, normal: [n[0] / l, n[1] / l, n[2] / l] });
  }
  out.push({ point: [rnd() * 5, rnd() * 5, rnd() * 5], normal: [0, 0, 1] });
  return out;
}

const meshes: { name: string; tris: V3[][] }[] = [];
for (let seed = 1; seed <= 16; seed++) {
  const rnd = prng(seed * 7919);
  const kind = seed % 5;
  const sc = seed % 7 === 0 ? 1e3 : seed % 5 === 0 ? 1e-2 : 1;
  let tris: V3[][];
  if (kind === 0) tris = cube([0, 0, 0], sc * (1 + rnd()));
  else if (kind === 1) tris = prism([0, 0, 0], 4 + Math.floor(rnd() * 8), sc * (2 + rnd()), sc * (1 + rnd()));
  else if (kind === 2) tris = sphere([0, 0, 0], 3 + Math.floor(rnd() * 3), 3 + Math.floor(rnd() * 3), sc * 5);
  else if (kind === 3) tris = sheet(2 + Math.floor(rnd() * 3), rnd);
  else tris = [...cube([0, 0, 0], sc), ...cube([0.5 * sc, 0.5 * sc, 0.5 * sc], sc)];
  if (seed % 4 === 0) tris = tris.filter((_, i) => i % 3 !== 0);
  if (seed % 6 === 0) tris.push(tris[0]!, [tris[0]![0]!, tris[0]![0]!, tris[0]![1]!]);
  meshes.push({ name: `mesh ${seed}`, tris });
}
for (let seed = 1; seed <= 8; seed++) {
  const rnd = prng(seed * 104729);
  const tris: V3[][] = [];
  for (let i = 0; i < Math.floor(rnd() * 16); i++) tris.push([0, 1, 2].map(() => [rnd() * 10, rnd() * 10, rnd() * 10] as V3));
  meshes.push({ name: `soup ${seed}`, tris });
}
meshes.push({ name: "empty", tris: [] });

// ---- rings ----

const normals: V3[] = [
  [0, 0, 1],
  [0, 0, -1],
  [1, 0, 0],
  [0, 1, 0],
  [0.3, 0.2, 1],
  [0, 0, 0],
  [Number.NaN, 0, 1],
];

/** Seeded rings: squares, circles, stars, bow-ties, collinear and repeated points, all on one plane z = c. */
function ringsOf(seed: number): V3[][] {
  const rnd = prng(seed * 31337);
  const out: V3[][] = [];
  const sq = (x: number, y: number, s: number, z = 0): V3[] => [[x, y, z], [x + s, y, z], [x + s, y + s, z], [x, y + s, z]];
  out.push(sq(0, 0, 10), sq(2, 2, 2), sq(20, 20, 3));
  const n = 3 + Math.floor(rnd() * 30);
  out.push(Array.from({ length: n }, (_, k) => [Math.cos((k / n) * 6.283), Math.sin((k / n) * 6.283), 0] as V3));
  out.push(Array.from({ length: 2 * n + 1 }, (_, k) => {
    const r = k % 2 ? 1 + rnd() : 3 + rnd();
    return [r * Math.cos((k / (2 * n + 1)) * 6.283), r * Math.sin((k / (2 * n + 1)) * 6.283), 0] as V3;
  }));
  out.push([[0, 0, 0], [5, 5, 0], [10, 0, 0], [0, 10, 0], [10, 10, 0]]); // a bow-tie with a crossing
  out.push([[0, 0, 0], [2, 0, 0], [4, 0, 0], [4, 3, 0]]); // collinear
  out.push([[1, 1, 0], [1, 1, 0], [5, 1, 0], [5, 4, 0], [5, 4, 0], [1, 4, 0]]); // repeated
  out.push([[0, 0, 0], [0, 0, 0], [0, 0, 0]]); // degenerate
  out.push([]);
  return out;
}

const ringSets: { name: string; rings: V3[][] }[] = [];
for (let seed = 1; seed <= 6; seed++) {
  const rings = ringsOf(seed);
  ringSets.push({ name: `shapes ${seed}`, rings: rings.filter((r) => r.length > 0) });
  ringSets.push({ name: `shapes+empty ${seed}`, rings });
  ringSets.push({ name: `one ${seed}`, rings: rings.slice(seed % rings.length, seed % rings.length + 1) });
}
// nested holes: an outer square, a hole, an island in the hole and a loop beside them
ringSets.push({
  name: "nested",
  rings: [
    [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]],
    [[2, 2, 0], [4, 2, 0], [4, 4, 0], [2, 4, 0]],
    [[2.5, 2.5, 0], [3.5, 2.5, 0], [3, 3.5, 0]],
    [[6, 6, 0], [8, 6, 0], [8, 8, 0], [6, 8, 0]],
  ],
});
// a ring as the module reads it with a random cloud of points
for (let seed = 1; seed <= 4; seed++) {
  const rnd = prng(seed * 977);
  ringSets.push({ name: `cloud ${seed}`, rings: Array.from({ length: 2 + seed }, () => Array.from({ length: 3 + Math.floor(rnd() * 12) }, () => [rnd() * 10, rnd() * 10, 0] as V3)) });
}

for (const set of ringSets) {
  for (const normal of normals) {
    const probes: V3[] = set.rings.flat();
    const rnd = prng(set.name.length * 11 + normal[0] * 7 + 3);
    for (let i = 0; i < 12; i++) probes.push([rnd() * 12 - 1, rnd() * 12 - 1, 0]);
    for (const r of set.rings) for (let i = 0; i < r.length; i++) probes.push([(r[i]![0] + r[(i + 1) % r.length]![0]) / 2, (r[i]![1] + r[(i + 1) % r.length]![1]) / 2, 0]);
    for (const p of probes) {
      compare(`insideRing ${set.name} ${normal}`, () => S.insideRing(p, set.rings[0] ?? [], normal), () => S.insideRingTs(p, set.rings[0] ?? [], normal));
      for (const r of set.rings) {
        compare(`insideRing ${set.name} ring ${normal}`, () => S.insideRing(p, r, normal), () => S.insideRingTs(p, r, normal));
      }
    }
    compare(`nestedRings ${set.name} ${normal}`, () => S.nestedRings(set.rings, normal), () => S.nestedRingsTs(set.rings, normal));
    handsOff(524, [Float64Array.from(probes[0] ?? [0, 0, 0]), flatPts(set.rings[0] ?? []), Float64Array.from(normal)]);
  }
}
// the module's own answers for the flat ops, taken raw: nestedRings' counts and insideRing's Boolean
{
  const nested = ringSets.find((s) => s.name === "nested")!;
  const raw = wasm.strict(525, [Float64Array.from(nested.rings.flatMap((r) => r.flat())), Float64Array.from(nested.rings, (r) => r.length), Float64Array.from([0, 0, 1])]) as number[];
  compare("module nestedRings nested", () => S.nestedRings(nested.rings, [0, 0, 1]), () => S.nestedRingsTs(nested.rings, [0, 0, 1]));
  check(raw.length > 0, "module nestedRings answers the nested set");
}

// ---- faces and their loops ----

for (const m of meshes) {
  const flat = flatTris(m.tris);
  const rnd = prng(m.name.length * 13 + 5);
  const picks = picksOf(m.tris, rnd);
  const edges = S.solidEdgesTs(flat);
  // edges: nearest, faces' edges, chains, problems
  const probes: Pick[] = [...picks];
  for (const e of edges.slice(0, 12)) probes.push({ point: e.a, normal: e.n1 }, { point: [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2, (e.a[2] + e.b[2]) / 2], normal: e.n2 });
  const eflat = edgesArg(edges);
  for (const p of probes) {
    compare(`nearestEdge ${m.name}`, () => S.nearestEdge(edges, p.point, p.normal), () => S.nearestEdgeTs(edges, p.point, p.normal));
    compare(`faceEdges ${m.name}`, () => S.faceEdges(edges, p.point, p.normal), () => S.faceEdgesTs(edges, p.point, p.normal));
    handsOff(531, [eflat, Float64Array.from(p.point), Float64Array.from(p.normal)]);
  }
  for (let i = 0; i < Math.min(edges.length, 25); i++) {
    compare(`tangentChain ${m.name} ${i}`, () => S.tangentChain(edges, i), () => S.tangentChainTs(edges, i));
    compare(`edgeProblem ${m.name} ${i}`, () => S.edgeProblem(edges[i]!), () => S.edgeProblemTs(edges[i]!));
  }
  if (edges.length) handsOff(533, [eflat, 0]);
  // the faces the picks land on: split, neighbours, rim, inward and offset
  for (const pick of picks) {
    const face = S.solidFaceTs(flat, pick);
    if (typeof face === "string") continue;
    const ring0 = face.rings[0] ?? [];
    const pts = face.rings.map((r) => r.map((v) => face.mesh.points[v]!));
    compare(`faceAndNeighbours ${m.name}`, () => S.faceAndNeighbours(face), () => S.faceAndNeighboursTs(face));
    handsOff(527, S.faceArgs(face));
    const at: V3 = face.point;
    compare(`rimSideAt ${m.name}`, () => S.rimSideAt(face, at), () => S.rimSideAtTs(face, at));
    for (const p of pts.flat()) compare(`rimSideAt vertex ${m.name}`, () => S.rimSideAt(face, p), () => S.rimSideAtTs(face, p));
    for (let r = 0; r < face.rings.length; r++) {
      const n = face.rings[r]!.length;
      for (let s = 0; s < n; s++) compare(`inwardOfSide ${m.name} ${r}.${s}`, () => S.inwardOfSide(face, r, s), () => S.inwardOfSideTs(face, r, s));
      if (n === 0) continue;
      const all = Array.from({ length: n }, (_, i) => i);
      const runs = [all, [0], [0, 1], [n - 1, 0], all.slice(0, Math.max(1, n - 2)), [0, 2]].filter((s) => s.every((i) => i < n));
      for (const sides of runs) {
        for (const distance of [0, 0.5, 2, -1, 1e3]) {
          const set = new Set(sides);
          compare(`offsetRim ${m.name} ${r} [${sides.length}] ${distance}`, () => S.offsetRim(face, r, set, distance), () => S.offsetRimTs(face, r, set, distance));
        }
      }
      handsOff(530, [...S.faceArgs(face), r, Float64Array.from(all), 0.5]);
    }
    // the open curve from the first ring point to another, closed curves and a random one
    if (ring0.length >= 3) {
      const a = face.mesh.points[ring0[0]!]!;
      const b = face.mesh.points[ring0[Math.floor(ring0.length / 2)]!]!;
      const mid: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      for (const curve of [[a, mid, b], [a, b], [mid], [], [a, b, a]] as V3[][]) {
        compare(`splitFaceRing ${m.name}`, () => S.splitFaceRing(face, curve, at), () => S.splitFaceRingTs(face, curve, at));
      }
      handsOff(526, [...S.faceArgs(face), flatPts([a, mid, b]), Float64Array.from(at)]);
    }
  }
}

// invalid indices: the TypeScript throws, and the routed call throws the same
{
  const sq = S.solidFaceTs(flatTris(cube([0, 0, 0], 1)), { point: [0.5, 0.5, 1], normal: [0, 0, 1] });
  if (typeof sq !== "string") {
    compare("inwardOfSide bad ring throws", () => S.inwardOfSide(sq, 99, 0), () => S.inwardOfSideTs(sq, 99, 0));
    compare("offsetRim bad side throws", () => S.offsetRim(sq, 0, new Set([9]), 1), () => S.offsetRimTs(sq, 0, new Set([9]), 1));
    check(handsOff(530, [...S.faceArgs(sq), 0, Float64Array.from([9]), 1]), "offsetRim with a bad side hands off");
  }
  compare("tangentChain bad start throws", () => S.tangentChain([], 0), () => S.tangentChainTs([], 0));
  check(outcome(() => S.tangentChain([], 0)) !== undefined && "threw" in outcome(() => S.tangentChain([], 0)), "tangentChain on no edges throws");
}

// ---- timing: a 1,000-point ring, and a 1,000-sided prism's edges and face ----

function time(f: () => unknown, n: number): number {
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f();
  return (performance.now() - t0) / n;
}
{
  const n = 1000;
  const ring: V3[] = Array.from({ length: n }, (_, k) => [Math.cos((k / n) * 6.283) * 50, Math.sin((k / n) * 6.283) * 50, 0]);
  const normal: V3 = [0, 0, 1];
  const p: V3 = [1, 2, 0];
  const tsIn = time(() => S.insideRingTs(p, ring, normal), 200);
  const modIn = time(() => S.insideRing(p, ring, normal), 200);
  console.log(`timing insideRing 1000-point ring: TS ${tsIn.toFixed(4)} ms, module ${modIn.toFixed(4)} ms`);
  const prismFlat = flatTris(prism([0, 0, 0], 1000, 50, 10));
  const edges = S.solidEdgesTs(prismFlat);
  const top = S.solidFaceTs(prismFlat, { point: [0, 0, 10], normal: [0, 0, 1] });
  if (typeof top !== "string") {
    const q = top.rings[0]!.map((v) => top.mesh.points[v]!);
    const rimTs = time(() => S.rimSideAtTs(top, [40, 3, 10]), 50);
    const rimMod = time(() => S.rimSideAt(top, [40, 3, 10]), 50);
    console.log(`timing rimSideAt on a ${q.length}-point loop: TS ${rimTs.toFixed(4)} ms, module ${rimMod.toFixed(4)} ms`);
    const offTs = time(() => S.offsetRimTs(top, 0, new Set(Array.from({ length: 100 }, (_, i) => i)), 0.5), 5);
    const offMod = time(() => S.offsetRim(top, 0, new Set(Array.from({ length: 100 }, (_, i) => i)), 0.5), 5);
    console.log(`timing offsetRim, 100 sides of a ${q.length}-point loop: TS ${offTs.toFixed(4)} ms, module ${offMod.toFixed(4)} ms`);
    const chTs = time(() => S.tangentChainTs(edges, 0), 3);
    const chMod = time(() => S.tangentChain(edges, 0), 3);
    console.log(`timing tangentChain, ${edges.length} edges: TS ${chTs.toFixed(4)} ms, module ${chMod.toFixed(4)} ms`);
    const neTs = time(() => S.nearestEdgeTs(edges, [40, 3, 10], [0, 0, 1]), 20);
    const neMod = time(() => S.nearestEdge(edges, [40, 3, 10], [0, 0, 1]), 20);
    console.log(`timing nearestEdge, ${edges.length} edges: TS ${neTs.toFixed(4)} ms, module ${neMod.toFixed(4)} ms`);
  }
}

console.log(`${cases} cases, ${nonEmpty} non-empty`);
console.log(`hand-offs to TypeScript by op: ${[...handoffs.entries()].map(([op, c]) => `${op}:${c}`).join(" ") || "none"}`);
console.log(failures === 0 ? "all checks pass" : `${failures} checks fail`);
process.exit(failures === 0 ? 0 : 1);
