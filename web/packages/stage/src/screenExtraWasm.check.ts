// Checks stage.wasm's television (op 2404) and blendAreas (op 2405), in ../rust/src/screen_extra.rs, against televisionTs and
// blendAreasTs in screenShapes.ts, on seeded made-up inputs: flat, CRT and curved CRT televisions at 4:3 and 16:9 and past
// it, sizes from the tool's range, stands, coverage zones shown or not, every reference, angles and multipliers inside and
// outside their limits; blended screens with areas asked for from none to past the most, overshoots inside and outside
// their range and aspects of 0. Bad numbers go to the TypeScript. Compares the routed exports with the TypeScript bodies
// the same to the bit (messages included), and counts the module's answers (a call the module hands back is not an
// answer). Then times the TypeScript against the module for a typical object.
// Run from web/:
//   npx tsx packages/stage/src/screenExtraWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { blendAreas, blendAreasTs, television, televisionTs, type Coverage, type Television, type TvType, type ZoneReference } from "./screenShapes.ts";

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

/** What a call gives: the result, or the error it throws. */
function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

const rnd = prng(0x2404);
const chance = (p: number): boolean => rnd() < p;
const span = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const TYPES: TvType[] = ["flat", "crt", "crtCurved"];
const REFERENCES: ZoneReference[] = ["width", "height", "diagonal"];

function coverageOf(valid: boolean): Coverage {
  return {
    show: chance(0.7),
    reference: pick(REFERENCES),
    maxAngle: valid ? (chance(0.1) ? 90 : span(1, 89)) : pick([0, -5, 90, NaN]),
    near: valid ? (chance(0.2) ? 0 : span(0.1, 3)) : pick([-1, NaN]),
    far: valid ? span(0.5, 9) : pick([0, 0.1, NaN]),
  } as Coverage;
}

function televisionOf(valid: boolean): Television {
  return {
    type: pick(TYPES),
    aspect: valid ? pick([4 / 3, 16 / 9, 16 / 9, span(1, 2)]) : pick([0, 2.4, NaN]),
    diagonal: valid ? span(300, 3000) : pick([0, -10, NaN]),
    stand: chance(0.5),
    coverage: coverageOf(valid),
  };
}

let tvValid = 0;
let tvMessages = 0;
let tvHanded = 0;
const TV_CASES = 2600;
for (let c = 0; c < TV_CASES; c++) {
  const isValid = chance(0.9);
  const t = televisionOf(isValid);
  const before = answers.get(2404) ?? 0;
  const ts = outcome(() => televisionTs(t));
  const routed = outcome(() => television(t));
  const answered = (answers.get(2404) ?? 0) - before;
  if (!same(routed, ts)) check(false, `television case ${c} (${t.type}, aspect ${t.aspect}) differs`);
  if (typeof ts === "string") {
    tvMessages++;
    continue;
  }
  if (answered === 0) {
    tvHanded++;
    continue;
  }
  tvValid++;
}
check(tvValid >= 1000, `at least 1,000 valid televisions compared (${tvValid})`);
console.log(`television: valid compared ${tvValid.toLocaleString("en")}, messages ${tvMessages}, handed to the TypeScript ${tvHanded}, of ${TV_CASES}`);

let blValid = 0;
let blMessages = 0;
let blHanded = 0;
const BL_CASES = 2600;
for (let c = 0; c < BL_CASES; c++) {
  const isValid = chance(0.9);
  const width = isValid ? span(500, 20000) : pick([0, -4, NaN]);
  const height = isValid ? span(300, 9000) : pick([0, NaN]);
  const aspect = isValid ? pick([16 / 9, 2.35, span(0.5, 2.5)]) : pick([0, -1, NaN]);
  const overshoot = isValid ? (chance(0.1) ? 0 : span(0, 60)) : pick([-5, 100, NaN]);
  const asked = isValid ? pick([0, 1, 2, 3, Math.floor(span(1, 80)), 4.4, -2]) : pick([NaN, 2]);
  const before = answers.get(2405) ?? 0;
  const ts = outcome(() => blendAreasTs(width, height, aspect, overshoot, asked));
  const routed = outcome(() => blendAreas(width, height, aspect, overshoot, asked));
  const answered = (answers.get(2405) ?? 0) - before;
  if (!same(routed, ts)) check(false, `blendAreas case ${c} (${width} x ${height}, asked ${asked}) differs`);
  if (typeof ts === "string") {
    blMessages++;
    continue;
  }
  if (typeof ts === "object" && ts !== null && "threw" in ts) continue;
  if (answered === 0) {
    blHanded++;
    continue;
  }
  blValid++;
}
check(blValid >= 1000, `at least 1,000 valid blended screens compared (${blValid})`);
console.log(`blendAreas: valid compared ${blValid.toLocaleString("en")}, messages ${blMessages}, handed to the TypeScript ${blHanded}, of ${BL_CASES}`);

// time the TypeScript against the module for a typical object: a 16:9 flat screen with a stand and a coverage zone
const typical: Television = { type: "flat", aspect: 16 / 9, diagonal: 1200, stand: true, coverage: { show: true, reference: "width", maxAngle: 45, near: 1.5, far: 6 } as Coverage };
{
  const reps = 4000;
  for (let w = 0; w < 2; w++) {
    let t0 = performance.now();
    for (let i = 0; i < reps; i++) televisionTs(typical);
    const tsUs = ((performance.now() - t0) * 1000) / reps;
    t0 = performance.now();
    for (let i = 0; i < reps; i++) television(typical);
    const wasmUs = ((performance.now() - t0) * 1000) / reps;
    if (w === 1) console.log(`timing a flat television with a coverage zone (${reps} calls): TypeScript ${tsUs.toFixed(2)} us, module ${wasmUs.toFixed(2)} us`);
  }
}

console.log(failures === 0 ? "screenExtraWasm.check: all passed" : `screenExtraWasm.check: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
