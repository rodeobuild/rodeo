// The picture view's grid lines (features/agents/picture/view.ts): the lines across canvas px x0..x1, y0..y1 every `step` px,
// at whole multiples of it, x lines first. The loop runs in agent.wasm (rust/src/view.rs, operation 551) once the program
// hands the module over; the TypeScript body is the reference and the fallback. A step that does not advance and a bound
// that is not finite give no lines in both bodies, so no input can hang either.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface GridLine {
  axis: "x" | "y";
  at: number;
}

/** The grid lines in TypeScript (the reference for operation 551). */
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

/** The grid lines across canvas px x0..x1, y0..y1 every `step` px, in agent.wasm when the program has handed it over (551). */
// the fast lane (2026-12-21): the input is kept, and the answer's numbers are written into a kept buffer, grown when short
const VIEW_IN = new Float64Array(5);
let viewOut = new Float64Array(4096);

export function linesIn(x0: number, y0: number, x1: number, y1: number, step: number): GridLine[] {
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
    if (got === NO_WASM) return linesInTs(x0, y0, x1, y1, step);
    return pairsOf(got as ArrayLike<number>);
  }
  return pairsOf(viewOut.subarray(0, len));
}

function pairsOf(flat: ArrayLike<number>): GridLine[] {
  const out: GridLine[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ axis: flat[i] === 0 ? "x" : "y", at: flat[i + 1] });
  return out;
}
