// Checks building.wasm (the Rust in ../rust, module 13: mep.rs, ops 1301 receptacle, 1302 wallSwitch, 1303 commDevice and
// 1304 fixture) against mepShapes.ts's TypeScript bodies (receptacleTs, wallSwitchTs, commDeviceTs, fixtureTs): the same
// indicator to the bit, on seeded made-up inputs. Most inputs are valid (the types, configurations, locations, mountings and
// labels the tool offers, scales of paper to drawing); a smaller set is invalid (a label that is not a string, which the
// TypeScript's trim throws on, an unknown type or configuration, a scale given as a string). Invalid inputs the module hands
// over must give the TypeScript's answer (or its throw). Then checks the routed exports and times the TypeScript against the
// module for a typical indicator. Run from web/:
//   npx tsx packages/building/src/mepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  commDevice,
  commDeviceTs,
  fixture,
  fixtureTs,
  indicatorOf,
  receptacle,
  receptacleTs,
  wallSwitch,
  wallSwitchTs,
  type CommConfig,
  type CommDevice,
  type DeviceLocation,
  type Fixture,
  type FixtureMounting,
  type FixtureType,
  type IndicatorDrawing,
  type Receptacle,
  type ReceptacleConfig,
  type ReceptacleType,
  type Switch,
  type SwitchConfig,
} from "./mepShapes.ts";

let failures = 0;
let valid = 0;
let nonEmpty = 0;
let handed = 0;
let refused = 0;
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

/** The TypeScript's answer, or undefined when it throws. */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

const LABELS = ["", "   ", "A1", " 20A ", "Kitchen", " G ", "Bell  ", "x".repeat(40), "\t2\n"];
const SCALES = [1, 0.5, 2.5, 1.25, 0.01, 4, 0.2];

/** One indicator's check: the module against the TypeScript body, then the routed export. */
function checkOne(
  name: string,
  op: number,
  o: unknown,
  k: unknown,
  tsFn: (o: never, k: number) => IndicatorDrawing,
  routedFn: (o: never, k: number) => IndicatorDrawing,
  isValid: boolean,
): void {
  const args = [o, k] as const;
  const tsOut = tsOr(() => tsFn(o as never, k as number));
  const raw = strictOr(op, [...args]);
  if (raw === HANDED) {
    handed++;
    const routed = tsOr(() => routedFn(o as never, k as number));
    check(same(routed, tsOut), `${name}: handed input gives the TypeScript's answer`);
    if (tsOut === undefined) refused++;
    return;
  }
  if (isValid) {
    valid++;
    if (tsOut && tsOut.outlines.length + tsOut.lines.length + tsOut.circles.length + tsOut.texts.length > 0) nonEmpty++;
  }
  check(tsOut !== undefined, `${name}: the TypeScript answers (valid=${isValid})`);
  if (tsOut === undefined) {
    refused++;
    return;
  }
  check(same(indicatorOf(raw as never), tsOut), `${name}: module agrees with the TypeScript body`);
  check(same(tsOr(() => routedFn(o as never, k as number)), tsOut), `${name}: routed export agrees with the TypeScript body`);
}

const rand = prng(0x1313);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

const RECEP_TYPES: ReceptacleType[] = ["regular", "split", "special", "range", "junction"];
const RECEP_CONFIGS: ReceptacleConfig[] = ["simplex", "duplex", "triplex", "quad"];
const LOCATIONS: DeviceLocation[] = ["floor", "wall", "ceiling"];
const SWITCH_CONFIGS: SwitchConfig[] = ["regular", "ceilingPull", "singleRecep", "doubleRecep"];
const COMM_CONFIGS: CommConfig[] = [
  "telephone",
  "data",
  "dataVoice",
  "tv",
  "watchman",
  "sound",
  "staff",
  "paging",
  "fireAlarm",
  "clock",
  "nurseCall",
  "pushbutton",
  "bell",
  "bellTransformer",
  "chime",
  "doorOpener",
];
const MOUNTINGS: FixtureMounting[] = ["surface", "recessed", "pendant"];
const FIXTURE_LOCATIONS: Exclude<DeviceLocation, "floor">[] = ["wall", "ceiling"];
const FIXTURE_TYPES: FixtureType[] = ["downLight", "wallWash", "standard"];

const N_VALID = 1200;
const N_INVALID = 150;

for (let i = 0; i < N_VALID; i++) {
  const o: Receptacle = { type: pick(RECEP_TYPES), config: pick(RECEP_CONFIGS), location: pick(LOCATIONS), label: pick(LABELS) };
  checkOne("receptacle", 1301, o, pick(SCALES), receptacleTs as never, receptacle as never, true);
}
for (let i = 0; i < N_INVALID; i++) {
  const k = Math.floor(rand() * 4);
  const o: Receptacle = { type: pick(RECEP_TYPES), config: pick(RECEP_CONFIGS), location: pick(LOCATIONS), label: pick(LABELS) };
  if (k === 0) checkOne("receptacle", 1301, { ...o, label: undefined }, 1, receptacleTs as never, receptacle as never, false);
  if (k === 1) checkOne("receptacle", 1301, { ...o, type: "bogus" as ReceptacleType }, pick(SCALES), receptacleTs as never, receptacle as never, false);
  if (k === 2) checkOne("receptacle", 1301, o, "2" as unknown, receptacleTs as never, receptacle as never, false);
  if (k === 3) checkOne("receptacle", 1301, { ...o, location: 3 as unknown as DeviceLocation }, pick(SCALES), receptacleTs as never, receptacle as never, false);
}

