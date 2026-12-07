// Clip regions for import/emf.ts. A clip is a region of the page in points (y up), a polygon set that
// the records SelectClipRgn, IntersectClipRect, ExcludeClipRect, OffsetClipRgn and SelectClipPath
// build up with GDI's modes (AND, OR, XOR, DIFF and COPY). A fill is cut to the region as polygons,
// with polygon-clipping (the library the wall cuts use); a stroke is cut to the pieces of its lines
// inside the region. Nothing here knows about records: the reader calls these with page points.

import polygonClipping, { type MultiPolygon, type Pair } from "polygon-clipping";
import type { Pt } from "../core/types.ts";
import type { PdfSubpath } from "./pdf.ts";

export type Region = MultiPolygon;

/** GDI's combine modes for a clip: AND (intersect), OR (union), XOR, DIFF (the new shape taken away) and COPY (replace). */
export type ClipOp = "and" | "or" | "xor" | "diff" | "copy";

/** A region the size of the page and beyond: where nothing clips yet, for the modes that need a whole plane. */
const WHOLE: Region = [
  [
    [
      [-1e7, -1e7],
      [1e7, -1e7],
      [1e7, 1e7],
      [-1e7, 1e7],
      [-1e7, -1e7],
    ],
  ],
];

/** The distinct points of a ring, as polygon-clipping takes it (closed, and at least three corners). */
function ringOf(points: readonly Pt[]): Pair[] | null {
  const distinct = points.filter((p, k) => k === 0 || Math.abs(p.x - points[k - 1].x) > 1e-9 || Math.abs(p.y - points[k - 1].y) > 1e-9);
  if (distinct.length < 3) return null;
  const ring: Pair[] = distinct.map((p) => [p.x, p.y]);
  ring.push([distinct[0].x, distinct[0].y]);
  return ring;
}

/** A region of one rectangle (its corners in any order, the page's points). */
export function rectRegion(corners: readonly Pt[]): Region {
  const ring = ringOf(corners);
  return ring ? [[ring]] : [];
}

/** The region of a path's figures: their even-odd area (each figure a ring, nested rings are holes). */
export function pathRegion(figures: readonly (readonly Pt[])[]): Region {
  let out: Region = [];
  for (const f of figures) {
    const ring = ringOf(f);
    if (!ring) continue;
    try {
      out = polygonClipping.xor(out, [[ring]]);
    } catch {
      // a figure polygon-clipping can't take adds nothing to the clip
    }
  }
  return out;
}

/** The union of rectangles (a region's rectangles, from RGNDATA). */
export function rectsRegion(rects: readonly (readonly Pt[])[]): Region {
  let out: Region = [];
  for (const r of rects) {
    const ring = ringOf(r);
    if (!ring) continue;
    try {
      out = polygonClipping.union(out, [[ring]]);
    } catch {
      // a rectangle polygon-clipping can't take adds nothing
    }
  }
  return out;
}

/**
 * The clip after `op` combines it with `shape`. `current` is null when nothing clips yet (every point
 * is inside). If the operation can't be computed, the clip stays as it was.
 */
export function combine(current: Region | null, op: ClipOp, shape: Region): Region | null {
  if (op === "copy") return shape;
  if (current === null) {
    if (op === "and") return shape;
    if (op === "or") return null;
  }
  const base = current ?? WHOLE;
  try {
    if (op === "and") return polygonClipping.intersection(base, shape);
    if (op === "or") return polygonClipping.union(base, shape);
    if (op === "xor") return polygonClipping.xor(base, shape);
    return polygonClipping.difference(base, shape);
  } catch {
    return current;
  }
}

/** The region moved by (dx, dy) points. */
export function moveRegion(r: Region, dx: number, dy: number): Region {
  return r.map((poly) => poly.map((ring) => ring.map(([x, y]): Pair => [x + dx, y + dy])));
}

/** The box round a region, or null when it is empty. */
export function regionBox(r: Region): { x0: number; y0: number; x1: number; y1: number } | null {
  let box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  for (const poly of r)
    for (const ring of poly)
      for (const [x, y] of ring) {
        if (!box) box = { x0: x, y0: y, x1: x, y1: y };
        else {
          box.x0 = Math.min(box.x0, x);
          box.y0 = Math.min(box.y0, y);
          box.x1 = Math.max(box.x1, x);
          box.y1 = Math.max(box.y1, y);
        }
      }
  return box;
}

/** Every edge of a region, as pairs of corners. */
function edgesOf(r: Region): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  for (const poly of r)
    for (const ring of poly)
      for (let k = 0; k + 1 < ring.length; k++) out.push([{ x: ring[k][0], y: ring[k][1] }, { x: ring[k + 1][0], y: ring[k + 1][1] }]);
  return out;
}

