// Hit testing in screen-space tolerance. Only pickable objects are hit (their
// class is drawn and editable under the class options, see scene.isClassPickable, and not
// locked, see scene.isLocked);
// callers map the hit to the object they select with scene.unitOf().

import type { BBox, ObjectInfo, Pt } from "@rodeo.build/vwx";
import type { LayerIndex, Scene } from "./scene.ts";
import type { View } from "./view.ts";
import {
  bboxInside,
  bboxIntersects,
  // The per-object helpers below run their TypeScript bodies: a call into geom.wasm costs more than the work (see
  // packages/geom/src/geom.ts, and the Done table in per-item-crossings.md). The module versions stay for other callers.
  bboxOfPointsTs as bboxOfPoints,
  pointInPolygonTs as pointInPolygon,
  ellipsePointsTs as ellipsePoints,
} from "@rodeo.build/geom/geom";
import { hitShapes } from "@rodeo.build/geom/hitShapes";
import { boxesInPolygon, planLinesHit } from "@rodeo.build/geom/hitTests";
import { cloudHit } from "./planClouds.ts";
import { pickMask, rectMask } from "@rodeo.build/geom/boundsIndex";
import { ownLayout } from "./ownLayout.ts";
import { prefs } from "./prefs.ts";
import { drawsPenTs } from "@rodeo.build/vwx";
import { lineReach } from "./lineReach.ts";
import { store } from "./state.ts";
import { LIGHT_RING_PX } from "./renderer.ts";
import { isClosedShape, outlineOf } from "@rodeo.build/geom/appShapes";
import type { Geom } from "./shapePaths.ts";

/** How near the pointer (CSS px) an object must be to be clicked: half the selection box (Preferences > Interactive). */
export function pickPx(): number {
  return prefs().selectBoxPx / 2;
}

const ARC_STEPS = 96;

/**
 * Topmost drawable object under a screen point, or null. Layers are searched
 * in the given order, each from its top object down; `accept` filters candidates.
 */
export function pickObject(
  scene: Scene,
  view: View,
  screen: Pt,
  layerIds: readonly string[],
  accept?: (obj: ObjectInfo) => boolean,
  /** any visible class, not only those the class options let a click select (Force Select) */
  anyClass = false,
): ObjectInfo | null {
  for (const layerId of layerIds) {
    const hit = pickInLayer(scene, view, screen, layerId, accept, anyClass);
    if (hit) return hit;
  }
  return null;
}

function pickInLayer(
  scene: Scene,
  view: View,
  screen: Pt,
  layerId: string,
  accept: ((obj: ObjectInfo) => boolean) | undefined,
  anyClass: boolean,
): ObjectInfo | null {
  const p = view.toWorld(screen.x, screen.y);
  const tol = pickPx() / view.scale;
  const objects = scene.index(layerId).objects;
  const layerScale = layerScaleOf(scene, layerId);
  const near = candidatesOf(scene, layerId, p, maxReachOf(objects, view, tol, layerScale), view);
  const hit = clickHits(scene, view, objects, p, tol, accept, anyClass, near, layerScale);
  // a Space covers the walls it is kept to (its gross boundary runs to their middles), so under a
  // click on a wall the Space is passed over for the wall, and wins only where nothing else is
  let space: ObjectInfo | null = null;
  let top: ObjectInfo | null = null;
  for (let i = objects.length - 1; i >= 0 && !top; i--) {
    if (!hit[i]) continue;
    if (objects[i].type !== PLUGIN_TYPE || scene.document?.pluginNameOf(objects[i].id) !== "Space") top = objects[i];
    else space ??= objects[i];
  }
  if (top && !isFloor(scene, top)) return top;
  // a Work Like layout takes what is on top, as its program does
  if (!ownLayout()) return top ?? space;
  // over nothing but floor: the door or window whose gap this is, then the wall
  const opening = openingAt(scene, layerId, p, tol, accept, anyClass);
  if (opening) return opening;
  for (let i = objects.length - 1; i >= 0 && top; i--) {
    if (!hit[i]) continue;
    const unit = scene.pickedUnitOf(objects[i], null);
    if (unit !== null && scene.document?.object(unit)?.type === WALL_TYPE) return objects[i];
  }
  // on bare paper an outline is still only its edges, so a box can be dragged out inside one
  if (!top && !space) return null;
  // then what stands there drawn in outline only (a chair, a window's tag), pressed inside it; then the room
  return insideOutline(scene, objects, near, p, accept, anyClass) ?? space ?? top;
}

