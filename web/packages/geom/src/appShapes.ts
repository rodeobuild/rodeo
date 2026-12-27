// Per-shape derived data that is plain maths: bounds, grip handles, snap points and vertex edits. No canvas here:
// the Path2D outlines are in shapePaths.ts.

import { arcBounds, textCorners, TEXT_LINE_HEIGHT, type BBox, type NewShape, type Pt, type Shape, type TextFrame, type VertexKind } from "@rodeo.build/vwx";
import { bboxOfPoints, degToRad, dist, ellipsePoints } from "./geom.ts";
import { NO_WASM } from "@rodeo.build/format";
import { FAST_PTS, flatPts, keptFlat, ptsOfFlat, ptsOfKept } from "./flatPoints.ts";
import { wasm } from "./wasm.ts";

export function arcRadii(shape: Shape): { rx: number; ry: number } | null {
  if (shape.rx === undefined) return null;
  return { rx: shape.rx, ry: shape.ry ?? shape.rx };
}

export function isFullArc(shape: Shape): boolean {
  return Math.abs(shape.sweepAngle ?? 360) >= 360;
}

/** Shapes whose interior can be filled and that count as closed for hit tests. */
export function isClosedShape(shape: Shape): boolean {
  if (shape.kind === "arc") return isFullArc(shape);
  return shape.kind === "rect" || shape.closed;
}

/**
 * Shapes that paint their fill: closed ones, and open polygons and polylines, which Vectorworks
 * fills as if their ends were joined (the joining edge has no pen). A plug-in's outline often is one.
 */
export function fillsShape(shape: Shape): boolean {
  return isClosedShape(shape) || ((shape.kind === "polygon" || shape.kind === "polyline") && shape.points.length > 2);
}

/**
 * The box round what a shape draws, which fitting, culling, picking and selecting go by. An arc's
 * is round the part it draws: its record's own box (shape.bbox) is its whole ellipse's.
 */
export function shapeBBox(shape: Shape): BBox | null {
  if (shape.kind === "arc" && !isFullArc(shape)) return arcBounds(shape) ?? shape.bbox;
  if (shape.bbox) return shape.bbox;
  if (shape.kind === "arc") return arcBounds(shape);
  if (shape.kind === "text") return textBoxOf(shape);
  return bboxOfPoints(shape.points);
}

/** Average width of a character, in text sizes (an estimate: a text with no stored box has no font to measure). */
const TEXT_CHAR_WIDTH = 0.6;

/**
 * The box of a text with no stored box, estimated from its anchor, size, angle and justification: its lines are
 * estimated at TEXT_CHAR_WIDTH a character, and set out as Vectorworks sets text. Null for text with no anchor or size.
 */
export function textBoxOf(shape: Shape): BBox | null {
  const size = shape.textSize;
  if (!shape.anchor || !shape.text || !(size !== undefined && size > 0)) return null;
  const lines = shape.text.split(/\r\n|\r|\n/);
  const longest = Math.max(...lines.map((l) => l.length));
  const rad = ((shape.textAngle ?? 0) * Math.PI) / 180;
  const frame: TextFrame = {
    o: shape.anchor,
    u: { x: Math.cos(rad), y: Math.sin(rad) },
    hAlign: shape.hAlign ?? 1,
    vAlign: shape.vAlign ?? 1,
    size,
    lines: lines.length,
    w: longest * TEXT_CHAR_WIDTH * size,
    h: lines.length * TEXT_LINE_HEIGHT * size,
  };
  return bboxOfPoints(textCorners(frame));
}

/**
 * The edges of a polygon that run along an edge in the opposite direction: the bridges Clip Surface
 * and its kin join a hole to the outline by, walked there and back. They fill as nothing and must
 * not be stroked as a line. Null when it has none.
 */
export function bridgeEdges(shape: Shape): number[] | null {
  const n = shape.points.length;
  if (shape.kind !== "polygon" || n < 8 || n > 20000) return null;
  // routed to the module (op 1101); the edges' keys compare as their numbers do
  const out = wasm.call(1101, [flatPts(shape.points)]);
  if (out === NO_WASM) return bridgeEdgesTs(shape);
  return out as number[] | null;
}

/** bridgeEdges' TypeScript body. */
export function bridgeEdgesTs(shape: Shape): number[] | null {
  const pts = shape.points;
  const n = pts.length;
  if (shape.kind !== "polygon" || n < 8 || n > 20000) return null;
  const key = (a: Pt, b: Pt): string => `${a.x},${a.y}>${b.x},${b.y}`;
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i++) seen.set(key(pts[i], pts[(i + 1) % n]), i);
  let out: number[] | null = null;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (seen.has(key(b, a))) (out ??= []).push(i);
  }
  return out;
}

