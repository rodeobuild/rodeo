// Public entry point of the DXF package. `dxf` is its FormatLib: it reads an AutoCAD DXF, ASCII or binary, into the DxfDrawing
// the editor places (in the file's own units, with its layers, blocks, xrefs and pictures), and writes a drawing (a VwxDocument)
// as ASCII DXF in the version asked for, Release 12 by default. The readers and writers below are its functions by their own names.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { dxfSpec } from "./info.ts";
import { dxfHeaderVariables as dxfHeaderVariablesTs, dxfMlineStyles as dxfMlineStylesTs, type DxfDrawing, type DxfHeaderValue, type MlineStyle, parseDxf as parseDxfTs, type XrefSource } from "./read.ts";
import { type FlatEntities, entitiesOf } from "./dxfFlat.ts";
import { xrefFilesOf } from "./xrefFiles.ts";
import { WARM_DXF } from "./warm.ts";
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
 * The smallest ENTITIES section (the file's and its xref files', see entitySectionSize) that dxf.wasm reads: the module wins
 * warm at every size, and on a first call once the section is about 88 KB (the largest public file below it loses by about
 * 1 ms, the smallest above it wins by 2 ms; RUST-COVERAGE.md has the measurements). Below it the module's first call costs
 * more: its code is compiled as it runs.
 */
export const WASM_MIN_ENTITY_BYTES = 88 * 1024;

/**
 * The same once operation 7 has run on the module (`wasm.warm(7)`: the editor warms it while its picker is open, see
 * formatWarm.ts): its code is compiled, and a first read wins from here (dxfReadRoute.check.ts, which times every public
 * text sample and made-up files: 15 KB of lines 0.55 ms against 0.62, 100 KB 2.8 against 4.0). Below it a call's fixed
 * cost (about 0.05 ms) is level with read.ts at best; in Chromium, where read.ts's own first call is compiled as it runs,
 * the warmed module wins from one line (0.21 ms against 1.16), but a second read there is level, so the gate holds.
 */
export const WASM_WARM_MIN_ENTITY_BYTES = 4 * 1024;

// the module's warm-up (WARM_DXF, read as parseDxfWasm reads a file; here, by parseDxfWasm itself, so the TypeScript that
// makes its entities is compiled too): once it has run, or any read has, operation 7's code is compiled and the module
// reads from WASM_WARM_MIN_ENTITY_BYTES
wasm.warmWith(
  () => [[7, [WARM_DXF, new Map(), []]]],
  () => void parseDxfWasm(WARM_DXF),
);

/**
 * Reads a DXF drawing as read.ts's parseDxf does (see there): in dxf.wasm (operation 7, the flat answer, parseDxfWasm) when
 * the module is in use, the text or bytes and their xref files (if any) are known to the xref files, and its ENTITIES sections
 * are at least WASM_WARM_MIN_ENTITY_BYTES once operation 7 has run on the module (`wasm.warm(7)`: its code is compiled),
 * or WASM_MIN_ENTITY_BYTES before; else in read.ts. The same drawing
 * either way (dxfWalkWasm.check.ts compares them to the bit).
 */
export function parseDxf(text: string | Iterable<string> | Uint8Array, xrefs: ReadonlyMap<string, XrefSource> = new Map(), images: ReadonlyMap<string, Uint8Array> = new Map()): DxfDrawing {
  if (typeof text === "string" || text instanceof Uint8Array) {
    const files = xrefFilesOf(xrefs, ["dxf"]);
    if (files) {
      let size = entitySectionSize(text);
      for (const [, , data] of files) size += entitySectionSize(data);
      if (size >= (wasm.warm(7) ? WASM_WARM_MIN_ENTITY_BYTES : WASM_MIN_ENTITY_BYTES)) {
        const d = parseDxfWasm(text, xrefs, images);
        if (d !== NO_WASM) return d;
      }
    }
  }
  return parseDxfTs(text, xrefs, images);
}

/**
 * The size of a file's ENTITIES section (characters, or bytes), from its name to its ENDSEC: the part the module speeds up.
 * A file of mostly objects (dictionaries, layouts) is large but has little to draw, and is read faster in read.ts on a
 * first call. Only the choice of route depends on it; both routes give the same drawing.
 */
function entitySectionSize(data: string | Uint8Array): number {
  if (typeof data === "string") {
    const i = data.indexOf("ENTITIES");
    if (i < 0) return 0;
    const j = data.indexOf("ENDSEC", i);
    return (j < 0 ? data.length : j) - i;
  }
  const i = indexOfAscii(data, "ENTITIES", 0);
  if (i < 0) return 0;
  const j = indexOfAscii(data, "ENDSEC", i);
  return (j < 0 ? data.length : j) - i;
}

/** The first place `s` (ASCII) occurs in the bytes at or after `from`, or -1. */
function indexOfAscii(bytes: Uint8Array, s: string, from: number): number {
  const first = s.charCodeAt(0);
  for (let i = from; i <= bytes.length - s.length; i++) {
    if (bytes[i] !== first) continue;
    let k = 1;
    while (k < s.length && bytes[i + k] === s.charCodeAt(k)) k++;
    if (k === s.length) return i;
  }
  return -1;
}

/**
 * parseDxf's drawing from dxf.wasm's flat operation (7; xref files as xrefFilesOf gives them, else NO_WASM), when the module
 * is in use: the module reads the file and each xref file again, and sends the entities flat (flat.rs), which dxfFlat.ts
 * makes into the DxfEntity objects. The same drawing as read.ts's, to the bit (dxfWalkWasm.check.ts).
 */
export function parseDxfWasm(text: string | Iterable<string> | Uint8Array, xrefs: ReadonlyMap<string, XrefSource> = new Map(), images: ReadonlyMap<string, Uint8Array> = new Map()): DxfDrawing | typeof NO_WASM {
  const files = typeof text === "string" || text instanceof Uint8Array ? xrefFilesOf(xrefs, ["dxf"]) : null;
  if (!files) return NO_WASM;
  const d = wasm.call(7, [text, images, files]);
  return d === NO_WASM ? NO_WASM : drawingFromWasm(d);
}

/** A drawing as the module gives it (operation 0 or 7): its hidden layers (and its sheets') as arrays, and its entities flat or whole. */
type WasmDrawing = Omit<DxfDrawing, "entities" | "hiddenLayers" | "layouts"> & { entities: FlatEntities | DxfDrawing["entities"]; hiddenLayers: string[]; layouts?: (Omit<NonNullable<DxfDrawing["layouts"]>[number], "paper"> & { paper: WasmDrawing })[] };

/** read.ts's DxfDrawing from the module's answer: its Sets, and its flat entities made into objects (dxfFlat.ts). */
export function drawingFromWasm(d: unknown): DxfDrawing {
  return withSets(d as WasmDrawing);
}

function withSets(d: WasmDrawing): DxfDrawing {
  const entities = Array.isArray(d.entities) ? d.entities : entitiesOf(d.entities as FlatEntities);
  const out = { ...d, entities, hiddenLayers: new Set(d.hiddenLayers) } as DxfDrawing & { layouts?: unknown };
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
