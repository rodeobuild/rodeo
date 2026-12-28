// Lining objects up by two pairs of points: the first point goes exactly to its place, and the
// line to the second turns onto the line to its place, scaled to land on it if asked.

import type { Affine, Pt } from "@rodeo.build/vwx";

/** The move, turn and (with `fit`) scale that take `from` to `to` and `from2` toward `to2`; null when a pair of points is one point. */
export function alignPoints(from: Pt, to: Pt, from2: Pt, to2: Pt, fit: boolean): { m: Affine; angle: number; scale: number } | null {
  const u = { x: from2.x - from.x, y: from2.y - from.y };
  const v = { x: to2.x - to.x, y: to2.y - to.y };
  const lu = Math.hypot(u.x, u.y);
  const lv = Math.hypot(v.x, v.y);
  if (!(lu > 1e-9) || !(lv > 1e-9)) return null;
  const scale = fit ? lv / lu : 1;
  // the turn from the two directions themselves, so lines already square stay exactly square
  const cos = (u.x * v.x + u.y * v.y) / (lu * lv);
  const sin = (u.x * v.y - u.y * v.x) / (lu * lv);
  const [a, b] = [cos * scale, sin * scale];
  const m = { a, b, c: -b, d: a, e: to.x - a * from.x + b * from.y, f: to.y - b * from.x - a * from.y };
  return { m, angle: Math.atan2(sin, cos), scale };
}
