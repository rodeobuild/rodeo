// Checks geom.wasm (rust/src/python_solids.rs, module 45, ops 4501 to 4503: 4503 is box3 with the points in a room) against the TypeScript bodies of the Python
// script's 3D host answers (pythonSolids.ts: boxOfPoints3Ts, solidVolumeAreaTs). Seeded made-up input: point lists of 0 to
// 300 points (one, duplicates, negative and huge coordinates, NaN in a coordinate, a count that leaves a partial triple);
// solids of 0 to 60 triangles (unit cubes and boxes, degenerate and collinear triangles, reversed winding, tiny and huge
// corners, NaN, a length that leaves a partial triangle). Each answer is compared number by number (Object.is), and each
// call reaches the module (run strictly). Then times the TypeScript and the module on a 20,000-triangle solid and a
// 60,000-point list. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/pythonSolidsWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { boxOfPoints3, boxOfPoints3Ts, solidVolumeArea, solidVolumeAreaTs } from "./pythonSolids.ts";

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
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 4501 && op <= 4503 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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
const rnd = prng(20261223);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function sameList(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function coord(): number {
  return pick([range(-1000, 1000), range(-1, 1), 0, -0, 1e9, -1e9, NaN, 25.4, 3]);
}

let boxCases = 0;
for (let c = 0; c < 4000; c++) {
  const n = pick([0, 1, 2, 3, 7, 40, 300]);
  const len = 3 * n + pick([0, 0, 1, 2]);
  const xyz = new Float64Array(len);
  for (let i = 0; i < len; i++) xyz[i] = coord();
  const before = calls(4503);
  const got = boxOfPoints3(xyz);
  const want = boxOfPoints3Ts(xyz);
  check(calls(4503) === before + 1, `box case ${c} reaches the module`);
  check(sameList(got, want), `box case ${c}: module ${Array.from(got)}, TypeScript ${Array.from(want)}`);
  boxCases++;
}
console.log(`box3: ${boxCases} point lists compared`);

function cube(x: number, y: number, z: number, s: number): number[] {
  const p = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
  ].map(([a, b, c]) => [x + a * s, y + b * s, z + c * s]);
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return faces.flatMap((f) => f.flatMap((k) => p[k] as number[]));
}

let solidCases = 0;
for (let c = 0; c < 4000; c++) {
  const kind = pick(["cubes", "random", "random", "degenerate", "nan"]);
  const triangles: number[] = [];
  const count = pick([0, 1, 2, 5, 12, 60]);
  for (let t = 0; t < count; t++) {
    if (kind === "cubes") triangles.push(...cube(range(-50, 50), range(-50, 50), range(-50, 50), pick([1, 25.4, 0.001, 1e4])));
    else if (kind === "degenerate") for (let k = 0; k < 9; k++) triangles.push(pick([0, 1, 2]));
    else if (kind === "nan") for (let k = 0; k < 9; k++) triangles.push(k === 4 ? NaN : range(-10, 10));
    else for (let k = 0; k < 9; k++) triangles.push(coord());
  }
  const extra = pick([0, 0, 1, 4, 8]);
  for (let e = 0; e < extra; e++) triangles.push(range(-5, 5));
  const tri = Float64Array.from(triangles);
  const before = calls(4502);
  const got = solidVolumeArea(tri);
  const want = solidVolumeAreaTs(tri);
  check(calls(4502) === before + 1, `solid case ${c} reaches the module`);
  check(sameList(got, want), `solid case ${c}: module ${Array.from(got)}, TypeScript ${Array.from(want)}`);
  solidCases++;
}
console.log(`solidVolumeArea: ${solidCases} solids compared`);

// timing
function time(f: () => unknown): number {
  for (let i = 0; i < 20; i++) f();
  const runs: number[] = [];
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) f();
    runs.push((performance.now() - t0) / 20);
  }
  return Math.min(...runs);
}
const big = new Float64Array(9 * 20000);
for (let i = 0; i < big.length; i++) big[i] = range(-100, 100);
const pts = new Float64Array(3 * 60000);
for (let i = 0; i < pts.length; i++) pts[i] = range(-100, 100);
console.log(
  `timing, warm, best of five (ms): solid 20,000 triangles TS ${time(() => solidVolumeAreaTs(big)).toFixed(3)}, module ${time(() => solidVolumeArea(big)).toFixed(3)}; box 60,000 points TS ${time(() => boxOfPoints3Ts(pts)).toFixed(3)}, module ${time(() => boxOfPoints3(pts)).toFixed(3)}`,
);

check(failures === 0, "python solids: no differences");
console.log(failures === 0 ? "pythonSolidsWasm: 0 differences" : `pythonSolidsWasm: ${failures} differences`);
if (failures > 0) process.exitCode = 1;
