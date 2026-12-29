// The solid primitives of GDL: the bodies turned about the z axis (CYLIND, CONE, SPHERE, ELLIPS),
// the bent tube (ELBOW), boxes (BLOCK, BRICK), a pyramid, flat faces in the x-y plane (RECT, POLY,
// POLY_) and on any plane (PLANE, PLANE_), and the commands that draw no body here: the 3D lines
// and circles (CIRCLE, ARC, LIN_), the 3D text, picture and light commands (TEXT, PICTURE, LIGHT).
// Each body is built in local coordinates and handed to rt.model.body, which applies the coordinate
// stack. Layouts, from the GDL reference's "Basic Shapes" and "Planar Shapes in 3D" chapters:
//   BLOCK a, b, c and BRICK a, b, c            a box from the origin along +x, +y, +z
//   CYLIND h, r                                a cylinder from z 0 to h, radius r
//   CONE h, r1, r2, alpha1, alpha2             a frustum from z 0 to h; h 0 makes an annulus in x-y
//   SPHERE r                                   a sphere about the origin
//   ELLIPS h, r                                a half ellipsoid: x-y radius r, z half-axis h
//   ELBOW r1, alpha, r2                        a tube of radius r2 along an arc of radius r1 in the x-z plane, swept alpha degrees
//   PYRAMID n, h, mask                         an n-sided pyramid from the base to the apex at z h (layout from the sample projects)
//   RECT a, b                                  a rectangle in the x-y plane
//   POLY n, x1, y1, …                          an n-edge polygon in the x-y plane
//   POLY_ n, x1, y1, s1, …                     as POLY, with a status per node (-1 starts a hole)
//   PLANE n, x1, y1, z1, …                     an n-edge polygon on an arbitrary plane
//   PLANE_ n, x1, y1, z1, s1, …                as PLANE, with a status per node
// ARMC and ARME (tube branches) are not drawn yet, and say so.

import { apply, arcSegments, fitCount, registerCommands, type Command, type Runtime, type Vec2, type Vec3 } from "./runtime.ts";
import { contours, triangulate, type PolyPoint } from "./polygon.ts";

const TAU = 2 * Math.PI;
const EPS = 1e-12;
/** Below this, a face's normal is treated as nothing: a degenerate face is left out of the body. */
const NORMAL_MIN = 1e-18;
const Z: Vec3 = [0, 0, 1];

/** A planar face: its corners and its material. */
interface Patch {
  pts: Vec3[];
  material: number;
}

// ---- vectors ---------------------------------------------------------------------------------------

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
/** A unit vector; the zero vector when the input is too short to have a direction. */
const unit = (a: Vec3): Vec3 => {
  const l = len(a);
  return l < EPS ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
};

/** Newell's normal of a polygon: its length is twice the area, and it points by the corners' order (counter-clockwise seen from its tip). */
function newell(pts: readonly Vec3[]): Vec3 {
  const n: Vec3 = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

function centroid(pts: readonly Vec3[]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const p of pts) {
    c[0] += p[0];
    c[1] += p[1];
    c[2] += p[2];
  }
  const k = pts.length || 1;
  return [c[0] / k, c[1] / k, c[2] / k];
}

/** The corners turned, if need be, so the face's normal points along `want` (the corners' order is reversed to do it). */
function facing(pts: Vec3[], want: Vec3): Vec3[] {
  return dot(newell(pts), want) < 0 ? [...pts].reverse() : pts;
}

/** A face turned to point away from `centre`: right for a face of a convex body, measured from its own centroid. */
function awayFrom(pts: Vec3[], centre: Vec3, material: number): Patch {
  return { pts: facing(pts, sub(centroid(pts), centre)), material };
}

/** The rim of a circle of radius r at height z, `n` corners, counter-clockwise seen from +z. */
function rim(n: number, r: number, z: number): Vec3[] {
  return Array.from({ length: n }, (_, k) => [r * Math.cos((TAU * k) / n), r * Math.sin((TAU * k) / n), z] as Vec3);
}

/** A fan of triangles from `centre` over a rim, each turned to face `outward`: an end cap of a body. */
function fan(ring: Vec3[], centre: Vec3, outward: Vec3, material: number): Patch[] {
  return ring.map((p, k) => ({ pts: facing([centre, p, ring[(k + 1) % ring.length]], outward), material }));
}