/** The topmost thing smaller than a floor whose outline goes round `p`, or else the room: an unfilled one has only its edges to hit. */
function insideOutline(
  scene: Scene,
  objects: readonly ObjectInfo[],
  near: ArrayLike<number>,
  p: Pt,
  accept: ((obj: ObjectInfo) => boolean) | undefined,
  anyClass: boolean,
): ObjectInfo | null {
  let room: ObjectInfo | null = null;
  for (let i = objects.length - 1; i >= 0; i--) {
    const o = objects[i];
    if (near[i] !== 1 || o.parentId === null || !o.shape || o.shape.points.length < 3 || !isClosedShape(o.shape) || !pickable(scene, o, accept, anyClass)) continue;
    const unit = scene.pickedUnitOf(o, null);
    if (unit === null || scene.document?.object(unit)?.type !== PLUGIN_TYPE) continue;
    const isRoom = scene.document.pluginNameOf(unit) === "Space";
    if ((isRoom ? room !== null : isFloor(scene, o)) || !pointInPolygon(p, o.shape.points)) continue;
    if (!isRoom) return o;
    room = o;
  }
  return room;
}

/**
 * Whether a hit is ground that other things stand on: the area of a room, a slab, paving or a lawn. They
 * are drawn after the walls as often as before them, so by drawing order alone they would take every click
 * meant for a window. A plain shape is never floor (one drawn over a plan is over it on purpose), nor is
 * anything small enough to stand on a floor itself.
 */
function isFloor(scene: Scene, hit: ObjectInfo): boolean {
  if (hit.parentId === null || !hit.shape || !isClosedShape(hit.shape)) return false;
  const unit = scene.pickedUnitOf(hit, null);
  const type = unit === null ? undefined : scene.document?.object(unit)?.type;
  if (type !== PLUGIN_TYPE && type !== EXTRUDE_TYPE) return false;
  const box = bboxOfPoints(hit.shape.points);
  return box !== null && Math.min(box.x1 - box.x0, box.y1 - box.y0) >= FLOOR_MM;
}

/** the least a floor measures across, mm: more than a table or a door's leaf, less than a small room */
const FLOOR_MM = 1500;

/** The door or window whose gap in its wall holds `p`, as something it draws: between a window's lines, or in a doorway, there may be nothing of its own to hit. */
function openingAt(
  scene: Scene,
  layerId: string,
  p: Pt,
  tol: number,
  accept: ((obj: ObjectInfo) => boolean) | undefined,
  anyClass: boolean,
): ObjectInfo | null {
  const doc = scene.document;
  if (!doc) return null;
  const idx = scene.index(layerId);
  for (const { id, wall, bbox } of openingsOf(scene, layerId)) {
    if (!bbox || p.x < bbox.x0 - tol || p.x > bbox.x1 + tol || p.y < bbox.y0 - tol || p.y > bbox.y1 + tol) continue;
    const w = doc.wall(wall);
    if (!w) continue;
    // in the wall's own band, so a door's swing across a room is still the room
    const dx = w.end.x - w.start.x;
    const dy = w.end.y - w.start.y;
    const across = Math.abs((p.x - w.start.x) * dy - (p.y - w.start.y) * dx) / (Math.hypot(dx, dy) || 1);
    if (across > w.thickness / 2 + tol) continue;
    const queue = [...(idx.children.get(id) ?? [])];
    for (let o = queue.shift(); o; o = queue.shift()) {
      if (pickable(scene, o, accept, anyClass)) return o;
      queue.push(...(idx.children.get(o.id) ?? []));
    }
  }
  return null;
}

