// Checks stage.wasm (the Rust in ../rust, module 1: stage_shapes.rs, ops 101 to 106) against stageShapes.ts's TypeScript
// bodies (stageDeckTs and so on): the same values to the bit, on seeded made-up inputs: stage decks round and rectangular
// with every rail and structure, legs of every profile (and too small or too many), plugs of 3 to 11 corners (some
// reversed, some repeated), steps of 0 to 250 with every structure and arrow, ramps on every basis, and barriers of 1 to
// 9 points with every stringer and end. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/stageShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  deckInput,
  plugInput,
  rampFloorInput,
  rampInput,
  ropeInput,
  stepsInput,
  rampFloorLength,
  rampFloorLengthTs,
  ropeAndStanchion,
  ropeAndStanchionTs,
  stageDeck,
  stageDeckTs,
  stagePlug,
  stagePlugTs,
  stageRamp,
  stageRampTs,
  stageSteps,
  stageStepsTs,
  type DeckRail,
  type EndStanchions,
  type LegProfile,
  type Legs,
  type RampBasis,
  type RopeStanchion,
  type StageDeck,
  type StageRamp,
  type StageStructure,
  type StageSteps,
  type StepStructure,
  type StringerKind,
  type StringerType,
  type TravelArrow,
} from "./stageShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let messages = 0;
let handed = 0;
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

const r = prng(20261219);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

const STRUCTS: StageStructure[] = ["simple", "border", "deckOnly", "legsBasic", "legsBraced"];
const PROFILES: LegProfile[] = ["round", "square", "octagon"];
const RAILS: DeckRail[] = ["none", "straight", "toe", "straightToe"];
const STEPS: StepStructure[] = ["simple", "solid", "open", "frame", "selfAdjusting"];
const ARROWS: TravelArrow[] = ["none", "up", "down"];
const BASES: RampBasis[] = ["rampLength", "floorLength", "angle", "ratio", "percent"];
const KINDS: StringerKind[] = ["belt", "rope", "chain"];
const ENDS: EndStanchions[] = ["both", "start", "end", "none"];
const STRINGER_TYPES: StringerType[] = ["inside", "outside"];

function legsGen(): Legs {
  const bad = r() < 0.05;
  return {
    structure: pick(STRUCTS),
    diameter: bad ? 0 : 20 + r() * 280,
    profile: pick(PROFILES),
    spacing: bad ? 0 : 300 + r() * 2500,
    hideDeck: r() < 0.3,
  };
}

function deckGen(): StageDeck {
  const sweeps = [90, 180, 270, 360, 45, 359.5, 400, 0, 1 + r() * 359];
  return {
    shape: r() < 0.4 ? "round" : "rect",
    width: r() < 0.05 ? 0 : 1000 + r() * 15000,
    depth: r() < 0.05 ? 0 : 1000 + r() * 12000,
    radius: r() < 0.05 ? 0 : 800 + r() * 7000,
    sweep: pick(sweeps),
    rails: [pick(RAILS), pick(RAILS), pick(RAILS), pick(RAILS)],
    ...legsGen(),
  };
}

/** A polygon round the origin, counter-clockwise (or reversed), with a repeated point or a closing point sometimes. */
function outlineGen(): Pt[] {
  if (r() < 0.04) return [{ x: 0, y: 0 }, { x: 1000, y: 0 }];
  const n = 3 + Math.floor(r() * 9);
  const angles = Array.from({ length: n }, () => r() * 2 * Math.PI).sort((a, b) => a - b);
  const pts: Pt[] = angles.map((a) => {
    const rad = 1000 + r() * 5000;
    return { x: rad * Math.cos(a), y: rad * Math.sin(a) };
  });
  if (r() < 0.5) pts.reverse();
  if (r() < 0.2) pts.push({ ...pts[0]! });
  if (r() < 0.2) pts.splice(1, 0, { ...pts[0]! });
  return pts;
}

function stepsGen(): StageSteps {
  return {
    structure: pick(STEPS),
    stageHeight: r() < 0.05 ? 0 : 200 + r() * 1500,
    width: r() < 0.05 ? 0 : 600 + r() * 3000,
    steps: pick([1, 2, 3, 4, 5, 6, 8, 10, 12, 20, 2.5, 199, 250, 0]),
    topStep: r() < 0.5,
    depth: r() < 0.05 ? 0 : 150 + r() * 350,
    stringerLength: 1500 + r() * 4000,
    stringerWidth: r() < 0.05 ? 0 : 40 + r() * 250,
    stringerType: pick(STRINGER_TYPES),
    extraStringers: r() * 60,
    indent: -50 + r() * 400,
    arrow: pick(ARROWS),
    arrowSize: r() * 300,
    textHeight: r() * 300,
    left: r() < 0.6,
    right: r() < 0.6,
    extraRails: r() * 60,
  };
}

function rampGen(): StageRamp {
  return {
    structure: r() < 0.5 ? "simple" : "legsBasic",
    top: r() * 2000,
    bottom: r() < 0.3 ? 0 : r() * 500,
    width: r() < 0.05 ? 0 : 800 + r() * 3000,
    basis: pick(BASES),
    value: r() < 0.5 ? 100 + r() * 3000 : r() * 120 - 10,
    legs: legsGen(),
    arrow: pick(ARROWS),
    arrowSize: r() * 300,
    textHeight: r() * 300,
    left: r() < 0.6,
    right: r() < 0.6,
    extraRails: r() * 60,
  };
}

