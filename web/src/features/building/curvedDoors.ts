// Doors and windows in a Curved Wall. The Door and Window tools set one in the wall's arc: a free door or window
// object (doorWindow.ts draws it) standing on the centre line at the click, turned to the arc's tangent there, and an
// opening row in the wall's Openings that names it ("at | width | height | sill | id"). The row and the door are then
// kept in step after each edit (keepCurvedDoors, run by followEdits so that undo turns both back together):
//   - a door moved, resized or turned: its row follows, and the door slides back onto the arc;
//   - a wall moved or reshaped (its frame or Path differs from what it was last kept in step with, its Synced
//     setting): its doors go with it, each at its row's place along the arc;
//   - a door deleted: its row goes, and the wall closes up there;
//   - a wall deleted: its doors go with it (a watch on the drawing keeps the list of which doors each wall holds,
//     since a deleted wall can't say).
// The opening is cut as the wall is drawn: radial sides through every layer. The door itself is straight (a chord
// of the arc), set at the centre line.

import type { EditSession, ObjectInfo, Pt, RecordValue } from "@rodeo.build/vwx";
import { buildFrom, fieldsOf, getterOf, withMark, defaultsOf, type Get, type Kind } from "../../app/doorWindowDraw.ts";
import { buildingOf, buildingsIn, editBuilding } from "./engine.ts";
import { valuesOf } from "./kind.ts";
import { along, curvedWall, formatOpenings, pointAt, readyOf, tangentAt, type Opening, type Ready } from "./kinds/curvedWall.ts";

const EPS_MM = 0.01;

/**
 * What the editor adds to placing and flipping a door or window: its drawing (doorWindow.ts's redraw), what runs on each one
 * placed (numbering), and the flips that turn one that isn't in a straight wall. doorWindow.ts fills these in when it
 * loads, so this module (and its checks) load under Node.
 */
export const doorHooks = {
  redraw: null as ((s: EditSession, id: string) => void) | null,
  placed: [] as ((s: EditSession, id: string, kind: Kind) => void)[],
  flips: [] as ((s: EditSession, id: string, way: "along" | "across") => boolean)[],
};

/** The door or window record of `id` and its kind, or null when it is neither. */
function recordOf(doc: EditSession["doc"], id: string): { kind: Kind; fields: { name: string; value: RecordValue }[] } | null {
  const rec = doc.records(id).find((r) => r.parametric && (r.name === "Door" || r.name === "Window"));
  return rec ? { kind: rec.name as Kind, fields: rec.fields } : null;
}

/** A frame in the drawing: an origin and the turn of its x axis, radians. */
interface Frame {
  readonly x: number;
  readonly y: number;
  readonly t: number;
}

export const frameOf = (o: ObjectInfo): Frame => ({ x: o.insertion?.x ?? 0, y: o.insertion?.y ?? 0, t: ((o.turned ?? 0) * Math.PI) / 180 });
export const toWorld = (f: Frame, q: Pt): Pt => ({ x: f.x + q.x * Math.cos(f.t) - q.y * Math.sin(f.t), y: f.y + q.x * Math.sin(f.t) + q.y * Math.cos(f.t) });
export const toLocal = (f: Frame, p: Pt): Pt => {
  const dx = p.x - f.x;
  const dy = p.y - f.y;
  return { x: dx * Math.cos(f.t) + dy * Math.sin(f.t), y: -dx * Math.sin(f.t) + dy * Math.cos(f.t) };
};

/** The key a wall was last kept in step with: its frame and its Path. A change of it is the wall moving or being reshaped. */
const syncKeyOf = (o: ObjectInfo, path: string): string => {
  const f = frameOf(o);
  const n = (v: number): number => Math.round(v * 1000) / 1000;
  return JSON.stringify([n(f.x), n(f.y), n(f.t), path]);
};

