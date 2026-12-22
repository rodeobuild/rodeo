// The Color Sampler Tool's data: where its samplers are, saved with the drawing on the canvas picture
// (the bottom picture of the active layer) in a "Photoshop Color Samplers" record, and the readings
// the samplers and the Info panel take from the pictures. Samplers are kept as drawing points, so the
// overlay can draw them without decoding a picture. Also the record helper the Count Tool uses.

import type { EditSession, ObjectInfo, Pt, RecordFieldSpec, RecordValue } from "@rodeo.build/vwx";
import { onDrawingClosed } from "../../ext.ts";
import { store } from "../../state.ts";
import { imageBox, layerImages, readRaster, targetImage, toPixel, toWorld } from "../pixels.ts";
import type { Raster, Rgb } from "@rodeo.build/raster/types";
import { averageAt, over, pixelAt, type Rgba, sideOf } from "@rodeo.build/raster/measure/samplerMath";

/** The record format the samplers are saved in, and its one field. */
export const SAMPLER_FORMAT = "Photoshop Color Samplers";
export const SAMPLER_FIELDS: readonly RecordFieldSpec[] = [{ name: "Samplers", kind: "text", value: "[]" }];

/** Which pictures a reading takes its colour from: the picture in front, or every layer's, as one. */
export type SampleLayers = "current" | "all";

/** The Sample Size and Sample options the tool and the Info panel share, remembered in this browser. */
export const sampleOptions: { size: string; layers: SampleLayers } = { size: "point", layers: "current" };
const OPTIONS_KEY = "openvwx.measure.sampler";

/** Reads the remembered options (the defaults when there are none). */
export function loadSampleOptions(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "null") as { size?: unknown; layers?: unknown } | null;
    if (saved && typeof saved.size === "string") sampleOptions.size = saved.size;
    if (saved && (saved.layers === "current" || saved.layers === "all")) sampleOptions.layers = saved.layers;
  } catch {
    // no storage: the defaults
  }
}

/** Remembers the options for next time, and tells whoever shows the readings (the Info panel) they changed. */
export function saveSampleOptions(): void {
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(sampleOptions));
  } catch {
    // kept for this session only
  }
  for (const fn of optionListeners) fn();
}

/** Who wants to know when the Sample Size or Sample option changes. */
const optionListeners = new Set<() => void>();

/** Calls `fn` whenever the sample options change. */
export function onSampleOptions(fn: () => void): void {
  optionListeners.add(fn);
}

/** The canvas picture: the bottom picture of the active layer, or null when there is none. */
export function canvasObject(): ObjectInfo | null {
  return layerImages()[0] ?? null;
}

/** A picture's box, its size in pixels and its pixels, or null when it cannot be read. */
export interface Grid {
  readonly box: ReturnType<typeof imageBox>;
  readonly w: number;
  readonly h: number;
  readonly raster: Raster;
}

/** A picture's grid: its box in the drawing, its pixels and their size. Null when it cannot be read. */
export async function gridOf(obj: ObjectInfo): Promise<Grid | null> {
  if (!obj.shape || obj.shape.kind !== "image") return null;
  try {
    const raster = await pictureOf(obj);
    return { box: imageBox(obj), w: raster.width, h: raster.height, raster };
  } catch {
    return null;
  }
}

/** The samplers saved on the canvas picture `obj`, as drawing points (none when it has no record). */
export function samplersOn(obj: ObjectInfo | null): Pt[] {
  if (!obj) return [];
  const doc = store.session?.doc;
  if (!doc) return [];
  const rec = doc.records(obj.id).find((r) => r.name === SAMPLER_FORMAT);
  const raw = rec?.fields.find((f) => f.name === "Samplers")?.value;
  if (typeof raw !== "string") return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter((p): p is Pt => !!p && typeof p.x === "number" && typeof p.y === "number")
      .map((p) => ({ x: p.x, y: p.y }));
  } catch {
    return [];
  }
}

/**
 * Sets the fields of a record named `name` on object `id` (a new format made with `spec` if the
 * drawing has none), attaching the record when the object has none. Call inside one undo step.
 */
