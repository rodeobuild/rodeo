// The outline's point clean-up (outlines.ts's dropRepeats): a point that repeats the one before it, within 1e-7 on each
// axis, is dropped, and so is a last point that repeats the first. Routed to the module (op 6701, ../rust/src/outline_points.rs).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface XY {
  x: number;
  y: number;
}

/** Copies of the points without repeats in a row, and without a last point that repeats the first. */
export function dropRepeats(pts: readonly XY[]): XY[] {
  const flat = new Float64Array(pts.length * 2);
  pts.forEach((p, i) => {
    flat[2 * i] = p.x;
    flat[2 * i + 1] = p.y;
  });
  const out = wasm.call(6701, [flat]);
  if (out === NO_WASM) return dropRepeatsTs(pts);
  const f = out as ArrayLike<number>;
  const res: XY[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) res.push({ x: f[i], y: f[i + 1] });
  return res;
}

/** dropRepeats in TypeScript alone: the fallback where the module is not in use, and what its check compares with. */
export function dropRepeatsTs(pts: readonly XY[]): XY[] {
  const out: XY[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || !samePoint(last, p)) out.push({ x: p.x, y: p.y });
  }
  while (out.length > 1 && samePoint(out[0], out[out.length - 1])) out.pop();
  return out;
}

const EPS = 1e-7;

function samePoint(a: XY, b: XY): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

/**
 * Text Along Path's placement of every traced point, all glyphs in one call (op 6702). `params` is [sx, sy, drop];
 * `glyphs` is five numbers per drawn glyph (the spot's x and y, its cos and sin, and mid); `runs` a pair per traced
 * polyline (its glyph's index, its point count); `pts` the polylines' x, y pairs in order. Returns the placed x, y pairs.
 */
export function placeAlongPath(params: readonly number[], glyphs: readonly number[], runs: readonly number[], pts: readonly number[]): number[] {
  const out = wasm.call(6702, [Float64Array.from(params), Float64Array.from(glyphs), Float64Array.from(runs), Float64Array.from(pts)]);
  if (out === NO_WASM) return placeAlongPathTs(params, glyphs, runs, pts);
  return Array.from(out as ArrayLike<number>);
}

/** placeAlongPath in TypeScript alone: the fallback where the module is not in use, and what its check compares with. */
export function placeAlongPathTs(params: readonly number[], glyphs: readonly number[], runs: readonly number[], pts: readonly number[]): number[] {
  const [sx, sy, drop] = params;
  const out: number[] = [];
  let at = 0;
  for (let r = 0; r + 1 < runs.length; r += 2) {
    const g = runs[r] * 5;
    const n = runs[r + 1];
    const [px, py, cos, sin, mid] = glyphs.slice(g, g + 5);
    for (let k = at; k < at + n; k++) {
      const u = (pts[2 * k] - mid) * sx;
      const v = pts[2 * k + 1] * sy + drop;
      out.push(px + u * cos - v * sin, py + u * sin + v * cos);
    }
    at += n;
  }
  return out;
}
