// The solid a legacy Blender curve makes from its own bevel or extrusion, as Blender's to_mesh gives it: a round
// bevel (its profile swept along each spline, with the caps of an open spline), an extrusion (the profile split and
// moved apart by it, or a two-point profile alone, one unit either side of the spline), the bevel's fill (HALF, FRONT
// or BACK: a half or a quarter of the profile), and for a flat curve a fill of its closed splines at the bevel's top
// and bottom (the bevel's ring between them). Checked against Blender 4.4 on the check's bevel fixture: the same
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

/**
 * Blender's bevel fill (curve_bevel.cc's CurveBevelFillType): the whole loop (no fill bit), the back quarter (CU_BACK),
 * the front quarter (CU_FRONT), or the half with both bits (HALF on a 3D curve, BOTH on a 2D one).
 */
export type BevelFill = "full" | "back" | "front" | "half";

export interface SolidSpec {
  /** the spline closes on its first point */
  closed: boolean;
  /** the curve is 3D (Curve.flag's 3D bit); a 2D curve keeps its points' z but takes its directions in the plane */
  is3D: boolean;
  /** the bevel depth: the profile's radius (0 for an extrusion alone) */
  radius: number;
  /** the bevel resolution (Curve.bevresol): the profile has 4 + 2 * resolution points */
  resolution: number;
  /** the spline's end caps (Curve.flag's fill caps bit), drawn on an open bevel */
  caps: boolean;
  /** the extrusion (Curve.ext1): the profile's two halves moved apart by it, or a sheet from one side to the other with no bevel */
  extrude: number;
  /** the bevel's fill (Curve.flag's front and back bits); FULL when neither bit is set */
  fill?: BevelFill;
  /** the tangent at each point (flat x, y, z), where the curve gives one (a Bezier's derivative); else the chords' average */
  tangents?: number[];
}

/** The faces of one spline's solid, and the bevel's first and last ring of points (for a flat curve's fill). */
export interface SolidSweep {
  /** the sweep's quads and the caps of an open spline, each a flat run of its corners' x, y, z */
  faces: number[][];
  /** the profile's first point at each bevel point (x, y, z, flat): the back fill's ring on a flat curve */
  first: number[];
  /** the profile's last point at each bevel point (x, y, z, flat): the front fill's ring on a flat curve */
  last: number[];
}

/**
 * The bevel's profile as Blender's curve_bevel.cc builds it, as (horizontal, vertical) pairs before it is swept along a
 * spline. With no extrusion and the whole loop, the loop is evenly spaced (curve_bevel_make_full_circle). Otherwise
 * (curve_bevel_make_extrude_and_fill) the loop is made of quarter arcs of resolution + 1 steps, moved up and down by the
 * extrusion, so a HALF, FRONT or BACK fill is part of it and an extrusion splits the loop into its two halves, joined by
 * straight sides. With no bevel radius, an extrusion alone is the two-point profile (curve_bevel_make_only_extrude).
 * closed is whether the profile is a full loop (Blender's DL_POLY); an open one (DL_SEGM) has no quad between its last
 * point and its first, and its ends are the caps.
 */
