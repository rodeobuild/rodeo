// Cutting geometry for the Trim, Split and Connect tools. Pure: no DOM, no store.
//
// A shape is read as a path (pathOf): a chain of straight pieces (a line, a polyline
// or a polygon; a closed chain also has its closing edge, and a rectangle is a closed
// polygon) or one circular arc. A position on a path is a parameter: a chain runs from
// 0 to its segment count (segment i covers i to i + 1), an arc from 0 at its start
// angle to 1 at the end of its sweep. A closed path wraps at its span. Arc angles are
// degrees, counter-clockwise from +x; coordinates are document units, y up.

import type { BBox, NewShape, Pt, Shape } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { polylineArcs, polylineOutline, type CircleArc, type VertexKind } from "@rodeo.build/vwx";
import { bboxOfPoints, clamp, degToRad, dist, ellipsePoints } from "./geom.ts";
import { wasm } from "./wasm.ts";

/** A shape read as a path. */
export type CutPath = ChainPath | ArcPath;

/** Straight pieces through `pts`; a closed chain also runs from its last point back to its first. */
export interface ChainPath {
  readonly kind: "chain";
  /** the shape kind that open pieces are made as: a line stays a line */
  readonly source: "line" | "polyline" | "polygon";
  readonly pts: readonly Pt[];
  readonly closed: boolean;
  /**
   * A polyline's arc segments: for each segment, the circle its points are samples of (null for a straight segment).
   * Present only when some segment is an arc; such paths run in TypeScript.
   */
  readonly arcs?: readonly (ChainArc | null)[];
}

/** An arc segment of a chain: its circle, and the angles (degrees, counter-clockwise) its start and sweep take. */
export interface ChainArc {
  readonly centre: Pt;
  readonly radius: number;
  readonly start: number;
  readonly sweep: number;
}

/** The arc of a chain segment, read as an arc path (its angles fraction 0 to 1 along the segment). */
function arcPathOf(a: ChainArc): ArcPath {
  return { kind: "arc", centre: a.centre, radius: a.radius, start: a.start, sweep: a.sweep, closed: false };
}

/** Whether a path must run in TypeScript: an elliptical arc, or a chain with arc segments. */
export function needsTs(path: CutPath): boolean {
  return isEllipse(path) || (path.kind === "chain" && path.arcs !== undefined);
}

/**
 * A circular arc; `closed` marks a full circle. With `ry` set it is an elliptical arc (axis-aligned, `radius` its
 * x radius): its angles are parametric, as the shape's are.
 */
export interface ArcPath {
  readonly kind: "arc";
  readonly centre: Pt;
  readonly radius: number;
  readonly ry?: number;
  /** start angle in degrees */
  readonly start: number;
  /** signed sweep in degrees; negative runs clockwise */
  readonly sweep: number;
  readonly closed: boolean;
}

/** A polyline to draw; `closed` joins the last point back to the first. */
export interface Outline {
  readonly pts: readonly Pt[];
  readonly closed: boolean;
}

/**
 * One piece of a path. `base` is where it starts on the path's parameter. A
 * `whole` piece is the infinite line or the full circle it lies on, not just the piece.
 */
type Piece =
  | { readonly kind: "seg"; readonly a: Pt; readonly b: Pt; readonly base: number; readonly whole: boolean }
  | { readonly kind: "arc"; readonly arc: ArcPath; readonly base: number; readonly whole: boolean };

type Seg = Extract<Piece, { kind: "seg" }>;

/** A crossing of two pieces: the point, and its local parameter on each piece. */
interface Hit {
  readonly p: Pt;
  readonly ta: number;
  readonly tb: number;
}

/** Parameters closer than this are the same place. */
const TOL = 1e-7;
/** Lengths below this (document units) count as zero. */
const LEN_TOL = 1e-9;
/** Angles this close (degrees) to the end of a sweep count as the end. */
const ANG_TOL = 1e-7;
/** Local parameters this far outside a segment still count as on it. */
const EDGE_TOL = 1e-9;
/** Relative slack on a circle's squared distance, so tangent circles and lines still cross. */
const TANGENT_TOL = 1e-10;
/** Bounding boxes this close still count as touching. */
const BOX_TOL = 1e-6;

const paths = new WeakMap<Shape, CutPath | null>();

/**
 * The path of a line, polyline, polygon, rectangle or circular arc (rx === ry);
 * null for anything else (text, images, ellipses). Memoised per shape object.
 */
export function pathOf(shape: Shape): CutPath | null {
  const known = paths.get(shape);
  if (known !== undefined) return known;
  const path = readPath(shape);
  paths.set(shape, path);
  return path;
}

function readPath(shape: Shape): CutPath | null {
  switch (shape.kind) {
    case "line":
    case "polyline":
    case "polygon":
    case "rect": {
      const wraps = shape.kind === "rect" || (shape.kind !== "line" && shape.closed);
      const pts = distinctPoints(shape.points, wraps);
      if (pts.length < 2) return null;
      const closed = wraps && pts.length >= 3;
      const source = shape.kind === "line" ? "line" : shape.kind === "polyline" ? "polyline" : "polygon";
      const arcs = source === "polyline" ? arcsOfChain(pts, closed, shape) : undefined;
      return { kind: "chain", source, pts, closed, ...(arcs ? { arcs } : {}) };
    }
    case "arc": {
      const rx = shape.rx;
      const c = shape.center;
      const ry = shape.ry ?? rx;
      if (!c || rx === undefined || !(rx > 0) || ry === undefined || !(ry > 0)) return null;
      const sweep = shape.sweepAngle ?? 360;
      if (!(Math.abs(sweep) > 0)) return null;
      return {
        kind: "arc",
        centre: c,
        radius: rx,
        // a circle keeps no ry, so its arithmetic stays as it was
        ...(ry !== rx ? { ry } : {}),
        start: shape.startAngle ?? 0,
        sweep,
        closed: Math.abs(sweep) >= 360,
      };
    }
    default:
      return null;
  }
}

