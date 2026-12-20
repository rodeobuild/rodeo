// FROZEN REFERENCE, for curvedJoinsRoute.check.ts only: main's curvedJoins.ts at 201019c39 (before the curved joins were routed
// through building.wasm's op 3101 to 3104), copied as it was. Not imported by the app. Its joinReach() is the reach argument, and
// its CurvedEnd is the one the main file builds (sideTarget and mitre take the ends as curvedJoins.ts makes them).

import type { Pt } from "@rodeo.build/vwx";
import type { Frame } from "@rodeo.build/building/curvedJoinsShapes";
import { toLocal } from "./curvedDoors.ts";
import { pointAt, type Cut, type Ready } from "./kinds/curvedWall.ts";

export type CurvedEnd = { readonly id: string; readonly end: "start" | "end"; readonly f: Frame; readonly ready: Ready; readonly at: Pt; readonly c: Pt; readonly ro: number; readonly ri: number; readonly mid: Pt; readonly out: Pt };

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
const unit = (a: Pt): Pt => {
  const l = Math.hypot(a.x, a.y);
  return { x: a.x / l, y: a.y / l };
};

/** The straight wall in the curved wall's own coordinates: its centre line from `a` to `b`, and its thickness. */
export interface StraightLocal {
  readonly a: Pt;
  readonly b: Pt;
  readonly thickness: number;
}

/** A join worked out: the cut across the curved end, and for a corner the straight end's new place (in the same coordinates). */
export interface JoinCut {
  readonly cut: Cut;
  /** the straight wall's end to move to `to` (its square end face through the outer corner), or null for a tee */
  readonly move: { readonly end: "a" | "b"; readonly to: Pt } | null;
}

/**
 * The join of a curved wall's `end` ("start" or "end") to a straight wall: the cut along the straight wall's near face,
 * on the side the curved wall comes from. For a corner (`corner`), the straight end nearer the curved end is moved so
 * its square end face passes the outermost corner of the cut.
 */
export function straightJoin(curved: Ready, end: "start" | "end", s: StraightLocal, corner: boolean): JoinCut {
  const along = end === "end" ? curved.len : 0;
  const e = pointAt(curved, curved.arc.r, along);
  const u = unit(sub(s.b, s.a));
  const n0 = { x: -u.y, y: u.x };
  // the near face is the one toward the curved wall: the side its middle lies on
  const mid = pointAt(curved, curved.arc.r, curved.len / 2);
  const sign = dot(sub(mid, s.a), n0) < 0 ? -1 : 1;
  const n = { x: n0.x * sign, y: n0.y * sign };
  // the face line: half the straight wall's thickness from its centre line, through the curved end's foot
  const h = s.thickness / 2;
  const off = dot(sub(e, s.a), n) - h;
  const p = { x: e.x - n.x * off, y: e.y - n.y * off };
  // the cut keeps the side of n: the line's direction turns n a quarter round to the left
  const d = { x: n.y, y: -n.x };
  const cut: Cut = { p, d };
  if (!corner) return { cut, move: null };
  // the straight end nearer the curved end is the one that moves
  const nearA = Math.hypot(e.x - s.a.x, e.y - s.a.y) <= Math.hypot(e.x - s.b.x, e.y - s.b.y);
  // the cut meets each face of the curved wall at a corner, on the side of the curved end. The straight end's square
  // face passes the one that sticks out furthest past the straight wall's end (away from its body): through the outer
  // face's corner the square under the cut is left open (a notch, curvedCut-style grid test), so the inner face's does
  const faceCorner = (r: number): Pt => {
    const q = sub(p, curved.arc.c);
    const bq = dot(d, q);
    const cq = dot(q, q) - r * r;
    const root = Math.sqrt(Math.max(0, bq * bq - cq));
    const cands = [-bq + root, -bq - root].map((l) => ({ x: p.x + d.x * l, y: p.y + d.y * l }));
    return cands.reduce((best, c) => (Math.hypot(c.x - e.x, c.y - e.y) < Math.hypot(best.x - e.x, best.y - e.y) ? c : best));
  };
  const faces = [curved.arc.r + curved.side * (curved.thickness / 2), curved.arc.r - curved.side * (curved.thickness / 2)];
  const outward = nearA ? -1 : 1;
  const outer = faces.map(faceCorner).reduce((best, c) => (outward * dot(sub(c, s.a), u) > outward * dot(sub(best, s.a), u) ? c : best));
  const along_ = dot(sub(outer, s.a), u);
  const foot = { x: s.a.x + u.x * along_, y: s.a.y + u.y * along_ };
  return { cut, move: { end: nearA ? "a" : "b", to: foot } };
}