/** A door or window's opening as drawn in its wall of `thickness`: its width, height, sill, and the middle of the opening along its own x. */
function openingOf(kind: Kind, get: Get, thickness: number): { x0: number; x1: number; z0: number; z1: number; mid: number } {
  const op = buildFrom(kind, get, thickness).drawn.opening;
  return { ...op, mid: (op.x0 + op.x1) / 2 };
}

/**
 * The door's pose for its row's middle at `a` along the arc: its origin on the centre line, and its turn (radians) to
 * the tangent there, turned a half round when it is flipped (its side the other way).
 */
function poseAt(wall: Frame, r: Ready, a: number, flipped: boolean, mid: number): { origin: Pt; turn: number } {
  const s0 = a - (flipped ? -1 : 1) * mid;
  const local = pointAt(r, r.arc.r, s0);
  const tl = tangentAt(r, s0);
  return { origin: toWorld(wall, local), turn: wall.t + Math.atan2(tl.y, tl.x) + (flipped ? Math.PI : 0) };
}

/** Whether a door turned `turn` (radians, in the drawing) faces the other way from the wall's tangent at `s` (flipped). */
function flippedAt(wall: Frame, r: Ready, s: number, turn: number): boolean {
  const tl = tangentAt(r, s);
  return Math.cos(turn - wall.t - Math.atan2(tl.y, tl.x)) < 0;
}

/** The wall object `id` when it is a Curved Wall, with its settings worked out, else null. */
function curvedOf(s: EditSession, id: string): { o: ObjectInfo; v: ReturnType<typeof valuesOf>; r: Ready; values: Record<string, RecordValue> } | null {
  const found = buildingOf(s, id);
  const o = s.doc.object(id);
  if (!found || !o || found.kind.name !== curvedWall.name) return null;
  const v = valuesOf(curvedWall, found.values);
  const r = readyOf(v);
  if (typeof r === "string") return null;
  return { o, v, r, values: found.values };
}

/** The door or window ids a wall's rows name. */
function doorsOf(s: EditSession, wallId: string): string[] {
  const c = curvedOf(s, wallId);
  return c ? (c.r.openings.map((op) => op.door).filter((d): d is string => d !== undefined)) : [];
}

/** Whether the door or window `id` is still in the drawing. */
const isDoor = (s: EditSession, id: string): boolean => recordOf(s.doc, id) !== null;

/** Moves the door `id` to `origin` and turns it to `turn` (radians), as one piece, when it isn't there already. */
function setPose(s: EditSession, id: string, origin: Pt, turn: number): void {
  const o = s.doc.object(id);
  if (!o) return;
  const cur = frameOf(o);
  const dt = turn - cur.t;
  if (Math.abs(dt) < 1e-9 && Math.hypot(origin.x - cur.x, origin.y - cur.y) < EPS_MM) return;
  const c = Math.cos(dt);
  const n = Math.sin(dt);
  // x' = c (x - cur.x) - n (y - cur.y) + origin.x, and likewise for y
  s.transformObjects([id], { a: c, b: n, c: -n, d: c, e: origin.x - (c * cur.x - n * cur.y), f: origin.y - (n * cur.x + c * cur.y) });
}

/**
 * Sets a door or window in the Curved Wall `wallId` where `at` lies along its arc, as one undo step: the door or window
 * is a free object of `kind` with `values`, and the wall gets a row for it. Refuses what the wall's openings refuse
 * (an end passed, another opening overlapped), and a wall whose Bottom isn't 0 (a door stands on the floor).
 */
