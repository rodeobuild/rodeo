// Writes a DWG drawing in AutoCAD 2000's layout (AC1015): uncompressed sections, one CRC per section and per object,
// no pages. The drawing comes from Rodeo's own AutoCAD 2000 DXF writer (exportDxf in dxf.ts): its tables, blocks,
// entities and dictionaries are read back from that text with their handles, and each object is encoded field for
// field in the bit form the DWG reader (read.ts) reads for R2000. The DIMSTYLE table entries (dwgDimStyle.ts)
// and the DIMENSION objects of types 20 to 26 (dwgDimension.ts) are encoded too; an object not encoded here (VPORT
// entries other than *Active, the class dimensions ARC_DIMENSION and LARGE_RADIAL_DIMENSION, and the rest) is counted
// in the report, and nothing else is dropped silently. Each sheet layer is a layout: its paper space block (the first
// sheet's entities in the ENTITIES section, the later ones' in their blocks), its LAYOUT object and its VIEWPORTs
// (dwgViewport.ts).

import type { VwxDocument } from "@rodeo.build/vwx/types";
import { type HeaderItem, headerItemsFor } from "./dwgHeader.ts";
import { exportDxf } from "@rodeo.build/dxf/write";
import { BitWriter, HANDLE, SENTINEL, type Vec3, crc16 } from "./dwgBits.ts";
import { DIM_FIELDS, DIM_HANDLE_CODES, DIM_ENTRY_FLAG, DIM_TEXT_FIELDS, dimStyleData, dimStyleHandles } from "./dwgDimStyle.ts";
import { dimensionData, dimensionFlags, dimensionParts, dimensionTypeOf, measurementOf } from "./dwgDimension.ts";
import { DWG_HEADER_DEFAULTS } from "./dwgHeaderDefaults.ts";
import { VIEWPORT_DEFAULTS, type ViewportFields, viewportData, viewportHandles } from "./dwgViewport.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const DEG = Math.PI / 180;
const MARKER = "AC1015";
/** ANSI_1252, the code page index the AutoCAD 2000 sample gives. */
const CODE_PAGE = 30;
/** The maintenance byte the AutoCAD 2000 sample carries (not read for R2000). */
const MAINTENANCE = 0x0f;
/** The second header's place (0x61) and its size (0x7b), as the sample lays them out. */
const SECOND_AT = 0x61;
/** The line weight index that means "by layer" and the one that means the default (see read.ts). */
const WEIGHT_BY_LAYER = 29;
const WEIGHT_DEFAULT = 31;
/** The line weights in hundredths of a millimetre, by index, as the reader maps them. */
const LINE_WEIGHTS: readonly number[] = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
/** Object type numbers, as the DWG reader names them. */
const TYPE = {
  TEXT: 1,
  ARC: 17,
  CIRCLE: 18,
  LINE: 19,
  BLOCK: 4,
  ENDBLK: 5,
  INSERT: 7,
  POINT: 27,
  SOLID: 31,
  ELLIPSE: 35,
  LWPOLYLINE: 77,
  SEQEND: 6,
  SPLINE: 36,
  VIEWPORT: 34,
  HATCH: 78,
  MTEXT: 44,
  DICTIONARY: 42,
  BLOCK_CONTROL: 48,
  BLOCK_HEADER: 49,
  LAYER_CONTROL: 50,
  LAYER: 51,
  STYLE_CONTROL: 52,
  STYLE: 53,
  LTYPE_CONTROL: 56,
  LTYPE: 57,
  VIEW_CONTROL: 60,
  UCS_CONTROL: 62,
  VPORT_CONTROL: 64,
  APPID_CONTROL: 66,
  APPID: 67,
  DIMSTYLE_CONTROL: 68,
  DIMSTYLE: 69,
  MLINESTYLE: 73,
  VPORT: 65,
  VPORT_ENTITY_HEADER_CONTROL: 70,
  // the custom classes of CLASSES, numbered as sample_2000.dwg numbers them
  DICTIONARYWDFLT: 500,
  PLACEHOLDER: 501,
  LAYOUT: 502,
} as const;

/** The custom classes the file declares: its number, C++ name and DXF name (sample_2000.dwg's CLASSES, 500 to 503). */
const CLASSES: readonly (readonly [number, string, string])[] = [
  [500, "AcDbDictionaryWithDefault", "ACDBDICTIONARYWDFLT"],
  [501, "AcDbPlaceHolder", "ACDBPLACEHOLDER"],
  [502, "AcDbLayout", "LAYOUT"],
  [503, "AcDbDictionaryVar", "DICTIONARYVAR"],
];
/** The object class of every custom class here (0x1F3: a non-graphic object). */
const OBJECT_CLASS_ID = 499;
/** The entity types stage 1 encodes, by DXF name. */
const ENCODED = new Set(["LINE", "CIRCLE", "ARC", "POINT", "ELLIPSE", "SOLID", "TEXT", "LWPOLYLINE", "INSERT", "HATCH", "MTEXT", "SPLINE", "DIMENSION", "VIEWPORT"]);

/** What a write made and what it left out, by object type name. */
export interface DwgWriteReport {
  readonly written: Record<string, number>;
  readonly skipped: Record<string, number>;
}

/** A DXF group: its code and its text value. */
interface Pair {
  readonly code: number;
  readonly value: string;
}

/** A DXF record: its name (the 0 group) and the groups after it. */
interface Rec {
  readonly type: string;
  readonly pairs: readonly Pair[];
}

/** The DXF's header variables and its sections, as records. */
interface DxfParts {
  readonly header: ReadonlyMap<string, readonly Pair[]>;
  readonly sections: ReadonlyMap<string, readonly Rec[]>;
}

/** The first value a record gives for a code, or undefined. */
function first(r: Rec, code: number): string | undefined {
  return r.pairs.find((p) => p.code === code)?.value;
}

/** Every value a record gives for a code, in order. */
function all(r: Rec, code: number): string[] {
  return r.pairs.filter((p) => p.code === code).map((p) => p.value);
}

/** A numeric group, or the default when it is absent or not a number. */
function num(r: Rec, code: number, dflt = 0): number {
  const v = first(r, code);
  if (v === undefined) return dflt;
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

/** A handle group, read as hex (its DXF text), or 0 when absent. */
function handle(r: Rec, code: number): number {
  const v = first(r, code);
  return v === undefined ? 0 : parseInt(v, 16) || 0;
}

/** A point from codes base, base+10 and base+20 (the DXF's X, Y and Z groups). */
function vec(r: Rec, base: number, dflt: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  return { x: num(r, base, dflt.x), y: num(r, base + 10, dflt.y), z: num(r, base + 20, dflt.z) };
}

const UP: Vec3 = { x: 0, y: 0, z: 1 };

/** Splits DXF text into its group pairs, then its header variables and its section records. */
export function parseDxf(text: string): DxfParts {
  const lines = text.split(/\r?\n/);
  const groups: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code)) throw new Error(`the DXF text has a bad group code at line ${i + 1}`);
    groups.push({ code, value: lines[i + 1] });
  }
  const header = new Map<string, Pair[]>();
  const sections = new Map<string, Rec[]>();
  let section = "";
  let headerName = "";
  let rec: { type: string; pairs: Pair[] } | null = null;
  const close = (): void => {
    if (rec && section !== "") sections.get(section)?.push({ type: rec.type, pairs: rec.pairs });
    rec = null;
  };
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.code === 0 && g.value === "SECTION") {
      close();
      section = groups[i + 1]?.value ?? "";
      sections.set(section, []);
      i++;
      continue;
    }
    if (g.code === 0 && g.value === "ENDSEC") {
      close();
      section = "";
      continue;
    }
    if (section === "HEADER") {
      if (g.code === 9) {
        headerName = g.value;
        header.set(headerName, []);
      } else header.get(headerName)?.push(g);
      continue;
    }
    if (section === "") continue;
    if (g.code === 0) {
      close();
      rec = { type: g.value, pairs: [] };
    } else if (rec) rec.pairs.push(g);
  }
  close();
  return { header, sections };
}

// ---- the bytes of the object map, the sections and the objects -----------------------------------

/** An unsigned step: seven bits a byte, low first, the high bit on while more bytes follow. */
function unsignedStep(v: number): number[] {
  const out: number[] = [];
  let r = v;
  do {
    const low = r % 128;
    r = Math.floor(r / 128);
    out.push(r > 0 ? low | 0x80 : low);
  } while (r > 0);
  return out;
}

/**
 * A signed step as the object map carries it: continuation bytes of seven bits (high bit on), then a last byte
 * of six bits with 0x40 for a negative value.
 */
function signedStep(v: number): number[] {
  const out: number[] = [];
  let r = Math.abs(v);
  while (r >= 0x40) {
    out.push((r & 0x7f) | 0x80);
    r = Math.floor(r / 128);
  }
  out.push(r | (v < 0 ? 0x40 : 0));
  return out;
}

/** The object map: runs of at most 2032 bytes, each a big-endian size, its steps and a big-endian CRC; then an empty run. */
function objectMapBytes(entries: readonly [number, number][]): Uint8Array {
  const out: number[] = [];
  const run = (body: readonly number[]): void => {
    const size = body.length + 2;
    const head = [size >> 8, size & 0xff, ...body];
    const c = crc16(Uint8Array.from(head));
    out.push(...head, c >> 8, c & 0xff);
  };
  let body: number[] = [];
  let prevHandle = 0;
  let prevAt = 0;
  for (const [handle, at] of entries) {
    let steps = [...unsignedStep(handle - prevHandle), ...signedStep(at - prevAt)];
    if (body.length + steps.length > 2030) {
      run(body);
      body = [];
      // each run counts its steps from handle 0 at place 0, as the reader (and AutoCAD's files) count them
      steps = [...unsignedStep(handle), ...signedStep(at)];
    }
    body.push(...steps);
    prevHandle = handle;
    prevAt = at;
  }
  if (body.length > 0) run(body);
  run([]);
  return Uint8Array.from(out);
}

/** A section as the file carries it: the start sentinel, the size, the data, the CRC over the size and data, the end sentinel. */
function sectionBytes(start: readonly number[], data: Uint8Array, end: readonly number[]): Uint8Array {
  const body = new Uint8Array(4 + data.length);
  new DataView(body.buffer).setUint32(0, data.length, true);
  body.set(data, 4);
  const c = crc16(body);
  const out = new Uint8Array(start.length + body.length + 2 + end.length);
  out.set(start, 0);
  out.set(body, start.length);
  out[start.length + body.length] = c & 0xff;
  out[start.length + body.length + 1] = c >> 8;
  out.set(end, start.length + body.length + 2);
  return out;
}

/**
 * An object as its bytes: its size (MS), then the type, the bit count from the type to the handle stream (RL), its
 * handle, no extended data, the graphic flag of an entity, the data and the handle stream, padded to a byte; then its CRC.
 */
function objectBytes(type: number, handle: number, entity: boolean, data: BitWriter, handles: BitWriter): Uint8Array {
  const prefix = (bits: number): BitWriter => {
    const p = new BitWriter();
    p.bs(type);
    p.rl(bits);
    p.h(0, handle);
    p.bs(0);
    if (entity) p.bit(0);
    return p;
  };
  const headBits = prefix(0).length;
  const full = prefix(headBits + data.length);
  full.append(data);
  full.append(handles);
  const body = full.finish();
  const size = body.length;
  // the size is a modular short (MS): 15 bits a little-endian pair, the pair's top bit set when another follows, so
  // an object of 32 KB or more (a polyline of many thousand points) takes four bytes
  if (size >= 2 ** 30) throw new Error(`an object of ${size} bytes is too large for a DWG object`);
  const sizeBytes = size < 0x8000 ? [size & 0xff, size >> 8] : [size & 0xff, ((size >> 8) & 0x7f) | 0x80, (size >> 15) & 0xff, size >> 23];
  const withSize = new Uint8Array(sizeBytes.length + size);
  withSize.set(sizeBytes, 0);
  withSize.set(body, sizeBytes.length);
  const c = crc16(withSize);
  const out = new Uint8Array(withSize.length + 2);
  out.set(withSize, 0);
  out[withSize.length] = c & 0xff;
  out[withSize.length + 1] = c >> 8;
  return out;
}

