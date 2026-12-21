// Checks usd.wasm's scene maths (rust/src/scene_maths.rs: operation 5, meshExtents, and 6, sceneGroup) against their TypeScript
// bodies (sceneMaths.ts, the USDZ export's layerStats and fillGroup): the same values to the bit, for made-up parts (seeded:
// triangles of every shape, degenerate and NaN triangles, recessed and flat parts, empty parts, parts whose length is not a
// multiple of nine, groups of one to several parts, with and without texture coordinates). Then a big group of a million
// triangles is timed both ways, warm, best of three. Run from web/:
//   node --expose-gc --import tsx packages/usd/src/sceneMathsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { meshExtents, meshExtentsTs, sceneGroup, sceneGroupTs, unionOf, unionOfTs, type Box, type ScenePart, type Vec3 } from "./sceneMaths.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../usd.wasm", import.meta.url))));
check(wasm.inUse(), "usd.wasm starts");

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

function coord(r: () => number): number {
  const x = r();
  if (x < 0.85) return Math.round((r() - 0.5) * 4000 * 64) / 64;
  if (x < 0.9) return Number.NaN;
  if (x < 0.95) return Number.POSITIVE_INFINITY;
  return -0;
}

/** Made-up triangles: `count` of them, a few degenerate (repeated corners, collinear), with the odd float left over. */
function triangles(r: () => number, count: number, extra: number): Float32Array {
  const out = new Float32Array(count * 9 + extra);
  for (let i = 0; i < out.length; i++) out[i] = coord(r);
  for (let t = 0; t < count; t++) {
    if (r() < 0.08) {
      // two corners the same: no area
      for (let k = 0; k < 3; k++) out[t * 9 + 3 + k] = out[t * 9 + k];
    }
    if (r() < 0.05) {
      // collinear corners
      for (let k = 0; k < 3; k++) out[t * 9 + 6 + k] = out[t * 9 + 3 + k] * 2 - out[t * 9 + k];
    }
  }
  return out;
}

/** The module's own answer (operation 5) for the parts: NO_WASM when it hands them back. */
function extentsModule(parts: readonly Float32Array[]): unknown {
  let total = 0;
  for (const p of parts) total += p.length;
  const tris = new Float32Array(total);
  const counts = new Uint32Array(parts.length);
  let at = 0;
  parts.forEach((p, i) => {
    tris.set(p, at);
    counts[i] = p.length;
    at += p.length;
  });
  return wasm.call(5, [tris, counts]);
}

/** The module's own answer (operation 6) for a group: NO_WASM when it hands it back. */
function groupModule(parts: readonly ScenePart[], offset: Vec3, k: number, uvSize: number | null): unknown {
  let total = 0;
  for (const p of parts) total += p.triangles.length;
  const tris = new Float32Array(total);
  const counts = new Uint32Array(parts.length);
  const recessed = new Uint32Array(parts.length);
  let at = 0;
  parts.forEach((p, i) => {
    tris.set(p.triangles, at);
    counts[i] = p.triangles.length;
    recessed[i] = p.recessed ? 1 : 0;
    at += p.triangles.length;
  });
  return wasm.call(6, [tris, counts, recessed, [offset[0], offset[1], offset[2]], k, uvSize ?? 0]);
}

