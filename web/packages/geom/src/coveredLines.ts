// Covered lines: which of a set of line segments another covers, so a dimension series leaves out its shared extension lines
// (and a baseline's extension lines at its first point, which each longer one runs along). Of two equal lines the first stays.
// Pure, so coveredLinesWasm.check.ts covers it. The editor's withoutCovered (src/app/dimension.ts) keeps the filter by index.
//
// One call to the module (rust/src/covered_lines.rs, module 19, op 1900): the segments in, one 1 or 0 per segment out (1 keeps it).
// A segment is four numbers, its start x and y then its end x and y.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A segment shorter than this covers nothing (a zero-length line covers no other). */
const MIN_LENGTH = 1e-9;

/** Whether `big` covers `small`: both ends of `small` lie on `big`, within a tolerance of its length. */
function covers(bigAx: number, bigAy: number, bigBx: number, bigBy: number, small: readonly number[]): boolean {
  const len = Math.hypot(bigAx - bigBx, bigAy - bigBy);
  if (!(len > MIN_LENGTH)) return false;
  const ux = (bigBx - bigAx) / len;
  const uy = (bigBy - bigAy) / len;
  const tol = len * 1e-9 + 1e-6;
  for (const k of [0, 2]) {
    const qx = small[k];
    const qy = small[k + 1];
    const along = (qx - bigAx) * ux + (qy - bigAy) * uy;
    const across = (qx - bigAx) * -uy + (qy - bigAy) * ux;
    if (!(Math.abs(across) <= tol && along >= -tol && along <= len + tol)) return false;
  }
  return true;
}

/** Per segment, 1 when it stays and 0 when another covers it (TypeScript body). */
export function keptSegmentsTs(seg: readonly number[]): number[] {
  const n = seg.length / 4;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const l = seg.slice(i * 4, i * 4 + 4);
    let dropped = false;
    for (let j = 0; j < n && !dropped; j++) {
      if (j === i) continue;
      const o = seg.slice(j * 4, j * 4 + 4);
      if (covers(o[0], o[1], o[2], o[3], l) && !(covers(l[0], l[1], l[2], l[3], o) && j > i)) dropped = true;
    }
    out.push(dropped ? 0 : 1);
  }
  return out;
}

/** Per segment, 1 when it stays and 0 when another covers it; the module answers in one call when it is in use. */
export function keptSegments(seg: readonly number[]): number[] {
  const out = wasm.call(1900, [Float64Array.from(seg)]);
  return out !== NO_WASM ? Array.from(out as ArrayLike<number>) : keptSegmentsTs(seg);
}
