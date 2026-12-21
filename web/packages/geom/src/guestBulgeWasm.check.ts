// Checks geom.wasm (rust/src/guest_bulge.rs, module 64, op 6401 bulgedVertices) against the TypeScript body bulgedVerticesTs of
// guestBulge.ts, on seeded made-up polylines: open and closed, one to a few dozen vertices, bulges of zero, tiny, negative,
// large and the sign of a half turn, repeated and coincident vertices (edges too short to bulge), and bulge lists shorter
// than the points. Every point and kind must match to the bit (Object.is). Finite cases run the routed export with the
// module strict; non-finite input is handed to the TypeScript and must agree. It then times the TypeScript against the
// module (one polyline of 2,000 vertices, best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/guestBulgeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { bulgedVertices, bulgedVerticesTs, type V3 } from "./guestBulge.ts";

let failures = 0;
let checks = 0;
let differences = 0;
function check(ok: boolean, what: string): void {
  checks++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// The routed call is the fast lane (wasm.fastInto, op 6401): strict while checking, so a module that fails is seen here.
const fastWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array) => number };
const realFastInto = wasm.fastInto.bind(wasm);
let moduleCalls = 0;
let handOffs = 0;
let strictOn = true;
fastWasm.fastInto = (op: number, input: unknown, out: Float64Array): number => {
  if (op === 6401) {
    moduleCalls++;
    if (strictOn) return realFastInto(op, input as Float64Array, out, true);
    const r = realFastInto(op, input as Float64Array, out);
    if (r < 0) handOffs++;
    return r;
  }
  return realFastInto(op, input as Float64Array, out);
};
// the routed call in place (bulgedVertices writes the input into the lane's buffer when the module has one): the same count
const runWasm = wasm as unknown as { fastRunIn: (op: number, n: number, strict?: boolean) => number };
const realFastRunIn = runWasm.fastRunIn.bind(wasm);
runWasm.fastRunIn = (op: number, n: number, strict?: boolean): number => {
  if (op === 6401) {
    moduleCalls++;
    if (strictOn) return realFastRunIn(op, n, true);
    const r = realFastRunIn(op, n);
    if (r < 0) handOffs++;
    return r;
  }
  return realFastRunIn(op, n, strict);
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

const rng = prng(20261224);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T;

function coord(scale: number): number {
  const k = rng();
  if (k < 0.08) return pick([0, -0, 1, -1, 0.5, 10]);
  if (k < 0.12) return between(-1, 1) * 1e12;
  if (k < 0.16) return between(-1, 1) * 1e-12;
  return between(-1, 1) * scale;
}

function bulge(): number {
  const k = rng();
  if (k < 0.3) return 0;
  if (k < 0.4) return between(-1, 1) * 1e-12;
  if (k < 0.5) return pick([1, -1, 0.414, 2.5, -10]);
  return between(-3, 3);
}

function same(a: readonly { x: number; y: number }[], b: readonly { x: number; y: number }[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i]?.x, b[i]?.x) || !Object.is(a[i]?.y, b[i]?.y)) return false;
  }
  return true;
}

/** Compares the routed export against its TypeScript body on one case; counts differences. */
function compare(name: string, pts: readonly V3[], bulges: readonly number[], closed: boolean): void {
  const r = bulgedVertices(pts, bulges, closed);
  const t = bulgedVerticesTs(pts, bulges, closed);
  const ok = same(r.points, t.points) && r.vertices.length === t.vertices.length && r.vertices.every((k, i) => k === t.vertices[i]);
  if (!ok) {
    differences++;
    console.log(`DIFF ${name}`);
  }
  check(ok, name);
}

const CASES = 4000;
for (let c = 0; c < CASES; c++) {
  const scale = pick([1, 10, 1000, 1e6]);
  const n = Math.floor(rng() * 40);
  const pts: V3[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0 && rng() < 0.1) pts.push([...(pts[i - 1] as V3)] as unknown as V3);
    else pts.push([coord(scale), coord(scale), coord(scale)]);
  }
  const short = rng() < 0.1;
  const bulges: number[] = [];
  for (let i = 0; i < (short ? Math.floor(n / 2) : n); i++) bulges.push(bulge());
  compare(`polyline ${c}`, pts, bulges, rng() < 0.4);
}

// Fixed cases: the test in guestDoc.check.ts, a closed square with a bulge on every edge, and an empty polyline.
compare("bulge of 1 on a semicircle", [[0, 0, 0], [2, 0, 0]], [1, 0], false);
compare("closed square, a bulge on each edge", [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], [0.5, 0.5, 0.5, 0.5], true);
compare("empty", [], [], false);
compare("one vertex", [[3, 4, 0]], [1], true);

// A non-finite point is handed to the TypeScript and must agree with it.
strictOn = false;
const before = handOffs;
compare("non-finite point agrees", [[Number.NaN, 0, 0], [2, 0, 0]], [1, 0], false);
check(handOffs > before, "a non-finite point is handed to the TypeScript");
strictOn = true;

function best(f: () => unknown): number {
  let m = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    f();
    m = Math.min(m, performance.now() - t0);
  }
  return m;
}
const big: V3[] = [];
const bigBulge: number[] = [];
for (let i = 0; i < 2000; i++) {
  big.push([i * 1.5, Math.sin(i) * 40, 0]);
  bigBulge.push(i % 3 === 0 ? 0.3 : 0);
}
const tsMs = best(() => bulgedVerticesTs(big, bigBulge, false));
const modMs = best(() => bulgedVertices(big, bigBulge, false));
console.log(`bulgedVertices, a 2,000-vertex polyline: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms (best of 3, warm)`);

console.log(`${CASES} seeded polylines plus fixed cases (${moduleCalls} module calls, ${handOffs} hand-offs), ${differences} differences`);
console.log(`${checks} checks, ${failures} failures`);
if (failures > 0) process.exit(1);
