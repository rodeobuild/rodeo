// Checks geom.wasm (rust/src/pack_faces.rs, module 31, op 3101) against the TypeScript body of packFaces.ts
// (remapFacesTs) on seeded made-up indexes: Uint16 and Uint32 indexes of many lengths (none to several thousand corners),
// with vertices sparse and dense and repeated, and corners without an index (0 … count − 1). The routed export runs with
// wasm.strict, so a trap or a hand-off fails here rather than falling back. It then times both bodies on a made-up
// million-corner index (best of three, warm). Run from web/:
//   npx tsx packages/geom/src/packFacesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { remapFaces, remapFacesTs } from "./packFaces.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 3101) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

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

/** A made-up index of `count` corners over `vertices` vertices, Uint16 or Uint32 as THREE keeps them. */
function indexOf(count: number, vertices: number, wide: boolean, rnd: () => number): Uint16Array | Uint32Array {
  const a = wide ? new Uint32Array(count) : new Uint16Array(count);
  for (let k = 0; k < count; k++) a[k] = Math.floor(rnd() * vertices);
  return a;
}

function same(a: { triangles: Uint32Array; ids: Uint32Array }, b: { triangles: Uint32Array; ids: Uint32Array }): boolean {
  if (a.triangles.length !== b.triangles.length || a.ids.length !== b.ids.length) return false;
  for (let i = 0; i < a.triangles.length; i++) if (a.triangles[i] !== b.triangles[i]) return false;
  for (let i = 0; i < a.ids.length; i++) if (a.ids[i] !== b.ids[i]) return false;
  return true;
}

let compared = 0;
let nonEmpty = 0;
let mismatch = 0;
for (let seed = 1; seed <= 1500; seed++) {
  const rnd = prng(seed * 311 + 7);
  const kind = seed % 4;
  const count = kind === 3 ? Math.floor(rnd() * 20) : 1 + Math.floor(rnd() * (rnd() < 0.1 ? 4000 : 120));
  let vertexOf: Uint16Array | Uint32Array | null;
  if (kind === 3) vertexOf = null;
  else vertexOf = indexOf(count + Math.floor(rnd() * 5), 1 + Math.floor(rnd() * (kind === 0 ? 3 : 900)), kind === 2, rnd);
  const ts = remapFacesTs(vertexOf, count);
  const routed = remapFaces(vertexOf, count);
  const direct = wasm.strict(3101, [vertexOf ?? new Uint32Array(0), vertexOf === null ? 0 : 1, count]) as [Uint32Array, Uint32Array];
  const directOut = { triangles: direct[0], ids: direct[1] };
  compared++;
  if (ts.triangles.length > 0) nonEmpty++;
  if (!same(ts, routed) || !same(ts, directOut)) {
    mismatch++;
    if (mismatch <= 5) console.log(`mismatch seed ${seed} count ${count}`);
  }
}
check(mismatch === 0, "routed face remaps equal the TypeScript body");
check(compared >= 1000, "at least 1,000 faces compared");
check(moduleCalls > 0, "the routed export reached the module");
console.log(`compared ${compared} faces (${nonEmpty} with corners), ${mismatch} mismatches, ${moduleCalls} module calls`);

{
  const rnd = prng(5);
  const count = 1000000;
  const index = indexOf(count, 400000, true, rnd);
  const timeOf = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsMs = timeOf(() => remapFacesTs(index, count));
  const wasmMs = timeOf(() => remapFaces(index, count));
  check(same(remapFacesTs(index, count), remapFaces(index, count)), "the million-corner index agrees");
  console.log(`1,000,000 corners over 400,000 vertices, best of three warm: TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms`);
}

console.log(failures === 0 ? "pack faces checks: all passed" : `pack faces checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
