// DWG import, the reading side. parseDwg (no DOM) reads an AutoCAD drawing file, from R13 (AC1012)
// to 2018 and later (AC1032), and hands R9 to R12 (AC1004 to AC1009) to dwgOld.ts, into the same drawable objects as parseDxf: each object it knows is
// decoded into the group codes it would have in a DXF file, and packages/dxf/src/read.ts walks those, so
// layers, blocks, text and the rest come in exactly as they do from DXF. Objects it does not decode
// (hatches, multileaders, 3D solids, images, ...) are counted as skipped. The file layout follows
// the Open Design Alliance's freely published "Open Design Specification for .dwg files"; ACadSharp
// (MIT licence) was the cross-check where the specification is unclear.

import { NO_WASM } from "@rodeo.build/format";
import { decodeLatin1Routed } from "./decodeLatin1Route.ts";
import { proxyGraphic, proxyStyle } from "@rodeo.build/dxf/dwgProxy";
import { wasm } from "./wasm.ts";
import { drawingFromFlat } from "./dwgFlat.ts";
import { warmDwg } from "./warm.ts";
import type { Pt } from "@rodeo.build/vwx/types";
import { clipOf } from "@rodeo.build/dxf/xclip";
import { rememberXrefFile, xrefFilesOf } from "@rodeo.build/dxf/xrefFiles";
import { OLD_RELEASES, parseDwgOld, readOldDwg } from "./dwgOld.ts";
import { headerItemsFor } from "./dwgHeader.ts";
import { r2007HeaderHandles } from "./dwgR2007Handles.ts";
import { auxTimesOf, fileDepsOf, objFreeSpaceOf, templateMeasurement, xrefManifestOf, type DwgFileDep, type DwgObjFreeSpace, type DwgXrefManifest } from "./dwgFileSections.ts";
import {
  ACIS_TYPES,
  aciColor,
  colourOfValue,
  drawingOf,
  dxfSource,
  leaderArrows,
  mlineStyleOf,
  opacityOfXdata,
  type MlineStyle,
  type AcisObject,
  type Block,
  type DxfDrawing,
  type DxfGroupDef,
  type DxfLayer,
  type DxfLight,
  type DxfLineType,
  type DxfMaterial,
  type DxfTableRecord,
  type DxfTables,
  type DxfTextStyle,
  type DxfView,
  type Entry,
  type LayoutSource,
  type PaperSource,
  type Pair,
  type XrefDef,
  type XData,
  type XDataPair,
  type XrefSource,
} from "@rodeo.build/dxf/read";

/** The AutoCAD release behind each version code this reader knows. */
const RELEASES: Readonly<Record<string, string>> = {
  AC1012: "R13",
  AC1014: "R14",
  AC1015: "2000",
  AC1018: "2004",
  AC1021: "2007",
  AC1024: "2010",
  AC1027: "2013",
  AC1032: "2018",
};

/** Version codes of the DWG files before R13 that Rodeo does not read yet (see dwgOld.ts for those it does). */
const OLDER: Readonly<Record<string, string>> = {
  "MC0.0": "1.1",
  "AC1.2": "1.2",
  "AC1.50": "2.0",
  AC1001: "2.2",
};

/** Text encodings by the drawing's code page number, for the text of files before 2007. */
const CODE_PAGES: readonly string[] = [
  "windows-1252", "windows-1252", "iso-8859-1", "iso-8859-2", "iso-8859-3", "iso-8859-4", "iso-8859-5",
  "iso-8859-6", "iso-8859-7", "iso-8859-8", "iso-8859-9", "ibm437", "ibm850", "ibm852", "ibm855", "ibm857",
  "ibm860", "ibm861", "ibm863", "ibm864", "ibm865", "ibm869", "shift_jis", "macintosh", "big5", "euc-kr",
  "johab", "ibm866", "windows-1250", "windows-1251", "windows-1252", "gbk", "windows-1253", "windows-1254",
  "windows-1255", "windows-1256", "windows-1257", "windows-874", "shift_jis", "gbk", "euc-kr", "big5",
  "johab", "utf-16le", "windows-1258",
];

/** Entity types with a fixed number, by their DXF names. Any other fixed number is a non-graphic object. */
const ENTITY_NAMES: Readonly<Record<number, string>> = {
  1: "TEXT", 2: "ATTRIB", 3: "ATTDEF", 4: "BLOCK", 5: "ENDBLK", 6: "SEQEND", 7: "INSERT", 8: "MINSERT",
  10: "VERTEX", 11: "VERTEX", 12: "VERTEX", 13: "VERTEX", 14: "VERTEX", 15: "POLYLINE", 16: "POLYLINE",
  17: "ARC", 18: "CIRCLE", 19: "LINE", 20: "DIMENSION", 21: "DIMENSION", 22: "DIMENSION", 23: "DIMENSION",
  24: "DIMENSION", 25: "DIMENSION", 26: "DIMENSION", 27: "POINT", 28: "3DFACE", 29: "POLYLINE",
  30: "POLYLINE", 31: "SOLID", 32: "TRACE", 33: "SHAPE", 34: "VIEWPORT", 35: "ELLIPSE", 36: "SPLINE",
  37: "REGION", 38: "3DSOLID", 39: "BODY", 40: "RAY", 41: "XLINE", 43: "OLEFRAME", 44: "MTEXT",
  45: "LEADER", 46: "TOLERANCE", 47: "MLINE", 74: "OLE2FRAME", 77: "LWPOLYLINE", 78: "HATCH",
  498: "ACAD_PROXY_ENTITY",
};

/** DICTIONARY and XRECORD objects, read for clipped inserts (see packages/dxf/src/xclip.ts) */
const DICTIONARY = 42;
/** LAYOUT objects (a sheet's page setup, name, tab order, paper-space block and viewports), read for the sheets (see layoutSourcesOf) */
const LAYOUT = 82;
/** bits of a VIEWPORT's status (90): cut to an outline of its own, and switched off */
const VIEWPORT_CLIPPED = 0x10000;
const VIEWPORT_OFF = 0x20000;
const XRECORD = 79;
const BLOCK_HEADER = 49;
const LAYER = 51;
const LTYPE = 57;
const STYLE = 53;
const VIEW = 61;
const UCS = 63;
const VPORT = 65;
/** APPID table records: the application names extended data is kept under */
const APPID = 67;
/** DIMSTYLE objects (the dimension styles; only their names and extended data are read, see readObject) */
const DIMSTYLE = 69;
/** GROUP objects: a named set of entities (the ACAD_GROUP dictionary names them) */
const GROUP = 72;
/** MLINESTYLE objects (type 73, the same in every release) */
const MLINESTYLE = 73;
/** Line weights in hundredths of a millimetre by the index a DWG keeps; 28 and 29 are by layer, 30 by block and 31 the default. */
const LINE_WEIGHTS: readonly number[] = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
/** Class-defined entities that are dimensions, drawn through their block like the fixed ones. */
const CLASS_DIMENSIONS = new Set(["ARC_DIMENSION", "LARGE_RADIAL_DIMENSION"]);

export interface DwgDrawing extends DxfDrawing {
  /** the AutoCAD release that wrote the file, e.g. "2018" */
  readonly release: string;
  /** "model" normally; "paper" when model space is empty and the sheet's paper space was read instead */
  readonly space: "model" | "paper";
  /** objects in the file that could not be decoded, counted by DXF type */
  readonly unreadable: Readonly<Record<string, number>>;
  /** the drawing's title and other summary fields (AcDb:SummaryInfo), when the file has them */
  readonly summary?: DwgSummary;
  /** the thumbnail picture (AcDb:Preview): its kind and its bytes as the file holds them */
  readonly preview?: DwgPreview;
  /** the program that wrote the file (AcDb:AppInfo), from R2007 on */
  readonly appInfo?: DwgAppInfo;
  /** the file's own history: the release that wrote its header, the programs that saved it (R2004 on, where the sections are) */
  readonly info?: DwgFileInfo;
  /** the paper-space viewports (VIEWPORT objects), each as the DXF group codes its VIEWPORT gives; see viewportEntity */
  readonly viewports?: readonly (readonly Pair[])[];
  /** every DIMENSION object (its clone point, text midpoint, override text and defining points), as the DXF groups it gives */
  readonly dimensions?: readonly (readonly Pair[])[];
  /** the UCS table's user coordinate systems, in file order (none when the file has none) */
  readonly ucs?: readonly DwgUcs[];
  /** the VPORT table's viewport settings, in file order ("*Active" is the one on screen) */
  readonly vports?: readonly DwgVport[];
  /** every SECTIONOBJECT (a live section), as the DXF groups it gives: its state, heights, colour, boundary and settings handle */
  readonly sectionObjects?: readonly (readonly Pair[])[];
}

/** A UCS table entry: a named user coordinate system, its origin, its X and Y axes, and its elevation. */
export interface DwgUcs {
  readonly name: string;
  readonly origin: readonly [number, number, number];
  readonly xAxis: readonly [number, number, number];
  readonly yAxis: readonly [number, number, number];
  readonly elevation: number;
  /** the UCS record's extended data (XDATA), by application, as the file gives it; absent when none */
  readonly xdata?: XData;
}

/** A VPORT table entry: a viewport's view as the file keeps it (the view's height, aspect, centre, target and direction). */
export interface DwgVport {
  readonly name: string;
  /** the view's height (40) */
  readonly height: number;
  /** the aspect ratio: the file's aspect value (41) divided by the height, which the file stores multiplied by it */
  readonly aspect: number;
  /** the view centre (12), in the view's own plane */
  readonly centre: Pt;
  /** the target point (17) and the direction toward the eye (16) */
  readonly target: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  readonly twist: number;
  readonly lens: number;
  /** a perspective view (the view mode's bit 0, as 71 bit 0 in the DXF) */
  readonly perspective: boolean;
  /** the VPORT record's extended data (XDATA), by application, as the file gives it; absent when none */
  readonly xdata?: XData;
}

/** True when the bytes start like a DWG file ("AC10xx"). */
export function isDwg(bytes: Uint8Array): boolean {
  const is = wasm.call(102, [bytes]);
  return is === NO_WASM ? isDwgTs(bytes) : (is as boolean);
}

/** isDwg in TypeScript (the module's op 102 gives the same answer; it is the fallback). */
export function isDwgTs(bytes: Uint8Array): boolean {
  return bytes.length > 6 && bytes[0] === 0x41 && bytes[1] === 0x43;
}

/**
 * Reads a .dwg drawing: its model space, or its paper space when model space holds nothing (parseDwgTs). The whole read,
 * strictCrc too, runs in dwg.wasm (operation 3, parseDwgWasm: the drawing with its entities flat, made back into objects
 * by dwgFlat.ts) once `wasm` has the module and dwgRoutes says so (the drawing's and its xref files' sizes against the
 * gates below), else in parseDwgTs; the same drawing either way. With xref files, every source given must have been read
 * by dwgSource or by dxfSource from text or bytes (the module reads each file again, see xrefFiles.ts).
 * Throws when the bytes are not a DWG file, or one of a release it cannot read. `xrefs` gives the
 * files of its external references by upper-case name (see dwgSource); one not given is left out.
 */
export function parseDwg(
  bytes: Uint8Array,
  xrefs: ReadonlyMap<string, XrefSource> = new Map(),
  images: ReadonlyMap<string, Uint8Array> = new Map(),
  options: { readonly strictCrc?: boolean } = {},
): DwgDrawing {
  const files = xrefFilesOf(xrefs, ["dwg", "dxf"]);
  if (files && dwgRoutes(bytes, files)) {
    const drawing = wasm.call(3, [bytes, images, files, !!options.strictCrc]);
    if (drawing !== NO_WASM) {
      noteXrefsRead(files);
      return drawingFromFlat(drawing);
    }
  }
  return parseDwgTs(bytes, xrefs, images, options);
}

/**
 * parseDwg in dwg.wasm whatever its size (operation 3, the flat answer), when the module is in use and every xref source
 * was read by dwgSource or dxfSource; else NO_WASM. The same drawing as parseDwgTs's, to the bit (dwgFlatWasm.check.ts).
 */
export function parseDwgWasm(
  bytes: Uint8Array,
  xrefs: ReadonlyMap<string, XrefSource> = new Map(),
  images: ReadonlyMap<string, Uint8Array> = new Map(),
  options: { readonly strictCrc?: boolean } = {},
): DwgDrawing | typeof NO_WASM {
  const files = xrefFilesOf(xrefs, ["dwg", "dxf"]);
  if (!files) return NO_WASM;
  const drawing = wasm.call(3, [bytes, images, files, !!options.strictCrc]);
  if (drawing === NO_WASM) return NO_WASM;
  noteXrefsRead(files);
  return drawingFromFlat(drawing);
}

/*
 * The gates, from fresh first calls (a new Node process or Chromium context each, best of three) and warm loops on every
 * public DWG sample, made-up AutoCAD 2000 drawings of 0 to 100,000 entities and made-up hosts with a DWG and a DXF xref
 * (dwgReadRoute.check.ts times the same in one process and fails on any routed loss). Operation 3's flat answer is
 * rebuilt by dwgFlat.ts; warm it reads every sample from 32 KB in 24 to 71% of parseDwgTs's time.
 *
 * Unwarmed (operation 3 never run on this module): 2 MiB. The first call compiles the module's code (5 to 15 ms) and
 * pays for it only on big files: Dynblocks (2,128 KB) 120 against 235 ms in Node, 106 against 167 in Chromium; 30,000
 * made-up entities (2,247 KB) 136 against 182 and 98 against 117. Below, 1 MB files lose or are level: sample_AC1014
 * (1,282 KB) 28 against 36 in Node but 24.9 against 21.8 in Chromium; libredwg-2004-material (1,432 KB) 13.3 against
 * 6.6 in one process; 3,000 made-up entities (226 KB) 25.0 against 23.5 in Chromium.
 *
 * Warmed (after `wasm.warmHere`, warm.ts's 3 KB drawing, or any earlier read): 32 KiB. (2026-12-16: warm means the module
 * wins from about 8 KB on (public AC1003 3.3 KB 0.91 of parseDwgTs warm, made 9.1 KB 1.01, 32 KB 0.78, 226 KB 0.56),
 * but a warmed first call loses on 22 to 26 KB drawings (AC1014/v.dwg 0.32 against 0.22 ms; dwgReadRoute.check.ts FAILs
 * at 8 KiB), and the made-up drawings below 9 KB lose warm (6.9 KB 1.14, 4.7 KB 1.28, an empty drawing 2.3: rodeo-dwg's
 * allocations, RUST-COVERAGE.md). Zero is the goal and is not reached. (2026-12-16, opt-dwg-small: header variables and
 * the block order cut allocations, the empty drawing 790 to 326 a native call; paired warm sample_2000 (21.5 KB) 1.49 to
 * 1.37 and v.dwg (26.2 KB) 1.35 to 1.21 still lose, and AC1032/Line (27 KB) loses its warmed first call (2.4 against
 * 1.6 ms), so the gate stays here.) Older note, 32 KiB:block_acad2027 (32 KB) 3.8
 * against 9.0 ms first and 0.72 against 2.05 warm in Chromium; below it v.dwg (26 KB) and sample_2000 (22 KB) lose warm
 * (0.13 against 0.06 ms), and the made-up 0 and 100 entity drawings lose both ways.
 *
 * Xref files: once warm, up to half the drawing's size; unwarmed, none. The module reads each xref file again from its
 * bytes, where parseDwgTs is handed the sources already read (dwgSource, dxfSource), so each xref byte costs the module
 * about what a byte of the drawing saves it: with 30,000 made-up entities and xrefs of its size the warm call is 101
 * against 91 ms in Chromium (a loss; 138 against 146 in Node), at twice its size 149 against 117. At half its size it
 * wins warmed and warm: 3,000 entities 22.2 against 25.6 ms and 8.7 against 12.0 (Chromium), 30,000 entities 123
 * against 139 and 80 against 84 (Chromium), 147 against 178 and 95 against 136 (Node). Unwarmed it wins in fresh
 * programs (30,000 entities, half its size: 129 against 139 in Chromium, 158 against 178 in Node) but not against a
 * parseDwgTs that has read before (dwgReadRoute.check.ts: 190 against 180 ms at 0.4 times its size), so an unwarmed
 * read with xref files stays in the TypeScript.
 */
/** Operation 3 not yet run on the module: the least size of a drawing the module reads. */
export const DWG_MIN_BYTES = 2 * 1024 * 1024;
/**
 * Operation 3 run on the module (its code compiled): the least size of a drawing the module reads. 0 since 2026-12-17: the
 * module wins warm at every size (dwgReadRoute.check.ts at 0 passes; the 22 to 26 KB samples and the empty drawing are
 * level within 0.05 ms, and the pre-R13 ones are below it), so no DWG a warmed module can read stays in TypeScript. Was 32 KiB,
 * when the smallest drawings lost by about 10 microseconds in the module's fixed costs (RUST-COVERAGE.md's parseDwg row).
 */
export const DWG_WARM_MIN_BYTES = 0;
/** Operation 3 run on the module: the most the xref files may come to, as a share of the drawing's size (before, none). */
export const XREF_SHARE = 0.5;

/**
 * Whether parseDwg reads a drawing of these bytes, with these xref files ([name, kind, text or bytes]), in dwg.wasm: the
 * module is in use, and once operation 3 has run on the module (`wasm.warm(3)`) the drawing is DWG_WARM_MIN_BYTES or
 * more and its xref files (a DXF's text length, a DWG's bytes) come to at most XREF_SHARE times its size; before, it is
 * DWG_MIN_BYTES or more and has no xref files. Only the route depends on it; both give the same drawing.
 */
export function dwgRoutes(bytes: Uint8Array, files: readonly (readonly [string, string, string | Uint8Array])[]): boolean {
  if (!wasm.inUse()) return false;
  const warm = wasm.warm(3);
  if (!warm && files.length > 0) return false;
  let xref = 0;
  // DWG xref files operation 4 read are in the module's cache (xrefCached), and operation 3 takes them without reading them
  // again, when every one is there: one it must read could put another out of the cache before it is reached
  // (and the same for DXF ones operation 5 read, in the module's cache of DXF files)
  const dwgFiles = files.filter((f) => f[1] === "dwg");
  const cached = dwgFiles.length > 0 && dwgFiles.every((f) => f[2] instanceof Uint8Array && xrefCached(f[2]));
  const dxfFiles = files.filter((f) => f[1] === "dxf");
  const dxfCached = dxfFiles.length > 0 && dxfFiles.every((f) => dxfXrefCached(f[2]));
  for (const f of files) if (!(cached && f[1] === "dwg") && !(dxfCached && f[1] === "dxf")) xref += f[2].length;
  if (xref > bytes.length * XREF_SHARE) return false;
  return bytes.length >= (warm ? DWG_WARM_MIN_BYTES : DWG_MIN_BYTES);
}

// the module's warm-up (warm.ts's made-up drawing, read by parseDwgWasm itself, so dwgFlat.ts's code is compiled too):
// once it has run, or any read has, operation 3's code is compiled and the module reads from DWG_WARM_MIN_BYTES
wasm.warmWith(
  () => [[3, [warmDwg(), new Map(), [], false]]],
  () => void parseDwgWasm(warmDwg()),
);

/**
 * parseDwg in the TypeScript, the same values and errors: the reader dwg.wasm's operations 1 and 3 are checked against.
 */
export function parseDwgTs(
  bytes: Uint8Array,
  xrefs: ReadonlyMap<string, XrefSource> = new Map(),
  images: ReadonlyMap<string, Uint8Array> = new Map(),
  options: { readonly strictCrc?: boolean } = {},
): DwgDrawing {
  const old = oldCodeOf(bytes);
  if (old) return parseDwgOld(bytes, old);
  if (options.strictCrc) {
    const bad = crcFailuresOfTs(bytes);
    if (bad.length > 0) throw new Error(`the DWG's checksums do not match (${bad.length}; first: ${bad[0]})`);
  }
  const { db, header, release, info } = readDwg(bytes);
  return { ...assemble(db, header, release, xrefs, images), ...info };
}

/** The summary, preview and app info a drawing carries, each when the file has it. */
interface DwgInfo {
  readonly summary?: DwgSummary;
  readonly preview?: DwgPreview;
  readonly appInfo?: DwgAppInfo;
  readonly info?: DwgFileInfo;
}

/** A header variable's value: a number, a text or a point (see dwgHeader.ts for the variables and their types). */
export type DwgHeaderValue = number | string | { readonly x: number; readonly y: number } | { readonly x: number; readonly y: number; readonly z: number };

/** A program that saved the file, as AcDb:AppInfoHistory lists it: its product, its build and when it saved the file. */
export interface DwgSavedBy {
  /** the product as the save gives it, e.g. "AutoCAD 2018" */
  readonly product: string;
  /** the build, e.g. "O.48.M.294" */
  readonly build: string;
  /** the save's date and time as the file writes it, e.g. "2019-07-26T16:05:44" */
  readonly saved: string;
}

/**
 * What the file's own history says (R2004 on). The header's release and maintenance version come from AcDb:AuxHeader
 * (the release that wrote the header, which can be later than the file's format); each program that saved the file
 * comes from AcDb:AppInfoHistory, in the order it lists them; the four 32-bit words of AcDb:RevHistory are kept as
 * they are. The save count, the creation and update times and the handle seed come from AcDb:AuxHeader, $MEASUREMENT
 * from AcDb:Template and the file list from AcDb:FileDepList (see dwgFileSections.ts). A section that does not read
 * leaves its fields out.
 */
export interface DwgFileInfo {
  /** the release family the header's version code names, e.g. "2018 or later" (absent when the file has no AcDb:AuxHeader) */
  readonly headerRelease?: string;
  /** the maintenance version the header records */
  readonly headerMaintenance?: number;
  /** each program that saved the file, in the order the history lists them */
  readonly savedBy: readonly DwgSavedBy[];
  /** the words of AcDb:RevHistory, as the file holds them (ODA writes zeros and a one in the R2021 layout) */
  readonly revision: readonly number[];
  /** how many times the file has been saved, from AcDb:AuxHeader (starts at 1) */
  readonly saves?: number;
  /** when the drawing was created (AcDb:AuxHeader TDCREATE), as an ISO time; whether the file's clock is local or UTC is not settled (the header's TDCREATE is local), so the Z is nominal */
  readonly created?: string;
  /** when the drawing was last saved (AcDb:AuxHeader TDUPDATE), as an ISO time, its clock as TDCREATE's */
  readonly updated?: string;
  /** the handle the next new object would get (AcDb:AuxHeader HANDSEED) */
  readonly handleSeed?: number;
  /** $MEASUREMENT from AcDb:Template: 0 English, 1 metric */
  readonly measurement?: number;
  /** the files the drawing depends on (fonts, images, xrefs, plot settings), from AcDb:FileDepList */
  readonly dependencies?: readonly DwgFileDep[];
  /** every header variable the reader decoded, by ODA name, with its value (see DwgHeaderValue; from R2007 the handles are left out) */
  readonly variables?: ReadonlyMap<string, DwgHeaderValue>;
  /** AcDb:ObjFreeSpace (R2004 on): its update time and the values the ODA names, kept as data (dwgFileSections.ts) */
  readonly freeSpace?: DwgObjFreeSpace;
  /** AcDb:XrefManifest, where the file has one: the records it lists, kept as data */
  readonly xrefManifest?: DwgXrefManifest;
}

/** The summary fields of a drawing (AcDb:SummaryInfo): its title, subject, author, keywords, comments, who saved it last, revision and hyperlink base. */
export interface DwgSummary {
  readonly title: string;
  readonly subject: string;
  readonly author: string;
  readonly keywords: string;
  readonly comments: string;
  readonly lastSavedBy: string;
  readonly revisionNumber: string;
  readonly hyperlinkBase: string;
}

/**
 * The thumbnail (AcDb:Preview): a picture as the file stores it. A "bmp" is a device-independent bitmap
 * that starts with its BITMAPINFOHEADER: the 14-byte BITMAPFILEHEADER ("BM") is not in the file, so a
 * reader that wants a .bmp file adds it.
 */
export interface DwgPreview {
  readonly kind: "bmp" | "wmf" | "png";
  readonly bytes: Uint8Array;
}

/** The program that wrote the file (AcDb:AppInfo): its name, version, comment and product XML. */
export interface DwgAppInfo {
  readonly name: string;
  readonly version: string;
  readonly comment: string;
  /** the product's XML, which names the program and its version (from R2010 on; empty before) */
  readonly product: string;
}

/**
 * Reads a .dwg file as a drawing of its own or as the file of an external reference: its model
 * space, blocks, tables, units and the xrefs it defines. Throws as parseDwg does.
 */
export function dwgSource(bytes: Uint8Array): XrefSource {
  const old = oldCodeOf(bytes);
  if (old) {
    const parts = readOldDwg(bytes, old);
    const source: XrefSource = { entities: parts.model, blocks: parts.blocks, tables: parts.tables, insunits: 0, xrefs: [] };
    rememberXrefFile(source, ["dwg", bytes]);
    return source;
  }
  const { db, header } = readDwg(bytes);
  const parts = partsOf(db, header);
  const source: XrefSource = { entities: parts.model, blocks: parts.blocks, tables: parts.tables, insunits: header.insunits, xrefs: parts.xrefs };
  rememberXrefFile(source, ["dwg", bytes]);
  return source;
}

/**
 * The DWG xref files operation 4 read into dwg.wasm's cache, oldest first, kept by the rule parse.rs's XREF_CACHE keeps
 * them (XREF_CACHE_FILES files, XREF_CACHE_BYTES in all; a bigger file is not kept). A file is known by identity here,
 * where the module compares bytes, so this never says cached when the module would read the file again, short of the
 * module being started afresh (wasm.ts renews a module past its memory cap), which costs only time.
 */
const xrefCache: Uint8Array[] = [];
const XREF_CACHE_FILES = 2;
const XREF_CACHE_BYTES = 32 * 1024 * 1024;

/** Whether operation 4 read this DWG xref file into the module's cache, and it is still there. */
function xrefCached(bytes: Uint8Array): boolean {
  return xrefCache.includes(bytes);
}

/** Notes the DWG xref files operation 3 read, in its order (each kept, or found, as operation 4 keeps or finds it). */
function noteXrefsRead(files: readonly (readonly [string, string, string | Uint8Array])[]): void {
  for (const f of files) {
    if (f[1] === "dwg" && f[2] instanceof Uint8Array) noteXrefCached(f[2]);
    else if (f[1] === "dxf") noteDxfXrefCached(f[2]);
  }
}

/** Notes a DWG xref file operation 4 read, as the module keeps it. */
function noteXrefCached(bytes: Uint8Array): void {
  if (xrefCached(bytes)) return;
  if (bytes.length > XREF_CACHE_BYTES) return;
  let total = xrefCache.reduce((n, b) => n + b.length, 0);
  while (xrefCache.length > 0 && (xrefCache.length >= XREF_CACHE_FILES || total + bytes.length > XREF_CACHE_BYTES)) total -= xrefCache.shift()!.length;
  xrefCache.push(bytes);
}

/**
 * The DXF xref files operation 5 (or 3) read into dwg.wasm's cache of DXF files (dxf's dxf_xref, which the module links:
 * the same rule as xrefCache, its sizes in UTF-8 bytes for text, as the module has it). Text is known by its value, as
 * the module knows it; bytes by identity.
 */
const dxfXrefCache: (string | Uint8Array)[] = [];

/** A DXF xref file's size as the module's cache counts it: its bytes, or its text in UTF-8. */
function dxfKeyLength(file: string | Uint8Array): number {
  if (typeof file !== "string") return file.length;
  return /[^\0-\x7f]/.test(file) ? new TextEncoder().encode(file).length : file.length;
}

/** Whether this DXF xref file is in the module's cache of DXF files. */
function dxfXrefCached(file: string | Uint8Array): boolean {
  return dxfXrefCache.includes(file);
}

/** Notes a DXF xref file the module read, as it keeps it. */
function noteDxfXrefCached(file: string | Uint8Array): void {
  if (dxfXrefCached(file)) return;
  const size = dxfKeyLength(file);
  if (size > XREF_CACHE_BYTES) return;
  let total = dxfXrefCache.reduce((n, f) => n + dxfKeyLength(f), 0);
  while (dxfXrefCache.length > 0 && (dxfXrefCache.length >= XREF_CACHE_FILES || total + size > XREF_CACHE_BYTES)) total -= dxfKeyLength(dxfXrefCache.shift()!);
  dxfXrefCache.push(file);
}

/**
 * dxfSource of a DXF xref file of a DWG drawing read in dwg.wasm (operation 5) into the module's cache of DXF files, so
 * that parseDwg's operation 3 takes it without reading it again: its xrefs from the module, the rest of the source from
 * dxfSource only if asked for. NO_WASM when the module is not in use or hands the file back (dxfSource then says why).
 */
