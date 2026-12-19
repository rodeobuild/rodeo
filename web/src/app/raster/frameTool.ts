// The Frame tool (Photoshop's, key K): a drag draws a rectangular or elliptical frame (Shift keeps it
// square or round). Each frame is a new layer, "Frame 1", "Frame 2"…: a transparent picture the size
// of the frame at the canvas's resolution, with a "Photoshop Frame" record (its shape and whether it
// holds a picture). An empty frame shows Photoshop's placeholder, a grey outline with a cross, drawn
// as an overlay so it never prints or exports. Double-clicking an empty frame (with this tool or the
// Move tool), or dropping a picture file on one, puts a picture in it: scaled to fill the frame,
// centred and clipped to its shape, as one undo step "Place". The maths is in frameMath.ts.

import type { BBox, ObjectInfo, Pt } from "@rodeo.build/vwx";
import { attempt, setSelection } from "../commands.ts";
import { appContext, registerFileTaker, registerOverlay } from "../ext.ts";
import { ACCENT } from "../renderer.ts";
import { toast } from "../toast.ts";
import { BaseTool, type Painter, type PointerInfo, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import { store } from "../state.ts";
import { hiddenObjects } from "../hiddenObjects.ts";
import { drawBox } from "@rodeo.build/raster/cropMath";
import { clipToShape, coverMatrix, FRAME_SHAPES, pointInFrame, type FrameShape } from "@rodeo.build/raster/frameMath";
import { warpRaster } from "@rodeo.build/raster/perspectiveMath";
import { decode, density, docCanvas, imageBox, isImage, mmPerPixel, pngOf, readRaster, targetImage } from "./pixels.ts";
import { endLive } from "./live.ts";
import { newRaster, type Raster } from "@rodeo.build/raster/types";

/** The record format a frame carries: its shape and whether it holds a picture. */
export const FRAME_FORMAT = "Photoshop Frame";
const FRAME_FIELDS = [
  { name: "Shape", kind: "text" as const, value: "rect" },
  { name: "Holds Picture", kind: "boolean" as const, value: false },
];

/** The Move tool's id (Photoshop's Move Tool is the select tool here). */
const MOVE_TOOL = "select";

/** A frame on the page: its object, its box, its shape and whether it holds a picture. */
export interface FrameInfo {
  readonly obj: ObjectInfo;
  readonly box: BBox;
  readonly shape: FrameShape;
  readonly holds: boolean;
}

/** The frame an object is, or null: it has a "Photoshop Frame" record. */
export function frameOf(obj: ObjectInfo): FrameInfo | null {
  const s = store.session;
  if (!s || !isImage(obj)) return null;
  const rec = s.doc.records(obj.id).find((r) => r.name === FRAME_FORMAT);
  if (!rec) return null;
  const field = (name: string): unknown => rec.fields.find((f) => f.name === name)?.value;
  const shape: FrameShape = field("Shape") === "ellipse" ? "ellipse" : "rect";
  return { obj, box: imageBox(obj), shape, holds: field("Holds Picture") === true };
}

/** Every frame on the page that is shown, bottom first. */
export function framesOnPage(): FrameInfo[] {
  const doc = store.session?.doc;
  if (!doc) return [];
  const hidden = hiddenObjects();
  const out: FrameInfo[] = [];
  for (const layer of doc.layers()) {
    for (const o of doc.objects(layer.id)) {
      if (o.parentId !== null || hidden.has(o.id)) continue;
      const f = frameOf(o);
      if (f) out.push(f);
    }
  }
  return out;
}

/** The shown frame under drawing point `p`, optionally only an empty one; null when none. */
export function frameAt(p: Pt, emptyOnly: boolean): FrameInfo | null {
  let found: FrameInfo | null = null;
  for (const f of framesOnPage()) {
    if (emptyOnly && f.holds) continue;
    if (pointInFrame(f.shape, f.box, p)) found = f;
  }
  return found;
}

/** Writes the frame record (shape and picture flag) of each frame in `ids`, attaching it where there is none. Call inside an undo step. */
function setFrameFields(s: NonNullable<typeof store.session>, ids: readonly string[], shape: FrameShape, holds: boolean): void {
  const format = s.doc.recordFormats().find((f) => f.name === FRAME_FORMAT)?.format ?? s.createRecordFormat(FRAME_FORMAT, [...FRAME_FIELDS]);
  const fields = { Shape: shape, "Holds Picture": holds };
  const without = ids.filter((id) => !s.doc.records(id).some((r) => r.name === FRAME_FORMAT));
  if (without.length) s.attachRecords(without.map((id) => ({ id, format, fields })));
  s.setRecordFields(format, ids.map((id) => ({ id, fields })));
}

/** "Frame n", one more than the highest such name on the active layer. */
function nextFrameName(): string {
  const doc = store.session?.doc;
  const layer = store.activeLayerId;
  let n = 0;
  if (doc && layer) {
    for (const o of doc.objects(layer)) {
      const m = /^Frame (\d+)$/.exec(o.name ?? "");
      if (m) n = Math.max(n, Number(m[1]));
    }
  }
  return `Frame ${n + 1}`;
}

/** Pixels per drawing unit for a new frame: the canvas's when there is one, else 72 ppi as a new canvas. */
async function frameDensity(): Promise<number> {
  const c = await docCanvas();
  return c ? density(c.box, c.width) : 1 / mmPerPixel(72);
}

/**
 * Puts `src` in frame `id`: scaled to cover the frame (centred, proportions kept), clipped to its
 * shape, written into its pixels and marked as holding a picture, as one undo step "Place".
 */
export async function placeRasterInFrame(id: string, src: Raster): Promise<boolean> {
  const s = store.session;
  const obj = s?.doc.object(id);
  if (!s || !obj?.shape?.bbox) return false;
  const frame = frameOf(obj);
  if (!frame) return false;
  const cur = await readRaster(obj);
  const placed = clipToShape(warpRaster(src, cur.width, cur.height, coverMatrix(src.width, src.height, cur.width, cur.height)), frame.shape);
  const bytes = await pngOf(placed);
  const b = frame.box;
  const done = attempt("Place", (st) => {
    st.setGeometry(id, { kind: "image", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, bytes, mime: "image/png", width: cur.width, height: cur.height });
    setFrameFields(st, [id], frame.shape, true);
  });
  endLive(id, !done);
  if (done) setSelection([id]);
  return !!done;
}

/** Decodes a picture file and puts it in frame `id`. */
export async function placeFileInFrame(id: string, file: Blob): Promise<boolean> {
  try {
    return await placeRasterInFrame(id, await decode(file));
  } catch {
    toast("That picture could not be read.", "info");
    return false;
  }
}

/** Asks for a picture file (png, jpg or webp); null when cancelled. */
function pickPicture(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    let settled = false;
    const done = (f: File | null): void => {
      if (settled) return;
      settled = true;
      resolve(f);
    };
    input.addEventListener("change", () => done(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => done(null));
    input.click();
  });
}