/** each layer's openings, while its objects stay the same ones */
const openings = new WeakMap<LayerIndex, ReturnType<Scene["openingEntries"]>>();

function openingsOf(scene: Scene, layerId: string): ReturnType<Scene["openingEntries"]> {
  const idx = scene.index(layerId);
  let found = openings.get(idx);
  if (!found) openings.set(idx, (found = scene.openingEntries(layerId)));
  return found;
}

/** Vectorworks' plug-in object type (space/model.ts PLUGIN), under which a Space is named */
const PLUGIN_TYPE = 86;
const WALL_TYPE = 68;
const EXTRUDE_TYPE = 24;

/** Every drawable object under a screen point that a click could pick, topmost first, the layers in the order given. */
export function pickAllObjects(scene: Scene, view: View, screen: Pt, layerIds: readonly string[], accept?: (obj: ObjectInfo) => boolean): ObjectInfo[] {
  const p = view.toWorld(screen.x, screen.y);
  const tol = pickPx() / view.scale;
  const out: ObjectInfo[] = [];
  for (const layerId of layerIds) {
    const objects = scene.index(layerId).objects;
    const layerScale = layerScaleOf(scene, layerId);
    const near = candidatesOf(scene, layerId, p, maxReachOf(objects, view, tol, layerScale), view);
    const hit = clickHits(scene, view, objects, p, tol, accept, false, near, layerScale);
    const found: ObjectInfo[] = [];
    for (let i = objects.length - 1; i >= 0; i--) if (hit[i]) found.push(objects[i]);
    // a click picks the door or window in its gap before the floor and wall under it (pickInLayer), so the
    // list offers it there too: above the first floor or wall, below anything that stands over it
    const opening = ownLayout() ? openingAt(scene, layerId, p, tol, accept, false) : null;
    if (opening && !found.includes(opening)) {
      const at = found.findIndex((o) => isFloor(scene, o) || scene.document?.object(scene.pickedUnitOf(o, null) ?? "")?.type === WALL_TYPE);
      if (at < 0) found.push(opening);
      else found.splice(at, 0, opening);
    }
    out.push(...found);
  }
  return out;
}

/** The drawing units of a layer's scale (a design layer's own; 1 for the others, as the renderer draws them). */
function layerScaleOf(scene: Scene, layerId: string): number {
  const layer = scene.document?.layers().find((l) => l.id === layerId);
  return layer?.kind === "design" ? layer.scale : 1;
}

/** The weight an object's lines are drawn at, in mils; 0 when its pen draws nothing. */
const weightOf = (obj: ObjectInfo): number => (obj.attrs && drawsPenTs(obj.attrs) ? obj.attrs.lineWeight : 0);

/** The thickest line of each layer's object list, found once per list as Scene.pickBounds packs its boxes: a click is tested at every move of the pointer. */
const thickest = new WeakMap<readonly ObjectInfo[], number>();

/** The widest reach any line of `objects` has, so the candidates include every line a click can reach. */
function maxReachOf(objects: readonly ObjectInfo[], view: View, tol: number, layerScale: number): number {
  let weight = thickest.get(objects);
  if (weight === undefined) {
    weight = 0;
    for (const obj of objects) weight = Math.max(weight, weightOf(obj));
    thickest.set(objects, weight);
  }
  return lineReach(weight, view.scale, store.zoomLineThickness, layerScale, tol);
}

/**
 * Per object of `layerId`, 1 where the click at `p` is not out of reach of its clip or its geometry's box (boundsIndex's
 * pickMask over scene.pickBounds). A light's mark is drawn round its point, a fixed size on screen, so it reaches further.
 */
function candidatesOf(scene: Scene, layerId: string, p: Pt, tol: number, view: View): ArrayLike<number> {
  const bounds = scene.pickBounds(layerId);
  return pickMask(bounds.boxes, bounds.flags, p.x, p.y, tol, tol + LIGHT_RING_PX / view.scale, bounds.key);
}

