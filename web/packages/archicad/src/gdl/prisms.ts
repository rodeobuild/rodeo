// The prism family of GDL: a polygon list (see polygon.ts) extruded into a closed body, with the
// top, bottom and sides given their materials, the sides left out where a status says so, holes
// kept, arcs divided, and the bodies bent (BPRISM_), cut by sloped planes (SPRISM_, CROOF_), given
// a rounded ramp at the top (FPRISM_, HPRISM_) or given their own z per point (SLAB_ family). Each
// body is built in local coordinates and handed to rt.model.body, which applies the coordinate stack.
// Layouts, from the GDL reference's "Shapes Generated from Polylines" and "Basic Shapes" chapters and
// from the library parts of Graphisoft's sample projects:
//   PRISM n, h, x, y…                         rows of x, y (no status)
//   PRISM_ n, h, rows of x, y, status
//   CPRISM_ top, bottom, side, n, h, rows of x, y, status
//   CPRISM_{2} top, bottom, side, n, h, rows of x, y, z, status, side material (sample projects)
//   CPRISM_{3}, CPRISM_{4} top, bottom, side, mask, n, h, rows as {2} (the mask sets texture and edge
//     options, not the shape; sample projects' window frames, mirrors, shelf rods)
//   BPRISM_ top, bottom, side, n, h, radius, rows of x, y, status
//   SPRISM_ top, bottom, side, n, xb, yb, xe, ye, h, angle, rows of x, y, status
//   SPRISM_{2} top, bottom, side, n, the top's plane (six values), the bottom's (six), rows of x, y, status, side material (sample projects)
//   SPRISM_{3}, SPRISM_{4} top, bottom, side, mask, n, then as {2} (Stoll 730, a chair Archicad wrote from a selection)
//   FPRISM_ top, bottom, side, hill, n, thickness, angle, hill_height, rows of x, y, status
//   HPRISM_ top, bottom, side, hill, n, thickness, angle, hill_height, status, rows of x, y, status
//   CROOF_ top, bottom, side, n, xb, yb, xe, ye, height, angle, thickness, rows of x, y, alpha, status
//   SLAB n, h, rows of x, y, z;  SLAB_ n, h, rows of x, y, z, status;  CSLAB_ top, bottom, side, n, h, rows of x, y, z, status
// Materials given as names go through attributeIndex; 0 or less means the current material.

import { arcSegments, fitCount, TRIANGULATE_SHARE } from "./runtime.ts";
import { contours, SIDE_BIT, triangulate, type Contour, type PolyPoint } from "./polygon.ts";
import type { Expr } from "./ast.ts";
import { num, registerCommands, type Command, type Runtime, type Vec2, type Vec3 } from "./runtime.ts";

const EPS = 1e-9;

type Row = 2 | 3 | 4 | 5;

/** A material argument: its index, or the current material when it is 0, negative or missing. */
function materialOf(rt: Runtime, e: Expr | undefined): number {
  if (!e) return rt.state.material;
  const v = rt.value(e);
  const m = typeof v === "string" ? rt.attributeIndex("material", v) : num(v);
  return m > 0 ? m : rt.state.material;
}

/** The numbers of the arguments from `from` on; a GET(n) argument spreads into the buffer values it takes. */
function valuesOf(rt: Runtime, args: readonly Expr[], from: number): number[] {
  return rt.numbers(args, from);
}

/** Rows of a polygon list: w values each; the status is the last value of a row of 3 or more, and 15 when there is none. */
function rowsOf(rt: Runtime, name: string, vals: readonly number[], w: Row): PolyPoint[] {
  if (vals.length % w) rt.warn(`${name}: ${vals.length % w} values left over after the rows`);
  const out: PolyPoint[] = [];
  for (let i = 0; i + w <= vals.length; i += w) {
    if (w === 2) out.push({ x: vals[i], y: vals[i + 1], status: 15 });
    else if (w === 3) out.push({ x: vals[i], y: vals[i + 1], status: vals[i + 2] });
    else if (w === 4) out.push({ x: vals[i], y: vals[i + 1], status: vals[i + 2], tag: vals[i + 3] });
    else out.push({ x: vals[i], y: vals[i + 1], z: vals[i + 2], status: vals[i + 3], tag: vals[i + 4] });
  }
  return out;
}

