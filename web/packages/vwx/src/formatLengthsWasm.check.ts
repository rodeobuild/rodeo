// Checks vwx.wasm's batches of lengths (../rust/src/units_text.rs, ops 1440 and 1441: formatLengths and formatLengthValues)
// against the one-at-a-time functions, on seeded made-up batches (1,000 or more): every units setting the editor can
// hold (metric, feet and inches, inches, yards, miles, the spelling variants, unknown names, names that are
// Object.prototype members, text that is not ASCII), and lengths from zero through negatives, tiny and huge values,
// fractions, sixteenth boundaries and NaN. Each batch is compared with formatLength (formatLengthValue for 1441) called
// one at a time, and with the TypeScript bodies. A batch the module hands to the TypeScript (a prototype or non-ASCII unit
// name, or a feet-and-inches value that is not finite) is counted as handed over, never as a failure. The architectural
// non-finite values are never sent to the TypeScript, which never returns for them (inchText loops on NaN in both
// bodies, as before), so the generator leaves them out of those units. Then times a ruler redraw's labels, one call a
// tick against one batch, in feet and inches and in millimetres. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/formatLengthsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure vwx.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { formatLength, formatLengthTs, formatLengthValue, formatLengths, formatLengthsTs, formatLengthValues, formatLengthValuesTs, lengthSuffix } from "./units.ts";
import { keyOf } from "./unitSize.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const ROUNDS = Number(process.env.BATCH_ROUNDS ?? 1200);
const ARCHITECTURAL = new Set(["feet", "feet and inches", "inches"]);

let failures = 0;
let compared = 0;
let handedOver = 0;
let emptyBatches = 0;
const shown: string[] = [];
function fail(what: string): void {
  failures++;
  if (shown.length < 30) shown.push(what);
}

/** Two values the same to the bit (NaN and -0 included), arrays with the same items in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  return a === b;
}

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

const UNITS: (string | undefined)[] = [
  undefined, "", "Millimeters", "millimeters", "MILLIMETERS", "Centimeters", "centimetres", "Meters", "metres", "Kilometers", "kilometres",
  "Inches", "inches", "Feet", "feet", "Feet and Inches", "feet and inches", "feet & inches", "Feet & Inches", "yards", "Yards", "miles",
  "Miles", "Bananas", " feet", "feet ", "ft", "mm", "cm", "constructor", "Constructor", "__proto__", "toString", "valueOf", "Mètres", "é",
];
/** The units the module hands over whole: a prototype member or text that is not ASCII (units_of's rules). */
function handsOver(units: string | undefined): boolean {
  if (units === undefined || units === "") return false;
  return !/^[\x00-\x7f]*$/.test(units) || ["constructor", "__proto__", "toString", "valueOf"].includes(units.toLowerCase());
}

function randomMm(rnd: () => number, architectural: boolean): number {
  const pick = rnd();
  const magnitude = (c: number): number => (rnd() * 2 - 1) * c;
  if (pick < 0.15) return Math.round(magnitude(20) * 16) / 16 * 25.4; // on sixteenth boundaries
  if (pick < 0.30) return magnitude(1e-9); // tiny
  if (pick < 0.40) return magnitude(1e12); // huge
  if (pick < 0.50) return Math.round(magnitude(3000) * 100) / 100; // fractional millimetres
  if (pick < 0.55) return 0;
  if (pick < 0.58) return Number.NaN;
  if (pick < 0.60 && !architectural) return Number.POSITIVE_INFINITY;
  return magnitude(5000);
}