/** Whether an object can be picked at all here: its class, visibility, lock and the caller's filter. */
function pickable(scene: Scene, obj: ObjectInfo, accept: ((obj: ObjectInfo) => boolean) | undefined, anyClass: boolean): boolean {
  if ((!obj.shape && !obj.planLines && !scene.cloudOf(obj)) || !(anyClass ? scene.isClassVisible(obj.classIndex) : scene.isClassPickable(obj.classIndex)) || scene.isHidden(obj) || scene.isLocked(obj)) return false;
  return !accept || accept(obj);
}

/**
 * Which objects a click at world point `p`, `tol` away at most, hits: 1 or 0 for each of `objects`. An object
 * out of reach (`near` is the bounds pass's answer, candidatesOf: a viewport's contents are cropped to its box, and a
 * shape is hit only within its box) is a miss. The polylines and arcs among the candidates are tested in one call
 * (hitShapes.ts): their points are packed once per click, and the module answers each shape's hit.
 */
function clickHits(
  scene: Scene,
  view: View,
  objects: readonly ObjectInfo[],
  p: Pt,
  tol: number,
  accept: ((obj: ObjectInfo) => boolean) | undefined,
  anyClass: boolean,
  near: ArrayLike<number>,
  layerScale: number,
): Uint8Array {
  const out = new Uint8Array(objects.length);
  // the shapes that reach the same distance are tested in one call (hitShapes takes one reach)
  const groups = new Map<number, { owners: number[]; rows: number[] }>();
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (near[i] !== 1 || !pickable(scene, obj, accept, anyClass)) continue;
    if (!obj.shape) {
      const cloud = obj.planLines === undefined ? scene.cloudOf(obj) : undefined;
      out[i] = (obj.planLines !== undefined && planLinesHit(p, obj.planLines, obj.planPlace, tol)) || (cloud !== undefined && cloudHit(cloud, p, tol)) ? 1 : 0;
      continue;
    }
    const geom = scene.geometry(obj);
    if (!geom) continue;
    const shape = geom.source;
    if (shape.kind === "text" || shape.kind === "image" || shape.kind === "locus" || shape.kind === "light") {
      // a light object's mark is drawn round its point, a fixed size on screen
      const reach = obj.shape.kind === "light" ? tol + LIGHT_RING_PX / view.scale : tol;
      out[i] = hitsShape(geom, p, reach) ? 1 : 0;
      continue;
    }
    let pts: readonly Pt[];
    if (shape.kind === "arc") {
      const c = shape.center;
      if (!c || shape.rx === undefined) continue;
      pts = ellipsePoints(c, shape.rx, shape.ry ?? shape.rx, shape.startAngle ?? 0, shape.sweepAngle ?? 360, ARC_STEPS);
    } else {
      pts = shape.points;
    }
    const closed = isClosedShape(shape);
    const filled = obj.attrs !== null && obj.attrs.fillPattern !== 0;
    // a line reaches half its drawn width from its centre line, where that is more than the pick reach
    const reach = lineReach(weightOf(obj), view.scale, store.zoomLineThickness, layerScale, tol);
    let group = groups.get(reach);
    if (!group) groups.set(reach, (group = { owners: [], rows: [] }));
    group.owners.push(i);
    group.rows.push((closed ? 1 : 0) + (filled ? 2 : 0), pts.length);
    for (const q of pts) group.rows.push(q.x, q.y);
  }
  for (const [reach, { owners, rows }] of groups) {
    const records = new Float64Array(3 + rows.length);
    records.set([p.x, p.y, reach], 0);
    records.set(rows, 3);
    const answers = hitShapes(records);
    for (let j = 0; j < owners.length; j++) out[owners[j]] = answers[j];
  }
  return out;
}

/**
 * The plan viewport (or design-layer viewport) whose crop holds a screen point, topmost first, or
 * null. The layers a viewport shows are drawn live rather than being objects of its layer, so a
 * click on them picks the viewport.
 */