/** The contours of a row list, with the unknown statuses reported under the command's name. */
function contoursOf(rt: Runtime, name: string, pts: PolyPoint[]): Contour[] {
  return contours(pts, rt.state, (what) => rt.warn(`${name}: status not drawn as such (${what})`), (n) => rt.spend(n), () => rt.room());
}

/** A top, bottom and side per profile point: bottom(u, v) and top(u, v) give the 3D corners of a profile point. */
interface Solid {
  name: string;
  cs: Contour[];
  bottom: (u: number, v: number) => Vec3;
  top: (u: number, v: number) => Vec3;
  /** how many pieces an edge is cut into before it is triangulated, when its image curves (bends) */
  steps?: (a: Vec2, b: Vec2) => number;
  topMat: number;
  bottomMat: number;
  sideMat: number;
}

/** Signed volume of a closed body's faces (fan-triangulated): positive when the faces point outward. */
export function signedVolume(faces: readonly { pts: readonly (readonly number[])[] }[]): number {
  let v = 0;
  for (const f of faces) {
    const p0 = f.pts[0];
    for (let i = 1; i + 1 < f.pts.length; i++) {
      const a = f.pts[i], b = f.pts[i + 1];
      v += (p0[0] * (a[1] * b[2] - a[2] * b[1]) + p0[1] * (a[2] * b[0] - a[0] * b[2]) + p0[2] * (a[0] * b[1] - a[1] * b[0])) / 6;
    }
  }
  return v;
}

/** Each edge of a contour cut into the given number of pieces; the pieces keep the edge's status and tag. */
function subdivide(c: Contour, steps?: (a: Vec2, b: Vec2) => number): Contour {
  const pts: Vec2[] = [], edgeStatus: number[] = [], edgeTag: number[] = [];
  const n = c.pts.length;
  for (let i = 0; i < n; i++) {
    const a = c.pts[i], b = c.pts[(i + 1) % n];
    const m = steps ? Math.max(1, Math.min(200, Math.ceil(steps(a, b)))) : 1;
    for (let k = 0; k < m; k++) {
      const t = k / m;
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      edgeStatus.push(c.edgeStatus[i]);
      edgeTag.push(c.edgeTag[i]);
    }
  }
  return { pts, edgeStatus, edgeTag };
}

/** Builds the closed body of a profile between its bottom and top and hands it to the model. */
function buildSolid(rt: Runtime, s: Solid): void {
  const live = s.cs.filter((c) => c.pts.length >= 3);
  if (!live.length) {
    rt.warn(`${s.name}: no polygon to extrude`);
    return;
  }
  const subs = live.map((c) => subdivide(c, s.steps));
  // The ear clipping is quadratic in the corners: a profile the budget cannot triangulate is refused, not run.
  const corners = subs.reduce((a, c) => a + c.pts.length, 0);
  const work = Math.ceil((corners * corners) / TRIANGULATE_SHARE);
  if (work > rt.room()) {
    rt.warn(`${s.name}: the profile has ${corners} corners, more than the budget can triangulate`);
    return;
  }
  rt.spend(work);
  const tris = triangulate(subs.map((c) => c.pts));
  const flat = subs.flatMap((c) => c.pts);
  const faces: { pts: Vec3[]; material: number }[] = [];
  for (const [a, b, c] of tris) {
    const [ua, va] = flat[a], [ub, vb] = flat[b], [uc, vc] = flat[c];
    // The bottom faces down, so its corners run backwards; the top faces up.
    faces.push({ pts: [s.bottom(uc, vc), s.bottom(ub, vb), s.bottom(ua, va)], material: s.bottomMat });
    faces.push({ pts: [s.top(ua, va), s.top(ub, vb), s.top(uc, vc)], material: s.topMat });
  }
  let closed = true;
  for (const c of subs) {
    const n = c.pts.length;
    for (let i = 0; i < n; i++) {
      // A side is drawn only where its status has the side bit; a body with a missing side is open.
      if ((c.edgeStatus[i] & SIDE_BIT) === 0) {
        closed = false;
        continue;
      }
      const a = c.pts[i], b = c.pts[(i + 1) % n];
      const tag = c.edgeTag[i];
      faces.push({ pts: [s.bottom(a[0], a[1]), s.bottom(b[0], b[1]), s.top(b[0], b[1]), s.top(a[0], a[1])], material: tag > 0 ? tag : s.sideMat });
    }
  }
  // The side and cap corners follow the profile's own orientation; a bend or a plane can turn the
  // whole body inside out, so the body's sign decides, and every face is turned with it.
  if (signedVolume(faces) < 0) for (const f of faces) f.pts.reverse();
  rt.model.body(faces, closed);
}

