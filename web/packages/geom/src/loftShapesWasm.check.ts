// Checks geom.wasm's loft maths (../rust/src/loft.rs, module 4: ops 401 to 403) against loftShapes.ts's TypeScript
// bodies (capTrianglesTs, loftFacesTs, loftWiresTs): the same values to the bit, on seeded made-up rings (circles,
// stars, concave outlines, tilted planes, duplicate and collinear points, tiny and huge coordinates, self-crossing
// noise, rings of two or three points, loft rings whose first and last are the same array). The module's own answers
// are read with wasm.strict, so a module that hands over or traps is not hidden by its TypeScript; the routed wrappers
// are compared too. Then times the TypeScript against the module on a 100,000-triangle loft. Run from web/:
//   npx tsx packages/geom/src/loftShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as L from "./loftShapes.ts";
import type { Point3 } from "./loftShapes.ts";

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
  check(ok, `${what}: ${JSON.stringify(got)?.slice(0, 160)} vs ${JSON.stringify(want)?.slice(0, 160)}`);
  if (ok && (Array.isArray(want) ? want.length > 0 : want !== null && want !== false)) nonEmpty++;
}

const flat3 = (pts: readonly Point3[]): number[] => pts.flatMap((p) => [p[0], p[1], p[2]]);
const flatRings = (rings: readonly (readonly Point3[])[]): number[] => rings.flatMap((r) => flat3(r));

/** A seeded ring of n points in one of several shapes; kind picks the shape. */
function ring(rnd: () => number, n: number, kind: number): Point3[] {
  const out: Point3[] = [];
  const cx = (rnd() - 0.5) * 400;
  const cy = (rnd() - 0.5) * 400;
  const r = 1 + rnd() * 120;
  const z = (rnd() - 0.5) * 60;
  // a tilted plane for kind 3: two made-up axes
  const u: Point3 = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5];
  const v: Point3 = [-u[1] + 0.3, u[0] + 0.2, rnd() - 0.5];
  for (let i = 0; i < n; i++) {
    const t = (i / Math.max(n, 1)) * Math.PI * 2;
    if (kind === 0) out.push([cx + r * Math.cos(t), cy + r * Math.sin(t), z]);
    else if (kind === 1) {
      const k = i % 2 === 0 ? r : r * 0.35;
      out.push([cx + k * Math.cos(t), cy + k * Math.sin(t), z]);
    } else if (kind === 2) {
      // an L: a square with the top right corner cut away
      const s = Math.floor((i * 4) / Math.max(n, 1));
      const f = (i * 4) / Math.max(n, 1) - s;
      const corners: [number, number][] = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]];
      const a = corners[s % corners.length]!;
      const b = corners[(s + 1) % corners.length]!;
      out.push([cx + r * (a[0] + (b[0] - a[0]) * f), cy + r * (a[1] + (b[1] - a[1]) * f), z]);
    } else if (kind === 3) {
      const c = Math.cos(t) * r;
      const d = Math.sin(t) * r;
      out.push([cx + c * u[0] + d * v[0], cy + c * u[1] + d * v[1], z + c * u[2] + d * v[2]]);
    } else if (kind === 4) {
      // duplicates: each corner twice in a row
      const j = Math.floor(i / 2);
      const tj = (j / Math.max(Math.ceil(n / 2), 1)) * Math.PI * 2;
      out.push([cx + r * Math.cos(tj), cy + r * Math.sin(tj), z]);
    } else if (kind === 5) {
      // collinear runs with a corner
      out.push(i < n - 1 ? [cx + i * r * 0.1, cy, z] : [cx, cy + r, z]);
    } else if (kind === 6) {
      // noise, self-crossing
      out.push([cx + (rnd() - 0.5) * r * 3, cy + (rnd() - 0.5) * r * 3, z + (rnd() - 0.5) * r]);
    } else if (kind === 7) {
      out.push([cx * 1e-7 + Math.cos(t) * 1e-7, cy * 1e-7 + Math.sin(t) * 1e-7, z * 1e-7]);
    } else {
      out.push([cx * 1e6 + r * 1e6 * Math.cos(t), cy * 1e6 + r * 1e6 * Math.sin(t), z * 1e6]);
    }
  }
  return out;
}