/** The data of a non-graphic object before its own fields: its reactors (none). */
function objectData(): BitWriter {
  const d = new BitWriter();
  d.bl(0);
  return d;
}

/** The handle stream of a non-graphic object before its own handles: its owner, then its extension dictionary (none). */
function objectHandles(owner: number): BitWriter {
  const h = new BitWriter();
  h.h(HANDLE.softPointer, owner);
  h.h(HANDLE.hardOwner, 0);
  return h;
}

/** A symbol table entry's name and its three flags (64, xref count and xref-dependent), as every table record starts. */
function tableEntryHead(d: BitWriter, name: string): void {
  d.tv(name);
  d.bit(0);
  d.bs(0);
  d.bit(0);
}

/** An entity's common links and placement, from the DXF record and the handles around it. */
interface Common {
  readonly handle: number;
  /** 0 for an entity owned by a block, 1 in paper space, 2 in model space (the reader's mode). */
  readonly mode: number;
  /** the owning block record, written only for mode 0 */
  readonly owner: number;
  readonly layer: number;
  readonly colour: number;
  readonly lineType: number;
  /** BB line type flags: 0 by layer, 1 by block, 3 a handle */
  readonly lineTypeFlag: number;
  readonly lineWeight: number;
  readonly invisible: number;
  readonly prev: number;
  readonly next: number;
}

/** Whether an entity's links are the handles beside its own, so no link handles are written. */
function linksAreAdjacent(c: Common): boolean {
  return c.prev !== 0 && c.next !== 0 && c.prev === c.handle - 1 && c.next === c.handle + 1;
}

/** The data stream of an entity's common fields (mode, reactors, links flag, colour, line type scale, flags, weight). */
function entityData(c: Common, nolinks: boolean): BitWriter {
  const d = new BitWriter();
  d.bb(c.mode);
  d.bl(0);
  d.bit(nolinks ? 1 : 0);
  d.bs(c.colour);
  d.bd(1);
  d.bb(c.lineTypeFlag);
  d.bb(0);
  d.bs(c.invisible);
  d.rc(c.lineWeight);
  return d;
}

/** The handle stream of an entity's common handles: owner (block-owned only), extension dictionary, links, layer, line type. */
function entityHandles(c: Common, nolinks: boolean): BitWriter {
  const h = new BitWriter();
  if (c.mode === 0) h.h(HANDLE.softPointer, c.owner);
  h.h(HANDLE.hardOwner, 0);
  if (!nolinks) {
    h.h(HANDLE.softPointer, c.prev);
    h.h(HANDLE.softPointer, c.next);
  }
  h.h(HANDLE.hardPointer, c.layer);
  if (c.lineTypeFlag === 3) h.h(HANDLE.hardPointer, c.lineType);
  return h;
}

/** The line type flag and handle of a DXF line type name. */
function lineTypeOf(name: string | undefined, ltypes: ReadonlyMap<string, number>): { flag: number; handle: number } {
  const n = (name ?? "ByLayer").toUpperCase();
  if (n === "BYLAYER") return { flag: 0, handle: 0 };
  if (n === "BYBLOCK") return { flag: 1, handle: 0 };
  return { flag: 3, handle: ltypes.get(n) ?? ltypes.get("CONTINUOUS") ?? 0 };
}

/** The line weight index of a DXF lineweight (hundredths of a millimetre; -1 by layer, -2 by block, -3 default). */
function lineWeightIndex(e: Rec): number {
  if (first(e, 370) === undefined) return WEIGHT_DEFAULT;
  const dxf = num(e, 370);
  if (dxf === -1) return WEIGHT_BY_LAYER;
  if (dxf === -2) return 30;
  if (dxf === -3) return WEIGHT_DEFAULT;
  const i = LINE_WEIGHTS.indexOf(dxf);
  return i >= 0 ? i : WEIGHT_DEFAULT;
}

/** A DXF LINE: the flat flag, the start, the end as a change from the start, the thickness and the extrusion. */
function lineData(r: Rec): BitWriter {
  const d = new BitWriter();
  const a = vec(r, 10);
  const b = vec(r, 11, a);
  const flat = a.z === 0 && b.z === 0;
  d.bit(flat);
  d.rd(a.x);
  d.dd(b.x, a.x);
  d.rd(a.y);
  d.dd(b.y, a.y);
  if (!flat) {
    d.rd(a.z);
    d.dd(b.z, a.z);
  }
  d.bt(num(r, 39));
  d.be(vec(r, 210, UP));
  return d;
}

/** A DXF CIRCLE: the centre, the radius, the thickness and the extrusion. */
function circleData(r: Rec): BitWriter {
  const d = new BitWriter();
  d.bd3(vec(r, 10));
  d.bd(num(r, 40));
  d.bt(num(r, 39));
  d.be(vec(r, 210, UP));
  return d;
}

/** A DXF ARC: a circle's fields, then the start and end angles in radians. */
function arcData(r: Rec): BitWriter {
  const d = circleData(r);
  d.bd(num(r, 50) * DEG);
  d.bd(num(r, 51) * DEG);
  return d;
}

/** A DXF POINT: the point, the thickness, the extrusion and the angle of its X axis (none written, so 0). */
function pointData(r: Rec): BitWriter {
  const d = new BitWriter();
  d.bd3(vec(r, 10));
  d.bt(num(r, 39));
  d.be(vec(r, 210, UP));
  d.bd(num(r, 50) * DEG);
  return d;
}

/** A DXF ELLIPSE: the centre, the major axis end, the extrusion as three bit doubles (as the reader takes it), the ratio and the parameters. */
function ellipseData(r: Rec): BitWriter {
  const d = new BitWriter();
  d.bd3(vec(r, 10));
  d.bd3(vec(r, 11));
  d.bd3(vec(r, 210, UP));
  d.bd(num(r, 40, 1));
  d.bd(num(r, 41));
  d.bd(num(r, 42, 2 * Math.PI));
  return d;
}

/** A DXF SOLID: the thickness, the elevation, the four corners in the order the DXF gives them, and the extrusion. */
function solidData(r: Rec): BitWriter {
  const d = new BitWriter();
  d.bt(num(r, 39));
  d.bd(num(r, 30));
  for (const base of [10, 11, 12, 13]) d.rd2(num(r, base), num(r, base + 10));
  d.be(vec(r, 210, UP));
  return d;
}

/**
 * A DXF TEXT with every value written (the data flags leave none at its default). The alignment point is a change
 * from the insertion point, and the style is a handle written after the common ones.
 */
function textData(r: Rec): BitWriter {
  const d = new BitWriter();
  const ins = vec(r, 10);
  const align = first(r, 11) !== undefined ? vec(r, 11) : ins;
  d.rc(0);
  d.rd(ins.z);
  d.rd(ins.x);
  d.rd(ins.y);
  d.dd(align.x, ins.x);
  d.dd(align.y, ins.y);
  d.be(vec(r, 210, UP));
  d.bt(num(r, 39));
  d.rd(0);
  d.rd(num(r, 50) * DEG);
  d.rd(num(r, 40));
  d.rd(num(r, 41, 1));
  d.tv(first(r, 1) ?? "");
  d.bs(num(r, 71));
  d.bs(num(r, 72));
  d.bs(num(r, 73));
  return d;
}

/** A DXF LWPOLYLINE: its flags, a constant width, an elevation, a thickness, its normal, its vertices and bulges. */
function lwpolylineData(r: Rec): BitWriter {
  const xs = all(r, 10).map(Number);
  const ys = all(r, 20).map(Number);
  const bulges = all(r, 42).map(Number);
  const width = num(r, 43);
  const elevation = num(r, 38);
  const thickness = num(r, 39);
  const normal = vec(r, 210, UP);
  let flags = 0;
  if ((num(r, 70) & 1) !== 0) flags |= 0x200;
  if (width !== 0) flags |= 4;
  if (elevation !== 0) flags |= 8;
  if (thickness !== 0) flags |= 2;
  if (normal.x !== 0 || normal.y !== 0 || normal.z !== 1) flags |= 1;
  if (bulges.some((b) => b !== 0)) flags |= 0x10;
  const d = new BitWriter();
  d.bs(flags);
  if (flags & 4) d.bd(width);
  if (flags & 8) d.bd(elevation);
  if (flags & 2) d.bd(thickness);
  if (flags & 1) d.bd3(normal);
  d.bl(xs.length);
  if (flags & 0x10) d.bl(xs.length);
  if (xs.length > 0) {
    d.rd2(xs[0], ys[0]);
    for (let k = 1; k < xs.length; k++) {
      d.dd(xs[k], xs[k - 1]);
      d.dd(ys[k], ys[k - 1]);
    }
  }
  if (flags & 0x10) for (let k = 0; k < xs.length; k++) d.bd(bulges[k] ?? 0);
  return d;
}

/** A DXF INSERT: its point, its scale, its rotation, its extrusion (three bit doubles) and no attributes. */
function insertData(r: Rec): BitWriter {
  const d = new BitWriter();
  d.bd3(vec(r, 10));
  const sx = num(r, 41, 1);
  const sy = num(r, 42, 1);
  const sz = num(r, 43, 1);
  if (sx === 1 && sy === 1 && sz === 1) d.bb(3);
  else if (sx === 1) {
    d.bb(1);
    d.dd(sy, 1);
    d.dd(sz, 1);
  } else if (sy === sx && sz === sx) {
    d.bb(2);
    d.rd(sx);
  } else {
    d.bb(0);
    d.rd(sx);
    d.dd(sy, sx);
    d.dd(sz, sx);
  }
  d.bd(num(r, 50) * DEG);
  d.bd3(vec(r, 210, UP));
  d.bit(0);
  return d;
}

// ---- the drawing's parts ---------------------------------------------------------------------------

/**
 * The groups of a DXF record after its subclass marker (100 with this name), where the entity's own groups begin;
 * the record's handle, layer and other common groups come before it. The whole record when the marker is absent.
 */
function afterSubclass(r: Rec, name: string): Pair[] {
  const at = r.pairs.findIndex((p) => p.code === 100 && p.value === name);
  return at < 0 ? [...r.pairs] : r.pairs.slice(at + 1);
}

/**
 * A cursor over a DXF record's groups, read in the order a DWG layout takes them. A group the layout needs and the
 * text does not give is an error, so a DXF the writer cannot lay out in the file is refused, not written wrong.
 */
class Cur {
  private i = 0;
  constructor(
    private readonly pairs: readonly Pair[],
    private readonly what: string,
  ) {}

  /** The code of the next group, or undefined at the end. */
  get code(): number | undefined {
    return this.pairs[this.i]?.code;
  }

  /** The next group's value when it has this code, else undefined (the group is then not taken). */
  opt(code: number): string | undefined {
    if (this.pairs[this.i]?.code !== code) return undefined;
    return this.pairs[this.i++].value;
  }

  /** The next group's value, which must have this code. */
  val(code: number): string {
    const v = this.opt(code);
    if (v === undefined) throw new Error(`the ${this.what} has no group ${code} where its layout needs one (the next is ${this.pairs[this.i]?.code ?? "the end"})`);
    return v;
  }

  /** A number from an optional group, or the default when the group is absent. */
  num(code: number, dflt = 0): number {
    const v = this.opt(code);
    if (v === undefined) return dflt;
    const n = Number(v);
    return Number.isFinite(n) ? n : dflt;
  }

  /** A required 2D point from the groups code and code + 10. */
  point(code: number): { x: number; y: number } {
    return { x: Number(this.val(code)), y: Number(this.val(code + 10)) };
  }
}

/**
 * A HATCH (type 78): its elevation, extrusion, pattern name, solid flag and associativity; its boundary paths, each a
 * polyline (flag bit 2) or a list of edges (lines, arcs, ellipses and splines, each by its type); the pattern lines
 * of a pattern fill; and the seed points. This is the R2000 layout (no gradient, no fit data for a spline edge),
 * as the AutoCAD 2000 sample's HATCH reads back to the bit. Angles are degrees in the DXF and radians in the file.
 * Each path's boundary-object count (97) is written as 0: the DXF writer names no boundary objects.
 */
