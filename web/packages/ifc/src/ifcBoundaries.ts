// IFC space boundaries' surfaces, read for their areas: an IfcRelSpaceBoundary's ConnectionGeometry gives the surface
// the boundary lies on, and three forms of it are measured here: an IfcCurveBoundedPlane (its outer boundary's area, less
// its inner boundaries'), an IfcSurfaceOfLinearExtrusion of an open profile's curve (the curve's length times the
// depth), and an IfcFaceBasedSurfaceModel of polygon faces (each face's outer loop's area, less its holes'). Any other
// surface is named by its class, so the import can say it was not measured. The curves are read by
// ifcCurves.ts, in millimetres; the areas come out in square millimetres. Pure functions of the points, so the check
// runs them under Node.

import type { Curve, CurveReader } from "./ifcCurves.ts";
import { refId, numberOf } from "./ifcCurves.ts";
import { exactArea, exactLength } from "./ifcArcArea.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** An IFC line's attributes as web-ifc gives them. */
type Line = Record<string, unknown>;

/** The area of a planar loop of 3D points (its vector area, Newell's method), in the points' squared units. */
export function loopArea(points: readonly number[][]): number {
  const out = wasm.inUse() ? wasm.call(5, points) : NO_WASM;
  return out === NO_WASM ? loopAreaTs(points) : (out as number);
}

