// The picture tools' pixel work without a mouse, for the agents (features/agents/pictureTool.ts): a
// stroke along points, a fill or clear of a selection, layer masks and coordinates, the grid of a
// picture view, and a menu command's settings given in advance (run.ts runScripted). Pure on pixels
// and numbers, with no DOM or session, so scripted.check.ts runs it in node. The tool reads and
// saves the pictures around these.

import type { BBox, Pt } from "@rodeo.build/vwx";
import { BLEND_MODES, type BlendMode } from "@rodeo.build/raster/blend";
import type { Grid } from "@rodeo.build/raster/imageMath";
import { PAINT_MODES } from "./paint/modes.ts";
import type { OptValue, PaintMode, StrokeCtx } from "./paint/mode.ts";
import { spacingPx, walkLine } from "./paint/stroke.ts";
import type { Param, Values } from "./run.ts";
import { contract, expand, feather, solidFill } from "@rodeo.build/raster/select/ops";
import type { PixelSelection } from "@rodeo.build/raster/selection";
import { cloneRaster, maskBounds, newMask, type Mask, type PixelRect, type Raster, type Rgb } from "@rodeo.build/raster/types";

// ---- coordinates -------------------------------------------------------------------

/** The drawing point of pixel (x, y) of a grid (pixels.ts toWorld: y runs down the pixels, up the drawing). */
function worldOf(g: Grid, x: number, y: number): Pt {
  return { x: g.box.x0 + (x / g.w) * (g.box.x1 - g.box.x0), y: g.box.y1 - (y / g.h) * (g.box.y1 - g.box.y0) };
}

/** The pixel of a grid under drawing point `p` (pixels.ts toPixel), fractional. */
function pixelOf(g: Grid, p: Pt): Pt {
  return { x: ((p.x - g.box.x0) / (g.box.x1 - g.box.x0)) * g.w, y: ((g.box.y1 - p.y) / (g.box.y1 - g.box.y0)) * g.h };
}

/** Canvas pixel (x, y) as the same spot on a layer's pixels. */
export function canvasToLayer(canvas: Grid, layer: Grid, x: number, y: number): Pt {
  return pixelOf(layer, worldOf(canvas, x, y));
}

/** Layer pixel (x, y) as the canvas pixel under it. */
export function layerToCanvas(layer: Grid, canvas: Grid, x: number, y: number): Pt {
  return pixelOf(canvas, worldOf(layer, x, y));
}

/** Layer pixels per canvas pixel: a stroke size given in canvas pixels is this many layer pixels. */
export function layerPerCanvasPx(canvas: Grid, layer: Grid): number {
  return layer.w / (layer.box.x1 - layer.box.x0) / (canvas.w / (canvas.box.x1 - canvas.box.x0));
}

/** A drawing box's edges in canvas pixels (x0 left, y0 top). */
export function boxInCanvas(canvas: Grid, box: BBox): { x0: number; y0: number; x1: number; y1: number } {
  const sx = canvas.w / (canvas.box.x1 - canvas.box.x0);
  const sy = canvas.h / (canvas.box.y1 - canvas.box.y0);
  return {
    x0: (box.x0 - canvas.box.x0) * sx,
    x1: (box.x1 - canvas.box.x0) * sx,
    y0: (canvas.box.y1 - box.y1) * sy,
    y1: (canvas.box.y1 - box.y0) * sy,
  };
}

/** A pixel selection's bounds in canvas pixels, or null when it selects nothing. */
export function selectionInCanvas(sel: PixelSelection, canvas: Grid): { x0: number; y0: number; x1: number; y1: number } | null {
  const b = maskBounds(sel.mask);
  if (!b) return null;
  const sx = (sel.box.x1 - sel.box.x0) / sel.mask.width;
  const sy = (sel.box.y1 - sel.box.y0) / sel.mask.height;
  return boxInCanvas(canvas, {
    x0: sel.box.x0 + b.x * sx,
    x1: sel.box.x0 + (b.x + b.w) * sx,
    y0: sel.box.y1 - (b.y + b.h) * sy,
    y1: sel.box.y1 - b.y * sy,
  });
}

// ---- paths ---------------------------------------------------------------------------

/**
 * A path through `points` as Catmull-Rom curves (each segment's curve passes through its two
 * points), `perSegment` samples a segment. The result holds every point. Closed joins the last to the first.
 */