/** Compare a value the module gives with the TypeScript's: a handed-back answer is counted, not compared. */
let compared = 0;
let handed = 0;
let firstDiff = "";
function compare(where: string, a: unknown, b: unknown): void {
  if (b === NO_WASM) {
    handed++;
    return;
  }
  compared++;
  const d = differ(a, b);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${where}`;
}

const rounds = Number(process.env.SCENE_ROUNDS ?? 300);
for (let seed = 1; seed <= rounds; seed++) {
  const r = rng(seed);
  const nParts = 1 + Math.floor(r() * 4);
  const parts: Float32Array[] = [];
  for (let p = 0; p < nParts; p++) {
    const kind = r();
    if (kind < 0.1) parts.push(new Float32Array(0));
    else if (kind < 0.2) parts.push(triangles(r, 0, 1 + Math.floor(r() * 8)));
    else parts.push(triangles(r, 1 + Math.floor(r() * 12), r() < 0.2 ? Math.floor(r() * 9) : 0));
  }
  // layerStats: the extents of each part's triangles
  const extTs = meshExtentsTs(parts);
  compare(`meshExtents ${seed}`, extTs, extentsModule(parts));

  // fillGroup: the parts' positions, normals and texture coordinates, with an offset, a scale and a picture size or none
  const scene: ScenePart[] = parts.map((p) => ({ triangles: p, recessed: r() < 0.4 }));
  const offset: Vec3 = [Math.round((r() - 0.5) * 2000), Math.round((r() - 0.5) * 2000), -Math.round(r() * 500)];
  const k = pick(r, [0.001, 0.001 / 50, 1]);
  const uvSize = r() < 0.5 ? null : pick(r, [1000, 250.5, 1]);
  compare(`sceneGroup ${seed}`, sceneGroupTs(scene, offset, k, uvSize), groupModule(scene, offset, k, uvSize));
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)];
}
check(compared > 0 && firstDiff === "", `${rounds} made-up scenes through the module (${handed} handed back): the same values to the bit`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);

// timing: a million triangles in one group, the picture's coordinates on, against the TypeScript
const big = triangles(rng(7), 1_000_000, 0);
const bigScene: ScenePart[] = [{ triangles: big, recessed: false }, { triangles: big.subarray(0, 9 * 300_000), recessed: true }];
const a = sceneGroupTs(bigScene, [10, 20, 30], 0.001, 1000);
const b = groupModule(bigScene, [10, 20, 30], 0.001, 1000);
check(b !== NO_WASM && !differ(a, b), `1,300,000 triangles in two parts: the same positions, normals and texture coordinates`);
let tsBest = Infinity;
let wasmBest = Infinity;
let extBest = Infinity;
let extWasmBest = Infinity;
for (let rep = 0; rep < 3; rep++) {
  let t0 = performance.now();
  sceneGroupTs(bigScene, [10, 20, 30], 0.001, 1000);
  tsBest = Math.min(tsBest, performance.now() - t0);
  t0 = performance.now();
  sceneGroup(bigScene, [10, 20, 30], 0.001, 1000);
  wasmBest = Math.min(wasmBest, performance.now() - t0);
  t0 = performance.now();
  meshExtentsTs(bigScene.map((p) => p.triangles));
  extBest = Math.min(extBest, performance.now() - t0);
  t0 = performance.now();
  meshExtents(bigScene.map((p) => p.triangles));
  extWasmBest = Math.min(extWasmBest, performance.now() - t0);
}
console.log(`     sceneGroup: TypeScript ${tsBest.toFixed(1)} ms, module ${wasmBest.toFixed(1)} ms (warm, best of 3)`);
console.log(`     meshExtents: TypeScript ${extBest.toFixed(1)} ms, module ${extWasmBest.toFixed(1)} ms (warm, best of 3)`);

// unionOf (operation 7): the box round made-up boxes, NaN and infinite and -0 corners, one box, none
{
  const r = rng(41);
  const edge = [0, -0, 1, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  const pickOf = (): number => (r() < 0.2 ? edge[Math.floor(r() * edge.length)] : Math.round((r() * 2000 - 1000)) / 8);
  let boxesCompared = 0;
  for (let round = 0; round < 500; round++) {
    const n = Math.floor(r() * 7);
    const boxes: Box[] = Array.from({ length: n }, () => ({ min: [pickOf(), pickOf(), pickOf()], max: [pickOf(), pickOf(), pickOf()] }));
    const a = unionOfTs(boxes);
    const flat = new Float64Array(6 * n);
    boxes.forEach((b, i) => {
      flat.set(b.min, 6 * i);
      flat.set(b.max, 6 * i + 3);
    });
    const got = wasm.call(7, flat);
    if (got === NO_WASM) continue;
    boxesCompared++;
    compare(`unionOf ${round}`, a, got === null ? null : { min: [...(got as Float64Array).slice(0, 3)], max: [...(got as Float64Array).slice(3, 6)] });
    const routed = unionOf(boxes);
    compare(`routed unionOf ${round}`, a, routed);
  }
  check(boxesCompared > 0, `unionOf: ${boxesCompared} made-up box lists through the module, 0 differences`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