function hatchData(r: Rec): BitWriter {
  const d = new BitWriter();
  const c = new Cur(afterSubclass(r, "AcDbHatch"), "HATCH");
  // the origin and the extrusion come first in the DXF, then the name and the flags
  c.opt(10);
  c.opt(20);
  c.opt(30);
  c.opt(210);
  c.opt(220);
  c.opt(230);
  d.bd(num(r, 30));
  d.bd3(vec(r, 210, UP));
  d.tv(c.opt(2) ?? "SOLID");
  const solid = c.num(70, 1) !== 0;
  d.bit(solid);
  d.bit(c.num(71, 0) !== 0);
  const loops = c.num(91, 0);
  d.bl(loops);
  let derived = false;
  for (let k = 0; k < loops; k++) {
    const flag = c.num(92, 0);
    if ((flag & 4) !== 0) derived = true;
    d.bl(flag);
    if ((flag & 2) !== 0) {
      // a polyline path: whether it has bulges, whether it is closed, its vertices (each with its bulge when there are bulges)
      const bulged = c.num(72, 0) !== 0;
      const closed = c.num(73, 0) !== 0;
      const n = c.num(93, 0);
      d.bit(bulged);
      d.bit(closed);
      d.bl(n);
      for (let j = 0; j < n; j++) {
        const p = c.point(10);
        d.rd2(p.x, p.y);
        if (bulged) d.bd(c.num(42, 0));
      }
    } else {
      const edges = c.num(93, 0);
      d.bl(edges);
      for (let j = 0; j < edges; j++) {
        const kind = c.num(72, 0);
        d.rc(kind);
        if (kind === 1) {
          const a = c.point(10);
          const b = c.point(11);
          d.rd2(a.x, a.y);
          d.rd2(b.x, b.y);
        } else if (kind === 2 || kind === 3) {
          const centre = c.point(10);
          const other = kind === 2 ? null : c.point(11);
          const size = c.num(40, 0);
          const start = c.num(50, 0) * DEG;
          const end = c.num(51, 0) * DEG;
          const ccw = c.num(73, 1) !== 0;
          d.rd2(centre.x, centre.y);
          if (other) d.rd2(other.x, other.y);
          d.bd(size);
          d.bd(start);
          d.bd(end);
          d.bit(ccw);
        } else if (kind === 4) {
          const degree = c.num(94, 3);
          const rational = c.num(73, 0) !== 0;
          const periodic = c.num(74, 0) !== 0;
          const nk = c.num(95, 0);
          const nc = c.num(96, 0);
          d.bl(degree);
          d.bit(rational);
          d.bit(periodic);
          d.bl(nk);
          d.bl(nc);
          for (let q = 0; q < nk; q++) d.bd(c.num(40, 0));
          for (let q = 0; q < nc; q++) {
            const p = c.point(10);
            d.rd2(p.x, p.y);
            if (rational) d.bd(c.num(42, 1));
          }
        } else throw new Error(`a HATCH edge of kind ${kind} is not a line, arc, ellipse or spline`);
      }
    }
    // the path's boundary objects (97) are not written: a DXF from this writer names none, so the count is 0
    c.opt(97);
    d.bl(0);
  }
  d.bs(c.num(75, 0));
  d.bs(c.num(76, 1));
  if (!solid) {
    d.bd(c.num(52, 0) * DEG);
    d.bd(c.num(41, 1));
    d.bit(c.num(77, 0) !== 0);
    const lines = c.num(78, 0);
    d.bs(lines);
    for (let k = 0; k < lines; k++) {
      d.bd(c.num(53, 0) * DEG);
      const bx = Number(c.val(43));
      const by = Number(c.val(44));
      const ox = Number(c.val(45));
      const oy = Number(c.val(46));
      d.bd(bx);
      d.bd(by);
      d.bd(ox);
      d.bd(oy);
      const dashes = c.num(79, 0);
      d.bs(dashes);
      for (let q = 0; q < dashes; q++) d.bd(c.num(49, 0));
    }
  }
  if (derived) d.bd(c.num(47, 0));
  const seeds = c.num(98, 0);
  d.bl(seeds);
  for (let k = 0; k < seeds; k++) {
    const p = c.point(10);
    d.rd2(p.x, p.y);
  }
  return d;
}

/**
 * An MTEXT (type 44) in R2000: its anchor (10), extrusion, x axis direction (from 11), rectangle width (41), text
 * height (40), attachment (71), drawing direction (72), the extents (AutoCAD's own layout result: written as 0, which
 * the reader does not use), the text (the groups 3, then 1, joined), then the line spacing style (1, at least), the
 * spacing factor (1) and an unknown bit (0), as the AutoCAD 2000 sample's MTEXTs have them. The style's handle is
 * in the handle stream.
 */
function mtextData(r: Rec): BitWriter {
  const d = new BitWriter();
  const ins = vec(r, 10);
  d.bd3(ins);
  d.bd3(vec(r, 210, UP));
  const dir = first(r, 11) !== undefined ? vec(r, 11) : { x: 1, y: 0, z: 0 };
  d.bd3(dir);
  d.bd(num(r, 41, 0));
  d.bd(num(r, 40, 1));
  d.bs(num(r, 71, 1));
  d.bs(num(r, 72, 1));
  d.bd(0);
  d.bd(0);
  d.tv(all(r, 3).join("") + (first(r, 1) ?? ""));
  d.bs(1);
  d.bd(1);
  d.bit(0);
  return d;
}

/** A block as the DXF gives it: its BLOCK record, its ENDBLK and the entities between them. */
interface BlockParts {
  readonly block: Rec;
  readonly end: Rec;
  readonly entities: Rec[];
}

/**
 * A top-level entity as the writer takes it. A POLYLINE is a unit with its VERTEX records and its SEQEND, which the
 * DXF lists after it; any other entity is a unit of its own. A VERTEX or SEQEND with no polyline before it is a unit
 * with no end, which is left out and counted.
 */
interface Unit {
  readonly head: Rec;
  readonly kids: readonly Rec[];
  readonly end: Rec | null;
}

/** The units of an entity list, in order: each POLYLINE takes the VERTEX records and the SEQEND that follow it. */
function unitsOf(list: readonly Rec[]): Unit[] {
  const out: Unit[] = [];
  for (let k = 0; k < list.length; k++) {
    const e = list[k];
    if (e.type !== "POLYLINE") {
      out.push({ head: e, kids: [], end: null });
      continue;
    }
    let j = k + 1;
    const kids: Rec[] = [];
    while (j < list.length && list[j].type === "VERTEX") kids.push(list[j++]);
    const end = j < list.length && list[j].type === "SEQEND" ? list[j++] : null;
    out.push({ head: e, kids, end });
    k = j - 1;
  }
  return out;
}

/** Whether a unit is written: a POLYLINE only with its SEQEND, and every other entity by encodable. */
function unitEncodable(u: Unit, blocks: ReadonlyMap<string, number>): boolean {
  if (u.head.type === "POLYLINE") return u.end !== null;
  return encodable(u.head, blocks);
}

/** The kind of a POLYLINE from its DXF type: 2D (flag 0), 3D (8), polygon mesh (16) or polyface mesh (64). */
type PolyKind = "2d" | "3d" | "mesh" | "pface";

/** The object type of a polyline and of its vertices, by kind. */
const POLY_TYPE: Readonly<Record<PolyKind, { poly: number; vertex: number }>> = {
  "2d": { poly: 15, vertex: 10 },
  "3d": { poly: 16, vertex: 11 },
  mesh: { poly: 30, vertex: 12 },
  pface: { poly: 29, vertex: 13 },
};

/** The kind of a DXF POLYLINE: a polyface mesh (70 bit 64), a polygon mesh (16), a 3D polyline (8) or a 2D one. */
function polyKindOf(r: Rec): PolyKind {
  const flags = num(r, 70);
  if ((flags & 64) !== 0) return "pface";
  if ((flags & 16) !== 0) return "mesh";
  if ((flags & 8) !== 0) return "3d";
  return "2d";
}

/** The data of a POLYLINE's own fields, by kind (the layouts of ODA's R2000 section for each). */
function polylineData(r: Rec, kind: PolyKind, kids: readonly Rec[]): BitWriter {
  const d = new BitWriter();
  if (kind === "2d") {
    d.bs(num(r, 70) & ~(8 | 16 | 64));
    d.bs(num(r, 75));
    d.bd(num(r, 40));
    d.bd(num(r, 41));
    d.bt(num(r, 39));
    d.bd(num(r, 30));
    d.be(vec(r, 210, UP));
  } else if (kind === "3d") {
    d.rc(num(r, 75));
    d.rc((num(r, 70) & 1) | 8);
  } else if (kind === "mesh") {
    d.bs(num(r, 70) | 16);
    d.bs(num(r, 75));
    d.bs(num(r, 71));
    d.bs(num(r, 72));
    d.bs(num(r, 73));
    d.bs(num(r, 74));
  } else {
    // a polyface mesh: its vertex and face-record counts (the 71 and 72 groups of the DXF)
    const faces = kids.filter((k) => isFaceRecord(k)).length;
    d.bs(kids.length - faces);
    d.bs(faces);
  }
  return d;
}

/** Whether a DXF VERTEX of a polyface mesh is a face record (flags 128 without 64) rather than a position vertex. */
function isFaceRecord(r: Rec): boolean {
  const flags = num(r, 70);
  return (flags & 128) !== 0 && (flags & 64) === 0;
}

/**
 * The data of a VERTEX of a polyline kind. A 2D vertex has its flags, its point, its start and end widths (one value
 * when they are equal and not zero, as the file gives it: the start, negated), its bulge and its tangent direction;
 * a 3D, polygon mesh or polyface vertex has its flags and its point; a face record has its four vertex indices (the
 * fourth 0 for a triangle), with no flags or point. Groups 70 (flags), 40, 41, 42 and 50 are the DXF's.
 */
function vertexData(r: Rec, kind: PolyKind, faceRecord: boolean): BitWriter {
  const d = new BitWriter();
  if (faceRecord && kind === "pface") {
    for (const code of [71, 72, 73, 74]) d.bs(num(r, code));
    return d;
  }
  const flags = kind === "2d" ? num(r, 70) : num(r, 70, kind === "3d" ? 32 : kind === "mesh" ? 64 : 192);
  d.rc(flags);
  const p = vec(r, 10);
  d.bd3(p);
  if (kind === "2d") {
    const start = num(r, 40);
    const end = num(r, 41, start);
    if (start !== 0 && start === end) d.bd(-start);
    else {
      d.bd(start);
      d.bd(end);
    }
    d.bd(num(r, 42));
    d.bd(num(r, 50));
  }
  return d;
}

/**
 * The data of a SPLINE in R2000, from its DXF groups: the control-point form (scenario 1: the degree, whether it is
 * rational, closed and periodic, the knot and control tolerances, the knots, the control points and their weights)
 * when the DXF has no fit points, else the fit-point form (scenario 2: the degree, the fit tolerance, the start and end
 * tangents, then the fit points). Tolerances are AutoCAD's defaults (1e-7) when the DXF does not give them.
 */
function splineData(r: Rec): BitWriter {
  const d = new BitWriter();
  const flags = num(r, 70);
  const degree = num(r, 71, 3);
  const fit = all(r, 11);
  if (fit.length > 0) {
    d.bl(2);
    d.bl(degree);
    d.bd(num(r, 44, 1e-7));
    d.bd3(vec(r, 12));
    d.bd3(vec(r, 13));
    d.bl(fit.length);
    const fx = all(r, 11).map(Number);
    const fy = all(r, 21).map(Number);
    const fz = all(r, 31).map(Number);
    for (let k = 0; k < fx.length; k++) d.bd3({ x: fx[k], y: fy[k] ?? 0, z: fz[k] ?? 0 });
    return d;
  }
  const knots = all(r, 40).map(Number);
  const ctrlX = all(r, 10).map(Number);
  const ctrlY = all(r, 20).map(Number);
  const ctrlZ = all(r, 30).map(Number);
  const weights = all(r, 41).map(Number);
  const rational = (flags & 4) !== 0;
  d.bl(1);
  d.bl(degree);
  d.bit(rational);
  d.bit((flags & 1) !== 0);
  d.bit((flags & 2) !== 0);
  d.bd(1e-7);
  d.bd(1e-7);
  d.bl(knots.length);
  d.bl(ctrlX.length);
  d.bit(rational);
  for (const k of knots) d.bd(k);
  for (let k = 0; k < ctrlX.length; k++) {
    d.bd3({ x: ctrlX[k], y: ctrlY[k] ?? 0, z: ctrlZ[k] ?? 0 });
    if (rational) d.bd(weights[k] ?? 1);
  }
  return d;
}

