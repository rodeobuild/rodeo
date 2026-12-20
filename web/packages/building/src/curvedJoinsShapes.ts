// The joins and side cuts of curved walls, and the doors and windows set in them, from plain numbers: a straight wall's end
// cut along a curved wall's face (straightJoin), a straight end set against a curved face (sideJoin), the mitre of two curved
// ends meeting end to end (mitrePass), a curved end cut along another curved wall's face (sidePass), each curved wall's doors
// kept in step (doorRefresh, one call per wall), and a door's pose where it is clicked (doorSpot). The editor's curvedJoins.ts and
// curvedDoors.ts read and write the drawing and call these with the walls' and openings' numbers; building.wasm's ops 3101 to
// 3106 (rust/src/curved_joins.rs, module 31) run them, and the TypeScript bodies below are what runs when the module is not in
// use or hands the work over. The arithmetic is the editor's, in the same order, so the two give the same values to the bit.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { curvedArcPoint, type CurvedArc, type CurvedCut } from "./curvedWallShapes.ts";
import { wasm } from "./wasm.ts";

const TAU = 2 * Math.PI;
const mod = (x: number): number => ((x % TAU) + TAU) % TAU;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
const unit = (a: Pt): Pt => {
  const l = Math.hypot(a.x, a.y);
  return { x: a.x / l, y: a.y / l };
};
const sideOf = (c: CurvedCut, q: Pt): number => c.d.x * (q.y - c.p.y) - c.d.y * (q.x - c.p.x);

/** A curved wall's centre line and thickness, as the joins read them: its arc, the centre line's length, the thickness and the side (+1 or -1). */
export interface JoinCurved {
  readonly arc: CurvedArc;
  readonly len: number;
  readonly thickness: number;
  readonly side: number;
}

/** A straight wall in the curved wall's own coordinates: its centre line from `a` to `b`, and its thickness. */
export interface StraightSeg {
  readonly a: Pt;
  readonly b: Pt;
  readonly thickness: number;
}

/** A join worked out: the cut across the curved end, and for a corner the straight end's new place (in the same coordinates). */
export interface JoinCut {
  readonly cut: CurvedCut;
  readonly move: { readonly end: "a" | "b"; readonly to: Pt } | null;
}

/** The straight wall's end on the side of a curved wall: where its square end face goes so it touches the curved face. */
export interface SideJoin {
  readonly end: "a" | "b";
  readonly to: Pt;
  readonly sagitta: number;
  readonly convex: boolean;
  readonly face: number;
}

/** A curved wall's end, in world coordinates, as the mitre and side passes read it. */
export interface MitreEnd {
  readonly at: Pt;
  readonly c: Pt;
  readonly ro: number;
  readonly ri: number;
  readonly mid: Pt;
  readonly out: Pt;
  readonly thickness: number;
}

/** A curved wall's end for the side pass: its wall (an index, so two ends of one wall match), whether it is the start, and its geometry. */
export interface SideEnd {
  readonly wall: number;
  readonly start: boolean;
  readonly at: Pt;
  readonly c: Pt;
  readonly ro: number;
  readonly ri: number;
  readonly mid: Pt;
  readonly thickness: number;
  /** the wall's frame (origin and turn, radians) */
  readonly frame: Frame;
  /** the arc in the wall's own coordinates: its centre, start angle and sweep, and the centre line's length */
  readonly local: { readonly c: Pt; readonly a0: number; readonly sweep: number };
}

/** A frame in the drawing: an origin and the turn of its x axis, radians. */
export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly t: number;
}

/** Each end's mitre pass answer: the partner's index (-1 for none) and the mitre: "null", "none" or the two cuts. */
export interface MitreAnswer {
  readonly partner: number;
  readonly mitre: { readonly a: CurvedCut; readonly b: CurvedCut } | "none" | null;
}

