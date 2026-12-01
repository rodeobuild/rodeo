// The Vertical Type Tool's pure parts (verticalType.ts): the typed text split into columns, where
// each column's text object goes, and the "Photoshop Vertical Type" record that keeps the typed text,
// its place and its settings on the group, so a click with the tool opens it again. Pure, so
// verticalTypeMath.check.ts covers it.

import type { RecordFieldSpec, RecordValue } from "../../core/index.ts";
import { lineStep, type VAlign } from "../raster/typeMaskLayout.ts";

/** The longest name a vertical type's group takes, in characters (Photoshop names a type layer by its text). */
export const NAME_MAX = 30;

/** The name a vertical type's group takes: its non-empty lines joined with a space, cut to NAME_MAX characters. */
export function nameOf(text: string): string {
  const joined = text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .join(" ");
  return Array.from(joined).slice(0, NAME_MAX).join("").trim();
}

/** The record format's name and its fields, as the drawing keeps them. */
export const RECORD_FORMAT = "Photoshop Vertical Type";
export const RECORD_FIELDS: readonly RecordFieldSpec[] = [
  { name: "Text", kind: "text", value: "" },
  { name: "X", kind: "number", value: 0 },
  { name: "Y", kind: "number", value: 0 },
  { name: "Size", kind: "number", value: 12 },
  { name: "Font", kind: "text", value: "Arial" },
  { name: "Align", kind: "text", value: "top" },
  { name: "Color", kind: "text", value: "#000000" },
];

/** What a vertical type is: its typed text, where its first column's centre and top sit (drawing units), and its settings. */
export interface VerticalTypeSpec {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  /** points */
  readonly size: number;
  readonly font: string;
  readonly align: VAlign;
  /** "#rrggbb" */
  readonly colour: string;
}

/** The typed text as columns, right to left in the order they were typed: each column is its characters (an empty line is an empty column). */
export function columnsOf(text: string): string[][] {
  return text.split(/\r\n|\r|\n/).map((line) => Array.from(line));
}

/** Column k's centre line, from the first column's (k line steps to the left). */
export function columnX(spec: Pick<VerticalTypeSpec, "x">, k: number, size: number): number {
  return spec.x + (0 - k * lineStep(size));
}

/** A point size as drawing units on a layer at `scale` (1:48 is 48): a point is 1/72 inch, and the layer's paper is in mm. */
export function worldOfPoints(pt: number, scale: number): number {
  return ((pt * 25.4) / 72) * (scale > 0 ? scale : 1);
}

/** The text object's vertical alignment code (Rodeo's: 1 top, 3 centre, 5 bottom). */
export function vAlignCode(align: VAlign): number {
  return align === "top" ? 1 : align === "centre" ? 3 : 5;
}

/** A column's text object text: one character a line. */
export function textOfColumn(chars: readonly string[]): string {
  return chars.join("\n");
}

/** The record's field values for a spec. */
export function fieldsOf(spec: VerticalTypeSpec): Record<string, RecordValue> {
  return { Text: spec.text, X: spec.x, Y: spec.y, Size: spec.size, Font: spec.font, Align: spec.align, Color: spec.colour };
}

/** A spec read back from a record's fields, or null when the record is not one of ours. */
export function specOf(fields: readonly { readonly name: string; readonly value: RecordValue }[]): VerticalTypeSpec | null {
  const get = (name: string): RecordValue | undefined => fields.find((f) => f.name === name)?.value;
  const text = get("Text");
  const x = get("X");
  const y = get("Y");
  const size = get("Size");
  if (typeof text !== "string" || typeof x !== "number" || typeof y !== "number" || typeof size !== "number") return null;
  const align = get("Align");
  const font = get("Font");
  const colour = get("Color");
  return {
    text,
    x,
    y,
    size,
    font: typeof font === "string" && font !== "" ? font : "Arial",
    align: align === "centre" || align === "bottom" ? align : "top",
    colour: typeof colour === "string" && /^#[0-9a-f]{6}$/i.test(colour) ? colour : "#000000",
  };
}
