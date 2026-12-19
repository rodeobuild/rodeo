// Checks stage.wasm (the Rust in ../rust/src/beam_loads.rs, module 42, op 4201) against loadBeam.ts's solveBeamTs, on seeded
// made-up beams: lengths from a few hundred mm to 12 m, none to five supports (some outside the beam, some together), none to
// six point loads (some outside, some at a support), uniform loads from none to 40 kg a metre, and bad lengths (no length,
// NaN), which both bodies refuse with the same message. A beam whose supports don't hold it is handed to the TypeScript, which
// throws its message: both must throw the same. Compares the routed export with the TypeScript body, the same to the bit,
// and counts the module's answers and its hand-offs (through wasm.call). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/loadBeamWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { solveBeam, solveBeamTs, type PointLoad } from "./loadBeam.ts";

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

/** The answer, or the message it throws. */
function outcome(f: () => unknown): { ok: unknown } | { err: string } {
  try {
    return { ok: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}

const rnd = prng(42001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const between = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const TARGET = 1500;

function beamCase(): { length: number; supports: number[]; loads: PointLoad[]; udl: number; valid: boolean } {
  const valid = chance(0.9);
  const length = valid ? Math.round(between(300, 12000)) : pick([0, -5, NaN]);
  const span = Number.isFinite(length) ? Math.max(length, 1) : 1000;
  const nSup = pick([0, 1, 2, 2, 3, 4, 5]);
  const supports: number[] = [];
  for (let k = 0; k < nSup; k++) {
    supports.push(valid ? Math.round(between(-300, span + 300)) : pick([NaN, 0, span]));
  }
  if (valid && nSup >= 2 && chance(0.1)) supports[1] = supports[0]!; // two supports at one place
  const nLoads = pick([0, 1, 2, 3, 4, 6]);
  const loads: PointLoad[] = [];
  for (let k = 0; k < nLoads; k++) {
    loads.push({
      atMm: valid ? (chance(0.15) ? pick([-200, span + 200]) : Math.round(between(0, span))) : pick([NaN, 0]),
      kg: valid ? Math.round(between(0, 900) * 10) / 10 : pick([NaN, 0]),
    });
  }
  const udl = valid ? pick([0, 0.5, 3.25, 12, 40]) : pick([NaN, -2]);
  return { length, supports, loads, udl, valid };
}

let cases = 0;
let validCompared = 0;
let answered = 0;
let threw = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const c = beamCase();
  cases++;
  const before = moduleCalls.get(4201) ?? 0;
  const ts = outcome(() => solveBeamTs(c.length, c.supports, c.loads, c.udl));
  const routed = outcome(() => solveBeam(c.length, c.supports, c.loads, c.udl));
  check(same(routed, ts), `solveBeam ${JSON.stringify(c)}`);
  check((moduleCalls.get(4201) ?? 0) === before + 1 || c.length > 0 === false, "solveBeam went to the module");
  if ("err" in ts) threw++;
  else answered++;
  if (c.valid && Number.isFinite(c.length) && c.length > 0 && c.supports.every(Number.isFinite) && c.loads.every((p) => Number.isFinite(p.atMm) && Number.isFinite(p.kg)) && Number.isFinite(c.udl)) validCompared++;
}

const typicalSupports = [0, 6000];
const typicalLoads: PointLoad[] = [
  { atMm: 1500, kg: 200 },
  { atMm: 3000, kg: 200 },
  { atMm: 4500, kg: 200 },
];
const reps = 300;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => solveBeamTs(6000, typicalSupports, typicalLoads, 5));
const wasmTime = timeOf(() => solveBeam(6000, typicalSupports, typicalLoads, 5));
check(same(solveBeam(6000, typicalSupports, typicalLoads, 5), solveBeamTs(6000, typicalSupports, typicalLoads, 5)), "the typical beam agrees");
console.log(`cases ${cases}, beams answered ${answered}, refused or thrown ${threw}, valid compared ${validCompared}, module handed ${handed} of ${moduleCalls.get(4201) ?? 0} calls`);
console.log(`timing, solveBeam typical (6 m, two supports, three 200 kg loads, 5 kg/m): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
