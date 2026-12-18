// The Horizontal and Vertical Type Mask tools (Photoshop's, key T). A click on a picture starts
// typing there: the whole picture takes a translucent red tint (Photoshop's quick mask) and the text
// shows clear through it. Committing (Escape, Cmd/Ctrl+Enter, a click elsewhere, another tool) draws
// the letters on a canvas at the picture's own pixel size and makes their alpha the pixel selection,
// so the marching ants go round the letters. The layout is in typeMaskLayout.ts, the entry field in
// typeMaskEditor.ts, the selection in selection.ts.

import type { BBox, ObjectInfo, Pt } from "@rodeo.build/vwx";
import { setSelection } from "../commands.ts";
import { errorMessage, toast } from "../toast.ts";
import { store } from "../state.ts";
import { BaseTool, type Painter, type PointerInfo, type ToolEnv, type ToolModes, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import { imageBox, layerImages, ppiOf, readRaster, targetImage, toPixel } from "./pixels.ts";
import { setPixelSelection } from "@rodeo.build/raster/selection";
import { TypeEntryEditor } from "./typeMaskEditor.ts";
import {
  alphaMask,
  ANTI_ALIAS,
  charCentre,
  fontCss,
  horizontalLines,
  pixelsOfPoints,
  TYPE_FACES,
  TYPE_FAMILIES,
  verticalColumns,
  type AntiAlias,
  type HAlign,
  type TypeFace,
  type VAlign,
} from "./typeMaskLayout.ts";

/** Which way the letters run. */
type Orientation = "horizontal" | "vertical";

/** The settings the mask tools use (kept while the page is open; both tools share them). */
interface MaskSettings {
  family: string;
  face: TypeFace;
  /** points */
  size: number;
  antiAlias: AntiAlias;
  hAlign: HAlign;
  vAlign: VAlign;
}

const settings: MaskSettings = { family: "Arial", face: "regular", size: 12, antiAlias: "smooth", hAlign: "left", vAlign: "top" };

/** The tint over the picture while typing: Photoshop's quick mask red, half strength. */
const TINT = "rgba(255, 0, 0, 0.5)";

/** A drawing context: the picture's own canvas, or the offscreen one the tint is drawn on. */
type Ink = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** What a letter layout needs: the text, its orientation and alignment, and its size in the units it is drawn in. */
export interface LetterSpec {
  readonly text: string;
  readonly vertical: boolean;
  readonly hAlign: HAlign;
  readonly vAlign: VAlign;
  readonly family: string;
  readonly face: TypeFace;
  readonly sizePx: number;
}

/**
 * Draws the letters of `spec` on `ctx` with the anchor at `at` (in the context's units, y down):
 * horizontal lines from the baseline, or vertical columns from their top centre, in `fill`.
 */
export function paintLetters(ctx: Ink, spec: LetterSpec, at: Pt, fill: string): void {
  const lines = spec.text.split(/\r\n|\r|\n/);
  ctx.save();
  ctx.fillStyle = fill;
  ctx.font = fontCss(spec.family, spec.face, spec.sizePx);
  if (!spec.vertical) {
    const widths = lines.map((l) => ctx.measureText(l).width);
    const pos = horizontalLines(widths, spec.sizePx, spec.hAlign);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    lines.forEach((line, i) => ctx.fillText(line, at.x + pos[i].x, at.y + pos[i].baseline));
  } else {
    const cols = lines.map((l) => Array.from(l));
    const pos = verticalColumns(
      cols.map((c) => c.length),
      spec.sizePx,
      spec.vAlign,
    );
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    cols.forEach((chars, k) => chars.forEach((ch, j) => ctx.fillText(ch, at.x + pos[k].x, at.y + charCentre(pos[k].top, j, spec.sizePx))));
  }
  ctx.restore();
}

/** The picture a typing session is on, and its pixel grid. */
interface Picture {
  readonly id: string;
  readonly box: BBox;
  readonly w: number;
  readonly h: number;
}

/** The settings a typing session takes when it opens: they are what its text is set with, even if the options change meanwhile. */
interface Snap {
  readonly vertical: boolean;
  readonly hAlign: HAlign;
  readonly vAlign: VAlign;
  readonly family: string;
  readonly face: TypeFace;
  /** points */
  readonly pt: number;
  readonly antiAlias: AntiAlias;
}

/** A session still open: the picture, the anchor and the settings it was opened with. */
interface Live {
  readonly pic: Picture;
  readonly at: Pt;
  readonly snap: Snap;
  /** pixels per inch of the picture on paper */
  readonly ppi: number;
}

export class TypeMaskTool extends BaseTool {
  readonly id = "pxtypemask";
  readonly cursor = "crosshair";

  private mode: Orientation = "horizontal";
  private readonly entry: TypeEntryEditor;
  private live: Live | null = null;

  constructor(env: ToolEnv) {
    super(env);
    this.entry = new TypeEntryEditor(document.getElementById("text-host") ?? document.body, env.view);
  }

  modes(): ToolModes {
    return { label: "Tool", options: [{ id: "horizontal", label: "Horizontal Type Mask Tool" }, { id: "vertical", label: "Vertical Type Mask Tool" }], active: this.mode };
  }

  setMode(id: string): void {
    if (id !== "horizontal" && id !== "vertical") return;
    this.commitOpen();
    this.mode = id;
    this.env.requestDraw();
  }

  toolOptions(): readonly ToolSetting[] {
    const vertical = this.mode === "vertical";
    const align: readonly { readonly id: string; readonly label: string }[] = vertical
      ? [
          { id: "top", label: "Top" },
          { id: "centre", label: "Center" },
          { id: "bottom", label: "Bottom" },
        ]
      : [
          { id: "left", label: "Left" },
          { id: "centre", label: "Center" },
          { id: "right", label: "Right" },
        ];
    return [
      { kind: "choice", id: "font", label: "Font", value: settings.family, options: TYPE_FAMILIES.map((f) => ({ id: f, label: f })) },
      { kind: "choice", id: "face", label: "Style", value: settings.face, options: TYPE_FACES },
      { kind: "number", id: "size", label: "Size (pt)", value: settings.size, min: 1, max: 1296, decimals: 1 },
      { kind: "choice", id: "antiAlias", label: "Anti-alias", value: settings.antiAlias, options: ANTI_ALIAS },
      { kind: "choice", id: "align", label: "Alignment", value: vertical ? settings.vAlign : settings.hAlign, options: align },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id === "font" && typeof value === "string" && TYPE_FAMILIES.includes(value)) settings.family = value;
    else if (id === "face" && (value === "regular" || value === "bold" || value === "italic" || value === "boldItalic")) settings.face = value;
    else if (id === "size" && typeof value === "number" && value >= 1 && value <= 1296) settings.size = value;
    else if (id === "antiAlias" && ANTI_ALIAS.some((a) => a.id === value)) settings.antiAlias = value as AntiAlias;
    else if (id === "align" && typeof value === "string") {
      if (this.mode === "vertical" && (value === "top" || value === "centre" || value === "bottom")) settings.vAlign = value;
      else if (this.mode === "horizontal" && (value === "left" || value === "centre" || value === "right")) settings.hAlign = value;
    }
    this.env.requestDraw();
  }

  hint(): string {
    return this.mode === "vertical"
      ? "Click to type a vertical selection · Enter starts a column · Esc or Cmd/Ctrl+Enter makes the selection"
      : "Click to type a selection · Enter starts a line · Esc or Cmd/Ctrl+Enter makes the selection";
  }

  down(p: PointerInfo): void {
    // a click elsewhere commits what is typed (the field has lost focus already)
    this.commitOpen();
    void this.begin(p.pos);
  }

  cancel(): void {
    // choosing another tool commits too, as Photoshop does
    this.commitOpen();
    this.env.requestDraw();
  }

  overlay(p: Painter): void {
    const live = this.live;
    if (!live) return;
    this.entry.reposition();
    paintTint(p, live, this.entry.value);
  }

  /** Closes the open field, which commits its text. */
  private commitOpen(): void {
    if (this.entry.isOpen) this.entry.close(true);
    this.live = null;
  }

  /** Opens the field on the picture at `at` (its selection is made when the text is committed). */
  private async begin(at: Pt): Promise<void> {
    const obj = await this.pictureAt(at);
    if (!obj) return;
    let r;
    try {
      r = await readRaster(obj);
    } catch (err) {
      toast(errorMessage(err));
      return;
    }
    // a click made meanwhile on another picture opens its own field, so this one is dropped
    if (this.entry.isOpen) return;
    const box = imageBox(obj);
    const pic: Picture = { id: obj.id, box, w: r.width, h: r.height };
    const snap = snapshot(this.mode === "vertical");
    const ppi = ppiOf(box, pic.w);
    this.live = { pic, at, snap, ppi };
    this.entry.open({
      at,
      vertical: snap.vertical,
      hAlign: snap.hAlign,
      vAlign: snap.vAlign,
      font: (px) => fontCss(snap.family, snap.face, px),
      // the letters' em in drawing units: their size in the picture's pixels, times one pixel's width
      sizeWorld: pixelsOfPoints(snap.pt, ppi) * ((box.x1 - box.x0) / pic.w),
      text: "",
      color: "transparent",
      onInput: () => this.env.requestDraw(),
      onCommit: (text) => void this.commit(text, pic, at, snap),
      onClose: () => {
        this.live = null;
        this.env.requestDraw();
      },
    });
    this.env.requestDraw();
  }

  /** The picture a click works on: the selected one, else the top picture under the click (which gets selected). */
  private async pictureAt(at: Pt): Promise<ObjectInfo | null> {
    const obj = targetImage();
    if (obj) return obj;
    const imgs = layerImages();
    for (let i = imgs.length - 1; i >= 0; i--) {
      const b = imageBox(imgs[i]);
      if (at.x >= b.x0 && at.x <= b.x1 && at.y >= b.y0 && at.y <= b.y1) {
        setSelection([imgs[i].id]);
        return imgs[i];
      }
    }
    toast("Select an image first.", "info");
    return null;
  }

  /** Makes the typed letters the pixel selection, on the picture they were typed over. */
  private async commit(text: string, pic: Picture, at: Pt, snap: Snap): Promise<void> {
    if (text.trim() === "") return;
    try {
      const obj = store.session?.doc.object(pic.id);
      if (!obj) return;
      const r = await readRaster(obj);
      const canvas = new OffscreenCanvas(r.width, r.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("no 2D canvas");
      const spec: LetterSpec = { text, vertical: snap.vertical, hAlign: snap.hAlign, vAlign: snap.vAlign, family: snap.family, face: snap.face, sizePx: pixelsOfPoints(snap.pt, ppiOf(pic.box, r.width)) };
      paintLetters(ctx, spec, toPixel(pic.box, r.width, r.height, at), "#000");
      const img = ctx.getImageData(0, 0, r.width, r.height);
      setPixelSelection({ box: pic.box, mask: alphaMask(img.data, r.width, r.height, snap.antiAlias) });
    } catch (err) {
      toast(errorMessage(err));
    }
    this.env.requestDraw();
  }
}

/** The settings a typing session takes now. */
function snapshot(vertical: boolean): Snap {
  return { vertical, hAlign: settings.hAlign, vAlign: settings.vAlign, family: settings.family, face: settings.face, pt: settings.size, antiAlias: settings.antiAlias };
}

/** Draws the red tint over the picture, with the letters cut out of it, in the view's screen pixels. */
function paintTint(p: Painter, live: Live, text: string): void {
  const { box, w } = live.pic;
  const a = p.toScreen({ x: box.x0, y: box.y1 });
  const b = p.toScreen({ x: box.x1, y: box.y0 });
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const sw = Math.abs(b.x - a.x);
  const sh = Math.abs(b.y - a.y);
  if (sw < 1 || sh < 1) return;
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const off = new OffscreenCanvas(Math.max(1, Math.ceil(sw * dpr)), Math.max(1, Math.ceil(sh * dpr)));
  const ctx = off.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = TINT;
  ctx.fillRect(0, 0, sw, sh);
  // the letters at the screen's size of the picture's pixels, cut out of the tint
  const screenPerPixel = sw / w;
  const { snap } = live;
  const sized: LetterSpec = { text, vertical: snap.vertical, hAlign: snap.hAlign, vAlign: snap.vAlign, family: snap.family, face: snap.face, sizePx: pixelsOfPoints(snap.pt, live.ppi) * screenPerPixel };
  const at = p.toScreen(live.at);
  ctx.globalCompositeOperation = "destination-out";
  paintLetters(ctx, sized, { x: at.x - x, y: at.y - y }, "#000");
  ctx.globalCompositeOperation = "source-over";
  p.ctx.drawImage(off, x, y, sw, sh);
}
