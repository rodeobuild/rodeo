// Clips the shapes of a placed PDF page to an underlay's clip boundary (AutoCAD's PDF underlay clip,
// in world units). A line or an open path is cut where it crosses the boundary and only the parts inside
// it are kept; a filled or closed shape is cut to the boundary (with Sutherland-Hodgman for a convex
// boundary, polygon-clipping otherwise) and a shape wholly outside it is dropped; a text is kept when its
// anchor is inside; a picture is kept whole when any of its corners or boundary points is inside, since
// the picture itself is not cut here. The boundary is even-odd: a boundary whose list runs round a page
// frame and back round an inner outline shows what lies between them. Pure geometry, so it runs in Node.

import polygonClipping from "polygon-clipping";
import { NO_WASM } from "@rodeo.build/format";
import type { NewShape, Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";

/** What became of one shape: kept as it was, cut into parts, kept whole although partly outside, or dropped. */
export type ClipOutcome = "kept" | "cut" | "kept whole" | "dropped";

export interface ClipResult {
  readonly parts: NewShape[];
  readonly outcome: ClipOutcome;
}

/** Flat x, y pairs of points, for the module (a plain array: the module reads numbers nested in an array, not typed arrays). */
function flatOf(pts: readonly Pt[]): number[] {
  const out = new Array<number>(2 * pts.length);
  pts.forEach((p, i) => {
    out[2 * i] = p.x;
    out[2 * i + 1] = p.y;
  });
  return out;
}

/** Even-odd: whether a point lies inside a boundary (a closed ring, the last point not repeating the first). pdf.wasm's operation 89. */
export function ringContains(ring: readonly Pt[], p: Pt): boolean {
  const got = wasm.call(89, [flatOf(ring), [p.x, p.y]]);
  return got === NO_WASM ? ringContainsTs(ring, p) : (got as boolean);
}

/** ringContains in TypeScript (the fallback, and the reference the module is checked against). */
export function ringContainsTs(ring: readonly Pt[], p: Pt): boolean {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
  }
  return on;
}

/** Whether every turn of a ring goes the same way (collinear corners allowed). pdf.wasm's operation 90. */
export function isConvexRing(ring: readonly Pt[]): boolean {
  const got = wasm.call(90, [flatOf(ring)]);
  return got === NO_WASM ? isConvexRingTs(ring) : (got as boolean);
}

/** isConvexRing in TypeScript (the fallback, and the reference the module is checked against). */
export function isConvexRingTs(ring: readonly Pt[]): boolean {
  let sign = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const c = ring[(i + 2) % n];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-12) continue;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** The parts of segment a-b inside the ring, as [t0, t1] spans in order (merged where they meet). */
function spansIn(a: Pt, b: Pt, ring: readonly Pt[]): [number, number][] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const ts = [0, 1];
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const p = ring[j];
    const q = ring[i];
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const den = dx * ey - dy * ex;
    if (den === 0) continue;
    const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / den;
    const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / den;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ts.length; i++) {
    const t0 = ts[i];
    const t1 = ts[i + 1];
    if (t1 - t0 < 1e-12) continue;
    const tm = (t0 + t1) / 2;
    if (!ringContainsTs(ring, { x: a.x + dx * tm, y: a.y + dy * tm })) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - t0) < 1e-12) last[1] = t1;
    else out.push([t0, t1]);
  }
  return out;
}

function at(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** True when a segment is kept whole (one span covering it). */
function whole(spans: [number, number][]): boolean {
  return spans.length === 1 && spans[0][0] === 0 && spans[0][1] === 1;
}

/** Sutherland-Hodgman: a polygon cut to a convex ring (any winding). */
function cutToConvex(points: readonly Pt[], ring: readonly Pt[]): Pt[] {
  const area = ring.reduce((s, p, i) => s + (p.x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * p.y), 0);
  const clip = area < 0 ? [...ring].reverse() : [...ring];
  let out: Pt[] = [...points];
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const side = (p: Pt): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const input = out;
    out = [];
    for (let k = 0; k < input.length; k++) {
      const p = input[k];
      const q = input[(k + 1) % input.length];
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) out.push(at(p, q, sp / (sp - sq)));
    }
  }
  return out.length >= 3 ? out : [];
}

/**
 * The parts of a filled ring inside a boundary that is not convex: polygon-clipping's intersection, each
 * outer ring a part. A result with a hole is null, as the hole can't be drawn as one polygon here.
 */
function cutToRing(points: readonly Pt[], ring: readonly Pt[]): Pt[][] | null {
  const toRing = (pts: readonly Pt[]): [number, number][] => pts.map((p) => [p.x, p.y]);
  const result = polygonClipping.intersection([[toRing(points)]], [[toRing(ring)]]);
  const parts: Pt[][] = [];
  for (const polygon of result) {
    if (polygon.length > 1) return null;
    parts.push(polygon[0].map(([x, y]) => ({ x, y })));
  }
  return parts;
}

/**
 * A shape cut to the boundary `ring` (world units). `convex` says whether the ring is convex (see isConvexRing).
 * pdf.wasm's operation 88 cuts a line, polygon, text or image; any other kind is kept with no call.
 */
