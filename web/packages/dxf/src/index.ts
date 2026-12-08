// Public entry point of the DXF package. `dxf` is its FormatLib: it reads an AutoCAD DXF, ASCII or binary, into the DxfDrawing
// the editor places (in the file's own units, with its layers, blocks, xrefs and pictures), and writes a drawing (a VwxDocument)
// as ASCII DXF in the version asked for, Release 12 by default. The readers and writers below are its functions by their own names.

import type { FormatLib } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { dxfSpec } from "./info.ts";
import { dxfCodePage, dxfTextDecoder, type DxfDrawing, isBinaryDxf, parseDxf } from "./read.ts";
import { type DxfVersion, exportDxf } from "./write.ts";

export { dxfSpec, acadVersions } from "./info.ts";
export { parseDxf, dxfSource, isBinaryDxf, dxfCodePage, dxfTextDecoder, type DxfDrawing } from "./read.ts";
export { exportDxf, exportDxfParts, DXF_DEFAULT, DXF_VERSIONS, type DxfVersion } from "./write.ts";

/**
 * The text of a DXF that is not binary: UTF-8 when its bytes are valid UTF-8, else the code page its header names
 * ($DWGCODEPAGE, Windows-1252 when it names none).
 */
function dxfText(bytes: Uint8Array): string {
  let utf8 = true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    utf8 = false;
  }
  const encoding = utf8 ? "utf-8" : (dxfCodePage(bytes) ?? "windows-1252");
  return dxfTextDecoder(encoding).decode(bytes);
}

/** AutoCAD DXF: read into a DxfDrawing, and a drawing written as DXF text in `options.version`. */
export const dxf: FormatLib<DxfDrawing, VwxDocument> = {
  ...dxfSpec,
  /** the pictures the drawing names come from `options.files`, keyed by their lower-case base names; the reader looks them up in upper case */
  read: (bytes, options) => {
    const images = new Map([...(options?.files ?? [])].map(([name, data]) => [name.toUpperCase(), data] as const));
    return parseDxf(isBinaryDxf(bytes) ? bytes : dxfText(bytes), new Map(), images);
  },
  write: (doc, options) => new TextEncoder().encode(exportDxf(doc, { version: options?.version as DxfVersion | undefined })),
};
