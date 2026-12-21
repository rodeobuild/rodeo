// Checks geom.wasm's dimension layouts (rust/src/dimension_layout.rs, module 25, ops 2501 to 2511) against the TypeScript
// bodies (dimensionLayout.ts: the ...Ts functions) and against main's frozen copy (dimensionLayoutMain.ref.ts, the pure
// functions as they were at the base of the port). Seeded made-up inputs: every layout kind (linear, frame, chain and
// baseline series, ordinate, radial, diameter, angular, angle arc, arc length), degenerate cases (coincident points,
// zero-length and parallel lines, a cursor at the centre, zero and whole-turn sweeps), collinear cursors, huge and tiny
// coordinates, scales of zero, negative, NaN and Infinity, texts of several lengths (empty, astral characters), and
// measured shapes of each kind (lines, polylines, polygons, rects, arcs with and without a centre, a radius or a sweep,
// negative and whole-turn sweeps, elliptical arcs, text). Every routed export runs strictly, so a trap or a hand-off
// throws, and every case must reach the module. Then times the TypeScript against the module, a layout per call and
// measureShape over 10,000 shapes. Run from web/:
//   npx tsx packages/geom/src/dimensionLayoutWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt, Shape } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import * as L from "./dimensionLayout.ts";
import * as M from "./dimensionLayoutMain.ref.ts";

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

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 2501 && op <= 2511 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// the fast lane (2501, 2504, 2507): counted, and run strictly
const fastWasm = wasm as unknown as { fast: (op: number, input: unknown, strict?: boolean) => unknown };
const realFast = fastWasm.fast;
fastWasm.fast = (op: number, input: unknown, strict?: boolean): unknown => {
  if (op >= 2501 && op <= 2511 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFast.call(wasm, op, input, true);
  }
  return realFast.call(wasm, op, input, strict);
};

// the kept-buffer fast lane (wasm.fastInto, 2026-12-21): the same ops, counted and run strictly
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op >= 2501 && op <= 2511 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastInto.call(wasm, op, input, out, true);
  }
  return realFastInto.call(wasm, op, input, out, strict);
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
const rnd = prng(20261220);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** Object.is for numbers and strings, element by element for arrays, key by key (in order) for objects. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => same(x, b[i]));
  }
  if (typeof a === "object" && typeof b === "object" && a && b) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

const SCALES = [0, -1, 1e-3, 0.5, 1, 2.5, 25, 1e6, NaN, Infinity];
const COORD_SPECIAL = [0, -0, 1, -1, 0.5, 100, 1e6, -1e6, 1e-9, 1e12, -1e12, 1e-300, NaN, Infinity, -Infinity];
const VALUES = ["", "R50", "⌀100", "12'-0\"", "1234", "𝒳𝒴", "45.0°", "x".repeat(40)];

function coord(): number {
  const k = rnd();
  if (k < 0.15) return pick(COORD_SPECIAL);
  if (k < 0.45) return int(-40, 40);
  if (k < 0.8) return (rnd() - 0.5) * 2000;
  return (rnd() - 0.5) * 1e-6;
}
function pt(): Pt {
  return { x: coord(), y: coord() };
}
function scaleOf(): number {
  return rnd() < 0.7 ? pick([0.5, 1, 2.5, 25, 0.001]) : pick(SCALES);
}
/** A point near a, along a line through it, or a made-up point: degenerate and collinear cases. */
function near(p: Pt): Pt {
  const k = rnd();
  if (k < 0.2) return { x: p.x, y: p.y };
  if (k < 0.4) return { x: p.x + int(-5, 5) * 3, y: p.y };
  return { x: p.x + (rnd() - 0.5) * 50, y: p.y + (rnd() - 0.5) * 50 };
}
function unit(): Pt {
  const a = rnd() * 2 * Math.PI;
  return rnd() < 0.2 ? pick([{ x: 1, y: 0 }, { x: 0, y: 1 }]) : { x: Math.cos(a), y: Math.sin(a) };
}
function frame(): L.DimensionFrame {
  const axis = pick<L.DimensionAxis>(["horizontal", "vertical", "aligned"]);
  if (axis === "horizontal") return { axis, u: { x: 1, y: 0 } };
  if (axis === "vertical") return { axis, u: { x: 0, y: 1 } };
  return { axis, u: unit() };
}
function value(): string {
  return pick(VALUES);
}
function circle(): L.CircleGeom {
  return { centre: pt(), radius: rnd() < 0.1 ? pick([0, -3, NaN, 1e-12]) : rnd() < 0.2 ? coord() : rnd() * 500 };
}
function seg(): { a: Pt; b: Pt } {
  const a = pt();
  return rnd() < 0.15 ? { a, b: { x: a.x, y: a.y } } : { a, b: rnd() < 0.5 ? near(a) : pt() };
}

