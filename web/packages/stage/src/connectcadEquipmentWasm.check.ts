// Checks stage.wasm (the Rust in ../rust/src/connectcad_equipment.rs, module 57, ops 5701 to 5704) against
// connectcadEquipment.ts's TypeScript bodies (freeAtTs, hitEquipmentTs, outlinesOfTs, belowRackOfTs), on seeded made-up
// input: rack units taken on one side (units 0 to 8, half-width runs sharing a unit, runs past the rack's top and at unit
// 0 or below), the queries that touch them and those that don't; items with positions, angles over a full turn and
// odd ones, widths and depths of 0, fractions, negatives and NaN, frames among them, points on, beside and in front of
// the outlines, and points exactly on the edges; lowest units of 0 and below, none at all. Compares the routed exports
// with the TypeScript bodies to the bit (differ), and counts the module's own answers per op (a routed call that gave
// NO_WASM ran the TypeScript instead). Then times the TypeScript against the module for 2,000 items.
// Run from web/:
//   npx tsx packages/stage/src/connectcadEquipmentWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import {
  belowRackOf,
  belowRackOfTs,
  freeAt,
  freeAtHeld,
  freeAtTs,
  heldItems,
  heldTaken,
  hitEquipment,
  hitEquipmentHeld,
  hitEquipmentTs,
  outlinesOf,
  outlinesOfTs,
  type PlannedItem,
  type TakenUnits,
} from "./connectcadEquipment.ts";
import { wasm } from "./wasm.ts";

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
if (wasm.call(5704, [Float64Array.of(-1)]) === NO_WASM) {
  console.log("FAIL stage.wasm did not take op 5704: the module is not in use");
  process.exit(1);
}

// count the module's own answers per op
const moduleAnswers = new Map<number, number>();
const routedCall = wasm.call;
wasm.call = (op, input, options) => {
  const got = routedCall(op, input, options);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};

// the fast lane answers count too (the routed functions use it)
const routedFast = wasm.fast;
const routedFastNumber = wasm.fastNumber;
wasm.fast = (op, input, strict) => {
  const got = routedFast(op, input, strict);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};
wasm.fastNumber = (op, input, strict) => {
  const got = routedFastNumber(op, input, strict);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};
// and the fast lane's answers written into a kept array (ringsOf's outline, op 5703)
const routedFastInto = wasm.fastInto;
wasm.fastInto = (op, input, out, strict) => {
  const got = routedFastInto(op, input, out, strict);
  if (got >= 0) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};