/** Drops repeated neighbours (and, when `closed`, a last point equal to the first). */
/**
 * The arc of each segment of a polyline whose vertices include arcs: a segment is an arc when both its points lie on
 * one of the polyline's circles, within that circle's sweep. Undefined when no segment is an arc.
 */
function arcsOfChain(pts: readonly Pt[], closed: boolean, shape: Shape): (ChainArc | null)[] | undefined {
  if (!shape.vertices?.some((v) => v.kind === "arc" || v.kind === "through")) return undefined;
  const circles = polylineArcs(shape.vertices, closed);
  if (circles.length === 0) return undefined;
  const span = closed ? pts.length : pts.length - 1;
  const out: (ChainArc | null)[] = [];
  for (let j = 0; j < span; j++) {
    const a = pts[j]!;
    const b = pts[(j + 1) % pts.length]!;
    let found: ChainArc | null = null;
    for (const c of circles) {
      found = chordArc(a, b, c);
      if (found) break;
    }
    out.push(found);
  }
  return out.some((x) => x !== null) ? out : undefined;
}

/** The most of a circle one through vertex draws, in degrees: nearer a full turn its ends close up and it is no longer sure. */
const MAX_THROUGH_SWEEP = 350;

/** Whether two arc segments lie on one circle and turn the same way. */
function sameCircle(a: ChainArc, b: ChainArc): boolean {
  const tol = 1e-7 * Math.max(1, a.radius);
  return dist(a.centre, b.centre) <= tol && Math.abs(a.radius - b.radius) <= tol && a.sweep > 0 === b.sweep > 0;
}

/** The arc through a and b on circle c (both on its sweep), or null when the chord is not a piece of it. */
function chordArc(a: Pt, b: Pt, c: CircleArc): ChainArc | null {
  const tol = 1e-7 * Math.max(1, c.r);
  if (Math.abs(dist(a, c.centre) - c.r) > tol || Math.abs(dist(b, c.centre) - c.r) > tol) return null;
  const turn = 2 * Math.PI;
  const onSweep = (t: number): boolean => {
    if (Math.abs(c.sweep) >= turn - 1e-9) return true;
    const rel = c.sweep >= 0 ? mod(t - c.a0, turn) : mod(c.a0 - t, turn);
    return rel <= Math.abs(c.sweep) + 1e-9;
  };
  const ta = Math.atan2(a.y - c.centre.y, a.x - c.centre.x);
  const tb = Math.atan2(b.y - c.centre.y, b.x - c.centre.x);
  if (!onSweep(ta) || !onSweep(tb)) return null;
  const d = c.sweep >= 0 ? mod(tb - ta, turn) : -mod(ta - tb, turn);
  if (!(Math.abs(d) > 1e-12)) return null;
  return { centre: c.centre, radius: c.r, start: (ta * 180) / Math.PI, sweep: (d * 180) / Math.PI };
}

function distinctPoints(pts: readonly Pt[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || dist(last, p) > LEN_TOL) out.push(p);
  }
  if (closed && out.length > 1 && dist(out[0], out[out.length - 1]) <= LEN_TOL) out.pop();
  return out;
}

/** Length of a path's parameter range: the segment count (a closed chain's closing edge included), or 1 for an arc. */
export function spanOf(path: CutPath): number {
  if (path.kind === "arc") return 1;
  return path.closed ? path.pts.length : path.pts.length - 1;
}

/** True for the objects Connect extends: straight lines and open arcs. */
export function isLineOrArc(path: CutPath): boolean {
  return path.kind === "arc" ? !path.closed : path.source === "line";
}

/** The point at parameter t. Closed paths wrap; open ones are clamped to their ends. */
export function pointAtTs(path: CutPath, t: number): Pt {
  if (path.kind === "arc") return arcPointAt(path, path.start + t * path.sweep);
  const n = path.pts.length;
  const u = path.closed ? mod(t, n) : clamp(t, 0, n - 1);
  const seg = Math.min(Math.floor(u), path.closed ? n - 1 : n - 2);
  const arc = path.arcs?.[seg];
  if (arc) return arcPointAt(arcPathOf(arc), arc.start + (u - seg) * arc.sweep);
  return segPoint(path.pts[seg], path.pts[(seg + 1) % n], u - seg);
}

/** Parameter of the point of `path` nearest to `p`. */
export function nearestParamTs(path: CutPath, p: Pt): number {
  if (path.kind === "arc" && isEllipseArc(path)) return nearestArcFraction(path, p);
  if (path.kind === "arc") {
    const f = arcFraction(path, angleOf(path.centre, p), false);
    if (f !== null) return f;
    // off the sweep: the nearer end
    return dist(p, pointAtTs(path, 0)) <= dist(p, pointAtTs(path, 1)) ? 0 : 1;
  }
  const n = path.pts.length;
  const span = spanOf(path);
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < span; i++) {
    const a = path.pts[i];
    const b = path.pts[(i + 1) % n];
    const arc = path.arcs?.[i];
    let t: number;
    let d: number;
    if (arc) {
      const ap = arcPathOf(arc);
      t = nearestArcFraction(ap, p);
      d = dist(p, arcPointAt(ap, arc.start + t * arc.sweep));
    } else {
      t = clamp(projection(p, a, b), 0, 1);
      d = dist(p, segPoint(a, b, t));
    }
    if (d < bestDist) {
      bestDist = d;
      best = i + t;
    }
  }
  return path.closed ? mod(best, span) : best;
}

/**
 * Parameters on `path` where it meets any of `others`, sorted. Places within TOL
 * count once; on a closed path the wrap point counts once too.
 */
