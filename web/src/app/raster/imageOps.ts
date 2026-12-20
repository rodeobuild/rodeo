// The image commands of Modify › Bitmap, on the whole canvas: the canvas grown, cut or anchored
// (Canvas Size, Crop, Trim, Reveal All), the pictures resampled to a new size (Image Size), and
// every picture on the layer turned or flipped (Image Rotation, Flip Canvas). Each is one undo step
// through commitEdit (layerOps.ts). The canvas is the bottom picture's box and pixel size.

import type { BBox, ObjectInfo } from "@rodeo.build/vwx";
import { anchoredBox, extensionColour, flipRaster, intersectBox, layGrid, placeRaster, rectBox, resampleTo, trimRect, turnBox, turnRaster, unionBox, type Extension, type Grid, type Rgba, type TrimBased, type TrimSides } from "@rodeo.build/raster/imageMath";
import { commitEdit, canvasOf, guarded, type PictureEdit } from "./layerOps.ts";
import { type ResampleMethod } from "@rodeo.build/raster/resample";
import { imageBox, layerImages, ppiOf, readRaster, type DocCanvas } from "./pixels.ts";
import { pixelSelection, setPixelSelection } from "@rodeo.build/raster/selection";
import { maskBounds, type Raster, type Rgb } from "@rodeo.build/raster/types";
import { toast } from "../toast.ts";

/** A picture's grid: its box and pixel size. */
function gridOfObj(o: ObjectInfo, w: number, h: number): Grid {
  return { box: imageBox(o), w, h };
}

/** The canvas as a grid, with its raster read. */
async function canvasRaster(canvas: DocCanvas): Promise<{ grid: Grid; raster: Raster; id: string } | null> {
  const bottom = layerImages()[0];
  if (!bottom) return null;
  const raster = await readRaster(bottom);
  return { grid: { box: canvas.box, w: canvas.width, h: canvas.height }, raster, id: bottom.id };
}

/**
 * Changes the canvas to `box` (a grid laid on the canvas's own pixels, so it may grow, cut or
 * pad). With `cutAll` every picture on the layer is cut to `box` too (pictures wholly outside it are
 * deleted); otherwise only the canvas changes. Its pixels outside the old picture take `fill`.
 */
export async function reshapeCanvas(label: string, box: BBox, opts: { readonly cutAll: boolean; readonly fill: Rgba | null }): Promise<boolean> {
  const canvas = await canvasOf();
  if (!canvas) return false;
  const base = await canvasRaster(canvas);
  if (!base) return false;
  const edits: PictureEdit[] = [];
  const removes: string[] = [];
  const laid = layGrid(base.grid, box);
  edits.push({ id: base.id, raster: placeRaster(base.raster, laid.w, laid.h, laid.ox, laid.oy, opts.fill), box: laid.box });
  if (opts.cutAll) {
    for (const o of layerImages()) {
      if (o.id === base.id) continue;
      const inter = intersectBox(imageBox(o), box);
      if (!inter) {
        removes.push(o.id);
        continue;
      }
      const src = await readRaster(o);
      const l = layGrid(gridOfObj(o, src.width, src.height), inter);
      edits.push({ id: o.id, raster: placeRaster(src, l.w, l.h, l.ox, l.oy, null), box: l.box });
    }
  }
  const ids = await commitEdit({ label, edits, removes, select: "edits" });
  return ids !== null;
}

/** Canvas Size: the canvas's pixel size changed from its anchor, the others left as they are. */
export async function canvasSize(w: number, h: number, anchor: { col: number; row: number }, ext: Extension, fg: Rgb, bg: Rgb): Promise<boolean> {
  const canvas = await canvasOf();
  if (!canvas) return false;
  const grid: Grid = { box: canvas.box, w: canvas.width, h: canvas.height };
  const box = anchoredBox(grid, w, h, anchor.col, anchor.row);
  return reshapeCanvas("Canvas Size", box, { cutAll: false, fill: extensionColour(ext, fg, bg) });
}

/** Crop (and the Crop tool): the canvas cut to `box`; with `cutAll` every picture on the layer is cut too. */
export async function cropTo(box: BBox, cutAll: boolean, label = "Crop"): Promise<boolean> {
  return reshapeCanvas(label, box, { cutAll, fill: null });
}

/** Crop: to the bounds of the pixel selection, with the rest cut from every picture. */
export async function cropToSelection(): Promise<void> {
  const sel = pixelSelection();
  if (!sel) {
    toast("Make a pixel selection first.", "info");
    return;
  }
  const rect = maskBounds(sel.mask);
  if (!rect) return;
  const sx = (sel.box.x1 - sel.box.x0) / sel.mask.width;
  const sy = (sel.box.y1 - sel.box.y0) / sel.mask.height;
  const box: BBox = {
    x0: sel.box.x0 + rect.x * sx,
    x1: sel.box.x0 + (rect.x + rect.w) * sx,
    y0: sel.box.y1 - (rect.y + rect.h) * sy,
    y1: sel.box.y1 - rect.y * sy,
  };
  if (await cropTo(box, true)) setPixelSelection(null);
}

