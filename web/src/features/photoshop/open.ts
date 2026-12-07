// Opening a Photoshop document (PSD or PSB) into the open drawing: its layers become image objects
// on the active layer (groups become Rodeo groups), each with its pixels, opacity, fill, blend mode
// and hidden state, as one undo step. Text, shape and smart layers keep their pixels; adjustment and
// fill layers have none to keep and are left out. The canvas is the bottom picture's box, so the
// bottom picture is padded to the whole canvas. Built by the PSD team.

import { attempt, setSelection } from "../../app/commands.ts";
import { changeHidden } from "../../app/hiddenObjects.ts";
import { setLayerProps, PLAIN, type LayerProps } from "../../app/raster/layerProps.ts";
import { mmPerPixel, pngOf } from "../../app/raster/pixels.ts";
import { newRaster, type Raster } from "../../app/raster/types.ts";
import type { EditSession } from "../../core/index.ts";
import { store } from "../../app/state.ts";
import { toast } from "../../app/toast.ts";
import type { View } from "../../app/view.ts";
import { readPsd } from "./psd/read.ts";
import type { PsdDoc, PsdLayer } from "./psd/types.ts";

/** One layer ready to place: a picture (with its PNG) or a group of them. */
interface Item {
  readonly name: string;
  /** the picture's box on the canvas, in pixels */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** the picture's pixels, straight RGBA over the box; null for a group */
  readonly src: PsdLayer | null;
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

/** The items of `layers` (top first), bottom first. Adjustment and fill layers are counted in `skipped` and left out. */
function itemsOf(layers: readonly PsdLayer[], skipped: { count: number; effects?: number }): Item[] {
  const out: Item[] = [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (l.kind === "group") {
      const children = itemsOf(l.children, skipped);
      if (children.length === 0) continue;
      out.push({ name: l.name, left: 0, top: 0, width: 0, height: 0, src: null, props: propsOf(l), hidden: l.hidden, children });
      continue;
    }
    // a shape whose pixels the file leaves out has only its vector data, which isn't drawn: counted with the fills
    if (l.kind === "adjustment" || l.kind === "fill" || (l.kind === "shape" && (l.width <= 0 || l.height <= 0))) {
      skipped.count++;
      continue;
    }
    if (l.width <= 0 || l.height <= 0) continue;
    if (l.effects?.some((e) => e.enabled && e.shown)) skipped.effects = (skipped.effects ?? 0) + 1;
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
  if (bottom && bottom.children.length === 0) return [onCanvas(bottom, w, h), ...items.slice(1)];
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
    const s = it.src!;
    const raster: Raster = { width: s.width, height: s.height, data: new Uint8ClampedArray(s.rgba) };
    out.set(it, await pngOf(raster));
  }
  return out;
}

/** Places `items` (bottom first) on `layerId`, groups included. Returns their top-level ids, bottom first. */
function place(s: EditSession, layerId: string, items: readonly Item[], pngs: ReadonlyMap<Item, Uint8Array>, canvas: { mm: number; hMm: number }, hidden: string[]): string[] {
  const ids: string[] = [];
  for (const it of items) {
    let id: string;
    if (it.children.length > 0) {
      const kids = place(s, layerId, it.children, pngs, canvas, hidden);
      if (kids.length === 0) continue;
      id = s.groupObjects(kids);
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
  const doc: PsdDoc = await readPsd(new Uint8Array(await file.arrayBuffer()));
  const skipped: { count: number; effects?: number } = { count: 0 };
  const w = doc.width;
  const h = doc.height;
  // one drawing unit is a millimetre; a pixel spans what the file's resolution says
  const mm = mmPerPixel(doc.ppi);

  let items: Item[];
  if (doc.layers.length > 0) {
    items = withCanvas(itemsOf(doc.layers, skipped), w, h);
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
  const r = attempt("Open Photoshop Document", (s) => s.batch(() => place(s, layerId, items, pngs, { mm, hMm: h * mm }, hidden)));
  if (!r) throw new Error("the layers could not be placed");
  if (hidden.length) changeHidden(hidden, []);
  if (r.value.length) setSelection([r.value[r.value.length - 1]]);
  if (skipped.count > 0) toast(`${skipped.count} adjustment, fill or shape ${skipped.count === 1 ? "layer was" : "layers were"} left out.`, "info");
  if (skipped.effects) toast(`${skipped.effects} ${skipped.effects === 1 ? "layer has" : "layers have"} layer effects, drawn without them.`, "info");
}
