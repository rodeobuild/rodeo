// Copying, cutting and pasting pixels, as Photoshop's Edit menu does while there is a pixel selection:
// Copy takes the selected pixels of the target picture (all of it with no selection), Cut also
// clears them, and Paste puts what was taken back as a new layer, a picture over the same place.
// The pixels are kept here for Paste and also put on the system clipboard as a PNG for other
// programs. Rodeo's own Copy and Paste of objects are untouched; the Photoshop look's keys choose
// between the two (looks/photoshop.ts).

import type { BBox } from "@rodeo.build/vwx";
import { attempt, setSelection } from "../commands.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";
import { imageBox, nextLayerName, pngOf, readRaster, targetImage, toWorld } from "./pixels.ts";
import { maskFor, pixelSelection, setPixelSelection } from "@rodeo.build/raster/selection";
import { maskBounds, newRaster, type Raster } from "@rodeo.build/raster/types";

/** The pixels last copied or cut, and the box in the drawing they came from. */
let clip: { readonly raster: Raster; readonly box: BBox } | null = null;

/** True when Paste has pixels to put back. */
export function hasPixelClip(): boolean {
  return clip !== null;
}

/** True when Copy and Cut would take pixels: a picture is the target and part of it is selected. */
export function copiesPixels(): boolean {
  return targetImage() !== null && pixelSelection() !== null;
}

/** Forgets the copied pixels (Rodeo's Copy of objects was used since, so Paste pastes those). */
export function dropPixelClip(): void {
  clip = null;
}

/**
 * Edit › Copy (or Cut) on pixels: the selected pixels of the target picture, kept for Paste and put
 * on the system clipboard. Cut then clears them as one undo step. False when there was nothing to take.
 */
export async function copyPixels(cut: boolean): Promise<boolean> {
  const obj = targetImage();
  if (!obj) return false;
  let src: Raster;
  try {
    src = await readRaster(obj);
  } catch {
    return false;
  }
  const box = imageBox(obj);
  const mask = maskFor(box, src.width, src.height);
  const r = mask ? maskBounds(mask) : { x: 0, y: 0, w: src.width, h: src.height };
  if (!r) {
    toast("No pixels are selected.", "info");
    return false;
  }
  const out = newRaster(r.w, r.h);
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const p = (r.y + y) * src.width + r.x + x;
      const i = p * 4;
      const o = (y * r.w + x) * 4;
      out.data[o] = src.data[i];
      out.data[o + 1] = src.data[i + 1];
      out.data[o + 2] = src.data[i + 2];
      out.data[o + 3] = mask ? (src.data[i + 3] * mask.data[p]) / 255 : src.data[i + 3];
    }
  }
  const a = toWorld(box, src.width, src.height, r.x, r.y);
  const b = toWorld(box, src.width, src.height, r.x + r.w, r.y + r.h);
  clip = { raster: out, box: { x0: a.x, y0: b.y, x1: b.x, y1: a.y } };
  void toSystemClipboard(out);
  if (cut) {
    const { runNow } = await import("./run.ts");
    await runNow("Cut", (_src, dst) => dst.data.fill(0));
  }
  return true;
}

/** The pixels as a PNG on the system clipboard, where the browser allows it (it may not: that is fine). */
async function toSystemClipboard(r: Raster): Promise<void> {
  try {
    const bytes = await pngOf(r);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes as BlobPart], { type: "image/png" }) })]);
  } catch {
    // kept here for Paste only
  }
}

/** Edit › Paste of pixels: what was copied, as a new layer over the place it came from, selected. False when there is nothing. */
export async function pastePixels(): Promise<boolean> {
  const c = clip;
  const layerId = store.activeLayerId;
  if (!c || !layerId || !store.session) return false;
  const bytes = await pngOf(c.raster);
  const b = c.box;
  const r = attempt("Paste", (s) => {
    const id = s.addObject(layerId, { kind: "image", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, bytes, mime: "image/png", width: c.raster.width, height: c.raster.height }, store.activeClassIndex);
    s.setObjectName(id, nextLayerName());
    return id;
  });
  if (!r) return false;
  setPixelSelection(null);
  setSelection([r.value]);
  return true;
}