/** The drawing point of a pointer event on the drawing canvas, or null when it is not on it. */
function worldOfEvent(e: MouseEvent): Pt | null {
  const target = e.target;
  if (!(target instanceof HTMLCanvasElement)) return null;
  const view = appContext()?.view;
  if (!view) return null;
  const r = target.getBoundingClientRect();
  return view.toWorld(e.clientX - r.left, e.clientY - r.top);
}

/** The last drop's drawing point, for the file taker that runs straight after the drop. */
let lastDrop: Pt | null = null;

// a double-click on an empty frame with the Frame or Move tool asks for a picture for it
window.addEventListener("dblclick", (e) => {
  if (store.tool !== "pxframe" && store.tool !== MOVE_TOOL) return;
  const p = worldOfEvent(e);
  const frame = p ? frameAt(p, true) : null;
  if (!frame) return;
  void pickPicture().then((file) => {
    if (file) void placeFileInFrame(frame.obj.id, file);
  });
});

// a picture dropped on a frame goes into it, not onto the page as a new picture
window.addEventListener(
  "drop",
  (e) => {
    lastDrop = worldOfEvent(e);
    setTimeout(() => {
      lastDrop = null;
    }, 0);
  },
  true,
);
registerFileTaker((files) => {
  const picture = files.find((f) => /\.(png|jpe?g|webp)$/i.test(f.name) || f.type.startsWith("image/"));
  if (!picture || !lastDrop) return false;
  const frame = frameAt(lastDrop, false);
  if (!frame) return false;
  void placeFileInFrame(frame.obj.id, picture);
  return true;
});

