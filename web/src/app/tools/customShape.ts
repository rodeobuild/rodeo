// Custom Shape Tool (Photoshop's, key U). A drag draws the chosen shape fitted to the dragged box:
// Shift keeps the shape's own proportions, Option (Alt) draws from the centre. A click without a
// drag asks for a width and height in the Create Custom Shape dialog. Its modes: Shape makes a
// Rodeo polygon with the current attributes (fill and pen), Path makes the same outline with no
// fill, and Pixels paints the shape into the target picture in the foreground colour. Each one is a
// single undo step, "Custom Shape". Its sibling tools are the rectangle, ellipse, polygon and line
// tools (draw.ts, regpoly.ts, poly.ts), which make Rodeo's own objects in the same way.

import type { Pt } from "@rodeo.build/vwx";
import { attempt, inPlan, setEditGroup, setSelection } from "../commands.ts";
import { h } from "../dom.ts";
import { showDialog } from "../menubar.ts";
import { foreground } from "../raster/colors.ts";
import { commitRaster, imageBox, readRaster, targetImage, toPixel } from "../raster/pixels.ts";
import { maskFor } from "@rodeo.build/raster/selection";
import { store, type ToolId } from "../state.ts";
import { toast } from "../toast.ts";
import { formatLengthValue, lengthSuffix, parseLength } from "@rodeo.build/vwx/units";
import { ALT_KEY, BaseTool, strokeScreen, withPreview, type Painter, type PointerInfo, type ToolModes, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import { SHAPES, SHAPE_GROUPS, type ShapeDef } from "./customShapes.ts";
import { aspectOf, boundsOf, dragBox, fitPoints, paintOver, parsePath, placedBox, type Box } from "@rodeo.build/geom/customShapeMath";

type ShapeMode = "shape" | "path" | "pixels";
const MODE_OPTIONS: readonly { readonly id: ShapeMode; readonly label: string }[] = [
  { id: "shape", label: "Shape" },
  { id: "path", label: "Path" },
  { id: "pixels", label: "Pixels" },
];

/** pointer travel (CSS px) that counts as a drag rather than a click */
const CLICK_PX = 4;
/** a box thinner than this (document mm) draws nothing */
const MIN_MM = 1e-6;
/** the width the dialog offers at first, in millimetres */
const DEFAULT_WIDTH_MM = 100;
/** the shape a fresh tool draws until another is chosen */
const DEFAULT_SHAPE = "heart";
/** where the last shape chosen is kept between visits */
const SHAPE_KEY = "openvwx.customShape.shape";

/** Each shape's outline, read once from its path. */
const outlines = new Map<string, Pt[]>();

export class CustomShapeTool extends BaseTool {
  readonly id: ToolId = "customshape";
  readonly cursor = "crosshair";

  private mode: ShapeMode = "shape";
  /** the id of the chosen shape (from the options bar, or the last one chosen) */
  private shapeId = rememberedShape();
  /** the press point, snapped; null when no button is down */
  private start: Pt | null = null;
  private pressScreen: Pt | null = null;
  private dragging = false;
  /** last pointer event; the preview follows it */
  private pointer: PointerInfo | null = null;

  hint(): string {
    return `Drag to draw the shape · Shift keeps its proportions · ${ALT_KEY} draws from the centre · Click for its size`;
  }

  modes(): ToolModes {
    return { options: MODE_OPTIONS, active: this.mode };
  }

  setMode(id: string): void {
    const m = MODE_OPTIONS.find((x) => x.id === id);
    if (m) this.mode = m.id;
  }

  toolOptions(): readonly ToolSetting[] {
    return [
      {
        kind: "choice",
        id: "shape",
        label: "Shape",
        value: this.shapeId,
        options: SHAPES.map((s) => ({ id: s.id, label: `${groupLabel(s)} › ${s.name}` })),
      },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id !== "shape" || typeof value !== "string") return;
    if (!SHAPES.some((s) => s.id === value)) return;
    this.shapeId = value;
    rememberShape(value);
    this.env.requestDraw();
  }

  down(p: PointerInfo): void {
    this.pointer = p;
    this.start = p.pos;
    this.pressScreen = p.screen;
    this.dragging = false;
  }

  move(p: PointerInfo): void {
    this.pointer = p;
    if (this.start && this.pressScreen && Math.hypot(p.screen.x - this.pressScreen.x, p.screen.y - this.pressScreen.y) >= CLICK_PX) {
      this.dragging = true;
    }
  }

  up(p: PointerInfo): void {
    this.pointer = p;
    const start = this.start;
    const dragged = this.dragging;
    this.reset();
    if (!start) return;
    if (dragged) {
      this.place(dragBox(start, p.pos, this.dragOptions(p)));
      return;
    }
    void this.askSize(start);
  }

  cancel(): void {
    this.reset();
  }

  overlay(g: Painter): void {
    const p = this.pointer;
    if (!p || !this.start || !this.dragging) return;
    const box = dragBox(this.start, p.pos, this.dragOptions(p));
    const pts = fitPoints(this.outline(), box).map((q) => g.toScreen(q));
    withPreview(g, () => strokeScreen(g, pts, true));
  }

  private reset(): void {
    this.start = null;
    this.pressScreen = null;
    this.dragging = false;
  }

  private dragOptions(p: PointerInfo): { readonly shift: boolean; readonly alt: boolean; readonly aspect: number } {
    return { shift: p.shift, alt: p.alt, aspect: aspectOf(boundsOf(this.outline())) };
  }

  /** The chosen shape's outline in its unit box. */
  private outline(): Pt[] {
    const def = SHAPES.find((s) => s.id === this.shapeId) ?? SHAPES.find((s) => s.id === DEFAULT_SHAPE) ?? SHAPES[0];
    let pts = outlines.get(def.id);
    if (!pts) {
      pts = parsePath(def.path)[0]?.points ?? [];
      outlines.set(def.id, pts);
    }
    return pts;
  }

  /** Draws the shape fitted into `box` in the current mode. A box with no area draws nothing. */
  private place(box: Box): void {
    if (box.x1 - box.x0 < MIN_MM || box.y1 - box.y0 < MIN_MM) return;
    const pts = fitPoints(this.outline(), box);
    if (this.mode === "pixels") {
      void this.paintPixels(pts);
      return;
    }
    this.addOutline(pts, this.mode === "path");
  }

  /**
   * Adds the outline as a Rodeo polygon, selected. Shape takes the current attributes; Path takes
   * them with no fill, so only the outline shows.
   */
  private addOutline(points: Pt[], noFill: boolean): void {
    const layerId = store.activeLayerId;
    if (!layerId) return;
    const drawn = Object.keys(store.drawAttrs).length > 0 ? store.drawAttrs : undefined;
    const attrs = noFill ? { ...store.drawAttrs, fillPattern: 0 } : drawn;
    const cls = store.activeClassIndex;
    const finish = inPlan(this.env.view);
    const made = attempt("Custom Shape", (s) => {
      const id = s.addObject(layerId, { kind: "polygon", points, closed: true }, cls, attrs);
      finish?.(s, id);
      return id;
    });
    if (!made) return;
    setEditGroup(null, [made.value]);
    setSelection([made.value]);
  }

  /**
   * Paints the outline (in document units) into the selected picture's pixels in the foreground
   * colour, anti-aliased, and inside the pixel selection when there is one. One undo step.
   */
  private async paintPixels(points: Pt[]): Promise<void> {
    const obj = targetImage();
    if (!obj) {
      toast("Select a picture first.", "info");
      return;
    }
    try {
      const src = await readRaster(obj);
      const box = imageBox(obj);
      const w = src.width;
      const hgt = src.height;
      // the outline in the picture's pixels, filled on a canvas: the fill's alpha is its coverage
      const canvas = new OffscreenCanvas(w, hgt);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("no 2D canvas");
      ctx.beginPath();
      points.forEach((p, i) => {
        const q = toPixel(box, w, hgt, p);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      ctx.closePath();
      ctx.fillStyle = "#000";
      ctx.fill();
      const drawn = ctx.getImageData(0, 0, w, hgt).data;
      const coverage = new Uint8Array(w * hgt);
      for (let i = 0; i < coverage.length; i++) coverage[i] = drawn[i * 4 + 3];
      const out = paintOver(src, coverage, foreground(), maskFor(box, w, hgt));
      const saved = await commitRaster(obj.id, out, "Custom Shape");
      if (!saved) toast("The picture could not be painted.", "error");
    } catch (err) {
      toast(err instanceof Error ? err.message : "The shape could not be painted.", "error");
    }
  }

  /**
   * Create Custom Shape: a click without a drag asks for the width and height. From Center puts
   * the click at the middle; Preserve Proportions makes the height follow the width.
   */
  private async askSize(at: Pt): Promise<void> {
    if (this.mode === "pixels" && !targetImage()) {
      toast("Select a picture first.", "info");
      return;
    }
    const units = store.session?.doc.info.units;
    const suffix = lengthSuffix(units);
    const aspect = aspectOf(boundsOf(this.outline()));
    const width = h("input", { cls: "menu-dialog-input", value: formatLengthValue(DEFAULT_WIDTH_MM, units), attrs: { type: "text", "aria-label": "Width" } });
    const height = h("input", { cls: "menu-dialog-input", value: formatLengthValue(DEFAULT_WIDTH_MM / aspect, units), attrs: { type: "text", "aria-label": "Height" } });
    const fromCentre = h("input", { attrs: { type: "checkbox", "aria-label": "From Center" } });
    const keep = h("input", { attrs: { type: "checkbox", "aria-label": "Preserve Proportions" } });
    const result = await showDialog<{ box: Box }>({
      title: "Create Custom Shape",
      okLabel: "OK",
      body: [
        h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Width" }), width, h("span", { cls: "menu-dialog-unit", text: suffix })),
        h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Height" }), height, h("span", { cls: "menu-dialog-unit", text: suffix })),
        h("label", { cls: "menu-dialog-field" }, fromCentre, h("span", { text: "From Center" })),
        h("label", { cls: "menu-dialog-field" }, keep, h("span", { text: "Preserve Proportions" })),
      ],
      check: () => {
        const w = parseLength(width.value, units);
        if (w === null || !(w > 0)) return { error: "Width is a length above zero.", focus: width };
        const hh = keep.checked ? w / aspect : parseLength(height.value, units);
        if (hh === null || !(hh > 0)) return { error: "Height is a length above zero.", focus: height };
        return { value: { box: placedBox(at, w, hh, fromCentre.checked) } };
      },
    });
    if (!result) return;
    this.place(result.box);
  }
}

/** The group a shape sits in, as the picker names it. */
function groupLabel(s: ShapeDef): string {
  return SHAPE_GROUPS.find((g) => g.id === s.group)?.label ?? s.group;
}

/** The shape last chosen, or the default when none was kept (or storage is blocked). */
function rememberedShape(): string {
  try {
    const v = localStorage.getItem(SHAPE_KEY);
    if (v && SHAPES.some((s) => s.id === v)) return v;
  } catch {
    // storage can be blocked: the default shape is used
  }
  return DEFAULT_SHAPE;
}

function rememberShape(id: string): void {
  try {
    localStorage.setItem(SHAPE_KEY, id);
  } catch {
    // storage can be blocked: the choice lasts until the page reloads
  }
}
