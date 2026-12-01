// The picture tool: the agents paint on the drawing's pictures (the Photoshop layers of raster/), in
// canvas pixels (x right, y down, from the canvas's top-left). It reads the canvas and its layers,
// makes a canvas or a layer, places a figure, strokes paths with the painting tools, makes pixel
// selections (cut-outs of an object or a person's parts too), fills and clears them, copies them to
// a layer, moves, scales, rotates and fits layers, manages layers, and runs the Modify › Bitmap
// adjustments and filters with their settings given (no dialog). Each change is one undo step with
// its name. The pixel work is in raster/ (scripted.ts, transform.ts, segment/); the actions too big
// for this file are in picture/.

import type { Pt } from "../../core/index.ts";
import { attempt, setSelection, undo } from "../../app/commands.ts";
import { changeHidden, hiddenObjects } from "../../app/hiddenObjects.ts";
import { isLockedObject, setObjectsLocked } from "../../app/lockedObjects.ts";
import { allMenus } from "../../app/menubar.ts";
import type { Item, Row } from "../../app/menu.ts";
import { store } from "../../app/state.ts";
import { foreground, background, setBackground, setForeground } from "../../app/raster/colors.ts";
import { floodMask } from "../../app/raster/flood.ts";
import { figureLandmarks, placeFigure } from "../../app/raster/figure/index.ts";
import type { FigureBody, FigureOptions, FigurePose, FigureView } from "../../app/raster/figure/types.ts";
import type { BlendMode } from "../../app/raster/blend.ts";
import { commitEdit } from "../../app/raster/layerOps.ts";
import { solidRaster, type Grid } from "../../app/raster/imageMath.ts";
import { layerPropsOf, setLayerProps, type LayerProps } from "../../app/raster/layerProps.ts";
import { commitRaster, docCanvas, imageBox, layerImages, newCanvas, nextLayerName, readRaster, targetImage } from "../../app/raster/pixels.ts";
import { combine, ellipseMask, invert, objectMask, polygonMask, rectMask, sampleOnGrid, type SelOp, type Xy } from "../../app/raster/select/ops.ts";
import { maskFor, pixelSelection, setPixelSelection } from "../../app/raster/selection.ts";
import {
  alphaMask,
  blendId,
  boxInCanvas,
  canvasToLayer,
  clearRaster,
  countSelected,
  fillRaster,
  layerPerCanvasPx,
  modeOpts,
  refineMask,
  selectionInCanvas,
  smoothPath,
  strokeRaster,
  strokeTool,
  strokeToolIds,
} from "../../app/raster/scripted.ts";
import { hexOf, newMask, newRaster, type Mask, type Raster, type Rgb } from "../../app/raster/types.ts";
import type { OptValue } from "../../app/raster/paint/mode.ts";
import type { ToolSpec } from "./llm.ts";
import type { Tool } from "./tools.ts";
import { canvasOf, colourArg, gridOf, gridOfLayer, json, layerArg, layerList, num, oneOf, open, optNum, pt, rect4, roundPt, str, writable, type Args } from "./picture/common.ts";
import { copyToLayerAct } from "./picture/copy.ts";
import { segmentMask } from "./picture/segment.ts";
import { transformAct } from "./picture/transform.ts";
import { contentRect, coverRect } from "../../app/raster/transform.ts";
import { viewOf } from "./picture/view.ts";

const ACTIONS = ["state", "view", "new_canvas", "figure", "new_layer", "copy_to_layer", "select_layer", "set_layer", "arrange_layer", "delete_layer", "transform", "stroke", "select", "fill", "clear", "colors", "command"];
const ARRANGE = ["front", "forward", "backward", "back"];
const SELECT_HOW = ["all", "none", "invert", "rect", "ellipse", "polygon", "color", "object", "person", "subject", "layer"];
const PARTS = ["hair", "face", "body", "clothes", "accessories", "person"];
const FLIPS = ["horizontal", "vertical"];
const SELECT_OP = ["new", "add", "subtract", "intersect"];

function spec(name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolSpec {
  return { type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } };
}

/** A colour for a new picture: "transparent" is clear (null), a missing colour is white. */
function fillArg(v: unknown): Rgb | null {
  if (v === undefined) return { r: 255, g: 255, b: 255 };
  if (typeof v === "string" && v.trim().toLowerCase() === "transparent") return null;
  return colourArg(v, "color");
}

