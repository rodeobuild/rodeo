// Photoshop's blending modes: how a layer (or a brush's paint) lays over the pixels below it. Each
// mode's maths follows the W3C Compositing and Blending formulas, which match Photoshop's for the
// modes both have; the rest (Linear Burn, Vivid Light, Hard Mix …) are Photoshop's as its help
// describes them. `key` is the four-letter code a PSD file stores (psd/), `canvas` the canvas 2D
// composite operation that draws it on screen where the canvas has one. Pure: no DOM.

import { NO_WASM } from "@rodeo.build/format";
import type { Raster } from "./types.ts";
import { wasm } from "./wasm.ts";
import { u8 } from "./adjust/color.ts";

export type BlendMode =
  | "normal"
  | "dissolve"
  | "darken"
  | "multiply"
  | "color-burn"
  | "linear-burn"
  | "darker-color"
  | "lighten"
  | "screen"
  | "color-dodge"
  | "linear-dodge"
  | "lighter-color"
  | "overlay"
  | "soft-light"
  | "hard-light"
  | "vivid-light"
  | "linear-light"
  | "pin-light"
  | "hard-mix"
  | "difference"
  | "exclusion"
  | "subtract"
  | "divide"
  | "hue"
  | "saturation"
  | "color"
  | "luminosity";

/** The canvas 2D globalCompositeOperation values a blend mode maps to (the DOM's own type, named here so no DOM is needed). */
export type CanvasComposite =
  | "source-over" | "darken" | "lighten" | "multiply" | "color-burn" | "color-dodge" | "screen" | "overlay"
  | "soft-light" | "hard-light" | "difference" | "exclusion" | "hue" | "saturation" | "color" | "luminosity" | "lighter";

export interface BlendInfo {
  readonly id: BlendMode;
  /** Photoshop's name for it, as its Layers panel lists it */
  readonly label: string;
  /** the PSD file's key for it */
  readonly key: string;
  /** the canvas 2D globalCompositeOperation that draws it, where there is one */
  readonly canvas?: CanvasComposite;
  /** the group it is listed in (Photoshop's menu separates them) */
  readonly group: number;
}

/** Every mode, in the order Photoshop's Layers panel lists them, separators between groups. */
export const BLEND_MODES: readonly BlendInfo[] = [
  { id: "normal", label: "Normal", key: "norm", canvas: "source-over", group: 0 },
  { id: "dissolve", label: "Dissolve", key: "diss", group: 0 },
  { id: "darken", label: "Darken", key: "dark", canvas: "darken", group: 1 },
  { id: "multiply", label: "Multiply", key: "mul ", canvas: "multiply", group: 1 },
  { id: "color-burn", label: "Color Burn", key: "idiv", canvas: "color-burn", group: 1 },
  { id: "linear-burn", label: "Linear Burn", key: "lbrn", group: 1 },
  { id: "darker-color", label: "Darker Color", key: "dkCl", group: 1 },
  { id: "lighten", label: "Lighten", key: "lite", canvas: "lighten", group: 2 },
  { id: "screen", label: "Screen", key: "scrn", canvas: "screen", group: 2 },
  { id: "color-dodge", label: "Color Dodge", key: "div ", canvas: "color-dodge", group: 2 },
  { id: "linear-dodge", label: "Linear Dodge (Add)", key: "lddg", canvas: "lighter", group: 2 },
  { id: "lighter-color", label: "Lighter Color", key: "lgCl", group: 2 },
  { id: "overlay", label: "Overlay", key: "over", canvas: "overlay", group: 3 },
  { id: "soft-light", label: "Soft Light", key: "sLit", canvas: "soft-light", group: 3 },
  { id: "hard-light", label: "Hard Light", key: "hLit", canvas: "hard-light", group: 3 },
  { id: "vivid-light", label: "Vivid Light", key: "vLit", group: 3 },
  { id: "linear-light", label: "Linear Light", key: "lLit", group: 3 },
  { id: "pin-light", label: "Pin Light", key: "pLit", group: 3 },
  { id: "hard-mix", label: "Hard Mix", key: "hMix", group: 3 },
  { id: "difference", label: "Difference", key: "diff", canvas: "difference", group: 4 },
  { id: "exclusion", label: "Exclusion", key: "smud", canvas: "exclusion", group: 4 },
  { id: "subtract", label: "Subtract", key: "fsub", group: 4 },
  { id: "divide", label: "Divide", key: "fdiv", group: 4 },
  { id: "hue", label: "Hue", key: "hue ", canvas: "hue", group: 5 },
  { id: "saturation", label: "Saturation", key: "sat ", canvas: "saturation", group: 5 },
  { id: "color", label: "Color", key: "colr", canvas: "color", group: 5 },
  { id: "luminosity", label: "Luminosity", key: "lum ", canvas: "luminosity", group: 5 },
];

