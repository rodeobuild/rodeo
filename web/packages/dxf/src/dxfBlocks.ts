// The placement of a symbol instance as a DXF INSERT. A symbol is written as a BLOCK and each instance as an
// INSERT of it: the INSERT puts the block's base point at the instance's insertion point, scales it by an x and
// a y factor, then turns it. A mirrored instance is a negative x factor. A placement that is skewed (its two
// axes not at right angles) has no INSERT and is written flat. Pure data, so the check runs it under Node.
// A symbol's 3D parts are a block of their own, placed by a 3D INSERT (insertOf3d): the same rule in three
// dimensions, with an extrusion (210) for the z axis and the insertion point in that object coordinate system.

import type { Affine, Pt } from "@rodeo.build/vwx/types";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** An INSERT: where its block's base point lands, its x and y scale, and its turn in degrees, counter-clockwise. */
export interface InsertAt {
  x: number;
  y: number;
  sx: number;
  sy: number;
  rot: number;
}

/**
 * The INSERT for a placement `m` whose insertion point is `at` (the instance's own insertion point, as the drawing
 * reports it). The placement must be a turn, then the x and y scales, of the form R(rot) · diag(sx, sy): the
 * matrix is rebuilt from the INSERT and must match. With a mirror (a negative determinant) the x scale is negative
 * and the turn is 180 degrees on. Null for a skewed, degenerate or misplaced one.
 */
/**
 * The INSERT of a placement (dxf.wasm's operation 152, the flattened placement and insertion point), or insertOfTs's
 * answer where no module is in use. The same value either way.
 */
export function insertOf(m: Affine, at: Pt | undefined): InsertAt | null {
  const got = wasm.call(152, [m.a, m.b, m.c, m.d, m.e, m.f, at ? 1 : 0, at ? at.x : 0, at ? at.y : 0]);
  return got === NO_WASM ? insertOfTs(m, at) : (got as InsertAt | null);
}