export function pickViewport(scene: Scene, view: View, screen: Pt, layerIds: readonly string[]): ObjectInfo | null {
  const p = view.toWorld(screen.x, screen.y);
  for (const layerId of layerIds) {
    const views = scene.viewports(layerId);
    for (let i = views.length - 1; i >= 0; i--) {
      const { clip } = views[i];
      if (outside(p, clip, 0)) continue;
      // what its crop cuts away isn't there to pick
      if (clip.outline && clip.outline.length >= 3 && !pointInPolygon(p, clip.outline)) continue;
      const obj = scene.document?.object(views[i].id);
      if (obj && scene.isClassPickable(obj.classIndex) && !scene.isLocked(obj)) return obj;
    }
  }
  return null;
}

/** True when p is farther than tol outside the box. */
function outside(p: Pt, b: BBox, tol: number): boolean {
  return p.x < b.x0 - tol || p.x > b.x1 + tol || p.y < b.y0 - tol || p.y > b.y1 + tol;
}

/** The hit of a text, image, locus or light (clickHits answers the polylines and arcs through hitShapes). */
function hitsShape(geom: Geom, p: Pt, tol: number): boolean {
  const shape = geom.source;
  if (shape.kind === "text" || shape.kind === "image") {
    const b = geom.bbox;
    return !!b && p.x >= b.x0 - tol && p.x <= b.x1 + tol && p.y >= b.y0 - tol && p.y <= b.y1 + tol;
  }
  const q = shape.points[0];
  return !!q && Math.hypot(p.x - q.x, p.y - q.y) <= tol;
}

/**
 * Selectable ids of `layerId` (top-level, or the children of group `scope`)
 * whose bounds are inside (window) or touch (crossing) `rect`. Objects of classes
 * that cannot be picked under the class options are skipped (TopEntry.visible).
 */
export function topIdsInRect(
  scene: Scene,
  layerId: string,
  rect: BBox,
  crossing: boolean,
  scope: string | null = null,
): string[] {
  const out: string[] = [];
  // entry bounds are already cropped to the viewports their objects sit in (see scene.topLevelEntries)
  const entries = scene.topLevelEntries(layerId, scope);
  const hits = rectMaskOf(entries, rect, crossing);
  for (let i = 0; i < entries.length; i++) if (hits[i] === 1) out.push(entries[i].id);
  return withRectOpenings(scene, layerId, scope, out, rect, crossing);
}

/** The entries the rectangle takes (boundsIndex's rectMask over their visible flags and bounds). */
function rectMaskOf(entries: readonly { readonly visible: boolean; readonly bbox: BBox | null }[], rect: BBox, crossing: boolean): ArrayLike<number> {
  const { boxes, ok } = packEntries(entries);
  return rectMask(boxes, ok, rect, crossing);
}

/** Four numbers each of the entries' bounds, and 1 where an entry is visible and has bounds (topIdsInRect's test). */
function packEntries(entries: readonly { readonly visible: boolean; readonly bbox: BBox | null }[]): { boxes: Float64Array; ok: Float64Array } {
  const boxes = new Float64Array(entries.length * 4);
  const ok = new Float64Array(entries.length);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.visible || !e.bbox) continue;
    ok[i] = 1;
    boxes[4 * i] = e.bbox.x0;
    boxes[4 * i + 1] = e.bbox.y0;
    boxes[4 * i + 2] = e.bbox.x1;
    boxes[4 * i + 3] = e.bbox.y1;
  }
  return { boxes, ok };
}

/**
 * `ids` and, for each wall not among them, the doors, windows and symbols set in it that `catches` (by their
 * bounds): a box round a door picks the door out of its wall, as a click on it does.
 */
function withOpenings(scene: Scene, layerId: string, scope: string | null, ids: string[], catches: (b: BBox) => boolean): string[] {
  const walls = new Set(ids);
  for (const o of scene.openingEntries(layerId, scope)) {
    if (!o.visible || !o.bbox || walls.has(o.wall) || !catches(o.bbox)) continue;
    ids.push(o.id);
  }
  return ids;
}