function ropeGen(): { path: Pt[]; closed: boolean; rope: RopeStanchion } {
  const n = 1 + Math.floor(r() * 8);
  const path: Pt[] = Array.from({ length: n }, () => ({ x: r() * 12000, y: r() * 9000 }));
  if (r() < 0.1) path.push({ ...path[0]! });
  return {
    path,
    closed: r() < 0.4,
    rope: {
      postDiameter: r() < 0.05 ? 0 : 40 + r() * 80,
      base: r() < 0.5 ? "round" : "square",
      baseWidth: 40 + r() * 200,
      stringer: pick(KINDS),
      stringerLength: r() < 0.05 ? 0 : 800 + r() * 3000,
      ropeDiameter: 10 + r() * 40,
      linkLength: 30 + r() * 150,
      idealSpacing: r() < 0.05 ? 0 : 900 + r() * 3000,
      ends: pick(ENDS),
    },
  };
}

/** One case: the module's strict answer, the public wrapper (module in use) and the TypeScript body must agree. */
function run(op: number, input: unknown[], wrapped: () => unknown, ts: () => unknown, what: string): void {
  cases++;
  const raw = strictOr(op, input);
  if (raw === HANDED) handed++;
  const want = ts() as { outlines: Pt[][]; lines: Pt[][]; circles: unknown[]; hidden: Pt[][]; loci: Pt[] } | string | number;
  const got = wrapped();
  if (typeof want === "string") messages++;
  else if (typeof want === "number") nonEmpty++;
  else if (want.outlines.length + want.lines.length + want.circles.length + want.hidden.length + want.loci.length > 0) nonEmpty++;
  check(same(got, want), `${what}: module against TypeScript`);
}

// deck (101)
for (let i = 0; i < 800; i++) {
  const d = deckGen();
  run(101, deckInput(d), () => stageDeck(d), () => stageDeckTs(d), `stageDeck ${i}`);
}
// plug (102)
for (let i = 0; i < 600; i++) {
  const outline = outlineGen();
  const l = legsGen();
  run(102, plugInput(outline, l), () => stagePlug(outline, l), () => stagePlugTs(outline, l), `stagePlug ${i}`);
}
// steps (103)
for (let i = 0; i < 800; i++) {
  const s = stepsGen();
  run(103, stepsInput(s), () => stageSteps(s), () => stageStepsTs(s), `stageSteps ${i}`);
}
// ramp floor length (104)
for (let i = 0; i < 400; i++) {
  const ramp = rampGen();
  run(104, rampFloorInput(ramp), () => rampFloorLength(ramp), () => rampFloorLengthTs(ramp), `rampFloorLength ${i}`);
}
// ramp (105)
for (let i = 0; i < 600; i++) {
  const ramp = rampGen();
  run(105, rampInput(ramp), () => stageRamp(ramp), () => stageRampTs(ramp), `stageRamp ${i}`);
}
// barrier (106)
for (let i = 0; i < 800; i++) {
  const g = ropeGen();
  run(106, ropeInput(g.path, g.closed, g.rope), () => ropeAndStanchion(g.path, g.closed, g.rope), () => ropeAndStanchionTs(g.path, g.closed, g.rope), `ropeAndStanchion ${i}`);
}

check(handed === 0, `no case handed to the TypeScript (${handed})`);

// ---- timing: the TypeScript body against the module, per call, best of three runs --------------------------------
function perCall(f: () => unknown, iterations: number): number {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) f();
    best = Math.min(best, (performance.now() - t0) / iterations);
  }
  return best;
}

const bigDeck: StageDeck = {
  shape: "round",
  width: 0,
  depth: 0,
  radius: 5000,
  sweep: 270,
  rails: ["straight", "toe", "straight", "none"],
  structure: "legsBraced",
  diameter: 100,
  profile: "round",
  spacing: 600,
  hideDeck: false,
};
const bigSteps: StageSteps = {
  structure: "open",
  stageHeight: 900,
  width: 1200,
  steps: 12,
  topStep: true,
  depth: 280,
  stringerLength: 3000,
  stringerWidth: 120,
  stringerType: "outside",
  extraStringers: 2,
  indent: 0,
  arrow: "up",
  arrowSize: 150,
  textHeight: 120,
  left: true,
  right: true,
  extraRails: 2,
};
const bigBarrier = { path: Array.from({ length: 20 }, (_, i) => ({ x: 900 * i, y: 3000 * Math.sin(i) })), closed: false };
const bigRope: RopeStanchion = {
  postDiameter: 60,
  base: "round",
  baseWidth: 120,
  stringer: "chain",
  stringerLength: 2000,
  ropeDiameter: 20,
  linkLength: 80,
  idealSpacing: 1500,
  ends: "none",
};
const timings: [string, number, number][] = [
  ["deck, round 270 degrees, braced legs at 600", perCall(() => stageDeckTs(bigDeck), 200), perCall(() => stageDeck(bigDeck), 200)],
  ["steps, open, 12 treads", perCall(() => stageStepsTs(bigSteps), 2000), perCall(() => stageSteps(bigSteps), 2000)],
  [
    "barrier, 20 points, chain",
    perCall(() => ropeAndStanchionTs(bigBarrier.path, bigBarrier.closed, bigRope), 500),
    perCall(() => ropeAndStanchion(bigBarrier.path, bigBarrier.closed, bigRope), 500),
  ],
];
for (const [what, ts, mod] of timings) console.log(`time ${what}: TypeScript ${ts.toFixed(4)} ms, module ${mod.toFixed(4)} ms`);

console.log(`stage shapes: ${cases} cases, ${nonEmpty} non-empty, ${messages} messages, ${handed} handed, ${failures} failures`);
if (failures > 0) process.exitCode = 1;
