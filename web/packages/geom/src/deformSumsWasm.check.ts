// Checks geom.wasm (rust/src/deform.rs, module 13, ops 1311 to 1319: farHeight, twistFaceLow, and sizeOfPoints held under a key, ops 1317 to 1319) against the
// TypeScript bodies in deformShapes.ts (farHeightTs, sizeOfPointsTs, twistFaceLowTs). Seeded made-up point sets: empty,
// one point, all on the plane, points at the same spot, NaN and infinite coordinates, -0, and frames with a zero or
// NaN axis; triangle meshes with flags on and off, and a face's mesh with an empty set of changing triangles. Each case
// is answered the same way: the same number to the bit (Object.is). The routed calls run strictly, so a trap or a
// hand-off throws; every case must reach the module. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/deformSumsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { farHeight, farHeightTs, sizeOfPoints, sizeOfPointsTs, twistFaceLow, twistFaceLowTs, type Frame } from "./deformShapes.ts";
import type { SolidFace, Vec3 } from "./solidOps.ts";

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
  if (op >= 1311 && op <= 1319 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

// farHeight and sizeOfPoints answer on the fast lane (wasm.fastNumber, 2026-12-21): counted and run strictly the same way
const numWasm = wasm as unknown as { fastNumber: (op: number, input: unknown, strict?: boolean) => unknown };
const realFastNumber = numWasm.fastNumber;
numWasm.fastNumber = (op: number, input: unknown, strict?: boolean): unknown => {
  if ((op === 1311 || op === 1312) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastNumber.call(wasm, op, input, true);
  }
  return realFastNumber.call(wasm, op, input, strict);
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
const rnd = prng(20261223);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

const SPECIAL = [0, -0, 1, -1, 0.5, 1e-12, -1e-9, 1e6, NaN, Infinity, -Infinity];
const coord = (): number => (rnd() < 0.85 ? rnd() * 2000 - 1000 : pick(SPECIAL));
const vec = (): Vec3 => [coord(), coord(), coord()];
const unitish = (): Vec3 => {
  const kind = int(0, 9);
  if (kind === 0) return [0, 0, 0];
  if (kind === 1) return [NaN, 0, 1];
  if (kind === 2) return [0, 0, 1];
  return [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
};

function points(): Vec3[] {
  const n = pick([0, 1, 2, 3, 7, 40, 200]);
  const out: Vec3[] = [];
  const flat = rnd() < 0.15;
  for (let i = 0; i < n; i++) out.push(flat ? [coord(), coord(), 0] : vec());
  return out;
}

function frame(): Frame {
  return { center: vec(), axis: unitish(), across: unitish() };
}

/** A made-up face: points, triangles over them, and the set of triangles that change. */
function faceCase(): { face: SolidFace; around: Set<number> } {
  const pts = points();
  const n = pts.length < 3 ? 0 : int(0, 60);
  const tris: number[][] = [];
  for (let i = 0; i < n; i++) tris.push([int(0, pts.length - 1), int(0, pts.length - 1), int(0, pts.length - 1)]);
  const around = new Set<number>();
  for (let i = 0; i < tris.length; i++) if (rnd() < 0.5) around.add(i);
  const face = { mesh: { points: pts, triangles: tris } } as unknown as SolidFace;
  return { face, around };
}

const same = (a: number, b: number): boolean => Object.is(a, b);

let cases = 0;
let nonTrivial = 0;
for (let i = 0; i < 6000; i++) {
  const pts = points();
  const f = frame();
  const far = farHeight(pts, f);
  check(same(far, farHeightTs(pts, f)), `farHeight ${i}: module ${far} and TypeScript ${farHeightTs(pts, f)} differ for ${JSON.stringify({ pts, f })}`);
  const size = sizeOfPoints(pts);
  check(same(size, sizeOfPointsTs(pts)), `sizeOfPoints ${i}: module ${size} and TypeScript ${sizeOfPointsTs(pts)} differ for ${JSON.stringify(pts)}`);
  if (far !== 1) nonTrivial++;
  const { face, around } = faceCase();
  const center = vec();
  const normal = unitish();
  const low = twistFaceLow(face, around, center, normal);
  const lowTs = twistFaceLowTs(face, around, center, normal);
  check(same(low, lowTs), `twistFaceLow ${i}: module ${low} and TypeScript ${lowTs} differ for ${JSON.stringify({ face, around: [...around], center, normal })}`);
  cases += 3;
}

for (const op of [1311, 1317, 1318, 1313]) {
  const n = moduleCalls.get(op) ?? 0;
  check(n > 0, `op ${op} reached the module`);
  console.log(`op ${op}: ${n.toLocaleString("en")} module calls`);
}
check(nonTrivial > 0, "the made-up inputs include far heights other than 1");
console.log(`${cases.toLocaleString("en")} inputs compared`);

function time(label: string, fn: () => void, reps: number): number {
  fn();
  const t0 = performance.now();
  for (let r = 0; r < reps; r++) fn();
  const ms = performance.now() - t0;
  console.log(`${label}: ${ms.toFixed(1)} ms for ${reps.toLocaleString("en")} calls`);
  return ms;
}
const big: Vec3[] = Array.from({ length: 20000 }, () => vec());
const f0 = frame();
const tsFar = time("farHeight TypeScript over 20,000 points", () => farHeightTs(big, f0), 200);
const modFar = time("farHeight module over 20,000 points", () => farHeight(big, f0), 200);
const tsSize = time("sizeOfPoints TypeScript over 20,000 points", () => sizeOfPointsTs(big), 200);
const modSize = time("sizeOfPoints module over 20,000 points", () => sizeOfPoints(big), 200);
console.log(`ratio: farHeight ${(modFar / tsFar).toFixed(2)}x, sizeOfPoints ${(modSize / tsSize).toFixed(2)}x (module over TypeScript)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("deform sums match the TypeScript on every input");