export function smoothPath(points: readonly Pt[], closed: boolean, perSegment = 8): Pt[] {
  const n = points.length;
  if (n < 3) return points.map((p) => ({ x: p.x, y: p.y }));
  const at = (i: number): Pt => (closed ? points[((i % n) + n) % n] : points[Math.min(n - 1, Math.max(0, i))]);
  const out: Pt[] = [];
  const segments = closed ? n : n - 1;
  for (let s = 0; s < segments; s++) {
    const p0 = at(s - 1);
    const p1 = at(s);
    const p2 = at(s + 1);
    const p3 = at(s + 2);
    for (let k = 0; k < perSegment; k++) out.push(curvePoint(p0, p1, p2, p3, k / perSegment));
  }
  if (!closed) out.push({ x: points[n - 1].x, y: points[n - 1].y });
  return out;
}

/** The uniform Catmull-Rom point between p1 and p2 at t (0–1). */
function curvePoint(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const t2 = t * t;
  const t3 = t2 * t;
  const f = (a: number, b: number, c: number, d: number): number => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
  return { x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) };
}

// ---- strokes -------------------------------------------------------------------------

/** A stroke's mode settings, each setting's first value with the call's overrides. */
export function modeOpts(mode: PaintMode, over: Readonly<Record<string, OptValue>> = {}): Record<string, OptValue> {
  const out: Record<string, OptValue> = {};
  for (const s of mode.settings) if (s.kind !== "action") out[s.id] = s.value;
  return { ...out, ...over };
}

export interface StrokeSpec {
  readonly mode: PaintMode;
  /** the mode's settings (modeOpts) */
  readonly opts: Readonly<Record<string, OptValue>>;
  readonly fg: Rgb;
  readonly bg: Rgb;
  /** the pixel selection on this picture (selection.ts maskFor); null for all */
  readonly mask: Mask | null;
}

/** Modes that need a source picked with Alt-click first, which an agent can't do. */
const NEEDS_SOURCE: ReadonlySet<string> = new Set(["clone", "heal"]);

/** The painting modes a stroke can use (the picture tool's `tool`). */
export function strokeToolIds(): string[] {
  return PAINT_MODES.filter((m) => m.kind === "stroke" && !NEEDS_SOURCE.has(m.id)).map((m) => m.id);
}

/** A stroke mode by its id; throws with the ids there are. */
export function strokeTool(id: string): PaintMode {
  const mode = PAINT_MODES.find((m) => m.id === id && m.kind === "stroke" && !NEEDS_SOURCE.has(m.id));
  if (!mode) throw new Error(`tool is one of ${strokeToolIds().join(", ")}`);
  return mode;
}

/** The tip's diameter in pixels: the mode's own when it has one, else its size. */
function tipOf(mode: PaintMode, opts: Readonly<Record<string, OptValue>>): number {
  const t = mode.tipSize?.(opts);
  if (typeof t === "number" && Number.isFinite(t)) return t;
  const v = opts.size;
  return typeof v === "number" && Number.isFinite(v) ? v : 1;
}

/**
 * Strokes `paths` (each a list of points in the picture's pixels) with `spec.mode` on `raster`, which
 * changes in place, the way the Paint tool does a drag: a stroke mode dabs along each path spaced by
 * its tip, a click mode clicks at a path's first point, a drag mode draws from its first point to its
 * last. Each path is a stroke of its own. Returns the box it changed, or `refused`: the reason the
 * mode gave (its begin refused the stroke).
 */
export function strokeRaster(raster: Raster, paths: readonly (readonly Pt[])[], spec: StrokeSpec): { dirty: PixelRect | null; refused: string | null } {
  const { mode, opts } = spec;
  const ctx: StrokeCtx = {
    raster,
    before: cloneRaster(raster),
    history: null,
    mask: spec.mask,
    fg: spec.fg,
    bg: spec.bg,
    opts,
    alt: false,
    shift: false,
    dirty: null,
    state: {},
    memory: {},
  };
  const spacing = typeof opts.spacing === "number" ? opts.spacing : 25;
  for (const path of paths) {
    if (path.length === 0) continue;
    for (const k of Object.keys(ctx.state)) delete ctx.state[k];
    const first = path[0];
    const last = path[path.length - 1];
    const refused = mode.begin?.(ctx, first.x, first.y);
    if (typeof refused === "string") return { dirty: ctx.dirty, refused };
    if (mode.kind === "stroke") {
      const step = spacingPx(tipOf(mode, opts), spacing);
      mode.dab?.(ctx, first.x, first.y, 1);
      let ahead = step;
      let at = first;
      for (let i = 1; i < path.length; i++) {
        const q = path[i];
        ahead = walkLine(at.x, at.y, q.x, q.y, ahead, step, (x, y) => mode.dab?.(ctx, x, y, 1));
        at = q;
      }
    } else if (mode.kind === "click") {
      mode.click?.(ctx, first.x, first.y);
    } else {
      mode.drag?.(ctx, first.x, first.y, last.x, last.y, true);
    }
    mode.end?.(ctx);
  }
  return { dirty: ctx.dirty, refused: null };
}

