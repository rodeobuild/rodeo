// Checks building.wasm (the Rust in ../rust, module 8: grid_line.rs, op 801) against gridLineShapes.ts's TypeScript body
// (gridLineTs): the same values to the bit, on seeded made-up grid lines: straight lines and corners of three and four
// points, collinear and repeated points, paths that meet at a point, negative and large coordinates, every bubble choice
// (both, start, end, none and a name the TypeScript reads as the end), labels empty, one character, long, two-unit
// letters and digits with points, bubble radii of none, negative, small and large, shoulders of none, positive and
// negative, and the TypeScript's own refusals. Then checks the routed export (gridLine) and times the TypeScript against
// the module for a typical grid line. Run from web/:
//   npx tsx packages/building/src/gridLineWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { flatPts, gridLine, gridLineTs, type BubbleEnds, type GridLineLook } from "./gridLineShapes.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let refused = 0;
let handed = 0;
let skipped = 0;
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

/** The TypeScript's answer, or undefined when it throws (the case is then left out: the TypeScript has no answer). */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

const LABELS = ["", "A", "7", "AB1", "12.5", "A1.9", "01c.9", "Grid line label that is long", "ÄÖ", "𝔸1", "Z"];
const RADII = [0, -1, 0.5, 2, 3.5, 8, 1000];
const SHOULDERS = [0, -2, 0.5, 5, 40];
const BUBBLES: BubbleEnds[] = ["both", "start", "end", "none"];

function randomPath(rand: () => number): Pt[] {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const shape = rand();
  if (shape < 0.45) {
    // a straight line, sometimes a zero length or a repeated end
    const a = { x: pick([0, 10, -300, 1500.5]), y: pick([0, -40, 7.25]) };
    const b = rand() < 0.1 ? { ...a } : { x: a.x + pick([5, 1200, -90, 0.5]), y: a.y + pick([0, 800, -33.3]) };
    return [a, b];
  }
  if (shape < 0.85) {
    // a cornered line of 3 or 4 points, some of them collinear or repeated
    const n = 3 + Math.floor(rand() * 2);
    const pts: Pt[] = [];
    let x = pick([0, 25]);
    let y = pick([0, -60]);
    for (let i = 0; i < n; i++) {
      pts.push({ x, y });
      const roll = rand();
      if (roll < 0.15) continue; // repeated point
      x += pick([0, 300, -150, 75]);
      y += pick([400, -200, 0, 33.5]);
    }
    return pts;
  }
  // an odd, degenerate path: every point the same, or scattered
  if (rand() < 0.5) return [{ x: 4, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 4 }];
  return Array.from({ length: 2 + Math.floor(rand() * 4) }, () => ({ x: (rand() - 0.5) * 3000, y: (rand() - 0.5) * 3000 }));
}

function randomLook(rand: () => number): GridLineLook {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  return {
    label: pick(LABELS),
    r: pick(RADII),
    shoulderStart: pick(SHOULDERS),
    shoulderEnd: pick(SHOULDERS),
    bubbles: pick(BUBBLES),
  };
}

// a seeded run of made-up grid lines
const rand = prng(20261220);
const answers: Record<string, number> = {};
for (let n = 0; n < 2500; n++) {
  const path = randomPath(rand);
  const look = randomLook(rand);
  cases++;
  const got = strictOr(801, [flatPts(path), look]);
  const want = tsOr(() => gridLineTs(path, look));
  if (got === HANDED) {
    handed++;
    continue;
  }
  if (want === undefined) {
    skipped++;
    continue;
  }
  check(same(got, want), `gridLine case ${n} agrees with the TypeScript`);
  check(same(gridLine(path, look), want), `gridLine (routed) case ${n} agrees with the TypeScript`);
  if (want === null) {
    refused++;
    answers["null"] = (answers["null"] ?? 0) + 1;
  } else {
    nonEmpty++;
  }
}

// a name the TypeScript reads as the end, and the bubble-less grid line, are both drawn by their own path
const odd: GridLineLook = { label: "Q", r: 3, shoulderStart: 1, shoulderEnd: 1, bubbles: "north" as BubbleEnds };
const path: Pt[] = [
  { x: 0, y: 0 },
  { x: 0, y: 1000 },
  { x: 500, y: 1000 },
];
for (const look of [odd, { ...odd, bubbles: "none" as BubbleEnds }, { ...odd, label: "" }]) {
  cases++;
  const got = strictOr(801, [flatPts(path), look]);
  const want = gridLineTs(path, look);
  if (got === HANDED) {
    handed++;
    continue;
  }
  check(same(got, want), `a named bubble agrees with the TypeScript: ${look.bubbles}`);
  nonEmpty++;
}

// inputs the module hands to the TypeScript, which answers them as it always has (a label that is not a string)
const handOff: GridLineLook[] = [{ ...odd, label: 5 as unknown as string }, { ...odd, label: undefined as unknown as string }];
for (const look of handOff) {
  cases++;
  const want = tsOr(() => gridLineTs(path, look));
  const got = strictOr(801, [flatPts(path), look]);
  if (got === HANDED) {
    handed++;
    continue;
  }
  if (want === undefined) {
    skipped++;
    continue;
  }
  check(same(got, want), "a hand-off case agrees with the TypeScript");
}

// time a typical grid line: a cornered line of four points, a bubble at both ends
const typical: Pt[] = [
  { x: 0, y: 0 },
  { x: 4000, y: 0 },
  { x: 4000, y: 3000 },
  { x: 7000, y: 3000 },
];
const typicalLook: GridLineLook = { label: "C4", r: 350, shoulderStart: 200, shoulderEnd: 120, bubbles: "both" };
const reps = 4000;
function timeOf(f: () => unknown): number {
  let best = Number.POSITIVE_INFINITY;
  for (let round = 0; round < 5; round++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) f();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}
const tsLine = timeOf(() => gridLineTs(typical, typicalLook));
const wasmLine = timeOf(() => wasm.call(801, [flatPts(typical), typicalLook]));
console.log(`gridLine: ${cases} grid lines checked (${nonEmpty} drawn, ${refused} refused, ${handed} handed to the TypeScript, ${skipped} with no TypeScript answer); refusals ${JSON.stringify(answers)}`);
console.log(`timing, a four-point grid line with two bubbles: gridLine ${(tsLine * 1000).toFixed(1)} µs TypeScript, ${(wasmLine * 1000).toFixed(1)} µs module`);
console.log(failures ? `${failures} failures` : `grid line: all ${cases} grid lines agree with the TypeScript`);
process.exit(failures ? 1 : 0);
