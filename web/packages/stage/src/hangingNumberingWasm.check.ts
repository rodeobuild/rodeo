// Checks stage.wasm (the Rust in ../rust/src/hanging_numbering.rs, module 48, ops 4801 to 4805) against hangingNumbering.ts's
// TypeScript bodies (numberOrderTs, unitNumbersTs, positionUnderTs, hungWeightTs, lowestZTs), on seeded made-up input: items on grids
// (so they tie and line up) and loose, every direction (and an unknown one), turns from none to a half-turn, unit numbers
// from none to two hundred with steps that are not binary fractions, positions over and beside points, pads from none to
// 600, and weights that are not finite. Counts above 100,000 unit numbers are refused: both bodies must throw the same
// RangeError. Compares the routed exports with the TypeScript bodies (the same to the bit; the same objects, in order),
// and counts the module's answers and its hand-offs (through wasm.call). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/hangingNumberingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  hungWeight,
  hungWeightTs,
  NUMBER_DIRECTIONS,
  numberOrder,
  numberOrderTs,
  positionUnder,
  positionUnderTs,
  lowestZ,
  lowestZTs,
  unitNumbers,
  unitNumbersTs,
  type NumberDirection,
} from "./hangingNumbering.ts";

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

const moduleCalls = new Map<number, number>();
let handed = 0;
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out === NO_WASM) handed++;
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

