// Opening a Photoshop document (PSD or PSB) into the open drawing: its layers become image objects
// on the active layer (groups become Rodeo groups), each with its pixels, opacity, fill, blend mode
// and hidden state, as one undo step. Shape layers become polygons from their vector masks, filled
// with their solid colour or gradient and stroked when the file strokes them; solid and gradient
// fill layers become a rectangle over the canvas, clipped by their vector mask when they have one.
// Text and smart layers keep their pixels; adjustment layers and pattern fills have nothing to keep
// and are left out. The canvas is the bottom picture's box, so the bottom picture is padded to the
// whole canvas. Built by the PSD team.

import { attempt, setSelection } from "../../app/commands.ts";
import { addGradientFilled } from "../../app/buildingWrite.ts";
import { changeHidden } from "../../app/hiddenObjects.ts";
import { setLayerProps, PLAIN, type LayerProps } from "../../app/raster/layerProps.ts";
import { mmPerPixel, pngOf } from "../../app/raster/pixels.ts";
import { newRaster, type Raster } from "@rodeo.build/raster/types";
import { colorMatcher } from "../../app/pdfImport.ts";
import type { PdfColor } from "@rodeo.build/pdf/read";
import { joinHoles } from "../../app/surfaces.ts";
import type { DrawnGradient } from "@rodeo.build/vwx/building";
import type { Attributes, EditSession, GradientStop, NewShape, Pt } from "@rodeo.build/vwx";
import { store } from "../../app/state.ts";
import { toast } from "../../app/toast.ts";
import { withWasm } from "../../app/formatWasm.ts";
import type { View } from "../../app/view.ts";
import { readPsd } from "@rodeo.build/psd/read";
import type { PsdDoc, PsdLayer } from "@rodeo.build/psd/types";
import type { PsdGradient, PsdPaint, Rgb } from "@rodeo.build/psd/paint";

/** What placing needs beside the picture: the gradients made so far and the drawing's palette index of a colour. */
interface Ctx {
  readonly made: Map<string, number>;
  readonly colorOf: (c: PdfColor) => number;
}

/** The canvas's scale: a pixel's drawing millimetres (mm), the canvas height in drawing millimetres, and a pixel's paper millimetres (paperMm, at the file's resolution). */
interface Canvas {
  readonly mm: number;
  readonly hMm: number;
  readonly paperMm: number;
}

/** A PSD colour (0 to 255 a channel) as the palette index the drawing has for it. */
function indexOf(ctx: Ctx, rgb: Rgb): number {
  return ctx.colorOf({ r: rgb[0] / 255, g: rgb[1] / 255, b: rgb[2] / 255 });
}
import { canvasRing, gradientMapPx, outlinesBox, paintRgba, regionOf, strokeOutlines, type Box, type Outline, type Px } from "@rodeo.build/psd/shapes";

/** A vector layer ready to place: its regions in canvas pixels, its fill and its stroke. */
interface Vector {
  /** each region is an outer ring and the holes in it, in canvas pixels */
  readonly regions: readonly (readonly (readonly Px[])[])[];
  /** the solid colour or gradient filling the regions; none when they are not filled */
  readonly paint?: PsdPaint;
  /** the box a gradient is laid over: the canvas for a fill, the shape's own bounds for a shape */
  readonly box: Box;
  /** the layer's opacity × fill, 0 to 100 */
  readonly fillOpacity: number;
  readonly stroke?: { readonly rgb: Rgb; readonly width: number; readonly opacity: number; readonly outlines: readonly Outline[] };
}

/** One layer ready to place: a picture (with its PNG), a vector shape, or a group of them. */
interface Item {
  readonly name: string;
  /** the picture's box on the canvas, in pixels */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** the picture's pixels, straight RGBA over the box; null for a group or a vector */
  readonly src: PsdLayer | null;
  readonly vector?: Vector;
  readonly props: LayerProps;
  readonly hidden: boolean;
  readonly children: readonly Item[];
}

