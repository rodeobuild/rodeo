// The snap grid's pure build: the snap points and edges of each drawn shape (from flat shape data), the
// cell layout of a uniform grid over boxes, and the BoxGrid that holds them. No editor, DOM or store imports:
// snap.ts walks the drawn objects, flattens each shape with flatShape, and keeps the layers' caches. The
// layout is computed by gridLayout, which geom.wasm's module 60 mirrors (../rust/src/snapgrid.rs).

import { polylineArcs, type CircleArc, type Pt, type Shape } from "@rodeo.build/vwx";
import { degToRad } from "./geom.ts";
import { arcRadii, isClosedShape, isFullArc } from "./appShapes.ts";
import type { ArcSpan } from "./snapCore.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** geom.wasm's module 60: snapsOf (op 6000) and gridLayout (op 6001). */
const SNAPS_OP = 6000;
const GRID_OP = 6001;

/** Queries covering more cells than this scan every item. */
export const MAX_QUERY_CELLS = 4096;
/** Items spanning more cells than this are kept apart and checked by every query. */
export const MAX_CELLS_PER_ITEM = 64;

/** Axis-aligned box, plus the query stamp that lets one query report each item once. */
export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  seen: number;
  /** where it is in its grid's list of every item */
  slot: number;
}

/**
 * A vertex, edge midpoint or centre that can be snapped to. Its box is the point itself, read from
 * x and y: a big drawing has a couple of these for every vertex, so they hold no number twice.
 */
export class PointCand implements Box {
  seen = 0;
  slot = 0;

  constructor(
    readonly x: number,
    readonly y: number,
    readonly kind: "end" | "mid" | "center" | "quadrant",
    /** id of the drawable object, so a moving selection can exclude its own points */
    readonly owner: string,
  ) {}

  get x0(): number {
    return this.x;
  }
  get y0(): number {
    return this.y;
  }
  get x1(): number {
    return this.x;
  }
  get y1(): number {
    return this.y;
  }
}

/** A straight piece of geometry. */
export interface Seg {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly owner: string;
}

/** Grid entry: a straight segment (arc null) or an arc. */
export interface Edge extends Box, Seg {
  readonly arc: ArcSpan | null;
}

/** A straight Edge: its box is read from its ends, not held beside them (see PointCand). */
export class StraightEdge implements Edge {
  seen = 0;
  slot = 0;

  constructor(
    readonly ax: number,
    readonly ay: number,
    readonly bx: number,
    readonly by: number,
    readonly owner: string,
  ) {}

  get arc(): null {
    return null;
  }
  get x0(): number {
    return Math.min(this.ax, this.bx);
  }
  get y0(): number {
    return Math.min(this.ay, this.by);
  }
  get x1(): number {
    return Math.max(this.ax, this.bx);
  }
  get y1(): number {
    return Math.max(this.ay, this.by);
  }
}

/** An arc's edge: its box is the square round its centre (the arc's larger radius). Its ends are unused (zero). */
export class ArcEdge implements Edge {
  seen = 0;
  slot = 0;
  readonly ax = 0;
  readonly ay = 0;
  readonly bx = 0;
  readonly by = 0;

  constructor(
    readonly x0: number,
    readonly y0: number,
    readonly x1: number,
    readonly y1: number,
    readonly owner: string,
    readonly arc: ArcSpan,
  ) {}
}

/** Kinds of flat shape: none (text, images, arcs without a centre or radius), a polyline or rect, or an arc. */
export const FLAT_NONE = 0;
export const FLAT_POLY = 1;
export const FLAT_ARC = 2;

/**
 * A drawn shape, flattened for the snap grid: poly keeps its points as x0, y0, x1, y1, ...; arc keeps its
 * centre, radii, start and sweep in degrees (the same values the arc's snaps read) and whether it is a full circle.
 */
export interface FlatShape {
  readonly owner: string;
  readonly kind: number;
  readonly xy: readonly number[];
  /** poly: the points close (the last joins the first) */
  readonly closed: boolean;
  /** poly: a rectangle, whose four points give a centre */
  readonly rect: boolean;
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly startDeg: number;
  readonly sweepDeg: number;
  readonly full: boolean;
  /** poly: the centre and quadrant points of its arc segments, as x, y, kind triples (kind 2 centre, 3 quadrant; they are snap points, not vertices) */
  readonly extra: readonly number[];
}

