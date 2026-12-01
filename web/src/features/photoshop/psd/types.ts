// A Photoshop document as Rodeo reads and writes it (read.ts, write.ts): its canvas and its layers
// as a tree, each layer's pixels as straight RGBA over its own bounds. No DOM here.

import type { BlendMode } from "../../../app/raster/blend.ts";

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
}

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
}
