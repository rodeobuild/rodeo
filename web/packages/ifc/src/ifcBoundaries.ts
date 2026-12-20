// IFC space boundaries' surfaces, read for their areas: an IfcRelSpaceBoundary's ConnectionGeometry gives the surface
// the boundary lies on, and three forms of it are measured here: an IfcCurveBoundedPlane (its outer boundary's area, less
// its inner boundaries'), an IfcSurfaceOfLinearExtrusion of an open profile's curve (the curve's length times the
// depth), and an IfcFaceBasedSurfaceModel of polygon faces (each face's outer loop's area, less its holes'). Any other
// surface is named by its class, so the import can say it was not measured. The curves are read by
// ifcCurves.ts, in millimetres; the areas come out in square millimetres. Pure functions of the points, so the check
// runs them under Node.

import type { Curve, CurveReader, CurvePiece } from "./ifcCurves.ts";
import { refId, numberOf } from "./ifcCurves.ts";
import { exactArea, exactAreas, exactLength } from "./ifcArcArea.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** An IFC line's attributes as web-ifc gives them. */
type Line = Record<string, unknown>;

/** The area of a planar loop of 3D points (its vector area, Newell's method), in the points' squared units. */
export function loopArea(points: readonly number[][]): number {
  const out = wasm.inUse() ? wasm.call(5, points) : NO_WASM;
  return out === NO_WASM ? loopAreaTs(points) : (out as number);
}

/**
 * The areas of several loops in one call to ifc.wasm (op 22): each loop's loopArea, in order. The points go over flat,
 * x, y, z each (a missing coordinate is NaN, as in the arithmetic), with each loop's point count.
 */