// ---- fills, clears and masks ---------------------------------------------------------

/** `src` with `rgb` laid over it where `mask` says (null: everywhere), at `opacity` (0–1) in `mode`; `preserve` keeps clear pixels clear. A new raster. */
export function fillRaster(src: Raster, mask: Mask | null, rgb: Rgb, opacity: number, mode: BlendMode, preserve: boolean): Raster {
  const dst = cloneRaster(src);
  solidFill(src, dst, mask, rgb, opacity, mode, preserve);
  return dst;
}

/** `src` with the pixels where `mask` says (null: all) made transparent, in part as the mask is. A new raster. */
export function clearRaster(src: Raster, mask: Mask | null): Raster {
  const dst = cloneRaster(src);
  const n = dst.width * dst.height;
  for (let p = 0; p < n; p++) {
    const m = mask ? mask.data[p] / 255 : 1;
    if (m > 0) dst.data[p * 4 + 3] = Math.round(dst.data[p * 4 + 3] * (1 - m));
  }
  return dst;
}

/** A picture's opaque pixels as a mask (its alpha): Select › Layer's pixels. */
export function alphaMask(r: Raster): Mask {
  const m = newMask(r.width, r.height);
  const n = r.width * r.height;
  for (let p = 0; p < n; p++) m.data[p] = r.data[p * 4 + 3];
  return m;
}

/** A mask changed as the picture tool's select options say: grown, shrunk, then softened, in pixels. */
export function refineMask(m: Mask, how: { readonly expand?: number; readonly contract?: number; readonly feather?: number }): Mask {
  let out = m;
  if (how.expand && how.expand > 0) out = expand(out, how.expand);
  if (how.contract && how.contract > 0) out = contract(out, how.contract);
  if (how.feather && how.feather > 0) out = feather(out, how.feather);
  return out;
}

/** The number of pixels a mask selects (above 0). */
export function countSelected(m: Mask): number {
  let n = 0;
  for (let p = 0; p < m.data.length; p++) if (m.data[p] > 0) n++;
  return n;
}

// ---- names, blends, grids ------------------------------------------------------------

/** The item whose id is `key`, or else the one whose name is `key` (without case); throws saying which there are. */
export function pickByName<T extends { readonly id: string; readonly name?: string }>(items: readonly T[], key: string, what: string): T {
  const hit = items.find((i) => i.id === key);
  if (hit) return hit;
  const want = key.trim().toLowerCase();
  const named = items.filter((i) => (i.name ?? "").toLowerCase() === want);
  if (named.length === 1) return named[0];
  if (named.length > 1) throw new Error(`${what} "${key}" is more than one: use its id (${named.map((i) => i.id).join(", ")})`);
  throw new Error(`no ${what} "${key}": the ${what}s are ${items.map((i) => `"${i.name ?? ""}" (${i.id})`).join(", ") || "none"}`);
}

/** A blend mode by its id or its label ("Multiply", "color-burn"); throws with the ids there are. */
export function blendId(text: string): BlendMode {
  const t = text.trim().toLowerCase();
  const hit = BLEND_MODES.find((m) => m.id === t || m.label.toLowerCase() === t);
  if (!hit) throw new Error(`blend is one of ${BLEND_MODES.map((m) => m.id).join(", ")}`);
  return hit.id;
}

/** The spacing of a view's grid lines in pixels: the smallest of 100, 200, 500… that leaves at most 12 across the longer side. */
export function gridStep(w: number, h: number): number {
  const longest = Math.max(w, h);
  for (const s of [100, 200, 500, 1000, 2000, 5000, 10000]) if (Math.floor(longest / s) <= 12) return s;
  return 10000;
}