/** Percent (0–100) from a PSD's 0–255 value. */
function percentOf(v: number): number {
  return (Math.min(255, Math.max(0, v)) * 100) / 255;
}

/** A layer's opacity, fill and blend as Rodeo's percentages and blend mode. */
function propsOf(l: PsdLayer): LayerProps {
  return { opacity: percentOf(l.opacity), fill: percentOf(l.fill), blend: l.blend };
}

/** True when a layer's properties are Photoshop's defaults. */
function isPlain(p: LayerProps): boolean {
  return p.opacity === PLAIN.opacity && p.fill === PLAIN.fill && p.blend === PLAIN.blend;
}

/** A colour as Rodeo's #rrggbb. */
function hexOf(rgb: Rgb): string {
  return "#" + rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
}

/**
 * The vector of a shape or fill layer, or undefined when it has nothing to draw: a shape with no
 * outline or no fill and no stroke, a fill with a pattern (not drawn) or no paint. A shape's fill is
 * its solid colour or gradient (none when the file's fill is off); a fill layer covers the canvas,
 * clipped by its vector mask.
 */
function vectorOf(l: PsdLayer, w: number, h: number): Vector | undefined {
  const vm = l.vectorMask;
  const paint = l.paint && l.paint.kind !== "pattern" ? l.paint : undefined;
  const fillOpacity = (l.opacity / 255) * (l.fill / 255) * 100;
  if (l.kind === "fill") {
    if (!paint) return undefined;
    const regions = vm ? regionOf(vm, w, h) : [[canvasRing(w, h)]];
    return { regions, paint, box: { x0: 0, y0: 0, x1: w, y1: h }, fillOpacity };
  }
  if (!vm || vm.subpaths.length === 0) return undefined;
  const outlines = strokeOutlines(vm);
  const box = outlinesBox(outlines) ?? { x0: 0, y0: 0, x1: w, y1: h };
  const regions = regionOf(vm, w, h);
  const st = l.stroke;
  const stroke = st && st.enabled && st.rgb && outlines.length > 0 ? { rgb: st.rgb, width: st.width, opacity: st.opacity, outlines } : undefined;
  if (!paint && !stroke) return undefined;
  return { regions: paint ? regions : [], paint, box, fillOpacity, stroke };
}

/** The items of `layers` (top first), bottom first. Layers left out are counted in `skipped`. */
function itemsOf(layers: readonly PsdLayer[], skipped: { count: number; effects?: number }, w: number, h: number): Item[] {
  const out: Item[] = [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (l.kind === "group") {
      const children = itemsOf(l.children, skipped, w, h);
      if (children.length === 0) continue;
      out.push({ name: l.name, left: 0, top: 0, width: 0, height: 0, src: null, props: propsOf(l), hidden: l.hidden, children });
      continue;
    }
    if (l.kind === "adjustment") {
      skipped.count++;
      continue;
    }
    if (l.effects?.some((e) => e.enabled && e.shown)) skipped.effects = (skipped.effects ?? 0) + 1;
    // a fill under a pixel mask is its colour or gradient as pixels, cut by the mask
    if (l.kind === "fill" && l.fillMask && l.paint && l.paint.kind !== "pattern") {
      const src: PsdLayer = { ...l, kind: "pixel", left: 0, top: 0, width: w, height: h, rgba: paintRgba(l.paint, w, h, l.fillMask), children: [] };
      out.push({ name: l.name, left: 0, top: 0, width: w, height: h, src, props: propsOf(l), hidden: l.hidden, children: [] });
      continue;
    }
    if (l.kind === "shape" || l.kind === "fill") {
      // a pattern fill is not drawn: it is counted, and a shape's stroke still goes in
      if (l.paint?.kind === "pattern") skipped.count++;
      const v = vectorOf(l, w, h);
      if (v) {
        out.push({ name: l.name, left: 0, top: 0, width: 0, height: 0, src: null, vector: v, props: { opacity: PLAIN.opacity, fill: PLAIN.fill, blend: l.blend }, hidden: l.hidden, children: [] });
        continue;
      }
      // a shape whose pixels the file leaves out has only its vector data; a fill with a pattern, or none, is counted as left out
      if (l.kind === "fill" || l.width <= 0 || l.height <= 0) {
        skipped.count++;
        continue;
      }
    }
    if (l.width <= 0 || l.height <= 0) continue;
    out.push({ name: l.name, left: l.left, top: l.top, width: l.width, height: l.height, src: l, props: propsOf(l), hidden: l.hidden, children: [] });
  }
  return out;
}

