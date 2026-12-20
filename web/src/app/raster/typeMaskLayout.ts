// Where typed characters sit for the Horizontal and Vertical Type Mask tools (typeMask.ts), as plain
// numbers: each line's or column's position and its alignment, the font's CSS string, and the mask
// the letters make from their drawn alpha. The caller gives sizes in whatever units it draws in
// (picture pixels for the mask, screen pixels for the tint while typing) and gets offsets back in
// the same units. Y runs down, as a picture's pixel rows do. Pure, so typeMaskLayout.check.ts covers it.

import { TEXT_LINE_HEIGHT } from "@rodeo.build/vwx";
import { newMask, type Mask } from "@rodeo.build/raster/types";

/** The fonts the type tools offer (Photoshop's own list is larger; these are the ones every machine has). */
export const TYPE_FAMILIES: readonly string[] = ["Arial", "Helvetica", "Times New Roman", "Georgia", "Courier New", "Verdana"];

/** Photoshop's four faces. */
export type TypeFace = "regular" | "bold" | "italic" | "boldItalic";
export const TYPE_FACES: readonly { readonly id: TypeFace; readonly label: string }[] = [
  { id: "regular", label: "Regular" },
  { id: "bold", label: "Bold" },
  { id: "italic", label: "Italic" },
  { id: "boldItalic", label: "Bold Italic" },
];

/** Horizontal alignment: left, centre or right of the anchor. */
export type HAlign = "left" | "centre" | "right";
/** Vertical alignment: the column's top, centre or bottom at the anchor. */
export type VAlign = "top" | "centre" | "bottom";

/** Anti-alias choices, Photoshop's names; None gives hard edges, the others keep the soft ones. */
export type AntiAlias = "none" | "sharp" | "crisp" | "strong" | "smooth";
export const ANTI_ALIAS: readonly { readonly id: AntiAlias; readonly label: string }[] = [
  { id: "none", label: "None" },
  { id: "sharp", label: "Sharp" },
  { id: "crisp", label: "Crisp" },
  { id: "strong", label: "Strong" },
  { id: "smooth", label: "Smooth" },
];

/** The distance from one line (or one column) to the next: Rodeo's line height, 1.14 × size. */
export function lineStep(size: number): number {
  return TEXT_LINE_HEIGHT * size;
}

/** A point size turned into pixels: pt × pixels per inch / 72 (a point is 1/72 inch). */
export function pixelsOfPoints(pt: number, ppi: number): number {
  return (pt * ppi) / 72;
}

/** The CSS font string for a face, a size in pixels and a family. */
export function fontCss(family: string, face: TypeFace, px: number): string {
  const italic = face === "italic" || face === "boldItalic" ? "italic " : "";
  const bold = face === "bold" || face === "boldItalic" ? "bold " : "";
  return `${italic}${bold}${px}px "${family}", Arial, sans-serif`;
}

/** Where a horizontal line of `width` starts, from the anchor: its left edge. */
export function lineLeft(width: number, align: HAlign): number {
  return align === "left" ? 0 : align === "centre" ? 0 - width / 2 : 0 - width;
}

/** One horizontal line: its left edge and its baseline, from the anchor (the first baseline's start). */
export interface LinePos {
  readonly x: number;
  readonly baseline: number;
}

/** Horizontal lines, each `widths[i]` wide: line i sits one line step below line i - 1. */
export function horizontalLines(widths: readonly number[], size: number, align: HAlign): LinePos[] {
  const step = lineStep(size);
  return widths.map((w, i) => ({ x: lineLeft(w, align), baseline: i * step }));
}

/** Where a column of `length` (its characters' total height) starts, from the anchor: its top edge. */
export function columnTop(length: number, align: VAlign): number {
  return align === "top" ? 0 : align === "centre" ? 0 - length / 2 : 0 - length;
}

/** One vertical column: its centre line (left of the anchor for later columns) and its top edge (down from the anchor). */
export interface ColumnPos {
  readonly x: number;
  readonly top: number;
}

/**
 * Vertical columns, `counts[k]` characters each: column k's centre sits k line steps to the left
 * of the anchor, and every column is aligned on the anchor's height as `align` says.
 */
export function verticalColumns(counts: readonly number[], size: number, align: VAlign): ColumnPos[] {
  const step = lineStep(size);
  return counts.map((n, k) => ({ x: 0 - k * step, top: columnTop(n * step, align) }));
}

/** The centre of character j in a column whose top edge is `top`, down from the anchor. */
export function charCentre(top: number, j: number, size: number): number {
  return top + (j + 0.5) * lineStep(size);
}

/**
 * The mask the letters make: each pixel's alpha, kept soft when anti-alias is on, or made hard (in
 * or out at half alpha) when it is None. `rgba` is the canvas's data, four bytes a pixel.
 */
export function alphaMask(rgba: Uint8ClampedArray, width: number, height: number, antiAlias: AntiAlias): Mask {
  const out = newMask(width, height);
  const hard = antiAlias === "none";
  for (let p = 0; p < width * height; p++) {
    const a = rgba[p * 4 + 3];
    out.data[p] = hard ? (a >= 128 ? 255 : 0) : a;
  }
  return out;
}
