// The double line's maths (the Double Line tools in src/app/tools/doubleline.ts keep their pointer handling and shapes): whether a
// path folds back on itself, and the ring between two nested outlines. foldsBack and ringOrder run in geom.wasm (module 37, ops
// 3701 and 3702, rust/src/double_line.rs) once the module is handed over, and in TypeScript (...Ts) until then; both give the same
// values to the bit. ringOf joins the hole in with joinHoles (joinHoles.ts, routed to module 72).

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { flatPts } from "./flatPoints.ts";
import { signedAreaTs, unitVector } from "./geom.ts";
import { joinHoles } from "./joinHoles.ts";
import { wasm } from "./wasm.ts";

/** a corner whose direction reverses to within this of straight back is refused */
const FOLD_COS_TOLERANCE = 1e-6;

/** True when a corner turns straight back along the segment before it (no mitre exists there). */
export function foldsBack(pts: readonly Pt[], closed: boolean): boolean {
  const out = wasm.call(3701, [flatPts(pts), closed ? 1 : 0]);
  if (out === NO_WASM) return foldsBackTs(pts, closed);
  return out as boolean;
}
export function foldsBackTs(pts: readonly Pt[], closed: boolean): boolean {
  const n = pts.length;
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    const a = unitVector(pts[(i - 1 + n) % n], pts[i]);
    const b = unitVector(pts[i], pts[(i + 1) % n]);
    if (a.x * b.x + a.y * b.y < -1 + FOLD_COS_TOLERANCE) return true;
  }
  return false;
}

/**
 * Which of two nested closed outlines is the outer one (the larger in area), and whether the hole
 * runs the other way round: it does when both run the same way.
 */
/** The two outlines' flat pairs, each in a kept array (grown when an outline has more points than it holds): slot 0 and 1. */
const ringPairs: [Float64Array, Float64Array] = [new Float64Array(0), new Float64Array(0)];
function pairsOf(pts: readonly Pt[], slot: 0 | 1): Float64Array {
  const n = 2 * pts.length;
  if (ringPairs[slot].length < n) ringPairs[slot] = new Float64Array(2 * n);
  const f = ringPairs[slot];
  for (let i = 0; i < pts.length; i++) {
    f[2 * i] = pts[i]!.x;
    f[2 * i + 1] = pts[i]!.y;
  }
  return f.subarray(0, n);
}

export function ringOrder(a: readonly Pt[], b: readonly Pt[]): { outerIsA: boolean; holeReversed: boolean } {
  const out = wasm.call(3702, [pairsOf(a, 0), pairsOf(b, 1)]);
  if (out === NO_WASM) return ringOrderTs(a, b);
  const r = out as number[];
  return { outerIsA: r[0] === 1, holeReversed: r[1] === 1 };
}
export function ringOrderTs(a: readonly Pt[], b: readonly Pt[]): { outerIsA: boolean; holeReversed: boolean } {
  const outerIsA = Math.abs(signedAreaTs(a)) >= Math.abs(signedAreaTs(b));
  const [outerArea, innerArea] = outerIsA ? [signedAreaTs(a), signedAreaTs(b)] : [signedAreaTs(b), signedAreaTs(a)];
  return { outerIsA, holeReversed: Math.sign(innerArea) === Math.sign(outerArea) };
}

/** The area between two nested closed outlines as one polygon: the outer one with the inner joined in as a hole. */
export function ringOf(a: readonly Pt[], b: readonly Pt[]): Pt[] {
  const { outerIsA, holeReversed } = ringOrder(a, b);
  const outer = outerIsA ? a : b;
  const inner = outerIsA ? b : a;
  // the hole runs the other way round, so it stays empty however the outline is filled
  const hole = holeReversed ? [...inner].reverse() : [...inner];
  return joinHoles(outer, [hole]);
}