const BY_ID = new Map(BLEND_MODES.map((m) => [m.id, m]));
const BY_KEY = new Map(BLEND_MODES.map((m) => [m.key, m]));

/** A mode's details; Normal's for an unknown id. */
export function blendInfo(id: string): BlendInfo {
  return BY_ID.get(id as BlendMode) ?? BLEND_MODES[0];
}

/** The mode a PSD key names ("mul " is Multiply); Normal for an unknown key (and for "pass", a group's Pass Through). */
export function blendOfKey(key: string): BlendMode {
  return BY_KEY.get(key)?.id ?? "normal";
}

/** One channel of a separable mode, base `b` and blend `s` each 0–1. */
function channel(mode: BlendMode, b: number, s: number): number {
  switch (mode) {
    case "darken":
      return Math.min(b, s);
    case "multiply":
      return b * s;
    case "color-burn":
      return b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    case "linear-burn":
      return Math.max(0, b + s - 1);
    case "lighten":
      return Math.max(b, s);
    case "screen":
      return b + s - b * s;
    case "color-dodge":
      return b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s));
    case "linear-dodge":
      return Math.min(1, b + s);
    case "overlay":
      return channel("hard-light", s, b);
    case "soft-light": {
      if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      return b + (2 * s - 1) * (d - b);
    }
    case "hard-light":
      return s <= 0.5 ? b * 2 * s : channel("screen", b, 2 * s - 1);
    case "vivid-light":
      return s <= 0.5 ? channel("color-burn", b, 2 * s) : channel("color-dodge", b, 2 * s - 1);
    case "linear-light":
      return Math.min(1, Math.max(0, b + 2 * s - 1));
    case "pin-light":
      return s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1);
    case "hard-mix":
      return b + s >= 1 ? 1 : 0;
    case "difference":
      return Math.abs(b - s);
    case "exclusion":
      return b + s - 2 * b * s;
    case "subtract":
      return Math.max(0, b - s);
    case "divide":
      return s <= 0 ? (b > 0 ? 1 : 0) : Math.min(1, b / s);
    default:
      return s;
  }
}

// the non-separable modes (W3C's Lum, Sat, ClipColor, SetLum, SetSat)
const lum = (c: readonly number[]): number => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
function clipColor(c: number[]): number[] {
  const l = lum(c);
  const n = Math.min(c[0], c[1], c[2]);
  const x = Math.max(c[0], c[1], c[2]);
  if (n < 0) c = c.map((v) => l + ((v - l) * l) / (l - n || 1));
  if (x > 1) c = c.map((v) => l + ((v - l) * (1 - l)) / (x - l || 1));
  return c;
}
const setLum = (c: readonly number[], l: number): number[] => {
  const d = l - lum(c);
  return clipColor([c[0] + d, c[1] + d, c[2] + d]);
};
const sat = (c: readonly number[]): number => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
function setSat(c: readonly number[], s: number): number[] {
  const out = [0, 0, 0];
  const idx = [0, 1, 2].sort((a, b) => c[a] - c[b]);
  const [mn, md, mx] = idx;
  if (c[mx] > c[mn]) {
    out[md] = ((c[md] - c[mn]) * s) / (c[mx] - c[mn]);
    out[mx] = s;
  }
  out[mn] = 0;
  return out;
}