export function intersectionsTs(path: CutPath, others: readonly CutPath[]): number[] {
  const mine = piecesOf(path);
  const box = boxOf(path);
  const found: number[] = [];
  for (const other of others) {
    if (!overlaps(box, boxOf(other))) continue;
    const theirs = piecesOf(other);
    for (const a of mine) {
      for (const b of theirs) {
        for (const h of pieceHits(a, b)) found.push(a.base + h.ta);
      }
    }
  }
  return normalise(found, spanOf(path), path.closed);
}

const selfCrossingsCache = new WeakMap<CutPath, number[]>();

/**
 * Parameters where a path crosses itself, sorted: both places of each crossing of two pieces that are not neighbours (a
 * neighbour pair meets at the vertex they share, which is not a crossing, nor is a vertex the path holds twice). Trim cuts
 * at these too. The pieces are swept along the longer side of the path, so a contour of thousands of points is quick.
 * Kept per path object.
 */
export function selfCrossings(path: CutPath): number[] {
  const known = selfCrossingsCache.get(path);
  if (known) return known;
  const pcs = piecesOf(path).filter((pc) => pc.kind === "arc" || dist(pc.a, pc.b) > LEN_TOL);
  const boxes = pcs.map(pieceBox);
  const all = boxOf(path);
  const across = all.x1 - all.x0 >= all.y1 - all.y0;
  const from = (b: BBox): number => (across ? b.x0 : b.y0);
  const to = (b: BBox): number => (across ? b.x1 : b.y1);
  const order = pcs.map((_, i) => i).sort((i, j) => from(boxes[i]!) - from(boxes[j]!) || i - j);
  const found: number[] = [];
  let open: number[] = [];
  for (const k of order) {
    const box = boxes[k]!;
    open = open.filter((o) => to(boxes[o]!) + BOX_TOL >= from(box));
    for (const o of open) {
      const [i, j] = o < k ? [o, k] : [k, o];
      if (j === i + 1 || (path.closed && i === 0 && j === pcs.length - 1) || !overlaps(boxes[o]!, box)) continue;
      const a = pcs[i]!;
      const b = pcs[j]!;
      for (const h of pieceHits(a, b)) found.push(a.base + h.ta, b.base + h.tb);
    }
    open.push(k);
  }
  const out = normalise(found, spanOf(path), path.closed);
  selfCrossingsCache.set(path, out);
  return out;
}

function pieceBox(pc: Piece): BBox {
  if (pc.kind === "arc") return boxOf(pc.arc);
  return { x0: Math.min(pc.a.x, pc.b.x), y0: Math.min(pc.a.y, pc.b.y), x1: Math.max(pc.a.x, pc.b.x), y1: Math.max(pc.a.y, pc.b.y) };
}

/**
 * The stretch a trim click at parameter t removes: from the nearest crossing on
 * each side of t to the next one (on a closed path the ring wraps). Null when a
 * closed path has fewer than two crossings. On an open path the stretch runs to
 * the end where nothing crosses on that side. `hits` must be sorted.
 */
export function trimRangeTs(
  path: CutPath,
  t: number,
  hits: readonly number[],
): { readonly t0: number; readonly t1: number } | null {
  if (path.closed && hits.length < 2) return null;
  let t0: number | undefined;
  let t1: number | undefined;
  for (const h of hits) {
    if (h <= t + TOL) t0 = h;
    else if (t1 === undefined) t1 = h;
  }
  if (path.closed) {
    return { t0: t0 ?? hits[hits.length - 1] - spanOf(path), t1: t1 ?? hits[0] + spanOf(path) };
  }
  return { t0: t0 ?? 0, t1: t1 ?? spanOf(path) };
}

/**
 * The part of `path` from parameter t0 to t1 (t0 < t1) as new shapes: one shape,
 * or none when the stretch is empty. Closed paths accept parameters outside their
 * span, as long as t1 - t0 is at most one span. A piece of an arc is an arc.
 */
export function cutPiecesTs(path: CutPath, t0: number, t1: number): NewShape[] {
  if (!(t1 - t0 > TOL)) return [];
  if (path.kind === "arc") {
    const startAngle = mod(path.start + t0 * path.sweep, 360);
    return [{ kind: "arc", center: path.centre, radius: path.radius, ...radiusYOf(path), startAngle, sweepAngle: (t1 - t0) * path.sweep }];
  }
  const n = path.pts.length;
  if (!path.arcs) {
    // a chain of straight segments: its vertices between the ends, as they always were
    const pts: Pt[] = [pointAtTs(path, t0)];
    for (let k = Math.floor(t0); k <= Math.ceil(t1); k++) {
      if (k > t0 + TOL && k < t1 - TOL) pts.push(path.pts[path.closed ? mod(k, n) : k]);
    }
    pts.push(pointAtTs(path, t1));
    const kept = distinctPoints(pts, false);
    if (kept.length < 2) return [];
    if (path.source === "line") return [{ kind: "line", a: kept[0], b: kept[1] }];
    if (path.source === "polyline") return [{ kind: "polyline", points: kept, closed: false }];
    return [{ kind: "polygon", points: kept, closed: false }];
  }
  // the cut's vertices; the stretch of segments on one circle gets one through vertex at its middle, so an arc stays one arc
  const items: { p: Pt; through: boolean }[] = [{ p: pointAtTs(path, t0), through: false }];
  let run: { arc: ChainArc; from: number; sweep: number } | null = null;
  const endRun = (): void => {
    if (run) items.splice(items.length - 1, 0, { p: arcPointAt(arcPathOf(run.arc), run.from + run.sweep / 2), through: true });
    run = null;
  };
  for (let j = Math.floor(t0); j < Math.ceil(t1); j++) {
    const lo = Math.max(t0, j);
    const hi = Math.min(t1, j + 1);
    if (!(hi - lo > TOL)) continue;
    const end = { p: hi >= j + 1 ? path.pts[(j + 1) % n] : pointAtTs(path, hi), through: false };
    const arc = path.arcs[mod(j, spanOf(path))];
    const sweep = arc ? (hi - lo) * arc.sweep : 0;
    if (arc && run && sameCircle(run.arc, arc) && Math.abs(run.sweep + sweep) < MAX_THROUGH_SWEEP) {
      run.sweep += sweep;
      items[items.length - 1] = end;
      continue;
    }
    endRun();
    items.push(end);
    if (arc) run = { arc, from: arc.start + (lo - j) * arc.sweep, sweep };
  }
  endRun();
  const kept: { p: Pt; through: boolean }[] = [];
  for (const it of items) {
    const last = kept[kept.length - 1];
    if (!last || dist(last.p, it.p) > LEN_TOL) kept.push(it);
  }
  if (kept.length < 2) return [];
  if (path.source === "line") return [{ kind: "line", a: kept[0]!.p, b: kept[1]!.p }];
  const points = kept.map((k) => k.p);
  if (path.source === "polyline") {
    if (!kept.some((k) => k.through)) return [{ kind: "polyline", points, closed: false }];
    const vertices: VertexKind[] = kept.map((k) => (k.through ? "through" : "corner"));
    return [{ kind: "polyline", points, closed: false, vertices, radii: kept.map(() => 0) }];
  }
  return [{ kind: "polygon", points, closed: false }];
}

