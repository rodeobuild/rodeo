// IFC space boundaries' surfaces, read for their areas: an IfcRelSpaceBoundary's ConnectionGeometry gives the surface
// the boundary lies on, and two forms of it are measured here: an IfcCurveBoundedPlane (its outer boundary's area, less
// its inner boundaries') and an IfcSurfaceOfLinearExtrusion of an open profile's curve (the curve's length times the
// depth). Any other surface is named by its class, so the import can say it was not measured. The curves are read by
// ifcCurves.ts, in millimetres; the areas come out in square millimetres. Pure functions of the points, so the check
// runs them under Node.

import type { Curve, CurveReader } from "./ifcCurves.ts";
import { refId, numberOf } from "./ifcCurves.ts";

/** An IFC line's attributes as web-ifc gives them. */
type Line = Record<string, unknown>;

/** The area of a planar loop of 3D points (its vector area, Newell's method), in the points' squared units. */
export function loopArea(points: readonly number[][]): number {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    x += a[1] * b[2] - a[2] * b[1];
    y += a[2] * b[0] - a[0] * b[2];
    z += a[0] * b[1] - a[1] * b[0];
  }
  return Math.hypot(x, y, z) / 2;
}

/** The length of a run of points, in their units; a closed run adds its closing side. */
export function runLength(points: readonly number[][], closed: boolean): number {
  let n = 0;
  const last = closed ? points.length : points.length - 1;
  for (let i = 0; i < last; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    n += Math.hypot(b[0] - a[0], b[1] - a[1], (b[2] ?? 0) - (a[2] ?? 0));
  }
  return n;
}

/** The points of a curve as one run, when every curve it makes is a polyline; null when one is an infinite line. */
function pointsOf(curves: readonly Curve[]): { points: number[][]; closed: boolean } | null {
  const out: number[][] = [];
  let closed = false;
  for (const c of curves) {
    if (c.kind !== "poly") return null;
    out.push(...c.points);
    closed = c.closed;
  }
  return out.length ? { points: out, closed } : null;
}

/** The result of measuring a boundary's surface: its area in mm², or the class of a surface that is not measured here. */
export type SurfaceArea = { mm2: number } | { unmeasured: string };

/**
 * The area of the surface an IfcRelSpaceBoundary's ConnectionGeometry names (its SurfaceOnRelatingElement), in mm².
 * `line` reads a line safely (see ifc.ts); `className` gives a line's class in upper case; `mmPerLength` is the
 * file's length unit in millimetres. A surface whose outer boundary or profile curve is not read as polylines is
 * reported as unmeasured under its class, so nothing is guessed.
 */
export function surfaceArea(
  surfaceId: number,
  line: (id: number) => Line,
  className: (id: number) => string,
  curves: CurveReader,
  mmPerLength: number,
): SurfaceArea {
  const cls = className(surfaceId);
  const s = line(surfaceId);
  if (cls === "IFCCURVEBOUNDEDPLANE") {
    const outer = refId(s.OuterBoundary);
    const loop = outer === null ? null : pointsOf(curves.curves(outer));
    if (!loop) return { unmeasured: `${cls} with an outer boundary Rodeo doesn't read as a polyline` };
    let mm2 = loopArea(loop.points);
    for (const iid of Array.isArray(s.InnerBoundaries) ? s.InnerBoundaries : []) {
      const inner = refId(iid);
      const il = inner === null ? null : pointsOf(curves.curves(inner));
      if (!il) return { unmeasured: `${cls} with an inner boundary Rodeo doesn't read as a polyline` };
      mm2 -= loopArea(il.points);
    }
    return { mm2: Math.max(0, mm2) };
  }
  if (cls === "IFCSURFACEOFLINEAREXTRUSION") {
    const profile = refId(s.SweptCurve);
    const depth = numberOf(s.Depth);
    if (profile === null || depth === null) return { unmeasured: `${cls} with no swept profile or depth` };
    const pl = line(profile);
    const pcls = className(profile);
    if (pcls !== "IFCARBITRARYOPENPROFILEDEF") return { unmeasured: `${cls} of a ${pcls.replace(/^IFC/, "")} profile` };
    const curve = refId(pl.Curve);
    const run = curve === null ? null : pointsOf(curves.curves(curve));
    if (!run) return { unmeasured: `${cls} of a profile curve Rodeo doesn't read as a polyline` };
    return { mm2: runLength(run.points, false) * depth * mmPerLength };
  }
  return { unmeasured: cls.replace(/^IFC/, "") };
}
