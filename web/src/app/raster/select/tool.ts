// The Pixel Selection tool: Photoshop's marquees, lassos, Magic Wand, Quick Selection, Object
// Selection and Selection Brush, making the pixel selection (selection.ts) on the target picture.
// Each mode's settings are kept per mode in this browser (openvwx.pxselect.<mode>). The maths is in
// ops.ts, the marching ants in ants.ts (imported here for its side effect), and the Delete, Fill and
// Select Subject commands in menu.ts.

import type { BBox, Pt } from "@rodeo.build/vwx";
import { setSelection } from "../../commands.ts";
import { errorMessage, toast } from "../../toast.ts";
import { store } from "../../state.ts";
import { BaseTool, strokeScreen, withPreview, ALT_KEY, type Painter, type PointerInfo, type ToolEnv, type ToolModes, type ToolSetting, type ToolSettingValue } from "../../tools.ts";
import { compositeRaster } from "@rodeo.build/raster/blend";
import { floodMask } from "@rodeo.build/raster/flood";
import { imageBox, layerImages, readRaster, targetImage, toPixel, toWorld } from "../pixels.ts";
import { pixelSelection, setPixelSelection, type PixelSelection } from "@rodeo.build/raster/selection";
import { newMask, newRaster, cloneMask, type Mask, type Raster } from "@rodeo.build/raster/types";
import { antsRedraw } from "./ants.ts";
import { BrushStroke, combine, ellipseMask, feather, gradientOf, polygonMask, quickDab, rectMask, sampleOnGrid, strongestEdge, wholeRect, objectMask, type SelOp, type Xy } from "@rodeo.build/raster/select/ops";
import { clearPixels, selectSubject } from "./menu.ts";

/** The modes of the tool, in the order the mode bar shows them. */
type Mode = "rect" | "ellipse" | "row" | "column" | "lasso" | "polygon" | "magnetic" | "object" | "quick" | "wand" | "selbrush";
const MODES: readonly Mode[] = ["rect", "ellipse", "row", "column", "lasso", "polygon", "magnetic", "object", "quick", "wand", "selbrush"];
const LABEL: Record<Mode, string> = {
  rect: "Rectangular Marquee Tool",
  ellipse: "Elliptical Marquee Tool",
  row: "Single Row Marquee Tool",
  column: "Single Column Marquee Tool",
  lasso: "Lasso Tool",
  polygon: "Polygonal Lasso Tool",
  magnetic: "Magnetic Lasso Tool",
  object: "Object Selection Tool",
  quick: "Quick Selection Tool",
  wand: "Magic Wand Tool",
  selbrush: "Selection Brush Tool",
};

/** A setting the tool shows for a mode, with its default. */
type Spec =
  | { readonly kind: "number"; readonly id: string; readonly label: string; readonly min: number; readonly max: number; readonly def: number; readonly unit?: "px" | "%" }
  | { readonly kind: "toggle"; readonly id: string; readonly label: string; readonly def: boolean }
  | { readonly kind: "choice"; readonly id: string; readonly label: string; readonly def: string; readonly options: readonly { readonly id: string; readonly label: string }[] }
  | { readonly kind: "action"; readonly id: string; readonly label: string };

const OP: Spec = {
  kind: "choice",
  id: "op",
  label: "Selection",
  def: "new",
  options: [
    { id: "new", label: "New Selection" },
    { id: "add", label: "Add to Selection" },
    { id: "subtract", label: "Subtract from Selection" },
    { id: "intersect", label: "Intersect with Selection" },
  ],
};
const FEATHER: Spec = { kind: "number", id: "feather", label: "Feather", min: 0, max: 1000, def: 0, unit: "px" };
const ANTI: Spec = { kind: "toggle", id: "antiAlias", label: "Anti-alias", def: true };
const STYLE: Spec = {
  kind: "choice",
  id: "style",
  label: "Style",
  def: "normal",
  options: [
    { id: "normal", label: "Normal" },
    { id: "ratio", label: "Fixed Ratio" },
    { id: "size", label: "Fixed Size" },
  ],
};
const WIDTH: Spec = { kind: "number", id: "width", label: "Width", min: 1, max: 30000, def: 64, unit: "px" };
const HEIGHT: Spec = { kind: "number", id: "height", label: "Height", min: 1, max: 30000, def: 64, unit: "px" };
const SIZE: Spec = { kind: "number", id: "size", label: "Size", min: 1, max: 2500, def: 30, unit: "px" };
const SUBJECT: Spec = { kind: "action", id: "subject", label: "Select Subject" };

