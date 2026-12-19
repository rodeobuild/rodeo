// The Perspective Crop tool (Photoshop's, key C): a four-sided shape over the picture, drawn as a box
// by a drag or as four clicks, its four corners dragged on their own to follow the perspective of
// something in the photo, with a grid inside. Enter (or ✓) crops: the pixels inside the shape are
// mapped onto a straight rectangle, which becomes the canvas for every picture on the layer, as
// the Crop tool's crop changes the canvas (imageOps.ts). The maths is in perspectiveMath.ts.

import type { BBox, Pt } from "@rodeo.build/vwx";
import { ACCENT } from "../renderer.ts";
import { toast } from "../toast.ts";
import { BaseTool, type Painter, type PointerInfo, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import { boxOf } from "@rodeo.build/raster/cropMath";
import { commitEdit, type PictureEdit } from "./layerOps.ts";
import { docCanvas, imageBox, layerImages, mmPerPixel, ppiOf, readRaster, targetImage, type DocCanvas } from "./pixels.ts";
import { cropMatrix, homographyFrom4, isConvex, matApply, quadSize, warpRaster } from "@rodeo.build/raster/perspectiveMath";

/** The most pixels the new canvas may have: a bigger one would run the page out of memory. */
const MAX_PIXELS = 40_000_000;

/** A pointer gesture: a corner dragged, the whole shape moved, or a new box drawn from `start`. */
type Gesture = { readonly kind: "corner"; readonly index: number } | { readonly kind: "move"; readonly from: readonly Pt[]; readonly start: Pt } | { readonly kind: "new"; readonly start: Pt };

/** The canvas as the tool last read it: its picture's box and pixel size, and its resolution. */
interface CanvasInfo {
  readonly canvas: DocCanvas;
  readonly ppi: number;
}

/** The shape's corners of a box drawn from `a` to `c`: top-left, top-right, bottom-right, bottom-left. */
function cornersOf(a: Pt, c: Pt): Pt[] {
  const b: BBox = boxOf(a, c);
  return [
    { x: b.x0, y: b.y1 },
    { x: b.x1, y: b.y1 },
    { x: b.x1, y: b.y0 },
    { x: b.x0, y: b.y0 },
  ];
}

/** The corner nearest `p` within `tol` drawing units, or -1. */
function cornerAt(quad: readonly Pt[], p: Pt, tol: number): number {
  let best = -1;
  let bestD = Infinity;
  quad.forEach((c, i) => {
    const d = Math.max(Math.abs(c.x - p.x), Math.abs(c.y - p.y));
    if (d <= tol && d < bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}

/** True when `p` is inside the four-sided shape (its sides all turn the same way round `p`). */
function insideQuad(quad: readonly Pt[], p: Pt): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross === 0) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Photoshop's Perspective Crop Tool: the shape, its corners and grid, and its options. */
export class PerspectiveCropTool extends BaseTool {
  readonly id = "pxpcrop";
  readonly cursor = "crosshair";

  private info: CanvasInfo | null = null;
  /** the bottom picture's shape the canvas was read from (a new shape means it changed) */
  private canvasShape: unknown = undefined;
  private loading = false;
  /** the four corners of the shape, top-left first, in drawing units, or null: none drawn yet */
  private quad: Pt[] | null = null;
  /** corners placed by clicks, until there are four */
  private placed: Pt[] = [];
  private gesture: Gesture | null = null;
  /** the new canvas's size in pixels; 0 takes it from the shape */
  private width = 0;
  private height = 0;
  /** the new canvas's resolution in pixels per inch; null: the canvas's own */
  private resolution: number | null = null;
  private showGrid = true;

  hint(): string {
    return "Drag a box or click four corners, drag the corners to fit, then press Enter to crop.";
  }

  toolOptions(): readonly ToolSetting[] {
    return [
      { kind: "number", id: "width", label: "W", value: this.width, min: 0, max: 100000, unit: "px" },
      { kind: "number", id: "height", label: "H", value: this.height, min: 0, max: 100000, unit: "px" },
      { kind: "number", id: "resolution", label: "Resolution", value: this.resolution ?? this.info?.ppi ?? 0, min: 0, max: 10000, decimals: 0 },
      { kind: "action", id: "front", label: "Front Image" },
      { kind: "action", id: "clear", label: "Clear" },
      { kind: "toggle", id: "grid", label: "Show Grid", value: this.showGrid, sense: ["Bitmap", "Crop"].join(" › ") },
      { kind: "action", id: "commit", label: "✓" },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id === "width" && typeof value === "number") this.width = Math.max(0, Math.round(value));
    else if (id === "height" && typeof value === "number") this.height = Math.max(0, Math.round(value));
    else if (id === "resolution" && typeof value === "number") this.resolution = value > 0 ? value : null;
    else if (id === "grid") this.showGrid = value === true;
    else if (id === "front") void this.frontImage();
    else if (id === "clear") {
      this.width = 0;
      this.height = 0;
      this.resolution = null;
    } else if (id === "commit") void this.commit();
    this.env.requestDraw();
  }

  down(p: PointerInfo): void {
    // the canvas is read in the background; a press before it is known still starts a gesture
    void this.refresh();
    const tol = 8 / Math.max(this.env.view.scale, 1e-9);
    if (this.quad) {
      const corner = cornerAt(this.quad, p.raw, tol);
      if (corner >= 0) this.gesture = { kind: "corner", index: corner };
      else if (insideQuad(this.quad, p.raw)) this.gesture = { kind: "move", from: this.quad, start: p.raw };
      else this.gesture = { kind: "new", start: p.raw };
      if (p.detail === 2 && this.gesture.kind === "move") {
        this.gesture = null;
        void this.commit();
        return;
      }
    } else {
      this.gesture = { kind: "new", start: p.raw };
    }
    this.env.requestDraw();
  }

  move(p: PointerInfo): void {
    const g = this.gesture;
    if (!g || !this.quad) return;
    if (g.kind === "corner") {
      this.quad = this.quad.map((c, i) => (i === g.index ? { x: p.raw.x, y: p.raw.y } : c));
    } else if (g.kind === "move") {
      const dx = p.raw.x - g.start.x;
      const dy = p.raw.y - g.start.y;
      this.quad = g.from.map((c) => ({ x: c.x + dx, y: c.y + dy }));
    } else {
      this.quad = cornersOf(g.start, p.raw);
    }
    this.env.requestDraw();
  }

  up(p: PointerInfo): void {
    const g = this.gesture;
    this.gesture = null;
    if (g?.kind === "new") {
      // a press that did not go anywhere is a click: it places a corner, and four clicks make the shape
      const tol = 4 / Math.max(this.env.view.scale, 1e-9);
      const moved = Math.abs(p.raw.x - g.start.x) > tol || Math.abs(p.raw.y - g.start.y) > tol;
      if (moved) {
        this.placed = [];
      } else {
        this.quad = null;
        this.placed = [...this.placed, { x: g.start.x, y: g.start.y }];
        if (this.placed.length === 4) {
          this.quad = this.placed;
          this.placed = [];
        }
      }
    }
    this.env.requestDraw();
  }

  cancel(): void {
    this.gesture = null;
    this.env.requestDraw();
  }

  key(e: KeyboardEvent): boolean {
    if (e.metaKey || e.ctrlKey) return false;
    if (e.key === "Enter") {
      if (!this.quad) return false;
      void this.commit();
      return true;
    }
    if (e.key === "Escape") {
      if (!this.quad && !this.placed.length) return false;
      this.quad = null;
      this.placed = [];
      this.gesture = null;
      this.env.requestDraw();
      return true;
    }
    return false;
  }

  overlay(p: Painter): void {
    void this.refresh();
    const { ctx } = p;
    ctx.save();
    if (this.quad) {
      const shape = this.quad.map((c) => p.toScreen(c));
      ctx.beginPath();
      ctx.rect(0, 0, p.width, p.height);
      ctx.moveTo(shape[0].x, shape[0].y);
      for (const s of shape.slice(1)) ctx.lineTo(s.x, s.y);
      ctx.closePath();
      ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
      ctx.fill("evenodd");
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(shape[0].x, shape[0].y);
      for (const s of shape.slice(1)) ctx.lineTo(s.x, s.y);
      ctx.closePath();
      ctx.stroke();
      if (this.showGrid) this.drawGrid(p, this.quad);
      ctx.fillStyle = "#ffffff";
      for (const s of shape) {
        ctx.fillRect(s.x - 3.5, s.y - 3.5, 7, 7);
        ctx.strokeRect(s.x - 3.5, s.y - 3.5, 7, 7);
      }
    }
    // corners placed by clicks so far
    ctx.fillStyle = ACCENT;
    for (const c of this.placed) {
      const s = p.toScreen(c);
      ctx.fillRect(s.x - 2.5, s.y - 2.5, 5, 5);
    }
    ctx.restore();
  }

  /** The grid inside the shape: the lines a third of the way across and down, mapped by the shape's own perspective. */
  private drawGrid(p: Painter, quad: readonly Pt[]): void {
    const unit: Pt[] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const H = homographyFrom4(unit, quad);
    if (!H) return;
    const { ctx } = p;
    ctx.beginPath();
    for (const f of [1 / 3, 2 / 3]) {
      const a = p.toScreen(matApply(H, f, 0));
      const b = p.toScreen(matApply(H, f, 1));
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      const c = p.toScreen(matApply(H, 0, f));
      const d = p.toScreen(matApply(H, 1, f));
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
    }
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    ctx.stroke();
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
    this.info = c ? { canvas: c, ppi: Math.round(ppiOf(c.box, c.width)) } : null;
    this.env.requestDraw();
  }

  /** Front Image: W, H and Resolution from the current picture (the selected one, else the bottom one). */
  private async frontImage(): Promise<void> {
    const obj = targetImage() ?? layerImages()[0];
    if (!obj) {
      toast("There is no picture to take the size from.", "info");
      return;
    }
    const r = await readRaster(obj);
    this.width = r.width;
    this.height = r.height;
    this.resolution = Math.round(ppiOf(imageBox(obj), r.width));
    this.env.requestDraw();
  }

  /** Crops to the shape: every picture on the layer warped onto the new canvas, as one undo step. */
  private async commit(): Promise<void> {
    const quad = this.quad;
    if (!quad) return;
    const c = await docCanvas();
    if (!c) return;
    if (!isConvex(quad)) {
      toast("The corners must make a shape whose sides do not cross.", "info");
      return;
    }
    const res = this.resolution ?? Math.round(ppiOf(c.box, c.width));
    const mm = mmPerPixel(res);
    const size = quadSize(quad);
    const w = this.width > 0 ? this.width : Math.max(1, Math.round(size.w / mm));
    const h = this.height > 0 ? this.height : Math.max(1, Math.round(size.h / mm));
    if (w * h > MAX_PIXELS) {
      toast("The crop is too large.", "info");
      return;
    }
    // the new canvas sits where the shape was, centred on it, at `res` pixels per inch
    const cx = quad.reduce((s, p) => s + p.x, 0) / 4;
    const cy = quad.reduce((s, p) => s + p.y, 0) / 4;
    const out: BBox = { x0: cx - (w * mm) / 2, x1: cx + (w * mm) / 2, y0: cy - (h * mm) / 2, y1: cy + (h * mm) / 2 };
    const edits: PictureEdit[] = [];
    for (const obj of layerImages()) {
      const src = await readRaster(obj);
      const m = cropMatrix(quad, w, h, imageBox(obj), src.width, src.height);
      if (!m) {
        toast("The shape is too flat to crop to.", "info");
        return;
      }
      edits.push({ id: obj.id, raster: warpRaster(src, w, h, m), box: out });
    }
    if (!edits.length) return;
    const done = await commitEdit({ label: "Perspective Crop", edits, select: "edits" });
    if (!done) return;
    this.quad = null;
    this.placed = [];
    this.info = null;
    this.canvasShape = undefined;
    this.env.requestDraw();
  }
}
