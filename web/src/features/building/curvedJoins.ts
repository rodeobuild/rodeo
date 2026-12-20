// Joins between a curved wall's end and a straight wall (B1): the curved end is cut along the straight wall's near face
// (curvedWall.ts StartCut/EndCut), and at a corner (the curved end within reach of the straight wall's end) the straight
// end is moved so its square end face passes the outer corner of the cut. The cuts are kept after each edit by
// keepCurvedJoins, in the same undo step as the edit that caused them (index.ts).

import type { EditSession, ObjectInfo, Pt } from "@rodeo.build/vwx";
import { buildingOf, buildingsIn, editBuilding } from "./engine.ts";
import { valuesOf } from "./kind.ts";
import { curvedWall, formatCut, pointAt, readyOf, tangentAt, type Cut, type Ready } from "./kinds/curvedWall.ts";
import { frameOf, toLocal, toWorld } from "./curvedDoors.ts";
import {
  mitrePass,
  sideJoin as sideJoinPkg,
  sidePass,
  straightJoin as straightJoinPkg,
  type JoinCut as PkgJoinCut,
  type SideJoin as PkgSideJoin,
  type StraightSeg,
} from "@rodeo.build/building/curvedJoinsShapes";

/** The reach used until a view says otherwise: the Wall tool's 6 px at the usual 0.15 px per mm, 40 mm. */
export const JOIN_REACH = 6 / 0.15;
let reachMm = JOIN_REACH;

/**
 * Tells the joins the 2D view's millimetres per pixel (the app calls this when the zoom changes), so an end just outside a
 * wall joins within the Wall tool's 6 px at that zoom: 20 to 300 mm. Ends between a wall's faces join at any zoom.
 */
export function setJoinViewScale(mmPerPx: number): void {
  if (!Number.isFinite(mmPerPx) || mmPerPx <= 0) return;
  reachMm = Math.min(300, Math.max(20, 6 * mmPerPx));
}

/** How near (mm) an end must lie to a wall, outside its faces, to join it. */
export function joinReach(): number {
  return reachMm;
}

/** The straight wall in the curved wall's own coordinates: its centre line from `a` to `b`, and its thickness. */
export type StraightLocal = StraightSeg;

/** A join worked out: the cut across the curved end, and for a corner the straight end's new place (in the same coordinates). */
export type JoinCut = PkgJoinCut;

/**
 * The join of a curved wall's `end` ("start" or "end") to a straight wall: the cut along the straight wall's near face,
 * on the side the curved wall comes from. For a corner (`corner`), the straight end nearer the curved end is moved so
 * its square end face passes the outermost corner of the cut. The maths is curvedJoinsShapes' straightJoin (building.wasm's op 3101).
 */
export function straightJoin(curved: Ready, end: "start" | "end", s: StraightLocal, corner: boolean): JoinCut {
  return straightJoinPkg(curved, end, s, corner);
}

/** Each curved wall's ends, joined to the straight walls they are within reach of, kept in step after each edit. */
let writing = false;

/**
 * The corner joins made (per drawing): the straight end each curved end is joined to, by key "straight:end:curved".
 * A straight end at a corner is not also taken for the side of the curved wall (keepSideJoins skips it).
 */
const cornerKeys = new WeakMap<EditSession, Map<string, string>>();