interface ControlVertex {
  readonly p: Pt;
  readonly kind: VertexKind;
  readonly radius: number;
}

/** A polygon's or polyline's own vertices: a polyline's as stored (its curves unflattened), a polygon's corners. */
function controlsOf(shape: Shape): ControlVertex[] {
  if (shape.kind === "polyline" && shape.vertices) return shape.vertices.slice();
  return shape.points.map((p) => ({ p, kind: "corner", radius: 0 }));
}

/** Polygon or polyline geometry with these vertices, kinds and radii kept. */
function withControls(shape: Shape, verts: readonly ControlVertex[]): NewShape {
  if (shape.kind !== "polyline") return { kind: "polygon", points: verts.map((v) => v.p), closed: shape.closed };
  return polylineOf(verts, shape.closed);
}

function polylineOf(verts: readonly ControlVertex[], closed: boolean): NewShape {
  return { kind: "polyline", points: verts.map((v) => v.p), closed, vertices: verts.map((v) => v.kind), radii: verts.map((v) => v.radius) };
}

/** Reshape grips: every one can be dragged with reshape(). Text, images and
 *  rotated rectangles have none (they are moved, not reshaped). A polyline's
 *  grips are its own vertices, not points along its curves. */
export function handlesOf(shape: Shape): Pt[] {
  switch (shape.kind) {
    case "line":
    case "polygon":
      return shape.points.slice();
    case "polyline":
      return controlsOf(shape).map((v) => v.p);
    case "rect":
      return isAxisAligned(shape.points) ? shape.points.slice() : [];
    case "arc": {
      // centre, plus a radius grip at mid-sweep (angle 0 on a full circle); an
      // ellipse has a grip on each axis instead
      const c = shape.center;
      const r = arcRadii(shape);
      if (!c || !r) return [];
      if (r.rx !== r.ry) return [c, { x: c.x + r.rx, y: c.y }, { x: c.x, y: c.y + r.ry }];
      const a = degToRad(isFullArc(shape) ? 0 : (shape.startAngle ?? 0) + (shape.sweepAngle ?? 0) / 2);
      return [c, { x: c.x + r.rx * Math.cos(a), y: c.y + r.rx * Math.sin(a) }];
    }
    default:
      return [];
  }
}

/** The points an edge runs between: a polyline's own vertices, else the points (controlsOf's points, without its objects). */
function edgePointsOf(shape: Shape): readonly Pt[] {
  if (shape.kind === "polyline" && shape.vertices) return shape.vertices.map((v) => v.p);
  return shape.points;
}

/** edgesOf's answer buffer on the fast lane: an edge per point at most, so two numbers a point for up to FAST_PTS points. */
const EDGE_OUT = new Float64Array(2 * FAST_PTS);

/** Midpoint of each polygon/polyline edge, edge i running from point i to i + 1. */
export function edgesOf(shape: Shape): Pt[] {
  if (shape.kind !== "polygon" && shape.kind !== "polyline") return [];
  const pts = edgePointsOf(shape);
  const n = pts.length;
  if (n <= FAST_PTS) {
    // the fast lane (op 1102 in app_maths.rs): `closed` (1 or 0), then the points; the midpoints come back flat
    const IN = keptFlat(2 * n + 1);
    IN[0] = shape.closed ? 1 : 0;
    for (let i = 0; i < n; i++) {
      IN[2 * i + 1] = pts[i]!.x;
      IN[2 * i + 2] = pts[i]!.y;
    }
    const k = wasm.fastInto(1102, IN, EDGE_OUT);
    if (k < 0) return edgesOfTs(shape);
    return ptsOfKept(EDGE_OUT, k);
  }
  // routed to the module (op 1102): the midpoints of the edges, flat
  const mids = wasm.call(1102, [flatPts(pts), Boolean(shape.closed)]);
  if (mids === NO_WASM) return edgesOfTs(shape);
  return ptsOfFlat(mids as Float64Array);
}

/** edgesOf's TypeScript body. */
export function edgesOfTs(shape: Shape): Pt[] {
  if (shape.kind !== "polygon" && shape.kind !== "polyline") return [];
  const pts = edgePointsOf(shape);
  const n = shape.closed ? pts.length : pts.length - 1;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    out.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  return out;
}

/**
 * Geometry with a new vertex `to` on edge `edge` (an index into Geom.edges), of `kind`: a
 * polygon given a curved one becomes a polyline.
 */
