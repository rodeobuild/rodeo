// Checks geom.wasm (rust/src/lisp_select.rs, module 61, ops 6101 to 6105) against the TypeScript bodies of lispSelect.ts
// (boxesInWindowTs, boxesTouchWindowTs, boxesInPolygonTs, boxesCrossPolygonTs, boxesFencedTs) on seeded made-up input:
// boxes of ordinary, huge, tiny and zero size, boxes with no box (null, handed as NaN), windows and polygons and fences of
// duplicate, collinear and degenerate points, and touching edges. Every flag must match. The routed exports run with the
// module strict, so a trap or a hand-off fails rather than falling back. It then times the TypeScript against the module
// (one batch over many boxes, best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/lispSelectWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  type Box,
  boxesCrossPolygon,
  boxesCrossPolygonTs,
  boxesFenced,
  boxesFencedTs,
  boxesInPolygon,
  boxesInPolygonTs,
  boxesInWindow,
  boxesInWindowTs,
  boxesTouchWindow,
  boxesTouchWindowTs,
} from "./lispSelect.ts";

let failures = 0;
let checks = 0;
let differences = 0;
function check(ok: boolean, what: string): void {
  checks++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// Every routed call goes through the module strictly: a hand-off or a trap throws here.
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = wasm.call.bind(wasm);
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 6101 && op <= 6105) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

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

const rng = prng(20261221);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T;

/** A made-up coordinate: ordinary, huge, tiny, or a value that makes ties. */
function coord(scale: number): number {
  const k = rng();
  if (k < 0.1) return pick([0, -0, 1, -1, 0.5, 2, 10]);
  if (k < 0.13) return between(-1, 1) * 1e12;
  if (k < 0.16) return between(-1, 1) * 1e-12;
  return between(-1, 1) * scale;
}

type Pt = readonly [number, number];

/** A box, sometimes a point, a line, or a box made from its own corners (ties on the edges). */
function box(scale: number): Box | null {
  const k = rng();
  if (k < 0.06) return null;
  const x = coord(scale);
  const y = coord(scale);
  if (k < 0.1) return [x, y, x, y];
  if (k < 0.14) return [x, y, x + 1, y];
  const w = between(0, 1) < 0.1 ? 0 : coord(scale);
  const h = between(0, 1) < 0.1 ? 0 : coord(scale);
  return [Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h)];
}

/** A window or box that has its min and max in order. */
function normBox(scale: number): Box {
  const a = coord(scale);
  const b = coord(scale);
  const c = coord(scale);
  const d = coord(scale);
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/** A polygon of 3 to 8 points, sometimes with a repeated point or a collinear run. */
function poly(scale: number, min: number): Pt[] {
  const n = min + Math.floor(rng() * (9 - min));
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0 && rng() < 0.08) out.push(out[i - 1] as Pt);
    else out.push([coord(scale), coord(scale)]);
  }
  return out;
}