/**
 * What is left of `path` when the stretch t0 to t1 is cut away: the two outer
 * stretches of an open path, or one open shape for a closed path.
 */
export function keepOutside(path: CutPath, t0: number, t1: number): NewShape[] {
  const span = spanOf(path);
  if (path.closed) return cutPieces(path, t1, t0 + span);
  return [...cutPieces(path, 0, t0), ...cutPieces(path, t1, span)];
}

/**
 * `path` cut at parameter t: two shapes for an open path, or one open shape that
 * starts and ends at t for a closed one. An open path cut at its end gives one shape.
 */
export function splitAt(path: CutPath, t: number): NewShape[] {
  const span = spanOf(path);
  if (path.closed) return cutPieces(path, t, t + span);
  return [...cutPieces(path, 0, t), ...cutPieces(path, t, span)];
}

/**
 * `path` cut at each of the sorted parameters `hits` (the Split tool's Line Split): the pieces
 * between them for an open path. A closed polygon cut twice becomes two closed polygons that
 * share the cut; a closed path cut once opens there, as splitAt does; any other closed path falls
 * into the open pieces between the cuts (a circle cut twice, two arcs).
 */
export function splitAtAllTs(path: CutPath, hits: readonly number[]): NewShape[] {
  if (hits.length === 0) return [];
  const span = spanOf(path);
  if (!path.closed) {
    const ts = [0, ...hits, span];
    return ts.slice(1).flatMap((t, i) => cutPiecesTs(path, ts[i], t));
  }
  if (hits.length === 1) return cutPiecesTs(path, hits[0], hits[0] + span);
  const pieces = hits.flatMap((t, i) => cutPiecesTs(path, t, i + 1 < hits.length ? hits[i + 1] : hits[0] + span));
  if (hits.length !== 2 || path.kind !== "chain") return pieces;
  return pieces.map((s) => ((s.kind === "polygon" || s.kind === "polyline") && s.points.length >= 3 ? { ...s, closed: true } : s));
}

/**
 * Where `first` (a line, or an arc's circle) meets `second`: the crossing nearest
 * `near`, or null when they never meet.
 */
export function meetPointTs(first: CutPath, second: CutPath, near: Pt): Pt | null {
  const whole = wholeOf(first);
  if (!whole) return null;
  let best: Pt | null = null;
  let bestDist = Infinity;
  for (const b of piecesOf(second)) {
    for (const h of pieceHits(whole, b)) {
      const d = dist(h.p, near);
      if (d < bestDist) {
        best = h.p;
        bestDist = d;
      }
    }
  }
  return best;
}

/**
 * Where two lines or arcs would meet if both ran on (each along its line or circle), nearest
 * `near`; null when they never do (parallel lines, circles apart) or one is not a line or arc.
 */
export function meetExtendedTs(first: CutPath, second: CutPath, near: Pt): Pt | null {
  const a = wholeOf(first);
  const b = wholeOf(second);
  if (!a || !b) return null;
  let best: Pt | null = null;
  for (const h of pieceHits(a, b)) if (!best || dist(h.p, near) < dist(best, near)) best = h.p;
  return best;
}

/**
 * `path` (a line or an open arc) with one end moved to `to`: `end` 0 is the start,
 * 1 the end. An arc keeps its direction and its other end. Null when nothing would
 * be left.
 */
export function moveEndTs(path: CutPath, end: 0 | 1, to: Pt): NewShape | null {
  if (path.kind === "arc") {
    const s = path.sweep < 0 ? -1 : 1;
    const theta = arcAngleOf(path, to);
    const far = path.start + path.sweep;
    const [start, sweep] =
      end === 1
        ? [path.start, s * mod(s * (theta - path.start), 360)]
        : [theta, s * mod(s * (far - theta), 360)];
    if (Math.abs(sweep) <= ANG_TOL) return null;
    return { kind: "arc", center: path.centre, radius: path.radius, ...radiusYOf(path), startAngle: mod(start, 360), sweepAngle: sweep };
  }
  if (path.source !== "line" || path.pts.length !== 2) return null;
  const [a, b] = path.pts;
  if (dist(to, end === 0 ? b : a) <= LEN_TOL) return null;
  return end === 0 ? { kind: "line", a: to, b } : { kind: "line", a, b: to };
}

/** Which end of a line or arc lies nearer `p`: 0 for the start, 1 for the end. */
export function nearerEndTs(path: CutPath, p: Pt): 0 | 1 {
  return dist(p, pointAtTs(path, 0)) <= dist(p, pointAtTs(path, spanOf(path))) ? 0 : 1;
}

/** Distance from `p` to the nearest point of `path`. */
export function distanceToPathTs(path: CutPath, p: Pt): number {
  return dist(p, pointAtTs(path, nearestParamTs(path, p)));
}