export function keepCurvedJoins(s: EditSession): string[] {
  if (writing) return [];
  writing = true;
  const notes: string[] = [];
  try {
    for (const { id, kind } of buildingsIn(s)) {
      if (kind.name !== curvedWall.name) continue;
      const o: ObjectInfo | null = s.doc.object(id);
      const found = buildingOf(s, id);
      if (!o || !found) continue;
      const v = valuesOf(curvedWall, found.values);
      const ready = readyOf(v);
      if (typeof ready === "string") continue;
      const f = frameOf(o);
      for (const end of ["start", "end"] as const) {
        const key = end === "start" ? "StartCut" : "EndCut";
        const current = v.text(key);
        const world = toWorld(f, pointAt(ready, ready.arc.r, end === "end" ? ready.len : 0));
        const join = s.wallJoinAt(o.layerId, world, joinReach());
        if (!join) {
          // a curved wall's end within reach of another curved end is a mitre (keepCurvedMitres), not cleared here
          if (partnerOf(curvedEnds(s), { id, at: world }, ready.thickness)) continue;
          // an end on another curved wall's side is kept by keepCurvedSides
          if (sideKeys.get(s)?.has(`${id}:${end}`)) continue;
          // not within reach of a straight wall any more: the end is radial again
          if (current !== "") editBuilding(s, id, { [key]: "" });
          cornerKeys.get(s)?.delete(`${id}:${end}`);
          continue;
        }
        const w = s.doc.wall(join.id);
        if (!w) continue;
        const local: StraightLocal = { a: toLocal(f, w.start), b: toLocal(f, w.end), thickness: w.thickness };
        const join2 = straightJoin(ready, end, local, join.kind === "corner");
        const text = formatCut(join2.cut);
        if (text === current) continue;
        // a door or window too near the new end refuses it: the join waits until the door is moved, and nothing moves
        const next = { ...found.values, [key]: text };
        const refused = readyOf(valuesOf(curvedWall, next));
        if (typeof refused === "string") {
          notes.push(refused);
          continue;
        }
        // a corner moves the straight wall's end the first time it is joined; later edits leave that end alone
        if (join2.move && current === "") {
          const to = toWorld(f, join2.move.to);
          const [start, stop] = join2.move.end === "a" ? [to, w.end] : [w.start, to];
          try {
            s.setWallLine(join.id, start, stop);
          } catch (e) {
            notes.push(`A joined wall's end could not move to its corner: ${(e as Error).message}`);
            continue;
          }
        }
        editBuilding(s, id, { [key]: text });
        if (join2.move) {
          if (!cornerKeys.has(s)) cornerKeys.set(s, new Map());
          cornerKeys.get(s)!.set(`${id}:${end}`, `${join.id}:${join2.move.end}:${id}`);
        }
      }
    }
  } finally {
    writing = false;
  }
  return notes;
}

/** The straight wall's end on the side of a curved wall (B4): where its square end face goes so it touches the curved face. */
export type SideJoin = PkgSideJoin;

/**
 * The join of a straight wall's end to the side of a curved wall, when the end lies within reach of the curved face on
 * the side it stands on, and the face is within the arc's run. The maths is curvedJoinsShapes' sideJoin (building.wasm's op 3102).
 * Convex (the straight wall outside the arc): the end face is tangent to the outer face. Concave (inside): the end face's two
 * corners are on the inner face. The curved wall is not cut. Null when the end is not on a side of the arc within reach.
 */
export function sideJoin(curved: Ready, s: StraightLocal, end: "a" | "b"): SideJoin | null {
  return sideJoinPkg(curved, s, end, joinReach());
}


/** Each straight wall's ends as the last pass left them, per drawing. */
const straightEnds = new WeakMap<EditSession, Map<string, [Pt, Pt]>>();

const samePt = (p: Pt, q: Pt): boolean => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;

function straightWalls(s: EditSession): { id: string; start: Pt; end: Pt; thickness: number }[] {
  const out: { id: string; start: Pt; end: Pt; thickness: number }[] = [];
  for (const l of s.doc.layers()) {
    for (const o of s.doc.objects(l.id)) {
      if (o.parentId !== null) continue;
      const w = s.doc.wall(o.id);
      if (w) out.push({ id: o.id, ...w });
    }
  }
  return out;
}

/** Records the straight walls' ends as they stand, joining nothing: the drawing as it opens. */
export function baselineSideJoins(s: EditSession): void {
  straightEnds.set(s, new Map(straightWalls(s).map((w) => [w.id, [w.start, w.end] as [Pt, Pt]])));
  knownCurved.set(s, new Set(buildingsIn(s).filter((b) => b.kind.name === curvedWall.name).map((b) => b.id)));
  recordCurved(s);
}

/** The curved walls the last pass saw, per drawing: one that is new was just drawn, and the straight ends resting where it runs join it. */
const knownCurved = new WeakMap<EditSession, Set<string>>();

