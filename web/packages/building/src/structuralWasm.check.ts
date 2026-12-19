// Checks building.wasm (the Rust in ../rust, module 17: structural.rs, op 1701 bulbFlatOutline and op 1702 shaftBreakLines)
// against structuralShapes.ts's TypeScript bodies (bulbFlatOutlineTs, shaftBreakLinesTs): the same points to the bit, or the
// same null, on seeded made-up sections: every EN 10067 bulb flat size, perturbed by up to 5 per cent, and random sizes
// (most refused); shaft breaks of 10 to 400 mm diameter, solid and hollow, walls over and under half the diameter. A field
// that is not a number is handed over. Then checks the routed exports and times the TypeScript against the module for a
// typical section and break. Run from web/:
//   npx tsx packages/building/src/structuralWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { BULB_FLATS, bulbFlatOutline, bulbFlatOutlineTs, bulbFlatProblem, shaftBreakLines, shaftBreakLinesTs, cornerRadius, type BulbFlat, type ShaftBreak } from "./structuralShapes.ts";

let failures = 0;
let bulbValid = 0;
let bulbPlans = 0;
let bulbRefused = 0;
let bulbHanded = 0;
let shaftValid = 0;
let shaftPlans = 0;
let shaftRefused = 0;
let shaftHanded = 0;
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

const flat = (ps: readonly Pt[]): number[] => ps.flatMap((q) => [q.x, q.y]);

const rand = prng(0x51a7);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

function checkBulb(s: BulbFlat, isValid: boolean): void {
  const tsOut = tsOr(() => bulbFlatOutlineTs(s));
  const raw = strictOr(1701, [s.b, s.t, s.c, s.d, s.r, s.r1]);
  const routed = tsOr(() => bulbFlatOutline(s));
  if (raw === HANDED) {
    bulbHanded++;
    check(same(routed, tsOut), `bulb: handed input gives the TypeScript's answer`);
    return;
  }
  if (isValid) bulbValid++;
  check(tsOut !== undefined, `bulb: the TypeScript answers (valid=${isValid})`);
  if (tsOut === undefined) return;
  if (tsOut === null) {
    bulbRefused++;
    check(raw === null, `bulb: the module refuses the size the TypeScript refuses`);
    check(bulbFlatProblem(s) !== null, `bulb: a refused size has a problem`);
  } else {
    bulbPlans++;
    check(same(Array.from(raw as ArrayLike<number>), flat(tsOut)), `bulb: module agrees with bulbFlatOutlineTs`);
  }
  check(same(routed, tsOut), `bulb: routed bulbFlatOutline agrees with bulbFlatOutlineTs`);
}

function checkShaft(s: ShaftBreak): void {
  const tsOut = tsOr(() => shaftBreakLinesTs(s));
  const raw = strictOr(1702, [s.diameter, s.width, s.kind, s.wall]);
  const routed = tsOr(() => shaftBreakLines(s));
  if (raw === HANDED) {
    shaftHanded++;
    check(same(routed, tsOut), `shaft: handed input gives the TypeScript's answer`);
    return;
  }
  shaftValid++;
  check(tsOut !== undefined, `shaft: the TypeScript answers`);
  if (tsOut === undefined) return;
  if (tsOut === null) {
    shaftRefused++;
    check(raw === null, `shaft: the module refuses the size the TypeScript refuses`);
  } else {
    shaftPlans++;
    check(same(Array.from(raw as ArrayLike<number>), tsOut.flatMap((c) => flat(c))), `shaft: module agrees with shaftBreakLinesTs`);
  }
  check(same(routed, tsOut), `shaft: routed shaftBreakLines agrees with shaftBreakLinesTs`);
}

// the EN 10067 sizes, each perturbed by up to 5 per cent (most stay sections)
for (let i = 0; i < 1500; i++) {
  const row = pick(BULB_FLATS);
  const k = (x: number): number => x * (1 + between(-0.05, 0.05));
  const b = k(row.b);
  const t = k(row.t);
  checkBulb({ id: row.id, b, t, c: k(row.c), d: k(row.d), r: k(row.r), r1: cornerRadius(t) }, true);
}
// the table's own sizes, and their radius to the fillet
for (const row of BULB_FLATS) checkBulb(row, true);
// made-up sizes, most refused
for (let i = 0; i < 400; i++) {
  checkBulb({ id: "made up", b: between(-20, 500), t: between(-2, 25), c: between(-5, 80), d: between(-5, 90), r: between(-2, 25), r1: pick([0, 1, 2, 3, between(-1, 12)]) }, false);
}
// shaft breaks: solid and hollow, walls over and under half the diameter
for (let i = 0; i < 1500; i++) {
  const diameter = between(10, 400);
  checkShaft({ diameter, width: between(5, 300), kind: pick(["solid", "hollow"] as const), wall: between(-5, diameter * 0.7) });
}
for (let i = 0; i < 100; i++) {
  const diameter = pick([0, -5, 40, 120]);
  checkShaft({ diameter, width: pick([0, 60, 150]), kind: pick(["solid", "hollow"] as const), wall: pick([0, 10, 80]) });
}
// handed: a size that is not a number goes to the TypeScript, which gives its answer
for (let i = 0; i < 30; i++) {
  const row = BULB_FLATS[i % BULB_FLATS.length]!;
  checkBulb({ ...row, c: "20" as unknown as number }, false);
  checkShaft({ diameter: 80, width: 60, kind: "hollow", wall: "6" as unknown as number });
}

// a typical section and break: routed equals TypeScript, and timings
const typicalBulb = BULB_FLATS.find((s) => s.b === 240 && s.t === 10)!;
check(same(bulbFlatOutline(typicalBulb), bulbFlatOutlineTs(typicalBulb)), "typical bulb flat: routed equals TypeScript");
const typicalShaft: ShaftBreak = { diameter: 80, width: 60, kind: "solid", wall: 0 };
check(same(shaftBreakLines(typicalShaft), shaftBreakLinesTs(typicalShaft)), "typical shaft break: routed equals TypeScript");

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
time("bulb flat 240 x 10, TypeScript", () => bulbFlatOutlineTs(typicalBulb), 3000);
time("bulb flat 240 x 10, module (routed)", () => bulbFlatOutline(typicalBulb), 3000);
time("shaft break 80 mm solid, TypeScript", () => shaftBreakLinesTs(typicalShaft), 3000);
time("shaft break 80 mm solid, module (routed)", () => shaftBreakLines(typicalShaft), 3000);

console.log(`structural bulb: ${bulbValid} valid compared (${bulbPlans} sections, ${bulbRefused} refused), ${bulbHanded} handed, ${failures} failures so far`);
console.log(`structural shaft: ${shaftValid} compared (${shaftPlans} breaks, ${shaftRefused} refused), ${shaftHanded} handed`);
console.log(failures === 0 ? `structural: all ${bulbValid + shaftValid} valid and ${bulbHanded + shaftHanded} handed inputs agree with the TypeScript` : `structural: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