const NO_XY: readonly number[] = [];

function flatNone(owner: string): FlatShape {
  return { owner, kind: FLAT_NONE, xy: NO_XY, closed: false, rect: false, cx: 0, cy: 0, rx: 0, ry: 0, startDeg: 0, sweepDeg: 0, full: false, extra: NO_XY };
}

/** Kind codes of the snap points, as the module numbers them (KIND_NAMES). */
const CENTRE_CODE = 2;
const QUADRANT_CODE = 3;

/**
 * The snap points of a polyline's arc segments: each arc's centre, and the quadrant points (0, 90, 180, 270 degrees)
 * that lie on its sweep, as x, y, kind triples.
 */
export function arcSnapXy(arcs: readonly CircleArc[]): number[] {
  const out: number[] = [];
  for (const a of arcs) {
    if (!(a.r > 0) || !Number.isFinite(a.r)) continue;
    out.push(a.centre.x, a.centre.y, CENTRE_CODE);
    for (const q of quadrantsOf(a.centre.x, a.centre.y, a.r, a.r, a.a0, a.sweep)) out.push(q.x, q.y, QUADRANT_CODE);
  }
  return out;
}

/**
 * The quadrant points (0, 90, 180, 270 degrees, parametric on an ellipse with radii rx, ry) of an arc that lie on its
 * sweep: start in radians, sweep in radians (a sweep of a full turn takes all four).
 */
function quadrantsOf(cx: number, cy: number, rx: number, ry: number, start: number, sweep: number): Pt[] {
  const turn = 2 * Math.PI;
  const mod = (v: number): number => ((v % turn) + turn) % turn;
  const span = Math.abs(sweep);
  const out: Pt[] = [];
  for (let k = 0; k < 4; k++) {
    const t = (k * Math.PI) / 2;
    const rel = sweep >= 0 ? mod(t - start) : mod(start - t);
    if (span < turn - 1e-9 && rel > span + 1e-9) continue;
    out.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) });
  }
  return out;
}

/**
 * The flat form of a drawn shape. No shape (or one the snaps leave out), text and image shapes, and arcs with no
 * centre or radius are FLAT_NONE.
 */
export function flatShape(shape: Shape | null | undefined, owner: string): FlatShape {
  if (!shape || shape.kind === "text" || shape.kind === "image") return flatNone(owner);
  if (shape.kind === "arc") {
    const c = shape.center;
    const r = arcRadii(shape);
    if (!c || !r) return flatNone(owner);
    return {
      owner,
      kind: FLAT_ARC,
      extra: NO_XY,
      xy: NO_XY,
      closed: false,
      rect: false,
      cx: c.x,
      cy: c.y,
      rx: r.rx,
      ry: r.ry,
      startDeg: shape.startAngle ?? 0,
      sweepDeg: shape.sweepAngle ?? 360,
      full: isFullArc(shape),
    };
  }
  const xy: number[] = [];
  for (const p of shape.points) xy.push(p.x, p.y);
  // a polyline's arc vertices are arcs too: their centres and quadrants are snap points
  const arcs = shape.kind === "polyline" && shape.vertices?.some((v) => v.kind === "arc" || v.kind === "through") ? polylineArcs(shape.vertices, isClosedShape(shape)) : [];
  const extra = arcs.length ? arcSnapXy(arcs) : NO_XY;
  return { owner, kind: FLAT_POLY, xy, closed: isClosedShape(shape), rect: shape.kind === "rect", cx: 0, cy: 0, rx: 0, ry: 0, startDeg: 0, sweepDeg: 0, full: false, extra };
}

/** Where each flat shape's snaps start: points[pointAt[i]] up to points[pointAt[i + 1]], and likewise for edges. */
export interface SnapsOf {
  readonly points: PointCand[];
  readonly edges: Edge[];
  readonly pointAt: Int32Array;
  readonly edgeAt: Int32Array;
}

