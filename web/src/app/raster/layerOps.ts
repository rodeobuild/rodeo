// The layer commands of Modify › Bitmap: New Pixel Layer, Layer via Copy and Cut, Merge Down, Merge
// Visible, Flatten Image and Rasterize. Each runs as one undo step (commitEdit), which also serves
// the image commands (imageOps.ts): it changes the pictures it is given, removes and adds objects
// in one batch, and saves them. The pixel maths is in imageMath.ts.

import type { BBox, EditSession, NewShape, ObjectInfo } from "@rodeo.build/vwx";
import { attempt, setSelection } from "../commands.ts";
import { copiedBounds, drawObjects } from "../copyPicture.ts";
import { svgToCanvas, svgViewing, MAX_PNG_SIDE } from "../../export/png.ts";
import { hiddenObjects } from "../hiddenObjects.ts";
import { layerPropsOf, PLAIN, setLayerProps, type LayerProps } from "./layerProps.ts";
import { endLive } from "./live.ts";
import { density, docCanvas, imageBox, layerImages, layerScale, mmPerPixel, nextLayerName, pngOf, readRaster, targetImage, type DocCanvas } from "./pixels.ts";
import { flattenLayers, mergeLayers, pickPixels, effectiveOpacity, type Layer } from "@rodeo.build/raster/imageMath";
import { maskFor, setPixelSelection } from "@rodeo.build/raster/selection";
import { newRaster, type Raster } from "@rodeo.build/raster/types";
import { errorMessage, toast } from "../toast.ts";
import { store } from "../state.ts";

/** A picture already on the layer, given new pixels and a new box. */
export interface PictureEdit {
  readonly id: string;
  readonly raster: Raster;
  readonly box: BBox;
}

/** A picture to add to the active layer. */
export interface NewPicture {
  readonly raster: Raster;
  readonly box: BBox;
  readonly name: string;
}

/** One undo step's changes. */
export interface EditPlan {
  readonly label: string;
  readonly edits?: readonly PictureEdit[];
  readonly removes?: readonly string[];
  readonly adds?: readonly NewPicture[];
  /** the object the new pictures are placed just above (on top of the layer when not given) */
  readonly above?: string;
  /** new pictures go to the bottom of the layer instead */
  readonly atBottom?: boolean;
  /** the layer the new pictures go on (the active layer by default) */
  readonly layerId?: string;
  readonly props?: { readonly ids: readonly string[]; readonly change: Partial<LayerProps> };
  /** the selection afterwards: the new pictures, or the first edited picture */
  readonly select?: "adds" | "edits";
}

/** An image object's shape with a picture of `raster` over `box`. */
export function imageShape(box: BBox, bytes: Uint8Array, raster: Raster): NewShape {
  return { kind: "image", x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, bytes, mime: "image/png", width: raster.width, height: raster.height };
}

/** Moves object `id` down the layer until it sits just above `target` (both top-level). */
function placeAbove(s: EditSession, id: string, target: string, layerId: string): void {
  const sibs = s.doc.objects(layerId).filter((o) => o.parentId === null);
  const from = sibs.findIndex((o) => o.id === id);
  const at = sibs.findIndex((o) => o.id === target);
  if (from < 0 || at < 0) return;
  for (let n = from - (at + 1); n > 0; n--) s.arrangeObjects([id], "backward");
}

/**
 * Makes one undo step of `plan`: the edits saved, the removed objects deleted, the new pictures
 * added and placed, and the properties set. Returns the new objects' ids, or null when it failed
 * (a toast says why).
 */
