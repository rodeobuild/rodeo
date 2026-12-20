// Checks units_text.rs (ops 1200 to 1206) against units.ts's ...Ts bodies, to the bit: unit labels, the length and area
// and volume texts (made-up and seeded lengths, every unit name and near miss, zero, -0, NaN, Infinity, the edges of
// the decimal and fraction rules) and parseLength on seeded mixes of the pieces a field takes (numbers, fractions,
// feet and inches marks, unit words and plurals, curly quotes, commas, signs, spaces, Object.prototype names). Where the
// module hands a value over (non-ASCII text, prototype names) the check counts it and does not compare. Feet and inches
// of a number that is not finite (the TypeScript's inchText loops for ever) are skipped, not run. Then the time of both
// sides, warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/unitsWasm.check.ts </dev/null
// (UNITS_ROUNDS seeded cases of each, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { formatArea, formatAreaTs, formatLength, formatLengthTs, formatLengthValue, formatLengthValueTs, formatVolume, formatVolumeTs, lengthSuffix, lengthSuffixTs, parseLength, parseLengthTs, unitLabel, unitLabelTs } from "./units.ts";
import { keyOf } from "./unitSize.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.UNITS_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { compared: 0, handedOver: 0, skipped: 0, notSent: 0 };

/** Runs op on input through the module (strict) and compares with the TypeScript body's answer. */
function compare(op: number, input: unknown[], want: () => unknown, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    // text with a lone surrogate does not cross to WebAssembly (wasm.call gives NO_WASM: the TypeScript reads it)
    else if (/unpaired surrogate/.test((e as Error).message)) counts.notSent++;
    else fail(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const d = differ(got, want());
  if (d) fail(`${label}: ${d}`);
}

const ARCHITECTURAL = new Set(["feet", "feet and inches", "inches"]);
/** The TypeScript's inchText never ends for a number that is not finite (or whose sixteenths are not). */
function hangs(mm: number, units: string | undefined): boolean {
  if (!ARCHITECTURAL.has(keyOf(units))) return false;
  return !Number.isFinite(Math.round((Math.abs(mm) / 25.4) * 16));
}

const UNITS: (string | undefined)[] = [
  undefined, "", "Millimeters", "millimeters", "MILLIMETERS", "Centimeters", "centimetres", "Meters", "metres", "Kilometers", "kilometres",
  "Inches", "inches", "Feet", "feet", "Feet and Inches", "feet and inches", "feet & inches", "Feet & Inches", "yards", "Yards", "miles",
  "Miles", "Bananas", " feet", "feet ", "ft", "mm", "cm", "constructor", "Constructor", "__proto__", "toString", "valueOf", "Mètres", "é",
];
const MM: number[] = [
  0, -0, 1, -1, 0.5, -0.5, 1 / 16, 3 / 32, 25.4, -25.4, 304.8, 12 * 304.8, 1250, 1234.5678, -1234.5678, 1e21, -1e21, 1e-7, -1e-7, 1e-300,
  5e-324, 1e300, 1.7e308, Number.NaN, Infinity, -Infinity, 9 * 25.4 / 16, 999.995, 0.0049999, 0.005, 0.015, 0.025, 1e6, 1e9, 1e12,
];
const MM2: number[] = [0, -0, 1, 99.9, 999.999, 1e3, 1e5 - 1, 1e5, 1e6, 2.5e6, 1e9, 1e12, 9e13, 929030, -5, Number.NaN, Infinity, -Infinity, 1e300];

const pick = <T>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
function randomMm(rnd: () => number): number {
  const x = rnd();
  if (x < 0.1) return pick(rnd, MM);
  if (x < 0.3) return Math.round((rnd() * 20000 - 10000) * 16) / 16;
  if (x < 0.5) return (rnd() - 0.5) * 10 ** Math.floor(rnd() * 24 - 6);
  if (x < 0.7) return Math.round((rnd() * 4000 - 2000) * 100) / 100;
  return (rnd() - 0.5) * 2 * 10 ** (rnd() * 40 - 20);
}
function randomUnits(rnd: () => number): string | undefined {
  if (rnd() < 0.7) return pick(rnd, UNITS);
  const base = pick(rnd, ["millimeters", "centimeters", "meters", "kilometers", "inches", "feet", "feet and inches", "yards", "miles"]);
  return rnd() < 0.5 ? base.toUpperCase() : base.replace(/^./, (c) => c.toUpperCase());
}

// ---- unitLabel, lengthSuffix, formatLengthValue, formatLength, formatArea, formatVolume --------------------------------

for (const units of UNITS) {
  compare(1200, [units], () => unitLabelTs(units), `unitLabel ${JSON.stringify(units)}`);
  compare(1202, [units], () => lengthSuffixTs(units), `lengthSuffix ${JSON.stringify(units)}`);
  for (const mm of MM) {
    if (hangs(mm, units)) {
      counts.skipped++;
      continue;
    }
    compare(1201, [mm, units], () => formatLengthValueTs(mm, units), `formatLengthValue ${mm} ${JSON.stringify(units)}`);
    compare(1203, [mm, units], () => formatLengthTs(mm, units), `formatLength ${mm} ${JSON.stringify(units)}`);
    compare(1204, [mm, units], () => formatAreaTs(mm, units), `formatArea ${mm} ${JSON.stringify(units)}`);
    compare(1205, [mm, units], () => formatVolumeTs(mm, units), `formatVolume ${mm} ${JSON.stringify(units)}`);
  }
  for (const mm2 of MM2) compare(1204, [mm2, units], () => formatAreaTs(mm2, units), `formatArea ${mm2} ${JSON.stringify(units)}`);
}

const rnd = rng(0x51a1);
for (let k = 0; k < ROUNDS; k++) {
  const units = randomUnits(rnd);
  const mm = randomMm(rnd);
  if (hangs(mm, units)) {
    counts.skipped++;
    continue;
  }
  compare(1201, [mm, units], () => formatLengthValueTs(mm, units), `formatLengthValue ${mm} ${JSON.stringify(units)}`);
  compare(1203, [mm, units], () => formatLengthTs(mm, units), `formatLength ${mm} ${JSON.stringify(units)}`);
  compare(1204, [mm, units], () => formatAreaTs(mm, units), `formatArea ${mm} ${JSON.stringify(units)}`);
  compare(1205, [mm, units], () => formatVolumeTs(mm, units), `formatVolume ${mm} ${JSON.stringify(units)}`);
  if (k % 4 === 0) compare(1202, [units], () => lengthSuffixTs(units), `lengthSuffix ${JSON.stringify(units)}`);
  if (k % 4 === 1) compare(1200, [units], () => unitLabelTs(units), `unitLabel ${JSON.stringify(units)}`);
}

// ---- parseLength ---------------------------------------------------------------------------------------------------

const PIECES = [
  "", " ", "\t", "\n", "\u000b", "-", "+", "12", "3.5", ".5", "5.", "0", "00", "007", "1/2", "6 1/2", "6  1/2", "6\u000b1/2", "6 1/2",
  "1/0", "0/0", "2/3/4", "1e3", "0x10", "'", "\"", "’", "”", "′", "″", ",", ".", "mm", "cm", "m", "km", "in", "inch",
  "inches", "ft", "feet", "foot", "yd", "yards", "mi", "miles", "mile", "meters", "metre", "constructor", "x", "Mm", "MM", "mtr",
  "s", "es", "ss", "/", "1 /2", "6 /2", " 1", "1 ", " ", " ", "é", "İ", "﻿", "\ud800",
];
const FIXED_TEXTS = [
  "12'", "12'6\"", "12'-6 1/2\"", "6\"", "1/2\"", "3.5'", "12' 6\"", "18'-9/16\"", "-12'6\"", "+5", "1 1/2yd", "1200mm", "120cm", "1.2m",
  "2in", "2ft", "1,5 m", "  -3.25 ft  ", "constructor", "5 constructor", "5constructors", "5 feet", "5 foots", "5 ss", "5 es", "'", "\"",
  "--5", "+-5", "5 ", "5 ", " 5", "0/5", "1 0/5", "1 1/2 3/4", "1.2.3", "1e3 mm", "Infinity", "NaN", "1e400 m", "1e400 ft",
  "9999999999999999999999 mm", "5’", "5”", "5′ 6″", "5 6'", "5'6 1/2 3/4\"", "5'-", "5'--6\"", "5'-\"", "5\"\"", "5 \"",
  "5m m", "5 m m", "mm", "", " ", "-", "+", "1\u000bmm", "1\nmm",
];
function randomText(rnd: () => number): string {
  if (rnd() < 0.15) return pick(rnd, FIXED_TEXTS);
  const n = 1 + Math.floor(rnd() * 6);
  let s = "";
  for (let i = 0; i < n; i++) s += pick(rnd, PIECES);
  return s;
}
for (const text of FIXED_TEXTS) for (const units of UNITS) compare(1206, [text, units], () => parseLengthTs(text, units), `parseLength ${JSON.stringify(text)} ${JSON.stringify(units)}`);
for (let k = 0; k < ROUNDS; k++) {
  const text = randomText(rnd);
  const units = randomUnits(rnd);
  compare(1206, [text, units], () => parseLengthTs(text, units), `parseLength ${JSON.stringify(text)} ${JSON.stringify(units)}`);
}

// ---- the routed exports themselves ---------------------------------------------------------------------------------

// the routed export (module in use) answers the same as its TypeScript body, and so does the same export through the
// slot once the module is taken away
for (let k = 0; k < 2000; k++) {
  const mm = randomMm(rnd);
  const units = randomUnits(rnd);
  if (hangs(mm, units)) continue;
  if (formatLengthValue(mm, units) !== formatLengthValueTs(mm, units)) fail(`formatLengthValue export ${mm}`);
  if (formatLength(mm, units) !== formatLengthTs(mm, units)) fail(`formatLength export ${mm}`);
  if (unitLabel(units) !== unitLabelTs(units)) fail(`unitLabel export ${JSON.stringify(units)}`);
  if (lengthSuffix(units) !== lengthSuffixTs(units)) fail(`lengthSuffix export ${JSON.stringify(units)}`);
  if (formatArea(mm, units) !== formatAreaTs(mm, units)) fail(`formatArea export ${mm}`);
  if (formatVolume(mm, units) !== formatVolumeTs(mm, units)) fail(`formatVolume export ${mm}`);
  const text = randomText(rnd);
  if (!Object.is(parseLength(text, units), parseLengthTs(text, units))) fail(`parseLength export ${JSON.stringify(text)}`);
}

console.log(`units: ${counts.compared} compared with the module, ${counts.handedOver} handed to the TypeScript, ${counts.skipped} skipped (feet and inches of a number that is not finite), ${counts.notSent} not sent (a lone surrogate)`);

// ---- time: TypeScript against the module, warm ---------------------------------------------------------------------

function warm(f: () => unknown): number {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      f();
      calls++;
    } while (performance.now() - s < 200);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
}
const T_TEXT = "5'-6 1/2\"";
const T_MM = 1934.5678;
const T_UNITS = "Feet and inches";
const rows: [string, () => unknown, () => unknown][] = [
  ["formatLength (feet)", () => formatLengthTs(T_MM, T_UNITS), () => wasm.strict(1203, [T_MM, T_UNITS])],
  ["formatLength (mm)", () => formatLengthTs(T_MM, "millimeters"), () => wasm.strict(1203, [T_MM, "millimeters"])],
  ["formatArea", () => formatAreaTs(T_MM * 1e4, "meters"), () => wasm.strict(1204, [T_MM * 1e4, "meters"])],
  ["parseLength", () => parseLengthTs(T_TEXT, T_UNITS), () => wasm.strict(1206, [T_TEXT, T_UNITS])],
];
for (const [label, ts, mod] of rows) {
  const tsUs = warm(ts) * 1000;
  const modUs = warm(mod) * 1000;
  console.log(`${label}: TypeScript ${tsUs.toFixed(3)} µs, module ${modUs.toFixed(3)} µs (warm)`);
}

for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `unitsWasm: ${failures} failures` : "unitsWasm: all match");
if (failures) process.exit(1);