/** The snap points and edges of each flat shape, in order (pointAt[0] = 0), through geom.wasm's snapsOf when in use. */
export function snapsOfFlat(flats: readonly FlatShape[]): SnapsOf {
  const out = wasm.call(SNAPS_OP, packFlats(flats));
  if (out === NO_WASM) return snapsOfFlatTs(flats);
  const [px, po, pat, ends, flag, spans, boxes, eo, eat] = out as Float64Array[];
  const points: PointCand[] = [];
  for (let p = 0; p < po.length; p++) {
    points.push(new PointCand(px[3 * p], px[3 * p + 1], KIND_NAMES[px[3 * p + 2]], flats[po[p]].owner));
  }
  const edges: Edge[] = [];
  let arcs = 0;
  for (let e = 0; e < eo.length; e++) {
    const owner = flats[eo[e]].owner;
    if (flag[e] === 1) {
      const a = arcs++;
      edges.push(new ArcEdge(boxes[4 * a], boxes[4 * a + 1], boxes[4 * a + 2], boxes[4 * a + 3], owner, {
        cx: spans[6 * a],
        cy: spans[6 * a + 1],
        rx: spans[6 * a + 2],
        ry: spans[6 * a + 3],
        a0: spans[6 * a + 4],
        sweep: spans[6 * a + 5],
      }));
    } else {
      edges.push(new StraightEdge(ends[4 * e], ends[4 * e + 1], ends[4 * e + 2], ends[4 * e + 3], owner));
    }
  }
  return { points, edges, pointAt: Int32Array.from(pat), edgeAt: Int32Array.from(eat) };
}

const KIND_NAMES: readonly PointCand["kind"][] = ["end", "mid", "center", "quadrant"];

/** The flat shapes as the module's inputs: kinds, point counts, flags, xy pairs and arc numbers, one entry per shape. */
export function packFlats(flats: readonly FlatShape[]): Float64Array[] {
  const n = flats.length;
  const kinds = new Float64Array(n);
  const counts = new Float64Array(n);
  const flags = new Float64Array(n);
  const arcs = new Float64Array(6 * n);
  const extraCounts = new Float64Array(n);
  let total = 0;
  let extraTotal = 0;
  for (let i = 0; i < n; i++) {
    total += flats[i].xy.length;
    extraTotal += flats[i].extra.length;
  }
  const xy = new Float64Array(total);
  const extraXy = new Float64Array(extraTotal);
  let at = 0;
  let extraAt = 0;
  for (let i = 0; i < n; i++) {
    const f = flats[i];
    const v = f.xy;
    extraCounts[i] = f.extra.length / 3;
    for (let j = 0; j < f.extra.length; j++) extraXy[extraAt++] = f.extra[j];
    kinds[i] = f.kind;
    counts[i] = v.length / 2;
    flags[i] = (f.closed ? 1 : 0) | (f.rect ? 2 : 0) | (f.full ? 4 : 0);
    const a = 6 * i;
    arcs[a] = f.cx;
    arcs[a + 1] = f.cy;
    arcs[a + 2] = f.rx;
    arcs[a + 3] = f.ry;
    arcs[a + 4] = f.startDeg;
    arcs[a + 5] = f.sweepDeg;
    for (let j = 0; j < v.length; j++) xy[at++] = v[j];
  }
  return [kinds, counts, flags, xy, arcs, extraCounts, extraXy];
}

/** snapsOfFlat's TypeScript body (the answer of geom.wasm's op 6000 is the same, element for element). */
export function snapsOfFlatTs(flats: readonly FlatShape[]): SnapsOf {
  const points: PointCand[] = [];
  const edges: Edge[] = [];
  const pointAt = new Int32Array(flats.length + 1);
  const edgeAt = new Int32Array(flats.length + 1);
  for (let i = 0; i < flats.length; i++) {
    addFlat(flats[i], points, edges);
    pointAt[i + 1] = points.length;
    edgeAt[i + 1] = edges.length;
  }
  return { points, edges, pointAt, edgeAt };
}

