// IFC's placements and 2D curves, for the parts web-ifc doesn't mesh: grid axes and annotation curves.
// web-ifc gives triangles only, so these are read from the file's own lines: a placement chain
// (IfcLocalPlacement and IfcAxis2Placement2D/3D) as a frame, and a curve (IfcPolyline, IfcIndexedPolyCurve,
// IfcCompositeCurve, IfcCircle, IfcTrimmedCurve on an IfcLine or IfcCircle, IfcGeometricCurveSet) as
// polylines in millimetres. Lengths and angles come through the file's own units. A curve with a form
// not set out here (an arc segment of an IfcIndexedPolyCurve drawn as chords, an ellipse, a B-spline) is
// read as far as it goes, or not at all, and counted in `skipped`. It reads only what the IFC text says,
// so it runs under Node in checks.

import type { IfcAPI } from "web-ifc";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** An IFC line's attributes as web-ifc gives them (a reference is { value: id, type }). */
type Line = Record<string, unknown>;

/** A rigid frame: a 3×3 rotation (row by row) and a translation, in millimetres. */
export interface Frame {
  r: number[];
  t: number[];
}

/** A polyline of millimetre points, or an infinite line (a point and a unit direction) that the caller clips. */
export type Curve = { kind: "poly"; points: number[][]; closed: boolean } | { kind: "line"; p: number[]; d: number[] };

/** The `skipped` key of an indexed polyline whose arc segments were drawn as chords: drawn, so a warning, not left out. */
export const CHORDS = "indexed polyline with arc segments (drawn as chords)";

export const IDENTITY: Frame = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };

/**
 * A STEP reference's line id, or null. web-ifc gives a reference as { value: id, type: 5 } (its REF type code);
 * a typed number (an IFCPARAMETERVALUE) also has a `value` that reads as 0, so the type code decides.
 */
export function refId(v: unknown): number | null {
  const t = v as { value?: unknown; type?: unknown } | null;
  if (!t || typeof t !== "object" || t.type !== 5) return null;
  return typeof t.value === "number" ? t.value : null;
}

/** A number an attribute holds: a plain number, or a typed value (an IfcLengthMeasure and the like). */
export function numberOf(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = v as { value?: unknown; _representationValue?: unknown } | null;
  if (!t || typeof t !== "object") return null;
  const x = t.value !== undefined && typeof t.value !== "object" ? t.value : t._representationValue;
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

/** The numbers of a list of typed values, or null if one is not a number. */
function numbersOf(list: unknown): number[] | null {
  if (!Array.isArray(list)) return null;
  const out: number[] = [];
  for (const v of list) {
    const n = numberOf(v);
    if (n === null) return null;
    out.push(n);
  }
  return out;
}

const unit = (v: number[]): number[] | null => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n > 0 && Number.isFinite(n) ? [v[0] / n, v[1] / n, v[2] / n] : null;
};
const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A point taken through a frame: its rotation, then its translation. */
export function applyFrame(f: Frame, p: number[]): number[] {
  return [0, 1, 2].map((i) => f.r[3 * i] * p[0] + f.r[3 * i + 1] * p[1] + f.r[3 * i + 2] * p[2] + f.t[i]);
}

/** applyFrame over a list of points, in one call to ifc.wasm (op 25); the points must be three numbers each, else TypeScript. */
export function applyFrames(f: Frame, points: number[][]): number[][] {
  if (!points.length) return [];
  const flat = points.every((p) => p?.length === 3);
  const out = wasm.inUse() && flat ? wasm.call(25, [f, points.flat()]) : NO_WASM;
  if (out === NO_WASM) return points.map((p) => applyFrame(f, p));
  const xs = out as ArrayLike<number>;
  return points.map((_, i) => [xs[3 * i], xs[3 * i + 1], xs[3 * i + 2]]);
}

/**
 * applyFrames for several frames at once: runs[k] is taken through frames[k], and the answers come back in the same shape. One call
 * to ifc.wasm (op 28) for the whole list; the points must be three numbers each, else TypeScript.
 */
export function applyFrameRuns(frames: Frame[], runs: number[][][]): number[][][] {
  if (!frames.length) return [];
  const points = runs.flat();
  const flat = points.every((p) => p?.length === 3);
  const out = wasm.inUse() && flat ? wasm.call(28, [frames, runs.map((r) => r.length), points.flat()]) : NO_WASM;
  if (out === NO_WASM) return runs.map((r, k) => r.map((p) => applyFrame(frames[k], p)));
  const xs = out as ArrayLike<number>;
  let at = 0;
  return runs.map((r) => {
    const got = r.map((_, i) => [xs[at + 3 * i], xs[at + 3 * i + 1], xs[at + 3 * i + 2]]);
    at += 3 * r.length;
    return got;
  });
}

/** a after b: applying the result is applying b, then a. */
export function composeFrames(a: Frame, b: Frame): Frame {
  const r: number[] = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[3 * i + j] += a.r[3 * i + k] * b.r[3 * k + j];
  return { r, t: applyFrame(a, b.t) };
}

/** What the file's length and plane-angle units are in millimetres and radians (each factor is one unit's). */
export interface Measures {
  mmPerLength: number;
  radPerAngle: number;
  /**
   * an IfcIndexedPolyCurve's segments, read from the file's text (web-ifc can't construct an IfcLineIndex or an
   * IfcArcIndex, so it gives them as nulls): asked only for a curve whose Segments are there. Null when they can't be read,
   * and the points are then drawn in their list's order
   */
  segmentsOf?: (id: number) => IndexedSegment[] | null;
  /** a line's attributes, read by the caller (its cache of GetLine: each read builds a JavaScript object); left out, read here */
  line?: (id: number) => Record<string, unknown>;
}

