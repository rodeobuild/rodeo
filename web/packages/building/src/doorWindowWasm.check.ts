// Checks building.wasm (the Rust in ../rust, module 12: door_window.rs, ops 1201 drawDoor and 1202 drawWindow) against
// doorWindowShapes.ts's TypeScript bodies (drawDoorTs, drawWindowTs): the same plan shapes, solids and opening to the bit, in
// the same order, on seeded made-up doors and windows. Most inputs are valid (the sizes, counts and options the tools offer);
// a smaller set is invalid (zero or negative sizes, a string where a number goes, an unknown configuration, a non-finite
// columns count that the TypeScript refuses). Invalid inputs that the module hands over must give the TypeScript's answer
// (or its throw). Then checks the routed exports and times the TypeScript against the module for a typical door and window.
// Run from web/:
//   npx tsx packages/building/src/doorWindowWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  DOOR_CONFIGS,
  WINDOW_CONFIGS,
  drawDoor,
  drawDoorTs,
  drawWindow,
  drawWindowTs,
  drawnOf,
  type Drawn,
  type DoorParams,
  type LeafKind,
  type WindowParams,
  type DoorConfig,
  type WindowConfig,
  type FlatDrawn,
} from "./doorWindowShapes.ts";

let failures = 0;
let doorCases = 0;
let doorValid = 0;
let doorNonEmpty = 0;
let windowCases = 0;
let windowValid = 0;
let windowNonEmpty = 0;
let handed = 0;
let throws = 0;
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

/** Whether a call throws. */
function throwsOf(f: () => unknown): boolean {
  try {
    f();
    return false;
  } catch {
    return true;
  }
}

const LEAVES: LeafKind[] = ["Solid", "Panel", "Glass"];

function randomDoor(rand: () => number): DoorParams {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const p: DoorParams = {
    width: pick([600, 700, 800, 900, 1000, 1200, 1500, 2000, 2400]),
    height: pick([1900, 2000, 2100, 2200, 2400]),
    config: pick(DOOR_CONFIGS),
    thickness: pick([35, 40, 45, 50]),
    jambWidth: pick([40, 50, 60, 75]),
    jambDepth: pick([60, 100, 150, 200]),
    wallThickness: pick([100, 150, 200, 300]),
    openAngle: pick([10, 30, 60, 90, 110, 180]),
    leaf: pick(LEAVES),
    threshold: rand() < 0.5,
    transom: rand() < 0.3 ? pick([150, 250, 400]) : 0,
    sideLights: { left: rand() < 0.25 ? pick([300, 450]) : 0, right: rand() < 0.25 ? pick([300, 450]) : 0 },
    trim: { interior: rand() < 0.4 ? pick([19, 50]) : 0, exterior: rand() < 0.4 ? pick([19, 50]) : 0 },
  };
  return p;
}

/** a door with one field broken: a zero or negative size, a string where a number goes, an unknown configuration */
function brokenDoor(rand: () => number): DoorParams {
  const p = randomDoor(rand);
  const k = Math.floor(rand() * 6);
  if (k === 0) return { ...p, width: rand() < 0.5 ? 0 : -900 };
  if (k === 1) return { ...p, height: "2100" as unknown as number };
  if (k === 2) return { ...p, config: "Dutch door" as unknown as DoorConfig };
  if (k === 3) return { ...p, threshold: 1 as unknown as boolean };
  if (k === 4) return { ...p, sideLights: { left: NaN, right: 0 } };
  return { ...p, leaf: "Wood" as unknown as LeafKind, jambDepth: 0 };
}

const WIN_CONFIGS: WindowConfig[] = [...WINDOW_CONFIGS];

function randomWindow(rand: () => number): WindowParams {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  return {
    width: pick([900, 1000, 1200, 1500, 1800, 2400]),
    height: pick([600, 900, 1200, 1500, 2100]),
    sill: pick([0, 600, 900, 1000, 1200]),
    config: pick(WIN_CONFIGS),
    jambWidth: pick([40, 50, 60]),
    jambDepth: pick([60, 100, 150]),
    sashWidth: pick([30, 40, 50]),
    sashDepth: pick([30, 50, 80, 120]),
    wallThickness: pick([100, 150, 200, 300]),
    columns: pick([1, 1, 2, 3, 4]),
    rows: pick([1, 1, 2, 3, 4]),
    sillDepth: rand() < 0.3 ? pick([50, 100, 200]) : 0,
    trim: { interior: rand() < 0.4 ? pick([19, 50]) : 0, exterior: rand() < 0.4 ? pick([19, 50]) : 0 },
  };
}

/** a window with one field broken: a non-finite columns count (refused), a string where a number goes, an unknown configuration */
function brokenWindow(rand: () => number): WindowParams {
  const p = randomWindow(rand);
  const k = Math.floor(rand() * 4);
  if (k === 0) return { ...p, columns: Infinity };
  if (k === 1) return { ...p, sashWidth: "40" as unknown as number };
  if (k === 2) return { ...p, config: "Awning-ish" as unknown as WindowConfig };
  return { ...p, rows: NaN };
}

