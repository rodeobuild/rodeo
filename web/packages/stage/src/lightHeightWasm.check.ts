// Checks stage.wasm (the Rust in ../rust, module 5: light_height.rs, op 501) against lightHeight.ts's layerTopTs: the same
// answer to the bit, on seeded made-up meshes on three layers: none, one, many; triangle lists of 0 to 3000 numbers, some
// not a whole number of triangles, with negative, zero, tiny and NaN heights. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/lightHeightWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Mesh3D } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { layerTop, layerTopTs } from "./lightHeight.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const HANDED: symbol = Symbol("handed");
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

const r = prng(501);
const LAYERS = ["a", "b", "c"];

type Mesh = Pick<Mesh3D, "layerId" | "triangles">;

function meshGen(): Mesh[] {
  const n = Math.floor(r() * 7);
  return Array.from({ length: n }, () => {
    const len = Math.floor(r() * 3000);
    const tri = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const x = r();
      tri[i] = x < 0.002 ? Number.NaN : (r() - 0.3) * 20000;
    }
    return { layerId: LAYERS[Math.floor(r() * LAYERS.length)]!, triangles: tri };
  });
}

for (let i = 0; i < 1500; i++) {
  const meshes = meshGen();
  const layer = LAYERS[Math.floor(r() * LAYERS.length)]!;
  cases++;
  const raw = strictOr(501, [meshes.filter((m) => m.layerId === layer).map((m) => m.triangles)]);
  if (raw === HANDED) handed++;
  const want = layerTopTs(meshes, layer);
  const got = layerTop(meshes, layer);
  if (want !== null) nonEmpty++;
  check(Object.is(got, want), `layerTop ${i}: module ${String(got)}, TypeScript ${String(want)}`);
}
check(handed === 0, `no case handed to the TypeScript (${handed})`);

// timing: one layer of a large model, best of three runs
const big: Mesh[] = [{ layerId: "a", triangles: Float32Array.from({ length: 3 * 300000 }, (_, i) => Math.sin(i) * 4000) }];
function perCall(f: () => unknown, iterations: number): number {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) f();
    best = Math.min(best, (performance.now() - t0) / iterations);
  }
  return best;
}
const tsMs = perCall(() => layerTopTs(big, "a"), 50);
const modMs = perCall(() => layerTop(big, "a"), 50);
console.log(`time layerTop, 300,000 triangles: TypeScript ${tsMs.toFixed(4)} ms, module ${modMs.toFixed(4)} ms`);

console.log(`layer top: ${cases} cases, ${nonEmpty} with a top, ${handed} handed, ${failures} failures`);
if (failures > 0) process.exitCode = 1;