for (let i = 0; i < N_VALID; i++) {
  const o: Switch = { config: pick(SWITCH_CONFIGS), label: pick(LABELS) };
  checkOne("wallSwitch", 1302, o, pick(SCALES), wallSwitchTs as never, wallSwitch as never, true);
}
for (let i = 0; i < N_INVALID; i++) {
  const o: Switch = { config: pick(SWITCH_CONFIGS), label: pick(LABELS) };
  if (i % 2 === 0) checkOne("wallSwitch", 1302, { ...o, label: 7 as unknown as string }, 1, wallSwitchTs as never, wallSwitch as never, false);
  else checkOne("wallSwitch", 1302, { ...o, config: "dimmer" as unknown as SwitchConfig }, pick(SCALES), wallSwitchTs as never, wallSwitch as never, false);
}

for (let i = 0; i < N_VALID; i++) {
  const o: CommDevice = { config: pick(COMM_CONFIGS), label: pick(LABELS) };
  checkOne("commDevice", 1303, o, pick(SCALES), commDeviceTs as never, commDevice as never, true);
}
for (let i = 0; i < N_INVALID; i++) {
  const o: CommDevice = { config: pick(COMM_CONFIGS), label: pick(LABELS) };
  if (i % 2 === 0) checkOne("commDevice", 1303, { ...o, label: null as unknown as string }, 1, commDeviceTs as never, commDevice as never, false);
  else checkOne("commDevice", 1303, { ...o, config: "intercom" as unknown as CommConfig }, pick(SCALES), commDeviceTs as never, commDevice as never, false);
}

for (let i = 0; i < N_VALID; i++) {
  const o: Fixture = {
    mounting: pick(MOUNTINGS),
    location: pick(FIXTURE_LOCATIONS),
    type: pick(FIXTURE_TYPES),
    emergency: rand() < 0.3,
    label: pick(LABELS),
  };
  checkOne("fixture", 1304, o, pick(SCALES), fixtureTs as never, fixture as never, true);
}
for (let i = 0; i < N_INVALID; i++) {
  const o: Fixture = { mounting: pick(MOUNTINGS), location: pick(FIXTURE_LOCATIONS), type: pick(FIXTURE_TYPES), emergency: false, label: pick(LABELS) };
  if (i % 2 === 0) checkOne("fixture", 1304, { ...o, emergency: 1 as unknown as boolean }, 1, fixtureTs as never, fixture as never, false);
  else checkOne("fixture", 1304, { ...o, mounting: "track" as unknown as FixtureMounting }, pick(SCALES), fixtureTs as never, fixture as never, false);
}

// the routed exports on a typical indicator each: a duplex wall receptacle, a wall switch, a telephone, a recessed down light
const typical: [string, () => unknown, () => unknown][] = [
  ["receptacle", () => receptacleTs({ type: "regular", config: "duplex", location: "wall", label: "R2" }, 1), () => receptacle({ type: "regular", config: "duplex", location: "wall", label: "R2" }, 1)],
  ["wallSwitch", () => wallSwitchTs({ config: "regular", label: "S1" }, 1), () => wallSwitch({ config: "regular", label: "S1" }, 1)],
  ["commDevice", () => commDeviceTs({ config: "telephone", label: "T" }, 1), () => commDevice({ config: "telephone", label: "T" }, 1)],
  ["fixture", () => fixtureTs({ mounting: "recessed", location: "ceiling", type: "downLight", emergency: false, label: "L" }, 1), () => fixture({ mounting: "recessed", location: "ceiling", type: "downLight", emergency: false, label: "L" }, 1)],
];
for (const [name, tsf, routed] of typical) check(same(routed(), tsf()), `${name}: typical routed equals TypeScript`);

function time(label: string, f: () => unknown, n: number): void {
  for (let i = 0; i < 200; i++) f();
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    best = Math.min(best, (performance.now() - t0) / n);
  }
  console.log(`time ${label}: ${(best * 1000).toFixed(1)} us`);
}
for (const [name, tsf, routed] of typical) {
  time(`${name}, TypeScript`, tsf, 5000);
  time(`${name}, module (routed)`, routed, 5000);
}

console.log(`mep: ${valid} valid compared (${nonEmpty} with parts), ${handed} handed (${refused} refused by both), ${failures} failures`);
console.log(failures === 0 ? `mep indicators: all ${valid} valid and ${handed} handed inputs agree with the TypeScript` : `mep indicators: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