export function placeInCurvedWall(s: EditSession, kind: Kind, wallId: string, at: Pt, values: Readonly<Record<string, RecordValue>>): string {
  return s.batch(() => {
    const c = curvedOf(s, wallId);
    if (!c) throw new Error("That isn't a curved wall.");
    if (c.v.num("Bottom") !== 0) throw new Error("A door or window in a curved wall needs the wall's Bottom at 0.");
    const withAMark = withMark(s.doc, kind, values);
    const merged: Record<string, RecordValue> = { ...(defaultsOf(kind) as Record<string, RecordValue>), ...withAMark };
    const op = openingOf(kind, getterOf(kind, merged), c.r.thickness);
    const { s0, pose } = spotOf(c, at, op);
    const id = s.addPluginObject(c.o.layerId, kind, fieldsOf(kind), withAMark, pose.origin, (pose.turn * 180) / Math.PI, c.o.classIndex);
    if (!doorHooks.redraw) throw new Error("The doors and windows aren't loaded.");
    doorHooks.redraw(s, id);
    for (const hook of doorHooks.placed) hook(s, id, kind);
    const row: Opening = { at: s0, width: op.x1 - op.x0, height: op.z1 - op.z0, sill: op.z0, door: id };
    const text = openingsText(c.r.openings, row);
    editBuilding(s, wallId, { Openings: text, Synced: syncKeyOf(c.o, String(c.values.Path)) });
    return id;
  });
}

/**
 * Where a door or window clicked at `at` would go on the Curved Wall `wallId`, for the hover preview: its pose and its
 * drawing, as placeInCurvedWall places it. Null where that would be refused (not a curved wall, Bottom not 0, or the
 * wall's openings refuse the new row), so the preview shows nothing there.
 */
export function previewInCurvedWall(
  s: EditSession,
  kind: Kind,
  wallId: string,
  at: Pt,
  values: Readonly<Record<string, RecordValue>>,
): { origin: Pt; turn: number; thickness: number; drawn: ReturnType<typeof buildFrom>["drawn"] } | null {
  const c = curvedOf(s, wallId);
  if (!c || c.v.num("Bottom") !== 0) return null;
  const merged: Record<string, RecordValue> = { ...(defaultsOf(kind) as Record<string, RecordValue>), ...values };
  const built = buildFrom(kind, getterOf(kind, merged), c.r.thickness);
  const op = { ...built.drawn.opening, mid: (built.drawn.opening.x0 + built.drawn.opening.x1) / 2 };
  const { s0, pose } = spotOf(c, at, op);
  const row: Opening = { at: s0, width: op.x1 - op.x0, height: op.z1 - op.z0, sill: op.z0 };
  // the wall refuses the row (an end passed, another opening overlapped) as placeInCurvedWall would
  const ready = readyOf(valuesOf(curvedWall, { ...c.values, Openings: openingsText(c.r.openings, row) }));
  if (typeof ready === "string") return null;
  return { origin: pose.origin, turn: pose.turn, thickness: c.r.thickness, drawn: built.drawn };
}

/** The openings text of a wall with `row` added, as the wall stores it. */
function openingsText(existing: readonly Opening[], row: Opening): string {
  return [formatOpenings(existing), formatOpenings([row])].filter((t) => t !== "").join("; ");
}

/** Where a click at `at` lies on the curved wall: its position along the arc, and the pose for a door whose middle is there. */
function spotOf(c: NonNullable<ReturnType<typeof curvedOf>>, at: Pt, op: { mid: number }): { s0: number; pose: { origin: Pt; turn: number } } {
  const wall = frameOf(c.o);
  const local = toLocal(wall, at);
  const s0 = along(c.r, local);
  // the side clicked is the side it opens to: the right of the wall's way of travel is the flipped side
  const tl = tangentAt(c.r, s0);
  const q = pointAt(c.r, c.r.arc.r, s0);
  const flipped = tl.x * (local.y - q.y) - tl.y * (local.x - q.x) < 0;
  // the opening's middle is at the click: the door's origin lies half-way back along the arc from it, by the opening's own offset
  return { s0, pose: poseAt(wall, c.r, s0, flipped, op.mid) };
}

/**
 * Keeps the doors and windows of the curved walls in step with their walls, as one edit's follow-up (run in
 * followEdits, in the same undo step). Returns what could not be kept in step, to be shown to the person.
 */