/** The bottom picture padded to the whole canvas `w` × `h`: its pixels at its own place, clear elsewhere. */
function onCanvas(it: Item, w: number, h: number): Item {
  const s = it.src!;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < s.height; y++) {
    const cy = s.top + y;
    if (cy < 0 || cy >= h) continue;
    for (let x = 0; x < s.width; x++) {
      const cx = s.left + x;
      if (cx < 0 || cx >= w) continue;
      const from = (y * s.width + x) * 4;
      const to = (cy * w + cx) * 4;
      data[to] = s.rgba[from];
      data[to + 1] = s.rgba[from + 1];
      data[to + 2] = s.rgba[from + 2];
      data[to + 3] = s.rgba[from + 3];
    }
  }
  const src: PsdLayer = { ...s, left: 0, top: 0, width: w, height: h, rgba: data };
  return { ...it, left: 0, top: 0, width: w, height: h, src };
}

/** Makes the canvas: the bottom item becomes the whole canvas; with none that is a picture, a clear Background goes under all. */
function withCanvas(items: Item[], w: number, h: number): Item[] {
  const bottom = items[0];
  if (bottom && bottom.children.length === 0 && bottom.src) return [onCanvas(bottom, w, h), ...items.slice(1)];
  const clear: PsdLayer = {
    name: "Background",
    kind: "pixel",
    left: 0,
    top: 0,
    width: w,
    height: h,
    rgba: newRaster(w, h).data,
    opacity: 255,
    fill: 255,
    blend: "normal",
    hidden: false,
    clipped: false,
    locked: false,
    children: [],
  };
  return [{ name: "Background", left: 0, top: 0, width: w, height: h, src: clear, props: PLAIN, hidden: false, children: [] }, ...items];
}

/** Encodes every picture's pixels as PNG, keeping each item's place. */
async function pngsOf(items: readonly Item[]): Promise<Map<Item, Uint8Array>> {
  const out = new Map<Item, Uint8Array>();
  for (const it of items) {
    if (it.children.length > 0) {
      for (const [k, v] of await pngsOf(it.children)) out.set(k, v);
      continue;
    }
    if (!it.src) continue;
    const s = it.src;
    const raster: Raster = { width: s.width, height: s.height, data: new Uint8ClampedArray(s.rgba) };
    out.set(it, await pngOf(raster));
  }
  return out;
}

/** The canvas's pixels to the drawing's millimetres: x across, y up from the bottom. */
function mmOf(p: Px, canvas: Canvas): Pt {
  return { x: p.x * canvas.mm, y: canvas.hMm - p.y * canvas.mm };
}

/** A gradient's stops as Rodeo's, colours as #rrggbb. */
function stopsOf(g: PsdGradient): GradientStop[] {
  return g.stops.map((s) => ({ at: s.at, color: hexOf(s.rgb), opacity: s.opacity, midpoint: s.midpoint }));
}

/** The gradient's map in drawing units: the pixel map of gradientMapPx, its second axis turned a quarter round from the first. */
function mapOf(g: PsdGradient, box: Box, canvas: Canvas): DrawnGradient["map"] {
  const m = gradientMapPx(g, box);
  const o = m.origin;
  const u = m.u;
  // the other axis: square to the first for a linear ramp, the radius's length for a radial one
  const v: Px = m.shape === 1 ? { x: o.x - (u.y - o.y), y: o.y + (u.x - o.x) } : { x: o.x, y: o.y + Math.hypot(u.x - o.x, u.y - o.y) };
  return { origin: mmOf(o, canvas), u: mmOf(u, canvas), v: mmOf(v, canvas), shape: m.shape };
}

