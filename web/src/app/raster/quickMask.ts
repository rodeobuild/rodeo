// Photoshop's Quick Mask mode (Q, the button under the colour squares). Turned on, the picture's pixel
// selection becomes a greyscale mask over the picture (white selected, black not), drawn with a red
// tint where it is not selected. While it is on, the Paint tool paints the mask, not the picture
// (paint/tool.ts asks quickMaskRaster and quickMaskStrokeEnd). Turned off, the mask becomes the pixel
// selection again, soft edges kept. Neither change is an undo step, as a pixel selection's changes are not.

import type { BBox } from "@rodeo.build/vwx";
import { appContext, redrawTabs, registerOverlay } from "../ext.ts";
import { refreshButtons } from "../looks/commands.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";
import type { Painter } from "../tools.ts";
import { background } from "./colors.ts";
import { setSelection } from "../commands.ts";
import { imageBox, layerImages, readRaster, targetImage } from "./pixels.ts";
import { greyOf, maskRaster, selectionMask, settleStroke, tintRaster } from "@rodeo.build/raster/quickMaskMath";
import { maskFor, setPixelSelection } from "@rodeo.build/raster/selection";
import { newMask, type Raster, type Rgb } from "@rodeo.build/raster/types";

/** One Quick Mask session: the picture it is over and the mask painted on it. */
interface Session {
  /** the picture the mask is over */
  readonly id: string;
  /** its box in the drawing when Quick Mask came on (used if the picture has gone) */
  readonly box: BBox;
  /** the mask as greys, the picture's size */
  readonly raster: Raster;
  /** the red tint drawn from the mask, made again after each change */
  tint: HTMLCanvasElement | null;
  /** the mask changed since the tint was made */
  changed: boolean;
}

let session: Session | null = null;
/** true while the mask is being made from the selection (a read takes a moment) */
let starting = false;

/** Whether Quick Mask mode is on. */
export function quickMaskOn(): boolean {
  return session !== null;
}

/** Turns Quick Mask mode on (the pixel selection becomes a mask painted over the picture) or off (the mask becomes the selection again). */
export function toggleQuickMask(): void {
  if (session) leave();
  else if (!starting) void enter();
}

/** The picture the mask is over while Quick Mask is on, or null. */
export function quickMaskPicture(): string | null {
  return session?.id ?? null;
}

/** The mask the Paint tool paints on while Quick Mask is on, or null (the picture is painted then). */
export function quickMaskRaster(): Raster | null {
  return session?.raster ?? null;
}

/** A colour as Quick Mask shows it: its grey while Quick Mask is on, else the colour itself. */
export function quickMaskColour(c: Rgb): Rgb {
  return session ? greyOf(c) : c;
}

/** The Paint tool made the mask change: the tint is drawn again on the next frame. */
export function quickMaskTouched(): void {
  if (session) session.changed = true;
}

/**
 * A stroke on the mask ended: settles its pixels (a stroke that cleared some fades toward the
 * background grey) and draws the tint again. `before` is the mask as the stroke found it when the
 * stroke was cancelled, so it goes back; null when the stroke is kept.
 */
export function quickMaskStrokeEnd(before: Raster | null): void {
  const s = session;
  if (!s) return;
  if (before) s.raster.data.set(before.data);
  settleStroke(s.raster, greyOf(background()).r);
  s.changed = true;
  redrawAll();
}

/** Makes the mask from the target picture's pixel selection (all of it when there is none), then shows it. */
async function enter(): Promise<void> {
  // the picture is the selected one; with none selected, the top picture of the layer (as a paint stroke takes it)
  let target = targetImage();
  if (!target) {
    const top = layerImages().at(-1);
    if (!top) {
      toast("Select an image to edit in Quick Mask.", "info");
      return;
    }
    setSelection([top.id]);
    target = top;
  }
  starting = true;
  try {
    const picture = await readRaster(target);
    const box = imageBox(target);
    // no selection: every pixel is selected, so the mask is white and nothing is tinted
    const selected = maskFor(box, picture.width, picture.height) ?? newMask(picture.width, picture.height, 255);
    setPixelSelection(null);
    session = { id: target.id, box, raster: maskRaster(selected), tint: null, changed: true };
  } catch {
    toast("Its picture could not be read.", "error");
  } finally {
    starting = false;
  }
  redrawAll();
}

/** Turns the mask back into the pixel selection, soft edges kept, over the picture's box. */
function leave(): void {
  const s = session;
  if (!s) return;
  session = null;
  const box = store.session?.doc.object(s.id)?.shape?.bbox ?? s.box;
  setPixelSelection({ box, mask: selectionMask(s.raster) });
  redrawAll();
}

/** The buttons, the tab title and the drawing follow Quick Mask. */
function redrawAll(): void {
  refreshButtons();
  redrawTabs();
  appContext()?.requestDraw();
}

/** The tint as a canvas the size of the mask, reusing the last one when it fits. */
function tintCanvas(s: Session): HTMLCanvasElement {
  const r = s.raster;
  let canvas = s.tint;
  if (!canvas || canvas.width !== r.width || canvas.height !== r.height) {
    canvas = document.createElement("canvas");
    canvas.width = r.width;
    canvas.height = r.height;
    s.tint = canvas;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const img = ctx.createImageData(r.width, r.height);
  img.data.set(tintRaster(r).data);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// the red tint over the picture while Quick Mask is on (the picture's box, drawn over the drawing)
registerOverlay((p: Painter) => {
  const s = session;
  if (!s) return;
  const box = store.session?.doc.object(s.id)?.shape?.bbox;
  if (!box) return;
  if (s.changed || !s.tint) {
    tintCanvas(s);
    s.changed = false;
  }
  if (!s.tint) return;
  // the mask's row 0 is the box's top (y1), as the pixels are (pixels.ts toPixel)
  const a = p.toScreen({ x: box.x0, y: box.y1 });
  const b = p.toScreen({ x: box.x1, y: box.y0 });
  p.ctx.drawImage(s.tint, a.x, a.y, b.x - a.x, b.y - a.y);
});