/** The straight wall's end on the side of a curved wall (B4): where its square end face goes so it touches the curved face. */
export interface SideJoin {
  /** which end of the straight wall moves: "a" or "b" */
  readonly end: "a" | "b";
  /** where that end goes, in the curved wall's coordinates */
  readonly to: Pt;
  /** the gap or overlap left between the flat end and the curved face: its sagitta, mm */
  readonly sagitta: number;
  /** true when the straight wall is outside the arc (the face is convex toward it) */
  readonly convex: boolean;
  /** the radius of the face touched, mm */
  readonly face: number;
}

/** The angle of `p` about the curved wall's centre, measured from its start and run along its sweep (0 at the start). */
export function sweepAngle(curved: Ready, p: Pt): number {
  const k = Math.sign(curved.arc.sweep);
  const a = Math.atan2(p.y - curved.arc.c.y, p.x - curved.arc.c.x) - curved.arc.a0;
  return (((k * a) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
}

/**
 * The join of a straight wall's end to the side of a curved wall, when the end lies within reach of the curved face on
 * the side it stands on, and the face is within the arc's run. Convex (the straight wall outside the arc): the end face
 * is tangent to the outer face, touching at its middle. Concave (inside): the end face's two corners are on the inner
 * face. The curved wall is not cut. Null when the end is not on a side of the arc within reach.
 */
export function sideJoin(curved: Ready, s: StraightLocal, end: "a" | "b", reach: number): SideJoin | null {
  const q0 = end === "a" ? s.a : s.b;
  const f = end === "a" ? s.b : s.a;
  const len = Math.hypot(q0.x - f.x, q0.y - f.y);
  if (len < 1) return null;
  const u = unit(sub(q0, f));
  const c = curved.arc.c;
  const faces = [curved.arc.r + curved.side * (curved.thickness / 2), curved.arc.r - curved.side * (curved.thickness / 2)];
  const ro = Math.max(...faces);
  const ri = Math.min(...faces);
  const qr = Math.hypot(q0.x - c.x, q0.y - c.y);
  const R = reach;
  // between the faces: on the nearer face (at any zoom); outside or inside the arc: within reach of its face
  let convex: boolean;
  let rf: number;
  if (qr >= ri && qr <= ro) {
    convex = qr >= (ro + ri) / 2;
    rf = convex ? ro : ri;
  } else if (qr > ro && qr <= ro + R) {
    convex = true;
    rf = ro;
  } else if (qr < ri && qr >= ri - R) {
    convex = false;
    rf = ri;
  } else {
    return null;
  }
  const t = s.thickness;
  if (rf <= t / 2) return null;
  // the end face's line is at distance d from the centre: tangent to the outer face, or through the inner face's corners
  const d = convex ? rf : Math.sqrt(rf * rf - (t / 2) * (t / 2));
  const k = dot(sub(c, f), u);
  const lam0 = dot(sub(q0, f), u);
  const lam = [k - d, k + d].reduce((best, l) => (Math.abs(l - lam0) < Math.abs(best - lam0) ? l : best));
  const to = { x: f.x + u.x * lam, y: f.y + u.y * lam };
  // the foot of the centre on the end face: where the face meets the arc at its middle
  const foot = { x: c.x - u.x * (k - lam), y: c.y - u.y * (k - lam) };
  const sweep = Math.abs(curved.arc.sweep);
  const ang = sweepAngle(curved, foot);
  if (ang > sweep + 1e-9 && ang < 2 * Math.PI - 1e-9) return null;
  return { end, to, sagitta: (t * t) / (8 * rf), convex, face: rf };
}

/** Where two circles cross (none when they don't meet). */
export function circlesMeet(c1: Pt, r1: number, c2: Pt, r2: number): Pt[] {
  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-9 || d > r1 + r2 || d < Math.abs(r1 - r2)) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const mx = c1.x + (a * dx) / d;
  const my = c1.y + (a * dy) / d;
  return [
    { x: mx - (h * dy) / d, y: my + (h * dx) / d },
    { x: mx + (h * dy) / d, y: my - (h * dx) / d },
  ];
}

/**
 * The mitre of two curved walls meeting end to end, in world coordinates: the line through the crossing of their outer
 * faces and the crossing of their inner faces, nearest the meeting point; each wall keeps the side its body is on. Where
 * the faces don't cross, the bisector of the two ends' directions through the meeting point. Null when the bodies would
 * share a side (they overlap, nothing to join); "none" when the walls continue on one tangent (no cut needed).
 */
export function mitre(a: CurvedEnd, b: CurvedEnd): { a: Cut; b: Cut } | "none" | null {
  const m = { x: (a.at.x + b.at.x) / 2, y: (a.at.y + b.at.y) / 2 };
  const sum = { x: a.out.x + b.out.x, y: a.out.y + b.out.y };
  const sumLen = Math.hypot(sum.x, sum.y);
  // the ends' directions cancel to within a few millionths (the arcs are fitted to rounded points): one tangent
  if (sumLen < 1e-4 && Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) <= 1) return "none";
  const nearM = (ps: Pt[]): Pt | null => (ps.length ? ps.reduce((best, p) => (Math.hypot(p.x - m.x, p.y - m.y) < Math.hypot(best.x - m.x, best.y - m.y) ? p : best)) : null);
  const pOut = nearM(circlesMeet(a.c, a.ro, b.c, b.ro));
  const pIn = nearM(circlesMeet(a.c, a.ri, b.c, b.ri));
  let p = m;
  let d: Pt;
  if (pOut && pIn && Math.hypot(pOut.x - pIn.x, pOut.y - pIn.y) > 1e-6) {
    p = pOut;
    d = unit(sub(pOut, pIn));
  } else {
    if (sumLen < 1e-9) return null;
    d = { x: sum.x / sumLen, y: sum.y / sumLen };
  }
  // a's body on the kept side of the cut, b's on the other side: the two walls then meet and do not overlap
  let cutA: Cut = { p, d };
  if (sideOf(cutA, a.mid) < 0) cutA = { p, d: { x: -d.x, y: -d.y } };
  if (sideOf(cutA, b.mid) >= 0) return null;
  const cutB: Cut = { p, d: { x: -cutA.d.x, y: -cutA.d.y } };
  return { a: cutA, b: cutB };
}