const SPECS: Record<Mode, readonly Spec[]> = {
  rect: [OP, FEATHER, STYLE, WIDTH, HEIGHT],
  ellipse: [OP, FEATHER, ANTI, STYLE, WIDTH, HEIGHT],
  row: [OP, FEATHER],
  column: [OP, FEATHER],
  lasso: [OP, FEATHER, ANTI],
  polygon: [OP, FEATHER, ANTI],
  magnetic: [OP, FEATHER, ANTI, { kind: "number", id: "width", label: "Width", min: 1, max: 256, def: 10, unit: "px" }, { kind: "number", id: "contrast", label: "Contrast", min: 0, max: 100, def: 10, unit: "%" }],
  object: [OP, { kind: "choice", id: "objMode", label: "Mode", def: "rect", options: [{ id: "rect", label: "Rectangle" }, { id: "lasso", label: "Lasso" }] }, SUBJECT],
  quick: [OP, SIZE, SUBJECT],
  wand: [OP, { kind: "number", id: "tolerance", label: "Tolerance", min: 0, max: 255, def: 32 }, ANTI, { kind: "toggle", id: "contiguous", label: "Contiguous", def: true }, { kind: "toggle", id: "sampleAll", label: "Sample All Layers", def: false }, SUBJECT],
  selbrush: [OP, SIZE],
};

/** Each mode's values as last set (read once from the browser, then kept here). */
const cache = new Map<Mode, Record<string, ToolSettingValue>>();

function fits(s: Spec, x: unknown): boolean {
  if (s.kind === "number") return typeof x === "number" && Number.isFinite(x) && x >= s.min && x <= s.max;
  if (s.kind === "toggle") return typeof x === "boolean";
  if (s.kind === "choice") return typeof x === "string" && s.options.some((o) => o.id === x);
  return false;
}

/** The values of a mode's settings: the defaults, with what this browser kept for the mode. */
function valuesOf(mode: Mode): Record<string, ToolSettingValue> {
  let v = cache.get(mode);
  if (v) return v;
  v = {};
  for (const s of SPECS[mode]) if (s.kind !== "action") v[s.id] = s.def;
  try {
    const kept = JSON.parse(localStorage.getItem(`openvwx.pxselect.${mode}`) ?? "null") as Record<string, unknown> | null;
    if (kept && typeof kept === "object") for (const s of SPECS[mode]) if (s.kind !== "action" && fits(s, kept[s.id])) v[s.id] = kept[s.id] as ToolSettingValue;
  } catch {
    // the defaults stand
  }
  cache.set(mode, v);
  return v;
}

function keepValues(mode: Mode): void {
  try {
    localStorage.setItem(`openvwx.pxselect.${mode}`, JSON.stringify(valuesOf(mode)));
  } catch {
    // kept for this session only
  }
}

/** The box a drag makes, in the units of its points: Shift makes a square or circle, Alt draws from the middle, Fixed Ratio and Fixed Size set the size. */
function dragBox(a: Xy, b: Xy, o: { readonly shift: boolean; readonly alt: boolean; readonly style: string; readonly rw: number; readonly rh: number }): { x0: number; y0: number; x1: number; y1: number } {
  const sg = (v: number): number => (v < 0 ? -1 : 1);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let W: number;
  let H: number;
  if (o.style === "size") {
    W = o.rw * sg(dx);
    H = o.rh * sg(dy);
  } else if (o.style === "ratio") {
    const k = Math.max(Math.abs(dx) / o.rw, Math.abs(dy) / o.rh);
    W = o.rw * k * sg(dx);
    H = o.rh * k * sg(dy);
  } else {
    W = dx;
    H = dy;
    if (o.shift) {
      const s = Math.max(Math.abs(dx), Math.abs(dy));
      W = s * sg(dx);
      H = s * sg(dy);
    }
  }
  if (o.alt) {
    const hw = o.style === "normal" ? Math.abs(W) : Math.abs(W) / 2;
    const hh = o.style === "normal" ? Math.abs(H) : Math.abs(H) / 2;
    return { x0: a.x - hw, y0: a.y - hh, x1: a.x + hw, y1: a.y + hh };
  }
  return { x0: Math.min(a.x, a.x + W), y0: Math.min(a.y, a.y + H), x1: Math.max(a.x, a.x + W), y1: Math.max(a.y, a.y + H) };
}