/** An entity the writer encodes, with the mode and owner it has, and whether it is encoded at all. */
function encodable(e: Rec, blocks: ReadonlyMap<string, number>): boolean {
  if (!ENCODED.has(e.type)) return false;
  if (e.type === "INSERT") return blocks.has((first(e, 2) ?? "").toUpperCase());
  // a DIMENSION is written when its kind has a DWG type and its anonymous block is written (it draws through it)
  if (e.type === "DIMENSION") return dimensionTypeOf(num(e, 70) & 7) !== undefined && blocks.has((first(e, 2) ?? "").toUpperCase());
  return true;
}

/** The encoding state: every object by handle, and the counts of what was written and left out. */
class Encoder {
  readonly objects = new Map<number, Uint8Array>();
  readonly written = new Map<string, number>();
  readonly skipped = new Map<string, number>();

  put(h: number, type: string, bytes: Uint8Array): void {
    this.objects.set(h, bytes);
    this.written.set(type, (this.written.get(type) ?? 0) + 1);
  }

  skip(type: string): void {
    this.skipped.set(type, (this.skipped.get(type) ?? 0) + 1);
  }
}

/**
 * The DWG 2000 file of a drawing, with the report of what it wrote and what it left out: what the AutoCAD 2000 DXF it is
 * made from left out (lights, which AutoCAD 2000 has no entity for, and the like) is in its skipped list too.
 */
export function exportDwg(doc: VwxDocument): { bytes: Uint8Array; report: DwgWriteReport } {
  const fromDxf: Record<string, number> = {};
  const out = dwgFromDxf(exportDxf(doc, { version: "2000", report: fromDxf }));
  const skipped = { ...out.report.skipped };
  for (const [why, n] of Object.entries(fromDxf)) skipped[why] = (skipped[why] ?? 0) + n;
  return { bytes: out.bytes, report: { ...out.report, skipped } };
}

/**
 * What the file takes from outside the text: the save time (Date.now()) and the drawing's two GUIDs (version 4, in
 * braces, upper case). The module has no clock or randomness, so the caller gathers them here and passes them on.
 */
export interface WriteEnv {
  readonly now: number;
  readonly fingerprint: string;
  readonly version: string;
}

/** The save time and the two GUIDs now (the fingerprint first, then the version, as the header has them). */
export function writeEnvironment(): WriteEnv {
  // a random version 4 GUID in braces, as randomUUID makes it (from the random bytes the package may use)
  const guid = (): string => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6]! & 0x0f) | 0x40;
    b[8] = (b[8]! & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `{${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}}`.toUpperCase();
  };
  const now = Date.now();
  const fingerprint = guid();
  return { now, fingerprint, version: guid() };
}

/**
 * The DWG 2000 file of an AutoCAD 2000 DXF text (what exportDxf writes with version "2000"). The module (wasm.ts) writes
 * it once a program hands it over; dwgFromDxfTs is the TypeScript the file falls back to, with the same save time and GUIDs.
 */
export function dwgFromDxf(text: string): { bytes: Uint8Array; report: DwgWriteReport } {
  const env = writeEnvironment();
  const out = wasm.call(2, [text, env.now, env.fingerprint, env.version]);
  if (out !== NO_WASM) return out as { bytes: Uint8Array; report: DwgWriteReport };
  return dwgFromDxfTs(text, env);
}

/** dwgFromDxf in TypeScript, for a given save time and GUIDs (the module gives the same file from them). */
export function dwgFromDxfTs(text: string, env: WriteEnv): { bytes: Uint8Array; report: DwgWriteReport } {
  const enc = new Encoder();
  const dxf = parseDxf(text);
  const tables = tablesOf(dxf);
  const blocks = blocksOf(dxf);
  const modelEntities = (dxf.sections.get("ENTITIES") ?? []).filter((e) => num(e, 67) !== 1);
  const paperEntities = (dxf.sections.get("ENTITIES") ?? []).filter((e) => num(e, 67) === 1);
  const blockHandles = new Map<string, number>();
  for (const r of tables.entries.get("BLOCK_RECORD") ?? []) blockHandles.set((first(r, 2) ?? "").toUpperCase(), handle(r, 5));
  const layer0 = tables.layers.get("0") ?? 0;
  const fresh = freshHandles(dxf);

  // the symbol table entries first; the handles they hold are the references the rest make
  writeTables(tables, enc, fresh.plotNormal);
  for (const r of tables.entries.get("VPORT") ?? []) {
    if (encodedRecord("VPORT", r)) vportObject(r, tables.controls.get("VPORT") ?? 0, enc);
  }
  putViewportHeaderControl(enc, fresh.vpEntHdr);

  // the INSERTs that place each block, by block name: each is a handle in the block's record and an RC in its data
  const placed = new Map<string, number[]>();
  for (const list of [modelEntities, paperEntities, ...[...blocks.values()].map((b) => b.entities)]) {
    for (const u of unitsOf(list)) {
      if (u.head.type !== "INSERT" || !unitEncodable(u, blockHandles)) continue;
      const name = (first(u.head, 2) ?? "").toUpperCase();
      placed.set(name, [...(placed.get(name) ?? []), handle(u.head, 5)]);
    }
  }

  // each block record: model and paper space hold the ENTITIES of their space (modes 2 and 1), a block its own entities (mode 0)
  for (const r of tables.entries.get("BLOCK_RECORD") ?? []) {
    const name = (first(r, 2) ?? "").toUpperCase();
    const recordHandle = handle(r, 5);
    const parts = blocks.get(name);
    const space = name === "*MODEL_SPACE" ? { mode: 2, list: modelEntities } : name === "*PAPER_SPACE" ? { mode: 1, list: paperEntities } : null;
    const units = unitsOf(space ? space.list : (parts?.entities ?? [])).filter((u) => unitEncodable(u, blockHandles));
    const listHandles = units.map((u) => handle(u.head, 5));
    const inserts = placed.get(name) ?? [];
    // the layout of model space and of each sheet's paper space; a block has none
    const layout = name === "*MODEL_SPACE" ? fresh.layoutModel : (fresh.sheets.find((s) => s.name === name)?.layout ?? 0);
    const d = objectData();
    tableEntryHead(d, first(r, 2) ?? "");
    // an anonymous block (a dimension's *D block) has group 70's bit 1, as the DXF gives it
    d.bit(num(r, 70) & 1 ? 1 : 0); // anonymous
    d.bit(0); // has attributes
    // an external reference's block (its BLOCK's group 70 bit 4, bit 8 when overlaid) keeps its file's path (its group 1)
    const xflags = parts ? num(parts.block, 70) : 0;
    d.bit(xflags & 4 ? 1 : 0); // xref
    d.bit(xflags & 8 ? 1 : 0); // overlaid
    d.bit(0); // xref loaded (sample_2000's block records have it 0)
    d.bd3({ x: 0, y: 0, z: 0 });
    d.tv(parts && xflags & 4 ? (first(parts.block, 1) ?? "") : ""); // xref path
    // the R2000 tail: one non-zero RC for each INSERT that places the block, then a 0 terminator, the description (empty)
    // and the preview size (0, no preview bytes)
    for (let k = 0; k < inserts.length; k++) d.rc(1);
    d.rc(0);
    d.tv("");
    d.bl(0);
    const hs = objectHandles(tables.controls.get("BLOCK_RECORD") ?? 0);
    hs.h(HANDLE.hardPointer, 0);
    hs.h(HANDLE.hardOwner, parts ? handle(parts.block, 5) : 0);
    hs.h(HANDLE.softPointer, listHandles[0] ?? 0);
    hs.h(HANDLE.softPointer, listHandles[listHandles.length - 1] ?? 0);
    hs.h(HANDLE.hardOwner, parts ? handle(parts.end, 5) : 0);
    for (const i of inserts) hs.h(HANDLE.softPointer, i);
    hs.h(HANDLE.hardPointer, layout);
    enc.put(recordHandle, "BLOCK_HEADER", objectBytes(TYPE.BLOCK_HEADER, recordHandle, false, d, hs));
    if (parts) writeBlockEnds(enc, parts, recordHandle, space ? space.mode : 0, layer0, name);
    encodeUnits(enc, units, space ? space.mode : 0, recordHandle, tables, blockHandles, layer0);
  }

  writeLayoutObjects(dxf, enc, fresh, blockHandles.get("*MODEL_SPACE") ?? 0);
  writeDictionaries(dxf, enc, fresh);
  // what stage 1 leaves out is counted by type, in the model space, the paper space and the blocks
  for (const list of [modelEntities, paperEntities, ...[...blocks.values()].map((b) => b.entities)]) countSkips(list, blockHandles, enc);
  return assemble(dxf, enc, tables, fresh.vpEntHdr, env);
}

/** The handles of the symbol tables and their records, by table name and by entry name. */
interface Tables {
  /** the control object's handle, by table name (BLOCK_RECORD, LAYER, ...) */
  readonly controls: ReadonlyMap<string, number>;
  /** the entries of each table, as DXF records */
  readonly entries: ReadonlyMap<string, readonly Rec[]>;
  /** the handle of each layer by its name (upper case) */
  readonly layers: ReadonlyMap<string, number>;
  readonly ltypes: ReadonlyMap<string, number>;
  readonly styles: ReadonlyMap<string, number>;
}

/** A sheet's paper space block after the first (*Paper_Space0, *Paper_Space1 ...: the writer's name for a later sheet). */
const LATER_LAYOUT = /^\*PAPER_SPACE\d+$/i;

/**
 * The paper space block records of the drawing's sheets in tab order: *Paper_Space (the first sheet), then *Paper_Space0,
 * *Paper_Space1 ... as dxf.ts names them. Each gives its block record's handle, and the drawing always has the first.
 */
function sheetBlocksOf(dxf: DxfParts): { name: string; record: number }[] {
  const order = (name: string): number => (name === "*PAPER_SPACE" ? 0 : Number(name.slice("*PAPER_SPACE".length)) + 1);
  const found = new Map<string, number>();
  for (const r of dxf.sections.get("TABLES") ?? []) {
    if (r.type !== "BLOCK_RECORD") continue;
    const name = (first(r, 2) ?? "").toUpperCase();
    if (name === "*PAPER_SPACE" || LATER_LAYOUT.test(name)) found.set(name, handle(r, 5));
  }
  if (!found.has("*PAPER_SPACE")) found.set("*PAPER_SPACE", 0);
  return [...found.entries()].map(([name, record]) => ({ name, record })).sort((a, b) => order(a.name) - order(b.name));
}

/** The DXF LAYOUT object whose paper space block record is `block` (its last group 330), or undefined. */
function layoutRecOf(dxf: DxfParts, block: number): Rec | undefined {
  if (block === 0) return undefined;
  return (dxf.sections.get("OBJECTS") ?? []).find((r) => r.type === "LAYOUT" && all(r, 330).map((t) => parseInt(t, 16) || 0).at(-1) === block);
}

/** Reads the TABLES section into its controls and entries. */
function tablesOf(dxf: DxfParts): Tables {
  const controls = new Map<string, number>();
  const entries = new Map<string, Rec[]>();
  let current = "";
  for (const r of dxf.sections.get("TABLES") ?? []) {
    if (r.type === "TABLE") {
      current = first(r, 2) ?? "";
      controls.set(current, handle(r, 5));
      entries.set(current, []);
    } else if (r.type === "ENDTAB") current = "";
    else if (current) entries.get(current)?.push(r);
  }
  const byName = (table: string): Map<string, number> => {
    const m = new Map<string, number>();
    for (const r of entries.get(table) ?? []) m.set((first(r, 2) ?? "").toUpperCase(), handle(r, 5));
    return m;
  };
  return { controls, entries, layers: byName("LAYER"), ltypes: byName("LTYPE"), styles: byName("STYLE") };
}

