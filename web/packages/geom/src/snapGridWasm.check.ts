// Checks geom.wasm's snap grid build (../rust/src/snapgrid.rs, module 60: snapsOf op 6000, gridLayout op 6001) against
// snapGrid.ts's TypeScript bodies, and those against the snap grid's original addShape (the reference below, copied
// from snap.ts before the move). Seeded made-up layers: lines, polylines, polygons, rects, loci, arcs (full, partial,
// reversed, zero sweep, huge radius, a missing centre or radius), text and image (skipped), objects with no shape,
// empty layers, coincident and zero-length segments, non-finite points, and layers of 10k+ objects. Every module
// answer is taken with wasm.strict (no fallback). Then whole snap answers (the grid and the query, as snap.ts's
// objectSnap makes them) are computed for seeded cursors with the module in use, and again in a child process
// without it (SNAPGRID_TS_ONLY=1); the answers must match exactly. Then times a 10k-object layer's build and a query
// in both (not gated). Run from web/:
//   npx tsx packages/geom/src/snapGridWasm.check.ts </dev/null

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Pt, Shape } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { degToRad } from "./geom.ts";
import { arcRadii, isClosedShape, isFullArc } from "./appShapes.ts";
import { edgeSnap, hitAt, packEdgeHead, packEdges, prefer, snapHitOf, type SnapHit } from "./snapCore.ts";
import {
  BoxGrid,
  flatShape,
  gridLayout,
  gridLayoutTs,
  packFlats,
  snapsOfFlat,
  snapsOfFlatTs,
  type Edge,
  type FlatShape,
  type PointCand,
} from "./snapGrid.ts";

const TS_ONLY = process.env.SNAPGRID_TS_ONLY === "1";
const SELF = fileURLToPath(import.meta.url);

