// Join Walls: the trim maths of a join, moved out of edit.ts (joinWallPair and teeWall). wallCrossing gives where two wall lines
// cross, the end of each that goes and the point the first is trimmed to (L, T, X and no-trim); wallTeeAt gives where a tee's
// first wall meets the second's face. The records, the plan and the messages stay in edit.ts. Both run in Rust (wall_join.rs,
// ops 1467 and 1468) with these TypeScript bodies as the fallback.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "./types.ts";
import { wasm } from "./wasm.ts";

export type JoinEnd = "start" | "end";

/** A straight wall's line: its ends, unit direction and length (wallPlan), and for a tee the band it lies between (lo, hi). */
export interface JoinLine {
  start: Pt;
  end: Pt;
  u: Pt;
  length: number;
  lo?: number;
  hi?: number;
}

export interface WallCrossing {
  /** sin of the angle from a's direction to b's */
  sin: number;
  /** where the lines cross, as far along a and along b from their starts */
  ta: number;
  tb: number;
  /** the end of each that goes */
  ea: JoinEnd;
  eb: JoinEnd;
  /** the point a is trimmed to */
  at: Pt;
}

export interface WallTee {
  /** the first wall's other end, across the second's face direction, and the face it meets */
  rest: number;
  face: number;
  /** a's direction against the second's face normal */
  dot: number;
  /** how far along a its meeting point lies, and that point */
  t: number;
  at: Pt;
  /** how far along b the meeting point lies */
  along: number;
}

const goingEnd = (l: JoinLine, t: number, pick: Pt | undefined): JoinEnd => {
  if (t <= 0 || t >= l.length || !pick) return t <= l.length / 2 ? "start" : "end";
  return (pick.x - l.start.x) * l.u.x + (pick.y - l.start.y) * l.u.y < t ? "end" : "start";
};

/** wallCrossing's TypeScript body (the fallback when the module is not in use). */
export function wallCrossingTs(la: JoinLine, lb: JoinLine, pickA?: Pt, pickB?: Pt): WallCrossing {
  const sin = la.u.x * lb.u.y - la.u.y * lb.u.x;
  const ta = ((lb.start.x - la.start.x) * lb.u.y - (lb.start.y - la.start.y) * lb.u.x) / sin;
  const tb = ((lb.start.x - la.start.x) * la.u.y - (lb.start.y - la.start.y) * la.u.x) / sin;
  const ea = goingEnd(la, ta, pickA);
  const eb = goingEnd(lb, tb, pickB);
  return { sin, ta, tb, ea, eb, at: { x: la.start.x + la.u.x * ta, y: la.start.y + la.u.y * ta } };
}

/** The crossing of two wall lines and the ends that go (op 1467). Picks are the points clicked, when there are any. */
export function wallCrossing(la: JoinLine, lb: JoinLine, pickA?: Pt, pickB?: Pt): WallCrossing {
  // one call per join: the lines and picks cross as numbers, the answer comes back as numbers
  const input = Float64Array.from([
    la.start.x, la.start.y, la.end.x, la.end.y, la.u.x, la.u.y, la.length,
    lb.start.x, lb.start.y, lb.end.x, lb.end.y, lb.u.x, lb.u.y, lb.length,
    pickA ? 1 : 0, pickA?.x ?? 0, pickA?.y ?? 0, pickB ? 1 : 0, pickB?.x ?? 0, pickB?.y ?? 0,
  ]);
  const out = wasm.call(1467, [input]);
  if (out === NO_WASM) return wallCrossingTs(la, lb, pickA, pickB);
  const f = out as Float64Array;
  return { sin: f[0], ta: f[1], tb: f[2], ea: f[3] ? "end" : "start", eb: f[4] ? "end" : "start", at: { x: f[5], y: f[6] } };
}

/** teeAt's TypeScript body (the fallback when the module is not in use). */
export function wallTeeAtTs(la: JoinLine, lb: JoinLine, ea: JoinEnd): WallTee {
  const nf = { x: -lb.u.y, y: lb.u.x };
  const across = (q: Pt): number => (q.x - lb.start.x) * nf.x + (q.y - lb.start.y) * nf.y;
  const rest = across(ea === "start" ? la.end : la.start);
  const face = rest > (lb.hi as number) ? (lb.hi as number) : (lb.lo as number);
  const dot = la.u.x * nf.x + la.u.y * nf.y;
  const t = (face - across(la.start)) / dot;
  const at = { x: la.start.x + la.u.x * t, y: la.start.y + la.u.y * t };
  const along = (at.x - lb.start.x) * lb.u.x + (at.y - lb.start.y) * lb.u.y;
  return { rest, face, dot, t, at, along };
}

/** A tee's meeting point and the numbers round it (op 1468). The band lo and hi are read from b. */
export function wallTeeAt(la: JoinLine, lb: JoinLine, ea: JoinEnd): WallTee {
  const input = Float64Array.from([
    la.start.x, la.start.y, la.end.x, la.end.y, la.u.x, la.u.y, la.length,
    lb.start.x, lb.start.y, lb.end.x, lb.end.y, lb.u.x, lb.u.y, lb.length, lb.lo as number, lb.hi as number,
    ea === "end" ? 1 : 0,
  ]);
  const out = wasm.call(1468, [input]);
  if (out === NO_WASM) return wallTeeAtTs(la, lb, ea);
  const f = out as Float64Array;
  return { rest: f[0], face: f[1], dot: f[2], t: f[3], at: { x: f[4], y: f[5] }, along: f[6] };
}
