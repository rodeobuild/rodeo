// Checks stage.wasm (the Rust in ../rust/src/magic_sheet.rs, module 55, ops 5501 to 5504) against magicSheet.ts's
// TypeScript bodies (dotsOfTs, clearSpotTs, boxCoreTs, packRowsTs), on seeded made-up fixtures: channels clustered on one
// point and spread over 16 m, blank and spaced channels, unchanneled instruments, focus points and hanging points, NaN focus,
// all three groupings, pages from 120 to 800 mm, bubbles from 3 to 12 mm, frames at the quarter turns and odd angles, and
// sheets of 0 to 80 fixtures. Compares the routed exports with the TypeScript bodies and main's magicSheet.ts (frozen in
// magicSheetMain.ref.ts), to the bit (drawings, chips, colours, keys in order, via differ). The whole sheet is also run with
// stage.wasm handed back (the TypeScript path) and compared with main. Counts the answers the module gave.
// Then times a magic sheet of 500 fixtures, module against TypeScript.
// Run from web/:
//   npx tsx packages/stage/src/magicSheetWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { Fixture } from "./fixture.ts";
import { wasm } from "./wasm.ts";
import {
  boxCore,
  boxCoreTs,
  boxOf,
  clearSpot,
  clearSpotTs,
  dotsOf,
  dotsOfTs,
  magicLayout,
  type MagicOptions,
  packRows,
  packRowsTs,
  type System,
} from "./magicSheet.ts";
import * as main from "./magicSheetMain.ref.ts";

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
const probe = wasm.call(5502, [Float64Array.of(0, 0), Float64Array.of(0, 1)]);
if (probe === NO_WASM) {
  console.log("FAIL stage.wasm did not take op 5502: the module is not in use");
  process.exit(1);
}

let failures = 0;
let answers = 0;
let compared = 0;
let fixturesMade = 0;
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
function angle(): number {
  return rnd() < 0.35 ? pick([0, 90, 180, 270, -90, 360, 45, 30.5, -0]) : rnd() * 720 - 360;
}
function coord(range: number): number {
  return rnd() < 0.02 ? NaN : (rnd() * 2 - 1) * range;
}

const BASE: Fixture = {
  id: "base",
  layerId: "layer",
  classIndex: 0,
  native: true,
  at: { x: 0, y: 7000 },
  type: "profile26",
  label: "Profile 26°",
  glyph: "ellipsoidal",
  position: "1st Electric",
  unit: "",
  channel: "1",
  universe: 0,
  address: 0,
  footprint: 1,
  dimmer: "",
  circuit: "",
  color: "L201",
  gobo: "",
  purpose: "Key",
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
} as Fixture;

function makeFixture(i: number, range: number): Fixture {
  fixturesMade++;
  const x = coord(range);
  const y = coord(range);
  const focus = rnd() < 0.6 ? { x: coord(range), y: coord(range), z: 1700 } : null;
  return {
    ...BASE,
    id: `f${i}`,
    channel: pick(["1", "2", "10", " 2 ", "A", "", "3", "12", "007", "  ", "10"]),
    color: pick(["L201", "", "R", "Blue", "  ", "l201", "L201"]),
    purpose: pick(["Key", "Fill", "", "Back", "Wash"]),
    position: pick(["1st Electric", "FOH", "", "2nd Electric", "Boom"]),
    at: { x, y },
    focus: focus && rnd() < 0.02 ? { x: NaN, y: 0, z: 0 } : focus,
  } as Fixture;
}

function makeFixtures(n: number, range: number): Fixture[] {
  const out: Fixture[] = [];
  for (let i = 0; i < n; i++) out.push(makeFixture(i, range));
  return out;
}

const OPTS_GROUP: MagicOptions["group"][] = ["purposeColour", "colour", "position"];
const frames = (): { x: number; y: number; upDeg: number } => ({ x: coord(3000), y: coord(3000), upDeg: pick([90, 0, 270, 45, 180, angle()]) });
const optsOf = (): MagicOptions => ({ pageMm: pick([120, 200, 400, 800]), bubbleMm: pick([3, 8, 12]), group: pick(OPTS_GROUP) });