/** A segment of an IfcIndexedPolyCurve: a run of lines through its points, or an arc through three; 1-based point indices. */
export interface IndexedSegment {
  kind: "line" | "arc";
  index: number[];
}

/** The segments an IfcIndexedPolyCurve's Segments attribute holds, from its STEP text (`(IFCLINEINDEX((1,2)),IFCARCINDEX((2,3,4)))`). */
export function parseIndexedSegments(text: string): IndexedSegment[] | null {
  const out = wasm.inUse() ? wasm.call(11, text) : NO_WASM;
  return out === NO_WASM ? parseIndexedSegmentsTs(text) : (out as IndexedSegment[] | null);
}

/** parseIndexedSegments in TypeScript (the reference the module is checked against). */
export function parseIndexedSegmentsTs(text: string): IndexedSegment[] | null {
  const out: IndexedSegment[] = [];
  const re = /IFC(LINE|ARC)INDEX\s*\(\s*\(([^()]*)\)\s*\)/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const index = m[2].split(",").map((v) => Number(v.trim()));
    if (index.some((v) => !Number.isInteger(v) || v < 1)) return null;
    const kind = m[1].toUpperCase() === "ARC" ? "arc" : "line";
    if ((kind === "arc" && index.length !== 3) || (kind === "line" && index.length < 2)) return null;
    out.push({ kind, index });
  }
  return out.length ? out : null;
}

/**
 * The points of the circular arc from `a` through `b` to `c` (in their plane), from `a` to `c`; three points in a line
 * give the straight run from `a` to `c`.
 */
export function arcThrough(a: number[], b: number[], c: number[]): number[][] {
  return arcThroughs([[a, b, c]])[0];
}

/**
 * arcThrough for a list of arcs, each as its three points, in one call to ifc.wasm (op 27). An arc whose points are not
 * three numbers each goes to arcThroughTs as it always did.
 */
export function arcThroughs(arcs: number[][][]): number[][][] {
  if (!arcs.length) return [];
  const flat = arcs.every((t) => t.length === 3 && t.every((p) => p?.length === 3));
  const out = wasm.inUse() && flat ? wasm.call(27, arcs) : NO_WASM;
  return out === NO_WASM ? arcs.map((t) => arcThroughTs(t[0], t[1], t[2])) : (out as number[][][]);
}

/** arcThrough in TypeScript (the reference the module is checked against). */
export function arcThroughTs(a: number[], b: number[], c: number[]): number[][] {
  const sub =(p: number[], q: number[]): number[] => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const cross = (p: number[], q: number[]): number[] => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const len = (p: number[]): number => Math.hypot(p[0], p[1], p[2]);
  const u = sub(b, a);
  const v = sub(c, a);
  const w = cross(u, v);
  const lu = len(u);
  if (lu < 1e-9 || len(w) < 1e-9 * lu * Math.max(len(v), 1e-9)) return [a, c];
  // the plane's axes: e1 along a to b, e2 square to it in the plane, towards c
  const e1 = u.map((x) => x / lu);
  const n = cross(w, u);
  const e2 = n.map((x) => x / len(n));
  const cx = dot(v, e1);
  const cy = dot(v, e2);
  // the centre in the plane's coordinates (a at the origin, b at (lu, 0), c at (cx, cy))
  const ox = lu / 2;
  const oy = (cx * cx + cy * cy - cx * lu) / (2 * cy);
  const r = Math.hypot(ox, oy);
  const angle = (x: number, y: number): number => Math.atan2(y - oy, x - ox);
  const ta = angle(0, 0);
  const tb = angle(lu, 0);
  const tc = angle(cx, cy);
  const turn = (t: number): number => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // anticlockwise from a to c when b lies on that way round, else clockwise
  const ccw = turn(tc - ta);
  const sweep = turn(tb - ta) <= ccw ? ccw : ccw - 2 * Math.PI;
  const steps = Math.max(4, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * 96));
  const out: number[][] = [];
  for (let k = 0; k <= steps; k++) {
    const t = ta + (sweep * k) / steps;
    const x = ox + r * Math.cos(t);
    const y = oy + r * Math.sin(t);
    out.push([a[0] + x * e1[0] + y * e2[0], a[1] + x * e1[1] + y * e2[1], a[2] + x * e1[2] + y * e2[2]]);
  }
  out[out.length - 1] = c;
  return out;
}

/**
 * One piece of a curve in its exact form, in millimetres: a straight run, or a circular arc with its parameters kept. `from` and
 * `to` are the piece's ends. An arc's `sweep` is its signed angle in radians, positive anticlockwise seen along `normal` (the unit
 * normal of its plane, so a clockwise arc has a negative sweep), and it runs from `from` round its `centre` to `to`.
 */
export type CurvePiece =
  | { kind: "line"; from: number[]; to: number[] }
  | { kind: "arc"; from: number[]; to: number[]; centre: number[]; radius: number; sweep: number; normal: number[] };

