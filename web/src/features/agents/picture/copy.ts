// The picture tool's Layer via Copy and Layer via Cut (Photoshop's Layer › New › Layer via Copy):
// the selected pixels of a named picture layer, copied (or cut) to a new layer just above it. The
// menu's version (app/raster/layerOps.ts layerViaCopy) works on the selected layer only; this one
// takes any layer by id or name, and reuses its pieces.

import { commitEdit } from "../../../app/raster/layerOps.ts";
import { imageBox, nextLayerName, readRaster } from "../../../app/raster/pixels.ts";
import { pickPixels, rectBox, trimRect } from "../../../app/raster/imageMath.ts";
import { boxInCanvas, cropRaster } from "../../../app/raster/scripted.ts";
import { maskFor, setPixelSelection } from "../../../app/raster/selection.ts";
import { canvasOf, gridOf, layerArg, layerName, writable, type Args } from "./common.ts";

const ALL_SIDES = { top: true, bottom: true, left: true, right: true };

/** Layer via Copy (or Cut with `cut`): the selection's pixels of a picture layer as a new layer above it. */
export async function copyToLayerAct(a: Args): Promise<string> {
  const obj = layerArg(a.layer);
  const cut = a.cut === true;
  const trim = a.trim !== false;
  if (cut) writable(obj);
  const canvas = await canvasOf();
  const src = await readRaster(obj);
  const box = imageBox(obj);
  const { picked, rest } = pickPixels(src, maskFor(box, src.width, src.height));
  const opaque = trimRect(picked, "transparent", ALL_SIDES);
  if (!opaque) throw new Error(`nothing to ${cut ? "cut" : "copy"}: the selected pixels of ${layerName(obj)} are clear`);
  const raster = trim ? cropRaster(picked, opaque) : picked;
  const at = trim ? rectBox({ box, w: src.width, h: src.height }, opaque) : box;
  const name = typeof a.name === "string" && a.name.trim() ? a.name.trim() : nextLayerName();
  const label = cut ? "Layer via Cut" : "Layer via Copy";
  const ids = await commitEdit({
    label,
    adds: [{ raster, box: at, name }],
    edits: cut ? [{ id: obj.id, raster: rest, box }] : [],
    above: obj.id,
    layerId: obj.layerId,
    select: "adds",
  });
  if (!ids) throw new Error(`${label} failed`);
  setPixelSelection(null);
  const c = boxInCanvas(gridOf(canvas), at);
  const px = (n: number): string => String(Math.round(n));
  return `${cut ? "Cut" : "Copied"} the selected pixels of ${layerName(obj)} to the new layer ${name} (id ${ids[0]}), content at ${px(c.x0)}, ${px(c.y0)} to ${px(c.x1)}, ${px(c.y1)} (canvas px); the selection is cleared.`;
}
