// Check-only: main's double line maths (foldsBack and ring), frozen from web/src/app/tools/doubleline.ts at HEAD (before the move to
// geom). The check compares geom.wasm and doubleLine.ts with these. Never imported by the app.

import type { Pt } from "@rodeo.build/vwx";
import { signedArea, unitVector } from "./geom.ts";
import { joinHolesTs as joinHoles } from "./joinHoles.ts";

/** a corner whose direction reverses to within this of straight back is refused */
const FOLD_COS_TOLERANCE = 1e-6;

/** True when a corner turns straight back along the segment before it (no mitre exists there). */
export function foldsBack(pts: readonly Pt[], closed: boolean): boolean {
  const n = pts.length;
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    const a = unitVector(pts[(i - 1 + n) % n], pts[i]);
    const b = unitVector(pts[i], pts[(i + 1) % n]);
    if (a.x * b.x + a.y * b.y < -1 + FOLD_COS_TOLERANCE) return true;
  }
  return false;
}

/** The area between two nested closed outlines as one polygon: the outer one with the inner joined in as a hole. */
export function ring(a: readonly Pt[], b: readonly Pt[]): Pt[] {
  const [outer, inner] = Math.abs(signedArea(a)) >= Math.abs(signedArea(b)) ? [a, b] : [b, a];
  // the hole runs the other way round, so it stays empty however the outline is filled
  const hole = Math.sign(signedArea(inner)) === Math.sign(signedArea(outer)) ? [...inner].reverse() : [...inner];
  return joinHoles(outer, [hole]);
}