/** The flat drawing the module returns for a call (the raw answer, rebuilt by drawnOf when compared with the TypeScript). */
function rebuilt(out: unknown): Drawn {
  return drawnOf(out as FlatDrawn);
}

function checkDoor(p: DoorParams, valid: boolean): void {
  doorCases++;
  const tsOut = tsOr(() => drawDoorTs(p));
  const modRaw = strictOr(1201, [p]);
  const routed = tsOr(() => drawDoor(p));
  if (modRaw === HANDED) {
    handed++;
    check(same(routed, tsOut), `door ${p.config}: handed input gives the TypeScript's answer`);
    return;
  }
  if (valid) {
    doorValid++;
    if (tsOut && tsOut.solids.length > 0) doorNonEmpty++;
  }
  check(tsOut !== undefined, `door ${p.config}: the TypeScript answers (valid=${valid})`);
  check(same(rebuilt(modRaw), tsOut), `door ${p.config} ${p.width}x${p.height}: module agrees with drawDoorTs`);
  // a jamb 0 deep is left out of what is drawn, after either writer (withoutFlat)
  if (p.jambDepth !== 0) check(same(routed, tsOut), `door ${p.config}: routed drawDoor agrees with drawDoorTs`);
}

function checkWindow(p: WindowParams, valid: boolean): void {
  windowCases++;
  const tsOut = tsOr(() => drawWindowTs(p));
  const threwTs = tsOut === undefined;
  const modRaw = strictOr(1202, [p]);
  if (modRaw === HANDED) {
    handed++;
    check(threwTs === throwsOf(() => drawWindow(p)), `window ${p.config}: handed input throws exactly where the TypeScript does`);
    if (!threwTs) check(same(tsOr(() => drawWindow(p)), tsOut), `window ${p.config}: handed input gives the TypeScript's answer`);
    else throws++;
    return;
  }
  if (valid) {
    windowValid++;
    if (tsOut && tsOut.solids.length > 0) windowNonEmpty++;
  }
  check(!threwTs, `window ${p.config}: the TypeScript answers (valid=${valid})`);
  if (threwTs) return;
  check(same(rebuilt(modRaw), tsOut), `window ${p.config} ${p.width}x${p.height}: module agrees with drawWindowTs`);
  if (p.jambDepth !== 0) check(same(drawWindow(p), tsOut), `window ${p.config}: routed drawWindow agrees with drawWindowTs`);
}

const rand = prng(0xd00a);
for (let i = 0; i < 1600; i++) checkDoor(randomDoor(rand), true);
for (let i = 0; i < 150; i++) checkDoor(brokenDoor(rand), false);
for (let i = 0; i < 1600; i++) checkWindow(randomWindow(rand), true);
for (let i = 0; i < 150; i++) checkWindow(brokenWindow(rand), false);

// the opening config draws nothing but its opening, and a window's opening config ignores its counts
checkDoor({ ...randomDoor(rand), config: "Opening" }, true);
checkWindow({ ...randomWindow(rand), config: "Opening", columns: Infinity }, false);

// the routed exports on a typical door and window, and their timings
const typicalDoor: DoorParams = {
  width: 900,
  height: 2100,
  config: "Swing Simple",
  thickness: 40,
  jambWidth: 50,
  jambDepth: 100,
  wallThickness: 200,
  openAngle: 90,
  leaf: "Solid",
  threshold: false,
  transom: 0,
  sideLights: { left: 0, right: 0 },
  trim: { interior: 19, exterior: 19 },
};
const typicalWindow: WindowParams = {
  width: 1200,
  height: 1200,
  sill: 900,
  config: "Double Hung",
  jambWidth: 50,
  jambDepth: 100,
  sashWidth: 50,
  sashDepth: 50,
  wallThickness: 200,
  columns: 2,
  rows: 2,
  sillDepth: 50,
  trim: { interior: 19, exterior: 0 },
};
check(same(drawDoor(typicalDoor), drawDoorTs(typicalDoor)), "the typical door: routed equals TypeScript");
check(same(drawWindow(typicalWindow), drawWindowTs(typicalWindow)), "the typical window: routed equals TypeScript");

function time(label: string, f: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) f();
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    best = Math.min(best, (performance.now() - t0) / n);
  }
  console.log(`time ${label}: ${(best * 1000).toFixed(1)} us`);
  return best;
}
time("door, TypeScript", () => drawDoorTs(typicalDoor), 3000);
time("door, module (routed)", () => drawDoor(typicalDoor), 3000);
time("window, TypeScript", () => drawWindowTs(typicalWindow), 3000);
time("window, module (routed)", () => drawWindow(typicalWindow), 3000);

console.log(
  `door: ${doorCases} cases (${doorValid} valid, ${doorNonEmpty} valid with solids), ${handed} handed so far; ` +
    `window: ${windowCases} cases (${windowValid} valid, ${windowNonEmpty} valid with solids), ${throws} refused by both`,
);
console.log(failures === 0 ? `door window: all ${doorCases + windowCases} drawings agree with the TypeScript (${doorValid + windowValid} valid compared)` : `door window: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
