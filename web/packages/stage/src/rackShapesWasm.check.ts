// Checks stage.wasm (the Rust in ../rust/src/rack_shapes.rs, module 6, ops 601 to 606) against the *Ts bodies in
// rackShapes.ts: frameFront, firstFreeSlot, firstFreeUnit, rackDrawing, the frame's inner dividers (frameSolid) and leanBack
// (through equipmentSolid, slotsSolid and frameSolid), on seeded made-up racks: four-post, two-post, console and enclosure
// with their options, frames and trays with 0 to 12 across and 1 to 8 up, fractional-looking counts, power supplies on either
// side, slot runs in either direction with taken sets, and unit fills against taken pieces. Each routed export is compared
// with its TypeScript body to the bit and in key order (NaN and -0 included). The module's own answer comes from
// wasm.strict: a hand-off is counted, not compared. A few bad inputs (an infinite count or too many slots) must throw the
// same message in both bodies. Then times the TypeScript against the module for a typical rack.
// Run from web/:
//   npx tsx packages/stage/src/rackShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  EAR,
  FRAME_TYPES,
  PSU_SIDES,
  RACK_STYLES,
  SLOT_DIRECTIONS,
  equipmentSolid,
  equipmentSolidTs,
  firstFreeSlot,
  firstFreeSlotTs,
  firstFreeUnit,
  firstFreeUnitTs,
  frameFront,
  frameFrontTs,
  frameSolid,
  frameSolidTs,
  rackDrawing,
  rackDrawingTs,
  slotsSolid,
  slotsSolidTs,
  type FaceRect,
  type RackSize,
  type RackStyle,
  type FrameType,
  type PsuSide,
  type SlotDirection,
} from "./rackShapes.ts";
import { RACK_UNIT } from "./rackRulerShapes.ts";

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

// The module's own answer: wasm.strict runs it and throws HandedToTypeScript when it hands the input back. Counted per op.
const answered: Record<number, number> = {};
const handed: Record<number, number> = {};
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]): unknown => {
  try {
    const out = wasm.strict(op, args as never);
    answered[op] = (answered[op] ?? 0) + 1;
    return out;
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed[op] = (handed[op] ?? 0) + 1;
      return NO_WASM;
    }
    throw err;
  }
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