/** Each end's side answer: whether a curved end meets another curved wall's end, and the cut along the other wall's face (or none). */
export interface SideAnswer {
  readonly partner: boolean;
  readonly target: number;
  readonly cut: CurvedCut | null;
}

/** The angle of `p` about the curved wall's centre, measured from its start and run along its sweep (0 at the start). */
export function sweepAngleTs(curved: JoinCurved, p: Pt): number {
  return sweepOf(curved.arc, p);
}

/** sweepAngleTs for an arc alone (the side target reads a neighbour's arc in its own coordinates). */
function sweepOf(arc: CurvedArc, p: Pt): number {
  const k = Math.sign(arc.sweep);
  const a = Math.atan2(p.y - arc.c.y, p.x - arc.c.x) - arc.a0;
  return (((k * a) % TAU) + TAU) % TAU;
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

/** The join of a curved wall's end (start or end) to a straight wall; a corner moves the straight end nearer the curved end. */
export function straightJoinTs(curved: JoinCurved, end: "start" | "end", s: StraightSeg, corner: boolean): JoinCut {
  const along = end === "end" ? curved.len : 0;
  const e = curvedArcPoint(curved.arc, curved.len, curved.arc.r, along);
  const u = unit(sub(s.b, s.a));
  const n0 = { x: -u.y, y: u.x };
  // the near face is the one toward the curved wall: the side its middle lies on
  const mid = curvedArcPoint(curved.arc, curved.len, curved.arc.r, curved.len / 2);
  const sign = dot(sub(mid, s.a), n0) < 0 ? -1 : 1;
  const n = { x: n0.x * sign, y: n0.y * sign };
  // the face line: half the straight wall's thickness from its centre line, through the curved end's foot
  const h = s.thickness / 2;
  const off = dot(sub(e, s.a), n) - h;
  const p = { x: e.x - n.x * off, y: e.y - n.y * off };
  // the cut keeps the side of n: the line's direction turns n a quarter round to the left
  const d = { x: n.y, y: -n.x };
  const cut: CurvedCut = { p, d };
  if (!corner) return { cut, move: null };
  // the straight end nearer the curved end is the one that moves
  const nearA = Math.hypot(e.x - s.a.x, e.y - s.a.y) <= Math.hypot(e.x - s.b.x, e.y - s.b.y);
  // the cut meets each face of the curved wall at a corner, on the side of the curved end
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

/** The join of a straight wall's end to the side of a curved wall, within `reach` of its face (null when none). */
export function sideJoinTs(curved: JoinCurved, s: StraightSeg, end: "a" | "b", reach: number): SideJoin | null {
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
  const ang = sweepAngleTs(curved, foot);
  if (ang > sweep + 1e-9 && ang < TAU - 1e-9) return null;
  return { end, to, sagitta: (t * t) / (8 * rf), convex, face: rf };
}

/** The mitre of two curved walls meeting end to end, in world coordinates (see the editor's curvedJoins.ts). */
export function mitreTs(a: MitreEnd, b: MitreEnd): { a: CurvedCut; b: CurvedCut } | "none" | null {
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
  let cutA: CurvedCut = { p, d };
  if (sideOf(cutA, a.mid) < 0) cutA = { p, d: { x: -d.x, y: -d.y } };
  if (sideOf(cutA, b.mid) >= 0) return null;
  const cutB: CurvedCut = { p, d: { x: -cutA.d.x, y: -cutA.d.y } };
  return { a: cutA, b: cutB };
}

/** Each curved end's mitre partner (the first other wall's end within reach, as the editor's partnerOf finds it) and the mitre with it. */
export function mitrePassTs(ends: readonly MitreEnd[], walls: readonly number[], reach: number): MitreAnswer[] {
  return ends.map((a, i) => {
    const j = ends.findIndex((p, k) => {
      if (k === i || walls[k] === walls[i]) return false;
      const limit = Math.max(reach, Math.max(a.thickness, p.thickness) / 2);
      return Math.hypot(p.at.x - a.at.x, p.at.y - a.at.y) <= limit;
    });
    if (j < 0) return { partner: -1, mitre: null };
    return { partner: j, mitre: mitreTs(a, ends[j]) };
  });
}

/** The frame's point and direction maths the door pass shares: a point from the frame's local to the drawing, and back. */
export function toWorldF(f: Frame, q: Pt): Pt {
  return { x: f.x + q.x * Math.cos(f.t) - q.y * Math.sin(f.t), y: f.y + q.x * Math.sin(f.t) + q.y * Math.cos(f.t) };
}
export function toLocalF(f: Frame, p: Pt): Pt {
  const dx = p.x - f.x;
  const dy = p.y - f.y;
  return { x: dx * Math.cos(f.t) + dy * Math.sin(f.t), y: -dx * Math.sin(f.t) + dy * Math.cos(f.t) };
}

/** The tangent of the centre line at `s` mm along it (the way the wall runs from its start), a unit vector. */
export function tangentOf(arc: CurvedArc, len: number, s: number): Pt {
  const a = arc.a0 + (arc.sweep * s) / len;
  const k = Math.sign(arc.sweep);
  return { x: -k * Math.sin(a), y: k * Math.cos(a) };
}

/** How far `at` (local) lies along the centre line from the start, mm: the nearest point of the arc, the arc's ends included. */
export function alongOf(arc: CurvedArc, at: Pt): number {
  const a = Math.atan2(at.y - arc.c.y, at.x - arc.c.x);
  const k = Math.sign(arc.sweep);
  const t = mod(k * (a - arc.a0));
  const sweep = Math.abs(arc.sweep);
  if (t <= sweep) return t * arc.r;
  return t - sweep < TAU - t ? sweep * arc.r : 0;
}

/**
 * Each curved wall end's side target: the first other wall's start that this end lies on (between its faces or within reach
 * outside them, within its run), and the cut tangent to that face at the foot point, on the end's own side. The answer is the
 * index of that end in `ends` (or -1), and the cut in world coordinates, with whether the end has a partner (editor's partnerOf).
 */
export function sidePassTs(ends: readonly SideEnd[], reach: number): SideAnswer[] {
  return ends.map((e, i) => {
    const partner = ends.some((p) => {
      if (p.wall === e.wall) return false;
      const limit = Math.max(reach, Math.max(e.thickness, p.thickness) / 2);
      return Math.hypot(p.at.x - e.at.x, p.at.y - e.at.y) <= limit;
    });
    return { partner, ...sideTargetTs(ends, i, reach) };
  });
}

/** One end's side target (see sidePassTs). */
function sideTargetTs(all: readonly SideEnd[], i: number, reach: number): { target: number; cut: CurvedCut | null } {
  const e = all[i];
  for (let k = 0; k < all.length; k++) {
    const t = all[k];
    if (!t.start || t.wall === e.wall) continue;
    const qr = Math.hypot(e.at.x - t.c.x, e.at.y - t.c.y);
    if (qr === 0) continue;
    let rf: number;
    if (qr >= t.ro - 1 && qr <= t.ro + reach) rf = t.ro;
    else if (qr <= t.ri + 1 && qr >= t.ri - reach) rf = t.ri;
    else continue;
    if (rf <= 0) continue;
    const u = { x: (e.at.x - t.c.x) / qr, y: (e.at.y - t.c.y) / qr };
    const foot = { x: t.c.x + u.x * rf, y: t.c.y + u.y * rf };
    const ang = sweepOf({ c: t.local.c, r: 0, a0: t.local.a0, sweep: t.local.sweep }, toLocalF(t.frame, foot));
    const sweep = Math.abs(t.local.sweep);
    if (ang > sweep + 1e-9 && ang < TAU - 1e-9) continue;
    const d = { x: -u.y, y: u.x };
    let cut: CurvedCut = { p: foot, d };
    const side = sideOf(cut, e.mid);
    if (Math.abs(side) < 1e-6) continue;
    if (side < 0) cut = { p: foot, d: { x: -d.x, y: -d.y } };
    return { target: k, cut };
  }
  return { target: -1, cut: null };
}

/** The pose a door takes at `a` along the arc: its origin on the centre line and its turn (radians) to the tangent, a half round when flipped. */
export function poseAtTs(wall: Frame, arc: CurvedArc, len: number, a: number, flipped: boolean, mid: number): { origin: Pt; turn: number } {
  const s0 = a - (flipped ? -1 : 1) * mid;
  const local = curvedArcPoint(arc, len, arc.r, s0);
  const tl = tangentOf(arc, len, s0);
  return { origin: toWorldF(wall, local), turn: wall.t + Math.atan2(tl.y, tl.x) + (flipped ? Math.PI : 0) };
}

/** Whether a door turned `turn` (radians, in the drawing) faces the other way from the wall's tangent at `s` (flipped). */
export function flippedAtTs(wall: Frame, arc: CurvedArc, len: number, s: number, turn: number): boolean {
  const tl = tangentOf(arc, len, s);
  return Math.cos(turn - wall.t - Math.atan2(tl.y, tl.x)) < 0;
}

/** A door or window's opening as it stands in its wall, for the refresh: its width, height, sill and the middle along its own x. */
export interface DoorOpening {
  readonly width: number;
  readonly height: number;
  readonly sill: number;
  readonly mid: number;
}

/** One row of a curved wall's openings for the refresh: a door's slot (-1 for a plain opening), its state, and its row as stored. */
export interface DoorRow {
  readonly slot: number;
  /** the door is still in the drawing */
  readonly present: boolean;
  readonly at: number;
  readonly width: number;
  readonly height: number;
  readonly sill: number;
  /** the door's frame (its origin and turn, as frameOf reads it) and its turn in radians as the moved case reads it */
  readonly frame: Frame;
  readonly turn: number;
  readonly od: DoorOpening;
}

/** A door the last edit typed out of its row, to be put back on the arc. */
export interface DoorLost {
  readonly present: boolean;
  readonly slot: number;
  readonly frame: Frame;
  readonly od: DoorOpening;
}

/** One curved wall for the refresh: its frame, arc and length, whether it moved (and its old frame and arc), its rows and lost doors. */
export interface DoorWall {
  readonly frame: Frame;
  readonly arc: CurvedArc;
  readonly len: number;
  readonly moved: boolean;
  readonly old: { readonly frame: Frame; readonly arc: CurvedArc; readonly len: number };
  readonly rows: readonly DoorRow[];
  readonly lost: readonly DoorLost[];
}

/** The refresh's answer: the rows (each with its door's slot, -1 for plain), the door poses (slot, origin, turn) and how many lost doors went back. */
export interface DoorWallAnswer {
  readonly rows: readonly { readonly at: number; readonly width: number; readonly height: number; readonly sill: number; readonly slot: number }[];
  readonly moves: readonly { readonly slot: number; readonly origin: Pt; readonly turn: number }[];
  readonly restored: number;
}

/** One wall's door refresh (curvedDoors.ts keepWall's arithmetic), in TypeScript. */
export function doorRefreshTs(w: DoorWall): DoorWallAnswer {
  const rows: { at: number; width: number; height: number; sill: number; slot: number }[] = [];
  const moves: { slot: number; origin: Pt; turn: number }[] = [];
  for (const op of w.rows) {
    if (op.slot < 0) {
      rows.push({ at: op.at, width: op.width, height: op.height, sill: op.sill, slot: -1 });
      continue;
    }
    if (!op.present) continue;
    if (w.moved) {
      // the wall moved or was reshaped: the door stays at its row's place along the arc, on the side it faced
      const flipped = flippedAtTs(w.old.frame, w.old.arc, w.old.len, op.at, op.turn);
      rows.push({ at: op.at, width: op.width, height: op.height, sill: op.sill, slot: op.slot });
      const p = poseAtTs(w.frame, w.arc, w.len, op.at, flipped, op.od.mid);
      moves.push({ slot: op.slot, origin: p.origin, turn: p.turn });
      continue;
    }
    // the door as it stands: where its origin lies along the arc, and which side it faces
    const sd = alongOf(w.arc, toLocalF(w.frame, { x: op.frame.x, y: op.frame.y }));
    const flipped = flippedAtTs(w.frame, w.arc, w.len, sd, op.frame.t);
    const a = sd + (flipped ? -1 : 1) * op.od.mid;
    rows.push({ at: a, width: op.od.width, height: op.od.height, sill: op.od.sill, slot: op.slot });
    const p = poseAtTs(w.frame, w.arc, w.len, a, flipped, op.od.mid);
    moves.push({ slot: op.slot, origin: p.origin, turn: p.turn });
  }
  let restored = 0;
  // a door whose row was typed out goes back in its wall, where it stands
  for (const lost of w.lost) {
    if (!lost.present || rows.some((r) => r.slot === lost.slot)) continue;
    const sd = alongOf(w.arc, toLocalF(w.frame, { x: lost.frame.x, y: lost.frame.y }));
    const flipped = flippedAtTs(w.frame, w.arc, w.len, sd, lost.frame.t);
    const a = sd + (flipped ? -1 : 1) * lost.od.mid;
    rows.push({ at: a, width: lost.od.width, height: lost.od.height, sill: lost.od.sill, slot: lost.slot });
    moves.push({ slot: lost.slot, origin: poseAtTs(w.frame, w.arc, w.len, a, flipped, lost.od.mid).origin, turn: poseAtTs(w.frame, w.arc, w.len, a, flipped, lost.od.mid).turn });
    restored++;
  }
  return { rows, moves, restored };
}

/** The pose of a door clicked at `at`: its place along the arc, and where its origin and turn go (curvedDoors.ts spotOf). */
export function doorSpotTs(wall: Frame, arc: CurvedArc, len: number, at: Pt, mid: number): { s0: number; origin: Pt; turn: number } {
  const local = toLocalF(wall, at);
  const s0 = alongOf(arc, local);
  const tl = tangentOf(arc, len, s0);
  const q = curvedArcPoint(arc, len, arc.r, s0);
  const flipped = tl.x * (local.y - q.y) - tl.y * (local.x - q.x) < 0;
  const pose = poseAtTs(wall, arc, len, s0, flipped, mid);
  return { s0, origin: pose.origin, turn: pose.turn };
}

// ---- the module's answers: plain numbers, read by the functions below (rust/src/curved_joins.rs). Each routed function has a
// strict twin (...Wasm) that throws where the module would hand its work to the TypeScript, for the checks.

/** One module call: the operation's answer, or NO_WASM where the module hands the work over (strict: throws instead). */
type Call = (op: number, input: Float64Array) => unknown;
const viaModule: Call = (op, input) => wasm.call(op, [input]);
const strictModule: Call = (op, input) => wasm.strict(op, [input]);

const arcNums = (a: CurvedArc, len: number): number[] => [a.c.x, a.c.y, a.r, a.a0, a.sweep, len];
const frameNums = (f: Frame): number[] => [f.x, f.y, f.t];

function straightWith(call: Call, c: JoinCurved, end: "start" | "end", s: StraightSeg, corner: boolean): JoinCut {
  const out = call(3101, Float64Array.from([...arcNums(c.arc, c.len), c.thickness, c.side, end === "end" ? 1 : 0, s.a.x, s.a.y, s.b.x, s.b.y, s.thickness, corner ? 1 : 0]));
  if (out === NO_WASM) return straightJoinTs(c, end, s, corner);
  const o = out as ArrayLike<number>;
  return { cut: { p: { x: o[0], y: o[1] }, d: { x: o[2], y: o[3] } }, move: o[4] ? { end: o[5] ? "b" : "a", to: { x: o[6], y: o[7] } } : null };
}

function sideWith(call: Call, c: JoinCurved, s: StraightSeg, end: "a" | "b", reach: number): SideJoin | null {
  const out = call(3102, Float64Array.from([...arcNums(c.arc, c.len), c.thickness, c.side, end === "b" ? 1 : 0, s.a.x, s.a.y, s.b.x, s.b.y, s.thickness, reach]));
  if (out === NO_WASM) return sideJoinTs(c, s, end, reach);
  const o = out as ArrayLike<number>;
  return o[0] ? { end, to: { x: o[1], y: o[2] }, sagitta: o[3], convex: o[4] === 1, face: o[5] } : null;
}

function mitreWith(call: Call, ends: readonly MitreEnd[], walls: readonly number[], reach: number): MitreAnswer[] {
  const n = [ends.length];
  for (let i = 0; i < ends.length; i++) {
    const e = ends[i];
    n.push(walls[i], e.at.x, e.at.y, e.c.x, e.c.y, e.ro, e.ri, e.mid.x, e.mid.y, e.out.x, e.out.y, e.thickness);
  }
  n.push(reach);
  const out = call(3103, Float64Array.from(n));
  if (out === NO_WASM) return mitrePassTs(ends, walls, reach);
  const o = out as ArrayLike<number>;
  const res: MitreAnswer[] = [];
  for (let i = 0; i < ends.length; i++) {
    const q = i * 10;
    const partner = o[q];
    const code = o[q + 1];
    if (partner < 0 || code === 0) res.push({ partner, mitre: null });
    else if (code === 1) res.push({ partner, mitre: "none" });
    else res.push({ partner, mitre: { a: { p: { x: o[q + 2], y: o[q + 3] }, d: { x: o[q + 4], y: o[q + 5] } }, b: { p: { x: o[q + 6], y: o[q + 7] }, d: { x: o[q + 8], y: o[q + 9] } } } });
  }
  return res;
}

function sideWithPass(call: Call, ends: readonly SideEnd[], reach: number): SideAnswer[] {
  const n = [ends.length];
  for (const e of ends) {
    n.push(e.wall, e.start ? 1 : 0, e.at.x, e.at.y, e.c.x, e.c.y, e.ro, e.ri, e.mid.x, e.mid.y, e.thickness, e.frame.x, e.frame.y, e.frame.t, e.local.c.x, e.local.c.y, e.local.a0, e.local.sweep);
  }
  n.push(reach);
  const out = call(3104, Float64Array.from(n));
  if (out === NO_WASM) return sidePassTs(ends, reach);
  const o = out as ArrayLike<number>;
  const res: SideAnswer[] = [];
  for (let i = 0; i < ends.length; i++) {
    const q = i * 7;
    res.push({ partner: o[q] === 1, target: o[q + 1], cut: o[q + 2] ? { p: { x: o[q + 3], y: o[q + 4] }, d: { x: o[q + 5], y: o[q + 6] } } : null });
  }
  return res;
}

function doorRefreshWith(call: Call, w: DoorWall): DoorWallAnswer {
  const n: number[] = [...frameNums(w.frame), ...arcNums(w.arc, w.len), w.moved ? 1 : 0, ...frameNums(w.old.frame), ...arcNums(w.old.arc, w.old.len), w.rows.length];
  for (const r of w.rows) n.push(r.slot, r.present ? 1 : 0, r.at, r.width, r.height, r.sill, ...frameNums(r.frame), r.turn, r.od.width, r.od.height, r.od.sill, r.od.mid);
  n.push(w.lost.length);
  for (const l of w.lost) n.push(l.present ? 1 : 0, l.slot, ...frameNums(l.frame), l.od.width, l.od.height, l.od.sill, l.od.mid);
  const out = call(3105, Float64Array.from(n));
  if (out === NO_WASM) return doorRefreshTs(w);
  const o = out as ArrayLike<number>;
  const rows: { at: number; width: number; height: number; sill: number; slot: number }[] = [];
  const nr = o[1];
  for (let k = 0; k < nr; k++) {
    const q = 2 + 5 * k;
    rows.push({ at: o[q], width: o[q + 1], height: o[q + 2], sill: o[q + 3], slot: o[q + 4] });
  }
  const moves: { slot: number; origin: Pt; turn: number }[] = [];
  const m0 = 2 + 5 * nr;
  const nm = o[m0];
  for (let k = 0; k < nm; k++) {
    const q = m0 + 1 + 4 * k;
    moves.push({ slot: o[q], origin: { x: o[q + 1], y: o[q + 2] }, turn: o[q + 3] });
  }
  return { rows, moves, restored: o[0] };
}

function doorSpotWith(call: Call, wall: Frame, arc: CurvedArc, len: number, at: Pt, mid: number): { s0: number; origin: Pt; turn: number } {
  const out = call(3106, Float64Array.from([...frameNums(wall), ...arcNums(arc, len), at.x, at.y, mid]));
  if (out === NO_WASM) return doorSpotTs(wall, arc, len, at, mid);
  const o = out as ArrayLike<number>;
  return { s0: o[0], origin: { x: o[1], y: o[2] }, turn: o[3] };
}

/** A straight wall's end cut along a curved wall's face (straightJoinTs), from building.wasm's op 3101 when it is in use. */
export function straightJoin(c: JoinCurved, end: "start" | "end", s: StraightSeg, corner: boolean): JoinCut {
  return straightWith(viaModule, c, end, s, corner);
}
export function straightJoinWasm(c: JoinCurved, end: "start" | "end", s: StraightSeg, corner: boolean): JoinCut {
  return straightWith(strictModule, c, end, s, corner);
}

/** The side join of a straight wall's end (sideJoinTs), from op 3102. */
export function sideJoin(c: JoinCurved, s: StraightSeg, end: "a" | "b", reach: number): SideJoin | null {
  return sideWith(viaModule, c, s, end, reach);
}
export function sideJoinWasm(c: JoinCurved, s: StraightSeg, end: "a" | "b", reach: number): SideJoin | null {
  return sideWith(strictModule, c, s, end, reach);
}

/** The whole mitre pass in one call (mitrePassTs), op 3103. */
export function mitrePass(ends: readonly MitreEnd[], walls: readonly number[], reach: number): MitreAnswer[] {
  return mitreWith(viaModule, ends, walls, reach);
}
export function mitrePassWasm(ends: readonly MitreEnd[], walls: readonly number[], reach: number): MitreAnswer[] {
  return mitreWith(strictModule, ends, walls, reach);
}

/** The whole side pass in one call (sidePassTs), op 3104. */
export function sidePass(ends: readonly SideEnd[], reach: number): SideAnswer[] {
  return sideWithPass(viaModule, ends, reach);
}
export function sidePassWasm(ends: readonly SideEnd[], reach: number): SideAnswer[] {
  return sideWithPass(strictModule, ends, reach);
}

/** One wall's door refresh in one call (doorRefreshTs), op 3105. */
export function doorRefresh(w: DoorWall): DoorWallAnswer {
  return doorRefreshWith(viaModule, w);
}
export function doorRefreshWasm(w: DoorWall): DoorWallAnswer {
  return doorRefreshWith(strictModule, w);
}

/** The door's pose at a click (doorSpotTs), op 3106. */
export function doorSpot(wall: Frame, arc: CurvedArc, len: number, at: Pt, mid: number): { s0: number; origin: Pt; turn: number } {
  return doorSpotWith(viaModule, wall, arc, len, at, mid);
}
export function doorSpotWasm(wall: Frame, arc: CurvedArc, len: number, at: Pt, mid: number): { s0: number; origin: Pt; turn: number } {
  return doorSpotWith(strictModule, wall, arc, len, at, mid);
}
