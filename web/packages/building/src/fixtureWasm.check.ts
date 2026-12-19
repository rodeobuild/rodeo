// Checks building.wasm (the Rust in ../rust, module 20: fixture.rs, op 2001 focusPoint) against fixtureShapes.ts's TypeScript
// body (focusPointTs): the same octagon and name to the bit, in the same order, on seeded made-up focus points: sizes of 100 to
// 2000 mm, an octagon or a locus, names that are blank, padded, long and accented, and text sizes of 50 to 300 mm. A name that is
// not a string and a flag that is not a boolean are handed over. Then checks the routed export and times the TypeScript against
// the module for a typical focus point. Run from web/:
//   npx tsx packages/building/src/fixtureWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { MarkerDrawing } from "@rodeo.build/stage/markerShapes";
import { wasm } from "./wasm.ts";
import { focusPoint, focusPointTs } from "./fixtureShapes.ts";

let failures = 0;
let valid = 0;
let withText = 0;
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

/** The drawing as the module lays it out: the outline's counts and points, and the texts. */
function flatOf(d: MarkerDrawing): unknown {
  return { outlineCounts: d.outlines.map((r) => r.length), outlinePts: d.outlines.flatMap((r) => r.flatMap((q) => [q.x, q.y])), texts: d.texts };
}

const rand = prng(0xf1a0);

/** The TypeScript's answer, or undefined when it throws. */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const NAMES = ["", "   ", "Focus 1", "  North  ", "Stage left", "Locus  ", "Café point", "A very long focus point name for the plan"];

for (let i = 0; i < 1500; i++) {
  const size = pick([100, 200, 400, 600, 1000, 2000]);
  const octagon = rand() < 0.8;
  const name = pick(NAMES);
  const textSize = pick([50, 100, 150, 250, 300]);
  const tsOut = focusPointTs(size, octagon, name, textSize);
  const raw = strictOr(2001, [size, octagon, name, textSize]);
  const routed = focusPoint(size, octagon, name, textSize);
  if (raw === HANDED) {
    handed++;
    check(same(routed, tsOut), "focus point: handed input gives the TypeScript's answer");
    continue;
  }
  valid++;
  if (tsOut.texts.length > 0) withText++;
  const rawFlat = raw as { outlineCounts: ArrayLike<number>; outlinePts: ArrayLike<number>; texts: unknown };
  check(same(flatOf(tsOut), { outlineCounts: Array.from(rawFlat.outlineCounts), outlinePts: Array.from(rawFlat.outlinePts), texts: rawFlat.texts }), `focus point ${size} ${octagon} "${name}": module agrees with focusPointTs`);
  check(same(routed, tsOut), `focus point: routed focusPoint agrees with focusPointTs`);
}
for (let i = 0; i < 100; i++) {
  const k = i % 2;
  const args: unknown[] = k === 0 ? [400, true, 7, 100] : [400, "yes", "Name", 100];
  const tsOut = tsOr(() => focusPointTs(args[0] as number, args[1] as boolean, args[2] as string, args[3] as number));
  const raw = strictOr(2001, args);
  check(raw === HANDED, "focus point: a name that is not a string or a flag that is not a boolean is handed over");
  check(same(tsOr(() => focusPoint(args[0] as number, args[1] as boolean, args[2] as string, args[3] as number)), tsOut), "focus point: handed input gives the TypeScript's answer (or its throw)");
}

const typical: [number, boolean, string, number] = [400, true, "Focus A", 120];
check(same(focusPoint(...typical), focusPointTs(...typical)), "typical focus point: routed equals TypeScript");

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
time("focus point, TypeScript", () => focusPointTs(...typical), 5000);
time("focus point, module (routed)", () => focusPoint(...typical), 5000);

console.log(`focus point: ${valid} valid compared (${withText} with a name), ${handed} handed, ${failures} failures`);
console.log(failures === 0 ? `focus point: all ${valid} valid and ${handed} handed inputs agree with the TypeScript` : `focus point: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
