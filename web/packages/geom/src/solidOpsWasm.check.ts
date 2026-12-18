// Checks geom.wasm's welding of solids (../rust/src/solid.rs, module 5: op 501 stitched) against solidOps.ts's
// stitchedTs body: the same tolerance, the same welded points to the bit, and the same triangles with the same
// facing, on seeded made-up meshes (cubes, prisms, tessellated spheres, open shells, degenerate and duplicate
// triangles, coplanar faces, T-junctions, random soup, tiny and huge coordinates, far-off origins, empty meshes).
// The module's own answers are read with wasm.strict, so a module that hands over or traps is not hidden by its
// TypeScript; the routed stitched is compared to stitchedTs too. A non-finite mesh must hand over to the TypeScript.
// Then times the TypeScript against the module on a 100,000-triangle sheet. Run from web/:
//   npx tsx packages/geom/src/solidOpsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as S from "./solidOps.ts";
import * as O from "./outward.ts";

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
  check(ok, `${what}`);
  if (ok && Array.isArray(want) && want.length > 0) nonEmpty++;
}

type V3 = [number, number, number];
/** Triangles as 9 numbers each from a list of triangles of points. */
const flatTris = (tris: V3[][]): Float64Array => Float64Array.from(tris.flatMap((t) => t.flat()));

/** A box of 12 triangles, offset and scaled. */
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

/** A prism of an n-gon, with the sides split where a neighbour's corner lies on them when split is set. */
function prism(o: V3, n: number, r: number, h: number, split: boolean): V3[][] {
  const ring = (z: number, k: number): V3 => {
    const t = (k / n) * Math.PI * 2;
    return [o[0] + r * Math.cos(t), o[1] + r * Math.sin(t), o[2] + z];
  };
  const out: V3[][] = [];
  for (let k = 0; k < n; k++) {
    const a = ring(0, k);
    const b = ring(0, (k + 1) % n);
    const c = ring(h, (k + 1) % n);
    const d = ring(h, k);
    if (split && k % 2 === 0) {
      // a corner of the next side's halfway point, on this side's edge
      const m: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      out.push([a, m, d], [m, b, c], [m, c, d]);
    } else {
      out.push([a, b, c], [a, c, d]);
    }
  }
  // the caps as fans
  for (let k = 1; k + 1 < n; k++) {
    out.push([ring(0, 0), ring(0, k), ring(0, k + 1)]);
    out.push([ring(h, 0), ring(h, k + 1), ring(h, k)]);
  }
  return out;
}

/** A tessellated sphere-ish shell of (rows x cols) quads. */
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

/** A flat sheet of (n x n) quads with a wave in it: 2 n^2 triangles. */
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

function compareStitched(what: string, flat: Float64Array): void {
  const want = S.stitchedTs(flat);
  const routed = S.stitched(flat);
  compare(`routed stitched ${what}`, { points: routed.points, triangles: routed.triangles, tol: routed.tol }, { points: want.points, triangles: want.triangles, tol: want.tol });
  // the module's own answer, its facing included (outward runs in the module too)
  const raw = wasm.strict(501, [flat]) as [number, number[], number[]];
  compare(`module tol ${what}`, raw[0], want.tol);
  compare(`module points ${what}`, raw[1], want.points.flat());
  const rawTris = Array.from({ length: raw[2].length / 3 }, (_, i) => [raw[2][3 * i], raw[2][3 * i + 1], raw[2][3 * i + 2]]);
  compare(`module triangles ${what}`, rawTris, want.triangles);
}

/** solidEdges: the routed and the module's edges (19 numbers each) against solidEdgesTs, the same to the bit. */
function compareEdges(what: string, flat: Float64Array): void {
  const want = S.solidEdgesTs(flat);
  compare(`routed solidEdges ${what}`, S.solidEdges(flat), want);
  const flatWant = want.flatMap((e) => [...e.a, ...e.b, ...e.n1, ...e.n2, ...e.d1, ...e.d2, e.convex ? 1 : 0]);
  compare(`module solidEdges ${what}`, Array.from(wasm.strict(503, [flat]) as ArrayLike<number>), flatWant);
}

/** outward: the module's turning of the triangles against outwardTs, the same to the bit. */
function compareOutward(what: string, flat: Float64Array, weld: number): void {
  const want = O.outwardTs(flat, weld);
  compare(`routed outward ${what}`, Array.from(O.outward(flat, weld)), Array.from(want));
  compare(`module outward ${what}`, Array.from(wasm.strict(502, [flat, weld]) as ArrayLike<number>), Array.from(want));
}