/** Which kind of drag is going on. */
type Gesture = "shape" | "move" | "lasso" | "objectLasso" | "objectRect" | "brush" | "wand";

export class PixelSelectTool extends BaseTool {
  readonly id = "pxselect";
  readonly cursor = "crosshair";

  private mode: Mode = "rect";
  /** the picture the gesture or the path works on (chosen at the press) */
  private target: { readonly id: string; readonly box: BBox } | null = null;
  /** its pixels once read; `loading` while they are being read */
  private src: Raster | null = null;
  private srcId = "";
  private loading: Promise<Raster | null> | null = null;
  private grad: { readonly src: Raster; readonly g: Float32Array } | null = null;

  private gesture: Gesture | null = null;
  private held = false;
  private dragged = false;
  private op: SelOp = "new";
  private fromExisting = false;
  private subtractDab = false;
  private startD: Pt = { x: 0, y: 0 };
  private curD: Pt = { x: 0, y: 0 };
  private live = { shift: false, alt: false };
  /** the selection before the gesture, which Escape puts back */
  private before: PixelSelection | null = null;
  /** the selection's mask while quick strokes build it */
  private work: Mask | null = null;
  /** the selection brush's mask while it builds (held in the module between dabs: BrushStroke) */
  private stroke: BrushStroke | null = null;
  private trail: Pt[] = [];
  private done = 0;
  /** Move: the selection as it was at the press and where the press was */
  private moveFrom: { readonly sel: PixelSelection; readonly at: Pt } | null = null;
  /** polygon and magnetic points, in drawing units, and where the pointer is */
  private poly: Pt[] = [];
  private pointer: Pt | null = null;

  constructor(env: ToolEnv) {
    super(env);
    antsRedraw(() => this.env.requestDraw());
  }

  modes(): ToolModes {
    // no keys here: a look picks the modes by its own letters (Photoshop's M, L, W), and Rodeo's keep theirs
    return { label: "Tool", options: MODES.map((m) => ({ id: m, label: LABEL[m] })), active: this.mode };
  }

  setMode(id: string): void {
    if (!(MODES as readonly string[]).includes(id)) return;
    this.cancel();
    this.mode = id as Mode;
    this.env.requestDraw();
  }

  toolOptions(): readonly ToolSetting[] {
    const v = valuesOf(this.mode);
    const sense = "Bitmap";
    return SPECS[this.mode].map((s): ToolSetting => {
      if (s.kind === "action") return { kind: "action", id: s.id, label: s.label, sense };
      if (s.kind === "toggle") return { kind: "toggle", id: s.id, label: s.label, value: v[s.id] as boolean, sense };
      if (s.kind === "choice") return { kind: "choice", id: s.id, label: s.label, value: v[s.id] as string, options: s.options, sense };
      return { kind: "number", id: s.id, label: s.label, value: v[s.id] as number, min: s.min, max: s.max, unit: s.unit, sense };
    });
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    const s = SPECS[this.mode].find((x) => x.id === id);
    if (!s) return;
    if (s.kind === "action") {
      if (id === "subject") void selectSubject();
      return;
    }
    if (!fits(s, value)) return;
    valuesOf(this.mode)[id] = value as ToolSettingValue;
    keepValues(this.mode);
  }