/** The placeholder of each empty frame: a thin grey outline with a cross through it, drawn over the page only. */
registerOverlay((p: Painter) => {
  const { ctx } = p;
  for (const f of framesOnPage()) {
    if (f.holds) continue;
    const { x0, y0, x1, y1 } = f.box;
    const outline: Pt[] = [];
    if (f.shape === "rect") {
      outline.push({ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 });
    } else {
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      for (let i = 0; i < 64; i++) {
        const t = (i / 64) * Math.PI * 2;
        outline.push({ x: cx + (Math.cos(t) * (x1 - x0)) / 2, y: cy + (Math.sin(t) * (y1 - y0)) / 2 });
      }
    }
    ctx.beginPath();
    outline.forEach((q, i) => {
      const s = p.toScreen(q);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.closePath();
    ctx.strokeStyle = "#9a9a9a";
    ctx.lineWidth = 1;
    ctx.stroke();
    const a = p.toScreen({ x: x0, y: y0 });
    const b = p.toScreen({ x: x1, y: y1 });
    const c = p.toScreen({ x: x0, y: y1 });
    const d = p.toScreen({ x: x1, y: y0 });
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(d.x, d.y);
    ctx.stroke();
  }
});

/** Photoshop's Frame Tool: draws frames, and sets the picture in an empty one. */
export class FrameTool extends BaseTool {
  readonly id = "pxframe";
  readonly cursor = "crosshair";

  private shape: FrameShape = "rect";
  private start: Pt | null = null;
  private box: BBox | null = null;

  hint(): string {
    return "Drag to make a frame · Shift for a square or circle · Double-click an empty frame to put a picture in it.";
  }

  toolOptions(): readonly ToolSetting[] {
    return [
      {
        kind: "choice",
        id: "shape",
        label: "Frame",
        value: this.shape,
        options: [
          { id: "rect", label: "Rectangular Frame" },
          { id: "ellipse", label: "Elliptical Frame" },
        ],
      },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id === "shape" && typeof value === "string" && (FRAME_SHAPES as readonly string[]).includes(value)) this.shape = value as FrameShape;
    this.env.requestDraw();
  }

  down(p: PointerInfo): void {
    this.start = p.raw;
    this.box = null;
  }

  move(p: PointerInfo): void {
    if (!this.start) return;
    // Shift keeps the frame square (a circle for the ellipse)
    this.box = drawBox(this.start, p.raw, p.shift ? 1 : null);
    this.env.requestDraw();
  }

  up(_p: PointerInfo): void {
    const b = this.box;
    const shape = this.shape;
    this.start = null;
    this.box = null;
    this.env.requestDraw();
    if (!b || b.x1 - b.x0 < 1e-6 || b.y1 - b.y0 < 1e-6) return;
    void this.makeFrame(b, shape);
  }

  cancel(): void {
    this.start = null;
    this.box = null;
    this.env.requestDraw();
  }

  key(e: KeyboardEvent): boolean {
    if (e.key !== "Escape" || !this.start) return false;
    this.cancel();
    return true;
  }

  overlay(p: Painter): void {
    const b = this.box;
    if (!b) return;
    const { ctx } = p;
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 3]);
    const a = p.toScreen({ x: b.x0, y: b.y0 });
    const z = p.toScreen({ x: b.x1, y: b.y1 });
    const x = Math.min(a.x, z.x);
    const y = Math.min(a.y, z.y);
    const w = Math.abs(z.x - a.x);
    const h = Math.abs(z.y - a.y);
    ctx.beginPath();
    if (this.shape === "rect") ctx.rect(x, y, w, h);
    else ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /** Makes the frame's layer over `box`, and puts in it the selected picture when that lies under it (Photoshop's frame over a picture). */
  private async makeFrame(box: BBox, shape: FrameShape): Promise<void> {
    const layerId = store.activeLayerId;
    if (!layerId || !store.session) return;
    const under = targetImage();
    const dens = await frameDensity();
    const w = Math.max(1, Math.round((box.x1 - box.x0) * dens));
    const h = Math.max(1, Math.round((box.y1 - box.y0) * dens));
    const bytes = await pngOf(newRaster(w, h));
    const made = attempt("New Frame", (s) => {
      const id = s.addObject(layerId, { kind: "image", x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, bytes, mime: "image/png", width: w, height: h }, store.activeClassIndex);
      s.setObjectName(id, nextFrameName());
      setFrameFields(s, [id], shape, false);
      return id;
    });
    if (!made) return;
    setSelection([made.value]);
    if (under && under.id !== made.value) {
      const ub = imageBox(under);
      const overlaps = ub.x0 < box.x1 && ub.x1 > box.x0 && ub.y0 < box.y1 && ub.y1 > box.y0;
      if (overlaps) await placeRasterInFrame(made.value, await readRaster(under));
    }
  }
}
