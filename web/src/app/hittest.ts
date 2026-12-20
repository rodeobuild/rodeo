// Hit testing in screen-space tolerance. Only pickable objects are hit (their
// class is drawn and editable under the class options, see scene.isClassPickable, and not
// locked, see scene.isLocked);
// callers map the hit to the object they select with scene.unitOf().

import type { Affine, BBox, ObjectInfo, Pt } from "@rodeo.build/vwx";
import type { Scene } from "./scene.ts";
import type { View } from "./view.ts";
import {
  bboxInside,
  bboxIntersects,
  // The per-object helpers below run their TypeScript bodies: a call into geom.wasm costs more than the work (see
  // packages/geom/src/geom.ts, and the Done table in per-item-crossings.md). The module versions stay for other callers.
  bboxOfPointsTs as bboxOfPoints,
  distToPolylineTs as distToPolyline,
  ellipsePointsTs as ellipsePoints,
  pointInPolygonTs as pointInPolygon,
  segmentTouchesBBoxTs as segmentTouchesBBox,
} from "@rodeo.build/geom/geom";
import { pickMask, rectMask } from "@rodeo.build/geom/boundsIndex";
import { prefs } from "./prefs.ts";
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
  const near = candidatesOf(scene, layerId, p, tol, view);
  // a Space covers the walls it is kept to (its gross boundary runs to their middles), so under a
  // click on a wall the Space is passed over for the wall, and wins only where nothing else is
  let space: ObjectInfo | null = null;
  for (let i = objects.length - 1; i >= 0; i--) {
    if (!hitsObject(scene, view, objects[i], p, tol, accept, anyClass, near[i] === 1)) continue;
    if (objects[i].type !== PLUGIN_TYPE || scene.document?.pluginNameOf(objects[i].id) !== "Space") return objects[i];
    space ??= objects[i];
  }
  return space;
}

/** Vectorworks' plug-in object type (space/model.ts PLUGIN), under which a Space is named */
const PLUGIN_TYPE = 86;

/** Every drawable object under a screen point that a click could pick, topmost first, the layers in the order given. */
export function pickAllObjects(scene: Scene, view: View, screen: Pt, layerIds: readonly string[], accept?: (obj: ObjectInfo) => boolean): ObjectInfo[] {
  const p = view.toWorld(screen.x, screen.y);
  const tol = pickPx() / view.scale;
  const out: ObjectInfo[] = [];
  for (const layerId of layerIds) {
    const objects = scene.index(layerId).objects;
    const near = candidatesOf(scene, layerId, p, tol, view);
    for (let i = objects.length - 1; i >= 0; i--) if (hitsObject(scene, view, objects[i], p, tol, accept, false, near[i] === 1)) out.push(objects[i]);
  }
  return out;
}

/**
 * Per object of `layerId`, 1 where the click at `p` is not out of reach of its clip or its geometry's box (boundsIndex's
 * pickMask over scene.pickBounds). A light's mark is drawn round its point, a fixed size on screen, so it reaches further.
 */
function candidatesOf(scene: Scene, layerId: string, p: Pt, tol: number, view: View): ArrayLike<number> {
  const bounds = scene.pickBounds(layerId);
  return pickMask(bounds.boxes, bounds.flags, p.x, p.y, tol, tol + LIGHT_RING_PX / view.scale, bounds.key);
}

/**
 * Whether a click at world point `p`, `tol` away at most, hits `obj`. `near` is the bounds pass's answer (candidatesOf): a
 * viewport's contents are cropped to its box, and a shape is hit only within its box, so out of reach is a miss.
 */
function hitsObject(
  scene: Scene,
  view: View,
  obj: ObjectInfo,
  p: Pt,
  tol: number,
  accept: ((obj: ObjectInfo) => boolean) | undefined,
  anyClass: boolean,
  near: boolean,
): boolean {
  if ((!obj.shape && !obj.planLines) || !(anyClass ? scene.isClassVisible(obj.classIndex) : scene.isClassPickable(obj.classIndex)) || scene.isHidden(obj) || scene.isLocked(obj)) return false;
  if (accept && !accept(obj)) return false;
  if (!near) return false;
  if (!obj.shape) return obj.planLines !== undefined && onPlanLines(obj.planLines, obj.planPlace, p, tol);
  const geom = scene.geometry(obj);
  if (!geom) return false;
  // a light object's mark is drawn round its point, a fixed size on screen
  const reach = obj.shape.kind === "light" ? tol + LIGHT_RING_PX / view.scale : tol;
  return hitsShape(obj, geom, p, reach);
}

