// Checks building.wasm (the Rust in ../rust, module 21: framing.rs, op 2101 framingMember) against framingShapes.ts's TypeScript
// body (framingMemberTs): the same outline, centre line, span and label to the bit, or the same message, on seeded made-up
// framing members: clicks apart by up to 8 m, widths of 40 to 300 mm, miters within 80 degrees (and beyond, refused), bearing
// insets and overhangs of 0 to 300 mm, and clicks on top of each other (refused). A width that is not a number is handed over.
// Then checks the routed export and times the TypeScript against the module for a typical member. Run from web/:
//   npx tsx packages/building/src/framingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { framingMember, framingMemberTs, type FramingMember, type FramingPlan } from "./framingShapes.ts";

let failures = 0;
let valid = 0;
let messages = 0;
let plans = 0;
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

/** The TypeScript's answer, or undefined when it throws. */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

/** The plan as the module's answer lays it out: the outline and centre as flat numbers, the label as its place and angle. */
function flatOf(p: FramingPlan): unknown {
  return {
    outline: p.outline.flatMap((q) => [q.x, q.y]),
    centre: p.centre.flatMap((q) => [q.x, q.y]),
    span: p.span,
    label: { at: { x: p.label.at.x, y: p.label.at.y }, angle: p.label.angle },
  };
}

function rawFlat(raw: unknown): unknown {
  const f = raw as { outline: ArrayLike<number>; centre: ArrayLike<number>; span: number; label: { at: Pt; angle: number } };
  return { outline: Array.from(f.outline), centre: Array.from(f.centre), span: f.span, label: { at: { x: f.label.at.x, y: f.label.at.y }, angle: f.label.angle } };
}

const rand = prng(0xf12a);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

function checkOne(a: Pt, b: Pt, m: FramingMember, textSize: number, isValid: boolean): void {
  const args = [a, b, m, textSize];
  const tsOut = tsOr(() => framingMemberTs(a, b, m, textSize));
  const raw = strictOr(2101, args);
  const routed = tsOr(() => framingMember(a, b, m, textSize));
  if (raw === HANDED) {
    handed++;
    check(same(routed, tsOut), `framing: handed input gives the TypeScript's answer`);
    return;
  }
  if (isValid) valid++;
  check(tsOut !== undefined, `framing: the TypeScript answers (valid=${isValid})`);
  if (tsOut === undefined) return;
  if (typeof tsOut === "string") {
    messages++;
    check(raw === tsOut, `framing: the module gives the message "${tsOut}"`);
  } else {
    plans++;
    check(same(rawFlat(raw), flatOf(tsOut)), `framing: module agrees with framingMemberTs`);
  }
  check(same(routed, tsOut), `framing: routed framingMember agrees with framingMemberTs`);
}

function randomMember(): FramingMember {
  return { width: pick([40, 50, 75, 120, 200, 300]), startMiter: pick([0, 0, 15, -30, 45, 60, 80]), endMiter: pick([0, 0, -15, 30, -45, 80]), inset: pick([0, 0, 50, 100, 150]), overhang: pick([0, 0, 150, 300]) };
}

for (let i = 0; i < 1600; i++) {
  const a = { x: between(-5000, 5000), y: between(-5000, 5000) };
  const b = { x: a.x + between(-8000, 8000) * 0.5, y: a.y + between(-8000, 8000) * 0.5 };
  checkOne(a, b, randomMember(), pick([50, 100, 150, 250]), true);
}
for (let i = 0; i < 200; i++) {
  const a = { x: between(-100, 100), y: between(-100, 100) };
  const m = randomMember();
  const k = i % 4;
  if (k === 0) checkOne(a, { ...a }, m, 100, false);
  else if (k === 1) checkOne(a, { x: a.x + 3000, y: a.y }, { ...m, width: 0 }, 100, false);
  else if (k === 2) checkOne(a, { x: a.x + 3000, y: a.y }, { ...m, startMiter: 85 }, 100, false);
  else checkOne(a, { x: a.x + 3000, y: a.y }, { ...m, width: "60" as unknown as number }, 100, false);
}

// the typical member: routed equals TypeScript, and timings
const typicalA = { x: 0, y: 0 };
const typicalB = { x: 4200, y: 1800 };
const typicalM: FramingMember = { width: 150, startMiter: 0, endMiter: 0, inset: 50, overhang: 300 };
check(same(framingMember(typicalA, typicalB, typicalM, 120), framingMemberTs(typicalA, typicalB, typicalM, 120)), "typical member: routed equals TypeScript");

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
time("framing member, TypeScript", () => framingMemberTs(typicalA, typicalB, typicalM, 120), 5000);
time("framing member, module (routed)", () => framingMember(typicalA, typicalB, typicalM, 120), 5000);

console.log(`framing: ${valid} valid compared (${plans} plans, ${messages} messages), ${handed} handed, ${failures} failures`);
console.log(failures === 0 ? `framing member: all ${valid} valid and ${handed} handed inputs agree with the TypeScript` : `framing member: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
