// Checks geom.wasm's Project loops (../rust/src/project.rs, module 13: op 1306 endsMeet, op 1307 connectedParts, op 1308
// ribScan, op 1309 columns, op 1310 prismRange) against projectShapes.ts's TypeScript bodies: the same numbers to the bit,
// on seeded made-up meshes (boxes, spheres, random soups, flat grids with shared corners, one triangle, none, and
// pieces of each), rings, ways and points. The module's own answers are read with wasm.strict, so a module that hands
// over or traps is not hidden by its TypeScript; the routed exports are compared to the TypeScript too. Then times the
// TypeScript against the module for a typical case. Run from web/:
//   npx tsx packages/geom/src/projectShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Vec3 as V3 } from "@rodeo.build/vwx";
import * as P from "./projectShapes.ts";
import { wasm } from "./wasm.ts";

type Tri = [V3, V3, V3];

let failures = 0;
const valid = { ends: 0, parts: 0, scan: 0, columns: 0, range: 0 };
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
const rnd = prng(0x9b07);
const pick = (n: number): number => Math.floor(rnd() * n);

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

const v3 = (s = 1000): V3 => [(rnd() * 2 - 1) * s, (rnd() * 2 - 1) * s, (rnd() * 2 - 1) * s];
const unitRnd = (): V3 => {
  const v: V3 = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
  const n = Math.hypot(...v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};
const flat = (tris: Tri[]): number[] => tris.flat(2);

/** A box, its 12 triangles. */
function box(lo: V3, hi: V3): Tri[] {
  const c = (x: 0 | 1, y: 0 | 1, z: 0 | 1): V3 => [x ? hi[0] : lo[0], y ? hi[1] : lo[1], z ? hi[2] : lo[2]];
  const q = (a: V3, b: V3, cc: V3, d: V3): Tri[] => [[a, b, cc], [a, cc, d]];
  return [
    ...q(c(0, 0, 0), c(1, 0, 0), c(1, 1, 0), c(0, 1, 0)),
    ...q(c(0, 0, 1), c(0, 1, 1), c(1, 1, 1), c(1, 0, 1)),
    ...q(c(0, 0, 0), c(0, 0, 1), c(1, 0, 1), c(1, 0, 0)),
    ...q(c(0, 1, 0), c(1, 1, 0), c(1, 1, 1), c(0, 1, 1)),
    ...q(c(0, 0, 0), c(0, 1, 0), c(0, 1, 1), c(0, 0, 1)),
    ...q(c(1, 0, 0), c(1, 0, 1), c(1, 1, 1), c(1, 1, 0)),
  ];
}

/** A sphere of lat by lon cells. */
function sphere(lat: number, lon: number, r: number, centre: V3): Tri[] {
  const p = (i: number, j: number): V3 => {
    const th = (Math.PI * i) / lat;
    const ph = (2 * Math.PI * j) / lon;
    return [centre[0] + r * Math.sin(th) * Math.cos(ph), centre[1] + r * Math.sin(th) * Math.sin(ph), centre[2] + r * Math.cos(th)];
  };
  const out: Tri[] = [];
  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      out.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
    }
  }
  return out;
}

