// The placement of a symbol instance as a DXF INSERT. A symbol is written as a BLOCK and each instance as an
// INSERT of it: the INSERT puts the block's base point at the instance's insertion point, scales it by an x and
// a y factor, then turns it. A mirrored instance is a negative x factor. A placement that is skewed (its two
// axes not at right angles) has no INSERT and is written flat. Pure data, so the check runs it under Node.

import type { Affine, Pt } from "../core/types.ts";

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
export function insertOf(m: Affine, at: Pt | undefined): InsertAt | null {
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

/** A DXF number for an INSERT's point, scale or turn: 15 significant digits, and 0 for a value this close to nothing. */
export function preciseNum(v: number): string {
  if (!Number.isFinite(v) || Math.abs(v) < 1e-12) return "0";
  return String(Number(v.toPrecision(15)));
}

/** A turn in degrees, from 0 up to 360. */
function norm(deg: number): number {
  return ((deg % 360) + 360) % 360;
}