export function insertVertex(shape: Shape, edge: number, to: Pt, kind: VertexKind = "corner"): NewShape | null {
  if (shape.kind !== "polygon" && shape.kind !== "polyline") return null;
  if (edge < 0 || edge >= edgesOf(shape).length) return null;
  const verts = controlsOf(shape);
  verts.splice(edge + 1, 0, { p: to, kind, radius: 0 });
  return kind === "corner" ? withControls(shape, verts) : polylineOf(verts, shape.closed);
}

/** Geometry without vertex `index`, or null when too few would be left. */
export function deleteVertex(shape: Shape, index: number): NewShape | null {
  if (index < 0 || index >= handlesOf(shape).length) return null;
  return deleteVertices(shape, new Set([index]));
}

/** Geometry without the vertices `indices`, or null when too few would be left. */
export function deleteVertices(shape: Shape, indices: ReadonlySet<number>): NewShape | null {
  if (shape.kind !== "polygon" && shape.kind !== "polyline") return null;
  const all = controlsOf(shape);
  // routed to the module (op 1104): the indexes left, in order, so the vertices keep their objects
  const kept = wasm.call(1104, [all.length, [...indices]]);
  if (kept === NO_WASM) return deleteVerticesTs(shape, indices);
  const verts = (kept as number[]).map((i) => all[i]!);
  if (verts.length < (shape.closed ? 3 : 2)) return null;
  return withControls(shape, verts);
}

/** deleteVertices' TypeScript body. */
export function deleteVerticesTs(shape: Shape, indices: ReadonlySet<number>): NewShape | null {
  if (shape.kind !== "polygon" && shape.kind !== "polyline") return null;
  const verts = controlsOf(shape).filter((_, i) => !indices.has(i));
  if (verts.length < (shape.closed ? 3 : 2)) return null;
  return withControls(shape, verts);
}

/** Polyline geometry with vertex `index` made `kind`, an arc's radius left to fit: a polygon becomes a polyline. */
export function setVertexKind(shape: Shape, index: number, kind: VertexKind): NewShape | null {
  if (shape.kind !== "polygon" && shape.kind !== "polyline") return null;
  const verts = controlsOf(shape);
  if (index < 0 || index >= verts.length) return null;
  verts[index] = { ...verts[index], kind, radius: 0 };
  return polylineOf(verts, shape.closed);
}

/** Geometry with the vertices `indices` (entries of Geom.handles) moved by `d`: lines, polygons and polylines. */
export function moveVertices(shape: Shape, indices: ReadonlySet<number>, d: Pt): NewShape | null {
  // a line is two points, kept in TypeScript; polygons and polylines go to the module (op 1103)
  if (shape.kind !== "polygon" && shape.kind !== "polyline") return moveVerticesTs(shape, indices, d);
  const verts = controlsOf(shape);
  // the moved points come back flat, and the others keep their objects
  const moved = wasm.call(1103, [flatPts(verts.map((v) => v.p)), [...indices], d.x, d.y]);
  if (moved === NO_WASM) return moveVerticesTs(shape, indices, d);
  const m = moved as Float64Array;
  return withControls(shape, verts.map((v, i) => ({ ...v, p: indices.has(i) ? { x: m[2 * i]!, y: m[2 * i + 1]! } : v.p })));
}

/** moveVertices' TypeScript body. */
export function moveVerticesTs(shape: Shape, indices: ReadonlySet<number>, d: Pt): NewShape | null {
  const at = (p: Pt, i: number): Pt => (indices.has(i) ? { x: p.x + d.x, y: p.y + d.y } : p);
  if (shape.kind === "line") {
    const [a, b] = shape.points;
    return a && b ? { kind: "line", a: at(a, 0), b: at(b, 1) } : null;
  }
  if (shape.kind !== "polygon" && shape.kind !== "polyline") return null;
  return withControls(shape, controlsOf(shape).map((v, i) => ({ ...v, p: at(v.p, i) })));
}

function isAxisAligned(pts: readonly Pt[]): boolean {
  if (pts.length !== 4) return false;
  const b = bboxOfPoints(pts);
  if (!b) return false;
  const eps = 1e-9 * Math.max(1, b.x1 - b.x0, b.y1 - b.y0);
  const same = (u: number, v: number) => Math.abs(u - v) <= eps;
  const [p0, p1, p2, p3] = pts;
  const a = same(p0.y, p1.y) && same(p1.x, p2.x) && same(p2.y, p3.y) && same(p3.x, p0.x);
  const b2 = same(p0.x, p1.x) && same(p1.y, p2.y) && same(p2.x, p3.x) && same(p3.y, p0.y);
  return a || b2;
}