export function bevelProfile(radius: number, extrude: number, resolution: number, fill: BevelFill): { pts: [number, number][]; closed: boolean } {
  if (radius <= 0) return { pts: [[0, -extrude], [0, extrude]], closed: false };
  if (extrude <= 0 && fill === "full") {
    const nr = 4 + 2 * resolution;
    const d = (2 * Math.PI) / nr;
    let angle = -(nr - 1) * d;
    const pts: [number, number][] = [];
    for (let i = 0; i < nr; i++) {
      pts.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
      angle += d;
    }
    return { pts, closed: true };
  }
  const dangle = (Math.PI / 2) / (resolution + 1);
  const quarter: [number, number][] = [];
  for (let i = 0; i <= resolution; i++) quarter.push([Math.cos(i * dangle) * radius, Math.sin(i * dangle) * radius]);
  const pts: [number, number][] = [];
  const back = fill === "back" || fill === "half" || fill === "full";
  const front = fill === "front" || fill === "half" || fill === "full";
  // the back section, from the bottom point up to the back's last quarter point
  if (back) {
    pts.push([0, -extrude - radius]);
    for (let i = resolution; i >= 0; i--) pts.push([quarter[i][0], -quarter[i][1] - extrude]);
  }
  // a lone back or front quarter is closed off by the extrusion's straight side
  if (extrude > 0 && (fill === "front" || fill === "back")) pts.push([radius, fill === "front" ? -extrude : extrude]);
  // the front section, from the front's first quarter point up to the top point (a loop with no extrusion shares its first point with the back)
  if (front) {
    const start = extrude === 0 && fill !== "front" ? 1 : 0;
    for (let i = start; i <= resolution; i++) pts.push([quarter[i][0], quarter[i][1] + extrude]);
    pts.push([0, extrude + radius]);
  }
  // the other half of a full loop, back round to the bottom point
  if (fill === "full") {
    for (let i = resolution; i > 0; i--) pts.push([-quarter[i][0], quarter[i][1] + extrude]);
    if (extrude > 0) pts.push([-radius, extrude]);
    for (let i = 0; i <= resolution; i++) pts.push([-quarter[i][0], -quarter[i][1] - extrude]);
  }
  return { pts, closed: fill === "full" };
}

/**
 * The faces of a spline's solid: solidSweep's faces, for a caller that needs no more than them. pts is the spline's points,
 * x, y, z each, in the order the curve runs. Each face is a flat run of its corners' x, y, z. Returns null where Blender's
 * frame is undefined.
 */
export function solidFaces(pts: number[], spec: SolidSpec): number[][] | null {
  return solidSweep(pts, spec)?.faces ?? null;
}

/**
 * A spline's solid swept from its own points, as Blender's displist code sweeps a bevel: at each point the profile is
 * placed in the frame of the curve there (the up vector propagated with the least twist, the horizontal taken from the
 * tangent), and each pair of rings makes quads (displist_surf_indices, BKE_displist_surfindex_get: a closed profile
 * wraps, an open one has one quad fewer than its points). An open spline's ends are capped by the profile at each end.
 * Returns null where Blender's frame is undefined or the spec is one this does not make (a profile with no points).
 */
export function solidSweep(pts: number[], spec: SolidSpec): SolidSweep | null {
  const m = pts.length / 3;
  if (m < 2) return null;
  const fill = spec.fill ?? "full";
  const prof = bevelProfile(spec.radius, spec.extrude, spec.resolution, fill);
  const n = prof.pts.length;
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
  const U0 = spec.is3D ? unit(sub(Z, mul(T[0], dot(Z, T[0])))) : Z;
  if (!U0) return null;
  let U: V = U0;
  // a profile point (h, v) sits at the spline point + v up + h across (across is minus the tangent's cross with up, the
  // horizontal normal Blender's sina and cosa give a 2D curve)
  const rings: V[][] = [];
  for (let i = 0; i < m; i++) {
    if (i > 0) {
      const prev = T[i - 1];
      const next = unit(sub(turnTo(U, prev, T[i]), mul(T[i], dot(turnTo(U, prev, T[i]), T[i]))));
      if (!next) return null;
      U = next;
    }
    const across = cross(T[i], U);
    const ring: V[] = prof.pts.map(([h, v]) => add(add(P[i], mul(U, v)), mul(across, -h * stretch[i])));
    rings.push(ring);
  }
  const faces: number[][] = [];
  const pushFace = (corners: V[]): void => {
    const f: number[] = [];
    for (const c of corners) f.push(c[0], c[1], c[2]);
    faces.push(f);
  };
  // the sides: a quad between each pair of rings, the profile's segments in turn (one fewer when the profile is open)
  const quads = prof.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = rings[i];
    const b = rings[(i + 1) % m];
    for (let k = 0; k < quads; k++) pushFace([a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]]);
  }
  // the caps of an open bevel: its profile at each end, fanned from its first point (the profile is convex)
  if (spec.caps && !spec.closed) {
    for (const ring of [rings[0], rings[m - 1]]) {
      for (let k = 1; k < n - 1; k++) pushFace([ring[0], ring[k], ring[k + 1]]);
    }
  }
  const first: number[] = [];
  const last: number[] = [];
  for (const ring of rings) {
    first.push(ring[0][0], ring[0][1], ring[0][2]);
    last.push(ring[n - 1][0], ring[n - 1][1], ring[n - 1][2]);
  }
  return { faces, first, last };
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
 * Whether Blender reverses each closed flat (2D) spline's bevel list before it sweeps the bevel, as curve.cc's
 * BKE_curve_bevelList_make does in its turning direction step: a spline is reversed when its hole flag equals its turning
 * direction. The turning direction is read at the spline's left-most point (the first of the least x) from that point and
 * its two neighbours: 1 when the cross term (x1 - x0)(y0 - y2) + (y0 - y1)(x0 - x2) is positive, else 0. The hole flag is
 * the spline's nesting depth among the closed splines, odd when inside an odd number of them. Reversing the list turns the
 * bevel's horizontal side over, so a closed spline's bevel sits on the other side from an open one's, as Blender's does.
 * rings are the closed splines' points (flat x, y, z); the result is one flag per ring.
 */