function sideArg(v: unknown, what: string): number {
  const n = Math.round(num(v, what));
  if (n < 1 || n > 10000) throw new Error(`${what} is 1 to 10000 px`);
  return n;
}

/** A canvas-px box as [x0, y0, x1, y1], rounded. */
function box4(b: { x0: number; y0: number; x1: number; y1: number }): number[] {
  return [Math.round(b.x0), Math.round(b.y0), Math.round(b.x1), Math.round(b.y1)];
}

function roundRecord(lm: Readonly<Record<string, Pt>>): Record<string, Pt> {
  const out: Record<string, Pt> = {};
  for (const k of Object.keys(lm)) out[k] = roundPt(lm[k]);
  return out;
}

async function stateOf(): Promise<unknown> {
  const doc = store.session!.doc;
  const canvas = await docCanvas();
  const grid = canvas ? gridOf(canvas) : null;
  const hidden = hiddenObjects();
  const target = targetImage()?.id;
  const layers = [];
  for (const { obj, name } of layerList()) {
    const r = await readRaster(obj).catch(() => null);
    const props = layerPropsOf(doc, obj, NaN);
    const at = grid ? boxInCanvas(grid, imageBox(obj)) : null;
    const found = at && r ? contentRect(r, at) : null;
    const content = found ? coverRect(found) : null;
    const fig = figureLandmarks(obj);
    layers.push({
      id: obj.id,
      name,
      pixels: r ? [r.width, r.height] : null,
      box: at ? box4(at) : null,
      content: content ? box4(content) : null,
      opacity: props.opacity,
      fill: props.fill,
      blend: props.blend,
      hidden: hidden.has(obj.id),
      locked: isLockedObject(doc, obj),
      target: obj.id === target,
      ...(fig ? { landmarks: roundRecord(fig) } : {}),
    });
  }
  const sel = pixelSelection();
  const at = grid && sel ? selectionInCanvas(sel, grid) : null;
  return {
    canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
    layers,
    selection: at ? box4(at) : null,
    foreground: hexOf(foreground()),
    background: hexOf(background()),
  };
}

// ---- strokes, fills, selections -------------------------------------------------------

/** The stroke paths in layer pixels: each a list of points, smoothed unless it says not to be. */
function parsePaths(v: unknown, canvas: Grid, layer: Grid): Pt[][] {
  if (!Array.isArray(v)) throw new Error("paths is a list of {points, smooth, closed}");
  return v.map((p, i) => {
    const rec = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    if (!Array.isArray(rec.points) || rec.points.length === 0) throw new Error(`path ${i + 1} needs points: [[x, y], …]`);
    const pts = rec.points.map((q) => {
      const c = pt(q, "point");
      return canvasToLayer(canvas, layer, c.x, c.y);
    });
    const closed = rec.closed === true;
    if (rec.smooth !== false) return smoothPath(pts, closed);
    return closed && pts.length > 1 ? [...pts, pts[0]] : pts;
  });
}

async function strokeAct(a: Args): Promise<string> {
  const obj = layerArg(a.layer);
  writable(obj);
  const canvas = gridOf(await canvasOf());
  const { grid, raster } = await gridOfLayer(obj);
  const mode = strokeTool(a.tool === undefined ? "brush" : str(a.tool, "tool"));
  const k = layerPerCanvasPx(canvas, grid);
  const over: Record<string, OptValue> = {};
  const size = optNum(a.size);
  if (size !== undefined) over.size = size * k;
  for (const key of ["hardness", "opacity", "flow", "spacing"]) {
    const v = optNum(a[key]);
    if (v !== undefined) over[key] = v;
  }
  const paths = parsePaths(a.paths, canvas, grid);
  if (paths.length === 0) throw new Error("paths: give at least one path");
  const fg = a.color === undefined ? foreground() : colourArg(a.color, "color");
  const res = strokeRaster(raster, paths, { mode, opts: modeOpts(mode, over), fg, bg: background(), mask: maskFor(grid.box, grid.w, grid.h) });
  if (res.refused) throw new Error(res.refused);
  if (!res.dirty) return `The ${mode.label} changed nothing on ${obj.name ?? obj.id}.`;
  if (!(await commitRaster(obj.id, raster, mode.label))) throw new Error("the picture could not be saved");
  return `Stroked ${paths.length} path${paths.length === 1 ? "" : "s"} with the ${mode.label} on ${obj.name ?? obj.id}.`;
}