  hint(): string {
    switch (this.mode) {
      case "rect":
      case "ellipse":
        return `Drag to select · Shift square or circle · ${ALT_KEY} from the centre · Shift ${ALT_KEY} intersects`;
      case "row":
        return "Click a row";
      case "column":
        return "Click a column";
      case "lasso":
        return "Drag round the area";
      case "polygon":
        return "Click corners · Double-click or click the first to close · Backspace removes one · Esc cancels";
      case "magnetic":
        return "Click the edge to start · Move along the edge · Double-click to close";
      case "object":
        return "Drag round the object · Shift adds · Alt subtracts";
      case "quick":
        return "Paint over the subject · Alt subtracts";
      case "wand":
        return "Click a colour · Shift adds · Alt subtracts";
      case "selbrush":
        return `Paint the selection · ${ALT_KEY} erases`;
    }
  }

  down(p: PointerInfo): void {
    if (this.mode === "polygon" || this.mode === "magnetic") {
      void this.polyDown(p);
      return;
    }
    const t = this.pickTarget(p.pos);
    if (!t) return;
    this.cancelGesture();
    this.held = true;
    this.dragged = false;
    this.startD = p.pos;
    this.curD = p.pos;
    this.live = { shift: p.shift, alt: p.alt };
    this.op = this.opFor(p);
    this.before = pixelSelection();
    this.ensureSource(t);
    const setting = (id: string): ToolSettingValue => valuesOf(this.mode)[id];
    switch (this.mode) {
      case "rect":
      case "ellipse":
      case "row":
      case "column": {
        const sel = this.before;
        if (!p.shift && !p.alt && this.op === "new" && sel && this.mode !== "row" && this.mode !== "column" && insideSelection(sel, p.pos)) {
          this.gesture = "move";
          this.moveFrom = { sel, at: p.pos };
        } else {
          this.gesture = "shape";
        }
        break;
      }
      case "lasso":
        this.gesture = "lasso";
        this.trail = [p.pos];
        break;
      case "object":
        this.gesture = setting("objMode") === "lasso" ? "objectLasso" : "objectRect";
        this.trail = [p.pos];
        break;
      case "quick":
      case "selbrush":
        this.gesture = "brush";
        this.trail = [p.pos];
        this.done = 0;
        this.work = null;
        this.endStroke();
        this.fromExisting = this.op !== "new";
        this.subtractDab = p.alt && !p.shift;
        this.flush();
        break;
      case "wand":
        this.gesture = "wand";
        break;
    }
    this.env.requestDraw();
  }

  move(p: PointerInfo): void {
    this.pointer = p.pos;
    if (this.mode === "magnetic" && this.poly.length > 0) this.magnetLay(p.pos);
    if (!this.held || !this.gesture) {
      this.env.requestDraw();
      return;
    }
    this.live = { shift: p.shift, alt: p.alt };
    this.curD = p.pos;
    if (!this.dragged && Math.hypot(p.pos.x - this.startD.x, p.pos.y - this.startD.y) > 2 / this.env.view.scale) this.dragged = true;
    switch (this.gesture) {
      case "lasso":
      case "objectLasso": {
        const last = this.trail[this.trail.length - 1];
        if (Math.hypot(p.pos.x - last.x, p.pos.y - last.y) > 0.5 / this.env.view.scale) this.trail.push(p.pos);
        break;
      }
      case "brush":
        this.trail.push(p.pos);
        this.flush();
        break;
      case "move":
        this.moveBy(p.pos);
        break;
    }
    this.env.requestDraw();
  }

  up(p: PointerInfo): void {
    if (!this.held) return;
    this.held = false;
    this.live = { shift: p.shift, alt: p.alt };
    this.curD = p.pos;
    this.env.requestDraw();
    const g = this.gesture;
    if (g === "brush") {
      this.flush();
      this.cancelGesture();
      return;
    }
    this.gesture = null;
    this.before = null;
    switch (g) {
      case "shape":
        void this.finishShape();
        break;
      case "move":
        if (!this.dragged) setPixelSelection(null);
        this.moveFrom = null;
        break;
      case "lasso":
        if (!this.dragged) this.clickDeselect();
        else void this.finishLasso();
        break;
      case "objectRect":
        if (this.dragged) void this.finishObject(false);
        break;
      case "objectLasso":
        if (this.dragged) void this.finishObject(true);
        break;
      case "wand":
        void this.finishWand(p);
        break;
    }
  }

