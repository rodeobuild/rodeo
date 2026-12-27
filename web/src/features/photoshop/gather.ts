// Gathers the active design layer of the open drawing into a Photoshop document (PsdDoc) for the
// PSD writer: each picture becomes a pixel layer over the canvas, each group a layer group, hidden
// objects hidden layers, opacity, fill and blend from the Photoshop Layer record. Lines, shapes and
// text are rasterised, each run of them as one "Vector Objects" layer. A layer with no picture is
// one flattened picture at 150 ppi. Reads the drawing; changes nothing. Browser only (canvases).

import { exportSvg } from "@rodeo.build/svg/write";
import { svgPaperMm, svgToCanvas, svgViewing } from "../../export/png.ts";
import { hiddenObjects } from "../../app/hiddenObjects.ts";
import { layerPropsOf } from "../../app/raster/layerProps.ts";
import { docCanvas, isImage, ppiOf, readRaster, type DocCanvas } from "../../app/raster/pixels.ts";
import { store } from "../../app/state.ts";
import type { BBox, ObjectInfo, VwxDocument } from "@rodeo.build/vwx";
import { withHeldImages } from "@rodeo.build/vwx/held";
import type { PsdDoc, PsdLayer } from "@rodeo.build/psd/types";

/** Density of a flattened picture of a layer with no pictures, pixels per inch. */
const FLAT_PPI = 150;

/** Percent (0–100) of Rodeo's opacity or fill as PSD's 0–255. */
function byteOf(percent: number): number {
  return Math.round((Math.min(100, Math.max(0, percent)) * 255) / 100);
}

/** An empty PSD layer of the given kind and picture. */
function layerOf(name: string, left: number, top: number, width: number, height: number, rgba: Uint8ClampedArray, extra: Partial<PsdLayer>): PsdLayer {
  return {
    name,
    kind: "pixel",
    left,
    top,
    width,
    height,
    rgba,
    opacity: 255,
    fill: 255,
    blend: "normal",
    hidden: false,
    clipped: false,
    locked: false,
    children: [],
    ...extra,
  };
}

/** Whether an object is a picture (a plain boolean: the type guard would narrow the code after it to nothing). */
function pictureOf(o: ObjectInfo): boolean {
  return isImage(o);
}

