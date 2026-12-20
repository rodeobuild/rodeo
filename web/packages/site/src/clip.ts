// Trims the OpenStreetMap features to the chosen area. Overpass answers with every way that
// touches the box, whole: a river or a long road can run on for kilometres past it. Areas
// (water, green space, with their holes) and lines (a road along its middle) are cut at the box's
// edge; buildings stay whole, since half a
// building is no use as context; trees, facilities and labels outside it are dropped. Which
// buildings and points are the area's own can be decided by `owns` (by latitude and longitude, so
// two areas side by side share out the buildings on their edge, and one drawn over an earlier
// import leaves out what that brought in).

import polygonClipping, { type Pair, type Polygon } from "polygon-clipping";
import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import type { SiteFeature, SiteGeom } from "./model.ts";
import { polygonCentroid } from "./shapes.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { wasm } from "./wasm.ts";

export interface Rect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

function inside(r: Rect, p: Pt): boolean {
  return p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
}

/** A polygon cut to the rectangle (Sutherland–Hodgman), or null when nothing of it is inside (in site.wasm when in use). */
export function clipPolygon(points: readonly Pt[], r: Rect): Pt[] | null {
  const out = wasm.call(301, [flatPts2(points), [r.x0, r.y0, r.x1, r.y1]]);
  return out !== NO_WASM ? (out as Pt[] | null) : clipPolygonTs(points, r);
}

/** clipPolygon, in TypeScript. */
export function clipPolygonTs(points: readonly Pt[], r: Rect): Pt[] | null {
  type Edge = { in: (p: Pt) => boolean; cut: (a: Pt, b: Pt) => Pt };
  const atX = (x: number) => (a: Pt, b: Pt): Pt => ({ x, y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) });
  const atY = (y: number) => (a: Pt, b: Pt): Pt => ({ x: a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y), y });
  const edges: Edge[] = [
    { in: (p) => p.x >= r.x0, cut: atX(r.x0) },
    { in: (p) => p.x <= r.x1, cut: atX(r.x1) },
    { in: (p) => p.y >= r.y0, cut: atY(r.y0) },
    { in: (p) => p.y <= r.y1, cut: atY(r.y1) },
  ];
  let out: Pt[] = [...points];
  for (const e of edges) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length];
      const b = src[i];
      if (e.in(b)) {
        if (!e.in(a)) out.push(e.cut(a, b));
        out.push(b);
      } else if (e.in(a)) {
        out.push(e.cut(a, b));
      }
    }
    if (out.length === 0) return null;
  }
  return out.length >= 3 ? out : null;
}

/** The parts of a line inside the rectangle (Liang–Barsky per segment), each as its own line (in site.wasm when in use). */
export function clipPolyline(points: readonly Pt[], r: Rect): Pt[][] {
  const out = wasm.call(302, [flatPts2(points), [r.x0, r.y0, r.x1, r.y1]]);
  return out !== NO_WASM ? (out as Pt[][]) : clipPolylineTs(points, r);
}

/** clipPolyline, in TypeScript. */
export function clipPolylineTs(points: readonly Pt[], r: Rect): Pt[][] {
  const pieces: Pt[][] = [];
  let current: Pt[] = [];
  const close = (): void => {
    if (current.length >= 2) pieces.push(current);
    current = [];
  };
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let t0 = 0;
    let t1 = 1;
    let hit = true;
    for (const [p, q] of [
      [-dx, a.x - r.x0],
      [dx, r.x1 - a.x],
      [-dy, a.y - r.y0],
      [dy, r.y1 - a.y],
    ] as const) {
      if (p === 0) {
        if (q < 0) hit = false;
      } else {
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
    }
    if (!hit || t0 > t1) {
      close();
      continue;
    }
    const from = t0 === 0 ? a : { x: a.x + t0 * dx, y: a.y + t0 * dy };
    const to = t1 === 1 ? b : { x: a.x + t1 * dx, y: a.y + t1 * dy };
    if (current.length === 0) current.push(from);
    current.push(to);
    // the line leaves the rectangle here: the next part inside is a new piece
    if (t1 < 1) close();
  }
  close();
  return pieces;
}