/** Appends a list one item at a time: a spread of a long list passes it as call arguments, which overflow the engine's stack. */
function pushAll<T>(list: T[], items: readonly T[]): void {
  for (const x of items) list.push(x);
}

/** How many segments a full circle of radius r is divided into: at least a triangle. */
function circleSegments(rt: Runtime, r: number): number {
  const n = fitCount(rt.room(), Math.max(3, arcSegments(rt.state, r, 360)));
  rt.spend(n);
  return n;
}

// ---- the output ------------------------------------------------------------------------------------

/**
 * Hands a body to the model: the degenerate faces (zero area: a pole's quads, a zero-size side) are
 * left out, and a body with a coordinate that is not a finite number is counted and not drawn.
 */
function emit(rt: Runtime, name: string, patches: Patch[], closed: boolean): void {
  // The finiteness test comes first: a NaN normal would otherwise pass for a degenerate face and vanish silently.
  if (!patches.every((p) => p.pts.every((q) => q.every((c) => Number.isFinite(c))))) {
    rt.warn(`${name}: a coordinate is not a finite number, nothing drawn`);
    return;
  }
  const live = patches.filter((p) => p.pts.length >= 3 && len(newell(p.pts)) > NORMAL_MIN);
  if (!live.length) return;
  rt.model.body(live.map((p) => ({ pts: p.pts, material: p.material })), closed);
}

/**
 * A solid of revolution about the z axis. The profile is a list of (radius, z) pairs; its quads run
 * round the axis, and each end of the profile is capped with a flat disc when it has a radius. The
 * quads are turned away from the axis by their own centroid, so the profile may run either way.
 */
function lathe(profile: readonly (readonly [number, number])[], n: number, material: number): Patch[] {
  const out: Patch[] = [];
  for (let i = 0; i + 1 < profile.length; i++) {
    const [r0, z0] = profile[i], [r1, z1] = profile[i + 1];
    const axis: Vec3 = [0, 0, (z0 + z1) / 2];
    const a = rim(n, r0, z0), b = rim(n, r1, z1);
    for (let k = 0; k < n; k++) {
      const pts: Vec3[] = [a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]];
      out.push(awayFrom(pts, axis, material));
    }
  }
  if (profile.length >= 2) {
    const first = profile[0], last = profile[profile.length - 1];
    const dz0 = Math.sign(first[1] - profile[1][1]);
    const dzN = Math.sign(last[1] - profile[profile.length - 2][1]);
    if (dz0 !== 0) pushAll(out, fan(rim(n, first[0], first[1]), [0, 0, first[1]], [0, 0, dz0], material));
    if (dzN !== 0) pushAll(out, fan(rim(n, last[0], last[1]), [0, 0, last[1]], [0, 0, dzN], material));
  }
  return out;
}

/** The guard every command runs under: a script's bad input is counted, never thrown. */
function guarded(rt: Runtime, name: string, body: () => void): void {
  try {
    body();
  } catch (err) {
    rt.warn(`${name}: ${(err as Error).message}`);
  }
}

/** Draws a line through points in local coordinates in the pen in effect; one with a coordinate that is not a finite number is counted and not drawn. */
function drawWire(rt: Runtime, name: string, pts: readonly Vec3[]): void {
  if (!pts.every((p) => p.every((c) => Number.isFinite(c)))) {
    rt.warn(`${name}: a coordinate is not a finite number, nothing drawn`);
    return;
  }
  rt.model.wire(pts, rt.state.pen);
}

/** An arc's points about the local z axis in the x-y plane, anticlockwise from `from` degrees through `sweep`, divided as RESOL, TOLER or RADIUS say. */
function arcPoints(rt: Runtime, r: number, from: number, sweep: number): Vec3[] {
  const n = fitCount(rt.room(), arcSegments(rt.state, r, sweep));
  rt.spend(n);
  const out: Vec3[] = [];
  for (let k = 0; k <= n; k++) {
    const a = ((from + (sweep * k) / n) * Math.PI) / 180;
    out.push([r * Math.cos(a), r * Math.sin(a), 0]);
  }
  return out;
}

/** LIN_ x1, y1, z1, x2, y2, z2: a line in space. */
const lin: Command = (rt, args) => {
  const v = rt.numbers(args);
  if (v.length < 6) return rt.warn("LIN_ needs six numbers");
  if (v[0] === v[3] && v[1] === v[4] && v[2] === v[5]) return;
  drawWire(rt, "LIN_", [[v[0], v[1], v[2]], [v[3], v[4], v[5]]]);
};