/** Whether `p` is within `tol` of the lines Top/Plan draws of a mesh, in pairs of points. */
function onPlanLines(lines: Float64Array, m: Affine | undefined, p: Pt, tol: number): boolean {
  // a symbol's mesh's lines are its own, placed by the instance (planPlace)
  const x = (i: number): number => (m ? m.a * lines[i] + m.c * lines[i + 1] + m.e : lines[i]);
  const y = (i: number): number => (m ? m.b * lines[i - 1] + m.d * lines[i] + m.f : lines[i]);
  for (let i = 0; i + 3 < lines.length; i += 4) {
    const [ax, ay] = [x(i), y(i + 1)];
    const [dx, dy] = [x(i + 2) - ax, y(i + 3) - ay];
    const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(ax + t * dx - p.x, ay + t * dy - p.y) <= tol) return true;
  }
  return false;
}

/**
 * The plan viewport (or design-layer viewport) whose box holds a screen point, topmost first, or
 * null. The layers a viewport shows are drawn live rather than being objects of its layer, so a
 * click on them picks the viewport.
 */
export function pickViewport(scene: Scene, view: View, screen: Pt, layerIds: readonly string[]): ObjectInfo | null {
  const p = view.toWorld(screen.x, screen.y);
  for (const layerId of layerIds) {
    const views = scene.viewports(layerId);
    for (let i = views.length - 1; i >= 0; i--) {
      if (outside(p, views[i].clip, 0)) continue;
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

function hitsShape(obj: ObjectInfo, geom: Geom, p: Pt, tol: number): boolean {
  const shape = geom.source;
  if (shape.kind === "text" || shape.kind === "image") {
    const b = geom.bbox;
    return !!b && p.x >= b.x0 - tol && p.x <= b.x1 + tol && p.y >= b.y0 - tol && p.y <= b.y1 + tol;
  }
  if (shape.kind === "locus" || shape.kind === "light") {
    const q = shape.points[0];
    return !!q && Math.hypot(p.x - q.x, p.y - q.y) <= tol;
  }
  let pts: readonly Pt[];
  if (shape.kind === "arc") {
    const c = shape.center;
    if (!c || shape.rx === undefined) return false;
    pts = ellipsePoints(c, shape.rx, shape.ry ?? shape.rx, shape.startAngle ?? 0, shape.sweepAngle ?? 360, ARC_STEPS);
  } else {
    pts = shape.points;
  }
  const closed = isClosedShape(shape);
  if (distToPolyline(p, pts, closed) <= tol) return true;
  const filled = obj.attrs !== null && obj.attrs.fillPattern !== 0;
  return closed && filled && pts.length > 2 && pointInPolygon(p, pts);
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
  for (const e of scene.topLevelEntries(layerId, scope)) {
    if (!e.visible || !e.bbox || !bboxIntersects(e.bbox, around)) continue;
    const hit = crossing ? bboxTouchesPolygon(e.bbox, poly) : bboxInPolygon(e.bbox, poly);
    if (hit) out.push(e.id);
  }
  return withOpenings(scene, layerId, scope, out, (b) => bboxIntersects(b, around) && (crossing ? bboxTouchesPolygon(b, poly) : bboxInPolygon(b, poly)));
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

/** Whether an edge of the closed polygon `poly` touches `box`. */
function edgeTouches(box: BBox, poly: readonly Pt[]): boolean {
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (segmentTouchesBBox(poly[j], poly[i], box)) return true;
  }
  return false;
}

/** All of `box` inside `poly`: its corners are, and no edge of a concave polygon cuts in. */
function bboxInPolygon(box: BBox, poly: readonly Pt[]): boolean {
  return corners(box).every((c) => pointInPolygon(c, poly)) && !edgeTouches(box, poly);
}

/** `box` and `poly` overlap: an edge touches the box, or the polygon holds it whole. */
function bboxTouchesPolygon(box: BBox, poly: readonly Pt[]): boolean {
  return edgeTouches(box, poly) || pointInPolygon({ x: box.x0, y: box.y0 }, poly);
}