export async function commitEdit(plan: EditPlan): Promise<string[] | null> {
  const layerId = plan.layerId ?? store.activeLayerId;
  if (!layerId || !store.session) return null;
  const edits = await Promise.all((plan.edits ?? []).map(async (e) => ({ ...e, bytes: await pngOf(e.raster) })));
  const adds = await Promise.all((plan.adds ?? []).map(async (a) => ({ ...a, bytes: await pngOf(a.raster) })));
  const r = attempt(plan.label, (s) =>
    s.batch(() => {
      for (const e of edits) s.setGeometry(e.id, imageShape(e.box, e.bytes, e.raster));
      if (plan.removes?.length) s.deleteObjects([...plan.removes]);
      const ids: string[] = [];
      for (const a of adds) {
        const id = s.addObject(layerId, imageShape(a.box, a.bytes, a.raster), store.activeClassIndex);
        s.setObjectName(id, a.name);
        if (plan.above) placeAbove(s, id, plan.above, layerId);
        if (plan.atBottom) s.arrangeObjects([id], "back");
        ids.push(id);
      }
      if (plan.props?.ids.length) setLayerProps(s, plan.props.ids, plan.props.change);
      return ids;
    }),
  );
  for (const e of edits) endLive(e.id, !r);
  for (const id of plan.removes ?? []) endLive(id, true);
  if (!r) return null;
  if (plan.select === "adds") setSelection(r.value);
  else if (plan.select === "edits" && edits.length) setSelection([edits[0].id]);
  return r.value;
}

/** Runs `fn`, showing a toast and returning null when it throws. */
export async function guarded<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    toast(`${label} failed: ${errorMessage(err)}`);
    return null;
  }
}

/** The picture a layer object is, for compositing: its pixels, box and layer properties. */
export async function layerOf(obj: ObjectInfo): Promise<Layer> {
  const s = store.session;
  const props = s ? layerPropsOf(s.doc, obj, NaN) : PLAIN;
  return {
    box: imageBox(obj),
    raster: await readRaster(obj),
    blend: props.blend,
    opacity: effectiveOpacity(props.opacity, props.fill),
  };
}

/** The layer's images that are shown (not hidden), bottom first. */
export function visibleImages(): ObjectInfo[] {
  const hidden = hiddenObjects();
  return layerImages().filter((o) => !hidden.has(o.id));
}

/** Layer › New Pixel Layer: a clear picture the canvas's size, just above the selected one (or on top). */
export async function newPixelLayer(): Promise<void> {
  const canvas = await canvasOf();
  if (!canvas) return;
  const t = targetImage();
  const ids = await commitEdit({
    label: "New Layer",
    adds: [{ raster: newRaster(canvas.width, canvas.height), box: canvas.box, name: nextLayerName() }],
    above: t?.id,
    select: "adds",
  });
  if (ids) setPixelSelection(null);
}

/** The document's canvas, or a toast saying a picture is needed first. */
export async function canvasOf(): Promise<DocCanvas | null> {
  const canvas = await docCanvas();
  if (!canvas) toast("Open a picture first.", "info");
  return canvas;
}

/** Layer via Copy (and Cut): the selected pixels of the target as a new layer just above it. */
export async function layerViaCopy(cut: boolean): Promise<void> {
  const t = targetImage();
  if (!t) {
    toast("Select an image first.", "info");
    return;
  }
  await guarded(cut ? "Layer via Cut" : "Layer via Copy", async () => {
    const src = await readRaster(t);
    const box = imageBox(t);
    const { picked, rest } = pickPixels(src, maskFor(box, src.width, src.height));
    const ids = await commitEdit({
      label: cut ? "Layer via Cut" : "Layer via Copy",
      adds: [{ raster: picked, box, name: nextLayerName() }],
      edits: cut ? [{ id: t.id, raster: rest, box }] : [],
      above: t.id,
      select: "adds",
    });
    if (ids) setPixelSelection(null);
  });
}

