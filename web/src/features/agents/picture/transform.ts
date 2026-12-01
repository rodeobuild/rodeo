// The Free Transform action of the picture tool: moves, scales, rotates, flips or fits a picture
// layer in canvas pixels, as one undo step. The maths is in app/raster/transform.ts; this reads the
// layer and canvas, turns the agent's arguments into a spec, and saves the result with commitEdit.

import { rectBox } from "../../../app/raster/imageMath.ts";
import { commitEdit } from "../../../app/raster/layerOps.ts";
import { imageBox } from "../../../app/raster/pixels.ts";
import { boxInCanvas } from "../../../app/raster/scripted.ts";
import { RESAMPLE_METHODS, type ResampleMethod } from "../../../app/raster/resample.ts";
import { transformRaster, type CanvasRect, type TransformSpec } from "../../../app/raster/transform.ts";
import { canvasOf, gridOf, gridOfLayer, layerArg, layerName, num, oneOf, open, pt, rect4, writable, type Args } from "./common.ts";

/** A percent given as a number, or as text a model sent for one ("200", "50%"). */
function percent(v: unknown, what: string): number {
  if (typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*%?\s*$/.test(v)) return parseFloat(v);
  return num(v, `${what} (a percent, e.g. 150)`);
}

/** The arguments as a transform spec: percents turned to multipliers, `move_to` as the top-left point. */
function readSpec(a: Args): TransformSpec {
  const flip = a.flip === undefined ? undefined : (oneOf(a.flip, ["horizontal", "vertical"], "flip") as "horizontal" | "vertical");
  let scale: [number, number] | undefined;
  if (a.scale !== undefined) {
    const [sx, sy] = Array.isArray(a.scale) ? [percent(a.scale[0], "scale x"), percent(a.scale[1], "scale y")] : [percent(a.scale, "scale"), percent(a.scale, "scale")];
    if (sx < 0 || sy < 0) throw new Error("scale is a percent and can't be negative");
    scale = [sx / 100, sy / 100];
  }
  const rotate = a.rotate === undefined ? undefined : num(a.rotate, "rotate (degrees, clockwise)");
  const pivot = a.pivot === undefined ? undefined : pt(a.pivot, "pivot");
  const move = a.move === undefined ? undefined : pt(a.move, "move");
  const to = a.move_to === undefined ? undefined : pt(a.move_to, "move_to");
  let fit: CanvasRect | undefined;
  if (a.fit !== undefined) {
    const [x0, y0, x1, y1] = rect4(a.fit, "fit");
    fit = { x0, y0, x1, y1 };
  }
  let fitFrom: CanvasRect | undefined;
  if (a.fit_from !== undefined) {
    const [x0, y0, x1, y1] = rect4(a.fit_from, "fit_from");
    fitFrom = { x0, y0, x1, y1 };
  }
  const stretch = a.stretch === true;
  const method: ResampleMethod = a.method === undefined ? "bicubic" : (oneOf(a.method, RESAMPLE_METHODS.map((m) => m.id), "method") as ResampleMethod);
  if (flip === undefined && scale === undefined && rotate === undefined && move === undefined && to === undefined && fit === undefined) {
    throw new Error("give a change: flip, scale, rotate, move, move_to or fit");
  }
  return { flip, scale, rotate, pivot, move, to, fit, fitFrom, stretch, method };
}

/** Transforms a picture layer's content (flip, scale, rotate, then move, place or fit) as one undo step; returns what the agent is told. */
export async function transformAct(a: Args): Promise<string> {
  open();
  const obj = layerArg(a.layer);
  writable(obj);
  const spec = readSpec(a);
  const canvas = await canvasOf();
  const grid = gridOf(canvas);
  const { raster } = await gridOfLayer(obj);
  const result = transformRaster(raster, boxInCanvas(grid, imageBox(obj)), spec);
  const box = rectBox(grid, { x: result.x, y: result.y, w: result.raster.width, h: result.raster.height });
  const saved = await commitEdit({ label: "Free Transform", edits: [{ id: obj.id, raster: result.raster, box }], select: "edits" });
  if (saved === null) throw new Error("the transform could not be saved");
  const c = result.content ?? { x0: result.x, y0: result.y, x1: result.x + result.raster.width, y1: result.y + result.raster.height };
  return `Transformed ${layerName(obj)}: content now ${c.x1 - c.x0} × ${c.y1 - c.y0} px at ${c.x0}, ${c.y0} to ${c.x1}, ${c.y1} (canvas px).`;
}
