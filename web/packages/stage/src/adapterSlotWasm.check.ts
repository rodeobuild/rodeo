// Checks stage.wasm (the Rust in ../rust, module 13: adapter_slots.rs, ops 1301 and 1302) against adapterSlotShapes.ts's *Ts
// bodies: slotPlaces and slotNames give the same answer to the bit and in the same order, on seeded made-up slots: the
// single, linear and rectangular modes, from and to points that coincide, line up or are apart (and 0 to 900 mm across),
// slot sizes from 0.5 to 200 mm (a zero size is handed back: the check counts that); names from none to 20 characters,
// digit runs with leading zeros, unicode, a line break before the digits, counts from 0 to 30, and taken names. A digit run
// of more than 15 digits is handed back and checked as such. Then times the TypeScript against the module for a typical
// rectangular block and a linear row. Run from web/:
//   npx tsx packages/stage/src/adapterSlotWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { slotNames, slotNamesTs, slotPlaces, slotPlacesTs, type SlotMode } from "./adapterSlotShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty = { places: 0, names: 0 };
const handedCount = { places: 0, names: 0 };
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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(op: number, input: unknown[]): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const r = prng(1301);
const LETTERS = "abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ-";
const UNICODE = ["室", "Ü", "🏠"];
const MODES: SlotMode[] = ["single", "linear", "rect"];
const MODE_CODE: Record<SlotMode, number> = { single: 0, linear: 1, rect: 2 };

function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}
function text(max: number): string {
  const n = Math.floor(r() * (max + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += r() < 0.05 ? UNICODE[Math.floor(r() * UNICODE.length)]! : LETTERS[Math.floor(r() * LETTERS.length)]!;
  return s;
}
function name(): string {
  const pick = r();
  if (pick < 0.1) return "";
  if (pick < 0.3) return `${text(4)}${Math.floor(r() * 30)}`;
  if (pick < 0.4) return `${text(3)}${String(Math.floor(r() * 9)).padStart(3, "0")}`;
  if (pick < 0.45) return `${text(3)}\n${Math.floor(r() * 20)}`;
  if (pick < 0.5) return `  ${text(3)}  `;
  if (pick < 0.55) return `${UNICODE[Math.floor(r() * UNICODE.length)]!}${Math.floor(r() * 12)}`;
  return text(20);
}
function point(near?: Pt): Pt {
  if (near && r() < 0.3) return { x: near.x, y: near.y + num(-900, 900) * (r() < 0.5 ? 0 : 1) };
  return { x: num(-900, 900), y: num(-900, 900) };
}

// slotPlaces: a click, a row or a block from one point toward another, with slot sizes from none to 200 mm
for (let i = 0; i < 500; i++) {
  const mode = MODES[Math.floor(r() * 3)]!;
  const from = point();
  const to = r() < 0.1 ? { ...from } : point(from);
  const width = r() < 0.05 ? 0 : num(0.5, 200);
  const height = r() < 0.05 ? 0 : num(0.5, 200);
  cases++;
  const wire = [MODE_CODE[mode], from.x, from.y, to.x, to.y, width, height];
  const hands = width <= 0 || height <= 0;
  if (hands) handedCount.places++;
  check(handedBy(1301, wire) === hands, `slotPlaces ${i} (${mode}, ${width} by ${height}): handed to TypeScript ${hands ? "not" : "unexpectedly"}`);
  const got = slotPlaces(mode, from, to, width, height);
  const want = slotPlacesTs(mode, from, to, width, height);
  if (want.length > 0) nonEmpty.places++;
  check(same(got, want), `slotPlaces ${i} (${mode}): module and TypeScript differ`);
}

// slotNames: names counted on from a stem, past those taken
for (let i = 0; i < 500; i++) {
  const base = name();
  const count = r() < 0.1 ? 0 : Math.floor(r() * 31);
  const taken = new Set<string>();
  const takenCount = Math.floor(r() * 8);
  for (let k = 0; k < takenCount; k++) taken.add(r() < 0.5 ? `${base.trim()}${Math.floor(r() * 12) + 1}` : text(4));
  cases++;
  const trimmed = base.trim();
  // the TypeScript answers a single free name itself; the module gets the rest
  const direct = count === 1 && trimmed && !taken.has(trimmed);
  const longDigits = /\d{16,}$/.test(trimmed);
  if (!direct && !longDigits) check(!handedBy(1302, [trimmed, count, [...taken]]), `slotNames ${i}: handed to TypeScript`);
  const got = slotNames(base, count, taken);
  const want = slotNamesTs(base, count, taken);
  if (want.length > 0) nonEmpty.names++;
  check(same(got, want), `slotNames ${i} ("${base}", ${count} names, ${taken.size} taken): module and TypeScript differ`);
}

// a digit run of more than 15 digits is handed back (its number is the JavaScript one), and the TypeScript answers it
{
  cases++;
  const long = "CARD1234567890123456";
  check(handedBy(1302, [long, 2, []]), `slotNames: a 16-digit run is handed to TypeScript`);
  handedCount.names++;
  check(same(slotNames(long, 2, new Set()), slotNamesTs(long, 2, new Set())), `slotNames: a 16-digit run matches the TypeScript`);
}

// timing: the TypeScript bodies against the module (through the routed wrappers) for a typical rectangular block and row
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const block = { x: 0, y: 0 };
const blockTo = { x: 300, y: 200 };
const placesRectTs = time(() => slotPlacesTs("rect", block, blockTo, 60, 40), 2000);
const placesRectWasm = time(() => slotPlaces("rect", block, blockTo, 60, 40), 2000);
const placesLinearTs = time(() => slotPlacesTs("linear", block, { x: 900, y: 0 }, 60, 40), 2000);
const placesLinearWasm = time(() => slotPlaces("linear", block, { x: 900, y: 0 }, 60, 40), 2000);
const namesTs = time(() => slotNamesTs("IN", 12, new Set(["IN3"])), 2000);
const namesWasm = time(() => slotNames("IN", 12, new Set(["IN3"])), 2000);

console.log(
  `adapterSlots: cases ${cases}, non-empty slotPlaces ${nonEmpty.places}, slotNames ${nonEmpty.names}, handed (zero sizes ${handedCount.places}, long digit runs ${handedCount.names}), failures ${failures}`,
);
console.log(`timing (ms per call): slotPlaces rect 5x7 TypeScript ${placesRectTs.toFixed(5)}, module ${placesRectWasm.toFixed(5)}`);
console.log(`timing (ms per call): slotPlaces linear 15 TypeScript ${placesLinearTs.toFixed(5)}, module ${placesLinearWasm.toFixed(5)}`);
console.log(`timing (ms per call): slotNames 12 TypeScript ${namesTs.toFixed(5)}, module ${namesWasm.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("adapterSlots: all checks passed");
