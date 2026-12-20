// Checks building.wasm (the Rust in ../rust, module 15: adjacency.rs, op 1503 bubbleGrid) against adjacencyShapes.ts's
// TypeScript body (bubbleGridTs): the same rings, width and height to the bit on seeded made-up area lists of 0 to 60 spaces:
// areas from 0 to 1e7 mm2, some zero or negative (their sides NaN), some infinite, origins anywhere. A field that is not a
// number is handed over. Then checks the routed export and times the TypeScript against the module for a typical grid. Run
// from web/:
//   npx tsx packages/building/src/bubbleGridWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { bubbleGrid, bubbleGridTs } from "./adjacencyShapes.ts";

let failures = 0;
let valid = 0;
let nonEmpty = 0;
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

const rand = prng(0xbb1e);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

function randomAreas(): number[] {
  const n = Math.floor(rand() * 61);
  return Array.from({ length: n }, () => pick([between(0, 1e7), between(0, 1e5), between(0, 2e6), 0, -between(1, 100), Infinity]));
}

/** The grid as the module lays it out: the rings flat, the size as it is. */
function flatOf(g: { rings: Pt[][]; width: number; height: number }): unknown {
  return { rings: g.rings.flatMap((r) => r.flatMap((q) => [q.x, q.y])), width: g.width, height: g.height };
}

function checkOne(areas: number[], origin: Pt, isValid: boolean): void {
  const tsOut = tsOr(() => bubbleGridTs(areas, origin));
  const raw = strictOr(1503, [Float64Array.from(areas), origin.x, origin.y]);
  const routed = tsOr(() => bubbleGrid(areas, origin));
  if (raw === HANDED) {
    handed++;
    check(same(routed, tsOut), `bubble: handed input gives the TypeScript's answer`);
    return;
  }
  if (isValid) valid++;
  check(tsOut !== undefined, `bubble: the TypeScript answers`);
  if (tsOut === undefined) return;
  if (tsOut.rings.length > 0) nonEmpty++;
  const rw = raw as { rings: ArrayLike<number>; width: number; height: number };
  check(same({ rings: Array.from(rw.rings), width: rw.width, height: rw.height }, flatOf(tsOut)), `bubble: module agrees with bubbleGridTs`);
  check(same(routed, tsOut), `bubble: routed bubbleGrid agrees with bubbleGridTs`);
}

for (let i = 0; i < 2000; i++) {
  checkOne(randomAreas(), { x: between(-5000, 5000), y: between(-5000, 5000) }, true);
}
// the empty list, a single space, and a few that are all zero
checkOne([], { x: 0, y: 0 }, true);
checkOne([1000], { x: 0, y: 0 }, true);
checkOne([0, 0, 0], { x: 10, y: -20 }, true);
// handed: an area that is not a number goes to the TypeScript, which gives its answer
for (let i = 0; i < 30; i++) {
  const origin = { x: between(-100, 100), y: between(-100, 100) };
  checkOne([1000, 2000], { x: origin.x, y: origin.y }, false);
  const raw = strictOr(1503, [[1000, 2000] as unknown as Float64Array, "5", 0]);
  check(raw === HANDED, `bubble: a string origin is handed`);
}

// a typical grid of 12 spaces: routed equals TypeScript, and timings
const typicalAreas = [12000000, 4500000, 9000000, 2500000, 16000000, 800000, 6000000, 3000000, 7500000, 5000000, 11000000, 1500000];
const typicalOrigin = { x: 0, y: 0 };
check(same(bubbleGrid(typicalAreas, typicalOrigin), bubbleGridTs(typicalAreas, typicalOrigin)), "typical grid: routed equals TypeScript");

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
time("bubble grid, 12 spaces, TypeScript", () => bubbleGridTs(typicalAreas, typicalOrigin), 5000);
time("bubble grid, 12 spaces, module (routed)", () => bubbleGrid(typicalAreas, typicalOrigin), 5000);

console.log(`bubble grid: ${valid} valid compared (${nonEmpty} non-empty), ${handed} handed, ${failures} failures`);
console.log(failures === 0 ? `bubble grid: all ${valid} valid and ${handed} handed inputs agree with the TypeScript` : `bubble grid: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