/** The layouts, each case answered by the routed export (strict: a hand-off throws), the TypeScript body and main. */
let cases = 0;
const diffs: string[] = [];
function compare(what: string, routed: () => unknown, ts: () => unknown, main: () => unknown): void {
  cases++;
  const r = routed();
  const t = ts();
  const m = main();
  if (!same(r, t)) diffs.push(`${what}: module against TypeScript`);
  if (!same(t, m)) diffs.push(`${what}: TypeScript against main`);
}

for (let i = 0; i < 4000; i++) {
  const a = pt();
  const b = rnd() < 0.1 ? a : rnd() < 0.3 ? near(a) : pt();
  const cursor = rnd() < 0.2 ? near(a) : pt();
  const aligned = rnd() < 0.4;
  const scale = scaleOf();
  compare(
    `dimensionLayout ${i}`,
    () => L.dimensionLayout(a, b, cursor, aligned, scale),
    () => L.dimensionLayoutTs(a, b, cursor, aligned, scale),
    () => M.dimensionLayout(a, b, cursor, aligned, scale),
  );
  const f = frame();
  compare(
    `frameLayout ${i}`,
    () => L.frameLayout(a, b, cursor, f, scale),
    () => L.frameLayoutTs(a, b, cursor, f, scale),
    () => M.frameLayout(a, b, cursor, f, scale),
  );
  const n = int(0, 6);
  const pts: Pt[] = [];
  for (let k = 0; k < n; k++) pts.push(rnd() < 0.5 && pts.length ? near(pts[pts.length - 1]) : rnd() < 0.2 ? a : pt());
  const kind = rnd() < 0.5 ? "chain" : "baseline";
  compare(
    `seriesLayouts ${i}`,
    () => L.seriesLayouts(pts, kind, cursor, f, scale),
    () => L.seriesLayoutsTs(pts, kind, cursor, f, scale),
    () => M.seriesLayouts(pts, kind, cursor, f, scale),
  );
  const text = value();
  compare(
    `ordinateDrawing ${i}`,
    () => L.ordinateDrawing(a, cursor, f, scale, text),
    () => L.ordinateDrawingTs(a, cursor, f, scale, text),
    () => M.ordinateDrawing(a, cursor, f, scale, text),
  );
  const c = circle();
  compare(
    `radialLayout ${i}`,
    () => L.radialLayout(c, cursor, scale, text),
    () => L.radialLayoutTs(c, cursor, scale, text),
    () => M.radialLayout(c, cursor, scale, text),
  );
  compare(
    `diameterLayout ${i}`,
    () => L.diameterLayout(c, cursor, scale, text),
    () => L.diameterLayoutTs(c, cursor, scale, text),
    () => M.diameterLayout(c, cursor, scale, text),
  );
  const l1 = seg();
  const l2 = rnd() < 0.2 ? { a: l1.a, b: l1.b } : rnd() < 0.2 ? { a: l1.b, b: near(l1.b) } : seg();
  compare(
    `angularLayout ${i}`,
    () => L.angularLayout(l1, l2, cursor, scale),
    () => L.angularLayoutTs(l1, l2, cursor, scale),
    () => M.angularLayout(l1, l2, cursor, scale),
  );
  const o = pt();
  const radius = rnd() < 0.1 ? pick([0, -2, NaN]) : rnd() * 300;
  const start = rnd() < 0.1 ? NaN : (rnd() - 0.5) * 20;
  const sweep = pick([0, 1e-9, Math.PI, 2 * Math.PI, 3 * Math.PI, rnd() * 2 * Math.PI, -rnd(), rnd() * 6, NaN]);
  compare(
    `angleArc ${i}`,
    () => L.angleArc(o, radius, start, sweep, scale),
    () => L.angleArcTs(o, radius, start, sweep, scale),
    () => M.angleArc(o, radius, start, sweep, scale),
  );
  const astart = rnd() * 2 * Math.PI;
  const asweep = pick([0, Math.PI / 2, Math.PI, 3 * Math.PI / 2, 2 * Math.PI, rnd() * 2 * Math.PI, rnd() * 4, -1]);
  const witness = rnd() < 0.5 ? "chord" : "tangent";
  const indicator = rnd() < 0.5;
  const ac: L.CircleGeom = rnd() < 0.15 ? c : { centre: o, radius: rnd() * 200 + 1e-6 };
  compare(
    `arcLengthLayout ${i}`,
    () => L.arcLengthLayout(ac, astart, asweep, cursor, witness, indicator, scale, text),
    () => L.arcLengthLayoutTs(ac, astart, asweep, cursor, witness, indicator, scale, text),
    () => M.arcLengthLayout(ac, astart, asweep, cursor, witness, indicator, scale, text),
  );
}