/** Trim…: the canvas cut to what is left once the background on the asked sides goes. */
export async function trim(based: TrimBased, sides: TrimSides): Promise<void> {
  const canvas = await canvasOf();
  if (!canvas) return;
  await guarded("Trim", async () => {
    const base = await canvasRaster(canvas);
    if (!base) return;
    const rect = trimRect(base.raster, based, sides);
    if (!rect) {
      toast("Everything would be trimmed away.", "info");
      return;
    }
    if (rect.x === 0 && rect.y === 0 && rect.w === base.raster.width && rect.h === base.raster.height) {
      toast("Nothing to trim.", "info");
      return;
    }
    await cropTo(rectBox(base.grid, rect), true, "Trim");
  });
}

/** Reveal All: the canvas grown to hold every picture on the layer. */
export async function revealAll(): Promise<void> {
  const canvas = await canvasOf();
  if (!canvas) return;
  const imgs = layerImages();
  const box = imgs.map(imageBox).reduce(unionBox);
  await reshapeCanvas("Reveal All", box, { cutAll: false, fill: null });
}

/**
 * Image Size: every picture on the layer resampled to the canvas's new pixel size (`w` × `h`) with
 * its box kept, or with `resample` off, the boxes scaled so the canvas has `ppi` and nothing is
 * resampled. `ppi` is the canvas's new resolution in that case.
 */
export async function imageSize(w: number, h: number, ppi: number, resample: boolean, method: ResampleMethod): Promise<boolean> {
  const canvas = await canvasOf();
  if (!canvas) return false;
  const imgs = layerImages();
  const edits: PictureEdit[] = [];
  if (resample) {
    const sx = w / canvas.width;
    const sy = h / canvas.height;
    for (const o of imgs) {
      const src = await readRaster(o);
      const to = { w: Math.max(1, Math.round(src.width * sx)), h: Math.max(1, Math.round(src.height * sy)) };
      edits.push({ id: o.id, raster: resampleTo(src, to, method), box: imageBox(o) });
    }
    return (await commitEdit({ label: "Image Size", edits, select: "edits" })) !== null;
  }
  // without resampling: the canvas's paper size changes so its resolution is `ppi`; pixels stay
  const f = resolutionFactor(canvas, ppi);
  const ox = canvas.box.x0;
  const oy = canvas.box.y1;
  for (const o of imgs) {
    const b = imageBox(o);
    const raster = await readRaster(o);
    edits.push({
      id: o.id,
      raster,
      box: { x0: ox + (b.x0 - ox) * f, x1: ox + (b.x1 - ox) * f, y0: oy + (b.y0 - oy) * f, y1: oy + (b.y1 - oy) * f },
    });
  }
  return (await commitEdit({ label: "Image Size", edits, select: "edits" })) !== null;
}

/** How much the boxes scale for the canvas to have `ppi`: its current resolution over the new one. */
export function resolutionFactor(canvas: DocCanvas, ppi: number): number {
  return ppiOf(canvas.box, canvas.width) / ppi;
}

/** A quarter turn, a half turn, an arbitrary turn (degrees counter-clockwise), or a flip. */
export type Turn = { readonly kind: "turn"; readonly deg: number } | { readonly kind: "flip"; readonly axis: "horizontal" | "vertical" };

/**
 * Image Rotation and Flip Canvas: every picture on the layer turned about the canvas's centre (or
 * flipped about it), each box moved with it. The canvas is the bottom picture's box, so it changes
 * shape with a quarter turn and grows to hold an arbitrary one.
 */
export async function turnImages(label: string, turn: Turn, method: ResampleMethod): Promise<void> {
  const canvas = await canvasOf();
  if (!canvas) return;
  await guarded(label, async () => {
    const c = { x: (canvas.box.x0 + canvas.box.x1) / 2, y: (canvas.box.y0 + canvas.box.y1) / 2 };
    const edits: PictureEdit[] = [];
    for (const o of layerImages()) {
      const src = await readRaster(o);
      const grid: Grid = { box: imageBox(o), w: src.width, h: src.height };
      const dx = src.width / (grid.box.x1 - grid.box.x0);
      const dy = src.height / (grid.box.y1 - grid.box.y0);
      if (turn.kind === "flip") {
        const raster = flipRaster(src, turn.axis);
        const b = grid.box;
        const box = turn.axis === "horizontal" ? { x0: 2 * c.x - b.x1, x1: 2 * c.x - b.x0, y0: b.y0, y1: b.y1 } : { x0: b.x0, x1: b.x1, y0: 2 * c.y - b.y1, y1: 2 * c.y - b.y0 };
        edits.push({ id: o.id, raster, box });
        continue;
      }
      const nb = turnBox(grid.box, c, turn.deg);
      const w = Math.max(1, Math.round((nb.x1 - nb.x0) * dx));
      const h = Math.max(1, Math.round((nb.y1 - nb.y0) * dy));
      const mid = { x: (nb.x0 + nb.x1) / 2, y: (nb.y0 + nb.y1) / 2 };
      const box = { x0: mid.x - w / dx / 2, x1: mid.x + w / dx / 2, y0: mid.y - h / dy / 2, y1: mid.y + h / dy / 2 };
      const raster = turnRaster(src, grid, c, turn.deg, { box, w, h }, method);
      edits.push({ id: o.id, raster, box });
    }
    await commitEdit({ label, edits, select: "edits" });
  });
}

/** The canvas's pixel size and resolution (pixels per inch of paper), for the dialogs; null with no picture. */
export async function canvasPixels(): Promise<{ w: number; h: number; ppi: number } | null> {
  const canvas = await canvasOf();
  if (!canvas) return null;
  return { w: canvas.width, h: canvas.height, ppi: ppiOf(canvas.box, canvas.width) };
}
