// What a painting mode is (the Paint tool's modes: Photoshop's Brush, Pencil, Eraser, Clone Stamp,
// Healing Brush, Blur, Dodge, Paint Bucket, Gradient …). The Paint tool (tool.ts) turns the pointer
// into calls on the mode, in the target image's pixels; the mode changes ctx.raster in place and
// marks what it changed (dab.ts markDirty). basic.ts holds the painting modes, retouch.ts the
// retouching ones, modes.ts lists them all. Pure: no DOM, so each mode runs in a node check.

import type { ToolSetting } from "../../tools.ts";
import type { Mask, PixelRect, Raster, Rgb } from "@rodeo.build/raster/types";

/** A setting's value as a mode reads it: a number, on/off, or a choice's id or colour. */
export type OptValue = number | boolean | string;

/** One stroke (or click, or drag) of a mode on one image. */
export interface StrokeCtx {
  /** the pixels being painted, changed in place */
  readonly raster: Raster;
  /** the pixels as they were when the stroke began (smudge, clone non-aligned, gradient previews read these) */
  readonly before: Raster;
  /**
   * the History Brush's source: the picture as it was when this image was first painted on since it
   * was selected (or opened), at the same size; null when there is none
   */
  readonly history: Raster | null;
  /** the pixel selection on this image (selection.ts maskFor): only selected pixels change; null for all */
  readonly mask: Mask | null;
  readonly fg: Rgb;
  readonly bg: Rgb;
  /** the mode's settings by id (each of `PaintMode.settings`), as the Mode bar sets them */
  readonly opts: Readonly<Record<string, OptValue>>;
  /** Alt (Option) held at the press: the Clone Stamp and Healing Brush set their source with it */
  readonly alt: boolean;
  readonly shift: boolean;
  /** the pixels changed so far, which the live preview redraws (dab.ts markDirty widens it) */
  dirty: PixelRect | null;
  /** scratch the mode keeps from one call to the next within a stroke */
  readonly state: Record<string, unknown>;
  /**
   * scratch the mode keeps between strokes on any image, as long as the mode stays chosen (the Clone
   * Stamp's source point, an aligned offset)
   */
  readonly memory: Record<string, unknown>;
}

export interface PaintMode {
  /** unique among the modes: "brush", "pencil", "eraser", "clone", "heal" … */
  readonly id: string;
  /** Photoshop's name, as its toolbox writes it: "Brush Tool" */
  readonly label: string;
  /** Photoshop's key for it ("B"), shown in the Mode bar */
  readonly key?: string;
  /**
   * how a press works: "stroke" dabs along the drag (dab), "click" does one thing where it is
   * pressed (click), "drag" works from the press to where the pointer is (drag)
   */
  readonly kind: "stroke" | "click" | "drag";
  /** its settings with their first values, which the Mode bar shows after the mode (ToolSetting) */
  readonly settings: readonly ToolSetting[];
  /**
   * starts a stroke at pixel (x, y). A string refuses it and says why in a line ("Alt-click to set
   * where to clone from first."); an Alt-press that only sets a source returns "" (nothing is painted).
   */
  begin?(ctx: StrokeCtx, x: number, y: number): string | void;
  /** "stroke": one dab of the tip centred on pixel (x, y); `pressure` 0–1 (0.5 for a mouse) */
  dab?(ctx: StrokeCtx, x: number, y: number, pressure: number): void;
  /**
   * "stroke": the dabs at `pts` (x, y pairs, in order) in one call: a mode whose dabs run in the module (one call over the
   * window they touch) gives this, and the Paint tool and the picture tool send every dab of a move or a path at once through
   * dabAll (stroke.ts), which falls back to dab for each when a mode has none.
   */
  dabs?(ctx: StrokeCtx, pts: number[]): void;
  /** "click": its one change at pixel (x, y) */
  click?(ctx: StrokeCtx, x: number, y: number): void;
  /**
   * "drag": the change from (x0, y0) to (x1, y1), drawn again from ctx.before at each move (the tool
   * copies ctx.before into ctx.raster first) and once more at the release with `done`
   */
  drag?(ctx: StrokeCtx, x0: number, y0: number, x1: number, y1: number, done: boolean): void;
  /** ends the stroke (the release) */
  end?(ctx: StrokeCtx): void;
  /** the cursor's circle diameter in pixels, when it isn't the "size" setting */
  tipSize?(opts: Readonly<Record<string, OptValue>>): number;
}
