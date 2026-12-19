// Checks geom.wasm (rust/src/model_build.rs, module 85, ops 8501 to 8504) against the TypeScript bodies of modelBuild.ts
// (pickChunksTs, faceNormalsTs, boxUvsTs, lineDistancesTs) on seeded made-up meshes: from one triangle to a few thousand,
// degenerate triangles (collinear, repeated corners), huge and tiny coordinates (within Float32), dashed-edge point
// lists, textured boxes with sizes of many magnitudes, and runs of many sizes (empty runs, runs sharing an object).
// The routed exports run with wasm.strict, so a trap or a hand-off fails here rather than falling back. Values are
// compared bit for bit (Object.is). It then times both bodies on a made-up million-triangle group (best of three, warm).
// Run from web/:
//   npx tsx packages/geom/src/modelBuildWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  boxUvsInto,
  boxUvsTs,
  faceNormalsTs,
  flatNormals,
  lineDistancesOf,
  lineDistancesTs,
  pickChunks,
  pickChunksTs,
  type PickRun,
} from "./modelBuild.ts";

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

// every call to 8501 to 8504 goes to the module strictly: a hand-off or a trap fails the check
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleOps = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 8501 && op <= 8504) {
    moduleOps.set(op, (moduleOps.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

const CHUNK = 64;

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

/** A made-up coordinate: ordinary, huge, tiny, or on a grid (so degenerate triangles appear). */
function coord(kind: number, rnd: () => number): number {
  switch (kind) {
    case 0:
      return (rnd() - 0.5) * 2000;
    case 1:
      return (rnd() - 0.5) * 3e38;
    case 2:
      return (rnd() - 0.5) * 1e-30;
    case 3:
      return Math.round((rnd() - 0.5) * 4) * 250;
    default:
      return (rnd() - 0.5) * 0.001 + 1e6;
  }
}

/** A made-up triangle soup: `tris` triangles of one coordinate kind, some degenerate (corners copied). */
function trianglesOf(tris: number, rnd: () => number): Float32Array {
  const kind = Math.floor(rnd() * 5);
  const out = new Float32Array(tris * 9);
  for (let t = 0; t < tris; t++) {
    const degenerate = rnd() < 0.1;
    for (let k = 0; k < 9; k++) {
      out[t * 9 + k] = degenerate && k >= 3 && k < 6 ? out[t * 9 + k - 3] : coord(kind, rnd);
    }
    if (degenerate && rnd() < 0.5) for (let k = 6; k < 9; k++) out[t * 9 + k] = out[t * 9 + k - 6];
  }
  return out;
}

/** Runs over `tris` triangles: sizes of many lengths (empty runs included), objects shared between runs. */
function runsOf(tris: number, rnd: () => number): PickRun[] {
  const runs: PickRun[] = [];
  let at = 0;
  while (at < tris || rnd() < 0.2) {
    const len = rnd() < 0.1 ? 0 : Math.floor(rnd() * Math.min(300, tris + 1));
    const start = Math.min(at, tris);
    const end = Math.min(tris, start + len);
    runs.push({ start, end, obj: Math.floor(rnd() * 7) });
    at = end + Math.floor(rnd() * 3);
    if (runs.length > 40) break;
  }
  return runs;
}

function sameF32(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(Math.fround(a[i]!), Math.fround(b[i]!))) return false;
  return true;
}

function sameF64(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

// ---- pickChunks (8501)
let pickCases = 0;
let pickNonEmpty = 0;
for (let seed = 1; seed <= 1000; seed++) {
  const rnd = prng(seed * 7919);
  const tris = seed <= 10 ? seed : 1 + Math.floor(Math.exp(rnd() * Math.log(3000)));
  const xyz = trianglesOf(tris, rnd);
  const runs = runsOf(tris, rnd);
  const ts = pickChunksTs(xyz, runs, CHUNK);
  const wa = pickChunks(xyz, runs, CHUNK);
  pickCases++;
  if (ts.start.length > 0) pickNonEmpty++;
  const same =
    sameF64(ts.start, wa.start) &&
    sameF64(ts.end, wa.end) &&
    sameF64(ts.obj, wa.obj) &&
    sameF32(ts.box, wa.box) &&
    sameF64(ts.whole, wa.whole);
  check(same, `pickChunks seed ${seed} (${tris} triangles, ${runs.length} runs)`);
}
console.log(`pickChunks: ${pickCases} cases, ${pickNonEmpty} with chunks`);

// ---- flatNormals (8502)
let normalCases = 0;
for (let seed = 1; seed <= 1000; seed++) {
  const rnd = prng(seed * 104729);
  const tris = seed <= 5 ? seed : 1 + Math.floor(Math.exp(rnd() * Math.log(3000)));
  let xyz = trianglesOf(tris, rnd);
  if (seed % 17 === 0) xyz = xyz.subarray(0, xyz.length - Math.floor(rnd() * 8)); // a trailing partial triangle
  const ts = faceNormalsTs(xyz);
  const wa = flatNormals(xyz);
  normalCases++;
  check(sameF64(ts, wa), `flatNormals seed ${seed} (${xyz.length} corners)`);
}
console.log(`flatNormals: ${normalCases} cases`);

// ---- boxUvsInto (8503)
let uvCases = 0;
for (let seed = 1; seed <= 1000; seed++) {
  const rnd = prng(seed * 1299709);
  const tris = seed <= 5 ? seed : 1 + Math.floor(Math.exp(rnd() * Math.log(3000)));
  let src = trianglesOf(tris, rnd);
  if (seed % 13 === 0) src = src.subarray(0, src.length - Math.floor(rnd() * 8));
  const size = [1, 1000, 0.37, 1e-9, 1e12, 0][seed % 6]!;
  const a = new Float32Array(Math.ceil(src.length / 9) * 6);
  const b = new Float32Array(a.length);
  boxUvsTs(src, a, size);
  boxUvsInto(src, b, size);
  uvCases++;
  check(sameF32(a, b), `boxUvs seed ${seed} (${src.length} corners, size ${size})`);
}
console.log(`boxUvs: ${uvCases} cases`);

// ---- lineDistancesOf (8504): dashed edges, segments joined and apart, degenerate ones
let lineCases = 0;
for (let seed = 1; seed <= 1000; seed++) {
  const rnd = prng(seed * 15485863);
  const segs = seed <= 5 ? seed : 1 + Math.floor(Math.exp(rnd() * Math.log(2000)));
  const p = new Float32Array(segs * 6);
  let x = coord(0, rnd);
  let y = coord(0, rnd);
  let z = coord(0, rnd);
  for (let s = 0; s < segs; s++) {
    if (rnd() < 0.3) {
      x = coord(0, rnd);
      y = coord(0, rnd);
      z = coord(0, rnd);
    }
    p.set([x, y, z], s * 6);
    x = x + (rnd() - 0.5) * (rnd() < 0.1 ? 1e6 : 10);
    y = y + (rnd() - 0.5) * 10;
    z = z + (rnd() - 0.5) * 10;
    p.set([x, y, z], s * 6 + 3);
    if (rnd() < 0.2) {
      x = p[s * 6 + 3]!;
      y = p[s * 6 + 4]!;
      z = p[s * 6 + 5]!;
    }
  }
  const src = rnd() < 0.2 ? p.subarray(0, p.length - Math.floor(rnd() * 5)) : p;
  const ts = lineDistancesTs(src);
  const wa = lineDistancesOf(src);
  lineCases++;
  check(sameF32(ts, wa), `lineDistances seed ${seed} (${src.length} numbers)`);
}
console.log(`lineDistances: ${lineCases} cases`);

for (const op of [8501, 8502, 8503, 8504]) check((moduleOps.get(op) ?? 0) > 0, `op ${op} reached the module`);

// ---- timing: a million triangles in a thousand runs, TypeScript against the module (best of three, warm)
const big = 1_000_000;
const bigRnd = prng(424242);
const bigXyz = trianglesOf(big, bigRnd);
const bigRuns: PickRun[] = [];
for (let r = 0; r < 1000; r++) bigRuns.push({ start: r * 1000, end: (r + 1) * 1000, obj: r % 37 });
function best(f: () => void): number {
  let m = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    f();
    m = Math.min(m, performance.now() - t0);
  }
  return m;
}
const timings: string[] = [];
const tPickTs = best(() => pickChunksTs(bigXyz, bigRuns, CHUNK));
const tPick = best(() => pickChunks(bigXyz, bigRuns, CHUNK));
timings.push(`pickChunks TS ${tPickTs.toFixed(1)} ms, module ${tPick.toFixed(1)} ms`);
const tNormTs = best(() => faceNormalsTs(bigXyz));
const tNorm = best(() => flatNormals(bigXyz));
timings.push(`flatNormals TS ${tNormTs.toFixed(1)} ms, module ${tNorm.toFixed(1)} ms`);
const bigUv = new Float32Array((big * 6));
const tUvTs = best(() => boxUvsTs(bigXyz, bigUv, 1000));
const tUv = best(() => boxUvsInto(bigXyz, bigUv, 1000));
timings.push(`boxUvs TS ${tUvTs.toFixed(1)} ms, module ${tUv.toFixed(1)} ms`);
const tLineTs = best(() => lineDistancesTs(bigXyz));
const tLine = best(() => lineDistancesOf(bigXyz));
timings.push(`lineDistances TS ${tLineTs.toFixed(1)} ms, module ${tLine.toFixed(1)} ms (9,000,000 corners read as points)`);
for (const t of timings) console.log(t);

if (failures === 0) console.log("all checks passed");
else console.log(`${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