let failures = 0;
let compared = 0;
let hits = 0;
let freeAnswers = 0;
function same(what: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d !== "") {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${d}`);
  }
}

// seeded made-up inputs (mulberry32)
let seed = 23;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

function makeTaken(n: number): TakenUnits[] {
  const out: TakenUnits[] = [];
  for (let k = 0; k < n; k++) {
    out.push({ u: pick([-1, 0, 1, 2, 3, 5, 8, 12, 40, 2.5, NaN]), units: pick([0, 1, 1, 2, 3, 4, 6, 1.5]), half: rnd() < 0.3 });
  }
  return out;
}

function makeItems(n: number): PlannedItem[] {
  const out: PlannedItem[] = [];
  for (let k = 0; k < n; k++) {
    out.push({
      at: { x: pick([0, 1500, -2200.5, 900, NaN, 33.3]) + rnd() * 50, y: pick([0, -800, 4100, 10]) + rnd() * 30 },
      angle: pick([0, 90, -90, 180, 45, 33.3, 720, -10]) + (rnd() < 0.2 ? rnd() : 0),
      width: pick([0, 483, 300, 19, 600, 241.5, NaN]),
      depth: pick([0, 450, 600, 120, 1000, NaN, -5]),
      frame: rnd() < 0.2,
    });
  }
  return out;
}

const QUERY_U = [-1, 0, 1, 2, 3, 4, 6, 9, 40, 41, 1.5];
const QUERY_UNITS = [0, 1, 2, 3, 6, 1.5];

// 1. freeAt: taken runs against each query, halves and wholes
for (let iter = 0; iter < 600; iter++) {
  const taken = makeTaken(pick([0, 1, 2, 4, 9, 30]));
  for (let q = 0; q < 12; q++) {
    const u = pick(QUERY_U);
    const units = pick(QUERY_UNITS);
    const half = rnd() < 0.4;
    const got = freeAt(taken, u, units, half);
    if (typeof got === "boolean" && got) freeAnswers++;
    same(`freeAt ${iter} u=${u} units=${units} half=${half}`, got, freeAtTs(taken, u, units, half));
  }
}

// 2. hitEquipment: points around the items, and exactly on their corners and edges
for (let iter = 0; iter < 500; iter++) {
  const items = makeItems(pick([0, 1, 2, 5, 25, 90]));
  for (let q = 0; q < 10; q++) {
    const i = items.length > 0 && rnd() < 0.5 ? pick(items) : null;
    const p = i && rnd() < 0.3 ? { x: i.at.x, y: i.at.y } : { x: rnd() * 3000 - 500, y: rnd() * 3000 - 500 };
    const got = hitEquipment(items, p);
    if (got >= 0) hits++;
    same(`hitEquipment ${iter} q=${q}`, got, hitEquipmentTs(items, p));
  }
  same(`outlinesOf ${iter}`, outlinesOf(items), outlinesOfTs(items));
  // the held forms: the same items and points, asked of the list the module holds (and once more after it is dropped)
  const held = heldItems(items);
  for (let q = 0; q < 10; q++) {
    const i = items.length > 0 && rnd() < 0.5 ? pick(items) : null;
    const p = i && rnd() < 0.3 ? { x: i.at.x, y: i.at.y } : { x: rnd() * 3000 - 500, y: rnd() * 3000 - 500 };
    same(`hitEquipmentHeld ${iter} q=${q}`, hitEquipmentHeld(held, items, p), hitEquipmentTs(items, p));
  }
  held.drop();
  same(`hitEquipmentHeld dropped ${iter}`, hitEquipmentHeld(held, items, { x: 0, y: 0 }), hitEquipmentTs(items, { x: 0, y: 0 }));
}

// 2b. freeAt over held rack runs: the run at `skip` left out, as the filter over the others does
for (let iter = 0; iter < 400; iter++) {
  const taken = makeTaken(pick([0, 1, 2, 4, 9, 30]));
  const held = heldTaken(taken);
  for (let q = 0; q < 12; q++) {
    const u = pick(QUERY_U);
    const units = pick(QUERY_UNITS);
    const half = rnd() < 0.4;
    const skip = taken.length > 0 && rnd() < 0.6 ? Math.floor(rnd() * taken.length) : -1;
    const got = freeAtHeld(held, taken, u, units, half, skip);
    if (got) freeAnswers++;
    same(`freeAtHeld ${iter} u=${u} units=${units} half=${half} skip=${skip}`, got, freeAtTs(taken.filter((_, k) => k !== skip), u, units, half));
  }
  held.drop();
}

// 3. belowRack: the lowest units of the items below a rack, none at all, and fractions
for (let iter = 0; iter < 400; iter++) {
  const list: number[] = [];
  const count = pick([0, 1, 2, 5, 14]);
  for (let k = 0; k < count; k++) list.push(pick([0, -1, -3, -8, -2.5, 1, -40]));
  same(`belowRackOf ${iter}`, belowRackOf(list), belowRackOfTs(list));
}

console.log(`${compared} comparisons, ${freeAnswers} free and ${hits} hits among them, ${failures} differences`);
const perOp = [5701, 5702, 5703, 5704, 5707, 5708].map((op) => `${op}: ${moduleAnswers.get(op) ?? 0}`).join(", ");
console.log(`module answers by op: ${perOp}`);
for (const op of [5701, 5702, 5703, 5704, 5707, 5708]) {
  if (!moduleAnswers.get(op)) {
    failures++;
    console.log(`FAIL op ${op} never answered: the module was not compared`);
  }
}

// Timing: best of 3 warm runs in Node, TypeScript (the bodies) against the module.
function timeIt(label: string, run: () => void, reps: number): void {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) run();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${((best / reps) * 1000).toFixed(1)} µs per call`);
}
{
  const big: PlannedItem[] = [];
  for (let k = 0; k < 2000; k++) big.push({ at: { x: (k * 37) % 9000, y: (k * 11) % 6000 }, angle: (k * 13) % 360, width: 483, depth: 600, frame: k % 7 === 0 });
  const taken: TakenUnits[] = [];
  for (let k = 0; k < 40; k++) taken.push({ u: 1 + (k % 40), units: 1, half: false });
  const p = { x: 1500, y: 900 };
  timeIt("hitEquipment 2,000 items, TypeScript", () => hitEquipmentTs(big, p), 50);
  timeIt("hitEquipment 2,000 items, module", () => hitEquipment(big, p), 50);
  timeIt("outlinesOf 2,000 items, TypeScript", () => outlinesOfTs(big), 20);
  timeIt("outlinesOf 2,000 items, module", () => outlinesOf(big), 20);
  timeIt("freeAt 40 taken units, TypeScript", () => freeAtTs(taken, 20, 2, false), 2000);
  timeIt("freeAt 40 taken units, module", () => freeAt(taken, 20, 2, false), 2000);
  // the held forms: the list held once, the query sent per call
  const heldBig = heldItems(big);
  const heldTakenList = heldTaken(taken);
  timeIt("hitEquipment 2,000 items, held module (per call)", () => hitEquipmentHeld(heldBig, big, p), 50);
  timeIt("freeAt 40 taken units, held module (per call)", () => freeAtHeld(heldTakenList, taken, 20, 2, false, -1), 2000);
  timeIt("freeAt 40 taken units, held TypeScript (per call)", () => freeAtTs(taken.filter((_, k) => k !== -1), 20, 2, false), 2000);
  heldBig.drop();
  heldTakenList.drop();
}

if (failures > 0) {
  console.log(`${failures} differences`);
  process.exit(1);
}
console.log("connectcadEquipmentWasm.check: all equal");
