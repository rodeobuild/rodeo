// Shared pieces of the painting modes (basic*.ts): reading a mode's settings, the setting rows the
// Mode bar shows, the per-stroke coverage that builds up under Opacity and Flow, laying a colour
// over a stroke's start picture, and the tips a mode paints with (round, hard-edged as Pencil,
// square). Pure: no DOM.

import { blendInfo, BLEND_MODES, blendPixel, type BlendMode } from "@rodeo.build/raster/blend";
import type { ToolSetting } from "../../tools.ts";
import { forDab, markDirty } from "./dab.ts";
import type { OptValue, StrokeCtx } from "./mode.ts";
import type { Raster, Rgb } from "@rodeo.build/raster/types";

/** A mode's settings as a stroke reads them. */
export type Opts = Readonly<Record<string, OptValue>>;

/** A pixel's RGBA. */
export type Rgba = [number, number, number, number];

/** A number setting; `fallback` when it is missing. */
export function numOpt(opts: Opts, id: string, fallback: number): number {
  const v = opts[id];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

/** A check box setting; `fallback` when it is missing. */
export function flagOpt(opts: Opts, id: string, fallback: boolean): boolean {
  const v = opts[id];
  return typeof v === "boolean" ? v : fallback;
}

/** A choice setting's id; `fallback` when it is missing. */
export function pickOpt(opts: Opts, id: string, fallback: string): string {
  const v = opts[id];
  return typeof v === "string" ? v : fallback;
}

/** The blend mode of the `mode` setting. */
export function blendOf(opts: Opts): BlendMode {
  return blendInfo(pickOpt(opts, "mode", "normal")).id;
}

/** A number setting row. */
export function numberSetting(id: string, label: string, value: number, min: number, max: number, unit?: "px" | "%"): ToolSetting {
  return { kind: "number", id, label, value, min, max, ...(unit ? { unit } : {}) };
}

/** A size setting row (pixels). */
export function sizeSetting(value: number): ToolSetting {
  return numberSetting("size", "Size", value, 1, 5000, "px");
}

/** A percentage setting row. */
export function percent(id: string, label: string, value: number, min = 0, max = 100): ToolSetting {
  return numberSetting(id, label, value, min, max, "%");
}

/** A check box setting row. */
export function toggle(id: string, label: string, value: boolean): ToolSetting {
  return { kind: "toggle", id, label, value };
}

/** A drop-down setting row. */
export function pickSetting(id: string, label: string, value: string, options: readonly { readonly id: string; readonly label: string }[]): ToolSetting {
  return { kind: "choice", id, label, value, options };
}

/** The Mode setting: every blending mode, Normal first. */
export function blendSetting(): ToolSetting {
  return pickSetting(
    "mode",
    "Mode",
    "normal",
    BLEND_MODES.map((m) => ({ id: m.id, label: m.label })),
  );
}

/** Clamps `v` to 0–255. */
export function byte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** The stroke's coverage of each pixel (0–1), built up over its dabs and kept in ctx.state. */
export function coverOf(ctx: StrokeCtx): Float32Array {
  const have = ctx.state.cover;
  if (have instanceof Float32Array) return have;
  const fresh = new Float32Array(ctx.raster.width * ctx.raster.height);
  ctx.state.cover = fresh;
  return fresh;
}

/**
 * Raises pixel `p`'s coverage toward `target` by `step` of the gap: Flow sets the step, Opacity
 * caps the coverage, so repeated dabs over one spot never pass the target. Returns the new coverage.
 */
export function buildUp(cov: Float32Array, p: number, target: number, step: number): number {
  const c = cov[p] + (target - cov[p]) * step;
  cov[p] = c;
  return c;
}

/** Lays colour `c` at coverage `a` (0–1) over the stroke's start picture at byte `i`: the start's pixel first, then the colour over it. */
export function laySet(ctx: StrokeCtx, i: number, c: Rgb, a: number, mode: BlendMode): void {
  const d = ctx.raster.data;
  const b = ctx.before.data;
  d[i] = b[i];
  d[i + 1] = b[i + 1];
  d[i + 2] = b[i + 2];
  d[i + 3] = b[i + 3];
  blendPixel(d, i, c.r, c.g, c.b, a, mode);
}

/** A pixel's RGBA in `r`, or null when (x, y) is off the picture. */
export function pixelIn(r: Raster, x: number, y: number): Rgba | null {
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (px < 0 || py < 0 || px >= r.width || py >= r.height) return null;
  const i = (py * r.width + px) * 4;
  return [r.data[i], r.data[i + 1], r.data[i + 2], r.data[i + 3]];
}

/** A tip: round (soft by Hardness), hard (Pencil: whole pixels, middle inside), or square. */
export type Tip = "round" | "hard" | "square";

/**
 * Calls `fn(i, w, p)` for each pixel a tip centred on (cx, cy) covers: its byte index `i`, its weight
 * `w` (0–1, the tip's edge and the selection) and its pixel index `p`. Marks the area dirty.
 */
export function eachTip(ctx: StrokeCtx, cx: number, cy: number, size: number, hardness: number, tip: Tip, fn: (i: number, w: number, p: number) => void): void {
  if (tip === "round") {
    forDab(ctx, cx, cy, size, hardness, (i, w) => fn(i, w, i >> 2));
    return;
  }
  if (tip === "hard") {
    forDab(ctx, Math.floor(cx) + 0.5, Math.floor(cy) + 0.5, size, 100, (i, w) => fn(i, w, i >> 2));
    return;
  }
  // square: a pixel is in when its middle lies inside the square
  const { raster, mask } = ctx;
  const half = Math.max(0.5, size / 2);
  const x0 = Math.max(0, Math.floor(cx - half));
  const y0 = Math.max(0, Math.floor(cy - half));
  const x1 = Math.min(raster.width - 1, Math.ceil(cx + half));
  const y1 = Math.min(raster.height - 1, Math.ceil(cy + half));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (Math.abs(x + 0.5 - cx) > half || Math.abs(y + 0.5 - cy) > half) continue;
      const p = y * raster.width + x;
      let w = 1;
      if (mask) {
        w = mask.data[p] / 255;
        if (w <= 0) continue;
      }
      fn(p * 4, w, p);
    }
  }
  if (x1 >= x0 && y1 >= y0) markDirty(ctx, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
}