export function dwgDxfXrefSource(text: string | Uint8Array): XrefSource | typeof NO_WASM {
  const xrefs = wasm.call(5, [text]);
  if (xrefs === NO_WASM) return NO_WASM;
  noteDxfXrefCached(text);
  let read: XrefSource | undefined;
  const whole = (): XrefSource => (read ??= dxfSource(text));
  const source: XrefSource = {
    xrefs: xrefs as XrefSource["xrefs"],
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
 * The source of a DXF xref file (one string, or bytes) of the DWG drawing `main`: read by dwgDxfXrefSource when parseDwg
 * will read `main` in the module (as xrefSourceFor), else by dxfSource, which remembers the file, so the module can still
 * read the drawing with it.
 */
export function dxfXrefSourceFor(text: string | Uint8Array, main: Uint8Array): XrefSource {
  if (wasm.inUse() && wasm.warm(3) && main.length >= DWG_WARM_MIN_BYTES && text.length <= XREF_CACHE_BYTES) {
    const source = dwgDxfXrefSource(text);
    if (source !== NO_WASM) return source;
  }
  return dxfSource(text);
}

/**
 * dwgSource read in dwg.wasm (operation 4) into the module's cache, so that parseDwg's operation 3 takes the file without
 * reading it again: the source's xrefs come from the module, and its entities, blocks, tables and units from dwgSource
 * only if they are asked for (parseDwgTs, when the drawing is read in the TypeScript after all). NO_WASM when the module
 * is not in use or hands the file back (it does not read it: dwgSource then says why).
 */
export function dwgXrefSource(bytes: Uint8Array): XrefSource | typeof NO_WASM {
  const xrefs = wasm.call(4, [bytes]);
  if (xrefs === NO_WASM) return NO_WASM;
  noteXrefCached(bytes);
  let read: XrefSource | undefined;
  const whole = (): XrefSource => (read ??= dwgSource(bytes));
  const source: XrefSource = {
    xrefs: xrefs as XrefSource["xrefs"],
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
  };
  rememberXrefFile(source, ["dwg", bytes]);
  return source;
}

/**
 * The source of a DWG xref file of the DWG drawing `main`: read by dwgXrefSource when parseDwg will read `main` in the
 * module (warm, and DWG_WARM_MIN_BYTES or more), which then takes the file from its cache; else by dwgSource.
 */
export function xrefSourceFor(bytes: Uint8Array, main: Uint8Array): XrefSource {
  if (wasm.inUse() && wasm.warm(3) && main.length >= DWG_WARM_MIN_BYTES && bytes.length <= XREF_CACHE_BYTES) {
    const source = dwgXrefSource(bytes);
    if (source !== NO_WASM) return source;
  }
  return dwgSource(bytes);
}

/** The version code of a pre-R13 file that dwgOld.ts reads (AC2.10, AC1002, AC1003, AC1004, AC1006, AC1009), else null. */
function oldCodeOf(bytes: Uint8Array): string | null {
  const code = String.fromCharCode(...bytes.subarray(0, 6));
  return OLD_RELEASES[code] ? code : null;
}

/** The file's header and objects read into the database that assemble and partsOf draw from. */
function readDwg(bytes: Uint8Array): { db: Db; header: Header; release: string; info: DwgInfo } {
  const code = String.fromCharCode(...bytes.subarray(0, 6));
  const f = fileOf(bytes, code);
  const sections = sectionsOf(f);
  const classes = sections.classes ? classesOf(f, sections.classes) : new Map<number, DwgClass>();
  const header = sections.header ? headerOf(f, sections.header) : { insunits: 0, ltscale: 1, variables: new Map<string, DwgHeaderValue>(), endBit: 0, section: new Uint8Array(0) };
  const map = objectMap(sections.handles);
  const db = readObjects(f, sections.objects, map, classes, sections.acis);
  const read = infoOf(sections.info, f.v);
  // the header variables are the file's settings too, so they travel with its info
  const info: DwgInfo = { ...read, info: { savedBy: [], revision: [], ...read.info, variables: header.variables } };
  return { db, header, release: RELEASES[code] ?? `newer than 2018 (${code})`, info };
}

// ---- the file and its sections --------------------------------------------------------

export interface DwgFile {
  readonly bytes: Uint8Array;
  /** the version as a number: 1012 for AC1012, and so on */
  readonly v: number;
  /** the maintenance release byte, which decides a field in R2010 and R2013 files */
  readonly maint: number;
  readonly decoder: TextDecoderLike;
}

/** The part of TextDecoder the readers use */
export interface TextDecoderLike {
  decode(bytes: Uint8Array): string;
}

/**
 * windows-1252 as browsers decode it. Node's own TextDecoder gives the raw Latin-1 control characters for 0x80 to 0x9f
 * instead (the euro sign, the curly quotes and so on are lost), so every windows-1252 read goes through decodeLatin1.
 */
export const WINDOWS_1252: TextDecoderLike = { decode: (bytes) => decodeLatin1Routed(bytes) };

export interface Sections {
  readonly header: Uint8Array | null;
  readonly classes: Uint8Array | null;
  readonly handles: Uint8Array;
  /** the bytes the object map's offsets count from: the whole file before R2004, the objects section after */
  readonly objects: Uint8Array;
  /** R2013 on: the ACIS data of solids, regions and bodies by handle, from the AcDsPrototype_1b section; empty before */
  readonly acis: Map<number, Uint8Array>;
  /** the summary, preview and app info sections, by name, when the file has them (none before R2004) */
  readonly info: ReadonlyMap<string, Uint8Array>;
}

export function fileOf(bytes: Uint8Array, code: string): DwgFile {
  if (OLDER[code]) {
    // the 2.10 to R11/R12 files go to dwgOld.ts; the releases before 2.10 have a layout Rodeo does not read yet
    throw new Error(`it is an AutoCAD ${OLDER[code]} drawing (${code}); Rodeo reads DWG files from AutoCAD 2.10 to 2018, not this early, so save it as DXF or as a newer DWG`);
  }
  const m = /^AC(\d{4})$/.exec(code);
  if (!m || Number(m[1]) < 1012) throw new Error("it is not an AutoCAD DWG drawing");
  // no release after 2018 has been seen, so a later code is refused rather than read with the 2018 layout by guess
  if (Number(m[1]) > 1032) throw new Error(`it is a DWG file (${code}) from a release after AutoCAD 2018, whose layout Rodeo has not seen; save it as DXF or as an AutoCAD 2018 DWG`);
  if (!RELEASES[code]) throw new Error(`its version (${code}) is not one AutoCAD released`);
  const v = Number(m[1]);
  const page = bytes[0x13] | (bytes[0x14] << 8);
  let decoder: TextDecoderLike;
  try {
    const label = CODE_PAGES[page] ?? "windows-1252";
    decoder = label === "windows-1252" ? WINDOWS_1252 : new TextDecoder(label);
  } catch {
    decoder = WINDOWS_1252;
  }
  return { bytes, v, maint: bytes[0x0b], decoder };
}

export function sectionsOf(f: DwgFile): Sections {
  if (f.v <= 1015) return sections15(f);
  const named = f.v === 1021 ? sections21(f) : sections18(f);
  const handles = named.get("AcDb:Handles");
  const objects = named.get("AcDb:AcDbObjects");
  if (!handles || !objects) throw new Error("the drawing has no object map, so it cannot be read");
  return { header: named.get("AcDb:Header") ?? null, classes: named.get("AcDb:Classes") ?? null, handles, objects, acis: acisOfSection(named.get("AcDb:AcDsPrototype_1b")), info: named };
}

/** R13 to 2000: a table of section locators after the version, each a number, an offset and a size. */
function sections15(f: DwgFile): Sections {
  const b = f.bytes;
  const count = u32(b, 0x15);
  const at = new Map<number, Uint8Array>();
  for (let i = 0; i < count && i < 16; i++) {
    const p = 0x19 + i * 9;
    const seeker = u32(b, p + 1);
    const size = u32(b, p + 5);
    if (seeker < b.length) at.set(b[p], b.subarray(seeker, Math.min(b.length, seeker + size)));
  }
  const handles = at.get(2);
  if (!handles) throw new Error("the drawing has no object map, so it cannot be read");
  return { header: at.get(0) ?? null, classes: at.get(1) ?? null, handles, objects: b, acis: new Map(), info: new Map() };
}

/** R2004 and 2010 on: an encrypted header points to a map of pages, and a map of sections lists each one's pages. */
function sections18(f: DwgFile): Map<string, Uint8Array> {
  const b = f.bytes;
  // the header at 0x80 is XORed with a fixed pseudo-random sequence
  const head = new Uint8Array(0x6c);
  let seed = 1;
  for (let i = 0; i < head.length; i++) {
    seed = (Math.imul(seed, 0x343fd) + 0x269ec3) >>> 0;
    head[i] = b[0x80 + i] ^ ((seed >>> 16) & 0xff);
  }
  if (String.fromCharCode(...head.subarray(0, 11)) !== "AcFssFcAJMB") throw new Error("the drawing's file header is damaged");
  const pageMapAt = u32(head, 0x54) + 0x100;
  const sectionMapId = u32(head, 0x5c);

  // page number -> where the page starts; pages follow one another from 0x100
  const pageMap = systemPage(b, pageMapAt);
  const pages = new Map<number, number>();
  let at = 0x100;
  for (let p = 0; p + 8 <= pageMap.length; ) {
    const number = i32(pageMap, p);
    const size = u32(pageMap, p + 4);
    p += 8;
    if (number >= 0) pages.set(number, at);
    else p += 16; // a gap: parent, left, right, 0
    at += size;
  }
  const mapAt = pages.get(sectionMapId);
  if (mapAt === undefined) throw new Error("the drawing's section map is missing");
  const map = systemPage(b, mapAt);

  const out = new Map<string, Uint8Array>();
  const count = u32(map, 0);
  let p = 0x14;
  for (let s = 0; s < count && p + 0x60 <= map.length; s++) {
    const size = u64(map, p);
    const pageCount = u32(map, p + 8);
    const maxPage = u32(map, p + 12);
    const compressed = u32(map, p + 20) === 2;
    const encrypted = u32(map, p + 28) === 1;
    const name = latin1(map.subarray(p + 32, p + 96));
    p += 96;
    const list: { page: number; size: number; offset: number }[] = [];
    for (let i = 0; i < pageCount && p + 16 <= map.length; i++, p += 16) {
      list.push({ page: u32(map, p), size: u32(map, p + 4), offset: u64(map, p + 8) });
    }
    if (!WANTED.has(name)) continue;
    if (encrypted) throw new Error("the drawing is password protected");
    const data = new Uint8Array(size);
    // the last page can unpack to more than the section's size says, so each page unpacks whole first
    const page = new Uint8Array(maxPage);
    for (const pg of list) {
      const start = pages.get(pg.page);
      if (start === undefined || pg.offset >= size) continue;
      // each data page has a 32-byte header, XORed with a mask from its position
      const mask = (0x4164536b ^ start) >>> 0;
      const compSize = (u32(b, start + 8) ^ mask) >>> 0;
      const n = Math.min(size - pg.offset, maxPage);
      if (compressed) {
        decompress18(b, start + 32, compSize, page);
        data.set(page.subarray(0, n), pg.offset);
      } else {
        data.set(b.subarray(start + 32, start + 32 + Math.min(compSize, n)), pg.offset);
      }
    }
    out.set(name, data);
  }
  return out;
}

const WANTED = new Set(["AcDb:Header", "AcDb:Classes", "AcDb:Handles", "AcDb:AcDbObjects", "AcDb:AcDsPrototype_1b", "AcDb:SummaryInfo", "AcDb:Preview", "AcDb:AppInfo", "AcDb:AuxHeader", "AcDb:AppInfoHistory", "AcDb:RevHistory", "AcDb:Template", "AcDb:FileDepList", "AcDb:ObjFreeSpace", "AcDb:XrefManifest"]);

/**
 * The save count, times, handle seed, $MEASUREMENT, file list, free-space record and xref manifest of a drawing, from
 * AcDb:AuxHeader, AcDb:Template, AcDb:FileDepList, AcDb:ObjFreeSpace and AcDb:XrefManifest (see dwgFileSections.ts). Each field is left out when its section is missing or does not read.
 */
function settingsOf(sections: ReadonlyMap<string, Uint8Array>, v: number): Partial<DwgFileInfo> {
  const out: { saves?: number; created?: string; updated?: string; handleSeed?: number; measurement?: number; dependencies?: readonly DwgFileDep[]; freeSpace?: DwgObjFreeSpace; xrefManifest?: DwgXrefManifest } = {};
  const aux = sections.get("AcDb:AuxHeader");
  const times = aux ? auxTimesOf(aux) : undefined;
  if (times) {
    out.saves = times.saves;
    out.created = times.created;
    out.updated = times.updated;
    out.handleSeed = times.handleSeed;
  }
  const template = sections.get("AcDb:Template");
  const measurement = template ? templateMeasurement(template) : undefined;
  if (measurement !== undefined) out.measurement = measurement;
  const list = sections.get("AcDb:FileDepList");
  const dependencies = list ? fileDepsOf(list, v) : undefined;
  if (dependencies) out.dependencies = dependencies;
  const free = sections.get("AcDb:ObjFreeSpace");
  const freeSpace = free ? objFreeSpaceOf(free) : undefined;
  if (freeSpace) out.freeSpace = freeSpace;
  const manifest = sections.get("AcDb:XrefManifest");
  const xrefManifest = manifest ? xrefManifestOf(manifest) : undefined;
  if (xrefManifest) out.xrefManifest = xrefManifest;
  return out;
}

/**
 * The summary, preview and app info sections, read as ACadSharp reads them. Each is only read when its
 * section is there and its layout is one this reader knows; a section that does not parse leaves its
 * field out rather than failing the drawing.
 */
function infoOf(sections: ReadonlyMap<string, Uint8Array>, v: number): DwgInfo {
  const out: { summary?: DwgSummary; preview?: DwgPreview; appInfo?: DwgAppInfo; info?: DwgFileInfo } = {};
  try {
    out.info = fileInfoOf(sections.get("AcDb:AuxHeader"), sections.get("AcDb:AppInfoHistory"), sections.get("AcDb:RevHistory"));
  } catch {
    // a history that does not read is left out
  }
  try {
    const settings = settingsOf(sections, v);
    if (Object.keys(settings).length > 0) out.info = { savedBy: [], revision: [], ...out.info, ...settings };
  } catch {
    // settings that do not read are left out
  }
  const summary = sections.get("AcDb:SummaryInfo");
  const preview = sections.get("AcDb:Preview");
  const appInfo = sections.get("AcDb:AppInfo");
  try {
    if (summary) {
      const cur = { pos: 0 };
      const t = (): string => infoText(summary, cur, v);
      out.summary = { title: t(), subject: t(), author: t(), keywords: t(), comments: t(), lastSavedBy: t(), revisionNumber: t(), hyperlinkBase: t() };
    }
  } catch {
    // a summary that does not read is left out
  }
  try {
    if (preview) out.preview = previewOf(preview) ?? undefined;
  } catch {
    // a preview that does not read is left out
  }
  try {
    // from R2007 the app info holds its name, version and (from R2010) comment and product XML, each a text with 16 check bytes between
    if (appInfo && v >= 1021) {
      const cur = { pos: 4 };
      const name = infoText(appInfo, cur, v);
      cur.pos += 4 + 16;
      const version = infoText(appInfo, cur, v);
      cur.pos += 16;
      let comment = "";
      let product = "";
      if (v >= 1024) {
        comment = infoText(appInfo, cur, v);
        cur.pos += 16;
        product = infoText(appInfo, cur, v);
      }
      out.appInfo = { name, version, comment, product };
    }
  } catch {
    // an app info that does not read is left out
  }
  return out;
}

/**
 * The release families of the header's version codes (AcDb:AuxHeader's RS at 3). A code covers every release that
 * writes it: 31 is saved by AutoCAD 2013 to 2017, and 33 by 2018 and every release after it (a 2025 save has 33 too).
 */
const HEADER_RELEASES: Readonly<Record<number, string>> = { 19: "R13", 21: "R14", 23: "2000 to 2002", 25: "2004 to 2006", 27: "2007 to 2009", 29: "2010 to 2012", 31: "2013 to 2017", 33: "2018 or later" };

/**
 * The file's history sections (see DwgFileInfo). AcDb:AuxHeader gives the release code (RS at 3) and the maintenance
 * version (RS at 5). AcDb:AppInfoHistory is a list of save records, each an XML property set in UTF-16 with the
 * product (property 258), the build (259) and the save time (10); a record without a product is skipped (the file's
 * other properties, such as who saved it, are not kept). AcDb:RevHistory holds up to four 32-bit words.
 */
export function fileInfoOf(aux: Uint8Array | undefined, history: Uint8Array | undefined, rev: Uint8Array | undefined): DwgFileInfo {
  const savedBy: DwgSavedBy[] = [];
  if (history) {
    const text = utf16(history);
    for (const m of text.matchAll(/<prop_set\b[^>]*>[\s\S]*?<\/prop_set>/g)) {
      const set = m[0];
      const product = /<prop id="258"><string>([^<]*)<\/string>/.exec(set)?.[1];
      if (product === undefined) continue;
      const build = /<prop id="259"><string>([^<]*)<\/string>/.exec(set)?.[1] ?? "";
      const saved = /<prop id="10"><datetime>([^<]*)<\/datetime>/.exec(set)?.[1] ?? "";
      savedBy.push({ product, build, saved });
    }
  }
  const revision: number[] = [];
  if (rev) for (let k = 0; k + 4 <= rev.length && k < 16; k += 4) revision.push(u32(rev, k));
  const out: { headerRelease?: string; headerMaintenance?: number; savedBy: DwgSavedBy[]; revision: number[] } = { savedBy, revision };
  if (aux && aux.length >= 7) {
    const code = u16(aux, 3);
    out.headerRelease = HEADER_RELEASES[code] ?? `code ${code}`;
    out.headerMaintenance = u16(aux, 5);
  }
  return out;
}

/** A text in a summary or app info section: a 16-bit count (of bytes before R2007, of characters from it) then the text. */
function infoText(b: Uint8Array, cur: { pos: number }, v: number): string {
  if (cur.pos + 2 > b.length) throw new RangeError("a section text runs past its end");
  const n = u16(b, cur.pos);
  cur.pos += 2;
  if (n === 0) return "";
  if (v < 1021) {
    if (cur.pos + n > b.length) throw new RangeError("a section text runs past its end");
    const text = WINDOWS_1252.decode(b.subarray(cur.pos, cur.pos + n));
    cur.pos += n;
    return text.replace(/\0/g, "");
  }
  if (cur.pos + 2 * n > b.length) throw new RangeError("a section text runs past its end");
  const text = utf16(b.subarray(cur.pos, cur.pos + 2 * n));
  cur.pos += 2 * n;
  return text.replace(/\0/g, "");
}

/**
 * The thumbnail: a 16-byte start mark, the overall size, then a count of pictures, each with its code, its
 * start and its size; the pictures follow in that order. Code 2 is a BMP, 3 a WMF and 6 a PNG, and code 1
 * is a header the pictures share. The first picture of a kind that is shown is kept.
 */
function previewOf(b: Uint8Array): DwgPreview | null {
  let p = 16 + 4;
  const count = b[p];
  p += 1;
  const images: { code: number; size: number }[] = [];
  for (let i = 0; i < count; i++) {
    const code = b[p];
    images.push({ code, size: u32(b, p + 5) });
    p += 9;
  }
  for (const im of images) {
    const bytes = b.subarray(p, p + im.size);
    p += im.size;
    if (im.code === 2) return { kind: "bmp", bytes };
    if (im.code === 3) return { kind: "wmf", bytes };
    if (im.code === 6) return { kind: "png", bytes };
  }
  return null;
}

/** A system page of an R2004 file (the page map or the section map): a 20-byte header and compressed data. */
function systemPage(b: Uint8Array, at: number): Uint8Array {
  const size = u32(b, at + 4);
  const compSize = u32(b, at + 8);
  const out = new Uint8Array(size);
  decompress18(b, at + 20, compSize, out);
  return out;
}

/**
 * R2007: the header at 0x80 and every page are interleaved Reed-Solomon blocks (read here without
 * the correction) of data compressed in a scheme of their own, and the maps count from 0x480.
 */
function sections21(f: DwgFile): Map<string, Uint8Array> {
  const b = f.bytes;
  const decoded = new Uint8Array(3 * 239);
  deinterleave(b.subarray(0x80, 0x80 + 0x400), decoded, 3, 239);
  const comprLen = i32(decoded, 24);
  const meta = new Uint8Array(0x110);
  if (comprLen > 0) decompress21(decoded, 32, comprLen, meta);
  else meta.set(decoded.subarray(32, 32 + Math.min(0x110, -comprLen)));
  const field = (at: number): number => u64(meta, at);

  // page id -> offset from 0x480 and size
  const pageMap = systemPage21(b, field(0x38), field(0x50), field(0x58), field(0x18), 239);
  const pages = new Map<number, { offset: number; size: number }>();
  let offset = 0;
  for (let p = 0; p + 16 <= pageMap.length; p += 16) {
    const size = u64(pageMap, p);
    pages.set(Math.abs(i64(pageMap, p + 8)), { offset, size });
    offset += size;
  }
  const mapPage = pages.get(field(0xc0));
  if (!mapPage) throw new Error("the drawing's section map is missing");
  const map = systemPage21(b, mapPage.offset, field(0xb0), field(0xc8), field(0xd8), 239);

  const out = new Map<string, Uint8Array>();
  for (let p = 0; p + 64 <= map.length; ) {
    const size = u64(map, p);
    const encoding = u64(map, p + 0x30);
    const nameLength = u64(map, p + 0x20);
    const pageCount = u64(map, p + 0x38);
    p += 64;
    const name = utf16(map.subarray(p, p + nameLength)).replace(/\0/g, "");
    p += nameLength;
    const list: { offset: number; id: number; full: number; comp: number }[] = [];
    for (let i = 0; i < pageCount && p + 56 <= map.length; i++, p += 56) {
      list.push({ offset: u64(map, p), id: u64(map, p + 16), full: u64(map, p + 24), comp: u64(map, p + 32) });
    }
    if (!WANTED.has(name)) continue;
    const data = new Uint8Array(size);
    for (const pg of list) {
      const where = pages.get(pg.id);
      if (!where || pg.offset >= size) continue;
      let raw = b.subarray(0x480 + where.offset, 0x480 + where.offset + where.size);
      if (encoding === 4) {
        const blocks = Math.ceil(alignTo8(pg.comp) / 251);
        const plain = new Uint8Array(blocks * 251);
        deinterleave(raw, plain, blocks, 251);
        raw = plain;
      }
      const dest = data.subarray(pg.offset, Math.min(size, pg.offset + pg.full));
      if (pg.comp !== pg.full) decompress21(raw, 0, pg.comp, dest);
      else dest.set(raw.subarray(0, dest.length));
    }
    out.set(name, data);
  }
  return out;
}

/** An R2007 system page: Reed-Solomon blocks of `block` bytes holding `comp` compressed bytes, `factor` times over. */
function systemPage21(b: Uint8Array, offset: number, comp: number, full: number, factor: number, block: number): Uint8Array {
  const total = alignTo8(comp) * factor;
  const blocks = Math.ceil(total / block);
  const plain = new Uint8Array(total);
  deinterleave(b.subarray(0x480 + offset, 0x480 + offset + blocks * 255), plain, blocks, block);
  const out = new Uint8Array(full);
  decompress21(plain, 0, comp, out);
  return out;
}

function alignTo8(n: number): number {
  return Math.floor((n + 7) / 8) * 8;
}

/** Undoes the interleaving of Reed-Solomon (255, k) blocks: byte j of block i is at i + j * blocks. */
function deinterleave(src: Uint8Array, out: Uint8Array, blocks: number, block: number): void {
  let o = 0;
  for (let i = 0; i < blocks && o < out.length; i++) {
    const n = Math.min(block, out.length - o);
    for (let j = 0, s = i; j < n; j++, s += blocks) out[o++] = src[s] ?? 0;
  }
}

// ---- decompression -----------------------------------------------------------------

/** The LZ77 variant of R2004 and 2010 on, from src[at] for `size` bytes into out. */
export function decompress18(src: Uint8Array, at: number, size: number, out: Uint8Array): void {
  let i = at;
  // the data ends at the page's size or at the bytes there are, whichever is first: past it the stream reads as its end code
  const end = Math.min(at + size, src.length);
  let o = 0;
  const next = (): number => (i < end ? src[i++] : 0x11);
  const literal = (n: number): number => {
    if (o + n > out.length || i + n > end) throw new Error("a compressed page runs past its end");
    out.set(src.subarray(i, i + n), o);
    i += n;
    o += n;
    return next();
  };
  // a length with an escape: a zero byte adds 0xFF, the first non-zero byte ends it
  const longCount = (low: number, bits: number): number => {
    if (low !== 0) return low;
    let n = bits;
    let b = next();
    while (b === 0 && i < end) {
      n += 0xff;
      b = next();
    }
    return n + b;
  };
  let op = next();
  if (op > 0x11) op = literal(op - 17);
  if ((op & 0xf0) === 0) op = literal(longCount(op & 0x0f, 0x0f) + 3);
  while (op !== 0x11) {
    let count: number;
    let offset: number;
    let lit: number;
    if (op < 0x10 || op >= 0x40) {
      count = (op >> 4) - 1;
      const op2 = next();
      offset = (((op >> 2) & 3) | (op2 << 2)) + 1;
      lit = op & 3;
    } else if (op < 0x20) {
      count = longCount(op & 7, 7) + 2;
      const b1 = next();
      offset = ((op & 8) << 11) + ((b1 >> 2) | (next() << 6)) + 0x4000;
      lit = b1 & 3;
    } else {
      count = longCount(op & 0x1f, 0x1f) + 2;
      const b1 = next();
      offset = ((b1 >> 2) | (next() << 6)) + 1;
      lit = b1 & 3;
    }
    if (offset > o || o + count > out.length) throw new Error("a compressed page points outside itself");
    for (let k = 0; k < count; k++, o++) out[o] = out[o - offset];
    if (lit === 0) {
      op = next();
      if ((op & 0xf0) === 0) op = literal(longCount(op & 0x0f, 0x0f) + 3);
    } else {
      op = literal(lit);
    }
  }
}

/**
 * How R2007 copies a literal run's last bytes (the run goes in blocks of 32, each with its quarters
 * reversed): for each length below 32, pieces of [source offset, destination offset, length]. A
 * piece of 1 to 3 bytes is copied back to front; 4 and 8 in order; 16 as its two halves swapped.
 */
const TAIL_COPIES: readonly (readonly (readonly [number, number, number])[])[] = [
  [],
  [[0, 0, 1]],
  [[0, 0, 2]],
  [[0, 0, 3]],
  [[0, 0, 4]],
  [[4, 0, 1], [0, 1, 4]],
  [[5, 0, 1], [1, 1, 4], [0, 5, 1]],
  [[5, 0, 2], [1, 2, 4], [0, 6, 1]],
  [[0, 0, 8]],
  [[8, 0, 1], [0, 1, 8]],
  [[9, 0, 1], [1, 1, 8], [0, 9, 1]],
  [[9, 0, 2], [1, 2, 8], [0, 10, 1]],
  [[8, 0, 4], [0, 4, 8]],
  [[12, 0, 1], [8, 1, 4], [0, 5, 8]],
  [[13, 0, 1], [9, 1, 4], [1, 5, 8], [0, 13, 1]],
  [[13, 0, 2], [9, 2, 4], [1, 6, 8], [0, 14, 1]],
  [[0, 0, 16]],
  [[9, 0, 8], [8, 8, 1], [0, 9, 8]],
  [[17, 0, 1], [1, 1, 16], [0, 17, 1]],
  [[16, 0, 3], [0, 3, 16]],
  [[16, 0, 4], [8, 4, 8], [0, 12, 8]],
  [[20, 0, 1], [16, 1, 4], [8, 5, 8], [0, 13, 8]],
  [[20, 0, 2], [16, 2, 4], [8, 6, 8], [0, 14, 8]],
  [[20, 0, 3], [16, 3, 4], [8, 7, 8], [0, 15, 8]],
  [[16, 0, 8], [0, 8, 16]],
  [[17, 0, 8], [16, 8, 1], [0, 9, 16]],
  [[25, 0, 1], [17, 1, 8], [16, 9, 1], [0, 10, 16]],
  [[25, 0, 2], [17, 2, 8], [16, 10, 1], [0, 11, 16]],
  [[24, 0, 4], [16, 4, 8], [8, 12, 8], [0, 20, 8]],
  [[28, 0, 1], [24, 1, 4], [16, 5, 8], [8, 13, 8], [0, 21, 8]],
  [[28, 0, 2], [24, 2, 4], [16, 6, 8], [8, 14, 8], [0, 22, 8]],
  [[30, 0, 1], [26, 1, 4], [18, 5, 8], [10, 13, 8], [2, 21, 8], [0, 29, 2]],
];

/** One piece of an R2007 literal copy (see TAIL_COPIES). */
function copyPiece(src: Uint8Array, s: number, out: Uint8Array, d: number, n: number): void {
  if (n <= 3) {
    for (let k = 0; k < n; k++) out[d + k] = src[s + n - 1 - k];
  } else if (n === 16) {
    out.set(src.subarray(s + 8, s + 16), d);
    out.set(src.subarray(s, s + 8), d + 8);
  } else {
    out.set(src.subarray(s, s + n), d);
  }
}

/** The compression of R2007 files, from src[at] for `size` bytes into out. */
export function decompress21(src: Uint8Array, at: number, size: number, out: Uint8Array): void {
  let i = at;
  // the data ends at the page's size or at the bytes there are, whichever is first; a read past it means the page is damaged
  const end = Math.min(at + size, src.length);
  const byteAt = (k: number): number => {
    if (k >= end) throw new Error("a compressed page runs past its end");
    return src[k];
  };
  let o = 0;
  if (at + 1 >= end) return;
  let op = src[i++];
  let len = 0;
  let back = 0;
  if ((op & 0xf0) === 0x20) {
    i += 3;
    len = byteAt(i - 1) & 7;
  }
  const instruction = (): void => {
    switch (op >> 4) {
      case 0:
        len = (op & 0x0f) + 0x13;
        back = byteAt(i++);
        op = byteAt(i++);
        len += (op >> 3) & 0x10;
        back += ((op & 0x78) << 5) + 1;
        break;
      case 1:
        len = (op & 0x0f) + 3;
        back = byteAt(i++);
        op = byteAt(i++);
        back += ((op & 0xf8) << 5) + 1;
        break;
      case 2:
        back = byteAt(i) | (byteAt(i + 1) << 8);
        i += 2;
        len = op & 7;
        if ((op & 8) === 0) {
          op = byteAt(i++);
          len += op & 0xf8;
        } else {
          back++;
          len += byteAt(i++) << 3;
          op = byteAt(i++);
          len += ((op & 0xf8) << 8) + 0x100;
        }
        break;
      default:
        len = op >> 4;
        back = op & 0x0f;
        op = byteAt(i++);
        back += ((op & 0xf8) << 1) + 1;
    }
  };
  while (i < end) {
    // a literal run
    if (len === 0) {
      len = op + 8;
      if (len === 0x17) {
        let n = byteAt(i++);
        len += n;
        if (n === 0xff) {
          do {
            n = byteAt(i) | (byteAt(i + 1) << 8);
            i += 2;
            len += n;
          } while (n === 0xffff);
        }
      }
    }
    if (o + len > out.length || i + len > src.length) throw new Error("a compressed page runs past its end");
    let s = i;
    let d = o;
    let left = len;
    for (; left >= 32; left -= 32, s += 32, d += 32) {
      for (const [from, to] of [[24, 0], [28, 4], [16, 8], [20, 12], [8, 16], [12, 20], [0, 24], [4, 28]]) {
        out.set(src.subarray(s + from, s + from + 4), d + to);
      }
    }
    for (const [from, to, n] of TAIL_COPIES[left]) copyPiece(src, s + from, out, d + to, n);
    i += len;
    o += len;
    if (i >= end) break;
    // then copies from earlier output, as long as the instructions run on
    len = 0;
    op = byteAt(i++);
    instruction();
    for (;;) {
      if (back > o || o + len > out.length) throw new Error("a compressed page points outside itself");
      for (let k = 0; k < len; k++, o++) out[o] = out[o - back];
      len = op & 7;
      if (len !== 0 || i >= end) break;
      op = byteAt(i++);
      if (op >> 4 === 0) break;
      if (op >> 4 === 15) op &= 15;
      instruction();
    }
  }
}

// ---- the bit stream ----------------------------------------------------------------

const scratch = new DataView(new ArrayBuffer(8));

/** A reader over a DWG bit stream, from bit `pos` of `buf`. Past the end it reads zeros. */
export class Bits {
  constructor(
    readonly buf: Uint8Array,
    public pos: number,
    readonly f: DwgFile,
  ) {}

  bit(): number {
    const p = this.pos++;
    return (this.buf[p >> 3] >> (7 - (p & 7))) & 1;
  }

  /** BB: two bits */
  bb(): number {
    return (this.bit() << 1) | this.bit();
  }

  /** RC: a raw byte */
  byte(): number {
    const p = this.pos;
    this.pos += 8;
    const i = p >> 3;
    const s = p & 7;
    return s === 0 ? (this.buf[i] ?? 0) : (((this.buf[i] ?? 0) << s) | ((this.buf[i + 1] ?? 0) >> (8 - s))) & 0xff;
  }

  /** RS: a raw signed short */
  rs(): number {
    const lo = this.byte();
    return ((this.byte() << 24) >> 16) | lo;
  }

  /** RL: a raw signed long */
  rl(): number {
    const b0 = this.byte();
    const b1 = this.byte();
    const b2 = this.byte();
    return b0 | (b1 << 8) | (b2 << 16) | (this.byte() << 24);
  }

  /** RD: a raw double */
  rd(): number {
    for (let k = 0; k < 8; k++) scratch.setUint8(k, this.byte());
    return scratch.getFloat64(0, true);
  }

  /** BS: a bit short */
  bs(): number {
    switch (this.bb()) {
      case 0:
        return this.rs();
      case 1:
        return this.byte();
      case 2:
        return 0;
      default:
        return 256;
    }
  }

  /** BL: a bit long */
  bl(): number {
    switch (this.bb()) {
      case 0:
        return this.rl();
      case 1:
        return this.byte();
      default:
        return 0;
    }
  }

  /** BLL: a length in three bits and that many bytes */
  bll(): number {
    const n = (this.bit() << 2) | (this.bit() << 1) | this.bit();
    let v = 0;
    for (let k = 0; k < n; k++) v += this.byte() * 2 ** (8 * k);
    return v;
  }

  /** BD: a bit double */
  bd(): number {
    switch (this.bb()) {
      case 0:
        return this.rd();
      case 1:
        return 1;
      default:
        return 0;
    }
  }

  /** DD: a double stored as a change to a default */
  dd(def: number): number {
    const code = this.bb();
    if (code === 0) return def;
    if (code === 3) return this.rd();
    // 01: four bytes replace the default's first four; 10: two replace its fifth and sixth, then four the first four
    scratch.setFloat64(0, def, true);
    if (code === 2) {
      scratch.setUint8(4, this.byte());
      scratch.setUint8(5, this.byte());
    }
    for (let k = 0; k < 4; k++) scratch.setUint8(k, this.byte());
    return scratch.getFloat64(0, true);
  }

  /** 2RD: a point of two raw doubles */
  rd2(): Pt {
    return { x: this.rd(), y: this.rd() };
  }

  bd3(): { x: number; y: number; z: number } {
    return { x: this.bd(), y: this.bd(), z: this.bd() };
  }

  /** BT: thickness, a single bit for zero from R2000 */
  bt(): number {
    return this.f.v >= 1015 && this.bit() ? 0 : this.bd();
  }

  /** BE: extrusion, a single bit for 0,0,1 from R2000 */
  be(): { x: number; y: number; z: number } {
    return this.f.v >= 1015 && this.bit() ? { x: 0, y: 0, z: 1 } : this.bd3();
  }

  /** MC: a modular char, unsigned */
  mc(): number {
    let v = 0;
    for (let shift = 0; shift < 63; shift += 7) {
      const b = this.byte();
      v += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) break;
    }
    return v;
  }

  /** MS: a modular short */
  ms(): number {
    let v = 0;
    for (let shift = 0; shift < 60; shift += 15) {
      const lo = this.byte();
      const hi = this.byte();
      v += (lo | ((hi & 0x7f) << 8)) * 2 ** shift;
      if ((hi & 0x80) === 0) break;
    }
    return v;
  }

  /** OT: the object type of R2010 on */
  ot(): number {
    switch (this.bb()) {
      case 0:
        return this.byte();
      case 1:
        return 0x1f0 + this.byte();
      default:
        return this.rs() & 0xffff;
    }
  }

  /** H: a handle reference, made absolute against `ref` (the object's own handle) */
  handle(ref = 0): number {
    const form = this.byte();
    const code = form >> 4;
    let n = 0;
    for (let k = form & 0x0f; k > 0; k--) n = n * 256 + this.byte();
    switch (code) {
      case 6:
        return ref + 1;
      case 8:
        return ref - 1;
      case 0x0a:
        return ref + n;
      case 0x0c:
        return ref - n;
      default:
        if (code > 5) throw new Error("a handle has an unknown code");
        return n;
    }
  }

  /** TV before R2007: a length and that many bytes in the drawing's code page */
  tv(): string {
    const n = this.bs();
    if (n <= 0) return "";
    this.room(n * 8);
    const bytes = new Uint8Array(n);
    for (let k = 0; k < n; k++) bytes[k] = this.byte();
    return this.f.decoder.decode(bytes).replace(/\0+$/, "");
  }

  /** TU from R2007: a length and that many UTF-16 characters */
  tu(): string {
    const n = this.bs();
    if (n <= 0) return "";
    this.room(n * 16);
    let s = "";
    for (let k = 0; k < n; k++) {
      const lo = this.byte();
      s += String.fromCharCode(lo | (this.byte() << 8));
    }
    return s.replace(/\0+$/, "");
  }

  /** Throws unless `bits` more bits are left, so a damaged count cannot run on past the data. */
  room(bits: number): void {
    if (!(bits >= 0) || this.pos + bits > this.buf.length * 8) throw new Error("an object runs past its data");
  }
}

/**
 * The string stream of R2007 on: a flag bit just before an object's (or section's) handles says
 * whether the object has strings, and the 16 bits before it (32 for a long one) give their size
 * in bits, ending at that size field. Null when there are none.
 */
function stringStream(buf: Uint8Array, flagPos: number, f: DwgFile): Bits | null {
  const r = new Bits(buf, flagPos, f);
  if (!r.bit()) return null;
  let p = flagPos - 16;
  r.pos = p;
  let size = r.rs() & 0xffff;
  if ((size & 0x8000) !== 0) {
    p -= 16;
    r.pos = p;
    size = (size & 0x7fff) + (r.rs() & 0xffff) * 0x8000;
  }
  return new Bits(buf, p - size, f);
}

/**
 * The header variables of a header section (the bytes from its beginning sentinel) for release `v`, read
 * as the reader reads them. For the checks, which build sections bit by bit; the file path is `headerOf`.
 */
export function headerVariablesOf(v: number, sec: Uint8Array, maint = 0): { variables: ReadonlyMap<string, DwgHeaderValue>; endBit: number } {
  const h = headerOf({ bytes: sec, v, maint, decoder: WINDOWS_1252 }, sec);
  return { variables: h.variables, endBit: h.endBit };
}

/** For the checks: the header of a DWG file as the reader reads it (its variables and where the reader stopped). */
export function dwgHeaderOf(bytes: Uint8Array): { variables: ReadonlyMap<string, DwgHeaderValue>; endBit: number; section: Uint8Array; version: number } {
  const code = String.fromCharCode(...bytes.subarray(0, 6));
  const f = fileOf(bytes, code);
  const sec = sectionsOf(f).header;
  if (!sec) throw new Error("no header section");
  const h = headerOf(f, sec);
  return { variables: h.variables, endBit: h.endBit, section: h.section, version: f.v };
}

// ---- the header, the classes and the object map -----------------------------------------

/**
 * The header variables the drawing is read with: $INSUNITS (0 before R2000), $LTSCALE, and every
 * variable the header holds, by ODA's name (see dwgHeader.ts). From R2007 the text and the handles are
 * not in the data stream the reader reads, so those variables are absent from `variables`, except
 * the text, which is read from the string stream.
 */
export interface Header {
  insunits: number;
  ltscale: number;
  readonly variables: Map<string, DwgHeaderValue>;
  /** the bit where the last item ends, and the section (for the checks: the CRC and the end sentinel follow it) */
  endBit: number;
  section: Uint8Array;
}

export function headerOf(f: DwgFile, sec: Uint8Array): Header {
  const out: Header = { insunits: 0, ltscale: 1, variables: new Map(), endBit: 0, section: sec };
  try {
    readHeader(f, sec, out);
  } catch {
    // what was read before the damage stands
  }
  return out;
}

function readHeader(f: DwgFile, sec: Uint8Array, out: Header): void {
  const v = f.v;
  const m = new Bits(sec, 16 * 8, f);
  m.rl(); // the section's size
  if ((v >= 1024 && f.maint > 3) || v >= 1032) m.rl(); // an extra long before R2018's layout and from R2018
  const late = v >= 1021;
  // from R2007 the first data item is the size of the data stream in bits, which places the string stream's flag bit
  let strings: Bits | null = null;
  let dataSizeAt = -1;
  if (late) {
    dataSizeAt = m.pos;
    const bits = m.rl();
    strings = stringStream(sec, dataSizeAt + bits - 1, f);
  }
  const set = (name: string, value: DwgHeaderValue): void => void out.variables.set(name, value);
  // text: the data stream before R2007, the string stream from it (in the order the items are read)
  const text = (): string => (late ? (strings ? strings.tu() : "") : m.tv());
  // CMC: an index, and from R2004 a flagged colour, a flag byte and a book name and a name. From R2004
  // the BS index is 0 and the colour's top byte says what it is, as for an entity (cmcColor): 0xC0 by
  // layer (256), 0xC1 by block (0), 0xC3 an index in the low byte; a true colour (0xC2) keeps the BS.
  const cmc = (): number => {
    const index = m.bs();
    if (v < 1018) return index;
    const value = m.bl() >>> 0;
    const named = m.byte();
    if ((named & 1) !== 0) text();
    if ((named & 2) !== 0) text();
    const kind = value >>> 24;
    return kind === 0xc0 ? 256 : kind === 0xc1 ? 0 : kind === 0xc3 ? value & 0xff : index;
  };
  if (v >= 1027) set("REQUIREDVERSIONS", m.bll()); // R2013 on: a length and bytes, read only
  let cpsnType = 0;
  for (const item of headerItemsFor(v)) {
    // from R2007 the text and handles are in streams of their own; HANDSEED is the one handle in the data stream
    const inData = !late || item.name === "HANDSEED";
    switch (item.kind) {
      case "B":
        set(item.name, m.bit());
        break;
      case "BS": {
        const n = m.bs();
        if (item.name === "CEPSNTYPE") cpsnType = n;
        set(item.name, n);
        break;
      }
      case "BL":
        set(item.name, m.bl());
        break;
      case "BD":
        set(item.name, m.bd());
        break;
      case "RC":
        set(item.name, m.byte());
        break;
      case "3BD":
        set(item.name, m.bd3());
        break;
      case "2RD":
        set(item.name, m.rd2());
        break;
      case "TV":
      case "T":
        set(item.name, text());
        break;
      case "H":
        // CPSNID is there only when CEPSNTYPE is 3
        if (item.name === "CPSNID_IF_CEPSNTYPE_3") {
          if (cpsnType === 3 && inData) set("CPSNID", m.handle());
        } else if (inData) {
          set(item.name, m.handle());
        }
        break;
      case "CMC":
        set(item.name, cmc());
        break;
    }
  }
  // from R2007 the object handles are in a stream of their own after the data stream (dwgR2007Handles.ts); a damaged
  // stream leaves them out, as the data stream's reading left them out before
  if (late) {
    try {
      for (const [name, value] of r2007HeaderHandles(sec, cpsnType, v, dataSizeAt).handles) set(name, value);
    } catch {
      // the variables read from the data stream stand
    }
  }
  const insunits = out.variables.get("INSUNITS");
  if (typeof insunits === "number" && insunits >= 0 && insunits <= 24) out.insunits = insunits;
  out.endBit = m.pos;
  const ltscale = out.variables.get("LTSCALE");
  if (typeof ltscale === "number" && ltscale > 0 && Number.isFinite(ltscale)) out.ltscale = ltscale;
}

interface DwgClass {
  /** its DXF name, upper case */
  readonly name: string;
  /** true for a class of entities, false for other objects */
  readonly entity: boolean;
}

/** The classes section: the object types numbered from 500, by number. A damaged one gives what was read. */
export function classesOf(f: DwgFile, sec: Uint8Array): Map<number, DwgClass> {
  const out = new Map<number, DwgClass>();
  const v = f.v;
  try {
    const r = new Bits(sec, 16 * 8, f);
    let end = (20 + r.rl()) * 8;
    if ((v >= 1024 && f.maint > 3) || v > 1027) r.rl();
    let t: Bits | null = null;
    if (v >= 1021) {
      const flagPos = r.pos + r.rl() - 1;
      t = stringStream(sec, flagPos, f);
      end = t ? t.pos : flagPos;
    }
    if (v >= 1018) {
      r.bs(); // the highest class number
      r.byte();
      r.byte();
      r.bit();
    }
    const tv = (): string => (v >= 1021 ? (t ? t.tu() : "") : r.tv());
    while (r.pos + 32 < end) {
      const number = r.bs();
      r.bs(); // proxy flags
      tv(); // application
      tv(); // C++ class
      const name = tv();
      r.bit(); // was a zombie
      const item = r.bs();
      // from R2004: the instance count, versions and two unknowns
      if (v >= 1018) for (let k = 0; k < 5; k++) r.bl();
      out.set(number, { name: name.toUpperCase(), entity: item === 0x1f2 });
    }
  } catch {
    // the classes read so far stand
  }
  return out;
}

/**
 * The object map: each object's handle and where it starts, in handle order. It comes in runs of
 * at most 2032 bytes, each a big-endian size, pairs of offsets from the previous handle and place,
 * and a CRC.
 */
export function objectMap(sec: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  let p = 0;
  while (p + 2 <= sec.length) {
    const size = (sec[p] << 8) | sec[p + 1];
    if (size <= 2) break;
    const end = Math.min(sec.length, p + size);
    let q = p + 2;
    let handle = 0;
    let at = 0;
    while (q < end) {
      // the handle step is unsigned; the place step's last byte carries a sign in its 0x40 bit
      let step = 0;
      for (let shift = 0; q < end; shift += 7) {
        const b = sec[q++];
        step += (b & 0x7f) * 2 ** shift;
        if ((b & 0x80) === 0) break;
      }
      let move = 0;
      for (let shift = 0; q < end; shift += 7) {
        const b = sec[q++];
        if ((b & 0x80) !== 0) {
          move += (b & 0x7f) * 2 ** shift;
          continue;
        }
        move += (b & 0x3f) * 2 ** shift;
        if ((b & 0x40) !== 0) move = -move;
        break;
      }
      handle += step;
      at += move;
      if (step > 0) out.push([handle, at]);
    }
    p += size + 2;
  }
  return out;
}

// ---- the objects -------------------------------------------------------------------

/** An entity decoded into DXF group codes, before its layer, block and children are tied in. */
interface Rec {
  readonly handle: number;
  /** its DXF type: "LINE", "POLYLINE", "VERTEX", ... */
  readonly type: string;
  readonly pairs: Pair[];
  /** 0 when it belongs to an owner (a block, a polyline, an insert), 1 in paper space, 2 in model space */
  readonly mode: number;
  readonly owner: number;
  /** its layer's handle */
  readonly layer: number;
  /** the block an INSERT or DIMENSION draws, by its block header's handle; 0 for none */
  readonly ref: number;
  /** its line type's handle, or BY_LAYER, BY_BLOCK or CONTINUOUS */
  readonly lineType: number;
  /** a solid, region or body's ACIS data (see Entry.data) */
  readonly data?: Uint8Array;
  /** its extension dictionary's handle; 0 for none */
  readonly xdic: number;
  /** a text's style, by the STYLE's handle; 0 for none */
  readonly style?: number;
  /** the extended data the entity carries, in the order the file gives it (see Eed) */
  readonly eed?: readonly Eed[];
}

/** One application's extended data on an entity: its APPID handle and the values as DXF XDATA groups (1000 to 1071). */
interface Eed {
  readonly app: number;
  readonly pairs: Pair[];
}

/** A GROUP object as the file keeps it: its description, whether it is unnamed and selectable, and its member handles. */
interface DwgGroup {
  readonly description: string;
  readonly unnamed: boolean;
  readonly selectable: boolean;
  readonly members: readonly number[];
}

const BY_LAYER = -1;
const BY_BLOCK = -2;
const CONTINUOUS = -3;

/** A LAYER record: its name and how what is on it draws. */
interface DwgLayer {
  readonly name: string;
  /** 0xRRGGBB */
  readonly color: number;
  /** its line type's handle, 0 for none */
  readonly lineType: number;
  /** hundredths of a millimetre; negative for the default */
  readonly weight: number;
  readonly shown: boolean;
  /** the index colour it was given, absent for a true colour */
  readonly index?: number;
  /** the handle of the MATERIAL it names (R2007 on), absent when none */
  readonly material?: number;
}

/** A STYLE record: a text style's name, font file, width factor, oblique angle (degrees) and fixed height (0 when none). */
interface DwgStyle {
  readonly name: string;
  readonly font: string;
  readonly widthFactor: number;
  readonly oblique: number;
  readonly height: number;
}

interface BlockHeader {
  readonly name: string;
  /** from R2004: the handles of the objects it owns, in the order the file lists them */
  readonly owned: readonly number[];
  readonly base: Pt;
  /** the base point's z */
  readonly baseZ: number;
  /** an external reference, whose objects are in another file */
  readonly xref: boolean;
  /** an overlay: an xref that is not shown inside another xref */
  readonly overlay: boolean;
  /** an xref's file, as the drawing gives it; empty for other blocks */
  readonly path: string;
  /** R13 to R2000: the block's first and last entity, which start its chain of next links; 0 for none */
  readonly first: number;
  readonly last: number;
}

export interface Db {
  readonly recs: Rec[];
  readonly blocks: Map<number, BlockHeader>;
  readonly layers: Map<number, DwgLayer>;
  /** the extended data of each table record that has any (LAYER, STYLE, LTYPE, VIEW, UCS, VPORT, APPID, BLOCK_HEADER), by handle, with its table and name */
  readonly tableEed: Map<number, { readonly table: string; readonly name: string; readonly eed: readonly Eed[] }>;
  readonly lineTypes: Map<number, DxfLineType>;
  /** entities that could not be decoded, by DXF type */
  readonly unreadable: Record<string, number>;
  /** each DICTIONARY's entries: name to handle */
  readonly dicts: Map<number, Map<string, number>>;
  /** each STYLE (text style) by handle */
  readonly styles: Map<number, DwgStyle>;
  /** each SPATIAL_FILTER as DXF groups, and its own extension dictionary's handle */
  readonly filters: Map<number, { readonly pairs: Pair[]; readonly xdic: number }>;
  /** the XRECORDs that say a clip is inverted (they hold ACAD_INVERTEDCLIP_ROUNDTRIP) */
  readonly inverted: Set<number>;
  /** each SORTENTSTABLE's draw order by the block it sorts (model or paper space): entity handle to sort handle */
  readonly sorts: Map<number, Map<number, number>>;
  /** each VIEW table entry (a named view) by handle */
  readonly views: Map<number, DxfView>;
  /** R13 to R2000: each entity's next entity by handle (0 for the last); the chain AutoCAD draws a space in */
  readonly links: Map<number, number>;
  /** each UCS table entry by handle */
  readonly ucs: Map<number, DwgUcs>;
  /** each VPORT table entry by handle */
  readonly vports: Map<number, DwgVport>;
  /** each LAYOUT object by handle: a sheet's name, paper, paper-space block and viewports (see layoutOf) */
  readonly layouts: Map<number, DwgLayout>;
  /** each APPID's name by handle (the application that owns extended data) */
  readonly appids: Map<number, string>;
  /** each GROUP object by handle */
  readonly groups: Map<number, DwgGroup>;
  /** each IMAGEDEF's picture file name by handle */
  readonly imageDefs: Map<number, string>;
  /** each PDF, DWF or DGN underlay definition (PDFDEFINITION and its two siblings) by handle: its file and page (or model) name */
  readonly underlayDefs: Map<number, { file: string; page: string }>;
  /** the SUN object(s) as lights (see sunOf) */
  readonly suns: DxfLight[];
  /** each MLINESTYLE by handle, as the DXF groups it (see mlineStyleRecord); its line types are named when it is used */
  readonly mlineStyles: Map<number, Pair[]>;
  /** each MATERIAL object (a class object from R2007) by handle (see materialRecord) */
  readonly materials: Map<number, DxfMaterial>;
}

/** A LAYOUT object as the file keeps it: its name, tab order, paper in millimetres, plot units and turn, its paper-space block record and its viewport handles. */
interface DwgLayout {
  readonly name: string;
  readonly tab: number;
  /** the paper, in millimetres (44 and 45 are millimetres in a DXF too) */
  readonly width: number;
  readonly height: number;
  /** the plot's paper units (72): 0 inches, 1 millimetres; a layout's coordinates are in them */
  readonly paperUnits: number;
  /** the plot's rotation (73): odd when the sheet lies across the paper */
  readonly rotation: number;
  /** the paper-space block record's handle (the layout's own block) */
  readonly block: number;
  /** R2004 on: the layout's viewport handles, its paper viewport first; empty before */
  readonly viewports: readonly number[];
  /** the layout's limits (10, 11), in its paper units: the paper's edges, its printable corner being 0, 0 */
  readonly limits: { readonly min: Pt; readonly max: Pt };
}

/** What one object's decoder reads from: its data, handle and string streams. */
interface Ctx {
  readonly f: DwgFile;
  readonly m: Bits;
  readonly h: Bits;
  /** the string stream from R2007; null when the object has no strings */
  readonly t: Bits | null;
  readonly handle: number;
  /** the bit where the object's data ends and its handles (or, from R2007, its strings) begin */
  readonly end: number;
}

/** A TV string: in the data stream before R2007, in the string stream after. */
function text(c: Ctx): string {
  return c.f.v >= 1021 ? (c.t ? c.t.tu() : "") : c.m.tv();
}

export function readObjects(f: DwgFile, buf: Uint8Array, map: readonly [number, number][], classes: ReadonlyMap<number, DwgClass>, acis: ReadonlyMap<number, Uint8Array>): Db {
  const db: Db = { recs: [], tableEed: new Map(), blocks: new Map(), layers: new Map(), lineTypes: new Map(), styles: new Map(), unreadable: Object.create(null), dicts: new Map(), filters: new Map(), inverted: new Set(), sorts: new Map(), views: new Map(), links: new Map(), ucs: new Map(), vports: new Map(), layouts: new Map(), appids: new Map(), groups: new Map(), imageDefs: new Map(), underlayDefs: new Map(), suns: [], mlineStyles: new Map(), materials: new Map() };
  for (const [, at] of map) {
    let name = "";
    try {
      readObject(f, buf, at, classes, db, (n) => (name = n));
    } catch {
      if (name) db.unreadable[name] = (db.unreadable[name] ?? 0) + 1;
    }
  }
  // from R2013 a solid's ACIS data is not in the entity: it comes from the prototype section, by handle
  db.recs.forEach((r, i) => {
    const data = acis.get(r.handle);
    if (data && ACIS_TYPES.has(r.type)) db.recs[i] = { ...r, data };
  });
  return db;
}

/**
 * Reads the object at byte `at`: an entity into a Rec, a layer's or block's name into the tables;
 * anything else is passed over. `named` hears an entity's DXF name before its data is decoded, so
 * a failure can be counted against it.
 */
/**
 * Whether a proxy's own graphic is drawn for an object of this class name. Classes this reader draws by
 * their own decoding, or leaves out on purpose (WIPEOUT, IMAGE, the underlays, lights and section objects),
 * keep their skip: their graphic is a fill, a picture or a model, not an outline. An AEC object's graphic
 * is its outline (a wall's, a door's), so it is drawn.
 */
const PROXY_NOT_DRAWN = new Set(["WIPEOUT", "IMAGE", "PDFUNDERLAY", "DWFUNDERLAY", "DGNUNDERLAY", "LIGHT", "SECTIONOBJECT"]);
function proxyClassDrawn(name: string): boolean {
  return !PROXY_NOT_DRAWN.has(name);
}

/**
 * The entity's own colour, lineweight and line type scale, with those a proxy graphic's shape sets in
 * their place. A colour the graphic sets (62 or 420) replaces both colour codes of the entity.
 */

function readObject(
  f: DwgFile,
  buf: Uint8Array,
  at: number,
  classes: ReadonlyMap<number, DwgClass>,
  db: Db,
  named: (name: string) => void,
): void {
  const v = f.v;
  const r = new Bits(buf, at * 8, f);
  const size = r.ms();
  const handleBits = v >= 1024 ? r.mc() : 0;
  const start = r.pos;
  const end = start + size * 8;
  if (size <= 0 || end > buf.length * 8) return;
  const type = v >= 1024 ? r.ot() : r.bs();
  const cls = type >= 500 ? classes.get(type) : undefined;
  const entity = cls ? cls.entity : ENTITY_NAMES[type] !== undefined;
  const filter = cls?.name === "SPATIAL_FILTER";
  const sort = cls?.name === "SORTENTSTABLE";
  // a LAYOUT is the fixed type 82, or a class object named LAYOUT, as AutoCAD 2000 writes it (sample_2000.dwg's class 502)
  const layout = type === LAYOUT || cls?.name === "LAYOUT";
  if (!entity && type !== LAYER && type !== BLOCK_HEADER && type !== LTYPE && type !== STYLE && type !== VIEW && type !== UCS && type !== VPORT && type !== DICTIONARY && type !== XRECORD && !layout && type !== APPID && type !== DIMSTYLE && type !== GROUP && type !== MLINESTYLE && cls?.name !== "IMAGEDEF" && !UNDERLAY_DEFINITIONS.has(cls?.name ?? "") && cls?.name !== "SUN" && cls?.name !== "MATERIAL" && !filter && !sort) return;
  const name = cls ? cls.name : (ENTITY_NAMES[type] ?? "");
  if (entity) named(name);

  // where the handle stream starts: given before the handle from R2000, after the EED in R13 and R14
  let hpos = end - handleBits;
  if (v >= 1015 && v < 1024) hpos = start + r.rl();
  const handle = r.handle();
  const eed = eedOf(r);
  let graphic: Uint8Array | null = null;
  if (entity && r.bit()) {
    // a proxy graphic image: the drawing the proxy's own program made, read for the shapes it holds
    const bytes = v >= 1024 ? r.bll() : r.rl();
    r.room(bytes * 8);
    graphic = new Uint8Array(bytes);
    for (let i = 0; i < bytes; i++) graphic[i] = r.byte();
  }
  if (v <= 1014) hpos = start + r.rl();
  if (hpos < start || hpos > end) throw new Error("an object's handles are out of place");
  const t = v >= 1021 ? stringStream(buf, hpos - 1, f) : null;
  const c: Ctx = { f, m: r, h: new Bits(buf, hpos, f), t, handle, end: t ? t.pos : hpos };

  if (!entity && (type === DICTIONARY || type === XRECORD || filter)) {
    const xdic = objectHead(c);
    if (type === DICTIONARY) db.dicts.set(handle, dictionaryOf(c));
    else if (type === XRECORD) {
      if (invertedMark(c)) db.inverted.add(handle);
    } else db.filters.set(handle, { pairs: spatialFilter(c), xdic });
    return;
  }
  if (!entity) {
    objectHead(c);
    if (cls?.name === "MATERIAL") {
      db.materials.set(handle, materialRecord(c));
      return;
    }
    if (sort) {
      // the block it sorts comes next in the handle stream, then the (entity, sort) pairs
      const block = c.h.handle(handle);
      db.sorts.set(block, sortTableOf(c));
      return;
    }
    if (layout) {
      db.layouts.set(handle, layoutOf(c));
      return;
    }
    if (type === GROUP) {
      db.groups.set(handle, groupOf(c));
      return;
    }
    if (type === MLINESTYLE) {
      db.mlineStyles.set(handle, mlineStyleRecord(c, v));
      return;
    }
    if (cls?.name === "IMAGEDEF") {
      db.imageDefs.set(handle, imageDefOf(c));
      return;
    }
    if (cls && UNDERLAY_DEFINITIONS.has(cls.name)) {
      db.underlayDefs.set(handle, underlayDefOf(c));
      return;
    }
    if (cls?.name === "SUN") {
      db.suns.push(sunOf(c));
      return;
    }
    if (type === DIMSTYLE) {
      // a dimension style: its name is the first field, and its extended data is kept as a table record's (the variables are not read)
      const name = text(c);
      if (eed.length > 0) db.tableEed.set(handle, { table: "DIMSTYLE", name, eed });
      return;
    }
    const title = text(c);
    if (v >= 1021) r.bs();
    else {
      r.bit();
      r.bs();
      r.bit();
    }
    // a table record's extended data is kept by its handle, with its table and name, for the drawing's records and fields below
    if (eed.length > 0) {
      const table = type === LAYER ? "LAYER" : type === LTYPE ? "LTYPE" : type === STYLE ? "STYLE" : type === VIEW ? "VIEW" : type === UCS ? "UCS" : type === VPORT ? "VPORT" : type === APPID ? "APPID" : "BLOCK_RECORD";
      db.tableEed.set(handle, { table, name: title, eed });
    }
    if (type === LAYER) db.layers.set(handle, layerRecord(c, title));
    else if (type === LTYPE) db.lineTypes.set(handle, { name: title, dashes: lineTypeDashes(c) });
    else if (type === STYLE) db.styles.set(handle, styleRecord(c, title));
    else if (type === VIEW) db.views.set(handle, viewRecord(c, title));
    else if (type === UCS) db.ucs.set(handle, ucsRecord(c, title));
    else if (type === VPORT) db.vports.set(handle, vportRecord(c, title));
    else if (type === APPID) db.appids.set(handle, title);
    else db.blocks.set(handle, blockHeader(c, title));
    return;
  }

  const head = entityHead(c);
  if (v < 1018) db.links.set(handle, head.next);
  // invisible entities are not drawn
  if ((head.invisible & 1) !== 0) return;
  const body = decodeEntity(c, type, cls?.name ?? "", name);
  // an entity this reader does not draw comes back with no codes; a proxy with a graphic draws it instead
  // a proxy's graphic draws it, each shape an entity of its own on the proxy's layer and in its space, for
  // classes this reader does not draw (a WIPEOUT's or an IMAGE's graphic is its fill or picture, not an outline)
  // a solid or surface with ACIS data is drawn from that data (its proxy graphic is only an outline of it), so the graphic is used only without data
  const proxy = graphic && body !== null && body.pairs.length === 0 && body.data === undefined && proxyClassDrawn(name) ? proxyGraphic(graphic) : null;
  if (proxy?.refused) {
    db.unreadable[name || `type ${type}`] = (db.unreadable[name || `type ${type}`] ?? 0) + 1;
    return;
  }
  if (proxy && proxy.shapes.length > 0) {
    for (const shape of proxy.shapes) {
      db.recs.push({ handle, type: shape.type, pairs: [...shape.pairs, ...proxyStyle(head.style, shape.style)], mode: head.mode, owner: head.owner, layer: head.layer, ref: 0, lineType: head.lineType, data: undefined, xdic: head.xdic, eed, style: 0 });
    }
    return;
  }
  if (body) {
    const pairs = [...body.pairs, ...head.style];
    db.recs.push({ handle, type: body.type, pairs, mode: head.mode, owner: head.owner, layer: head.layer, ref: body.ref ?? 0, lineType: head.lineType, data: body.data, xdic: head.xdic, style: body.style ?? 0, eed });
  }
}

/**
 * A colour as a CMC holds it: an index before R2004; from R2004 a flagged colour (its top byte
 * 0xC2 for a true colour, 0xC3 for an index), a flag byte and the names it says follow. Returns
 * 0xRRGGBB, or an index (0 by block, 256 by layer) when `index` is set and it is one.
 */
function cmcColor(c: Ctx): { rgb: number | null; index: number } {
  const m = c.m;
  const index = m.bs();
  if (c.f.v < 1018) return { rgb: null, index };
  const value = m.bl() >>> 0;
  const named = m.byte();
  if ((named & 1) !== 0) text(c);
  if ((named & 2) !== 0) text(c);
  const kind = value >>> 24;
  if (kind === 0xc2) return { rgb: value & 0xffffff, index };
  if (kind === 0xc3) return { rgb: null, index: value & 0xff };
  if (kind === 0xc0) return { rgb: null, index: 256 };
  if (kind === 0xc1) return { rgb: null, index: 0 };
  return { rgb: null, index };
}

/** A LAYER record after its name: whether it is shown, its weight, colour and line type. */
function layerRecord(c: Ctx, name: string): DwgLayer {
  const { m, h } = c;
  const v = c.f.v;
  let shown = true;
  let weight = -3;
  if (v <= 1014) {
    // frozen, off (which the ODA's notes call on), frozen in new viewports, locked
    const frozen = m.bit();
    const off = m.bit();
    m.bit();
    m.bit();
    shown = off === 0 && frozen === 0;
  } else {
    // frozen (1), off (2), frozen in new viewports (4), locked (8), plotted (16), and the weight's index
    const flags = m.bs();
    shown = (flags & 3) === 0;
    weight = lineWeightOf((flags >> 5) & 0x1f);
  }
  const { rgb, index } = cmcColor(c);
  // a negative index is a layer turned off
  if (index < 0) shown = false;
  h.handle(c.handle); // the external reference's block
  if (v >= 1015) h.handle(c.handle); // plot style
  const material = v >= 1021 ? h.handle(c.handle) : 0; // the MATERIAL the layer names, 0 for none
  const lineType = h.handle(c.handle);
  return { name, color: rgb ?? aciColor(Math.abs(index) || 7), lineType, weight, shown, ...(rgb === null ? { index: Math.abs(index) || 7 } : {}), ...(material ? { material } : {}) };
}

/**
 * A STYLE record after its name: two flags (a shape file, and vertical text, as DXF's 70 bits 1 and 4 say), its
 * fixed height, width factor, oblique angle (radians here), generation flags, last height, then its font file
 * and big font. The width factor is 1 for normal text and the oblique angle is turned to degrees, as DXF gives it.
 */
function styleRecord(c: Ctx, name: string): DwgStyle {
  const m = c.m;
  m.bit(); // a shape file
  m.bit(); // vertical text
  const height = m.bd();
  const width = m.bd();
  const oblique = m.bd();
  m.byte(); // text generation flags
  m.bd(); // last height used
  const font = text(c);
  text(c); // big font
  return { name, font, widthFactor: width > 0 ? width : 1, oblique: oblique / DEG, height: Math.max(0, height) };
}

/** A weight index as hundredths of a millimetre; negative (by layer, by block, the default) for the others. */
function lineWeightOf(index: number): number {
  return LINE_WEIGHTS[index] ?? (index === 28 || index === 29 ? -1 : index === 30 ? -2 : -3);
}

/** An LTYPE record's dashes, after its name: its description, length, alignment and dash count first. */
function lineTypeDashes(c: Ctx): number[] {
  const m = c.m;
  text(c); // description
  m.bd(); // pattern length
  m.byte(); // alignment
  const n = m.byte();
  const dashes: number[] = [];
  for (let k = 0; k < n; k++) {
    dashes.push(m.bd());
    m.bs(); // shape number
    m.rd(); // x and y offset
    m.rd();
    m.bd(); // scale
    m.bd(); // rotation
    m.bs(); // shape flags
  }
  return dashes;
}

/**
 * A MATERIAL object (a class object, from AutoCAD 2007) after its owner, reactors and extended dictionary (objectHead): its name
 * and description (text), then its ambient and diffuse colours, each a flag byte (1 overrides the entity's colour), a factor
 * (BD) and the colour (BL, 0xC2RRGGBB as the DXF's 91 gives it). The diffuse colour is kept when its flag is set. The
 * diffuse map and the rest of the object (specular, opacity) are not read yet; see docs/formats/dwg.md.
 */
function materialRecord(c: Ctx): DxfMaterial {
  const name = text(c);
  text(c); // the description
  colourRecord(c); // the ambient colour
  const color = colourRecord(c);
  const diffuse = mapRecord(c);
  // a map that is used (its source is the image file, 1) takes the colour's place, as in dxf.ts materialOfEntry
  if (!diffuse) return { name, ...(color !== undefined ? { color } : {}) };
  const mapped = diffuse.file !== "" && diffuse.source !== 0;
  // the opacity (140) comes after the specular colour and map, the gloss and the reflection map
  let opacity: number | undefined;
  colourRecord(c);
  if (mapRecord(c)) {
    c.m.bd(); // the specular gloss factor
    if (mapRecord(c)) opacity = Math.min(1, Math.max(0, c.m.bd()));
  }
  return {
    name,
    ...(color !== undefined && !mapped ? { color } : {}),
    ...(opacity !== undefined && opacity < 1 ? { opacity } : {}),
    ...(diffuse.file !== "" ? { map: diffuse.file } : {}),
  };
}

/** A MATERIAL colour (ODA MAT_COLOR): a flag (1 overrides the entity's colour), a factor, and the colour only when the flag is 1. */
function colourRecord(c: Ctx): number | undefined {
  const override = c.m.byte() === 1;
  c.m.bd(); // the colour's factor
  return override ? colourOfValue(c.m.bl()) : undefined;
}

/**
 * A MATERIAL map (ODA MAT_MAP): its blend factor, its projection, tiling and auto-transform bytes, the 16 numbers of its
 * transform, its source (0 the current scene, 1 the image file, 2 a procedural texture) and, for the image file, its picture's
 * file name. Null for a procedural texture, whose data is not read, so the object's later fields are not reached.
 */
function mapRecord(c: Ctx): { file: string; source: number } | null {
  c.m.bd(); // the blend factor
  c.m.byte(); // projection
  c.m.byte(); // tiling
  c.m.byte(); // auto-transform
  for (let k = 0; k < 16; k++) c.m.bd();
  const source = c.m.byte();
  if (source === 2) return null;
  return { file: source === 1 ? text(c) : "", source };
}

/** A non-graphic object's owner, reactors and extension dictionary. */
/** The data every non-graphic object starts with, and its owner and reactor handles; returns its extension dictionary's handle (0 for none). */
function objectHead(c: Ctx): number {
  const { m, h } = c;
  const v = c.f.v;
  h.handle(c.handle);
  const reactors = m.bl();
  m.room(reactors);
  for (let k = 0; k < reactors; k++) h.handle(c.handle);
  const noXdic = v >= 1018 && m.bit() === 1;
  const xdic = noXdic ? 0 : h.handle(c.handle);
  if (v >= 1027) m.bit();
  return xdic;
}

/**
 * A table record's extended data as DxfEntity.xdata gives it: each application's name (from the APPID table) to its
 * groups, and a layer reference (1003) named as the layer is. Taken once every object is read, as the APPID names may
 * come after the record in the file.
 */
function xdataOfEed(db: Db, eed: readonly Eed[]): XData {
  // keyed by an application's name read from the file: a null-prototype record, so an APPID named "constructor" is a key of its own
  const out: Record<string, XDataPair[]> = Object.create(null);
  for (const x of eed) {
    const app = db.appids.get(x.app) ?? `APPID ${x.app.toString(16).toUpperCase()}`;
    const pairs = x.pairs.map((p): XDataPair => ({ code: p.code, value: p.code === 1003 ? (db.layers.get(parseInt(p.value, 16))?.name ?? p.value) : p.value }));
    out[app] = [...(out[app] ?? []), ...pairs];
  }
  return out;
}

/** The XDATA of the table record at a handle (see Db.tableEed), or undefined when it has none. */
function xdataOfHandle(db: Db, handle: number): XData | undefined {
  const t = db.tableEed.get(handle);
  return t ? xdataOfEed(db, t.eed) : undefined;
}

/**
 * The extended entity data (EED) after an entity's handle: each record is its size (BS, the bytes of values after its
 * application's handle), that handle (H) and the values. A size of 0 ends the list. The values are kept as DXF XDATA groups
 * (see eedValue), so an entity's extended data reads as a DXF's does.
 */
function eedOf(r: Bits): Eed[] {
  const out: Eed[] = [];
  for (let size = r.bs(); size !== 0; size = r.bs()) {
    const app = r.handle();
    r.room(size * 8);
    const end = r.pos + size * 8;
    const pairs: Pair[] = [];
    while (r.pos < end) pairs.push(...eedValue(r, end));
    r.pos = end;
    out.push({ app, pairs });
  }
  return out;
}

/**
 * One XDATA value: a kind byte, then the value for that kind, as the DXF group codes give it. A string is 1000 (its
 * length, then its bytes, or from R2007 its UTF-16 characters), a brace 1002 ("{" or "}"), a layer 1003, binary data 1004 and a handle 1005 (both as hex),
 * a point 1010 to 1013 (x, y and z in 1020 and 1030 after the first code), a real 1040 to 1042, a short 1070 and a long 1071.
 * An unknown kind ends the record: the rest of it is skipped, as the size says.
 */
function eedValue(r: Bits, end: number): Pair[] {
  const kind = r.byte();
  // n raw bytes as upper-case hex, in the order the file gives them
  const bytesHex = (n: number): string => {
    let s = "";
    for (let k = 0; k < n; k++) s += r.byte().toString(16).padStart(2, "0").toUpperCase();
    return s;
  };
  switch (kind) {
    case 0: {
      // from R2007 a string is its length in characters (RS) and then that many UTF-16 characters (RS each)
      if (r.f.v >= 1021) {
        const n = r.rs();
        let s = "";
        for (let k = 0; k < n && r.pos < end; k++) s += String.fromCharCode(r.rs());
        return [pair(1000, s)];
      }
      // before, its length (RC), its code page (RS, high byte first: 0x00 0x1E, 30, in every file checked; LibreDWG reads it so), then the bytes
      const n = r.byte();
      r.byte();
      r.byte();
      const bytes = new Uint8Array(n);
      for (let k = 0; k < n; k++) bytes[k] = r.byte();
      return [pair(1000, r.f.decoder.decode(bytes))];
    }
    case 2:
      return [pair(1002, r.byte() === 0 ? "{" : "}")];
    case 3:
      return [pair(1003, handleHex(r))];
    case 4:
      return [pair(1004, bytesHex(r.byte()))];
    case 5:
      return [pair(1005, handleHex(r))];
    case 10:
    case 11:
    case 12:
    case 13: {
      const base = 1010 + (kind - 10);
      return [pair(base, real(r.rd())), pair(base + 10, real(r.rd())), pair(base + 20, real(r.rd()))];
    }
    case 40:
    case 41:
    case 42:
      return [pair(1000 + kind, real(r.rd()))];
    case 70:
      return [pair(1070, r.rs())];
    case 71:
      return [pair(1071, r.rl())];
    default:
      r.pos = end;
      return [];
  }
}

/** An 8-byte handle as DXF writes it: upper-case hex without leading zeros. */
function handleHex(r: Bits): string {
  const s = Array.from({ length: 8 }, () => r.byte().toString(16).padStart(2, "0").toUpperCase()).join("");
  return s.replace(/^0+(?=.)/, "");
}

/** A real as DXF writes it: a whole number keeps its ".0" (1.0), other values with the digits JavaScript gives. */
function real(v: number): string {
  return Number.isInteger(v) ? v.toFixed(1) : String(v);
}

/**
 * A GROUP object's data after its common head: its description (TV), whether it is unnamed and whether it is selectable
 * (each a BS, 1 for yes), then the number of its members (BL) and their handles, which are in the handle stream.
 */
function groupOf(c: Ctx): DwgGroup {
  const description = text(c);
  const unnamed = c.m.bs() !== 0;
  const selectable = c.m.bs() !== 0;
  const count = c.m.bl();
  if (count < 0 || count > c.h.buf.length * 8) throw new Error("a group's member count is past its data");
  c.h.room(count * 8); // each member is a handle, eight bits at least
  const members: number[] = [];
  for (let k = 0; k < count; k++) members.push(c.h.handle(c.handle));
  return { description, unnamed, selectable, members };
}

/**
 * An IMAGEDEF's data after its common head: the class version (BL), the picture's size in pixels (2RD), its file name (TV
 * or TU) and then whether it is loaded and its pixel size, which are not kept. Returns the file name, trimmed.
 */
function imageDefOf(c: Ctx): string {
  c.m.bl();
  c.m.rd2();
  return text(c).trim();
}

/** A DICTIONARY's entries, name to handle: the names in the data, the handles after the object's own. */
function dictionaryOf(c: Ctx): Map<string, number> {
  const { m, h } = c;
  const v = c.f.v;
  const count = m.bl();
  m.room(count);
  if (v === 1014) m.byte();
  if (v >= 1015) {
    m.bs(); // cloning
    m.byte(); // hard owner
  }
  const names: string[] = [];
  for (let k = 0; k < count; k++) names.push(text(c));
  const out = new Map<string, number>();
  for (const name of names) out.set(name, h.handle(c.handle));
  return out;
}

/**
 * A LAYOUT object (after its common data, which objectHead has read): the plot settings it carries (the paper's size in
 * millimetres, its margins and plot units, the rotation), then the layout's name, tab order, limits and extents, and the
 * handles: its paper-space block record first, then its viewports (R2004 on). Its layout is the ODA's (LibreDWG's dwg.spec);
 * the plot window and view names are read past. The R13 to R2000 plot view name is a text in the data stream; from R2000i it is a handle.
 */
function layoutOf(c: Ctx): DwgLayout {
  const m = c.m;
  const v = c.f.v;
  text(c); // the printer or config file (1)
  text(c); // the paper size (2)
  m.bs(); // plot flags (70)
  m.bd();
  m.bd();
  m.bd();
  m.bd(); // margins: left, bottom, right and top (40 to 43)
  const width = m.bd(); // paper width (44), in millimetres
  const height = m.bd(); // paper height (45), in millimetres
  text(c); // the canonical media name
  m.bd();
  m.bd(); // plot origin (46, 47)
  const paperUnits = m.bs(); // 0 inches, 1 millimetres (72)
  const rotation = m.bs(); // 73, odd when the sheet lies across the paper
  m.bs(); // plot type (74)
  m.bd();
  m.bd();
  m.bd();
  m.bd(); // plot window, lower left and upper right (48, 49, 140, 141)
  if (v <= 1015) text(c); // the plot view's name, before R2000i
  m.bd();
  m.bd(); // paper units and drawing units (142, 143)
  text(c); // style sheet (7)
  m.bs(); // standard scale type (75)
  m.bd(); // standard scale factor (147)
  m.bd();
  m.bd(); // paper image origin (148, 149)
  if (v >= 1018) {
    m.bs();
    m.bs();
    m.bs(); // shade plot type, resolution and custom dpi (76 to 78)
  }
  const name = text(c); // the layout's name (1)
  const tab = m.bs(); // tab order (71)
  m.bs(); // layout flags (70)
  m.bd3(); // insertion base
  const limits = { min: m.rd2(), max: m.rd2() }; // limits minimum and maximum (10, 11)
  m.bd3();
  m.bd3();
  m.bd3();
  m.bd(); // UCS origin, X and Y direction, and elevation (13, 16, 17, 146)
  m.bs(); // UCS ortho view (76)
  m.bd3();
  m.bd3(); // extents minimum and maximum (14, 15)
  const count = v >= 1018 ? m.bl() : 0;
  // the handle stream: the plot view (from R2004, null when none), the shade plot (from R2007), the paper-space block,
  // the active viewport, the base and named UCS, then the viewports. AutoCAD 2000 has no plot view handle: sample_2000.dwg's
  // Model layout names its *Model_Space record first
  if (v >= 1018) c.h.handle(c.handle);
  if (v >= 1021) c.h.handle(c.handle);
  const block = c.h.handle(c.handle);
  c.h.handle(c.handle);
  c.h.handle(c.handle);
  c.h.handle(c.handle);
  const viewports: number[] = [];
  for (let k = 0; k < count && k < 10000; k++) viewports.push(c.h.handle(c.handle));
  return { name: name.trim(), tab, width, height, paperUnits, rotation, block, viewports, limits };
}

/** True when an XRECORD's data names ACAD_INVERTEDCLIP_ROUNDTRIP, as the record that says a clip is inverted does. */
function invertedMark(c: Ctx): boolean {
  const m = c.m;
  const size = m.bl();
  m.room(size * 8);
  const bytes = new Uint8Array(size);
  for (let k = 0; k < size; k++) bytes[k] = m.byte();
  const mark = "ACAD_INVERTEDCLIP_ROUNDTRIP";
  return latin1(bytes).includes(mark) || utf16(bytes.subarray(0, size & ~1)).includes(mark) || utf16(bytes.subarray(1, 1 + ((size - 1) & ~1))).includes(mark);
}

/**
 * A SPATIAL_FILTER as the DXF groups packages/dxf/src/xclip.ts reads: its boundary points (10, 20), whether it
 * clips (71) and its two matrices (twelve 40s each: the inverse of the insert's transform, then the
 * boundary's frame). Its normal, origin and front and back clip planes are read past.
 */
function spatialFilter(c: Ctx): Pair[] {
  const m = c.m;
  const count = m.bs();
  m.room(count * 128);
  const pairs: Pair[] = [pair(70, count)];
  for (let k = 0; k < count; k++) pairs.push(...at(10, m.rd2()));
  m.bd3(); // normal
  m.bd3(); // origin
  pairs.push(pair(71, m.bs()));
  if (m.bs()) m.bd(); // front clip plane
  if (m.bs()) m.bd(); // back clip plane
  for (let k = 0; k < 24; k++) pairs.push(pair(40, m.bd()));
  return pairs;
}

/**
 * A SORTENTSTABLE's pairs: a BL count, then the sort handles, which sit in the data stream, and then the entity
 * handles, which sit in the handle stream after the block the table sorts (the owner, the reactors and the block
 * come first). An entity handle of 0 is a deleted entity and is left out, as the DXF leaves it. AutoCAD draws a
 * space's entities in ascending sort handle order (see inDrawOrder).
 */
function sortTableOf(c: Ctx): Map<number, number> {
  const count = c.m.bl();
  if (count > 1 << 20) throw new Error("a sort table is out of range");
  // each entry is a handle in each stream, eight bits at least, so a damaged count stops where the data does
  c.m.room(count * 8);
  c.h.room(count * 8);
  const sorts: number[] = [];
  for (let k = 0; k < count; k++) sorts.push(c.m.handle(0));
  const out = new Map<number, number>();
  for (let k = 0; k < count; k++) {
    const entity = c.h.handle(c.handle);
    if (entity !== 0) out.set(entity, sorts[k]);
  }
  return out;
}

/**
 * A VIEW table entry, a named view, after its name: the height and width (BD), the centre (2RD), the target and
 * the direction (3BD each), the twist, lens length and front and back clips (BD), then the view mode (BS), whose
 * bit 0 is a perspective view (71 in the DXF).
 */
function viewRecord(c: Ctx, name: string): DxfView {
  const m = c.m;
  const height = m.bd();
  const width = m.bd();
  const centre = m.rd2();
  const target = m.bd3();
  const direction = m.bd3();
  const twist = m.bd();
  const lens = m.bd();
  m.bd(); // front clip
  m.bd(); // back clip
  // the view mode: read as a BS, which matches the twins (LibreDWG's spec gives four bits here, and that reads example_2000 as perspective)
  const mode = m.bs();
  return {
    name,
    height,
    width,
    centre: { x: centre.x, y: centre.y },
    direction: [direction.x, direction.y, direction.z],
    target: [target.x, target.y, target.z],
    lens,
    twist,
    perspective: (mode & 1) === 1,
  };
}

/**
 * A UCS table entry after its name: the origin and the X and Y directions (3BD each), then from R2000 the elevation.
 * The orthographic view type and type that follow are not kept.
 */
function ucsRecord(c: Ctx, name: string): DwgUcs {
  const m = c.m;
  const origin = m.bd3();
  const xAxis = m.bd3();
  const yAxis = m.bd3();
  const elevation = c.f.v >= 1015 ? m.bd() : 0;
  return {
    name,
    origin: [origin.x, origin.y, origin.z],
    xAxis: [xAxis.x, xAxis.y, xAxis.z],
    yAxis: [yAxis.x, yAxis.y, yAxis.z],
    elevation,
  };
}

/**
 * A VPORT table entry after its name: the view height (BD), the aspect value (BD, the aspect ratio times the height),
 * the centre (2RD), the target and the direction (3BD each), the twist, lens length, front and back clips (BD), then
 * the view mode as four raw bits, whose first bit is the perspective flag. The render mode that follows is not kept.
 */
function vportRecord(c: Ctx, name: string): DwgVport {
  const m = c.m;
  const height = m.bd();
  const stored = m.bd();
  const centre = m.rd2();
  const target = m.bd3();
  const direction = m.bd3();
  const twist = m.bd();
  const lens = m.bd();
  m.bd(); // front clip
  m.bd(); // back clip
  const perspective = m.bit() === 1;
  return {
    name,
    height,
    aspect: height !== 0 ? stored / height : stored,
    centre: { x: centre.x, y: centre.y },
    target: [target.x, target.y, target.z],
    direction: [direction.x, direction.y, direction.z],
    twist,
    lens,
    perspective,
  };
}

/**
 * The records of one block in the order its block header lists them (from R2004, its owned objects). Records the
 * list leaves out, and every record of a block that has no list (before R2004), follow in file order. A proxy's
 * graphic is several records under one handle, so each handle holds all of its records, in file order.
 */
export function blockOrder(list: readonly Rec[], block: BlockHeader | undefined, links: ReadonlyMap<number, number>): Rec[] {
  const owned = block && block.owned.length > 0 ? block.owned : chainOf(block, links);
  if (owned.length === 0) return [...list];
  const byHandle = new Map<number, Rec[]>();
  for (const r of list) byHandle.set(r.handle, [...(byHandle.get(r.handle) ?? []), r]);
  const out: Rec[] = [];
  const seen = new Set<number>();
  for (const handle of owned) {
    const rs = byHandle.get(handle);
    if (rs && !seen.has(handle)) {
      seen.add(handle);
      out.push(...rs);
    }
  }
  for (const r of list) if (!seen.has(r.handle)) out.push(r);
  return out;
}

/**
 * The handles of a block's entities in the order of their chain of next links, from its first entity to its last
 * (R13 to R2000, where the block header gives both ends). A link to an entity the reader does not hold stops the
 * walk there; the entities after it keep file order (see blockOrder).
 */
export function chainOf(block: BlockHeader | undefined, links: ReadonlyMap<number, number>): number[] {
  if (!block || block.first === 0) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  let cur = block.first;
  while (cur !== 0 && !seen.has(cur)) {
    seen.add(cur);
    out.push(cur);
    if (cur === block.last) break;
    const next = links.get(cur);
    if (next === undefined) break;
    cur = next;
  }
  return out;
}

/**
 * The records of one space in AutoCAD's draw order: ascending sort handle, where its SORTENTSTABLE gives one; an
 * entity with no pair keeps its own handle as its sort handle. The sort is stable, so equal keys keep file order
 * (the same rule dxf.ts applies to a DXF file's entities).
 */
export function inDrawOrder(list: readonly Rec[], table: ReadonlyMap<number, number> | undefined): Rec[] {
  if (!table || table.size === 0) return [...list];
  return list
    .map((r, index) => ({ r, index, key: table.get(r.handle) ?? r.handle }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map((x) => x.r);
}

function blockHeader(c: Ctx, name: string): BlockHeader {
  const m = c.m;
  const v = c.f.v;
  m.bit(); // anonymous
  m.bit(); // has attributes
  const xref = m.bit() === 1;
  const overlaid = m.bit() === 1;
  if (v >= 1015) m.bit(); // loaded
  const owning = !xref && !overlaid;
  const ownedCount = v >= 1018 && owning ? m.bl() : 0; // owned objects
  const base = m.bd3();
  // the file name follows the base point; it is read only for an xref, as nothing after it is needed
  const path = xref || overlaid ? text(c) : "";
  // the handle stream, after the owner, reactors and dictionary that objectHead read: a null handle, then the BLOCK
  // entity. Before R2004 the first and last entity of the block come next, and they start its chain of links; from
  // R2004 the owned objects follow, in the order the file gives them (not for an xref, nor when the count is huge)
  c.h.handle(c.handle); // null hard pointer
  c.h.handle(c.handle); // block_entity
  const first = v < 1018 && owning ? c.h.handle(c.handle) : 0;
  const last = v < 1018 && owning ? c.h.handle(c.handle) : 0;
  const owned: number[] = [];
  if (v >= 1018 && owning && ownedCount < 0xf00000) {
    c.h.room(ownedCount * 8); // each owned entity is a handle, eight bits at least
    for (let k = 0; k < ownedCount; k++) owned.push(c.h.handle(c.handle));
  }
  return { name, owned, base: { x: base.x, y: base.y }, baseZ: base.z, xref: xref || overlaid, overlay: overlaid, path, first, last };
}

interface Head {
  readonly mode: number;
  readonly owner: number;
  readonly layer: number;
  readonly invisible: number;
  /** its line type: a handle, or BY_LAYER, BY_BLOCK or CONTINUOUS */
  readonly lineType: number;
  /** its colour (62 or 420), weight (370) and line type scale (48) as DXF groups */
  readonly style: Pair[];
  /** its extension dictionary's handle; 0 for none */
  readonly xdic: number;
  /** R13 to R2000: the next entity's handle, from the links or from Nolinks (the handle plus one); 0 for none */
  readonly next: number;
}

/** The data every entity starts with: its owner, layer, colour, linetype and the rest. */
function entityHead(c: Ctx): Head {
  const { m, h } = c;
  const v = c.f.v;
  const mode = m.bb();
  const owner = mode === 0 ? h.handle(c.handle) : 0;
  const reactors = m.bl();
  m.room(reactors);
  for (let k = 0; k < reactors; k++) h.handle(c.handle);
  const noXdic = v >= 1018 && m.bit() === 1;
  const xdic = noXdic ? 0 : h.handle(c.handle);
  if (v >= 1027) m.bit(); // binary data in the data store
  let layer = 0;
  let lineType = BY_LAYER;
  if (v <= 1014) {
    layer = h.handle(c.handle);
    if (!m.bit()) lineType = h.handle(c.handle); // a linetype other than by layer
  }
  let next = 0;
  if (v < 1018) {
    // the links to the previous and next entity, unless Nolinks says they are the handles one below and one above
    if (m.bit() === 0) {
      h.handle(c.handle); // previous
      next = h.handle(c.handle);
    } else next = c.handle + 1;
  }
  const style: Pair[] = [];
  if (v >= 1018) {
    // the colour: an index with flags, then a true colour or a colour book entry, and a transparency
    const colour = m.bs();
    let rgb: number | null = null;
    let index = colour & 0x1ff;
    if ((colour & 0x4000) !== 0) {
      // a colour book's, kept in the object the handle names (0x8000 is set too, but no colour
      // follows): its index bits stand in for it
      if (!(index >= 1 && index <= 255)) index = 256;
      h.handle(c.handle);
    } else if ((colour & 0x8000) !== 0) {
      const value = m.bl() >>> 0;
      const kind = value >>> 24;
      if (kind === 0xc3) index = value & 0xff;
      else if (kind === 0xc0) index = 256;
      else if (kind === 0xc1) index = 0;
      else rgb = value & 0xffffff;
    }
    style.push(rgb !== null ? pair(420, rgb) : pair(62, index));
    // the transparency, as DXF's 440 gives it (by layer, by block, or an alpha in the low byte; see dxf.ts styleOf)
    if ((colour & 0x2000) !== 0) style.push(pair(440, m.bl() >>> 0));
  } else {
    style.push(pair(62, m.bs()));
  }
  style.push(pair(48, m.bd())); // linetype scale
  if (v >= 1015) {
    layer = h.handle(c.handle);
    const flags = m.bb();
    if (flags === 3) lineType = h.handle(c.handle);
    else lineType = [BY_LAYER, BY_BLOCK, CONTINUOUS][flags];
    if (v >= 1021) {
      // the material: ByLayer (0), ByBlock (1), or a MATERIAL handle (3), which the DXF gives as 347 (see dxf.ts materialOf)
      const materialFlags = m.bb();
      if (materialFlags === 3) style.push(pair(347, h.handle(c.handle).toString(16).toUpperCase()));
      else if (materialFlags === 1) style.push(pair(347, "BYBLOCK"));
      m.byte(); // shadows
    }
    if (m.bb() === 3) h.handle(c.handle); // plot style
    if (v >= 1024) {
      // full, face and edge visual styles
      for (let k = 0; k < 3; k++) if (m.bit()) h.handle(c.handle);
    }
  }
  const invisible = m.bs();
  if (v >= 1015) style.push(pair(370, lineWeightOf(m.byte())));
  return { mode, owner, layer, invisible, lineType, style, xdic, next };
}

/** A decoded entity: its DXF type and group codes, and the block it draws. */
interface Body {
  readonly type: string;
  readonly pairs: Pair[];
  readonly ref?: number;
  /** a solid, region or body's ACIS data, when the entity holds it (before R2013) */
  readonly data?: Uint8Array;
  /** a text's style, by the STYLE's handle */
  readonly style?: number;
}

const DEG = Math.PI / 180;

function pair(code: number, value: number | string): Pair {
  return { code, value: String(value) };
}

/** Group codes 10 and 20 (or code and code + 10) for a point. */
function at(code: number, p: { x: number; y: number }): Pair[] {
  return [pair(code, p.x), pair(code + 10, p.y)];
}

/** Group codes 10, 20 and 30 (or code, code + 10 and code + 20) for a 3D point. */
function at3(code: number, p: { x: number; y: number; z: number }): Pair[] {
  return [...at(code, p), pair(code + 20, p.z)];
}

/** A 3D point stored as changes to a default point, one coordinate at a time (see Bits.dd). */
function dd3(m: Bits, def: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  return { x: m.dd(def.x), y: m.dd(def.y), z: m.dd(def.z) };
}

/** The extrusion as 210/220/230, left out when it is the usual +z. */
function extrusion(n: { x: number; y: number; z: number }): Pair[] {
  if (n.x === 0 && n.y === 0 && n.z > 0) return [];
  return [pair(210, n.x), pair(220, n.y), pair(230, n.z)];
}

/** A thickness (BT) as its group 39, which the DXF reader extrudes the entity by along its extrusion; none when it is 0. */
function thicknessPairs(t: number): Pair[] {
  return t !== 0 ? [pair(39, t)] : [];
}

/** The surface classes (ACadSharp's PlaneSurface, ExtrudedSurface and the rest), which hold ACIS data as solids do. */
const SURFACE_CLASSES = new Set(["SURFACE", "PLANESURFACE", "EXTRUDEDSURFACE", "LOFTEDSURFACE", "REVOLVEDSURFACE", "SWEPTSURFACE", "NURBSURFACE"]);

/**
 * decodeEntity on made-up data streams, for the check (dwgObjectsWasm.check.ts, probe 21): the entity's own data `data`
 * from bit 0, its handles `handles` from bit 0, its object handle 5 and its version v (no common entity head is read).
 */
export function entityProbe(v: number, type: number, className: string, name: string, data: Uint8Array, handles: Uint8Array, decoder: TextDecoderLike): Body | null {
  const f: DwgFile = { bytes: data, v, maint: 0, decoder };
  const m = new Bits(data, 0, f);
  const h = new Bits(handles, 0, f);
  return decodeEntity({ f, m, h, t: null, handle: 5, end: data.length * 8 }, type, className, name);
}

/**
 * The entity-specific part of an entity, as the DXF group codes packages/dxf/src/read.ts reads. Types it has
 * no drawing for come back with no codes, so the walk counts them as skipped; markers (BLOCK, ENDBLK,
 * SEQEND, mesh vertices) come back null. An ATTDEF comes back as its text and attribute fields, like an ATTRIB.
 */
function decodeEntity(c: Ctx, type: number, className: string, name: string): Body | null {
  const m = c.m;
  switch (type) {
    case 1: // TEXT
    case 2: // ATTRIB
    case 3: // ATTDEF
      return textEntity(c, type);
    case 7: // INSERT
    case 8: // MINSERT
      return insertEntity(c, type === 8);
    case 10: {
      // VERTEX of a 2D polyline
      const flags = m.byte();
      const p = m.bd3();
      const width = m.bd();
      if (width >= 0) m.bd();
      const bulge = m.bd();
      return { type: "VERTEX", pairs: [pair(70, flags), ...at(10, p), pair(42, bulge)] };
    }
    case 11: {
      // VERTEX of a 3D polyline, with its height (group 30), as a DXF one has
      const flags = m.byte();
      return { type: "VERTEX", pairs: [pair(70, flags), ...at3(10, m.bd3())] };
    }
    case 15: {
      // 2D POLYLINE; its vertices follow as objects of their own
      const flags = m.bs();
      m.bs(); // curve type
      m.bd();
      m.bd(); // start and end width
      m.bt();
      m.bd(); // elevation
      return { type: "POLYLINE", pairs: [pair(70, flags & ~(8 | 16 | 64)), ...extrusion(m.be())] };
    }
    case 16: {
      // 3D POLYLINE
      m.byte(); // spline fitting
      const closed = m.byte() & 1;
      return { type: "POLYLINE", pairs: [pair(70, 8 | closed)] };
    }
    case 17: {
      const center = m.bd3();
      const radius = m.bd();
      const thick = m.bt();
      const n = m.be();
      const start = m.bd();
      const end = m.bd();
      return { type: "ARC", pairs: [...at(10, center), pair(40, radius), pair(50, start / DEG), pair(51, end / DEG), ...thicknessPairs(thick), ...extrusion(n)] };
    }
    case 18: {
      const center = m.bd3();
      const radius = m.bd();
      const thick = m.bt();
      return { type: "CIRCLE", pairs: [...at(10, center), pair(40, radius), ...thicknessPairs(thick), ...extrusion(m.be())] };
    }
    case 19:
      return lineEntity(c);
    case 20:
    case 21:
    case 22:
    case 23:
    case 24:
    case 25:
    case 26:
      return dimensionEntity(c, type);
    case 27:
      // a point's height (group 30) is kept, as a 3D point is in the DXF reader
      return { type: "POINT", pairs: at3(10, m.bd3()) };
    case 34:
      return viewportEntity(c);
    case 31:
    case 32: {
      // SOLID and TRACE: four corners in the OCS
      const thick = m.bt();
      m.bd(); // elevation
      const corners = [m.rd2(), m.rd2(), m.rd2(), m.rd2()];
      return { type: name, pairs: [...corners.flatMap((p, i) => at(10 + i, p)), ...thicknessPairs(thick), ...extrusion(m.be())] };
    }
    case 35: {
      const center = m.bd3();
      const major = m.bd3();
      const n = m.bd3();
      const ratio = m.bd();
      const t0 = m.bd();
      const t1 = m.bd();
      return { type: "ELLIPSE", pairs: [...at(10, center), ...at(11, major), pair(40, ratio), pair(41, t0), pair(42, t1), ...extrusion(n)] };
    }
    case 36:
      return splineEntity(c);
    case 37: // REGION
    case 38: // 3DSOLID
    case 39: // BODY
      return modelerEntity(c, name);
    case 44:
      return mtextEntity(c);
    case 45: {
      // LEADER: its path; the arrowhead and the note are left to other objects
      m.bit();
      m.bs(); // annotation type
      m.bs(); // path type
      const count = m.bl();
      m.room(count * 6);
      const pairs: Pair[] = [];
      for (let k = 0; k < count; k++) pairs.push(...at(10, m.bd3()));
      return { type: "LEADER", pairs };
    }
    case 77:
      return lwPolyline(c);
    case 78:
      return hatchEntity(c);
    case 28:
      return faceEntity(c);
    case 29: {
      // a polyface mesh; its vertices and face records follow as objects of their own
      m.bs(); // vertex count
      m.bs(); // face count
      return { type: "POLYLINE", pairs: [pair(70, 64)] };
    }
    case 30: {
      // a polygon mesh; its vertices follow as objects of their own
      const flags = m.bs();
      const smooth = m.bs();
      const mCount = m.bs();
      const nCount = m.bs();
      const mDensity = m.bs();
      const nDensity = m.bs();
      return {
        type: "POLYLINE",
        pairs: [pair(70, flags | 16), pair(71, mCount), pair(72, nCount), pair(73, mDensity), pair(74, nDensity), pair(75, smooth)],
      };
    }
    case 12: {
      // a polygon mesh's vertex, which belongs to its polygon mesh (flag 64)
      const flags = m.byte();
      return { type: "VERTEX", pairs: [pair(70, flags | 64), ...at3(10, m.bd3())] };
    }
    case 13: {
      // a polyface mesh's position vertex (flags 128 and 64)
      const flags = m.byte();
      return { type: "VERTEX", pairs: [pair(70, flags | 192), ...at3(10, m.bd3())] };
    }
    case 14: {
      // a polyface mesh's face record: its corners' numbers among the positions (71 to 74, 0 for none)
      const corners = [m.bs(), m.bs(), m.bs(), m.bs()];
      return { type: "VERTEX", pairs: [pair(70, 128), ...corners.map((v, k) => pair(71 + k, v))] };
    }
    case 40: // RAY
    case 41: // XLINE
      return rayEntity(c, type === 40 ? "RAY" : "XLINE");
    case 46: // TOLERANCE
      return toleranceEntity(c);
    case 47: // MLINE
      return mlineEntity(c);
    case 33: // SHAPE
      return shapeEntity(c);
    case 4: // BLOCK
    case 5: // ENDBLK
    case 6: // SEQEND
      return null;
    default:
      if (className === "LWPOLYLINE" || className === "LWPLINE") return lwPolyline(c);
      if (className === "HATCH") return hatchEntity(c);
      if (CLASS_DIMENSIONS.has(className)) return dimensionEntity(c, 0);
      if (className === "MESH") return meshEntity(c);
      // a table begins as an insert of the anonymous block that draws it
      if (className === "ACAD_TABLE") return { ...insertEntity(c, false), type: "ACAD_TABLE" };
      if (className === "MULTILEADER") return multileaderEntity(c);
      if (className === "WIPEOUT") return wipeoutEntity(c);
      if (className === "IMAGE") return imageEntity(c);
      if (className === "LIGHT") return lightEntity(c);
      if (className === "HELIX") return helixEntity(c);
      // a surface's modeler geometry starts as a solid's does; its isolines and sweep fields come after it and are not read
      if (SURFACE_CLASSES.has(className)) return modelerEntity(c, className);
      if (className === "SECTIONOBJECT") return sectionObjectEntity(c);
      if (UNDERLAY_CLASSES.has(className)) return underlayEntity(c, className);
      return { type: name || "UNKNOWN", pairs: [] };
  }
}

/**
 * A 3DFACE: its four corners in world coordinates (a triangle's fourth is its third) and its invisible
 * edges (70). From R2000 the first corner is raw and each later one is a change to the one before.
 */
function faceEntity(c: Ctx): Body {
  const m = c.m;
  let corners: { x: number; y: number; z: number }[];
  let flags = 0;
  if (c.f.v >= 1015) {
    const noFlags = m.bit() === 1;
    const zIsZero = m.bit() === 1;
    const x = m.rd();
    const y = m.rd();
    const z = zIsZero ? 0 : m.rd();
    const second = dd3(m, { x, y, z });
    const third = dd3(m, second);
    const fourth = dd3(m, third);
    corners = [{ x, y, z }, second, third, fourth];
    if (!noFlags) flags = m.bs();
  } else {
    corners = [m.bd3(), m.bd3(), m.bd3(), m.bd3()];
    flags = m.bs();
  }
  return { type: "3DFACE", pairs: [...at3(10, corners[0]), ...at3(11, corners[1]), ...at3(12, corners[2]), ...at3(13, corners[3]), pair(70, flags)] };
}

/** A MESH's edges and their creases, as DXF pairs; none when they run past its data (the mesh is then smooth all over). */
function meshCreases(m: Ctx["m"]): ReturnType<typeof pair>[] {
  const fits = (bits: number): boolean => {
    try {
      m.room(bits);
      return true;
    } catch {
      return false;
    }
  };
  const edges = m.bl();
  if (!fits(edges * 4)) return [];
  const ends: number[] = [];
  for (let k = 0; k < 2 * edges; k++) ends.push(m.bl());
  const creases = m.bl();
  if (!fits(creases * 2)) return [];
  const values: number[] = [];
  for (let k = 0; k < creases; k++) values.push(m.bd());
  return [pair(94, edges), ...ends.map((v) => pair(90, v)), pair(95, creases), ...values.map((v) => pair(140, v))];
}

/**
 * A MESH (AcDbSubDMesh), as a DXF one: its vertices (92, and 10 to 30) and its face list (93 items: each
 * face's corner count, then its corners' indices from 0). One with a subdivision level gives that too (91), its edges
 * (94 pairs of 90) and their creases (95 values of 140), for the DXF reader to smooth it by.
 */
function meshEntity(c: Ctx): Body {
  const m = c.m;
  m.bs(); // version
  m.bit(); // blend crease
  const level = m.bl();
  const count = m.bl();
  m.room(count * 6);
  const verts: { x: number; y: number; z: number }[] = [];
  for (let k = 0; k < count; k++) verts.push(m.bd3());
  const size = m.bl();
  m.room(size * 2);
  const items: number[] = [];
  let used = 0;
  while (used < size) {
    const corners = m.bl();
    if (corners < 0 || used + corners + 1 > size) throw new Error("a MESH face runs past its face list");
    items.push(corners);
    for (let k = 0; k < corners; k++) items.push(m.bl());
    used += corners + 1;
  }
  const pairs = [pair(92, count), ...verts.flatMap((p) => at3(10, p)), pair(93, size), ...items.map((v) => pair(90, v))];
  if (level > 0) pairs.push(pair(91, level), ...meshCreases(m));
  return { type: "MESH", pairs };
}

/**
 * A HATCH: from R2004 its gradient (on, angle in radians, shift, one colour and tint, each colour's
 * place with its 421 true colour or 63 index, and the name, as DXF's 450 to 470), then its elevation, extrusion,
 * pattern name, solid fill flag, loops and pattern lines, as the groups a DXF HATCH has them in
 * (angles in degrees).
 */
function hatchEntity(c: Ctx): Body {
  const m = c.m;
  const v = c.f.v;
  const pairs: Pair[] = [];
  const gradient: Pair[] = [];
  if (v >= 1018) {
    const on = m.bl() !== 0;
    const reserved = m.bl();
    const angle = m.bd();
    const shift = m.bd();
    const single = m.bl();
    const tint = m.bd();
    const colours = m.bl();
    m.room(colours);
    const blocks: Pair[] = [];
    for (let k = 0; k < colours; k++) {
      blocks.push(pair(463, m.bd()));
      const { rgb, index } = cmcColor(c);
      blocks.push(rgb !== null ? pair(421, rgb) : pair(63, index));
    }
    const name = text(c);
    if (on) gradient.push(pair(450, 1), pair(451, reserved), pair(460, angle), pair(461, shift), pair(452, single), pair(462, tint), pair(453, colours), ...blocks, pair(470, name));
  }
  const z = m.bd();
  const n = m.bd3();
  pairs.push(pair(10, 0), pair(20, 0), pair(30, z), ...extrusion(n));
  pairs.push(pair(2, text(c)));
  const solid = m.bit();
  pairs.push(pair(70, solid), pair(71, m.bit()), ...gradient);
  const loops = m.bl();
  m.room(loops);
  pairs.push(pair(91, loops));
  let derived = false;
  const deg = (rad: number): number => rad / DEG;
  for (let k = 0; k < loops; k++) {
    const flags = m.bl();
    if ((flags & 4) !== 0) derived = true;
    pairs.push(pair(92, flags));
    if ((flags & 2) === 0) {
      const edges = m.bl();
      m.room(edges);
      pairs.push(pair(93, edges));
      for (let j = 0; j < edges; j++) {
        const kind = m.byte();
        pairs.push(pair(72, kind));
        if (kind === 1) {
          pairs.push(...at(10, m.rd2()), ...at(11, m.rd2()));
        } else if (kind === 2) {
          pairs.push(...at(10, m.rd2()), pair(40, m.bd()), pair(50, deg(m.bd())), pair(51, deg(m.bd())), pair(73, m.bit()));
        } else if (kind === 3) {
          pairs.push(...at(10, m.rd2()), ...at(11, m.rd2()), pair(40, m.bd()), pair(50, deg(m.bd())), pair(51, deg(m.bd())), pair(73, m.bit()));
        } else if (kind === 4) {
          const degree = m.bl();
          const rational = m.bit();
          const periodic = m.bit();
          const knots = m.bl();
          const ctrl = m.bl();
          m.room(knots + ctrl);
          pairs.push(pair(94, degree), pair(73, rational), pair(74, periodic), pair(95, knots), pair(96, ctrl));
          for (let q = 0; q < knots; q++) pairs.push(pair(40, m.bd()));
          for (let q = 0; q < ctrl; q++) {
            pairs.push(...at(10, m.rd2()));
            if (rational) pairs.push(pair(42, m.bd()));
          }
          if (v >= 1024) {
            const fit = m.bl();
            m.room(fit);
            if (fit > 0) {
              pairs.push(pair(97, fit));
              for (let q = 0; q < fit; q++) pairs.push(...at(11, m.rd2()));
              pairs.push(...at(12, m.rd2()), ...at(13, m.rd2()));
            }
          }
        } else {
          throw new Error(`a hatch edge of unknown type ${kind}`);
        }
      }
    } else {
      const bulged = m.bit();
      const closed = m.bit();
      const count = m.bl();
      m.room(count);
      pairs.push(pair(72, bulged), pair(73, closed), pair(93, count));
      for (let j = 0; j < count; j++) {
        pairs.push(...at(10, m.rd2()));
        if (bulged) pairs.push(pair(42, m.bd()));
      }
    }
    // the objects the loop was made from, whose handles are in the handle stream
    m.bl();
    pairs.push(pair(97, 0));
  }
  pairs.push(pair(75, m.bs()), pair(76, m.bs()));
  if (!solid) {
    pairs.push(pair(52, deg(m.bd())), pair(41, m.bd()), pair(77, m.bit()));
    const lines = m.bs();
    m.room(lines);
    pairs.push(pair(78, lines));
    for (let k = 0; k < lines; k++) {
      pairs.push(pair(53, deg(m.bd())), pair(43, m.bd()), pair(44, m.bd()), pair(45, m.bd()), pair(46, m.bd()));
      const dashes = m.bs();
      m.room(dashes);
      pairs.push(pair(79, dashes));
      for (let j = 0; j < dashes; j++) pairs.push(pair(49, m.bd()));
    }
  }
  if (derived) m.bd(); // pixel size
  return { type: "HATCH", pairs };
}

function lineEntity(c: Ctx): Body {
  const m = c.m;
  let a: { x: number; y: number; z: number };
  let b: { x: number; y: number; z: number };
  if (c.f.v <= 1014) {
    a = m.bd3();
    b = m.bd3();
  } else {
    // the end is stored as a change from the start; a flat line has no heights (its Z are zero flag), so both are 0
    const flat = m.bit() === 1;
    const ax = m.rd();
    const bx = m.dd(ax);
    const ay = m.rd();
    const by = m.dd(ay);
    const az = flat ? 0 : m.rd();
    const bz = flat ? 0 : m.dd(az);
    a = { x: ax, y: ay, z: az };
    b = { x: bx, y: by, z: bz };
  }
  // the heights go out as groups 30 and 31, as AutoCAD writes them, so a 3D line keeps its height in both readers
  const thick = m.bt();
  const n = m.be();
  return { type: "LINE", pairs: [...at3(10, a), ...at3(11, b), ...thicknessPairs(thick), ...extrusion(n)] };
}

/**
 * The embedded MTEXT of a multi-line attribute (R2018 on, kind byte 2 or 4), read from the data stream in the order of
 * LibreDWG's AcDbMTextObjectEmbedded (dwg_spec_shared.h): the object's flags (entity mode, reactor count, extension
 * dictionary and data set bits, colour, line type scale, the line type, material, shadow and plot style flags, the
 * visual style bits, invisibility and line weight), then the MTEXT's box and text, its background fill (when its fill
 * flag has 1 or 16 set: a scale, a colour and a transparency), an annotation scale record (when its bit is set) and
 * the annotative data bytes. The handles among them (owner, reactors, extension dictionary, layer, line type, material,
 * shadow, plot style and visual styles) are in the handle stream, so they are not read here. Returns the text and the
 * MTEXT's groups: 10, 40 (text height), 41 (width), 46 (rectangle height), 71, 72, 73 and 44, as the DXF file gives them.
 */
function embeddedMtext(c: Ctx): { text: string; pairs: Pair[] } {
  const m = c.m;
  m.bb(); // the entity mode
  m.bl(); // the reactor count
  m.bit(); // the extension dictionary is missing (its handle is in the handle stream)
  m.bit(); // the data set bit
  m.bs(); // the colour index
  m.bd(); // the line type scale
  m.bb(); // the line type flags
  m.bb(); // the material flags
  m.byte(); // the shadow flags
  m.bb(); // the plot style flags
  m.bit(); // the full visual style
  m.bit(); // the face visual style
  m.bit(); // the edge visual style
  m.bs(); // the invisibility
  m.byte(); // the line weight
  const ins = m.bd3();
  m.bd3(); // the extrusion
  const dir = m.bd3();
  const width = m.bd();
  const rectHeight = m.bd();
  const height = m.bd();
  const attach = m.bs();
  const flow = m.bs();
  m.bd(); // the extents height
  m.bd(); // the extents width
  const value = text(c);
  const spacingStyle = m.bs();
  const spacing = m.bd();
  m.bit(); // a flag not read by Rodeo
  const fill = m.bl();
  if ((fill & 17) !== 0) {
    m.bd(); // the fill scale
    cmcColor(c); // the fill colour
    m.bl(); // the fill transparency
  }
  if (m.bit() === 1) {
    // the annotation scale record: its class version, the flag, the attachment, the axis, the point, the box and the columns
    m.bs();
    m.bit();
    m.bl();
    m.bd3();
    m.bd3();
    m.bd();
    m.bd();
    m.bd();
    m.bd();
    const column = m.bs();
    if (column !== 0) {
      const heights = m.bl();
      m.bd(); // the column width
      m.bd(); // the gutter
      const auto = m.bit();
      m.bit(); // the flow reversal
      if (auto === 0 && column === 2) {
        if (heights > 100000) throw new RangeError("the column heights of a multi-line attribute are past any sane count");
        for (let i = 0; i < heights; i++) m.bd();
      }
    }
  }
  const size = m.bs(); // the annotative data bytes, not kept
  if (size > 1000000) throw new RangeError("the annotative data of a multi-line attribute is past any sane size");
  for (let i = 0; i < size; i++) m.byte();
  return {
    text: value,
    pairs: [...at3(10, ins), pair(40, height), pair(41, width), pair(46, rectHeight), pair(71, attach), pair(72, flow), ...at3(11, dir), pair(1, value), pair(73, spacingStyle), pair(44, spacing)],
  };
}

/**
 * TEXT (1), ATTRIB (2) and ATTDEF (3): the anchor, alignment point, height, turn and justification, in the OCS.
 * An attribute then has its tag, field length and flags (group 2, 73, 70); an attribute definition has the same,
 * then its prompt (group 3), and its default value is its text (group 1).
 */
function textEntity(c: Ctx, type: number): Body {
  const m = c.m;
  const v = c.f.v;
  // the text style's handle is the first handle a text has after its common ones
  const style = c.h.handle(c.handle);
  let ins: Pt;
  let align: Pt | null = null;
  let n: { x: number; y: number; z: number };
  let rotation = 0;
  let height: number;
  let value: string;
  let hAlign = 0;
  let vAlign = 0;
  if (v <= 1014) {
    m.bd(); // elevation
    ins = m.rd2();
    align = m.rd2();
    n = m.bd3();
    m.bd(); // thickness
    m.bd(); // oblique angle
    rotation = m.bd();
    height = m.bd();
    m.bd(); // width factor
    value = text(c);
    m.bs(); // mirroring
    hAlign = m.bs();
    vAlign = m.bs();
  } else {
    // a flag byte says which values are left at their defaults
    const fl = m.byte();
    if ((fl & 1) === 0) m.rd();
    ins = m.rd2();
    if ((fl & 2) === 0) align = { x: m.dd(ins.x), y: m.dd(ins.y) };
    n = m.be();
    m.bt();
    if ((fl & 4) === 0) m.rd();
    if ((fl & 8) === 0) rotation = m.rd();
    height = m.rd();
    if ((fl & 0x10) === 0) m.rd();
    value = text(c);
    if ((fl & 0x20) === 0) m.bs();
    if ((fl & 0x40) === 0) hAlign = m.bs();
    if ((fl & 0x80) === 0) vAlign = m.bs();
  }
  const pairs = [...at(10, ins), ...(align ? at(11, align) : []), pair(40, height), pair(50, rotation / DEG), pair(1, value)];
  pairs.push(pair(72, hAlign), pair(type === 1 ? 73 : 74, vAlign), ...extrusion(n));
  if (type === 1) return { type: "TEXT", pairs, style };
  // after the text: a version byte (2010 on) and a multi-line flag (2018 on; 2 or 4 is an MTEXT inside)
  if (v >= 1024) m.byte(); // version
  const kind = v >= 1032 ? m.byte() : 1;
  const embedded: Pair[] = [];
  if (kind === 2 || kind === 4) {
    // a multi-line attribute (2 for an ATTRIB, 4 for an ATTDEF): its text is in an embedded MTEXT that comes before the tag,
    // and it is the attribute's value. The MTEXT's own groups go last, after a 101 marker, as the DXF file writes them, so
    // its 10, 40, 71 to 73 and 1 never stand before the attribute's own
    const box = embeddedMtext(c);
    if (box.text !== "") {
      const k = pairs.findIndex((q) => q.code === 1);
      if (k >= 0) pairs[k] = pair(1, box.text);
    }
    embedded.push(pair(101, "Embedded Object"), ...box.pairs);
  }
  const tag = text(c);
  const fieldLength = m.bs();
  const flags = m.byte();
  pairs.push(pair(2, tag), pair(73, fieldLength), pair(70, flags));
  if (type === 2) return { type: "ATTRIB", pairs: [...pairs, ...embedded], style };
  // a definition's lock position flag (2007 on) and duplicate-records byte (2010 on) come before its prompt
  if (v >= 1021) m.bit(); // lock position
  if (v >= 1024) m.byte(); // keep duplicate records
  pairs.push(pair(3, text(c)), ...embedded);
  return { type: "ATTDEF", pairs, style };
}

/**
 * A SHAPE (type 33): a shape drawn from a SHX shape file, which this reader does not read, so it is counted as
 * skipped. Its insertion point, size, rotation, width factor and oblique angle are read and kept as the DXF groups give
 * them (10, 40, 50, 41, 51). LibreDWG's dwg.spec gives the rest of the R13 layout: a bit double thickness (kept as
 * group 39 when it is not zero), a BS style index (read and dropped) and the extrusion (read and dropped). The style
 * handle comes after the common handles and is read and dropped too: it names the STYLE that holds the shape file
 * (es.shx in the R2000 sample), and the shape's name (group 2 in the DXF file) is the shape's entry in that file, which
 * Rodeo does not read, so no name is kept. Checked against the R2000 sample entities-2d.dwg and its DXF twin.
 */
function shapeEntity(c: Ctx): Body {
  const m = c.m;
  const ins = m.bd3();
  const scale = m.bd();
  const rotation = m.bd();
  const widthFactor = m.bd();
  const oblique = m.bd();
  const thickness = m.bd();
  m.bs(); // the style index in the STYLE table
  m.bd3(); // the extrusion
  c.h.handle(c.handle); // the style's handle
  const pairs = [...at3(10, ins), pair(40, scale), pair(50, rotation / DEG), pair(41, widthFactor), pair(51, oblique / DEG)];
  if (thickness !== 0) pairs.push(pair(39, thickness));
  return { type: "SHAPE", pairs };
}

/** MTEXT: its anchor, direction, height, attachment and text, in world coordinates. */
function mtextEntity(c: Ctx): Body {
  const m = c.m;
  const ins = m.bd3();
  m.bd3(); // extrusion
  const dir = m.bd3();
  const width = m.bd(); // rectangle width, the column the text wraps at
  if (c.f.v >= 1021) m.bd(); // rectangle height
  const height = m.bd();
  const attach = m.bs();
  m.bs(); // drawing direction
  // the extents AutoCAD drew the text in: its height (group 43) and widest line (group 42)
  const extentsHeight = m.bd();
  const extentsWidth = m.bd();
  const value = text(c);
  // the line spacing style and factor (groups 73 and 44) follow the text
  const spacingStyle = m.bs();
  const spacingFactor = m.bd();
  const mask = c.f.v >= 1018 ? maskPairs(c) : [];
  // its style's handle comes after the common handles, as in a TEXT
  const style = c.h.handle(c.handle);
  return {
    type: "MTEXT",
    pairs: [...at(10, ins), ...at(11, dir), pair(40, height), pair(41, width), pair(42, extentsWidth), pair(43, extentsHeight), pair(44, spacingFactor), pair(71, attach), pair(73, spacingStyle), pair(1, value), ...mask],
    style,
  };
}

/**
 * An MTEXT's background (2004 on), after a bit Rodeo doesn't use: its flags (90: 1 a colour, 2 the drawing's background,
 * 16 a frame round the text, 2018 on), then with 1 (or 16 from 2018) its size (45), colour (63 or 421) and transparency.
 * Nothing for a text without one.
 */
function maskPairs(c: Ctx): Pair[] {
  const m = c.m;
  m.bit();
  const flags = m.bl();
  if ((flags & (c.f.v >= 1032 ? 17 : 1)) === 0) return flags & 3 ? [pair(90, flags)] : [];
  const size = m.bd();
  return [pair(90, flags), pair(45, size), ...colourPairs(cmcColor(c))];
}

/** INSERT and MINSERT: the block, where, how scaled and turned, and for MINSERT the array. */
function insertEntity(c: Ctx, array: boolean): Body {
  const m = c.m;
  const v = c.f.v;
  const ins = m.bd3();
  let sx = 1;
  let sy = 1;
  let sz = 1;
  if (v <= 1014) {
    const s = m.bd3();
    sx = s.x;
    sy = s.y;
    sz = s.z;
  } else {
    switch (m.bb()) {
      case 0:
        sx = m.rd();
        sy = m.dd(sx);
        sz = m.dd(sx);
        break;
      case 1:
        sy = m.dd(1);
        sz = m.dd(1);
        break;
      case 2:
        sx = m.rd();
        sy = sx;
        sz = sx;
        break;
    }
  }
  const rotation = m.bd();
  const n = m.bd3();
  const hasAttribs = m.bit() === 1;
  if (v >= 1018 && hasAttribs) m.bl(); // owned attributes
  const pairs = [...at3(10, ins), pair(41, sx), pair(42, sy), pair(43, sz), pair(50, rotation / DEG), ...extrusion(n)];
  if (array) pairs.push(pair(70, m.bs()), pair(71, m.bs()), pair(44, m.bd()), pair(45, m.bd()));
  return { type: "INSERT", pairs, ref: c.h.handle(c.handle) };
}

/** A DIMENSION of any kind: drawn through its anonymous block, placed at its clone insertion point. */
function dimensionEntity(c: Ctx, type: number): Body {
  const m = c.m;
  const v = c.f.v;
  if (v >= 1024) m.byte(); // version
  const n = m.bd3();
  const mid = m.rd2(); // text middle point
  // the elevation is the z of the text middle point and of the clone point (and of the arc point of an angular dimension)
  const elevation = m.bd();
  // the flags (group 70 apart from the kind, as LibreDWG's dwg.spec decodes them): bit 0 clear is 128 (the text moved off its
  // default place), bit 1 is 32 (the block is the dimension's own); bit 3 is set in every public sample and not known
  const flags = m.byte();
  const typed = text(c); // the override text, as typed (empty when the measurement is shown)
  m.bd(); // text rotation
  m.bd(); // horizontal direction
  m.bd3(); // insertion scale
  m.bd(); // insertion rotation
  if (v >= 1015) {
    m.bs(); // attachment point
    m.bs(); // line spacing style
    m.bd(); // line spacing factor
    m.bd(); // measurement
  }
  if (v >= 1021) {
    m.bit();
    m.bit();
    m.bit(); // flipped arrows
  }
  const clone = m.rd2();
  // the defining points of this type come after the common data and before the handles
  const points = dimensionPoints(m, type, elevation);
  c.h.handle(c.handle); // dimension style
  const kind = DIMENSION_KINDS[type];
  const group70 = kind === undefined ? [] : [pair(70, kind | (flags & 2 ? 32 : 0) | (flags & 1 ? 0 : 128) | (points.xType ? 64 : 0))];
  const pairs = [
    ...at3(11, { x: mid.x, y: mid.y, z: elevation }),
    ...at3(12, { x: clone.x, y: clone.y, z: elevation }),
    ...group70,
    ...(typed !== "" ? [pair(1, typed)] : []),
    ...points.pairs,
    ...extrusion(n),
  ];
  return { type: "DIMENSION", pairs, ref: c.h.handle(c.handle) };
}

/**
 * The defining points of a DIMENSION by its DXF type (20 ordinate to 26 diameter), as DXF groups: the
 * order follows ACadSharp's reader (its DwgObjectReader, readDim...). A linear dimension's rotation is
 * group 50 and an aligned or linear one's extension line rotation group 52, both in degrees. Class
 * dimensions (type 0) have no points read here.
 */
function dimensionPoints(m: Bits, type: number, elevation: number): { pairs: Pair[]; xType: boolean } {
  const pairs = dimensionPointPairs(m, type, elevation);
  // an ordinate dimension ends with a flags byte whose bit 0 is its X type (group 70's 64)
  const xType = type === 20 ? (m.byte() & 1) === 1 : false;
  return { pairs, xType };
}

/** The DXF kind (group 70's low bits) of each fixed DIMENSION type: 20 ordinate (6) to 26 diameter (3). */
const DIMENSION_KINDS: Readonly<Record<number, number>> = { 20: 6, 21: 0, 22: 1, 23: 5, 24: 2, 25: 4, 26: 3 };

function dimensionPointPairs(m: Bits, type: number, elevation: number): Pair[] {
  const flat = (p: { x: number; y: number }): { x: number; y: number; z: number } => ({ x: p.x, y: p.y, z: elevation });
  switch (type) {
    case 20: {
      // ordinate: definition point, feature location, leader end (the flags byte after them is read by dimensionPoints)
      const d = m.bd3();
      const f = m.bd3();
      const l = m.bd3();
      return [...at3(10, d), ...at3(13, f), ...at3(14, l)];
    }
    case 21:
    case 22: {
      // linear and aligned: the two extension line points, the definition point, the extension line rotation;
      // a linear one then has its dimension rotation
      const f = m.bd3();
      const s = m.bd3();
      const d = m.bd3();
      const ext = m.bd();
      const pairs = [...at3(13, f), ...at3(14, s), ...at3(10, d), pair(52, ext / DEG)];
      if (type === 21) pairs.push(pair(50, m.bd() / DEG));
      return pairs;
    }
    case 23: {
      // angular, three points: the definition point, the two line ends and the angle's vertex
      const d = m.bd3();
      const f = m.bd3();
      const s = m.bd3();
      const vertex = m.bd3();
      return [...at3(10, d), ...at3(13, f), ...at3(14, s), ...at3(15, vertex)];
    }
    case 24: {
      // angular, two lines: the arc's point (2RD, at the text's elevation), the line ends, the vertex and the definition point
      const arc = m.rd2();
      const f = m.bd3();
      const s = m.bd3();
      const vertex = m.bd3();
      const d = m.bd3();
      return [...at3(16, flat(arc)), ...at3(13, f), ...at3(14, s), ...at3(15, vertex), ...at3(10, d)];
    }
    case 25:
    case 26: {
      // radius and diameter: the definition point and the vertex (a diameter has its vertex first), then the leader length
      const first = m.bd3();
      const second = m.bd3();
      const d = type === 25 ? first : second;
      const vertex = type === 25 ? second : first;
      const leader = m.bd();
      return [...at3(10, d), ...at3(15, vertex), pair(40, leader)];
    }
    default:
      return [];
  }
}

/** RAY and XLINE: the point they start from and the direction they run in (a unit vector). */
function rayEntity(c: Ctx, type: "RAY" | "XLINE"): Body {
  const m = c.m;
  const start = m.bd3();
  const dir = m.bd3();
  return { type, pairs: [...at(10, start), ...at(11, dir)] };
}

/**
 * A LIGHT, a class of its own (from R2007): its class version, name, type (1 distant, 2 point, 3 spot), status, colour,
 * plot glyph, intensity, position (10) and target (11). Given as DXF's LIGHT group codes (1, 70, 290, 63 or 421, 40, 10
 * and 11), which dxf.ts places. The fields after the target (attenuation, hotspot and falloff angles, shadows) are not read.
 * Checked on the example files: the falloff and hotspot angles, and the shadow flag, match their DXF twins' 50, 51 and 293.
 */
function lightEntity(c: Ctx): Body {
  const m = c.m;
  m.bl(); // class version
  const name = text(c);
  const type = m.bs();
  const on = m.bit();
  const colour = cmcColor(c);
  m.bit(); // plot glyph
  const intensity = m.bd();
  const at = m.bd3();
  const target = m.bd3();
  return { type: "LIGHT", pairs: [pair(1, name), pair(70, type), pair(290, on), ...colourPairs(colour), pair(40, intensity), ...at3(10, at), ...at3(11, target)] };
}

/**
 * A HELIX, a class of its own (from R2007). Its data is its spline's, read with the heights of its control points, then
 * its own fields: the major and maintenance versions (BL), the axis base point, the start point and the axis vector (3BD
 * each), the top radius (BD), the turns and the turn height (BD each), the handedness (B) and the constraint type (RC). They are given as the DXF's HELIX groups after an AcDbHelix marker, which the DXF walker reads (dxf.ts:
 * helixSpline, helixFields).
 */
function helixEntity(c: Ctx): Body {
  const m = c.m;
  const spline = splineEntity(c, true);
  const major = m.bl();
  const minor = m.bl();
  const base = m.bd3();
  const start = m.bd3();
  const axis = m.bd3();
  const radius = m.bd();
  const turns = m.bd();
  const turnHeight = m.bd();
  const handed = m.bit();
  const constrain = m.byte(); // the constraint type (RC, a raw byte): 0 turn height, 1 turns, 2 height
  return {
    type: "HELIX",
    pairs: [
      ...spline.pairs,
      pair(100, "AcDbHelix"),
      pair(90, major),
      pair(91, minor),
      ...at3(10, base),
      ...at3(11, start),
      ...at3(12, axis),
      pair(40, radius),
      pair(41, turns),
      pair(42, turnHeight),
      pair(290, handed),
      pair(280, constrain),
    ],
  };
}

/** The underlay classes (a PDF, DWF or DGN page or sheet placed in the drawing) and their definition objects. */
const UNDERLAY_CLASSES = new Set(["PDFUNDERLAY", "DWFUNDERLAY", "DGNUNDERLAY"]);
const UNDERLAY_DEFINITIONS = new Set(["PDFDEFINITION", "DWFDEFINITION", "DGNDEFINITION"]);

/**
 * An underlay (PDFUNDERLAY, DWFUNDERLAY or DGNUNDERLAY), read in the order LibreDWG's dwg2.spec and ACadSharp give
 * (from R2010): its normal (3BD, DXF 210), insertion point (3BD, 10), rotation (BD, radians in the DWG, degrees in DXF 50),
 * scales in x, y and z (3BD, 41 to 43), flags (RC, 280: 1 clip, 2 on, 4 monochrome, 8 adjust for background), contrast
 * (RC, 281), fade (RC, 282) and its clip boundary (a BL count, then a 2RD per point, 11 and 21). The definition's handle
 * (DXF 340) is the first handle after the entity's own. Flag 16 is set in every public file with an underlay (AC1018
 * Underlay.dwg, three files), and none of them has a second list after the boundary, so no inverted boundary is read
 * for it: reading a BS count there ran the data into garbage. Checked against the DXF twins in `dwg.check.ts`.
 */
function underlayEntity(c: Ctx, type: string): Body {
  const m = c.m;
  const normal = m.bd3();
  const at0 = m.bd3();
  const angle = m.bd();
  const scale = m.bd3();
  const flags = m.byte();
  const contrast = m.byte();
  const fade = m.byte();
  const count = m.bl();
  m.room(count * 16);
  const clip: Pt[] = [];
  for (let k = 0; k < count; k++) clip.push(m.rd2());
  const def = c.h.handle(c.handle);
  const pairs: Pair[] = [
    ...at3(210, normal),
    ...at3(10, at0),
    pair(50, angle / DEG),
    pair(41, scale.x),
    pair(42, scale.y),
    pair(43, scale.z),
    pair(280, flags),
    pair(281, contrast),
    pair(282, fade),
    ...clip.flatMap((p) => at(11, p)),
    pair(340, def.toString(16).toUpperCase()),
  ];
  return { type, pairs };
}

/**
 * A PDFDEFINITION, DWFDEFINITION or DGNDEFINITION (an AcDbUnderlayDefinition): the file it names (TV, DXF 1) and its
 * page, sheet or model name (TV, DXF 2). Nothing else is in the object.
 */
function underlayDefOf(c: Ctx): { file: string; page: string } {
  const file = text(c).trim();
  const page = text(c).trim();
  return { file, page };
}

/**
 * A SECTIONOBJECT (a live section, a class entity from AutoCAD 2018): its state (BS, DXF 90), flags (BL, 91), name
 * (text, in the string stream), vertical direction (3BD, 10), top and bottom heights (BD, 40 and 41), indicator
 * transparency (BL, 70), indicator colour (a CMC, read by cmcColor, DXF 62), its boundary vertices (a BL count, DXF 92,
 * then a 3BD each, 11), its back-line vertices (a BL count, DXF 93, then a 3BD each, 12) and its settings handle (DXF
 * 360, the first handle after the entity's own). The order is the one the DXF twin gives, checked on LiveSection1.dwg.
 * The back-line vertices are not seen in any file read so far (their count is 0), so their layout is the boundary's.
 */
function sectionObjectEntity(c: Ctx): Body {
  const m = c.m;
  const state = m.bs();
  const flags = m.bl();
  const name = text(c);
  const direction = m.bd3();
  const top = m.bd();
  const bottom = m.bd();
  const transparency = m.bl();
  const colour = cmcColor(c);
  // each vertex is at least six bits (three BD flags), so a damaged count is caught before the loop
  const count = m.bl();
  m.room(count * 6);
  const boundary: { x: number; y: number; z: number }[] = [];
  for (let k = 0; k < count; k++) boundary.push(m.bd3());
  const back = m.bl();
  m.room(back * 6);
  const backLine: { x: number; y: number; z: number }[] = [];
  for (let k = 0; k < back; k++) backLine.push(m.bd3());
  const settings = c.h.handle(c.handle);
  const pairs: Pair[] = [
    pair(90, state),
    pair(91, flags),
    pair(1, name),
    ...at3(10, direction),
    pair(40, top),
    pair(41, bottom),
    pair(70, transparency),
    colour.rgb !== null ? pair(420, colour.rgb) : pair(62, colour.index),
    pair(92, boundary.length),
    ...boundary.flatMap((p) => at3(11, p)),
    pair(93, backLine.length),
    ...backLine.flatMap((p) => at3(12, p)),
    pair(360, settings.toString(16).toUpperCase()),
  ];
  return { type: "SECTIONOBJECT", pairs };
}

/** A colour (from cmcColor) as DXF's 421 (true colour) or 63 (index colour) group. */
function colourPairs(colour: { rgb: number | null; index: number }): Pair[] {
  return colour.rgb !== null ? [pair(421, colour.rgb)] : [pair(63, colour.index)];
}

/**
 * A SUN object (a non-graphic object, from R2007; the objectHead has been read): its version, whether it is on, its colour,
 * intensity, whether it casts shadows, its Julian day (91) and time of day in milliseconds (92). Read into a light of the
 * kind "sun" (see dxf.ts). The shadow settings after these are not kept.
 */
function sunOf(c: Ctx): DxfLight {
  const m = c.m;
  m.bl(); // version
  const on = m.bit() === 1;
  const colour = cmcColor(c);
  const intensity = m.bd();
  m.bit(); // casts shadows (not kept)
  const julianDay = m.bl();
  const millisOfDay = m.bl();
  const color = colour.rgb ?? (colour.index >= 1 && colour.index <= 255 ? aciColor(colour.index) : undefined);
  return {
    kind: "sun",
    name: "",
    on,
    intensity,
    ...(color !== undefined ? { color } : {}),
    ...(colour.index >= 1 && colour.index <= 255 ? { index: colour.index } : {}),
    julianDay,
    millisOfDay,
  };
}

/**
 * A WIPEOUT, a class of its own (from R2000). Its data is an IMAGE's picture frame, with no picture: a class
 * version, the insertion point and the pixel vectors (3BD each), the image size (2RD), the display flags (BS,
 * bit 1 shows it), the clipping state (B), brightness, contrast and fade (RC), from R2010 the clip mode (B), then
 * the clip boundary's type (BS: 1 a rectangle, 2 a polygon) and its vertices (BL count, 2RD each). It comes back
 * as the DXF group codes of a WIPEOUT (10 to 13, 70, 280, 71, 91 and 14/24), which the DXF walker draws.
 */
function wipeoutEntity(c: Ctx): Body {
  return pictureOf(c, "WIPEOUT");
}

/**
 * An IMAGE, a class of its own (from R2010): its picture's frame, laid out as a WIPEOUT's, then the handles of its
 * IMAGEDEF (the file name and pixel size, read by imageDefOf) and its reactor. The IMAGEDEF's handle is kept as 340, so
 * the walk and partsOf can name the picture file, as a DXF IMAGE does.
 */
function imageEntity(c: Ctx): Body {
  const body = pictureOf(c, "IMAGE");
  const def = c.h.handle(c.handle);
  c.h.handle(c.handle); // the IMAGEDEF_REACTOR
  return { type: "IMAGE", pairs: [...body.pairs, pair(340, def.toString(16).toUpperCase())] };
}

/**
 * The frame of a picture (a WIPEOUT, or an IMAGE before its handles): its class version (90), insertion point (10), the
 * pixel vectors (11, 12), its size in pixels (13), flags (70), clip state (280), the clip boundary type (71) and its points (14).
 */
function pictureOf(c: Ctx, type: string): Body {
  const m = c.m;
  const version = m.bl();
  const at0 = m.bd3();
  const u = m.bd3();
  const v = m.bd3();
  const size = m.rd2();
  const flags = m.bs();
  const clipping = m.bit();
  // brightness, contrast and fade (0 to 100 each) and, from R2010, the clip mode (0 outside, 1 inside): the DXF IMAGE's
  // groups 281, 282, 283 and 290, so a DWG picture takes the same path as a DXF one (dxf.ts imageEntity)
  const brightness = m.byte();
  const contrast = m.byte();
  const fade = m.byte();
  const clipMode = c.f.v >= 1024 ? m.bit() : 0;
  const boundary = m.bs();
  const count = m.bl();
  // each point is two raw doubles, so a damaged count stops where the data does
  m.room(count * 128);
  const pairs: Pair[] = [
    pair(90, version), ...at3(10, at0), ...at3(11, u), ...at3(12, v), ...at(13, size), pair(70, flags), pair(280, clipping),
    pair(281, brightness), pair(282, contrast), pair(283, fade), pair(290, clipMode), pair(71, boundary), pair(91, count),
  ];
  for (let k = 0; k < count; k++) pairs.push(...at(14, m.rd2()));
  return { type, pairs };
}

/**
 * TOLERANCE (a feature control frame): before R2004 a short the file does not use, then the height and
 * the dimension gap (both skipped, the box is drawn from the text). Then its insertion point, the x
 * direction of its text, its normal, the text itself, and the dimension style handle.
 */
function toleranceEntity(c: Ctx): Body {
  const m = c.m;
  if (c.f.v <= 1014) {
    m.bs();
    m.bd(); // height
    m.bd(); // dimension gap
  }
  const ins = m.bd3();
  const dir = m.bd3();
  const n = m.bd3();
  const value = text(c);
  c.h.handle(c.handle); // dimension style
  return { type: "TOLERANCE", pairs: [...at(10, ins), ...at(11, dir), pair(1, value), ...extrusion(n)] };
}

/**
 * MLINE: its scale and justification, base point and extrusion, flags (closed is bit 2) and how many
 * lines its style has. Then each vertex: its position, the direction of its segment, its miter direction,
 * and for each style line its segment parameters and its area fill parameters. Then the style handle.
 */
function mlineEntity(c: Ctx): Body {
  const m = c.m;
  const scale = m.bd();
  const justification = m.byte();
  const base = m.bd3();
  const n = m.bd3();
  const flags = m.bs();
  const lines = m.byte();
  const count = m.bs();
  const pairs: Pair[] = [pair(40, scale), pair(70, justification), ...at(10, base), pair(71, flags), pair(73, lines), pair(72, count), ...extrusion(n)];
  // each vertex is at least 18 bits, each segment or fill count at least 2, so a damaged count stops where the data does
  if (count > 0) m.room(count * 18);
  for (let k = 0; k < count; k++) {
    const p = m.bd3();
    const dir = m.bd3();
    const miter = m.bd3();
    pairs.push(...at(11, p), ...at(12, dir), ...at(13, miter));
    for (let j = 0; j < lines; j++) {
      const segs = m.bs();
      pairs.push(pair(74, segs));
      if (segs > 0) m.room(segs * 2);
      for (let s = 0; s < segs; s++) pairs.push(pair(41, m.bd()));
      const fills = m.bs();
      pairs.push(pair(75, fills));
      if (fills > 0) m.room(fills * 2);
      for (let f = 0; f < fills; f++) m.bd();
    }
  }
  const style = c.h.handle(c.handle); // the MLINESTYLE, kept as 340 for mlineStyleEntry
  pairs.push(pair(340, style.toString(16).toUpperCase()));
  return { type: "MLINE", pairs };
}

/**
 * A MLINESTYLE object after its owner and reactors, as the DXF groups it (2, 70, 3, 62 or 420 for the fill colour, then
 * per element 49, 62 or 420 and 6): its name and description (TV), its flags (BS, in DWG's own order: dxfMlineFlags), fill colour (CMC), start and end
 * angles (BD, read and not drawn), then its element count (RC) and per element its offset (BD), colour (CMC) and line type.
 * From R2018 the line type is a handle (kept as 340 and named by mlineStyleEntry); before, an index: 0 is CONTINUOUS,
 * 32766 BYBLOCK and 32767 BYLAYER, and any other index names an entry of the LTYPE table's order, which is not read,
 * so it draws by layer.
 */
function mlineStyleRecord(c: Ctx, v: number): Pair[] {
  const m = c.m;
  const name = text(c);
  const description = text(c);
  const flags = dxfMlineFlags(m.bs());
  const fill = cmcColor(c);
  m.bd(); // start angle
  m.bd(); // end angle
  const count = m.byte();
  const pairs: Pair[] = [pair(2, name), pair(70, flags), pair(3, description), ...mlineColourPairs(fill)];
  for (let k = 0; k < count && k < 1000; k++) {
    const offset = m.bd();
    const colour = cmcColor(c);
    pairs.push(pair(49, offset), ...mlineColourPairs(colour));
    if (v >= 1032) pairs.push(pair(340, c.h.handle(c.handle).toString(16).toUpperCase()));
    else {
      const index = m.bs();
      pairs.push(pair(6, index === 0 ? "CONTINUOUS" : index === 32766 ? "BYBLOCK" : "BYLAYER"));
    }
  }
  return pairs;
}

/**
 * A DWG MLINESTYLE's flag word as DXF's group 70. ODA's specification gives each DWG bit its DXF bit, and ACadSharp reads
 * them so: joints (1) and fill (2) trade places, and so do the round caps and the inner arcs (32 and 64 at the start, 512
 * and 1024 at the end). LibreDWG reads the word as DXF's unchanged. No public DWG has a style with any of these set, so
 * ODA's table is taken unchecked (dwg.md, Open questions); bits outside it pass through.
 */
const MLINE_FLAG_BITS: readonly (readonly [dwg: number, dxf: number])[] = [[1, 2], [2, 1], [16, 16], [32, 64], [64, 32], [256, 256], [512, 1024], [1024, 512]];
export function dxfMlineFlags(dwg: number): number {
  let out = dwg & ~MLINE_FLAG_BITS.reduce((all, [bit]) => all | bit, 0);
  for (const [bit, dxf] of MLINE_FLAG_BITS) if (dwg & bit) out |= dxf;
  return out;
}

/** A colour as a multiline style gives it: a true colour (420) or an index (62, 256 by layer, 0 by block). */
function mlineColourPairs(colour: { rgb: number | null; index: number }): Pair[] {
  return colour.rgb !== null ? [pair(420, colour.rgb)] : [pair(62, colour.index)];
}

/**
 * The MLINESTYLE a MLINE's style handle names, as dxf.ts reads it (see Entry.mlineStyle): each R2018 line type handle
 * named from the drawing's line types, so ByLayer, ByBlock and Continuous read as their names. Undefined when the handle
 * names no MLINESTYLE. A line type handle not in the table draws by layer.
 */
function mlineStyleEntry(db: Db, handle: number): Entry | undefined {
  const pairs = db.mlineStyles.get(handle);
  if (!pairs) return undefined;
  return {
    type: "MLINESTYLE",
    pairs: pairs.map((p) => (p.code === 340 ? pair(6, db.lineTypes.get(parseInt(p.value, 16))?.name ?? "BYLAYER") : p)),
  };
}

function lwPolyline(c: Ctx): Body {
  const m = c.m;
  const flags = m.bs();
  const width = (flags & 4) !== 0 ? m.bd() : null; // constant width, kept as the pen weight
  if ((flags & 8) !== 0) m.bd(); // elevation
  const thick = (flags & 2) !== 0 ? m.bd() : 0; // thickness, which extrudes the outline (group 39)
  const n = (flags & 1) !== 0 ? m.bd3() : { x: 0, y: 0, z: 1 };
  const count = m.bl();
  const bulges = (flags & 0x10) !== 0 ? m.bl() : 0;
  const ids = (flags & 0x400) !== 0 ? m.bl() : 0;
  const widths = (flags & 0x20) !== 0 ? m.bl() : 0;
  // each point, bulge, vertex id (BL) and width (two BDs) takes at least this many bits, so a damaged count stops where the data does
  m.room(count * 2 + bulges * 2 + ids * 2 + widths * 4);
  const pts: Pt[] = [];
  if (c.f.v <= 1014) {
    for (let k = 0; k < count; k++) pts.push(m.rd2());
  } else if (count > 0) {
    // each vertex after the first is stored as a change from the one before
    let p = m.rd2();
    pts.push(p);
    for (let k = 1; k < count; k++) {
      p = { x: m.dd(p.x), y: m.dd(p.y) };
      pts.push(p);
    }
  }
  const bulge: number[] = [];
  for (let k = 0; k < bulges; k++) bulge.push(m.bd());
  for (let k = 0; k < ids; k++) m.bl(); // vertex ids: not used by the drawing
  // per-vertex start and end widths, read but not drawn as a taper
  const taper: [number, number][] = [];
  for (let k = 0; k < widths; k++) taper.push([m.bd(), m.bd()]);
  const pairs: Pair[] = [pair(70, (flags & 0x200) !== 0 ? 1 : 0)];
  if (width !== null) pairs.push(pair(43, width));
  pts.forEach((p, k) => {
    pairs.push(...at(10, p), pair(42, bulge[k] ?? 0));
    const t = taper[k];
    if (t) pairs.push(pair(40, t[0]), pair(41, t[1]));
  });
  return { type: "LWPOLYLINE", pairs: [...pairs, ...thicknessPairs(thick), ...extrusion(n)] };
}

/**
 * VIEWPORT (34): the view a paper-space viewport shows, with the group codes the DXF VIEWPORT gives it:
 * its centre on the sheet (10 to 30), its width and height (40, 41), the view's direction (16), target
 * (17), twist (51, degrees), height (45), lens (42), clips (43, 44), snap angle (50, degrees) and view
 * centre (12, 22), its frozen layers (331), status (90), render mode (281) and clip outline (340). The scale is the sheet
 * height over the view height. Before AutoCAD 2000 the record holds only the centre and
 * size: the view is in the entity's extended data (ACAD, MVIEW), which the DXF reader takes it from (viewportView).
 */
function viewportEntity(c: Ctx): Body {
  const m = c.m;
  const centre = m.bd3();
  const width = m.bd();
  const height = m.bd();
  if (c.f.v < 1015) return { type: "VIEWPORT", pairs: [...at3(10, centre), pair(40, width), pair(41, height)] };
  const target = m.bd3();
  const direction = m.bd3();
  const twist = m.bd();
  const viewHeight = m.bd();
  const lens = m.bd();
  const front = m.bd();
  const back = m.bd();
  const snapAngle = m.bd();
  const viewCentre = m.rd2();
  // the snap base, snap unit and grid unit, the circle zoom (grid major from R2007), then the frozen layer count and the status
  m.rd2();
  m.rd2();
  m.rd2();
  m.bs();
  if (c.f.v >= 1021) m.bs();
  const frozenCount = m.bl();
  const status = m.bl();
  text(c); // the plot style sheet
  const render = m.byte();
  // the frozen layers are handles in the handle stream, after the common ones, and the clip outline's comes after them
  const frozen: number[] = [];
  for (let k = 0; k < frozenCount && k < 10000; k++) frozen.push(c.h.handle(c.handle));
  const clip = frozenCount < 10000 ? c.h.handle(c.handle) : 0;
  return {
    type: "VIEWPORT",
    pairs: [
      ...frozen.map((h) => pair(331, h.toString(16).toUpperCase())),
      ...at3(10, centre),
      pair(40, width),
      pair(41, height),
      ...at3(16, direction),
      ...at3(17, target),
      pair(51, twist / DEG),
      pair(45, viewHeight),
      pair(42, lens),
      pair(43, front),
      pair(44, back),
      pair(50, snapAngle / DEG),
      ...at(12, viewCentre),
      pair(90, status),
      pair(281, render),
      ...((status & VIEWPORT_CLIPPED) !== 0 && clip > 0 ? [pair(340, clip.toString(16).toUpperCase())] : []),
    ],
  };
}

/**
 * SPLINE: its degree, knots, control points and weights, or its fit points. `heights` keeps each control point's z (a
 * HELIX's spline, whose heights are its turns); a SPLINE's own plan drops them, as it always has.
 */
function splineEntity(c: Ctx, heights = false): Body {
  const m = c.m;
  const v = c.f.v;
  let scenario = m.bl();
  let closed = false;
  if (v >= 1027) {
    const flags = m.bl();
    const knotParameters = m.bl();
    closed = (flags & 4) !== 0;
    scenario = knotParameters === 15 || (flags & 8) === 0 ? 1 : 2;
  }
  const degree = m.bl();
  let rational = false;
  let periodic = false;
  let knots = 0;
  let ctrl = 0;
  let fit = 0;
  let weighted = false;
  let tangents: { x: number; y: number; z: number }[] = [];
  if (scenario === 1) {
    rational = m.bit() === 1;
    closed = m.bit() === 1 || closed;
    periodic = m.bit() === 1;
    m.bd(); // knot tolerance
    m.bd(); // control point tolerance
    knots = m.bl();
    ctrl = m.bl();
    weighted = m.bit() === 1;
  } else if (scenario === 2) {
    m.bd(); // fit tolerance
    tangents = [m.bd3(), m.bd3()];
    fit = m.bl();
  }
  m.room(knots * 2 + ctrl * 6 + fit * 6);
  const pairs: Pair[] = [pair(70, (closed ? 1 : 0) | (periodic ? 2 : 0) | (rational ? 4 : 0)), pair(71, degree)];
  for (let k = 0; k < knots; k++) pairs.push(pair(40, m.bd()));
  for (let k = 0; k < ctrl; k++) {
    const p = m.bd3();
    pairs.push(...(heights ? at3(10, p) : at(10, p)));
    if (weighted) pairs.push(pair(41, m.bd()));
  }
  // the end tangents, given only where they were set
  tangents.forEach((t, i) => {
    if (t.x !== 0 || t.y !== 0) pairs.push(...at(12 + i, t));
  });
  for (let k = 0; k < fit; k++) pairs.push(...at(11, m.bd3()));
  return { type: "SPLINE", pairs };
}

/**
 * A MULTILEADER, read in the order ACadSharp reads it (DwgObjectReader.readMultiLeader): from R2010
 * a version, then its context (the leaders first in the data, then the content and the block), then
 * its own line, arrowhead, content and text settings. The groups kept are the DXF ones that
 * packages/dxf/src/read.ts draws from, with the markers: CONTEXT_DATA{ holds LEADER{ holds LEADER_LINE{. Values
 * read only to keep the streams in step are left out. The block content is the body's `ref`.
 */
function multileaderEntity(c: Ctx): Body {
  const { m, h } = c;
  const v = c.f.v;
  if (v >= 1024) m.bs(); // 270, the version
  const context = leaderContext(c);
  m.bl(); // 90, property overrides
  const pathType = m.bs(); // 170, leader line type
  cmcColor(c); // 91, leader line colour
  h.handle(c.handle); // 341, leader line type
  m.bl(); // 171, leader line weight
  const landing = m.bit(); // 290, enable landing
  const dogleg = m.bit(); // 291, enable dogleg
  const landingDistance = m.bd(); // 41, dogleg length
  const arrowhead = h.handle(c.handle); // 342, arrowhead, 0 for the default
  const arrow = m.bd(); // 42, arrowhead size
  const contentType = m.bs(); // 172, content type
  h.handle(c.handle); // 343, text style
  m.bs(); // 173, left text attachment
  m.bs(); // 95, right text attachment
  m.bs(); // 174, text angle
  m.bs(); // 175, text alignment
  cmcColor(c); // 92, text colour
  m.bit(); // 292, text frame
  h.handle(c.handle); // 344, block content
  cmcColor(c); // 93, block colour
  m.bd3(); // 10, block scale
  m.bd(); // 43, block rotation
  m.bs(); // 176, block connection type
  m.bit(); // 293, annotation scale
  if (v <= 1021) {
    // before 2010, its arrowheads, each with a flag for the default one (345)
    const arrows = m.bl();
    m.room(arrows);
    for (let k = 0; k < arrows; k++) {
      m.bit();
      h.handle(c.handle);
    }
  }
  // its block attributes: a definition (330), its text (302), index (177) and width (44)
  const labels = m.bl();
  m.room(labels);
  for (let k = 0; k < labels; k++) {
    h.handle(c.handle);
    text(c);
    m.bs();
    m.bd();
  }
  m.bit(); // 294, text direction negative
  m.bs(); // 178, text align in IPE
  m.bs(); // 179, text attachment point
  m.bd(); // 45, scale factor
  if (v >= 1024) {
    m.bs(); // 271, text attachment direction
    m.bs(); // 272, bottom text attachment
    m.bs(); // 273, top text attachment
  }
  if (v >= 1027) m.bit(); // 295, extended to text
  return {
    type: "MULTILEADER",
    pairs: [
      ...context.pairs,
      pair(170, pathType),
      pair(290, landing),
      pair(291, dogleg),
      pair(41, landingDistance),
      pair(42, arrow),
      pair(172, contentType),
      pair(342, arrowhead.toString(16).toUpperCase()),
    ],
    ref: context.ref,
  };
}

/**
 * A MULTILEADER's CONTEXT_DATA{: its leader roots first (each a LEADER{), then the content. Text (290)
 * is MText, read in full; otherwise a block (296) whose record is `ref`, placed at group 15 and turned
 * by 46. The leaders follow the context's own groups, as in the DXF layout.
 */
function leaderContext(c: Ctx): { pairs: Pair[]; ref: number } {
  const { m, h } = c;
  const v = c.f.v;
  const roots = m.bl();
  m.room(roots);
  const leaders: Pair[][] = [];
  for (let k = 0; k < roots; k++) leaders.push(leaderRoot(c));
  const pairs: Pair[] = [pair(300, "CONTEXT_DATA{")];
  m.bd(); // 40, overall scale
  m.bd3(); // 10, content base point
  pairs.push(pair(41, m.bd())); // text height
  pairs.push(pair(140, m.bd())); // arrowhead size
  m.bd(); // 145, landing gap
  m.bs(); // 174, left text attachment
  m.bs(); // 175, right text attachment
  m.bs(); // 176, text alignment
  m.bs(); // 177, block connection
  const hasText = m.bit() === 1;
  pairs.push(pair(290, hasText ? 1 : 0));
  if (hasText) {
    pairs.push(pair(304, text(c)));
    m.bd3(); // 11, normal
    h.handle(c.handle); // 340, text style
    pairs.push(...at(12, m.bd3())); // location
    pairs.push(...at(13, m.bd3())); // direction
    m.bd(); // 42, rotation
    m.bd(); // 43, boundary width
    m.bd(); // 44, boundary height
    m.bd(); // 45, line spacing factor
    m.bs(); // 170, line spacing style
    cmcColor(c); // 90, text colour
    pairs.push(pair(171, m.bs())); // attachment point
    m.bs(); // 172, flow direction
    cmcColor(c); // 91, background colour
    m.bd(); // 141, background scale
    m.bl(); // 92, background transparency
    m.bit(); // 291, background fill
    m.bit(); // 292, background mask fill
    m.bs(); // 173, column type
    m.bit(); // 293, text height automatic
    m.bd(); // 142, column width
    m.bd(); // 143, column gutter
    m.bit(); // 294, column flow reversed
    const sizes = m.bl();
    m.room(sizes);
    for (let k = 0; k < sizes; k++) m.bd(); // 144, column sizes
    m.bit(); // 295, word break
    m.bit(); // a flag this text branch ends with
  }
  // a block is only read when there is no text (296 is the ELSE of the text)
  const hasBlock = !hasText && m.bit() === 1;
  pairs.push(pair(296, hasBlock ? 1 : 0));
  let ref = 0;
  if (hasBlock) {
    ref = h.handle(c.handle); // 341, the block record
    pairs.push(pair(341, ref.toString(16).toUpperCase()));
    m.bd3(); // 14, normal
    pairs.push(...at(15, m.bd3())); // location
    pairs.push(...at(16, m.bd3())); // scale
    pairs.push(pair(46, m.bd())); // rotation, in radians
    cmcColor(c); // 93, block colour
    for (let k = 0; k < 16; k++) m.bd(); // 47, the transformation matrix, which is not used
  }
  m.bd3(); // 110, base point
  m.bd3(); // 111, base direction
  m.bd3(); // 112, base vertical
  m.bit(); // 297, normal reversed
  for (const leader of leaders) pairs.push(...leader);
  if (v >= 1024) {
    const top = m.bs(); // 273, top text attachment
    const bottom = m.bs(); // 272, bottom text attachment
    pairs.push(pair(272, bottom), pair(273, top));
  }
  pairs.push(pair(301, "}"));
  return { pairs, ref };
}

/** A LEADER{ of a MULTILEADER's context: its last point, dogleg vector and length, and its lines. */
function leaderRoot(c: Ctx): Pair[] {
  const { m } = c;
  const v = c.f.v;
  const pairs: Pair[] = [pair(302, "LEADER{")];
  pairs.push(pair(290, m.bit())); // the last leader line point is set
  pairs.push(pair(291, m.bit())); // the dogleg vector is set
  pairs.push(...at(10, m.bd3())); // the last leader line point
  pairs.push(...at(11, m.bd3())); // the dogleg vector
  const breaks = m.bl();
  m.room(breaks * 12);
  for (let k = 0; k < breaks; k++) {
    m.bd3(); // break start point
    m.bd3(); // break end point
  }
  m.bl(); // 90, leader index
  pairs.push(pair(40, m.bd())); // the dogleg's length
  const lines = m.bl();
  m.room(lines);
  for (let k = 0; k < lines; k++) pairs.push(...leaderLine(c));
  if (v >= 1024) pairs.push(pair(271, m.bs())); // text attachment direction
  pairs.push(pair(303, "}"));
  return pairs;
}

/**
 * A LEADER_LINE{: its points, then from R2010 its path type (170), arrowhead size (40), arrowhead
 * handle (341, 0 for the default) and override flags (93). The values only hold when the line sets them
 * (1, 16 and 32), so packages/dxf/src/read.ts falls back to the MULTILEADER's own.
 */
function leaderLine(c: Ctx): Pair[] {
  const { m, h } = c;
  const v = c.f.v;
  const count = m.bl();
  m.room(count * 6);
  const points: { x: number; y: number }[] = [];
  for (let k = 0; k < count; k++) points.push(m.bd3());
  const breaks = m.bl();
  m.room(breaks);
  for (let k = 0; k < breaks; k++) {
    m.bl(); // 90, segment index
    const ends = m.bl();
    m.room(ends * 12);
    for (let j = 0; j < ends; j++) {
      m.bd3(); // break start point
      m.bd3(); // break end point
    }
  }
  const pairs: Pair[] = [pair(304, "LEADER_LINE{")];
  for (const p of points) pairs.push(...at(10, p));
  pairs.push(pair(91, m.bl())); // leader line index
  if (v >= 1024) {
    const type = m.bs(); // 170, 0 invisible, 1 straight, 2 spline
    cmcColor(c); // 92, line colour
    h.handle(c.handle); // 340, line type
    m.bl(); // 171, line weight
    const size = m.bd(); // 40, arrowhead size
    const arrow = h.handle(c.handle); // 341, arrowhead
    const overrides = m.bl(); // 93, the properties this line sets itself
    pairs.push(pair(170, type), pair(40, size), pair(341, arrow.toString(16).toUpperCase()), pair(93, overrides));
  }
  pairs.push(pair(305, "}"));
  return pairs;
}

// ---- the drawing -------------------------------------------------------------------

/** A DWG file's objects in the form drawingOf reads them. `paper` is only made into entries by `emit`, when a sheet is read. */
interface DwgParts {
  readonly model: Entry[];
  readonly paper: readonly Rec[];
  readonly emit: (list: readonly Rec[]) => Entry[];
  readonly blocks: Map<string, Block>;
  readonly tables: DxfTables;
  readonly xrefs: readonly XrefDef[];
  /** the layouts as sheets (see layoutSourcesOf) */
  readonly layouts: PaperSource;
}

/**
 * Ties the entities to their layers, owners and blocks, and walks model space; paper space when
 * model space draws nothing. Polylines take their vertices, and inserts their attributes, after
 * them, as in a DXF file. The xref blocks are listed with their files, and not drawn here.
 */
function partsOf(db: Db, header: Header): DwgParts {
  const kids = new Map<number, Rec[]>();
  const model: Rec[] = [];
  const paper: Rec[] = [];
  let modelSpace = -1;
  let paperSpace = -1;
  for (const [handle, b] of db.blocks) {
    const n = b.name.toUpperCase();
    if (n === "*MODEL_SPACE") modelSpace = handle;
    else if (n === "*PAPER_SPACE") paperSpace = handle;
  }
  for (const r of db.recs) {
    if (r.mode === 2 || (r.mode === 0 && r.owner === modelSpace)) model.push(r);
    else if (r.mode === 1 || (r.mode === 0 && r.owner === paperSpace)) paper.push(r);
    else if (r.mode === 0) {
      const list = kids.get(r.owner);
      if (list) list.push(r);
      else kids.set(r.owner, [r]);
    }
  }

  const key = (handle: number): string => `*DWG${handle.toString(16).toUpperCase()}`;
  const lineTypeName = (handle: number): string | null =>
    handle === BY_BLOCK ? "BYBLOCK" : handle === CONTINUOUS ? "CONTINUOUS" : handle > 0 ? (db.lineTypes.get(handle)?.name ?? null) : null;
  // an arrowhead block by its hex handle: its key, "_NONE" for no arrowhead, empty for the default (a null handle)
  const arrowOf = (hex: string): string => {
    const handle = parseInt(hex, 16);
    const b = handle > 0 ? db.blocks.get(handle) : undefined;
    return !b ? "" : b.name.toUpperCase() === "_NONE" ? "_NONE" : key(handle);
  };
  const entryOf = (r: Rec): Entry => {
    // a multileader's arrowheads name their blocks, as its DXF does once read (leaderArrows)
    const own = r.type === "MULTILEADER" ? leaderArrows(r.pairs, arrowOf) : r.pairs;
    const pairs = [...own, pair(8, db.layers.get(r.layer)?.name ?? "0"), pair(5, r.handle.toString(16).toUpperCase())];
    // an IMAGE is named by its IMAGEDEF's file, as a DXF IMAGE's 1 is after withImages (dxf.ts)
    if (r.type === "IMAGE") {
      const def = db.imageDefs.get(parseInt(own.find((p) => p.code === 340)?.value ?? "0", 16));
      if (def) pairs.push(pair(1, def));
    }
    // an underlay is named by its definition's file and page (groups 1 and 2), as a DXF underlay is after withUnderlays (dxf.ts)
    if (UNDERLAY_CLASSES.has(r.type)) {
      const def = db.underlayDefs.get(parseInt(own.find((p) => p.code === 340)?.value ?? "0", 16));
      if (def) pairs.push(pair(1, def.file), pair(2, def.page));
    }
    // the extended data: each application's records, named by the APPID's name, as a DXF's 1001 then its groups
    // a layer (1003) is kept by its handle and named here, as a DXF names it
    const layerOf = (p: Pair): Pair => (p.code === 1003 ? pair(1003, db.layers.get(parseInt(p.value, 16))?.name ?? p.value) : p);
    for (const x of r.eed ?? []) pairs.push(pair(1001, db.appids.get(x.app) ?? `APPID ${x.app.toString(16).toUpperCase()}`), ...x.pairs.map(layerOf));
    // a text's style is named by group 7, which the walk looks up in the tables (as the DXF's own is)
    const style = r.style ? db.styles.get(r.style) : undefined;
    if (style && (r.type === "TEXT" || r.type === "ATTRIB" || r.type === "ATTDEF" || r.type === "MTEXT")) pairs.push(pair(7, style.name));
    const lt = lineTypeName(r.lineType);
    if (lt !== null) pairs.push(pair(6, lt));
    // an external reference is named by its own block name, which the walk finds among the xrefs
    const target = db.blocks.get(r.ref);
    if (r.ref) pairs.push(pair(2, target?.xref ? target.name : key(r.ref)));
    const clip = r.type === "INSERT" && r.xdic ? clipOfInsert(db, r.xdic) : null;
    const mlineStyle = r.type === "MLINE" ? mlineStyleEntry(db, parseInt(own.find((p) => p.code === 340)?.value ?? "0", 16)) : undefined;
    return { type: r.type, pairs, data: r.data, ...(clip ? { clip } : {}), ...(mlineStyle ? { mlineStyle } : {}) };
  };
  const emit = (list: readonly Rec[]): Entry[] => {
    const out: Entry[] = [];
    for (const r of list) {
      if (r.type === "VERTEX" || r.type === "ATTRIB") continue;
      const e = entryOf(r);
      out.push(e);
      if (r.type === "POLYLINE") {
        for (const k of kids.get(r.handle) ?? []) if (k.type === "VERTEX") out.push(entryOf(k));
        out.push({ type: "SEQEND", pairs: [] });
      } else if (r.type === "INSERT") {
        const attribs = (kids.get(r.handle) ?? []).filter((k) => k.type === "ATTRIB");
        if (attribs.length > 0) {
          e.pairs.push(pair(66, 1));
          out.push(...attribs.map(entryOf), { type: "SEQEND", pairs: [] });
        }
      }
    }
    return out;
  };

  const blocks = new Map<string, Block>();
  // an xref's objects are in its own file, so it is kept by name for the walk rather than as a block
  const xrefs: XrefDef[] = [];
  for (const [handle, b] of db.blocks) {
    if (b.xref) xrefs.push({ name: b.name, path: b.path, overlay: b.overlay, base: b.base });
    if (b.xref || /^\*(MODEL|PAPER)_SPACE/i.test(b.name)) continue;
    blocks.set(key(handle), { name: b.name, base: b.base, baseZ: b.baseZ, entries: emit(blockOrder(kids.get(handle) ?? [], b, db.links)) });
  }

  // a layer's transparency is its AcCmTransparency XDATA, as the DXF reader takes it (opacityOfXdata)
  const layers = new Map<string, DxfLayer>();
  for (const [handle, l] of db.layers) {
    const xdata = xdataOfHandle(db, handle);
    const opacity = opacityOfXdata(xdata);
    layers.set(l.name.toUpperCase(), {
      color: l.color,
      lineType: lineTypeName(l.lineType) ?? "",
      weight: l.weight,
      shown: l.shown,
      ...(l.index !== undefined ? { index: l.index } : {}),
      ...(l.material !== undefined ? { material: l.material.toString(16).toUpperCase() } : {}),
      ...(opacity !== undefined && opacity < 1 ? { opacity } : {}),
      ...(xdata ? { xdata } : {}),
    });
  }
  const lineTypes = new Map([...db.lineTypes].map(([handle, lt]): [string, DxfLineType] => {
    const xdata = xdataOfHandle(db, handle);
    return [lt.name.toUpperCase(), xdata ? { ...lt, xdata } : lt];
  }));
  const styles = new Map<string, DxfTextStyle>();
  for (const [handle, st] of db.styles) {
    const xdata = xdataOfHandle(db, handle);
    styles.set(st.name.toUpperCase(), { font: st.font, widthFactor: st.widthFactor, oblique: st.oblique, height: st.height, ...(xdata ? { xdata } : {}) });
  }
  const views = [...db.views].map(([handle, v]): DxfView => {
    const xdata = xdataOfHandle(db, handle);
    return xdata ? { ...v, xdata } : v;
  });
  const records: DxfTableRecord[] = [...db.tableEed.values()].map((t) => ({ table: t.table, name: t.name, xdata: xdataOfEed(db, t.eed) }));
  const tables: DxfTables = { layers, lineTypes, styles, ltscale: header.ltscale, views, records };
  // each space is walked in its SORTENTSTABLE's draw order; a DXF file gets the same from dxf.ts
  const modelOrder = inDrawOrder(blockOrder(model, db.blocks.get(modelSpace), db.links), db.sorts.get(modelSpace));
  const paperOrder = inDrawOrder(blockOrder(paper, db.blocks.get(paperSpace), db.links), db.sorts.get(paperSpace));
  const layouts = layoutSourcesOf(db, emit);
  return { model: emit(modelOrder), paper: paperOrder, emit, blocks, tables, xrefs, layouts };
}

/**
 * The GROUP objects by name, as dxf.ts's are: the ACAD_GROUP dictionary's names, each with its members' handles (upper-case
 * hex). A name whose handle is not a GROUP is left out. Each GROUP's description and selectable flag are read (see DwgGroup)
 * but not kept, as a DXF's are not: a DXF's group is its name and its members.
 */
function groupDefsOf(db: Db): DxfGroupDef[] {
  const dict = [...db.dicts.values()].find((d) => d.has("ACAD_GROUP"))?.get("ACAD_GROUP");
  const names = dict === undefined ? undefined : db.dicts.get(dict);
  if (!names) return [];
  const out: DxfGroupDef[] = [];
  for (const [name, handle] of names) {
    const g = db.groups.get(handle);
    if (g) out.push({ name, handles: g.members.map((m) => m.toString(16).toUpperCase()) });
  }
  return out;
}

/**
 * The layouts of a DWG drawing as the sheets dxf.ts places: each LAYOUT object but Model, in tab order, with its paper-space
 * entities (the active layout's are flagged paper space; the others are owned by their block) and its VIEWPORTs. The first of
 * a layout's viewports (of its list, or in AutoCAD 2000, which has none, of its block's own order: a draw order may put another
 * under it) is its own sheet view (DXF id 1, not shown), the rest are numbered 2 and up as DXF does, and shown (68 is 1) unless
 * their status says they are off. A layout with nothing on it is left out.
 */
function layoutSourcesOf(db: Db, emit: (list: readonly Rec[]) => Entry[]): PaperSource {
  const layerNames = new Map<string, string>();
  for (const [handle, l] of db.layers) layerNames.set(handle.toString(16).toUpperCase(), l.name);
  const sheets: LayoutSource[] = [];
  let empty = 0;
  for (const L of [...db.layouts.values()].sort((a, b) => a.tab - b.tab)) {
    if (L.name.toUpperCase() === "MODEL") continue;
    // a layout's entities are the ones its paper-space block lists (owned, or its chain), and its viewports from the layout;
    // paper-space entities keep no owner handle, so the block's list is the only link back
    const block = db.blocks.get(L.block);
    const listed = new Set<number>([...(block?.owned ?? []), ...chainOf(block, db.links), ...L.viewports]);
    const own = db.recs.filter((r) => listed.has(r.handle));
    const stored = blockOrder(own, db.blocks.get(L.block), db.links);
    const order = inDrawOrder(stored, db.sorts.get(L.block));
    const vpRecs = order.filter((r) => r.type === "VIEWPORT");
    const vpEntries = emit(vpRecs);
    const sheetView = L.viewports[0] ?? stored.find((r) => r.type === "VIEWPORT")?.handle;
    let next = 2;
    const viewports: Entry[] = vpRecs.map((r, i) => {
      const id = r.handle === sheetView ? 1 : next++;
      const off = vpEntries[i].pairs.some((p) => p.code === 90 && (Number(p.value) & VIEWPORT_OFF) !== 0);
      return { type: "VIEWPORT", pairs: [...vpEntries[i].pairs, pair(68, id === 1 || off ? 0 : 1), pair(69, id)] };
    });
    const entries = emit(order.filter((r) => r.type !== "VIEWPORT"));
    if (entries.length === 0 && !viewports.some((v) => v.pairs.some((p) => p.code === 69 && p.value !== "1"))) {
      empty++;
      continue;
    }
    const turned = L.rotation % 2 !== 0;
    sheets.push({
      name: L.name,
      tab: L.tab,
      paperMm: L.paperUnits === 0 ? 25.4 : 1,
      width: turned ? L.height : L.width,
      height: turned ? L.width : L.height,
      entries,
      viewports,
      layerNames,
      limits: L.limits,
    });
  }
  return { sheets, empty, orphans: 0 };
}

/**
 * An insert's clip (XCLIP), from the SPATIAL_FILTER under ACAD_FILTER > SPATIAL in its extension
 * dictionary; null when it has none, or when it is inverted (shows what is outside), which is not read.
 */
function clipOfInsert(db: Db, xdic: number): Pt[] | null {
  const filterDict = db.dicts.get(db.dicts.get(xdic)?.get("ACAD_FILTER") ?? 0);
  const filter = db.filters.get(filterDict?.get("SPATIAL") ?? 0);
  if (!filter) return null;
  const roundTrip = db.dicts.get(filter.xdic)?.get("ACAD_XREC_ROUNDTRIP");
  if (roundTrip !== undefined && db.inverted.has(roundTrip)) return null;
  return clipOf(filter.pairs);
}

function assemble(db: Db, header: Header, release: string, sources: ReadonlyMap<string, XrefSource>, images: ReadonlyMap<string, Uint8Array>): DwgDrawing {
  const parts = partsOf(db, header);
  const materials = new Map([...db.materials].map(([handle, m]): [string, DxfMaterial] => [handle.toString(16).toUpperCase(), m]));
  // the layer the file was saved on (the header's CLAYER handle, looked up in the layer table)
  const clayer = header.variables.get("CLAYER");
  const currentLayer = typeof clayer === "number" ? db.layers.get(clayer)?.name : undefined;
  let drawing = drawingOf(parts.model, parts.blocks, header.insunits, parts.tables, parts.xrefs, sources, images, { paper: parts.layouts, groups: groupDefsOf(db), sun: db.suns, materials, currentLayer });
  let space: "model" | "paper" = "model";
  const sheet = parts.paper.filter((r) => r.type !== "VIEWPORT" && r.type !== "VERTEX" && r.type !== "ATTRIB").length;
  // a file whose layouts could not be read still shows its paper space as the drawing when model space is empty
  const sheets = parts.layouts.sheets.length > 0;
  if (!sheets && drawing.entities.length === 0 && sheet > 0) {
    drawing = drawingOf(parts.emit(parts.paper), parts.blocks, header.insunits, parts.tables, parts.xrefs, sources, images, { materials });
    space = "paper";
  } else if (!sheets && sheet > 0) {
    drawing = { ...drawing, skipped: { ...drawing.skipped, "PAPER SPACE": sheet } };
  }
  const skipped: Record<string, number> = { ...drawing.skipped };
  // an entity that could not be decoded is counted as skipped too
  for (const [k, n] of Object.entries(db.unreadable)) skipped[k] = (skipped[k] ?? 0) + n;
  const viewports = parts.paper.filter((r) => r.type === "VIEWPORT").map((r) => r.pairs);
  // the class dimensions (ARC_DIMENSION, LARGE_RADIAL_DIMENSION) are drawn as DIMENSIONs but their points are not read, so only those with a definition point (10) are listed
  const dimensions = db.recs.filter((r) => r.type === "DIMENSION" && r.pairs.some((p) => p.code === 10)).map((r) => r.pairs);
  const ucs = [...db.ucs].map(([handle, u]): DwgUcs => {
    const xdata = xdataOfHandle(db, handle);
    return xdata ? { ...u, xdata } : u;
  });
  const vports = [...db.vports].map(([handle, v]): DwgVport => {
    const xdata = xdataOfHandle(db, handle);
    return xdata ? { ...v, xdata } : v;
  });
  const sectionObjects = db.recs.filter((r) => r.type === "SECTIONOBJECT").map((r) => r.pairs);
  return { ...drawing, skipped, release, space, unreadable: db.unreadable, viewports, dimensions, ucs, vports, sectionObjects };
}

// ---- ACIS data of solids, regions and bodies ---------------------------------------

/**
 * The ACIS data of one solid, region or body, read as ACadSharp's readModelerGeometry reads it. Before
 * R2013 the data is in the entity: a bit that is 0 when the data comes straight after the common data.
 * Otherwise a wireframe bit comes first; when it is set the wireframe data is skipped and a second
 * bit says whether the data follows it. From R2013 the data is in the AcDsPrototype_1b section, which
 * readObjects attaches by handle, so the entity has nothing here.
 */
function modelerEntity(c: Ctx, name: string): Body {
  if (c.f.v >= 1027) return { type: name, pairs: [] };
  const m = c.m;
  if (m.bit() === 0) return { type: name, pairs: [], data: acisData(c) };
  if (m.bit() === 1) {
    skipWireframe(m);
    if (m.bit() === 0) return { type: name, pairs: [], data: acisData(c) };
  }
  return { type: name, pairs: [] };
}

/**
 * The ACIS data after its unknown bit and version: version 1 is blocks of ciphered SAT text, each a
 * byte count and its bytes, up to a count of 0; version 2 is the object's data from there on, SAT or
 * SAB text, cut after its end marker (readModelerGeometryData in ACadSharp).
 */
function acisData(c: Ctx): Uint8Array | undefined {
  const m = c.m;
  m.bit();
  const version = m.bs();
  if (version === 1) {
    const parts: Uint8Array[] = [];
    for (let size = m.bl(); size > 0; size = m.bl()) {
      m.room(size * 8);
      const block = new Uint8Array(size);
      for (let k = 0; k < size; k++) block[k] = unswap(m.byte());
      parts.push(block);
    }
    return parts.length > 0 ? lfEnds(joined(parts)) : undefined;
  }
  if (version === 2) {
    // the data stream ends where the handles begin, so the rest of it is the ACIS data up to its marker
    const n = Math.max(0, Math.floor((c.end - m.pos) / 8));
    const raw = new Uint8Array(n);
    for (let k = 0; k < n; k++) raw[k] = m.byte();
    return lfEnds(trimAtAcisEnd(raw));
  }
  return undefined;
}

/**
 * SAT text as DXF gives it, its lines joined with LF and no line end after the last one: the CR of
 * each CRLF goes, and so do trailing line ends, so one solid has the same bytes in either file. SAB
 * is binary and is returned as it is.
 */
function lfEnds(b: Uint8Array): Uint8Array {
  if (isSab(b)) return b;
  let end = b.length;
  while (end > 0 && b[end - 1] === 0x0a) end--;
  let n = 0;
  for (let i = 0; i < end; i++) if (b[i] !== 0x0d || b[i + 1] !== 0x0a) n++;
  const out = new Uint8Array(n);
  let k = 0;
  for (let i = 0; i < end; i++) if (b[i] !== 0x0d || b[i + 1] !== 0x0a) out[k++] = b[i];
  return out;
}

/** Skips the wireframe data of a modeler geometry: a point, the isolines and the silhouettes, with their wires (readWire in ACadSharp). */
function skipWireframe(m: Bits): void {
  if (m.bit()) m.bd3();
  m.bl(); // the number of isolines
  if (m.bit()) skipWires(m, m.bl());
  const silhouettes = m.bl();
  m.room(silhouettes);
  for (let k = 0; k < silhouettes; k++) {
    m.bll(); // viewport id
    m.bd3(); // target
    m.bd3(); // direction from the target
    m.bd3(); // up direction
    m.bit(); // perspective
    if (m.bit()) skipWires(m, m.bl());
  }
}

/** Skips `count` wires: a type, selection marker, colour and ACIS index, their points and an optional transform. */
function skipWires(m: Bits, count: number): void {
  m.room(count);
  for (let k = 0; k < count; k++) {
    m.byte(); // type
    m.bl(); // selection marker
    m.bs(); // colour
    m.bl(); // ACIS index
    const points = m.bl();
    m.room(points);
    for (let j = 0; j < points; j++) m.bd3();
    if (m.bit()) {
      // three axes and a translation, a scale, then whether it rotates, reflects and shears
      for (let j = 0; j < 4; j++) m.bd3();
      m.bd();
      m.bit();
      m.bit();
      m.bit();
    }
  }
}

/** The ACIS data's end markers, which AutoCAD spells as plain text in SAT and in tagged chunks in SAB (AcisTextCodec in ACadSharp). */
const ACIS_END: readonly Uint8Array[] = [
  Uint8Array.from(ascii("End-of-ACIS-data")),
  Uint8Array.from(ascii("End-of-ASM-data")),
  Uint8Array.from([0x0e, 0x03, ...ascii("End"), 0x0e, 0x02, ...ascii("of"), 0x0e, 0x04, ...ascii("ACIS"), 0x0d, 0x04, ...ascii("data")]),
  Uint8Array.from([0x0e, 0x03, ...ascii("End"), 0x0e, 0x02, ...ascii("of"), 0x0e, 0x03, ...ascii("ASM"), 0x0d, 0x04, ...ascii("data")]),
];

/** The bytes up to and including the first end marker of the kinds above, in that order; all of them when there is none. */
function trimAtAcisEnd(b: Uint8Array): Uint8Array {
  for (const marker of ACIS_END) {
    const at = indexOfBytes(b, marker);
    if (at >= 0) return b.slice(0, at + marker.length);
  }
  return b;
}

/** Where `needle` first occurs in `b`, or -1. */
function indexOfBytes(b: Uint8Array, needle: Uint8Array): number {
  for (let i = 0; i + needle.length <= b.length; i++) {
    let k = 0;
    while (k < needle.length && b[i + k] === needle[k]) k++;
    if (k === needle.length) return i;
  }
  return -1;
}

/** SAT text's character swap, which is its own inverse: each byte above a space and below 0x9F becomes 0x9F minus itself. */
function unswap(c: number): number {
  return c > 0x20 && c < 0x9f ? 0x9f - c : c;
}

/** The bytes of ASCII text. */
function ascii(s: string): number[] {
  return [...s].map((ch) => ch.charCodeAt(0));
}

/** The first bytes of a SAB file: ACIS's, or ASM's (Autodesk Shape Manager, which writes the same format). */
const SAB_MAGIC: readonly (readonly number[])[] = [ascii("ACIS BinaryFile"), ascii("ASM BinaryFile")];

/** Whether the bytes are a SAB file, which starts with one of SAB_MAGIC. */
function isSab(b: Uint8Array): boolean {
  return SAB_MAGIC.some((m) => b.length >= m.length && m.every((v, i) => b[i] === v));
}

/** An unsigned 16-bit number at byte `p`, little-endian. */
function u16(b: Uint8Array, p: number): number {
  return b[p] | (b[p + 1] << 8);
}

/** The parts' bytes, one after another. */
function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Each R2013 segment starts with this 48-byte header (readSubItemHeader in ACadSharp). */
const SEGMENT_HEADER = 48;
/** The DataSize that marks a record kept in blob pages (see DwgPrototype1bReader in ACadSharp). */
const BLOB_SIZE = 0xbb106bb1;
/** The size in bytes of a property value by its type number; 0 for the types with no fixed size. */
const TYPE_SIZES: readonly number[] = [0, 0, 2, 1, 2, 4, 8, 1, 2, 4, 8, 4, 8, 0, 0, 0];
/** The schema property flag that says a property has no type. */
const NO_TYPE = 2;

/** The ACIS data of an R2013 file's AcDsPrototype_1b section, by handle, or none when it cannot be read. */
function acisOfSection(b: Uint8Array | undefined): Map<number, Uint8Array> {
  if (!b) return new Map();
  try {
    return acisOfPrototype(b);
  } catch {
    // the solids then come without their data, and the check reports them
    return new Map();
  }
}

/**
 * The ACIS data of each solid, region and body in an R2013 file, by handle (DwgPrototype1bReader in
 * ACadSharp). The section's file header names its segment index, its schema index and its data index.
 * The schema index says which schemas are in which segment, and each schema's properties are named
 * in a table after the schemas. The data index points at each record in a data segment, with the
 * schema it follows; a record whose schema has an ASM_Data property holds that solid's ACIS data.
 */
function acisOfPrototype(b: Uint8Array): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  const segmentsAt = u32(b, 24);
  const segmentCount = u32(b, 32);
  // a count whose records do not fit in the section is refused (the module refuses it too), not read as zeros
  if (segmentCount * 12 > b.length) throw new Error("the ACIS section's segment index runs past its end");
  const segments: number[] = [];
  for (let i = 0; i < segmentCount; i++) segments.push(u64(b, segmentsAt + SEGMENT_HEADER + 12 * i));
  const segment = (i: number): number => {
    if (!(i < segments.length)) throw new Error("the ACIS section names a segment it does not have");
    return segments[i];
  };

  // the schema index: the schemas by their segment, and the property entries by theirs
  let p = segment(u32(b, 36)) + SEGMENT_HEADER;
  const schemaCount = u32(b, p);
  if (schemaCount * 12 > b.length) throw new Error("the ACIS section's schema index runs past its end");
  p += 8;
  const schemaPointers: { index: number; segment: number }[] = [];
  for (let i = 0; i < schemaCount; i++, p += 12) schemaPointers.push({ index: u32(b, p), segment: u32(b, p + 4) });
  p += 8;
  const propertyCount = u32(b, p);
  if (propertyCount * 12 > b.length) throw new Error("the ACIS section's property index runs past its end");
  p += 8;
  const propertySegments: number[] = [];
  for (let i = 0; i < propertyCount; i++, p += 12) propertySegments.push(u32(b, p));

  // the schemas of each segment, and the names of the properties they have, by schema index
  const properties = new Map<number, string[]>();
  for (const seg of new Set(schemaPointers.map((s) => s.segment))) {
    const start = segment(seg);
    const own = u32(b, start + 8);
    p = start + SEGMENT_HEADER;
    p += 8 * propertySegments.filter((s) => s === own).length;
    const found: { schema: number; names: number[] }[] = [];
    for (const s of schemaPointers.filter((x) => x.segment === own)) {
      p += 2 + 8 * u16(b, p); // the schema's index entries
      const propCount = u16(b, p);
      p += 2;
      const names: number[] = [];
      for (let k = 0; k < propCount; k++) {
        const flags = u32(b, p);
        names.push(u32(b, p + 4));
        p += 8;
        let typeSize = 0;
        if ((flags & NO_TYPE) === 0) {
          const type = u32(b, p);
          p += 4;
          if (type === 0xe) {
            typeSize = u32(b, p);
            p += 4;
          } else typeSize = TYPE_SIZES[type] ?? 0;
        }
        if (flags === 1 || flags === 8) p += 4; // an unknown field
        p += 2 + u16(b, p) * typeSize; // the property's values
      }
      found.push({ schema: s.index, names });
    }
    // the property names follow, at the next 16-byte boundary
    p += (16 - (p % 16)) % 16;
    const nameCount = u32(b, p);
    p += 4;
    const table: string[] = [];
    for (let k = 0; k < nameCount; k++) {
      const end = b.indexOf(0, p);
      if (end < 0) throw new Error("a property name is not ended");
      table.push(latin1(b.subarray(p, end)));
      p = end + 1;
    }
    for (const f of found) properties.set(f.schema, f.names.map((n) => table[n] ?? ""));
  }

  // the data index: each record's segment, its offset within that segment's data, and its schema
  const dataStart = segment(u32(b, 40));
  p = dataStart + SEGMENT_HEADER + 8;
  const entryCount = u32(b, dataStart + SEGMENT_HEADER);
  if (entryCount * 12 > b.length) throw new Error("the ACIS section's data index runs past its end");
  const bySegment = new Map<number, { offset: number; schema: number }[]>();
  for (let k = 0; k < entryCount; k++, p += 12) {
    const seg = u32(b, p);
    if (seg === 0) continue; // a stub entry
    const list = bySegment.get(seg) ?? [];
    list.push({ offset: u32(b, p + 4), schema: u32(b, p + 8) });
    bySegment.set(seg, list);
  }

  for (const [seg, entries] of bySegment) {
    const start = segment(seg);
    const dataRef = start + (u32(b, start + 36) << 4);
    for (const e of entries) {
      if (!(properties.get(e.schema) ?? []).includes("ASM_Data")) continue;
      // the record's header: its size, an unknown field, its handle and its offset from dataRef
      const h = start + SEGMENT_HEADER + e.offset;
      const handle = u64(b, h + 8);
      const at = dataRef + u32(b, h + 16);
      const size = u32(b, at);
      out.set(handle, size === BLOB_SIZE ? blobOf(b, at + 4, segment) : b.slice(at + 4, at + 4 + size));
    }
  }
  return out;
}

/** A record kept in blob pages: a header, then the segment and size of each page, which joined make the data. */
function blobOf(b: Uint8Array, at: number, segment: (i: number) => number): Uint8Array {
  const pages = u32(b, at + 8);
  if (pages * 8 > b.length) throw new Error("the ACIS blob's pages run past the section");
  const parts: Uint8Array[] = [];
  for (let k = 0; k < pages; k++) {
    const start = segment(u32(b, at + 32 + 8 * k));
    // a blob segment: its header, then the total size, the page's start and index and count, and its data
    const size = u64(b, start + SEGMENT_HEADER + 24);
    const from = start + SEGMENT_HEADER + 32;
    parts.push(b.slice(from, from + size));
  }
  return joined(parts);
}

/**
 * The solids, regions and bodies of a DWG file, each with its handle and, when the file holds it, its
 * ACIS data. Every one counts, in any space or block. dwg.check.ts matches them with the DXF twin.
 */
export function dwgAcisObjects(bytes: Uint8Array): AcisObject[] {
  // the releases before R13 keep no ACIS data
  if (oldCodeOf(bytes)) return [];
  const r = wasm.call(27, bytes);
  return r === NO_WASM ? dwgAcisObjectsTs(bytes) : (r as AcisObject[]);
}

/** dwgAcisObjects in TypeScript: what the module (op 27) is checked against, and its fallback. */
export function dwgAcisObjectsTs(bytes: Uint8Array): AcisObject[] {
  // the releases before R13 keep no ACIS data
  if (oldCodeOf(bytes)) return [];
  const f = fileOf(bytes, String.fromCharCode(...bytes.subarray(0, 6)));
  const sections = sectionsOf(f);
  const classes = sections.classes ? classesOf(f, sections.classes) : new Map<number, DwgClass>();
  const db = readObjects(f, sections.objects, objectMap(sections.handles), classes, sections.acis);
  return db.recs.filter((r) => ACIS_TYPES.has(r.type)).map((r) => ({ type: r.type, handle: r.handle.toString(16).toUpperCase(), data: r.data }));
}

/**
 * The MLINESTYLE objects of a DWG file from R13 on, by handle (upper-case hex), as mlineStyleOf reads them (their line
 * types named). For the checks: each is compared with its DXF twin's.
 */
export function dwgMlineStyles(bytes: Uint8Array): Map<string, MlineStyle> {
  if (oldCodeOf(bytes)) return new Map();
  const r = wasm.call(29, bytes);
  return r === NO_WASM ? dwgMlineStylesTs(bytes) : new Map(r as [string, MlineStyle][]);
}

/** dwgMlineStyles in TypeScript: what the module (op 29) is checked against, and its fallback. */
export function dwgMlineStylesTs(bytes: Uint8Array): Map<string, MlineStyle> {
  const out = new Map<string, MlineStyle>();
  if (oldCodeOf(bytes)) return out;
  const { db } = readDwg(bytes);
  for (const handle of db.mlineStyles.keys()) {
    const e = mlineStyleEntry(db, handle);
    if (e) out.set(handle.toString(16).toUpperCase(), mlineStyleOf(e));
  }
  return out;
}

/**
 * The attribute definitions (ATTDEF) of a DWG file from R13 on, each with the block it is in (upper case; "" in model
 * or paper space) and the DXF groups the reader gives it (1 default, 2 tag, 3 prompt, 70 flags). For the checks: the
 * drawing takes them from parseDwg.
 */
export function dwgAttdefs(bytes: Uint8Array): { block: string; pairs: readonly Pair[] }[] {
  if (oldCodeOf(bytes)) return [];
  const r = wasm.call(28, bytes);
  return r === NO_WASM ? dwgAttdefsTs(bytes) : (r as { block: string; pairs: readonly Pair[] }[]);
}

/** dwgAttdefs in TypeScript: what the module (op 28) is checked against, and its fallback. */
export function dwgAttdefsTs(bytes: Uint8Array): { block: string; pairs: readonly Pair[] }[] {
  if (oldCodeOf(bytes)) return [];
  const { db } = readDwg(bytes);
  return db.recs.filter((r) => r.type === "ATTDEF").map((r) => ({ block: r.mode === 0 ? (db.blocks.get(r.owner)?.name ?? "").toUpperCase() : "", pairs: r.pairs }));
}

// ---- bytes -------------------------------------------------------------------------

function u32(b: Uint8Array, p: number): number {
  return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
}

function i32(b: Uint8Array, p: number): number {
  return b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24);
}

function u64(b: Uint8Array, p: number): number {
  return u32(b, p) + u32(b, p + 4) * 2 ** 32;
}

function i64(b: Uint8Array, p: number): number {
  return u32(b, p) + i32(b, p + 4) * 2 ** 32;
}

function latin1(b: Uint8Array): string {
  let s = "";
  for (const c of b) {
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

function utf16(b: Uint8Array): string {
  let s = "";
  for (let k = 0; k + 1 < b.length; k += 2) s += String.fromCharCode(b[k] | (b[k + 1] << 8));
  return s;
}

/**
 * The CRC-16 an R2000 file keeps for its header, sections, object map runs and objects: the reflected polynomial 0xA001
 * from the seed 0xC0C1 (the same as the writer in dwgBits.ts).
 */
function crc16Of(bytes: Uint8Array): number {
  let c = 0xc0c1;
  for (const x of bytes) {
    let t = (c ^ x) & 0xff;
    for (let k = 0; k < 8; k++) t = t & 1 ? (t >>> 1) ^ 0xa001 : t >>> 1;
    c = ((c >>> 8) ^ t) & 0xffff;
  }
  return c;
}

/**
 * The checksums of an AutoCAD 2000 (AC1015) file that do not match, each named: the file header's (over its bytes up to
 * the header's CRC), the header and classes sections' (over each section's size and data, between its sentinels), each
 * object map run's (big-endian, over the run's size and steps) and each object's (over its size and data). Other releases
 * have a page layout these checks do not cover, so they give none. Read-only: a file this returns problems for still reads.
 */
export function crcFailuresOf(bytes: Uint8Array): string[] {
  // dwg.wasm's probe op 15 (classes.rs crc_failures_of) gives the same list: on the public AC1015 samples, 170 KB 0.011 ms
  // against the TypeScript's 3.8 and 569 KB 0.026 against 14.3 (Node, warm, 2026-12-15)
  if (wasm.inUse()) {
    const out = wasm.call(CRC_FAILURES_OP, [bytes]);
    if (out !== NO_WASM) return out as string[];
  }
  return crcFailuresOfTs(bytes);
}

/** The probe's op for crcFailuresOf. */
const CRC_FAILURES_OP = 15;

/** crcFailuresOf in the TypeScript: the reference op 15 is checked against, and what parseDwgTs's strictCrc uses. */
export function crcFailuresOfTs(bytes: Uint8Array): string[] {
  const out: string[] = [];
  if (String.fromCharCode(...bytes.subarray(0, 6)) !== "AC1015") return out;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = dv.getInt32(0x15, true);
  if (count < 0 || count > 16) return ["the file header has a bad locator count"];
  const crcAt = 0x19 + count * 9;
  if (bytes.length < crcAt + 18) return ["the file header is cut short"];
  if (crc16Of(bytes.subarray(0, crcAt)) !== (bytes[crcAt] | (bytes[crcAt + 1] << 8))) out.push("file header");
  const locators = new Map<number, { at: number; size: number }>();
  for (let k = 0; k < count; k++) {
    const p = 0x19 + k * 9;
    locators.set(bytes[p], { at: dv.getUint32(p + 1, true), size: dv.getUint32(p + 5, true) });
  }
  for (const [n, name] of [
    [0, "header section"],
    [1, "classes section"],
  ] as const) {
    const s = locators.get(n);
    if (!s) continue;
    if (s.size < 38 || s.at + s.size > bytes.length) {
      out.push(`${name} (outside the file)`);
      continue;
    }
    const stored = bytes[s.at + s.size - 18] | (bytes[s.at + s.size - 17] << 8);
    if (crc16Of(bytes.subarray(s.at + 16, s.at + s.size - 18)) !== stored) out.push(name);
  }
  const map = locators.get(2);
  if (map && map.at + map.size <= bytes.length) {
    let p = map.at;
    const end = map.at + map.size;
    while (p + 2 <= end) {
      const size = (bytes[p] << 8) | bytes[p + 1];
      if (size <= 2) break;
      if (p + size > end) {
        out.push("object map run (outside its section)");
        break;
      }
      // the run's size counts its own two size bytes and its steps; its big-endian CRC follows them
      const stored = (bytes[p + size] << 8) | bytes[p + size + 1];
      if (p + size + 2 > end || crc16Of(bytes.subarray(p, p + size)) !== stored) out.push("object map run");
      p += size + 2;
    }
  }
  // each object: its size (MS: two bytes, or four when the second has its top bit set), then its data, then its CRC
  if (map && map.at + map.size <= bytes.length) {
    for (const [, at] of objectMap(bytes.subarray(map.at, map.at + map.size))) {
      if (at + 2 > bytes.length) {
        out.push("object (outside the file)");
        continue;
      }
      const wide = (bytes[at + 1] & 0x80) !== 0;
      const sizeBytes = wide ? 4 : 2;
      const size = wide ? bytes[at] | ((bytes[at + 1] & 0x7f) << 8) | (bytes[at + 2] << 15) | (bytes[at + 3] << 23) : bytes[at] | (bytes[at + 1] << 8);
      const stored = bytes[at + sizeBytes + size] | (bytes[at + sizeBytes + size + 1] << 8);
      if (at + sizeBytes + size + 2 > bytes.length || crc16Of(bytes.subarray(at, at + sizeBytes + size)) !== stored) out.push(`object at ${at}`);
    }
  }
  return out;
}