/** The outline of a path to draw; arcs are sampled. */
export function pathOutline(path: CutPath): Outline {
  if (path.kind === "chain") return { pts: chainSamples(path), closed: path.closed };
  return {
    pts: ellipsePoints(path.centre, path.radius, ryOf(path), path.start, path.sweep, arcSteps(path.sweep)),
    closed: false,
  };
}

/** The outline of a new shape to draw; null for text. */
export function shapeOutline(shape: NewShape): Outline | null {
  switch (shape.kind) {
    case "line":
      return { pts: [shape.a, shape.b], closed: false };
    case "polygon":
      return { pts: shape.points, closed: shape.closed };
    case "polyline":
      // a polyline with arc vertices is drawn as its arcs
      return { pts: shape.vertices ? polylineOutline(shape.points, shape.vertices, shape.closed) : shape.points, closed: shape.closed };
    case "arc":
      return {
        pts: ellipsePoints(
          shape.center,
          shape.radius,
          shape.radiusY ?? shape.radius,
          shape.startAngle,
          shape.sweepAngle,
          arcSteps(shape.sweepAngle),
        ),
        closed: false,
      };
    default:
      return null;
  }
}

function arcSteps(sweepDeg: number): number {
  return Math.max(16, Math.ceil(Math.abs(sweepDeg) / 2));
}

/** x modulo m, in [0, m). */
function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}

/** Angle of p seen from c, in degrees. */
function angleOf(c: Pt, p: Pt): number {
  return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI;
}

function segPoint(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** Position of p along a-b as a fraction (0 at a, 1 at b, unclamped); 0 when a equals b. */
function projection(p: Pt, a: Pt, b: Pt): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  return len2 > 0 ? ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2 : 0;
}

/** The y radius of an arc: its radius for a circle. */
function ryOf(a: ArcPath): number {
  return a.ry ?? a.radius;
}

/** Whether an arc is an ellipse (its radii differ). */
function isEllipseArc(a: ArcPath): boolean {
  return a.ry !== undefined;
}

/** Whether a path is an elliptical arc: such paths run in TypeScript (the module's cutting code takes circles only). */
function isEllipse(path: CutPath): boolean {
  return path.kind === "arc" && isEllipseArc(path);
}

/** The radiusY an arc's new shape takes: none for a circle. */
function radiusYOf(a: ArcPath): { radiusY?: number } {
  return isEllipseArc(a) ? { radiusY: a.ry } : {};
}

/** The point at parametric angle `theta` (degrees) of an arc's ellipse, or of its circle. */
function arcPointAt(a: ArcPath, theta: number): Pt {
  const t = degToRad(theta);
  return { x: a.centre.x + a.radius * Math.cos(t), y: a.centre.y + ryOf(a) * Math.sin(t) };
}

/** The parametric angle (degrees) of p on an arc's ellipse; the circle's angle for a circle. */
function arcAngleOf(a: ArcPath, p: Pt): number {
  if (!isEllipseArc(a)) return angleOf(a.centre, p);
  return (Math.atan2((p.y - a.centre.y) / ryOf(a), (p.x - a.centre.x) / a.radius) * 180) / Math.PI;
}

/** The fraction of an elliptical arc's sweep nearest p: sampled, then refined by a golden-section search. */
function nearestArcFraction(path: ArcPath, p: Pt): number {
  const N = 720;
  const d = (f: number): number => dist(p, pointAtTs(path, f));
  let best = 0;
  let bestD = Infinity;
  for (let k = 0; k <= N; k++) {
    const dd = d(k / N);
    if (dd < bestD) {
      bestD = dd;
      best = k;
    }
  }
  let lo = Math.max(0, (best - 1) / N);
  let hi = Math.min(1, (best + 1) / N);
  const g = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 60; i++) {
    const m1 = hi - g * (hi - lo);
    const m2 = lo + g * (hi - lo);
    if (d(m1) < d(m2)) hi = m2;
    else lo = m1;
  }
  return (lo + hi) / 2;
}

/**
 * Fraction (0 to 1) of an arc's sweep at angle `theta` (degrees). Null when the
 * angle is off the sweep, unless `whole` (then the fraction is taken modulo a turn).
 */
function arcFraction(arc: ArcPath, theta: number, whole: boolean): number | null {
  const len = Math.abs(arc.sweep);
  const d = mod(arc.sweep > 0 ? theta - arc.start : arc.start - theta, 360);
  if (whole || d <= len + ANG_TOL) return Math.min(d / len, 1);
  return 360 - d <= ANG_TOL ? 0 : null;
}

/** The pieces of a path, in parameter order. */
function piecesOf(path: CutPath): Piece[] {
  if (path.kind === "arc") return [{ kind: "arc", arc: path, base: 0, whole: false }];
  const n = path.pts.length;
  const out: Piece[] = [];
  for (let i = 0; i < spanOf(path); i++) {
    const arc = path.arcs?.[i];
    if (arc) out.push({ kind: "arc", arc: arcPathOf(arc), base: i, whole: false });
    else out.push({ kind: "seg", a: path.pts[i], b: path.pts[(i + 1) % n], base: i, whole: false });
  }
  return out;
}

/** The line or circle a path lies on, as an unbounded piece; null for a chain that is not one segment. */
function wholeOf(path: CutPath): Piece | null {
  if (path.kind === "arc") return { kind: "arc", arc: path, base: 0, whole: true };
  if (path.pts.length !== 2 || path.closed) return null;
  const [a, b] = path.pts;
  return dist(a, b) > LEN_TOL ? { kind: "seg", a, b, base: 0, whole: true } : null;
}

/** Local parameter of p on a piece (a segment or sweep fraction), or null when p is off a bounded piece. */
function localOn(pc: Piece, p: Pt): number | null {
  if (pc.kind === "arc") return arcFraction(pc.arc, arcAngleOf(pc.arc, p), pc.whole);
  const t = projection(p, pc.a, pc.b);
  return pc.whole || (t >= -EDGE_TOL && t <= 1 + EDGE_TOL) ? t : null;
}

