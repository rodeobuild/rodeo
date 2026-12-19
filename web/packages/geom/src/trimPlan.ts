// The Trim tool's plan for one hovered path: the stretch a click at a point removes, given the
// paths of the other objects it can be cut by. Pure: no DOM, no store. The tool reads the
// objects and their paths; this only decides the range.
//
// One call per pointer move in geom.wasm (trimPlan.rs, module 90, op 9001): the hovered path,
// the click, and every boundary path as one flat list with the start of each. trimPlanTs is the
// TypeScript body the module matches to the bit.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { intersections, nearestParam, pathArg, trimRange, type CutPath } from "./cutting.ts";
import { wasm } from "./wasm.ts";

/** The stretch a trim click at `at` removes from `path`, cut by `boundaries`; null when there is none (a closed path with fewer than two crossings). */
export function trimPlan(path: CutPath, at: Pt, boundaries: readonly CutPath[]): { readonly t0: number; readonly t1: number } | null {
  const args = trimPlanArgs(path, at, boundaries);
  const out = wasm.call(9001, args);
  if (out === NO_WASM) return trimPlanTs(path, at, boundaries);
  return rangeOf(out);
}

/** The module's arguments for trimPlan: [path, at, boundaries end to end, the start of each boundary]. */
export function trimPlanArgs(path: CutPath, at: Pt, boundaries: readonly CutPath[]): [Float64Array, number[], Float64Array, Float64Array] {
  const parts = boundaries.map(pathArg);
  let total = 0;
  for (const part of parts) total += part.length;
  const flat = new Float64Array(total);
  const starts = new Float64Array(parts.length);
  let at0 = 0;
  parts.forEach((part, i) => {
    starts[i] = at0;
    flat.set(part, at0);
    at0 += part.length;
  });
  return [pathArg(path), [at.x, at.y], flat, starts];
}

/** The module's answer as the range: [t0, t1], or null. */
export function rangeOf(out: unknown): { readonly t0: number; readonly t1: number } | null {
  if (out === null) return null;
  const f = out as number[];
  return { t0: f[0]!, t1: f[1]! };
}

/** The TypeScript body of trimPlan (trimPlanTs, the module's fallback). */
export function trimPlanTs(path: CutPath, at: Pt, boundaries: readonly CutPath[]): { readonly t0: number; readonly t1: number } | null {
  const hits = intersections(path, boundaries);
  return trimRange(path, nearestParam(path, at), hits);
}
