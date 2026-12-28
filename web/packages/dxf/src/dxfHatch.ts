// The outlines the DXF writer makes its HATCH, LWPOLYLINE and SPLINE entities from: a solid fill's boundary
// loops (with the bulge of each arc edge), a rounded rectangle's loop, and a smooth open polyline as one
// spline. Pure geometry, no file text, so the writer in dxf.ts can use them without a cycle.

import { fillPatternBitsTs, mixByBits } from "@rodeo.build/vwx/attrs";
import { cubicControls, outlineCurves } from "@rodeo.build/vwx/geometry";
import type { Attributes, BBox, FillMapping, GradientStop, Pt, Shape } from "@rodeo.build/vwx/types";
import type { DxfSource } from "./dxfGather.ts";
import { arcPoint } from "@rodeo.build/vwx/bounds";
import { ringsOf } from "@rodeo.build/vwx/scene3d";
import { type HatchFamily, mappingFits } from "@rodeo.build/vwx/hatchLines";

/**
 * One closed boundary: its vertices, the bulge of the arc leaving each one (0 for a straight edge, as DXF
 * has it: a bulge is the tangent of a quarter of the arc's sweep), and whether it is the outermost loop.
 */
export interface Loop {
  points: Pt[];
  bulges: number[];
  outer: boolean;
}

/** The bulge of a quarter turn: tan(90 degrees / 4). */
const QUARTER_BULGE = Math.tan(Math.PI / 8);
/** An ellipse's outline is sampled at this many points (DXF has no ellipse loop in a hatch boundary here). */
const ELLIPSE_STEPS = 64;
/** A smooth bend is written as this many arcs, end to end. */
const BEND_ARCS = 8;

/**
 * The solid colour an object's fill is drawn in, as CSS, or null when this writer can't make it solid. A
 * fill of 1 is solid in its back colour, as Vectorworks draws it. A raw pattern (a fill of more than 1) is
 * the mix of its colours by its pattern bits, the colour svg.ts and pdf.ts use for it: `pattern` says so,
 * so the writer can count it. A named hatch or gradient (negative) has no solid colour here: null.
 */
export function solidFill(doc: Pick<DxfSource, "color">, a: Attributes): { css: string; pattern: boolean } | null {
  if (a.fillPattern === 0 || !(a.fillOpacity > 0)) return null;
  if (a.fillPattern === 1) return { css: doc.color(a.fillBack), pattern: false };
  if (a.fillPattern < 0) return null;
  const bits = fillPatternBitsTs(a.fillPattern);
  const back = doc.color(a.fillBack);
  return { css: bits ? mixByBits(doc.color(a.fillFore), back, bits) : back, pattern: true };
}

/**
 * The boundary loops of a closed shape, for a solid fill: a rectangle or polygon (a polygon whose outline runs
 * out to holes and back is split into its rings), a rounded rectangle (its corner arcs as bulges), a full circle
 * (two half turns) and a full ellipse (sampled). Null for a shape with no closed outline (an open line or arc).
 */
export function fillLoops(s: Shape): Loop[] | null {
  if (s.kind === "arc") {
    const c = s.center;
    if (!c || s.rx === undefined || s.ry === undefined || Math.abs(s.sweepAngle ?? 0) < 360) return null;
    if (Math.abs(s.rx - s.ry) <= 1e-6 * Math.max(s.rx, 1)) {
      const r = Math.abs(s.rx);
      return [{ points: [{ x: c.x + r, y: c.y }, { x: c.x - r, y: c.y }], bulges: [1, 1], outer: true }];
    }
    const pts: Pt[] = [];
    for (let i = 0; i < ELLIPSE_STEPS; i++) pts.push(arcPoint(c, Math.abs(s.rx), Math.abs(s.ry), (360 * i) / ELLIPSE_STEPS));
    return [{ points: pts, bulges: pts.map(() => 0), outer: true }];
  }
  if (!s.closed || s.points.length < 3) return null;
  if ((s.kind === "polygon" || s.kind === "polyline" || s.kind === "rect") && s.roundRect) {
    const rr = roundRectLoop(s.roundRect.corners, s.roundRect.rx, s.roundRect.ry);
    if (rr) return [rr];
  }
  if (s.kind !== "rect" && s.kind !== "polygon" && s.kind !== "polyline") return null;
  const rings = ringsOf(s.points);
  const bent = rings.length === 1 ? bentLoop(s) : null;
  if (bent) return [bent];
  const areas = rings.map((r) => Math.abs(areaOf(r)));
  const largest = areas.indexOf(Math.max(...areas));
  return rings.map((r, i) => ({ points: r, bulges: r.map(() => 0), outer: i === largest }));
}

