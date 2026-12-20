// Checks building.wasm (the Rust in ../rust/src/hvac.rs, module 14, ops 1411 straightDuct solid, 1412 elbow solid, 1413
// vertical duct section, 1414 transition rings, 1415 diffuser rings, 1416 outlet pieces and 1417 flexPath) against
// hvacShapes.ts's TypeScript bodies: the same solid (geom's solids3d given the same points) and the same flex path to the
// bit, on seeded made-up inputs. Most inputs are valid (sections round or rect within the tool's ranges, elbows of 5 to 180
// degrees, transitions of every alignment, diffusers with a neck no wider than the face, outlets, flex paths of 0 to 12
// clicks); a smaller set is invalid (an elbow of NaN degrees, an outlet of NaN height, a section of another shape, a
// flex path that is not a list). Invalid inputs the module hands over must give the TypeScript's answer (or its throw).
// Then checks the routed exports and times the TypeScript against the module for a typical object of each. Run from web/:
//   npx tsx packages/building/src/hvacSolidWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  diffuserSolid,
  diffuserSolidTs,
  elbowSolid,
  elbowSolidTs,
  flexPath,
  flexPathTs,
  outletSolid,
  outletSolidTs,
  straightDuctSolid,
  straightDuctSolidTs,
  transitionSolid,
  transitionSolidTs,
  verticalDuctSolid,
  verticalDuctSolidTs,
  type DuctSection,
  type Diffuser,
  type Elbow,
  type Outlet,
  type Transition,
  type TransitionAlign,
} from "./hvacShapes.ts";

let failures = 0;
/** valid cases compared, per builder (the brief asks for at least 1,000 each) */
const validBy = new Map<string, number>();
let nonEmpty = 0;
let handed = 0;
let refused = 0;
function countValid(name: string): void {
  validBy.set(name, (validBy.get(name) ?? 0) + 1);
}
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

const rand = prng(0x1411);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const round = (x: number): number => Math.round(x * 10) / 10;
const ALIGNS: TransitionAlign[] = ["centre", "left", "right"];

/** A section within the tool's ranges: a round duct's width is its diameter. */
function section(): DuctSection {
  const shape = rand() < 0.5 ? "round" : "rect";
  return { shape, width: round(between(100, 1200)), height: round(between(80, 900)) };
}

/** a count of how the solid's check is run: one solid's output (or a throw) against the TypeScript's */
function checkSolid(name: string, op: number, input: unknown[], tsFn: () => unknown, routed: () => unknown, isValid: boolean): void {
  const tsOut = tsOr(tsFn);
  const raw = strictOr(op, input);
  if (raw === HANDED) {
    handed++;
    check(same(tsOr(routed), tsOut), `${name}: handed input gives the TypeScript's answer`);
    if (tsOut === undefined) refused++;
    return;
  }
  check(same(tsOr(routed), tsOut), `${name}: routed agrees with the TypeScript body`);
  if (tsOut === undefined) {
    refused++;
    return;
  }
  if (isValid) {
    countValid(name);
    if (Array.isArray(tsOut) && tsOut.length > 0) nonEmpty++;
  }
}

const N_VALID = 1000;
const N_INVALID = 100;

for (let i = 0; i < N_VALID; i++) {
  const s = section();
  const length = round(between(50, 20000));
  checkSolid("straightDuctSolid", 1411, [length, s], () => straightDuctSolidTs(length, s, 2800), () => straightDuctSolid(length, s, 2800), true);
}
for (let i = 0; i < N_INVALID; i++) {
  const s = section();
  if (i % 2 === 0) checkSolid("straightDuctSolid", 1411, ["3000" as unknown as number, s], () => straightDuctSolidTs("3000" as unknown as number, s, 2800), () => straightDuctSolid("3000" as unknown as number, s, 2800), false);
  else checkSolid("straightDuctSolid", 1411, [1000, { ...s, shape: "oval" as unknown as "round" }], () => straightDuctSolidTs(1000, { ...s, shape: "oval" as unknown as "round" }, 2800), () => straightDuctSolid(1000, { ...s, shape: "oval" as unknown as "round" }, 2800), false);
}

