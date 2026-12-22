// Checks vwx.wasm's op 120 (rust/src/decimate.rs, simplifyMesh) against decimate.ts's simplifyMeshTs, to the bit: seeded
// made-up meshes of grids, spheres and random soups, with seams (one place, several carried values), creases, open
// borders, degenerate triangles, duplicate vertices, parts of several kinds, and keep values of 0, 1, above 1, negative,
// NaN and fractions. Then the time of both sides on a 200,000-triangle mesh, warm and first call.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/decimateWasm.check.ts </dev/null
// (DECIMATE_ROUNDS, default 1,200; DECIMATE_BIG, the triangles of the timed mesh, default 200,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { simplifyMesh, simplifyMeshTs, wireMesh, type MeshData } from "./decimate.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.DECIMATE_ROUNDS ?? 1200);
const BIG = Number(process.env.DECIMATE_BIG ?? 200000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0, collapsed: 0, errors: 0 };

type Mesh = { points: Float64Array | number[]; carried?: { values: Float64Array | Float32Array | number[]; size: number }; triangles: number[] | Int32Array; parts: Uint8Array | number[] };

/**
 * The module's answer (wasm.strict on the wire form of the mesh, and the routed simplifyMesh) against the TypeScript's.
 * The TypeScript's answer is number arrays; the module's is typed arrays, compared in their own kind.
 */
function compare(mesh: Mesh, keep: number, label: string): void {
  counts.compared++;
  let tsOut: ReturnType<typeof simplifyMeshTs> | undefined;
  let wantErr: string | undefined;
  try {
    tsOut = simplifyMeshTs(mesh as unknown as MeshData, keep);
    if (tsOut.triangles.length < mesh.triangles.length) counts.collapsed++;
    if (tsOut.triangles.length) counts.nonEmpty++;
  } catch (e) {
    wantErr = (e as Error).message;
  }
  // the module, direct: its answer's typed arrays against the TypeScript's arrays in the same kind
  let direct: unknown;
  try {
    direct = wasm.strict(120, [wireMesh(mesh as unknown as MeshData), keep]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    direct = { err: (e as Error).message };
  }
  if (wantErr !== undefined) {
    counts.errors++;
    if (typeof direct === "object" && direct !== null && "err" in direct && (direct as { err: string }).err === wantErr) return;
    failures++;
    if (shown.length < 40) shown.push(`${label}: TypeScript threw ${wantErr}, module gave ${JSON.stringify(direct)?.slice(0, 80)}`);
    return;
  }
  const s = tsOut!;
  const wantTyped = { points: Float64Array.from(s.points), carried: Float64Array.from(s.carried), triangles: Float64Array.from(s.triangles), parts: Float64Array.from(s.parts), given: s.given };
  const d = differ(direct, wantTyped);
  if (d) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: direct ${d}`);
  }
  // the routed function, as the editor calls it: the module's answer as the TypeScript's arrays
  let routed: unknown;
  try {
    routed = simplifyMesh(mesh as unknown as MeshData, keep);
  } catch (e) {
    routed = { err: (e as Error).message };
  }
  const dr = differ(routed, wantTyped);
  if (dr) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: routed ${dr}`);
  }
}

const rnd = rng(0xdec1a7e);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** a grid of nx by ny quads, optionally bumpy (creases) and with holes punched (open borders) */
function gridMesh(nx: number, ny: number, grid: number, bump: number): { p: number[]; t: number[] } {
  const p: number[] = [];
  const t: number[] = [];
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      const z = bump > 0 ? (rnd() < 0.5 ? bump * Math.floor(rnd() * 3) : 0) : 0;
      p.push(i * grid, j * grid, z);
    }
  const w = nx + 1;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * w + i;
      if (rnd() < 0.05) continue; // a hole: an open border
      t.push(a, a + 1, a + w + 1, a, a + w + 1, a + w);
    }
  return { p, t };
}

