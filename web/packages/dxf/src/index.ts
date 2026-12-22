// Public entry point of the DXF package. `dxf` is its FormatLib: it reads an AutoCAD DXF, ASCII or binary, into the DxfDrawing
// the editor places (in the file's own units, with its layers, blocks, xrefs and pictures), and writes a drawing (a VwxDocument)
// as ASCII DXF in the version asked for, Release 12 by default. The readers and writers below are its functions by their own names.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { dxfSpec } from "./info.ts";
import { dxfHeaderVariables as dxfHeaderVariablesTs, dxfMlineStyles as dxfMlineStylesTs, dxfSource, type DxfDrawing, type DxfHeaderValue, type MlineStyle, parseDxf as parseDxfTs, type XrefDef, type XrefSource } from "./read.ts";
import { type FlatEntities, entitiesOf } from "./dxfFlat.ts";
import { rememberXrefFile, xrefFilesOf } from "./xrefFiles.ts";
import { WARM_DXF, WARM_DXF_R12, WARM_DXF_SMALL, binaryDxf } from "./warm.ts";
import { addWarmUp, wasm } from "./wasm.ts";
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
export const WASM_WARM_MIN_ENTITY_BYTES = 0; // 0 since 2026-12-17 (was 2 KB): dxfReadRoute.check.ts passes at 0 with every warm read routed

// the module's warm-up (WARM_DXF, read as parseDxfWasm reads a file, in both forms a caller passes it: as bytes, which
// dxf.read hands over, and as text; here, by parseDxfWasm itself, so the TypeScript that makes its entities is compiled
// too): once it has run, or any read has, operation 7's code is compiled and the module reads from
// WASM_WARM_MIN_ENTITY_BYTES. Each form's own encoder and read path are cold until they run: the bytes form alone took a
// small file's warmed first read from 0.33 to 0.27 ms (AC1003, median of 7 fresh processes), and the text form then
// stayed as it was for text.
const WARM_DXF_BYTES: Uint8Array = new TextEncoder().encode(WARM_DXF);
// the same drawing as a binary DXF (warm.ts's binaryDxf): the binary reader's path is compiled too (2026-12-17)
const WARM_DXF_BINARY: Uint8Array = binaryDxf(WARM_DXF);
addWarmUp(
  "read",
  () => [
    [150, WARM_DXF_BYTES],
    [150, WARM_DXF_BINARY],
    [7, [WARM_DXF, new Map(), []]],
    [7, [WARM_DXF_R12, new Map(), []]],
    [7, [WARM_DXF_SMALL, new Map(), []]],
  ],
  () => {
    void parseDxfWasm(WARM_DXF_BYTES);
    void parseDxfWasm(WARM_DXF_BINARY);
    void parseDxfWasm(WARM_DXF);
    void parseDxfWasm(WARM_DXF_R12);
    void parseDxfWasm(WARM_DXF_SMALL);
  },
);

/**
 * Reads a DXF drawing as read.ts's parseDxf does (see there): in dxf.wasm (operation 7, the flat answer, parseDxfWasm) when
 * the module is in use, the text or bytes and their xref files (if any) are known to the xref files, and its ENTITIES and
 * BLOCKS sections are at least WASM_WARM_MIN_ENTITY_BYTES once operation 7 has run on the module (`wasm.warm(7)`: its code is compiled),
 * or WASM_MIN_ENTITY_BYTES before; else in read.ts. The same drawing
 * either way (dxfWalkWasm.check.ts compares them to the bit).
 */
export function parseDxf(text: string | Iterable<string> | Uint8Array, xrefs: ReadonlyMap<string, XrefSource> = new Map(), images: ReadonlyMap<string, Uint8Array> = new Map()): DxfDrawing {
  if (typeof text === "string" || text instanceof Uint8Array) {
    const files = xrefFilesOf(xrefs, ["dxf"]);
    if (files) {
      let size = entitySectionSize(text);
      for (const [, , data] of files) size += entitySectionSize(data);
      // a file's bytes alone with no images or xref files go to operation 150 (parseDxfWasm): its own code is compiled
      const op = flatOp(text, images, files);
      if (size >= (wasm.warm(op) ? WASM_WARM_MIN_ENTITY_BYTES : WASM_MIN_ENTITY_BYTES)) {
        const d = parseDxfWasm(text, xrefs, images);
        if (d !== NO_WASM) return d;
      }
    }
  }
  return parseDxfTs(text, xrefs, images);
}

/**
 * The size of a file's ENTITIES and BLOCKS sections (characters, or bytes), each from its name to its ENDSEC: the parts the
 * module speeds up (a drawing made of blocks has nearly everything in BLOCKS). A file of mostly objects (dictionaries,
 * layouts) is large but has little to draw, and is read faster in read.ts on a first call. Only the choice of route
 * depends on it; both routes give the same drawing.
 */