/** Whether a point is inside a region: an odd number of its edges lie to its right (holes come out right). */
function inside(edges: readonly [Pt, Pt][], p: Pt): boolean {
  let hit = false;
  for (const [a, b] of edges) {
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** The fraction t along a→b where it crosses c→d, when both lie within their segments. */
function crossing(a: Pt, b: Pt, c: Pt, d: Pt): number | null {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const denom = r.x * s.y - r.y * s.x;
  if (Math.abs(denom) < 1e-12) return null;
  const qp = { x: c.x - a.x, y: c.y - a.y };
  const t = (qp.x * s.y - qp.y * s.x) / denom;
  const u = (qp.x * r.y - qp.y * r.x) / denom;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

/** A filled figure cut to a region, as closed subpaths (a hole in the region is a ring of its own). */
export function clipFill(points: readonly Pt[], r: Region): PdfSubpath[] {
  const ring = ringOf(points);
  if (!ring || r.length === 0) return [];
  let cut: Region;
  try {
    cut = polygonClipping.intersection([[ring]], r);
  } catch {
    // one the library can't cut is drawn whole rather than lost
    return [{ points: [...points], closed: true }];
  }
  return cut.flatMap((poly) => poly.map((rg) => ({ points: rg.slice(0, -1).map(([x, y]) => ({ x, y })), closed: true })));
}

/** A line (an open polyline, or a closed ring) cut to a region: the pieces inside it, as open lines, or the ring whole. */
export function clipStroke(points: readonly Pt[], closed: boolean, r: Region): PdfSubpath[] {
  if (points.length < 2 || r.length === 0) return [];
  const edges = edgesOf(r);
  const segs: [Pt, Pt][] = [];
  for (let k = 0; k + 1 < points.length; k++) segs.push([points[k], points[k + 1]]);
  if (closed && points.length > 2) segs.push([points[points.length - 1], points[0]]);
  const out: PdfSubpath[] = [];
  // the line being built: empty between pieces
  let cur: Pt[] = [];
  let total = 0;
  let kept = 0;
  const flush = (): void => {
    if (cur.length > 1) out.push({ points: cur, closed: false });
    cur = [];
  };
  for (const [a, b] of segs) {
    const ts = [0, 1];
    for (const [c, d] of edges) {
      const t = crossing(a, b, c, d);
      if (t !== null) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    for (let k = 0; k + 1 < ts.length; k++) {
      const t0 = ts[k];
      const t1 = ts[k + 1];
      if (t1 - t0 < 1e-12) continue;
      total++;
      const mid = (t0 + t1) / 2;
      const m = { x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid };
      if (!inside(edges, m)) {
        flush();
        continue;
      }
      kept++;
      const p0 = { x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0 };
      const p1 = { x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 };
      const last = cur[cur.length - 1];
      if (last && Math.abs(last.x - p0.x) < 1e-9 && Math.abs(last.y - p0.y) < 1e-9) cur.push(p1);
      else {
        flush();
        cur = [p0, p1];
      }
    }
  }
  flush();
  // a ring wholly inside the region stays a ring
  if (closed && total > 0 && kept === total) return [{ points: [...points], closed: true }];
  return out;
}

/** The signed area of a ring (positive when it turns anti-clockwise in y-up axes). */
function signedArea(ring: Pair[]): number {
  let a = 0;
  for (let k = 0; k + 1 < ring.length; k++) a += ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1];
  return a / 2;
}

/**
 * The region of a path's figures under the nonzero fill rule, as far as the figures' turning directions tell: the
 * figures that turn one way are united, the ones that turn the other way are united too, and the two regions
 * are taken together without their overlap (XOR). A figure turning the same way as the rest fills its inside, and
 * one turning the other way cuts a hole, as the nonzero rule has it for nested figures and for figures that do not
 * overlap. Three or more figures overlapping with mixed turns can differ from the true winding count, and a figure
 * polygon-clipping can't take adds nothing.
 */
export function nonzeroRegion(figures: readonly (readonly Pt[])[]): Region {
  let plus: Region = [];
  let minus: Region = [];
  for (const f of figures) {
    const ring = ringOf(f);
    if (!ring) continue;
    try {
      if (signedArea(ring) >= 0) plus = polygonClipping.union(plus, [[ring]]);
      else minus = polygonClipping.union(minus, [[ring]]);
    } catch {
      // a figure polygon-clipping can't take adds nothing to the region
    }
  }
  if (minus.length === 0) return plus;
  if (plus.length === 0) return minus;
  try {
    return polygonClipping.xor(plus, minus);
  } catch {
    return plus;
  }
}

/**
 * The outline of a filled figure set cut to a region: the even-odd area of the figures (as pathRegion takes it)
 * intersected with the region, as rings (an outer ring, then its holes). Null when polygon-clipping can't cut it,
 * so the caller can draw it whole.
 */
export function cutFigures(figures: readonly (readonly Pt[])[], r: Region): Pt[][] | null {
  const shape = pathRegion(figures);
  if (r.length === 0) return [];
  if (shape.length === 0) return [];
  let cut: Region;
  try {
    cut = polygonClipping.intersection(shape, r);
  } catch {
    return null;
  }
  return cut.flatMap((poly) => poly.map((rg) => rg.slice(0, -1).map(([x, y]): Pt => ({ x, y }))));
}
