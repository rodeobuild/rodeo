// Checks stage.wasm (the Rust in ../rust/src/gdt_shapes.rs, module 22, op 2201) against gdtShapes.ts's featureControlFrameTs,
// on seeded made-up frames: every characteristic, tolerances and zones with ASCII and multi-byte text, datums with and
// without conditions, composite and projected frames, heights from 0 to 5 mm, angles, and NaN and Infinity (handed to the
// TypeScript). Compares the routed export with the TypeScript body (the routed call is the module's answer, decoded), and
// counts what the module hands back. Then times the TypeScript against the module for a typical frame.
// Run from web/:
//   npx tsx packages/stage/src/gdtShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { CHARACTERISTICS, featureControlFrame, featureControlFrameTs, type Characteristic, type FeatureControl, type MaterialCondition } from "./gdtShapes.ts";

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

const rnd = prng(22001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;

const IDS: Characteristic[] = CHARACTERISTICS.map((c) => c.id);
const TOLERANCES = ["", "0.1", "0.05 A", "±0.25", "Ø0.5", "ÄÖ", "𝔸𝔹 wide", "12.7"];
const ZONES = ["", "0.5", "12.7 ± 0.2", "Ø6"];
const LETTERS = ["", "A", "B", "CC", "Ä", "𝔸"];
const CONDITIONS: MaterialCondition[] = ["none", "M", "L", "S"];
const HEIGHTS = [0.5, 1, 2.5, 3.2, 5, 0.07, 12, 0, -1, NaN, Infinity];
const ANGLES = [0, Math.PI / 2, -0.3, 1.2, 3.14159, -2.7, NaN];
const COORDS = [0, 250, -400.5, 1500, 3.25, NaN];

function frame(): FeatureControl {
  const datumCount = Math.floor(rnd() * 4);
  return {
    characteristic: chance(0.15) ? "none" : pick(IDS),
    composite: chance(0.3),
    tolerance: pick(TOLERANCES),
    diameter: chance(0.3),
    condition: pick(CONDITIONS),
    statistical: chance(0.2),
    projected: chance(0.25),
    zoneHeight: pick(ZONES),
    projectedOutside: chance(0.4),
    datums: Array.from({ length: datumCount }, () => ({ letter: pick(LETTERS), condition: pick(CONDITIONS) })),
  };
}

let cases = 0;
let nonEmpty = 0;
let nulls = 0;
let handed = 0;
let texts = 0;

const TARGET = 2000;
for (let n = 0; n < 60000 && cases < TARGET; n++) {
  const f = frame();
  const h = chance(0.9) ? pick(HEIGHTS.slice(0, 9)) : pick(HEIGHTS);
  const at = { x: pick(COORDS), y: pick(COORDS) };
  const angle = pick(ANGLES);
  cases++;
  const ts = featureControlFrameTs(f, at, angle, h);
  const routed = featureControlFrame(f, at, angle, h);
  check(same(routed, ts), `featureControlFrame routed ${JSON.stringify([f, at, angle, h])}`);
  if (ts === null) {
    nulls++;
    continue;
  }
  nonEmpty++;
  texts += ts.texts.length;
  if (Number.isFinite(h) && h > 0 && Number.isFinite(angle) && Number.isFinite(at.x) && Number.isFinite(at.y)) {
    // the module's own answer (a flat list) for finite inputs; NaN and Infinity are handed back
    const own = strictOr(2201, [
      CHARACTERISTICS.findIndex((c) => c.id === f.characteristic),
      f.composite ? 1 : 0,
      [...f.tolerance].length,
      f.diameter ? 1 : 0,
      CONDITIONS.indexOf(f.condition),
      f.statistical ? 1 : 0,
      f.projected ? 1 : 0,
      [...f.zoneHeight].length,
      f.projectedOutside ? 1 : 0,
      h,
      at.x,
      at.y,
      angle,
      new Float64Array(f.datums.filter((d) => d.letter).flatMap((d) => [[...d.letter].length, CONDITIONS.indexOf(d.condition)])),
    ]);
    if (own === HANDED) handed++;
  }
}

// a typical frame, timed: a composite frame with a datum pair, a tolerance, a diameter and a projected zone
const typical: FeatureControl = {
  characteristic: "position",
  composite: false,
  tolerance: "0.25 M",
  diameter: true,
  condition: "M",
  statistical: false,
  projected: true,
  zoneHeight: "12",
  projectedOutside: false,
  datums: [
    { letter: "A", condition: "none" },
    { letter: "B", condition: "M" },
  ],
};
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => featureControlFrameTs(typical, { x: 1000, y: 500 }, 0.3, 3.5));
const wasmTime = timeOf(() => featureControlFrame(typical, { x: 1000, y: 500 }, 0.3, 3.5));
check(same(featureControlFrame(typical, { x: 1000, y: 500 }, 0.3, 3.5), featureControlFrameTs(typical, { x: 1000, y: 500 }, 0.3, 3.5)), "the typical frame agrees");
console.log(`timing, featureControlFrame typical (position, diameter, tolerance, datums A and B): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);

console.log(`featureControlFrame: ${cases} cases, ${nonEmpty} frames drawn (${texts} texts), ${nulls} empty, ${handed} module answers handed to TypeScript (finite inputs), failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