function entitySectionSize(data: string | Uint8Array): number {
  const code = typeof data === "string" ? (i: number) => data.charCodeAt(i) : (i: number) => data[i];
  // a name on a line (or, in a binary file, in a string) of its own: a header or a table can hold the word inside another
  const find = (s: string, from: number): number => {
    for (let i = from; ; i++) {
      i = typeof data === "string" ? data.indexOf(s, i) : indexOfAscii(data, s, i);
      if (i < 0 || (!(code(i - 1) > 32) && !(code(i + s.length) > 32))) return i;
    }
  };
  let size = 0;
  let at = 0;
  for (const name of ["BLOCKS", "ENTITIES"]) {
    const i = find(name, at);
    if (i < 0) continue;
    const j = find("ENDSEC", i);
    at = j < 0 ? data.length : j;
    size += at - i;
  }
  return size;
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
 * The operation a flat read runs: 150 for a file's bytes alone (no images, no xref files: the input is not wrapped), else 7
 * (operation 7 takes [text or bytes, images, xref files]). Both give the same drawing.
 */
function flatOp(text: string | Iterable<string> | Uint8Array, images: ReadonlyMap<string, Uint8Array>, files: readonly unknown[]): 7 | 150 {
  return text instanceof Uint8Array && images.size === 0 && files.length === 0 ? 150 : 7;
}

/**
 * parseDxf's drawing from dxf.wasm's flat operation (7; xref files as xrefFilesOf gives them, else NO_WASM), when the module
 * is in use: the module reads the file and each xref file again, and sends the entities flat (flat.rs), which dxfFlat.ts
 * makes into the DxfEntity objects. The same drawing as read.ts's, to the bit (dxfWalkWasm.check.ts).
 */
export function parseDxfWasm(text: string | Iterable<string> | Uint8Array, xrefs: ReadonlyMap<string, XrefSource> = new Map(), images: ReadonlyMap<string, Uint8Array> = new Map()): DxfDrawing | typeof NO_WASM {
  const files = typeof text === "string" || text instanceof Uint8Array ? xrefFilesOf(xrefs, ["dxf"]) : null;
  if (!files) return NO_WASM;
  const d = flatOp(text, images, files) === 150 ? wasm.call(150, text) : wasm.call(7, [text, images, files]);
  return d === NO_WASM ? NO_WASM : drawingFromWasm(d);
}

/**
 * An xref file's source, as dxfSource gives it, with the file read in dxf.wasm (operation 8): the module keeps the file it
 * read for a parseDxf that is given it as an xref file (operation 7, parseDxfWasm), so the file is read once, there, and
 * its xrefs (all an import's search for further files reads: dxfImport.ts sourcesFor) come back from that read. The rest
 * of the source is read.ts's dxfSource of the same file, read only when something asks for it (a parseDxf that stays in
 * read.ts). NO_WASM when the module is not in use or hands the file back.
 */
export function dxfXrefSource(text: string | Uint8Array): XrefSource | typeof NO_WASM {
  const xrefs = wasm.call(8, [text]);
  if (xrefs === NO_WASM) return NO_WASM;
  let read: XrefSource | undefined;
  const whole = (): XrefSource => (read ??= dxfSource(text));
  const source: XrefSource = {
    xrefs: xrefs as XrefDef[],
    get entities() {
      return whole().entities;
    },
    get blocks() {
      return whole().blocks;
    },
    get tables() {
      return whole().tables;
    },
    get insunits() {
      return whole().insunits;
    },
    get groups() {
      return whole().groups;
    },
    get sun() {
      return whole().sun;
    },
    get paper() {
      return whole().paper;
    },
    get materials() {
      return whole().materials;
    },
  };
  rememberXrefFile(source, ["dxf", text]);
  return source;
}

/**
 * An xref DXF file's source for a parseDxf of `main` with it: dxfXrefSource's, the file read once in dxf.wasm, when parseDxf
 * would take the two there (their ENTITIES sections at least WASM_WARM_MIN_ENTITY_BYTES once operation 7 has run, else
 * WASM_MIN_ENTITY_BYTES), else read.ts's dxfSource. The same source either way. A file read in the module is a file parseDxf
 * knows (xrefFiles.ts), and the sizes only grow as more xref files join, so parseDxf then takes the drawing to the module too.
 *
 * The editor's import with xref files (dxfImport.ts: each file's source, then the drawing read again with them), in fresh
 * Node processes with the module warmed (best of 5 first calls; 2026-12-14, dxfXrefRoute.check.ts): ENTITIES of 5 KB 2.7 ms
 * against read.ts's 3.6, 46 KB 4.6 against 8.0, 174 KB 9.6 against 19.1, a 40,000-entity xref 110 against 169; warm, with a
 * new xref file each time, level at 5 KB (0.4 ms) and 1.4 to 2 times faster from 46 KB.
 */
export function xrefSourceFor(text: string | Uint8Array, main: string | Uint8Array): XrefSource {
  if (entitySectionSize(text) + entitySectionSize(main) >= (wasm.warm(7) ? WASM_WARM_MIN_ENTITY_BYTES : WASM_MIN_ENTITY_BYTES)) {
    const source = dxfXrefSource(text);
    if (source !== NO_WASM) return source;
  }
  return dxfSource(text);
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
