// Checks stage.wasm (the Rust in ../rust/src/patch_plan.rs, module 56, ops 5601 to 5605) against patchPlan.ts's TypeScript
// bodies (planPatchTs, conflictsTs, usedTs, numberUnitsTs, numberChannelsTs), on seeded made-up instruments: universes 0
// and fractions, addresses on both sides of 512 and fractional, footprints of 0 to 600 and NaN, repeated and blank
// positions, units, channels and purposes, colours in other cases, stage frames at the quarter turns and odd angles,
// the three orders, gaps of 0, fractions and NaN, starts of 0, negatives, fractions and NaN. Compares the routed exports
// with the TypeScript bodies and with main's patch.ts (patchPlanMain.ref.ts, frozen) to the bit (every number, keys in
// order, via differ). Counts the answers the module gave (not NO_WASM). Then times the TypeScript against the module for
// the 2,000-instrument patch.
// Run from web/:
//   npx tsx packages/stage/src/patchPlanWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { Fixture } from "./fixture.ts";
import type { StageFrame } from "./stageFrame.ts";
import { wasm } from "./wasm.ts";
import {
  conflicts,
  conflictsTs,
  numberChannels,
  numberChannelsTs,
  numberUnits,
  numberUnitsTs,
  type PatchOrder,
  type PatchPlan,
  planPatch,
  planPatchTs,
  universeMap,
  usedTs,
} from "./patchPlan.ts";
import * as main from "./patchPlanMain.ref.ts";

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
const probe = wasm.call(5605, [Float64Array.of(1, 0)]);
if (probe === NO_WASM) {
  console.log("FAIL stage.wasm did not take op 5605: the module is not in use");
  process.exit(1);
}

// count the module's own answers per op (a routed call that gave NO_WASM ran the TypeScript instead)
const moduleAnswers = new Map<number, number>();
const routedCall = wasm.call;
wasm.call = (op, input, options) => {
  const got = routedCall(op, input, options);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};

