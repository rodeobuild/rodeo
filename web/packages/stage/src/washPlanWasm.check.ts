// Checks stage.wasm (the Rust in ../rust, module 3 op 305: wash_plan.rs) against washPlan.ts's TypeScript body (planWashTs),
// the same values to the bit, on seeded made-up wash specs: every catalogue type and an unknown one, widths and depths from
// nothing to 16 m by 12 m, pipes above and below the area, lenses below the focus plane (the empty plan), overlaps from 0 to
// 0.9, McCandless and straight-on, several colours. The TypeScript reference is computed with stage.wasm switched off, so
// its predicted light is the TypeScript alone. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/washPlanWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { DEFAULT_TYPE, FIXTURE_TYPES, FOCUS_PLANE_MM, fixtureType } from "./fixture.ts";
import { gelBrightness } from "./photometry.ts";
import { planWashTs, type WashSpec } from "./washPlan.ts";
import { GELS } from "./gels.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

const COLORS = [...GELS.map((g) => g.code), GELS[0].hex, `${GELS[1].code}+${GELS[2].code}`, "#ff8800", "#ffffff", "", "not a colour"];
const TYPE_KEYS = [...FIXTURE_TYPES.map((t) => t.key), "no such type"];

/** The module's input, as planWash's wrapper builds it: the spec's numbers, the catalogue type, each colour's brightness, the colours. */
function wireOf(spec: WashSpec): unknown[] {
  const type = fixtureType(spec.typeKey) ?? fixtureType(DEFAULT_TYPE)!;
  return [
    spec.width,
    spec.depth,
    spec.upFront,
    spec.hangUp,
    spec.heightMm,
    spec.planeMm,
    spec.overlap,
    spec.mccandless ? 1 : 0,
    type.beamDeg,
    type.fieldDeg,
    type.lumens,
    type.watts,
    type.weightKg,
    gelBrightness(spec.color),
    gelBrightness(spec.color2),
    spec.color,
    spec.color2,
  ];
}

// The made-up specs, made once.
const specs: WashSpec[] = [];
for (let seed = 1; seed <= 1500; seed++) {
  const rand = prng(seed * 104729);
  const r = (a: number, b: number) => a + rand() * (b - a);
  specs.push({
    typeKey: TYPE_KEYS[Math.floor(rand() * TYPE_KEYS.length)],
    width: rand() < 0.08 ? 0 : r(0, 16000),
    depth: rand() < 0.08 ? 0 : r(0, 12000),
    upFront: r(-3000, 4000),
    hangUp: r(1000, 12000),
    heightMm: rand() < 0.1 ? r(0, 1500) : r(3000, 9000),
    planeMm: rand() < 0.3 ? FOCUS_PLANE_MM : r(0, 1700),
    overlap: rand() < 0.1 ? 0 : rand() < 0.05 ? 1 : r(0, 0.9),
    color: COLORS[Math.floor(rand() * COLORS.length)],
    color2: COLORS[Math.floor(rand() * COLORS.length)],
    position: "",
    purpose: "",
    startUnit: 1,
    startChannel: 1,
    oneChannelPerCell: rand() < 0.5,
    mccandless: rand() < 0.3,
  });
}

// 1. The TypeScript reference, with stage.wasm off
await wasm.use(null);
const want = specs.map((s) => planWashTs(s));

// 2. The module, against the reference
await wasm.use(bytes);
specs.forEach((s, i) => {
  cases++;
  if (want[i].fixtures.length > 0) nonEmpty++;
  const got = strictOr(305, wireOf(s));
  if (got === HANDED) handed++;
  else check(same(got, want[i]), `planWash case ${i + 1}`);
});

// 3. Timing: a 12 m by 8 m pool of the default type, straight on, the TypeScript first (module off), then the module
const timeSpec: WashSpec = { ...specs[0], typeKey: DEFAULT_TYPE, width: 12000, depth: 8000, upFront: -1000, hangUp: 6000, heightMm: 6000, planeMm: FOCUS_PLANE_MM, overlap: 0.3, mccandless: false, color: "#ff8800", color2: "#ffffff" };
const timeIt = (f: () => unknown, reps: number): number => {
  f();
  const t0 = performance.now();
  for (let n = 0; n < reps; n++) f();
  return (performance.now() - t0) / reps;
};
await wasm.use(null);
const tsMs = timeIt(() => planWashTs(timeSpec), 50);
await wasm.use(bytes);
const modMs = timeIt(() => strictOr(305, wireOf(timeSpec)), 50);
check(strictOr(305, wireOf(timeSpec)) !== NO_WASM, "the timing spec is answered by the module");

console.log(`planWash: ${cases} cases, ${nonEmpty} with fixtures, ${handed} handed, ${failures} failures`);
console.log(`timing: planWash (12 m by 8 m, default type) TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);
if (failures > 0) process.exitCode = 1;