// shapes: cubes, prisms (plain and split), spheres, sheets, far-off origins and tiny and huge sizes
for (let seed = 1; seed <= 60; seed++) {
  const rnd = prng(seed * 7919);
  const off: V3 = seed % 3 === 0 ? [1e4 * (rnd() - 0.5), 1e4 * (rnd() - 0.5), 1e4 * (rnd() - 0.5)] : [0, 0, 0];
  const scaleBy = seed % 5 === 0 ? 1e-5 : seed % 7 === 0 ? 1e4 : 1;
  const kind = seed % 5;
  let tris: V3[][];
  if (kind === 0) tris = cube(off, scaleBy * (1 + rnd()));
  else if (kind === 1) tris = prism(off, 3 + Math.floor(rnd() * 8), scaleBy * (2 + rnd()), scaleBy * (1 + rnd()), false);
  else if (kind === 2) tris = prism(off, 4 + Math.floor(rnd() * 8), scaleBy * (2 + rnd()), scaleBy, true);
  else if (kind === 3) tris = sphere(off, 3 + Math.floor(rnd() * 6), 3 + Math.floor(rnd() * 6), scaleBy * 5);
  else tris = sheet(2 + Math.floor(rnd() * 5), rnd);
  // open shell: drop some triangles
  if (seed % 4 === 0) tris = tris.filter((_, i) => i % 3 !== 0);
  // duplicates and degenerate triangles
  if (seed % 6 === 0 && tris.length > 0) tris.push(tris[0]!, [tris[0]![0]!, tris[0]![0]!, tris[0]![1]!]);
  // coplanar overlap: a second copy shifted into the same plane
  if (seed % 9 === 0) tris = [...tris, ...tris.slice(0, Math.min(6, tris.length)).map((t) => t.map((p) => [p[0] + 0.5, p[1], p[2]] as V3))];
  compareStitched(`shape ${seed}`, flatTris(tris));
  compareOutward(`shape ${seed}`, flatTris(tris), (seed % 2 ? 1e-6 : 1e-2) * scaleBy);
  compareEdges(`shape ${seed}`, flatTris(tris));
}
// soup: random triangles
for (let seed = 1; seed <= 40; seed++) {
  const rnd = prng(seed * 104729);
  const n = Math.floor(rnd() * 30);
  const tris: V3[][] = [];
  for (let i = 0; i < n; i++) tris.push([0, 1, 2].map(() => [rnd() * 10, rnd() * 10, rnd() * 10] as V3));
  // near-coincident corners (within tolerance) to exercise the welding
  if (seed % 2 === 0) for (const t of tris) t[1] = [t[0][0] + 1e-9, t[0][1], t[0][2]];
  compareStitched(`soup ${seed}`, flatTris(tris));
  compareOutward(`soup ${seed}`, flatTris(tris), 1e-3);
  compareEdges(`soup ${seed}`, flatTris(tris));
}
// empty and the non-finite hand-off
compareStitched("empty", new Float64Array(0));
{
  const bad = Float64Array.from([0, 0, 0, 1, 0, 0, Number.NaN, 1, 0]);
  cases++;
  const routed = S.stitched(bad);
  const want = S.stitchedTs(bad);
  compare("non-finite hands over to the TypeScript", { points: routed.points, triangles: routed.triangles, tol: routed.tol }, { points: want.points, triangles: want.triangles, tol: want.tol });
  let threw = false;
  try {
    wasm.strict(501, [bad]);
  } catch {
    threw = true;
  }
  cases++;
  check(threw, "module hands a non-finite mesh over (strict throws)");
}

// Timing on a 100,000-triangle sheet (224 x 224 quads)
function timeIt(fn: () => unknown, runs: number): number {
  fn();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) fn();
  return (performance.now() - t0) / runs;
}
{
  const flat = flatTris(sheet(224, prng(99)));
  const triCount = flat.length / 9;
  const tsMs = timeIt(() => S.stitchedTs(flat), 2);
  const modMs = timeIt(() => wasm.strict(501, [flat]), 2);
  console.log(`timing stitched ${triCount.toLocaleString("en")} triangles: TS ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms`);
  const oTs = timeIt(() => O.outwardTs(flat, 1e-3), 2);
  const oMod = timeIt(() => wasm.strict(502, [flat, 1e-3]), 2);
  console.log(`timing outward ${triCount.toLocaleString("en")} triangles: TS ${oTs.toFixed(1)} ms, module ${oMod.toFixed(1)} ms`);
  const eTs = timeIt(() => S.solidEdgesTs(flat), 1);
  const eMod = timeIt(() => wasm.strict(503, [flat]), 1);
  console.log(`timing solidEdges ${triCount.toLocaleString("en")} triangles: TS ${eTs.toFixed(1)} ms, module ${eMod.toFixed(1)} ms`);
}

console.log(`solidOpsWasm: ${cases} cases, ${nonEmpty} non-empty`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