let failures = 0;
let checks = 0;
function check(ok: boolean, msg: string): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL ${msg}`);
  }
}

if (!TS_ONLY) {
  const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
  await wasm.use(bytes);
  check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);
}

/** A seeded generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Coordinates quantised to 0.1 so that points coincide across objects; rarely non-finite. */
function coord(r: () => number): number {
  const u = r();
  if (u < 0.002) return NaN;
  if (u < 0.003) return Infinity;
  return Math.round(r() * 4000 - 2000) / 10;
}

function pt(r: () => number): Pt {
  return { x: coord(r), y: coord(r) };
}

/** A made-up drawn shape of any kind the snaps read, or undefined for an object with no shape. */
function makeShape(r: () => number): Shape | undefined {
  const u = r();
  if (u < 0.02) return undefined;
  if (u < 0.08) return { kind: "text", points: [], closed: false, bbox: null, text: "t" } as Shape;
  if (u < 0.11) return { kind: "image", points: [pt(r)], closed: false, bbox: null } as Shape;
  if (u < 0.31) {
    // arcs, with the odd missing centre or radius and odd sweeps
    const sweeps: (number | undefined)[] = [360, 90, 180, -90, 0, 450, 720, undefined, 270.5];
    const center = r() < 0.02 ? undefined : pt(r);
    const rx = r() < 0.03 ? undefined : r() < 0.02 ? 0 : r() < 0.01 ? 1e12 : Math.round(r() * 3000) / 10;
    const ry = r() < 0.3 ? undefined : r() < 0.02 ? -5 : Math.round(r() * 3000) / 10;
    return {
      kind: "arc",
      points: [],
      closed: false,
      bbox: null,
      center,
      rx,
      ry,
      startAngle: r() < 0.2 ? undefined : Math.round(r() * 1440) - 720,
      sweepAngle: sweeps[Math.floor(r() * sweeps.length)],
    } as Shape;
  }
  const kindRoll = r();
  const kind = kindRoll < 0.4 ? "line" : kindRoll < 0.6 ? "polyline" : kindRoll < 0.75 ? "polygon" : kindRoll < 0.9 ? "rect" : "locus";
  const n = kind === "line" ? 2 : kind === "rect" ? 4 : 2 + Math.floor(r() * 7);
  const points: Pt[] = [];
  const x0 = coord(r);
  const y0 = coord(r);
  for (let i = 0; i < n; i++) {
    if (kind === "rect") {
      // axis-aligned about the first corner, or a rotated one
      const w = Math.round(r() * 300) / 10;
      const h = Math.round(r() * 300) / 10;
      const corners: [number, number][] = [[0, 0], [w, 0], [w, h], [0, h]];
      points.push({ x: x0 + corners[i][0], y: y0 + corners[i][1] });
    } else if (r() < 0.1 && i > 0) {
      points.push({ ...points[i - 1] });
    } else {
      points.push(pt(r));
    }
  }
  return { kind, points, closed: kind === "polygon" || (kind === "polyline" && r() < 0.5), bbox: null } as Shape;
}

/** The snap grid's original addShape, addArc, addPoint and addStraight (snap.ts before the move; plain arcs take their quadrants since), over Shape objects. */
interface RefPoint {
  x: number;
  y: number;
  kind: string;
  owner: string;
}
interface RefEdge {
  arc: { cx: number; cy: number; rx: number; ry: number; a0: number; sweep: number } | null;
  ends: number[] | null;
  box: number[];
  owner: string;
}
interface Ref {
  points: RefPoint[];
  edges: RefEdge[];
  pointAt: number[];
  edgeAt: number[];
}

function refPoint(points: RefPoint[], p: Pt, kind: string, owner: string): void {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
  points.push({ x: p.x, y: p.y, kind, owner });
}

function refStraight(edges: RefEdge[], a: Pt, b: Pt, owner: string): void {
  if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return;
  edges.push({ arc: null, ends: [a.x, a.y, b.x, b.y], box: [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)], owner });
}

function refAdd(shape: Shape, owner: string, points: RefPoint[], edges: RefEdge[]): void {
  if (shape.kind === "text" || shape.kind === "image") return;
  if (shape.kind === "arc") {
    const c = shape.center;
    const r = arcRadii(shape);
    if (!c || !r) return;
    refPoint(points, c, "center", owner);
    const a0 = degToRad(shape.startAngle ?? 0);
    const sweep = degToRad(shape.sweepAngle ?? 360);
    if (!isFullArc(shape)) {
      refPoint(points, { x: c.x + r.rx * Math.cos(a0), y: c.y + r.ry * Math.sin(a0) }, "end", owner);
      const a1 = a0 + sweep;
      refPoint(points, { x: c.x + r.rx * Math.cos(a1), y: c.y + r.ry * Math.sin(a1) }, "end", owner);
    }
    // the quadrant points on the sweep (0, 90, 180, 270 degrees), after the ends
    const turn = 2 * Math.PI;
    const mod = (v: number): number => ((v % turn) + turn) % turn;
    for (let k = 0; k < 4; k++) {
      const t = (k * Math.PI) / 2;
      const rel = sweep >= 0 ? mod(t - a0) : mod(a0 - t);
      if (Math.abs(sweep) < turn - 1e-9 && rel > Math.abs(sweep) + 1e-9) continue;
      refPoint(points, { x: c.x + r.rx * Math.cos(t), y: c.y + r.ry * Math.sin(t) }, "quadrant", owner);
    }
    const big = Math.max(r.rx, r.ry);
    if (!(big > 0) || !Number.isFinite(big)) return;
    edges.push({
      arc: { cx: c.x, cy: c.y, rx: r.rx, ry: r.ry, a0, sweep },
      ends: null,
      box: [c.x - big, c.y - big, c.x + big, c.y + big],
      owner,
    });
    return;
  }
  const pts = shape.points;
  const n = pts.length;
  if (n === 0) return;
  for (const p of pts) refPoint(points, p, "end", owner);
  if (shape.kind === "rect" && n === 4) refPoint(points, { x: (pts[0].x + pts[2].x) / 2, y: (pts[0].y + pts[2].y) / 2 }, "center", owner);
  const count = isClosedShape(shape) ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (!a || !b || (a.x === b.x && a.y === b.y)) continue;
    refPoint(points, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, "mid", owner);
    refStraight(edges, a, b, owner);
  }
}

function refSnaps(shapes: (Shape | undefined)[], owners: string[]): Ref {
  const points: RefPoint[] = [];
  const edges: RefEdge[] = [];
  const pointAt = [0];
  const edgeAt = [0];
  shapes.forEach((shape, i) => {
    if (shape) refAdd(shape, owners[i], points, edges);
    pointAt.push(points.length);
    edgeAt.push(edges.length);
  });
  return { points, edges, pointAt, edgeAt };
}

/** The TypeScript snaps in the same form as the reference. */
function normTs(s: { points: PointCand[]; edges: Edge[]; pointAt: ArrayLike<number>; edgeAt: ArrayLike<number> }): Ref {
  return {
    points: s.points.map((p) => ({ x: p.x, y: p.y, kind: p.kind, owner: p.owner })),
    edges: s.edges.map((e) =>
      e.arc
        ? { arc: { cx: e.arc.cx, cy: e.arc.cy, rx: e.arc.rx, ry: e.arc.ry, a0: e.arc.a0, sweep: e.arc.sweep }, ends: null, box: [e.x0, e.y0, e.x1, e.y1], owner: e.owner }
        : { arc: null, ends: [e.ax, e.ay, e.bx, e.by], box: [e.x0, e.y0, e.x1, e.y1], owner: e.owner },
    ),
    pointAt: Array.from(s.pointAt),
    edgeAt: Array.from(s.edgeAt),
  };
}

/** A stable text form of a value: numbers keep their sign of zero and non-finite values are named. */
function text(v: unknown): string {
  return JSON.stringify(v, (_k, x) => {
    if (typeof x === "number") return Object.is(x, -0) ? "-0" : Number.isFinite(x) ? x : String(x);
    return x;
  });
}

/** Cell layouts from the module (strict) and the TypeScript body must match element for element. */
function sameLayout(a: { spanning: ArrayLike<number>; keys: ArrayLike<number>; items: ArrayLike<number>; x0: number; y0: number; x1: number; y1: number; cell: number; origin: Pt }, b: typeof a): boolean {
  const same = (x: ArrayLike<number>, y: ArrayLike<number>): boolean => x.length === y.length && Array.from(x).every((v, i) => Object.is(v, y[i]));
  return (
    Object.is(a.x0, b.x0) && Object.is(a.y0, b.y0) && Object.is(a.x1, b.x1) && Object.is(a.y1, b.y1) &&
    Object.is(a.origin.x, b.origin.x) && Object.is(a.origin.y, b.origin.y) && Object.is(a.cell, b.cell) &&
    same(a.spanning, b.spanning) && same(a.keys, b.keys) && same(a.items, b.items)
  );
}

/** Made-up owners and shapes for one seeded layer. */
function layerOf(seed: number, big: boolean): { shapes: (Shape | undefined)[]; owners: string[] } {
  const r = rng(seed);
  const n = big ? 10000 + Math.floor(r() * 500) : Math.floor(r() * 40);
  const shapes: (Shape | undefined)[] = [];
  const owners: string[] = [];
  for (let i = 0; i < n; i++) {
    shapes.push(makeShape(r));
    owners.push(`s${seed}-${i}`);
  }
  return { shapes, owners };
}

// ---- 1. the module answers and the TypeScript bodies, layer by layer
const LAYERS = 1200;
let objectsSeen = 0;
let pointsSeen = 0;
let edgesSeen = 0;
let layoutsSeen = 0;
for (let seed = 1; seed <= LAYERS; seed++) {
  const big = seed % 100 === 0;
  const { shapes, owners } = layerOf(seed, big);
  objectsSeen += shapes.length;
  const flats: FlatShape[] = shapes.map((s, i) => flatShape(s, owners[i]));
  const ref = refSnaps(shapes, owners);
  const ts = snapsOfFlatTs(flats);
  const refText = text(ref);
  check(text(normTs(ts)) === refText, `layer ${seed}: snapsOfFlatTs matches the original addShape`);
  pointsSeen += ts.points.length;
  edgesSeen += ts.edges.length;
  if (!TS_ONLY) {
    const mod = wasm.strict(6000, packFlats(flats)) as unknown[];
    check(Array.isArray(mod) && mod.length === 9, `layer ${seed}: the module answers snapsOf`);
    const routed = snapsOfFlat(flats);
    check(text(normTs(routed)) === refText, `layer ${seed}: snapsOfFlat (module) matches the original addShape`);
  }
  // the grid layout over the layer's boxes
  const n = ts.points.length + ts.edges.length;
  if (n === 0) continue;
  const boxes = new Float64Array(4 * n);
  let at = 0;
  for (const p of ts.points) boxes.set([p.x, p.y, p.x, p.y], 4 * at++);
  for (const e of ts.edges) boxes.set([e.x0, e.y0, e.x1, e.y1], 4 * at++);
  const tsLayout = gridLayoutTs(boxes, n)!;
  layoutsSeen++;
  if (!TS_ONLY) {
    const modOut = wasm.strict(6001, [boxes]) as Float64Array[];
    const head = modOut[0];
    const mod = {
      x0: head[0], y0: head[1], x1: head[2], y1: head[3], origin: { x: head[4], y: head[5] }, cell: head[6],
      spanning: modOut[1], keys: modOut[2], items: modOut[3],
    };
    check(sameLayout(mod, tsLayout), `layer ${seed}: gridLayout (module) matches gridLayoutTs`);
    check(sameLayout(gridLayout(boxes, n)!, tsLayout), `layer ${seed}: routed gridLayout matches gridLayoutTs`);
  }
}
check(objectsSeen >= 30000, `made-up objects across the layers: ${objectsSeen}`);

// ---- 2. whole snap answers: the grid built from each layer, and seeded cursors queried as objectSnap does
const answers: string[] = [];
function buildGrids(ts: { points: PointCand[]; edges: Edge[] }): { points: BoxGrid<PointCand>; edges: BoxGrid<Edge> } {
  const points = new BoxGrid<PointCand>();
  const edges = new BoxGrid<Edge>();
  points.build(ts.points.slice());
  edges.build(ts.edges.slice());
  return { points, edges };
}
function objectSnap(
  grids: { points: BoxGrid<PointCand>; edges: BoxGrid<Edge> },
  p: Pt,
  r: number,
  scale: number,
  exclude: string | null,
  from: Pt | null,
): SnapHit | null {
  let best: SnapHit | null = null;
  for (const c of grids.points.query(p.x - r, p.y - r, p.x + r, p.y + r)) {
    if (c.owner === exclude) continue;
    best = prefer(best, hitAt(p, c.x, c.y, c.kind, r));
  }
  const tangent = from !== null;
  const edges = grids.edges.query(p.x - r, p.y - r, p.x + r, p.y + r);
  const geo = packEdges(edges, (e) => e.owner === exclude);
  const head = packEdgeHead(p, r, scale, tangent ? from : null, true, true, best === null);
  const out = edgeSnap(head, geo);
  best = prefer(best, snapHitOf(out, 0));
  best = prefer(best, snapHitOf(out, 1));
  best = prefer(best, snapHitOf(out, 2));
  return best;
}
const WHOLE_LAYERS = 400;
for (let seed = 1; seed <= WHOLE_LAYERS; seed++) {
  const { shapes, owners } = layerOf(seed * 7 + 3, seed % 50 === 0);
  const flats = shapes.map((s, i) => flatShape(s, owners[i]));
  const ts = snapsOfFlat(flats);
  const grids = buildGrids(ts);
  const r0 = rng(seed * 13 + 1);
  for (let q = 0; q < 25; q++) {
    const near = ts.points.length > 0 && r0() < 0.6;
    const base = near ? ts.points[Math.floor(r0() * ts.points.length)] : null;
    const p: Pt = base
      ? { x: base.x + (r0() - 0.5) * 2, y: base.y + (r0() - 0.5) * 2 }
      : { x: r0() * 4000 - 2000, y: r0() * 4000 - 2000 };
    const radius = [0.5, 3, 20][q % 3];
    const exclude = r0() < 0.2 && owners.length ? owners[Math.floor(r0() * owners.length)] : null;
    const from = r0() < 0.3 ? { x: r0() * 400 - 200, y: r0() * 400 - 200 } : null;
    const scale = [0.5, 1, 4][q % 3];
    answers.push(text(objectSnap(grids, p, radius, scale, exclude, from)));
  }
}
const digest = createHash("sha256").update(answers.join("\n")).digest("hex");

if (TS_ONLY) {
  console.log(`DIGEST ${digest} ${answers.length}`);
} else {
  check(answers.length === WHOLE_LAYERS * 25, `whole answers: ${answers.length}`);
  const child = spawnSync("npx", ["tsx", SELF], {
    env: { ...process.env, SNAPGRID_TS_ONLY: "1" },
    encoding: "utf8",
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const line = (child.stdout ?? "").split("\n").find((l) => l.startsWith("DIGEST ")) ?? "";
  check(child.status === 0 && line === `DIGEST ${digest} ${answers.length}`, `whole snap answers, module on and off: ${line || `child exit ${child.status}`} vs ${digest} ${answers.length}`);
  const hits = answers.filter((a) => a !== "null").length;
  check(hits > 100, `whole snap answers with a hit: ${hits}`);
}

// ---- 3. timings: a 10k-object layer's build, and a query
function best(fn: () => unknown, reps = 5): number {
  fn();
  let m = Infinity;
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    fn();
    m = Math.min(m, performance.now() - t0);
  }
  return m;
}
const big = layerOf(999, true);
const bigFlats = big.shapes.map((s, i) => flatShape(s, big.owners[i]));
const bigTs = snapsOfFlatTs(bigFlats);
const label = TS_ONLY ? "ts" : "module";
const tSnaps = best(() => (TS_ONLY ? snapsOfFlatTs(bigFlats) : snapsOfFlat(bigFlats)));
const bn = bigTs.points.length + bigTs.edges.length;
const bboxes = new Float64Array(4 * bn);
let k = 0;
for (const p of bigTs.points) bboxes.set([p.x, p.y, p.x, p.y], 4 * k++);
for (const e of bigTs.edges) bboxes.set([e.x0, e.y0, e.x1, e.y1], 4 * k++);
const tLayout = best(() => (TS_ONLY ? gridLayoutTs(bboxes, bn) : gridLayout(bboxes, bn)));
const tBuild = best(() => buildGrids(bigTs));
const grids = buildGrids(bigTs);
const qr = rng(5);
const probes: Pt[] = Array.from({ length: 2000 }, () => ({ x: qr() * 4000 - 2000, y: qr() * 4000 - 2000 }));
const tQuery = best(() => {
  for (const p of probes) objectSnap(grids, p, 3, 1, null, null);
}) / probes.length;
console.log(`TIME ${label} snapsOf 10k objects ${tSnaps.toFixed(2)} ms`);
console.log(`TIME ${label} gridLayout ${bn} boxes ${tLayout.toFixed(2)} ms`);
console.log(`TIME ${label} BoxGrid build (points and edges) ${tBuild.toFixed(2)} ms`);
console.log(`TIME ${label} whole query (grid query, packEdges, edgeSnap) ${(tQuery * 1000).toFixed(1)} us`);

if (failures === 0) console.log(`all checks passed (${checks} checks)`);
else {
  console.log(`${failures} of ${checks} checks failed`);
  process.exit(1);
}
