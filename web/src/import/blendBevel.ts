// The solid a legacy Blender curve makes from its own bevel or extrusion, as Blender's to_mesh gives it: a round
// bevel (its profile swept along each spline, with the caps of an open spline) and an extrusion (a two-point profile,
// one unit either side of the spline, as a sheet). Checked against Blender 4.4 on the check's bevel fixture: the same
// points within 1e-5 and the same face count, for 3D and 2D curves, open and closed, with corners, caps on and off.
// Refused (null) where Blender's frame is undefined, a segment runs straight up (a 2D curve's horizontal direction is
// zero there, or a 3D curve's up vector is parallel to it), so the caller counts the solid and draws nothing.

import earcut from "earcut";

type V = [number, number, number];

const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V): number => Math.hypot(a[0], a[1], a[2]);
const EPS = 1e-12;

/** A unit vector, or null when the vector has no length. */
function unit(a: V): V | null {
  const l = len(a);
  return l < EPS ? null : mul(a, 1 / l);
}

/** The vector turned by the least rotation that takes a onto b (both unit). */
function turnTo(v: V, a: V, b: V): V {
  const k = cross(a, b);
  const s = len(k);
  const c = dot(a, b);
  if (s < EPS) return v;
  const ax = mul(k, 1 / s);
  const th = Math.atan2(s, c);
  return add(add(mul(v, Math.cos(th)), mul(cross(ax, v), Math.sin(th))), mul(ax, dot(ax, v) * (1 - Math.cos(th))));
}

export interface SolidSpec {
  /** the spline closes on its first point */
  closed: boolean;
  /** the curve is 3D (Curve.flag's 3D bit); a 2D curve keeps its points' z but takes its directions in the plane */
  is3D: boolean;
  /** the bevel depth: the profile's radius (0 for an extrusion alone) */
  radius: number;
  /** the bevel resolution (Curve.bevresol): the profile has 4 + 2 * resolution points */
  resolution: number;
  /** the spline's end caps (Curve.flag's fill caps bit), drawn on an open round bevel */
  caps: boolean;
  /** the extrusion (Curve.ext1): with no bevel, a sheet from one side of the spline to the other */
  extrude: number;
  /** the tangent at each point (flat x, y, z), where the curve gives one (a Bezier's derivative); else the chords' average */
  tangents?: number[];
}

/**
 * The faces of a spline's solid. pts is the spline's points, x, y, z each, in the order the curve runs. Each face is a
 * flat run of its corners' x, y, z. Returns null where Blender's frame is undefined or the spec is one this does not
 * make (an extrusion with caps, or both a bevel and an extrusion, which the caller refuses before it gets here).
 */
export function solidFaces(pts: number[], spec: SolidSpec): number[][] | null {
  const m = pts.length / 3;
  if (m < 2) return null;
  if (spec.radius > 0 && spec.extrude > 0) return null;
  if (spec.extrude > 0 && spec.caps) return null;
  const P: V[] = [];
  for (let i = 0; i < m; i++) P.push([pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]]);
  const segs = spec.closed ? m : m - 1;
  // each segment's unit direction (in the plane of a 2D curve, where its z is not used)
  const flat = (v: V): V => (spec.is3D ? v : [v[0], v[1], 0]);
  const dirs: V[] = [];
  for (let i = 0; i < segs; i++) {
    const d = unit(flat(sub(P[(i + 1) % m], P[i])));
    if (!d) return null;
    dirs.push(d);
  }
  // each point's tangent: the normalised sum of its two segments' unit directions, or the one segment at an open end
  const T: V[] = [];
  const stretch: number[] = [];
  for (let i = 0; i < m; i++) {
    const a = spec.closed ? dirs[(i - 1 + segs) % segs] : i > 0 ? dirs[i - 1] : null;
    const b = spec.closed ? dirs[i % segs] : i < segs ? dirs[i] : null;
    const given = spec.tangents && !Number.isNaN(spec.tangents[3 * i]) ? unit(flat([spec.tangents[3 * i], spec.tangents[3 * i + 1], spec.tangents[3 * i + 2]])) : null;
    if (given) {
      T.push(given);
      stretch.push(1);
    } else if (a && b) {
      const t = unit(add(a, b));
      if (!t) return null;
      T.push(t);
      // a 2D curve's miter: the side of its profile stretches by 1 / cos(half the turn between its segments)
      const half = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / 2;
      const c = Math.cos(half);
      if (c < 1e-9) return null;
      stretch.push(spec.is3D ? 1 : 1 / c);
    } else {
      T.push((a ?? b) as V);
      stretch.push(1);
    }
  }
  // the first frame's up vector: Z for a 2D curve; for a 3D one, Z with its tangent part taken out
  const Z: V = [0, 0, 1];
  let U: V | null = spec.is3D ? unit(sub(Z, mul(T[0], dot(Z, T[0])))) : Z;
  if (!U) return null;
  const rings: V[][] = [];
  const n = spec.extrude > 0 ? 2 : 4 + 2 * spec.resolution;
  for (let i = 0; i < m; i++) {
    if (i > 0) {
      const prev = T[i - 1];
      U = unit(sub(turnTo(U, prev, T[i]), mul(T[i], dot(turnTo(U, prev, T[i]), T[i]))));
      if (!U) return null;
    }
    const Vv = cross(T[i], U);
    const ring: V[] = [];
    if (spec.extrude > 0) {
      ring.push(add(P[i], mul(U, spec.extrude)), add(P[i], mul(U, -spec.extrude)));
    } else {
      for (let k = 0; k < n; k++) {
        const th = (2 * Math.PI * (k + 1)) / n - Math.PI / 2;
        ring.push(add(add(P[i], mul(U, spec.radius * Math.cos(th))), mul(Vv, spec.radius * Math.sin(th) * stretch[i])));
      }
    }
    rings.push(ring);
  }
  const faces: number[][] = [];
  const pushFace = (corners: V[]): void => {
    const f: number[] = [];
    for (const c of corners) f.push(c[0], c[1], c[2]);
    faces.push(f);
  };
  // the sides: a quad between each pair of rings (an extrusion's sheet is one quad between its two points)
  for (let i = 0; i < segs; i++) {
    const a = rings[i];
    const b = rings[(i + 1) % m];
    if (spec.extrude > 0) pushFace([a[0], a[1], b[1], b[0]]);
    else for (let k = 0; k < n; k++) pushFace([a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]]);
  }
  // the caps of an open round bevel: its profile at each end, fanned from its first point (a circle is convex)
  if (spec.caps && !spec.closed) {
    for (const ring of [rings[0], rings[m - 1]]) {
      for (let k = 1; k < n - 1; k++) pushFace([ring[0], ring[k], ring[k + 1]]);
    }
  }
  return faces;
}

