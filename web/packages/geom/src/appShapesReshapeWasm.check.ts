// Checks geom.wasm's reshape maths (rust/src/app_maths.rs: ops 1105 rectangle, 1106 arc) against the TypeScript bodies in
// appShapes.ts (reshapeRectBoxTs, reshapeArcMathTs), and reshape() itself against main's frozen copy (appShapesMain.ref.ts,
// the file at HEAD). Seeded made-up shapes: axis-aligned rectangles with a little jitter (to test the tolerance), rotated
// rectangles, three or five corners, a corner dragged to a corner's own x or y, ellipses and circles (equal and unequal radii,
// zero, negative, NaN), arcs with and without angles, polygons, polylines with curves, lines, text; grips from -2 to 5, the
// fractions and NaN; drags to every side of the shape. Each result must be the same object: the same keys and the same numbers
// to the bit (-0 and NaN compared as the engine does). The routed reshape maths runs strictly, so a trap or a hand-off fails.
// Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/appShapesReshapeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt, Shape } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { reshape, reshapeArcMath, reshapeArcMathTs, reshapeRectBox, reshapeRectBoxTs } from "./appShapes.ts";
import * as main from "./appShapesMain.ref.ts";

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
let rectCalls = 0;
let arcCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if ((op === 1105 || op === 1106) && wasm.inUse()) {
    if (op === 1105) rectCalls++;
    else arcCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// the reshape maths answers on the fast lane (wasm.fastInto): strict the same way
const realFastInto = wasm.fastInto.bind(wasm);
(wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict = false): number => {
  if ((op === 1105 || op === 1106) && wasm.inUse()) {
    if (op === 1105) rectCalls++;
    else arcCalls++;
    return realFastInto(op, input, out, true);
  }
  return realFastInto(op, input, out, strict);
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
const rnd = prng(20261224);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

const SPECIAL = [0, -0, 1, -1, 0.5, 250, NaN, Infinity, -Infinity];
const num = (): number => (rnd() < 0.06 ? pick(SPECIAL) : rnd() * 600 - 300);
const pt = (): Pt => ({ x: num(), y: num() });

/** Deep equality of the values a reshape gives: the same keys, the same numbers (Object.is: -0 and NaN), the same strings. */
function deepSame(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => deepSame(v, bb[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).sort();
  const kb = Object.keys(rb).sort();
  if (ka.join() !== kb.join()) return false;
  return ka.every((k) => deepSame(ra[k], rb[k]));
}

function arrayOf(a: readonly number[] | null): string {
  return a === null ? "null" : a.map((v) => Object.is(v, -0) ? "-0" : String(v)).join(",");
}

/** A shape of a kind the reshape reads, made from the seeded parts. */
function shapeCase(): Shape {
  const kind = int(0, 9);
  if (kind === 0) {
    // an axis-aligned rectangle, sometimes jittered, sometimes flipped
    const x0 = num();
    const y0 = num();
    const w = rnd() * 200 - 100;
    const h = rnd() * 200 - 100;
    const j = rnd() < 0.3 ? 1e-12 * (rnd() * 2 - 1) : 0;
    const pts = [
      { x: x0, y: y0 },
      { x: x0 + w + j, y: y0 },
      { x: x0 + w, y: y0 + h },
      { x: x0 + j, y: y0 + h },
    ];
    return { kind: "rect", points: rnd() < 0.5 ? pts : pts.reverse() } as unknown as Shape;
  }
  if (kind === 1) {
    // a rotated or odd quadrilateral, or three or five corners
    const n = pick([3, 4, 4, 5]);
    return { kind: "rect", points: Array.from({ length: n }, pt) } as unknown as Shape;
  }
  if (kind === 2 || kind === 3) {
    // an ellipse or a circle: equal radii half the time, sometimes NaN, zero or negative
    const rx = rnd() < 0.1 ? pick([0, -1, NaN]) : rnd() * 200;
    const ry = rnd() < 0.5 ? rx : rnd() < 0.1 ? pick([0, -1, NaN]) : rnd() * 200;
    const shape: Record<string, unknown> = { kind: "arc", center: pt(), rx, ry };
    if (rnd() < 0.5) {
      shape.startAngle = rnd() * 360;
      shape.sweepAngle = pick([360, 90, 270, rnd() * 360]);
    }
    return shape as unknown as Shape;
  }
  if (kind === 4) {
    // a polygon or a polyline (the vertex splice stays in TypeScript)
    const n = int(0, 6);
    const points = Array.from({ length: n }, pt);
    if (rnd() < 0.5) return { kind: "polygon", points, closed: true } as unknown as Shape;
    return { kind: "polyline", points, closed: rnd() < 0.5, vertices: points.map(() => "corner"), radii: points.map(() => 0) } as unknown as Shape;
  }
  if (kind === 5) return { kind: "line", points: [pt(), pt()] } as unknown as Shape;
  if (kind === 6) return { kind: "text", points: [pt()] } as unknown as Shape;
  // a rectangle drawn from two corners (axis-aligned), the common case
  const a = pt();
  const b = pt();
  return { kind: "rect", points: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }] } as unknown as Shape;
}

function indexCase(_shape: Shape): number {
  if (rnd() < 0.85) return int(0, 3);
  return pick([-1, -2, 4, 5, 0.5, NaN, Infinity, 2.0]);
}

function toCase(shape: Shape): Pt {
  // sometimes a drag to a corner's own x or y, the equal-coordinate branches
  const corners = (shape.points ?? []) as Pt[];
  if (corners.length > 0 && rnd() < 0.3) {
    const c = pick(corners);
    return rnd() < 0.5 ? { x: c.x, y: num() } : { x: num(), y: c.y };
  }
  return pt();
}

let cases = 0;
let answered = 0;
for (let i = 0; i < 6000; i++) {
  const shape = shapeCase();
  const index = indexCase(shape);
  const to = toCase(shape);
  const routed = reshape(shape, index, to);
  const frozen = main.reshape(shape, index, to);
  check(deepSame(routed, frozen), `case ${i}: reshape differs from main (kind ${shape.kind}, grip ${index}, to ${to.x},${to.y})`);
  cases++;
  if (routed !== null) answered++;

  // the maths on their own: the module and the TypeScript give the same numbers
  if (shape.kind === "rect" && (shape.points?.length ?? 0) === 4) {
    const box = reshapeRectBox(shape.points, index, to);
    check(arrayOf(box) === arrayOf(reshapeRectBoxTs(shape.points, index, to)), `case ${i}: rectangle maths differ from TypeScript`);
  }
  if (shape.kind === "arc" && shape.center && (shape as { rx?: number }).rx !== undefined) {
    const s = shape as unknown as { center: Pt; rx: number; ry?: number };
    const rx = s.rx;
    const ry = s.ry ?? rx;
    const m = reshapeArcMath(index, to, s.center, rx, ry);
    check(arrayOf(m) === arrayOf(reshapeArcMathTs(index, to, s.center, rx, ry)), `case ${i}: arc maths differ from TypeScript`);
  }
}
check(rectCalls > 0 && arcCalls > 0, `the module answered the rectangle and arc maths (${rectCalls} rectangle, ${arcCalls} arc calls)`);
console.log(`reshape: ${cases} cases (${answered} reshaped), module maths ${rectCalls} rectangle and ${arcCalls} arc calls`);

// ---- timing --------------------------------------------------------------------------------------

const rect = { kind: "rect", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }] } as unknown as Shape;
const arc = { kind: "arc", center: { x: 10, y: 10 }, rx: 40, ry: 20, startAngle: 0, sweepAngle: 360 } as unknown as Shape;
function time(fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) fn();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best * 1e6;
}
const tsRect = time(() => reshapeRectBoxTs(rect.points, 2, { x: 60, y: 70 }), 20000);
const wasmRect = time(() => reshapeRectBox(rect.points, 2, { x: 60, y: 70 }), 20000);
const tsReshape = time(() => reshape(rect, 2, { x: 60, y: 70 }), 20000);
const wasmArc = time(() => reshape(arc, 1, { x: 80, y: 10 }), 20000);
console.log(`rectangle maths: TypeScript ${tsRect.toFixed(0)} ns, module ${wasmRect.toFixed(0)} ns (best of 3, warm)`);
console.log(`reshape a rectangle: ${tsReshape.toFixed(0)} ns; an ellipse: ${wasmArc.toFixed(0)} ns (best of 3, warm, with the module)`);

console.log(failures === 0 ? "reshape checks: all passed" : `reshape checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
