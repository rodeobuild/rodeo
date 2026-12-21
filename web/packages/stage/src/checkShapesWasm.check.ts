// Checks stage.wasm (the Rust in ../rust/src/check_shapes.rs, module 60, ops 6001 to 6003) against checkShapes.ts's
// TypeScript bodies (ringAroundTs, grownTs, renumberIndexesTs), on seeded made-up input: rings of 0 to 40 points with
// radii of 0, fractions, negatives and NaN, centres far off and on the origin; outlines of 0 to 12 points, single points,
// degenerate and collinear ones, offsets of 0, fractions and negatives; point sets for renumbering of 0 to 60 points on a
// grid so that ties are common, with NaN and -0 coordinates, in each of the three orders. Compares the routed exports
// with the TypeScript bodies to the bit (differ), and counts the module's own answers per op (a routed call that gave
// NO_WASM ran the TypeScript instead). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/checkShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { grown, grownTs, heldPoints, type Point2, type RenumberDirection, renumberIndexes, renumberIndexesHeld, renumberIndexesTs, ringAround, ringAroundTs } from "./checkShapes.ts";
import { wasm } from "./wasm.ts";

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
if (wasm.call(6003, [Float64Array.of(0, 0), Float64Array.of(0)]) === NO_WASM) {
  console.log("FAIL stage.wasm did not take op 6003: the module is not in use");
  process.exit(1);
}

// count the module's own answers per op
const moduleAnswers = new Map<number, number>();
const routedCall = wasm.call;
wasm.call = (op, input, options) => {
  const got = routedCall(op, input, options);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};

// the fast lane answers count too (the routed functions use it)
const routedFast = wasm.fast;
const routedFastNumber = wasm.fastNumber;
wasm.fast = (op, input, strict) => {
  const got = routedFast(op, input, strict);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};
wasm.fastNumber = (op, input, strict) => {
  const got = routedFastNumber(op, input, strict);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};

let failures = 0;
let compared = 0;
let rings = 0;
let pointsGrown = 0;
let reordered = 0;
function same(what: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d !== "") {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${d}`);
  }
}

// seeded made-up inputs (mulberry32)
let seed = 53;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

// 1. ringAround
for (let iter = 0; iter < 500; iter++) {
  const at = { x: pick([0, 1200, -33.3, NaN, 5e4]) + rnd(), y: pick([0, -800.5, 2]) + rnd() };
  const r = pick([0, 0.6 * 25.4, 12, 2.5, -3, NaN, 1e3]);
  const n = pick([0, 1, 4, 8, 20, 20.5, 40, NaN, -2]);
  const got = n === undefined ? ringAround(at, r) : ringAround(at, r, n);
  rings += got.length;
  same(`ringAround ${iter} r=${r} n=${n}`, got, n === undefined ? ringAroundTs(at, r) : ringAroundTs(at, r, n));
}
same("ringAround default", ringAround({ x: 1, y: 2 }, 5), ringAroundTs({ x: 1, y: 2 }, 5));

// 2. grown: outlines of boxes, triangles, single points and degenerate shapes
for (let iter = 0; iter < 500; iter++) {
  const count = pick([0, 1, 2, 3, 4, 8, 12]);
  const outline: Point2[] = [];
  for (let k = 0; k < count; k++) {
    outline.push({ x: pick([0, 0, 1200, -40.5, 25]) + pick([0, 1, -1, 0.25]), y: pick([0, 0, 600, -10, 3.3]) + pick([0, 2, -2.5]) });
  }
  const by = pick([0, 0.5 * 25.4, 3, -1, 0.75 * 25.4, 1e-9]);
  const got = grown(outline, by);
  pointsGrown += got.length;
  same(`grown ${iter} n=${count} by=${by}`, got, grownTs(outline, by));
}

// 3. renumberIndexes: points on a grid, so ties are common; NaN and -0 among them
const DIRECTIONS: RenumberDirection[] = ["Drawing Order", "Left to Right, then Down", "Top to Bottom, then Right"];
for (let iter = 0; iter < 600; iter++) {
  const count = pick([0, 1, 2, 5, 14, 60]);
  const points: Point2[] = [];
  for (let k = 0; k < count; k++) {
    const r = rnd();
    points.push({
      x: r < 0.04 ? NaN : r < 0.07 ? -0 : Math.floor(rnd() * 4) * 100,
      y: rnd() < 0.04 ? NaN : rnd() < 0.05 ? -0 : Math.floor(rnd() * 3) * 50,
    });
  }
  for (const d of DIRECTIONS) {
    const got = renumberIndexes(points, d);
    reordered += got.length;
    same(`renumberIndexes ${iter} ${d}`, got, renumberIndexesTs(points, d));
    // the held form: the same points held, the direction sent (and again once the list is dropped)
    const held = heldPoints(points);
    same(`renumberIndexesHeld ${iter} ${d}`, renumberIndexesHeld(held, points, d), renumberIndexesTs(points, d));
    held.drop();
    same(`renumberIndexesHeld dropped ${iter} ${d}`, renumberIndexesHeld(held, points, d), renumberIndexesTs(points, d));
  }
}

console.log(`${compared} comparisons, ${rings} ring points, ${pointsGrown} outline points, ${reordered} renumbered, ${failures} differences`);
const perOp = [6001, 6002, 6003, 6004].map((op) => `${op}: ${moduleAnswers.get(op) ?? 0}`).join(", ");
console.log(`module answers by op: ${perOp}`);
for (const op of [6001, 6002, 6003]) {
  if (!moduleAnswers.get(op)) {
    failures++;
    console.log(`FAIL op ${op} never answered: the module was not compared`);
  }
}

// Timing: best of 3 warm runs in Node, TypeScript (the bodies) against the module.
function timeIt(label: string, run: () => void, reps: number): void {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) run();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${((best / reps) * 1000).toFixed(1)} µs per call`);
}
{
  const big: Point2[] = Array.from({ length: 2000 }, (_, k) => ({ x: (k * 37) % 9000, y: (k * 11) % 6000 }));
  timeIt("renumberIndexes 2,000 points, TypeScript", () => renumberIndexesTs(big, "Top to Bottom, then Right"), 20);
  timeIt("renumberIndexes 2,000 points, module", () => renumberIndexes(big, "Top to Bottom, then Right"), 20);
  const heldBig = heldPoints(big);
  renumberIndexesHeld(heldBig, big, "Top to Bottom, then Right");
  timeIt("renumberIndexes 2,000 points, held module (per call)", () => renumberIndexesHeld(heldBig, big, "Top to Bottom, then Right"), 20);
  heldBig.drop();
  timeIt("ringAround 20 points, TypeScript", () => ringAroundTs({ x: 1, y: 2 }, 5), 2000);
  timeIt("ringAround 20 points, module", () => ringAround({ x: 1, y: 2 }, 5), 2000);
}

if (failures > 0) {
  console.log(`${failures} differences`);
  process.exit(1);
}
console.log("checkShapesWasm.check: all equal");