function addFlat(f: FlatShape, points: PointCand[], edges: Edge[]): void {
  if (f.kind === FLAT_ARC) {
    addArc(f, points, edges);
    return;
  }
  if (f.kind !== FLAT_POLY) return;
  const xy = f.xy;
  const n = xy.length / 2;
  if (n === 0) return;
  for (let i = 0; i < n; i++) addPoint(points, xy[2 * i], xy[2 * i + 1], "end", f.owner);
  if (f.rect && n === 4) addPoint(points, (xy[0] + xy[4]) / 2, (xy[1] + xy[5]) / 2, "center", f.owner);
  const count = f.closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % n;
    const ax = xy[2 * i];
    const ay = xy[2 * i + 1];
    const bx = xy[2 * j];
    const by = xy[2 * j + 1];
    if (ax === bx && ay === by) continue;
    addPoint(points, (ax + bx) / 2, (ay + by) / 2, "mid", f.owner);
    addStraight(edges, ax, ay, bx, by, f.owner);
  }
  for (let k = 0; k < f.extra.length; k += 3) addPoint(points, f.extra[k], f.extra[k + 1], KIND_NAMES[f.extra[k + 2]!]!, f.owner);
}

function addArc(f: FlatShape, points: PointCand[], edges: Edge[]): void {
  if (f.kind !== FLAT_ARC) return;
  const { cx, cy, rx, ry, owner } = f;
  addPoint(points, cx, cy, "center", owner);
  const a0 = degToRad(f.startDeg);
  const sweep = degToRad(f.sweepDeg);
  if (!f.full) {
    addPoint(points, cx + rx * Math.cos(a0), cy + ry * Math.sin(a0), "end", owner);
    const a1 = a0 + sweep;
    addPoint(points, cx + rx * Math.cos(a1), cy + ry * Math.sin(a1), "end", owner);
  }
  for (const q of quadrantsOf(cx, cy, rx, ry, a0, sweep)) addPoint(points, q.x, q.y, "quadrant", owner);
  const big = Math.max(rx, ry);
  if (!(big > 0) || !Number.isFinite(big)) return;
  edges.push(new ArcEdge(cx - big, cy - big, cx + big, cy + big, owner, { cx, cy, rx, ry, a0, sweep }));
}

function addPoint(points: PointCand[], x: number, y: number, kind: PointCand["kind"], owner: string): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  points.push(new PointCand(x, y, kind, owner));
}

function addStraight(edges: Edge[], ax: number, ay: number, bx: number, by: number, owner: string): void {
  if (![ax, ay, bx, by].every(Number.isFinite)) return;
  edges.push(new StraightEdge(ax, ay, bx, by, owner));
}

/** A cell's key: its column above its row's low 16 bits (a number keys the map many times faster than a string). */
export function keyOf(ix: number, iy: number): number {
  return (ix << 16) | (iy & 0xffff);
}

/**
 * The cell layout of n boxes packed four to an item (x0, y0, x1, y1): the box round them all, the cell size, the
 * items too large for the cells (spanning, in order), and the (key, item) pairs in the order they are put in the
 * cells (item by item, column then row). Null when there are no boxes.
 */
export interface GridLayout {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly origin: Pt;
  readonly cell: number;
  readonly spanning: ArrayLike<number>;
  readonly keys: ArrayLike<number>;
  readonly items: ArrayLike<number>;
}

/** gridLayout through geom.wasm's op 6001 when in use; the TypeScript body otherwise. Null for no boxes. */
export function gridLayout(boxes: Float64Array, n: number): GridLayout | null {
  if (n === 0) return null;
  const out = wasm.call(GRID_OP, [boxes]);
  if (out === NO_WASM) return gridLayoutTs(boxes, n);
  const [head, spanning, keys, items] = out as Float64Array[];
  return { x0: head[0], y0: head[1], x1: head[2], y1: head[3], origin: { x: head[4], y: head[5] }, cell: head[6], spanning, keys, items };
}

