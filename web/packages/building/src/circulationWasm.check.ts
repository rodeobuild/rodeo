// Checks building.wasm (the Rust in ../rust, module 11: circulation.rs, op 1101) against circulationShapes.ts's TypeScript
// body (elevatorTs): the same values to the bit, on seeded made-up elevators: every door type, front and rear door choices
// (none, the cab's, both), cab in or out, offsets to either side, sizes of zero, negative and large, clearances of none and
// large, and the TypeScript's own problems and refusals; a door type the TypeScript does not draw (which it throws on) and
// a flag that is not a boolean are handed over. Then checks the routed export (elevator) and times the TypeScript against
// the module for a typical elevator. Run from web/:
//   npx tsx packages/building/src/circulationWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  elevator,
  elevatorTs,
  elevatorProblem,
  escalator,
  escalatorTs,
  ramp,
  rampTs,
  simpleStair,
  simpleStairTs,
  type FlightConfig,
  type Ramp,
  type SimpleStair,
  type StairConfig,
  type TravelArrow,
  type Balustrade,
  type Elevator,
  type ElevatorDoors,
  type ElevatorDoorType,
  type Escalator,
  type EscalatorCut,
} from "./circulationShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let refused = 0;
let handed = 0;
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

/** The TypeScript's answer, or undefined when it throws (the case is then checked as a throw). */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

const DOOR_TYPES: ElevatorDoorType[] = ["single", "bipass", "bipart", "bipart2"];
const FRONTS: Exclude<ElevatorDoors, "none">[] = ["cab", "both"];
const REARS: ElevatorDoors[] = ["none", "cab", "both"];

function randomElevator(rand: () => number): Elevator {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const pickMostly = <T>(good: readonly T[], odd: readonly T[]): T => {
    const from = rand() < 0.85 ? good : odd;
    return from[Math.floor(rand() * from.length)]!;
  };
  const e: Elevator = {
    hoistwayWidth: pickMostly([2400, 1800, 3000], [0, -100, 900]),
    hoistwayDepth: pickMostly([2600, 2000, 3400], [0, 900]),
    front: pick(FRONTS),
    rear: pick(REARS),
    doorType: pickMostly(DOOR_TYPES, DOOR_TYPES),
    doorWidth: pickMostly([900, 800, 1200], [0, 3000]),
    doorOffset: pickMostly([0, 100, -200, 0], [400]),
    cab: rand() < 0.8,
    cabWidth: pickMostly([1100, 1400, 800], [0]),
    cabDepth: pickMostly([1400, 1100], [0]),
    cabWall: pickMostly([100, 150], [0, -10]),
    cabOffset: pickMostly([0, 200, -150], [600]),
    clearance: pickMostly([300, 50, 1000], [0, -5]),
  };
  if (rand() < 0.02) (e as unknown as Record<string, unknown>).doorType = "revolving";
  if (rand() < 0.02) (e as unknown as Record<string, unknown>).cab = 1;
  return e;
}

const rand = prng(11011);
const N = 3000;
for (let c = 0; c < N; c++) {
  const e = randomElevator(rand);
  const tsOut = tsOr(() => elevatorTs(e));
  if (tsOut === undefined) {
    // the TypeScript throws on a door type it does not draw: the module hands the input over, so the routed export must throw too
    handed++;
    let threw = false;
    try {
      elevator(e);
    } catch {
      threw = true;
    }
    check(threw, `case ${c}: the routed export throws where the TypeScript does`);
    cases++;
    continue;
  }
  const modOut = strictOr(1101, [e]);
  if (modOut === HANDED) {
    handed++;
    check(same(elevator(e), tsOut), `case ${c}: routed export (handed) agrees`);
    cases++;
    continue;
  }
  check(same(elevator(e), tsOut), `case ${c}: routed export agrees with the TypeScript`);
  if (tsOut === null) refused++;
  else if (tsOut.outlines.length > 0) nonEmpty++;
  cases++;
}
console.log(`elevator: ${cases} cases, ${nonEmpty} non-empty, ${refused} refused (problem), ${handed} handed`);