// 1. the whole sheet: routed, then with the module handed back (the TypeScript path), against main
const RANGES = [40, 1200, 8000];
for (let iter = 0; iter < 260; iter++) {
  const fixtures = makeFixtures(pick([0, 1, 3, 10, 30, 80]), pick(RANGES));
  const frame = frames();
  const opts = optsOf();
  const sheet = magicLayout(fixtures, frame, opts);
  answers++;
  same(`magicLayout ${iter}`, sheet, main.magicLayout(fixtures, frame, opts));
  if (iter % 4 === 0) {
    await wasm.use(null);
    same(`magicLayout TypeScript ${iter}`, magicLayout(fixtures, frame, opts), main.magicLayout(fixtures, frame, opts));
    await wasm.use(bytes);
  }
}

// 2. the parts: dotsOf, boxOf's numbers and boxOf, clearSpot and packRows, on random systems and points
for (let iter = 0; iter < 300; iter++) {
  const fixtures = makeFixtures(pick([1, 2, 4, 12, 40]), pick(RANGES));
  const frame = frames();
  const opts = optsOf();
  const members = fixtures.filter((f) => f.channel.trim() !== "");
  const dots = dotsOf(members, frame);
  answers++;
  same(`dotsOf ${iter}`, dots, dotsOfTs(members, frame));
  same(`dotsOf main ${iter}`, dots, main.dotsOf(members, frame));
  const longest = Math.max(...dots.map((d) => d.label.length), 1);
  const core = boxCore(dots, longest, opts);
  answers++;
  same(`boxCore ${iter}`, core, boxCoreTs(dots, longest, opts));
  const sys: System = { name: "System", members };
  same(`boxOf ${iter}`, boxOf(sys, frame, opts), main.boxOf(sys, frame, opts));
  // clearSpot over the points the box has (in its own frame) and over random clumps
  const pos = core.pos.map((p) => ({ x: p.x, y: p.y }));
  const sep = 2 * (opts.bubbleMm / 2) + 0.6;
  for (let i = 0; i < pos.length; i++) {
    answers++;
    same(`clearSpot ${iter} ${i}`, clearSpot(pos, i, sep), clearSpotTs(pos, i, sep));
    same(`clearSpot main ${iter} ${i}`, clearSpot(pos, i, sep), main.clearSpot(pos, i, sep));
  }
  const clump = Array.from({ length: pick([1, 3, 9, 25]) }, () => ({ x: coord(10), y: coord(10) }));
  if (clump.length > 0) {
    const i = Math.floor(rnd() * clump.length);
    same(`clearSpot clump ${iter}`, clearSpot(clump, i, 5), clearSpotTs(clump, i, 5));
    same(`clearSpot clump main ${iter}`, clearSpot(clump, i, 5), main.clearSpot(clump, i, 5));
  }
  const boxes = Array.from({ length: pick([0, 1, 4, 12]) }, () => ({ w: pick([20, 80, 200, 500, NaN]), h: pick([30, 60, 90, 200]) }));
  const legendLines = pick([0, 1, 2, 3]);
  const page = opts.pageMm;
  answers++;
  same(`packRows ${iter}`, packRows(boxes, page, legendLines), packRowsTs(boxes, page, legendLines));
}

// Timing: a magic sheet of 500 fixtures, module against TypeScript (best of three warm).
function timeIt(label: string, run: () => void, reps: number): void {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) run();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${((best / reps) * 1000).toFixed(0)} µs per call`);
}
{
  const big = Array.from({ length: 500 }, (_, i) => ({ ...BASE, id: `g${i}`, channel: String(1 + (i % 40)), purpose: pick(["Key", "Fill", "Back"]), position: `Bar ${i % 6}`, at: { x: (i % 25) * 160 - 2000, y: 7000 }, focus: { x: (i % 25) * 160 - 2000, y: (i % 13) * 300, z: 1700 } }) as Fixture);
  const frame = { x: 0, y: 0, upDeg: 90 };
  const opts: MagicOptions = { pageMm: 400, bubbleMm: 8, group: "purposeColour" };
  timeIt("magicLayout 500 fixtures, module", () => magicLayout(big, frame, opts), 5);
  await wasm.use(null);
  timeIt("magicLayout 500 fixtures, TypeScript", () => magicLayout(big, frame, opts), 5);
  await wasm.use(bytes);
}

console.log(`${compared} comparisons, ${answers} routed answers over ${fixturesMade} made-up fixtures, ${failures} differences`);
if (failures > 0) {
  console.log(`${failures} differences`);
  process.exit(1);
}
console.log("magicSheetWasm.check: all equal");