/**
 * A rounded rectangle's outline from its corners (counter-clockwise) and corner radius: at each corner, the
 * point a radius back along the edge before it, then the point a radius on along the edge after, joined by a
 * quarter turn (a bulge on the first). Null when the corners are elliptical (rx and ry differ), which a bulge
 * cannot draw, or a radius is not set.
 */
export function roundRectLoop(corners: readonly Pt[], rx: number, ry: number): Loop | null {
  if (corners.length !== 4 || !(rx > 0) || Math.abs(rx - ry) > 1e-9 * Math.max(rx, ry)) return null;
  const points: Pt[] = [];
  const bulges: number[] = [];
  for (let k = 0; k < 4; k++) {
    const c = corners[k];
    points.push(along(c, corners[(k + 3) % 4], rx), along(c, corners[(k + 1) % 4], rx));
    bulges.push(QUARTER_BULGE, 0);
  }
  return { points, bulges, outer: true };
}

/**
 * A polyline that bends as vertices and bulges (outlineCurves): an arc or a rounded corner is one bulge, and a smooth bend is
 * eight arcs, each turning as far as the bend turns over its part. Null for a polyline of straight edges only.
 */
export function bentLoop(s: Shape): Loop | null {
  const curves = outlineCurves(s);
  if (!curves) return null;
  const points: Pt[] = [];
  const bulges: number[] = [];
  const add = (p: Pt, bulge: number): void => {
    points.push(p);
    bulges.push(bulge);
  };
  let at = curves.from;
  for (const { to, quad, arc } of curves.pieces) {
    if (quad) {
      const [a, q] = [at, quad];
      // the way the bend goes at t, and the point there
      const way = (t: number): Pt => ({ x: (1 - t) * (q.x - a.x) + t * (to.x - q.x), y: (1 - t) * (q.y - a.y) + t * (to.y - q.y) });
      for (let i = 0; i < BEND_ARCS; i++) {
        const t = i / BEND_ARCS;
        const [u, v] = [way(t), way((i + 1) / BEND_ARCS)];
        const turn = Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y);
        const p = i === 0 ? a : { x: (1 - t) * (1 - t) * a.x + 2 * t * (1 - t) * q.x + t * t * to.x, y: (1 - t) * (1 - t) * a.y + 2 * t * (1 - t) * q.y + t * t * to.y };
        add(p, Math.tan(turn / 4));
      }
    } else add(at, arc ? Math.tan(arc.sweep / 4) : 0);
    at = to;
  }
  if (!s.closed || at.x !== curves.from.x || at.y !== curves.from.y) add(at, 0);
  return { points, bulges, outer: true };
}

/**
 * A smooth open polyline as the one spline Rodeo draws it as. Its bends are quadratic (a bezier vertex) or cubic
 * (a cubic vertex, with the control point cubicControls works out), each drawn between the midpoints of its
 * neighbours, which is exactly a clamped quadratic B-spline whose control polygon is the vertices: degree 2,
 * interior knots 1, 2 and so on, each once, and the ends clamped. Null when the curve is not like that: a
 * closed one, an arc, through or fillet vertex, or a smooth end (Rodeo starts those at a different point).
 */
