// Class graphic overrides of a sheet viewport: for a class the viewport lists, its objects draw in that
// viewport with the fill colour, pen colour, line weight and opacity set there, each one left off keeping
// the object's own. Vectorworks' bytes for these are not known yet (docs/formats/vwx.md), so Rodeo keeps
// them in a record of its own attached to the viewport object: one text field, one part per class,
// "key:fill,pen,weight,opacity", an empty value for each setting left off. The key is the class's name,
// percent-encoded and prefixed "=", so a copy into another drawing keeps its meaning; a bare number is a
// class index (the first form, read but no longer written). Colours are palette indices, the weight is in
// mils and the opacity in percent. Every writer (the screen, PDF, SVG) reads them here.
//
// Crop Visible is kept in the same text, as a part of its own ("crop"): the viewport's crop outline then
// draws on its sheet with the crop object's line. Which byte Vectorworks keeps it in for a sheet viewport
// is not known yet either.
import { bboxOfPoints } from "./geometry.ts";
import type { Attributes, ObjectInfo, VwxDocument } from "./types.ts";

/** What a viewport sets for one class; a setting left out (undefined) keeps the object's own. */
export interface ClassGraphic {
  /** palette index of the fill colour */
  fill?: number;
  /** palette index of the pen colour */
  pen?: number;
  /** line weight, mils */
  weight?: number;
  /** opacity of the fill and the pen, percent */
  opacity?: number;
}

/** A viewport's overrides, by class index in the drawing they are read in. */
export type Graphics = ReadonlyMap<number, ClassGraphic>;

/** The record format a sheet viewport keeps its class overrides in (Rodeo's own). */
export const VIEWPORT_GRAPHICS_FORMAT = "Rodeo Viewport Overrides";

/** Rodeo's own record formats that are storage, not something a user sees or attaches: kept out of the record lists. */
export const INTERNAL_RECORD_FORMATS: ReadonlySet<string> = new Set([VIEWPORT_GRAPHICS_FORMAT]);

const FIELD = "Classes";
const NONE: Graphics = new Map();
/** the part of the stored text that says the crop is visible */
const CROP_PART = "crop";
/** a polygon object */
const POLYGON = 5;
const VIEWPORT = 122;

/** True when a record format is Rodeo's own storage (INTERNAL_RECORD_FORMATS). */
export function isInternalRecord(name: string): boolean {
  return INTERNAL_RECORD_FORMATS.has(name);
}

/** True when a class graphic sets at least one of its four settings. */
export function graphicIsSet(g: ClassGraphic): boolean {
  return g.fill !== undefined || g.pen !== undefined || g.weight !== undefined || g.opacity !== undefined;
}

const isIndex = (n: number): boolean => Number.isInteger(n) && n >= 0;
const isWeight = (n: number): boolean => n >= 0;
const isOpacity = (n: number): boolean => n >= 0 && n <= 100;

/** A number of a record's text: undefined when left off, null when it is not a valid value. */
function valueOf(text: string, valid: (n: number) => boolean): number | undefined | null {
  if (text === "") return undefined;
  const n = Number(text);
  return Number.isFinite(n) && valid(n) ? n : null;
}

/** One stored part: the class it is for (by name, or by index in a record written before names), and its settings. */
export interface StoredGraphic {
  name?: string;
  index?: number;
  graphic: ClassGraphic;
}

/**
 * The text a viewport's overrides are stored as, classes in index order by name, after its Crop Visible when that is
 * on. A class with nothing set, or with no name in the drawing (`nameOf`), is left out.
 */
export function encodeGraphics(graphics: Graphics, nameOf: (index: number) => string | undefined, cropVisible = false): string {
  const parts: string[] = cropVisible ? [CROP_PART] : [];
  for (const cls of [...graphics.keys()].sort((a, b) => a - b)) {
    const g = graphics.get(cls)!;
    const name = nameOf(cls);
    if (!graphicIsSet(g) || name === undefined) continue;
    const at = (n: number | undefined): string => (n === undefined ? "" : String(n));
    parts.push(`=${encodeURIComponent(name)}:${at(g.fill)},${at(g.pen)},${at(g.weight)},${at(g.opacity)}`);
  }
  return parts.join(";");
}

/** The overrides a stored text holds, by name or by index. A damaged part is skipped; the rest still apply. */
export function decodeGraphics(text: string): StoredGraphic[] {
  const out: StoredGraphic[] = [];
  for (const part of text.split(";")) {
    const m = /^(=[^:]*|\d+):([^,]*),([^,]*),([^,]*),([^,]*)$/.exec(part.trim());
    if (!m) continue;
    const fill = valueOf(m[2], isIndex);
    const pen = valueOf(m[3], isIndex);
    const weight = valueOf(m[4], isWeight);
    const opacity = valueOf(m[5], isOpacity);
    if (fill === null || pen === null || weight === null || opacity === null) continue;
    // only the settings that are there: a setting left off has no key
    const graphic: ClassGraphic = {};
    if (fill !== undefined) graphic.fill = fill;
    if (pen !== undefined) graphic.pen = pen;
    if (weight !== undefined) graphic.weight = weight;
    if (opacity !== undefined) graphic.opacity = opacity;
    if (!graphicIsSet(graphic)) continue;
    const key = m[1];
    let name: string | undefined;
    let index: number | undefined;
    if (key.startsWith("=")) {
      try {
        name = decodeURIComponent(key.slice(1));
      } catch {
        continue;
      }
    } else {
      index = Number(key);
    }
    out.push(name !== undefined ? { name, graphic } : { index, graphic });
  }
  return out;
}

