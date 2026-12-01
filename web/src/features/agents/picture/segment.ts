// The agent's cut-out for the picture tool's select: the object at a point of a layer, or the parts
// of a person in it (hair, face, body, clothes, accessories). The models run in the browser
// (app/raster/segment); this turns the agent's canvas-pixel arguments into the layer's pixels and
// checks them. The planner turns the returned layer mask into the canvas selection.

import { canvasToLayer } from "../../../app/raster/scripted.ts";
import { PERSON_PARTS, objectAt, personParts, type PersonPart } from "../../../app/raster/segment/index.ts";
import type { Grid } from "../../../app/raster/imageMath.ts";
import type { Mask, Raster } from "../../../app/raster/types.ts";
import { pt, type Args } from "./common.ts";

/** The mask (in the layer's own pixels, the layer raster's size) for picture select how "object" or "person". */
export async function segmentMask(how: "object" | "person", a: Args, raster: Raster, layer: Grid, canvas: Grid): Promise<Mask> {
  if (how === "object") {
    if (a.at === undefined) throw new Error("select how object needs at: [x, y], a canvas pixel on the object");
    const c = pt(a.at, "at");
    const at = onLayer(canvasToLayer(canvas, layer, c.x, c.y), layer);
    const more = a.points === undefined ? [] : listOf(a.points, "points").map((p) => {
      const q = pt(p, "points");
      return onLayer(canvasToLayer(canvas, layer, q.x, q.y), layer);
    });
    return objectAt(raster, at.x, at.y, more);
  }
  return personParts(raster, partsOf(a.parts));
}

/** The layer pixel under a canvas-to-layer point, as whole pixels; refused when it lies outside the layer. */
function onLayer(p: { x: number; y: number }, layer: Grid): { x: number; y: number } {
  const x = Math.floor(p.x);
  const y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= layer.w || y >= layer.h) {
    throw new Error(`the point (${Math.round(p.x)}, ${Math.round(p.y)}) on the layer is outside it: pick a point on the layer's picture`);
  }
  return { x, y };
}

/** A list argument: must be an array. */
function listOf(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`${what} is a list of [x, y] canvas px`);
  return v;
}

/** The person parts asked for (default "person"), each checked against the list of parts. */
function partsOf(v: unknown): PersonPart[] {
  if (v === undefined) return ["person"];
  const list = listOf(v, `parts (one or more of ${PERSON_PARTS.join(", ")})`);
  if (list.length === 0) throw new Error(`parts needs one or more of ${PERSON_PARTS.join(", ")}`);
  return list.map((p) => {
    if (typeof p !== "string" || !PERSON_PARTS.includes(p as PersonPart)) {
      throw new Error(`unknown part ${JSON.stringify(p)}: use ${PERSON_PARTS.join(", ")}`);
    }
    return p as PersonPart;
  });
}
