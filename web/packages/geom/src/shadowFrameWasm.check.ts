// Checks geom.wasm (rust/src/shadow_frame.rs, module 71, op 7100) against the TypeScript body of drawShadow's shadow box
// (shadowFrame.ts: shadowFrameTs), on seeded made-up inputs: canvas transforms (plain, flipped, rotated, zero, NaN),
// offsets, blur, pads and maxima, moves, no members, members with NaN and infinite bounds, boxes past the canvas and
// boxes too big for the cap. Each answer is compared number by number (Object.is); the module's answers come from the
// routed call (run strictly). Then times the TypeScript and the module on 20,000 inputs of 6 members each. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/shadowFrameWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { shadowFrame, shadowFrameTs, SHADOW_HEAD } from "./shadowFrame.ts";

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
  if (op === 7100 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// shadowFrame answers on the fast lane (2026-12-21): counted and run strictly there too
const fastWasm = wasm as unknown as { fastInto: (op: number, input: ArrayLike<number>, out: Float64Array, strict?: boolean) => number };
const realFastInto = fastWasm.fastInto.bind(wasm);
fastWasm.fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict?: boolean): number => {
  if (op === 7100 && wasm.inUse()) {
    moduleCalls++;
    return realFastInto(op, input, out, true);
  }
  return realFastInto(op, input, out, strict);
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
const rnd = prng(20261221);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

/** A made-up number: ordinary, tiny, huge, zero, or a special number. */
function num(scale: number): number {
  return pick([range(-scale, scale), range(-scale, scale), range(-1e-7, 1e-7), 0, 1e6, range(-3, 3), NaN, Infinity, -Infinity]);
}

function randomInput(): Float64Array {
  const t = [num(3), num(3), num(3), num(3), num(500), num(500)];
  if (rnd() < 0.7) for (let i = 0; i < 4; i++) t[i] = pick([range(-2, 2), 1, 0, -1, 0.5]);
  const n = pick([0, 1, 1, 2, 3, 6]);
  const head = [
    ...t,
    num(50),
    num(50),
    pick([0, 0.5, range(0, 20), range(0, 200), NaN]),
    pick([800, 1920, 3000, 0, range(1, 9000)]),
    pick([600, 1080, 0, range(1, 9000)]),
    pick([4, 4, 0, range(0, 12)]),
    pick([8192, 8192, 100, 0]),
    pick([0, 0, range(-300, 300), num(300)]),
    pick([0, 0, range(-300, 300)]),
  ];
  const out = new Float64Array(SHADOW_HEAD + 4 * n);
  head.forEach((v, i) => (out[i] = v));
  for (let i = 0; i < n; i++) {
    const x0 = num(400);
    const y0 = num(400);
    const o = SHADOW_HEAD + 4 * i;
    out[o] = x0;
    out[o + 1] = y0;
    out[o + 2] = rnd() < 0.2 ? x0 : x0 + range(0, 300);
    out[o + 3] = rnd() < 0.2 ? y0 : y0 + range(0, 300);
  }
  return out;
}

function same(a: Float64Array, b: Float64Array): number {
  let diff = a.length === b.length ? 0 : 1;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (!Object.is(a[i], b[i])) diff++;
  return diff;
}

let inputs = 0;
let differences = 0;
let fromModule = 0;
let passed = 0;
for (let k = 0; k < 20000; k++) {
  const input = randomInput();
  const want = shadowFrameTs(input);
  const before = moduleCalls;
  const got = shadowFrame(input);
  if (moduleCalls > before) fromModule++;
  inputs++;
  const d = same(want, got);
  if (d > 0) {
    differences += d;
    if (differences < 10) console.log(`FAIL input ${k}: want ${Array.from(want)} got ${Array.from(got)}`);
  }
  if (want[0] === 1) passed++;
}
check(differences === 0, "shadow boxes match");
check(fromModule > 0, "the module answered");
console.log(`${inputs} inputs (${passed} drawn), ${fromModule} answered by the module, ${differences} differences`);

// timings: 20,000 inputs of 6 members, warm
const timed: Float64Array[] = [];
for (let k = 0; k < 20000; k++) {
  const x = new Float64Array(SHADOW_HEAD + 24);
  for (let i = 0; i < x.length; i++) x[i] = i < SHADOW_HEAD ? range(-2, 2) : range(-100, 100);
  x[9] = 1920;
  x[10] = 1080;
  x[11] = 4;
  x[12] = 8192;
  timed.push(x);
}
const timeIt = (f: (x: Float64Array) => Float64Array): number => {
  let best = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (const x of timed) f(x);
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};
const tsMs = timeIt(shadowFrameTs);
const modMs = timeIt(shadowFrame);
console.log(`timing, 20,000 shadows of 6 members (best of 5, warm): TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);

if (failures > 0) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("shadowFrame: ok");
