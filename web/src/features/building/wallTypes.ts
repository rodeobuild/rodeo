// Wall types: named build-ups of layers that straight walls are made of ("Brick Cavity Wall": brick,
// insulated cavity, blockwork, plaster), each layer a material and a thickness that may stop short of
// the wall's top or run below its foot. A wall of a type is one of Rodeo's plain walls with a solid
// and a plan band for each layer (packages/vwx/src/wallLayers.ts), so it joins, splits and takes doors and
// windows as any wall does. The drawing keeps its types (as JSON with its other Rodeo data) and each
// such wall keeps its type's name and layers in a "Rodeo Wall" record, which schedules can read.
// Nothing here touches the window: the editor's side is wallTypesUi.ts.

import { plainWallTemplate, type EditSession, type WallTemplate } from "@rodeo.build/vwx";
import { layersThickness, parseLayers, type Layer } from "./layers.ts";
import { materialOf } from "./materials.ts";
import { WALL_BUILD_UPS } from "./wallBuildUps.ts";

export interface WallType {
  readonly name: string;
  /** its build-up, as layers.ts reads it: the first layer on the left of the way the wall is drawn */
  readonly layers: string;
}

/** The record a wall of a type carries. */
export const WALL_RECORD = "Rodeo Wall";
const TYPE = "Type";
const LAYERS = "Layers";
const SIDE = "Side";
/** Which side of the way a wall is drawn its first layer (its outside) is on. */
export type WallSide = "Left" | "Right";
/** a wall whose layers were edited on their own */
export const CUSTOM = "Custom";

/** The types a drawing starts with. */
export const STARTING_TYPES: readonly WallType[] = WALL_BUILD_UPS.map((b) => ({ name: b.label, layers: b.layers }));

/**
 * The template of a wall `height` high made of `layers`, the first of them on `side` of the way the
 * wall is drawn; null when the text names no layer.
 */
export function templateOf(layers: string, height: number, side: WallSide = "Left"): string | null {
  const parsed = parseLayers(layers);
  if (!parsed.length || !(height > 0)) return null;
  // a plain wall's layers run from its left
  if (side === "Right") parsed.reverse();
  return plainWallTemplate(
    height,
    parsed.map((l: Layer) => ({ color: materialOf(l.material).color, thickness: l.thickness, topOffset: l.topOffset, bottomOffset: l.bottomOffset })),
  );
}

/** A type as the Wall tool and Object Info list it. */
export function wallTemplateOf(type: WallType, height: number): WallTemplate | null {
  const id = templateOf(type.layers, height);
  if (!id) return null;
  const thickness = layersThickness(parseLayers(type.layers));
  return { id, style: type.name, thickness, height, faces: [-thickness / 2, thickness / 2] };
}

/** The type and layers wall `id` carries, or null when it isn't a wall of a type. */
export function wallTypeOf(s: EditSession, id: string): { name: string; layers: string; side: WallSide; format: number } | null {
  const rec = s.doc.records(id).find((r) => r.name === WALL_RECORD && !r.parametric);
  if (!rec) return null;
  const value = (field: string): string => String(rec.fields.find((f) => f.name === field)?.value ?? "");
  return value(LAYERS) ? { name: value(TYPE) || CUSTOM, layers: value(LAYERS), side: value(SIDE) === "Right" ? "Right" : "Left", format: rec.format } : null;
}

/** Marks wall `id` as a wall of `type`, its first layer on `side`, within the caller's batch. */
export function markWall(s: EditSession, id: string, type: WallType, side: WallSide = "Left"): void {
  const had = wallTypeOf(s, id);
  if (had) {
    if (had.name !== type.name) s.setRecordField(id, had.format, TYPE, type.name);
    if (had.layers !== type.layers) s.setRecordField(id, had.format, LAYERS, type.layers);
    if (had.side !== side) s.setRecordField(id, had.format, SIDE, side);
    return;
  }
  const format =
    s.doc.recordFormats().find((f) => f.name === WALL_RECORD)?.format ??
    s.createRecordFormat(WALL_RECORD, [
      { name: TYPE, kind: "text", value: "" },
      { name: LAYERS, kind: "text", value: "" },
      { name: SIDE, kind: "text", value: "Left" },
    ]);
  s.attachRecords([{ id, format, fields: { [TYPE]: type.name, [LAYERS]: type.layers, [SIDE]: side } }]);
}

/** Wall `id` is no longer a wall of a type, within the caller's batch. */
export function unmarkWall(s: EditSession, id: string): void {
  const had = wallTypeOf(s, id);
  if (had) s.detachRecord([id], had.format);
}

/** Something to do to a wall of a type once it is made (its layers' textures): each layer's group in the wall, and the layers in the same order. */
export type WallDresser = (s: EditSession, id: string, groups: readonly string[], layers: readonly Layer[]) => void;
const wallDressers: WallDresser[] = [];
export function registerWallDresser(fn: WallDresser): void {
  wallDressers.push(fn);
}

/** Runs the wall dressers on wall `id`, when it is a wall of a type whose layers each have their group. Within the caller's batch. */
export function dressWall(s: EditSession, id: string): void {
  if (!wallDressers.length) return;
  const type = wallTypeOf(s, id);
  const layerId = s.doc.object(id)?.layerId;
  if (!type || !layerId) return;
  const layers = parseLayers(type.layers);
  // the groups run from the wall's left, as its plain wall was made
  if (type.side === "Right") layers.reverse();
  const groups = s.doc.objects(layerId).filter((o) => o.parentId === id && o.type === 11).map((o) => o.id);
  if (groups.length !== layers.length) return;
  for (const dress of wallDressers) dress(s, id, groups, layers);
}