/** Crossings of two pieces, with the local parameter on each. */
function pieceHits(a: Piece, b: Piece): Hit[] {
  const out: Hit[] = [];
  for (const p of crossings(a, b)) {
    const ta = localOn(a, p);
    const tb = ta === null ? null : localOn(b, p);
    if (ta !== null && tb !== null) out.push({ p, ta, tb });
  }
  return out;
}

/** Where the lines or circles of two pieces cross. The caller checks each piece's own extent. */
function crossings(a: Piece, b: Piece): Pt[] {
  if (a.kind === "seg") return b.kind === "seg" ? linesCross(a, b) : lineArc(a, b.arc);
  return b.kind === "seg" ? lineArc(b, a.arc) : arcArcCross(a.arc, b.arc);
}

/** Where a segment's line meets an arc's circle or ellipse (up to two points). */
function lineArc(s: Seg, arc: ArcPath): Pt[] {
  return isEllipseArc(arc) ? lineEllipse(s, arc) : lineCircle(s, arc);
}

/** Where two arcs meet: circles by their formula, anything with an ellipse by conicCross. */
function arcArcCross(A: ArcPath, B: ArcPath): Pt[] {
  return isEllipseArc(A) || isEllipseArc(B) ? conicCross(A, B) : circlesCross(A, B);
}

/**
 * Where the infinite line through a segment meets an ellipse (up to two points). Its frame stretches the ellipse to a
 * unit circle, where the line is a quadratic in its distance u along the line; a double root is a touch, counted once.
 */
function lineEllipse(s: Seg, e: ArcPath): Pt[] {
  const len = dist(s.a, s.b);
  if (!(len > LEN_TOL)) return [];
  const ux = (s.b.x - s.a.x) / len;
  const uy = (s.b.y - s.a.y) / len;
  const rx = e.radius;
  const ry = ryOf(e);
  const px = (s.a.x - e.centre.x) / rx;
  const py = (s.a.y - e.centre.y) / ry;
  const dx = ux / rx;
  const dy = uy / ry;
  const A = dx * dx + dy * dy;
  const B = 2 * (px * dx + py * dy);
  const C = px * px + py * py - 1;
  const disc = B * B - 4 * A * C;
  const scale = B * B + Math.abs(4 * A * C);
  if (disc < -TANGENT_TOL * scale) return [];
  const k = Math.sqrt(Math.max(disc, 0));
  const us = disc <= TANGENT_TOL * scale ? [-B / (2 * A)] : [(-B - k) / (2 * A), (-B + k) / (2 * A)];
  return us.map((u) => ({ x: s.a.x + ux * u, y: s.a.y + uy * u }));
}

/**
 * Where an elliptical arc meets another arc (a circle or an ellipse): the arc's own parameter is sampled and the other
 * curve's implicit form (zero on it) is followed for sign changes, bisected, and for touches (a minimum of its size
 * that is zero), found by a golden-section search. The caller checks each arc's own sweep.
 */
function conicCross(A: ArcPath, B: ArcPath): Pt[] {
  // coincident ellipses share every point: no crossing, as coincident circles have none
  const tol = 1e-9 * Math.max(1, A.radius);
  if (dist(A.centre, B.centre) <= tol && Math.abs(A.radius - B.radius) <= tol && Math.abs(ryOf(A) - ryOf(B)) <= tol) return [];
  const g = (f: number): number => {
    const p = arcPointAt(A, A.start + f * A.sweep);
    const x = (p.x - B.centre.x) / B.radius;
    const y = (p.y - B.centre.y) / ryOf(B);
    return x * x + y * y - 1;
  };
  const at = (f: number): Pt => arcPointAt(A, A.start + f * A.sweep);
  const out: Pt[] = [];
  const push = (f: number): void => {
    const p = at(f);
    if (!out.some((q) => dist(p, q) <= 1e-9 * Math.max(1, A.radius))) out.push(p);
  };
  const N = 720;
  const gs: number[] = [];
  for (let k = 0; k <= N; k++) gs.push(g(k / N));
  // g zero along the whole sweep: the curves lie on one another, so there is no crossing to report
  if (gs.filter((v) => Math.abs(v) < 1e-12).length > N / 2) return [];
  for (let k = 0; k < N; k++) {
    const g0 = gs[k]!;
    const g1 = gs[k + 1]!;
    if (g0 === 0) push(k / N);
    else if (g1 !== 0 && g0 < 0 !== g1 < 0) {
      let lo = k / N;
      let hi = (k + 1) / N;
      let glo = g0;
      for (let i = 0; i < 60; i++) {
        const m = (lo + hi) / 2;
        const gm = g(m);
        if (gm < 0 === glo < 0) {
          lo = m;
          glo = gm;
        } else hi = m;
      }
      push((lo + hi) / 2);
    }
  }
  // touches: a local minimum of the size of g that reaches zero
  for (let k = 1; k < N; k++) {
    const a = Math.abs(gs[k - 1]!);
    const b = Math.abs(gs[k]!);
    const c = Math.abs(gs[k + 1]!);
    if (!(b <= a && b <= c) || b > 1e-3) continue;
    let lo = (k - 1) / N;
    let hi = (k + 1) / N;
    const r = (Math.sqrt(5) - 1) / 2;
    for (let i = 0; i < 60; i++) {
      const m1 = hi - r * (hi - lo);
      const m2 = lo + r * (hi - lo);
      if (Math.abs(g(m1)) < Math.abs(g(m2))) hi = m2;
      else lo = m1;
    }
    const f = (lo + hi) / 2;
    if (Math.abs(g(f)) < 1e-9) push(f);
  }
  return out;
}

