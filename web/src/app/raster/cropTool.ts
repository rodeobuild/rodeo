// The Crop tool (Photoshop's Crop Tool, "C"): a crop box over the canvas with eight handles, dragged
// to size and moved, with an aspect ratio, a rule-of-thirds overlay and the choice of deleting the
// cropped pixels from every picture on the layer. Enter crops (Canvas Size to the box, imageOps.ts),
// Escape drops the box. The geometry is in cropMath.ts.

import type { BBox, Pt } from "@rodeo.build/vwx";
import { ACCENT } from "../renderer.ts";
import { toast } from "../toast.ts";
import { BaseTool, type Painter, type PointerInfo, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import { cropTo } from "./imageOps.ts";
import { docCanvas, layerImages } from "./pixels.ts";
import { drawBox, fitRatio, handleAt, handlePoints, moveBox, RATIO_IDS, ratioOf, resizeBox, type Handle, type RatioId } from "@rodeo.build/raster/cropMath";

/** What a drag on the crop box is doing: a handle, a move, or a new box drawn from `start`. */
type Gesture = { readonly kind: "handle"; readonly handle: Handle; readonly from: BBox } | { readonly kind: "move"; readonly from: BBox; readonly start: Pt } | { readonly kind: "new"; readonly start: Pt };

/** The canvas as the tool last read it: its box and pixel size, and the picture it came from. */
interface CanvasInfo {
  readonly box: BBox;
  readonly w: number;
  readonly h: number;
}

const RATIO_OPTIONS: readonly { readonly id: RatioId; readonly label: string }[] = [
  { id: "free", label: "Ratio" },
  { id: "original", label: "Original Ratio" },
  { id: "1x1", label: "1 : 1 (Square)" },
  { id: "4x5", label: "4 : 5 (8 : 10)" },
  { id: "5x7", label: "5 : 7" },
  { id: "2x3", label: "2 : 3 (4 : 6)" },
  { id: "16x9", label: "16 : 9" },
];

const OVERLAY_OPTIONS = [
  { id: "none", label: "None" },
  { id: "thirds", label: "Rule of Thirds" },
  { id: "grid", label: "Grid" },
] as const;

/** Photoshop's Crop Image tool: the crop box, its handles and its options. */
export class PixelCropTool extends BaseTool {
  readonly id = "pxcrop";
  readonly cursor = "crosshair";

  private canvas: CanvasInfo | null = null;
  /** the bottom picture's shape the canvas was read from (a new shape means it changed) */
  private canvasShape: unknown = undefined;
  private loading = false;
  /** the crop box, or null: the whole canvas */
  private box: BBox | null = null;
  private gesture: Gesture | null = null;
  private ratio: RatioId = "free";
  private flipped = false;
  private overlayMode: (typeof OVERLAY_OPTIONS)[number]["id"] = "thirds";
  private deleteCropped = true;

  hint(): string {
    return "Drag the handles, then press Enter to crop.";
  }

  toolOptions(): readonly ToolSetting[] {
    // "Bitmap › Crop": the crop's Overlay (its guides) is not the blend mode
    const sense = ["Bitmap", "Crop"].join(" › ");
    return [
      { kind: "choice", id: "ratio", label: "Ratio", value: this.ratio, options: RATIO_OPTIONS, sense },
      { kind: "action", id: "swap", label: "⇄", sense },
      { kind: "action", id: "clear", label: "Clear", sense },
      { kind: "toggle", id: "deleteCropped", label: "Delete Cropped Pixels", value: this.deleteCropped, sense },
      { kind: "choice", id: "overlay", label: "Overlay", value: this.overlayMode, options: OVERLAY_OPTIONS, sense },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id === "ratio" && typeof value === "string" && (RATIO_IDS as readonly string[]).includes(value)) {
      this.ratio = value as RatioId;
      this.flipped = false;
      this.applyRatio();
    } else if (id === "swap") {
      this.flipped = !this.flipped;
      this.applyRatio();
    } else if (id === "clear") {
      this.box = null;
      this.gesture = null;
    } else if (id === "deleteCropped") {
      this.deleteCropped = value === true;
    } else if (id === "overlay" && typeof value === "string" && OVERLAY_OPTIONS.some((o) => o.id === value)) {
      this.overlayMode = value as (typeof OVERLAY_OPTIONS)[number]["id"];
    }
    this.env.requestDraw();
  }

  down(p: PointerInfo): void {
    const c = this.canvas;
    const cur = this.current();
    if (!c || !cur) {
      void this.refresh();
      return;
    }
    const tol = 8 / Math.max(this.env.view.scale, 1e-9);
    const hit = handleAt(cur, p.raw, tol);
    if (p.detail === 2 && hit === "move") {
      void this.commit();
      return;
    }
    this.box = cur;
    if (hit === "move") this.gesture = { kind: "move", from: cur, start: p.raw };
    else if (hit) this.gesture = { kind: "handle", handle: hit, from: cur };
    else this.gesture = { kind: "new", start: p.raw };
    this.env.requestDraw();
  }

  move(p: PointerInfo): void {
    const g = this.gesture;
    if (!g) return;
    const r = this.effectiveRatio();
    if (g.kind === "move") this.box = moveBox(g.from, p.raw.x - g.start.x, p.raw.y - g.start.y);
    else if (g.kind === "handle") this.box = resizeBox(g.from, g.handle, p.raw, r);
    else this.box = drawBox(g.start, p.raw, r);
    this.env.requestDraw();
  }

  up(_p: PointerInfo): void {
    const b = this.box;
    this.gesture = null;
    // a click with no drag leaves the box as it was; a box with no width or height is dropped
    if (b && (b.x1 - b.x0 < 1e-9 || b.y1 - b.y0 < 1e-9)) this.box = null;
    this.env.requestDraw();
  }

  cancel(): void {
    this.gesture = null;
    this.env.requestDraw();
  }

  key(e: KeyboardEvent): boolean {
    if (e.metaKey || e.ctrlKey) return false;
    if (e.key === "Enter") {
      if (!this.canvas) return false;
      void this.commit();
      return true;
    }
    if (e.key === "Escape") {
      if (!this.box) return false;
      this.box = null;
      this.gesture = null;
      this.env.requestDraw();
      return true;
    }
    return false;
  }

  overlay(p: Painter): void {
    void this.refresh();
    const c = this.canvas;
    const box = this.current();
    if (!c || !box) return;
    const { ctx } = p;
    const a = p.toScreen({ x: box.x0, y: box.y1 });
    const z = p.toScreen({ x: box.x1, y: box.y0 });
    const sx = Math.min(a.x, z.x);
    const sy = Math.min(a.y, z.y);
    const sw = Math.abs(z.x - a.x);
    const sh = Math.abs(z.y - a.y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, p.width, p.height);
    ctx.rect(sx, sy, sw, sh);
    ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
    ctx.fill("evenodd");
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
    const lines = this.overlayMode === "thirds" ? [1 / 3, 2 / 3] : this.overlayMode === "grid" ? [1 / 4, 1 / 2, 3 / 4] : [];
    ctx.beginPath();
    for (const f of lines) {
      ctx.moveTo(sx + sw * f, sy);
      ctx.lineTo(sx + sw * f, sy + sh);
      ctx.moveTo(sx, sy + sh * f);
      ctx.lineTo(sx + sw, sy + sh * f);
    }
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    for (const h of handlePoints(box)) {
      const s = p.toScreen({ x: h.x, y: h.y });
      ctx.fillRect(s.x - 3.5, s.y - 3.5, 7, 7);
      ctx.strokeRect(s.x - 3.5, s.y - 3.5, 7, 7);
    }
    ctx.restore();
  }

  /** The crop box in use: the box, or the whole canvas when there is none. */
  private current(): BBox | null {
    return this.box ?? this.canvas?.box ?? null;
  }

  /** The aspect the Ratio choice gives, turned over when the swap was pressed. */
  private effectiveRatio(): number | null {
    const r = ratioOf(this.ratio, this.canvas?.w ?? 1, this.canvas?.h ?? 1);
    return r && this.flipped ? 1 / r : r;
  }

  /** Fits the box to the chosen ratio (the whole canvas when no box is drawn). */
  private applyRatio(): void {
    const r = this.effectiveRatio();
    const cur = this.current();
    if (r && cur) this.box = fitRatio(cur, r);
    this.env.requestDraw();
  }

  /** Reads the bottom picture's canvas when it is not known yet or has changed. */
  private async refresh(): Promise<void> {
    const bottom = layerImages()[0];
    const shape = bottom?.shape ?? null;
    if (this.loading || shape === this.canvasShape) return;
    this.loading = true;
    const c = await docCanvas();
    this.loading = false;
    this.canvasShape = shape;
    const prev = this.canvas;
    this.canvas = c ? { box: c.box, w: c.width, h: c.height } : null;
    if (prev && this.canvas && !sameBox(prev.box, this.canvas.box)) this.box = null;
    this.env.requestDraw();
  }

  /** Crops to the box: Canvas Size to it, and with Delete Cropped Pixels every picture on the layer cut to it. */
  private async commit(): Promise<void> {
    const c = this.canvas;
    const box = this.box;
    if (!c || !box) return;
    if (sameBox(box, c.box)) {
      this.box = null;
      this.env.requestDraw();
      return;
    }
    const pxW = (box.x1 - box.x0) * (c.w / (c.box.x1 - c.box.x0));
    const pxH = (box.y1 - box.y0) * (c.h / (c.box.y1 - c.box.y0));
    if (pxW < 1 || pxH < 1) {
      toast("The crop is too small.", "info");
      return;
    }
    await cropTo(box, this.deleteCropped, "Crop");
    this.box = null;
    this.canvas = null;
    this.canvasShape = undefined;
    this.env.requestDraw();
  }
}

/** True when two boxes are the same to a hair. */
function sameBox(a: BBox, b: BBox): boolean {
  const e = 1e-6;
  return Math.abs(a.x0 - b.x0) < e && Math.abs(a.x1 - b.x1) < e && Math.abs(a.y0 - b.y0) < e && Math.abs(a.y1 - b.y1) < e;
}