/** The BLOCK and ENDBLK of each block name in the BLOCKS section, with the entities between them. */
function blocksOf(dxf: DxfParts): Map<string, BlockParts> {
  const out = new Map<string, BlockParts>();
  let open: { block: Rec; entities: Rec[] } | null = null;
  for (const r of dxf.sections.get("BLOCKS") ?? []) {
    if (r.type === "BLOCK") open = { block: r, entities: [] };
    else if (r.type === "ENDBLK" && open) {
      out.set((first(open.block, 2) ?? "").toUpperCase(), { block: open.block, end: r, entities: open.entities });
      open = null;
    } else if (open) open.entities.push(r);
  }
  return out;
}

/** Writes the control objects and the table entries that stage 1 encodes; the others are counted as left out. */
function writeTables(tables: Tables, enc: Encoder, plotNormal: number): void {
  const ltypes = tables.ltypes;
  const controlOf = (name: string): number => tables.controls.get(name) ?? 0;
  for (const [table, type, encoded] of [
    ["BLOCK_RECORD", TYPE.BLOCK_CONTROL, true],
    ["LAYER", TYPE.LAYER_CONTROL, true],
    ["STYLE", TYPE.STYLE_CONTROL, true],
    ["LTYPE", TYPE.LTYPE_CONTROL, true],
    ["APPID", TYPE.APPID_CONTROL, true],
    ["VIEW", TYPE.VIEW_CONTROL, true],
    ["UCS", TYPE.UCS_CONTROL, true],
    ["VPORT", TYPE.VPORT_CONTROL, true],
    ["DIMSTYLE", TYPE.DIMSTYLE_CONTROL, true],
  ] as const) {
    const h = controlOf(table);
    if (h === 0) continue;
    const records = tables.entries.get(table) ?? [];
    for (const r of records) if (!encoded || !encodedRecord(table, r)) enc.skip(`${table} table entry`);
    // What a control lists, as sample_2000.dwg has it: each entry the table owns is a soft owner, except the space
    // records of BLOCK_CONTROL and BYBLOCK and BYLAYER of LTYPE_CONTROL, which are hard owners. BLOCK_CONTROL also
    // keeps a null soft owner after its other blocks. The count BL is the number of soft owners (sample: BLOCK_CONTROL
    // 2 for its one block and the null; LTYPE_CONTROL 1 for CONTINUOUS), not the number of hard owners too.
    const hardOwned = (name: string): boolean =>
      (table === "BLOCK_RECORD" && (name === "*MODEL_SPACE" || name === "*PAPER_SPACE")) || (table === "LTYPE" && (name === "BYBLOCK" || name === "BYLAYER"));
    const soft: number[] = [];
    const hard: number[] = [];
    for (const r of encoded ? records.filter((x) => encodedRecord(table, x)) : []) {
      const name = (first(r, 2) ?? "").toUpperCase();
      // a dimension style's handle is group 105 (the DXF gives every other table entry its handle in group 5)
      (hardOwned(name) ? hard : soft).push(handle(r, table === "DIMSTYLE" ? 105 : 5));
    }
    if (table === "BLOCK_RECORD") soft.push(0);
    // VPORT_CONTROL lists a null soft owner first, then *Active (sample_2000: count 2, null and 0x93)
    if (table === "VPORT") soft.unshift(0);
    const d = objectData();
    // DIMSTYLE_CONTROL holds its count as a BS and then a RC of further hard handles (none), as sample_2000's has them
    if (table === "DIMSTYLE") {
      d.bs(soft.length);
      d.rc(0);
    } else d.bl(soft.length);
    const hs = objectHandles(0);
    for (const x of soft) hs.h(HANDLE.softOwner, x);
    for (const x of hard) hs.h(HANDLE.hardOwner, x);
    enc.put(h, "control", objectBytes(type, h, false, d, hs));
  }
  for (const r of tables.entries.get("LTYPE") ?? []) {
    const h = handle(r, 5);
    const dashes = all(r, 49).map(Number);
    const d = objectData();
    tableEntryHead(d, first(r, 2) ?? "");
    d.tv(first(r, 3) ?? "");
    d.bd(num(r, 40));
    d.rc(65);
    d.rc(dashes.length);
    for (const len of dashes) {
      d.bd(len);
      d.bs(0);
      d.rd(0);
      d.rd(0);
      d.bd(1);
      d.bd(0);
      d.bs(0);
    }
    const hs = objectHandles(controlOf("LTYPE"));
    hs.h(HANDLE.hardPointer, 0);
    enc.put(h, "LTYPE", objectBytes(TYPE.LTYPE, h, false, d, hs));
  }
  for (const r of tables.entries.get("LAYER") ?? []) {
    const h = handle(r, 5);
    const colour = num(r, 62, 7);
    const flags70 = num(r, 70);
    const lt = lineTypeOf(first(r, 6), ltypes);
    let flags = 0x10;
    if (flags70 & 1) flags |= 1;
    if (colour < 0) flags |= 2;
    if (flags70 & 4) flags |= 8;
    flags |= (lineWeightIndex(r) & 0x1f) << 5;
    const d = objectData();
    tableEntryHead(d, first(r, 2) ?? "");
    d.bs(flags);
    d.bs(Math.abs(colour) & 0xff || 7);
    // the layer's handles as AutoCAD gives them: no external reference, the plot style name (Normal), the line type
    const hs = objectHandles(controlOf("LAYER"));
    hs.h(HANDLE.hardPointer, 0);
    hs.h(HANDLE.hardPointer, plotNormal);
    hs.h(HANDLE.hardPointer, lt.handle);
    enc.put(h, "LAYER", objectBytes(TYPE.LAYER, h, false, d, hs));
  }
  for (const r of tables.entries.get("STYLE") ?? []) {
    const h = handle(r, 5);
    const d = objectData();
    tableEntryHead(d, first(r, 2) ?? "");
    d.bit(0);
    d.bit((num(r, 70) & 4) !== 0);
    d.bd(num(r, 40));
    d.bd(num(r, 41, 1));
    d.bd(num(r, 50) * DEG);
    d.rc(num(r, 71));
    d.bd(num(r, 42));
    d.tv(first(r, 3) ?? "txt");
    d.tv(first(r, 4) ?? "");
    const hs = objectHandles(controlOf("STYLE"));
    hs.h(HANDLE.hardPointer, 0);
    enc.put(h, "STYLE", objectBytes(TYPE.STYLE, h, false, d, hs));
  }
  for (const r of tables.entries.get("APPID") ?? []) {
    const h = handle(r, 5);
    const d = objectData();
    tableEntryHead(d, first(r, 2) ?? "");
    d.rc(0);
    const hs = objectHandles(controlOf("APPID"));
    hs.h(HANDLE.hardPointer, 0);
    enc.put(h, "APPID", objectBytes(TYPE.APPID, h, false, d, hs));
  }
  for (const r of tables.entries.get("DIMSTYLE") ?? []) dimStyleObject(r, tables, enc, controlOf("DIMSTYLE"));
}

/**
 * Writes one DIMSTYLE table entry: its name, the entry flag, the variables from the DXF's groups (sample_2000's Standard
 * where the DXF gives none, dwgDimStyle.ts), then its handles after the control it is owned by.
 */
function dimStyleObject(r: Rec, tables: Tables, enc: Encoder, control: number): void {
  const h = handle(r, 105);
  const d = objectData();
  d.tv(first(r, 2) ?? "");
  d.bit(DIM_ENTRY_FLAG);
  d.bs(0);
  d.bit(0);
  const texts = new Map<string, string>();
  for (const f of DIM_TEXT_FIELDS) {
    const v = first(r, f.dxf);
    if (v !== undefined) texts.set(f.name, v);
  }
  const numbers = new Map<string, number>();
  for (const f of DIM_FIELDS) {
    const v = first(r, f.dxf);
    if (v !== undefined && Number.isFinite(Number(v))) numbers.set(f.name, Number(v));
  }
  // a handle the DXF gives (340 to 344) is kept; one it does not give is left for the default
  const handles = new Map<number, number>();
  for (const f of DIM_HANDLE_CODES) if (first(r, f.dxf) !== undefined) handles.set(f.dxf, handle(r, f.dxf));
  d.append(dimStyleData({ texts, numbers, handles }, num(r, 70)));
  const hs = objectHandles(control);
  for (const x of dimStyleHandles(handles, tables.styles.get("STANDARD") ?? 0)) hs.h(HANDLE.hardPointer, x);
  enc.put(h, "DIMSTYLE", objectBytes(TYPE.DIMSTYLE, h, false, d, hs));
}

/**
 * Writes a block's BLOCK entity (its name) and its ENDBLK. Both sit in the block's record: a block's own entities are
 * owned by it (mode 0), and the model and paper space blocks use the modes 2 and 1 the reader gives them.
 */
function writeBlockEnds(enc: Encoder, parts: BlockParts, recordHandle: number, mode: number, layer0: number, name: string): void {
  const common = (h: number): Common => ({
    handle: h,
    mode,
    owner: recordHandle,
    layer: layer0,
    colour: 256,
    lineType: 0,
    lineTypeFlag: 0,
    lineWeight: WEIGHT_BY_LAYER,
    invisible: 0,
    prev: 0,
    next: 0,
  });
  const bh = handle(parts.block, 5);
  const eh = handle(parts.end, 5);
  const c1 = common(bh);
  const d1 = entityData(c1, false);
  const body = new BitWriter();
  body.tv(name);
  d1.append(body);
  enc.put(bh, "BLOCK", objectBytes(TYPE.BLOCK, bh, true, d1, entityHandles(c1, false)));
  const c2 = common(eh);
  enc.put(eh, "ENDBLK", objectBytes(TYPE.ENDBLK, eh, true, entityData(c2, false), entityHandles(c2, false)));
}

/** Counts the units of an entity list that are left out, with the VERTEX and SEQEND records of a polyline left out with it. */
function countSkips(list: readonly Rec[], blocks: ReadonlyMap<string, number>, enc: Encoder): void {
  for (const u of unitsOf(list)) {
    if (unitEncodable(u, blocks)) continue;
    enc.skip(u.head.type);
    for (const k of u.kids) enc.skip(k.type);
    if (u.end) enc.skip(u.end.type);
  }
}

/**
 * Writes the units of a block or space in order, each linked to the one before and after it by its head. A POLYLINE is
 * written with its VERTEX records and its SEQEND, each owned by it; the polyline's first and last vertex and its SEQEND
 * are the handles it holds after its common ones.
 */
function encodeUnits(enc: Encoder, units: readonly Unit[], mode: number, owner: number, tables: Tables, blocks: ReadonlyMap<string, number>, layer0: number): void {
  const heads = units.map((u) => handle(u.head, 5));
  units.forEach((u, k) => {
    const e = u.head;
    const h = heads[k];
    const c = commonOf(e, h, mode, owner, tables, layer0, k > 0 ? heads[k - 1] : 0, k + 1 < heads.length ? heads[k + 1] : 0);
    const nolinks = linksAreAdjacent(c);
    const data = entityData(c, nolinks);
    const hs = entityHandles(c, nolinks);
    if (e.type === "POLYLINE" && u.end) {
      const kind = polyKindOf(e);
      data.append(polylineData(e, kind, u.kids));
      const last = u.kids[u.kids.length - 1];
      hs.h(HANDLE.softPointer, u.kids[0] ? handle(u.kids[0], 5) : 0);
      hs.h(HANDLE.softPointer, last ? handle(last, 5) : 0);
      hs.h(HANDLE.hardOwner, handle(u.end, 5));
      enc.put(h, "POLYLINE", objectBytes(POLY_TYPE[kind].poly, h, true, data, hs));
      encodeKids(enc, u, h, kind, tables, layer0);
    } else {
      const type = encodeEntity(e, data, hs, tables, blocks);
      enc.put(h, e.type, objectBytes(type, h, true, data, hs));
    }
  });
}