/** The guard every command runs under: a script's bad input is counted, never thrown. */
function guarded(rt: Runtime, name: string, body: () => void): void {
  try {
    body();
  } catch (err) {
    rt.warn(`${name}: ${(err as Error).message}`);
  }
}

/**
 * PRISM, PRISM_ and CPRISM_ ({2} to {4}): a flat prism of height h, from z 0 to h (below 0 when h is
 * negative). `lead` counts the values between the materials and n (CPRISM_{3} and {4} keep a mask there).
 */
function flatPrism(name: string, withMats: boolean, w: Row, lead = 0): Command {
  return (rt, args) =>
    guarded(rt, name, () => {
      const from = (withMats ? 3 : 0) + lead;
      const mats = withMats ? [materialOf(rt, args[0]), materialOf(rt, args[1]), materialOf(rt, args[2])] : null;
      const v = valuesOf(rt, args, from);
      const h = v[1] ?? 0;
      const pts = rowsOf(rt, name, v.slice(2), w);
      if (w === 5 && pts.some((p) => (p.z ?? 0) !== 0)) rt.warn(`${name}: vertex z is not used, the polygon is taken flat`);
      const lo = Math.min(0, h), hi = Math.max(0, h);
      buildSolid(rt, {
        name,
        cs: contoursOf(rt, name, pts),
        bottom: (u, v) => [u, v, lo],
        top: (u, v) => [u, v, hi],
        topMat: mats ? mats[0] : rt.state.material,
        bottomMat: mats ? mats[1] : rt.state.material,
        sideMat: mats ? mats[2] : rt.state.material,
      });
    });
}

/**
 * BPRISM_: the x-y plane is bent onto a cylinder that touches it along the y axis, with the cylinder
 * on the bottom side (the reference's wording). Edges along x become arcs, edges along y stay
 * straight, and the thickness is laid outwards from the cylinder (inwards when negative).
 */
const bendPrism: Command = (rt, args) =>
  guarded(rt, "BPRISM_", () => {
    const name = "BPRISM_";
    const mats = [materialOf(rt, args[0]), materialOf(rt, args[1]), materialOf(rt, args[2])];
    const v = valuesOf(rt, args, 3);
    const t = v[1] ?? 0;
    const R = v[2] ?? 0;
    const cs = contoursOf(rt, name, rowsOf(rt, name, v.slice(3), 3));
    const bent = R > EPS;
    // A point at angle θ = x / R on a cylinder of radius r: sin θ sideways, cos θ up, the cylinder's centre at z = -R.
    const at = (r: number, u: number, y: number): Vec3 => (bent ? [r * Math.sin(u / R), y, r * Math.cos(u / R) - R] : [u, y, 0]);
    buildSolid(rt, {
      name,
      cs,
      bottom: (u, y) => at(R, u, y),
      top: (u, y) => (bent ? at(R + t, u, y) : [u, y, t]),
      steps: bent ? (a, b) => Math.abs(b[0] - a[0]) / R / (Math.PI / 36) : undefined,
      topMat: mats[0],
      bottomMat: mats[1],
      sideMat: mats[2],
    });
  });

/** The height of a plane through the line (x1, y1)–(x2, y2) at z, rising at `angle` degrees towards its left. */
function planeOf(x1: number, y1: number, x2: number, y2: number, z: number, angle: number): (u: number, v: number) => number {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < EPS) return () => z;
  const slope = Math.tan((angle * Math.PI) / 180);
  const nx = -dy / len, ny = dx / len;
  return (u, v) => z + slope * ((u - x1) * nx + (v - y1) * ny);
}