/** Where the infinite lines through two segments cross; none when they are parallel. */
function linesCross(s: Seg, t: Seg): Pt[] {
  const ux = s.b.x - s.a.x;
  const uy = s.b.y - s.a.y;
  const vx = t.b.x - t.a.x;
  const vy = t.b.y - t.a.y;
  const den = ux * vy - uy * vx;
  if (!(Math.abs(den) > 1e-12 * Math.hypot(ux, uy) * Math.hypot(vx, vy))) return [];
  const wx = t.a.x - s.a.x;
  const wy = t.a.y - s.a.y;
  const k = (wx * vy - wy * vx) / den;
  return [{ x: s.a.x + ux * k, y: s.a.y + uy * k }];
}

/** Where the infinite line through a segment crosses an arc's circle (up to two points). */
function lineCircle(s: Seg, arc: ArcPath): Pt[] {
  const len = dist(s.a, s.b);
  if (!(len > LEN_TOL)) return [];
  const ux = (s.b.x - s.a.x) / len;
  const uy = (s.b.y - s.a.y) / len;
  const wx = arc.centre.x - s.a.x;
  const wy = arc.centre.y - s.a.y;
  const along = wx * ux + wy * uy;
  const off = ux * wy - uy * wx;
  const r2 = arc.radius * arc.radius;
  const k2 = r2 - off * off;
  if (k2 < -TANGENT_TOL * r2) return [];
  const k = Math.sqrt(Math.max(k2, 0));
  const us = k > 0 ? [along - k, along + k] : [along];
  return us.map((u) => ({ x: s.a.x + ux * u, y: s.a.y + uy * u }));
}

/** Where two circles cross (up to two points). */
function circlesCross(A: ArcPath, B: ArcPath): Pt[] {
  const dx = B.centre.x - A.centre.x;
  const dy = B.centre.y - A.centre.y;
  const d = Math.hypot(dx, dy);
  const r1 = A.radius;
  const r2 = B.radius;
  if (!(d > LEN_TOL)) return [];
  const slack = 1e-9 * Math.max(1, r1 + r2);
  if (d > r1 + r2 + slack || d < Math.abs(r1 - r2) - slack) return [];
  const along = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(r1 * r1 - along * along, 0));
  const ux = dx / d;
  const uy = dy / d;
  const mx = A.centre.x + ux * along;
  const my = A.centre.y + uy * along;
  return [
    { x: mx - uy * h, y: my + ux * h },
    { x: mx + uy * h, y: my - ux * h },
  ];
}

function boxOf(path: CutPath): BBox {
  if (path.kind === "arc") {
    const { x, y } = path.centre;
    return { x0: x - path.radius, y0: y - ryOf(path), x1: x + path.radius, y1: y + ryOf(path) };
  }
  return bboxOfPoints(chainSamples(path)) ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
}

/** A chain's points with the arc segments sampled in between, so its box and outline take in the arcs. */
function chainSamples(path: ChainPath): Pt[] {
  if (!path.arcs) return [...path.pts];
  const out: Pt[] = [];
  const span = spanOf(path);
  for (let j = 0; j < span; j++) {
    out.push(path.pts[j]!);
    if (!path.arcs[j]) continue;
    for (let k = 1; k < ARC_SAMPLES; k++) out.push(pointAtTs(path, j + k / ARC_SAMPLES));
  }
  if (!path.closed) out.push(path.pts[path.pts.length - 1]!);
  return out;
}

/** Samples per arc segment in the outline and box. */
const ARC_SAMPLES = 16;

function overlaps(a: BBox, b: BBox): boolean {
  return a.x0 <= b.x1 + BOX_TOL && b.x0 <= a.x1 + BOX_TOL && a.y0 <= b.y1 + BOX_TOL && b.y0 <= a.y1 + BOX_TOL;
}

/** Sorts parameters, wraps them into [0, span) on a closed path (clamps on an open one), merges places within TOL. */
function normalise(ts: readonly number[], span: number, closed: boolean): number[] {
  const sorted = ts.map((t) => (closed ? mod(t, span) : clamp(t, 0, span))).sort((x, y) => x - y);
  const out: number[] = [];
  for (const t of sorted) {
    if (out.length === 0 || t - out[out.length - 1] > TOL) out.push(t);
  }
  // the last place may be the first one again, one span later
  if (closed && out.length > 1 && out[0] + span - out[out.length - 1] <= TOL) out.pop();
  return out;
}

// ---- routed through geom.wasm (cutting.rs, ops 201 to 211): each keeps its TypeScript body as `<name>Ts`, which the
// module matches to the bit. NO_WASM (no module in use, or the module hands the input over) runs the body.

/** The path as the module reads it: a chain [0, closed, source, x0, y0, …], an arc [1, cx, cy, r, start, sweep, closed]. */
export function pathArg(path: CutPath): Float64Array {
  if (path.kind === "arc") {
    return Float64Array.of(1, path.centre.x, path.centre.y, path.radius, path.start, path.sweep, path.closed ? 1 : 0);
  }
  const f = new Float64Array(3 + path.pts.length * 2);
  f[0] = 0;
  f[1] = path.closed ? 1 : 0;
  f[2] = path.source === "line" ? 0 : path.source === "polyline" ? 1 : 2;
  path.pts.forEach((p, i) => {
    f[3 + 2 * i] = p.x;
    f[4 + 2 * i] = p.y;
  });
  return f;
}

/** The shapes one cut of a path makes, from what the module gives: null for none, an arc's [start, sweep], or a chain's points. */
function shapesOfCut(path: CutPath, out: unknown): NewShape[] {
  if (out === null) return [];
  const f = out as number[];
  if (path.kind === "arc") {
    return [{ kind: "arc", center: path.centre, radius: path.radius, startAngle: f[0]!, sweepAngle: f[1]! }];
  }
  const kept: Pt[] = [];
  for (let i = 0; i < f.length; i += 2) kept.push({ x: f[i]!, y: f[i + 1]! });
  if (path.source === "line") return [{ kind: "line", a: kept[0]!, b: kept[1]! }];
  if (path.source === "polyline") return [{ kind: "polyline", points: kept, closed: false }];
  return [{ kind: "polygon", points: kept, closed: false }];
}