/** The blended colour of a mode, base `b` and blend `s` each [r, g, b] 0–1. */
export function blendColor(mode: BlendMode, b: readonly number[], s: readonly number[]): number[] {
  switch (mode) {
    case "hue":
      return setLum(setSat(s, sat(b)), lum(b));
    case "saturation":
      return setLum(setSat(b, sat(s)), lum(b));
    case "color":
      return setLum(s, lum(b));
    case "luminosity":
      return setLum(b, lum(s));
    case "darker-color":
      return lum(s) < lum(b) ? [...s] : [...b];
    case "lighter-color":
      return lum(s) > lum(b) ? [...s] : [...b];
    case "normal":
    case "dissolve":
      return [...s];
    default:
      return [channel(mode, b[0], s[0]), channel(mode, b[1], s[1]), channel(mode, b[2], s[2])];
  }
}

/**
 * Lays colour (r, g, b 0–255) with coverage `a` (0–1: its alpha times opacity) over the pixel at
 * byte `i` of `dst` in `mode`, in place. Dissolve keeps or drops the colour at random by its coverage.
 */
export function blendPixel(dst: Uint8ClampedArray, i: number, r: number, g: number, b: number, a: number, mode: BlendMode = "normal"): void {
  if (a <= 0) return;
  if (mode === "dissolve") {
    if (Math.random() >= a) return;
    a = 1;
    mode = "normal";
  }
  const ab = dst[i + 3] / 255;
  const s = [r / 255, g / 255, b / 255];
  let mixed = s;
  if (mode !== "normal" && ab > 0) {
    const bc = [dst[i] / 255, dst[i + 1] / 255, dst[i + 2] / 255];
    const blended = blendColor(mode, bc, s);
    // where the base is clear the colour lays as it is (W3C: Cs' = (1 − αb)·Cs + αb·B(Cb, Cs))
    mixed = [0, 1, 2].map((k) => (1 - ab) * s[k] + ab * blended[k]);
  }
  const ao = a + ab * (1 - a);
  if (ao <= 0) return;
  for (let k = 0; k < 3; k++) dst[i + k] = Math.round(((a * mixed[k] + ab * (dst[i + k] / 255) * (1 - a)) / ao) * 255);
  dst[i + 3] = Math.round(ao * 255);
}

/**
 * Lays `src` over `dst` in `mode` at `opacity` (0–1), `src`'s top-left pixel at (dx, dy) in `dst`;
 * the parts of `src` off `dst` are left out. Merge Down, Flatten Image and a PSD's merged picture use it.
 * `mask`, when given, has one byte per pixel of `src` and scales each pixel's coverage (255 keeps it).
 * One call to the module (rust/src/blend.rs, op 601) unless the mode is dissolve, which draws at random, or the
 * input isn't whole; compositeRasterTs is the TypeScript body.
 */
export function compositeRaster(dst: Raster, src: Raster, mode: BlendMode = "normal", opacity = 1, dx = 0, dy = 0, mask?: Uint8ClampedArray): void {
  if (compositeRouted(dst, src, mode, opacity, dx, dy, mask)) return;
  compositeRasterTs(dst, src, mode, opacity, dx, dy, mask);
}

/** The mode indices the module knows (BLEND_MODES' order); dissolve is not among them. */
const MODE_INDEX: ReadonlyMap<BlendMode, number> = new Map(BLEND_MODES.map((m, i) => [m.id, i]));

/** A mode's index in BLEND_MODES for the module, or null for dissolve (which the TypeScript runs). */
function modeIndex(mode: BlendMode): number | null {
  if (mode === "dissolve") return null;
  return MODE_INDEX.get(mode) ?? null;
}

