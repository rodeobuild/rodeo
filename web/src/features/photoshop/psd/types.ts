// A Photoshop document as Rodeo reads and writes it (read.ts, write.ts): its canvas and its layers
// as a tree, each layer's pixels as straight RGBA over its own bounds. No DOM here.

import type { BlendMode } from "../../../app/raster/blend.ts";
import type { PsdEffect } from "./effects.ts";
import type { PsdVectorMask } from "./vector.ts";
import type { PsdPaint, PsdStroke } from "./paint.ts";
import type { PsdGuide, PsdSlice } from "./resources.ts";

/** What a layer is. Text, shape, smart object and adjustment layers keep their pixels as Photoshop last drew them. */
export type PsdLayerKind = "pixel" | "group" | "text" | "shape" | "smart" | "adjustment" | "fill";

export interface PsdLayer {
  readonly name: string;
  readonly kind: PsdLayerKind;
  /** its pixels' box on the canvas: left, top (pixels from the canvas's top-left), width and height; 0 × 0 for an empty layer or a group */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** width × height × 4 bytes, straight (not premultiplied) RGBA, top row first, its layer mask already applied to its alpha */
  readonly rgba: Uint8ClampedArray;
  /** 0–255 */
  readonly opacity: number;
  /** 0–255: Photoshop's Fill (the pixels' own opacity, layer styles apart) */
  readonly fill: number;
  readonly blend: BlendMode;
  /** a group's Pass Through (its layers blend with what is below the group) */
  readonly passThrough?: boolean;
  readonly hidden: boolean;
  /** clipped to the layer below it (a clipping mask) */
  readonly clipped: boolean;
  /** transparency locked (Photoshop's lock), as stored */
  readonly locked: boolean;
  /** a group's layers, top first; empty for the rest */
  readonly children: readonly PsdLayer[];
  /** a group shown closed in the Layers panel */
  readonly closed?: boolean;
  /** a text layer's words, when its text could be read */
  readonly text?: string;
  /** a text layer's font: its PostScript name and size in points, when the engine data has them */
  readonly font?: PsdFont;
  /** a text layer's transform (xx, xy, yx, yy, tx, ty), as the file gives it */
  readonly transform?: readonly number[];
  /** a text layer's bounds as the file gives them (left, top, right, bottom); all zero for point text */
  readonly textBounds?: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  /** the channel ids the layer's record lists, in order: -1 alpha, -2 user mask, -3 real mask, 0 to 3 colour */
  readonly channels?: readonly number[];
  /** the layer's mask (the user mask, or the real one when there is no user mask), with its box in pixels */
  readonly mask?: PsdMask;
  /** the layer's effects (drop shadow, stroke and so on) and whether each is on */
  readonly effects?: readonly PsdEffect[];
  /** the layer's vector mask: its subpaths in canvas pixels */
  readonly vectorMask?: PsdVectorMask;
  /** a fill layer's pixel mask (its user or real mask, switched on), as 0 to 255 alpha over the whole canvas */
  readonly fillMask?: Uint8ClampedArray;
  /** a shape's or fill layer's fill: a solid colour, a gradient or a pattern (not read); none when the layer has none */
  readonly paint?: PsdPaint;
  /** a shape's stroke (vstk), when it has one */
  readonly stroke?: PsdStroke;
  /** an adjustment layer's settings, for the kinds that are read */
  readonly adjustment?: PsdAdjustment;
}

/** A text layer's font. */
export interface PsdFont {
  readonly name?: string;
  readonly size?: number;
}

/** A layer mask: its box in canvas pixels, its default value (0 to 255) and whether it is off. */
export interface PsdMask {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  readonly def: number;
  readonly disabled: boolean;
  /** the real (vector-or-raster) mask, not the user mask */
  readonly real: boolean;
}

/** An adjustment layer's settings: its kind (the key Photoshop writes) and, for the read kinds, its values. */
export type PsdAdjustment =
  | { readonly key: string; readonly kind: "brightness-contrast"; readonly brightness: number; readonly contrast: number; readonly mean: number; readonly labOnly: boolean }
  | { readonly key: string; readonly kind: "color-balance"; readonly shadows: readonly number[]; readonly midtones: readonly number[]; readonly highlights: readonly number[]; readonly luminosity: boolean }
  | { readonly key: string; readonly kind: "other" };

export interface PsdDoc {
  readonly width: number;
  readonly height: number;
  /** pixels per inch, from the file's resolution info (72 when it says none) */
  readonly ppi: number;
  /** the colour mode it was stored in (its pixels here are always RGBA) */
  readonly mode: "bitmap" | "grayscale" | "indexed" | "rgb" | "cmyk" | "multichannel" | "duotone" | "lab";
  /** bits per channel as stored: 1, 8, 16 or 32 */
  readonly depth: number;
  /** the layers, top first; empty for a flat file (then `composite` is its picture) */
  readonly layers: readonly PsdLayer[];
  /** the merged picture, width × height × 4 straight RGBA; null when the file left it out */
  readonly composite: Uint8ClampedArray | null;
  /** PSB, the large-document format */
  readonly big: boolean;
  /** the guides (image resource 1032), in canvas pixels; empty when the file has none */
  readonly guides?: readonly PsdGuide[];
  /** the slices (image resource 1050, version 6), with their boxes; empty when the file has none */
  readonly slices?: readonly PsdSlice[];
}
