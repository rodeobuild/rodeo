// Class graphic overrides of a sheet viewport: for a class the viewport lists, its objects draw in that
// viewport with the fill colour, pen colour, line weight and opacity set there. Each one left off keeps
// the object's own. Vectorworks' bytes for these are not known yet (docs/formats/vwx.md), so Rodeo keeps
// them in a record of its own attached to the viewport object: one text field, "class:fill,pen,weight,
// opacity;" per class, an empty part for each setting left off. Colours are palette indices (what the
// colour picker gives), the weight is in mils and the opacity in percent.
import type { EditSession, StyleOverride, VwxDocument } from "@rodeo.build/vwx";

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

/** A viewport's overrides, by class index. */
export type Graphics = ReadonlyMap<number, ClassGraphic>;

export const GRAPHICS_FORMAT = "Rodeo Viewport Overrides";
const FIELD = "Classes";
const NONE: Graphics = new Map();

const hasAny = (g: ClassGraphic): boolean => g.fill !== undefined || g.pen !== undefined || g.weight !== undefined || g.opacity !== undefined;

/** A number of a record's text, or undefined when it is left off; null when it is not a valid value. */
function valueOf(text: string, valid: (n: number) => boolean): number | undefined | null {
  if (text === "") return undefined;
  const n = Number(text);
  return Number.isFinite(n) && valid(n) ? n : null;
}

const isIndex = (n: number): boolean => Number.isInteger(n) && n >= 0;
const isWeight = (n: number): boolean => n >= 0;
const isOpacity = (n: number): boolean => n >= 0 && n <= 100;

/** The text a viewport's overrides are stored as, classes in order; a class with nothing set is left out. */
export function encodeGraphics(graphics: Graphics): string {
  const parts: string[] = [];
  for (const cls of [...graphics.keys()].sort((a, b) => a - b)) {
    const g = graphics.get(cls)!;
    if (!hasAny(g)) continue;
    const at = (n: number | undefined): string => (n === undefined ? "" : String(n));
    parts.push(`${cls}:${at(g.fill)},${at(g.pen)},${at(g.weight)},${at(g.opacity)}`);
  }
  return parts.join(";");
}

/** The overrides a stored text holds. A damaged part is skipped; the rest still apply. */
export function decodeGraphics(text: string): Map<number, ClassGraphic> {
  const out = new Map<number, ClassGraphic>();
  for (const part of text.split(";")) {
    const m = /^(\d+):([^,]*),([^,]*),([^,]*),([^,]*)$/.exec(part.trim());
    if (!m) continue;
    const fill = valueOf(m[2], isIndex);
    const pen = valueOf(m[3], isIndex);
    const weight = valueOf(m[4], isWeight);
    const opacity = valueOf(m[5], isOpacity);
    if (fill === null || pen === null || weight === null || opacity === null) continue;
    const g: ClassGraphic = { fill, pen, weight, opacity };
    if (hasAny(g)) out.set(Number(m[1]), g);
  }
  return out;
}

/** The format's id in the drawing, or null when no viewport has overrides yet. */
export function graphicsFormat(doc: VwxDocument): number | null {
  return doc.recordFormats().find((f) => f.name === GRAPHICS_FORMAT)?.format ?? null;
}

const cache = new WeakMap<VwxDocument, { rev: number; byId: Map<string, Graphics> }>();

/** The overrides of viewport `id` (none when it has any, or the record is not there). Read again after each change to the drawing. */
export function graphicsOf(doc: VwxDocument, id: string): Graphics {
  const rev = doc.revision();
  let c = cache.get(doc);
  if (!c || c.rev !== rev) {
    c = { rev, byId: new Map() };
    cache.set(doc, c);
  }
  let g = c.byId.get(id);
  if (!g) {
    const rec = doc.records(id).find((r) => !r.parametric && r.name === GRAPHICS_FORMAT);
    const text = rec?.fields.find((f) => f.name === FIELD)?.value;
    g = typeof text === "string" && text !== "" ? decodeGraphics(text) : NONE;
    c.byId.set(id, g);
  }
  return g;
}

/**
 * What an override sets on an object of its class, as the drawing takes it: the colours as CSS (through
 * `colour`, the palette's), the weight and opacity as the object's attributes. Only what is set appears.
 */
export function graphicPatch(
  g: ClassGraphic,
  colour: (index: number) => string,
): { attrs: { lineWeight?: number; fillOpacity?: number; penOpacity?: number }; style: StyleOverride } {
  const attrs: { lineWeight?: number; fillOpacity?: number; penOpacity?: number } = {};
  const style: StyleOverride = {};
  if (g.fill !== undefined) {
    const c = colour(g.fill);
    style.fillFore = c;
    style.fillBack = c;
  }
  if (g.pen !== undefined) style.pen = colour(g.pen);
  if (g.weight !== undefined) attrs.lineWeight = g.weight;
  if (g.opacity !== undefined) {
    attrs.fillOpacity = g.opacity;
    attrs.penOpacity = g.opacity;
  }
  return { attrs, style };
}

/**
 * Stores viewport `id`'s overrides, replacing what it had: the record format is made the first time, and
 * the record attached. Call inside one edit (attempt) so it is one undo step.
 */
export function setGraphics(s: EditSession, id: string, graphics: Graphics): void {
  const format = graphicsFormat(s.doc) ?? s.createRecordFormat(GRAPHICS_FORMAT, [{ name: FIELD, kind: "text", value: "" }]);
  if (!s.doc.records(id).some((r) => !r.parametric && r.name === GRAPHICS_FORMAT)) s.attachRecord([id], format);
  s.setRecordField(id, format, FIELD, encodeGraphics(graphics));
}

/** The overrides with class `cls` set to `g` (or removed, when `g` sets nothing). A new map. */
export function withClass(graphics: Graphics, cls: number, g: ClassGraphic): Map<number, ClassGraphic> {
  const out = new Map(graphics);
  if (hasAny(g)) out.set(cls, g);
  else out.delete(cls);
  return out;
}
