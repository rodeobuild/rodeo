// Content-Aware Move Tool (Photoshop's, key J, in the Spot Healing group). A drag that starts inside
// the pixel selection moves the selected pixels: a live preview shows the patch following the
// pointer (live.ts), and at the release the patch is put down at the new place with its edge blended
// into what is there. In Move mode the hole it left is filled from the pixels round it (inpaint.ts);
// in Extend mode the original stays. The pixel maths is in contentMoveMath.ts. A drag outside the
// selection draws a freehand selection, as the Lasso does. The move is one undo step,
// "Content-Aware Move"; the selection then sits at the new place.

import type { BBox, Pt } from "@rodeo.build/vwx";
import { setSelection } from "../commands.ts";
import { store } from "../state.ts";
import { errorMessage, toast } from "../toast.ts";
import { BaseTool, strokeScreen, withPreview, type Painter, type PointerInfo, type ToolEnv, type ToolModes, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import { compositeRaster } from "@rodeo.build/raster/blend";
import { endLive, showLive } from "./live.ts";
import { commitRaster, imageBox, layerImages, readRaster, targetImage, toPixel } from "./pixels.ts";
import { maskFor, pixelSelection, setPixelSelection, type PixelSelection } from "@rodeo.build/raster/selection";
import { antsRedraw } from "./select/ants.ts";
import { combine, polygonMask, sampleOnGrid, type SelOp } from "@rodeo.build/raster/select/ops";
import { maskRect, movePicture, shiftMask } from "@rodeo.build/raster/contentMoveMath";
import { cloneRaster, newRaster, type Mask, type PixelRect, type Raster } from "@rodeo.build/raster/types";

const OP_OPTIONS = [
  { id: "new", label: "New Selection" },
  { id: "add", label: "Add to Selection" },
  { id: "subtract", label: "Subtract from Selection" },
  { id: "intersect", label: "Intersect with Selection" },
] as const;

const MODE_OPTIONS = [
  { id: "move", label: "Move" },
  { id: "extend", label: "Extend" },
] as const;

/** Which drag is going on: moving the selected pixels, or drawing a selection freehand. */
type Gesture = "move" | "lasso";

/** Is drawing point `p` inside the selection (its mask on its own grid, half or more selected)? */
function insideSelection(sel: PixelSelection, p: Pt): boolean {
  const { box, mask } = sel;
  if (p.x < box.x0 || p.x > box.x1 || p.y < box.y0 || p.y > box.y1) return false;
  const x = Math.floor(((p.x - box.x0) / (box.x1 - box.x0)) * mask.width);
  const y = Math.floor(((box.y1 - p.y) / (box.y1 - box.y0)) * mask.height);
  return mask.data[Math.min(mask.height - 1, y) * mask.width + Math.min(mask.width - 1, x)] >= 128;
}

export class ContentMoveTool extends BaseTool {
  readonly id = "pxcamove";
  readonly cursor = "crosshair";

  /** the picture the drag works on (chosen at the press) and its box in the drawing */
  private target: { readonly id: string; readonly box: BBox } | null = null;
  /** its pixels once read */
  private src: Raster | null = null;
  private srcId = "";
  private loading: Promise<Raster | null> | null = null;

  private gesture: Gesture | null = null;
  private held = false;
  private dragged = false;
  private startD: Pt = { x: 0, y: 0 };
  private curD: Pt = { x: 0, y: 0 };
  private trail: Pt[] = [];
  /** the selection's mask on the target's grid when the move began */
  private pressMask: Mask | null = null;
  /** the preview picture, and the rectangle of the patch it last showed */
  private frame: Raster | null = null;
  private shown: PixelRect | null = null;

  // the options bar's settings
  private op: SelOp = "new";
  private mode: "move" | "extend" = "move";
  private structure = 4;
  private color = 0;
  private sampleAll = false;

  constructor(env: ToolEnv) {
    super(env);
    antsRedraw(() => this.env.requestDraw());
  }

  modes(): ToolModes {
    return { label: "Tool", options: [{ id: "move", label: "Content-Aware Move Tool" }], active: "move" };
  }

  hint(): string {
    return "Drag round what to move, then drag inside it · Esc cancels";
  }

  toolOptions(): readonly ToolSetting[] {
    const sense = "Bitmap";
    return [
      { kind: "choice", id: "op", label: "Selection", value: this.op, options: OP_OPTIONS, sense },
      { kind: "choice", id: "mode", label: "Mode", value: this.mode, options: MODE_OPTIONS, sense },
      { kind: "number", id: "structure", label: "Structure", value: this.structure, min: 1, max: 7, sense },
      { kind: "number", id: "color", label: "Color", value: this.color, min: 0, max: 10, sense },
      { kind: "toggle", id: "sampleAll", label: "Sample All Layers", value: this.sampleAll, sense },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id === "op" && typeof value === "string" && OP_OPTIONS.some((o) => o.id === value)) this.op = value as SelOp;
    else if (id === "mode" && (value === "move" || value === "extend")) this.mode = value;
    else if (id === "structure" && typeof value === "number") this.structure = Math.min(7, Math.max(1, Math.round(value)));
    else if (id === "color" && typeof value === "number") this.color = Math.min(10, Math.max(0, Math.round(value)));
    else if (id === "sampleAll" && typeof value === "boolean") this.sampleAll = value;
  }

  down(p: PointerInfo): void {
    const t = this.pickTarget(p.pos);
    if (!t) return;
    this.cancelGesture();
    this.ensureSource(t);
    this.held = true;
    this.dragged = false;
    this.startD = p.pos;
    this.curD = p.pos;
    const sel = pixelSelection();
    if (sel && !p.shift && !p.alt && insideSelection(sel, p.pos)) {
      this.gesture = "move";
      this.pressMask = null;
    } else {
      this.gesture = "lasso";
      this.trail = [p.pos];
    }
    this.env.requestDraw();
  }

  move(p: PointerInfo): void {
    if (!this.held || !this.gesture) {
      this.env.requestDraw();
      return;
    }
    this.curD = p.pos;
    if (!this.dragged && Math.hypot(p.pos.x - this.startD.x, p.pos.y - this.startD.y) > 2 / this.env.view.scale) this.dragged = true;
    if (this.gesture === "move") this.previewMove();
    else {
      const last = this.trail[this.trail.length - 1];
      if (Math.hypot(p.pos.x - last.x, p.pos.y - last.y) > 0.5 / this.env.view.scale) this.trail.push(p.pos);
    }
    this.env.requestDraw();
  }

  up(p: PointerInfo): void {
    if (!this.held) return;
    this.held = false;
    this.curD = p.pos;
    const g = this.gesture;
    this.gesture = null;
    this.env.requestDraw();
    if (g === "move") {
      void this.finishMove();
    } else if (g === "lasso") {
      if (!this.dragged) this.clickDeselect();
      else void this.finishLasso();
    }
  }

  cancel(): void {
    this.cancelGesture();
    this.env.requestDraw();
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === "Escape" && (this.held || this.gesture)) {
      this.cancel();
      return true;
    }
    return false;
  }

  overlay(p: Painter): void {
    if (this.held && this.gesture === "lasso") withPreview(p, () => strokeScreen(p, this.trail, true));
  }

  /** The picture a press works on: the selected one, or else the top picture under the press (which gets selected). */
  private pickTarget(pos: Pt): { readonly id: string; readonly box: BBox } | null {
    const obj = targetImage();
    if (obj) return { id: obj.id, box: imageBox(obj) };
    const imgs = layerImages();
    for (let i = imgs.length - 1; i >= 0; i--) {
      const b = imageBox(imgs[i]);
      if (pos.x >= b.x0 && pos.x <= b.x1 && pos.y >= b.y0 && pos.y <= b.y1) {
        setSelection([imgs[i].id]);
        return { id: imgs[i].id, box: b };
      }
    }
    toast("Select an image first.", "info");
    return null;
  }

  /** Makes sure the target's pixels are being read (or are read). */
  private ensureSource(t: { readonly id: string; readonly box: BBox }): void {
    this.target = t;
    if (this.srcId === t.id) return;
    this.src = null;
    this.srcId = t.id;
    this.loading = null;
    this.pressMask = null;
    this.frame = null;
    this.shown = null;
    const obj = store.session?.doc.object(t.id);
    if (!obj) return;
    const id = t.id;
    this.loading = readRaster(obj)
      .then((r) => {
        if (this.srcId === id) this.src = r;
        this.env.requestDraw();
        return r;
      })
      .catch((err: unknown) => {
        toast(errorMessage(err));
        return null;
      });
  }

  /** The target's pixels, once read (waiting for them when they are still being read). */
  private async ready(): Promise<Raster | null> {
    if (this.src) return this.src;
    return this.loading ? this.loading : null;
  }

  /** The selection on the target's grid, read once per move. */
  private selectionMask(r: Raster): Mask | null {
    if (!this.pressMask && this.target) this.pressMask = maskFor(this.target.box, r.width, r.height);
    return this.pressMask;
  }

  /** The move so far in whole pixels: dx to the right, dy downward (pixel rows run down the drawing's y). */
  private pixelShift(r: Raster): { dx: number; dy: number } {
    const box = this.target!.box;
    const dx = Math.round(((this.curD.x - this.startD.x) * r.width) / (box.x1 - box.x0));
    const dy = -Math.round(((this.curD.y - this.startD.y) * r.height) / (box.y1 - box.y0));
    return { dx, dy };
  }

  /** The live preview: the selected pixels drawn at the pointer's place over the picture (not yet blended or filled). */
  private previewMove(): void {
    const r = this.src;
    const t = this.target;
    if (!r || !t) return;
    const mask = this.selectionMask(r);
    if (!mask) return;
    const { dx, dy } = this.pixelShift(r);
    const moved = shiftMask(mask, dx, dy);
    const bounds = maskRect(moved);
    const rect: PixelRect | null = bounds ? { x: bounds.x0, y: bounds.y0, w: bounds.x1 - bounds.x0, h: bounds.y1 - bounds.y0 } : null;
    if (!this.frame) this.frame = cloneRaster(r);
    const first = !this.shown;
    // take back the last preview's patch, then lay the patch at the new place
    const prev = this.shown;
    if (prev) copyRect(this.frame, r, prev);
    if (bounds) {
      for (let y = bounds.y0; y < bounds.y1; y++) {
        for (let x = bounds.x0; x < bounds.x1; x++) {
          if (moved.data[y * r.width + x] === 0) continue;
          const s = ((y - dy) * r.width + (x - dx)) * 4;
          const i = (y * r.width + x) * 4;
          for (let c = 0; c < 4; c++) this.frame.data[i + c] = r.data[s + c];
        }
      }
    }
    this.shown = rect;
    // the first preview copies the whole picture; later ones only the patch's old and new places
    const dirty = rect && prev ? union(rect, prev) : rect ?? prev ?? undefined;
    showLive(t.id, this.frame, first ? undefined : dirty);
  }

  /** Move: the pixels are put down at the new place, the hole filled (Move mode), and the selection moved with them. */
  private async finishMove(): Promise<void> {
    const r = await this.ready();
    const t = this.target;
    if (!r || !t) {
      if (t) endLive(t.id, true);
      return;
    }
    const mask = this.selectionMask(r);
    const { dx, dy } = this.pixelShift(r);
    if (!mask || (dx === 0 && dy === 0)) {
      endLive(t.id, true);
      return;
    }
    const sample = this.sampleAll ? await this.composite(r, t.box) : undefined;
    const out = movePicture(r, mask, dx, dy, { fill: this.mode === "move", structure: this.structure, color: this.color, sample });
    const saved = await commitRaster(t.id, out, "Content-Aware Move");
    if (!saved) return;
    // the mask is on the picture's own grid, so it moves within the same box
    setPixelSelection({ box: t.box, mask: shiftMask(mask, dx, dy) });
    this.frame = null;
    this.shown = null;
  }

  /** Lasso: the path closed round the area it drew, combined with the selection by the Selection setting. */
  private async finishLasso(): Promise<void> {
    const r = await this.ready();
    const t = this.target;
    if (!r || !t || this.trail.length < 3) return;
    const pts = this.trail.map((p) => toPixel(t.box, r.width, r.height, p));
    const shape = polygonMask(r.width, r.height, pts, true);
    const existing = this.op === "new" ? null : this.existingOn(t.box, r.width, r.height);
    setPixelSelection({ box: t.box, mask: combine(this.op, existing, shape) });
    this.trail = [];
  }

  /** A click without a drag with the New setting empties the selection. */
  private clickDeselect(): void {
    if (this.op === "new") setPixelSelection(null);
  }

  /** The current selection on a grid of `w` × `h` pixels over `box`, or null when there is none. */
  private existingOn(box: BBox, w: number, h: number): Mask | null {
    const sel = pixelSelection();
    return sel ? sampleOnGrid(sel, box, w, h) : null;
  }

  /** Sample All Layers: the picture as the layers make it, where they share the target's grid; else the target. */
  private async composite(r: Raster, box: BBox): Promise<Raster> {
    const out = newRaster(r.width, r.height);
    let any = false;
    for (const obj of layerImages()) {
      const b = imageBox(obj);
      if (Math.abs(b.x0 - box.x0) > 1e-6 || Math.abs(b.x1 - box.x1) > 1e-6 || Math.abs(b.y0 - box.y0) > 1e-6 || Math.abs(b.y1 - box.y1) > 1e-6) continue;
      try {
        const layer = await readRaster(obj);
        if (layer.width !== r.width || layer.height !== r.height) continue;
        compositeRaster(out, layer);
        any = true;
      } catch {
        // a layer that can't be read is left out
      }
    }
    return any ? out : r;
  }

  /** Forgets the gesture in progress and any preview; the selection and the picture are left as they are. */
  private cancelGesture(): void {
    const t = this.target;
    if (this.gesture === "move" && t && this.shown) endLive(t.id, true);
    this.held = false;
    this.gesture = null;
    this.trail = [];
    this.pressMask = null;
    this.frame = null;
    this.shown = null;
  }
}

/** Copies the pixels of `from` inside `rect` into `to`. */
function copyRect(to: Raster, from: Raster, rect: PixelRect): void {
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    const row = y * from.width * 4;
    to.data.set(from.data.subarray(row + rect.x * 4, row + (rect.x + rect.w) * 4), row + rect.x * 4);
  }
}

/** The smallest rectangle holding both. */
function union(a: PixelRect, b: PixelRect): PixelRect {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}