/** Pixels of `canvas` as RGBA bytes. */
function pixelsOf(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("the browser has no 2D canvas");
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** An image object's pixels, resampled to `w` × `h` when they are not that size already. */
async function picturePixels(obj: ObjectInfo, w: number, h: number): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const r = await readRaster(obj);
  if (r.width === w && r.height === h) return { rgba: r.data, width: w, height: h };
  const src = new OffscreenCanvas(r.width, r.height);
  src.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.width, r.height), 0, 0);
  const dst = new OffscreenCanvas(w, h);
  const ctx = dst.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("the browser has no 2D canvas");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, w, h);
  return { rgba: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

/** The objects of a drawing, looked up by parent: the top-level ones of a layer and each group's children, in drawing order. */
interface Tree {
  readonly top: readonly ObjectInfo[];
  childrenOf(id: string): readonly ObjectInfo[];
}

function treeOf(doc: VwxDocument, layerId: string): Tree {
  const all = doc.objects(layerId);
  const kids = new Map<string, ObjectInfo[]>();
  const top: ObjectInfo[] = [];
  for (const o of all) {
    if (o.parentId === null) top.push(o);
    else {
      const list = kids.get(o.parentId) ?? [];
      list.push(o);
      kids.set(o.parentId, list);
    }
  }
  return { top, childrenOf: (id) => kids.get(id) ?? [] };
}

/** `doc` with only the objects of the layer that sit in (or inside) `keep`: what a run of vector objects draws. */
function onlyIn(doc: VwxDocument, layerId: string, keep: ReadonlySet<string>): VwxDocument {
  const inKeep = (o: ObjectInfo): boolean => {
    let cur: ObjectInfo | null = o;
    while (cur) {
      if (keep.has(cur.id)) return true;
      cur = cur.parentId === null ? null : doc.object(cur.parentId);
    }
    return false;
  };
  return new Proxy(doc, {
    get(target, prop) {
      if (prop === "objects") return (l: string) => (l === layerId ? target.objects(l).filter(inKeep) : target.objects(l));
      const v: unknown = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** Rasterises the objects `keep` (top-level ids of one level) over the canvas: a canvas-size picture. */
async function rasterRun(doc: VwxDocument, layerId: string, keep: ReadonlySet<string>, canvas: DocCanvas): Promise<Uint8ClampedArray> {
  const only = onlyIn(doc, layerId, keep);
  const svg = await withHeldImages(only, () => exportSvg(only, [layerId]));
  const view = svgViewing(svg, canvas.box);
  const c = await svgToCanvas(view, canvas.width, canvas.height, "");
  return pixelsOf(c);
}

/** The PSD layers (top first) for `objs` (bottom first) on the canvas, vector runs rasterised. */
async function layersFor(
  doc: VwxDocument,
  layerId: string,
  objs: readonly ObjectInfo[],
  tree: Tree,
  canvas: DocCanvas,
  hidden: ReadonlySet<string>,
  revisionKey: number,
): Promise<PsdLayer[]> {
  const out: PsdLayer[] = [];
  const dens = canvas.width / (canvas.box.x1 - canvas.box.x0);
  let run: ObjectInfo[] = [];
  let runHidden = false;
  const flushRun = async (): Promise<void> => {
    if (run.length === 0) return;
    const keep = new Set(run.map((o) => o.id));
    const rgba = await rasterRun(doc, layerId, keep, canvas);
    out.push(layerOf("Vector Objects", 0, 0, canvas.width, canvas.height, rgba, { hidden: runHidden }));
    run = [];
  };
  for (let k = 0; k < objs.length; k++) {
    const o = objs[k];
    if (pictureOf(o)) {
      await flushRun();
      const box = o.shape!.bbox as BBox;
      const left = Math.round((box.x0 - canvas.box.x0) * dens);
      const top = Math.round((canvas.box.y1 - box.y1) * dens);
      const w = Math.max(1, Math.round((box.x1 - box.x0) * dens));
      const hgt = Math.max(1, Math.round((box.y1 - box.y0) * dens));
      const picture = await picturePixels(o, w, hgt);
      const props = layerPropsOf(doc, o, revisionKey);
      out.push(
        layerOf(o.name || `Layer ${k + 1}`, left, top, picture.width, picture.height, picture.rgba, {
          opacity: byteOf(props.opacity),
          fill: byteOf(props.fill),
          blend: props.blend,
          hidden: hidden.has(o.id),
        }),
      );
      continue;
    }
    if (o.kind === "group") {
      await flushRun();
      const kids = tree.childrenOf(o.id);
      const children = await layersFor(doc, layerId, kids, tree, canvas, hidden, revisionKey);
      const props = layerPropsOf(doc, o, revisionKey);
      out.push({
        name: o.name || `Group ${k + 1}`,
        kind: "group",
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        rgba: new Uint8ClampedArray(0),
        opacity: byteOf(props.opacity),
        fill: 255,
        blend: props.blend,
        hidden: hidden.has(o.id),
        clipped: false,
        locked: false,
        children,
        closed: false,
      });
      continue;
    }
    // a vector object: a run is consecutive ones with the same visibility
    const isHidden = hidden.has(o.id);
    if (run.length > 0 && isHidden !== runHidden) await flushRun();
    runHidden = isHidden;
    run.push(o);
  }
  await flushRun();
  return out.reverse();
}

/** The active design layer as a Photoshop document, ready for writePsd. Throws with a plain reason. */
export async function gatherPsd(): Promise<PsdDoc | null> {
  const session = store.session;
  const layerId = store.activeLayerId;
  if (!session || !layerId) return null;
  const doc = session.doc;
  const tree = treeOf(doc, layerId);
  if (tree.top.length === 0) return null;
  const hidden = hiddenObjects();
  const revisionKey = NaN;

  const canvas = await docCanvas();
  if (canvas && tree.top.some((o) => isImage(o))) {
    const ppi = ppiOf(canvas.box, canvas.width);
    const layers = await layersFor(doc, layerId, tree.top, tree, canvas, hidden, revisionKey);
    return { width: canvas.width, height: canvas.height, ppi: Math.round(ppi * 100) / 100, mode: "rgb", depth: 8, layers, composite: null, big: false };
  }

  // no picture to build the canvas from: one flattened picture of the layer at 150 ppi
  const svg = await withHeldImages(doc, () => exportSvg(doc, [layerId]));
  const paper = svgPaperMm(svg, 1);
  const box: BBox = { x0: 0, y0: 0, x1: paper.width, y1: paper.height };
  const flat: DocCanvas = {
    box,
    width: Math.max(1, Math.round((paper.width / 25.4) * FLAT_PPI)),
    height: Math.max(1, Math.round((paper.height / 25.4) * FLAT_PPI)),
  };
  const rgba = await rasterRun(doc, layerId, new Set(tree.top.map((o) => o.id)), flat);
  const layer = layerOf("Drawing", 0, 0, flat.width, flat.height, rgba, { hidden: false });
  return { width: flat.width, height: flat.height, ppi: FLAT_PPI, mode: "rgb", depth: 8, layers: [layer], composite: null, big: false };
}