/** CIRCLE r: a circle in the x-y plane about the origin, as a line. */
const circle: Command = (rt, args) => {
  const v = rt.numbers(args);
  if (!(v[0] > 0)) return;
  drawWire(rt, "CIRCLE", arcPoints(rt, v[0], 0, 360));
};

/** ARC r, alpha, beta: an arc in the x-y plane about the origin, anticlockwise from alpha to beta degrees (as ARC2), as a line. */
const arc: Command = (rt, args) => {
  const v = rt.numbers(args);
  if (v.length < 3) return rt.warn("ARC needs three numbers");
  if (!(v[0] > 0)) return;
  let sweep = (((v[2] - v[1]) % 360) + 360) % 360;
  if (sweep === 0 && v[1] !== v[2]) sweep = 360;
  if (sweep === 0) return;
  drawWire(rt, "ARC", arcPoints(rt, v[0], v[1], sweep));
};

/** A command that draws no body here: a text or picture the host has no use for yet. */
const noBody: Command = () => {};

const notDrawn = (name: string): Command => (rt) => rt.warn(`${name} is not drawn yet`);

// ---- the commands ----------------------------------------------------------------------------------

/** LIGHT: a light source at the origin of the coordinate stack, which draws no body; its place is kept (Model3.lights). */
const light: Command = (rt) => {
  rt.model.lights.push(apply(rt.space.current, [0, 0, 0]));
};

/** BLOCK and BRICK: a box from the origin along +x, +y, +z. Two zero sides leave a line or nothing; one leaves a rectangle. */
function box(name: string): Command {
  return (rt, args) =>
    guarded(rt, name, () => {
      const [a = 0, b = 0, c = 0] = rt.numbers(args);
      const dims = [a, b, c];
      const zeros = dims.filter((d) => Math.abs(d) < EPS).length;
      if (zeros >= 2) return;
      const m = rt.state.material;
      const P = (x: number, y: number, z: number): Vec3 => [x, y, z];
      const faces: Vec3[][] = [
        [P(0, 0, 0), P(a, 0, 0), P(a, b, 0), P(0, b, 0)],
        [P(0, 0, c), P(0, b, c), P(a, b, c), P(a, 0, c)],
        [P(0, 0, 0), P(0, 0, c), P(a, 0, c), P(a, 0, 0)],
        [P(0, b, 0), P(a, b, 0), P(a, b, c), P(0, b, c)],
        [P(0, 0, 0), P(0, b, 0), P(0, b, c), P(0, 0, c)],
        [P(a, 0, 0), P(a, 0, c), P(a, b, c), P(a, b, 0)],
      ];
      const centre: Vec3 = [a / 2, b / 2, c / 2];
      const patches = faces.map((f) => awayFrom(f, centre, m));
      if (zeros === 0) {
        emit(rt, name, patches, true);
        return;
      }
      // One zero side: the two faces across it coincide, so one of them is kept, turned along the zero axis.
      const k = dims.findIndex((d) => Math.abs(d) < EPS);
      const axis: Vec3 = [0, 0, 0];
      axis[k] = 1;
      const face = patches.find((p) => Math.abs(newell(p.pts)[k]) > NORMAL_MIN);
      if (face) emit(rt, name, [{ pts: facing(face.pts, axis), material: m }], false);
    });
}

/** CYLIND h, r: a cylinder from z 0 to h. A zero height is a circle and a zero radius a line, neither a body. */
const cylind: Command = (rt, args) =>
  guarded(rt, "CYLIND", () => {
    const [h = 0, r = 0] = rt.numbers(args);
    if (!(r > 0) || h === 0) return;
    emit(rt, "CYLIND", lathe([[r, 0], [r, h]], circleSegments(rt, r), rt.state.material), true);
  });

/**
 * CONE h, r1, r2, alpha1, alpha2: a frustum from z 0 (radius r1) to h (radius r2). The end faces are
 * taken as flat (alpha 90); other inclinations are counted. A zero height is an annulus in x-y.
 */
