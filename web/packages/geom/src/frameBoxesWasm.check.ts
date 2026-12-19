// Checks geom.wasm (rust/src/frame_boxes.rs, module 30, op 3001) against the TypeScript body of frameBoxes.ts
// (frameBoxesTs) on seeded made-up point sets: frames of many origins and axes (the layer plane, rotated and skewed
// frames, frames with NaN), parts of many sizes, keys in any order (one object in several parts), empty parts, and
// trailing partial points. The routed export runs with wasm.strict, so a trap or a hand-off fails here rather than
// falling back. It then times both bodies on a made-up million-point set (best of three, warm). Run from web/:
//   npx tsx packages/geom/src/frameBoxesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { frameBoxes, frameBoxesTs, type Frame3, type FramePart } from "./frameBoxes.ts";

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
  if (op === 3001) {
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

/** A made-up frame of one kind: the layer plane, a rotated one, a skewed one, one with NaN, or a large-coordinate one. */
function frameOf(kind: number, rnd: () => number): Frame3 {
  const v = (): [number, number, number] => [(rnd() - 0.5) * 2000, (rnd() - 0.5) * 2000, (rnd() - 0.5) * 2000];
  switch (kind % 5) {
    case 0:
      return { origin: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
    case 1: {
      const th = rnd() * Math.PI * 2;
      return { origin: v(), axes: [[Math.cos(th), Math.sin(th), 0], [-Math.sin(th), Math.cos(th), 0], [0, 0, 1]] };
    }
    case 2:
      return { origin: v(), axes: [[1, 0.4, 0], [0.2, 1, -0.3], [0, 0, 1]] };
    case 3:
      return { origin: [NaN, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
    default:
      return { origin: [1e9, -1e9, 3.5], axes: [[0.6, 0.8, 0], [-0.8, 0.6, 0], [0, 0, 1]] };
  }
}

/** Parts of one made-up set: sizes from none to a few hundred points, keys shared and out of order, a partial trailing number. */
function partsOf(seed: number, rnd: () => number): FramePart[] {
  const n = 1 + Math.floor(rnd() * 7);
  const parts: FramePart[] = [];
  for (let i = 0; i < n; i++) {
    const key = Math.floor(rnd() * 5) * 3 + (seed % 7);
    const points = Math.floor(rnd() * (rnd() < 0.2 ? 0 : 300));
    const len = points * 3 + (rnd() < 0.2 ? Math.floor(rnd() * 3) : 0);
    const flat = new Float64Array(len);
    for (let j = 0; j < len; j++) flat[j] = (rnd() - 0.5) * 1000 * (rnd() < 0.05 ? 1e6 : 1);
    const asArray = rnd() < 0.3;
    parts.push({ key, points: asArray ? Array.from(flat) : flat });
  }
  return parts;
}

function same(a: ReturnType<typeof frameBoxesTs>, b: ReturnType<typeof frameBoxesTs>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!Object.is(x.key, y.key) || x.lo.length !== y.lo.length || x.hi.length !== y.hi.length) return false;
    for (let k = 0; k < 3; k++) {
      if (!Object.is(x.lo[k], y.lo[k]) || !Object.is(x.hi[k], y.hi[k])) return false;
    }
  }
  return true;
}

let compared = 0;
let nonEmpty = 0;
let mismatch = 0;
for (let seed = 1; seed <= 1500; seed++) {
  const rnd = prng(seed * 977);
  const frame = frameOf(seed, rnd);
  const parts = partsOf(seed, rnd);
  const ts = frameBoxesTs(frame, parts);
  const routed = frameBoxes(frame, parts);
  compared++;
  if (ts.length > 0) nonEmpty++;
  if (!same(ts, routed)) {
    mismatch++;
    if (mismatch <= 5) console.log(`mismatch seed ${seed}`);
  }
}
check(mismatch === 0, "routed boxes equal the TypeScript body");
check(compared >= 1000, "at least 1,000 point sets compared");
check(moduleCalls > 0, "the routed export reached the module");
console.log(`compared ${compared} point sets (${nonEmpty} with boxes), ${mismatch} mismatches, ${moduleCalls} module calls`);

{
  const rnd = prng(42);
  const frame = frameOf(1, rnd);
  const big: FramePart[] = [];
  for (let k = 0; k < 4; k++) {
    const flat = new Float64Array(3 * 250000);
    for (let j = 0; j < flat.length; j++) flat[j] = (rnd() - 0.5) * 5000;
    big.push({ key: k, points: flat });
  }
  const timeOf = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsMs = timeOf(() => frameBoxesTs(frame, big));
  const wasmMs = timeOf(() => frameBoxes(frame, big));
  check(same(frameBoxesTs(frame, big), frameBoxes(frame, big)), "the million-point set agrees");
  console.log(`1,000,000 points in 4 parts, best of three warm: TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms`);
}

console.log(failures === 0 ? "frame boxes checks: all passed" : `frame boxes checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
