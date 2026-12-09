// The symbols of an Archicad symbol line type, laid along a line (lineTypes.ts keeps the type's runs as dashes).
//
// A symbol line type repeats one period along the line from its start. Its items are placed in that period's own
// frame: x runs along the line from the period's start, y across it, positive to the left of the line's direction.
// Its units are paper millimetres for a fixed type and metres of the model for one scaled with the model (its
// items and period are read in those units, and `unit` turns them into model millimetres: the plan's scale for a
// fixed type, 1000 for a scaled one). A symbol's height is its full width across the line, centred on it: a Zigzag's
// items lie between plus and minus half its height, as do the arcs of Insulation and Wolke's bumps, and Slash's
// pieces run up to the right with the line running to the right, the way the name says.
//
// Which side is positive is not in the file: it is Rodeo's choice, and the two public tests agree with it. Archicad's
// Wolke (a revision cloud, drawn as a whole circle counter-clockwise, which keeps its inside to the left) has its
// bumps across the negative side, that is outside the circle; and the Slash type's pieces rise to the right, so it
// reads "/" with its line running to the right, as its name says.
//
// Each piece is placed at its own point along the line: its middle (a straight piece's, or an arc's or circle's centre)
// goes to the point that far along the path from the period's start, turned with the segment there, so a period that
// spans a corner of a polyline bends round it with every piece on the line (a piece is not bent itself), and pieces
// along an arc follow it. Arcs and circles are placed as arcs, or as sampled points where the line's end cuts them. A
// piece past the line's end is cut there, and periods run on from one segment to the next along a run.

import type { NewShape, Pt } from "@rodeo.build/vwx/types";
import type { ArchicadLineType, ArchicadSymbolItem } from "./attributes.ts";

/** A symbol's drawn piece: a straight piece, a circle or an arc, in the symbol's own frame. */
export type SymbolPiece = Exclude<ArchicadSymbolItem, { readonly kind: "run" }>;

/** What a symbol line type draws along a line. */
export interface SymbolStyle {
  /** the period, in the type's units */
  readonly period: number;
  /** a model-scaled type: its units are metres of the model, not paper millimetres */
  readonly scaled: boolean;
  /** the pieces drawn in each period (segments, circles and arcs); the runs are dashes (lineTypes.ts) */
  readonly pieces: readonly SymbolPiece[];
  /** the type has no runs: its symbols are the whole line, so the line's own base is left out where they are drawn */
  readonly alone: boolean;
  /** symbol groups of kinds not read (kinds 1, 2, 4, 6, 8 and above) */
  readonly unread: number;
}

/** The symbols laid along one path: the shapes in model millimetres, the periods they fill, and whether the budget ran out. */
export interface SymbolLay {
  readonly shapes: NewShape[];
  readonly periods: number;
  readonly overBudget: boolean;
}

/** Arcs are sampled every this many radians where they are cut at a line's end (2 degrees). */
const SAMPLE = (2 * Math.PI) / 180;
/** A tolerance for a point on a line's end (millimetres). */
const EPS = 1e-9;

/** The symbol of a symbol line type, or null for a solid or dashed type (and a symbol type that doesn't read). */
export function symbolStyleOf(t: ArchicadLineType): SymbolStyle | null {
  if (t.kind !== "symbol" || !t.symbol) return null;
  const items = t.symbol.items;
  return {
    period: t.period,
    scaled: t.scaled,
    pieces: items.filter((i): i is SymbolPiece => i.kind !== "run"),
    alone: !items.some((i) => i.kind === "run"),
    unread: t.symbol.unread,
  };
}

/** The millimetres a symbol unit is: the plan's scale for a fixed type (paper millimetres), 1000 for a scaled one (metres). */
export function symbolUnit(style: SymbolStyle, paperScale: number): number {
  return style.scaled ? 1000 : paperScale;
}

/**
 * The symbols along `path` (model millimetres, open, or closed by its last point meeting its first): one copy of the
 * pieces per period, from the path's start. `unit` is model millimetres per symbol unit (symbolUnit). `budget` is
 * the pieces the import may still make; a period that would pass it is not made, and `overBudget` says so.
 */