export function smoothSpline(s: Shape): { control: Pt[]; degree: number; knots: number[] } | null {
  const v = s.vertices;
  if (s.kind !== "polyline" || s.closed || !v || v.length < 3) return null;
  const n = v.length;
  const smooth = (k: string): boolean => k === "bezier" || k === "cubic";
  if (smooth(v[0].kind) || smooth(v[n - 1].kind)) return null;
  for (let i = 1; i < n - 1; i++) if (!smooth(v[i].kind)) return null;
  const pts = v.map((x) => x.p);
  const worked = cubicControls(pts, v.map((x) => x.kind), false);
  const control = pts.map((p, i) => (i > 0 && i < n - 1 && v[i].kind === "cubic" ? (worked[i] ?? p) : p));
  // clamped: the ends repeat three times; the interior knots 1 to n-3 run once each, then n-2 three times
  const knots = [0, 0, 0];
  for (let k = 1; k <= n - 3; k++) knots.push(k);
  knots.push(n - 2, n - 2, n - 2);
  return { control, degree: 2, knots };
}

/** The point a distance d from c along the line c to `to`. */
function along(c: Pt, to: Pt, d: number): Pt {
  const len = Math.hypot(to.x - c.x, to.y - c.y) || 1;
  return { x: c.x + ((to.x - c.x) / len) * d, y: c.y + ((to.y - c.y) / len) * d };
}

/** The signed area of a polygon's points (shoelace), for telling the outermost ring of a fill. */
function areaOf(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** A named hatch's family as a DXF pattern line: its angle (degrees), the base point and offset (drawing units) and its dashes. */
export interface PatternLineDxf {
  angle: number;
  base: Pt;
  offset: Pt;
  /** the dash lengths along the line: positive for a dash, negative for a gap; empty for a solid line */
  dashes: number[];
}

/**
 * A hatch family as the DXF pattern line that draws it (group 53, 43 to 46, 79 and 49). The pattern is written in the
 * drawing's own coordinates (scale 1, angle 0, origin at the drawing origin), so the base point carries the family's
 * place. A solid family has no dashes; a dashed one has its dash and its gap, which together make one period.
 */
export function patternLineOf(f: HatchFamily): PatternLineDxf {
  const angle = (Math.atan2(f.dir.y, f.dir.x) * 180) / Math.PI;
  const dashes = f.on >= f.period ? [] : [f.on, -(f.period - f.on)];
  return { angle: angle < 0 ? angle + 360 : angle, base: f.base, offset: f.offset, dashes };
}

/** A gradient as DXF can say it: its name (470), its angle (460, in radians), its two colours and the stops it leaves out. */
export interface DxfGradient {
  name: "LINEAR" | "SPHERICAL";
  angle: number;
  /** the colour at 463 0 (AutoCAD's first colour) and at 463 1 (the second) */
  colour1: GradientStop;
  colour2: GradientStop;
  /** stops between the first and the last, which DXF's two colours cannot hold */
  dropped: number;
}

/**
 * A gradient fill as DXF's gradient. Its colours are the first and last stops. A linear gradient runs along the
 * direction from its origin to its u end, and its colour 1 is the first stop, at the origin. A radial one (a gradient
 * centred on its origin and reaching u) is SPHERICAL, whose colour 2 sits in the middle as the reader lays it (see
 * dxf.ts GRADIENT_KINDS), so its colour 2 is the first stop. Without a fill mapping that fits the shape, the gradient
 * runs left to right (angle 0), as the canvas lays it. Null when the gradient has no stops.
 */
export function dxfGradientOf(stops: readonly GradientStop[], map: FillMapping | undefined, b: BBox): DxfGradient | null {
  const sorted = [...stops].sort((x, y) => x.at - y.at);
  if (sorted.length === 0) return null;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const dropped = Math.max(0, sorted.length - 2);
  const fits = map !== undefined && mappingFits(map, b) ? map : undefined;
  if (fits && fits.shape === 2) return { name: "SPHERICAL", angle: 0, colour1: last, colour2: first, dropped };
  const angle = fits ? Math.atan2(fits.u.y - fits.origin.y, fits.u.x - fits.origin.x) : 0;
  return { name: "LINEAR", angle, colour1: first, colour2: last, dropped };
}