const cone: Command = (rt, args) =>
  guarded(rt, "CONE", () => {
    const [h = 0, r1 = 0, r2 = 0, a1 = 90, a2 = 90] = rt.numbers(args);
    const rmax = Math.max(r1, r2);
    if (!(rmax > 0)) return;
    if (a1 !== 90 || a2 !== 90) rt.warn("CONE: end inclinations other than 90 degrees are not applied");
    const m = rt.state.material;
    if (h === 0) {
      const n = circleSegments(rt, rmax);
      const outer = rim(n, r1, 0), inner = rim(n, r2, 0);
      const patches: Patch[] = [];
      for (let k = 0; k < n; k++) {
        patches.push({ pts: facing([outer[k], outer[(k + 1) % n], inner[(k + 1) % n], inner[k]], Z), material: m });
      }
      emit(rt, "CONE", patches, false);
      return;
    }
    emit(rt, "CONE", lathe([[r1, 0], [r2, h]], circleSegments(rt, rmax), m), true);
  });

/** SPHERE r: latitude rings from pole to pole, at about the same spacing as the circle's segments. */
const sphere: Command = (rt, args) =>
  guarded(rt, "SPHERE", () => {
    const [r = 0] = rt.numbers(args);
    if (!(r > 0)) return;
    // the rings and the points of each ring are cut together, so the body's faces (n × m) stay within the budget
    const n0 = Math.max(3, arcSegments(rt.state, r, 360));
    const n = fitCount(rt.room(), n0, Math.max(2, Math.ceil(n0 / 2)));
    const m = Math.max(2, Math.ceil(n / 2));
    rt.spend(n * m);
    const profile: [number, number][] = [];
    for (let i = 0; i <= m; i++) {
      const t = -Math.PI / 2 + (Math.PI * i) / m;
      profile.push([r * Math.cos(t), r * Math.sin(t)]);
    }
    emit(rt, "SPHERE", lathe(profile, n, rt.state.material), true);
  });

/** ELLIPS h, r: the upper half of an ellipsoid (the lower for negative h), its flat face on z 0. */
const ellips: Command = (rt, args) =>
  guarded(rt, "ELLIPS", () => {
    const [h = 0, r = 0] = rt.numbers(args);
    if (!(r > 0) || h === 0) return;
    const n = circleSegments(rt, r);
    const m = fitCount(rt.room(), Math.max(2, arcSegments(rt.state, r, 90)), n);
    rt.spend(m * n);
    const profile: [number, number][] = [];
    for (let i = 0; i <= m; i++) {
      const t = (Math.PI / 2) * (i / m);
      profile.push([r * Math.cos(t), h * Math.sin(t)]);
    }
    emit(rt, "ELLIPS", lathe(profile, n, rt.state.material), true);
  });

/**
 * ELBOW r1, alpha, r2: a tube of radius r2 whose centreline is an arc of radius r1, from the origin
 * heading along +z, turning towards +x through alpha degrees. Its two ends are open rings, capped
 * here. The layout is read from the reference's wording (x-z plane, the arc's radius, the tube's
 * radius), and the bend's side is not checked against a drawing yet.
 */
const elbow: Command = (rt, args) =>
  guarded(rt, "ELBOW", () => {
    const [r1 = 0, alpha = 0, r2 = 0] = rt.numbers(args);
    if (!(r1 > 0) || !(r2 > 0) || alpha === 0) return;
    if (r1 <= r2) rt.warn("ELBOW: the bend's radius is not more than the tube's, so the tube folds into itself");
    const m = circleSegments(rt, r2);
    // the bend's rings are cut to the budget with the points of each ring (segs × m faces)
    const segs = fitCount(rt.room(), arcSegments(rt.state, r1, alpha), m);
    rt.spend(segs * m);
    const mat = rt.state.material;
    const sweep = alpha < 0 ? -1 : 1;
    // Centreline point, its unit tangent, and the unit radial direction of the bend's own circle, at angle t (radians).
    const centreAt = (t: number): Vec3 => [r1 * (1 - Math.cos(t)), 0, r1 * Math.sin(t)];
    const tangentAt = (t: number): Vec3 => [Math.sin(t), 0, Math.cos(t)];
    // The tube's circle lies in the plane of the bend's radial direction U and the y axis.
    const ringAt = (t: number): Vec3[] => {
      const c = centreAt(t);
      const U: Vec3 = [-Math.cos(t), 0, Math.sin(t)];
      const Y: Vec3 = [0, 1, 0];
      return Array.from({ length: m }, (_, j) => {
        const phi = (TAU * j) / m;
        const cp = Math.cos(phi), sp = Math.sin(phi);
        return [c[0] + r2 * (cp * U[0] + sp * Y[0]), c[1] + r2 * (cp * U[1] + sp * Y[1]), c[2] + r2 * (cp * U[2] + sp * Y[2])] as Vec3;
      });
    };
    const total = (alpha * Math.PI) / 180;
    const patches: Patch[] = [];
    let prev = ringAt(0);
    for (let i = 1; i <= segs; i++) {
      const t0 = (total * (i - 1)) / segs, t1 = (total * i) / segs;
      const next = ringAt(t1);
      const axis = centreAt((t0 + t1) / 2);
      for (let j = 0; j < m; j++) {
        patches.push(awayFrom([prev[j], prev[(j + 1) % m], next[(j + 1) % m], next[j]], axis, mat));
      }
      prev = next;
    }
    // The start faces back along the sweep, the end faces forward along it.
    pushAll(patches, fan(ringAt(0), centreAt(0), [0, 0, -sweep], mat));
    pushAll(patches, fan(prev, centreAt(total), tangentAt(total).map((c) => c * sweep) as Vec3, mat));
    emit(rt, "ELBOW", patches, true);
  });

