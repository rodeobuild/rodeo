// Checks stage.wasm (the Rust in ../rust/src/beam_shape.rs, module 63, op 6301) against beamShape.ts's beamShapeTs, on seeded
// made-up instruments: lenses high and low (and at the floor), foci on the floor, above the lens and level with it, the
// same point as the lens (a beam that points straight down), fields from none to 170 degrees, and segment counts from
// three to sixty. Compares the routed beamShape with beamShapeTs to the bit (the apex, the spot, whether it pools and every
// rim point, in order), counts the module's answers and its hand-offs (through wasm.call), and times the TypeScript
// against the module. Run from web/:
//   npx tsx packages/stage/src/beamShapeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { beamShape, beamShapeTs, BEAM_SEGMENTS } from "./beamShape.ts";
import type { FocusPoint } from "./fixture.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const moduleCalls = new Map<number, number>();
let handed = 0;
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out === NO_WASM) handed++;
  return out;
};

// the fast lane (wasm.fast / fastNumber / fastInto) counts as a module call too: the routed functions use it
const realFast = wasm.fast.bind(wasm);
const realFastNumber = wasm.fastNumber.bind(wasm);
const realFastInto = wasm.fastInto.bind(wasm);
(wasm as unknown as { fast: unknown }).fast = (op: number, input: ArrayLike<number>, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realFast(op, input, strict);
  if (out === NO_WASM) handed++;
  return out;
};
(wasm as unknown as { fastNumber: unknown }).fastNumber = (op: number, input: ArrayLike<number>, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realFastNumber(op, input, strict);
  if (out === NO_WASM) handed++;
  return out;
};
(wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const n = realFastInto(op, input, out, strict);
  if (n < 0) handed++;
  return n;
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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const TARGET = 1500;
let cases = 0;
let spots = 0;
let pooled = 0;
for (let seed = 1; seed <= TARGET; seed++) {
  const rnd = prng(seed + 6300);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const lens: FocusPoint = {
    x: Math.round((rnd() - 0.5) * 20000),
    y: Math.round((rnd() - 0.5) * 20000),
    z: pick([0, 1, 3000, 6000, 9000, 12000, Math.round(rnd() * 15000)]),
  };
  const mode = rnd();
  const focus: FocusPoint =
    mode < 0.1
      ? { ...lens }
      : mode < 0.6
        ? { x: lens.x + (rnd() - 0.5) * 16000, y: lens.y + (rnd() - 0.5) * 16000, z: 0 }
        : { x: lens.x + (rnd() - 0.5) * 16000, y: lens.y + (rnd() - 0.5) * 16000, z: pick([lens.z, lens.z + 2000, Math.round(rnd() * 12000)]) };
  const field = pick([0, 5, 13, 26, 45, 90, 120, 170, Math.round(rnd() * 170)]);
  const segments = pick([BEAM_SEGMENTS, 3, 4, 12, 60]);
  cases++;
  const before = moduleCalls.get(6301) ?? 0;
  const ts = beamShapeTs(lens, focus, field, segments);
  const routed = beamShape(lens, focus, field, segments);
  check(same(routed, ts), `beamShape ${seed}`);
  check((moduleCalls.get(6301) ?? 0) === before + 1, `beamShape ${seed} went to the module`);
  if (ts.spot) spots++;
  if (ts.pools) pooled++;
}

// Timing: a typical beam (lens at 6 m, focus at the floor, 26 degrees, 36 segments)
const typLens: FocusPoint = { x: 0, y: 0, z: 6000 };
const typFocus: FocusPoint = { x: 1200, y: 800, z: 0 };
function timeOf(f: () => unknown): number {
  f();
  const reps = 4000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => beamShapeTs(typLens, typFocus, 26));
const wasmTime = timeOf(() => beamShape(typLens, typFocus, 26));
console.log(`timing, beamShape (36 segments): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`cases ${cases}, with a spot ${spots}, pooling ${pooled}; module handed ${handed} of ${moduleCalls.get(6301) ?? 0} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
if (failures) process.exit(1);
