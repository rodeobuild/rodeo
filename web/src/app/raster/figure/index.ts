// A figure to design clothes on: a person's outline in everyday proportions, drawn as clean lines on a
// picture layer of its own, locked, with a clear layer above it to paint the costume on. The agents
// place one and read its landmarks (where the shoulders, waist, knees… fall) to draw clothes that fit.

import type { ObjectInfo } from "@rodeo.build/vwx";
import { attempt, setSelection } from "../../commands.ts";
import { setObjectsLocked } from "../../lockedObjects.ts";
import { store } from "../../state.ts";
import { docCanvas, newCanvas, nextLayerName, pngOf, type DocCanvas } from "../pixels.ts";
import { newRaster } from "@rodeo.build/raster/types";
import { figureGeometry } from "@rodeo.build/raster/figure/geometry";
import { figureMapping, landmarkPixels, renderFigure } from "./render.ts";
import { FIGURE_DEFAULTS, FIGURE_FORMAT, type FigureBody, type FigureLandmarks, type FigureOptions, type FigurePose, type FigureView, type PlacedFigure } from "@rodeo.build/raster/figure/types";

/** The record's fields, in order; the canvas size is kept so the landmarks can be worked out again. */
const FIELDS = [
  { name: "View", kind: "text", value: "front" },
  { name: "Pose", kind: "text", value: "standing" },
  { name: "Body", kind: "text", value: "woman" },
  { name: "Height %", kind: "number", value: 90 },
  { name: "Color", kind: "text", value: "#7a7a7a" },
  { name: "Guides", kind: "boolean", value: true },
  { name: "Center X", kind: "number", value: 0 },
  { name: "Center Y", kind: "number", value: 0 },
  { name: "Canvas Width", kind: "integer", value: 0 },
  { name: "Canvas Height", kind: "integer", value: 0 },
] as const;

/** "Figure", then "Figure 2"… the first name the active layer doesn't use. */
function figureName(layerId: string): string {
  const taken = new Set((store.session?.doc.objects(layerId) ?? []).map((o) => o.name));
  if (!taken.has("Figure")) return "Figure";
  let n = 2;
  while (taken.has(`Figure ${n}`)) n++;
  return `Figure ${n}`;
}

/**
 * A clear layer the size of the canvas above what is on the active layer, selected, as one undo step
 * (pixels.ts newPixelLayer takes two). Its id, or null.
 */
async function clearLayerAbove(canvas: DocCanvas): Promise<string | null> {
  const layerId = store.activeLayerId;
  if (!layerId || !store.session) return null;
  const bytes = await pngOf(newRaster(canvas.width, canvas.height));
  const b = canvas.box;
  const made = attempt("New Layer", (s) =>
    s.batch(() => {
      const id = s.addObject(layerId, { kind: "image", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, bytes, mime: "image/png", width: canvas.width, height: canvas.height }, store.activeClassIndex);
      s.setObjectName(id, nextLayerName());
      return id;
    }),
  );
  if (!made) return null;
  setSelection([made.value]);
  return made.value;
}

/**
 * Places a figure on the active layer: a new canvas first when the layer has no picture (2400 × 3600
 * px, white), then the figure's picture layer (named "Figure", locked), then a clear layer above it,
 * selected. Null when no drawing is open.
 */
export async function placeFigure(options: Partial<FigureOptions>): Promise<PlacedFigure | null> {
  const o: FigureOptions = { ...FIGURE_DEFAULTS, ...options };
  const layerId = store.activeLayerId;
  if (!store.session || !layerId) return null;
  let canvas = await docCanvas();
  if (!canvas) {
    if (!(await newCanvas(2400, 3600))) return null;
    canvas = await docCanvas();
    if (!canvas) return null;
  }
  const heightPct = Math.min(100, Math.max(10, o.heightPct));
  const m = figureMapping(canvas.width, canvas.height, heightPct, o.center);
  const geo = figureGeometry(o.view, o.pose, o.body, o.guides);
  const bytes = await pngOf(renderFigure(geo, m, canvas.width, canvas.height, o.color));
  const b = canvas.box;
  const fields = {
    View: o.view,
    Pose: o.pose,
    Body: o.body,
    "Height %": heightPct,
    Color: o.color,
    Guides: o.guides,
    "Center X": m.cx,
    "Center Y": m.cy,
    "Canvas Width": canvas.width,
    "Canvas Height": canvas.height,
  };
  // one undo step: the picture, its name and its record
  const made = attempt("New Figure Layer", (s) =>
    s.batch(() => {
      const format = s.doc.recordFormats().find((f) => f.name === FIGURE_FORMAT)?.format ?? s.createRecordFormat(FIGURE_FORMAT, [...FIELDS]);
      const id = s.addObject(layerId, { kind: "image", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, bytes, mime: "image/png", width: canvas.width, height: canvas.height }, store.activeClassIndex);
      s.setObjectName(id, figureName(layerId));
      s.attachRecords([{ id, format, fields }]);
      return id;
    }),
  );
  if (!made) return null;
  const id = made.value;
  setObjectsLocked([id], true);
  let clear: string | null = null;
  if (o.addLayer !== false) clear = await clearLayerAbove(canvas);
  if (clear === null) setSelection([id]);
  return {
    id,
    layerId: clear,
    landmarks: landmarkPixels(geo.landmarks, m),
    options: { ...o, heightPct, center: { x: m.cx, y: m.cy } },
  };
}

/** A figure layer's landmarks in canvas pixels, from its record; null for a picture that isn't a figure. */
export function figureLandmarks(obj: ObjectInfo): FigureLandmarks | null {
  const doc = store.session?.doc;
  if (!doc) return null;
  const rec = doc.records(obj.id).find((r) => r.name === FIGURE_FORMAT);
  if (!rec) return null;
  const field = (name: string): string | number | boolean | undefined => rec.fields.find((f) => f.name === name)?.value;
  const num = (name: string): number => Number(field(name) ?? 0);
  const geo = figureGeometry(String(field("View")) as FigureView, String(field("Pose")) as FigurePose, String(field("Body")) as FigureBody, false);
  const m = figureMapping(num("Canvas Width"), num("Canvas Height"), num("Height %"), { x: num("Center X"), y: num("Center Y") });
  return landmarkPixels(geo.landmarks, m);
}