/** The common entity fields of an object from its DXF record: its layer, colour, line type, weight and visibility. */
function commonOf(e: Rec, h: number, mode: number, owner: number, tables: Tables, layer0: number, prev: number, next: number): Common {
  const lt = lineTypeOf(first(e, 6), tables.ltypes);
  return {
    handle: h,
    mode,
    owner,
    layer: tables.layers.get((first(e, 8) ?? "0").toUpperCase()) ?? layer0,
    colour: colourOf(e),
    lineType: lt.handle,
    lineTypeFlag: lt.flag,
    lineWeight: lineWeightIndex(e),
    invisible: num(e, 60) ? 1 : 0,
    prev,
    next,
  };
}

/**
 * Writes a polyline's VERTEX records and its SEQEND, each owned by the polyline and linked to the one before and after it,
 * the SEQEND last. A VERTEX has its kind's object type; a face record of a polyface mesh is a type 14.
 */
function encodeKids(enc: Encoder, u: Unit, polyHandle: number, kind: PolyKind, tables: Tables, layer0: number): void {
  const items: Rec[] = [...u.kids, ...(u.end ? [u.end] : [])];
  const hs = items.map((e) => handle(e, 5));
  items.forEach((e, k) => {
    const h = hs[k];
    const c = commonOf(e, h, 0, polyHandle, tables, layer0, k > 0 ? hs[k - 1] : 0, k + 1 < hs.length ? hs[k + 1] : 0);
    const nolinks = linksAreAdjacent(c);
    const data = entityData(c, nolinks);
    const hsOut = entityHandles(c, nolinks);
    if (e.type === "SEQEND") {
      enc.put(h, "SEQEND", objectBytes(TYPE.SEQEND, h, true, data, hsOut));
      return;
    }
    const face = kind === "pface" && isFaceRecord(e);
    data.append(vertexData(e, kind, face));
    enc.put(h, "VERTEX", objectBytes(face ? 14 : POLY_TYPE[kind].vertex, h, true, data, hsOut));
  });
}

/**
 * The fields of a DXF VIEWPORT in the units the DWG keeps (its angles in radians): the DXF's own groups, and AutoCAD's
 * defaults (dwgViewport.ts) where the DXF gives none. The DWG keeps no viewport ID (69) or stacking order (68): the reader
 * numbers the viewports by their order in the paper space, so the paper's own viewport must be the first one written.
 */
function viewportFieldsOf(e: Rec): ViewportFields {
  const spacing = VIEWPORT_DEFAULTS.spacing;
  return {
    centre: vec(e, 10),
    width: num(e, 40),
    height: num(e, 41),
    target: vec(e, 17),
    direction: vec(e, 16, UP),
    twist: num(e, 51) * DEG,
    viewHeight: num(e, 45),
    lens: num(e, 42, VIEWPORT_DEFAULTS.lens),
    front: num(e, 43),
    back: num(e, 44),
    snapAngle: num(e, 50) * DEG,
    viewCentre: [num(e, 12), num(e, 22)],
    snapBase: [num(e, 13), num(e, 23)],
    snapUnit: [num(e, 14, spacing), num(e, 24, spacing)],
    gridUnit: [num(e, 15, spacing), num(e, 25, spacing)],
    circleZoom: num(e, 72, VIEWPORT_DEFAULTS.circleZoom),
    status: num(e, 90, VIEWPORT_DEFAULTS.status),
    render: num(e, 281),
    frozen: all(e, 331).map((v) => parseInt(v, 16) || 0),
    clip: parseInt(all(e, 340)[0] ?? "0", 16) || 0,
  };
}

/** The colour index a DXF entity gives (62), or by layer when it has none; a true colour (420) is written by layer. */
function colourOf(e: Rec): number {
  const v = num(e, 62, 256);
  return v >= 0 && v <= 256 ? v : 256;
}

/** Appends an entity's own data and handles to the streams, and gives its object type. */
function encodeEntity(e: Rec, data: BitWriter, hs: BitWriter, tables: Tables, blocks: ReadonlyMap<string, number>): number {
  switch (e.type) {
    case "LINE":
      data.append(lineData(e));
      return TYPE.LINE;
    case "CIRCLE":
      data.append(circleData(e));
      return TYPE.CIRCLE;
    case "ARC":
      data.append(arcData(e));
      return TYPE.ARC;
    case "POINT":
      data.append(pointData(e));
      return TYPE.POINT;
    case "ELLIPSE":
      data.append(ellipseData(e));
      return TYPE.ELLIPSE;
    case "SOLID":
      data.append(solidData(e));
      return TYPE.SOLID;
    case "LWPOLYLINE":
      data.append(lwpolylineData(e));
      return TYPE.LWPOLYLINE;
    case "TEXT":
      data.append(textData(e));
      hs.h(HANDLE.hardPointer, tables.styles.get((first(e, 7) ?? "STANDARD").toUpperCase()) ?? 0);
      return TYPE.TEXT;
    case "SPLINE":
      data.append(splineData(e));
      return TYPE.SPLINE;
    case "HATCH":
      data.append(hatchData(e));
      return TYPE.HATCH;
    case "MTEXT":
      data.append(mtextData(e));
      hs.h(HANDLE.hardPointer, tables.styles.get((first(e, 7) ?? "STANDARD").toUpperCase()) ?? 0);
      return TYPE.MTEXT;
    case "INSERT":
      data.append(insertData(e));
      hs.h(HANDLE.hardPointer, blocks.get((first(e, 2) ?? "").toUpperCase()) ?? 0);
      return TYPE.INSERT;
    case "DIMENSION": {
      const type = dimensionTypeOf(num(e, 70) & 7) ?? 0;
      const at = vec(e, 11);
      const groups = { point: (code: number) => vec(e, code), number: (code: number, dflt?: number) => num(e, code, dflt) };
      const parts = dimensionParts(type, groups);
      data.append(
        dimensionData(
          {
            normal: vec(e, 210, UP),
            mid: { x: at.x, y: at.y },
            elevation: at.z,
            flags: dimensionFlags(num(e, 70)),
            text: first(e, 1) ?? "",
            textRotation: num(e, 53) * DEG,
            horizontal: num(e, 51) * DEG,
            measurement: first(e, 42) !== undefined ? num(e, 42) : measurementOf(type, groups),
          },
          parts,
        ),
      );
      // the DIMSTYLE it is drawn with (by name, Standard when it names none), then the block that draws it
      const style = (first(e, 3) ?? "Standard").toUpperCase();
      const styleHandle = (tables.entries.get("DIMSTYLE") ?? []).find((r) => (first(r, 2) ?? "").toUpperCase() === style);
      hs.h(HANDLE.hardPointer, styleHandle ? handle(styleHandle, 105) : 0);
      hs.h(HANDLE.hardPointer, blocks.get((first(e, 2) ?? "").toUpperCase()) ?? 0);
      return type;
    }
    case "VIEWPORT": {
      const f = viewportFieldsOf(e);
      data.append(viewportData(f));
      hs.append(viewportHandles(f.frozen, f.clip));
      return TYPE.VIEWPORT;
    }
    default:
      throw new Error(`stage 1 does not encode ${e.type}`);
  }
}

/** The handles of the objects the writer adds beyond the DXF's: the two layouts, the mline style, the plot style names. */
interface Fresh {
  readonly layoutModel: number;
  readonly dictLayout: number;
  readonly dictMline: number;
  readonly mline: number;
  readonly dictPlotSettings: number;
  readonly dictPlotStyle: number;
  readonly plotNormal: number;
  readonly vpEntHdr: number;
  /** each sheet's paper space block name and record, with the LAYOUT object written for it */
  readonly sheets: readonly { name: string; record: number; layout: number }[];
}

/** Fresh handles, above every handle the DXF holds (group 5 and the owner and reference groups 330 to 369). */
function freshHandles(dxf: DxfParts): Fresh {
  let top = 0;
  const scan = (pairs: readonly Pair[]): void => {
    for (const p of pairs) if (p.code === 5 || (p.code >= 330 && p.code <= 369)) top = Math.max(top, parseInt(p.value, 16) || 0);
  };
  for (const recs of dxf.sections.values()) for (const r of recs) scan(r.pairs);
  for (const pairs of dxf.header.values()) scan(pairs);
  let next = top;
  const take = (): number => ++next;
  const fixed = {
    layoutModel: take(),
    dictLayout: take(),
    dictMline: take(),
    mline: take(),
    dictPlotSettings: take(),
    dictPlotStyle: take(),
    plotNormal: take(),
    vpEntHdr: take(),
  };
  return { ...fixed, sheets: sheetBlocksOf(dxf).map((s) => ({ ...s, layout: take() })) };
}

/** The handle of the root (named objects) dictionary: the DICTIONARY whose owner is 0. */
function rootOf(dxf: DxfParts): Rec | undefined {
  return (dxf.sections.get("OBJECTS") ?? []).find((r) => r.type === "DICTIONARY" && handle(r, 330) === 0);
}

/** A DICTIONARY with its entries (names and the handles they name), owned by owner. */
function putDictionary(enc: Encoder, h: number, owner: number, entries: readonly (readonly [string, number])[]): void {
  const d = objectData();
  d.bl(entries.length);
  d.bs(1);
  d.rc(0);
  for (const [n] of entries) d.tv(n);
  const hs = objectHandles(owner);
  for (const [, t] of entries) hs.h(HANDLE.softOwner, t);
  enc.put(h, "DICTIONARY", objectBytes(TYPE.DICTIONARY, h, false, d, hs));
}

/** A DICTIONARYWDFLT (a dictionary with a default entry, the plot style names) with its entries and default. */
function putDefaultDictionary(enc: Encoder, h: number, owner: number, entries: readonly (readonly [string, number])[], dflt: number): void {
  const d = objectData();
  d.bl(entries.length);
  d.bs(1);
  d.rc(0);
  for (const [n] of entries) d.tv(n);
  const hs = objectHandles(owner);
  for (const [, t] of entries) hs.h(HANDLE.softOwner, t);
  hs.h(HANDLE.hardPointer, dflt);
  enc.put(h, "DICTIONARYWDFLT", objectBytes(TYPE.DICTIONARYWDFLT, h, false, d, hs));
}

/**
 * Writes the DICTIONARY objects of the OBJECTS section, each with the entries that were written, and the root's additions.
 * The DXF's own layout dictionary (the root's ACAD_LAYOUT, when Rodeo's DXF writer wrote its sheets as layouts) is not
 * written: the root's ACAD_LAYOUT names the writer's own, which holds the Model and paper layouts it writes.
 */
function writeDictionaries(dxf: DxfParts, enc: Encoder, fresh: Fresh): void {
  const root = rootOf(dxf);
  const rootNames = root ? all(root, 3).map((n) => n.toUpperCase()) : [];
  const dxfLayouts = root ? parseInt(all(root, 350)[rootNames.indexOf("ACAD_LAYOUT")] ?? "", 16) || 0 : 0;
  const dics = (dxf.sections.get("OBJECTS") ?? []).filter((r) => r.type === "DICTIONARY" && (dxfLayouts === 0 || handle(r, 5) !== dxfLayouts));
  const dicHandles = new Set(dics.map((r) => handle(r, 5)));
  for (const dic of dics) {
    const h = handle(dic, 5);
    const names = all(dic, 3);
    const targets = all(dic, 350).map((t) => parseInt(t, 16) || 0);
    const entries: [string, number][] = [];
    names.forEach((n, k) => {
      if (dic === root && n.toUpperCase() === "ACAD_LAYOUT") {
        entries.push([n, fresh.dictLayout]);
        return;
      }
      const t = targets[k] ?? 0;
      // a target is written by now or is one of the dictionaries, all of which are written in this loop
      if (enc.objects.has(t) || dicHandles.has(t)) entries.push([n, t]);
      else enc.skip("dictionary entry");
    });
    if (dic === root) {
      // the named objects the writer adds, unless the DXF already names one
      const named = new Set(names.map((n) => n.toUpperCase()));
      for (const [n, t] of [
        ["ACAD_LAYOUT", fresh.dictLayout],
        ["ACAD_MLINESTYLE", fresh.dictMline],
        ["ACAD_PLOTSETTINGS", fresh.dictPlotSettings],
        ["ACAD_PLOTSTYLENAME", fresh.dictPlotStyle],
      ] as const) {
        if (!named.has(n)) entries.push([n, t]);
      }
    }
    putDictionary(enc, h, handle(dic, 330), entries);
  }
}

