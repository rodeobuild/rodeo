// Checks geom.wasm (rust/src/surface_booleans.rs, module 15, ops 1500 to 1502) against the TypeScript bodies of
// surfaceBooleans.ts (booleanRawTs, booleanShapesTs: polygon-clipping and joinHoles) on seeded made-up outlines: overlapping,
// touching, nested (holes once differenced), self-touching, collinear edges, repeated points, many rings, a closing point
// that repeats the first, and tiny and huge coordinates. Each case runs the routed exports with wasm.strict, so a trap or a
// hand-off fails rather than falling back, and the answers (polygon count, shapes, raw MultiPolygon) must match to the bit;
// where the TypeScript throws, the module must throw the same message. It then times the TypeScript against the module on
// 200 rings of 50 points (best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/surfaceBooleansWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  booleanRaw,
  booleanRawTs,
  booleanShapes,
  booleanShapesTs,
  type BooleanOp,
} from "./surfaceBooleans.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// route the three ops through wasm.strict, so a fallback cannot pass for the module
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 1500 && op <= 1502) {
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

/** Same numbers to the bit (NaN and -0 included). */
const sameNum = (a: number, b: number): boolean => Object.is(a, b);

function samePts(a: readonly Pt[], b: readonly Pt[]): boolean {
  return a.length === b.length && a.every((p, i) => sameNum(p.x, b[i].x) && sameNum(p.y, b[i].y));
}

function sameShapes(a: { polygons: number; shapes: Pt[][] }, b: { polygons: number; shapes: Pt[][] }): boolean {
  return (
    sameNum(a.polygons, b.polygons) &&
    a.shapes.length === b.shapes.length &&
    a.shapes.every((s, i) => samePts(s, b.shapes[i]))
  );
}

function sameRaw(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return sameNum(a as number, b as number);
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((x, i) => sameRaw(x, b[i]));
}

/** Runs a body, returning its answer or the message it throws. */
function outcome<T>(body: () => T): { ok: true; value: T } | { ok: false; message: string } {
  try {
    return { ok: true, value: body() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

function same<T>(a: ReturnType<typeof outcome<T>>, b: ReturnType<typeof outcome<T>>, eq: (x: T, y: T) => boolean): boolean {
  if (a.ok !== b.ok) return false;
  if (!a.ok && !b.ok) return a.message === b.message;
  return a.ok && b.ok ? eq(a.value, b.value) : false;
}

// ---- made-up outlines -----------------------------------------------------------------

type Gen = () => number;

/** A star of n points around (cx, cy) with radii in [r0, r1], its angles sorted, so it is simple. */
function star(rng: Gen, n: number, cx: number, cy: number, r0: number, r1: number): Pt[] {
  const angles: number[] = [];
  for (let i = 0; i < n; i++) angles.push(rng() * Math.PI * 2);
  angles.sort((a, b) => a - b);
  return angles.map((a) => {
    const r = r0 + (r1 - r0) * rng();
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  });
}

function rect(x0: number, y0: number, x1: number, y1: number): Pt[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/** An outline of one of the kinds the editor can make (or that an import can), at a scale and a shift. */
function outline(rng: Gen, scale: number, shiftX: number, shiftY: number): Pt[] {
  const kind = Math.floor(rng() * 9);
  let pts: Pt[];
  if (kind === 0) {
    // integer rectangles: collinear edges and touching sides when two of them meet
    const x0 = Math.floor(rng() * 8) - 4;
    const y0 = Math.floor(rng() * 8) - 4;
    pts = rect(x0, y0, x0 + 1 + Math.floor(rng() * 6), y0 + 1 + Math.floor(rng() * 6));
  } else if (kind === 1) {
    // a rectangle split into collinear pieces (a midpoint on each side)
    const w = 2 + Math.floor(rng() * 5);
    const h = 2 + Math.floor(rng() * 5);
    pts = [
      { x: 0, y: 0 }, { x: w / 2, y: 0 }, { x: w, y: 0 }, { x: w, y: h / 2 }, { x: w, y: h },
      { x: w / 2, y: h }, { x: 0, y: h }, { x: 0, y: h / 2 },
    ];
  } else if (kind === 2) {
    // a star with repeated points in a row and a last point that repeats the first
    pts = star(rng, 3 + Math.floor(rng() * 8), 0, 0, 1, 3);
    const dup = pts[0];
    pts.splice(1, 0, { ...dup }, { ...dup });
    pts.push({ ...dup });
  } else if (kind === 3) {
    // a bow tie, self-touching at its middle
    pts = [{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 2, y: 0 }, { x: 0, y: 2 }];
  } else if (kind === 4) {
    // a triangle with a vertex on another's edge (touching)
    pts = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 3 }];
  } else {
    pts = star(rng, 3 + Math.floor(rng() * 10), 0, 0, 0.5, 4);
  }
  return pts.map((p) => ({ x: (p.x * scale) + shiftX, y: (p.y * scale) + shiftY }));
}

/** Outlines for one case: nested (a square with a smaller one inside), or a random pile. */
function caseOutlines(rng: Gen, op: BooleanOp): Pt[][] {
  const scale = [1, 1e-6, 1e-9, 1e3, 1e9][Math.floor(rng() * 5)];
  const kind = rng();
  if (op === "difference" || kind < 0.25) {
    // one square and a smaller one inside it (holes once differenced), or two overlapping pieces
    if (rng() < 0.5) {
      const big = rect(0, 0, 10, 10).map((p) => ({ x: p.x * scale, y: p.y * scale }));
      const x0 = 1 + Math.floor(rng() * 3);
      const small = rect(x0, x0, x0 + 2 + Math.floor(rng() * 4), x0 + 2 + Math.floor(rng() * 4)).map((p) => ({ x: p.x * scale, y: p.y * scale }));
      return op === "difference" ? [big, small] : [big, small, ...(rng() < 0.5 ? [outline(rng, scale, 0, 0)] : [])];
    }
  }
  const n = op === "difference" ? 2 : 1 + Math.floor(rng() * 5);
  const out: Pt[][] = [];
  for (let i = 0; i < n; i++) {
    const shiftX = (rng() * 8 - 4) * scale;
    const shiftY = (rng() * 8 - 4) * scale;
    out.push(outline(rng, scale, shiftX, shiftY));
  }
  return out;
}

// ---- the cases ------------------------------------------------------------------------

const OPS: BooleanOp[] = ["union", "intersection", "difference"];
const rng = prng(20261220);
let cases = 0;
let nonEmpty = 0;
let withHoles = 0;
let errors = 0;
let withRaw = 0;

// the empty input and the single outline, by hand
for (const op of OPS) {
  const empty = same(outcome(() => booleanShapes(op, [])), outcome(() => booleanShapesTs(op, [])), sameShapes);
  check(empty, `empty ${op}`);
}

for (let c = 0; c < 1500; c++) {
  const op = OPS[c % 3];
  const outlines = caseOutlines(rng, op);
  cases++;
  const ts = outcome(() => booleanShapesTs(op, outlines));
  const routed = outcome(() => booleanShapes(op, outlines));
  const okShapes = same(routed, ts, sameShapes);
  check(okShapes, `case ${c} ${op} shapes (${outlines.length} outlines)`);
  const tsRaw = outcome(() => booleanRawTs(op, outlines));
  const routedRaw = outcome(() => booleanRaw(op, outlines));
  check(same(routedRaw, tsRaw, (a, b) => sameRaw(a, b)), `case ${c} ${op} raw (${outlines.length} outlines)`);
  if (ts.ok) {
    if (ts.value.polygons > 0) nonEmpty++;
    if (ts.value.shapes.length > 0) withRaw++;
    if (ts.value.shapes.some((s) => s.length > 0) && tsRaw.ok && tsRaw.value.some((p) => p.length > 1)) withHoles++;
  } else {
    errors++;
  }
}

// rings with many points and many rings, to cover joinHoles across a bigger pile
for (let c = 0; c < 40; c++) {
  const op = OPS[c % 2];
  const outlines: Pt[][] = [];
  for (let i = 0; i < 20; i++) outlines.push(star(rng, 4 + Math.floor(rng() * 40), rng() * 6 - 3, rng() * 6 - 3, 0.5, 4));
  if (op === "difference") outlines.splice(2);
  cases++;
  check(same(outcome(() => booleanShapes(op, outlines)), outcome(() => booleanShapesTs(op, outlines)), sameShapes), `big ${c} ${op}`);
  check(same(outcome(() => booleanRaw(op, outlines)), outcome(() => booleanRawTs(op, outlines)), (a, b) => sameRaw(a, b)), `big raw ${c} ${op}`);
}

// a degenerate ring (fewer than three points): polygon-clipping's own error, the same message from the module
const degenerate: Pt[][] = [[{ x: 0, y: 0 }, { x: 1, y: 1 }], rect(0, 0, 2, 2)];
cases++;
check(same(outcome(() => booleanShapes("union", degenerate)), outcome(() => booleanShapesTs("union", degenerate)), sameShapes), "degenerate union");

// inputs the TypeScript may refuse: no points, NaN and infinite coordinates (the module must refuse with the same message,
// or give the same answer)
const refused: Pt[][][] = [
  [[], rect(0, 0, 1, 1)],
  [[{ x: NaN, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], rect(0, 0, 1, 1)],
  [rect(0, 0, Infinity, 1), rect(0, 0, 1, 1)],
  [rect(0, 0, 1, 1), [{ x: 0, y: 0 }, { x: 1e308, y: -1e308 }, { x: -1e308, y: 1e308 }]],
];
for (const [i, sets] of refused.entries()) {
  for (const op of OPS) {
    cases++;
    const ts = outcome(() => booleanShapesTs(op, sets));
    if (!ts.ok) errors++;
    check(same(outcome(() => booleanShapes(op, sets)), ts, sameShapes), `refused ${i} ${op}`);
    check(same(outcome(() => booleanRaw(op, sets)), outcome(() => booleanRawTs(op, sets)), (a, b) => sameRaw(a, b)), `refused raw ${i} ${op}`);
  }
}

console.log(
  `surface booleans: ${cases} cases, ${nonEmpty} with a polygon, ${withRaw} with shapes, ${withHoles} with holes, ${errors} that throw, ${moduleCalls} module calls`,
);
check(moduleCalls > 2000, "the module answered the cases");

// ---- timing: 200 rings of 50 points each ----------------------------------------------

function timeBest(body: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    body();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

const big: Pt[][] = [];
const trng = prng(7);
for (let i = 0; i < 200; i++) big.push(star(trng, 50, trng() * 100, trng() * 100, 8, 20));
// warm both sides once, then best of three
const tsUnion = timeBest(() => booleanShapesTs("union", big));
const modUnion = timeBest(() => booleanShapes("union", big));
const sameBig = sameShapes(booleanShapes("union", big), booleanShapesTs("union", big));
check(sameBig, "the timed union agrees");
console.log(`union of 200 rings x 50 points: TypeScript ${tsUnion.toFixed(1)} ms, module ${modUnion.toFixed(1)} ms (best of 3, warm)`);

const bigPair: Pt[][] = [big[0], big[1]];
const tsDiff = timeBest(() => booleanShapesTs("difference", bigPair));
const modDiff = timeBest(() => booleanShapes("difference", bigPair));
console.log(`difference of 2 rings x 50 points: TypeScript ${tsDiff.toFixed(3)} ms, module ${modDiff.toFixed(3)} ms (best of 3, warm)`);

console.log(failures === 0 ? "surface booleans checks: all passed" : `surface booleans checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