/** loopArea in TypeScript (the reference the module is checked against). */
export function loopAreaTs(points: readonly number[][]): number {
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

/**
 * A boundary loop's area in mm²: exactly, arcs included (ifcArcArea.ts), when the curve reader gives its pieces as one closed
 * loop; else by its points as a polyline, as before. Null when neither reads it.
 */
function loopMm2(id: number, curves: CurveReader): number | null {
  const exact = curves.pieces(id);
  const area = exact ? exactArea(exact) : null;
  if (area !== null) return area;
  const loop = pointsOf(curves.curves(id));
  return loop ? loopArea(loop.points) : null;
}

/** The length of a run of points, in their units; a closed run adds its closing side. */
export function runLength(points: readonly number[][], closed: boolean): number {
  const out = wasm.inUse() ? wasm.call(6, [points, closed]) : NO_WASM;
  return out === NO_WASM ? runLengthTs(points, closed) : (out as number);
}

/** runLength in TypeScript (the reference the module is checked against). */
export function runLengthTs(points: readonly number[][], closed: boolean): number {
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
 * One space boundary as the file gives it, for the check and for Object Info: the relation's step id, the space it
 * bounds, the element it lies on (null when none), its level (0 for an IfcRelSpaceBoundary of IFC2X3 or IFC4 with no
 * level, 1 or 2 for IFC4's 1stLevel and 2ndLevel subtypes), its physical and internal kinds, the ParentBoundary and
 * CorrespondingBoundary ids (null when unset), and its area in mm² when its surface is measured, else why not.
 */
export interface SpaceBoundaryRead {
  rel: number;
  space: number;
  element: number | null;
  level: 0 | 1 | 2;
  physical: string;
  internal: string;
  parent: number | null;
  corresponding: number | null;
  mm2: number | null;
  unmeasured?: string;
}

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
    const outerMm2 = outer === null ? null : loopMm2(outer, curves);
    if (outerMm2 === null) return { unmeasured: `${cls} with an outer boundary Rodeo doesn't read as a polyline` };
    let mm2 = outerMm2;
    for (const iid of Array.isArray(s.InnerBoundaries) ? s.InnerBoundaries : []) {
      const inner = refId(iid);
      const innerMm2 = inner === null ? null : loopMm2(inner, curves);
      if (innerMm2 === null) return { unmeasured: `${cls} with an inner boundary Rodeo doesn't read as a polyline` };
      mm2 -= innerMm2;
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
    if (curve === null) return { unmeasured: `${cls} of a profile curve Rodeo doesn't read as a polyline` };
    // an arc profile's length is exact (its radius times its angle, ifcArcArea.ts); a polyline's is its runs' lengths
    const exact = curves.pieces(curve);
    const length = exact ? exactLength(exact) : null;
    if (length !== null) return { mm2: length * depth * mmPerLength };
    const run = pointsOf(curves.curves(curve));
    if (!run) return { unmeasured: `${cls} of a profile curve Rodeo doesn't read as a polyline` };
    return { mm2: runLength(run.points, false) * depth * mmPerLength };
  }
  if (cls === "IFCFACEBASEDSURFACEMODEL") return faceBasedArea(s, cls, line, className, mmPerLength);
  return { unmeasured: cls.replace(/^IFC/, "") };
}

/**
 * The area of an IfcFaceBasedSurfaceModel: the sum of its faces' areas, each face's outer loop less its inner loops.
 * Only polygon loops (IfcPolyLoop, of straight edges) are measured; a face with an edge loop, or with no outer bound,
 * makes the whole surface unmeasured, named by what it has. The faces are taken as planar, which is how a boundary's
 * polygons are drawn in the file.
 */
function faceBasedArea(s: Line, cls: string, line: (id: number) => Line, className: (id: number) => string, mmPerLength: number): SurfaceArea {
  const pointAt = (id: number | null): number[] | null => {
    if (id === null) return null;
    const c = line(id).Coordinates;
    const xs = Array.isArray(c) ? c.map(numberOf) : [];
    if (xs.length < 2 || xs.some((v) => v === null)) return null;
    const v = xs as number[];
    return [v[0] * mmPerLength, v[1] * mmPerLength, (v[2] ?? 0) * mmPerLength];
  };
  // a face bound's loop, its points in mm, or the reason the surface is not measured
  const loopOf = (bound: number): { points: number[][] } | { unmeasured: string } => {
    const lid = refId(line(bound).Bound);
    if (lid === null) return { unmeasured: `${cls} with a face bound of no loop` };
    const lcls = className(lid);
    if (lcls !== "IFCPOLYLOOP") return { unmeasured: `${cls} with a face loop of a ${lcls.replace(/^IFC/, "")}` };
    const pts: number[][] = [];
    for (const pid of Array.isArray(line(lid).Polygon) ? (line(lid).Polygon as unknown[]) : []) {
      const p = pointAt(refId(pid));
      if (!p) return { unmeasured: `${cls} with a polygon point Rodeo doesn't read` };
      pts.push(p);
    }
    return pts.length >= 3 ? { points: pts } : { unmeasured: `${cls} with a loop of fewer than three points` };
  };
  let mm2 = 0;
  for (const setRef of Array.isArray(s.FbsmFaces) ? (s.FbsmFaces as unknown[]) : []) {
    const set = line(refId(setRef) ?? -1);
    for (const faceRef of Array.isArray(set.CfsFaces) ? (set.CfsFaces as unknown[]) : []) {
      const face = line(refId(faceRef) ?? -1);
      let outer: number[][] | null = null;
      const inner: number[][][] = [];
      for (const bRef of Array.isArray(face.Bounds) ? (face.Bounds as unknown[]) : []) {
        const bid = refId(bRef);
        if (bid === null) return { unmeasured: `${cls} with a face bound Rodeo can't read` };
        const loop = loopOf(bid);
        if ("unmeasured" in loop) return loop;
        if (className(bid) === "IFCFACEOUTERBOUND") {
          if (outer) return { unmeasured: `${cls} with two outer bounds on a face` };
          outer = loop.points;
        } else inner.push(loop.points);
      }
      // a face whose one bound is a plain IfcFaceBound takes it as its outer loop, as the schema allows
      if (!outer && inner.length === 1) outer = inner.pop()!;
      if (!outer) return { unmeasured: `${cls} with a face that has no outer bound` };
      let faceMm2 = loopArea(outer);
      for (const hole of inner) faceMm2 -= loopArea(hole);
      mm2 += Math.max(0, faceMm2);
    }
  }
  return { mm2 };
}