// escalators (op 1102): seeded made-up escalators, every balustrade and cut choice, pit and headroom on or off, heights and
// slopes that are refused, zero and large steps, and a balustrade the TypeScript does not draw (it throws)
/** a typical escalator: 4.2 m floor to floor at 30 degrees, 800 mm steps, a glass balustrade, a lead-in of one step */
const typicalEscalator: Escalator = { height: 4200, slope: 30, stepWidth: 800, leadIn: 1, balustrade: "glass", cut: "none", floorDepth: 4000, pit: true, headroom: true };
const ESCALATOR_BALUSTRADES: Balustrade[] = ["glass", "solid"];
const ESCALATOR_CUTS: EscalatorCut[] = ["up", "down", "none"];
function randomEscalator(rand: () => number): Escalator {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const pickMostly = <T>(good: readonly T[], odd: readonly T[]): T => {
    const from = rand() < 0.85 ? good : odd;
    return from[Math.floor(rand() * from.length)]!;
  };
  const e: Escalator = {
    height: pickMostly([3000, 4200, 6000, 2500], [0, -10, 1e9, Infinity]),
    slope: pickMostly([30, 35, 45, 12], [0, 90, 60, -5]),
    stepWidth: pickMostly([800, 1000], [0, -1]),
    leadIn: pickMostly([0, 1, 2], [-1, 5]),
    balustrade: pick(ESCALATOR_BALUSTRADES),
    cut: pick(ESCALATOR_CUTS),
    floorDepth: pickMostly([4000, 2500, 0], [-1, 8000]),
    pit: rand() < 0.5,
    headroom: rand() < 0.5,
  };
  if (rand() < 0.02) (e as unknown as Record<string, unknown>).balustrade = "chrome";
  if (rand() < 0.02) (e as unknown as Record<string, unknown>).cut = "sideways";
  return e;
}
{
  let eCases = 0;
  let eNonEmpty = 0;
  let eRefused = 0;
  let eThrew = 0;
  let eHanded = 0;
  const erand = prng(11012);
  for (let c = 0; c < 2000; c++) {
    const e = randomEscalator(erand);
    const tsOut = tsOr(() => escalatorTs(e));
    if (tsOut === undefined) {
      eThrew++;
      let threw = false;
      try {
        escalator(e);
      } catch {
        threw = true;
      }
      check(threw, `escalator ${c}: the routed export throws where the TypeScript does`);
      eCases++;
      continue;
    }
    const modOut = strictOr(1102, [e]);
    if (modOut === HANDED) eHanded++;
    check(same(escalator(e), tsOut), `escalator ${c}: routed export agrees with the TypeScript`);
    if (tsOut === null) eRefused++;
    else if (tsOut.outlines.length > 0) eNonEmpty++;
    eCases++;
  }
  console.log(`escalator: ${eCases} cases, ${eNonEmpty} non-empty, ${eRefused} refused, ${eThrew} the TypeScript throws on, ${eHanded} handed`);
  check(eNonEmpty > 0, "some escalators are drawn");
}
// ramps (op 1103): seeded made-up ramps and landings: every configuration (straight, landing, left, right, backLeft, backRight,
// and one the TypeScript does not name), curved or not, a stair break above and below the cut height, rails, every arrow,
// offsets of both signs, slopes of zero, one and out of range, and the TypeScript's problems. Nothing is handed over here
// (the module reads each field the TypeScript reads); a field that is not a number or a flag would be.
const RAMP_CONFIGS: string[] = ["straight", "landing", "left", "right", "backLeft", "backRight", "sideways"];
const RAMP_ARROWS: string[] = ["none", "up", "down"];
function randomRamp(rand: () => number): Ramp {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const pickMostly = <T>(good: readonly T[], odd: readonly T[]): T => {
    const from = rand() < 0.85 ? good : odd;
    return from[Math.floor(rand() * from.length)]!;
  };
  return {
    width: pickMostly([1000, 1200, 900], [0, -5]),
    height: pickMostly([300, 900, 1500, 4000, 1200], [0, 1e9]),
    slope: pickMostly([1 / 12, 0.1, 0.5, 1, 0.2], [0, 1.5, 0.5]),
    config: pickMostly(RAMP_CONFIGS, ["sideways"]) as FlightConfig,
    landingHeight: pickMostly([450, 700, 900], [0, -1]),
    offset1: pickMostly([0, 200, -300, -600], [-100]),
    offset2: pickMostly([0, 100], [-5]),
    curved: rand() < 0.4,
    stairBreak: rand() < 0.4,
    leftRail: rand() < 0.5,
    rightRail: rand() < 0.5,
    railWidth: pickMostly([50, 80], [0, -5, 900]),
    arrow: pick(RAMP_ARROWS) as TravelArrow,
    textHeight: pickMostly([100, 150], [0]),
  };
}
{
  let rCases = 0;
  let rNonEmpty = 0;
  let rRefused = 0;
  const rrand = prng(11013);
  for (let c = 0; c < 3000; c++) {
    const r = randomRamp(rrand);
    const tsOut = tsOr(() => rampTs(r));
    check(tsOut !== undefined, `ramp ${c}: the TypeScript does not throw`);
    if (tsOut === undefined) continue;
    const modOut = strictOr(1103, [r]);
    check(modOut !== HANDED, `ramp ${c}: the module answers (no hand-over)`);
    check(same(ramp(r), tsOut), `ramp ${c}: routed export agrees with the TypeScript`);
    if (tsOut === null) rRefused++;
    else if (tsOut.outlines.length + tsOut.lines.length + tsOut.filled.length > 0) rNonEmpty++;
    rCases++;
  }
  console.log(`ramp: ${rCases} cases, ${rNonEmpty} non-empty, ${rRefused} refused (problem)`);
}
// simple stairs (op 1104): seeded made-up stairs: every config (straight, landing, left, right, backLeft, backRight, the two
// Odd ones, and one the TypeScript does not name), curved, lower breaks above and below the cut, top treads, stringers of
// none and of some, rails, every arrow, show data on and off, landing treads of none, one, many and fractional, heights of
// zero, a few risers, over the limit and infinite. The riser text is a function the module cannot call: the module returns
// the label counts and the TypeScript words them, so the words are compared too.
const STAIR_CONFIGS: string[] = ["straight", "landing", "left", "right", "backLeft", "backRight", "backLeftOdd", "backRightOdd", "sideways"];
function randomStair(rand: () => number): SimpleStair {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const pickMostly = <T>(good: readonly T[], odd: readonly T[]): T => {
    const from = rand() < 0.85 ? good : odd;
    return from[Math.floor(rand() * from.length)]!;
  };
  return {
    width: pickMostly([1200, 900, 1500], [0, -4]),
    height: pickMostly([2700, 3600, 4200, 1800], [0, 15000, Infinity]),
    maxRiser: pickMostly([175, 200, 150], [0]),
    tread: pickMostly([280, 250], [0]),
    config: pickMostly(STAIR_CONFIGS, ["sideways"]) as StairConfig,
    landingTread: pickMostly([3, 5, 2], [0, 2.5, 9, -1]),
    separation: pickMostly([0, 900, 2000], [-5]),
    offset1: pickMostly([0, 300, -800], [-200]),
    offset2: pickMostly([0, 200], [-5]),
    curved: rand() < 0.3,
    stringerWidth: pickMostly([0, 60], [1000, -1]),
    stringerOffset: pickMostly([0, 40], [-3]),
    lowerBreak: rand() < 0.4,
    showData: rand() < 0.6,
    topTread: rand() < 0.4,
    leftRail: rand() < 0.4,
    rightRail: rand() < 0.4,
    railWidth: pickMostly([50, 80], [0, 800]),
    arrow: pick(["none", "up", "down", "left"] as TravelArrow[]),
    textHeight: pickMostly([100, 150], [0]),
  };
}
{
  const riserText = (mm: number): string => mm.toFixed(1);
  let sCases = 0;
  let sNonEmpty = 0;
  let sRefused = 0;
  let sLabelled = 0;
  const srand = prng(11014);
  for (let c = 0; c < 3000; c++) {
    const s = randomStair(srand);
    const tsOut = tsOr(() => simpleStairTs(s, riserText));
    check(tsOut !== undefined, `stair ${c}: the TypeScript does not throw`);
    if (tsOut === undefined) continue;
    const modOut = strictOr(1104, [s]);
    check(modOut !== HANDED, `stair ${c}: the module answers (no hand-over)`);
    check(same(simpleStair(s, riserText), tsOut), `stair ${c}: routed export agrees with the TypeScript`);
    if (tsOut === null) sRefused++;
    else {
      if (tsOut.outlines.length + tsOut.lines.length + tsOut.filled.length + tsOut.texts.length > 0) sNonEmpty++;
      if (tsOut.texts.length > 0) sLabelled++;
    }
    sCases++;
  }
  console.log(`simple stair: ${sCases} cases, ${sNonEmpty} non-empty, ${sRefused} refused (problem), ${sLabelled} with labels`);
}
const typicalStair: SimpleStair = {
  width: 1200,
  height: 3600,
  maxRiser: 180,
  tread: 280,
  config: "landing",
  landingTread: 6,
  separation: 0,
  offset1: 0,
  offset2: 0,
  curved: false,
  stringerWidth: 60,
  stringerOffset: 40,
  lowerBreak: true,
  showData: true,
  topTread: true,
  leftRail: true,
  rightRail: true,
  railWidth: 50,
  arrow: "up",
  textHeight: 100,
};
const typicalStairText = (mm: number): string => mm.toFixed(1);
check(same(simpleStair(typicalStair, typicalStairText), simpleStairTs(typicalStair, typicalStairText)), "a typical stair agrees");
check(strictOr(1104, [typicalStair]) !== HANDED, "a typical stair is answered by the module");

