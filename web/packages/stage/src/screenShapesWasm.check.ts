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
import { ledScreen, ledScreenTs, type LedBase, type LedBasis, type LedScreen, type LedShape } from "./screenShapes.ts";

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

console.log(`ledScreen: ${cases} cases, ${nonEmpty} arrays drawn (${outlines} outlines), ${messages} messages, ${validCompared} valid compared (finite inputs), failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