/** The layout plot settings and limits sample_2000.dwg's Model and Layout1 carry (the values the file's plot setup has). */
interface PlotSettings {
  readonly paper: string;
  readonly flags: number;
  readonly margins: readonly number[];
  readonly paperW: number;
  readonly paperH: number;
  readonly canonical: string;
  readonly rotation: number;
  readonly plotType: number;
  /** the paper unit (72): 0 inches, 1 millimetres */
  readonly paperUnit: number;
  readonly paperUnits: number;
  readonly drawingUnits: number;
  readonly stdScaleType: number;
  readonly stdScale: number;
}

const PLOT_MODEL: PlotSettings = {
  paper: "none_device",
  flags: 11952,
  margins: [6.349999904632568, 19.049999237060547, 6.350006103515625, 19.04998779296875],
  paperW: 215.89999389648438,
  paperH: 279.3999938964844,
  canonical: "ANSI_A_(8.50_x_11.00_Inches)",
  rotation: 1,
  plotType: 0,
  paperUnit: 0,
  paperUnits: 1,
  drawingUnits: 78.436453180766,
  stdScaleType: 0,
  stdScale: 0.012749174133299766,
};

const PLOT_LAYOUT: PlotSettings = {
  paper: "None",
  flags: 688,
  margins: [0, 0, 0, 0],
  paperW: 0,
  paperH: 0,
  canonical: "",
  rotation: 0,
  plotType: 5,
  paperUnit: 0,
  paperUnits: 1,
  drawingUnits: 1,
  stdScaleType: 16,
  stdScale: 1,
};

/**
 * A sheet's plot settings: the sample's values with the paper's size (44, 45), its paper unit (72) and its turn (73) as
 * the DXF LAYOUT gives them. Without a LAYOUT the sample's values stand.
 */
function plotOf(rec: Rec | undefined, base: PlotSettings): PlotSettings {
  if (!rec) return base;
  return {
    ...base,
    paperW: num(rec, 44, base.paperW),
    paperH: num(rec, 45, base.paperH),
    paperUnit: num(rec, 72, base.paperUnit),
    rotation: num(rec, 73, base.rotation),
  };
}

/** A 2D point from a DXF header variable (codes 10 and 20), or the default. */
function point2(dxf: DxfParts, name: string, dflt: readonly [number, number]): [number, number] {
  const ps = dxf.header.get(name);
  if (!ps) return [dflt[0], dflt[1]];
  const v = (code: number, d: number): number => Number(ps.find((p) => p.code === code)?.value ?? d);
  return [v(10, dflt[0]), v(20, dflt[1])];
}

/** One LAYOUT object: its plot settings, its name and tab, and its limits and UCS; its block record is its block. */
function putLayout(enc: Encoder, h: number, owner: number, name: string, tab: number, plot: PlotSettings, block: number, lim: readonly [[number, number], [number, number]]): void {
  const d = objectData();
  // the plot settings (AcDbPlotSettings)
  d.tv(""); // printer configuration file
  d.tv(plot.paper);
  d.bs(plot.flags);
  for (const m of plot.margins) d.bd(m);
  d.bd(plot.paperW);
  d.bd(plot.paperH);
  d.tv(plot.canonical);
  d.bd(0);
  d.bd(0); // plot origin
  d.bs(plot.paperUnit);
  d.bs(plot.rotation);
  d.bs(plot.plotType);
  d.bd(0);
  d.bd(0); // window lower left
  d.bd(0);
  d.bd(0); // window upper right
  d.tv(""); // plot view name
  d.bd(plot.paperUnits);
  d.bd(plot.drawingUnits);
  d.tv(""); // style sheet
  d.bs(plot.stdScaleType);
  d.bd(plot.stdScale);
  d.bd(0);
  d.bd(0); // paper image origin
  // the layout (AcDbLayout)
  d.tv(name);
  d.bs(tab);
  d.bs(1); // layout flags
  d.bd3({ x: 0, y: 0, z: 0 }); // insertion base
  d.rd2(lim[0][0], lim[0][1]);
  d.rd2(lim[1][0], lim[1][1]);
  d.bd3({ x: 0, y: 0, z: 0 }); // UCS origin
  d.bd3({ x: 1, y: 0, z: 0 }); // UCS x direction
  d.bd3({ x: 0, y: 1, z: 0 }); // UCS y direction
  d.bd(0); // UCS elevation
  d.bs(0); // UCS orthographic view
  d.bd3({ x: 0, y: 0, z: 0 }); // extent minimum
  d.bd3({ x: 0, y: 0, z: 0 }); // extent maximum
  // the handle stream: the owner, the extension dictionary, the block record, no active viewport, no UCS
  const hs = objectHandles(owner);
  hs.h(HANDLE.softPointer, block);
  hs.h(HANDLE.softPointer, 0);
  hs.h(HANDLE.hardPointer, 0);
  hs.h(HANDLE.hardPointer, 0);
  enc.put(h, "LAYOUT", objectBytes(TYPE.LAYOUT, h, false, d, hs));
}

/**
 * Writes the objects the writer adds to the DXF: the Model and Layout1 layouts and their dictionary, the STANDARD mline
 * style and its dictionary, the empty plot settings dictionary, and the plot style names with their Normal placeholder.
 */
function writeLayoutObjects(dxf: DxfParts, enc: Encoder, fresh: Fresh, modelBlock: number): void {
  const root = rootOf(dxf);
  const rootHandle = root ? handle(root, 5) : 0;
  const lim: [[number, number], [number, number]] = [point2(dxf, "$LIMMIN", [0, 0]), point2(dxf, "$LIMMAX", [12, 9])];
  putLayout(enc, fresh.layoutModel, fresh.dictLayout, "Model", 0, PLOT_MODEL, modelBlock, lim);
  const entries: [string, number][] = [["Model", fresh.layoutModel]];
  // each sheet is a layout: named, tabbed, paged and limited as the DXF's LAYOUT object for its paper block gives it (the
  // sheet's own edges as its limits); without one, Layout1 for the first sheet and Layout2 ... after
  fresh.sheets.forEach((s, i) => {
    const rec = layoutRecOf(dxf, s.record);
    const name = (rec ? all(rec, 1).at(-1) : undefined) || (i === 0 ? "Layout1" : `Layout${i + 1}`);
    const tab = rec ? num(rec, 71, i + 1) : i + 1;
    const limits: [[number, number], [number, number]] = rec ? [[num(rec, 10), num(rec, 20)], [num(rec, 11), num(rec, 21)]] : lim;
    putLayout(enc, s.layout, fresh.dictLayout, name, tab, plotOf(rec, PLOT_LAYOUT), s.record, limits);
    entries.push([name, s.layout]);
  });
  putDictionary(enc, fresh.dictLayout, rootHandle, entries);
  // STANDARD: a 2-line mline style (offsets 0.5 and -0.5, colour by layer), its angles 90 degrees, its lines' line types null
  const d = objectData();
  d.tv("STANDARD");
  d.tv("");
  d.bs(0); // flags
  d.bs(256); // fill colour, by layer
  d.bd(Math.PI / 2);
  d.bd(Math.PI / 2);
  // each line: its offset, its colour, and before R2018 its line type as an index (32767 is BYLAYER), not a handle
  d.rc(2);
  d.bd(0.5);
  d.bs(256);
  d.bs(32767);
  d.bd(-0.5);
  d.bs(256);
  d.bs(32767);
  enc.put(fresh.mline, "MLINESTYLE", objectBytes(TYPE.MLINESTYLE, fresh.mline, false, d, objectHandles(fresh.dictMline)));
  putDictionary(enc, fresh.dictMline, rootHandle, [["STANDARD", fresh.mline]]);
  putDictionary(enc, fresh.dictPlotSettings, rootHandle, []);
  // ACAD_PLOTSTYLENAME: the plot style name Normal, a placeholder that is also the dictionary's default
  putDefaultDictionary(enc, fresh.dictPlotStyle, rootHandle, [["Normal", fresh.plotNormal]], fresh.plotNormal);
  enc.put(fresh.plotNormal, "ACDBPLACEHOLDER", objectBytes(TYPE.PLACEHOLDER, fresh.plotNormal, false, objectData(), objectHandles(fresh.dictPlotStyle)));
}

/** Whether the writer encodes a table record: the VPORT record *Active only (the other tables' records are all encoded). */
function encodedRecord(table: string, r: Rec): boolean {
  return table !== "VPORT" || (first(r, 2) ?? "").toUpperCase() === "*ACTIVE";
}

/**
 * The VPORT record *Active (the view the file opens on), from its DXF values, in the R2000 field order sample_2000.dwg's
 * *Active decodes to: the view height and stored aspect, the centre, target and direction, twist, lens and clips, the
 * view mode (four bits), the render mode, the limits, the grid and snap, the UCS, then three null hard pointers.
 */
function vportObject(r: Rec, owner: number, enc: Encoder): void {
  const h = handle(r, 5);
  const d = objectData();
  tableEntryHead(d, first(r, 2) ?? "");
  const height = num(r, 40, 100);
  d.bd(height);
  d.bd(num(r, 41, 1) * height); // the stored value is the aspect ratio times the height
  d.rd2(num(r, 12), num(r, 22));
  d.bd3(vec(r, 17));
  d.bd3(vec(r, 16, UP));
  d.bd(num(r, 51));
  d.bd(num(r, 42, 50));
  d.bd(num(r, 43));
  d.bd(num(r, 44));
  const mode = num(r, 71);
  for (let k = 3; k >= 0; k--) d.bit((mode >> k) & 1); // the view mode, four bits
  d.rc(0); // render mode
  d.rd2(num(r, 10), num(r, 20));
  d.rd2(num(r, 11, 1), num(r, 21, 1));
  d.bit((mode >> 3) & 1); // UCS follow (bit 3 of the view mode)
  d.bs(num(r, 72, 1000)); // circle zoom
  d.bit(num(r, 73, 1)); // fast zoom
  // the UCS icon: the DXF's 1 and 2 are swapped against the file's; its on and at-origin bits follow
  const icon = num(r, 74, 3);
  const u = icon === 1 ? 2 : icon === 2 ? 1 : icon;
  d.bit(u & 1);
  d.bit((u >> 1) & 1);
  d.bit(num(r, 76)); // grid mode
  d.rd2(num(r, 15, 1), num(r, 25, 1));
  d.bit(num(r, 75)); // snap mode
  d.bit(num(r, 77)); // snap style
  d.bs(num(r, 78)); // snap isometric pair
  d.bd(num(r, 50)); // snap angle
  d.rd2(num(r, 13), num(r, 23));
  d.rd2(num(r, 14, 1), num(r, 24, 1));
  d.bit(0); // UCS at origin
  d.bit(1); // UCS on in the viewport
  d.bd3(vec(r, 110));
  d.bd3(vec(r, 111, { x: 1, y: 0, z: 0 }));
  d.bd3(vec(r, 112, { x: 0, y: 1, z: 0 }));
  d.bd(num(r, 146)); // UCS elevation
  d.bs(num(r, 79)); // UCS orthographic view
  const hs = objectHandles(owner);
  hs.h(HANDLE.hardPointer, 0);
  hs.h(HANDLE.hardPointer, 0);
  hs.h(HANDLE.hardPointer, 0);
  enc.put(h, "VPORT", objectBytes(TYPE.VPORT, h, false, d, hs));
}

/** The VPORT entity header control: empty (no viewport entity headers are written). */
function putViewportHeaderControl(enc: Encoder, h: number): void {
  enc.put(h, "VPORT_ENTITY_HEADER_CONTROL", objectBytes(TYPE.VPORT_ENTITY_HEADER_CONTROL, h, false, objectData(), objectHandles(0)));
}

/** The CLASSES section's data: each custom class's number, version, application, C++ and DXF names, and its object class. */
function classesData(): Uint8Array {
  const d = new BitWriter();
  for (const [num, cpp, dxfName] of CLASSES) {
    d.bs(num);
    d.bs(0);
    d.tv("ObjectDBX Classes");
    d.tv(cpp);
    d.tv(dxfName);
    d.bit(0);
    d.bs(OBJECT_CLASS_ID);
  }
  return d.finish();
}

