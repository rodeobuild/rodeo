// Checks building.wasm (the Rust in ../rust, module 7: sheet_border.rs, op 701) against sheetBorderShapes.ts's TypeScript
// body (sheetBorderTs): the same values to the bit, on seeded made-up sheets: every fit, crop, flag and choice, margins
// zero and negative, sheets with no room, grids of none, one and many zones, zone counts left to Rodeo, title blocks of
// every factor (none, one, too big), empty and padded texts, and the TypeScript's refusals. Also checks the routed export
// (sheetBorder) and times the TypeScript against the module for a typical sheet. Run from web/:
//   npx tsx packages/building/src/sheetBorderWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { sheetBorder, sheetBorderTs, SHEET_SIZES, type SheetBorder, type TitleBlock } from "./sheetBorderShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let refused = 0;
let handed = 0;
let skipped = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** The TypeScript's answer, or undefined when it throws (the case is then left out: the TypeScript has no answer). */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

const TEXTS = ["", "   ", "PROJECT ONE", "Ground floor plan", "R. Tester", "2026-12-19", "1:100", "A-101", "  padded  ", "x".repeat(60)];
const FACTORS = [0, -1, 0.5, 1, 1.5, 2, 3, 50];
const MARGINS = [0, 5, 12.5, 25, 10, 0, 7.25];
/** the margins a sheet is refused for: rare, so most made-up sheets have a frame to draw */
const BAD_MARGIN = -3;

function randomTitle(rand: () => number): TitleBlock {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  return {
    factor: pick(FACTORS),
    project: pick(TEXTS),
    sheetTitle: pick(TEXTS),
    drawnBy: pick(TEXTS),
    date: pick(TEXTS),
    scale: pick(TEXTS),
    sheetNumber: pick(TEXTS),
  };
}

function randomSheet(rand: () => number): SheetBorder {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const sizes = SHEET_SIZES.map((s) => ({ width: s.width, height: s.height }));
  const size = rand() < 0.6 ? pick(sizes) : { width: pick([0, -5, 120, 420, 900, 2000]), height: pick([0, -5, 90, 297, 700]) };
  const flag = () => rand() < 0.5;
  const margin = () => (rand() < 0.03 ? BAD_MARGIN : pick(MARGINS));
  return {
    width: size.width,
    height: size.height,
    fit: pick(["outer", "inner"] as const),
    margins: { left: margin(), right: margin(), top: margin(), bottom: margin() },
    across: pick([0, 0, 1, 2, 5, 9, 33, 120, -2]),
    down: pick([0, 0, 1, 3, 7, 26, 101, -1]),
    lettersFrom: pick(["top", "bottom"] as const),
    numbersFrom: pick(["left", "right"] as const),
    labelSize: pick([0, 1.5, 2.5, 3.5, 5]),
    markerLength: pick([0, 3, 8, 12, 40, -4]),
    showGrids: flag(),
    extensions: flag(),
    crop: pick(["none", "crops", "outline", "both"] as const),
    hideBorder: rand() < 0.2,
    titleBlock: rand() < 0.4 ? null : randomTitle(rand),
  };
}

// a seeded run of made-up sheets
const rand = prng(20261219);
const answers: Record<string, number> = {};
for (let n = 0; n < 1500; n++) {
  const sheet = randomSheet(rand);
  cases++;
  const got = strictOr(701, [sheet]);
  const want = tsOr(() => sheetBorderTs(sheet));
  if (got === HANDED) {
    handed++;
    if (handed <= 3) console.log(`handed to the TypeScript: ${JSON.stringify(sheet)}`);
    continue;
  }
  if (want === undefined) {
    skipped++;
    continue;
  }
  check(same(got, want), `sheetBorder case ${n} agrees with the TypeScript`);
  const routed = sheetBorder(sheet);
  check(same(routed, want), `sheetBorder (routed) case ${n} agrees with the TypeScript`);
  if (typeof want === "string") {
    refused++;
    answers[want] = (answers[want] ?? 0) + 1;
  } else {
    nonEmpty++;
  }
}

// the TypeScript's own refusals, in order: a value it cannot take the way it does is handed over, not answered here
const base: SheetBorder = {
  width: 297,
  height: 210,
  fit: "inner",
  margins: { left: 10, right: 10, top: 10, bottom: 10 },
  across: 0,
  down: 0,
  lettersFrom: "top",
  numbersFrom: "left",
  labelSize: 3,
  markerLength: 6,
  showGrids: true,
  extensions: true,
  crop: "both",
  hideBorder: false,
  titleBlock: { factor: 1, project: "PROJECT", sheetTitle: "PLAN", drawnBy: "DT", date: "2026", scale: "1:50", sheetNumber: "A1" },
};
const refusals: SheetBorder[] = [
  { ...base, margins: { ...base.margins, left: -1 } },
  { ...base, width: 0 },
  { ...base, margins: { left: 300, right: 10, top: 10, bottom: 10 } },
  { ...base, across: 500 },
  { ...base, titleBlock: { ...base.titleBlock!, factor: 0 } },
  { ...base, titleBlock: { ...base.titleBlock!, factor: 50 } },
];
for (const sheet of refusals) {
  cases++;
  const got = strictOr(701, [sheet]);
  const want = sheetBorderTs(sheet);
  if (got === HANDED) {
    handed++;
    continue;
  }
  check(same(got, want), `refusal agrees with the TypeScript: ${String(want).slice(0, 40)}`);
  refused++;
}

// inputs the module hands to the TypeScript, which answers them as it always has
const handOff: SheetBorder[] = [
  { ...base, labelSize: "3" as unknown as number },
  { ...base, titleBlock: { ...base.titleBlock!, project: undefined as unknown as string } },
  { ...base, width: Number.NaN },
];
for (const sheet of handOff) {
  cases++;
  const got = strictOr(701, [sheet]);
  const want = tsOr(() => sheetBorderTs(sheet));
  if (got === HANDED) {
    handed++;
    continue;
  }
  if (want === undefined) {
    skipped++;
    continue;
  }
  check(same(got, want), "a hand-off case agrees with the TypeScript");
}

// time a typical sheet: an A1 with its title block, grids, extensions and crosses, zones left to Rodeo
const typical: SheetBorder = { ...base, width: 841, height: 594, labelSize: 4, markerLength: 8, titleBlock: { ...base.titleBlock!, factor: 1.5 } };
const reps = 2000;
function timeOf(f: () => unknown): number {
  let best = Number.POSITIVE_INFINITY;
  for (let round = 0; round < 5; round++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) f();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}
const tsSheet = timeOf(() => sheetBorderTs(typical));
const wasmSheet = timeOf(() => wasm.call(701, [typical]));
const tsWall = (tsSheet * 1000).toFixed(1);
const wasmWall = (wasmSheet * 1000).toFixed(1);
const plan = sheetBorderTs(typical);
const sheetCounts =
  typeof plan === "string"
    ? plan
    : `${plan.heavy.length} heavy, ${plan.outlines.length} outlines, ${plan.lines.length} lines, ${plan.texts.length} texts`;
console.log(`sheetBorder: ${cases} sheets checked (${nonEmpty} with a plan, ${refused} refused, ${handed} handed to the TypeScript, ${skipped} with no TypeScript answer); refusals ${JSON.stringify(answers)}`);
console.log(`timing, A1 with title block, grids and crosses (${sheetCounts}): sheetBorder ${tsWall} µs TypeScript, ${wasmWall} µs module`);
console.log(failures ? `${failures} failures` : `sheet border: all ${cases} sheets agree with the TypeScript`);
process.exit(failures ? 1 : 0);
