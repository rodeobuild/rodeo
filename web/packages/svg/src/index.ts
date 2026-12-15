// @rodeo.build/svg: reads and writes SVG, the W3C's Scalable Vector Graphics (.svg, and gzipped .svgz). The reader (parseSvg)
// gives the SVG as a drawing (a DxfDrawing: its fills, outlines, text and pictures as the DXF reader would), and the writer
// (exportSvg, exportSvgParts) writes a drawing's layers as SVG text, in world millimetres.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { encodeParts, gunzip } from "@rodeo.build/codecs";
import { NO_WASM, type FormatLib, type ReadOptions, type WriteOptions, flatWasmModel } from "@rodeo.build/format";
import type { DxfDrawing } from "@rodeo.build/dxf/read";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { svgSpec } from "./info.ts";
import { parseSvg as parseSvgTs, parseSvgReport as parseSvgReportTs, type SvgReport } from "./read.ts";
import { wasm } from "./wasm.ts";
import { designShown, exportSvgParts } from "./write.ts";

export { svgSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { exportSvg, exportSvgParts, gradientPaint, type Paints } from "./write.ts";

/** Options of the SVG writer: the layers to write (by id), else the design layers shown. */
export interface SvgWriteOptions extends WriteOptions {
  readonly layerIds?: readonly string[];
}

/** The pictures as the module takes them: each [name, bytes] pair. */
const pairsOf = (images: ReadonlyMap<string, Uint8Array>): [string, Uint8Array][] => [...images.entries()];

/** The drawing with the hidden-layer Set the module leaves to this side (its own field is an empty array there). */
function withHidden(drawing: DxfDrawing): DxfDrawing {
  return { ...drawing, hiddenLayers: new Set<string>() };
}

/**
 * Reads an SVG document (the text of a .svg file) into a drawing in the same form a DXF or DGN reads to, by svg.wasm
 * when it is loaded and by read.ts otherwise. Throws an Error when the text is not an SVG.
 */
export function parseSvg(text: string, images: ReadonlyMap<string, Uint8Array> = new Map()): DxfDrawing {
  const drawing = wasm.call(0, [text, pairsOf(images)]);
  return drawing === NO_WASM ? parseSvgTs(text, images) : flatWasmModel(withHidden(drawing as DxfDrawing));
}

/** parseSvg with its notes (what was approximated or not drawn, by a short description). */
export function parseSvgReport(text: string, images: ReadonlyMap<string, Uint8Array> = new Map()): SvgReport {
  const r = wasm.call(1, [text, pairsOf(images)]);
  if (r === NO_WASM) return parseSvgReportTs(text, images);
  const { drawing, notes } = r as { drawing: DxfDrawing; notes: Record<string, number> };
  return { drawing: withHidden(drawing), notes };
}

/**
 * An SVG file's bytes read as parseSvg reads its text: a gzip (.svgz) file is unpacked first (by rodeo-codecs in the
 * module, by gunzip here), and the files given beside it are looked up by their upper-case base names.
 */
export function parseSvgFile(bytes: Uint8Array, images: ReadonlyMap<string, Uint8Array> = new Map()): DxfDrawing {
  const drawing = wasm.call(0, [bytes, pairsOf(images)]);
  if (drawing !== NO_WASM) return withHidden(drawing as DxfDrawing);
  return parseSvgTs(new TextDecoder().decode(bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzip(bytes) : bytes), images);
}

/**
 * The SVG format with its reader (the file's shapes, text and pictures as a drawing: a .svgz is gunzipped first; the
 * files given with it, such as an SVG's pictures beside it, are looked up by their base names) and its writer (SVG text
 * of a drawing's layers, as bytes).
 */
export const svg: FormatLib<DxfDrawing, VwxDocument> = {
  ...svgSpec,
  read: (bytes: Uint8Array, options?: ReadOptions) => {
    // the reader looks a picture up by its upper-case file name; ReadOptions.files is keyed by baseKey (lower case)
    const images = new Map([...(options?.files ?? [])].map(([name, data]) => [name.toUpperCase(), data] as const));
    return parseSvgFile(bytes, images);
  },
  write: (doc: VwxDocument, options?: SvgWriteOptions) => encodeParts(exportSvgParts(doc, [...(options?.layerIds ?? designShown(doc))])),
};