const elbowOf = (s: DuctSection): Elbow => ({ section: s, inner: round(between(0, 500)), angle: pick([5, 15, 30, 45, 60, 90, 120, 180, round(between(5, 180))]), right: rand() < 0.5 });
for (let i = 0; i < N_VALID; i++) {
  const e = elbowOf(section());
  checkSolid("elbowSolid", 1412, [e], () => elbowSolidTs(e, 2400), () => elbowSolid(e, 2400), true);
}
for (let i = 0; i < N_INVALID; i++) {
  const e = elbowOf(section());
  if (i % 2 === 0) checkSolid("elbowSolid", 1412, [{ ...e, angle: Number.NaN }], () => elbowSolidTs({ ...e, angle: Number.NaN }, 2400), () => elbowSolid({ ...e, angle: Number.NaN }, 2400), false);
  else checkSolid("elbowSolid", 1412, [{ ...e, right: 1 as unknown as boolean }], () => elbowSolidTs({ ...e, right: 1 as unknown as boolean }, 2400), () => elbowSolid({ ...e, right: 1 as unknown as boolean }, 2400), false);
}

for (let i = 0; i < N_VALID; i++) {
  const s = section();
  checkSolid("verticalDuctSolid", 1413, [s], () => verticalDuctSolidTs(s, 300, 2400), () => verticalDuctSolid(s, 300, 2400), true);
}
for (let i = 0; i < N_INVALID; i++) {
  const s = section();
  checkSolid("verticalDuctSolid", 1413, [{ ...s, shape: "oval" as unknown as "rect" }], () => verticalDuctSolidTs({ ...s, shape: "oval" as unknown as "rect" }, 300, 2400), () => verticalDuctSolid({ ...s, shape: "oval" as unknown as "rect" }, 300, 2400), false);
}

const transitionOf = (): Transition => ({ from: section(), to: section(), length: round(between(100, 5000)), align: pick(ALIGNS) });
for (let i = 0; i < N_VALID; i++) {
  const t = transitionOf();
  checkSolid("transitionSolid", 1414, [t, 2100], () => transitionSolidTs(t, 2100), () => transitionSolid(t, 2100), true);
}
for (let i = 0; i < N_INVALID; i++) {
  const t = transitionOf();
  if (i % 2 === 0) checkSolid("transitionSolid", 1414, [{ ...t, from: { ...t.from, shape: "oval" as unknown as "round" } }], () => transitionSolidTs({ ...t, from: { ...t.from, shape: "oval" as unknown as "round" } }, 2100), () => transitionSolid({ ...t, from: { ...t.from, shape: "oval" as unknown as "round" } }, 2100), false);
  else checkSolid("transitionSolid", 1414, [{ ...t, length: "9" as unknown as number }], () => transitionSolidTs({ ...t, length: "9" as unknown as number }, 2100), () => transitionSolid({ ...t, length: "9" as unknown as number }, 2100), false);
}

const diffuserOf = (): Diffuser => {
  const face = round(between(200, 1500));
  return { shape: rand() < 0.5 ? "round" : "rect", face, neck: round(between(50, face)), height: round(between(100, 900)) };
};
for (let i = 0; i < N_VALID; i++) {
  const u = diffuserOf();
  checkSolid("diffuserSolid", 1415, [u, 2600], () => diffuserSolidTs(u, 2600), () => diffuserSolid(u, 2600), true);
}
for (let i = 0; i < N_INVALID; i++) {
  const u = diffuserOf();
  if (i % 2 === 0) checkSolid("diffuserSolid", 1415, [{ ...u, height: "300" as unknown as number }, 2600], () => diffuserSolidTs({ ...u, height: "300" as unknown as number }, 2600), () => diffuserSolid({ ...u, height: "300" as unknown as number }, 2600), false);
  else checkSolid("diffuserSolid", 1415, [{ ...u, neck: u.face + 200 }, 2600], () => diffuserSolidTs({ ...u, neck: u.face + 200 }, 2600), () => diffuserSolid({ ...u, neck: u.face + 200 }, 2600), false);
}

const outletOf = (): Outlet => ({ width: round(between(100, 900)), height: round(between(50, 900)), depth: round(between(50, 600)) });
for (let i = 0; i < N_VALID; i++) {
  const o = outletOf();
  const z = round(between(-500, 3000));
  checkSolid("outletSolid", 1416, [o, z], () => outletSolidTs(o, z), () => outletSolid(o, z), true);
}
for (let i = 0; i < N_INVALID; i++) {
  const o = outletOf();
  if (i % 2 === 0) checkSolid("outletSolid", 1416, [{ ...o, height: Number.NaN }, 900], () => outletSolidTs({ ...o, height: Number.NaN }, 900), () => outletSolid({ ...o, height: Number.NaN }, 900), false);
  else checkSolid("outletSolid", 1416, [{ ...o, depth: "200" as unknown as number }, 900], () => outletSolidTs({ ...o, depth: "200" as unknown as number }, 900), () => outletSolid({ ...o, depth: "200" as unknown as number }, 900), false);
}