async function fillAct(a: Args, clear: boolean): Promise<string> {
  const obj = layerArg(a.layer);
  writable(obj);
  const { grid, raster } = await gridOfLayer(obj);
  const mask = maskFor(grid.box, grid.w, grid.h);
  let out: Raster;
  if (clear) {
    out = clearRaster(raster, mask);
  } else {
    const rgb = a.color === undefined ? foreground() : colourArg(a.color, "color");
    const opacity = Math.min(1, Math.max(0, (optNum(a.opacity) ?? 100) / 100));
    const blend: BlendMode = blendId(a.blend === undefined ? "normal" : str(a.blend, "blend"));
    out = fillRaster(raster, mask, rgb, opacity, blend, a.preserve_transparency === true);
  }
  const label = clear ? "Clear" : "Fill";
  if (!(await commitRaster(obj.id, out, label))) throw new Error("the picture could not be saved");
  return `${label} on ${obj.name ?? obj.id}${mask ? " inside the selection" : ""}.`;
}

async function selectAct(a: Args): Promise<string> {
  const how = oneOf(a.how, SELECT_HOW, "how");
  const op = oneOf(a.op ?? "new", SELECT_OP, "op") as SelOp;
  const canvas = gridOf(await canvasOf());
  const { w, h } = canvas;
  const current = pixelSelection();
  const existing = current ? sampleOnGrid(current, canvas.box, w, h) : null;
  let shape: Mask;
  let combined = true;
  switch (how) {
    case "all":
      shape = newMask(w, h, 255);
      combined = false;
      break;
    case "none":
      shape = newMask(w, h);
      combined = false;
      break;
    case "invert":
      shape = invert(existing ?? newMask(w, h, 255));
      combined = false;
      break;
    case "rect": {
      const [x0, y0, x1, y1] = rect4(a.rect);
      shape = rectMask(w, h, x0, y0, x1, y1);
      break;
    }
    case "ellipse": {
      const [x0, y0, x1, y1] = rect4(a.rect);
      shape = ellipseMask(w, h, x0, y0, x1, y1, true);
      break;
    }
    case "polygon": {
      if (!Array.isArray(a.points) || a.points.length < 3) throw new Error("points: at least three [x, y] in canvas px");
      const pts: Xy[] = a.points.map((p) => pt(p, "point"));
      shape = polygonMask(w, h, pts, true);
      break;
    }
    case "object":
    case "person": {
      const obj = layerArg(a.layer);
      const { grid, raster } = await gridOfLayer(obj);
      const mask = await segmentMask(how, a, raster, grid, canvas);
      shape = sampleOnGrid({ box: grid.box, mask }, canvas.box, w, h);
      break;
    }
    case "color":
    case "subject":
    case "layer": {
      const obj = layerArg(a.layer);
      const { grid, raster } = await gridOfLayer(obj);
      let mask: Mask;
      if (how === "color") {
        const at = pt(a.at ?? [0, 0], "at");
        const p = canvasToLayer(canvas, grid, at.x, at.y);
        mask = floodMask(raster, Math.floor(p.x), Math.floor(p.y), optNum(a.tolerance) ?? 32, a.contiguous !== false);
      } else if (how === "subject") {
        mask = objectMask(raster, null);
      } else {
        mask = alphaMask(raster);
      }
      shape = sampleOnGrid({ box: grid.box, mask }, canvas.box, w, h);
      break;
    }
    default:
      throw new Error(`how is one of ${SELECT_HOW.join(", ")}`);
  }
  const mask = refineMask(combined ? combine(op, existing, shape) : shape, {
    expand: optNum(a.expand),
    contract: optNum(a.contract),
    feather: optNum(a.feather),
  });
  const sel = { box: canvas.box, mask };
  setPixelSelection(sel);
  const n = countSelected(mask);
  const at = n ? selectionInCanvas(sel, canvas) : null;
  if (!at) return "Nothing is selected.";
  return `Selected ${n} pixels, from ${Math.round(at.x0)}, ${Math.round(at.y0)} to ${Math.round(at.x1)}, ${Math.round(at.y1)} (canvas px).`;
}