const typicalRamp: Ramp ={ width: 1200, height: 900, slope: 1 / 12, config: "landing", landingHeight: 450, offset1: 0, offset2: 0, curved: false, stairBreak: false, leftRail: true, rightRail: true, railWidth: 50, arrow: "up", textHeight: 100 };
check(same(ramp(typicalRamp), rampTs(typicalRamp)), "a typical ramp agrees");
check(strictOr(1103, [typicalRamp]) !== HANDED, "a typical ramp is answered by the module");
check(same(escalator(typicalEscalator), escalatorTs(typicalEscalator)), "a typical escalator agrees");
check(strictOr(1102, [typicalEscalator]) !== HANDED, "a typical escalator is answered by the module, not handed");

// a typical elevator: a 2.4 m hoistway, bipart doors on the cab's front and both sides, a 1.1 m cab
const typical: Elevator = {
  hoistwayWidth: 2400,
  hoistwayDepth: 2600,
  front: "both",
  rear: "cab",
  doorType: "bipart",
  doorWidth: 900,
  doorOffset: 0,
  cab: true,
  cabWidth: 1100,
  cabDepth: 1400,
  cabWall: 150,
  cabOffset: 0,
  clearance: 300,
};
check(elevatorProblem(typical) === null, "the typical elevator has no problem");
check(strictOr(1101, [typical]) !== HANDED, "a typical elevator is answered by the module, not handed");
check(same(elevator(typical), elevatorTs(typical)), "typical elevator agrees");