/**
 * Straight wall ends on the side of a curved wall (B4). An end joins when the straight wall's own end was just drawn or
 * moved, or when the curved wall itself was just drawn past an end already there (walls drawn in either order join),
 * and it lies between the curved faces or within reach outside them. It is never joined because a curved wall that
 * was already there moved over a resting end, so the two cannot chase each other, and the join moves the end only once.
 */
export function keepSideJoins(s: EditSession): string[] {
  const last = straightEnds.get(s);
  const known = knownCurved.get(s);
  const notes: string[] = [];
  const curved: { id: string; f: ReturnType<typeof frameOf>; ready: Ready; ends: Pt[] }[] = [];
  for (const { id, kind } of buildingsIn(s)) {
    if (kind.name !== curvedWall.name) continue;
    const o = s.doc.object(id);
    const found = buildingOf(s, id);
    if (!o || !found) continue;
    const ready = readyOf(valuesOf(curvedWall, found.values));
    if (typeof ready === "string") continue;
    const f = frameOf(o);
    curved.push({ id, f, ready, ends: [pointAt(ready, ready.arc.r, 0), pointAt(ready, ready.arc.r, ready.len)].map((p) => toWorld(f, p)) });
  }
  for (const w0 of straightWalls(s)) {
    const prev = last?.get(w0.id);
    // no baseline yet (no drawing opened through the app): record only
    if (!last) continue;
    const changed = { a: !prev || !samePt(prev[0], w0.start), b: !prev || !samePt(prev[1], w0.end) };
    for (const end of ["a", "b"] as const) {
      const moved = end === "a" ? changed.a : changed.b;
      for (const c of curved) {
        // the end was just drawn or moved, or this curved wall was just drawn
        if (!moved && !(known && !known.has(c.id))) continue;
        const w = s.doc.wall(w0.id);
        if (!w) break;
        const local: StraightLocal = { a: toLocal(c.f, w.start), b: toLocal(c.f, w.end), thickness: w.thickness };
        const j = sideJoin(c.ready, local, end);
        if (!j) continue;
        // an end within reach of the curved wall's own end is a corner, which the end join (keepCurvedJoins) makes
        const endPoint = end === "a" ? w.start : w.end;
        if (c.ends.some((p) => Math.hypot(p.x - endPoint.x, p.y - endPoint.y) <= joinReach())) continue;
        // a corner the curved end's own join made is not a side join
        if ([...(cornerKeys.get(s)?.values() ?? [])].includes(`${w0.id}:${end}:${c.id}`)) continue;
        const to = toWorld(c.f, j.to);
        const [start, stop] = end === "a" ? [to, w.end] : [w.start, to];
        try {
          s.setWallLine(w0.id, start, stop);
        } catch (e) {
          notes.push(`A straight wall's end could not move to the curved wall: ${(e as Error).message}`);
        }
        break;
      }
    }
  }
  baselineSideJoins(s);
  return notes;
}

/** A curved wall's end, in world coordinates: where it stands, its centre, its faces' radii, and the way it runs away. */
interface CurvedEnd {
  readonly id: string;
  readonly end: "start" | "end";
  readonly key: "StartCut" | "EndCut";
  readonly f: ReturnType<typeof frameOf>;
  readonly ready: Ready;
  readonly at: Pt;
  readonly c: Pt;
  readonly ro: number;
  readonly ri: number;
  /** the point on the centre line half way along the wall */
  readonly mid: Pt;
  /** the unit direction the wall runs away from this end */
  readonly out: Pt;
}

const toWorldDir = (f: ReturnType<typeof frameOf>, d: Pt): Pt => ({
  x: d.x * Math.cos(f.t) - d.y * Math.sin(f.t),
  y: d.x * Math.sin(f.t) + d.y * Math.cos(f.t),
});
const toLocalDir = (f: ReturnType<typeof frameOf>, d: Pt): Pt => ({
  x: d.x * Math.cos(f.t) + d.y * Math.sin(f.t),
  y: -d.x * Math.sin(f.t) + d.y * Math.cos(f.t),
});