/** insertOf in TypeScript (the module's operation 152 is the same steps, rust/src/layout.rs). */
export function insertOfTs(m: Affine, at: Pt | undefined): InsertAt | null {
  if (!at) return null;
  const s = Math.hypot(m.a, m.b);
  const det = m.a * m.d - m.b * m.c;
  if (!(s > 1e-9) || !(Math.abs(det) > 1e-12)) return null;
  // the insertion point is the placement's own origin, so the drawing must report it there (no frame above it)
  if (Math.abs(m.e - at.x) > 1e-6 * Math.max(1, Math.abs(at.x)) || Math.abs(m.f - at.y) > 1e-6 * Math.max(1, Math.abs(at.y))) return null;
  const phi = Math.atan2(m.b, m.a);
  const t = det / s; // the signed y scale when the x scale is s
  const out: InsertAt = det > 0
    ? { x: m.e, y: m.f, sx: s, sy: t, rot: norm((phi * 180) / Math.PI) }
    : { x: m.e, y: m.f, sx: -s, sy: -t, rot: norm(((phi + Math.PI) * 180) / Math.PI) };
  // rebuild the matrix from the INSERT (turn, then scales) and compare: this is what makes a skewed one refused
  const r = (out.rot * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const tol = 1e-9 * Math.max(1, s);
  const rebuilt = [cos * out.sx, sin * out.sx, -sin * out.sy, cos * out.sy];
  const want = [m.a, m.b, m.c, m.d];
  if (rebuilt.some((v, i) => Math.abs(v - want[i]) > tol)) return null;
  return out;
}

/**
 * A 3D INSERT: its insertion point in its object coordinate system (OCS, the one its extrusion makes), its extrusion
 * (a unit normal), its three scales and its turn about the extrusion in degrees, counter-clockwise.
 */
export interface Insert3D {
  at: Pt3;
  ext: Pt3;
  sx: number;
  sy: number;
  sz: number;
  rot: number;
}

/** A point or direction in three dimensions. */
export interface Pt3 {
  x: number;
  y: number;
  z: number;
}

/**
 * The 3D INSERT for a placement `m` of 12 numbers (the images of the x, y and z axes, then where the origin goes, as
 * scene3d.ts's ModelObject.instance gives them). The placement must be a turn about an axis, then the three axis
 * scales: its three axes must be at right angles, which the rebuilt matrix must match. The extrusion is the z axis
 * (the scaled one); a mirror (a negative determinant) is a negative x scale; the turn is the angle of the x axis in the
 * plane of the extrusion, taken with AutoCAD's arbitrary axis rule (the one ezdxf's OCS and the reader use). Null for a
 * skewed, degenerate or misplaced one.
 */
/**
 * The 3D INSERT of a placement of 12 numbers (dxf.wasm's operation 153), or insertOf3dTs's answer where no module is in use.
 */
export function insertOf3d(m: readonly number[]): Insert3D | null {
  const got = wasm.call(153, [...m]);
  return got === NO_WASM ? insertOf3dTs(m) : (got as Insert3D | null);
}

/** insertOf3d in TypeScript (the module's operation 153 is the same steps, rust/src/layout.rs). */
export function insertOf3dTs(m: readonly number[]): Insert3D | null {
  const axis = (i: number): Pt3 => ({ x: m[3 * i], y: m[3 * i + 1], z: m[3 * i + 2] });
  const images = [axis(0), axis(1), axis(2)];
  const s = images.map(len3);
  if (!s.every((v) => v > 1e-9 && Number.isFinite(v))) return null;
  const u = images.map((v, i) => scale3(v, 1 / s[i]));
  // a mirror has a negative determinant: its sign goes into the x scale, so the extrusion stays the z axis
  const det = dot3(u[0], cross3(u[1], u[2]));
  let sx = s[0];
  if (det < 0) {
    u[0] = scale3(u[0], -1);
    sx = -s[0];
  }
  const n = u[2];
  // AutoCAD's arbitrary axis rule: the x axis of an extrusion near the z axis is y crossed with it, else z crossed with it
  const w = Math.abs(n.x) < 1 / 64 && Math.abs(n.y) < 1 / 64 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  const ax = unit3(cross3(w, n));
  const ay = cross3(n, ax);
  const turn = Math.atan2(dot3(ay, u[0]), dot3(ax, u[0]));
  const cs = Math.cos(turn);
  const sn = Math.sin(turn);
  // rebuild the placement from the INSERT (turn, then the scales, then the extrusion) and compare: this refuses a skewed one
  const tol = 1e-9 * Math.max(1, s[0], s[1], s[2]);
  const scales = [sx, s[1], s[2]];
  const local = [
    { x: cs, y: sn, z: 0 },
    { x: -sn, y: cs, z: 0 },
    { x: 0, y: 0, z: 1 },
  ];
  for (let i = 0; i < 3; i++) {
    const l = scale3(local[i], scales[i]);
    const world = add3(add3(scale3(ax, l.x), scale3(ay, l.y)), scale3(n, l.z));
    if (len3({ x: world.x - images[i].x, y: world.y - images[i].y, z: world.z - images[i].z }) > tol) return null;
  }
  const t = { x: m[9], y: m[10], z: m[11] };
  return {
    at: { x: dot3(ax, t), y: dot3(ay, t), z: dot3(n, t) },
    ext: n,
    sx,
    sy: s[1],
    sz: s[2],
    rot: norm((turn * 180) / Math.PI),
  };
}

function dot3(a: Pt3, b: Pt3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross3(a: Pt3, b: Pt3): Pt3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function add3(a: Pt3, b: Pt3): Pt3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale3(a: Pt3, k: number): Pt3 {
  return { x: a.x * k, y: a.y * k, z: a.z * k };
}

function len3(a: Pt3): number {
  return Math.hypot(a.x, a.y, a.z);
}

function unit3(a: Pt3): Pt3 {
  const l = len3(a);
  return l > 0 ? scale3(a, 1 / l) : a;
}

/** A DXF number for an INSERT's point, scale or turn: 15 significant digits, and 0 for a value this close to nothing. */
export function preciseNum(v: number): string {
  if (!Number.isFinite(v) || Math.abs(v) < 1e-12) return "0";
  return String(Number(v.toPrecision(15)));
}

/** A turn in degrees, from 0 up to 360. */
function norm(deg: number): number {
  return ((deg % 360) + 360) % 360;
}