/** Two results the same to the bit, in the same key order (NaN and -0 included). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Runs f, and gives its result or the error's message. */
function outcome<T>(f: () => T): { ok: true; value: T } | { ok: false; message: string } {
  try {
    return { ok: true, value: f() };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const between = (r: () => number, lo: number, hi: number): number => lo + r() * (hi - lo);
const wholeBetween = (r: () => number, lo: number, hi: number): number => Math.floor(lo + r() * (hi - lo + 1));

/** A made-up rack: any of the four styles, with sizes from the rack tools' ranges, and sometimes a zero or a fraction. */
function rackOf(r: () => number): RackSize {
  const style = pick<RackStyle>(r, RACK_STYLES);
  return {
    style,
    units: r() < 0.05 ? 0 : wholeBetween(r, 1, 48),
    enclosureHeight: between(r, 300, 2200),
    opening: r() < 0.6 ? pick(r, [254, 482.6, 584.2, 609.6]) : between(r, 100, 700),
    depth: between(r, 200, 1000),
    postWidth: between(r, 10, 60),
    postDepth: r() < 0.2 ? 0 : between(r, 10, 80),
    top: r() < 0.5 ? 0 : between(r, 0, 100),
    base: r() < 0.5 ? 0 : between(r, 0, 200),
    slope: r() < 0.4 ? 0 : between(r, 0, 45),
    panel: between(r, 5, 40),
  };
}

const bothOf = <T,>(name: string, routed: () => T, ts: () => T, what: string): void => {
  const a = outcome(routed);
  const b = outcome(ts);
  check(same(a, b), `${name} ${what}: routed ${JSON.stringify(a)} vs TypeScript ${JSON.stringify(b)}`);
};

// counts of valid cases each builder compared with its module answer
const compared: Record<string, number> = { frameFront: 0, firstFreeSlot: 0, firstFreeUnit: 0, rackDrawing: 0, frameDividers: 0, leanBack: 0 };

// frameFront and the frame's slots: 1,200 valid frames
const frames: { width: number; height: number; across: number; up: number; psus: number; side: PsuSide; psuSize: number; slots: FaceRect[]; psuRects: FaceRect[] }[] = [];
for (let k = 0; k < 1200; k++) {
  const r = prng(0xf1a + k * 7919);
  const width = pick(r, [482.6, 584.2, 609.6, 254, 300, 600, 180 + r() * 500]);
  const height = r() < 0.5 ? wholeBetween(r, 1, 48) * RACK_UNIT : between(r, 20, 800);
  const across = r() < 0.1 ? between(r, 0, 12) : wholeBetween(r, 0, 12);
  const up = r() < 0.1 ? between(r, 0, 8) : wholeBetween(r, 0, 8);
  const psus = r() < 0.15 ? between(r, -1, 3) : wholeBetween(r, 0, 3);
  const side = pick<PsuSide>(r, PSU_SIDES);
  const psuSize = r() < 0.2 ? 0 : between(r, 10, 100);
  const before = answered[601] ?? 0;
  bothOf("frameFront", () => frameFront(width, height, across, up, psus, side, psuSize), () => frameFrontTs(width, height, across, up, psus, side, psuSize), `case ${k}`);
  const got = frameFront(width, height, across, up, psus, side, psuSize);
  if ((answered[601] ?? 0) > before) compared.frameFront!++;
  frames.push({ width, height, across, up, psus, side, psuSize, slots: got.slots, psuRects: got.psus });
}

// firstFreeSlot: 2,400 valid searches
for (let k = 0; k < 2400; k++) {
  const r = prng(0x51d + k * 104729);
  const across = wholeBetween(r, 1, 12);
  const up = wholeBetween(r, 1, 8);
  const taken = new Set<number>();
  const busy = wholeBetween(r, 0, Math.min(across * up, 20));
  for (let i = 0; i < busy; i++) taken.add(wholeBetween(r, 1, across * up));
  const count = r() < 0.1 ? r() * -3 : r() < 0.05 ? NaN : wholeBetween(r, 1, 6);
  const direction = pick<SlotDirection>(r, SLOT_DIRECTIONS);
  const before = answered[602] ?? 0;
  bothOf("firstFreeSlot", () => firstFreeSlot(across, up, taken, count, direction), () => firstFreeSlotTs(across, up, taken, count, direction), `case ${k}`);
  if ((answered[602] ?? 0) > before) compared.firstFreeSlot!++;
}

// firstFreeUnit: 2,400 valid fills
for (let k = 0; k < 2400; k++) {
  const r = prng(0xf1b + k * 15485863);
  const rackUnits = r() < 0.05 ? 0 : wholeBetween(r, 1, 48);
  const taken = Array.from({ length: wholeBetween(r, 0, 12) }, () => ({ u: r() < 0.05 ? 0 : wholeBetween(r, 1, 48), units: r() < 0.1 ? 0 : between(r, 0.5, 4) }));
  const units = r() < 0.1 ? 0.5 : r() < 0.05 ? NaN : wholeBetween(r, 1, 4);
  const before = answered[603] ?? 0;
  bothOf("firstFreeUnit", () => firstFreeUnit(rackUnits, taken, units), () => firstFreeUnitTs(rackUnits, taken, units), `case ${k}`);
  if ((answered[603] ?? 0) > before) compared.firstFreeUnit!++;
}

// rackDrawing: 1,200 racks in each style with random options
for (let k = 0; k < 1200; k++) {
  const r = prng(0xd7a + k * 611953);
  const rack = rackOf(r);
  const options = { rails: r() < 0.5, sidePanels: r() < 0.5, frontDoor: r() < 0.5, rearDoor: r() < 0.5 };
  const before = answered[604] ?? 0;
  bothOf("rackDrawing", () => rackDrawing(rack, options), () => rackDrawingTs(rack, options), `case ${k} ${JSON.stringify(rack.style)}`);
  if ((answered[604] ?? 0) > before) compared.rackDrawing!++;
}

// frameSolid (its dividers and the leaned faces) and slotsSolid, equipmentSolid (the leaning): valid inputs
for (let k = 0; k < 2400; k++) {
  const r = prng(0x50d + k * 393241);
  const usable = frames.filter((x) => x.slots.length > 0);
  const f = usable[k % usable.length]!;
  const type = pick<FrameType>(r, FRAME_TYPES);
  const depth = between(r, 50, 800);
  const slope = r() < 0.5 ? 0 : between(r, 0, 45);
  const door = r() < 0.5;
  const slots = r() < 0.5 ? f.slots : f.slots.slice(0, Math.max(1, Math.floor(f.slots.length / 2)));
  const beforeDiv = answered[605] ?? 0;
  bothOf("frameSolid", () => frameSolid(type, f.width, f.height, depth, f.psuRects, door, slope, slots), () => frameSolidTs(type, f.width, f.height, depth, f.psuRects, door, slope, slots), `case ${k}`);
  if ((answered[605] ?? 0) > beforeDiv) compared.frameDividers!++;
  const racked = r() < 0.8;
  const width = between(r, 100, 600);
  const height = between(r, 10, 600);
  const eq = { w: width, h: height, d: depth, racked, slope, ear: r() < 0.5 ? EAR : 0 };
  bothOf("equipmentSolid", () => equipmentSolid(eq.w, eq.h, eq.d, eq.racked, eq.slope, eq.ear), () => equipmentSolidTs(eq.w, eq.h, eq.d, eq.racked, eq.slope, eq.ear), `case ${k}`);
  const rects = slots.map((rect, i) => ({ rect, rear: i % 3 === 0 }));
  const panel = r() < 0.5;
  bothOf("slotsSolid", () => slotsSolid(rects, depth, panel, slope), () => slotsSolidTs(rects, depth, panel, slope), `case ${k}`);
}

const validHanded = Object.values(handed).reduce((a, b) => a + b, 0);
check(validHanded === 0, `valid inputs handed to TypeScript: ${validHanded}`);
// bad inputs: both bodies refuse them with the same message (an infinite count never finishes)
const bad: [string, () => unknown, () => unknown][] = [
  ["frameFront up infinite", () => frameFront(482.6, 400, 4, Infinity, 1, "Left", 25), () => frameFrontTs(482.6, 400, 4, Infinity, 1, "Left", 25)],
  ["frameFront psus infinite", () => frameFront(482.6, 400, 4, 2, Infinity, "Left", 25), () => frameFrontTs(482.6, 400, 4, 2, Infinity, "Left", 25)],
  ["firstFreeSlot up infinite", () => firstFreeSlot(4, Infinity, new Set(), 1, "Horizontal"), () => firstFreeSlotTs(4, Infinity, new Set(), 1, "Horizontal")],
  ["firstFreeUnit rack units infinite", () => firstFreeUnit(Infinity, [], 1), () => firstFreeUnitTs(Infinity, [], 1)],
];
for (const [name, routed, ts] of bad) {
  const a = outcome(routed);
  const b = outcome(ts);
  check(!a.ok && !b.ok && a.message === b.message, `${name}: routed ${JSON.stringify(a)} vs TypeScript ${JSON.stringify(b)}`);
}

// a made-up typical rack: 42 units, 19 inch, 900 deep, four-post, a front and rear door
const typical: RackSize = { style: "Rack (4-post)", units: 42, enclosureHeight: 0, opening: 482.6, depth: 700, postWidth: 30, postDepth: 40, top: 0, base: 0, slope: 0, panel: 0 };
const typicalOpts = { rails: true, sidePanels: true, frontDoor: true, rearDoor: true };
const timeIt = (f: () => unknown, n: number): number => {
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f();
  return ((performance.now() - t0) * 1000) / n;
};
const tsDrawing = timeIt(() => rackDrawingTs(typical, typicalOpts), 2000);
const routedDrawing = timeIt(() => rackDrawing(typical, typicalOpts), 2000);
const tsFront = timeIt(() => frameFrontTs(482.6, 3 * RACK_UNIT, 4, 2, 1, "Left", 25), 20000);
const routedFront = timeIt(() => frameFront(482.6, 3 * RACK_UNIT, 4, 2, 1, "Left", 25), 20000);
const taken = new Set([1, 2, 5]);
const tsSlot = timeIt(() => firstFreeSlotTs(4, 8, taken, 2, "Vertical"), 20000);
const routedSlot = timeIt(() => firstFreeSlot(4, 8, taken, 2, "Vertical"), 20000);
console.log(`timing (us): rackDrawing TS ${tsDrawing.toFixed(2)}, module ${routedDrawing.toFixed(2)}; frameFront TS ${tsFront.toFixed(2)}, module ${routedFront.toFixed(2)}; firstFreeSlot TS ${tsSlot.toFixed(3)}, module ${routedSlot.toFixed(3)}`);

compared.leanBack = answered[606] ?? 0;
for (const [name, n] of Object.entries(compared)) console.log(`${name}: ${n} valid compared`);
for (const op of [601, 602, 603, 604, 605, 606]) console.log(`op ${op}: ${answered[op] ?? 0} answered, ${handed[op] ?? 0} handed to TypeScript`);
const minimum = Math.min(compared.frameFront!, compared.firstFreeSlot!, compared.firstFreeUnit!, compared.rackDrawing!);
check(minimum >= 1000, `at least 1,000 valid compared per builder (lowest ${minimum})`);
console.log(failures === 0 ? "rackShapesWasm: all checks passed" : `rackShapesWasm: ${failures} failures`);
if (failures) process.exit(1);
