// Checks stage.wasm (the Rust in ../rust/src/screen_shapes.rs, module 24, op 2401 for ledScreen) against screenShapes.ts's
// ledScreenTs, on seeded made-up LED arrays: every shape (flat and capped tiles and disks, tubes vertical and horizontal,
// domes), every base (blocks, frames, curtains, webs, vertical and horizontal strips, none), every row basis (counts and
// spacing, array width and spacing, array width and count), counts from 0 to 2,000 (the row's message past 1,000), cap
// depths, spacings, and NaN and Infinity (handed to the TypeScript). Compares the routed export with the TypeScript body
// (the routed call is the module's answer, decoded), and counts the valid rows compared. Then times the TypeScript
// against the module for a typical array.
// Run from web/:
//   npx tsx packages/stage/src/screenShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { blendedScreen, blendedScreenTs, type BlendedScreen, type MultipleProjector } from "./screenShapes.ts";
import { ledScreen, ledScreenTs, videoScreen, videoScreenTs, type LedBase, type LedBasis, type LedScreen, type LedShape, type ScreenFeet, type ScreenFrame, type ScreenSupport, type ScreenType, type VideoScreen, type ZoneReference } from "./screenShapes.ts";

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

const rnd = prng(24001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;

const SHAPES: LedShape[] = ["tileFlat", "tileCap", "diskFlat", "diskCap", "tube", "dome"];
const BASES: LedBase[] = ["blocks", "frame", "curtain", "web", "vertStrips", "horizStrips", "none"];
const BASIS: LedBasis[] = ["countsSpacing", "dimsSpacing", "dimsCounts"];
const WIDTHS = [5, 10, 33.5, 100, 600, 1200, 0, -4, NaN, Infinity];
const CAPS = [0, 5, 20, 45.5, -1];
const SPACINGS = [0, 5, 50, 0.25, -1, NaN];
const COUNTS = [0, 1, 3, 7, 40, 999, 1001, 2000, 2.6, NaN];
const ARRAY_WIDTHS = [0, 1000, 5000, 12000, 250, NaN];

// mostly valid rows (the tools' ranges), with some that the checks refuse
function ledCase(): LedScreen {
  const valid = chance(0.85);
  return {
    shape: pick(SHAPES),
    width: valid ? pick(WIDTHS.slice(0, 6)) : pick(WIDTHS),
    capDepth: valid ? pick([5, 20, 45.5]) : pick(CAPS),
    tubeVertical: chance(0.5),
    tubeLength: valid ? pick([300, 1200, 0.5]) : pick([0, 300, 1200, NaN]),
    basis: pick(BASIS),
    arrayWidth: valid ? pick([1000, 5000, 12000, 250]) : pick(ARRAY_WIDTHS),
    spacing: valid ? pick([0, 5, 50, 0.25]) : pick(SPACINGS),
    count: valid ? pick([1, 3, 7, 40, 999, 2.6]) : pick(COUNTS),
    base: pick(BASES),
  };
}

let cases = 0;
let nonEmpty = 0;
let messages = 0;
let validCompared = 0;
let outlines = 0;

const TARGET = 2000;
for (let n = 0; n < 60000 && cases < TARGET; n++) {
  const l = ledCase();
  cases++;
  const ts = ledScreenTs(l);
  const routed = ledScreen(l);
  check(same(routed, ts), `ledScreen routed ${JSON.stringify(l)}`);
  if (typeof ts === "string") {
    messages++;
    continue;
  }
  nonEmpty++;
  outlines += ts.outlines.length;
  if ([l.width, l.capDepth, l.tubeLength, l.spacing, l.count, l.arrayWidth].every(Number.isFinite)) validCompared++;
}

// a typical array, timed: 24 tiles in a row on blocks, with spacing
const typical: LedScreen = { shape: "tileFlat", width: 500, capDepth: 0, tubeVertical: false, tubeLength: 0, basis: "countsSpacing", arrayWidth: 0, spacing: 4, count: 24, base: "blocks" };
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => ledScreenTs(typical));
const wasmTime = timeOf(() => ledScreen(typical));
check(same(ledScreen(typical), ledScreenTs(typical)), "the typical array agrees");
console.log(`timing, ledScreen typical (24 tiles, blocks): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);

// videoScreen (op 2402): mostly valid screens, with the supports, feet, motors, projectors, cones and coverage zones
const TYPES: ScreenType[] = ["front", "rear", "led"];
const FRAMES: ScreenFrame[] = ["none", "frame", "border"];
const SUPPORTS: ScreenSupport[] = ["none", "goalpost", "tripod", "rollDown", "rollUp"];
const FEETS: ScreenFeet[] = ["both", "front", "back", "none"];
const REFS: ZoneReference[] = ["width", "height", "diagonal"];
function videoCase(): VideoScreen {
  const valid = chance(0.85);
  const far = valid ? pick([2, 5, 1.5]) : pick([0.5, 0, NaN]);
  const near = valid ? pick([0, 0.5, 1]) : pick([-1, NaN]);
  return {
    type: pick(TYPES),
    width: valid ? pick([1000, 2400, 5000, 600.5]) : pick([0, -3, NaN, 800]),
    height: valid ? pick([560, 1350, 2800]) : pick([0, -3, 1000]),
    frame: pick(FRAMES),
    borderLeft: pick([0, 20, 50, -10]),
    borderRight: pick([0, 20, 75.5]),
    frameDepth: valid ? pick([20, 60, 150]) : pick([0, -2, 40]),
    support: pick(SUPPORTS),
    feet: pick(FEETS),
    caseDepth: valid ? pick([300, 450]) : pick([0, -5]),
    motor: pick(["left", "right", "none"] as const),
    centreline: chance(0.4),
    projector: chance(0.6),
    cone: chance(0.5),
    throwRatio: valid ? pick([1.2, 0.8, 2.5]) : pick([0, -1]),
    coverage: {
      show: chance(0.5),
      reference: pick(REFS),
      maxAngle: valid ? pick([30, 60, 85]) : pick([0, 90, 120]),
      near: near,
      far: far,
    },
  };
}
let videoCases = 0;
let videoDrawn = 0;
let videoMessages = 0;
let videoValid = 0;
let videoZones = 0;
for (let n = 0; n < 60000 && videoCases < TARGET; n++) {
  const v = videoCase();
  videoCases++;
  const ts = videoScreenTs(v);
  const routed = videoScreen(v);
  check(same(routed, ts), `videoScreen routed ${JSON.stringify(v)}`);
  if (typeof ts === "string") {
    videoMessages++;
    continue;
  }
  videoDrawn++;
  if (ts.zone.length > 0) videoZones++;
  if ([v.width, v.height, v.borderLeft, v.borderRight, v.frameDepth, v.caseDepth, v.throwRatio, v.coverage.maxAngle, v.coverage.near, v.coverage.far].every(Number.isFinite)) videoValid++;
}
// a typical screen, timed: a rear-projected goalpost screen with its projector, cone, centre line and a coverage zone
const typicalVideo: VideoScreen = {
  type: "rear",
  width: 2400,
  height: 1350,
  frame: "frame",
  borderLeft: 20,
  borderRight: 20,
  frameDepth: 60,
  support: "goalpost",
  feet: "both",
  caseDepth: 300,
  motor: "none",
  centreline: true,
  projector: true,
  cone: true,
  throwRatio: 1.2,
  coverage: { show: true, reference: "diagonal", maxAngle: 60, near: 0.5, far: 3 },
};
const videoTsTime = timeOf(() => videoScreenTs(typicalVideo));
const videoWasmTime = timeOf(() => videoScreen(typicalVideo));
check(same(videoScreen(typicalVideo), videoScreenTs(typicalVideo)), "the typical screen agrees");
console.log(`timing, videoScreen typical (rear, goalpost, projector, cone, coverage zone): ${(videoTsTime * 1000).toFixed(2)} µs TypeScript, ${(videoWasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`videoScreen: ${videoCases} cases, ${videoDrawn} screens drawn (${videoZones} with a coverage zone), ${videoMessages} messages, ${videoValid} valid compared (finite inputs), failures ${failures}`);

// blendedScreen (op 2403): the video screen with its projectors over blendAreas' areas, the projectors' sides, cones and
// centre lines, the messages (the screen's, blendAreas', the projectors' throw ratio and horizontal space), and bad numbers.
// Counts the module answers (the call itself, through wasm.call) so a silent hand-off to the TypeScript cannot pass.
const MULTIPLES: MultipleProjector[] = ["single", "stacked", "sideBySide"];
function blendCase(): BlendedScreen {
  const valid = chance(0.85);
  const screen = videoCase();
  return {
    screen: { ...screen, type: valid ? pick(["front", "rear"] as const) : pick(TYPES) },
    projectorAspect: valid ? pick([1.78, 1.6, 1.333]) : pick([0, -1, NaN]),
    overshoot: valid ? pick([0, 5, 10, 25.5]) : pick([-1, 100, NaN]),
    areas: valid ? pick([1, 2, 3, 4, 0, 2.6]) : pick([NaN, 40, 100, Infinity]),
    throwRatio: valid ? pick([1.2, 0.8, 2.5]) : pick([0, -1, NaN]),
    projectors: chance(0.7),
    multiple: pick(MULTIPLES),
    horizSpace: valid ? pick([0, 100, 500]) : pick([-5, NaN]),
    cones: chance(0.5),
    centrelines: chance(0.5),
  };
}
const blendRealCall = wasm.call.bind(wasm);
let blendModuleCalls = 0;
(wasm as unknown as { call: typeof wasm.call }).call = ((op: number, args: unknown[]) => {
  if (op === 2403) blendModuleCalls++;
  return blendRealCall(op, args as never);
}) as typeof wasm.call;
let blendCases = 0;
let blendDrawn = 0;
let blendMessages = 0;
let blendValid = 0;
let blendAreasSeen = 0;
// at least TARGET cases, and at least 1,000 valid compared (the generator refuses often, so it runs on until then)
for (let n = 0; n < 60000 && (blendCases < TARGET || blendValid < 1000); n++) {
  const b = blendCase();
  blendCases++;
  const before = blendModuleCalls;
  const ts = blendedScreenTs(b);
  const routed = blendedScreen(b);
  check(same(routed, ts), `blendedScreen routed ${JSON.stringify(b)}`);
  if (typeof ts === "string") {
    blendMessages++;
    continue;
  }
  blendDrawn++;
  check(blendModuleCalls === before + 1, `blendedScreen went to the module ${JSON.stringify(b)}`);
  if (b.projectors) blendAreasSeen++;
  if ([b.screen.width, b.screen.height, b.projectorAspect, b.overshoot, b.areas, b.throwRatio, b.horizSpace].every(Number.isFinite)) blendValid++;
}
const blendTypical: BlendedScreen = { screen: typicalVideo, projectorAspect: 1.2, overshoot: 10, areas: 3, throwRatio: 1.2, projectors: true, multiple: "sideBySide", horizSpace: 100, cones: true, centrelines: true };
const blendTsTime = timeOf(() => blendedScreenTs(blendTypical));
const blendWasmTime = timeOf(() => blendedScreen(blendTypical));
check(same(blendedScreen(blendTypical), blendedScreenTs(blendTypical)), "the typical blended screen agrees");
console.log(`timing, blendedScreen typical (rear, goalpost, 3 areas side by side, cones, centre lines): ${(blendTsTime * 1000).toFixed(2)} µs TypeScript, ${(blendWasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`blendedScreen: ${blendCases} cases, ${blendDrawn} drawn (${blendAreasSeen} with projectors), ${blendMessages} messages, ${blendValid} valid compared (finite inputs), module calls ${blendModuleCalls}, failures ${failures}`);

console.log(`ledScreen: ${cases} cases, ${nonEmpty} arrays drawn (${outlines} outlines), ${messages} messages, ${validCompared} valid compared (finite inputs), failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