/** Both ends of every curved wall in the drawing, in world coordinates. */
function curvedEnds(s: EditSession): CurvedEnd[] {
  const out: CurvedEnd[] = [];
  for (const { id, kind } of buildingsIn(s)) {
    if (kind.name !== curvedWall.name) continue;
    const o = s.doc.object(id);
    const found = buildingOf(s, id);
    if (!o || !found) continue;
    const ready = readyOf(valuesOf(curvedWall, found.values));
    if (typeof ready === "string") continue;
    const f = frameOf(o);
    const c = toWorld(f, ready.arc.c);
    const ro = Math.max(ready.arc.r + ready.side * (ready.thickness / 2), ready.arc.r - ready.side * (ready.thickness / 2));
    const ri = Math.min(ready.arc.r + ready.side * (ready.thickness / 2), ready.arc.r - ready.side * (ready.thickness / 2));
    const mid = toWorld(f, pointAt(ready, ready.arc.r, ready.len / 2));
    for (const end of ["start", "end"] as const) {
      const along = end === "end" ? ready.len : 0;
      const forward = tangentAt(ready, along);
      // out of the start is backwards along the run; out of the end is forwards
      const dir = toWorldDir(f, end === "end" ? forward : { x: -forward.x, y: -forward.y });
      out.push({
        id,
        end,
        key: end === "start" ? "StartCut" : "EndCut",
        f,
        ready,
        at: toWorld(f, pointAt(ready, ready.arc.r, along)),
        c,
        ro,
        ri,
        mid,
        out: dir,
      });
    }
  }
  return out;
}

/** The curved wall end's partner: another curved wall's end within reach of it, or null. */
function partnerOf(all: readonly CurvedEnd[], e: { id: string; at: Pt }, thickness: number): CurvedEnd | null {
  // two curved ends meet when they lie within half the thicker wall's thickness of each other, or within reach
  return all.find((p) => {
    if (p.id === e.id) return false;
    const limit = Math.max(joinReach(), Math.max(thickness, p.ready.thickness) / 2);
    return Math.hypot(p.at.x - e.at.x, p.at.y - e.at.y) <= limit;
  }) ?? null;
}

/** A world cut as a cut in a curved wall's own coordinates. */
function localCut(f: ReturnType<typeof frameOf>, c: Cut): Cut {
  return { p: toLocal(f, c.p), d: toLocalDir(f, c.d) };
}

/** Each curved wall's index in the drawing, for the passes: two ends of one wall share it. */
function wallIndexes(all: readonly CurvedEnd[]): number[] {
  const ix = new Map<string, number>();
  return all.map((e) => {
    let k = ix.get(e.id);
    if (k === undefined) {
      k = ix.size;
      ix.set(e.id, k);
    }
    return k;
  });
}

/**
 * The mitre joins of curved walls meeting end to end: each end is cut along the shared line, kept after each edit. The
 * line through the crossing of their outer faces and of their inner faces, nearest the meeting point (curvedJoinsShapes'
 * mitre, all ends in one call: building.wasm's op 3103).
 */
let mitreWriting = false;
export function keepCurvedMitres(s: EditSession): string[] {
  if (mitreWriting) return [];
  mitreWriting = true;
  const notes: string[] = [];
  try {
    const all = curvedEnds(s);
    const answers = mitrePass(
      all.map((e) => ({ at: e.at, c: e.c, ro: e.ro, ri: e.ri, mid: e.mid, out: e.out, thickness: e.ready.thickness })),
      wallIndexes(all),
      joinReach(),
    );
    for (let i = 0; i < all.length; i++) {
      const a = all[i];
      const partner = answers[i].partner;
      if (partner < 0) continue;
      const b = all[partner];
      // an end that also meets a straight wall is a corner of that join (keepCurvedJoins), not a mitre
      const layer = s.doc.object(a.id)?.layerId ?? "";
      if (s.wallJoinAt(layer, a.at, joinReach()) || s.wallJoinAt(layer, b.at, joinReach())) continue;
      const cut = answers[i].mitre;
      if (cut === null) continue;
      const wantA = cut === "none" ? "" : formatCut(localCut(a.f, cut.a));
      const wantB = cut === "none" ? "" : formatCut(localCut(b.f, cut.b));
      for (const [e, want] of [[a, wantA], [b, wantB]] as const) {
        const found = buildingOf(s, e.id);
        if (!found || String(found.values[e.key] ?? "") === want) continue;
        const refused = readyOf(valuesOf(curvedWall, { ...found.values, [e.key]: want }));
        if (typeof refused === "string") {
          notes.push(refused);
          continue;
        }
        editBuilding(s, e.id, { [e.key]: want });
      }
    }
  } finally {
    mitreWriting = false;
  }
  return notes;
}

