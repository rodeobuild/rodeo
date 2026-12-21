// The cuts that mitre a wall corner (the wall join, edit.ts): where wall a comes in at its end and wall b goes out from
// its end, each wall's end cut on the line through where their faces cross, in that wall's terms. One call (op 846,
// vwx/rust/src/edit_geom.rs, mitre_cuts); mitreCutsTs when the module is not in use.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface MitrePt {
  readonly x: number;
  readonly y: number;
}
/** a wall's control line: its start and end */
export interface MitreLine {
  readonly start: MitrePt;
  readonly end: MitrePt;
}
export type MitreEnd = "start" | "end";
/** a wall's end cut: its points lie along the line from the end by k times how far they lie across it, and m */
export interface MitreCut {
  readonly k: number;
  readonly m: number;
}
/** a wall's two faces, the lower and the upper across its line (wallLayout's lo and hi) */
export interface MitreSide {
  readonly lo: number;
  readonly hi: number;
}

/** the sharpest corner walls are mitred at: past it the cut would run far beyond the corner */
export const MAX_MITRE_TURN = (150 * Math.PI) / 180;

/** The unit vector from a to b (edit.ts's unitVec). */
function unitOf(a: MitrePt, b: MitrePt): MitrePt {
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
}

/**
 * The cuts that mitre a corner where wall `a` (its line `la`) comes in at its end `ea` and wall `b`
 * goes out from its end `eb`: both along the line through where their left faces cross and where
 * their right faces cross (the bisector of the turn, when the lines lie alike in both), in each
 * wall's terms. Square, as joinWalls leaves it, for a straight run, a turn past MAX_MITRE_TURN, or
 * a cut reaching past a wall's middle.
 */
export function mitreCuts(a: MitreSide, la: MitreLine, ea: MitreEnd, b: MitreSide, lb: MitreLine, eb: MitreEnd): [MitreCut, MitreCut] {
  // the fast lane (op 846): the 14 arguments as numbers, the answer's four numbers (k and m of each cut)
  IN[0] = a.lo;
  IN[1] = a.hi;
  IN[2] = la.start.x;
  IN[3] = la.start.y;
  IN[4] = la.end.x;
  IN[5] = la.end.y;
  IN[6] = ea === "end" ? 1 : 0;
  IN[7] = b.lo;
  IN[8] = b.hi;
  IN[9] = lb.start.x;
  IN[10] = lb.start.y;
  IN[11] = lb.end.x;
  IN[12] = lb.end.y;
  IN[13] = eb === "end" ? 1 : 0;
  const out = wasm.fast(846, IN);
  if (out === NO_WASM) return mitreCutsTs(a, la, ea, b, lb, eb);
  return [
    { k: out[0]!, m: out[1]! },
    { k: out[2]!, m: out[3]! },
  ];
}

/** mitreCuts' fast-lane input, kept between calls (14 numbers). */
const IN = new Float64Array(14);

/** mitreCuts' TypeScript body (the fallback when the module is not in use). */
export function mitreCutsTs(a: MitreSide, la: MitreLine, ea: MitreEnd, b: MitreSide, lb: MitreLine, eb: MitreEnd): [MitreCut, MitreCut] {
  const square: [MitreCut, MitreCut] = [{ k: 0, m: 0 }, { k: 0, m: 0 }];
  const ua = unitOf(la.start, la.end);
  const ub = unitOf(lb.start, lb.end);
  const ta = ea === "end" ? ua : { x: -ua.x, y: -ua.y };
  const tb = eb === "start" ? ub : { x: -ub.x, y: -ub.y };
  const turn = Math.atan2(ta.x * tb.y - ta.y * tb.x, ta.x * tb.x + ta.y * tb.y);
  if (Math.abs(turn) > MAX_MITRE_TURN || Math.abs(Math.sin(turn)) < 1e-9) return square;
  // a face: the line so far across a wall's line (left of it positive)
  const face = (l: MitreLine, u: MitrePt, c: number) => ({ p: { x: l.start.x - u.y * c, y: l.start.y + u.x * c }, d: u });
  const meet = (f: ReturnType<typeof face>, g: ReturnType<typeof face>): MitrePt => {
    const t = ((g.p.x - f.p.x) * g.d.y - (g.p.y - f.p.y) * g.d.x) / (f.d.x * g.d.y - f.d.y * g.d.x);
    return { x: f.p.x + f.d.x * t, y: f.p.y + f.d.y * t };
  };
  // left of the way through the corner: across a wall walked along its line, against it when walked back
  const [aLeft, aRight] = ea === "end" ? [a.hi, a.lo] : [a.lo, a.hi];
  const [bLeft, bRight] = eb === "start" ? [b.hi, b.lo] : [b.lo, b.hi];
  const P = meet(face(la, ua, aLeft), face(lb, ub, bLeft));
  const Q = meet(face(la, ua, aRight), face(lb, ub, bRight));
  const cutOf = (l: MitreLine, u: MitrePt, e: MitreEnd): MitreCut | null => {
    const along = (q: MitrePt): number => (q.x - l.start.x) * u.x + (q.y - l.start.y) * u.y;
    const across = (q: MitrePt): number => (q.y - l.start.y) * u.x - (q.x - l.start.x) * u.y;
    const length = Math.hypot(l.start.x - l.end.x, l.start.y - l.end.y);
    const dc = across(Q) - across(P);
    if (!(Math.abs(dc) > 1e-9)) return null;
    const k = (along(Q) - along(P)) / dc;
    const m = along(P) - (e === "start" ? 0 : length) - k * across(P);
    // the cut stays within its half of the wall
    return [across(P), across(Q)].every((c) => Math.abs(k * c + m) < length / 2) ? { k, m } : null;
  };
  const ca = cutOf(la, ua, ea);
  const cb = cutOf(lb, ub, eb);
  return ca && cb ? [ca, cb] : square;
}
