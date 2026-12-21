// Checks usd.wasm's layerBoxes (rust/src/layer_boxes.rs, operation 8) against layerBoxesTs and against the editor's
// layerStats fold as it was (a Map of layer to triangles and box, filled mesh by mesh): the same seven numbers per layer,
// to the bit, for made-up scenes (no layers, one layer, many layers, layers with no meshes, extents with NaN, infinities,
// -0, and boxes that never grow). The module is called directly, so a hand-off is a failure. Then 200,000 meshes over
// 50 layers are timed both ways, warm, best of three. Run from web/:
//   node --expose-gc --import tsx packages/usd/src/layerBoxesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { layerBoxes, layerBoxesTs } from "./sceneMaths.ts";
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

const edge = [0, -0, NaN, Infinity, -Infinity, 5, -5, 1e300];

/** The editor's layerStats fold as it was: a Map from layer id, the layers in first-seen order, to seven numbers. */
function reference(ids: string[], extents: Float64Array, tris: number[]): Float64Array {
  const out = new Map<string, { t: number; min: number[]; max: number[] }>();
  ids.forEach((id, i) => {
    let s = out.get(id);
    if (!s) {
      s = { t: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
      out.set(id, s);
    }
    s.t += tris[i]!;
    for (let k = 0; k < 3; k++) {
      if (extents[i * 6 + k]! < s.min[k]!) s.min[k] = extents[i * 6 + k]!;
      if (extents[i * 6 + 3 + k]! > s.max[k]!) s.max[k] = extents[i * 6 + 3 + k]!;
    }
  });
  const flat = new Float64Array(out.size * 7);
  [...out.values()].forEach((s, k) => flat.set([s.t, ...s.min, ...s.max], 7 * k));
  return flat;
}

function diffs(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Math.max(a.length, b.length);
  let n = 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) n++;
  return n;
}

let cases = 0;
let numbers = 0;
let differences = 0;
for (let seed = 1; seed <= 400; seed++) {
  const rand = rng(seed);
  const meshes = seed % 9 === 0 ? 0 : Math.floor(rand() * 40);
  const layerCount = 1 + Math.floor(rand() * 6);
  const ids: string[] = [];
  const extents = new Float64Array(meshes * 6);
  const tris: number[] = [];
  for (let i = 0; i < meshes; i++) {
    ids.push(`L${Math.floor(rand() * layerCount)}`);
    tris.push(Math.floor(rand() * 50));
    for (let k = 0; k < 6; k++) {
      extents[i * 6 + k] = rand() < 0.1 ? edge[Math.floor(rand() * edge.length)]! : (rand() - 0.5) * 100;
    }
  }
  // layers numbered in first-seen order, as layerStats does; layers that appear are all there is
  const numberOf = new Map<string, number>();
  const layerOf = Float64Array.from(ids, (id) => {
    if (!numberOf.has(id)) numberOf.set(id, numberOf.size);
    return numberOf.get(id)!;
  });
  const trisF = Float64Array.from(tris);
  // a layer count with an unused layer too (layers beyond those met keep the empty box)
  const layers = numberOf.size + (seed % 4 === 0 ? 1 : 0);
  const ref = reference(ids, extents, tris);
  const padded = new Float64Array(layers * 7);
  for (let k = 0; k < layers; k++) {
    if (k < numberOf.size) padded.set(ref.subarray(7 * k, 7 * k + 7), 7 * k);
    else padded.set([0, Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], 7 * k);
  }
  const ts = layerBoxesTs(extents, layerOf, trisF, layers);
  const raw = wasm.call(8, [extents, layerOf, trisF, layers]);
  cases++;
  numbers += padded.length;
  if (raw === NO_WASM) {
    check(false, `case ${seed}: module handed back`);
    continue;
  }
  const d = diffs(raw as Float64Array, padded) + diffs(ts, padded);
  differences += d;
  if (d > 0) check(false, `case ${seed}: ${d} differences from the layerStats fold`);
  const routed = layerBoxes(extents, layerOf, trisF, layers);
  differences += diffs(routed, padded);
}
check(differences === 0, `${cases} scenes, ${numbers} numbers compared with the layerStats fold, ${differences} differences`);

function time(f: () => unknown): number {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
const M = 200_000;
const L = 50;
const bigExt = new Float64Array(M * 6);
const bigLayer = new Float64Array(M);
const bigTris = new Float64Array(M);
const rnd = rng(77);
for (let i = 0; i < M; i++) {
  bigLayer[i] = Math.floor(rnd() * L);
  bigTris[i] = Math.floor(rnd() * 50);
  for (let k = 0; k < 6; k++) bigExt[i * 6 + k] = (rnd() - 0.5) * 1000;
}
const tsMs = time(() => layerBoxesTs(bigExt, bigLayer, bigTris, L));
const modMs = time(() => layerBoxes(bigExt, bigLayer, bigTris, L));
console.log(`time 200,000 meshes over 50 layers: TypeScript ${tsMs.toFixed(1)} ms, module (routed) ${modMs.toFixed(1)} ms (warm, best of 3)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all ok");