/** A flat grid of n by n cells in a random plane, corners shared (so it welds). */
function grid(n: number, size: number): Tri[] {
  const o = v3(size);
  const ux = unitRnd();
  const uy = unitRnd();
  const p = (i: number, j: number): V3 => [o[0] + ux[0] * i * size + uy[0] * j * size, o[1] + ux[1] * i * size + uy[1] * j * size, o[2] + ux[2] * i * size + uy[2] * j * size];
  const out: Tri[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
  return out;
}

/** Random triangles, some sharing corners with the ones before. */
function soup(n: number, s = 1000): Tri[] {
  const pts: V3[] = [];
  const out: Tri[] = [];
  for (let i = 0; i < n; i++) {
    const corner = (): V3 => (pts.length && rnd() < 0.4 ? pts[pick(pts.length)]! : (pts.push(v3(s)), pts[pts.length - 1]!));
    out.push([corner(), corner(), corner()]);
  }
  return out;
}

/** A made-up mesh: one of many shapes, drawn by the seed. */
function mesh(kind: number): Tri[] {
  switch (kind % 9) {
    case 0: {
      const r = (): number => rnd() * 300;
      return box([-r(), -r(), -r()], [300 + r(), 300 + r(), 300 + r()]);
    }
    case 1:
      return sphere(3 + pick(6), 4 + pick(8), 50 + rnd() * 400, v3(300));
    case 2:
      return soup(1 + pick(40));
    case 3:
      return grid(1 + pick(4), 20 + rnd() * 100);
    case 4:
      return [];
    case 5:
      return soup(1);
    case 6:
      return [...box([-300, -300, -300], [300, 300, 300]), ...box([1000, 0, 0], [1200, 200, 200])];
    case 7:
      return sphere(4, 6, 300, [0, 0, 0]).filter((_, i) => i % 3 !== 0);
    default:
      return [...sphere(3, 5, 100, v3(400)), ...soup(5 + pick(15), 300)];
  }
}

const flatOf = (tris: Tri[]): number[] => flat(tris);

// endsMeet: ends near and far from the mesh, along random normals and axes
for (let i = 0; i < 1300; i++) {
  const tris = mesh(i);
  const first = rnd() < 0.5 ? v3(1200) : (tris.length ? tris[pick(tris.length)]![0] : v3(100));
  const last = rnd() < 0.5 ? v3(1200) : (tris.length ? tris[pick(tris.length)]![1] : v3(100));
  const normal: V3 = i % 4 === 0 ? [0, 0, 1] : i % 4 === 1 ? [1, 0, 0] : unitRnd();
  const want = P.endsMeetTs(first, last, normal, flatOf(tris));
  const direct = Array.from(wasm.strict(1306, [Float64Array.from(flatOf(tris)), Float64Array.of(...first, ...last, ...normal)]) as ArrayLike<number>);
  check(same(direct, [want[0] ? 1 : 0, want[1] ? 1 : 0]), `endsMeet ${i}: module ${direct} TypeScript ${want}`);
  check(same(P.endsMeet(first, last, normal, flatOf(tris)), want), `endsMeet routed ${i}`);
  valid.ends++;
}

// prismRange: the reach of meshes along random normals from random origins
for (let i = 0; i < 1300; i++) {
  const tris = mesh(i);
  const origin = v3(500);
  const normal = i % 3 === 0 ? [0, 0, 1] as V3 : unitRnd();
  const want = P.prismRangeTs(flatOf(tris), origin, normal);
  const direct = Array.from(wasm.strict(1310, [Float64Array.from(flatOf(tris)), Float64Array.of(...origin, ...normal)]) as ArrayLike<number>);
  check(same(direct, want), `prismRange ${i}: module ${direct} TypeScript ${want}`);
  check(same(P.prismRange(flatOf(tris), origin, normal), want), `prismRange routed ${i}`);
  valid.range++;
}

// connectedParts: the pieces of each mesh, welded, decoded from the module's list of counts, lengths and coordinates
for (let i = 0; i < 1300; i++) {
  const tris = mesh(i);
  const want = P.connectedPartsTs(flatOf(tris));
  const f = Array.from(wasm.strict(1307, [Float64Array.from(flatOf(tris))]) as ArrayLike<number>);
  const parts: number[][] = [];
  let at = 1 + f[0]!;
  for (let k = 0; k < f[0]!; k++) {
    parts.push(f.slice(at, at + f[1 + k]!));
    at += f[1 + k]!;
  }
  check(same(parts, want), `connectedParts ${i}: module ${parts.length} pieces, TypeScript ${want.length}`);
  check(same(P.connectedParts(flatOf(tris)), want), `connectedParts routed ${i}`);
  valid.parts++;
}

// ribScan: the reach and the facing triangles of meshes against rings, ways and bands
for (let i = 0; i < 1300; i++) {
  const tris = mesh(i);
  const ring: V3[] = Array.from({ length: 1 + pick(6) }, () => v3(400));
  const way = i % 2 === 0 ? [0, 0, 1] as V3 : unitRnd();
  const u = unitRnd();
  const v = unitRnd();
  const want = P.ribScanTs(flatOf(tris), ring, u, v, way);
  const f = Array.from(wasm.strict(1308, [Float64Array.from(flatOf(tris)), Float64Array.from(ring.flat()), Float64Array.of(...u, ...v, ...way)]) as ArrayLike<number>);
  check(same(f[0], want.far), `ribScan ${i}: far module ${f[0]} TypeScript ${want.far}`);
  check(same(f[1], want.facing.length), `ribScan ${i}: facing count`);
  check(same(f.slice(2), want.facing.flat(2)), `ribScan ${i}: facing triangles`);
  check(same(P.ribScan(flatOf(tris), ring, u, v, way), want), `ribScan routed ${i}`);
  valid.scan++;
}

// columns: the prisms under facing triangles, union and subtract forms, from random triangles and from a mesh's facing
for (let i = 0; i < 1300; i++) {
  const origin = v3(300);
  const way = unitRnd();
  const far = 1 + rnd() * 2000;
  const subtracting = i % 2 === 1;
  const facing: Tri[] = i % 3 === 0 ? soup(1 + pick(5), 200) : Array.from({ length: 1 + pick(5) }, () => [v3(300), v3(300), v3(300)] as Tri);
  const want = P.columnsTs(facing, origin, way, far, subtracting);
  const direct = Array.from(wasm.strict(1309, [Float64Array.from(flatOf(facing)), Float64Array.of(...origin, ...way, far, subtracting ? 1 : 0)]) as ArrayLike<number>);
  check(same(direct, want.flat()), `columns ${i}: module ${direct.length} numbers, TypeScript ${want.flat().length}`);
  check(same(P.columns(facing, origin, way, far, subtracting), want), `columns routed ${i}`);
  valid.columns++;
}

// Typical case timing: the TypeScript bodies against the module, a sphere of about 1,000 triangles and a box.
{
  const big = sphere(24, 40, 400, [0, 0, 0]);
  const flatBig = flatOf(big);
  const ring: V3[] = [[-500, -500, 0], [500, -500, 0], [500, 500, 0], [-500, 500, 0]];
  const way: V3 = [0, 0, 1];
  const u: V3 = [1, 0, 0];
  const v: V3 = [0, 1, 0];
  const n = 200;
  const best = (fn: () => unknown): number => {
    let b = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) fn();
      b = Math.min(b, performance.now() - t0);
    }
    return (b * 1000) / n;
  };
  console.log(`timing per call on ${big.length.toLocaleString("en")} triangles, best of 3 over ${n} (TypeScript then module):`);
  console.log(`  endsMeet ${best(() => P.endsMeetTs(ring[0]!, ring[2]!, way, flatBig)).toFixed(1)} us / ${best(() => P.endsMeet(ring[0]!, ring[2]!, way, flatBig)).toFixed(1)} us`);
  console.log(`  prismRange ${best(() => P.prismRangeTs(flatBig, [0, 0, 0], way)).toFixed(1)} us / ${best(() => P.prismRange(flatBig, [0, 0, 0], way)).toFixed(1)} us`);
  console.log(`  ribScan ${best(() => P.ribScanTs(flatBig, ring, u, v, way)).toFixed(1)} us / ${best(() => P.ribScan(flatBig, ring, u, v, way)).toFixed(1)} us`);
  const facing = P.ribScanTs(flatBig, ring, u, v, way).facing;
  console.log(`  columns (${facing.length} facing) ${best(() => P.columnsTs(facing, [0, 0, 0], way, 900, false)).toFixed(1)} us / ${best(() => P.columns(facing, [0, 0, 0], way, 900, false)).toFixed(1)} us`);
  check(same(P.ribScan(flatBig, ring, u, v, way), P.ribScanTs(flatBig, ring, u, v, way)), "the timed mesh's ribScan matches");
}

console.log(`valid compared: endsMeet ${valid.ends}, prismRange ${valid.range}, connectedParts ${valid.parts}, ribScan ${valid.scan}, columns ${valid.columns}, failures ${failures}`);
console.log(failures ? `${failures} failed` : "projectShapes module ok");
if (failures) process.exit(1);
