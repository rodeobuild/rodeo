// Helix fixtures for the HELIX checks (dxfHelix.check.ts, dwg.check.ts): a measure of a drawn helix against its own
// fields, and composite cubic Beziers that draw a helix to build a test file from. Pure functions, no I/O.
// A helix's fields are the HelixFields of dxf.ts (helixFields); the measure takes them and the drawn samples.

import type { HelixFields } from "./read.ts";

export type V3 = { x: number; y: number; z: number };
const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const len = (a: V3): number => Math.hypot(a.x, a.y, a.z);
const unit = (a: V3): V3 => {
  const l = len(a);
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

/** The measures of one drawn helix against its own fields. Samples are the drawn polyline in world coordinates. */
export interface HelixMeasure {
  readonly samples: number;
  /** the largest |distance from the axis - expected radius| over the samples, in file units */
  readonly maxRadiusError: number;
  /** the largest |height - (start height + turn height times the turns turned)| over the samples, in file units */
  readonly maxRiseError: number;
  /** the turns the curve makes about the axis, from its unwrapped angle (should be the field 41) */
  readonly turnsMade: number;
  /** the radius the curve starts at and ends at, and the top radius the field gives */
  readonly startRadius: number;
  readonly endRadius: number;
  /** the height of the last sample above the first, against turns times turn height */
  readonly height: number;
  readonly expectedHeight: number;
  /** +1 when the curve turns about the axis the way its handedness says, -1 when it turns the other way */
  readonly sense: number;
  readonly fields: HelixFields;
}

/** Measures a drawn helix's world samples (plan points with the heights the reader keeps) against its fields. */
export function measureHelix(f: HelixFields, pts: readonly { x: number; y: number; z: number }[]): HelixMeasure {
  const a = unit(f.axis);
  const base: V3 = { x: f.base.x, y: f.base.y, z: f.base.z };
  // an orthonormal pair u, v about the axis: angles are measured from u towards v, right-handed about a
  const helper: V3 = Math.abs(a.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const u = unit(cross(helper, a));
  const v = cross(a, u);
  const startFrom = sub({ x: f.start.x, y: f.start.y, z: f.start.z }, base);
  const startAxial = dot(startFrom, a);
  const startRadius = len(sub(startFrom, { x: a.x * startAxial, y: a.y * startAxial, z: a.z * startAxial }));
  const height = f.turns * f.turnHeight;
  const sign = f.rightHanded ? 1 : -1;
  let maxRadiusError = 0;
  let maxRiseError = 0;
  let unwrapped = 0;
  let prevAngle = NaN;
  let axial0 = NaN;
  let sumAngle = 0;
  let last: { axial: number; radius: number; angle: number } | null = null;
  const rows: { axial: number; radius: number; angle: number }[] = [];
  for (const p of pts) {
    const d = sub(p, base);
    const axial = dot(d, a);
    const radial = sub(d, { x: a.x * axial, y: a.y * axial, z: a.z * axial });
    const radius = len(radial);
    const angle = Math.atan2(dot(d, v), dot(d, u));
    if (Number.isNaN(prevAngle)) {
      axial0 = axial;
    } else {
      let step = angle - prevAngle;
      while (step > Math.PI) step -= 2 * Math.PI;
      while (step <= -Math.PI) step += 2 * Math.PI;
      unwrapped += step;
    }
    prevAngle = angle;
    rows.push({ axial, radius, angle: unwrapped });
    last = { axial, radius, angle: unwrapped };
    sumAngle = unwrapped;
  }
  // the expected radius at each height: linear from the start radius to the top radius over the full height
  for (const r of rows) {
    const t = height > 0 ? (r.axial - axial0) / height : 0;
    const expectedR = startRadius + (f.radius - startRadius) * t;
    maxRadiusError = Math.max(maxRadiusError, Math.abs(r.radius - expectedR));
    maxRiseError = Math.max(maxRiseError, Math.abs(r.axial - axial0 - sign * f.turnHeight * (r.angle / (2 * Math.PI))));
  }
  const end = last ?? { axial: NaN, radius: NaN, angle: 0 };
  return {
    samples: rows.length,
    maxRadiusError,
    maxRiseError,
    turnsMade: Math.abs(sumAngle) / (2 * Math.PI),
    startRadius,
    endRadius: end.radius,
    height: end.axial - axial0,
    expectedHeight: height,
    sense: Math.sign(sumAngle),
    fields: f,
  };
}


// ---- built-in helixes: composite cubic Beziers, a quarter turn each, z linear in the parameter ----------------------

/** The options of a built helix: a right- or left-handed helix about +z from base, radius r0 at the bottom to r1 at the top. */
export interface BuiltHelix {
  readonly base: V3;
  readonly r0: number;
  readonly r1: number;
  readonly pitch: number;
  readonly turns: number;
  readonly rightHanded: boolean;
}

/** The control points and knots (cubic, clamped) of a built helix: the spline a HELIX holds, with each point's height. */
export function builtHelixSpline(opts: BuiltHelix): { ctrl: V3[]; knots: number[] } {
  // eight spans to a turn, each a cubic Bezier whose handles are the helix's velocity over a third of the span
  const S = Math.round(8 * opts.turns);
  const phi = (2 * Math.PI) / 8;
  const sgn = opts.rightHanded ? 1 : -1;
  const H = opts.turns * opts.pitch;
  const radiusAt = (s: number): number => opts.r0 + (opts.r1 - opts.r0) * (s / S);
  const zAt = (s: number): number => (H * s) / S;
  const point = (s: number, ang: number, r: number): V3 => ({
    x: opts.base.x + r * Math.cos(ang),
    y: opts.base.y + r * Math.sin(ang),
    z: opts.base.z + zAt(s),
  });
  // d/ds of (r cos a, r sin a), with a = sgn * phi * s and r linear in s: the velocity in the plan, per span
  const radial = (opts.r1 - opts.r0) / S;
  const velocity = (s: number): { x: number; y: number } => {
    const a = sgn * phi * s;
    const r = radiusAt(s);
    return { x: radial * Math.cos(a) - r * sgn * phi * Math.sin(a), y: radial * Math.sin(a) + r * sgn * phi * Math.cos(a) };
  };
  // a span from s to s + 1 (in spans): P0, P1, P2, P3; P1 and P2 at a third and two thirds of its height
  const ctrl: V3[] = [];
  for (let s = 0; s < S; s++) {
    const a0 = sgn * phi * s;
    const a1 = sgn * phi * (s + 1);
    const r0s = radiusAt(s);
    const r1s = radiusAt(s + 1);
    const p0 = point(s, a0, r0s);
    const p3 = point(s + 1, a1, r1s);
    // the handles are the curve's own velocity over a third of the span (a cubic Hermite span: the radius's change and
    // the turn both count), so the span follows the spiral rather than the circle alone
    const d0 = velocity(s);
    const d1 = velocity(s + 1);
    const p1: V3 = { x: p0.x + d0.x / 3, y: p0.y + d0.y / 3, z: opts.base.z + zAt(s + 1 / 3) };
    const p2: V3 = { x: p3.x - d1.x / 3, y: p3.y - d1.y / 3, z: opts.base.z + zAt(s + 2 / 3) };
    ctrl.push(p0, p1, p2);
  }
  const last = point(S, sgn * phi * S, radiusAt(S));
  ctrl.push(last);
  const knots: number[] = [0, 0, 0, 0];
  for (let s = 1; s < S; s++) knots.push(s, s, s);
  knots.push(S, S, S, S);
  return { ctrl, knots };
}

/** A right- or left-handed helix as a HELIX entity's DXF text (the spline of builtHelixSpline, then the helix's own fields). */
export function builtHelixText(opts: BuiltHelix): string {
  const { ctrl, knots } = builtHelixSpline(opts);
  const n = ctrl.length;
  const f = (x: number): string => x.toFixed(12);
  const lines: string[] = [];
  const pair = (code: number, value: string | number): void => {
    lines.push(String(code), String(value));
  };
  pair(0, "SECTION");
  pair(2, "HEADER");
  pair(9, "$ACADVER");
  pair(1, "AC1021");
  pair(0, "ENDSEC");
  pair(0, "SECTION");
  pair(2, "ENTITIES");
  pair(0, "HELIX");
  pair(5, "1A0");
  pair(100, "AcDbEntity");
  pair(8, "0");
  pair(100, "AcDbSpline");
  pair(70, 0);
  pair(71, 3);
  pair(72, knots.length);
  pair(73, n);
  pair(74, 0);
  for (const kv of knots) pair(40, f(kv));
  for (const c of ctrl) {
    pair(10, f(c.x));
    pair(20, f(c.y));
    pair(30, f(c.z));
  }
  pair(100, "AcDbHelix");
  pair(90, 33);
  pair(91, 29);
  pair(10, f(opts.base.x));
  pair(20, f(opts.base.y));
  pair(30, f(opts.base.z));
  pair(11, f(opts.base.x + opts.r0));
  pair(21, f(opts.base.y));
  pair(31, f(opts.base.z));
  pair(12, "0.0");
  pair(22, "0.0");
  pair(32, "1.0");
  pair(40, f(opts.r1));
  pair(41, f(opts.turns));
  pair(42, f(opts.pitch));
  pair(290, opts.rightHanded ? 1 : 0);
  pair(280, 1);
  pair(0, "ENDSEC");
  pair(0, "EOF");
  return lines.join("\n") + "\n";
}