/** True when the ring's bounding box meets the rectangle. */
function ringMeets(ring: readonly Pt[], r: Rect): boolean {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of ring) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return x1 >= r.x0 && x0 <= r.x1 && y1 >= r.y0 && y0 <= r.y1;
}

/**
 * A polygon with holes cut to the rectangle: the pieces inside, each with the holes left in it (a
 * lagoon cut to the box is the water between the islands in it). Holes away from the box are not
 * looked at.
 */
export function clipPolygonWithHoles(outer: readonly Pt[], holes: readonly (readonly Pt[])[], r: Rect): { points: Pt[]; holes: Pt[][] }[] {
  const out = wasm.call(303, [flatPts2(outer), holes.map((h) => flatPts2(h)), [r.x0, r.y0, r.x1, r.y1]]);
  return out !== NO_WASM ? (out as { points: Pt[]; holes: Pt[][] }[]) : clipPolygonWithHolesTs(outer, holes, r);
}

/** clipPolygonWithHoles, in TypeScript (polygon-clipping). */
export function clipPolygonWithHolesTs(outer: readonly Pt[], holes: readonly (readonly Pt[])[], r: Rect): { points: Pt[]; holes: Pt[][] }[] {
  const ring = (pts: readonly Pt[]): Pair[] => {
    const out: Pair[] = pts.map((p) => [p.x, p.y]);
    if (out.length) out.push(out[0]);
    return out;
  };
  const back = (pairs: readonly Pair[]): Pt[] => pairs.slice(0, -1).map(([x, y]) => ({ x, y }));
  const subject: Polygon = [ring(outer), ...holes.filter((h) => h.length >= 3 && ringMeets(h, r)).map(ring)];
  const box: Polygon = [
    [
      [r.x0, r.y0],
      [r.x1, r.y0],
      [r.x1, r.y1],
      [r.x0, r.y1],
      [r.x0, r.y0],
    ],
  ];
  return polygonClipping
    .intersection(subject, box)
    .map(([o, ...hs]) => ({ points: back(o), holes: hs.map(back).filter((h) => h.length >= 3) }))
    .filter((piece) => piece.points.length >= 3);
}

function clipGeom(geom: SiteGeom, r: Rect, owns: (p: Pt) => boolean): SiteGeom[] {
  switch (geom.kind) {
    case "polygon": {
      if (geom.holes?.length) {
        try {
          return clipPolygonWithHoles(geom.points, geom.holes, r).map((piece) =>
            piece.holes.length ? { kind: "polygon", points: piece.points, holes: piece.holes } : { kind: "polygon", points: piece.points },
          );
        } catch {
          // polygon-clipping gave up on it: the outline alone
        }
      }
      const points = clipPolygon(geom.points, r);
      return points ? [{ kind: "polygon", points }] : [];
    }
    case "band":
      return clipPolyline(geom.points, r).map((points) => ({ ...geom, points }));
    case "polyline": {
      const pts = geom.closed && geom.points.length > 0 ? [...geom.points, geom.points[0]] : geom.points;
      // a loop that stays inside keeps its closed form
      if (pts.every((p) => inside(r, p))) return [geom];
      return clipPolyline(pts, r).map((points) => ({ kind: "polyline", points }));
    }
    case "circle":
    case "label":
      return inside(r, geom.at) && owns(geom.at) ? [geom] : [];
  }
}

/**
 * The features cut to the rectangle (world millimetres). A building is kept whole when its centre
 * is in the rectangle and `owns` it; a point when it is in the rectangle and `owns` it.
 */
export function clipFeatures(features: readonly SiteFeature[], r: Rect, owns: (p: Pt) => boolean = () => true): SiteFeature[] {
  const out: SiteFeature[] = [];
  for (const f of features) {
    if (f.cat === "buildings") {
      const g = f.geom;
      const centre = g.kind === "polygon" ? polygonCentroid(g.points) : g.kind === "polyline" || g.kind === "band" ? g.points[0] : g.at;
      if (centre && inside(r, centre) && owns(centre)) out.push(f);
      continue;
    }
    for (const geom of clipGeom(f.geom, r, owns)) out.push({ ...f, geom });
  }
  return out;
}