// ---- layers and canvases ------------------------------------------------------------------

async function newCanvasAct(a: Args): Promise<string> {
  open();
  if (layerImages().length) throw new Error("the active layer already has a picture: use new_layer, or select a layer that has none");
  const w = sideArg(a.width, "width");
  const h = sideArg(a.height, "height");
  const id = await newCanvas(w, h, fillArg(a.color));
  if (!id) throw new Error("the canvas could not be made");
  return `Made a ${w} × ${h} px canvas (${id}).`;
}

async function newLayerAct(a: Args): Promise<string> {
  open();
  const canvas = await canvasOf();
  const name = typeof a.name === "string" && a.name.trim() ? a.name.trim() : nextLayerName();
  const fill = fillArg(a.color === undefined ? "transparent" : a.color);
  const raster = fill ? solidRaster(canvas.width, canvas.height, { ...fill, a: 255 }) : newRaster(canvas.width, canvas.height);
  const ids = await commitEdit({ label: "New Layer", adds: [{ raster, box: canvas.box, name }], above: targetImage()?.id, select: "adds" });
  if (!ids) throw new Error("the layer could not be added");
  setPixelSelection(null);
  return `Added the layer ${name} (${ids[0]}) on top and selected it.`;
}

async function setLayerAct(a: Args): Promise<string> {
  open();
  const obj = layerArg(a.layer);
  const change: { opacity?: number; fill?: number; blend?: BlendMode } = {};
  const opacity = optNum(a.opacity);
  const fill = optNum(a.fill);
  if (opacity !== undefined) change.opacity = Math.min(100, Math.max(0, opacity));
  if (fill !== undefined) change.fill = Math.min(100, Math.max(0, fill));
  if (a.blend !== undefined) change.blend = blendId(str(a.blend, "blend"));
  const name = typeof a.name === "string" && a.name.trim() ? a.name.trim() : undefined;
  if (name !== undefined || Object.keys(change).length) {
    const done = attempt("Layer Properties", (s) =>
      s.batch(() => {
        if (name !== undefined) s.setObjectName(obj.id, name);
        if (Object.keys(change).length) setLayerProps(s, [obj.id], change as Partial<LayerProps>);
      }),
    );
    if (!done) throw new Error("the layer could not be changed");
  }
  // hiding and locking are how the Layers panel shows them: not undo steps
  if (typeof a.hidden === "boolean") changeHidden(a.hidden ? [obj.id] : [], a.hidden ? [] : [obj.id]);
  if (typeof a.locked === "boolean") setObjectsLocked([obj.id], a.locked);
  return `Layer ${name ?? obj.name ?? obj.id} updated.`;
}

function selectLayerAct(a: Args): string {
  open();
  const obj = layerArg(str(a.layer, "layer"));
  setSelection([obj.id]);
  return `Selected ${obj.name ?? obj.id}.`;
}

function arrangeAct(a: Args): string {
  open();
  const obj = layerArg(a.layer);
  const to = oneOf(a.to, ARRANGE, "to") as "front" | "forward" | "backward" | "back";
  if (!attempt("Move Layer", (s) => s.arrangeObjects([obj.id], to))) throw new Error("the layer could not be moved");
  return `Moved ${obj.name ?? obj.id} to the ${to}.`;
}

function deleteAct(a: Args): string {
  open();
  const obj = layerArg(a.layer);
  if (!attempt("Delete Layer", (s) => s.deleteObjects([obj.id]))) throw new Error("the layer could not be deleted");
  return `Deleted ${obj.name ?? obj.id}.`;
}

// ---- menu commands with their settings given ---------------------------------------------

const norm = (s: string): string => s.toLowerCase().replace(/[…]|\.\.\./g, "").replace(/\s*[›>]\s*/g, " › ").trim();