export function keepCurvedDoors(s: EditSession): string[] {
  const w = watches.get(s);
  if (!w) return [];
  const notes: string[] = [];
  const gone = w.orphans;
  w.orphans = [];
  for (const id of gone) if (isDoor(s, id)) s.deleteObjects([id]);
  for (const wallId of [...w.walls.keys()]) {
    try {
      notes.push(...keepWall(s, wallId));
    } catch (err) {
      notes.push(err instanceof Error ? err.message : String(err));
    }
  }
  return notes;
}

/** One wall: a wall moved or reshaped puts its doors on its arc; otherwise each door's row follows the door. Returns what to tell the person. */
function keepWall(s: EditSession, wallId: string): string[] {
  const c = curvedOf(s, wallId);
  if (!c) return [];
  const lost = watches.get(s)?.lost.get(wallId) ?? [];
  if (!lost.length && !c.r.openings.some((op) => op.door !== undefined)) return [];
  const { r } = c;
  const wall = frameOf(c.o);
  const key = syncKeyOf(c.o, String(c.values.Path));
  const lastKey = String(c.values.Synced ?? "");
  const wallMoved = lastKey !== key;
  // the wall as it was when it was last kept in step, to tell which side a door faces when the wall has moved
  let old: { wall: Frame; r: Ready } = { wall, r };
  if (wallMoved && lastKey !== "") {
    try {
      const [x, y, t, p] = JSON.parse(lastKey) as [number, number, number, string];
      const oldR = readyOf(valuesOf(curvedWall, { ...c.values, Path: p }));
      if (typeof oldR !== "string") old = { wall: { x, y, t }, r: oldR };
    } catch {
      // a key that doesn't read is no old frame: the wall's own frame is used
    }
  }
  const rows: Opening[] = [];
  const moves: { id: string; origin: Pt; turn: number }[] = [];
  const notes: string[] = [];
  for (const op of r.openings) {
    if (op.door === undefined) {
      rows.push(op);
      continue;
    }
    const d = s.doc.object(op.door);
    const rec = d ? recordOf(s.doc, op.door) : null;
    // a door gone from the drawing takes its row with it
    if (!d || !rec) continue;
    const od = openingOf(rec.kind, getterOf(rec.kind, Object.fromEntries(rec.fields.map((f) => [f.name, f.value]))), r.thickness);
    if (wallMoved) {
      // the wall moved or was reshaped: the door stays at its row's place along the arc, on the side it faced
      const flipped = flippedAt(old.wall, old.r, op.at, (d.turned ?? 0) * (Math.PI / 180));
      rows.push(op);
      const p = poseAt(wall, r, op.at, flipped, od.mid);
      moves.push({ id: op.door, origin: p.origin, turn: p.turn });
      continue;
    }
    // the door as it stands: where its origin lies along the arc, and which side it faces
    const f = frameOf(d);
    const sd = along(r, toLocal(wall, { x: f.x, y: f.y }));
    const flipped = flippedAt(wall, r, sd, f.t);
    const a = sd + (flipped ? -1 : 1) * od.mid;
    rows.push({ at: a, width: od.x1 - od.x0, height: od.z1 - od.z0, sill: od.z0, door: op.door });
    const p = poseAt(wall, r, a, flipped, od.mid);
    moves.push({ id: op.door, origin: p.origin, turn: p.turn });
  }
  // a door whose row was typed out goes back in its wall, where it stands
  const watched = watches.get(s);
  for (const id of watched?.lost.get(wallId) ?? []) {
    const d = s.doc.object(id);
    const rec = d ? recordOf(s.doc, id) : null;
    if (!d || !rec || rows.some((op) => op.door === id)) continue;
    const od = openingOf(rec.kind, getterOf(rec.kind, Object.fromEntries(rec.fields.map((f) => [f.name, f.value]))), r.thickness);
    const f = frameOf(d);
    const sd = along(r, toLocal(wall, { x: f.x, y: f.y }));
    const flipped = flippedAt(wall, r, sd, f.t);
    const a = sd + (flipped ? -1 : 1) * od.mid;
    rows.push({ at: a, width: od.x1 - od.x0, height: od.z1 - od.z0, sill: od.z0, door: id });
    moves.push({ id, origin: poseAt(wall, r, a, flipped, od.mid).origin, turn: poseAt(wall, r, a, flipped, od.mid).turn });
    notes.push("A door or window's opening was typed out of its curved wall, so it is set in the wall again.");
  }
  watched?.lost.delete(wallId);
  const text = formatOpenings(rows);
  if (text !== String(c.values.Openings ?? "") || wallMoved) {
    // a row the wall refuses (a door resized past an end, say) throws: the doors stay as they are, and the person is told
    editBuilding(s, wallId, { Openings: text, Synced: key });
  }
  for (const m of moves) setPose(s, m.id, m.origin, m.turn);
  return notes;
}