  cancel(): void {
    if (this.gesture === "brush" || this.gesture === "move") setPixelSelection(this.before);
    this.cancelGesture();
    this.poly = [];
    this.pointer = null;
    this.env.requestDraw();
  }

  key(e: KeyboardEvent): boolean {
    if (e.metaKey || e.ctrlKey) return false;
    if (e.key === "Escape") {
      if (!this.held && this.poly.length === 0) return false;
      this.cancel();
      return true;
    }
    if (e.key === "Backspace" && this.poly.length > 0) {
      this.poly.pop();
      this.env.requestDraw();
      return true;
    }
    if ((e.key === "Backspace" || e.key === "Delete") && pixelSelection() && !this.held) {
      void clearPixels();
      return true;
    }
    const arrow = e.key === "ArrowLeft" ? [-1, 0] : e.key === "ArrowRight" ? [1, 0] : e.key === "ArrowUp" ? [0, 1] : e.key === "ArrowDown" ? [0, -1] : null;
    const sel = pixelSelection();
    if (arrow && sel && !this.held) {
      const n = e.shiftKey ? 10 : 1;
      const px = (sel.box.x1 - sel.box.x0) / sel.mask.width;
      const py = (sel.box.y1 - sel.box.y0) / sel.mask.height;
      const box = { x0: sel.box.x0 + arrow[0] * n * px, x1: sel.box.x1 + arrow[0] * n * px, y0: sel.box.y0 + arrow[1] * n * py, y1: sel.box.y1 + arrow[1] * n * py };
      setPixelSelection({ box, mask: sel.mask });
      this.env.requestDraw();
      return true;
    }
    return false;
  }