function sameFlags(a: readonly boolean[], b: readonly boolean[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Compares the routed export against its TypeScript body on one case; counts differences. */
function compare(name: string, routed: () => boolean[], ts: () => boolean[]): void {
  const r = routed();
  const t = ts();
  if (!sameFlags(r, t)) {
    differences++;
    console.log(`DIFF ${name}`);
  }
  check(sameFlags(r, t), name);
}

const CASES = 2000;
let window = 0;
let touch = 0;
let inPoly = 0;
let crossPoly = 0;
let fence = 0;
let hitsTrue = 0;
let hitsAll = 0;

for (let c = 0; c < CASES; c++) {
  const scale = pick([1, 10, 1000, 1e6]);
  const n = Math.floor(rng() * 40);
  const boxes: (Box | null)[] = [];
  for (let i = 0; i < n; i++) boxes.push(box(scale));
  const win = normBox(scale);
  const pg = poly(scale, 3);
  const fc = poly(scale, 2);

  compare(`windowInside ${c}`, () => boxesInWindow(boxes, win), () => boxesInWindowTs(boxes, win));
  compare(`windowTouches ${c}`, () => boxesTouchWindow(boxes, win), () => boxesTouchWindowTs(boxes, win));
  compare(`polygonEncloses ${c}`, () => boxesInPolygon(boxes, pg), () => boxesInPolygonTs(boxes, pg));
  compare(`polygonCrosses ${c}`, () => boxesCrossPolygon(boxes, pg), () => boxesCrossPolygonTs(boxes, pg));
  compare(`fenceHits ${c}`, () => boxesFenced(boxes, fc), () => boxesFencedTs(boxes, fc));
  window++;
  touch++;
  inPoly++;
  crossPoly++;
  fence++;
  const flagsOut = boxesTouchWindowTs(boxes, win);
  hitsAll += flagsOut.length;
  hitsTrue += flagsOut.filter(Boolean).length;
}

// A few fixed shapes that the made-up cases may not reach: a square with a box exactly on each edge and a corner,
// a box that the polygon's edge runs through, and an empty batch.
const square: Pt[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];
const edgeBoxes: (Box | null)[] = [
  [0, 0, 10, 10],
  [10, 5, 12, 6],
  [-1, -1, 0, 0],
  [5, 5, 5, 5],
  [-5, 4, 20, 6],
  null,
];
compare("square edge boxes: window", () => boxesInWindow(edgeBoxes, [0, 0, 10, 10]), () => boxesInWindowTs(edgeBoxes, [0, 0, 10, 10]));
compare("square edge boxes: touch", () => boxesTouchWindow(edgeBoxes, [0, 0, 10, 10]), () => boxesTouchWindowTs(edgeBoxes, [0, 0, 10, 10]));
compare("square edge boxes: polygon encloses", () => boxesInPolygon(edgeBoxes, square), () => boxesInPolygonTs(edgeBoxes, square));
compare("square edge boxes: polygon crosses", () => boxesCrossPolygon(edgeBoxes, square), () => boxesCrossPolygonTs(edgeBoxes, square));
compare("square edge boxes: fence", () => boxesFenced(edgeBoxes, [[-5, 5], [20, 5]]), () => boxesFencedTs(edgeBoxes, [[-5, 5], [20, 5]]));
compare("empty batch", () => boxesInWindow([], [0, 0, 1, 1]), () => boxesInWindowTs([], [0, 0, 1, 1]));

// Timing: one batch over many boxes against one window, polygon and fence, the way the editor calls it per pick.
const big: (Box | null)[] = [];
for (let i = 0; i < 20000; i++) big.push(box(100));
const bigWin = normBox(100);
const bigPoly = poly(100, 3).concat(poly(100, 3));
const bigFence = poly(100, 2);
function best(f: () => unknown): number {
  let m = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    f();
    m = Math.min(m, performance.now() - t0);
  }
  return m;
}
const timed: [string, () => unknown, () => unknown][] = [
  ["window (W)", () => boxesInWindow(big, bigWin), () => boxesInWindowTs(big, bigWin)],
  ["crossing (C)", () => boxesTouchWindow(big, bigWin), () => boxesTouchWindowTs(big, bigWin)],
  ["polygon (WP)", () => boxesInPolygon(big, bigPoly), () => boxesInPolygonTs(big, bigPoly)],
  ["polygon crossing (CP)", () => boxesCrossPolygon(big, bigPoly), () => boxesCrossPolygonTs(big, bigPoly)],
  ["fence (F)", () => boxesFenced(big, bigFence), () => boxesFencedTs(big, bigFence)],
];
for (const [name, routed, ts] of timed) {
  const tsMs = best(ts);
  const modMs = best(routed);
  console.log(`${name}: 20,000 boxes, TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms (best of 3, warm)`);
}

console.log(
  `${CASES} seeded cases of each mode (${window + touch + inPoly + crossPoly + fence} routed comparisons, ${moduleCalls} module calls), ` +
    `${hitsTrue} of ${hitsAll} boxes touched the window in the seeded cases; ${differences} differences`,
);
console.log(`${checks} checks, ${failures} failures`);
if (failures > 0) process.exit(1);
