// The picture view's grid lines (features/agents/picture/view.ts): the lines across canvas px x0..x1, y0..y1 every `step` px,
// at whole multiples of it, x lines first. The loop runs in agent.wasm (rust/src/view.rs, operation 551) once the program
// hands the module over; the TypeScript body is the reference and the fallback. A step that does not advance and a bound
// that is not finite give no lines in both bodies, so no input can hang either.
//
// The answer is flat: pairs of numbers, 0 for an x line and 1 for a y line, then its position (gridPairsIn). The caller
// reads the pairs (it draws a line for each), so no object is made per line; linesIn gives the objects for a reader that
// wants them.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface GridLine {
  axis: "x" | "y";
  at: number;
}

/** The grid lines in TypeScript (the reference for operation 551), as objects. */
export function linesInTs(x0: number, y0: number, x1: number, y1: number, step: number): GridLine[] {
  const out: GridLine[] = [];
  if (![x0, y0, x1, y1].every(Number.isFinite) || !(step > 0)) return out;
  for (let v = Math.ceil((x0 + 1) / step) * step; v < x1; ) {
    out.push({ axis: "x", at: v });
    const next = v + step;
    if (next === v) break;
    v = next;
  }
  for (let v = Math.ceil((y0 + 1) / step) * step; v < y1; ) {
    out.push({ axis: "y", at: v });
    const next = v + step;
    if (next === v) break;
    v = next;
  }
  return out;
}

/** The grid lines as flat pairs in TypeScript (the reference for operation 551's answer): 0 or 1, then the position. */
export function gridPairsTs(x0: number, y0: number, x1: number, y1: number, step: number): number[] {
  const out: number[] = [];
  if (![x0, y0, x1, y1].every(Number.isFinite) || !(step > 0)) return out;
  for (let v = Math.ceil((x0 + 1) / step) * step; v < x1; ) {
    out.push(0, v);
    const next = v + step;
    if (next === v) break;
    v = next;
  }
  for (let v = Math.ceil((y0 + 1) / step) * step; v < y1; ) {
    out.push(1, v);
    const next = v + step;
    if (next === v) break;
    v = next;
  }
  return out;
}

// the fast lane (2026-12-21): the input is kept, and the answer's numbers are written into a kept buffer, grown when short
const VIEW_IN = new Float64Array(5);
let viewOut = new Float64Array(4096);

/**
 * The grid lines across canvas px x0..x1, y0..y1 every `step` px, as flat pairs (0 for x, 1 for y, then the position), in
 * agent.wasm when the program has handed it over (551). The result is valid until the next call (a kept buffer): read it
 * at once.
 */
export function gridPairsIn(x0: number, y0: number, x1: number, y1: number, step: number): ArrayLike<number> {
  VIEW_IN[0] = x0;
  VIEW_IN[1] = y0;
  VIEW_IN[2] = x1;
  VIEW_IN[3] = y1;
  VIEW_IN[4] = step;
  let len = wasm.fastInto(551, VIEW_IN, viewOut);
  if (len > viewOut.length) {
    viewOut = new Float64Array(len);
    len = wasm.fastInto(551, VIEW_IN, viewOut);
  }
  if (len < 0) {
    const got = wasm.call(551, [x0, y0, x1, y1, step]);
    if (got === NO_WASM) return gridPairsTs(x0, y0, x1, y1, step);
    return got as ArrayLike<number>;
  }
  return viewOut.subarray(0, len);
}

/** The grid lines across canvas px x0..x1, y0..y1 every `step` px, as objects (gridPairsIn read into them). */
export function linesIn(x0: number, y0: number, x1: number, y1: number, step: number): GridLine[] {
  const flat = gridPairsIn(x0, y0, x1, y1, step);
  const out: GridLine[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ axis: flat[i] === 0 ? "x" : "y", at: flat[i + 1]! });
  return out;
}