/** The doors, windows and symbols set in wall `id`, with where each stands. */
function insertsOf(s: EditSession, id: string): { id: string; at: { x: number; y: number } }[] {
  const layerId = s.doc.object(id)?.layerId;
  if (!layerId) return [];
  const out: { id: string; at: { x: number; y: number } }[] = [];
  for (const o of s.doc.objects(layerId)) {
    if (o.parentId !== id || !o.insertion) continue;
    if (s.wallInsertPlace(o.id)?.wall === id) out.push({ id: o.id, at: o.insertion });
  }
  return out;
}

/**
 * Gives straight wall `id` the template `template` in its place, the doors, windows and symbols set
 * in it kept where they stand, facing as they did: they wait in a wall laid along the same line
 * while the style changes, since a wall holding any can't change style. The new wall's id. Within
 * the caller's batch.
 */
export function restyleWall(s: EditSession, id: string, template: string): string {
  const w = s.doc.wall(id);
  const layerId = s.doc.object(id)?.layerId;
  if (!w || !layerId) throw new Error("That isn't a straight wall.");
  const inserts = insertsOf(s, id);
  if (!inserts.length) return s.setWallStyle(id, template);
  const holder = s.addWall(layerId, w.start, w.end, `plain-wall:${w.thickness}:${w.top - w.bottom}`, s.doc.object(id)?.classIndex);
  // as high above the layer as the wall: a door keeps its height above the foot
  if (w.bottom !== 0) s.setWallHeights(holder, w.bottom, w.top);
  for (const o of inserts) s.moveWallInsertTo(o.id, holder, o.at);
  const next = s.setWallStyle(id, template);
  for (const o of inserts) s.moveWallInsertTo(o.id, next, o.at);
  s.deleteObjects([holder]);
  return next;
}

/**
 * Makes wall `id` a wall of `type` (at the height it has), its first layer on `side` (the side it
 * has it on now, when left out), within the caller's batch; its id then.
 */
export function retypeWall(s: EditSession, id: string, type: WallType, side?: WallSide): string {
  const w = s.doc.wall(id);
  if (!w) throw new Error("That isn't a straight wall.");
  const on = side ?? wallTypeOf(s, id)?.side ?? "Left";
  const template = templateOf(type.layers, w.top - w.bottom, on);
  if (!template) throw new Error('A wall needs a layer: a name, a material and a thickness, such as "Brick | Brick Red | 102".');
  const next = restyleWall(s, id, template);
  markWall(s, next, type, on);
  dressWall(s, next);
  return next;
}

/** Every wall of the drawing that is of type `name`. */
export function wallsOfType(s: EditSession, name: string): string[] {
  const out: string[] = [];
  for (const layer of s.doc.layers()) {
    if (layer.kind !== "design") continue;
    for (const o of s.doc.objects(layer.id)) if (s.doc.wall(o.id) && wallTypeOf(s, o.id)?.name === name) out.push(o.id);
  }
  return out;
}

/**
 * A type's layers changed (or its name): every wall of it is made again from them, within the
 * caller's batch. The walls' ids then, and how many couldn't follow (a join that can't be kept).
 */
export function updateWallsOfType(s: EditSession, was: string, type: WallType): { ids: string[]; failed: number } {
  const ids: string[] = [];
  let failed = 0;
  for (const id of wallsOfType(s, was)) {
    const had = wallTypeOf(s, id);
    if (had && had.layers === type.layers) {
      if (had.name !== type.name) markWall(s, id, type);
      ids.push(id);
      continue;
    }
    try {
      ids.push(retypeWall(s, id, type));
    } catch {
      failed++;
    }
  }
  return { ids, failed };
}

/**
 * A wall's sides swapped, so its first layer is on the other side: a wall of a type is made again
 * that way round (the way it is drawn and what is set in it stay); any other wall has its line turned
 * end for end. Within the caller's batch; its id then.
 */
export function flipWall(s: EditSession, id: string): string {
  const w = s.doc.wall(id);
  if (!w) throw new Error("That isn't a straight wall.");
  const type = wallTypeOf(s, id);
  if (type) return retypeWall(s, id, { name: type.name, layers: type.layers }, type.side === "Left" ? "Right" : "Left");
  s.setWallLine(id, w.end, w.start);
  return id;
}

/**
 * A run of walls that closes on itself has its outside on the left when drawn clockwise, as walls'
 * layers are listed. Drawn the other way round, the walls of a type among `ids` (in the order drawn)
 * are turned so their first layer still faces out. Within the caller's batch; the walls' ids then.
 */
export function faceOutward(s: EditSession, ids: readonly string[]): string[] {
  const lines = ids.map((id) => s.doc.wall(id));
  let area = 0;
  for (const w of lines) if (w) area += w.start.x * w.end.y - w.end.x * w.start.y;
  // counter-clockwise: the inside is on the left
  if (!(area > 0)) return [...ids];
  return ids.map((id) => {
    const type = wallTypeOf(s, id);
    return type && type.side === "Left" ? retypeWall(s, id, { name: type.name, layers: type.layers }, "Right") : id;
  });
}