/** The menu row a path names ("Modify › Bitmap › Adjustments › Hue/Saturation…"), or the one it ends with. */
function findRow(path: string): Item | undefined {
  const want = norm(path);
  const hits: { path: string; row: Item }[] = [];
  const walk = (prefix: string, rows: readonly Row[], depth: number): void => {
    for (const row of rows) {
      if (row === "-") continue;
      const p = `${prefix} › ${row.label}`;
      if (row.items) {
        if (depth < 4) walk(p, typeof row.items === "function" ? row.items() : row.items, depth + 1);
      } else if (row.run) hits.push({ path: norm(p), row });
    }
  };
  for (const m of allMenus()) walk(m.title, m.rows, 0);
  return (hits.find((h) => h.path === want) ?? hits.find((h) => h.path.endsWith(want)))?.row;
}

async function commandAct(a: Args): Promise<string> {
  const path = str(a.path, "path");
  const row = findRow(path);
  if (!row) throw new Error(`no command ${path}: list them with commands`);
  const describe = a.describe === true;
  if (!describe && row.enabled && !row.enabled()) {
    const why = typeof row.why === "function" ? row.why() : null;
    throw new Error(`${path} is off now${why ? `: ${why}` : ""} (select_layer the picture first)`);
  }
  const settings = a.settings && typeof a.settings === "object" && !Array.isArray(a.settings) ? (a.settings as Record<string, unknown>) : {};
  const R = await import("../../app/raster/run.ts");
  const res = await R.runScripted(() => {
    row.run?.();
  }, settings, describe);
  if (res.ownDialog !== undefined) throw new Error(`${path} opens its own dialog (${res.ownDialog || "untitled"}), which needs a person; it was closed. For a layer's size or place use transform.`);
  if (res.title === null) throw new Error(`${path} gave no answer: it needs a person`);
  if (describe) {
    // a row with no settings runs at once even when only described: take that step back
    if (res.ran && !res.params) {
      undo();
      return `${res.title} has no settings: it runs at once.`;
    }
    return json({ title: res.title, settings: res.params ?? [] });
  }
  if (!res.ran) return `${res.title} did not change the picture.`;
  return res.values ? `Ran ${res.title} with ${json(res.values)}.` : `Ran ${res.title}.`;
}

// ---- figures -------------------------------------------------------------------------

async function figureAct(a: Args): Promise<string> {
  const opts: Partial<Record<keyof FigureOptions, unknown>> = {};
  if (a.view !== undefined) opts.view = oneOf(a.view, ["front", "back", "side"], "view") as FigureView;
  if (a.pose !== undefined) opts.pose = oneOf(a.pose, ["standing", "walking"], "pose") as FigurePose;
  if (a.body !== undefined) opts.body = oneOf(a.body, ["woman", "man"], "body") as FigureBody;
  if (a.height_pct !== undefined) opts.heightPct = Math.min(100, Math.max(10, num(a.height_pct, "height_pct")));
  if (a.color !== undefined) opts.color = hexOf(colourArg(a.color, "color"));
  if (a.guides !== undefined) opts.guides = a.guides === true;
  if (a.center !== undefined) opts.center = pt(a.center, "center");
  if (a.add_layer !== undefined) opts.addLayer = a.add_layer !== false;
  const placed = await placeFigure(opts as Partial<FigureOptions>);
  if (!placed) throw new Error("no drawing is open");
  const lm: Record<string, Pt> = {};
  for (const k of Object.keys(placed.landmarks)) lm[k] = roundPt(placed.landmarks[k]);
  return `Placed a ${placed.options.view} ${placed.options.body} figure (${placed.options.pose}) as ${placed.id}; paint on its clear layer ${placed.layerId ?? "(none)"}. Landmarks in canvas px: ${json(lm)}`;
}

// ---- the tool ------------------------------------------------------------------------

const STROKE_TOOLS = strokeToolIds().join(", ");

/** What the tool card says while each action runs. */
const LABELS: Record<string, string> = {
  state: "Reading the pictures",
  view: "Looking at the picture",
  new_canvas: "Making a canvas",
  figure: "Placing a figure",
  new_layer: "Adding a layer",
  copy_to_layer: "Copying to a new layer",
  select_layer: "Choosing a layer",
  set_layer: "Changing a layer",
  arrange_layer: "Moving a layer",
  delete_layer: "Deleting a layer",
  transform: "Transforming a layer",
  stroke: "Painting",
  select: "Selecting pixels",
  fill: "Filling",
  clear: "Clearing pixels",
  colors: "Setting colours",
};