export function setRecordOn(s: EditSession, id: string, name: string, spec: readonly RecordFieldSpec[], fields: Readonly<Record<string, RecordValue>>): void {
  const format = s.doc.recordFormats().find((f) => f.name === name)?.format ?? s.createRecordFormat(name, [...spec]);
  const has = s.doc.records(id).some((r) => r.name === name);
  if (has) s.setRecordFields(format, [{ id, fields }]);
  else s.attachRecords([{ id, format, fields }]);
}

/** Saves the samplers on the canvas picture `id` (drawing points). Call inside one undo step. */
export function writeSamplers(s: EditSession, id: string, list: readonly Pt[]): void {
  setRecordOn(s, id, SAMPLER_FORMAT, SAMPLER_FIELDS, { Samplers: JSON.stringify(list.map((p) => ({ x: p.x, y: p.y }))) });
}

/** Decoded pictures by the shape they came from, the latest few kept (readings run on every pointer move). */
const pictures = new Map<object, Raster>();
const KEEP = 6;
onDrawingClosed(() => pictures.clear());

/** A picture's pixels, read once and kept while the picture stays the same. The caller must not change them. */
export async function pictureOf(obj: ObjectInfo): Promise<Raster> {
  const shape = obj.shape;
  if (!shape) throw new Error("no picture");
  const hit = pictures.get(shape);
  if (hit) return hit;
  const r = await readRaster(obj);
  pictures.set(shape, r);
  while (pictures.size > KEEP) pictures.delete(pictures.keys().next().value!);
  return r;
}

/** The pictures on the active layer whose box holds drawing point `p`, bottom first. */
export function coveringImages(p: Pt): ObjectInfo[] {
  return layerImages().filter((o) => {
    const b = imageBox(o);
    return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
  });
}

/** The picture a "Current Layer" reading takes: the selected picture when it covers `p`, else the one in front. */
export function pictureAt(p: Pt): ObjectInfo | null {
  const covering = coveringImages(p);
  const target = targetImage();
  if (target && covering.some((o) => o.id === target.id)) return target;
  return covering[covering.length - 1] ?? null;
}

/**
 * The colour a sampler (or the Info panel) reads at drawing point `p`, averaged over a `size` window
 * in the canvas picture's pixels. "current" reads the picture at `p` alone; "all" reads every picture
 * on the active layer laid one over another, and counts only the pixels something covers.
 * Null when nothing is there to read.
 */
export async function readingAt(p: Pt, layers: SampleLayers, size: string): Promise<Rgb | null> {
  const side = sideOf(size);
  if (layers === "current") {
    const obj = pictureAt(p);
    const grid = obj ? await gridOf(obj) : null;
    if (!grid) return null;
    const at = toPixel(grid.box, grid.w, grid.h, p);
    return averageAt(grid.raster, Math.floor(at.x), Math.floor(at.y), side);
  }
  const canvas = canvasObject();
  const cgrid = canvas ? await gridOf(canvas) : null;
  if (!cgrid) return null;
  const stack = new Map<string, Grid>();
  for (const o of layerImages()) {
    const g = await gridOf(o);
    if (g) stack.set(o.id, g);
  }
  const at = toPixel(cgrid.box, cgrid.w, cgrid.h, p);
  const half = Math.floor(side / 2);
  const cx = Math.floor(at.x);
  const cy = Math.floor(at.y);
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  for (let y = cy - half; y <= cy + half; y++) {
    if (y < 0 || y >= cgrid.h) continue;
    for (let x = cx - half; x <= cx + half; x++) {
      if (x < 0 || x >= cgrid.w) continue;
      const colour = compositeAt(toWorld(cgrid.box, cgrid.w, cgrid.h, x + 0.5, y + 0.5), stack);
      if (colour.a === 0) continue;
      sr += colour.r;
      sg += colour.g;
      sb += colour.b;
      n++;
    }
  }
  if (n === 0) return null;
  return { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n) };
}

/** The pictures laid over drawing point `world`, bottom first, as one colour with alpha. */
function compositeAt(world: Pt, stack: ReadonlyMap<string, Grid>): Rgba {
  let out: Rgba = { r: 0, g: 0, b: 0, a: 0 };
  for (const g of stack.values()) {
    const b = g.box;
    if (world.x < b.x0 || world.x > b.x1 || world.y < b.y0 || world.y > b.y1) continue;
    const at = toPixel(b, g.w, g.h, world);
    const px = pixelAt(g.raster, Math.floor(at.x), Math.floor(at.y));
    if (px) out = over(out, px);
  }
  return out;
}