/**
 * PYRAMID n, h, mask: a regular n-sided base about the origin, its apex at z h. The mask's bit 1 keeps
 * the base and bit 4 the sides. The base's size is an assumption (a circumradius of 1): the reference
 * page does not give it, so a pyramid's scale is not checked yet.
 */
const pyramid: Command = (rt, args) =>
  guarded(rt, "PYRAMID", () => {
    const [n0 = 0, h = 0, mask = 0] = rt.numbers(args).map((v) => Math.round(v));
    if (n0 < 3) {
      if (n0 !== 0) rt.warn("PYRAMID: needs 3 or more sides");
      return;
    }
    if (h === 0) return;
    // a side count past the budget's room is cut short (the sides are made one by one)
    const n = fitCount(rt.room(), n0);
    rt.spend(n);
    const m = rt.state.material;
    const base = rim(n, 1, 0);
    const apex: Vec3 = [0, 0, h];
    const centre: Vec3 = [0, 0, h / 3];
    const patches: Patch[] = [];
    if (mask & 1) patches.push(awayFrom(base, centre, m));
    if (mask & 4) {
      for (let k = 0; k < n; k++) patches.push(awayFrom([base[k], base[(k + 1) % n], apex], centre, m));
    }
    emit(rt, "PYRAMID", patches, (mask & 1) !== 0 && (mask & 4) !== 0);
  });

/** RECT a, b: a rectangle in the x-y plane, facing +z. */
const rect: Command = (rt, args) =>
  guarded(rt, "RECT", () => {
    const [a = 0, b = 0] = rt.numbers(args);
    if (!(a > 0 && b > 0)) return;
    emit(rt, "RECT", [{ pts: facing([[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0]], Z), material: rt.state.material }], false);
  });

/** The nodes of a polygon list: `w` values each (x, y, then a status when w is 3), the first `n` of them. */
function rowsOf(rt: Runtime, name: string, vals: readonly number[], w: 2 | 3): PolyPoint[] {
  if (vals.length % w) rt.warn(`${name}: ${vals.length % w} values left over after the rows`);
  const out: PolyPoint[] = [];
  for (let i = 0; i + w <= vals.length; i += w) out.push({ x: vals[i], y: vals[i + 1], status: w === 3 ? vals[i + 2] : 15 });
  return out;
}

/** A flat polygon, its contours triangulated and each triangle turned to face `want`; `to3` puts a plane point in 3D. */
function flatPolygon(rt: Runtime, name: string, pts: PolyPoint[], to3: (p: Vec2) => Vec3, want: Vec3): void {
  const live = contours(pts, rt.state, (what) => rt.warn(`${name}: status not drawn as such (${what})`), (n) => rt.spend(n), () => rt.room()).filter((c) => c.pts.length >= 3);
  if (!live.length) return;
  const flat = live.flatMap((c) => c.pts);
  const m = rt.state.material;
  const patches = triangulate(live.map((c) => c.pts)).map(([a, b, c]) => ({ pts: facing([to3(flat[a]), to3(flat[b]), to3(flat[c])], want), material: m }));
  emit(rt, name, patches, false);
}

/** POLY n, x1, y1, …: an n-edge polygon in the x-y plane, facing +z. */
const poly: Command = (rt, args) =>
  guarded(rt, "POLY", () => {
    const v = rt.numbers(args);
    const n = Math.round(v[0] ?? 0);
    if (n < 3) {
      if (n !== 0) rt.warn("POLY: needs 3 or more nodes");
      return;
    }
    flatPolygon(rt, "POLY", rowsOf(rt, "POLY", v.slice(1), 2), (p) => [p[0], p[1], 0], Z);
  });

