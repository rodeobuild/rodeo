// Checks geom.wasm (rust/src/dimension_layout.rs, module 25, op 2512: associatedFrame and pieceDirection) against the
// TypeScript bodies in dimensionLayout.ts (associatedFrameTs, pieceDirectionTs) on made-up inputs: the three axes, a and b
// coincident, close, behind one another and far apart, u0 along, against and square to the span, NaN and infinite
// coordinates, and a near value of 0, 1e-3, and NaN. Each answer must match to the bit (Object.is) or be the same null.
// The routed calls run strictly, so a trap or a hand-off throws; every case must reach the module. Then times the
// TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/associatedFrameWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { associatedFrame, associatedFrameTs, pieceDirection, pieceDirectionTs, type DimensionAxis, type DimensionFrame } from "./dimensionLayout.ts";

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
const moduleCalls = new Map<string, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 2512 && wasm.inUse()) {
    const mode = String((input as number[])[0]);
    moduleCalls.set(mode, (moduleCalls.get(mode) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// the fast lane (2512, both modes): counted by the input's mode, and run strictly
const fastWasm = wasm as unknown as { fast: (op: number, input: unknown, strict?: boolean) => unknown };
const realFast = fastWasm.fast;
fastWasm.fast = (op: number, input: unknown, strict?: boolean): unknown => {
  if (op === 2512 && wasm.inUse()) {
    const mode = String((input as ArrayLike<number>)[0]);
    moduleCalls.set(mode, (moduleCalls.get(mode) ?? 0) + 1);
    return realFast.call(wasm, op, input, true);
  }
  return realFast.call(wasm, op, input, strict);
};

// the kept-buffer fast lane (wasm.fastInto, 2026-12-21): the same ops, counted and run strictly
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op === 2512 && wasm.inUse()) {
    const mode = String((input as ArrayLike<number>)[0]);
    moduleCalls.set(mode, (moduleCalls.get(mode) ?? 0) + 1);
    return realFastInto.call(wasm, op, input, out, true);
  }
  return realFastInto.call(wasm, op, input, out, strict);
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
const rnd = prng(20261226);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const SPECIAL = [0, -0, 1e-3, -1e-3, 1e-9, 1, -1, 1e6, NaN, Infinity, -Infinity];
const coord = (): number => (rnd() < 0.85 ? rnd() * 400 - 200 : pick(SPECIAL));
const AXES: readonly DimensionAxis[] = ["horizontal", "vertical", "aligned"];

function pointCase(): Pt {
  return { x: coord(), y: coord() };
}
function spanCase(a: Pt): Pt {
  const kind = int(0, 5);
  if (kind === 0) return { x: a.x, y: a.y };
  if (kind === 1) return { x: a.x + 1e-4, y: a.y };
  if (kind === 2) return { x: a.x - (rnd() * 50 + 1), y: a.y + rnd() * 2 - 1 };
  return pointCase();
}
function unitCase(): Pt {
  const kind = int(0, 4);
  if (kind === 0) return { x: 1, y: 0 };
  if (kind === 1) return { x: 0, y: 1 };
  if (kind === 2) return { x: -1, y: 0 };
  if (kind === 3) return { x: 0, y: 0 };
  return { x: rnd() * 2 - 1, y: rnd() * 2 - 1 };
}
const nearCase = (): number => pick([0, 1e-3, NaN, 1e-9, 5]);

const same = (a: number, b: number): boolean => Object.is(a, b);
function sameFrame(a: DimensionFrame | null, b: DimensionFrame | null): boolean {
  if (a === null || b === null) return a === b;
  return a.axis === b.axis && same(a.u.x, b.u.x) && same(a.u.y, b.u.y);
}

let cases = 0;
let spans = 0;
for (let i = 0; i < 6000; i++) {
  const axis = pick(AXES);
  const a = pointCase();
  const b = spanCase(a);
  const u0 = unitCase();
  const near = nearCase();
  const routed = associatedFrame(axis, a, b, u0, near);
  const ts = associatedFrameTs(axis, a, b, u0, near);
  check(sameFrame(routed, ts), `frame ${i}: module and TypeScript differ for ${JSON.stringify({ axis, a, b, u0, near })}`);
  if (ts) spans++;
  const dir = pieceDirection(axis, a, b);
  const dirTs = pieceDirectionTs(axis, a, b);
  check(
    same(dir.u.x, dirTs.u.x) && same(dir.u.y, dirTs.u.y) && same(dir.len, dirTs.len) && same(dir.along, dirTs.along),
    `piece ${i}: module and TypeScript differ for ${JSON.stringify({ axis, a, b, dir, dirTs })}`,
  );
  cases += 2;
}
for (const mode of ["0", "1"]) {
  const n = moduleCalls.get(mode) ?? 0;
  check(n > 0, `mode ${mode} reached the module`);
  console.log(`mode ${mode}: ${n.toLocaleString("en")} module calls`);
}
check(spans > 0 && spans < 6000, "the made-up cases include frames and nulls");
console.log(`${cases.toLocaleString("en")} answers compared (${spans} of the frames found)`);

function time(label: string, fn: () => void, reps: number): number {
  fn();
  const t0 = performance.now();
  for (let r = 0; r < reps; r++) fn();
  const ms = performance.now() - t0;
  console.log(`${label}: ${ms.toFixed(1)} ms for ${reps.toLocaleString("en")} calls`);
  return ms;
}
const a0: Pt = { x: 1, y: 2 };
const b0: Pt = { x: 40, y: 7 };
const tsF = time("associatedFrame TypeScript", () => associatedFrameTs("horizontal", a0, b0, { x: 1, y: 0 }, 1e-3), 200000);
const modF = time("associatedFrame module", () => associatedFrame("horizontal", a0, b0, { x: 1, y: 0 }, 1e-3), 200000);
console.log(`ratio: ${(modF / tsF).toFixed(2)}x (module over TypeScript)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("associated frame matches the TypeScript on every case");