// ---- the file ----------------------------------------------------------------------------------------

/** The header variables' values: the sample's defaults, the DXF's where it gives them, and the handles this file holds. */
function headerValues(dxf: DxfParts, handseed: number, handles: ReadonlyMap<string, number>, env: WriteEnv): Map<string, unknown> {
  const out = new Map<string, unknown>(Object.entries(DWG_HEADER_DEFAULTS));
  const point = (name: string): Vec3 | undefined => {
    const ps = dxf.header.get(name);
    if (!ps) return undefined;
    const v = (code: number): number => Number(ps.find((p) => p.code === code)?.value ?? 0);
    return { x: v(10), y: v(20), z: v(30) };
  };
  const int = (name: string): number | undefined => {
    const v = dxf.header.get(name)?.find((p) => p.code === 70)?.value;
    return v === undefined ? undefined : Number(v);
  };
  const ext = point("$EXTMIN");
  if (ext) out.set("EXTMIN", ext);
  const extMax = point("$EXTMAX");
  if (extMax) out.set("EXTMAX", extMax);
  const base = point("$INSBASE");
  if (base) out.set("INSBASE", base);
  const units = int("$INSUNITS");
  if (units !== undefined) out.set("INSUNITS", units);
  const measure = int("$MEASUREMENT");
  if (measure !== undefined) out.set("MEASUREMENT", measure);
  out.set("HANDSEED", handseed);
  // the drawing is made and saved now, it has been open no time, and it is a drawing of its own: its fingerprint and
  // version GUIDs are new (the sample's would make every written file look like the one drawing to AutoCAD)
  const now = env.now;
  for (const t of ["TDCREATE", "TDUPDATE"]) {
    out.set(`${t}_DAYS`, Math.floor(now / 86400000) + 2440588);
    out.set(`${t}_MS`, now % 86400000);
  }
  for (const t of ["TDINDWG", "TDUSRTIMER"]) {
    out.set(`${t}_DAYS`, 0);
    out.set(`${t}_MS`, 0);
  }
  out.set("FINGERPRINTGUID", env.fingerprint);
  out.set("VERSIONGUID", env.version);
  for (const [name, h] of handles) out.set(name, h);
  return out;
}

/**
 * The handle code of a header variable, as sample_2000.dwg gives it: the table controls and the named object dictionary
 * are hard owners (3), HANDSEED is written with code 0, and every other handle (the current layer, style and line types,
 * the blocks and the named dictionaries' entries) is a hard pointer (5).
 */
function headerHandleCode(name: string): number {
  if (name === "HANDSEED") return 0;
  if (name.endsWith("_CONTROL") || name === "DICTIONARY_NAMED_OBJECTS") return HANDLE.hardOwner;
  return HANDLE.hardPointer;
}

/** The header section's data: each variable in ODA's order, written in its own type. */
function headerData(items: readonly HeaderItem[], values: ReadonlyMap<string, unknown>): BitWriter {
  const d = new BitWriter();
  const numberOf = (name: string): number => {
    const v = values.get(name);
    return typeof v === "number" ? v : 0;
  };
  const textOf = (name: string): string => {
    const v = values.get(name);
    return typeof v === "string" ? v : "";
  };
  const pointOf = (name: string): Vec3 => {
    const v = values.get(name) as Partial<Vec3> | undefined;
    return { x: v?.x ?? 0, y: v?.y ?? 0, z: v?.z ?? 0 };
  };
  for (const item of items) {
    const name = item.name;
    const unknown = name.startsWith("UNKNOWN");
    const n = unknown ? 0 : numberOf(name);
    switch (item.kind) {
      case "B":
        d.bit(n);
        break;
      case "BS":
      case "CMC":
        d.bs(n);
        break;
      case "BL":
        d.bl(n);
        break;
      case "BD":
        d.bd(n);
        break;
      case "RC":
        d.rc(n);
        break;
      case "3BD":
        d.bd3(unknown ? { x: 0, y: 0, z: 0 } : pointOf(name));
        break;
      case "2RD": {
        const p = unknown ? { x: 0, y: 0, z: 0 } : pointOf(name);
        d.rd2(p.x, p.y);
        break;
      }
      case "TV":
      case "T":
        d.tv(unknown ? "" : textOf(name));
        break;
      case "H":
        // CPSNID is in the header only when CEPSNTYPE is 3 (the reader reads it the same way)
        if (name === "CPSNID_IF_CEPSNTYPE_3") {
          if (numberOf("CEPSNTYPE") === 3) d.h(HANDLE.softPointer, 0);
        } else d.h(headerHandleCode(name), unknown ? 0 : n);
        break;
      default:
        throw new Error(`the header item ${name} has a kind stage 1 does not write (${item.kind})`);
    }
  }
  return d;
}

/** The file: its fixed header with the locators, the second copy of the header, the preview, the header, the classes, the objects, the object map and the measurement. */
function assemble(dxf: DxfParts, enc: Encoder, tables: Tables, vpEntHdr: number, env: WriteEnv): { bytes: Uint8Array; report: DwgWriteReport } {
  let maxHandle = 0;
  for (const h of enc.objects.keys()) maxHandle = Math.max(maxHandle, h);
  const seedText = dxf.header.get("$HANDSEED")?.find((p) => p.code === 5)?.value;
  const handseed = Math.max(maxHandle, seedText ? parseInt(seedText, 16) || 0 : 0) + 1;
  // the header's handles: the named dictionaries, the table controls, and the current layer, style and line types
  const handles = new Map<string, number>();
  const dxfObjects = dxf.sections.get("OBJECTS") ?? [];
  const root = dxfObjects.find((r) => r.type === "DICTIONARY" && handle(r, 330) === 0);
  if (root) {
    handles.set("DICTIONARY_NAMED_OBJECTS", handle(root, 5));
    const group = dxfObjects.find((r) => r.type === "DICTIONARY" && handle(r, 330) === handle(root, 5));
    if (group && enc.objects.has(handle(group, 5))) handles.set("DICTIONARY_ACAD_GROUP", handle(group, 5));
  }
  for (const [name, control] of tables.controls) handles.set(`${name}_CONTROL`, control);
  handles.set("LINETYPE_CONTROL", tables.controls.get("LTYPE") ?? 0);
  handles.set("VIEWPORT_ENTITY_HEADER_CONTROL", vpEntHdr);
  const current = dxf.header.get("$CLAYER")?.find((p) => p.code === 8)?.value ?? "0";
  handles.set("CLAYER", tables.layers.get(current.toUpperCase()) ?? tables.layers.get("0") ?? 0);
  handles.set("TEXTSTYLE", tables.styles.get("STANDARD") ?? 0);
  // the current dimension style and its text style: the Standard entries, as sample_2000.dwg's header names them
  const standardDim = (tables.entries.get("DIMSTYLE") ?? []).find((r) => (first(r, 2) ?? "").toUpperCase() === "STANDARD");
  handles.set("DIMSTYLE", standardDim ? handle(standardDim, 105) : 0);
  handles.set("DIMTXSTY", tables.styles.get("STANDARD") ?? 0);
  handles.set("CELTYPE", tables.ltypes.get("BYLAYER") ?? 0);
  handles.set("LTYPE_BYLAYER", tables.ltypes.get("BYLAYER") ?? 0);
  handles.set("LTYPE_BYBLOCK", tables.ltypes.get("BYBLOCK") ?? 0);
  handles.set("LTYPE_CONTINUOUS", tables.ltypes.get("CONTINUOUS") ?? 0);
  const spaces = tables.entries.get("BLOCK_RECORD") ?? [];
  handles.set("BLOCK_RECORD_MODEL_SPACE", spaces.map((r) => (first(r, 2) === "*Model_Space" ? handle(r, 5) : 0)).find((h) => h !== 0) ?? 0);
  handles.set("BLOCK_RECORD_PAPER_SPACE", spaces.map((r) => (first(r, 2) === "*Paper_Space" ? handle(r, 5) : 0)).find((h) => h !== 0) ?? 0);

  const headerSection = sectionBytes(SENTINEL.headerStart, headerData(headerItemsFor(1015), headerValues(dxf, handseed, handles, env)).finish(), SENTINEL.headerEnd);
  const classes = sectionBytes(SENTINEL.classesStart, classesData(), SENTINEL.classesEnd);
  const second = secondHeader(env.now);
  const preview = new Uint8Array([...SENTINEL.imageStart, 1, 0, 0, 0, 0]);

  const headerAt = SECOND_AT + second.length + preview.length;
  const classesAt = headerAt + headerSection.length;
  let at = classesAt + classes.length;
  const offsets: [number, number][] = [];
  const objects: Uint8Array[] = [];
  for (const [h, bytes] of [...enc.objects.entries()].sort((x, y) => x[0] - y[0])) {
    offsets.push([h, at]);
    objects.push(bytes);
    at += bytes.length;
  }
  const mapAt = at;
  const map = objectMapBytes(offsets);
  at += map.length;
  const measureValue = dxf.header.get("$MEASUREMENT")?.find((p) => p.code === 70)?.value;
  const measurement = new Uint8Array([0, 0, measureValue === "1" ? 1 : 0, 0]);

  const fixed = new Uint8Array(SECOND_AT);
  fixed.set(new TextEncoder().encode(MARKER), 0);
  fixed[0x0b] = MAINTENANCE;
  fixed[0x0c] = 0x01;
  putLong(fixed, 0x0d, SECOND_AT + second.length);
  fixed[0x11] = 0x19;
  fixed[0x13] = CODE_PAGE & 0xff;
  fixed[0x14] = CODE_PAGE >> 8;
  putLong(fixed, 0x15, 6);
  const locators: [number, number, number][] = [
    [0, headerAt, headerSection.length],
    [1, classesAt, classes.length],
    [2, mapAt, map.length],
    [3, 0, 0],
    [4, at, measurement.length],
    [5, SECOND_AT, second.length],
  ];
  locators.forEach(([n, seek, size], k) => {
    const p = 0x19 + k * 9;
    fixed[p] = n;
    putLong(fixed, p + 1, seek);
    putLong(fixed, p + 5, size);
  });
  const crcAt = 0x19 + locators.length * 9;
  const fileCrc = crc16(fixed.subarray(0, crcAt));
  fixed[crcAt] = fileCrc & 0xff;
  fixed[crcAt + 1] = fileCrc >> 8;
  fixed.set(SENTINEL.fileHeaderEnd, crcAt + 2);

  const parts: Uint8Array[] = [fixed, second, preview, headerSection, classes, ...objects, map, measurement];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return { bytes: out, report: { written: Object.fromEntries(enc.written), skipped: Object.fromEntries(enc.skipped) } };
}

/** Writes a 32-bit little-endian value into a byte array. */
function putLong(b: Uint8Array, at: number, v: number): void {
  new DataView(b.buffer, b.byteOffset, b.byteLength).setUint32(at, v >>> 0, true);
}

/** The sample's second header (AC1015 sample_2000.dwg, bytes 0x61 to 0xdc), with its two date pairs set to the save time. */
function secondHeader(now: number): Uint8Array {
  const bytes = Uint8Array.from(SECOND_HEADER_HEX.match(/../g) ?? [], (h) => parseInt(h, 16));
  const pair = new Uint8Array(8);
  putLong(pair, 0, Math.floor(now / 86400000) + 2440588);
  putLong(pair, 4, now % 86400000);
  // the first date pair (TDCREATE) and the second (TDUPDATE) both begin with the sample's Julian day
  const days = [0x41, 0x74, 0x25, 0x00];
  let found = 0;
  for (let k = 0; k + 4 <= bytes.length && found < 2; k++) {
    if (days.every((b, j) => bytes[k + j] === b)) {
      bytes.set(pair, k);
      found++;
      k += 7;
    }
  }
  return bytes;
}

/** The sample's 123 second-header bytes (from sample_2000.dwg). */
const SECOND_HEADER_HEX =
  "ff7701190000000f000000ffffffff0c0002000000000016002e0016002e000400650505009308000001000000000000000000000000000000000000000000417425002af8580441742500bdbc5a049e0000000000000000000b000000010000000000000000000e000000000000000f0000000000000000000000";