export const pictureTool: Tool = {
  spec: spec(
    "picture",
    `Paints and composes the drawing's pictures (the Photoshop layers of its canvas) in canvas pixels: x right, y down, from the canvas's top-left. Start with state (each layer's box and content = its opaque pixels' bounds, in canvas px), look with view before and after a change (view rect zooms in; view layer shows one layer alone over a checkerboard; a pixel selection shows with the rest dimmed). new_canvas makes the first picture; new_layer adds one on top. figure places a person's outline (an adult in everyday proportions; front, back or side, standing or walking, woman or man) on a locked picture layer with a clear layer above it to paint the costume on, and gives its landmarks (head_top, chin, shoulder_left, bust_left, waist_right, hip_left, knee_right, ankle_left… in canvas px): draw clothes to those points on the layer above. stroke paints along paths of points (smooth through them by default; give dense points for a precise line) with a painting tool (${STROKE_TOOLS}; brush by default). select makes a pixel selection: all, none, invert, rect, ellipse, polygon, color = magic wand at a point, object = the object under the point at (a hat, a head, a mannequin; extra points on the same object help), person = the parts of a person in a photo (parts: hair, face, body = skin, clothes, accessories = hats, glasses, jewellery; person = all), subject (a rough guess from the border colours; prefer object or person on photos), layer = a layer's opaque pixels; object and person run a cut-out model in the browser. Refine with op (add, subtract, intersect), expand, contract, feather. fill and clear paint or erase the selection. copy_to_layer copies the selected pixels of a layer (or cut: true moves them) to a new layer just above it, trimmed to them. transform moves, scales (percent), rotates (degrees clockwise), flips or fits a layer: fit [x0, y0, x1, y1] scales its content to fit that box, centred, as Free Transform would; with fit_from (a part of the layer, e.g. the face on a head-and-hat cut-out) that part fits the box and the rest follows, so features line up in one step. Each transform resamples the pixels: make one fit rather than many small scales, and undo (edit undo) to try again. To put one picture's part onto another (a head and hat onto a mannequin): view both, select object (or person with parts) on the source layer, view to check the selection, copy_to_layer, find the target's box (select object on the target layer gives its bounds, then select none; or read the matching feature off a zoomed view), transform fit the copy onto it (fit_from the copy's face onto the target's face when the faces should line up), arrange it in front, then match its colour and soften its edge with command (Hue/Saturation, Curves, Gaussian Blur on a feathered edge selection) and view again. set_layer, select_layer, arrange_layer and delete_layer manage layers. colors sets the foreground and background. command runs a Modify › Bitmap menu row (an adjustment or filter, e.g. "Modify › Bitmap › Adjustments › Hue/Saturation…") with its settings given, no dialog; with describe it lists the settings first; rows with dialogs of their own (Image Size…, Canvas Size…) need a person: use transform instead. Each change is one undo step with its name. Layers are named by id or name.`,
    {
      action: { type: "string", enum: ACTIONS },
      layer: { type: "string", description: "a picture layer's id or name (default the selected one)" },
      width: { type: "integer" },
      height: { type: "integer" },
      color: { type: "string", description: '"#rrggbb"; for new_canvas and new_layer also "transparent"' },
      name: { type: "string" },
      opacity: { type: "number", description: "0-100" },
      fill: { type: "number", description: "layer fill 0-100" },
      blend: { type: "string", description: "a blend mode id or label, e.g. multiply, Screen" },
      hidden: { type: "boolean" },
      locked: { type: "boolean" },
      to: { type: "string", enum: ARRANGE },
      paths: {
        type: "array",
        items: {
          type: "object",
          properties: {
            points: { type: "array", items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 } },
            smooth: { type: "boolean" },
            closed: { type: "boolean" },
          },
          required: ["points"],
        },
      },
      tool: { type: "string", description: "the painting tool, default brush" },
      size: { type: "number", description: "canvas px" },
      hardness: { type: "number" },
      flow: { type: "number" },
      spacing: { type: "number" },
      how: { type: "string", enum: SELECT_HOW },
      rect: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, description: "[x0, y0, x1, y1] in canvas px (select rect/ellipse; view: the part to show)" },
      points: { type: "array", items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }, description: "[[x, y], …] canvas px: a polygon's corners, or more points on the same object" },
      at: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "[x, y] in canvas px" },
      parts: { type: "array", items: { type: "string", enum: PARTS }, description: "select person: the parts, default person" },
      tolerance: { type: "number", description: "magic wand, 0-255, default 32" },
      contiguous: { type: "boolean" },
      op: { type: "string", enum: SELECT_OP },
      feather: { type: "number" },
      expand: { type: "number" },
      contract: { type: "number" },
      preserve_transparency: { type: "boolean" },
      foreground: { type: "string", description: '"#rrggbb"' },
      background: { type: "string", description: '"#rrggbb"' },
      grid: { type: "boolean", description: "view: grid lines, default true" },
      max: { type: "integer", description: "view: longest side in px, default 1024" },
      selection: { type: "boolean", description: "view: dim what is outside the pixel selection, default true" },
      cut: { type: "boolean", description: "copy_to_layer: move the pixels instead of copying" },
      trim: { type: "boolean", description: "copy_to_layer: crop the new layer to the copied pixels, default true" },
      fit: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, description: "transform: [x0, y0, x1, y1] canvas px to fit the layer's content into" },
      fit_from: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, description: "transform fit: the part of the layer, where it is now in canvas px (e.g. the face on a head-and-hat cut-out), to fit into the fit box instead of all of it; the rest follows" },
      stretch: { type: "boolean", description: "transform fit: fill the box exactly instead of keeping proportions" },
      scale: { anyOf: [{ type: "number" }, { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }], description: "transform: percent (100 keeps the size), or [x%, y%]" },
      rotate: { type: "number", description: "transform: degrees clockwise" },
      flip: { type: "string", enum: FLIPS },
      pivot: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "transform: centre for scale and rotate, default the content's centre" },
      move: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "transform: [dx, dy] canvas px" },
      move_to: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "transform: where the content's top-left goes" },
      method: { type: "string", description: "transform: resampling, default bicubic" },
      pose: { type: "string", enum: ["standing", "walking"] },
      body: { type: "string", enum: ["woman", "man"] },
      height_pct: { type: "number", description: "figure height, 10-100 of the canvas" },
      guides: { type: "boolean" },
      center: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
      add_layer: { type: "boolean" },
      path: { type: "string", description: "command: the menu path, e.g. Modify › Bitmap › Filter › Gaussian Blur…" },
      settings: { type: "object", description: "command: setting id to value" },
      describe: { type: "boolean", description: "command: list the settings instead of running" },
    },
    ["action"],
  ),
  label: (a) => {
    if (a.action !== "command" || typeof a.path !== "string") return LABELS[String(a.action)] ?? "Painting";
    const name = a.path.split(/\s*[›>]\s*/).pop()?.replace(/…|\.\.\./g, "") ?? "";
    return a.describe === true ? `Reading ${name}` : `Running ${name}`;
  },
  needs: "window",
  async run(a) {
    const action = oneOf(a.action, ACTIONS, "action");
    open();
    switch (action) {
      case "state":
        return { text: json(await stateOf()) };
      case "view":
        return viewOf(a);
      case "new_canvas":
        return { text: await newCanvasAct(a) };
      case "figure":
        return { text: await figureAct(a) };
      case "new_layer":
        return { text: await newLayerAct(a) };
      case "copy_to_layer":
        return { text: await copyToLayerAct(a) };
      case "transform":
        return { text: await transformAct(a) };
      case "select_layer":
        return { text: selectLayerAct(a) };
      case "set_layer":
        return { text: await setLayerAct(a) };
      case "arrange_layer":
        return { text: arrangeAct(a) };
      case "delete_layer":
        return { text: deleteAct(a) };
      case "stroke":
        return { text: await strokeAct(a) };
      case "select":
        return { text: await selectAct(a) };
      case "fill":
        return { text: await fillAct(a, false) };
      case "clear":
        return { text: await fillAct(a, true) };
      case "colors": {
        if (a.foreground !== undefined) setForeground(colourArg(a.foreground, "foreground"));
        if (a.background !== undefined) setBackground(colourArg(a.background, "background"));
        return { text: `Foreground ${hexOf(foreground())}, background ${hexOf(background())}.` };
      }
      case "command":
        return { text: await commandAct(a) };
      default:
        throw new Error("unknown action");
    }
  },
};