/** Merge Down: the target composited onto the image below it, which keeps its name. */
export async function mergeDown(): Promise<void> {
  const t = targetImage();
  if (!t) {
    toast("Select an image first.", "info");
    return;
  }
  const imgs = layerImages();
  const at = imgs.findIndex((o) => o.id === t.id);
  if (at <= 0) {
    toast("There is no layer below to merge into.", "info");
    return;
  }
  const lower = imgs[at - 1];
  await guarded("Merge Down", async () => {
    const merged = mergeLayers(await layerOf(lower), await layerOf(t));
    await commitEdit({
      label: "Merge Down",
      edits: [{ id: lower.id, raster: merged.raster, box: merged.box }],
      removes: [t.id],
      props: { ids: [lower.id], change: PLAIN },
      select: "edits",
    });
  });
}

/** Merge Visible: every shown image on the layer merged into the lowest shown one. */
export async function mergeVisible(): Promise<void> {
  const vis = visibleImages();
  if (vis.length < 2) {
    toast("Two or more visible images are needed to merge.", "info");
    return;
  }
  await guarded("Merge Visible", async () => {
    let acc = await layerOf(vis[0]);
    for (const o of vis.slice(1)) {
      const m = mergeLayers(acc, await layerOf(o));
      acc = { box: m.box, raster: m.raster, blend: "normal", opacity: 1 };
    }
    await commitEdit({
      label: "Merge Visible",
      edits: [{ id: vis[0].id, raster: acc.raster, box: acc.box }],
      removes: vis.slice(1).map((o) => o.id),
      props: { ids: [vis[0].id], change: PLAIN },
      select: "edits",
    });
  });
}

/** Flatten Image: the shown images as one "Background" over the canvas on white; hidden ones are deleted. */
export async function flattenImage(): Promise<void> {
  const canvas = await canvasOf();
  if (!canvas) return;
  await guarded("Flatten Image", async () => {
    const layers = await Promise.all(visibleImages().map(layerOf));
    const raster = flattenLayers({ box: canvas.box, w: canvas.width, h: canvas.height }, layers);
    await commitEdit({
      label: "Flatten Image",
      adds: [{ raster, box: canvas.box, name: "Background" }],
      removes: layerImages().map((o) => o.id),
      atBottom: true,
      select: "adds",
    });
  });
}

/** The selected drawn objects (not pictures) on the active layer. */
export function selectedDrawn(): ObjectInfo[] {
  const doc = store.session?.doc;
  if (!doc) return [];
  return [...store.selection]
    .map((id) => doc.object(id))
    .filter((o): o is ObjectInfo => !!o && o.kind !== "image" && o.layerId === store.activeLayerId);
}

/**
 * Rasterize: the selected drawn objects replaced by one picture over their bounds, at the canvas's
 * resolution (150 ppi on a layer with no picture).
 */
export async function rasterize(): Promise<void> {
  const objs = selectedDrawn();
  const s = store.session;
  const layerId = store.activeLayerId;
  if (!objs.length || !s || !layerId) {
    toast("Select objects to rasterize first.", "info");
    return;
  }
  await guarded("Rasterize", async () => {
    const scale = layerScale();
    const svg = drawObjects(s.doc, layerId, objs.map((o) => o.id));
    const box = copiedBounds({ svg, scale });
    const canvas = await docCanvas();
    const pxPerUnit = canvas ? density(canvas.box, canvas.width) : 1 / mmPerPixel(150);
    const bw = (box.x1 - box.x0) * pxPerUnit;
    const bh = (box.y1 - box.y0) * pxPerUnit;
    const fit = Math.min(1, MAX_PNG_SIDE / Math.max(bw, bh, 1));
    const w = Math.max(1, Math.round(bw * fit));
    const hgt = Math.max(1, Math.round(bh * fit));
    const el = await svgToCanvas(svgViewing(svg, box), w, hgt, "");
    const img = el.getContext("2d")?.getImageData(0, 0, w, hgt);
    if (!img) throw new Error("no 2D canvas");
    const raster: Raster = { width: w, height: hgt, data: new Uint8ClampedArray(img.data) };
    await commitEdit({
      label: "Rasterize",
      adds: [{ raster, box, name: nextLayerName() }],
      removes: objs.map((o) => o.id),
      select: "adds",
    });
  });
}