/** The kept side of a cut, as curvedWall.ts takes it: left of d. */
export function sideOf(c: Cut, q: Pt): number {
  return c.d.x * (q.y - c.p.y) - c.d.y * (q.x - c.p.x);
}

export function sideTarget(all: readonly CurvedEnd[], e: CurvedEnd, reach: number): { id: string; cut: Cut } | null {
  const R = reach;
  for (const t of all) {
    if (t.end !== "start" || t.id === e.id) continue;
    const qr = Math.hypot(e.at.x - t.c.x, e.at.y - t.c.y);
    if (qr === 0) continue;
    // at the outer face or within reach outside it (convex), or at the inner face or within reach in its hole (concave):
    // an end between the faces is not cut, its edges running out inside the cut's span leave a notch of about 10 mm
    let rf: number;
    if (qr >= t.ro - 1 && qr <= t.ro + R) rf = t.ro;
    else if (qr <= t.ri + 1 && qr >= t.ri - R) rf = t.ri;
    else continue;
    if (rf <= 0) continue;
    const u = { x: (e.at.x - t.c.x) / qr, y: (e.at.y - t.c.y) / qr };
    const foot = { x: t.c.x + u.x * rf, y: t.c.y + u.y * rf };
    const ang = sweepAngle(t.ready, toLocal(t.f, foot));
    const sweep = Math.abs(t.ready.arc.sweep);
    if (ang > sweep + 1e-9 && ang < 2 * Math.PI - 1e-9) continue;
    const d = { x: -u.y, y: u.x };
    let cut: Cut = { p: foot, d };
    const side = sideOf(cut, e.mid);
    if (Math.abs(side) < 1e-6) continue;
    if (side < 0) cut = { p: foot, d: { x: -d.x, y: -d.y } };
    return { id: t.id, cut };
  }
  return null;
}