export function laySymbols(path: readonly Pt[], style: SymbolStyle, unit: number, budget: { left: number }): SymbolLay {
  const empty: SymbolLay = { shapes: [], periods: 0, overBudget: false };
  if (style.pieces.length === 0 || !(style.period > 0) || !(unit > 0)) return empty;
  // the path without repeated points, and its length at each point
  const pts: Pt[] = [];
  for (const p of path) if (!pts.length || Math.hypot(p.x - pts[pts.length - 1].x, p.y - pts[pts.length - 1].y) > EPS) pts.push(p);
  if (pts.length < 2) return empty;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = cum[cum.length - 1];
  const period = style.period * unit;
  const shapes: NewShape[] = [];
  let periods = 0;
  let overBudget = false;
  // the frame at a distance along the path: the point there and its segment's direction
  const frameAt = (dist: number): Frame => {
    const d = Math.min(Math.max(dist, 0), total);
    let lo = 0;
    let hi = cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid - 1;
    }
    const a = pts[lo];
    const b = pts[lo + 1];
    const len = cum[lo + 1] - cum[lo];
    const t = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    return { origin: { x: a.x + t.x * (d - cum[lo]), y: a.y + t.y * (d - cum[lo]) }, t, unit };
  };
  // each piece's middle along the period, in symbol units, and the piece shifted so that its middle is at x 0
  const placed = style.pieces.map((piece) => {
    const mid = piece.kind === "segment" ? (piece.from.x + piece.to.x) / 2 : piece.centre.x;
    return { mid, piece: shifted(piece, -mid) };
  });
  for (let s = 0; s < total - EPS; s += period) {
    if (budget.left < style.pieces.length) {
      overBudget = true;
      break;
    }
    budget.left -= style.pieces.length;
    periods++;
    for (const { mid, piece } of placed) {
      // a piece whose middle falls past the line's end is placed from the end, moved on by the rest
      const at = s + mid * unit;
      const d = Math.min(at, total);
      const on = shifted(piece, (at - d) / unit);
      // the symbol units left between the frame's point and the line's end
      shapes.push(...placePiece(on, frameAt(d), (total - d) / unit));
    }
  }
  return { shapes, periods, overBudget };
}

/** A piece moved along the period by `dx` symbol units. */
function shifted(piece: SymbolPiece, dx: number): SymbolPiece {
  if (piece.kind === "segment") return { ...piece, from: { x: piece.from.x + dx, y: piece.from.y }, to: { x: piece.to.x + dx, y: piece.to.y } };
  return { ...piece, centre: { x: piece.centre.x + dx, y: piece.centre.y } };
}

interface Frame {
  readonly origin: Pt;
  /** the line's unit direction at the period's start */
  readonly t: Pt;
  /** model millimetres per symbol unit */
  readonly unit: number;
}

/** A symbol-frame point in model millimetres: x along the line's direction, y to its left. */
function toModel(f: Frame, p: Pt): Pt {
  return {
    x: f.origin.x + (f.t.x * p.x - f.t.y * p.y) * f.unit,
    y: f.origin.y + (f.t.y * p.x + f.t.x * p.y) * f.unit,
  };
}

/** A piece of one period in model millimetres: a straight piece, an arc or circle, or a polygon where the line's end cuts it. */
function placePiece(piece: SymbolPiece, f: Frame, remain: number): NewShape[] {
  if (piece.kind === "segment") {
    return clipRuns([piece.from, piece.to], remain).flatMap((run) => (run.length === 2 ? [{ kind: "line" as const, a: toModel(f, run[0]), b: toModel(f, run[1]) }] : []));
  }
  const { centre, radius } = piece;
  if (piece.kind === "arc") {
    const sweep = sweepOf(piece.from, piece.to);
    if (sweep <= 0) return [];
    if (centre.x + radius <= remain + EPS) return [arcOf(f, centre, radius, piece.from, sweep)];
    return sampledRuns(centre, radius, piece.from, sweep, f, remain);
  }
  // a circle: a whole arc
  if (centre.x + radius <= remain + EPS) return [{ kind: "arc", center: toModel(f, centre), radius: radius * f.unit, startAngle: 0, sweepAngle: 360 }];
  return sampledRuns(centre, radius, 0, 2 * Math.PI, f, remain);
}

