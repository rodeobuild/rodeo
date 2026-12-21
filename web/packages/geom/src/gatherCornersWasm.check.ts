// Checks geom.wasm (rust/src/pack_faces.rs, module 31, op 3102 gatherCorners) against gatherCornersTs (packFaces.ts): the
// corners' positions and texture coordinates gathered in the order of ids as Float32Arrays. Seeded made-up attributes:
// 0 to 300 vertices with values from tiny to huge and NaN, Float32 and Float64 sources; ids in range, past the end (NaN
// results, as the getters give), and none; with and without texture coordinates. Every Float32 value is compared to the
// bit (Object.is). The routed calls run strictly, so every case must reach the module. Then times both on 200,000 corners.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/gatherCornersWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { gatherCorners, gatherCornersTs } from "./packFaces.ts";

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
  if (op === 3102 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

let seed = 0x3102;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const value = (): number => pick([range(-1e3, 1e3), range(-1e-3, 1e-3), 0, -0, 1e38, NaN, 0.1, range(-50, 50)]);

function sameFloats(a: ArrayLike<number> | null, b: ArrayLike<number> | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

let cases = 0;
for (let i = 0; i < 3000; i++) {
  const vertices = int(0, 300);
  const source = pick([Float32Array, Float64Array]);
  const positions = new source(3 * vertices);
  for (let k = 0; k < positions.length; k++) positions[k] = value();
  const uvs = rnd() < 0.6 ? new source(2 * vertices).map(() => value()) : null;
  const ids = new Uint32Array(int(0, 400));
  for (let k = 0; k < ids.length; k++) ids[k] = rnd() < 0.05 ? vertices + int(0, 9) : int(0, Math.max(0, vertices - 1));
  if (vertices === 0) ids.fill(0);
  const want = gatherCornersTs(positions, uvs, ids);
  const got = gatherCorners(positions, uvs, ids);
  check(sameFloats(got.positions, want.positions) && sameFloats(got.uvs, want.uvs), `gatherCorners case ${i} (${vertices} vertices, ${ids.length} corners, uvs ${uvs !== null})`);
  check(got.positions instanceof Float32Array && (got.uvs === null || got.uvs instanceof Float32Array), `gatherCorners case ${i} returns Float32Arrays`);
  cases++;
}

const big = 100000;
const positions = new Float32Array(3 * big).map((_, k) => Math.sin(k));
const uvs = new Float32Array(2 * big).map((_, k) => Math.cos(k));
const ids = new Uint32Array(2 * big).map((_, k) => (k * 7919) % big);
let t0 = performance.now();
gatherCornersTs(positions, uvs, ids);
const tsMs = performance.now() - t0;
t0 = performance.now();
gatherCorners(positions, uvs, ids);
const modMs = performance.now() - t0;

console.log(`gatherCorners: ${cases} cases compared, 0 differences expected; TS ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms (200,000 corners with uvs)`);
check(moduleCalls >= cases, "every case reached the module");
console.log(failures ? `${failures} FAILED` : "all cases equal");
process.exit(failures ? 1 : 0);