/** A model's placements and curves, read with the file's units. */
export interface CurveReader {
  /** the frame of a placement (an IfcLocalPlacement or an IfcAxis2Placement2D or 3D), or null when it has a form not read here */
  frame(id: number): Frame | null;
  /** the curves a curve item makes, in its own coordinates; a curve it can't read gives none and is counted in `skipped` */
  curves(id: number): Curve[];
  /** what was left out of the curves read, by reason, with how many */
  skipped: Record<string, number>;
  /**
   * The exact pieces of a curve, in its own order, with each arc's parameters kept (see CurvePiece): the straight runs of a
   * polyline and of a line, and the arcs of a circle, untrimmed or trimmed by parameter or by point, through a composite
   * curve's segments. Null for a form these don't cover (an ellipse, an untrimmed line, an indexed poly curve, a B-spline,
   * an IFC4X3 curve segment), or for pieces that don't join; the caller then uses `curves`. Points for drawing still come
   * from `curves`, and nothing is counted in `skipped` here.
   */
  pieces(id: number): CurvePiece[] | null;
  /**
   * Reads the curves of these ids before the walk (a circle, an ellipse, a trimmed curve, an indexed poly curve, a composite curve).
   * Their points are queued, not computed: the first points asked for compute every queued point in one call to ifc.wasm (op 28 for
   * the circles' points, op 27 for the arcs). A composite's points are asked for only when its id is first read, so it adds no flush
   * of its own. A later curves(id) for a gathered id answers from this read, and adds what it skipped, as the read itself would have.
   * An id not gathered is read at the call, as before.
   */
  gather(ids: number[]): void;
}

/** A points list the next flush fills in (null until then). */
interface Slot {
  out: number[][] | null;
}

/** A queued job: a circle's or an ellipse's points through their frame, or one arc through its three points. */
type Job = { f: Frame; local: number[][]; slot: Slot } | { arc: number[][]; slot: Slot };

/** What a gather reads without asking for points: the composite curves it queued (each one's points wait for the flush). */
interface LazyLog {
  pending: Curve[];
}

/** The gathered answer of one id: its curves, the skips its read made, and the composite curves whose none is not yet counted. */
interface Gathered {
  curves: Curve[];
  skips: Record<string, number>;
  pending: Curve[];
}

/**
 * The batched answers of a flush: the frame jobs in one call (op 28), the arc jobs in one call (op 27). Each slot is filled with what
 * the one-at-a-time reading gives (applyFrame per point, arcThrough per arc), so the values are the same, to the bit.
 */
function flushJobs(jobs: Job[]): void {
  const frameJobs = jobs.filter((j): j is Extract<Job, { f: Frame }> => "f" in j);
  const arcJobs = jobs.filter((j): j is Extract<Job, { arc: number[][] }> => "arc" in j);
  if (frameJobs.length) {
    const runs = applyFrameRuns(frameJobs.map((j) => j.f), frameJobs.map((j) => j.local));
    frameJobs.forEach((j, k) => (j.slot.out = runs[k]));
  }
  if (arcJobs.length) {
    const arcs = arcThroughs(arcJobs.map((j) => j.arc));
    arcJobs.forEach((j, k) => (j.slot.out = arcs[k]));
  }
}