/** The grid lines a view of a `w` × `h` picture draws: at each step, its pixel position along x or y. */
export function gridLines(w: number, h: number): { axis: "x" | "y"; at: number }[] {
  const s = gridStep(w, h);
  const out: { axis: "x" | "y"; at: number }[] = [];
  for (let v = s; v < w; v += s) out.push({ axis: "x", at: v });
  for (let v = s; v < h; v += s) out.push({ axis: "y", at: v });
  return out;
}

// ---- menu command settings -----------------------------------------------------------

/** A setting as the picture tool describes it: its kind, label, range or choices, and value. */
export interface ParamInfo {
  readonly id: string;
  readonly kind: Param["kind"];
  readonly label: string;
  readonly value: unknown;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly options?: readonly { readonly id: string; readonly label: string }[];
}

/** The settings of a command as ParamInfo (a custom one gives its default value as JSON). */
export function describeParams(params: readonly Param[]): ParamInfo[] {
  return params.map((p): ParamInfo => {
    if (p.kind === "slider") return { id: p.id, kind: p.kind, label: p.label, value: p.value, min: p.min, max: p.max, step: p.step ?? 1, unit: p.unit };
    if (p.kind === "choice") return { id: p.id, kind: p.kind, label: p.label, value: p.value, options: p.options.map((o) => ({ id: o.id, label: o.label })) };
    return { id: p.id, kind: p.kind, label: p.label ?? "", value: p.value };
  });
}

/** A plain object (not a list). */
function plain(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** `over` laid over `base`, object by object: what `over` leaves out keeps its base value. */
function deepMerge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const k of Object.keys(over)) {
    const b = base[k];
    out[k] = plain(b) && plain(over[k]) ? deepMerge(b, over[k]) : over[k];
  }
  return out;
}

/**
 * The values a command runs with: each setting's own (or the one `kept` remembers, when it is the
 * same kind), overridden by `given`. A number is clamped to its range and rounded to its step, a
 * choice must be one of its ids, a colour is "#rrggbb"; an unknown id throws with the ids there are.
 */
export function settleValues(params: readonly Param[], given: Values, kept: Values = {}): Values {
  const ids = params.map((p) => p.id);
  for (const k of Object.keys(given)) {
    if (ids.includes(k)) continue;
    // a grouped setting holds its parts inside: say how to reach them
    const grouped = params.filter((p) => p.kind === "custom").map((p) => `${p.id} is grouped, e.g. ${JSON.stringify({ [p.id]: p.value }).slice(0, 400)}`);
    throw new Error(`no setting "${k}": the settings are ${ids.join(", ") || "none"}${grouped.length ? `; ${grouped.join("; ")} (give only the parts to change)` : ""}`);
  }
  const out: Values = {};
  for (const p of params) {
    const base = p.id in kept && typeof kept[p.id] === typeof p.value ? kept[p.id] : p.value;
    const v: unknown = p.id in given ? given[p.id] : base;
    if (p.kind === "slider") {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${p.id} is a number`);
      const step = p.step ?? 1;
      out[p.id] = Math.min(p.max, Math.max(p.min, Math.round(v / step) * step));
    } else if (p.kind === "check") {
      if (typeof v !== "boolean") throw new Error(`${p.id} is true or false`);
      out[p.id] = v;
    } else if (p.kind === "choice") {
      if (typeof v !== "string" || !p.options.some((o) => o.id === v)) throw new Error(`${p.id} is one of ${p.options.map((o) => o.id).join(", ")}`);
      out[p.id] = v;
    } else if (p.kind === "color") {
      if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`${p.id} is a colour as "#rrggbb"`);
      out[p.id] = v;
    } else {
      // a grouped setting (Hue/Saturation's groups): what the call leaves out keeps its value
      out[p.id] = plain(v) && plain(base) ? deepMerge(base, v) : v;
    }
  }
  return out;
}

// ---- cropping ------------------------------------------------------------------------

/** A copy of `r` cut to the pixel rectangle `rect` (clamped to `r`): what Layer via Copy keeps of the picked pixels. */
export function cropRaster(r: Raster, rect: PixelRect): Raster {
  const x0 = Math.max(0, Math.min(r.width, rect.x));
  const y0 = Math.max(0, Math.min(r.height, rect.y));
  const w = Math.max(0, Math.min(r.width - x0, rect.w));
  const h = Math.max(0, Math.min(r.height - y0, rect.h));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const from = ((y0 + y) * r.width + x0) * 4;
    data.set(r.data.subarray(from, from + w * 4), y * w * 4);
  }
  return { width: w, height: h, data };
}