/** gridLayout's TypeScript body (the answer of geom.wasm's op 6001 is the same, to the bit). */
export function gridLayoutTs(boxes: Float64Array, n: number): GridLayout | null {
  if (n === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, boxes[4 * i]);
    y0 = Math.min(y0, boxes[4 * i + 1]);
    x1 = Math.max(x1, boxes[4 * i + 2]);
    y1 = Math.max(y1, boxes[4 * i + 3]);
  }
  const span = Math.max(x1 - x0, y1 - y0, 1e-9);
  const origin = { x: x0, y: y0 };
  const cell = span / Math.max(8, Math.sqrt(n));
  const spanning: number[] = [];
  const keys: number[] = [];
  const items: number[] = [];
  for (let i = 0; i < n; i++) {
    const c0 = Math.floor((boxes[4 * i] - origin.x) / cell);
    const c1 = Math.floor((boxes[4 * i + 2] - origin.x) / cell);
    const r0 = Math.floor((boxes[4 * i + 1] - origin.y) / cell);
    const r1 = Math.floor((boxes[4 * i + 3] - origin.y) / cell);
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > MAX_CELLS_PER_ITEM) {
      spanning.push(i);
      continue;
    }
    for (let ix = c0; ix <= c1; ix++) {
      for (let iy = r0; iy <= r1; iy++) {
        keys.push(keyOf(ix, iy));
        items.push(i);
      }
    }
  }
  return { x0, y0, x1, y1, origin, cell, spanning, keys, items };
}

/** A BoxGrid's state as flat arrays (BoxGrid.state): cells in map order, items as their slots in `all`. */
export interface GridState<T> {
  readonly all: readonly T[];
  readonly origin: Pt;
  readonly cell: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly cellKeys: number[];
  readonly cellLens: number[];
  readonly cellItems: number[];
  readonly spanning: number[];
}

/**
 * Uniform grid over boxes. A box is listed in every cell it touches, unless it spans too many.
 * Boxes can be added and removed; the cells stay as they were laid out for the boxes it was built with.
 */
export class BoxGrid<T extends Box> {
  private cells = new Map<number, T[]>();
  /** boxes too large for the cells; every query checks them */
  private spanning: T[] = [];
  private all: T[] = [];
  private origin: Pt = { x: 0, y: 0 };
  private cell = 1;
  /** a box around every item (and some it no longer has) */
  private x0 = Infinity;
  private y0 = Infinity;
  private x1 = -Infinity;
  private y1 = -Infinity;
  private stamp = 0;
  /** boxes added and removed since it was laid out */
  private churn = 0;

  /** Lays the grid out for `items`, which it keeps (and reorders). */
  build(items: T[]): void {
    this.all = items;
    this.cells = new Map();
    this.spanning = [];
    this.churn = 0;
    this.x0 = this.y0 = Infinity;
    this.x1 = this.y1 = -Infinity;
    for (let i = 0; i < items.length; i++) items[i].slot = i;
    if (items.length === 0) return;
    const boxes = new Float64Array(4 * items.length);
    items.forEach((it, i) => {
      boxes[4 * i] = it.x0;
      boxes[4 * i + 1] = it.y0;
      boxes[4 * i + 2] = it.x1;
      boxes[4 * i + 3] = it.y1;
    });
    const layout = gridLayout(boxes, items.length)!;
    this.x0 = layout.x0;
    this.y0 = layout.y0;
    this.x1 = layout.x1;
    this.y1 = layout.y1;
    this.origin = layout.origin;
    this.cell = layout.cell;
    for (let s = 0; s < layout.spanning.length; s++) this.spanning.push(items[layout.spanning[s]]);
    for (let k = 0; k < layout.keys.length; k++) {
      const it = items[layout.items[k]];
      const list = this.cells.get(layout.keys[k]);
      if (list) list.push(it);
      else this.cells.set(layout.keys[k], [it]);
    }
  }

  /** Swaps `gone` for `added`; once as many have come and gone as half what it holds, it is laid out again. */
  update(gone: readonly T[], added: readonly T[]): void {
    this.churn += gone.length + added.length;
    if (this.churn > this.all.length / 2) {
      const dropped = new Set(gone);
      const kept = gone.length ? this.all.filter((it) => !dropped.has(it)) : this.all;
      this.build(kept.concat(added));
      return;
    }
    for (const it of gone) {
      if (this.all[it.slot] !== it) continue;
      const last = this.all.pop()!;
      if (last !== it) {
        this.all[it.slot] = last;
        last.slot = it.slot;
      }
      this.place(it, (list) => {
        const i = list.indexOf(it);
        if (i < 0) return;
        list[i] = list[list.length - 1];
        list.pop();
      });
    }
    for (const it of added) {
      it.slot = this.all.length;
      this.all.push(it);
      this.cover(it);
      this.insert(it);
    }
  }