// flex paths: the clicks of a flex duct, 0 to 12 of them, the path checked point for point
const clicks = (n: number): Pt[] => Array.from({ length: n }, () => ({ x: round(between(-3000, 3000)), y: round(between(-3000, 3000)) }));
for (let i = 0; i < N_VALID; i++) {
  const pts = clicks(Math.floor(between(0, 13)));
  const ts = flexPathTs(pts);
  const raw = strictOr(1417, [pts]);
  if (raw === HANDED) {
    handed++;
    check(same(flexPath(pts), ts), "flexPath: handed input gives the TypeScript's answer");
    continue;
  }
  countValid("flexPath");
  if (ts.length > 0) nonEmpty++;
  check(same(flexPath(pts), ts), "flexPath: routed agrees with the TypeScript body");
}
for (let i = 0; i < N_INVALID; i++) {
  const pts = clicks(4);
  const bad = i % 2 === 0 ? pts.map((p, k) => (k === 2 ? { x: "1" as unknown as number, y: p.y } : p)) : "not clicks";
  const input = bad as unknown as Pt[];
  checkSolid("flexPath", 1417, [input], () => flexPathTs(input), () => flexPath(input), false);
}

// the routed exports on a typical object each: a 300 mm round duct run, an elbow, a riser, a transition, a diffuser, an outlet, a flex
const TYPICAL_DUCT: DuctSection = { shape: "round", width: 300, height: 300 };
const TYPICAL_ELBOW: Elbow = { section: TYPICAL_DUCT, inner: 300, angle: 90, right: true };
const TYPICAL_TRANSITION: Transition = { from: { shape: "round", width: 400, height: 400 }, to: { shape: "rect", width: 500, height: 250 }, length: 600, align: "centre" };
const TYPICAL_DIFFUSER: Diffuser = { shape: "round", face: 600, neck: 200, height: 300 };
const TYPICAL_OUTLET: Outlet = { width: 600, height: 300, depth: 400 };
const TYPICAL_CLICKS: Pt[] = [
  { x: 0, y: 0 },
  { x: 1500, y: 300 },
  { x: 2800, y: 900 },
  { x: 3600, y: 2000 },
  { x: 5000, y: 2200 },
  { x: 6200, y: 1400 },
];
const typical: [string, () => unknown, () => unknown][] = [
  ["straightDuctSolid", () => straightDuctSolidTs(3000, TYPICAL_DUCT, 2800), () => straightDuctSolid(3000, TYPICAL_DUCT, 2800)],
  ["elbowSolid", () => elbowSolidTs(TYPICAL_ELBOW, 2400), () => elbowSolid(TYPICAL_ELBOW, 2400)],
  ["verticalDuctSolid", () => verticalDuctSolidTs(TYPICAL_DUCT, 300, 2400), () => verticalDuctSolid(TYPICAL_DUCT, 300, 2400)],
  ["transitionSolid", () => transitionSolidTs(TYPICAL_TRANSITION, 2100), () => transitionSolid(TYPICAL_TRANSITION, 2100)],
  ["diffuserSolid", () => diffuserSolidTs(TYPICAL_DIFFUSER, 2600), () => diffuserSolid(TYPICAL_DIFFUSER, 2600)],
  ["outletSolid", () => outletSolidTs(TYPICAL_OUTLET, 900), () => outletSolid(TYPICAL_OUTLET, 900)],
  ["flexPath", () => flexPathTs(TYPICAL_CLICKS), () => flexPath(TYPICAL_CLICKS)],
];
for (const [name, tsf, routed] of typical) check(same(routed(), tsf()), `${name}: typical routed equals TypeScript`);

function time(label: string, f: () => unknown, n: number): void {
  for (let i = 0; i < 100; i++) f();
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    best = Math.min(best, (performance.now() - t0) / n);
  }
  console.log(`time ${label}: ${(best * 1000).toFixed(1)} us`);
}
for (const [name, tsf, routed] of typical) {
  time(`${name}, TypeScript`, tsf, 500);
  time(`${name}, module (routed)`, routed, 500);
}

const perBuilder = [...validBy].map(([name, n]) => `${name} ${n}`).join(", ");
const totalValid = [...validBy.values()].reduce((a, b) => a + b, 0);
console.log(`hvac solids: ${totalValid} valid compared (${perBuilder}; ${nonEmpty} non-empty), ${handed} handed (${refused} refused by both), ${failures} failures`);
console.log(failures === 0 ? `hvac solids: all ${totalValid} valid and ${handed} handed inputs agree with the TypeScript` : `hvac solids: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
