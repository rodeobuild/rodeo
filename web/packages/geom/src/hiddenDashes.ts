// Hidden-line dashes: each polyline cut into dashes of `dash` length, one dash every `period` along the whole run of its
// lines (the phase carries across each segment's join, and from one polyline to the next). The editor draws hidden lines
// this way in a drawing with no dashed line type (tools/machine.ts's hiddenParts keeps the store read and the placing).
// Pure, so hiddenDashesWasm.check.ts covers it.
//
// One call to the module per redraw (rust/src/hidden_dashes.rs, module 18, op 1800): every polyline in, every piece out.
// A piece is four numbers, its start x and y then its end x and y, in the lines' own coordinates.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { dist } from "./geom.ts";
import { wasm } from "./wasm.ts";

/** Most steps one call may take through the dashes; a run past it throws (a huge length over a short period would not end). */
export const DASH_STEP_LIMIT = 20_000_000;

/** The error both bodies throw when a call runs past DASH_STEP_LIMIT. */
export const DASH_LIMIT_MESSAGE = "hidden lines: too many dashes to draw";

/** The dash pieces of every polyline in `lines`, in order: four numbers a piece (start x, y, end x, y). TypeScript body. */
export function dashPiecesTs(lines: readonly (readonly Pt[])[], dash: number, period: number): number[] {
  const out: number[] = [];
  // no period to step by: no dashes (a zero, negative or NaN period would not end, or never starts a dash)
  if (!(period > 0)) return out;
  let steps = 0;
  for (const line of lines) {
    let along = 0;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      const len = dist(a, b);
      // dashes start every period along the whole line
      for (let t = -(along % period); t < len; t += period) {
        if (++steps > DASH_STEP_LIMIT) throw new Error(DASH_LIMIT_MESSAGE);
        const from = Math.max(0, t);
        const to = Math.min(len, t + dash);
        if (to - from > 1e-9) {
          out.push(a.x + ((b.x - a.x) * from) / len, a.y + ((b.y - a.y) * from) / len);
          out.push(a.x + ((b.x - a.x) * to) / len, a.y + ((b.y - a.y) * to) / len);
        }
      }
      along += len;
    }
  }
  return out;
}

/**
 * The dash pieces of every polyline in `lines` (see dashPiecesTs), answered by the module in one call when it is in use.
 * A polyline's points are read as x and y, and a line of fewer than two points gives no pieces. The module's answer is
 * returned as it comes, a Float64Array (no copy into a JS array: at 57,020 pieces that copy cost more than the dashing);
 * the TypeScript body gives a plain array. Both read the same by index, four numbers a piece.
 */
export function dashPieces(lines: readonly (readonly Pt[])[], dash: number, period: number): ArrayLike<number> {
  const head = new Float64Array(3 + lines.length);
  head[0] = dash;
  head[1] = period;
  head[2] = lines.length;
  let points = 0;
  for (let i = 0; i < lines.length; i++) {
    head[3 + i] = lines[i].length;
    points += lines[i].length;
  }
  const xy = new Float64Array(points * 2);
  let k = 0;
  for (const line of lines) {
    for (const p of line) {
      xy[k++] = p.x;
      xy[k++] = p.y;
    }
  }
  const out = wasm.call(1800, [head, xy]);
  return out !== NO_WASM ? (out as Float64Array) : dashPiecesTs(lines, dash, period);
}