/**
 * Geometry after dragging grip `index` of `shape` (an entry of Geom.handles)
 * to `to`, or null when that grip can't reshape the shape: text, images and
 * rotated rectangles are moved, not reshaped.
 */
export function reshape(shape: Shape, index: number, to: Pt): NewShape | null {
  switch (shape.kind) {
    case "line": {
      const [a, b] = shape.points;
      if (!a || !b || index > 1) return null;
      return index === 0 ? { kind: "line", a: to, b } : { kind: "line", a, b: to };
    }
    case "polygon":
    case "polyline": {
      const verts = controlsOf(shape);
      if (index >= verts.length) return null;
      verts[index] = { ...verts[index], p: to };
      return withControls(shape, verts);
    }
    case "rect": {
      const box = reshapeRectBox(shape.points, index, to);
      return box ? { kind: "rect", x0: box[0], y0: box[1], x1: box[2], y1: box[3] } : null;
    }
    case "arc": {
      const c = shape.center;
      const r = arcRadii(shape);
      if (!c || !r) return null;
      const startAngle = shape.startAngle ?? 0;
      const sweepAngle = shape.sweepAngle ?? 360;
      const m = reshapeArcMath(index, to, c, r.rx, r.ry);
      if (!m) return null;
      const centre = { x: m[1], y: m[2] };
      if (m[0] === 1) return { kind: "arc", center: centre, radius: m[3], radiusY: m[4], startAngle, sweepAngle };
      return { kind: "arc", center: centre, radius: m[3], startAngle, sweepAngle };
    }
    default:
      return null;
  }
}

/**
 * The box a corner drag of grip `index` makes on an axis-aligned rectangle: [x0, y0, x1, y1], or null (routed to the module,
 * op 1105, the rectangle's maths in rust/src/app_maths.rs).
 */
export function reshapeRectBox(points: readonly Pt[], index: number, to: Pt): number[] | null {
  if (points.length !== 4) return reshapeRectBoxTs(points, index, to);
  RECT_IN[0] = points[0]!.x;
  RECT_IN[1] = points[0]!.y;
  RECT_IN[2] = points[1]!.x;
  RECT_IN[3] = points[1]!.y;
  RECT_IN[4] = points[2]!.x;
  RECT_IN[5] = points[2]!.y;
  RECT_IN[6] = points[3]!.x;
  RECT_IN[7] = points[3]!.y;
  RECT_IN[8] = index;
  RECT_IN[9] = to.x;
  RECT_IN[10] = to.y;
  const k = wasm.fastInto(1105, RECT_IN, RECT_OUT);
  if (k < 0) return reshapeRectBoxTs(points, index, to);
  return k === 0 ? null : [RECT_OUT[0]!, RECT_OUT[1]!, RECT_OUT[2]!, RECT_OUT[3]!];
}
/** reshapeRectBox's eleven numbers and four answers for the fast lane, kept from call to call. */
const RECT_IN = new Float64Array(11);
const RECT_OUT = new Float64Array(4);
export function reshapeRectBoxTs(points: readonly Pt[], index: number, to: Pt): number[] | null {
  if (!isAxisAligned(points)) return null;
  const opp = points[(index + 2) % 4];
  if (!opp || to.x === opp.x || to.y === opp.y) return null;
  return [Math.min(opp.x, to.x), Math.min(opp.y, to.y), Math.max(opp.x, to.x), Math.max(opp.y, to.y)];
}

/**
 * The arc's reshape maths (routed to the module, op 1106): [mode, centre x, centre y, radius, radiusY], or null. Mode 1 is an
 * ellipse, mode 2 a circle dragged by its centre, mode 3 a circle dragged by its rim.
 */