// Measured shapes: every kind, with the odd fields left out or set oddly.
function shapeOf(): Shape {
  const kind = pick(["line", "polyline", "polygon", "rect", "arc", "text", "arc", "polyline"]);
  const npts = int(0, 6);
  const points: Pt[] = [];
  for (let k = 0; k < npts; k++) points.push(rnd() < 0.3 && points.length ? near(points[points.length - 1]) : pt());
  if (kind === "line" && rnd() < 0.5) points.length = Math.min(points.length, 2);
  if (kind === "arc") {
    const rx = rnd() < 0.1 ? undefined : rnd() < 0.1 ? pick([0, -1, NaN]) : rnd() * 100 + 0.1;
    const ry = rnd() < 0.4 ? rx : rnd() < 0.1 ? undefined : rnd() * 100 + 0.1;
    const center = rnd() < 0.1 ? undefined : pt();
    const startAngle = rnd() < 0.3 ? undefined : rnd() * 720 - 360;
    const sweepAngle = pick([undefined, 360, -360, 90, -90, 270, -270, 720, 0, NaN, rnd() * 400 - 200]);
    return { kind, points: [], center, rx, ry, startAngle, sweepAngle } as unknown as Shape;
  }
  return { kind, points, closed: rnd() < 0.5 } as unknown as Shape;
}

const shapes: Shape[] = [];
for (let i = 0; i < 4000; i++) {
  const s = shapeOf();
  shapes.push(s);
  compare(
    `measureShape ${i}`,
    () => L.measureShape(s),
    () => L.measureShapeTs(s),
    () => M.measureShape(s),
  );
}
compare(
  "measureShapes batch",
  () => L.measureShapes(shapes),
  () => shapes.map(L.measureShapeTs),
  () => shapes.map(M.measureShape),
);
for (let i = 0; i < 2000; i++) {
  const n = int(0, 12);
  const pts: Pt[] = [];
  for (let k = 0; k < n; k++) pts.push(rnd() < 0.3 && pts.length ? near(pts[pts.length - 1]) : pt());
  const closed = rnd() < 0.5;
  compare(
    `pathLength ${i}`,
    () => L.pathLength(pts, closed),
    () => L.pathLengthTs(pts, closed),
    () => M.pathLength(pts, closed),
  );
}

// The routed exports must have reached the module for every op they name.
for (const op of [2501, 2502, 2503, 2504, 2505, 2506, 2507, 2508, 2509, 2510, 2511]) {
  check((moduleCalls.get(op) ?? 0) > 0, `op ${op} reached the module`);
}
for (const [op, n] of [...moduleCalls.entries()].sort((x, y) => x[0] - y[0])) console.log(`  op ${op}: ${n} calls in the module`);

check(diffs.length === 0, `layouts equal to the TypeScript and main (${diffs.length} differences of ${cases} cases)`);
for (const d of diffs.slice(0, 20)) console.log(`  ${d}`);
console.log(`${cases} cases checked, ${diffs.length} differences`);