function ptOf(f: number[]): Pt {
  return { x: f[0]!, y: f[1]! };
}

/** The point at parameter t (pointAtTs, in geom.wasm when in use). */
export function pointAt(path: CutPath, t: number): Pt {
  if (needsTs(path)) return pointAtTs(path, t);
  const out = wasm.call(210, [pathArg(path), t]);
  return out !== NO_WASM ? ptOf(out as number[]) : pointAtTs(path, t);
}

/** Parameter of the point of `path` nearest to `p` (nearestParamTs, in geom.wasm when in use). */
export function nearestParam(path: CutPath, p: Pt): number {
  if (needsTs(path)) return nearestParamTs(path, p);
  const out = wasm.call(209, [pathArg(path), [p.x, p.y]]);
  return out !== NO_WASM ? (out as number) : nearestParamTs(path, p);
}

/** Which end of a line or arc lies nearer `p` (nearerEndTs, in geom.wasm when in use). */
export function nearerEnd(path: CutPath, p: Pt): 0 | 1 {
  if (needsTs(path)) return nearerEndTs(path, p);
  const out = wasm.call(211, [pathArg(path), [p.x, p.y]]);
  return out !== NO_WASM ? (out as 0 | 1) : nearerEndTs(path, p);
}

/** Distance from `p` to the nearest point of `path` (distanceToPathTs, in geom.wasm when in use). */
export function distanceToPath(path: CutPath, p: Pt): number {
  if (needsTs(path)) return distanceToPathTs(path, p);
  const out = wasm.call(208, [pathArg(path), [p.x, p.y]]);
  return out !== NO_WASM ? (out as number) : distanceToPathTs(path, p);
}

/** The stretch a trim click at t removes (trimRangeTs, in geom.wasm when in use). */
export function trimRange(
  path: CutPath,
  t: number,
  hits: readonly number[],
): { readonly t0: number; readonly t1: number } | null {
  if (needsTs(path)) return trimRangeTs(path, t, hits);
  const out = wasm.call(201, [pathArg(path), t, Float64Array.from(hits)]);
  if (out === NO_WASM) return trimRangeTs(path, t, hits);
  if (out === null) return null;
  const f = out as number[];
  return { t0: f[0]!, t1: f[1]! };
}

/** Parameters on `path` where it meets any of `others`, sorted (intersectionsTs, in geom.wasm when in use). */
export function intersections(path: CutPath, others: readonly CutPath[]): number[] {
  if (needsTs(path) || others.some(needsTs)) return intersectionsTs(path, others);
  const out = wasm.call(202, [pathArg(path), others.map((o) => pathArg(o))]);
  return out !== NO_WASM ? (out as number[]) : intersectionsTs(path, others);
}

/** The part of `path` from t0 to t1 as new shapes (cutPiecesTs, in geom.wasm when in use). */
export function cutPieces(path: CutPath, t0: number, t1: number): NewShape[] {
  if (needsTs(path)) return cutPiecesTs(path, t0, t1);
  const out = wasm.call(203, [pathArg(path), t0, t1]);
  return out !== NO_WASM ? shapesOfCut(path, out) : cutPiecesTs(path, t0, t1);
}

/** `path` cut at each of the sorted parameters `hits` (splitAtAllTs, in geom.wasm when in use). */
export function splitAtAll(path: CutPath, hits: readonly number[]): NewShape[] {
  if (needsTs(path)) return splitAtAllTs(path, hits);
  const out = wasm.call(204, [pathArg(path), Float64Array.from(hits)]);
  if (out === NO_WASM) return splitAtAllTs(path, hits);
  const pieces = (out as unknown[]).flatMap((cut) => shapesOfCut(path, cut));
  if (!path.closed || hits.length !== 2 || path.kind !== "chain") return pieces;
  return pieces.map((s) => ((s.kind === "polygon" || s.kind === "polyline") && s.points.length >= 3 ? { ...s, closed: true } : s));
}

/** Where `first` (a line, or an arc's circle) meets `second`, nearest `near` (meetPointTs, in geom.wasm when in use). */
export function meetPoint(first: CutPath, second: CutPath, near: Pt): Pt | null {
  if (needsTs(first) || needsTs(second)) return meetPointTs(first, second, near);
  const out = wasm.call(205, [pathArg(first), pathArg(second), [near.x, near.y]]);
  if (out === NO_WASM) return meetPointTs(first, second, near);
  return out === null ? null : ptOf(out as number[]);
}

/** Where two lines or arcs would meet if both ran on, nearest `near` (meetExtendedTs, in geom.wasm when in use). */
export function meetExtended(first: CutPath, second: CutPath, near: Pt): Pt | null {
  if (needsTs(first) || needsTs(second)) return meetExtendedTs(first, second, near);
  const out = wasm.call(206, [pathArg(first), pathArg(second), [near.x, near.y]]);
  if (out === NO_WASM) return meetExtendedTs(first, second, near);
  return out === null ? null : ptOf(out as number[]);
}

/** `path` with one end moved to `to` (moveEndTs, in geom.wasm when in use). */
export function moveEnd(path: CutPath, end: 0 | 1, to: Pt): NewShape | null {
  if (needsTs(path)) return moveEndTs(path, end, to);
  const out = wasm.call(207, [pathArg(path), end, [to.x, to.y]]);
  if (out === NO_WASM) return moveEndTs(path, end, to);
  if (out === null) return null;
  const f = out as number[];
  if (f[0] === 0) return { kind: "line", a: ptOf([f[1]!, f[2]!]), b: ptOf([f[3]!, f[4]!]) };
  if (path.kind !== "arc") return null;
  return { kind: "arc", center: path.centre, radius: path.radius, startAngle: f[1]!, sweepAngle: f[2]! };
}