/** SPRISM_: the bottom at z 0, the top a plane through the reference line at height h, rotated by the angle. */
const slopedPrism: Command = (rt, args) =>
  guarded(rt, "SPRISM_", () => {
    const name = "SPRISM_";
    const mats = [materialOf(rt, args[0]), materialOf(rt, args[1]), materialOf(rt, args[2])];
    const v = valuesOf(rt, args, 3);
    const top = planeOf(v[1] ?? 0, v[2] ?? 0, v[3] ?? 0, v[4] ?? 0, v[5] ?? 0, v[6] ?? 0);
    const cs = contoursOf(rt, name, rowsOf(rt, name, v.slice(7), 3));
    buildSolid(rt, { name, cs, bottom: (u, y) => [u, y, 0], top: (u, y) => [u, y, top(u, y)], topMat: mats[0], bottomMat: mats[1], sideMat: mats[2] });
  });

/**
 * SPRISM_{2} to {4} (sample projects): the top and then the bottom are planes, each given by a line, a height and a slope.
 * `lead` counts the values between the materials and n, as flatPrism's.
 */
const slopedPrism2 = (name: string, lead = 0): Command => (rt, args) =>
  guarded(rt, name, () => {
    const mats = [materialOf(rt, args[0]), materialOf(rt, args[1]), materialOf(rt, args[2])];
    const v = valuesOf(rt, args, 3 + lead);
    const p1 = v.slice(1, 7), p2 = v.slice(7, 13);
    const top = planeOf(p1[0] ?? 0, p1[1] ?? 0, p1[2] ?? 0, p1[3] ?? 0, p1[4] ?? 0, p1[5] ?? 0);
    const bottom = planeOf(p2[0] ?? 0, p2[1] ?? 0, p2[2] ?? 0, p2[3] ?? 0, p2[4] ?? 0, p2[5] ?? 0);
    const cs = contoursOf(rt, name, rowsOf(rt, name, v.slice(13), 4));
    buildSolid(rt, { name, cs, bottom: (u, y) => [u, y, bottom(u, y)], top: (u, y) => [u, y, top(u, y)], topMat: mats[0], bottomMat: mats[1], sideMat: mats[2] });
  });

/**
 * The inward offset of a contour by `o` (outwards when negative): each corner moves along the bisector
 * of the two edges' left normals, which is the inside of the solid for the outline and the holes alike.
 */
function offsetRing(pts: readonly Vec2[], o: number): Vec2[] {
  const n = pts.length;
  const normal = (a: Vec2, b: Vec2): Vec2 => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    return len < EPS ? [0, 0] : [-dy / len, dx / len];
  };
  return pts.map((p, i) => {
    const n1 = normal(pts[(i - 1 + n) % n], p), n2 = normal(p, pts[(i + 1) % n]);
    const bx = n1[0] + n2[0], by = n1[1] + n2[1];
    const bl = Math.hypot(bx, by);
    if (bl < EPS) return [p[0] + o * n1[0], p[1] + o * n1[1]];
    const ux = bx / bl, uy = by / bl;
    // The corner moves by o over the cosine of the half-angle, held to four times o where the corner is sharp.
    const s = o / Math.max(ux * n1[0] + uy * n1[1], 0.25);
    return [p[0] + s * ux, p[1] + s * uy];
  });
}

/**
 * FPRISM_ and HPRISM_: the prism of the whole thickness, its top edge rounded into a ramp of hill
 * height (a quarter circle of that radius at angle 0). The ramp is a stack of offset rings. HPRISM_'s
 * status says whether the hill's edges show (status 1: hidden); the ramp faces are left out where
 * their edge's side bit is off, and the ramp angle is not applied yet.
 */
