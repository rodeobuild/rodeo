// Checks geom.wasm's panorama unroll (../rust/src/panorama.rs, module 22, op 2201) against the TypeScript body (unrollRowsTs
// in panorama.ts): the same bytes, on seeded made-up cube sides (sizes 1, 2, 3, 5, 8, 17 and 33 px, with flat, 0-to-3 noisy
// and full-range bytes, so the bilinear halves come out as ties), panoramas two to 128 px wide (odd and even heights too),
// headings anywhere in two turns, whole and sliced row ranges (empty, one row, the whole picture), and non-finite headings.
// Each call runs with wasm.strict, which throws unless the module ran, so nothing passes on the TypeScript's own answer.
// Then times the TypeScript against the module on the editor's usual export: six 1024 px sides into a 4096 × 2048 picture,
// in slices of 64 rows (the way exportPanorama runs it), and the whole picture in one call.
// Run from web/:
//   npx tsx packages/geom/src/panoramaWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { unrollRows, unrollRowsTs } from "./panorama.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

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
const rand = prng(20261220 + 2201);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

/** Six sides of `size` px, RGBA: flat, noisy in 0 to 3 (ties), or full range. */
function facesOf(size: number, mode: number): Uint8Array {
  const f = new Uint8Array(6 * size * size * 4);
  for (let i = 0; i < f.length; i++) {
    if (i % 4 === 3) f[i] = 255;
    else if (mode === 0) f[i] = 128;
    else if (mode === 1) f[i] = Math.floor(rand() * 4);
    else f[i] = Math.floor(rand() * 256);
  }
  return f;
}

const SIZES = [1, 2, 3, 5, 8, 17, 33];
const WIDTHS = [2, 4, 6, 10, 14, 32, 128];

for (let n = 0; n < 400; n++) {
  const size = pick(SIZES);
  const faces = facesOf(size, n % 3);
  const width = pick(WIDTHS);
  const height = rand() < 0.5 ? width / 2 : Math.max(1, Math.floor(width / 2) + (rand() < 0.5 ? 1 : 0));
  const heading = rand() < 0.1 ? pick([0, Math.PI / 2, -Math.PI, 2 * Math.PI]) : between(-2 * Math.PI, 2 * Math.PI);
  // a whole picture, one row, or a slice
  const from = rand() < 0.3 ? 0 : Math.floor(rand() * height);
  const to = rand() < 0.2 ? from : Math.min(height, from + 1 + Math.floor(rand() * height));
  const want = unrollRowsTs(faces, size, width, height, heading, from, to);
  const got = wasm.strict(2201, [faces, size, width, height, heading, from, to]) as Uint8Array;
  check(sameBytes(got, want), `unrollRows #${n} size ${size} width ${width} height ${height} rows ${from}..${to} heading ${heading.toFixed(3)} mode ${n % 3}`);
  check(sameBytes(unrollRows(faces, size, width, height, heading, from, to), want), `unrollRows routed #${n}`);
}

// non-finite headings: the TypeScript's NaN answer (zero colour, opaque) is the module's too
for (const bad of [NaN, Infinity, -Infinity]) {
  const faces = facesOf(4, 2);
  const want = unrollRowsTs(faces, 4, 8, 4, bad, 0, 4);
  const got = wasm.strict(2201, [faces, 4, 8, 4, bad, 0, 4]) as Uint8Array;
  check(sameBytes(got, want), `unrollRows with heading ${bad}`);
}

// the editor's export: sides of 1024 px into 4096 × 2048, a slice at a time and whole
function timed(f: () => unknown, runs = 3): number {
  let b = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}
const BIG = facesOf(1024, 2);
const W = 4096;
const H = 2048;
const slices: [number, number][] = [];
for (let row = 0; row < H; row += 64) slices.push([row, Math.min(H, row + 64)]);
const sliceTs = timed(() => {
  for (const [from, to] of slices) unrollRowsTs(BIG, 1024, W, H, 0.7, from, to);
});
const sliceMod = timed(() => {
  for (const [from, to] of slices) unrollRows(BIG, 1024, W, H, 0.7, from, to);
});
console.log(`timed: the export's ${slices.length} slices of 64 rows (4096 × 2048, sides of 1024 px), best of 3: TypeScript ${sliceTs.toFixed(1)} ms, module ${sliceMod.toFixed(1)} ms`);
const wholeTs = timed(() => unrollRowsTs(BIG, 1024, W, H, 0.7, 0, H), 1);
const wholeMod = timed(() => unrollRows(BIG, 1024, W, H, 0.7, 0, H), 1);
console.log(`timed: the whole picture in one call: TypeScript ${wholeTs.toFixed(1)} ms, module ${wholeMod.toFixed(1)} ms`);

console.log(`${cases} cases, ${failures} failures`);
if (failures) process.exit(1);
console.log("all passed");