/** The area of a flat ring of x, y pairs (shoelace), always positive. */
function ringArea(xy: number[]): number {
  let a = 0;
  for (let i = 0; i < xy.length; i += 2) {
    const j = (i + 2) % xy.length;
    a += xy[i] * xy[j + 1] - xy[j] * xy[i + 1];
  }
  return Math.abs(a) / 2;
}

/** Whether the point (x, y) lies inside the flat ring of x, y pairs (even-odd ray casting). */
function ringHolds(x: number, y: number, xy: number[]): boolean {
  let inside = false;
  for (let i = 0, j = xy.length - 2; i < xy.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [xy[i], xy[i + 1], xy[j], xy[j + 1]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The faces of a flat (2D) curve's fill: the region inside its closed splines, by nesting. A spline inside an odd number
 * of others is a hole of the smallest one holding it; a spline inside a hole is an outline of its own. Each outline with
 * its holes is triangulated by earcut. rings are the splines' points (flat x, y, z; z is not used); the faces returned are
 * triangles of flat x, y, z with z 0. Null where a ring has no area, the caller then draws no fill.
 */
export function fillFaces(rings: number[][]): number[][] | null {
  // a ring's repeated points (a Bezier's end meeting its start, two equal keys) are one point, as Blender's bevel list has them
  const xy = rings.map((r) => {
    const q: number[] = [];
    for (let i = 0; i < r.length; i += 3) {
      const x = r[i];
      const y = r[i + 1];
      const n = q.length;
      if (n >= 2 && Math.abs(q[n - 2] - x) < 1e-12 && Math.abs(q[n - 1] - y) < 1e-12) continue;
      q.push(x, y);
    }
    while (q.length >= 4 && Math.abs(q[q.length - 2] - q[0]) < 1e-12 && Math.abs(q[q.length - 1] - q[1]) < 1e-12) q.length -= 2;
    return q;
  });
  const area = xy.map(ringArea);
  if (area.some((a) => !(a > 1e-12))) return null;
  const depth: number[] = [];
  const container: number[] = [];
  for (let i = 0; i < xy.length; i++) {
    let d = 0;
    let best = -1;
    for (let j = 0; j < xy.length; j++) {
      if (j !== i && ringHolds(xy[i][0], xy[i][1], xy[j])) {
        d++;
        if (best < 0 || area[j] < area[best]) best = j;
      }
    }
    depth.push(d);
    container.push(best);
  }
  const faces: number[][] = [];
  for (let o = 0; o < xy.length; o++) {
    if (depth[o] % 2 !== 0) continue;
    const data = [...xy[o]];
    const holes: number[] = [];
    for (let h = 0; h < xy.length; h++) {
      if (depth[h] % 2 === 1 && container[h] === o) {
        holes.push(data.length / 2);
        data.push(...xy[h]);
      }
    }
    const idx = earcut(data, holes, 2);
    for (let t = 0; t < idx.length; t += 3) {
      const f: number[] = [];
      for (let k = 0; k < 3; k++) f.push(data[2 * idx[t + k]], data[2 * idx[t + k] + 1], 0);
      faces.push(f);
    }
  }
  return faces;
}