function hillPrism(name: string, withStatus: boolean): Command {
  return (rt, args) =>
    guarded(rt, name, () => {
      const mats = [materialOf(rt, args[0]), materialOf(rt, args[1]), materialOf(rt, args[2]), materialOf(rt, args[3])];
      const v = valuesOf(rt, args, 4);
      const T = v[1] ?? 0;
      const angle = v[2] ?? 0;
      const hill0 = v[3] ?? 0;
      const rest = withStatus ? v.slice(5) : v.slice(4);
      const cs = contoursOf(rt, name, rowsOf(rt, name, rest, 3)).filter((c) => c.pts.length >= 3);
      if (!cs.length) {
        rt.warn(`${name}: no polygon to extrude`);
        return;
      }
      if (angle !== 0) rt.warn(`${name}: ramp angle ${angle} not applied; the ramp is a quarter circle`);
      const H = Math.min(Math.max(hill0, 0), Math.max(T, 0));
      if (hill0 > T) rt.warn(`${name}: hill height is more than the thickness`);
      // each level makes a ring of every contour's points, so the steps are cut to the budget by the points' count
      const edges = cs.reduce((a, c) => a + c.pts.length, 0);
      const steps = fitCount(rt.room(), Math.max(2, arcSegments(rt.state, Math.max(H, EPS), 90)), edges);
      rt.spend(steps * edges);
      // Level k: the ring inset by o_k, at height z_k, on the quarter circle from (0, T-H) to (H, T).
      const levels: { o: number; z: number }[] = [];
      for (let k = 0; k <= steps; k++) {
        const phi = (Math.PI / 2) * (k / steps);
        levels.push({ o: H * (1 - Math.cos(phi)), z: T - H + H * Math.sin(phi) });
      }
      const rings = levels.map((l) => cs.map((c) => offsetRing(c.pts, l.o)));
      const faces: { pts: Vec3[]; material: number }[] = [];
      // The base cap and the top cap (the innermost ring at the top).
      const base = triangulate(cs.map((c) => c.pts));
      const basePts = cs.flatMap((c) => c.pts);
      for (const [a, b, c] of base) {
        faces.push({ pts: [[basePts[c][0], basePts[c][1], 0], [basePts[b][0], basePts[b][1], 0], [basePts[a][0], basePts[a][1], 0]], material: mats[1] });
      }
      const topRing = rings[rings.length - 1];
      const topPts = topRing.flat();
      for (const [a, b, c] of triangulate(topRing)) {
        faces.push({ pts: [[topPts[a][0], topPts[a][1], T], [topPts[b][0], topPts[b][1], T], [topPts[c][0], topPts[c][1], T]].map((p) => p as Vec3), material: mats[0] });
      }
      // Walls from the base up to level 0, then the ramp between each pair of levels.
      for (let k = 0; k < levels.length - 1; k++) {
        const ringA = rings[k], ringB = rings[k + 1];
        const za = levels[k].z, zb = levels[k + 1].z;
        cs.forEach((c, ci) => {
          const n = c.pts.length;
          for (let i = 0; i < n; i++) {
            if ((c.edgeStatus[i] & SIDE_BIT) === 0) continue;
            const pa = ringA[ci][i], pb = ringA[ci][(i + 1) % n];
            const qa = ringB[ci][i], qb = ringB[ci][(i + 1) % n];
            faces.push({ pts: [[pa[0], pa[1], za], [pb[0], pb[1], za], [qb[0], qb[1], zb], [qa[0], qa[1], zb]], material: mats[3] });
          }
        });
      }
      // The walls below the ramp: from the base up to level 0, at the base's own corners.
      if (levels[0].z > 0) {
        cs.forEach((c) => {
          const n = c.pts.length;
          for (let i = 0; i < n; i++) {
            if ((c.edgeStatus[i] & SIDE_BIT) === 0) continue;
            const a = c.pts[i], b = c.pts[(i + 1) % n];
            const z0 = levels[0].z;
            faces.push({ pts: [[a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], z0], [a[0], a[1], z0]], material: mats[2] });
          }
        });
      }
      if (signedVolume(faces) < 0) for (const f of faces) f.pts.reverse();
      rt.model.body(faces, true);
    });
}

/**
 * CROOF_: a roof slab. Its lower face is a plane through the reference line at height, rotated by
 * the angle about that line; its upper face is that plane raised by the thickness measured
 * vertically (thickness over the cosine of the angle). Edge angles alpha are not applied yet, so
 * each side is vertical; a side's status bit 8 leaves it out.
 */
