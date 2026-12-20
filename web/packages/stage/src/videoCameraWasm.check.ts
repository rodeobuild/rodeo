// Checks stage.wasm (the Rust in ../rust/src/video_camera.rs, module 30, op 3001) against cameraPlanTs in videoCameraShapes.ts,
// on seeded made-up inputs: aims across the tool's limits (pan, tilt and roll past their limits too), a tripod, a pedestal
// and no stand, fields of several angles and reaches (none, a zero reach, a negative one), and bad numbers (handed to the
// TypeScript). Compares the routed export with the TypeScript body the same to the bit, and counts the module's answers
// (a call the module hands back is not an answer). Then times the TypeScript against the module for a typical object.
// Run from web/:
//   npx tsx packages/stage/src/videoCameraWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { cameraPlan, cameraPlanTs, STANDS, type Aim, type Stand } from "./videoCameraShapes.ts";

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

// the ones the module answered (not handed back to the TypeScript)
const answers = new Map<number, number>();
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  const out = realCall(op, args as never);
  if (out !== NO_WASM) answers.set(op, (answers.get(op) ?? 0) + 1);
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

/** What a call gives: the plan, or the error it throws. */
function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

const rnd = prng(0x3001);
const chance = (p: number): boolean => rnd() < p;
const span = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function aimOf(valid: boolean): Aim {
  if (!valid) {
    return {
      pan: chance(0.5) ? span(-200, 200) : NaN,
      tilt: span(-200, 200),
      roll: span(-40, 40),
      height: pick([0, NaN, span(0, 3000)]),
    };
  }
  return {
    pan: chance(0.2) ? span(-120, 120) : span(-90, 90),
    tilt: chance(0.2) ? span(-120, 120) : span(-90, 90),
    roll: span(-25, 25),
    height: chance(0.1) ? 0 : span(0, 3000),
  };
}

function pick<T>(xs: readonly T[]): T {
  return xs[Math.floor(rnd() * xs.length)]!;
}

let valid = 0;
let nonEmpty = 0;
let handed = 0;
let threw = 0;
const CASES = 2000;
for (let c = 0; c < CASES; c++) {
  const isValid = chance(0.9);
  const aim = aimOf(isValid);
  const stand: Stand = pick([...STANDS]);
  const across = isValid ? (chance(0.1) ? 0 : span(1, 179)) : pick([NaN, -3, 0, 200]);
  const reach = isValid ? (chance(0.2) ? 0 : chance(0.1) ? -50 : span(10, 20000)) : pick([NaN, 5000]);
  const before = answers.get(3001) ?? 0;
  const ts = outcome(() => cameraPlanTs(aim, stand, across, reach));
  const routed = outcome(() => cameraPlan(aim, stand, across, reach));
  const answered = (answers.get(3001) ?? 0) - before;
  if (!same(routed, ts)) check(false, `case ${c} (${stand}, reach ${reach}) differs: ${JSON.stringify(ts).slice(0, 200)}`);
  if (typeof ts === "object" && ts !== null && "threw" in ts) {
    threw++;
    continue;
  }
  if (answered === 0) {
    handed++;
    continue;
  }
  valid++;
  const p = ts as { stand: unknown[]; standLines: unknown[]; field: unknown };
  if (p.stand.length + p.standLines.length + (p.field === null ? 0 : 1) > 0) nonEmpty++;
}
check(valid >= 1000, `at least 1,000 valid compared (${valid})`);
console.log(`valid compared ${valid.toLocaleString("en")} (non-empty ${nonEmpty.toLocaleString("en")}), handed to the TypeScript ${handed}, TypeScript threw ${threw}, of ${CASES}`);

// the named cases: a tripod and a pedestal at the pickup's usual field, no stand, a zero reach
const level: Aim = { pan: 0, tilt: 0, roll: 0, height: 1500 };
const named: [string, Aim, Stand, number, number][] = [
  ["tripod, level", level, "Tripod", 40, 5000],
  ["pedestal, tilted and panned", { pan: 35, tilt: -20, roll: 7, height: 900 }, "Pedestal", 60, 8000],
  ["no stand, zero reach", { pan: -150, tilt: 95, roll: 30, height: 0 }, "None", 179, 0],
];
for (const [name, aim, stand, across, reach] of named) {
  const ts = outcome(() => cameraPlanTs(aim, stand, across, reach));
  const routed = outcome(() => cameraPlan(aim, stand, across, reach));
  check(same(routed, ts), `named case "${name}" differs`);
  console.log(`named "${name}": ${JSON.stringify(ts).slice(0, 80)}...`);
}

// time the TypeScript against the module for a typical object: a tripod with the field of view
const typical: Aim = { pan: 20, tilt: -15, roll: 2, height: 1600 };
{
  const reps = 20000;
  for (let w = 0; w < 2; w++) {
    let t0 = performance.now();
    for (let i = 0; i < reps; i++) cameraPlanTs(typical, "Tripod", 40, 5000);
    const tsUs = ((performance.now() - t0) * 1000) / reps;
    t0 = performance.now();
    for (let i = 0; i < reps; i++) cameraPlan(typical, "Tripod", 40, 5000);
    const wasmUs = ((performance.now() - t0) * 1000) / reps;
    if (w === 1) console.log(`timing a tripod camera plan (${reps} calls): TypeScript ${tsUs.toFixed(2)} us, module ${wasmUs.toFixed(2)} us`);
  }
}

console.log(failures === 0 ? "videoCameraWasm.check: all passed" : `videoCameraWasm.check: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
