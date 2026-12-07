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

/** A round bevel's quarter at unit size: resolution + 1 points, each a quarter-turn step of the circle (curve_bevel.cc's bevel_quarter_fill). */
function roundQuarter(resolution: number): [number, number][] {
  const dangle = (Math.PI / 2) / (resolution + 1);
  const quarter: [number, number][] = [];
  for (let i = 0; i <= resolution; i++) quarter.push([Math.cos(i * dangle), Math.sin(i * dangle)]);
  return quarter;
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
  /** the spline's end caps (Curve.flag's fill caps bit), drawn on an open bevel */
  caps: boolean;
  /** the extrusion (Curve.ext1): the profile's two halves moved apart by it, or a sheet from one side to the other with no bevel */
  extrude: number;
  /** the bevel's fill (Curve.flag's front and back bits); FULL when neither bit is set */
  fill?: BevelFill;
  /** the tangent at each point (flat x, y, z), where the curve gives one (a Bezier's derivative); else the chords' average */
  tangents?: number[];
  /** a profile bevel's quarter (Curve.bevel_mode PROFILE): resolution + 1 points at unit size, index 0 is (1, 0); absent for a round bevel */
  profile?: [number, number][];
  /** a bevel object's section (Curve.bevel_mode OBJECT): its points (horizontal, vertical) and whether it is a loop; replaces the bevel's profile */
  section?: { pts: [number, number][]; closed: boolean };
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
export function bevelProfile(
  radius: number,
  extrude: number,
  resolution: number,
  fill: BevelFill,
  profile?: [number, number][],
): { pts: [number, number][]; closed: boolean } {
  if (radius <= 0) return { pts: [[0, -extrude], [0, extrude]], closed: false };
  // a profile bevel (Curve.bevel_mode PROFILE) never takes the round's full circle: its quarter comes from its curve
  if (!profile && extrude <= 0 && fill === "full") {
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
  // the quarter: the round's arc at resolution + 1 steps, or a profile's sampled points (unit size, scaled here)
  const unitQuarter = profile ?? roundQuarter(resolution);
  const quarter: [number, number][] = unitQuarter.map(([x, y]) => [x * radius, y * radius]);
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
  const prof = spec.section ?? bevelProfile(spec.radius, spec.extrude, spec.resolution, fill, spec.profile);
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
  // each point's up vector, propagated with the least twist from the first point (curve.cc's minimum twist). A closed
  // spline's frames do not come back to where they start exactly as Blender's do (see the Open questions on the page),
  // so a closed curved spline's solid is not exact.
  const Us: V[] = [U0];
  let U: V = U0;
  for (let i = 1; i < m; i++) {
    const prev = T[i - 1];
    const next = unit(sub(turnTo(U, prev, T[i]), mul(T[i], dot(turnTo(U, prev, T[i]), T[i]))));
    if (!next) return null;
    U = next;
    Us.push(U);
  }
  // a profile point (h, v) sits at the spline point + v up + h across (across is minus the tangent's cross with up, the
  // horizontal normal Blender's sina and cosa give a 2D curve)

  const rings: V[][] = [];
  for (let i = 0; i < m; i++) {
    const Ui = Us[i];
    const across = cross(T[i], Ui);
    const ring: V[] = prof.pts.map(([h, v]) => add(add(P[i], mul(Ui, v)), mul(across, -h * stretch[i])));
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

// ----------------------------------------------------------------------------------------------------------------------
// The profile bevel (Curve.bevel_mode PROFILE): the sampled points of a curve profile, as Blender's curveprofile.cc
// samples them (create_samples, create_samples_even_spacing, curveprofile_make_table and curveprofile_make_segments_table).
// The file keeps only the profile's control points and their handles; the table and the segments are worked out here.

/** The handle types a profile point takes (DNA_curve_types.h's eBezTriple_Handle): free, auto, vector, align */
const HD_FREE = 0;
const HD_AUTO = 1;
const HD_VECT = 2;

/** Curve profile flags (DNA_curveprofile_types.h): sample extra points on straight edges, and even lengths along the path */
export const PROF_SAMPLE_STRAIGHT_EDGES = 1 << 2;
export const PROF_SAMPLE_EVEN_LENGTHS = 1 << 3;

/** Blender caps a profile's table at this many points (curveprofile.cc's PROF_TABLE_MAX) */
const PROF_TABLE_MAX = 512;

/** One control point of a profile as the file keeps it (CurveProfilePoint): its place, its two handle types and handle places. */
export interface ProfilePoint {
  x: number;
  y: number;
  h1: number;
  h2: number;
  h1Loc: [number, number];
  h2Loc: [number, number];
}

/** A profile as the bevel reads it: its control points, its sampling flags, and how many segments it is sampled into (Curve.bevresol + 1). */
export interface ProfileSpec {
  points: ProfilePoint[];
  straightEdges: boolean;
  evenLengths: boolean;
  segments: number;
}

interface P2 {
  x: number;
  y: number;
}

/**
 * Blender's qsort (the BSD quicksort in the C library, which macOS uses) on a range of items. It is run with Blender's
 * comparator, which is not a strict ordering, so the order of equal curvatures depends on this algorithm: insertion sort
 * below seven items, else median-of-three quicksort with the equal items gathered at the ends.
 */
function bsdQsort<T>(a: T[], base: number, n: number, cmp: (x: T, y: T) => number): void {
  const swap = (i: number, j: number): void => {
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  };
  const vecswap = (i: number, j: number, count: number): void => {
    for (let k = 0; k < count; k++) swap(i + k, j + k);
  };
  const med3 = (x: number, y: number, z: number): number => {
    if (cmp(a[x], a[y]) < 0) return cmp(a[y], a[z]) < 0 ? y : cmp(a[x], a[z]) < 0 ? z : x;
    return cmp(a[y], a[z]) > 0 ? y : cmp(a[x], a[z]) < 0 ? x : z;
  };
  if (n < 7) {
    for (let pm = base + 1; pm < base + n; pm++) for (let pl = pm; pl > base && cmp(a[pl - 1], a[pl]) > 0; pl--) swap(pl, pl - 1);
    return;
  }
  let pm = base + (n >> 1);
  if (n > 7) {
    let pl = base;
    let pn = base + n - 1;
    if (n > 40) {
      const d = n >> 3;
      pl = med3(pl, pl + d, pl + 2 * d);
      pm = med3(pm - d, pm, pm + d);
      pn = med3(pn - 2 * d, pn - d, pn);
    }
    pm = med3(pl, pm, pn);
  }
  swap(base, pm);
  let pa = base + 1;
  let pb = base + 1;
  let pc = base + n - 1;
  let pd = base + n - 1;
  for (;;) {
    let r = 0;
    while (pb <= pc && (r = cmp(a[pb], a[base])) <= 0) {
      if (r === 0) {
        swap(pa, pb);
        pa++;
      }
      pb++;
    }
    while (pb <= pc && (r = cmp(a[pc], a[base])) >= 0) {
      if (r === 0) {
        swap(pc, pd);
        pd--;
      }
      pc--;
    }
    if (pb > pc) break;
    swap(pb, pc);
    pb++;
    pc--;
  }
  const pn = base + n;
  let d1 = Math.min(pa - base, pb - pa);
  vecswap(base, pb - d1, d1);
  d1 = Math.min(pd - pc, pn - pd - 1);
  vecswap(pb, pn - d1, d1);
  if ((d1 = pb - pa) > 1) bsdQsort(a, base, d1, cmp);
  if ((d1 = pd - pc) > 1) bsdQsort(a, pn - d1, d1, cmp);
}

/**
 * A Blender handle-type calculation for one profile point (curveprofile.cc's point_calculate_handle): auto and vector
 * handles are placed, free ones keep their place. Single precision throughout, as Blender's float code runs.
 */
function calcPointHandle(p: ProfilePoint, prev: ProfilePoint | null, next: ProfilePoint | null): void {
  if (p.h1 === HD_FREE && p.h2 === HD_FREE) return;
  const f = Math.fround;
  let prevLoc: P2;
  let nextLoc: P2;
  if (prev === null) {
    const next2 = next as ProfilePoint;
    nextLoc = { x: next2.x, y: next2.y };
    prevLoc = { x: f(f(2 * p.x) - next2.x), y: f(f(2 * p.y) - next2.y) };
  } else prevLoc = { x: prev.x, y: prev.y };
  if (next === null) {
    const prev2 = prev as ProfilePoint;
    prevLoc = { x: prev2.x, y: prev2.y };
    nextLoc = { x: f(f(2 * p.x) - prev2.x), y: f(f(2 * p.y) - prev2.y) };
  } else nextLoc = { x: next.x, y: next.y };
  const da = { x: f(p.x - prevLoc.x), y: f(p.y - prevLoc.y) };
  const db = { x: f(nextLoc.x - p.x), y: f(nextLoc.y - p.y) };
  let lenA = f(Math.sqrt(f(f(da.x * da.x) + f(da.y * da.y))));
  let lenB = f(Math.sqrt(f(f(db.x * db.x) + f(db.y * db.y))));
  if (lenA === 0) lenA = 1;
  if (lenB === 0) lenB = 1;
  if (p.h1 === HD_AUTO || p.h2 === HD_AUTO) {
    const tx = f(f(db.x / lenB) + f(da.x / lenA));
    const ty = f(f(db.y / lenB) + f(da.y / lenA));
    const len = f(f(Math.sqrt(f(f(tx * tx) + f(ty * ty)))) * f(2.5614));
    if (len !== 0) {
      if (p.h1 === HD_AUTO) {
        const la = f(lenA / len);
        p.h1Loc = [f(p.x + f(tx * f(-la))), f(p.y + f(ty * f(-la)))];
      }
      if (p.h2 === HD_AUTO) {
        const lb = f(lenB / len);
        p.h2Loc = [f(p.x + f(tx * lb)), f(p.y + f(ty * lb))];
      }
    }
  }
  const third = f(-1 / 3);
  if (p.h1 === HD_VECT) p.h1Loc = [f(p.x + f(da.x * third)), f(p.y + f(da.y * third))];
  if (p.h2 === HD_VECT) p.h2Loc = [f(p.x + f(db.x * f(-third))), f(p.y + f(db.y * f(-third)))];
}

/** Every point's handles, from its neighbours (curveprofile.cc's calculate_path_handles). */
function calcPathHandles(path: ProfilePoint[]): void {
  const n = path.length;
  calcPointHandle(path[0], null, path[1]);
  for (let i = 1; i < n - 1; i++) calcPointHandle(path[i], path[i - 1], path[i + 1]);
  calcPointHandle(path[n - 1], path[n - 2], null);
}

/** Whether an edge is curved: either of its two handles is not a vector (curveprofile.cc's is_curved_edge). */
function isCurvedEdge(path: ProfilePoint[], i: number): boolean {
  return path[i].h2 !== HD_VECT || path[i + 1].h1 !== HD_VECT;
}

/**
 * The angle between an edge's two inner handle directions, a larger one for a more curved edge (curveprofile.cc's
 * bezt_edge_handle_angle: angle_v2v2 of the two directions, which normalises them and takes Blender's
 * angle_normalized_v2v2, 2 asin(|a - b| / 2) where the dot is not negative). Single precision, as Blender computes it,
 * since an edge's curvature is compared with another's and a tie breaks on the last bits.
 */
function edgeCurvature(path: ProfilePoint[], i: number): number {
  const f = Math.fround;
  const a = [f(path[i].h2Loc[0] - path[i].x), f(path[i].h2Loc[1] - path[i].y)];
  const b = [f(path[i + 1].x - path[i + 1].h1Loc[0]), f(path[i + 1].y - path[i + 1].h1Loc[1])];
  const la = f(Math.sqrt(f(a[0] * a[0] + a[1] * a[1])));
  const lb = f(Math.sqrt(f(b[0] * b[0] + b[1] * b[1])));
  const na = la > 0 ? [f(a[0] / la), f(a[1] / la)] : [0, 0];
  const nb = lb > 0 ? [f(b[0] / lb), f(b[1] / lb)] : [0, 0];
  const dot = f(na[0] * nb[0] + na[1] * nb[1]);
  const len = (x: number, y: number): number => f(Math.sqrt(f(x * x + y * y)));
  const asin = (v: number): number => Math.asin(Math.max(-1, Math.min(1, v)));
  if (dot >= 0) return f(2 * asin(f(len(f(na[0] - nb[0]), f(na[1] - nb[1])) / 2)));
  return f(Math.PI - 2 * asin(f(len(f(na[0] + nb[0]), f(na[1] + nb[1])) / 2)));
}

/**
 * The samples of a profile's path (curveprofile.cc's create_samples): n points spread over its edges. Each edge gets a
 * share of them, by its curvature (straight edges one each, unless the straight edges are sampled too); the rest go to
 * the most curved edges. An edge's samples are its Bezier at equal steps of t, from its first point.
 */
function createSamples(path: ProfilePoint[], n: number, straight: boolean): P2[] {
  calcPathHandles(path);
  const totedges = path.length - 1;
  const sorted = [];
  for (let i = 0; i < totedges; i++) sorted.push({ index: i, curvature: edgeCurvature(path, i) });
  bsdQsort(sorted, 0, totedges, (x, y) => (x.curvature > y.curvature ? 0 : 1));
  const share: number[] = new Array(totedges).fill(0);
  let left = 0;
  if (n >= totedges) {
    if (straight) {
      const common = Math.floor(n / totedges);
      left = n % totedges;
      if (common > 0) for (let i = 0; i < totedges; i++) share[i] = common;
    } else {
      let curved = 0;
      for (let i = 0; i < totedges; i++) if (isCurvedEdge(path, i)) curved++;
      // with no curved edge at all, every edge counts as curved
      if (curved === 0) curved = totedges;
      left = n - (totedges - curved);
      const common = Math.floor(left / curved);
      if (common > 0) {
        for (let i = 0; i < totedges; i++) {
          if (isCurvedEdge(path, i) || curved === totedges) share[i] += common;
          else share[i] = 1;
        }
      }
      left -= common * curved;
    }
  } else left = n;
  for (let i = 0; i < left; i++) share[sorted[i].index]++;
  const out: P2[] = [];
  for (let i = 0; i < n; i++) out.push({ x: 0, y: 0 });
  let at = 0;
  for (let i = 0; i < totedges; i++) {
    const k = share[i];
    if (k > 0) {
      const a = path[i];
      const b = path[i + 1];
      for (let j = 0; j < k; j++) {
        const t = j / k;
        const u = 1 - t;
        const bez = (p0: number, c1: number, c2: number, p3: number): number => u * u * u * p0 + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * p3;
        // an entry past n is the next edge's first sample, which that edge overwrites, so it is dropped
        if (at + j < n) out[at + j] = { x: bez(a.x, a.h2Loc[0], b.h1Loc[0], b.x), y: bez(a.y, a.h2Loc[1], b.h1Loc[1], b.y) };
      }
    }
    at += k;
  }
  return out;
}

/**
 * The samples spaced evenly along the table's length (curveprofile.cc's create_samples_even_spacing): the table is walked
 * from its first point, and a sample is put every total / n along it, interpolated inside the table segment it falls in.
 */
function createSamplesEven(table: P2[], n: number): P2[] {
  const size = table.length;
  const dist = (i: number): number => Math.hypot(table[i + 1].x - table[i].x, table[i + 1].y - table[i].y);
  let total = 0;
  for (let i = 0; i < size - 1; i++) total += dist(i);
  const segLen = total / n;
  const out: P2[] = [{ x: table[0].x, y: table[0].y }];
  let toNext = dist(0);
  let toPrev = 0;
  let iT = 0;
  let left = segLen;
  for (let i = 1; i < n; i++) {
    while (toNext < left && iT < size - 2) {
      left -= toNext;
      iT++;
      toNext = dist(iT);
      toPrev = 0;
    }
    const f = toPrev + toNext > 0 ? (toPrev + left) / (toPrev + toNext) : 0;
    const a = table[iT];
    const b = table[iT + 1];
    out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
    toNext -= left;
    toPrev += left;
    left = segLen;
  }
  return out;
}

/**
 * The sampled points of a curve profile as Blender's bevel reads them: spec.segments points (Curve.bevresol + 1), where
 * point i is the profile's i-th sample. The table is the path sampled at 16 points per control edge, with its last point
 * at (0, 1) (curveprofile.cc's curveprofile_make_table); the segments are sampled from the path, or from the table when
 * the profile is sampled evenly. Null where the profile has fewer than two points.
 */
export function curveProfileSegments(spec: ProfileSpec): P2[] | null {
  if (spec.points.length < 2 || spec.segments < 1) return null;
  const path = spec.points.map((p) => ({ ...p, h1Loc: [...p.h1Loc] as [number, number], h2Loc: [...p.h2Loc] as [number, number] }));
  const size = Math.min(Math.max((path.length - 1) * 16 + 1, 1), PROF_TABLE_MAX);
  const table = createSamples(path, size - 1, false);
  table.push({ x: 0, y: 1 });
  if (spec.evenLengths) return createSamplesEven(table, spec.segments);
  return createSamples(path, spec.segments, spec.straightEdges);
}