export function bevelReversed(rings: number[][]): boolean[] {
  return rings.map((r, i) => {
    const n = r.length / 3;
    if (n < 3) return false;
    let left = 0;
    for (let k = 1; k < n; k++) if (r[3 * left] > r[3 * k]) left = k;
    const prev = (left - 1 + n) % n;
    const next = (left + 1) % n;
    const [x1, y1] = [r[3 * left], r[3 * left + 1]];
    const [x0, y0] = [r[3 * prev], r[3 * prev + 1]];
    const [x2, y2] = [r[3 * next], r[3 * next + 1]];
    const inp = (x1 - x0) * (y0 - y2) + (y0 - y1) * (x0 - x2);
    const dir = inp > 0 ? 1 : 0;
    let depth = 0;
    for (let j = 0; j < rings.length; j++) {
      if (j === i || rings[j].length < 9) continue;
      const xy: number[] = [];
      for (let k = 0; k < rings[j].length; k += 3) xy.push(rings[j][k], rings[j][k + 1]);
      if (ringHolds(r[0], r[1], xy)) depth++;
    }
    return depth % 2 === dir;
  });
}

/**
 * The faces of a flat (2D) curve's fill: the region inside its closed splines, by nesting. A spline inside an odd number
 * of others is a hole of the smallest one holding it; a spline inside a hole is an outline of its own. Each outline with
 * its holes is triangulated by earcut. rings are the splines' points (flat x, y, z: the fill keeps each point's z, so a
 * fill on a bevel's top or bottom sits at that height); the faces returned are triangles of flat x, y, z. Null where a
 * ring has no area, the caller then draws no fill.
 */
export function fillFaces(rings: number[][]): number[][] | null {
  // a ring's repeated points (a Bezier's end meeting its start, two equal keys) are one point, as Blender's bevel list has them
  const xy: number[][] = [];
  const zs: number[][] = [];
  for (const r of rings) {
    const q: number[] = [];
    const qz: number[] = [];
    for (let i = 0; i < r.length; i += 3) {
      const x = r[i];
      const y = r[i + 1];
      const n = q.length;
      if (n >= 2 && Math.abs(q[n - 2] - x) < 1e-12 && Math.abs(q[n - 1] - y) < 1e-12) continue;
      q.push(x, y);
      qz.push(r[i + 2]);
    }
    while (q.length >= 4 && Math.abs(q[q.length - 2] - q[0]) < 1e-12 && Math.abs(q[q.length - 1] - q[1]) < 1e-12) {
      q.length -= 2;
      qz.length -= 1;
    }
    xy.push(q);
    zs.push(qz);
  }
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
    const z = [...zs[o]];
    const holes: number[] = [];
    for (let h = 0; h < xy.length; h++) {
      if (depth[h] % 2 === 1 && container[h] === o) {
        holes.push(data.length / 2);
        data.push(...xy[h]);
        z.push(...zs[h]);
      }
    }
    const idx = earcut(data, holes, 2);
    for (let t = 0; t < idx.length; t += 3) {
      const f: number[] = [];
      for (let k = 0; k < 3; k++) f.push(data[2 * idx[t + k]], data[2 * idx[t + k] + 1], z[idx[t + k]]);
      faces.push(f);
    }
  }
  return faces;
}