const roof: Command = (rt, args) =>
  guarded(rt, "CROOF_", () => {
    const name = "CROOF_";
    const mats = [materialOf(rt, args[0]), materialOf(rt, args[1]), materialOf(rt, args[2])];
    const v = valuesOf(rt, args, 3);
    const [xb, yb, xe, ye, height, angle, thk] = [v[1] ?? 0, v[2] ?? 0, v[3] ?? 0, v[4] ?? 0, v[5] ?? 0, v[6] ?? 0, v[7] ?? 0];
    const raw = v.slice(8);
    if (raw.length % 4) rt.warn(`${name}: ${raw.length % 4} values left over after the rows`);
    const pts: PolyPoint[] = [];
    let alphaSet = false;
    for (let i = 0; i + 4 <= raw.length; i += 4) {
      if (raw[i + 2] !== 0) alphaSet = true;
      pts.push({ x: raw[i], y: raw[i + 1], status: raw[i + 3] });
    }
    if (alphaSet) rt.warn(`${name}: edge angles alpha not applied; sides drawn vertical`);
    const cosA = Math.cos((angle * Math.PI) / 180);
    if (Math.abs(cosA) < EPS) {
      rt.warn(`${name}: roof angle of 90 degrees is not drawn`);
      return;
    }
    const lower = planeOf(xb, yb, xe, ye, height, angle);
    const raise = thk / cosA;
    buildSolid(rt, {
      name,
      cs: contoursOf(rt, name, pts),
      bottom: (u, y) => [u, y, lower(u, y)],
      top: (u, y) => [u, y, lower(u, y) + raise],
      topMat: mats[0],
      bottomMat: mats[1],
      sideMat: mats[2],
    });
  });

/**
 * SLAB, SLAB_ and CSLAB_: the polygon at each point's own z, the slab h thick above it, its sides
 * vertical. A point's z is read from the row with its x and y; a point that is not a row (an arc's)
 * is taken at z 0 and counted.
 */
function slab(name: string, withMats: boolean, withStatus: boolean): Command {
  return (rt, args) =>
    guarded(rt, name, () => {
      const mats = withMats ? [materialOf(rt, args[0]), materialOf(rt, args[1]), materialOf(rt, args[2])] : null;
      const v = valuesOf(rt, args, withMats ? 3 : 0);
      const h = v[1] ?? 0;
      const w = withStatus ? 4 : 3;
      const raw = v.slice(2);
      if (raw.length % w) rt.warn(`${name}: ${raw.length % w} values left over after the rows`);
      const pts: PolyPoint[] = [];
      const zOf = new Map<string, number>();
      for (let i = 0; i + w <= raw.length; i += w) {
        const p: PolyPoint = { x: raw[i], y: raw[i + 1], status: withStatus ? raw[i + 3] : 15 };
        pts.push(p);
        zOf.set(`${p.x},${p.y}`, raw[i + 2]);
      }
      let missed = false;
      const zAt = (u: number, y: number): number => {
        const z = zOf.get(`${u},${y}`);
        if (z === undefined) missed = true;
        return z ?? 0;
      };
      const cs = contoursOf(rt, name, pts);
      buildSolid(rt, {
        name,
        cs,
        bottom: (u, y) => [u, y, zAt(u, y)],
        top: (u, y) => [u, y, zAt(u, y) + h],
        topMat: mats ? mats[0] : rt.state.material,
        bottomMat: mats ? mats[1] : rt.state.material,
        sideMat: mats ? mats[2] : rt.state.material,
      });
      if (missed) rt.warn(`${name}: a point of the outline has no row (an arc's point) and is taken at z 0`);
    });
}

/** A command whose layout is not known well enough to draw: it says so and draws nothing. */
const notDrawn = (name: string): Command => (rt) => rt.warn(`${name} is not drawn yet`);

registerCommands({
  PRISM: flatPrism("PRISM", false, 2),
  PRISM_: flatPrism("PRISM_", false, 3),
  CPRISM_: flatPrism("CPRISM_", true, 3),
  "CPRISM_{2}": flatPrism("CPRISM_{2}", true, 5),
  "CPRISM_{3}": flatPrism("CPRISM_{3}", true, 5, 1),
  "CPRISM_{4}": flatPrism("CPRISM_{4}", true, 5, 1),
  BPRISM_: bendPrism,
  SPRISM_: slopedPrism,
  "SPRISM_{2}": slopedPrism2("SPRISM_{2}"),
  "SPRISM_{3}": slopedPrism2("SPRISM_{3}", 1),
  "SPRISM_{4}": slopedPrism2("SPRISM_{4}", 1),
  FPRISM_: hillPrism("FPRISM_", false),
  HPRISM_: hillPrism("HPRISM_", true),
  CROOF_: roof,
  SLAB: slab("SLAB", false, false),
  SLAB_: slab("SLAB_", false, true),
  CSLAB_: slab("CSLAB_", true, true),
  BWALL_: notDrawn("BWALL_"),
});