// ---- B3: a curved wall's end on the side of another curved wall. The arriving end is cut along the tangent to that wall's
// face at the foot point, on the side where its own body is; the other wall is not cut. The leftover between the flat
// cut and the face is the sagitta t^2/(8R) of the arriving thickness on the face's radius.

/** Each curved end's side cut, per drawing, by key "wall:end" (the wall it stands on). */
const sideKeys = new WeakMap<EditSession, Map<string, string>>();
/** Each curved wall's ends as the last pass left them, per drawing: a cut is made when an end changed. */
const curvedSeen = new WeakMap<EditSession, Map<string, [Pt, Pt]>>();
let sideWriting = false;

function recordCurved(s: EditSession): void {
  const m = new Map<string, [Pt, Pt]>();
  for (const e of curvedEnds(s)) {
    const arr: [Pt, Pt] = m.get(e.id) ?? [e.at, e.at];
    arr[e.end === "start" ? 0 : 1] = e.at;
    m.set(e.id, arr);
  }
  curvedSeen.set(s, m);
}

/**
 * Curved ends on another curved wall's side (B3). An end is cut when it has just been drawn or moved onto that side, or when
 * it is already cut there (it then follows the wall). A resting end is not cut because the other wall moved over it, and
 * an end that leaves the side loses its cut. Corners and mitres are left to the other passes. Each end's side target (the
 * other wall's face and the tangent cut along it) is worked out for every end in one call (curvedJoinsShapes' sidePass).
 */
export function keepCurvedSides(s: EditSession): string[] {
  if (sideWriting) return [];
  sideWriting = true;
  const notes: string[] = [];
  try {
    const seen = curvedSeen.get(s);
    if (!seen) {
      // no baseline yet (the drawing did not open through the app): record only
      recordCurved(s);
      return notes;
    }
    const keys = sideKeys.get(s) ?? new Map<string, string>();
    sideKeys.set(s, keys);
    const all = curvedEnds(s);
    const walls = wallIndexes(all);
    const answers = sidePass(
      all.map((e, i) => ({
        wall: walls[i],
        start: e.end === "start",
        at: e.at,
        c: e.c,
        ro: e.ro,
        ri: e.ri,
        mid: e.mid,
        thickness: e.ready.thickness,
        frame: e.f,
        local: e.ready.arc,
      })),
      joinReach(),
    );
    for (let i = 0; i < all.length; i++) {
      const e = all[i];
      const k = `${e.id}:${e.end}`;
      const found = buildingOf(s, e.id);
      if (!found) continue;
      const current = String(found.values[e.key] ?? "");
      const layer = s.doc.object(e.id)?.layerId ?? "";
      const answer = answers[i];
      if (s.wallJoinAt(layer, e.at, joinReach()) || answer.partner) {
        keys.delete(k);
        continue;
      }
      const target = answer.cut ? { id: all[answer.target].id, cut: answer.cut } : null;
      if (!target) {
        if (keys.has(k)) {
          if (current !== "") editBuilding(s, e.id, { [e.key]: "" });
          keys.delete(k);
        }
        continue;
      }
      const prev = seen.get(e.id);
      const moved = !prev || !samePt(prev[e.end === "start" ? 0 : 1], e.at);
      if (!keys.has(k) && !moved) continue;
      const text = formatCut(localCut(e.f, target.cut));
      if (text !== current) {
        const refused = readyOf(valuesOf(curvedWall, { ...found.values, [e.key]: text }));
        if (typeof refused === "string") {
          notes.push(refused);
          continue;
        }
        editBuilding(s, e.id, { [e.key]: text });
      }
      keys.set(k, target.id);
    }
  } finally {
    sideWriting = false;
  }
  recordCurved(s);
  return notes;
}