let failures = 0;
let answers = 0;
let compared = 0;
let placed = 0;
let pairs = 0;
function same(what: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d !== "") {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${d}`);
  }
}

// seeded made-up inputs (mulberry32)
let seed = 11;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const POSITIONS = ["", "1st Electric", "FOH", "FOH", "Booms", " FOH ", "1st electric", "2nd Electric", "Upstage"];
const UNITS = ["", "1", "2", "10", "A", "3", " 3 ", "02"];
const CHANNELS = ["", "1", "12", "3", "007", " 3", "A"];
const PURPOSES = ["", "wash", "Key", " key ", "special", "Wash"];
const COLOURS = ["", "R02", "r02", "L201", " ", "L201 "];
const FRAMES: StageFrame[] = [
  { x: 0, y: 0, upDeg: 90 },
  { x: 0, y: 0, upDeg: 0 },
  { x: 1200, y: -800, upDeg: 180 },
  { x: 0, y: 0, upDeg: 270 },
  { x: 0, y: 0, upDeg: 33.3 },
  { x: 500, y: 2000, upDeg: 45 },
];
const ORDERS: PatchOrder[] = ["position", "channel", "unit"];

function makeList(n: number): Fixture[] {
  const out: Fixture[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    const universe = r < 0.1 ? 0 : r < 0.12 ? NaN : r < 0.14 ? 2.5 : Math.floor(rnd() * 3) + 1;
    const address = rnd() < 0.08 ? 0 : rnd() < 0.02 ? NaN : rnd() < 0.05 ? 2.5 : Math.floor(rnd() * 520) + 1;
    const footprint = rnd() < 0.05 ? 0 : rnd() < 0.03 ? NaN : rnd() < 0.04 ? 600 : rnd() < 0.05 ? 2.5 : pick([1, 1, 2, 3, 4, 5, 8, 12, 24, 512]);
    out.push({
      id: rnd() < 0.03 && i > 0 ? out[0].id : `f${i}`,
      layerId: "L",
      classIndex: 0,
      native: true,
      at: { x: Math.round((rnd() - 0.5) * 20000) / 10, y: Math.round((rnd() - 0.5) * 20000) / 10 },
      type: "profile26",
      label: pick(["Profile 26°", "Fresnel", "", "Par 64"]),
      glyph: "ellipsoidal",
      position: pick(POSITIONS),
      unit: pick(UNITS),
      channel: pick(CHANNELS),
      universe,
      address,
      footprint,
      dimmer: "",
      circuit: "",
      color: pick(COLOURS),
      gobo: "",
      purpose: pick(PURPOSES),
      accessory: "",
      notes: "",
      watts: 750,
      weightKg: 7.7,
      beamDeg: 18,
      fieldDeg: 26,
      lumens: 10500,
      heightMm: 6000,
      focus: null,
      aimDeg: -90,
    } as Fixture);
  }
  return out;
}

function makePlan(): PatchPlan {
  return {
    universe: pick([1, 2, 0, 3.9, NaN, 40]),
    address: pick([1, 0, 300, 512, 600, 2.5, NaN, 1]),
    gap: pick([0, 1, 2.7, -1, NaN, 5]),
    order: pick(ORDERS),
    frame: rnd() < 0.5 ? pick(FRAMES) : undefined,
  };
}

// 1. planPatch: every order, gaps and starts of odd values, footprints past 512 and NaN
for (let iter = 0; iter < 500; iter++) {
  const list = makeList(pick([0, 1, 2, 5, 20, 80, 200]));
  const plan = makePlan();
  const got = planPatch(list, plan);
  answers++;
  placed += got.length;
  same(`planPatch ${iter}`, got, planPatchTs(list, plan));
  same(`planPatch main ${iter}`, got, main.planPatch(list, plan));
}

// 2. conflicts and the universe map
for (let iter = 0; iter < 500; iter++) {
  const list = makeList(pick([0, 1, 2, 6, 25, 90, 250]));
  const got = conflicts(list);
  answers++;
  pairs += got.length;
  same(`conflicts ${iter}`, got, conflictsTs(list));
  same(`conflicts main ${iter}`, got, main.conflicts(list));
  const maps = universeMap(list);
  answers++;
  same(`universeMap ${iter}`, maps, main.universeMap(list));
  for (const m of maps) same(`universeMap used ${iter} u=${m.universe}`, m.used, usedTs(m.blocks));
}

// 3. unit and channel numbers
for (let iter = 0; iter < 500; iter++) {
  const list = makeList(pick([0, 1, 3, 15, 60]));
  const frame = rnd() < 0.5 ? pick(FRAMES) : { x: 0, y: 0, upDeg: 90 };
  const start = pick([1, 0, 5.5, -2, NaN, 100]);
  const units = numberUnits(list, frame, { start });
  answers++;
  same(`numberUnits ${iter}`, units, numberUnitsTs(list, frame, { start }));
  same(`numberUnits main ${iter}`, units, main.numberUnits(list, frame, { start }));
  for (const by of ["each", "purpose"] as const) {
    const opts = { start, by, frame };
    const ch = numberChannels(list, opts);
    answers++;
    same(`numberChannels ${iter} ${by}`, ch, numberChannelsTs(list, opts));
    same(`numberChannels main ${iter} ${by}`, ch, main.numberChannels(list, opts));
  }
}

const perOp = [5601, 5602, 5603, 5604, 5605].map((op) => `${op}: ${moduleAnswers.get(op) ?? 0}`).join(", ");
console.log(`module answers by op: ${perOp}`);
for (const op of [5601, 5602, 5603, 5604, 5605]) {
  if (!moduleAnswers.get(op)) {
    failures++;
    console.log(`FAIL op ${op} never answered: the module was not compared`);
  }
}
console.log(`${compared} comparisons, ${answers} routed answers, ${placed} placed instruments and ${pairs} conflicting pairs among them, ${failures} differences`);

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
  // a patch of 2,000 instruments across 4 universes, most of them placed apart
  const big: Fixture[] = [];
  for (let i = 0; i < 2000; i++) {
    big.push({
      ...makeList(1)[0],
      id: `b${i}`,
      position: POSITIONS[i % POSITIONS.length],
      universe: 1 + (i % 4),
      address: 1 + ((i * 7) % 500),
      footprint: 1 + (i % 6),
      at: { x: (i * 37) % 9000, y: (i * 11) % 6000 },
    } as Fixture);
  }
  const plan: PatchPlan = { universe: 1, address: 1, gap: 0, order: "position" };
  timeIt("planPatch 2,000 instruments, TypeScript", () => planPatchTs(big, plan), 20);
  timeIt("planPatch 2,000 instruments, module", () => planPatch(big, plan), 20);
  timeIt("conflicts 2,000 instruments, TypeScript", () => conflictsTs(big), 20);
  timeIt("conflicts 2,000 instruments, module", () => conflicts(big), 20);
  timeIt("universeMap 2,000 instruments, module", () => universeMap(big), 20);
  const chEach = { start: 1, by: "each" as const };
  const chPurpose = { start: 1, by: "purpose" as const };
  timeIt("numberChannels each, 2,000 instruments, TypeScript", () => numberChannelsTs(big, chEach), 20);
  timeIt("numberChannels each, 2,000 instruments, module", () => numberChannels(big, chEach), 20);
  timeIt("numberChannels purpose, 2,000 instruments, TypeScript", () => numberChannelsTs(big, chPurpose), 20);
  timeIt("numberChannels purpose, 2,000 instruments, module", () => numberChannels(big, chPurpose), 20);
  timeIt("numberUnits 2,000 instruments, TypeScript", () => numberUnitsTs(big, { x: 0, y: 0, upDeg: 90 }, { start: 1 }), 20);
  timeIt("numberUnits 2,000 instruments, module", () => numberUnits(big, { x: 0, y: 0, upDeg: 90 }, { start: 1 }), 20);
}

if (failures > 0) {
  console.log(`${failures} differences`);
  process.exit(1);
}
console.log("patchPlanWasm.check: all equal");