interface Watch {
  /** each curved wall in the drawing, with the door and window ids its rows name */
  walls: Map<string, string[]>;
  /** the doors and windows of walls deleted by the last edit, to go with them */
  orphans: string[];
  /** doors whose rows an edit typed out of their wall: each gets its row back (a door can't stand beside a wall unlinked) */
  lost: Map<string, string[]>;
}

const watches = new WeakMap<EditSession, Watch>();

/** Keeps the list of curved walls and their doors up to date with each change (an undo too, which queues nothing). */
export function watchCurvedDoors(s: EditSession): void {
  if (watches.has(s)) return;
  const w: Watch = { walls: new Map(), orphans: [], lost: new Map() };
  watches.set(s, w);
  refresh(s, w, null, false);
  s.onChange((e) => refresh(s, w, e.kind === "objects" && e.ids.length ? e.ids : null, e.origin === undefined));
}

function refresh(s: EditSession, w: Watch, ids: readonly string[] | null, queue: boolean): void {
  if (!queue) w.lost.clear();
  const visit = (id: string): void => {
    const o = s.doc.object(id);
    if (!o || o.parentId !== null || !curvedOf(s, id)) return;
    const now = doorsOf(s, id);
    const before = w.walls.get(id) ?? [];
    // a row typed out of the wall (its door still in the drawing) is one the door needs back
    const dropped = before.filter((d) => !now.includes(d) && isDoor(s, d));
    if (queue && dropped.length) w.lost.set(id, [...(w.lost.get(id) ?? []), ...dropped]);
    w.walls.set(id, now);
  };
  if (ids === null) {
    w.walls.clear();
    for (const { id } of buildingsIn(s)) if (curvedOf(s, id)) w.walls.set(id, doorsOf(s, id));
  } else {
    for (const id of ids) visit(id);
  }
  for (const [wallId, doors] of w.walls) {
    if (s.doc.object(wallId)) continue;
    if (queue) w.orphans.push(...doors);
    w.walls.delete(wallId);
  }
}

/** The curved wall whose rows name the door or window `id`, else null. */
export function curvedWallOf(s: EditSession, id: string): string | null {
  for (const { id: wallId, kind } of buildingsIn(s)) if (kind.name === curvedWall.name && doorsOf(s, wallId).includes(id)) return wallId;
  return null;
}

// Flip Side on a door in a curved wall turns it a half round about its origin (its row follows); its hinge can't be
// flipped, since a turned door has no mirror.
doorHooks.flips.push((s, id, way) => {
  const wallId = curvedWallOf(s, id);
  if (wallId === null) return false;
  if (way === "along") throw new Error("A door in a curved wall can't have its hinge flipped: flip its side instead.");
  const o = s.doc.object(id);
  if (!o) return true;
  const ox = o.insertion?.x ?? 0;
  const oy = o.insertion?.y ?? 0;
  s.transformObjects([id], { a: -1, b: 0, c: 0, d: -1, e: 2 * ox, f: 2 * oy });
  return true;
});

