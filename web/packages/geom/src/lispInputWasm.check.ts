// Checks geom.wasm (rust/src/lisp_trans.rs, module 62, op 6201 transPoint) against the TypeScript body transPointTs of
// lispInput.ts, on seeded made-up input: points and normals of ordinary, huge and tiny size, normals along the axes, near
// the small-normal threshold (the arbitrary axis), and the four combinations of a system and the world (null). Every value
// must match to the bit (Object.is). Finite cases run the routed export with the module strict, so a trap or a hand-off
// fails rather than falling back; non-finite input is handed to the TypeScript and must agree with it too. It then times
// the TypeScript against the module (best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/lispInputWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { transPoint, transPointTs, type V3 } from "./lispInput.ts";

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

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = wasm.call.bind(wasm);
let moduleCalls = 0;
let handOffs = 0;
let strictOn = true;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 6201) {
    moduleCalls++;
    if (strictOn) return wasm.strict(op, input);
    const r = realCall(op, input);
    if (r === NO_WASM) handOffs++;
    return r;
  }
  return realCall(op, input);
};
// transPoint now answers on the fast lane (wasm.fast), so the same counts and the strict hand-off apply there
const realFastInto = wasm.fastInto.bind(wasm);
(wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict = false): number => {
  if (op !== 6201) return realFastInto(op, input, out, strict);
  moduleCalls++;
  if (strictOn) return realFastInto(op, input, out, true);
  const r = realFastInto(op, input, out, false);
  if (r < 0) handOffs++;
  return r;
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

const rng = prng(20261222);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T;

function coord(scale: number): number {
  const k = rng();
  if (k < 0.08) return pick([0, -0, 1, -1, 0.5, 0.015625, 0.0156, 0.016]);
  if (k < 0.12) return between(-1, 1) * 1e12;
  if (k < 0.16) return between(-1, 1) * 1e-12;
  return between(-1, 1) * scale;
}
const v3 = (scale: number): V3 => [coord(scale), coord(scale), coord(scale)];

/** A normal: an axis, a near-axis vector at the small threshold, or any vector that is not zero. */
function normal(): V3 {
  const k = rng();
  if (k < 0.15) return pick([[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, 1, 0], [0, 0, 2]] as V3[]);
  if (k < 0.3) return [between(-0.02, 0.02), between(-0.02, 0.02), between(0.5, 1)];
  let n = v3(1);
  while (Math.hypot(n[0], n[1], n[2]) === 0) n = v3(1);
  return n;
}

function same(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

const CASES = 20000;
let routed = 0;
for (let c = 0; c < CASES; c++) {
  const scale = pick([1, 10, 1000, 1e6]);
  const p = v3(scale);
  const from = rng() < 0.25 ? null : normal();
  const to = rng() < 0.25 ? null : normal();
  const r = transPoint(p, from, to);
  const t = transPointTs(p, from, to);
  routed++;
  if (!same(r, t)) {
    differences++;
    console.log(`DIFF case ${c}`);
  }
  check(same(r, t), `transPoint case ${c}`);
}

// The four combinations of a system and the world, on fixed points.
const fixed: [V3, V3 | null, V3 | null][] = [
  [[1, 2, 3], null, null],
  [[1, 2, 3], [0, 0, 1], null],
  [[1, 2, 3], null, [0, 0, 1]],
  [[1, 2, 3], [0, 1, 0], [1, 0, 0]],
  [[0, 0, 0], [0.3, 0.4, 0.5], [-0.3, 0.4, 0.5]],
];
for (const [p, f, t] of fixed) {
  check(same(transPoint(p, f, t), transPointTs(p, f, t)), `fixed ${JSON.stringify([p, f, t])}`);
}

// A non-finite point is handed to the TypeScript: both give the same (NaN) answer.
strictOn = false;
const nan: V3 = [Number.NaN, 1, 2];
const before = handOffs;
check(same(transPoint(nan, [0, 0, 1], null), transPointTs(nan, [0, 0, 1], null)), "non-finite point agrees");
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
const p: V3 = [12.5, -3.25, 7];
const n: V3 = [0.2, 0.3, 0.9];
const tsOne = best(() => {
  for (let i = 0; i < 20000; i++) transPointTs(p, n, [0, 0, 1]);
});
const modOne = best(() => {
  for (let i = 0; i < 20000; i++) transPoint(p, n, [0, 0, 1]);
});
console.log(`TRANS, 20,000 calls on one point: TypeScript ${tsOne.toFixed(2)} ms, module ${modOne.toFixed(2)} ms (best of 3, warm)`);

console.log(
  `${CASES} seeded cases (${routed} routed comparisons, ${moduleCalls} module calls, ${handOffs} hand-offs), ${differences} differences`,
);
console.log(`${checks} checks, ${failures} failures`);
if (failures > 0) process.exit(1);
