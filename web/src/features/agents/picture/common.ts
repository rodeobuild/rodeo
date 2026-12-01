// What the picture tool's actions share (features/agents/pictureTool.ts and the files beside this
// one): reading its arguments, the canvas, and the picture layers by id or name, and refusing a
// hidden or locked layer. Coordinates the agents give are canvas pixels: x right, y down, from the
// canvas's top-left.

import type { ObjectInfo, Pt } from "../../../core/index.ts";
import { hiddenObjects } from "../../../app/hiddenObjects.ts";
import { isLockedObject } from "../../../app/lockedObjects.ts";
import { store } from "../../../app/state.ts";
import type { Grid } from "../../../app/raster/imageMath.ts";
import { docCanvas, imageBox, layerImages, readRaster, targetImage, type DocCanvas } from "../../../app/raster/pixels.ts";
import { pickByName } from "../../../app/raster/scripted.ts";
import { rgbOf, type Raster, type Rgb } from "../../../app/raster/types.ts";

export type Args = Record<string, unknown>;

// ---- argument helpers ----------------------------------------------------------------

export function str(v: unknown, what: string): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${what} is needed`);
  return v.trim();
}

export function num(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} is a number`);
  return v;
}

export function optNum(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

export function oneOf(v: unknown, list: readonly string[], what: string): string {
  const s = str(v, what);
  if (!list.includes(s)) throw new Error(`${what} is one of ${list.join(", ")}`);
  return s;
}

export function pt(v: unknown, what: string): Pt {
  if (!Array.isArray(v) || v.length < 2) throw new Error(`${what} is [x, y]`);
  return { x: num(v[0], what), y: num(v[1], what) };
}

/** A rectangle argument [x0, y0, x1, y1] in canvas px, its corners put in order. */
export function rect4(v: unknown, what = "rect"): [number, number, number, number] {
  if (!Array.isArray(v) || v.length !== 4) throw new Error(`${what} is [x0, y0, x1, y1] in canvas px`);
  const [x0, y0, x1, y1] = v.map((n, i) => num(n, `${what} ${i + 1}`));
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

/** A colour argument as "#rrggbb". */
export function colourArg(v: unknown, what: string): Rgb {
  const s = str(v, what);
  if (!/^#?[0-9a-f]{6}$/i.test(s)) throw new Error(`${what} is a colour as "#rrggbb"`);
  return rgbOf(s);
}

export function json(v: unknown): string {
  return JSON.stringify(v);
}

export function roundPt(p: Pt): Pt {
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

/** Throws when no drawing is open. */
export function open(): void {
  if (!store.session) throw new Error("no drawing is open");
}

// ---- the canvas and the layers -----------------------------------------------------------

/** The canvas (the bottom picture's pixels and box); throws when there is none. */
export async function canvasOf(): Promise<DocCanvas> {
  const c = await docCanvas();
  if (!c) throw new Error("no canvas: use new_canvas or figure first");
  return c;
}

export function gridOf(c: DocCanvas): Grid {
  return { box: c.box, w: c.width, h: c.height };
}

/** The picture layers as the agents name them, bottom first: the bottom picture is "Background", an unnamed one "Layer n". */
export function layerList(): { id: string; name: string; obj: ObjectInfo }[] {
  return layerImages().map((obj, i) => ({ id: obj.id, name: obj.name || (i === 0 ? "Background" : `Layer ${i + 1}`), obj }));
}

/** The picture layer named by `key` (an id or a name); with none named, the selected one. */
export function layerArg(key: unknown): ObjectInfo {
  if (key === undefined || key === null || key === "") {
    const t = targetImage();
    if (!t) throw new Error("no layer selected: name one, or select_layer first");
    return t;
  }
  return pickByName(layerList(), str(key, "layer"), "layer").obj;
}

/** A layer's name as the agents see it. */
export function layerName(obj: ObjectInfo): string {
  return layerList().find((l) => l.id === obj.id)?.name ?? obj.name ?? obj.id;
}

/** Throws when a picture layer can't be changed: hidden, or locked. */
export function writable(obj: ObjectInfo): void {
  const name = layerName(obj);
  if (hiddenObjects().has(obj.id)) throw new Error(`layer ${name} is hidden: set_layer hidden false first`);
  if (isLockedObject(store.session?.doc, obj)) throw new Error(`layer ${name} is locked: set_layer locked false first`);
}

/** A picture layer's grid (its box and pixel size) and its pixels, read as a copy. */
export async function gridOfLayer(obj: ObjectInfo): Promise<{ grid: Grid; raster: Raster }> {
  const raster = await readRaster(obj);
  return { grid: { box: imageBox(obj), w: raster.width, h: raster.height }, raster };
}