/**
 * Places one vector layer: each region as a polygon (its holes joined to its outline) filled with the
 * layer's colour or gradient, and its stroke as one polygon or polyline per outline. Returns the ids
 * made, grouped when there are several. The layer's opacity × fill is the fill's opacity.
 */
function placeVector(s: EditSession, layerId: string, v: Vector, canvas: Canvas, ctx: Ctx): string[] {
  const ids: string[] = [];
  const cls = store.activeClassIndex;
  const noPen: Partial<Attributes> = { lineStyle: 0 };
  if (v.paint && v.paint.kind !== "pattern") {
    const fillFore = v.paint.kind === "solid" ? indexOf(ctx, v.paint.rgb) : undefined;
    for (const region of v.regions) {
      const [outer, ...holes] = region;
      if (!outer || outer.length < 3) continue;
      const ring = outer.map((p) => mmOf(p, canvas));
      const points = holes.length ? joinHoles(ring, holes.map((h) => h.map((p) => mmOf(p, canvas)))) : ring;
      const shape: NewShape = { kind: "polygon", points, closed: true };
      if (v.paint.kind === "solid") {
        ids.push(s.addObject(layerId, shape, cls, { ...noPen, fillPattern: 1, fillFore, fillBack: fillFore, fillOpacity: v.fillOpacity }));
      } else {
        const g = v.paint.gradient;
        // the gradient is named as the file names it, not as its layer: its name would then clash with the layer's object
        const drawn: DrawnGradient = { name: g.name || "Gradient", stops: stopsOf(g), map: mapOf(g, v.box, canvas) };
        const id = addGradientFilled(s, ctx.made, layerId, shape, cls, { ...noPen, fillOpacity: v.fillOpacity }, drawn);
        if (id !== null) ids.push(id);
      }
    }
  }
  if (v.stroke) {
    // a stroke's weight is in pixels of the file, drawn on paper at the file's resolution (not at the
    // drawing's scale); a pen's weight is in mils (1000 to the inch)
    const mils = Math.max(2, Math.round((v.stroke.width * canvas.paperMm * 1000) / 25.4));
    const pen: Partial<Attributes> = { lineStyle: 2, lineWeight: mils, penFore: indexOf(ctx, v.stroke.rgb), penOpacity: v.stroke.opacity * v.fillOpacity, fillPattern: 0 };
    for (const o of v.stroke.outlines) {
      const points = o.points.map((p) => mmOf(p, canvas));
      const shape: NewShape = { kind: "polygon", points, closed: o.closed && points.length >= 3 };
      ids.push(s.addObject(layerId, shape, cls, pen));
    }
  }
  return ids;
}

/** Places `items` (bottom first) on `layerId`, groups included. Returns their top-level ids, bottom first. */
function place(s: EditSession, layerId: string, items: readonly Item[], pngs: ReadonlyMap<Item, Uint8Array>, canvas: Canvas, hidden: string[], ctx: Ctx): string[] {
  const ids: string[] = [];
  for (const it of items) {
    let id: string;
    if (it.children.length > 0) {
      const kids = place(s, layerId, it.children, pngs, canvas, hidden, ctx);
      if (kids.length === 0) continue;
      id = s.groupObjects(kids);
    } else if (it.vector) {
      const made1 = placeVector(s, layerId, it.vector, canvas, ctx);
      if (made1.length === 0) continue;
      id = made1.length === 1 ? made1[0] : s.groupObjects(made1);
    } else {
      const x0 = it.left * canvas.mm;
      const y1 = canvas.hMm - it.top * canvas.mm;
      const x1 = (it.left + it.width) * canvas.mm;
      const y0 = y1 - it.height * canvas.mm;
      const bytes = pngs.get(it)!;
      id = s.addObject(layerId, { kind: "image", x0, y0, x1, y1, bytes, mime: "image/png", width: it.width, height: it.height }, store.activeClassIndex);
    }
    if (it.name) s.setObjectName(id, it.name);
    if (!isPlain(it.props)) setLayerProps(s, [id], it.props);
    if (it.hidden) hidden.push(id);
    ids.push(id);
  }
  return ids;
}