const KINDS = 9;

// capTriangles on single rings
for (let seed = 1; seed <= 400; seed++) {
  const rnd = prng(seed * 7919);
  const n = Math.floor(rnd() * 14);
  const kind = seed % KINDS;
  const pts = ring(rnd, n, kind);
  const want = L.capTrianglesTs(pts);
  const got = wasm.strict(401, [Float64Array.from(flat3(pts))]) as number[];
  compare(`module capTriangles ${seed}`, got, want.flat());
  compare(`routed capTriangles ${seed}`, L.capTriangles(pts), want);
}
// a few rings of two and three points, and an empty one
for (const pts of [[], [[0, 0, 0]], [[0, 0, 0], [1, 0, 0]], [[0, 0, 0], [1, 0, 0], [0, 1, 0]]] as Point3[][]) {
  compare(`module capTriangles short ${pts.length}`, wasm.strict(401, [Float64Array.from(flat3(pts))]), L.capTrianglesTs(pts).flat());
}

// loftFaces and loftWires on loft rings
for (let seed = 1; seed <= 300; seed++) {
  const rnd = prng(seed * 104729);
  const count = 2 + Math.floor(rnd() * 16);
  const nrings = 1 + Math.floor(rnd() * 6);
  const kind = seed % KINDS;
  const base = ring(rnd, count, kind);
  const rings: Point3[][] = [];
  for (let r = 0; r < nrings; r++) {
    const k = 1 + r * 0.3;
    rings.push(base.map((p) => [p[0] * k + r, p[1] * k, p[2] + r * 5] as Point3));
  }
  const closedRing = rnd() < 0.6;
  const solid = rnd() < 0.5;
  // half the time the last ring is the first ring itself (the loft closes on its start)
  if (rnd() < 0.3 && nrings > 1) rings[rings.length - 1] = rings[0]!;
  const ends = rings[0] === rings[rings.length - 1];
  const want = L.loftFacesTs(rings, closedRing, solid);
  const got = wasm.strict(402, [nrings, count, Float64Array.from(flatRings(rings)), closedRing, solid, ends]) as number[];
  compare(`module loftFaces ${seed}`, got, want.flat());
  compare(`routed loftFaces ${seed}`, L.loftFaces(rings, closedRing, solid), want);
  const wantW = L.loftWiresTs(rings, closedRing);
  const gotW = wasm.strict(403, [nrings, count, Float64Array.from(flatRings(rings)), closedRing]) as number[];
  compare(`module loftWires ${seed}`, gotW, wantW);
  compare(`routed loftWires ${seed}`, L.loftWires(rings, closedRing), wantW);
}

// Timing on a 100,000-triangle loft: 200 rings of 250 points, closed, with caps, and capTriangles on a 1,000-point star
function timeIt(fn: () => unknown, runs: number): number {
  fn();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) fn();
  return (performance.now() - t0) / runs;
}
{
  const rnd = prng(20261218);
  const base = ring(rnd, 250, 1);
  const rings: Point3[][] = [];
  for (let r = 0; r < 200; r++) rings.push(base.map((p) => [p[0], p[1], p[2] + r] as Point3));
  const faces = L.loftFacesTs(rings, true, true).length;
  const tsFaces = timeIt(() => L.loftFacesTs(rings, true, true), 3);
  const modFaces = timeIt(() => wasm.strict(402, [rings.length, 250, Float64Array.from(flatRings(rings)), true, true, false]), 3);
  const star = ring(rnd, 1000, 1);
  const tsCap = timeIt(() => L.capTrianglesTs(star), 3);
  const modCap = timeIt(() => wasm.strict(401, [Float64Array.from(flat3(star))]), 3);
  console.log(`timing loftFaces ${faces.toLocaleString("en")} triangles: TS ${tsFaces.toFixed(3)} ms, module ${modFaces.toFixed(3)} ms`);
  console.log(`timing capTriangles 1,000-point star: TS ${tsCap.toFixed(3)} ms, module ${modCap.toFixed(3)} ms`);
}

console.log(`loftShapesWasm: ${cases} cases, ${nonEmpty} non-empty`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