// ---- batches
for (let r = 0; r < ROUNDS; r++) {
  const rnd = prng(r * 104729 + 7);
  const units = UNITS[Math.floor(rnd() * UNITS.length)];
  const architectural = ARCHITECTURAL.has(keyOf(units));
  const n = Math.floor(rnd() * 41);
  const mms: number[] = [];
  for (let i = 0; i < n; i++) mms.push(randomMm(rnd, architectural));
  if (n === 0) emptyBatches++;
  // a feet-and-inches batch with a value that is not finite: the module hands it over, and the TypeScript would never return
  if (architectural && mms.some((mm) => !Number.isFinite(mm))) continue;

  const mustHandOver = handsOver(units);
  const oneByOne = mms.map((mm) => formatLength(mm, units));
  const oneByOneValue = mms.map((mm) => formatLengthValue(mm, units));
  const wantTs = formatLengthsTs(mms, units);
  const wantValueTs = formatLengthValuesTs(mms, units);
  if (!same(oneByOne, wantTs)) fail(`round ${r} ${JSON.stringify(units)}: formatLength one at a time vs formatLengthsTs`);
  if (!same(oneByOneValue, wantValueTs)) fail(`round ${r} ${JSON.stringify(units)}: formatLengthValue one at a time vs formatLengthValuesTs`);
  if (!same(formatLengthTs(0, units), formatLengthsTs([0], units)[0])) fail(`round ${r}: formatLengthsTs of one`);

  for (const [op, want, call] of [
    [1440, wantTs, (): unknown => wasm.strict(1440, [Float64Array.from(mms), units])],
    [1441, wantValueTs, (): unknown => wasm.strict(1441, [Float64Array.from(mms), units])],
  ] as const) {
    // 1440 reads the units for its suffix before any value; 1441 reads them only for a value, so an empty batch is answered
    const expectHandOver = mustHandOver && (op === 1440 || mms.length > 0);
    let got: unknown;
    try {
      got = call();
    } catch (e) {
      // a non-ASCII unit name is read up front by both ops, so it is handed over even with no value
      if (e instanceof HandedToTypeScript && mustHandOver) {
        handedOver++;
        continue;
      }
      if (e instanceof HandedToTypeScript) fail(`round ${r} op ${op} ${JSON.stringify(units)}: handed over a value it should give`);
      else fail(`round ${r} op ${op} ${JSON.stringify(units)}: threw ${(e as Error).message}`);
      continue;
    }
    if (expectHandOver) fail(`round ${r} op ${op} ${JSON.stringify(units)}: the module gave an answer for a name it should hand over`);
    compared++;
    if (!same(got, want)) fail(`round ${r} op ${op} ${JSON.stringify(units)}: module ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
  }
  // the routed wrappers, end to end
  if (!same(formatLengths(mms, units), oneByOne)) fail(`round ${r} ${JSON.stringify(units)}: formatLengths vs formatLength one at a time`);
  if (!same(formatLengthValues(mms, units), oneByOneValue)) fail(`round ${r} ${JSON.stringify(units)}: formatLengthValues vs formatLengthValue one at a time`);
}

// ---- a ruler redraw: the labels of ~60 ticks. Old: per tick, the units' suffix and an inches value each. New: one
// suffix, one batch of inches. Feet and inches (the inches labels go through formatLengthValue) and millimetres.
const ticks = Array.from({ length: 60 }, (_, i) => (i + 1) * 254 * 0.5);
const time = (f: () => void, reps: number): number => {
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
};
const rulerTimes = (units: string): { perTick: number; batch: number } => {
  const perTick = time(() => {
    for (const mm of ticks) {
      lengthSuffix(units);
      formatLengthValue(mm, "Inches");
    }
  }, 200);
  const batch = time(() => {
    lengthSuffix(units);
    formatLengthValues(ticks, "Inches");
  }, 200);
  return { perTick, batch };
};
const feetTimes = rulerTimes("Feet and Inches");
const metricPerTick = time(() => {
  for (const mm of ticks) formatLength(mm, "Millimeters");
}, 200);
const metricBatch = time(() => formatLengths(ticks, "Millimeters"), 200);
const dataBar = time(() => {
  for (const mm of ticks) formatLength(mm, "Feet and Inches");
}, 200);
const dataBarBatch = time(() => formatLengths(ticks, "Feet and Inches"), 200);

console.log(`formatLengths: ${ROUNDS} batches (${compared} compared with the module, ${handedOver} handed over, ${emptyBatches} empty)`);
console.log(`ruler labels, feet and inches, 60 ticks per redraw: per-tick ${feetTimes.perTick.toFixed(3)} ms, batch ${feetTimes.batch.toFixed(3)} ms`);
console.log(`ruler labels, millimetres, 60 ticks: per-call formatLength ${metricPerTick.toFixed(3)} ms, one batch ${metricBatch.toFixed(3)} ms`);
console.log(`data bar, 60 feet-and-inches values: per-call formatLength ${dataBar.toFixed(3)} ms, one batch ${dataBarBatch.toFixed(3)} ms`);
if (shown.length) console.log(shown.join("\n"));
console.log(`formatLengthsWasm: ${ROUNDS} batches, ${failures} failures`);
if (failures > 0) process.exit(1);