/** compositeRaster in one call to the module: false when the TypeScript must run. */
function compositeRouted(dst: Raster, src: Raster, mode: BlendMode, opacity: number, dx: number, dy: number, mask: Uint8ClampedArray | undefined): boolean {
  const index = modeIndex(mode);
  if (index === null || !Number.isFinite(opacity) || !Number.isInteger(dx) || !Number.isInteger(dy)) return false;
  if (dst.data.length !== dst.width * dst.height * 4 || src.data.length !== src.width * src.height * 4) return false;
  if (mask && mask.length !== src.width * src.height) return false;
  const out = wasm.call(601, [u8(dst.data), dst.width, dst.height, u8(src.data), src.width, src.height, index, opacity, dx, dy, mask ? u8(mask) : null]);
  if (out === NO_WASM) return false;
  dst.data.set(out as Uint8Array);
  return true;
}

/** One picture laid over a stack's base: what compositeRaster takes, for compositeStack. */
export interface StackLayer {
  readonly src: Raster;
  readonly mode: BlendMode;
  readonly opacity: number;
  readonly dx: number;
  readonly dy: number;
}

/**
 * Each of `layers` laid over `dst` in turn (compositeRaster, bottom first). When every layer can be routed, the whole
 * stack goes to the module in one call (rust/src/image_math.rs, op 602), with all the layers' bytes in one array;
 * otherwise each layer is composited on its own, as compositeStackTs does.
 */
export function compositeStack(dst: Raster, layers: readonly StackLayer[]): void {
  if (stackRouted(dst, layers)) return;
  compositeStackTs(dst, layers);
}

/** compositeStack's TypeScript body: compositeRaster for each layer in turn. */
export function compositeStackTs(dst: Raster, layers: readonly StackLayer[]): void {
  for (const l of layers) compositeRasterTs(dst, l.src, l.mode, l.opacity, l.dx, l.dy);
}

function stackRouted(dst: Raster, layers: readonly StackLayer[]): boolean {
  if (dst.data.length !== dst.width * dst.height * 4) return false;
  let total = 0;
  const meta = new Float64Array(layers.length * 6);
  for (let k = 0; k < layers.length; k++) {
    const l = layers[k];
    const index = modeIndex(l.mode);
    if (index === null || !Number.isFinite(l.opacity) || !Number.isInteger(l.dx) || !Number.isInteger(l.dy)) return false;
    if (l.src.data.length !== l.src.width * l.src.height * 4) return false;
    total += l.src.data.length;
    meta.set([l.src.width, l.src.height, index, l.opacity, l.dx, l.dy], k * 6);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const l of layers) {
    bytes.set(u8(l.src.data), at);
    at += l.src.data.length;
  }
  const out = wasm.call(602, [u8(dst.data), dst.width, dst.height, bytes, meta]);
  if (out === NO_WASM) return false;
  dst.data.set(out as Uint8Array);
  return true;
}

/** compositeRaster's loop in TypeScript: blendPixel for each pixel of `src` that lands on `dst`. */
export function compositeRasterTs(dst: Raster, src: Raster, mode: BlendMode = "normal", opacity = 1, dx = 0, dy = 0, mask?: Uint8ClampedArray): void {
  const x0 = Math.max(0, dx);
  const y0 = Math.max(0, dy);
  const x1 = Math.min(dst.width, dx + src.width);
  const y1 = Math.min(dst.height, dy + src.height);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y - dy) * src.width + (x - dx);
      const si = p * 4;
      let a = (src.data[si + 3] / 255) * opacity;
      if (mask) a = a * (mask[p] / 255);
      if (a > 0) blendPixel(dst.data, (y * dst.width + x) * 4, src.data[si], src.data[si + 1], src.data[si + 2], a, mode);
    }
  }
}