  private cover(it: T): void {
    this.x0 = Math.min(this.x0, it.x0);
    this.y0 = Math.min(this.y0, it.y0);
    this.x1 = Math.max(this.x1, it.x1);
    this.y1 = Math.max(this.y1, it.y1);
  }

  /** Every item whose box overlaps the window, each once, added to `out`. */
  query(x0: number, y0: number, x1: number, y1: number, out: T[] = []): T[] {
    // nothing there; and only the part of the window over the items needs its cells looked in
    if (x1 < this.x0 || x0 > this.x1 || y1 < this.y0 || y0 > this.y1) return out;
    x0 = Math.max(x0, this.x0);
    y0 = Math.max(y0, this.y0);
    x1 = Math.min(x1, this.x1);
    y1 = Math.min(y1, this.y1);
    const stamp = ++this.stamp;
    const visit = (list: readonly T[]): void => {
      for (const it of list) {
        if (it.seen === stamp) continue;
        it.seen = stamp;
        if (it.x1 >= x0 && it.x0 <= x1 && it.y1 >= y0 && it.y0 <= y1) out.push(it);
      }
    };
    const c0 = this.col(x0);
    const c1 = this.col(x1);
    const r0 = this.row(y0);
    const r1 = this.row(y1);
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > MAX_QUERY_CELLS) {
      visit(this.all);
      return out;
    }
    for (let ix = c0; ix <= c1; ix++) {
      for (let iy = r0; iy <= r1; iy++) {
        const list = this.cells.get(keyOf(ix, iy));
        if (list) visit(list);
      }
    }
    visit(this.spanning);
    return out;
  }

  /**
   * The grid as flat arrays, for the copy geom.wasm keeps (snapHeld.ts): the items in `all` order, each cell's items
   * by slot in the cell's own order (cellKeys, cellLens and cellItems in step), the spanning items by slot, and the box
   * and cell size the grid has.
   */
  state(): GridState<T> {
    const cellKeys: number[] = [];
    const cellLens: number[] = [];
    const cellItems: number[] = [];
    for (const [key, list] of this.cells) {
      cellKeys.push(key);
      cellLens.push(list.length);
      for (const it of list) cellItems.push(it.slot);
    }
    return {
      all: this.all,
      origin: this.origin,
      cell: this.cell,
      x0: this.x0,
      y0: this.y0,
      x1: this.x1,
      y1: this.y1,
      cellKeys,
      cellLens,
      cellItems,
      spanning: this.spanning.map((it) => it.slot),
    };
  }

  private col(x: number): number {
    return Math.floor((x - this.origin.x) / this.cell);
  }

  private row(y: number): number {
    return Math.floor((y - this.origin.y) / this.cell);
  }

  private insert(it: T): void {
    const c0 = this.col(it.x0);
    const c1 = this.col(it.x1);
    const r0 = this.row(it.y0);
    const r1 = this.row(it.y1);
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > MAX_CELLS_PER_ITEM) {
      this.spanning.push(it);
      return;
    }
    for (let ix = c0; ix <= c1; ix++) {
      for (let iy = r0; iy <= r1; iy++) {
        const key = keyOf(ix, iy);
        const list = this.cells.get(key);
        if (list) list.push(it);
        else this.cells.set(key, [it]);
      }
    }
  }

  /** Calls `f` with each list `it` was put in. */
  private place(it: T, f: (list: T[]) => void): void {
    const c0 = this.col(it.x0);
    const c1 = this.col(it.x1);
    const r0 = this.row(it.y0);
    const r1 = this.row(it.y1);
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > MAX_CELLS_PER_ITEM) {
      f(this.spanning);
      return;
    }
    for (let ix = c0; ix <= c1; ix++) {
      for (let iy = r0; iy <= r1; iy++) {
        const list = this.cells.get(keyOf(ix, iy));
        if (list) f(list);
      }
    }
  }
}