/** The record of the viewport `id` that holds its overrides, as its text; null when there is none. */
export function storedText(doc: VwxDocument, id: string): string | null {
  const rec = doc.records(id).find((r) => !r.parametric && r.name === VIEWPORT_GRAPHICS_FORMAT);
  const text = rec?.fields.find((f) => f.name === FIELD)?.value;
  return typeof text === "string" ? text : null;
}

const cache = new WeakMap<VwxDocument, { rev: number; byId: Map<string, Graphics> }>();

/**
 * The overrides of viewport `id` in `doc`, by the class index each name has in this drawing; a class the
 * drawing does not have is left out. Read again after each change (the revision keeps the cache honest).
 */
export function graphicsOf(doc: VwxDocument, id: string): Graphics {
  const rev = doc.revision();
  let c = cache.get(doc);
  if (!c || c.rev !== rev) {
    c = { rev, byId: new Map() };
    cache.set(doc, c);
  }
  let g = c.byId.get(id);
  if (!g) {
    const text = storedText(doc, id);
    if (text === null || text === "") g = NONE;
    else {
      const byName = new Map(doc.classes().map((k): [string, number] => [k.name, k.index]));
      const out = new Map<number, ClassGraphic>();
      for (const s of decodeGraphics(text)) {
        const index = s.name !== undefined ? byName.get(s.name) : s.index;
        if (index !== undefined) out.set(index, s.graphic);
      }
      g = out.size ? out : NONE;
    }
    c.byId.set(id, g);
  }
  return g;
}

/** Whether viewport `id` draws its crop's outline on the sheet (Crop Visible). */
export function cropVisible(doc: VwxDocument, id: string): boolean {
  return (storedText(doc, id) ?? "").split(";").includes(CROP_PART);
}

const frames = new WeakMap<VwxDocument, { rev: number; byLayer: Map<string, readonly ObjectInfo[]> }>();

/**
 * The crop outlines a sheet draws: one unfilled polygon for each of its viewports with Crop Visible on and a crop, in
 * sheet points, with the crop object's line. The writers draw them over the rest of the sheet; they are not objects of it.
 */
export function cropFrames(doc: VwxDocument, layerId: string): readonly ObjectInfo[] {
  const rev = doc.revision();
  let c = frames.get(doc);
  if (!c || c.rev !== rev) {
    c = { rev, byLayer: new Map() };
    frames.set(doc, c);
  }
  let out = c.byLayer.get(layerId);
  if (!out) {
    out = doc.recordFormats().some((f) => f.name === VIEWPORT_GRAPHICS_FORMAT) ? framesOf(doc, layerId) : [];
    c.byLayer.set(layerId, out);
  }
  return out;
}

function framesOf(doc: VwxDocument, layerId: string): ObjectInfo[] {
  return doc.objects(layerId).flatMap((o): ObjectInfo[] => {
    if (o.type !== VIEWPORT || o.parentId !== null || !cropVisible(doc, o.id)) return [];
    const points = [...(doc.viewport(o.id)?.crop ?? [])];
    const attrs = doc.viewportCropAttrs?.(o.id);
    const bbox = bboxOfPoints(points);
    if (!bbox || !attrs) return [];
    return [
      {
        id: `${o.id}:crop`,
        type: POLYGON,
        typeName: "Polygon",
        kind: "polygon",
        layerId,
        parentId: null,
        classIndex: o.classIndex,
        className: o.className,
        shape: { kind: "polygon", points, closed: true, bbox },
        attrs: { ...attrs, fillPattern: 0 },
      },
    ];
  });
}

/**
 * True when any sheet viewport of the drawing has class overrides or a visible crop (the drawing's writers then draw
 * them themselves).
 */
export function hasViewportGraphics(doc: VwxDocument): boolean {
  if (!doc.recordFormats().some((f) => f.name === VIEWPORT_GRAPHICS_FORMAT)) return false;
  for (const layer of doc.layers()) {
    if (layer.kind !== "sheet") continue;
    if (cropFrames(doc, layer.id).length > 0) return true;
    for (const vp of doc.viewports(layer.id)) if (graphicsOf(doc, vp.id).size > 0) return true;
  }
  return false;
}

/** The attributes an override gives an object of its class: the colours as palette indices, the weight and opacity as they are. */
export function graphicAttrs(attrs: Attributes | null, g: ClassGraphic): Attributes | null {
  if (!attrs) return attrs;
  const a: Attributes = { ...attrs };
  if (g.fill !== undefined) {
    a.fillFore = g.fill;
    a.fillBack = g.fill;
  }
  if (g.pen !== undefined) a.penFore = g.pen;
  if (g.weight !== undefined) a.lineWeight = g.weight;
  if (g.opacity !== undefined) {
    a.fillOpacity = g.opacity;
    a.penOpacity = g.opacity;
  }
  return a;
}

/** `obj` as an override of its class draws it: a copy with its attributes changed (the object itself is not touched). */
export function withGraphic(obj: ObjectInfo, g: ClassGraphic): ObjectInfo {
  return obj.attrs ? { ...obj, attrs: graphicAttrs(obj.attrs, g)! } : obj;
}
