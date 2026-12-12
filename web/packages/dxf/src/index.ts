// Public entry point of the DXF package. `dxf` is its FormatLib: it reads an AutoCAD DXF, ASCII or binary, into the DxfDrawing
// the editor places (in the file's own units, with its layers, blocks, xrefs and pictures), and writes a drawing (a VwxDocument)
// as ASCII DXF in the version asked for, Release 12 by default. The readers and writers below are its functions by their own names.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { dxfSpec } from "./info.ts";
import { dxfHeaderVariables as dxfHeaderVariablesTs, dxfMlineStyles as dxfMlineStylesTs, type DxfDrawing, type DxfHeaderValue, type MlineStyle, parseDxf as parseDxfTs, type XrefSource } from "./read.ts";
import { wasm } from "./wasm.ts";
import { type DxfVersion, exportDxf } from "./write.ts";

export { dxfSpec, acadVersions } from "./info.ts";
export { dxfSource, isBinaryDxf, dxfCodePage, dxfTextDecoder, type DxfDrawing, type DxfHeaderValue } from "./read.ts";
export { exportDxf, exportDxfParts, DXF_DEFAULT, DXF_VERSIONS, type DxfVersion } from "./write.ts";
export { wasm } from "./wasm.ts";

/**
 * The HEADER variables of a DXF file (read in dxf.wasm once `wasm` has the module, else in read.ts): the same Map either
 * way. Text or bytes are routed; pieces of text (an Iterable) stay in read.ts.
 */
export function dxfHeaderVariables(input: string | Iterable<string> | Uint8Array): Map<string, DxfHeaderValue> {
  if (typeof input === "string" || input instanceof Uint8Array) {
    const vars = wasm.call(1, [input]);
    if (vars !== NO_WASM) return vars as Map<string, DxfHeaderValue>;
  }
  return dxfHeaderVariablesTs(input);
}

/**
 * Reads a DXF drawing as read.ts's parseDxf does (see there): in dxf.wasm once `wasm` has the module, when no xref files
 * are given and the file is text or bytes, else in read.ts. The same drawing either way.
 *
 * dxf.wasm's operation 0 also takes xref files (as xrefFilesOf gives them, reading each again; xrefWasm.check.ts compares
 * it with read.ts to the bit), but a read with xrefs is not routed: read.ts is given the sources already read, so the
 * module's second reading and the copy of every entity the xrefs draw make it slower. A 0.1 MB drawing with a 0.9 MB
 * xref takes 61 ms against 27, and a 4 MB one with that xref inserted 6 times 419 against 336; only a main file several
 * times its xrefs' size comes out ahead, and not reliably (2.9x: 215 against 225 ms; 4x: 293 against 253).
 */
export function parseDxf(text: string | Iterable<string> | Uint8Array, xrefs: ReadonlyMap<string, XrefSource> = new Map(), images: ReadonlyMap<string, Uint8Array> = new Map()): DxfDrawing {
  const files = xrefs.size === 0 && (typeof text === "string" || text instanceof Uint8Array) ? [] : null;
  if (files) {
    const d = wasm.call(0, [text, images, files]);
    if (d !== NO_WASM) return withSets(d as WasmDrawing);
  }
  return parseDxfTs(text, xrefs, images);
}

/** A drawing as the module gives it: its hidden layers (and its sheets') as arrays, since a Set does not cross. */
type WasmDrawing = Omit<DxfDrawing, "hiddenLayers" | "layouts"> & { hiddenLayers: string[]; layouts?: (Omit<NonNullable<DxfDrawing["layouts"]>[number], "paper"> & { paper: WasmDrawing })[] };

function withSets(d: WasmDrawing): DxfDrawing {
  const out = { ...d, hiddenLayers: new Set(d.hiddenLayers) } as DxfDrawing & { layouts?: unknown };
  if (d.layouts) out.layouts = d.layouts.map((l) => ({ ...l, paper: withSets(l.paper) }));
  return out;
}

/**
 * The MLINESTYLE objects of a DXF file by handle (read in dxf.wasm once `wasm` has the module, else in read.ts): the same
 * Map either way. Text or bytes are routed; pieces of text (an Iterable) stay in read.ts.
 */
export function dxfMlineStyles(input: string | Iterable<string> | Uint8Array): Map<string, MlineStyle> {
  if (typeof input === "string" || input instanceof Uint8Array) {
    const styles = wasm.call(6, [input]);
    if (styles !== NO_WASM) return styles as Map<string, MlineStyle>;
  }
  return dxfMlineStylesTs(input);
}

/** AutoCAD DXF: read into a DxfDrawing, and a drawing written as DXF text in `options.version`. */
export const dxf: FormatLib<DxfDrawing, VwxDocument> = {
  ...dxfSpec,
  /**
   * the pictures the drawing names come from `options.files`, keyed by their lower-case base names; the reader looks them
   * up in upper case. The bytes go to the reader as they are, binary or text: dxf.wasm decodes UTF-8 itself (and hands a
   * file in another code page to read.ts, which picks it from $DWGCODEPAGE as it does for bytes), so the text is not
   * decoded here and copied in again. The same drawing as decoding first, on the 110 public text DXF files and their
   * cut and changed copies, with the module and without (dxfBytes.check.ts); 258 ms for the public files against 293
   * decoding first, a made-up 10 MB file 540 against 552.
   */
  read: (bytes, options) => {
    const images = new Map([...(options?.files ?? [])].map(([name, data]) => [name.toUpperCase(), data] as const));
    return parseDxf(bytes, new Map(), images);
  },
  write: (doc, options) => new TextEncoder().encode(exportDxf(doc, { version: options?.version as DxfVersion | undefined })),
};
