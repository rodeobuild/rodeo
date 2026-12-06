// IFC's placements and 2D curves, for the parts web-ifc doesn't mesh: grid axes and annotation curves.
// web-ifc gives triangles only, so these are read from the file's own lines: a placement chain
// (IfcLocalPlacement and IfcAxis2Placement2D/3D) as a frame, and a curve (IfcPolyline, IfcIndexedPolyCurve,
// IfcCompositeCurve, IfcCircle, IfcTrimmedCurve on an IfcLine or IfcCircle, IfcGeometricCurveSet) as
// polylines in millimetres. Lengths and angles come through the file's own units. A curve with a form
// not set out here (an arc segment of an IfcIndexedPolyCurve drawn as chords, an ellipse, a B-spline) is
// read as far as it goes, or not at all, and counted in `skipped`. It reads only what the IFC text says,
// so it runs under Node in checks.

import type { IfcAPI } from "web-ifc";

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
}

/** A model's placements and curves, read with the file's units. */
export interface CurveReader {
  /** the frame of a placement (an IfcLocalPlacement or an IfcAxis2Placement2D or 3D), or null when it has a form not read here */
  frame(id: number): Frame | null;
  /** the curves a curve item makes, in its own coordinates; a curve it can't read gives none and is counted in `skipped` */
  curves(id: number): Curve[];
  /** what was left out of the curves read, by reason, with how many */
  skipped: Record<string, number>;
}

/** The curve reader of a model. Each placement is read once, however many curves share it. */
export function curveReader(api: IfcAPI, model: number, m: Measures): CurveReader {
  const line = (id: number): Line => api.GetLine(model, id) as Line;
  const typeOf = (id: number): string => api.GetNameFromTypeCode(api.GetLineType(model, id)).toUpperCase();
  const skipped: Record<string, number> = {};
  const none = (why: string): Curve[] => {
    skipped[why] = (skipped[why] ?? 0) + 1;
    return [];
  };
  const frames = new Map<number, Frame | null>();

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

  /** the points of a circle of `radius` in its frame, from `start` round through `sweep` radians */
  function circlePoints(f: Frame, radius: number, start: number, sweep: number): number[][] {
    const steps = Math.max(8, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * 96));
    const pts: number[][] = [];
    for (let k = 0; k <= steps; k++) {
      const a = start + (sweep * k) / steps;
      pts.push(applyFrame(f, [radius * Math.cos(a), radius * Math.sin(a), 0]));
    }
    return pts;
  }

  /** a trim of a circle as an angle: a point's angle about the centre, or a parameter in the file's plane-angle unit */
  function trimAngle(list: unknown, f: Frame): number | null {
    const first = Array.isArray(list) ? list[0] : undefined;
    if (first === undefined) return null;
    const pid = refId(first);
    if (pid !== null) {
      const p = point(pid);
      if (!p) return null;
      const d = [p[0] - f.t[0], p[1] - f.t[1], p[2] - f.t[2]];
      return Math.atan2(dot(d, [f.r[1], f.r[4], f.r[7]]), dot(d, [f.r[0], f.r[3], f.r[6]]));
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

  function curvesOf(id: number, depth: number): Curve[] {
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
        // its points in order; an arc segment (IfcArcIndex) is drawn as the chord between its points
        const pid = refId(a.Points);
        const rows = pid === null ? undefined : (line(pid).CoordList as unknown[] | undefined);
        if (!Array.isArray(rows) || rows.length < 2) return none("indexed polyline with no points");
        const pts: number[][] = [];
        for (const r of rows) {
          const c = numbersOf(r);
          if (!c || c.length < 2) return none("indexed polyline with no points");
          pts.push([c[0] * m.mmPerLength, c[1] * m.mmPerLength, (c[2] ?? 0) * m.mmPerLength]);
        }
        if (Array.isArray(a.Segments) && a.Segments.length) skipped[CHORDS] = (skipped[CHORDS] ?? 0) + 1;
        return [{ kind: "poly", points: pts, closed: false }];
      }
      case "IFCCOMPOSITECURVE": {
        // its segments one after another, each reversed where it runs against the curve
        const pts: number[][] = [];
        for (const s of (a.Segments as unknown[]) ?? []) {
          const sid = refId(s);
          const parent = sid === null ? null : refId(line(sid).ParentCurve);
          if (sid === null || parent === null) continue;
          const same = (line(sid).SameSense as { value?: unknown } | null)?.value !== false;
          for (const c of curvesOf(parent, depth + 1)) {
            if (c.kind !== "poly") continue;
            for (const p of same ? c.points : [...c.points].reverse()) {
              const last = pts[pts.length - 1];
              if (!last || last.some((v, k) => Math.abs(v - p[k]) > 1e-6)) pts.push(p);
            }
          }
        }
        if (pts.length < 2) return none("composite curve with no polyline segments");
        return [{ kind: "poly", points: pts, closed: false }];
      }
      case "IFCCIRCLE": {
        const pos = refId(a.Position);
        const f = pos === null ? null : frameOf(pos);
        const r = numberOf(a.Radius);
        if (!f || r === null) return none("circle with no placement");
        return [{ kind: "poly", points: circlePoints(f, r * m.mmPerLength, 0, 2 * Math.PI), closed: true }];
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
        const sense = (a.SenseAgreement as { value?: unknown } | null)?.value !== false;
        if (bt === "IFCCIRCLE") {
          const pos = refId(b.Position);
          const f = pos === null ? null : frameOf(pos);
          const r = numberOf(b.Radius);
          if (!f || r === null) return none("trimmed circle with no placement");
          const t1 = trimAngle(a.Trim1, f);
          const t2 = trimAngle(a.Trim2, f);
          if (t1 === null || t2 === null) return none("trimmed circle with a trim it can't read");
          // a trim that wraps past the start runs on round to it; a sweep of more than a turn is read as the turn it covers
          let sweep = t2 - t1;
          while (sweep <= 0) sweep += 2 * Math.PI;
          sweep = sweep % (2 * Math.PI) || 2 * Math.PI;
          const pts = circlePoints(f, r * m.mmPerLength, t1, sweep);
          return [{ kind: "poly", points: sense ? pts : pts.reverse(), closed: false }];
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
          if (eid !== null) out.push(...curvesOf(eid, depth + 1));
        }
        return out;
      }
      default:
        return none("curve of a kind Rodeo doesn't read");
    }
  }

  return {
    frame: (id: number) => frameOf(id),
    curves: (id: number) => curvesOf(id, 0),
    skipped,
  };
}
