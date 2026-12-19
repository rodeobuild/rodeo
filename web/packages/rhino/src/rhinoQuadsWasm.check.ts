// rhino.wasm's op 67 (quadPairs, rust/src/quads.rs) against quadPairsTs on made-up meshes: grids of triangles with
// jittered points, extra triangles, welded and unwelded vertices, flat and bent normals, zero normals, and empty meshes.
// Run: npx tsx packages/rhino/src/rhinoQuadsWasm.check.ts

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { quadPairs, quadPairsTs } from "./rhinoQuads.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

// the constants quadPairs passes (the same values as rhinoQuads.ts's QUAD_FLAT and QUAD_TURN)
const QUAD_FLAT = Math.cos(Math.PI / 90);
const QUAD_TURN = Math.sin(Math.PI / 180);

/** mulberry32: a seeded generator, so a failure can be run again. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)];
}

interface Mesh {
  vertexOf: Int32Array;
  normals: number[];
  xyz: number[];
  tris: number[];
}

/** A made-up piece's mesh: a grid of cells, each two triangles sharing a diagonal, with noise. */
function genMesh(r: () => number): Mesh {
  if (r() < 0.04) return { vertexOf: new Int32Array(0), normals: [], xyz: [], tris: [] };
  const w = 1 + Math.floor(r() * 7);
  const h = 1 + Math.floor(r() * 7);
  const sx = pick(r, [1, 10, 300, 0.001, 25.4]);
  const jitter = pick(r, [0, 0, 0.0001, 0.01, 0.5, 2]);
  const xyz: number[] = [];
  for (let j = 0; j <= h; j++) {
    for (let i = 0; i <= w; i++) {
      const z = r() < 0.6 ? 0 : (r() - 0.5) * jitter;
      xyz.push(i * sx + (r() - 0.5) * jitter * 0.1, j * sx + (r() - 0.5) * jitter * 0.1, z);
    }
  }
  const np = (w + 1) * (h + 1);
  const at = (i: number, j: number): number => j * (w + 1) + i;
  const tris: number[] = [];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const c = at(i + 1, j + 1);
      const d = at(i, j + 1);
      if (r() < 0.5) tris.push(a, b, c, a, c, d);
      else tris.push(a, b, d, b, c, d);
    }
  }
  // extra triangles of any three points, now and then, and a corner or two sent to a point elsewhere
  if (r() < 0.25) for (let k = 0; k < 1 + Math.floor(r() * 3); k++) tris.push(Math.floor(r() * np), Math.floor(r() * np), Math.floor(r() * np));
  if (r() < 0.2 && tris.length) tris[Math.floor(r() * tris.length)] = Math.floor(r() * np);
  const nt = tris.length / 3;
  const welded = r() < 0.8;
  const vertexOf = new Int32Array(tris.length);
  for (let slot = 0; slot < tris.length; slot++) {
    vertexOf[slot] = welded ? (r() < 0.05 ? Math.floor(r() * np) : tris[slot]) : slot;
  }
  // each triangle's normal: its cross product, flipped now and then, zeroed now and then, or bent off flat
  const normals: number[] = [];
  for (let f = 0; f < nt; f++) {
    const [p, q, s] = [tris[3 * f], tris[3 * f + 1], tris[3 * f + 2]].map((c) => [xyz[3 * c], xyz[3 * c + 1], xyz[3 * c + 2]]);
    const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const e2 = [s[0] - p[0], s[1] - p[1], s[2] - p[2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (r() < 0.1) n = [0, 0, 0];
    if (r() < 0.15) n = n.map((x) => -x);
    if (r() < 0.2) n = n.map((x) => x + (r() - 0.5) * 0.2 * (Math.hypot(...n) || 1));
    normals.push(n[0], n[1], n[2]);
  }
  return { vertexOf, normals, xyz, tris };
}

type Outcome = { value: unknown } | { error: string } | { trap: string } | { handed: true };

function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: true };
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let failures = 0;
let valid = 0;
let handed = 0;
let withQuads = 0;
let withSingle = 0;
let firstMismatch = "";
const COUNT = 1500;
const r = rng(20261219);
for (let i = 0; i < COUNT; i++) {
  const m = genMesh(r);
  const args = [m.vertexOf, m.normals, m.xyz, m.tris, QUAD_FLAT, QUAD_TURN];
  const mod = run(() => wasm.strict(67, args));
  if ("handed" in mod) {
    handed++;
    continue;
  }
  const expect = run(() => quadPairsTs(m.vertexOf, m.normals, m.xyz, m.tris));
  let d = "";
  if ("trap" in mod) d = `module trapped: ${mod.trap}`;
  else if ("error" in mod) d = `module failed: ${mod.error}`;
  else if (!("value" in expect)) d = "TypeScript threw or trapped";
  else d = differ(mod.value, expect.value);
  // the routed wrapper, which may fall back to TypeScript, must agree too
  const routed = run(() => quadPairs(m.vertexOf, m.normals, m.xyz, m.tris));
  if (!d && "value" in routed && "value" in expect) d = differ(routed.value, expect.value);
  if (d) {
    failures++;
    if (!firstMismatch) firstMismatch = `case ${i}: ${d}`;
    continue;
  }
  valid++;
  if ("value" in expect) {
    const ans = expect.value as { quads: number[][]; single: number[] };
    if (ans.quads.length) withQuads++;
    if (ans.single.length) withSingle++;
  }
}
console.log(`quadPairs: ${valid} valid meshes compared (${withQuads} with quads, ${withSingle} with single triangles), ${handed} handed over, ${failures} differ`);
if (firstMismatch) console.log(`first mismatch: ${firstMismatch}`);

// timing: one typical piece, a 40 by 40 grid of cells (3,200 triangles), best of three after a warm-up
{
  const w = 40;
  const xyz: number[] = [];
  for (let j = 0; j <= w; j++) for (let i = 0; i <= w; i++) xyz.push(i * 10, j * 10, ((i * 7 + j * 3) % 5) * 0.01);
  const tris: number[] = [];
  const at = (i: number, j: number): number => j * (w + 1) + i;
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) tris.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  const nt = tris.length / 3;
  const normals: number[] = [];
  for (let f = 0; f < nt; f++) normals.push(0, 0, 1);
  const vertexOf = new Int32Array(tris);
  const args = [vertexOf, normals, xyz, tris, QUAD_FLAT, QUAD_TURN];
  const best = (f: () => unknown): number => {
    f();
    let b = Infinity;
    for (let k = 0; k < 3; k++) {
      const t = performance.now();
      f();
      b = Math.min(b, performance.now() - t);
    }
    return b;
  };
  console.log(`timing: a 40 by 40 grid (${nt} triangles), best of three after a warm-up`);
  console.log(`  quadPairs TypeScript: ${best(() => quadPairsTs(vertexOf, normals, xyz, tris)).toFixed(2)} ms`);
  console.log(`  quadPairs module: ${best(() => wasm.strict(67, args)).toFixed(2)} ms`);
}

console.log(failures ? `FAILED: ${failures}` : "ok: the module's quadPairs agrees with quadPairsTs");
if (failures) process.exit(1);
