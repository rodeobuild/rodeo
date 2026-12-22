// An image object's pixels: read (decoded to a Raster), changed and saved back as one undo step,
// and mapped to and from the drawing. A Photoshop layer is an image object here: the bitmap tools
// paint on the one selected (the target), and a new pixel layer is a clear image the size of the
// document's canvas. Images draw upright (renderer.ts drawImage): pixel row 0 lies along the top of
// the object's box, so a pixel's y runs down while the drawing's runs up.

import { imageBytes, type BBox, type ObjectInfo, type Pt } from "@rodeo.build/vwx";
import { attempt, setSelection } from "../commands.ts";
import { appContext, onDrawingClosed } from "../ext.ts";
import { layerInfo, store } from "../state.ts";
import { endLive, showLive } from "./live.ts";
import { newRaster, type Raster } from "@rodeo.build/raster/types";

/** True when `obj` is an image object with a picture. */
export function isImage(obj: ObjectInfo | null | undefined): obj is ObjectInfo {
  const sh = obj?.shape;
  return !!sh && sh.kind === "image" && !!(sh.image || sh.heldImage) && !!sh.bbox;
}

/** An image object's box in the drawing. */
export function imageBox(obj: ObjectInfo): BBox {
  return obj.shape!.bbox!;
}

/** Where drawing point `p` falls in an image `w` × `h` pixels laid over `box`: pixel x and y, fractional (0.5 is a pixel's middle). */
export function toPixel(box: BBox, w: number, h: number, p: Pt): Pt {
  return { x: ((p.x - box.x0) / (box.x1 - box.x0)) * w, y: ((box.y1 - p.y) / (box.y1 - box.y0)) * h };
}

/** The drawing point of pixel position (x, y) in an image `w` × `h` pixels laid over `box`. */
export function toWorld(box: BBox, w: number, h: number, x: number, y: number): Pt {
  return { x: box.x0 + (x / w) * (box.x1 - box.x0), y: box.y1 - (y / h) * (box.y1 - box.y0) };
}

/**
 * The active design layer's scale (48 for 1:48), 1 for none: a picture is placed at 72 dpi on the
 * layer's paper (images.ts), so its resolution in Photoshop's sense is reckoned on paper too.
 */
export function layerScale(): number {
  const layer = store.activeLayerId ? layerInfo(store.activeLayerId) : undefined;
  return layer?.kind === "design" && layer.scale > 0 ? layer.scale : 1;
}

/** An image's resolution as Photoshop gives it, pixels per inch of paper: `w` pixels across `box` on the active layer. */
export function ppiOf(box: BBox, w: number): number {
  return w / ((box.x1 - box.x0) / layerScale() / 25.4);
}

/** The drawing units (mm) one pixel spans at `ppi` pixels per inch of paper on the active layer. */
export function mmPerPixel(ppi: number): number {
  return (25.4 / ppi) * layerScale();
}

/** Pixels per drawing unit (mm) across an image `w` pixels wide over `box`. */
export function density(box: BBox, w: number): number {
  return w / (box.x1 - box.x0);
}

/** Decoded pictures by the shape they came from (a changed object has a new shape), most recent last. */
const decoded = new Map<object, Raster>();
const KEEP = 4;
// (a closed drawing's go with it: each is a whole picture's pixels)
onDrawingClosed(() => decoded.clear());

/** Object `obj`'s picture as pixels, a copy the caller may change. Throws when it can't be read. */
export async function readRaster(obj: ObjectInfo): Promise<Raster> {
  const shape = obj.shape;
  if (!shape || shape.kind !== "image") throw new Error("not an image");
  let r = decoded.get(shape);
  if (!r) {
    const bytes = await imageBytes(shape);
    if (!bytes) throw new Error("its picture could not be read");
    r = await decode(new Blob([bytes as BlobPart], { type: shape.imageMime ?? "image/png" }));
    decoded.set(shape, r);
    while (decoded.size > KEEP) decoded.delete(decoded.keys().next().value!);
  }
  return { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) };
}

/** A picture file's pixels. */
export async function decode(blob: Blob): Promise<Raster> {
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  try {
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no 2D canvas");
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
    return { width: bmp.width, height: bmp.height, data: img.data };
  } finally {
    bmp.close();
  }
}

/** `r` as PNG bytes. */
export async function pngOf(r: Raster): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(r.width, r.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.width, r.height), 0, 0);
  // the blob comes back with a frame of the page: keep frames coming until it does, as an idle
  // page (a stroke ended, the pointer still) draws none and the stroke would wait to be saved
  let waiting = true;
  const tick = (): void => {
    if (waiting) requestAnimationFrame(tick);
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(tick);
  let blob: Blob;
  try {
    blob = await canvas.convertToBlob({ type: "image/png" });
  } finally {
    waiting = false;
  }
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Saves `r` as image object `id`'s picture, as one undo step named `label` ("Brush Tool",
 * "Levels"), over `box` (a new size or place: Canvas Size, Crop) or its own box. A live preview of
 * the object (live.ts) stays up until the new picture draws. False when it could not be saved.
 */
