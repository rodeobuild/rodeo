// @rodeo.build/svg: reads and writes SVG, the W3C's Scalable Vector Graphics (.svg, and gzipped .svgz). The reader (parseSvg)
// gives the SVG as a drawing (a DxfDrawing: its fills, outlines, text and pictures as the DXF reader would), and the writer
// (exportSvg, exportSvgParts) writes a drawing's layers as SVG text, in world millimetres.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { encodeParts, gunzip } from "@rodeo.build/codecs";
import type { FormatLib, ReadOptions, WriteOptions } from "@rodeo.build/format";
import type { DxfDrawing } from "@rodeo.build/dxf/read";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { svgSpec } from "./info.ts";
import { parseSvg } from "./read.ts";
import { designShown, exportSvgParts } from "./write.ts";

export { svgSpec } from "./info.ts";
export { parseSvg, parseSvgReport, type SvgReport } from "./read.ts";
export { exportSvg, exportSvgParts, gradientPaint, type Paints } from "./write.ts";

/** Options of the SVG writer: the layers to write (by id), else the design layers shown. */
export interface SvgWriteOptions extends WriteOptions {
  readonly layerIds?: readonly string[];
}

/**
 * The SVG format with its reader (the file's shapes, text and pictures as a drawing: a .svgz is gunzipped first; the
 * files given with it, such as an SVG's pictures beside it, are looked up by their base names) and its writer (SVG text
 * of a drawing's layers, as bytes).
 */
export const svg: FormatLib<DxfDrawing, VwxDocument> = {
  ...svgSpec,
  read: (bytes: Uint8Array, options?: ReadOptions) => {
    const text = new TextDecoder().decode(bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzip(bytes) : bytes);
    // the reader looks a picture up by its upper-case file name; ReadOptions.files is keyed by baseKey (lower case)
    const images = new Map([...(options?.files ?? [])].map(([name, data]) => [name.toUpperCase(), data] as const));
    return parseSvg(text, images);
  },
  write: (doc: VwxDocument, options?: SvgWriteOptions) => encodeParts(exportSvgParts(doc, [...(options?.layerIds ?? designShown(doc))])),
};
