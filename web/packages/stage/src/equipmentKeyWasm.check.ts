// Checks stage.wasm (the Rust in ../rust/src/equipment_key.rs, module 31, op 3101) against keyDrawingTs in
// equipmentKeyShapes.ts, on seeded made-up rows: every kind of row (a title, headers, items with and without a device
// thumbnail, totals, sections, summaries with and without a swatch, notes), all four corners, the border on and off,
// swatches on and off, text heights from the tool's range, and bad numbers (handed to the TypeScript). Compares the
// routed export with the TypeScript body the same to the bit (texts, rules, border, glyphs and swatches), and counts the
// module's answers (a call the module hands back is not an answer). Then times the TypeScript against the module for a
// typical key.
// Run from web/:
//   npx tsx packages/stage/src/equipmentKeyWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { keyDrawing, keyDrawingTs, type KeyCorner, type KeyRow } from "./equipmentKeyShapes.ts";
import type { Instrument } from "./lightingDeviceShapes.ts";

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

/** What a call gives: the drawing, or the error it throws. */
function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

const rnd = prng(0x3101);
const chance = (p: number): boolean => rnd() < p;
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const CORNERS: KeyCorner[] = ["tl", "bl", "tr", "br"];
const NAMES = ["Source Four 19°", "Fresnel", "Par 64 CP62", "Ünïcode", "LED Bar", "Follow Spot", "A", ""];
/** A made-up device, standing in for an instrument's outline (the TypeScript only passes it on). */
const device = (n: number): Instrument => ({ name: `device ${n}`, shape: n } as unknown as Instrument);

function rowsOf(): KeyRow[] {
  const rows: KeyRow[] = [];
  const n = Math.floor(rnd() * 12);
  if (chance(0.7)) rows.push({ kind: "title", text: pick(["Equipment Key", "Lights", "", "Front of house, plot 2"]) });
  if (chance(0.7)) rows.push({ kind: "headers" });
  for (let i = 0; i < n; i++) {
    const roll = rnd();
    if (roll < 0.35) rows.push({ kind: "item", name: pick(NAMES), count: Math.floor(rnd() * 120), glyph: chance(0.5) ? device(i) : undefined });
    else if (roll < 0.45) rows.push({ kind: "total", count: Math.floor(rnd() * 400) });
    else if (roll < 0.55) rows.push({ kind: "section", text: pick(["Colors", "Gobos", "Circuits", ""]) });
    else if (roll < 0.8) rows.push({ kind: "summary", name: pick(NAMES), count: Math.floor(rnd() * 30), swatch: chance(0.5) });
    else rows.push({ kind: "note", name: "Position Height", value: pick(["3.5 m", "Varies", "12'-6\""]) });
  }
  return rows;
}

let valid = 0;
let nonEmpty = 0;
let handed = 0;
let threw = 0;
const CASES = 2000;
for (let c = 0; c < CASES; c++) {
  const isValid = chance(0.92);
  const rows = rowsOf();
  const height = isValid ? 60 + rnd() * 500 : pick([NaN, Infinity, 100]);
  const corner = pick(CORNERS);
  const swatch = chance(0.6);
  const border = chance(0.5);
  const before = answers.get(3101) ?? 0;
  const ts = outcome(() => keyDrawingTs(rows, height, corner, swatch, border));
  const routed = outcome(() => keyDrawing(rows, height, corner, swatch, border));
  const answered = (answers.get(3101) ?? 0) - before;
  if (!same(routed, ts)) check(false, `case ${c} (${rows.length} rows, ${corner}) differs`);
  if (typeof ts === "object" && ts !== null && "threw" in ts) {
    threw++;
    continue;
  }
  if (answered === 0) {
    handed++;
    continue;
  }
  valid++;
  if ((ts as { texts: unknown[] }).texts.length > 0) nonEmpty++;
}
check(valid >= 1000, `at least 1,000 valid compared (${valid})`);
console.log(`valid compared ${valid.toLocaleString("en")} (non-empty ${nonEmpty.toLocaleString("en")}), handed to the TypeScript ${handed}, TypeScript threw ${threw}, of ${CASES}`);

// named cases: a full key in each corner with a border and swatches, and an empty key
const full: KeyRow[] = [
  { kind: "title", text: "Front of House" },
  { kind: "headers" },
  { kind: "item", name: "Source Four 19°", count: 24, glyph: device(1) },
  { kind: "item", name: "Fresnel", count: 6 },
  { kind: "total", count: 30 },
  { kind: "section", text: "Colors" },
  { kind: "summary", name: "R99", count: 12, swatch: true },
  { kind: "summary", name: "L201", count: 3, swatch: false },
  { kind: "section", text: "Circuits" },
  { kind: "summary", name: "1-12", count: 12, swatch: false },
  { kind: "note", name: "Position Height", value: "Varies" },
];
for (const corner of CORNERS) {
  const ts = keyDrawingTs(full, 150, corner, true, true);
  const routed = keyDrawing(full, 150, corner, true, true);
  check(same(routed, ts), `named key in corner ${corner} differs`);
}
check(same(keyDrawing([], 100, "tl", true, true), keyDrawingTs([], 100, "tl", true, true)), "an empty key differs");
console.log(`named: a full key in four corners, and an empty key, compared`);

// time the TypeScript against the module for a typical key: eleven rows, a border and swatches
{
  const reps = 20000;
  for (let w = 0; w < 2; w++) {
    let t0 = performance.now();
    for (let i = 0; i < reps; i++) keyDrawingTs(full, 150, "tl", true, true);
    const tsUs = ((performance.now() - t0) * 1000) / reps;
    t0 = performance.now();
    for (let i = 0; i < reps; i++) keyDrawing(full, 150, "tl", true, true);
    const wasmUs = ((performance.now() - t0) * 1000) / reps;
    if (w === 1) console.log(`timing an eleven-row key (${reps} calls): TypeScript ${tsUs.toFixed(2)} us, module ${wasmUs.toFixed(2)} us`);
  }
}

console.log(failures === 0 ? "equipmentKeyWasm.check: all passed" : `equipmentKeyWasm.check: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
