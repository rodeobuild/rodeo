// Checks geom.wasm's edge cuts (../rust/src/solid.rs, module 5: op 504 insideMesh, op 505 edgeCuts) against
// solidOps.ts's insideMeshTs and edgeCutsTs bodies: the same prisms to the bit, the same inside/outside answers,
// on seeded made-up meshes (cubes, prisms, tessellated spheres, sheets, open shells, degenerate and duplicate
// triangles, coplanar faces, soups) with points through vertices and edges exactly along the ray. Both the routed
// wrappers and the module's own answers (read with wasm.strict) are compared. A non-finite input must hand over to
// the TypeScript. Then times the TypeScript against the module on a 100,000-triangle sheet. Run from web/:
//   npx tsx packages/geom/src/solidCutsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as S from "./solidOps.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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

/** Two values the same to the bit (NaN and -0 included), arrays with the same items in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function compare(what: string, got: unknown, want: unknown): void {
  cases++;
  const ok = same(got, want);
  check(ok, what);
  if (ok && Array.isArray(want) && want.length > 0) nonEmpty++;
}

/** Runs `fn`; the thrown message, or null when it returned. */
function thrown(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return String(e);
  }
}

type V3 = [number, number, number];
const flatTris = (tris: V3[][]): Float64Array => Float64Array.from(tris.flatMap((t) => t.flat()));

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

/** The ray insideMesh casts, for points placed exactly on it through a vertex or an edge. */
const RAY: V3 = [0.3713, 0.5281, 0.7637];

/** Points: a grid across the box, the vertices, points a step back along the ray from each vertex, and edge midpoints. */
function probes(tris: V3[][], rnd: () => number): V3[] {
  const pts: V3[] = [];
  // an empty mesh gets a box of its own, so its probes stay finite
  const lo: V3 = tris.length ? [Infinity, Infinity, Infinity] : [0, 0, 0];
  const hi: V3 = tris.length ? [-Infinity, -Infinity, -Infinity] : [1, 1, 1];
  for (const t of tris) for (const p of t) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], p[k]);
    hi[k] = Math.max(hi[k], p[k]);
  }
  for (let i = 0; i < 6; i++) pts.push([0, 1, 2].map((k) => lo[k] + (hi[k] - lo[k]) * rnd()) as V3);
  for (const t of tris.slice(0, 8)) {
    for (const v of t) {
      pts.push(v);
      for (const k of [0.5, 2, 7]) pts.push([v[0] - RAY[0] * k, v[1] - RAY[1] * k, v[2] - RAY[2] * k]);
    }
    const mid: V3 = [(t[0][0] + t[1][0]) / 2, (t[0][1] + t[1][1]) / 2, (t[0][2] + t[1][2]) / 2];
    pts.push(mid, [mid[0] - RAY[0], mid[1] - RAY[1], mid[2] - RAY[2]]);
  }
  return pts;
}

const meshes: { name: string; tris: V3[][] }[] = [];
for (let seed = 1; seed <= 24; seed++) {
  const rnd = prng(seed * 7919);
  const kind = seed % 5;
  const sc = seed % 7 === 0 ? 1e3 : seed % 5 === 0 ? 1e-2 : 1;
  let tris: V3[][];
  if (kind === 0) tris = cube([0, 0, 0], sc * (1 + rnd()));
  else if (kind === 1) tris = prism([0, 0, 0], 3 + Math.floor(rnd() * 6), sc * (2 + rnd()), sc * (1 + rnd()));
  else if (kind === 2) tris = sphere([0, 0, 0], 3 + Math.floor(rnd() * 4), 3 + Math.floor(rnd() * 4), sc * 5);
  else if (kind === 3) tris = sheet(2 + Math.floor(rnd() * 3), rnd);
  else tris = [...cube([0, 0, 0], sc), ...cube([0.5 * sc, 0.5 * sc, 0.5 * sc], sc)];
  if (seed % 4 === 0) tris = tris.filter((_, i) => i % 3 !== 0);
  if (seed % 6 === 0) tris.push(tris[0]!, [tris[0]![0]!, tris[0]![0]!, tris[0]![1]!]);
  meshes.push({ name: `mesh ${seed}`, tris });
}
for (let seed = 1; seed <= 12; seed++) {
  const rnd = prng(seed * 104729);
  const tris: V3[][] = [];
  for (let i = 0; i < Math.floor(rnd() * 20); i++) tris.push([0, 1, 2].map(() => [rnd() * 10, rnd() * 10, rnd() * 10] as V3));
  meshes.push({ name: `soup ${seed}`, tris });
}

// insideMesh: the module and the routed wrapper against insideMeshTs, point by point
for (const m of meshes) {
  const flat = flatTris(m.tris);
  for (const p of probes(m.tris, prng(m.name.length * 31))) {
    const want = S.insideMeshTs(flat, p);
    compare(`routed insideMesh ${m.name} ${p}`, S.insideMesh(flat, p), want);
    compare(`module insideMesh ${m.name} ${p}`, wasm.strict(504, [flat, Float64Array.from(p)]), want);
  }
}