/** a UV sphere of `rings` by `seg` with its poles and seam duplicated */
function sphereMesh(rings: number, seg: number, radius: number): { p: number[]; t: number[] } {
  const p: number[] = [0, 0, radius];
  for (let r = 1; r < rings; r++) {
    const phi = (Math.PI * r) / rings;
    for (let s = 0; s <= seg; s++) {
      const th = (2 * Math.PI * s) / seg;
      p.push(radius * Math.sin(phi) * Math.cos(th), radius * Math.sin(phi) * Math.sin(th), radius * Math.cos(phi));
    }
  }
  p.push(0, 0, -radius);
  const south = (p.length - 3) / 3;
  const row = seg + 1;
  const t: number[] = [];
  for (let s = 0; s < seg; s++) t.push(0, 1 + s, 1 + s + 1);
  for (let r = 0; r < rings - 2; r++) {
    const a = 1 + r * row;
    const b = a + row;
    for (let s = 0; s < seg; s++) t.push(a + s, b + s, b + s + 1, a + s, b + s + 1, a + s + 1);
  }
  const last = 1 + (rings - 2) * row;
  for (let s = 0; s < seg; s++) t.push(last + s, south, last + s + 1);
  return { p, t };
}

/** a soup of random triangles, some sharing corners, some degenerate */
function soupMesh(n: number): { p: number[]; t: number[] } {
  const p: number[] = [];
  const t: number[] = [];
  const verts = Math.max(3, Math.floor(n * 0.7));
  for (let v = 0; v < verts; v++) p.push(Math.floor(rnd() * 12) * 0.5, Math.floor(rnd() * 12) * 0.5, rnd() < 0.7 ? 0 : Math.floor(rnd() * 3));
  for (let i = 0; i < n; i++) {
    const a = int(0, verts - 1);
    const b = rnd() < 0.05 ? a : int(0, verts - 1);
    const c = rnd() < 0.05 ? b : int(0, verts - 1);
    t.push(a, b, c);
  }
  return { p, t };
}

/** a mesh of one of the kinds, with duplicate places, seams, degenerate triangles, parts and carried values */
function randomMesh(big: boolean): Mesh {
  const kind = pick(["grid", "sphere", "soup", "grid", "sphere"]);
  let base: { p: number[]; t: number[] };
  if (kind === "grid") base = gridMesh(big ? 316 : int(1, 9), big ? 316 : int(1, 9), pick([1, 0.5, 10, 0.25]), pick([0, 0.4, 3]));
  else if (kind === "sphere") base = sphereMesh(big ? 224 : int(3, 9), big ? 448 : int(3, 9), pick([1, 50, 1000]));
  else base = soupMesh(big ? 200000 : int(0, 40));
  const p = base.p.slice();
  const t = base.t.slice();
  // duplicate vertices: some places get a second vertex (a seam when the carried values differ)
  const nv = p.length / 3;
  const dupRate = pick([0, 0.02, 0.2]);
  if (dupRate > 0 && nv) {
    for (let v = 0; v < nv; v++) {
      if (rnd() < dupRate) {
        p.push(p[3 * v], p[3 * v + 1], p[3 * v + 2]);
        for (let i = 0; i < t.length; i++) if (t[i] === v && rnd() < 0.5) t[i] = p.length / 3 - 1;
      }
    }
  }
  // degenerate triangles: a repeated corner, a collinear one, and one of zero area
  if (rnd() < 0.3 && p.length) {
    const a = int(0, p.length / 3 - 1);
    t.push(a, a, int(0, p.length / 3 - 1));
    t.push(0, 0, 0);
  }
  // open borders from dropped triangles
  if (rnd() < 0.3) for (let i = t.length - 3; i >= 0; i -= 3) if (rnd() < 0.1) t.splice(i, 3);
  const nt = t.length / 3;
  const carry = rnd() < 0.5 ? undefined : { size: pick([1, 2, 3]), set: [0, 0.5, 1, -2, 1e-7] };
  const mesh: Mesh = { points: rnd() < 0.5 ? Float64Array.from(p) : Float32Array.from(p) as unknown as Float64Array, triangles: rnd() < 0.5 ? t : Int32Array.from(t), parts: rnd() < 0.5 ? new Uint8Array(nt) : new Array<number>(nt).fill(0) };
  for (let i = 0; i < nt; i++) mesh.parts[i] = int(0, pick([0, 1, 3]));
  if (carry) {
    const values: number[] = [];
    // each vertex's values drawn from a few sets, so places with several sets are seams
    for (let v = 0; v < p.length / 3; v++) for (let k = 0; k < carry.size; k++) values.push(rnd() < 0.8 ? carry.set[int(0, 1)]! : pick(carry.set));
    mesh.carried = { values: rnd() < 0.5 ? Float64Array.from(values) : Float32Array.from(values), size: carry.size };
  }
  return mesh;
}