/** POLY_ n, x1, y1, s1, …: as POLY, with a status per node; the statuses shape the contours (holes, arcs). */
const polyS: Command = (rt, args) =>
  guarded(rt, "POLY_", () => {
    const v = rt.numbers(args);
    const n = Math.round(v[0] ?? 0);
    if (n < 3) {
      if (n !== 0) rt.warn("POLY_: needs 3 or more nodes");
      return;
    }
    flatPolygon(rt, "POLY_", rowsOf(rt, "POLY_", v.slice(1), 3), (p) => [p[0], p[1], 0], Z);
  });

/**
 * A planar polygon in 3D: its normal is Newell's of the nodes, its plane is given coordinates along
 * two axes of its own, the contours are triangulated there and the triangles are lifted back.
 */
function planeFace(rt: Runtime, name: string, pts: Vec3[], st: number[]): void {
  const N = unit(newell(pts));
  if (len(N) === 0) return;
  const seed: Vec3 = Math.abs(N[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = unit(cross(seed, N));
  const e2 = cross(N, e1);
  const d = dot(N, pts[0]);
  const flat2d: PolyPoint[] = pts.map((p, i) => ({ x: dot(p, e1), y: dot(p, e2), status: st[i] }));
  const live = contours(flat2d, rt.state, (what) => rt.warn(`${name}: status not drawn as such (${what})`), (n) => rt.spend(n), () => rt.room()).filter((c) => c.pts.length >= 3);
  if (!live.length) return;
  const flat = live.flatMap((c) => c.pts);
  const lift = (p: Vec2): Vec3 => [p[0] * e1[0] + p[1] * e2[0] + d * N[0], p[0] * e1[1] + p[1] * e2[1] + d * N[1], p[0] * e1[2] + p[1] * e2[2] + d * N[2]];
  const m = rt.state.material;
  const patches = triangulate(live.map((c) => c.pts)).map(([a, b, c]) => ({ pts: facing([lift(flat[a]), lift(flat[b]), lift(flat[c])], N), material: m }));
  emit(rt, name, patches, false);
}

/** PLANE n, x1, y1, z1, …: an n-edge polygon on any plane. */
const plane: Command = (rt, args) =>
  guarded(rt, "PLANE", () => {
    const v = rt.numbers(args);
    const n = Math.round(v[0] ?? 0);
    if (n < 3) {
      if (n !== 0) rt.warn("PLANE: needs 3 or more nodes");
      return;
    }
    // Every node given is read, as prisms.ts reads its rows: the count is the node count, holes included.
    const pts: Vec3[] = [];
    for (let i = 1; i + 2 < v.length; i += 3) pts.push([v[i], v[i + 1], v[i + 2]]);
    if (pts.length < 3) return;
    planeFace(rt, "PLANE", pts, pts.map(() => 15));
  });

/** PLANE_ n, x1, y1, z1, s1, …: as PLANE, with a status per node. */
const planeS: Command = (rt, args) =>
  guarded(rt, "PLANE_", () => {
    const v = rt.numbers(args);
    const n = Math.round(v[0] ?? 0);
    if (n < 3) {
      if (n !== 0) rt.warn("PLANE_: needs 3 or more nodes");
      return;
    }
    const pts: Vec3[] = [], st: number[] = [];
    for (let i = 1; i + 3 < v.length; i += 4) {
      pts.push([v[i], v[i + 1], v[i + 2]]);
      st.push(v[i + 3]);
    }
    if (pts.length < 3) return;
    planeFace(rt, "PLANE_", pts, st);
  });

registerCommands({
  BLOCK: box("BLOCK"),
  BRICK: box("BRICK"),
  CYLIND: cylind,
  CONE: cone,
  SPHERE: sphere,
  ELLIPS: ellips,
  ELBOW: elbow,
  PYRAMID: pyramid,
  ARMC: notDrawn("ARMC"),
  ARME: notDrawn("ARME"),
  RECT: rect,
  POLY: poly,
  POLY_: polyS,
  PLANE: plane,
  PLANE_: planeS,
  CIRCLE: circle,
  ARC: arc,
  LIN_: lin,
  TEXT: noBody,
  PICTURE: noBody,
  LIGHT: light,
});