function time(f: () => unknown, runs: number): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) f();
    best = Math.min(best, (performance.now() - t0) / runs);
  }
  return best;
}
const tsMs = time(() => elevatorTs(typical), 5000);
const modMs = time(() => elevator(typical), 5000);
console.log(`timing, typical elevator (2.4 m hoistway, bipart doors, 1.1 m cab): TS ${(tsMs * 1000).toFixed(1)} us, module ${(modMs * 1000).toFixed(1)} us`);
const escTsMs = time(() => escalatorTs(typicalEscalator), 2000);
const escModMs = time(() => escalator(typicalEscalator), 2000);
console.log(`timing, typical escalator (4.2 m rise, 30 degrees, 800 mm steps, glass, pit and headroom): TS ${(escTsMs * 1000).toFixed(1)} us, module ${(escModMs * 1000).toFixed(1)} us`);
const rampTsMs = time(() => rampTs(typicalRamp), 2000);
const rampModMs = time(() => ramp(typicalRamp), 2000);
console.log(`timing, typical ramp (1.2 m wide, 900 mm rise, 1:12, landing at 450 mm, rails, arrow): TS ${(rampTsMs * 1000).toFixed(1)} us, module ${(rampModMs * 1000).toFixed(1)} us`);
const stairTsMs = time(() => simpleStairTs(typicalStair, typicalStairText), 2000);
const stairModMs = time(() => simpleStair(typicalStair, typicalStairText), 2000);
console.log(`timing, typical stair (3.6 m rise, 180 mm risers, landing, stringers, rails, labels): TS ${(stairTsMs * 1000).toFixed(1)} us, module ${(stairModMs * 1000).toFixed(1)} us`);

if (failures > 0) {
  console.log(`elevator: ${failures} failures`);
  process.exit(1);
}
console.log("elevator: all elevators agree with the TypeScript");