export function reshapeArcMath(index: number, to: Pt, c: Pt, rx: number, ry: number): number[] | null {
  ARC_IN[0] = index;
  ARC_IN[1] = to.x;
  ARC_IN[2] = to.y;
  ARC_IN[3] = c.x;
  ARC_IN[4] = c.y;
  ARC_IN[5] = rx;
  ARC_IN[6] = ry;
  const k = wasm.fastInto(1106, ARC_IN, ARC_OUT);
  if (k < 0) return reshapeArcMathTs(index, to, c, rx, ry);
  return k === 0 ? null : Array.from(ARC_OUT.subarray(0, k));
}
/** reshapeArcMath's seven numbers and five answers for the fast lane, kept from call to call. */
const ARC_IN = new Float64Array(7);
const ARC_OUT = new Float64Array(5);
export function reshapeArcMathTs(index: number, to: Pt, c: Pt, rx: number, ry: number): number[] | null {
  if (rx !== ry) {
    // grips: centre, then the x and y axis ends
    const nrx = index === 1 ? Math.abs(to.x - c.x) : rx;
    const nry = index === 2 ? Math.abs(to.y - c.y) : ry;
    if (index > 2 || !(nrx > 0 && nry > 0)) return null;
    const centre = index === 0 ? to : c;
    return [1, centre.x, centre.y, nrx, nry];
  }
  if (index === 0) return [2, to.x, to.y, rx, 0];
  const radius = dist(c, to);
  return radius > 0 ? [3, c.x, c.y, radius, 0] : null;
}

/** Text lines split on CR, LF or CRLF. */
export function textLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

const OUTLINE_STEPS = 96;

/** The points a shape's outline runs through; a turned text's are those of the box inside its bounds. */
export function outlineOf(shape: Shape, bbox: BBox | null): Pt[] {
  if (shape.kind === "arc" && shape.center && shape.rx !== undefined) {
    return ellipsePoints(shape.center, shape.rx, shape.ry ?? shape.rx, shape.startAngle ?? 0, shape.sweepAngle ?? 360, OUTLINE_STEPS);
  }
  if (shape.points.length > 0) return shape.points;
  if (!bbox) return [];
  const corners = (): Pt[] => [
    { x: bbox.x0, y: bbox.y0 },
    { x: bbox.x1, y: bbox.y0 },
    { x: bbox.x1, y: bbox.y1 },
    { x: bbox.x0, y: bbox.y1 },
  ];
  const a = ((shape.textAngle ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  // at 45° the bounds don't say the box's shape, so the bounds stand for it
  if (shape.kind !== "text" || a === 0 || Math.abs(c - s) < 0.01) return corners();
  const W = bbox.x1 - bbox.x0;
  const H = bbox.y1 - bbox.y0;
  const w = (W * c - H * s) / (c * c - s * s);
  const h = (H * c - W * s) / (c * c - s * s);
  const mid = { x: (bbox.x0 + bbox.x1) / 2, y: (bbox.y0 + bbox.y1) / 2 };
  const u = { x: (Math.cos(a) * w) / 2, y: (Math.sin(a) * w) / 2 };
  const v = { x: (-Math.sin(a) * h) / 2, y: (Math.cos(a) * h) / 2 };
  return [
    { x: mid.x - u.x - v.x, y: mid.y - u.y - v.y },
    { x: mid.x + u.x - v.x, y: mid.y + u.y - v.y },
    { x: mid.x + u.x + v.x, y: mid.y + u.y + v.y },
    { x: mid.x - u.x + v.x, y: mid.y - u.y + v.y },
  ];
}

/**
 * Points that snap candidates are drawn from: vertices, segment midpoints, arc centre and ends. The segments' midpoints
 * come from the module (op 1102); the rest is snapPointsOfTs.
 */
export function snapPointsOf(shape: Shape): Pt[] {
  if (shape.kind === "text" || shape.kind === "image" || shape.kind === "arc") return snapPointsOfTs(shape);
  const pts = shape.points;
  const mids = wasm.call(1102, [flatPts(pts), Boolean(isClosedShape(shape))]);
  if (mids === NO_WASM) return snapPointsOfTs(shape);
  const out: Pt[] = [];
  for (const p of pts) out.push(p);
  for (const m of ptsOfFlat(mids as Float64Array)) out.push(m);
  return out;
}

/** snapPointsOf's TypeScript body. */
export function snapPointsOfTs(shape: Shape): Pt[] {
  const out: Pt[] = [];
  if (shape.kind === "text" || shape.kind === "image") return out;
  if (shape.kind === "arc") {
    const c = shape.center;
    const r = arcRadii(shape);
    if (!c || !r) return out;
    out.push(c);
    if (!isFullArc(shape)) {
      const start = degToRad(shape.startAngle ?? 0);
      const end = start + degToRad(shape.sweepAngle ?? 0);
      out.push({ x: c.x + r.rx * Math.cos(start), y: c.y + r.ry * Math.sin(start) });
      out.push({ x: c.x + r.rx * Math.cos(end), y: c.y + r.ry * Math.sin(end) });
    }
    return out;
  }
  const pts = shape.points;
  for (const p of pts) out.push(p);
  const closed = isClosedShape(shape);
  const segCount = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    out.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  return out;
}
