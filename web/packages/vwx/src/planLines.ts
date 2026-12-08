// A mesh's plan lines (ObjectInfo.planLines, four numbers a line) as they lie on the layer. A symbol's mesh keeps one
// array of lines in its own frame, shared by every instance placing it upright, and each instance's part carries
// `planPlace`, the placement that takes them to the layer: a model with a component placed hundreds of times keeps its
// lines once. Everything that reads plan lines for their place goes through these.

import type { Affine, BBox } from "./types.ts";

interface Planned {
  readonly planLines?: Float64Array;
  readonly planPlace?: Affine;
}

/** The plan lines where they lie on the layer: the array itself when it has no placement, else a placed copy. */
export function placedPlanLines(obj: Planned): Float64Array | undefined {
  const lines = obj.planLines;
  const m = obj.planPlace;
  if (!lines || !m) return lines;
  const out = new Float64Array(lines.length);
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const [x, y] = [lines[i], lines[i + 1]];
    out[i] = m.a * x + m.c * y + m.e;
    out[i + 1] = m.b * x + m.d * y + m.f;
  }
  return out;
}

/** The box round the plan lines as they lie on the layer (placed by `planPlace`), with no copy made; null for none. */
export function planLinesBox(obj: Planned): BBox | null {
  const lines = obj.planLines;
  if (!lines || lines.length < 2) return null;
  const m = obj.planPlace;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const [x0, y0] = [lines[i], lines[i + 1]];
    const x = m ? m.a * x0 + m.c * y0 + m.e : x0;
    const y = m ? m.b * x0 + m.d * y0 + m.f : y0;
    if (x < box.x0) box.x0 = x;
    if (x > box.x1) box.x1 = x;
    if (y < box.y0) box.y0 = y;
    if (y > box.y1) box.y1 = y;
  }
  return box;
}