// edgeCuts: every mesh's edges, each kind, with the whole set, a random part, one edge, the reverse and a repeat
for (const m of meshes) {
  const flat = flatTris(m.tris);
  const edges = S.solidEdgesTs(flat);
  if (edges.length === 0) continue;
  const rnd = prng(m.name.length * 97 + edges.length);
  const all = edges.map((_, i) => i);
  const part = all.filter(() => rnd() < 0.5);
  const sets: number[][] = [all, part, [all[0]!], [...all].reverse(), [all[0]!, all[0]!], []];
  for (const kind of ["chamfer", "fillet"] as const) {
    for (const size of [0.25, 1e-3, 2]) {
      for (const chosen of sets) {
        const what = `${m.name} ${kind} ${size} [${chosen.length}]`;
        const want = S.edgeCutsTs(flat, edges, chosen, kind, size);
        compare(`routed edgeCuts ${what}`, S.edgeCuts(flat, edges, chosen, kind, size), want);
        const flatEdges = edges.flatMap((e) => [...e.a, ...e.b, ...e.n1, ...e.n2, ...e.d1, ...e.d2, e.convex ? 1 : 0]);
        const raw = wasm.strict(505, [flat, Float64Array.from(flatEdges), Float64Array.from(chosen), kind === "chamfer" ? 0 : 1, size]);
        compare(`module edgeCuts ${what}`, Array.from(raw as ArrayLike<ArrayLike<number>>, (x) => Array.from(x)), want);
      }
    }
  }
}

// an index that is not an edge, and a non-finite mesh: the TypeScript's own answer, thrown or not, through the wrapper
{
  const flat = flatTris(cube([0, 0, 0], 1));
  const edges = S.solidEdgesTs(flat);
  const outside = thrown(() => S.edgeCutsTs(flat, edges, [edges.length], "chamfer", 0.5));
  cases++;
  check(outside !== null, "edgeCutsTs throws on an edge that is not there");
  check(thrown(() => S.edgeCuts(flat, edges, [edges.length], "chamfer", 0.5)) !== null, "routed edgeCuts throws on an edge that is not there too");
  const bad = Float64Array.from([0, 0, 0, 1, 0, 0, Number.NaN, 1, 0]);
  const want = S.edgeCutsTs(bad, [], [], "fillet", 1);
  compare("non-finite mesh hands over (routed)", S.edgeCuts(bad, [], [], "fillet", 1), want);
  compare("non-finite insideMesh hands over", S.insideMesh(bad, [0.1, 0.1, 0.1]), S.insideMeshTs(bad, [0.1, 0.1, 0.1]));
  cases++;
  check(thrown(() => wasm.strict(504, [bad, Float64Array.from([0.1, 0.1, 0.1])])) !== null, "module hands a non-finite mesh over (strict throws)");
}

// Timing: a 100,000-triangle sheet. insideMesh is one ray over all of it. edgeCuts takes the cube's 12 edges (their
// place in the sheet is not what is timed; the cuts walk the mesh once per end of each edge).
function timeIt(fn: () => unknown, runs: number): number {
  fn();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) fn();
  return (performance.now() - t0) / runs;
}
{
  const flat = flatTris(sheet(224, prng(99)));
  const triCount = flat.length / 9;
  const p: V3 = [1234.5, 1100.25, 40];
  const ptsFlat = Float64Array.from(p);
  const iTs = timeIt(() => S.insideMeshTs(flat, p), 5);
  const iMod = timeIt(() => wasm.strict(504, [flat, ptsFlat]), 5);
  console.log(`timing insideMesh ${triCount.toLocaleString("en")} triangles: TS ${iTs.toFixed(2)} ms, module ${iMod.toFixed(2)} ms`);
  const cubeFlat = flatTris(cube([0, 0, 0], 1));
  const edges = S.solidEdgesTs(cubeFlat);
  const chosen = edges.map((_, i) => i);
  const flatEdges = Float64Array.from(edges.flatMap((e) => [...e.a, ...e.b, ...e.n1, ...e.n2, ...e.d1, ...e.d2, e.convex ? 1 : 0]));
  const eTs = timeIt(() => S.edgeCutsTs(flat, edges, chosen, "fillet", 0.5), 2);
  const eMod = timeIt(() => wasm.strict(505, [flat, flatEdges, Float64Array.from(chosen), 1, 0.5]), 2);
  console.log(`timing edgeCuts (fillet, ${chosen.length} edges) ${triCount.toLocaleString("en")} triangles: TS ${eTs.toFixed(2)} ms, module ${eMod.toFixed(2)} ms`);
}

console.log(`solidCutsWasm: ${cases} cases, ${nonEmpty} non-empty`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
