// The app's entry to a sheet viewport's class graphic overrides. The logic that reads and draws them is in
// the vwx package (@rodeo.build/vwx/viewportGraphics), where the screen, PDF and SVG writers all use it.
// What is here is the edit: storing a viewport's overrides in its record, one undo step per change.
import type { ClipboardData, EditSession } from "@rodeo.build/vwx";
import { cropVisible, encodeGraphics, graphicsOf, VIEWPORT_GRAPHICS_FORMAT, type ClassGraphic, type Graphics } from "@rodeo.build/vwx/viewportGraphics";

export { cropFrames, cropVisible, graphicAttrs, graphicsOf, withGraphic, type ClassGraphic, type Graphics } from "@rodeo.build/vwx/viewportGraphics";

const FIELD = "Classes";

/** The record format's id in the drawing, or null when no viewport has overrides yet. */
function formatOf(s: EditSession): number | null {
  return s.doc.recordFormats().find((f) => f.name === VIEWPORT_GRAPHICS_FORMAT)?.format ?? null;
}

/**
 * Stores viewport `id`'s overrides, replacing what it had: the record format is made the first time, and
 * the record attached. Keyed by class name, so the overrides still apply in a drawing the viewport is copied into.
 * Call inside one edit (attempt) so it is one undo step.
 */
export function setGraphics(s: EditSession, id: string, graphics: Graphics): void {
  store(s, id, graphics, cropVisible(s.doc, id));
}

/**
 * Crop Visible: whether viewport `id` draws its crop's outline on the sheet. A viewport with no crop of its own is
 * cropped to its box, which becomes its crop, so there is an outline to draw. Call inside one edit (attempt).
 */
export function setCropVisible(s: EditSession, id: string, on: boolean): void {
  const info = s.doc.viewport(id);
  if (on && info && !info.crop) {
    const { x0, y0, x1, y1 } = info.box;
    s.setViewportCrop(id, [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
  }
  store(s, id, graphicsOf(s.doc, id), on);
}

function store(s: EditSession, id: string, graphics: Graphics, crop: boolean): void {
  const format = formatOf(s) ?? s.createRecordFormat(VIEWPORT_GRAPHICS_FORMAT, [{ name: FIELD, kind: "text", value: "" }]);
  if (!s.doc.records(id).some((r) => !r.parametric && r.name === VIEWPORT_GRAPHICS_FORMAT)) s.attachRecord([id], format);
  const names = new Map(s.doc.classes().map((k): [number, string] => [k.index, k.name]));
  s.setRecordField(id, format, FIELD, encodeGraphics(graphics, (i) => names.get(i), crop));
}

/**
 * Before a paste: a paste keeps an attached record only where its format is, so the overrides format is made in
 * the drawing when the copied objects carry it (a viewport copied into a drawing that has no overrides yet).
 */
export function prepareGraphicsPaste(s: EditSession, data: ClipboardData): void {
  if (formatOf(s) !== null || !data.records.some((r) => r.format === VIEWPORT_GRAPHICS_FORMAT)) return;
  s.createRecordFormat(VIEWPORT_GRAPHICS_FORMAT, [{ name: FIELD, kind: "text", value: "" }]);
}

/** The overrides with class `cls` set to `g` (or removed, when `g` sets nothing). A new map. */
export function withClass(graphics: Graphics, cls: number, g: ClassGraphic): Map<number, ClassGraphic> {
  const out = new Map(graphics);
  if (Object.values(g).some((v) => v !== undefined)) out.set(cls, g);
  else out.delete(cls);
  return out;
}