const rnd = prng(48001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const num = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const TARGET = 1500;

// numberOrder: items with an id and a position; a direction (one unknown now and then); a turn
type Item = { id: number; at: { x: number; y: number } };
let orderCases = 0;
let orderValid = 0;
let orderNonEmpty = 0;
for (let n = 0; n < 60000 && (orderCases < TARGET || orderValid < 1000); n++) {
  const valid = chance(0.92);
  const count = pick([0, 1, 2, 5, 9, 16, 24, 40, 60]);
  const spacing = pick([300, 600, 900]);
  const grid = chance(0.6);
  const items: Item[] = [];
  for (let k = 0; k < count; k++) {
    const col = int(0, 7);
    const row = int(0, 5);
    const jitter = chance(0.3) ? Math.round((rnd() - 0.5) * 2) : 0;
    const at = grid ? { x: col * spacing + jitter, y: -row * spacing } : { x: num(-3000, 3000), y: num(-3000, 3000) };
    items.push({ id: k, at: valid ? at : { x: pick([NaN, at.x]), y: at.y } });
  }
  const direction = (chance(0.03) ? "Sideways" : pick(NUMBER_DIRECTIONS)) as NumberDirection;
  const turn = pick([0, Math.PI / 2, Math.PI, -Math.PI / 4, 1e-9, num(-7, 7)]);
  orderCases++;
  const before = moduleCalls.get(4801) ?? 0;
  const ts = numberOrderTs(items, direction, turn);
  const routed = numberOrder(items, direction, turn);
  check(same(routed, ts), `numberOrder ${JSON.stringify([items, direction, turn])}`);
  check((moduleCalls.get(4801) ?? 0) === before + 1, "numberOrder went to the module");
  if (valid) orderValid++;
  if (ts.length > 0) orderNonEmpty++;
}

// unitNumbers: a start, a step and a count (a count above the bound is refused)
let unitCases = 0;
let unitValid = 0;
let unitRefused = 0;
for (let n = 0; n < 60000 && (unitCases < TARGET || unitValid < 1000); n++) {
  const refused = chance(0.03);
  const valid = !refused && chance(0.92);
  // 122.0703125 sits exactly half-way at the sixth place: toFixed takes the larger, and so must the module
  const start = pick([0, 1, 101, -4, num(-1000, 1000), 0.5, 122.0703125, -122.0703125]);
  const step = pick([1, 2, 0.5, 1 / 3, 1.25, 0.1, 0, -1]);
  const count = refused ? pick([100001, Infinity]) : valid ? int(0, 200) : pick([NaN, -3, 3.7]);
  unitCases++;
  const before = moduleCalls.get(4802) ?? 0;
  if (refused) {
    let a = "";
    let b = "";
    try {
      unitNumbersTs(start, step, count);
    } catch (e) {
      a = String(e);
    }
    try {
      unitNumbers(start, step, count);
    } catch (e) {
      b = String(e);
    }
    check(a !== "" && a === b, `unitNumbers refuses ${count} in both bodies`);
    unitRefused++;
    continue;
  }
  const ts = unitNumbersTs(start, step, count);
  const routed = unitNumbers(start, step, count);
  check(same(routed, ts), `unitNumbers ${JSON.stringify([start, step, count])}`);
  check((moduleCalls.get(4802) ?? 0) === before + 1, "unitNumbers went to the module");
  if (valid) unitValid++;
}

// positionUnder: positions with boxes (some overlapping), a point, a pad
type Pos = { name: string; box: { x0: number; y0: number; x1: number; y1: number } };
let underCases = 0;
let underValid = 0;
let underHit = 0;
for (let n = 0; n < 60000 && (underCases < TARGET || underValid < 1000); n++) {
  const valid = chance(0.92);
  const count = pick([0, 1, 2, 4, 9, 20, 30]);
  const positions: Pos[] = [];
  for (let k = 0; k < count; k++) {
    const x0 = num(-4000, 4000);
    const y0 = num(-4000, 4000);
    const box = { x0, y0, x1: x0 + num(0, 3000), y1: y0 + num(0, 3000) };
    positions.push({ name: `P${k}`, box: valid ? box : { ...box, x1: pick([NaN, box.x1]) } });
  }
  const p = { x: num(-4000, 7000), y: num(-4000, 7000) };
  const pad = valid ? pick([0, 50, 600, num(0, 900)]) : pick([NaN, 0]);
  underCases++;
  const before = moduleCalls.get(4803) ?? 0;
  const ts = positionUnderTs(positions, p, pad);
  const routed = positionUnder(positions, p, pad);
  check(routed === ts, `positionUnder ${JSON.stringify([positions.length, p, pad])}`);
  check((moduleCalls.get(4803) ?? 0) === before + 1, "positionUnder went to the module");
  if (valid) underValid++;
  if (ts) underHit++;
}

// hungWeight: devices' weights, some not finite
let weightCases = 0;
let weightValid = 0;
for (let n = 0; n < 60000 && (weightCases < TARGET || weightValid < 1000); n++) {
  const valid = chance(0.92);
  const count = pick([0, 1, 3, 10, 40]);
  const devices = Array.from({ length: count }, () => ({
    weightKg: valid ? pick([num(0, 30), 2.25, 0.05, 1.05]) : pick([NaN, Infinity, -Infinity, num(0, 9)]),
  }));
  weightCases++;
  const before = moduleCalls.get(4804) ?? 0;
  const ts = hungWeightTs(devices);
  const routed = hungWeight(devices);
  check(routed === ts, `hungWeight ${JSON.stringify(devices)}`);
  check((moduleCalls.get(4804) ?? 0) === before + 1, "hungWeight went to the module");
  if (valid) weightValid++;
}

// lowestZ: triangle corners as x, y, z triples, some empty, some with values that are not finite
let lowCases = 0;
let lowHit = 0;
for (let n = 0; n < 60000 && lowCases < TARGET; n++) {
  const valid = chance(0.92);
  const count = pick([0, 3, 9, 30, 90]);
  const corners = Float64Array.from({ length: count }, (_, i) => (valid || i % 3 !== 2 ? num(-500, 4000) : pick([NaN, Infinity, num(-9, 9)])));
  lowCases++;
  const before = moduleCalls.get(4805) ?? 0;
  const ts = lowestZTs(corners);
  const routed = lowestZ(corners);
  check(Object.is(routed, ts), `lowestZ ${count} ${ts} ${routed}`);
  check((moduleCalls.get(4805) ?? 0) === before + 1, "lowestZ went to the module");
  if (ts !== null) lowHit++;
}

// timings: a typical position (12 devices in 3 rows, numbered zigzag-free), its unit numbers, a point over 30 positions, and 10 devices
const typicalItems: Item[] = Array.from({ length: 12 }, (_, i) => ({ id: i, at: { x: (i % 4) * 600, y: -Math.floor(i / 4) * 900 } }));
const typicalPositions: Pos[] = Array.from({ length: 30 }, (_, i) => ({ name: `P${i}`, box: { x0: i * 500, y0: 0, x1: i * 500 + 400, y1: 400 } }));
const typicalDevices = Array.from({ length: 10 }, (_, i) => ({ weightKg: 1.5 + i * 0.25 }));
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const times = [
  ["numberOrder (12 devices)", () => numberOrderTs(typicalItems, "Left to Right", 0), () => numberOrder(typicalItems, "Left to Right", 0)],
  ["unitNumbers (12)", () => unitNumbersTs(1, 1, 12), () => unitNumbers(1, 1, 12)],
  ["positionUnder (30 positions)", () => positionUnderTs(typicalPositions, { x: 700, y: 200 }, 40), () => positionUnder(typicalPositions, { x: 700, y: 200 }, 40)],
  ["hungWeight (10 devices)", () => hungWeightTs(typicalDevices), () => hungWeight(typicalDevices)],
] as const;
for (const [name, ts, routed] of times) {
  const tsTime = timeOf(ts);
  const wasmTime = timeOf(routed);
  console.log(`timing, ${name}: ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
}
console.log(`numberOrder cases ${orderCases}, valid compared ${orderValid}, non-empty ${orderNonEmpty}; unitNumbers cases ${unitCases}, valid compared ${unitValid}, refused ${unitRefused}; positionUnder cases ${underCases}, valid compared ${underValid}, hits ${underHit}; hungWeight cases ${weightCases}, valid compared ${weightValid}; lowestZ cases ${lowCases}, with a corner ${lowHit}`);
console.log(`module handed ${handed} of ${(moduleCalls.get(4801) ?? 0) + (moduleCalls.get(4802) ?? 0) + (moduleCalls.get(4803) ?? 0) + (moduleCalls.get(4804) ?? 0)} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