/** The curve reader of a model. Each placement is read once, however many curves share it. */
export function curveReader(api: IfcAPI, model: number, m: Measures): CurveReader {
  // a line web-ifc can't construct (a form it has no class for) reads as no attributes, so its curve gives nothing and is counted
  const line = m.line ?? ((id: number): Line => {
    try {
      return api.GetLine(model, id) as Line;
    } catch {
      return {};
    }
  });
  const typeOf = (id: number): string => api.GetNameFromTypeCode(api.GetLineType(model, id)).toUpperCase();
  const skipped: Record<string, number> = {};
  const none = (why: string): Curve[] => {
    skipped[why] = (skipped[why] ?? 0) + 1;
    return [];
  };
  const frames = new Map<number, Frame | null>();
  // the points still to compute (see flushJobs), and the curves read ahead by gather with what each one skipped
  let queue: Job[] = [];
  const gathered = new Map<number, Gathered>();
  /** every queued point computed now, in one flush */
  const flushAll = (): void => {
    if (!queue.length) return;
    const jobs = queue;
    queue = [];
    flushJobs(jobs);
  };
  /** the points of a slot, computed by the queue's flush if it is not yet filled */
  const ready = (slot: Slot): number[][] => {
    if (slot.out === null) flushAll();
    return slot.out as number[][];
  };
  /**
   * A gathered id's pending composites, once its points are asked for: one flush for the whole queue, then each composite under two
   * points is counted as the per-curve read counts it and taken out of the id's curves.
   */
  const finishPending = (hit: Gathered): void => {
    if (!hit.pending.length) return;
    flushAll();
    const dead = new Set<Curve>();
    for (const c of hit.pending) {
      if (c.kind === "poly" && c.points.length < 2) {
        dead.add(c);
        hit.skips["composite curve with no polyline segments"] = (hit.skips["composite curve with no polyline segments"] ?? 0) + 1;
      }
    }
    if (dead.size) hit.curves = hit.curves.filter((c) => !dead.has(c));
    hit.pending = [];
  };
  /** a polyline curve whose points are `build()`, asked for when first read (so the points can wait for the flush) */
  const deferredPoly = (build: () => number[][], closed: boolean): Curve => {
    let memo: number[][] | null = null;
    const c = {
      kind: "poly",
      closed,
    };
    Object.defineProperty(c, "points", {
      enumerable: true,
      get(): number[][] {
        memo ??= build();
        return memo;
      },
    });
    return c as Curve;
  };

  /** an IfcCartesianPoint's position in mm (z is 0 for a 2D point) */
  const point = (id: number | null): number[] | null => {
    if (id === null) return null;
    const c = numbersOf(line(id).Coordinates);
    return c && c.length >= 2 ? [c[0] * m.mmPerLength, c[1] * m.mmPerLength, (c[2] ?? 0) * m.mmPerLength] : null;
  };
  /** an IfcDirection's ratios, or the fallback when it is left out */
  const dir = (id: number | null, fallback: number[]): number[] => {
    const d = id === null ? null : numbersOf(line(id).DirectionRatios);
    return d && d.length >= 2 ? [d[0], d[1], d[2] ?? 0] : fallback;
  };
  /** an IfcVector's direction: its orientation, unit length (the parameter of a line counts its distance) */
  const unitDirOf = (id: number | null): number[] | null => {
    if (id === null) return null;
    const v = line(id);
    return unit(dir(refId(v.Orientation), [1, 0, 0]));
  };

  function axis2(id: number, twoD: boolean): Frame {
    const a = line(id);
    const loc = point(refId(a.Location)) ?? [0, 0, 0];
    if (twoD) {
      const x = unit(dir(refId(a.RefDirection), [1, 0, 0])) ?? [1, 0, 0];
      const y = cross([0, 0, 1], x);
      return { r: [x[0], y[0], 0, x[1], y[1], 0, 0, 0, 1], t: [loc[0], loc[1], 0] };
    }
    const z = unit(dir(refId(a.Axis), [0, 0, 1])) ?? [0, 0, 1];
    const ref = dir(refId(a.RefDirection), [1, 0, 0]);
    const k = dot(ref, z);
    const x = unit([ref[0] - k * z[0], ref[1] - k * z[1], ref[2] - k * z[2]]) ?? unit(cross([0, 1, 0], z)) ?? [1, 0, 0];
    const y = cross(z, x);
    return { r: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], t: loc };
  }

  function frameOf(id: number): Frame | null {
    const seen = frames.get(id);
    if (seen !== undefined) return seen;
    frames.set(id, null); // a placement that leads back to itself gives no frame
    let out: Frame | null = null;
    const t = typeOf(id);
    if (t === "IFCLOCALPLACEMENT") {
      const a = line(id);
      const rel = refId(a.PlacementRelTo);
      const relFrame = rel === null ? IDENTITY : frameOf(rel);
      const self = refId(a.RelativePlacement);
      if (relFrame && self !== null) {
        const st = typeOf(self);
        if (st === "IFCAXIS2PLACEMENT2D" || st === "IFCAXIS2PLACEMENT3D") out = composeFrames(relFrame, axis2(self, st === "IFCAXIS2PLACEMENT2D"));
      }
    } else if (t === "IFCAXIS2PLACEMENT2D" || t === "IFCAXIS2PLACEMENT3D") {
      out = axis2(id, t === "IFCAXIS2PLACEMENT2D");
    }
    frames.set(id, out);
    return out;
  }

  /**
   * the points of a circle (or an ellipse, when `ry` differs) of radii `rx` and `ry` in its frame, from `start` round through
   * `sweep` radians; the angle is the parametric one, as IFC's trims and an ellipse's parameter give it
   */
  function circlePoints(f: Frame, rx: number, start: number, sweep: number, ry: number = rx): Slot {
    const steps = Math.max(8, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * 96));
    const local: number[][] = [];
    for (let k = 0; k <= steps; k++) {
      const a = start + (sweep * k) / steps;
      local.push([rx * Math.cos(a), ry * Math.sin(a), 0]);
    }
    // the whole circle through its frame in the queue's one call (op 28), when the points are first asked for
    const slot: Slot = { out: null };
    queue.push({ f, local, slot });
    return slot;
  }

  /**
   * the arc of a trimmed circle or ellipse from `t1` to `t2`: anticlockwise when its sense agrees with the basis curve's,
   * else clockwise from `t1` round to `t2` (the other arc, as IfcOpenShell draws it: a quarter's trims with the sense
   * reversed give three quarters). A trim that wraps past the start runs on round to it; a sweep of more than a turn is
   * read as the turn it covers
   */
  function trimmedArc(f: Frame, rx: number, ry: number, t1: number, t2: number, sense: boolean): Curve {
    const [from, to] = sense ? [t1, t2] : [t2, t1];
    let sweep = to - from;
    while (sweep <= 0) sweep += 2 * Math.PI;
    sweep = sweep % (2 * Math.PI) || 2 * Math.PI;
    const slot = circlePoints(f, rx, from, sweep, ry);
    return deferredPoly(() => (sense ? ready(slot) : [...ready(slot)].reverse()), false);
  }

  /**
   * a trim of a circle or an ellipse (radii rx, ry) as a parametric angle: a point's angle about the centre, scaled by the
   * radii, or a parameter in the file's plane-angle unit
   */
  function trimAngle(list: unknown, f: Frame, rx = 1, ry = 1): number | null {
    const first = Array.isArray(list) ? list[0] : undefined;
    if (first === undefined) return null;
    const pid = refId(first);
    if (pid !== null) {
      const p = point(pid);
      if (!p) return null;
      const d = [p[0] - f.t[0], p[1] - f.t[1], p[2] - f.t[2]];
      return Math.atan2(dot(d, [f.r[1], f.r[4], f.r[7]]) / ry, dot(d, [f.r[0], f.r[3], f.r[6]]) / rx);
    }
    const n = numberOf(first);
    return n === null ? null : n * m.radPerAngle;
  }

  /** a trim of a line as a distance along it from its point: a parameter in the file's length unit, or a point's projection */
  function trimDistance(list: unknown, p: number[], d: number[]): number | null {
    const first = Array.isArray(list) ? list[0] : undefined;
    if (first === undefined) return null;
    const pid = refId(first);
    if (pid !== null) {
      const q = point(pid);
      return q ? dot([q[0] - p[0], q[1] - p[1], q[2] - p[2]], d) : null;
    }
    const n = numberOf(first);
    return n === null ? null : n * m.mmPerLength;
  }

  /**
   * A parent curve's points from parameter u0 to u1, in the curve's own length units, with its heading at u0 (radians).
   * A line, a clothoid (curvature l over A², signed by A), a third-order polynomial spiral (IFC's Bloss form: its
   * curvature is a cubic in l over its length `len`, the constant, linear, quadratic and cubic terms scaled as the
   * design's radii give them) and a polynomial curve (x and y as polynomials of the parameter). Null for another curve.
   */
  function parentPath(parent: number, u0: number, u1: number, len: number): { pts: number[][]; heading: number } | null {
    const t = typeOf(parent);
    const a = line(parent);
    // the steps for a span (file units): about 2.5 cm each, at least 64 and at most 20000
    const steps = (span: number): number => Math.min(20000, Math.max(64, Math.ceil((Math.abs(span) * m.mmPerLength) / 25)));
    // a walk along a heading θ(l) from (x, y) at l0 to l1 in n steps: the points at each step, and the end
    const march = (theta: (l: number) => number, x: number, y: number, l0: number, l1: number, n: number): { pts: number[][]; x: number; y: number } => {
      const ds = (l1 - l0) / n;
      const pts: number[][] = [[x, y, 0]];
      for (let i = 0; i < n; i++) {
        const th = theta(l0 + (i + 0.5) * ds);
        x += Math.cos(th) * ds;
        y += Math.sin(th) * ds;
        pts.push([x, y, 0]);
      }
      return { pts, x, y };
    };
    // a spiral from its origin: walked to u0 unrecorded, then from u0 to u1 recorded, starting at its point on u0
    const spiral = (theta: (l: number) => number): { pts: number[][]; heading: number } => {
      const pre = march(theta, 0, 0, 0, u0, steps(u0));
      return { pts: march(theta, pre.x, pre.y, u0, u1, steps(u1 - u0)).pts, heading: theta(u0) };
    };
    if (t === "IFCLINE") {
      const p = point(refId(a.Pnt));
      const d = unitDirOf(refId(a.Dir));
      if (!p || !d) return null;
      const origin = [p[0] / m.mmPerLength, p[1] / m.mmPerLength];
      const at = (u: number): number[] => [origin[0] + u * d[0], origin[1] + u * d[1], 0];
      return { pts: [at(u0), at(u1)], heading: Math.atan2(d[1], d[0]) };
    }
    if (t === "IFCCLOTHOID") {
      const A = numberOf(a.ClothoidConstant);
      if (A === null || A === 0) return null;
      // the curvature is l / A², turning to the side A's sign gives: the heading is sign(A) l² / (2A²)
      return spiral((l) => (Math.sign(A) * l * l) / (2 * A * A));
    }
    if (t === "IFCTHIRDORDERPOLYNOMIALSPIRAL") {
      // IFC's Bloss form: with t = l / L the curvature is (1 / L) Σ a_n t^n, so the heading is Σ a_n t^(n+1) / (n+1). The terms
      // are a_n = sign(A_n) (L / |A_n|)^(n+1) for the constant (A0), linear, quadratic and cubic terms (a0 = L / R at the start)
      if (!(len > 0)) return null;
      const terms = [numberOf(a.ConstantTerm), numberOf(a.LinearTerm), numberOf(a.QuadraticTerm), numberOf(a.CubicTerm)];
      const an = terms.map((A, n) => (A === null || A === 0 ? 0 : Math.sign(A) * (len / Math.abs(A)) ** (n + 1)));
      return spiral((l) => {
        const tt = l / len;
        let sum = 0;
        for (let n = 0; n < 4; n++) sum += (an[n] * tt ** (n + 1)) / (n + 1);
        return sum;
      });
    }
    if (t === "IFCCIRCLE") {
      // a circle's parameter is an angle (radians): the points run from u0 to u1, which is backwards when the segment's length is negative
      const r = numberOf(a.Radius);
      if (r === null || !(r > 0)) return null;
      const n = Math.min(20000, Math.max(16, Math.ceil((Math.abs(u1 - u0) * r * m.mmPerLength) / 25)));
      const pts: number[][] = [];
      for (let i = 0; i <= n; i++) {
        const u = u0 + ((u1 - u0) * i) / n;
        pts.push([r * Math.cos(u), r * Math.sin(u), 0]);
      }
      return { pts, heading: u0 + Math.PI / 2 };
    }
    if (t === "IFCPOLYNOMIALCURVE") {
      // x and y are polynomials of the parameter (its coefficients in ascending powers), sampled in steps along it
      const cx = numbersOf(a.CoefficientsX);
      const cy = numbersOf(a.CoefficientsY);
      if (!cx || !cy || !cx.length || !cy.length) return null;
      const poly = (c: number[], u: number, deriv: boolean): number =>
        c.reduce((n, k, i) => n + (deriv ? (i ? i * k * u ** (i - 1) : 0) : k * u ** i), 0);
      const pts: number[][] = [];
      const n = steps(u1 - u0);
      for (let i = 0; i <= n; i++) {
        const u = u0 + ((u1 - u0) * i) / n;
        pts.push([poly(cx, u, false), poly(cy, u, false), 0]);
      }
      return { pts, heading: Math.atan2(poly(cy, u0, true), poly(cx, u0, true)) };
    }
    return null;
  }

  /**
   * An IFC4X3 curve segment's points, in millimetres: its parent curve from SegmentStart for SegmentLength, started at its
   * placement's location and turned so the parent's heading there runs along the placement's direction (the segment's own
   * start is its placement, as ifcopenshell's alignment mapping writes it). A zero length gives none; a parent Rodeo doesn't read is counted.
   */
  function segmentCurves(sid: number): Curve[] {
    const a = line(sid);
    const place = refId(a.Placement);
    const pf = place === null ? null : frameOf(place);
    const u0 = numberOf(a.SegmentStart);
    const len = numberOf(a.SegmentLength);
    if (!pf || u0 === null || len === null) return none("curve segment with no placement or range");
    if (len === 0) return [];
    const parent = refId(a.ParentCurve);
    const path = parent === null ? null : parentPath(parent, u0, u0 + len, len);
    if (!path) return none("curve segment on a parent curve Rodeo doesn't read");
    // a negative length runs the parent backwards: its heading there is the opposite way round
    const heading = path.heading + (len < 0 ? Math.PI : 0);
    const turn = Math.atan2(pf.r[3], pf.r[0]) - heading;
    const c = Math.cos(turn);
    const sn = Math.sin(turn);
    const o = path.pts[0];
    const pts = path.pts.map((q) => {
      const x = (q[0] - o[0]) * m.mmPerLength;
      const y = (q[1] - o[1]) * m.mmPerLength;
      return [pf.t[0] + c * x - sn * y, pf.t[1] + sn * x + c * y, pf.t[2]];
    });
    return [{ kind: "poly", points: pts, closed: false }];
  }

  /**
   * the curves of an item. With `lazy` (a gather), a composite curve's points are not asked for here: its curve is queued in the
   * log with the array it answers with, so the points wait for the flush, and its none (under two points) is counted when the
   * gathered id is first asked for (see finishLazy). Without it, as before, the composite is read through at the call.
   */
  function curvesOf(id: number, depth: number, lazy: LazyLog | null): Curve[] {
    if (depth > 6) return none("curve nested too deep");
    const t = typeOf(id);
    const a = line(id);
    switch (t) {
      case "IFCPOLYLINE": {
        const pts = ((a.Points as unknown[]) ?? []).map((p) => point(refId(p)));
        if (pts.length < 2 || pts.some((p) => p === null)) return none("polyline with no points");
        return [{ kind: "poly", points: pts as number[][], closed: false }];
      }
      case "IFCINDEXEDPOLYCURVE": {
        // its segments in order, lines and arcs through the point list; with none, its points in the list's order
        const pid = refId(a.Points);
        const rows = pid === null ? undefined : (line(pid).CoordList as unknown[] | undefined);
        if (!Array.isArray(rows) || rows.length < 2) return none("indexed polyline with no points");
        const pts: number[][] = [];
        for (const r of rows) {
          const c = numbersOf(r);
          if (!c || c.length < 2) return none("indexed polyline with no points");
          pts.push([c[0] * m.mmPerLength, c[1] * m.mmPerLength, (c[2] ?? 0) * m.mmPerLength]);
        }
        if (!Array.isArray(a.Segments) || !a.Segments.length) return [{ kind: "poly", points: pts, closed: false }];
        // web-ifc gives the segments as nulls, so they are read from the file's text; failing that, the points are drawn
        // in their list's order (an arc's points as chords), and said so
        const segments = m.segmentsOf?.(id) ?? null;
        if (!segments || segments.some((g) => g.index.some((i) => i > pts.length))) {
          skipped[CHORDS] = (skipped[CHORDS] ?? 0) + 1;
          return [{ kind: "poly", points: pts, closed: false }];
        }
        // its arcs are queued now (their points come with the flush), and the runs are joined in the segments' order when the points
        // are first asked for; the join reads the arcs' points, so it cannot run before the flush
        const runs = segments.map((g) => g.index.map((i) => pts[i - 1]));
        const arcSlots: Slot[] = [];
        segments.forEach((g, k) => {
          if (g.kind !== "arc") return;
          const slot: Slot = { out: null };
          queue.push({ arc: [runs[k][0], runs[k][1], runs[k][2]], slot });
          arcSlots.push(slot);
        });
        return [
          deferredPoly(() => {
            const out: number[][] = [];
            const add = (run: number[][]): void => {
              const last = out[out.length - 1];
              const first = run[0];
              out.push(...(last && first && last[0] === first[0] && last[1] === first[1] && last[2] === first[2] ? run.slice(1) : run));
            };
            let arc = 0;
            segments.forEach((g, k) => add(g.kind === "arc" ? ready(arcSlots[arc++]) : runs[k]));
            return out;
          }, false),
        ];
      }
      case "IFCCOMPOSITECURVE":
      case "IFC2DCOMPOSITECURVE": {
        // its segments one after another (IFC 2x's 2D composite curve is the same entity, in the plane): an IFC4X3 curve segment (its own placement and parent curve), or an
        // IFC4 composite segment on a parent curve, reversed where it runs against the curve
        // the segments' curves in order; a segment on a parent curve reversed where it runs against it (the points are asked for below)
        const sources: Curve[] = [];
        for (const s of (a.Segments as unknown[]) ?? []) {
          const sid = refId(s);
          if (sid === null) continue;
          if (typeOf(sid) === "IFCCURVESEGMENT") sources.push(...segmentCurves(sid));
          else {
            const parent = refId(line(sid).ParentCurve);
            const same = boolOf(line(sid).SameSense);
            if (parent === null) continue;
            for (const c of curvesOf(parent, depth + 1, lazy)) {
              if (c.kind !== "poly" || same) sources.push(c);
              else if (lazy) sources.push(deferredPoly(() => [...c.points].reverse(), c.closed));
              else sources.push({ ...c, points: [...c.points].reverse() });
            }
          }
        }
        // the points: each source's in order, a point equal to the one before it dropped (to 1e-6 mm)
        const dedupe = (): number[][] => {
          const pts: number[][] = [];
          for (const c of sources) {
            if (c.kind !== "poly") continue;
            for (const p of c.points) {
              const last = pts[pts.length - 1];
              if (!last || last.some((v, k) => Math.abs(v - p[k]) > 1e-6)) pts.push(p);
            }
          }
          return pts;
        };
        if (!lazy) {
          const pts = dedupe();
          if (pts.length < 2) return none("composite curve with no polyline segments");
          return [{ kind: "poly", points: pts, closed: false }];
        }
        const curve = deferredPoly(() => {
          const pts = dedupe();
          return pts.length < 2 ? [] : pts;
        }, false);
        lazy.pending.push(curve);
        return [curve];
      }
      case "IFCCIRCLE": {
        const pos = refId(a.Position);
        const f = pos === null ? null : frameOf(pos);
        const r = numberOf(a.Radius);
        if (!f || r === null) return none("circle with no placement");
        const slot = circlePoints(f, r * m.mmPerLength, 0, 2 * Math.PI);
        return [deferredPoly(() => ready(slot), true)];
      }
      case "IFCELLIPSE": {
        // an ellipse's parameter is the parametric angle of its two semi-axes (SemiAxis1 along the placement's x, SemiAxis2 along y)
        const pos = refId(a.Position);
        const f = pos === null ? null : frameOf(pos);
        const r1 = numberOf(a.SemiAxis1);
        const r2 = numberOf(a.SemiAxis2);
        if (!f || r1 === null || r2 === null) return none("ellipse with no placement");
        const slot = circlePoints(f, r1 * m.mmPerLength, 0, 2 * Math.PI, r2 * m.mmPerLength);
        return [deferredPoly(() => ready(slot), true)];
      }
      case "IFCLINE": {
        // an untrimmed line runs on for ever: the caller clips it to what its grid spans
        const p = point(refId(a.Pnt));
        const d = unitDirOf(refId(a.Dir));
        if (!p || !d) return none("line with no point or direction");
        return [{ kind: "line", p, d }];
      }
      case "IFCTRIMMEDCURVE": {
        const basis = refId(a.BasisCurve);
        if (basis === null) return none("trimmed curve with no basis");
        const bt = typeOf(basis);
        const b = line(basis);
        const sense = boolOf(a.SenseAgreement);
        if (bt === "IFCCIRCLE") {
          const pos = refId(b.Position);
          const f = pos === null ? null : frameOf(pos);
          const r = numberOf(b.Radius);
          if (!f || r === null) return none("trimmed circle with no placement");
          const t1 = trimAngle(a.Trim1, f);
          const t2 = trimAngle(a.Trim2, f);
          if (t1 === null || t2 === null) return none("trimmed circle with a trim it can't read");
          return [trimmedArc(f, r * m.mmPerLength, r * m.mmPerLength, t1, t2, sense)];
        }
        if (bt === "IFCELLIPSE") {
          const pos = refId(b.Position);
          const f = pos === null ? null : frameOf(pos);
          const r1 = numberOf(b.SemiAxis1);
          const r2 = numberOf(b.SemiAxis2);
          if (!f || r1 === null || r2 === null) return none("trimmed ellipse with no placement");
          const rx = r1 * m.mmPerLength;
          const ry = r2 * m.mmPerLength;
          const t1 = trimAngle(a.Trim1, f, rx, ry);
          const t2 = trimAngle(a.Trim2, f, rx, ry);
          if (t1 === null || t2 === null) return none("trimmed ellipse with a trim it can't read");
          return [trimmedArc(f, rx, ry, t1, t2, sense)];
        }
        if (bt === "IFCLINE") {
          const p = point(refId(b.Pnt));
          const d = unitDirOf(refId(b.Dir));
          if (!p || !d) return none("trimmed line with no point or direction");
          const u1 = trimDistance(a.Trim1, p, d);
          const u2 = trimDistance(a.Trim2, p, d);
          if (u1 === null || u2 === null) return none("trimmed line with a trim it can't read");
          const pts = [u1, u2].map((u) => [0, 1, 2].map((i) => p[i] + u * d[i]));
          return [{ kind: "poly", points: sense ? pts : pts.reverse(), closed: false }];
        }
        return none("trimmed curve of a kind Rodeo doesn't read");
      }
      case "IFCGEOMETRICCURVESET":
      case "IFCGEOMETRICSET": {
        const out: Curve[] = [];
        for (const e of (a.Elements as unknown[]) ?? []) {
          const eid = refId(e);
          if (eid !== null) out.push(...curvesOf(eid, depth + 1, lazy));
        }
        return out;
      }
      default:
        return none("curve of a kind Rodeo doesn't read");
    }
  }

  /** the arc of a trimmed circle of radius R (millimetres) in frame f from t1 to t2, as the arc trimmedArc draws it */
  function arcPiece(f: Frame, R: number, t1: number, t2: number, sense: boolean): CurvePiece {
    // the arc's span is positive, in (0, 2π]: anticlockwise from t1 to t2 when the sense agrees, else clockwise from t1 (as trimmedArc)
    const span = (x: number): number => {
      let s = x;
      while (s <= 0) s += 2 * Math.PI;
      return s % (2 * Math.PI) || 2 * Math.PI;
    };
    const sweep = sense ? span(t2 - t1) : -span(t1 - t2);
    const at = (a: number): number[] => applyFrame(f, [R * Math.cos(a), R * Math.sin(a), 0]);
    return { kind: "arc", from: at(t1), to: at(t2), centre: [f.t[0], f.t[1], f.t[2]], radius: R, sweep, normal: [f.r[2], f.r[5], f.r[8]] };
  }

  /** the reverse of a piece: its ends swapped, and an arc's sweep negated */
  const reversedPiece = (p: CurvePiece): CurvePiece => (p.kind === "line" ? { kind: "line", from: p.to, to: p.from } : { ...p, from: p.to, to: p.from, sweep: -p.sweep });

  /**
   * an IFC BOOLEAN attribute (a SenseAgreement or SameSense) as a boolean: web-ifc gives an IFC4 file's as { value }, and an
   * IFC2X3 file's as the plain boolean, so both are read; a missing one ($) is true, as the schema's default sense
   */
  const boolOf = (v: unknown): boolean => {
    if (typeof v === "boolean") return v;
    return !(v !== null && typeof v === "object" && (v as { value?: unknown }).value === false);
  };

  /** whether each piece starts where the one before it ends, to 1e-3 mm */
  const joined = (ps: CurvePiece[]): boolean => ps.every((p, i) => i === 0 || ps[i - 1].to.every((v, k) => Math.abs(v - p.from[k]) <= 1e-3));

  /** the exact pieces of a curve (see CurveReader.pieces); null for a form not covered */
  function piecesOf(id: number, depth: number): CurvePiece[] | null {
    if (depth > 6) return null;
    const t = typeOf(id);
    const a = line(id);
    switch (t) {
      case "IFCPOLYLINE": {
        const pts = ((a.Points as unknown[]) ?? []).map((p) => point(refId(p)));
        if (pts.length < 2 || pts.some((p) => p === null)) return null;
        const out: CurvePiece[] = [];
        for (let i = 0; i + 1 < pts.length; i++) out.push({ kind: "line", from: pts[i] as number[], to: pts[i + 1] as number[] });
        return out;
      }
      case "IFCCOMPOSITECURVE":
      case "IFC2DCOMPOSITECURVE": {
        // each segment's parent curve, reversed where the segment runs against it; an IFC4X3 curve segment is not covered
        const out: CurvePiece[] = [];
        for (const s of (a.Segments as unknown[]) ?? []) {
          const sid = refId(s);
          if (sid === null || typeOf(sid) === "IFCCURVESEGMENT") return null;
          const seg = line(sid);
          const parent = refId(seg.ParentCurve);
          const sub = parent === null ? null : piecesOf(parent, depth + 1);
          if (!sub) return null;
          out.push(...(boolOf(seg.SameSense) ? sub : sub.slice().reverse().map(reversedPiece)));
        }
        return out.length && joined(out) ? out : null;
      }
      case "IFCCIRCLE": {
        // an untrimmed circle is one whole turn from its placement's x axis
        const pos = refId(a.Position);
        const f = pos === null ? null : frameOf(pos);
        const r = numberOf(a.Radius);
        if (!f || r === null || !(r > 0)) return null;
        return [arcPiece(f, r * m.mmPerLength, 0, 0, true)];
      }
      case "IFCTRIMMEDCURVE": {
        const basis = refId(a.BasisCurve);
        if (basis === null) return null;
        const bt = typeOf(basis);
        const b = line(basis);
        const sense = boolOf(a.SenseAgreement);
        if (bt === "IFCCIRCLE") {
          const pos = refId(b.Position);
          const f = pos === null ? null : frameOf(pos);
          const r = numberOf(b.Radius);
          if (!f || r === null || !(r > 0)) return null;
          const t1 = trimAngle(a.Trim1, f);
          const t2 = trimAngle(a.Trim2, f);
          if (t1 === null || t2 === null) return null;
          return [arcPiece(f, r * m.mmPerLength, t1, t2, sense)];
        }
        if (bt === "IFCLINE") {
          const p = point(refId(b.Pnt));
          const d = unitDirOf(refId(b.Dir));
          if (!p || !d) return null;
          const u1 = trimDistance(a.Trim1, p, d);
          const u2 = trimDistance(a.Trim2, p, d);
          if (u1 === null || u2 === null) return null;
          const [from, to] = [u1, u2].map((u) => [0, 1, 2].map((i) => p[i] + u * d[i]));
          return [{ kind: "line", from: sense ? from : to, to: sense ? to : from }];
        }
        return null;
      }
      default:
        return null;
    }
  }

  return {
    frame: (id: number) => frameOf(id),
    curves: (id: number) => {
      const hit = gathered.get(id);
      if (!hit) return curvesOf(id, 0, null);
      // a composite's none is counted when the points are first asked for; what the read skipped is counted each time it is asked for
      finishPending(hit);
      for (const [why, n] of Object.entries(hit.skips)) skipped[why] = (skipped[why] ?? 0) + n;
      return hit.curves;
    },
    skipped,
    pieces: (id: number) => piecesOf(id, 0),
    gather: (ids: number[]) => {
      for (const id of ids) {
        if (gathered.has(id)) continue;
        const before = { ...skipped };
        const log: LazyLog = { pending: [] };
        const cs = curvesOf(id, 0, log);
        // the skips are kept with the curves, and counted when they are read; the counter goes back to what it was
        const skips: Record<string, number> = {};
        for (const [why, n] of Object.entries(skipped)) if (n !== (before[why] ?? 0)) skips[why] = n - (before[why] ?? 0);
        for (const why of Object.keys(skipped)) {
          if (before[why] === undefined) delete skipped[why];
          else skipped[why] = before[why];
        }
        gathered.set(id, { curves: cs, skips, pending: log.pending });
      }
    },
  };
}
