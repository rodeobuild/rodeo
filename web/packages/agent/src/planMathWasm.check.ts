// Checks agent.wasm (the Rust in ../rust/src/plan.rs: plan's operations 1 to 10) against planMath.ts's *Ts bodies: the
// same values to the bit, on seeded made-up inputs: empty lists and polygons, single spans, overlapping, touching,
// reversed, zero-length and negative spans, parallel, collinear and degenerate segments, tiny and huge coordinates,
// odd angles, random polygons and points, and non-finite numbers (which the module hands to the TypeScript). Then times
// the TypeScript against the module on 1,000 spans and a 10,000-point polygon. Run from web/:
//   npx tsx packages/agent/src/planMathWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import * as M from "./planMath.ts";
import type { Span } from "./planMath.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
const HANDED: symbol = Symbol("handed");

function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../agent.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `agent.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// the differ must tell two different answers apart, or every comparison below passes for nothing
check(differ([[1, 2]], [[1, 2]]) === "", "differ: equal answers read equal");
check(differ([[1, 2]], [[1, 3]]) !== "", "differ: a changed number is seen");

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
const rnd = prng(20261219);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pt = (x: number, y: number): Pt => ({ x, y });

/** The module's answer on `args`, or HANDED where it hands the input to the TypeScript. */
function strictOr(op: number, args: unknown[]): unknown | typeof HANDED {
  try {
    return wasm.strict(op, args);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** Compares the module with the TypeScript body on args. */
function compare(name: string, op: number, args: unknown[], ts: () => unknown): void {
  cases++;
  const wa = strictOr(op, args);
  if (wa === HANDED) {
    handed++;
    return;
  }
  const want = ts();
  const d = differ(want, wa);
  check(d === "", `${name}: ${d}`);
  if (want !== undefined && want !== null && want !== false && want !== 0 && !(Array.isArray(want) && want.length === 0)) nonEmpty++;
}

// ---- made-up inputs ----------------------------------------------------------------

function randomSpans(n: number, lo: number, hi: number): Span[] {
  const out: Span[] = [];
  for (let i = 0; i < n; i++) {
    const a = between(lo, hi);
    const len = pick([0, between(-50, 400), between(1, 1e-6), between(0, 80)]);
    out.push([a, a + len]);
  }
  return out;
}

function randomPoly(n: number, scale: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) out.push(pt(between(-scale, scale), between(-scale, scale)));
  return out;
}

const SPAN_CASES: Span[][] = [
  [],
  [[0, 0]],
  [[5, 1]],
  [[0, 10]],
  [[0, 10], [10, 20]],
  [[0, 10], [5, 20], [-3, 2]],
  [[20, 30], [0, 10], [10, 20]],
  [[0, 0], [1, 1], [2, 1]],
  [[-1e9, 1e9], [0.1, 0.2]],
  [[1e-300, 2e-300], [1.5e-300, 3e-300]],
  [[0.1, 0.30000000000000004], [0.3, 0.5]],
  [[-0, 0], [0, 5]],
];

// a non-empty span list the caller can reuse
const SPAN_LISTS: Span[][] = [...SPAN_CASES];
for (let k = 0; k < 400; k++) SPAN_LISTS.push(randomSpans(Math.floor(between(0, 14)), -100, 300));
for (let k = 0; k < 40; k++) SPAN_LISTS.push(randomSpans(Math.floor(between(20, 120)), -1e4, 1e4));

// intervals: union, measure, covers, intersect and subtract on pairs of lists
for (const p of SPAN_LISTS) {
  compare("union", 1, [p], () => M.unionTs(p));
  compare("measure", 4, [p], () => M.measureTs(p));
  for (const x of [-10, 0, 5, 10, 150.5, 1e4, between(-200, 400)]) {
    compare(`covers ${x}`, 5, [p, x], () => M.coversTs(p, x));
  }
}
for (let k = 0; k < 600; k++) {
  const p = pick(SPAN_LISTS);
  const q = pick(SPAN_LISTS);
  compare("intersect", 2, [p, q], () => M.intersectTs(p, q));
  compare("subtract", 3, [p, q], () => M.subtractTs(p, q));
}
// a list with a non-finite end: the module hands it to the TypeScript
compare("union non-finite", 1, [[[0, Infinity], [1, 2]]], () => M.unionTs([[0, Infinity], [1, 2]]));
compare("measure NaN", 4, [[[NaN, 2]]], () => M.measureTs([[NaN, 2]]));
check(handed >= 2, "non-finite spans were handed to the TypeScript");

// ---- segments and polygons -----------------------------------------------------------

const SEG_CASES: [Pt, Pt, Pt, Pt][] = [
  [pt(0, 0), pt(10, 0), pt(5, -5), pt(5, 5)], // a cross
  [pt(0, 0), pt(10, 0), pt(0, 1), pt(10, 1)], // parallel
  [pt(0, 0), pt(10, 0), pt(20, 0), pt(30, 0)], // collinear, apart
  [pt(0, 0), pt(10, 0), pt(10, 0), pt(10, 5)], // touching at an end
  [pt(0, 0), pt(0, 0), pt(-1, -1), pt(1, 1)], // a zero-length segment
  [pt(0, 0), pt(1e-13, 0), pt(0, 1), pt(1, 1)], // tiny, nearly parallel
  [pt(0, 0), pt(1e9, 1e9), pt(0, 1e9), pt(1e9, 0)], // huge
  [pt(3, 4), pt(7, 1), pt(2, 2), pt(9, 9)],
];
for (const [a, b, c, d] of SEG_CASES) {
  compare("crossAt", 6, [a, sub2(b, a), c, sub2(d, c)], () => M.crossAtTs(a, sub2(b, a), c, sub2(d, c)));
  compare("crosses", 7, [a, b, c, d], () => M.crossesTs(a, b, c, d));
  compare("nearestOn", 8, [a, c, d], () => M.nearestOnTs(a, c, d));
}
for (let k = 0; k < 1500; k++) {
  const a = pt(between(-50, 50), between(-50, 50));
  const b = pt(between(-50, 50), between(-50, 50));
  const c = pt(between(-50, 50), between(-50, 50));
  const d = pick([pt(between(-50, 50), between(-50, 50)), pt(c.x, c.y + between(0, 1e-9)), pt(a.x, a.y)]);
  compare("crosses", 7, [a, b, c, d], () => M.crossesTs(a, b, c, d));
  compare("nearestOn", 8, [a, b, c], () => M.nearestOnTs(a, b, c));
  const r = sub2(b, a);
  const w = sub2(d, c);
  compare("crossAt", 6, [a, r, c, w], () => M.crossAtTs(a, r, c, w));
}
function sub2(a: Pt, b: Pt): Pt {
  return pt(a.x - b.x, a.y - b.y);
}

const POLY_CASES: Pt[][] = [
  [],
  [pt(1, 2)],
  [pt(0, 0), pt(1, 0)],
  [pt(0, 0), pt(4, 0), pt(4, 4), pt(0, 4)],
  [pt(0, 0), pt(4, 4), pt(4, 0), pt(0, 4)],
  [pt(0, 0), pt(10, 0), pt(10, 10), pt(5, 10), pt(5, 4), pt(0, 4)], // an L
  [pt(0, 0), pt(0, 0), pt(0, 0)],
];
for (let k = 0; k < 300; k++) POLY_CASES.push(randomPoly(Math.floor(between(3, 12)), between(1, 1e3)));
for (let k = 0; k < 4; k++) POLY_CASES.push(randomPoly(Math.floor(between(500, 900)), 1e4));
for (const poly of POLY_CASES) {
  compare("signedArea", 9, [poly], () => M.signedAreaTs(poly));
  for (let k = 0; k < 6; k++) {
    const p = pt(between(-1200, 1200), between(-1200, 1200));
    compare("inside", 10, [p, poly], () => M.insideTs(p, poly));
  }
  if (poly.length) {
    // a corner and a point on an edge, as the readers ask
    compare("inside corner", 10, [poly[0], poly], () => M.insideTs(poly[0], poly));
  }
}
compare("inside non-finite", 10, [pt(NaN, 0), [pt(0, 0), pt(1, 0), pt(0, 1)]], () => M.insideTs(pt(NaN, 0), [pt(0, 0), pt(1, 0), pt(0, 1)]));
compare("signedArea non-finite", 9, [[pt(0, 0), pt(Infinity, 1), pt(0, 1)]], () => M.signedAreaTs([pt(0, 0), pt(Infinity, 1), pt(0, 1)]));

// ---- timing ----------------------------------------------------------------------------

function best(fn: () => unknown, runs = 3, reps = 20): number {
  let bestMs = Infinity;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) fn();
    bestMs = Math.min(bestMs, (performance.now() - t0) / reps);
  }
  return bestMs;
}
const many = randomSpans(1000, -1e4, 1e4);
const bigPoly = randomPoly(10000, 1e4);
const timings: [string, () => unknown, () => unknown][] = [
  ["union 1,000 spans", () => M.unionTs(many), () => wasm.call(1, [many])],
  ["signedArea 10,000 points", () => M.signedAreaTs(bigPoly), () => wasm.call(9, [bigPoly])],
  ["inside 10,000 points", () => M.insideTs(pt(0, 0), bigPoly), () => wasm.call(10, [pt(0, 0), bigPoly])],
];
const timed: string[] = [];
for (const [name, ts, mod] of timings) {
  const tsMs = best(ts);
  const modMs = best(mod);
  timed.push(`${name}: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);
}

console.log(`planMath: ${cases} cases, ${nonEmpty} non-empty, ${handed} handed to the TypeScript, ${failures} failures`);
for (const line of timed) console.log(`  ${line}`);
if (failures > 0) process.exitCode = 1;