/**
 * The items with unique names: a drawing's object names are unique and never a layer's name, so a
 * repeated name gets " 2", " 3"… (Photoshop allows repeats; Rodeo does not).
 */
function uniqueNames(items: readonly Item[], taken: Set<string>): Item[] {
  return items.map((it) => {
    let name = it.name;
    if (name) {
      let n = 2;
      const base = name;
      while (taken.has(name)) name = `${base} ${n++}`;
      taken.add(name);
    }
    return { ...it, name, children: uniqueNames(it.children, taken) };
  });
}

/** Names in use in the open drawing: its layers' and its objects'. */
function namesInUse(): Set<string> {
  const names = new Set<string>();
  const doc = store.session?.doc;
  if (!doc) return names;
  for (const l of doc.layers()) {
    names.add(l.name);
    for (const o of doc.objects(l.id)) if (o.name) names.add(o.name);
  }
  return names;
}

/** Places the layers of the PSD or PSB `file` in the open drawing. Throws when it can't be read. */
export async function importPsd(file: File, view: View): Promise<void> {
  void view;
  // the module reads the file (psd.wasm); until it is started, or where it hands a file over, the TypeScript does
  await withWasm(import("@rodeo.build/psd/wasm"), "psd").catch(() => undefined);
  const doc: PsdDoc = await readPsd(new Uint8Array(await file.arrayBuffer()));
  const skipped: { count: number; effects?: number } = { count: 0 };
  const w = doc.width;
  const h = doc.height;
  // one drawing unit is a millimetre; a pixel spans what the file's resolution says
  const mm = mmPerPixel(doc.ppi);

  let items: Item[];
  if (doc.layers.length > 0) {
    items = withCanvas(itemsOf(doc.layers, skipped, w, h), w, h);
  } else {
    if (!doc.composite) throw new Error("the file has no layers or picture");
    const flat: PsdLayer = {
      name: "Background",
      kind: "pixel",
      left: 0,
      top: 0,
      width: w,
      height: h,
      rgba: doc.composite,
      opacity: 255,
      fill: 255,
      blend: "normal",
      hidden: false,
      clipped: false,
      locked: false,
      children: [],
    };
    items = [{ name: "Background", left: 0, top: 0, width: w, height: h, src: flat, props: PLAIN, hidden: false, children: [] }];
  }

  const layerId = store.activeLayerId;
  if (!layerId) throw new Error("the drawing has no layer to put the layers on");
  items = uniqueNames(items, namesInUse());
  const pngs = await pngsOf(items);
  const hidden: string[] = [];
  const ctx: Ctx = { made: new Map<string, number>(), colorOf: colorMatcher() };
  const r = attempt("Open Photoshop Document", (s) => s.batch(() => place(s, layerId, items, pngs, { mm, hMm: h * mm, paperMm: 25.4 / doc.ppi }, hidden, ctx)));
  if (!r) throw new Error("the layers could not be placed");
  if (hidden.length) changeHidden(hidden, []);
  if (r.value.length) setSelection([r.value[r.value.length - 1]]);
  if (skipped.count > 0) toast(`${skipped.count} adjustment, pattern or empty layer ${skipped.count === 1 ? "was" : "were"} left out.`, "info");
  if (skipped.effects) toast(`${skipped.effects} ${skipped.effects === 1 ? "layer has" : "layers have"} layer effects, drawn without them.`, "info");
}