export async function commitRaster(id: string, r: Raster, label: string, box?: BBox): Promise<boolean> {
  const obj = store.session?.doc.object(id);
  if (!obj?.shape?.bbox) return false;
  const b = box ?? obj.shape.bbox;
  const bytes = await pngOf(r);
  const done = attempt(label, (s) =>
    s.setGeometry(id, { kind: "image", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, bytes, mime: "image/png", width: r.width, height: r.height }),
  );
  if (!done) {
    endLive(id, true);
    return false;
  }
  // the next read decodes what was just saved without decoding it again
  const after = store.session?.doc.object(id)?.shape;
  if (after) decoded.set(after, { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) });
  endLive(id);
  return true;
}

/** Shows `r` as object `id`'s picture while it is being changed (a dialog's preview, a stroke). */
export function preview(id: string, r: Raster): void {
  showLive(id, r);
}

/** The selected image object when exactly one object is selected and it is an image: the layer the bitmap tools work on. */
export function targetImage(): ObjectInfo | null {
  const doc = store.session?.doc;
  if (!doc || store.selection.size !== 1) return null;
  const obj = doc.object([...store.selection][0]);
  return isImage(obj) ? obj : null;
}

/** The image objects at the top level of the active layer, bottom first (the order they draw). */
export function layerImages(): ObjectInfo[] {
  const doc = store.session?.doc;
  const layer = store.activeLayerId;
  if (!doc || !layer) return [];
  return picturesIn(doc.objects(layer)).slice();
}

const picturesOf = new WeakMap<readonly ObjectInfo[], readonly ObjectInfo[]>();

/**
 * The image objects at the top level of a layer's list of objects (doc.objects), bottom first. Found once for each list,
 * which an edit of the layer replaces: the overlays ask on every frame drawn, of every layer.
 */
export function picturesIn(objects: readonly ObjectInfo[]): readonly ObjectInfo[] {
  let found = picturesOf.get(objects);
  if (!found) picturesOf.set(objects, (found = objects.filter((o) => o.parentId === null && isImage(o))));
  return found;
}

/** The document's canvas: its box in the drawing and its size in pixels. */
export interface DocCanvas {
  readonly box: BBox;
  readonly width: number;
  readonly height: number;
}

/**
 * The canvas a Photoshop document has, made of the active layer's pictures: the box of the bottom
 * image (the Background, as a PSD or picture opened in Rodeo has it) at its pixel size. With no
 * image on the layer (or one that can't be read), null.
 */
export async function docCanvas(): Promise<DocCanvas | null> {
  const bottom = layerImages()[0];
  if (!bottom) return null;
  try {
    const r = await readRaster(bottom);
    return { box: imageBox(bottom), width: r.width, height: r.height };
  } catch {
    return null;
  }
}

/**
 * Layer › New › Layer: a clear image the size of the canvas (or `within`) placed on the active layer
 * above everything on it, selected, as one undo step. Its id, or null when there is no canvas.
 */
export async function newPixelLayer(name?: string, within?: DocCanvas): Promise<string | null> {
  const canvas = within ?? (await docCanvas());
  const layerId = store.activeLayerId;
  if (!canvas || !layerId || !store.session) return null;
  const bytes = await pngOf(newRaster(canvas.width, canvas.height));
  const b = canvas.box;
  const r = attempt("New Layer", (s) => {
    const id = s.addObject(layerId, { kind: "image", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, bytes, mime: "image/png", width: canvas.width, height: canvas.height }, store.activeClassIndex);
    s.setObjectName(id, name ?? nextLayerName());
    return id;
  });
  if (!r) return null;
  setSelection([r.value]);
  return r.value;
}

/**
 * A new canvas where the active layer has no picture yet: a picture `width` × `height` pixels of
 * `color` (null: clear) at 72 ppi, centred on the drawing's origin, named "Background", selected and shown whole, as
 * one undo step. Its id, or null when no drawing is open.
 */
export async function newCanvas(width: number, height: number, color: { r: number; g: number; b: number } | null = { r: 255, g: 255, b: 255 }): Promise<string | null> {
  const layerId = store.activeLayerId;
  if (!layerId || !store.session) return null;
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const r = newRaster(w, h);
  if (color) {
    for (let i = 0; i < r.data.length; i += 4) {
      r.data[i] = color.r;
      r.data[i + 1] = color.g;
      r.data[i + 2] = color.b;
      r.data[i + 3] = 255;
    }
  }
  const bytes = await pngOf(r);
  const mm = mmPerPixel(72);
  const hw = (w * mm) / 2;
  const hh = (h * mm) / 2;
  const made = attempt("New Canvas", (s) => {
    const id = s.addObject(layerId, { kind: "image", x0: -hw, y0: -hh, x1: hw, y1: hh, bytes, mime: "image/png", width: w, height: h }, store.activeClassIndex);
    s.setObjectName(id, "Background");
    return id;
  });
  if (!made) return null;
  setSelection([made.value]);
  // shown whole, as a new document opens
  appContext()?.frontDrawing()?.zoomTo({ x0: -hw, y0: -hh, x1: hw, y1: hh });
  return made.value;
}

/** "Layer n", one more than the highest such name on the active layer. */
export function nextLayerName(): string {
  const doc = store.session?.doc;
  const layer = store.activeLayerId;
  let n = 0;
  if (doc && layer) {
    for (const o of doc.objects(layer)) {
      const m = /^Layer (\d+)$/.exec(o.name ?? "");
      if (m) n = Math.max(n, Number(m[1]));
    }
  }
  return `Layer ${n + 1}`;
}