/** withOpenings for a rectangle (topIdsInRect): the openings whose bounds the rectangle takes, by rectMask. */
function withRectOpenings(scene: Scene, layerId: string, scope: string | null, ids: string[], rect: BBox, crossing: boolean): string[] {
  const walls = new Set(ids);
  const openings = scene.openingEntries(layerId, scope);
  const hits = rectMaskOf(openings, rect, crossing);
  for (let i = 0; i < openings.length; i++) {
    const o = openings[i];
    if (hits[i] !== 1 || walls.has(o.wall)) continue;
    ids.push(o.id);
  }
  return ids;
}

/**
 * As topIdsInRect, for a closed polygon drawn by the Selection tool's Polygon and
 * Lasso modes: bounds wholly inside it (window), or touching it (crossing).
 */
export function topIdsInPolygon(
  scene: Scene,
  layerId: string,
  poly: readonly Pt[],
  crossing: boolean,
  scope: string | null = null,
): string[] {
  const out: string[] = [];
  const around = bboxOfPoints(poly);
  if (!around || poly.length < 3) return out;
  // the entries and openings the polygon's box reaches, their bounds tested against the polygon in one call (geom's module 43)
  const entries = scene.topLevelEntries(layerId, scope).filter((e) => e.visible && !!e.bbox && bboxIntersects(e.bbox, around));
  const hits = boxesInPolygon(poly, entries.map((e) => e.bbox as BBox), crossing);
  entries.forEach((e, i) => {
    if (hits[i] === 1) out.push(e.id);
  });
  const walls = new Set(out);
  const openings = scene.openingEntries(layerId, scope).filter((o) => o.visible && !!o.bbox && !walls.has(o.wall) && bboxIntersects(o.bbox, around));
  const openingHits = boxesInPolygon(poly, openings.map((o) => o.bbox as BBox), crossing);
  openings.forEach((o, i) => {
    if (openingHits[i] === 1) out.push(o.id);
  });
  return out;
}

/**
 * As topIdsInRect, for a box along the screen in a rotated plan: `box` lies in the frame `frame`
 * takes a drawing point to, and each object is judged by its own outline there, as its bounds along
 * the drawing's axes would stick out of a box drawn snugly round it.
 */
export function topIdsInFrame(
  scene: Scene,
  layerId: string,
  box: BBox,
  frame: (p: Pt) => Pt,
  crossing: boolean,
  scope: string | null = null,
): string[] {
  const out: string[] = [];
  for (const e of scene.topLevelEntries(layerId, scope)) {
    if (!e.visible || !e.bbox) continue;
    const b = boundsInFrame(scene, layerId, e.id, frame);
    if (b && (crossing ? bboxIntersects(b, box) : bboxInside(b, box))) out.push(e.id);
  }
  return withOpenings(scene, layerId, scope, out, (b0) => {
    const b = bboxOfPoints(corners(b0).map(frame));
    return !!b && (crossing ? bboxIntersects(b, box) : bboxInside(b, box));
  });
}

/** The bounds of an object and everything inside it, along the frame `frame` takes a drawing point to. */
export function boundsInFrame(scene: Scene, layerId: string, id: string, frame: (p: Pt) => Pt): BBox | null {
  const top = scene.document?.object(id);
  if (!top) return null;
  const idx = scene.index(layerId);
  const pts: Pt[] = [];
  const stack: ObjectInfo[] = [top];
  for (let o = stack.pop(); o !== undefined; o = stack.pop()) {
    if (o.shape) pts.push(...outlineOf(o.shape, scene.geometry(o)?.bbox ?? null));
    if (o.bounds) pts.push(...corners(o.bounds));
    const kids = idx.children.get(o.id);
    // one at a time: an imported drawing's group can hold too many for a spread
    if (kids) for (const k of kids) stack.push(k);
  }
  return bboxOfPoints(pts.map(frame));
}

function corners(b: BBox): Pt[] {
  return [
    { x: b.x0, y: b.y0 },
    { x: b.x1, y: b.y0 },
    { x: b.x1, y: b.y1 },
    { x: b.x0, y: b.y1 },
  ];
}
