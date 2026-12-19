// Checks geom.wasm (rust/src/mesh_place.rs, module 30, op 3002) against the TypeScript body of meshPlace.ts
// (placeCornersTs) on seeded made-up meshes: parts of many faces and sizes (none to a few hundred corners), units from
// 0.001 to 1000 millimetres each, y-up and z-up, offsets of zero, whole and fractional numbers, and coordinates of
// every sign and size. It also checks that facesAt cut from the module's corners gives the faces the editor made before
// (the old face-by-face loop, written out here as it was). The routed export runs with wasm.strict, so a trap or a
// hand-off fails here rather than falling back. It then times both bodies on a made-up million-corner part (best of
// three, warm). Run from web/:
//   npx tsx packages/geom/src/meshPlaceWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { facesAt, placeCorners, placeCornersTs, type CornerPlacing } from "./meshPlace.ts";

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
  if (op === 3002) {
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

const UNITS = [0.001, 0.0254, 1, 25.4, 304.8, 1000];

/** A made-up part: faces of 0 to 40 corners, flat as the reader gives them (xyz and starts). */
function partOf(seed: number, rnd: () => number): { xyz: Float64Array; starts: Uint32Array } {
  const faces = Math.floor(rnd() * (rnd() < 0.1 ? 0 : 60));
  const sizes: number[] = [];
  for (let i = 0; i < faces; i++) sizes.push(3 * (1 + Math.floor(rnd() * 13)));
  const total = sizes.reduce((s, n) => s + n, 0);
  const xyz = new Float64Array(total);
  const scale = rnd() < 0.2 ? 1e6 : rnd() < 0.2 ? 1e-3 : 1000;
  for (let j = 0; j < total; j++) xyz[j] = (rnd() - 0.5) * 2 * scale;
  const starts = new Uint32Array(faces + 1);
  let at = 0;
  for (let i = 0; i < faces; i++) {
    starts[i] = at;
    at += sizes[i];
  }
  starts[faces] = total;
  void seed;
  return { xyz, starts };
}

function placingOf(rnd: () => number): CornerPlacing {
  const mm = UNITS[Math.floor(rnd() * UNITS.length)];
  const offset: [number, number, number] = rnd() < 0.3 ? [0, 0, 0] : rnd() < 0.5 ? [Math.round(rnd() * 100), -Math.round(rnd() * 50), 3] : [(rnd() - 0.5) * 1e4, rnd() * 37.5, -rnd() * 0.001];
  return { mm, yUp: rnd() < 0.5, offset };
}

/** The editor's face-by-face loop before the move, as it was. */
function oldFaces(xyz: Float64Array, starts: Uint32Array, p: CornerPlacing): number[][] {
  const { mm, yUp } = p;
  const [dx, dy, dz] = p.offset;
  const out: number[][] = [];
  for (let s = 0; s + 1 < starts.length; s++) {
    const f = Array.from(xyz.subarray(starts[s], starts[s + 1]));
    const o = new Array<number>(f.length);
    for (let i = 0; i < f.length; i += 3) {
      o[i] = f[i] * mm + dx;
      o[i + 1] = (yUp ? -f[i + 2] : f[i + 1]) * mm + dy;
      o[i + 2] = (yUp ? f[i + 1] : f[i + 2]) * mm + dz;
    }
    out.push(o);
  }
  return out;
}

function sameNums(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function sameFaces(a: number[][], b: number[][]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!sameNums(a[i], b[i])) return false;
  return true;
}

let compared = 0;
let facesCompared = 0;
let mismatch = 0;
let facesMismatch = 0;
for (let seed = 1; seed <= 1500; seed++) {
  const rnd = prng(seed * 653 + 11);
  const { xyz, starts } = partOf(seed, rnd);
  const placing = placingOf(rnd);
  const ts = placeCornersTs(xyz, placing);
  const routed = placeCorners(xyz, placing);
  const direct = wasm.strict(3002, [xyz, Float64Array.of(placing.mm, placing.yUp ? 1 : 0, placing.offset[0], placing.offset[1], placing.offset[2])]) as Float64Array;
  compared++;
  if (!sameNums(ts, routed) || !sameNums(ts, direct)) {
    mismatch++;
    if (mismatch <= 5) console.log(`corners mismatch seed ${seed}`);
  }
  const cut = facesAt(starts, routed);
  facesCompared++;
  if (!sameFaces(cut, oldFaces(xyz, starts, placing))) {
    facesMismatch++;
    if (facesMismatch <= 5) console.log(`faces mismatch seed ${seed}`);
  }
}
check(mismatch === 0, "routed corners equal the TypeScript body");
check(facesMismatch === 0, "faces cut from the corners equal the editor's old loop");
check(compared >= 1000, "at least 1,000 parts compared");
check(moduleCalls >= compared, "the routed export reached the module for every part");
console.log(`compared ${compared} parts: ${mismatch} corner mismatches, ${facesCompared} face sets, ${facesMismatch} face mismatches, ${moduleCalls} module calls`);

{
  const rnd = prng(99);
  const n = 1000000;
  const xyz = new Float64Array(n * 3);
  for (let j = 0; j < xyz.length; j++) xyz[j] = (rnd() - 0.5) * 2000;
  const placing: CornerPlacing = { mm: 25.4, yUp: true, offset: [10, 20, 30] };
  const timeOf = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsMs = timeOf(() => placeCornersTs(xyz, placing));
  const wasmMs = timeOf(() => placeCorners(xyz, placing));
  check(sameNums(placeCornersTs(xyz, placing), placeCorners(xyz, placing)), "the million-corner part agrees");
  console.log(`1,000,000 corners, best of three warm: TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms`);
}

console.log(failures === 0 ? "mesh placing checks: all passed" : `mesh placing checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