// seeded made-up meshes at every keep value
const KEEPS = [0, 1, 2, 1.5, -1, NaN, 0.5, 0.999, 0.01, 0.3, 0.9, 1e-9, Infinity];
for (let round = 0; round < ROUNDS; round++) {
  const mesh = randomMesh(false);
  const keep = rnd() < 0.7 ? pick(KEEPS) : rnd();
  compare(mesh, keep, `mesh ${round} keep ${keep}`);
}
// bigger meshes, at the keeps the editor asks
for (let round = 0; round < 3; round++) {
  const mesh = randomMesh(true);
  compare(mesh, pick([0.5, 0.25, 0]), `big mesh ${round}`);
}
// the fixed cases the check names: nothing, one triangle, a closed box, a box with seams
const box: Mesh = { points: Float64Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]), triangles: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 1, 2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3], parts: new Uint8Array(12) };
for (const keep of [0, 1, 0.5, 2]) compare(box, keep, `box keep ${keep}`);
compare({ points: [], triangles: [], parts: [] }, 0.5, "empty mesh");
compare({ points: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [0, 1, 2], parts: [0] }, 0, "one triangle, target 0");
compare({ points: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [0, 1, 2], parts: [0] }, 1, "one triangle, target all");

console.log(`decimate: ${counts.compared} comparisons, ${counts.nonEmpty} with triangles out, ${counts.collapsed} with fewer triangles, ${counts.errors} TypeScript throws, ${counts.handedOver} handed over`);
for (const s of shown) console.log(`  ${s}`);

// the times: a big mesh of a grid of BIG triangles, the first call of each side, then the best of three warm
const side = Math.round(Math.sqrt(BIG / 2));
const bigGrid = gridMesh(side, side, 1, 0.3);
const timed: Mesh = { points: Float64Array.from(bigGrid.p), triangles: bigGrid.t, parts: new Uint8Array(bigGrid.t.length / 3) };
const timeOf = (f: () => unknown): number => {
  const a = performance.now();
  f();
  return performance.now() - a;
};
const tsFirst = timeOf(() => simplifyMeshTs(timed as unknown as MeshData, 0.5));
const tsWarm = Math.min(...[0, 1, 2].map(() => timeOf(() => simplifyMeshTs(timed as unknown as MeshData, 0.5))));
const modFirst = timeOf(() => simplifyMesh(timed as unknown as MeshData, 0.5));
const modWarm = Math.min(...[0, 1, 2].map(() => timeOf(() => simplifyMesh(timed as unknown as MeshData, 0.5))));
console.log(`timed mesh ${bigGrid.t.length / 3} triangles, keep 0.5: TypeScript first ${tsFirst.toFixed(1)} ms, warm ${tsWarm.toFixed(1)} ms; module first ${modFirst.toFixed(1)} ms, warm ${modWarm.toFixed(1)} ms`);

console.log(failures ? `FAILED: ${failures} differences` : "decimate check passed");
if (failures) process.exitCode = 1;