export function clipShape(shape: NewShape, ring: readonly Pt[], convex: boolean): ClipResult {
  if (shape.kind !== "line" && shape.kind !== "polygon" && shape.kind !== "text" && shape.kind !== "image") {
    return { parts: [shape], outcome: "kept" };
  }
  const got = wasm.call(88, [shapeWire(shape), flatOf(ring), convex]);
  if (got === NO_WASM) return clipShapeTs(shape, ring, convex);
  const out = got as { parts: unknown[][]; outcome: ClipOutcome };
  // a shape kept as it was comes back as the same object, as the TypeScript gives it
  if (out.outcome === "kept" || out.outcome === "kept whole") return { parts: [shape], outcome: out.outcome };
  return { parts: out.parts.map(partOf), outcome: out.outcome };
}

/** A shape as the module reads it: ["line", ax, ay, bx, by], ["polygon", closed, flat points], ["text", x, y], ["image", x0, y0, x1, y1]. */
function shapeWire(s: NewShape): unknown[] {
  if (s.kind === "line") return ["line", s.a.x, s.a.y, s.b.x, s.b.y];
  if (s.kind === "polygon") return ["polygon", s.closed, flatOf(s.points)];
  if (s.kind === "text") return ["text", s.at.x, s.at.y];
  if (s.kind === "image") return ["image", s.x0, s.y0, s.x1, s.y1];
  return [s.kind];
}

/** A cut part the module gives back, as the TypeScript's NewShape. */
function partOf(p: unknown[]): NewShape {
  if (p[0] === "line") return { kind: "line", a: { x: p[1] as number, y: p[2] as number }, b: { x: p[3] as number, y: p[4] as number } };
  const flat = p[2] as number[];
  const points: Pt[] = [];
  for (let i = 0; i < flat.length; i += 2) points.push({ x: flat[i], y: flat[i + 1] });
  return { kind: "polygon", points, closed: p[1] as boolean };
}

/** clipShape in TypeScript (the fallback, and the reference the module is checked against). */
export function clipShapeTs(shape: NewShape, ring: readonly Pt[], convex: boolean): ClipResult {
  switch (shape.kind) {
    case "line": {
      const spans = spansIn(shape.a, shape.b, ring);
      if (spans.length === 0) return { parts: [], outcome: "dropped" };
      if (whole(spans)) return { parts: [shape], outcome: "kept" };
      return { parts: spans.map(([t0, t1]): NewShape => ({ kind: "line", a: at(shape.a, shape.b, t0), b: at(shape.a, shape.b, t1) })), outcome: "cut" };
    }
    case "polygon": {
      const pts = shape.points;
      const n = pts.length;
      if (!shape.closed) {
        // an open path: each of its segments is cut, the parts kept as lines
        const lines: NewShape[] = [];
        let all = true;
        for (let i = 0; i + 1 < n; i++) {
          const spans = spansIn(pts[i], pts[i + 1], ring);
          if (!whole(spans)) all = false;
          for (const [t0, t1] of spans) lines.push({ kind: "line", a: at(pts[i], pts[i + 1], t0), b: at(pts[i], pts[i + 1], t1) });
        }
        if (lines.length === 0) return { parts: [], outcome: "dropped" };
        return all ? { parts: [shape], outcome: "kept" } : { parts: lines, outcome: "cut" };
      }
      // a filled or closed shape: crossing the boundary's edges or not
      let crosses = false;
      for (let i = 0; i < n && !crosses; i++) {
        for (let k = 0; k < ring.length && !crosses; k++) {
          if (segmentsMeet(pts[i], pts[(i + 1) % n], ring[k], ring[(k + 1) % ring.length])) crosses = true;
        }
      }
      if (!crosses) {
        if (ringContainsTs(ring, pts[0])) return { parts: [shape], outcome: "kept" };
        // the boundary may lie wholly inside the shape: then what shows is the boundary itself
        if (ringContainsTs(pts, ring[0])) return { parts: [{ kind: "polygon", points: [...ring], closed: true }], outcome: "cut" };
        return { parts: [], outcome: "dropped" };
      }
      if (convex) {
        const cut = cutToConvex(pts, ring);
        if (cut.length === 0) return { parts: [], outcome: "dropped" };
        return { parts: [{ kind: "polygon", points: cut, closed: true }], outcome: "cut" };
      }
      const cut = cutToRing(pts, ring);
      if (cut === null) return { parts: [shape], outcome: "kept whole" };
      if (cut.length === 0) return { parts: [], outcome: "dropped" };
      return { parts: cut.map((points): NewShape => ({ kind: "polygon", points, closed: true })), outcome: "cut" };
    }
    case "text":
      return ringContainsTs(ring, shape.at) ? { parts: [shape], outcome: "kept" } : { parts: [], outcome: "dropped" };
    case "image": {
      const corners = [
        { x: shape.x0, y: shape.y0 },
        { x: shape.x1, y: shape.y0 },
        { x: shape.x1, y: shape.y1 },
        { x: shape.x0, y: shape.y1 },
      ];
      const touches = corners.some((p) => ringContainsTs(ring, p)) || ring.some((p) => p.x >= shape.x0 && p.x <= shape.x1 && p.y >= shape.y0 && p.y <= shape.y1);
      return touches ? { parts: [shape], outcome: "kept whole" } : { parts: [], outcome: "dropped" };
    }
    default:
      return { parts: [shape], outcome: "kept" };
  }
}

/** Whether two segments cross or touch. */
function segmentsMeet(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a);
  const d2 = o(c, d, b);
  const d3 = o(a, b, c);
  const d4 = o(a, b, d);
  return (d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0);
}