// Timing: the TypeScript body against the module, warm, best of three runs.
function bestOf(fn: () => void, runs = 3): number {
  let best = Infinity;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
const ptA = { x: 10, y: 20 };
const ptB = { x: 90, y: 35 };
const ptC = { x: 50, y: 80 };
const fr: L.DimensionFrame = { axis: "horizontal", u: { x: 1, y: 0 } };
const big = Array.from({ length: 10000 }, (_, i) => ({ kind: "rect", points: [{ x: i, y: 0 }, { x: i + 1, y: 0 }, { x: i + 1, y: 1 }, { x: i, y: 1 }], closed: true }) as unknown as Shape);
const mixed: Shape[] = Array.from({ length: 10000 }, (_, i) => (i % 3 === 0
  ? ({ kind: "arc", points: [], center: { x: i, y: 0 }, rx: 5 + (i % 7), ry: 4 + (i % 5), startAngle: 10, sweepAngle: 200 } as unknown as Shape)
  : ({ kind: "polyline", points: [{ x: 0, y: 0 }, { x: i, y: 1 }, { x: i + 2, y: 3 }], closed: i % 2 === 0 } as unknown as Shape)));
const N = 20000;
const rows: [string, () => void, () => void][] = [
  ["dimensionLayout", () => { for (let i = 0; i < N; i++) L.dimensionLayoutTs(ptA, ptB, ptC, false, 1); }, () => { for (let i = 0; i < N; i++) L.dimensionLayout(ptA, ptB, ptC, false, 1); }],
  ["frameLayout", () => { for (let i = 0; i < N; i++) L.frameLayoutTs(ptA, ptB, ptC, fr, 1); }, () => { for (let i = 0; i < N; i++) L.frameLayout(ptA, ptB, ptC, fr, 1); }],
  ["ordinateDrawing", () => { for (let i = 0; i < N; i++) L.ordinateDrawingTs(ptA, ptC, fr, 1, "R50"); }, () => { for (let i = 0; i < N; i++) L.ordinateDrawing(ptA, ptC, fr, 1, "R50"); }],
  ["radialLayout", () => { for (let i = 0; i < N; i++) L.radialLayoutTs({ centre: ptA, radius: 30 }, ptC, 1, "R30"); }, () => { for (let i = 0; i < N; i++) L.radialLayout({ centre: ptA, radius: 30 }, ptC, 1, "R30"); }],
  ["diameterLayout", () => { for (let i = 0; i < N; i++) L.diameterLayoutTs({ centre: ptA, radius: 30 }, ptC, 1, "D60"); }, () => { for (let i = 0; i < N; i++) L.diameterLayout({ centre: ptA, radius: 30 }, ptC, 1, "D60"); }],
  ["angularLayout", () => { for (let i = 0; i < N; i++) L.angularLayoutTs({ a: ptA, b: ptB }, { a: ptA, b: ptC }, ptC, 1); }, () => { for (let i = 0; i < N; i++) L.angularLayout({ a: ptA, b: ptB }, { a: ptA, b: ptC }, ptC, 1); }],
  ["angleArc", () => { for (let i = 0; i < N; i++) L.angleArcTs(ptA, 40, 0.1, 1.2, 1); }, () => { for (let i = 0; i < N; i++) L.angleArc(ptA, 40, 0.1, 1.2, 1); }],
  ["arcLengthLayout", () => { for (let i = 0; i < N; i++) L.arcLengthLayoutTs({ centre: ptA, radius: 40 }, 0.1, 1.2, ptC, "chord", true, 1, "40.0"); }, () => { for (let i = 0; i < N; i++) L.arcLengthLayout({ centre: ptA, radius: 40 }, 0.1, 1.2, ptC, "chord", true, 1, "40.0"); }],
  ["seriesLayouts (8 points)", () => { const p = Array.from({ length: 8 }, (_, k) => ({ x: k * 10, y: k % 2 })); for (let i = 0; i < N / 10; i++) L.seriesLayoutsTs(p, "chain", ptC, fr, 1); }, () => { const p = Array.from({ length: 8 }, (_, k) => ({ x: k * 10, y: k % 2 })); for (let i = 0; i < N / 10; i++) L.seriesLayouts(p, "chain", ptC, fr, 1); }],
  ["pathLength (10 points)", () => { const p = Array.from({ length: 10 }, (_, k) => ({ x: k, y: k * 2 })); for (let i = 0; i < N; i++) L.pathLengthTs(p, true); }, () => { const p = Array.from({ length: 10 }, (_, k) => ({ x: k, y: k * 2 })); for (let i = 0; i < N; i++) L.pathLength(p, true); }],
];
for (const [name, ts, mod] of rows) {
  const tTs = bestOf(ts);
  const tMod = bestOf(mod);
  console.log(`time ${name}: TypeScript ${tTs.toFixed(2)} ms, module ${tMod.toFixed(2)} ms (${N} calls, best of 3)`);
}
{
  const tTs = bestOf(() => { for (const s of big) L.measureShapeTs(s); });
  const tMod = bestOf(() => { for (const s of big) L.measureShape(s); });
  console.log(`time measureShape 10,000 rects, one call a shape: TypeScript ${tTs.toFixed(2)} ms, module ${tMod.toFixed(2)} ms`);
  const tBatch = bestOf(() => { L.measureShapes(big); });
  console.log(`time measureShapes 10,000 rects, one call: module ${tBatch.toFixed(2)} ms`);
  const tTs2 = bestOf(() => { for (const s of mixed) L.measureShapeTs(s); });
  const tMod2 = bestOf(() => { for (const s of mixed) L.measureShape(s); });
  const tBatch2 = bestOf(() => { L.measureShapes(mixed); });
  console.log(`time measureShape 10,000 mixed arcs and polylines, one call a shape: TypeScript ${tTs2.toFixed(2)} ms, module ${tMod2.toFixed(2)} ms; batch ${tBatch2.toFixed(2)} ms`);
}

console.log(failures === 0 ? "dimensionLayout: all checks passed" : `dimensionLayout: ${failures} check(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
