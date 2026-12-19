// Checks geom.wasm's appShapes operations (../rust/src/app_maths.rs: ops 1101 to 1104) against appShapes.ts's TypeScript
// bodies (bridgeEdgesTs, edgesOfTs, snapPointsOfTs, moveVerticesTs, deleteVerticesTs): the same values to the bit, on
// seeded made-up shapes: polygons with bridges (every edge doubled back), repeated and reversed points, -0 and
// negative coordinates, polylines open and closed, lines, text and arcs, and index sets with -0, fractions, NaN, out
// of range and duplicates. Then times the TypeScript against the module on the largest polygon bridgeEdges takes.
// Run from web/:
//   npx tsx packages/geom/src/appShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt, Shape } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts } from "./flatPoints.ts";
import {
  bridgeEdges,
  bridgeEdgesTs,
  deleteVertices,
  deleteVerticesTs,
  edgesOf,
  edgesOfTs,
  moveVertices,
  moveVerticesTs,
  snapPointsOf,
  snapPointsOfTs,
} from "./appShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Object.is on numbers, the same key order and the same shape, recursively. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((v, i) => same(v, (b as unknown[])[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A coordinate, sometimes -0, an integer, or a decimal. */
function coord(r: () => number): number {
  const k = r();
  if (k < 0.08) return -0;
  if (k < 0.3) return Math.floor(r() * 9) - 4;
  return (r() - 0.5) * 40;
}

function pointsOf(r: () => number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    // sometimes a point repeats an earlier one, so edges coincide
    if (out.length > 1 && r() < 0.15) out.push({ x: out[Math.floor(r() * out.length)]!.x, y: out[Math.floor(r() * out.length)]!.y });
    else out.push({ x: coord(r), y: coord(r) });
  }
  return out;
}

/** A polygon whose outline walks out and back along each of some edges: those are bridges. */
function bridged(r: () => number, n: number): Pt[] {
  const base = pointsOf(r, Math.max(3, n >> 1));
  const out: Pt[] = [];
  for (const p of base) out.push(p);
  for (let i = base.length - 1; i >= 0; i--) if (r() < 0.6) out.push(base[i]!);
  return out;
}

function makeShape(r: () => number, kind: "polygon" | "polyline" | "line" | "text", n: number, closed: boolean): Shape {
  if (kind === "line") return { kind: "line", points: [{ x: coord(r), y: coord(r) }, { x: coord(r), y: coord(r) }] } as unknown as Shape;
  if (kind === "text") return { kind: "text", points: [], closed: false } as unknown as Shape;
  const points = kind === "polygon" && r() < 0.5 ? bridged(r, n) : pointsOf(r, n);
  if (kind === "polyline") {
    // a stored polyline's vertices are its control points, each with its kind and radius (types.ts)
    if (r() < 0.2) return { kind: "polyline", points, closed } as unknown as Shape;
    const vertices = points.map((p) => ({ p, kind: r() < 0.2 ? "arc" : "corner", radius: 0 }));
    return { kind: "polyline", points, closed, vertices } as unknown as Shape;
  }
  return { kind: "polygon", points, closed } as unknown as Shape;
}

/** An index set: integers in range, -0, fractions, NaN, out of range, duplicates. */
function indexSet(r: () => number, n: number): Set<number> {
  const out = new Set<number>();
  const k = Math.floor(r() * (n + 3));
  for (let i = 0; i < k; i++) {
    const j = r();
    if (j < 0.1) out.add(-0);
    else if (j < 0.15) out.add(NaN);
    else if (j < 0.2) out.add(0.5 + Math.floor(r() * n));
    else if (j < 0.25) out.add(n + Math.floor(r() * 4));
    else out.add(Math.floor(r() * n));
  }
  return out;
}

const r = prng(20261219);
const cases_: { shape: Shape; idx: Set<number>; d: Pt }[] = [];
for (let c = 0; c < 400; c++) {
  const kind = (["polygon", "polyline", "polygon", "polyline", "line", "text"] as const)[c % 6]!;
  const n = 2 + Math.floor(r() * 30);
  cases_.push({ shape: makeShape(r, kind, n, r() < 0.5), idx: indexSet(r, n), d: { x: coord(r), y: coord(r) } });
}
// the bridges' size limits: a polygon of 8 and one of 20,000 points
for (let c = 0; c < 20; c++) cases_.push({ shape: { kind: "polygon", points: bridged(r, 8 + c), closed: true } as Shape, idx: new Set(), d: { x: 1, y: 2 } });

for (const { shape, idx, d } of cases_) {
  cases++;
  const polyLike = shape.kind === "polygon" || shape.kind === "polyline";
  // bridgeEdges, the module's answer against its TypeScript body
  if (shape.kind === "polygon") {
    const direct = wasm.strict(1101, [flatPts(shape.points)]);
    check(same(direct, bridgeEdgesTs(shape)), `bridgeEdges op ${shape.points.length} points`);
    check(same(bridgeEdges(shape), bridgeEdgesTs(shape)), `bridgeEdges ${shape.points.length} points`);
    if (bridgeEdgesTs(shape) !== null) nonEmpty++;
  }
  if (polyLike) {
    check(same(edgesOf(shape), edgesOfTs(shape)), `edgesOf ${shape.kind} ${shape.points.length}`);
    check(same(snapPointsOf(shape), snapPointsOfTs(shape)), `snapPointsOf ${shape.kind} ${shape.points.length}`);
    check(same(moveVertices(shape, idx, d), moveVerticesTs(shape, idx, d)), `moveVertices ${shape.kind} ${shape.points.length}`);
    check(same(deleteVertices(shape, idx), deleteVerticesTs(shape, idx)), `deleteVertices ${shape.kind} ${shape.points.length}`);
    if (edgesOfTs(shape).length) nonEmpty++;
    const moved = moveVertices(shape, idx, d);
    if (moved) nonEmpty++;
  } else {
    check(same(snapPointsOf(shape), snapPointsOfTs(shape)), `snapPointsOf ${shape.kind}`);
    check(same(moveVertices(shape, idx, d), moveVerticesTs(shape, idx, d)), `moveVertices ${shape.kind}`);
  }
}

// the module's own answers, strictly (a module that fails is not hidden by its TypeScript)
const sample = cases_[0]!.shape;
check((wasm.strict(1102, [flatPts(sample.points), true]) as Float64Array).length === 2 * sample.points.length, "module gives one midpoint per closed edge");

// timing: the largest polygon bridgeEdges takes (20,000 points, bridged), best of five warm calls each side
const big: Shape = { kind: "polygon", points: bridged(prng(7), 40_000).slice(0, 20_000), closed: true } as Shape;
const timed = (f: () => unknown): number => {
  let best = Infinity;
  for (let k = 0; k < 5; k++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
};
const tsMs = timed(() => bridgeEdgesTs(big));
const wasmMs = timed(() => bridgeEdges(big));
console.log(`timing (best of 5, warm): bridgeEdges on ${big.points.length} points: TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms`);

console.log(`appShapesWasm.check: ${cases} cases, ${nonEmpty} with a non-empty answer, ${failures} failures`);
if (failures) process.exit(1);
console.log("all checks passed");
