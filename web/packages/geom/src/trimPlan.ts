// The Trim tool's plan for one hovered path: the stretch a click at a point removes, given the
// paths of the other objects it can be cut by. Pure: no DOM, no store. The tool reads the
// objects and their paths; this only decides the range.

import type { Pt } from "@rodeo.build/vwx";
import { intersections, nearestParam, trimRange, type CutPath } from "./cutting.ts";

/** The stretch a trim click at `at` removes from `path`, cut by `boundaries`; null when there is none (a closed path with fewer than two crossings). */
export function trimPlan(
  path: CutPath,
  at: Pt,
  boundaries: readonly CutPath[],
): { readonly t0: number; readonly t1: number } | null {
  const hits = intersections(path, boundaries);
  return trimRange(path, nearestParam(path, at), hits);
}