  overlay(p: Painter): void {
    const t = this.target;
    const r = this.src;
    if (this.held && this.gesture === "shape" && t) {
      const den = r ? (t.box.x1 - t.box.x0) / r.width : 1;
      const style = String(valuesOf(this.mode).style ?? "normal");
      const o = { shift: this.live.shift, alt: this.live.alt, style, rw: Number(valuesOf(this.mode).width) * den, rh: Number(valuesOf(this.mode).height) * den };
      const b = dragBox(this.startD, this.curD, o);
      withPreview(p, () => {
        const ctx = p.ctx;
        ctx.beginPath();
        if (this.mode === "ellipse") {
          const a = p.toScreen({ x: b.x0, y: b.y0 });
          const c = p.toScreen({ x: b.x1, y: b.y1 });
          ctx.ellipse((a.x + c.x) / 2, (a.y + c.y) / 2, Math.abs(c.x - a.x) / 2, Math.abs(c.y - a.y) / 2, 0, 0, Math.PI * 2);
        } else {
          const a = p.toScreen({ x: b.x0, y: b.y0 });
          const c = p.toScreen({ x: b.x1, y: b.y1 });
          ctx.rect(a.x, a.y, c.x - a.x, c.y - a.y);
        }
        ctx.stroke();
      });
    }
    if (this.held && (this.gesture === "lasso" || this.gesture === "objectLasso")) {
      withPreview(p, () => strokeScreen(p, this.trail, true));
    }
    if (this.held && this.gesture === "brush" && r && t) {
      const radius = Number(valuesOf(this.mode).size ?? 30) / 2;
      const den = (t.box.x1 - t.box.x0) / r.width;
      const at = this.pointer ?? this.curD;
      const s = p.toScreen(at);
      withPreview(p, () => {
        p.ctx.beginPath();
        p.ctx.arc(s.x, s.y, Math.max(2, radius * den * p.scale), 0, Math.PI * 2);
        p.ctx.stroke();
      });
    }
    if (this.poly.length > 0) {
      withPreview(p, () => {
        strokeScreen(p, this.poly, false);
        if (this.pointer) strokeScreen(p, [this.poly[this.poly.length - 1], this.pointer], false);
      });
    }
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

  /** The selection a press combines with: the modifier keys, else the Selection setting. */
  private opFor(p: PointerInfo): SelOp {
    if (p.shift && p.alt) return "intersect";
    if (p.shift) return "add";
    if (p.alt) return "subtract";
    return valuesOf(this.mode).op as SelOp;
  }

  /** Makes sure the target's pixels are being read (or are read). */
  private ensureSource(t: { readonly id: string; readonly box: BBox }): void {
    if (this.src && this.srcId === t.id) {
      this.target = t;
      return;
    }
    this.target = t;
    this.src = null;
    this.srcId = t.id;
    this.loading = null;
    this.work = null;
    this.endStroke();
    this.grad = null;
    const obj = store.session?.doc.object(t.id);
    if (!obj) return;
    const id = t.id;
    this.loading = readRaster(obj)
      .then((r) => {
        if (this.srcId === id) this.src = r;
        this.env.requestDraw();
        if (this.gesture === "brush") this.flush();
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

  /** The gradient of the target's pixels (computed once for each picture read). */
  private gradient(r: Raster): Float32Array {
    if (!this.grad || this.grad.src !== r) this.grad = { src: r, g: gradientOf(r) };
    return this.grad.g;
  }

  /** The selection's mask on the target's grid, or null when there is no selection. */
  private existingOn(box: BBox, w: number, h: number): Mask | null {
    const sel = pixelSelection();
    return sel ? sampleOnGrid(sel, box, w, h) : null;
  }

  /** Combines `shape` (feathered by `radius` px) with the selection by `op` and sets it. */
  private commit(shape: Mask, op: SelOp, radius: number): void {
    const t = this.target;
    if (!t || !this.src) return;
    const f = radius > 0 ? feather(shape, radius) : shape;
    const existing = op === "new" ? null : this.existingOn(t.box, shape.width, shape.height);
    setPixelSelection({ box: t.box, mask: combine(op, existing, f) });
  }

  /** A click without a drag with the New setting empties the selection (Photoshop's Deselect by click). */
  private clickDeselect(): void {
    if (this.op === "new") setPixelSelection(null);
  }

  /** Rectangle and ellipse, row and column: the drag's box in pixels, then the selection. */
  private async finishShape(): Promise<void> {
    const r = await this.ready();
    const t = this.target;
    if (!r || !t) return;
    const v = valuesOf(this.mode);
    const w = r.width;
    const h = r.height;
    if (this.mode === "row" || this.mode === "column") {
      const at = toPixel(t.box, w, h, this.startD);
      const m = this.mode === "row" ? rectMask(w, h, 0, Math.floor(at.y), w, Math.floor(at.y) + 1) : rectMask(w, h, Math.floor(at.x), 0, Math.floor(at.x) + 1, h);
      this.commit(m, this.op, Number(v.feather));
      return;
    }
    const style = String(v.style ?? "normal");
    if (!this.dragged && style !== "size") {
      this.clickDeselect();
      return;
    }
    const a = toPixel(t.box, w, h, this.startD);
    const c = toPixel(t.box, w, h, this.curD);
    const pix = dragBox(a, c, { shift: this.live.shift, alt: this.live.alt, style, rw: Number(v.width), rh: Number(v.height) });
    const x0 = Math.round(pix.x0);
    const y0 = Math.round(pix.y0);
    const x1 = Math.round(pix.x1);
    const y1 = Math.round(pix.y1);
    if (x1 - x0 < 1 || y1 - y0 < 1) {
      this.clickDeselect();
      return;
    }
    const m = this.mode === "ellipse" ? ellipseMask(w, h, x0, y0, x1, y1, Boolean(v.antiAlias)) : wholeRect(w, h, x0, y0, x1, y1);
    this.commit(m, this.op, Number(v.feather));
  }

  /** Lasso: the path closed round the area it drew. */
  private async finishLasso(): Promise<void> {
    const r = await this.ready();
    const t = this.target;
    if (!r || !t || this.trail.length < 3) return;
    const pts = this.trail.map((p) => toPixel(t.box, r.width, r.height, p));
    const v = valuesOf(this.mode);
    this.commit(polygonMask(r.width, r.height, pts, Boolean(v.antiAlias)), this.op, Number(v.feather));
    this.trail = [];
  }

  /** Object Selection: the object in the dragged rectangle or lasso. */
  private async finishObject(lasso: boolean): Promise<void> {
    const r = await this.ready();
    const t = this.target;
    if (!r || !t) return;
    const w = r.width;
    const h = r.height;
    let region: Mask;
    if (lasso) {
      if (this.trail.length < 3) return;
      region = polygonMask(w, h, this.trail.map((p) => toPixel(t.box, w, h, p)), true);
      this.trail = [];
    } else {
      const a = toPixel(t.box, w, h, this.startD);
      const c = toPixel(t.box, w, h, this.curD);
      region = wholeRect(w, h, a.x, a.y, c.x, c.y);
    }
    this.commit(objectMask(r, region), this.op, 0);
  }

  /** Magic Wand: the pixels like the one clicked (its colour within Tolerance). */
  private async finishWand(p: PointerInfo): Promise<void> {
    if (this.dragged) return;
    const r = await this.ready();
    const t = this.target;
    if (!r || !t) return;
    const v = valuesOf(this.mode);
    const q = toPixel(t.box, r.width, r.height, p.pos);
    const x = Math.floor(q.x);
    const y = Math.floor(q.y);
    const pic = v.sampleAll === true ? await this.composite(r, t.box) : r;
    const mask = floodMask(pic, x, y, Number(v.tolerance), v.contiguous === true, v.antiAlias === true);
    this.commit(mask, this.op, 0);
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

  /** Quick Selection and Selection Brush: the dabs made so far, laid on the working mask. */
  private flush(): void {
    const r = this.src;
    const t = this.target;
    if (!r || !t || this.gesture !== "brush") return;
    const size = Number(valuesOf(this.mode).size ?? 30);
    const radius = size / 2;
    let did = false;
    if (this.mode === "quick") {
      if (!this.work) {
        const ex = this.fromExisting ? this.existingOn(t.box, r.width, r.height) : null;
        this.work = ex ? cloneMask(ex) : newMask(r.width, r.height);
      }
      while (this.done < this.trail.length) {
        const q = toPixel(t.box, r.width, r.height, this.trail[this.done]);
        this.done++;
        quickDab(r, this.work, q.x, q.y, radius, !this.subtractDab);
        did = true;
      }
      if (did) setPixelSelection({ box: t.box, mask: cloneMask(this.work) });
      return;
    }
    // the brush's mask stays in the module between its dabs: each sends its centre and radius, and the mask is read back here
    if (!this.stroke) {
      const ex = this.fromExisting ? this.existingOn(t.box, r.width, r.height) : null;
      this.stroke = new BrushStroke(ex ? cloneMask(ex) : newMask(r.width, r.height));
    }
    while (this.done < this.trail.length) {
      const q = toPixel(t.box, r.width, r.height, this.trail[this.done]);
      this.done++;
      this.stroke.dab(q.x, q.y, radius, this.subtractDab ? 0 : 255, 0.6);
      did = true;
    }
    if (did) setPixelSelection({ box: t.box, mask: this.stroke.mask() });
  }

  /** Drops the brush stroke's held mask (when the stroke ends, or the source changes). */
  private endStroke(): void {
    this.stroke?.end();
    this.stroke = null;
  }

  /** Move a selection's outline: the box moves by whole pixels of its own grid. */
  private moveBy(pos: Pt): void {
    const m = this.moveFrom;
    if (!m) return;
    const px = (m.sel.box.x1 - m.sel.box.x0) / m.sel.mask.width;
    const py = (m.sel.box.y1 - m.sel.box.y0) / m.sel.mask.height;
    const dx = Math.round((pos.x - m.at.x) / px) * px;
    const dy = Math.round((pos.y - m.at.y) / py) * py;
    const b = m.sel.box;
    setPixelSelection({ box: { x0: b.x0 + dx, x1: b.x1 + dx, y0: b.y0 + dy, y1: b.y1 + dy }, mask: m.sel.mask });
    if (dx !== 0 || dy !== 0) this.dragged = true;
  }

  /** Polygonal and Magnetic lasso's press: a corner, a closing double-click or a click on the first corner. */
  private async polyDown(p: PointerInfo): Promise<void> {
    if (this.poly.length === 0 || !this.target) {
      const t = this.pickTarget(p.pos);
      if (!t) return;
      this.ensureSource(t);
    }
    const r = await this.ready();
    const t = this.target;
    if (!t) return;
    const op = this.opFor(p);
    if (this.poly.length >= 3 && (p.detail >= 2 || this.nearFirst(p.pos))) {
      const pts = this.poly;
      this.poly = [];
      if (r) this.closePoly(pts, op);
      return;
    }
    if (p.detail >= 2) return;
    let at = p.pos;
    if (this.mode === "magnetic" && r) {
      const q = toPixel(t.box, r.width, r.height, p.pos);
      const width = Number(valuesOf(this.mode).width);
      const e = strongestEdge(this.gradient(r), r.width, r.height, q.x, q.y, width);
      if (e.strength >= (Number(valuesOf(this.mode).contrast) / 100) * 128) at = toWorld(t.box, r.width, r.height, e.x, e.y);
    }
    this.poly.push(at);
    this.env.requestDraw();
  }

  /** True when the pointer is at the first corner (within a few screen pixels). */
  private nearFirst(pos: Pt): boolean {
    const first = this.poly[0];
    return Math.hypot(pos.x - first.x, pos.y - first.y) <= 6 / this.env.view.scale;
  }

  /** Closes a polygon or magnetic path into a selection. */
  private async closePoly(pts: readonly Pt[], op: SelOp): Promise<void> {
    const r = await this.ready();
    const t = this.target;
    if (!r || !t) return;
    const v = valuesOf(this.mode);
    const pix = pts.map((p) => toPixel(t.box, r.width, r.height, p));
    this.commit(polygonMask(r.width, r.height, pix, Boolean(v.antiAlias)), op, Number(v.feather));
    this.env.requestDraw();
  }

  /** Magnetic: while the pointer moves, a point is laid each `width` px, snapped to the strongest edge near the pointer. */
  private magnetLay(pos: Pt): void {
    const r = this.src;
    const t = this.target;
    if (!r || !t) return;
    const v = valuesOf(this.mode);
    const width = Number(v.width);
    const last = this.poly[this.poly.length - 1];
    const perPx = (t.box.x1 - t.box.x0) / r.width;
    if (Math.hypot(pos.x - last.x, pos.y - last.y) < width * perPx) return;
    const q = toPixel(t.box, r.width, r.height, pos);
    const e = strongestEdge(this.gradient(r), r.width, r.height, q.x, q.y, width);
    const strong = e.strength >= (Number(v.contrast) / 100) * 128;
    this.poly.push(strong ? toWorld(t.box, r.width, r.height, e.x, e.y) : pos);
    this.env.requestDraw();
  }

  /** Forgets the gesture in progress (the selection is left as it is). */
  private cancelGesture(): void {
    this.held = false;
    this.gesture = null;
    this.trail = [];
    this.done = 0;
    this.work = null;
    this.endStroke();
    this.moveFrom = null;
    this.before = null;
  }
}

/** True when the drawing point `p` is inside the selection (its mask on its own grid, half or more selected). */
function insideSelection(sel: PixelSelection, p: Pt): boolean {
  const { box, mask } = sel;
  if (p.x < box.x0 || p.x > box.x1 || p.y < box.y0 || p.y > box.y1) return false;
  const x = Math.floor(((p.x - box.x0) / (box.x1 - box.x0)) * mask.width);
  const y = Math.floor(((box.y1 - p.y) / (box.y1 - box.y0)) * mask.height);
  return mask.data[Math.min(mask.height - 1, y) * mask.width + Math.min(mask.width - 1, x)] >= 128;
}