/** The counter-clockwise sweep from one angle to another, in radians (0 when they are the same angle). */
function sweepOf(from: number, to: number): number {
  const d = ((to - from) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  return d < EPS ? 0 : d;
}

/** An arc piece as a drawn arc: its start turned with the line, in degrees, and its sweep (counter-clockwise, as arcs are drawn). */
function arcOf(f: Frame, centre: Pt, radius: number, from: number, sweep: number): NewShape {
  const turn = Math.atan2(f.t.y, f.t.x);
  const start = (((from + turn) * 180) / Math.PI) % 360;
  return { kind: "arc", center: toModel(f, centre), radius: radius * f.unit, startAngle: start < 0 ? start + 360 : start, sweepAngle: (sweep * 180) / Math.PI };
}

/** An arc or circle cut at the line's end: sampled in the symbol's frame, cut there, and drawn as open polygons. */
function sampledRuns(centre: Pt, radius: number, from: number, sweep: number, f: Frame, remain: number): NewShape[] {
  const n = Math.max(4, Math.ceil(sweep / SAMPLE));
  const pts: Pt[] = [];
  for (let k = 0; k <= n; k++) {
    const phi = from + (sweep * k) / n;
    pts.push({ x: centre.x + radius * Math.cos(phi), y: centre.y + radius * Math.sin(phi) });
  }
  return clipRuns(pts, remain).flatMap((run) => (run.length >= 2 ? [{ kind: "polygon" as const, points: run.map((p) => toModel(f, p)), closed: false }] : []));
}

/**
 * The parts of an open path (in symbol units) that lie at x <= remain: each run of inside points, the crossing points
 * added where the path leaves or enters that side.
 */
function clipRuns(pts: readonly Pt[], remain: number): Pt[][] {
  // no points (an arc whose angles are NaN, from a file's bytes) cuts nothing: it used to throw reading pts[0]
  if (pts.length === 0) return [];
  const inside = (p: Pt): boolean => p.x <= remain + EPS;
  const cross = (q: Pt, p: Pt): Pt => {
    const u = (remain - q.x) / (p.x - q.x);
    return { x: remain, y: q.y + (p.y - q.y) * u };
  };
  const runs: Pt[][] = [];
  let cur: Pt[] | null = inside(pts[0]) ? [pts[0]] : null;
  for (let i = 1; i < pts.length; i++) {
    const q = pts[i - 1];
    const p = pts[i];
    const qi = inside(q);
    const pi = inside(p);
    if (qi && pi) cur?.push(p);
    else if (qi) {
      cur?.push(cross(q, p));
      if (cur) runs.push(cur);
      cur = null;
    } else if (pi) cur = [cross(q, p), p];
  }
  if (cur) runs.push(cur);
  return runs;
}

/**
 * The points of a drawn shape as a path along which symbols are laid: a line's two ends, an arc's sampled points, a
 * polygon's points (closed by its first point when it is closed). Null for a shape with no such path.
 */
export function pathOf(shape: NewShape): Pt[] | null {
  if (shape.kind === "line") return [shape.a, shape.b];
  if (shape.kind === "polygon") return shape.closed && shape.points.length ? [...shape.points, shape.points[0]] : shape.points;
  if (shape.kind === "arc") {
    const ry = shape.radiusY ?? shape.radius;
    const sweep = (shape.sweepAngle * Math.PI) / 180;
    const from = (shape.startAngle * Math.PI) / 180;
    const n = Math.max(8, Math.ceil(Math.abs(shape.sweepAngle) / 2));
    const out: Pt[] = [];
    for (let k = 0; k <= n; k++) {
      const phi = from + (sweep * k) / n;
      out.push({ x: shape.center.x + shape.radius * Math.cos(phi), y: shape.center.y + ry * Math.sin(phi) });
    }
    return out;
  }
  return null;
}