export function loopAreas(loops: readonly (readonly number[][])[]): number[] {
  let total = 0;
  for (const l of loops) total += l.length;
  const flat = new Float64Array(total * 3);
  let at = 0;
  for (const l of loops) {
    for (const p of l) {
      flat[at * 3] = Number(p[0]);
      flat[at * 3 + 1] = Number(p[1]);
      flat[at * 3 + 2] = Number(p[2]);
      at++;
    }
  }
  const counts = Float64Array.from(loops, (l) => l.length);
  const out = wasm.inUse() ? wasm.call(22, [flat, counts]) : NO_WASM;
  return out === NO_WASM ? loops.map((l) => loopAreaTs(l)) : (out as number[]);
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
function loopMm2(id: number, curves: CurveReader, loops?: LoopAreas): number | null {
  if (loops) {
    const known = loops.curveLoop(id);
    if (known !== undefined) return known;
  }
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

/** The lengths of several runs in one call to ifc.wasm (op 23): each run's runLength, in order, with its own closed flag. */
export function runLengths(runs: readonly (readonly number[][])[], closed: readonly boolean[]): number[] {
  const out = wasm.inUse() ? wasm.call(23, [runs, closed]) : NO_WASM;
  return out === NO_WASM ? runs.map((r, i) => runLengthTs(r, closed[i])) : (out as number[]);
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

/**
 * The loops one file's space boundaries ask for, measured in batches (ifc ops 24 and 22) instead of a call a loop.
 * surfaceArea runs over the file twice: a collecting pass records every loop it asks for (and answers 0, so it asks for
 * each loop the reading pass would ask for), measure() runs the batches, and the reading pass takes the answers in the
 * order they were recorded. A reading pass that stops early asks a prefix of what the collecting pass recorded, so the
 * answers line up; a loop that was not recorded is measured as before.
 */
export class LoopAreas {
  private collecting = true;
  private recording = false;
  private curveOf = new Map<number, number>();
  private curveIds: number[] = [];
  private curveAreas: (number | null)[] = [];
  private surfaceLoops = new Map<number, number[]>();
  private polyLoops: number[][][] = [];
  private polyAreas: number[] = [];
  private runOf = new Map<number, number>();
  private runPoints: number[][][] = [];
  private runLengthsOf: number[] = [];
  private surface = -1;
  private at = 0;

  /**
   * An extrusion profile's run length, for a profile curve: recorded once per curve while collecting (answers 0), then its
   * measured length (runLengths, op 23), or undefined when it was not recorded (the caller then measures it itself).
   */
  runLengthOf(curve: number, points: number[][]): number | undefined {
    if (this.collecting) {
      if (!this.runOf.has(curve)) {
        this.runOf.set(curve, this.runPoints.length);
        this.runPoints.push(points);
      }
      return 0;
    }
    const i = this.runOf.get(curve);
    return i === undefined ? undefined : this.runLengthsOf[i];
  }

  /** Starts a surface's loops: a surface recorded once is not recorded again (its loops are the same). */
  begin(surface: number): void {
    this.surface = surface;
    this.at = 0;
    this.recording = this.collecting && !this.surfaceLoops.has(surface);
    if (this.recording) this.surfaceLoops.set(surface, []);
  }

  /** A curve loop's area: recorded while collecting (answers 0), then its measured area (null when unmeasured), or undefined when it was not recorded. */
  curveLoop(id: number): number | null | undefined {
    if (this.collecting) {
      if (!this.curveOf.has(id)) {
        this.curveOf.set(id, this.curveIds.length);
        this.curveIds.push(id);
      }
      return 0;
    }
    const i = this.curveOf.get(id);
    return i === undefined ? undefined : this.curveAreas[i];
  }

  /** A polygon loop's area in a face-based model: recorded per surface in order while collecting, then answered in that order. */
  polyLoop(points: number[][]): number | undefined {
    if (this.collecting) {
      if (this.recording) {
        this.surfaceLoops.get(this.surface)!.push(this.polyLoops.length);
        this.polyLoops.push(points);
      }
      this.at++;
      return 0;
    }
    const k = this.surfaceLoops.get(this.surface)?.[this.at++];
    return k === undefined ? undefined : this.polyAreas[k];
  }

  /** Measures every recorded loop: the exact areas of the curve loops in one call, then the polyline fallbacks and the polygon loops in one more. */
  measure(curves: CurveReader): void {
    this.collecting = false;
    const ids = this.curveIds;
    const pieces: CurvePiece[][] = [];
    const withPieces: number[] = [];
    ids.forEach((id, i) => {
      const exact = curves.pieces(id);
      if (exact) {
        withPieces.push(i);
        pieces.push(exact);
      }
    });
    const exact = exactAreas(pieces);
    const areaOf: (number | null)[] = ids.map(() => null);
    withPieces.forEach((i, k) => (areaOf[i] = exact[k]));
    // the polyline fallback of each curve loop that has no exact area, then the polygon loops, in one batch
    const batch: number[][][] = [];
    const fallbackAt: number[] = ids.map(() => -1);
    ids.forEach((id, i) => {
      if (areaOf[i] !== null) return;
      const loop = pointsOf(curves.curves(id));
      if (loop) {
        fallbackAt[i] = batch.length;
        batch.push(loop.points);
      }
    });
    const polyBase = batch.length;
    for (const p of this.polyLoops) batch.push(p);
    const areas = loopAreas(batch);
    this.curveAreas = ids.map((_, i) => (areaOf[i] !== null ? areaOf[i] : fallbackAt[i] >= 0 ? areas[fallbackAt[i]] : null));
    this.polyAreas = areas.slice(polyBase);
    // every recorded extrusion profile's run length, in one call (op 23); all open, as the profiles' runs are
    this.runLengthsOf = runLengths(this.runPoints, this.runPoints.map(() => false));
  }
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
  loops?: LoopAreas,
): SurfaceArea {
  loops?.begin(surfaceId);
  const cls = className(surfaceId);
  const s = line(surfaceId);
  if (cls === "IFCCURVEBOUNDEDPLANE") {
    const outer = refId(s.OuterBoundary);
    const outerMm2 = outer === null ? null : loopMm2(outer, curves, loops);
    if (outerMm2 === null) return { unmeasured: `${cls} with an outer boundary Rodeo doesn't read as a polyline` };
    let mm2 = outerMm2;
    for (const iid of Array.isArray(s.InnerBoundaries) ? s.InnerBoundaries : []) {
      const inner = refId(iid);
      const innerMm2 = inner === null ? null : loopMm2(inner, curves, loops);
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
    const measured = loops?.runLengthOf(curve, run.points) ?? runLength(run.points, false);
    return { mm2: measured * depth * mmPerLength };
  }
  if (cls === "IFCFACEBASEDSURFACEMODEL") return faceBasedArea(s, cls, line, className, mmPerLength, loops);
  return { unmeasured: cls.replace(/^IFC/, "") };
}

/**
 * The area of an IfcFaceBasedSurfaceModel: the sum of its faces' areas, each face's outer loop less its inner loops.
 * Only polygon loops (IfcPolyLoop, of straight edges) are measured; a face with an edge loop, or with no outer bound,
 * makes the whole surface unmeasured, named by what it has. The faces are taken as planar, which is how a boundary's
 * polygons are drawn in the file.
 */
function faceBasedArea(
  s: Line,
  cls: string,
  line: (id: number) => Line,
  className: (id: number) => string,
  mmPerLength: number,
  loops?: LoopAreas,
): SurfaceArea {
  // a polygon loop's area: the batch's answer when the loops were collected, else loopArea
  const polyArea = (points: number[][]): number => {
    const known = loops?.polyLoop(points);
    return known !== undefined ? known : loopArea(points);
  };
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
      let faceMm2 = polyArea(outer);
      for (const hole of inner) faceMm2 -= polyArea(hole);
      mm2 += Math.max(0, faceMm2);
    }
  }
  return { mm2 };
}
