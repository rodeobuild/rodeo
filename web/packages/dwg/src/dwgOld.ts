// DWG import for the releases before R13: AutoCAD 1.4 (AC1.40), 2.10 (AC2.10), 2.5 (AC1002) and 2.6 (AC1003),
// Release 9 (AC1004), Release 10 (AC1006) and Release 11 and 12 (AC1009). AutoCAD 1.4 has its own record walk
// (readR14: no size and no table locators, see below). parseDwgOld reads the drawing into the same DXF-style
// entries that parseDwg builds for the later releases, so drawingOf walks them the same way. The layout follows
// LibreDWG's decode_r11.c and dwg.spec for these releases, and was checked against the public
// samples of each one and their DXF twins (dwgOld.check.ts). The header holds the entity addresses
// and five table locators at 0x2C; the tables, entities and blocks are runs of fixed-size records.
// Every object starts with its type, flag and size (the size counts from the type byte), so the
// next object is always at its start plus its size, even where a field is not read.

import type { Pt } from "@rodeo.build/vwx/types";
import { aciColor, drawingOf, paperSheetOf, type Block, type DxfLayer, type DxfLineType, type DxfTables, type DxfTextStyle, type Entry, type Pair } from "@rodeo.build/dxf/read";
import type { DwgDrawing } from "./read.ts";
import { decodeLatin1Routed } from "./decodeLatin1Route.ts";

/** The releases this reader takes, by version code, with their names. */
export const OLD_RELEASES: Readonly<Record<string, string>> = { "AC1.40": "R1.4", "AC2.10": "R2.10", AC1002: "R2.5", AC1003: "R2.6", AC1004: "R9", AC1006: "R10", AC1009: "R11/R12" };

/**
 * The layout generation of each version code: 9, 10 or 11 (R11 and R12). Later generations differ in the table records and LINE, POINT and 3DFACE.
 * R2.10, R2.5 and R2.6 use the R9 entity records: the same type, flag, size, layer and option fields and the same point layouts
 * (checked against the DXF twins of AC2.10 and AC1003). Their table records are a few bytes longer, which the table locators' sizes already allow for.
 */
const GENERATION: Readonly<Record<string, number>> = { "AC2.10": 9, AC1002: 9, AC1003: 9, AC1004: 9, AC1006: 10, AC1009: 11 };

/** The object type names before R13, by number (LibreDWG's Dwg_Object_Type_r11). */
const TYPE_NAMES: Readonly<Record<number, string>> = {
  1: "LINE", 2: "POINT", 3: "CIRCLE", 4: "SHAPE", 5: "REPEAT", 6: "ENDREP", 7: "TEXT", 8: "ARC", 9: "TRACE",
  10: "LOAD", 11: "SOLID", 12: "BLOCK", 13: "ENDBLK", 14: "INSERT", 15: "ATTDEF", 16: "ATTRIB", 17: "SEQEND",
  18: "JUMP", 19: "POLYLINE", 20: "VERTEX", 21: "3DLINE", 22: "3DFACE", 23: "DIMENSION", 24: "VIEWPORT",
};

const T_LINE = 1;
const T_SHAPE = 4;
const T_POINT = 2;
const T_CIRCLE = 3;
const T_TEXT = 7;
const T_ARC = 8;
const T_TRACE = 9;
const T_SOLID = 11;
const T_BLOCK = 12;
const T_ENDBLK = 13;
const T_INSERT = 14;
const T_ATTDEF = 15;
const T_ATTRIB = 16;
const T_JUMP = 18;
const T_DIMENSION = 23;
const T_SEQEND = 17;
const T_POLYLINE = 19;
const T_VERTEX = 20;
const T_3DLINE = 21;
const T_3DFACE = 22;

/** Objects whose elevation is not stored in their common data (LibreDWG: LINE, POINT, 3DLINE and 3DFACE). */
const NO_ELEVATION = new Set([T_LINE, T_POINT, T_3DLINE, T_3DFACE]);

/** The DXF name of a block in the blocks map: the index of its record in the BLOCK table, which INSERT refers to. */
export function oldBlockKey(index: number): string {
  return `*OLD${index}`;
}

/** A little-endian reader over the file's bytes, from a position it moves along. */
class Rd {
  readonly view: DataView;

  constructor(
    readonly b: Uint8Array,
    public p: number,
  ) {
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }

  u8(): number {
    if (this.p >= this.b.length) throw new RangeError("the record runs past the end of the file");
    return this.b[this.p++];
  }

  s8(): number {
    const x = this.u8();
    return x > 127 ? x - 256 : x;
  }

  u16(): number {
    this.need(2);
    const x = this.view.getUint16(this.p, true);
    this.p += 2;
    return x;
  }

  s16(): number {
    this.need(2);
    const x = this.view.getInt16(this.p, true);
    this.p += 2;
    return x;
  }

  u32(): number {
    this.need(4);
    const x = this.view.getUint32(this.p, true);
    this.p += 4;
    return x;
  }

  f64(): number {
    this.need(8);
    const x = this.view.getFloat64(this.p, true);
    this.p += 8;
    return x;
  }

  /** Two doubles, an x and a y. */
  pt2(): Pt {
    const x = this.f64();
    return { x, y: this.f64() };
  }

  /** Moves past n bytes that are not read. */
  skip(n: number): void {
    this.need(n);
    this.p += n;
  }

  /** A fixed-length name, cut at its first NUL. */
  name(n: number): string {
    this.need(n);
    const bytes = this.b.subarray(this.p, this.p + n);
    this.p += n;
    const end = bytes.indexOf(0);
    return decodeText(end < 0 ? bytes : bytes.subarray(0, end));
  }

  /** A text value: a 16-bit length, then that many characters. */
  tv(): string {
    const n = this.u16();
    this.need(n);
    const bytes = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return decodeText(bytes);
  }

  private need(n: number): void {
    if (this.p + n > this.b.length) throw new RangeError("the record runs past the end of the file");
  }
}

/** windows-1252 as browsers decode it (Node's TextDecoder gives control characters for 0x80 to 0x9f). */
export function decodeText(bytes: Uint8Array): string {
  return decodeLatin1Routed(bytes).replace(/\0+$/, "");
}

/** The parts of a pre-R13 drawing that drawingOf walks, with the counts of what was not drawn. */
export interface OldParts {
  /** the block names by their keys in `blocks` order (the BLOCK table's names) */
  readonly blockNames: readonly string[];
  readonly model: Entry[];
  readonly paper: Entry[];
  readonly blocks: Map<string, Block>;
  readonly tables: DxfTables;
  /** objects of types that are not drawn, counted by type name */
  readonly skipped: Record<string, number>;
  /** objects that could not be read, counted by type name */
  readonly unreadable: Record<string, number>;
}

/** The common data of an object, read after its type, flag, size and layer: the fields the geometry needs. */
interface Common {
  readonly flag: number;
  readonly layer: number;
  readonly opts: number;
  readonly elev: number;
  readonly color: number | null;
  readonly ltype: number | null;
}

interface Ctx {
  readonly bytes: Uint8Array;
  readonly gen: number;
  readonly layerNames: readonly string[];
  /** the STYLE table's names in table order: a TEXT's style is its index here */
  readonly styleNames: readonly string[];
  readonly ltypeNames: readonly string[];
  readonly skipped: Record<string, number>;
  readonly unreadable: Record<string, number>;
}

/** Reads a pre-R13 drawing (AC1.40, AC2.10, AC1002, AC1003, AC1004, AC1006 or AC1009) into its parts. Throws when the header or the tables cannot be read. */
export function readOldDwg(bytes: Uint8Array, code: string): OldParts {
  if (code === "AC1.40") return readR14(bytes);
  const gen = GENERATION[code];
  if (!gen) throw new Error(`it is an AutoCAD ${code} drawing, which Rodeo does not read`);
  const head = new Rd(bytes, 0x14);
  const entitiesStart = head.u32();
  const entitiesEnd = head.u32();
  const blocksStart = head.u32();
  const blocksEnd = blocksStart + ((head.u32() & 0xffffff) >>> 0);
  if (entitiesStart > bytes.length || entitiesEnd > bytes.length || blocksStart > bytes.length) {
    throw new Error("the drawing's entity addresses are past the end of the file");
  }

  // the five table locators from 0x2C: a size, a number, flags and an address, ten bytes each (BLOCK, LAYER, STYLE, LTYPE, VIEW)
  const locator = (i: number): { size: number; number: number; address: number } => {
    const r = new Rd(bytes, 0x2c + i * 10);
    const size = r.u16();
    const number = r.u16();
    r.u16();
    return { size, number, address: r.u32() };
  };
  const blockTable = locator(0);
  const layerTable = locator(1);
  const ltypeTable = locator(3);

  // in R11 each table record has two more fields after its name, so the offsets below move by two
  const r11 = gen === 11 ? 2 : 0;

  // BLOCK records: the name, and the offset of the block's BLOCK entity from the blocks section (with 0x40000000)
  // a BLOCK's offset in the blocks section is marked with 0x40000000 from R2.5 on (LibreDWG's rule: dat->version > R_2_22);
  // AC2.10 (R2.10) keeps the plain offset, as its BLOCK records of the public sample show (0 and 0x48)
  const blockPrefix = code === "AC2.10" ? 0 : 0x40000000;
  const blockNames: string[] = [];
  const blockOffsets: number[] = [];
  for (let i = 0; i < blockTable.number; i++) {
    const base = blockTable.address + i * blockTable.size;
    blockNames.push(new Rd(bytes, base + 1).name(32));
    blockOffsets.push(new Rd(bytes, base + 33 + r11).u32());
  }

  // LTYPE records: the name and the dash list, read by the count and pattern of the record
  const ltypeNames: string[] = [];
  const lineTypes = new Map<string, DxfLineType>();
  for (let i = 0; i < ltypeTable.number; i++) {
    const base = ltypeTable.address + i * ltypeTable.size;
    const name = new Rd(bytes, base + 1).name(32);
    const after = base + 33 + r11 + 48; // after the description: alignment, dash count, pattern length, dashes
    const count = bytes[after + 1];
    const dashes: number[] = [];
    for (let k = 0; k < count && k < 12; k++) {
      const d = new Rd(bytes, after + 10 + 8 * k).f64();
      if (Number.isFinite(d)) dashes.push(d);
    }
    ltypeNames.push(name);
    lineTypes.set(name.toUpperCase(), { name, dashes });
  }

  // LAYER records: the name, the colour (negative when off) and the line type index
  const layerNames: string[] = [];
  const layers = new Map<string, DxfLayer>();
  for (let i = 0; i < layerTable.number; i++) {
    const base = layerTable.address + i * layerTable.size;
    const flag = bytes[base];
    const name = new Rd(bytes, base + 1).name(32);
    const colorAt = new Rd(bytes, base + 33 + r11);
    const color = colorAt.s16();
    const ltype = colorAt.u16();
    const index = Math.abs(color) || 7;
    const lineType = ltypeNames[ltype] ?? "";
    layerNames.push(name);
    layers.set(name.toUpperCase(), {
      color: aciColor(index),
      index,
      lineType: lineType.toUpperCase() === "CONTINUOUS" ? "" : lineType,
      weight: -3,
      shown: color >= 0 && (flag & 1) === 0,
    });
  }
  // STYLE records: the name, then the fixed height (33), the width factor (41), the oblique angle (49), flags (57),
  // the last height (58) and the primary font file (66), counted from the record's start. R11 has two more bytes
  // after the name, so every field after it is two bytes further on (the same as the LAYER fields above).
  const styleTable = locator(2);
  const styleNames: string[] = [];
  const styles = new Map<string, DxfTextStyle>();
  for (let i = 0; i < styleTable.number; i++) {
    const base = styleTable.address + i * styleTable.size;
    const name = new Rd(bytes, base + 1).name(32);
    const field = (off: number): Rd => new Rd(bytes, base + off + r11);
    const width = field(41).f64();
    const font = field(66).name(styleTable.size - 66 - r11);
    styleNames.push(name);
    styles.set(name.toUpperCase(), { font, widthFactor: width > 0 ? width : 1, oblique: field(49).f64(), height: Math.max(0, field(33).f64()) });
  }
  const tables: DxfTables = { layers, lineTypes, styles, ltscale: 1 };

  const ctx: Ctx = { bytes, gen, layerNames, styleNames, ltypeNames, skipped: {}, unreadable: {} };
  const model: Entry[] = [];
  const paper: Entry[] = [];
  readEntities(ctx, entitiesStart, entitiesEnd, model, paper);

  // the blocks section: each BLOCK entity starts the block whose record has its offset
  const blockEntries = new Map<number, Entry[]>();
  const bases = new Map<number, Pt>();
  readBlocks(ctx, blocksStart, blocksEnd, (at) => {
    const key = (((at - blocksStart) | blockPrefix) >>> 0) as number;
    return blockOffsets.findIndex((o) => o >>> 0 === key);
  }, blockEntries, bases);

  const blocks = new Map<string, Block>();
  blockNames.forEach((name, i) => {
    blocks.set(oldBlockKey(i), { name, base: bases.get(i) ?? { x: 0, y: 0 }, baseZ: 0, entries: blockEntries.get(i) ?? [] });
  });
  return { blockNames, model, paper, blocks, tables, skipped: ctx.skipped, unreadable: ctx.unreadable };
}

/** Reads the objects of the entities section into model space or paper space, by their paper bit. */
function readEntities(ctx: Ctx, start: number, end: number, model: Entry[], paper: Entry[]): void {
  const next = entityRun(ctx);
  forEachObject(ctx, start, end, (at, type) => next(at, type, ctx.bytes[at + 1] & 0x40 ? paper : model));
}

/**
 * A reader of a run of entity records (the entities section, or one block's), each into the list it is given: a
 * polyline's VERTEX records and its SEQEND as a DXF file gives them (a mesh's vertices counted), and an INSERT with
 * its attributes flag (0x80) followed by its ATTRIB records and their SEQEND, put after the insert in its list.
 */
function entityRun(ctx: Ctx): (at: number, type: number, list: Entry[]) => void {
  let polyOpen = false;
  let polyMesh = false;
  // an INSERT whose attributes follow it: the list its entry went in, and the ATTRIB entries read so far
  let insert: { list: Entry[]; attribs: Entry[] } | null = null;
  return (at, type, list) => {
    if (type === T_SEQEND) {
      // an insert's attribute list ends here: its attributes and its end, as a DXF file gives them
      if (insert) {
        insert.list.push(...insert.attribs, { type: "SEQEND", pairs: [] });
        insert = null;
        return;
      }
      // a polyline's end
      if (polyOpen && !polyMesh) list.push({ type: "SEQEND", pairs: [] });
      polyOpen = false;
      return;
    }
    if (type === T_ATTRIB && insert) {
      const out = decode(ctx, at, type);
      if (out === null) return count(ctx, type);
      insert.attribs.push(...out.entries);
      return;
    }
    if (type === T_VERTEX && (!polyOpen || polyMesh)) return count(ctx, type);
    const out = decode(ctx, at, type);
    if (out === null) return count(ctx, type);
    if (type === T_POLYLINE || type === T_JUMP) {
      polyOpen = true;
      polyMesh = out.mesh === true;
    }
    for (const e of out.entries) list.push(e);
    // the flag 0x80 says the attributes follow, each an ATTRIB record until the SEQEND
    if (type === T_INSERT && (ctx.bytes[at + 1] & 0x80) !== 0) insert = { list, attribs: [] };
  };
}

/** Reads the blocks section: each BLOCK entity picks its block by offset, and its entities go into it until ENDBLK. */
function readBlocks(
  ctx: Ctx,
  start: number,
  end: number,
  indexOf: (at: number) => number,
  lists: Map<number, Entry[]>,
  bases: Map<number, Pt>,
): void {
  let target: Entry[] | null = null;
  let next = entityRun(ctx);
  forEachObject(ctx, start, end, (at, type) => {
    if (type === T_BLOCK) {
      const index = indexOf(at);
      target = null;
      if (index < 0) return;
      const list: Entry[] = [];
      lists.set(index, list);
      target = list;
      next = entityRun(ctx);
      try {
        bases.set(index, readBase(ctx, at));
      } catch {
        bases.set(index, { x: 0, y: 0 });
      }
      return;
    }
    if (type === T_ENDBLK) {
      target = null;
      return;
    }
    if (target) next(at, type, target);
  });
}

/** The base point of a BLOCK entity: its two doubles after the common data. */
function readBase(ctx: Ctx, at: number): Pt {
  return commonOf(ctx, at).r.pt2();
}

/**
 * Steps through the records from `start` to `end`, calling `visit` with each one's position and type,
 * except deleted objects (a type above 127, moved into a block) and the padding at a run's end.
 */
function forEachObject(ctx: Ctx, start: number, end: number, visit: (at: number, type: number) => void): void {
  const limit = Math.min(end, ctx.bytes.length);
  let at = start;
  while (at < limit) {
    if (at + 4 > ctx.bytes.length) break;
    const type = ctx.bytes[at];
    const size = new Rd(ctx.bytes, at + 2).u16();
    if (type === 0 && size === 0) break;
    if (size < 4 || at + size > ctx.bytes.length) break;
    if (type <= 127) {
      try {
        visit(at, type);
      } catch {
        const name = TYPE_NAMES[type] ?? `TYPE${type}`;
        ctx.unreadable[name] = (ctx.unreadable[name] ?? 0) + 1;
      }
    }
    at += size;
  }
}

function count(ctx: Ctx, type: number): void {
  const name = TYPE_NAMES[type] ?? `TYPE${type}`;
  ctx.skipped[name] = (ctx.skipped[name] ?? 0) + 1;
}

/** The common data of the object at `at`, as a reader positioned after it. */
function commonOf(ctx: Ctx, at: number, type = ctx.bytes[at]): { r: Rd; c: Common; extra: number } {
  const r = new Rd(ctx.bytes, at + 1);
  const flag = r.u8();
  r.u16(); // the size, already used to step
  const layer = r.u16();
  const opts = r.u16();
  let extra = 0;
  if (flag & 0x40) extra = r.u8(); // the paper space byte: extended data, a viewport
  // extended entity data before R13: one block, a 16-bit size and that many bytes, which are not kept
  if (extra & 2) r.skip(r.u16());
  const color = flag & 1 ? r.s8() : null;
  const ltype = flag & 2 ? (ctx.gen === 11 ? r.u16() : r.u8()) : null;
  let elev = 0;
  if (ctx.gen === 9 ? flag & 4 : flag & 4 && !NO_ELEVATION.has(type)) elev = r.f64();
  if (flag & 8) r.f64(); // thickness, not kept
  if (flag & 0x20) {
    const h = r.u8(); // a handle: its length is in the low nibble of this byte
    r.skip(h & 0x0f);
  }
  if (extra & 4) r.skip(2); // the viewport handle
  return { r, c: { flag, layer, opts, elev, color, ltype }, extra };
}

/** Decodes an object of a drawn type into its entries (a polyline's vertices come separately). Returns null when it is not drawn. */
function decode(ctx: Ctx, at: number, type: number): { entries: Entry[]; mesh?: boolean } | null {
  const { r, c } = commonOf(ctx, at, type);
  const layer = ctx.layerNames[c.layer] ?? "0";
  const pairsOf = (...rest: Pair[]): Pair[] => {
    const out: Pair[] = [{ code: 8, value: layer }];
    if (c.color !== null && c.color !== 0) out.push({ code: 62, value: String(c.color) });
    if (c.ltype !== null) out.push({ code: 6, value: ctx.ltypeNames[c.ltype] ?? "" });
    return [...out, ...rest];
  };
  const one = (name: string, pairs: Pair[]): { entries: Entry[] } => ({ entries: [{ type: name, pairs: pairsOf(...pairs) }] });
  const xyz = (p: Pt, z: number, code: number): Pair[] => [
    { code, value: String(p.x) },
    { code: code + 10, value: String(p.y) },
    { code: code + 20, value: String(z) },
  ];
  const num = (code: number, v: number): Pair => ({ code, value: String(v) });
  const deg = 180 / Math.PI;
  // the optional fields an ATTRIB or ATTDEF carries after its flags, each when its bit of the options is set (one bit
  // higher than TEXT's): the turn, width, slant, style, generation, horizontal alignment, alignment point, extrusion
  // and vertical alignment (DXF 74, as an attribute's is)
  const attributeTail = (pairs: Pair[]): void => {
    if (c.opts & 2) pairs.push(num(50, r.f64() * deg));
    if (c.opts & 4) pairs.push(num(41, r.f64()));
    if (c.opts & 8) pairs.push(num(51, r.f64() * deg));
    if (c.opts & 16) {
      const index = r.u8();
      if (index < ctx.styleNames.length) pairs.push({ code: 7, value: ctx.styleNames[index] });
    }
    if (c.opts & 32) r.u8(); // the generation flags
    if (c.opts & 64) pairs.push(num(72, r.u8()));
    const align = c.opts & 128 ? r.pt2() : null;
    if (c.opts & 256) r.skip(24); // the extrusion, not kept
    if (c.opts & 512) pairs.push(num(74, r.u8()));
    if (align) pairs.push({ code: 11, value: String(align.x) }, { code: 21, value: String(align.y) }, num(31, c.elev));
  };

  switch (type) {
    case T_LINE: {
      // R9 is 2D, R10 and later are 2D with flag 4 and 3D without it
      if (ctx.gen === 9 || c.flag & 4) {
        const a = r.pt2();
        const b = r.pt2();
        return one("LINE", [...xyz(a, 0, 10), ...xyz(b, 0, 11)]);
      }
      const a = { x: r.f64(), y: r.f64() };
      const az = r.f64();
      const b = { x: r.f64(), y: r.f64() };
      const bz = r.f64();
      return one("LINE", [...xyz(a, az, 10), ...xyz(b, bz, 11)]);
    }
    case T_POINT: {
      const p = r.pt2();
      const z = ctx.gen >= 10 && !(c.flag & 4) ? r.f64() : 0;
      return one("POINT", xyz(p, z, 10));
    }
    case T_CIRCLE: {
      const p = r.pt2();
      return one("CIRCLE", [...xyz(p, c.elev, 10), num(40, r.f64())]);
    }
    case T_ARC: {
      const p = r.pt2();
      const radius = r.f64();
      const start = r.f64();
      const end = r.f64();
      return one("ARC", [...xyz(p, c.elev, 10), num(40, radius), num(50, start * deg), num(51, end * deg)]);
    }
    case T_TRACE:
    case T_SOLID: {
      const corners = [r.pt2(), r.pt2(), r.pt2(), r.pt2()];
      const pairs: Pair[] = corners.flatMap((p, k) => [num(10 + k, p.x), num(20 + k, p.y), num(30 + k, c.elev)]);
      if (c.elev !== 0) pairs.push(num(38, c.elev));
      return one(type === T_TRACE ? "TRACE" : "SOLID", pairs);
    }
    case T_3DFACE: {
      // R9 says per corner whether it has a z (options 1, 2, 4 and 8); R10 and later store 2D corners with flag 4 and 3D corners without it
      const corners: Pair[] = [];
      for (let k = 0; k < 4; k++) {
        const hasZ = ctx.gen === 9 ? (c.opts & (1 << k)) !== 0 : !(c.flag & 4);
        if (hasZ) {
          const p = { x: r.f64(), y: r.f64() };
          corners.push(...xyz(p, r.f64(), 10 + k));
        } else {
          corners.push(...xyz(r.pt2(), 0, 10 + k));
        }
      }
      return one("3DFACE", corners);
    }
    case T_3DLINE: {
      const z = (bit: number): boolean => (ctx.gen === 9 ? (c.opts & bit) !== 0 : !(c.flag & 4));
      const a = z(1) ? { x: r.f64(), y: r.f64() } : r.pt2();
      const az = z(1) ? r.f64() : 0;
      const b = z(2) ? { x: r.f64(), y: r.f64() } : r.pt2();
      const bz = z(2) ? r.f64() : 0;
      return one("3DLINE", [...xyz(a, az, 10), ...xyz(b, bz, 11)]);
    }
    case T_TEXT: {
      const ins = r.pt2();
      const height = r.f64();
      const text = r.tv();
      const pairs: Pair[] = [...xyz(ins, c.elev, 10), num(40, height), { code: 1, value: text }];
      // the turn and the slant are in radians, as an arc's angles are
      if (c.opts & 1) pairs.push(num(50, r.f64() * deg));
      if (c.opts & 2) pairs.push(num(41, r.f64()));
      if (c.opts & 4) pairs.push(num(51, r.f64() * deg));
      // the style, by its index in the STYLE table: its name is what the text's font is looked up by
      if (c.opts & 8) {
        const index = r.u8();
        if (index < ctx.styleNames.length) pairs.push({ code: 7, value: ctx.styleNames[index] });
      }
      if (c.opts & 16) r.u8(); // the generation flags
      if (c.opts & 32) pairs.push(num(72, r.u8()));
      const align = c.opts & 64 ? r.pt2() : null;
      if (c.opts & 128) r.skip(24); // the extrusion, not kept
      if (c.opts & 256) pairs.push(num(73, r.u8()));
      if (align) pairs.push({ code: 11, value: String(align.x) }, { code: 21, value: String(align.y) }, num(31, c.elev));
      return one("TEXT", pairs);
    }
    case T_INSERT: {
      const block = r.u16();
      const ins = r.pt2();
      // the scale in x, the scale in y, the rotation and the scale in z, each present by its option bit (1, 2, 4, 8)
      const sx = c.opts & 1 ? r.f64() : 1;
      const sy = c.opts & 2 ? r.f64() : 1;
      const rotation = c.opts & 4 ? r.f64() : 0;
      const sz = c.opts & 8 ? r.f64() : 1;
      const scale = { x: sx, y: sy, z: sz };
      const pairs: Pair[] = [{ code: 2, value: oldBlockKey(block) }, ...xyz(ins, c.elev, 10), num(41, scale.x), num(42, scale.y), num(43, scale.z), num(50, rotation * deg)];
      if (c.opts & 16) pairs.push(num(70, r.u16()));
      if (c.opts & 32) pairs.push(num(71, r.u16()));
      if (c.opts & 64) pairs.push(num(44, r.f64()));
      if (c.opts & 128) pairs.push(num(45, r.f64()));
      if (c.flag & 0x80) pairs.push(num(66, 1)); // the attributes follow, each an ATTRIB record before the SEQEND
      return one("INSERT", pairs);
    }
    case T_ATTRIB: {
      // as TEXT with the tag and the flags after the value, and its optional fields one bit higher (libredwg's R11
      // ATTRIB): the position (2RD, z from the elevation), the height, the value (TV), the tag (TV, group 2),
      // the flags (RC: 70), then the turn, width, slant, style, generation, alignment,
      // alignment point, extrusion and vertical alignment, each when its bit of the options is set
      const ins = r.pt2();
      const height = r.f64();
      const value = r.tv();
      const tag = r.tv();
      const pairs: Pair[] = [...xyz(ins, c.elev, 10), num(40, height), { code: 1, value }, { code: 2, value: tag }, num(70, r.u8())];
      attributeTail(pairs);
      return one("ATTRIB", pairs);
    }
    case T_ATTDEF: {
      // an attribute definition: as ATTRIB with the prompt between the default value and the tag (libredwg's R11
      // ATTDEF): the position, the height, the default value (1), the prompt (3), the tag (2), the flags (70: 1
      // invisible), then the same optional fields. As the DXF reader does, one in model or paper space draws as its
      // tag and one in a block is the block's template, not drawn
      const ins = r.pt2();
      const height = r.f64();
      const value = r.tv();
      const prompt = r.tv();
      const tag = r.tv();
      const pairs: Pair[] = [...xyz(ins, c.elev, 10), num(40, height), { code: 1, value }, { code: 3, value: prompt }, { code: 2, value: tag }, num(70, r.u8())];
      attributeTail(pairs);
      return one("ATTDEF", pairs);
    }
    case T_POLYLINE: {
      const flags = c.opts & 1 ? r.u8() : 0;
      const mesh = (c.opts & 0x30) !== 0; // the M and N vertex counts make a polygon mesh, not drawn
      const elevation = c.elev !== 0 ? [num(30, c.elev)] : [];
      return { entries: [{ type: "POLYLINE", pairs: pairsOf({ code: 66, value: "1" }, { code: 70, value: String(flags) }, ...elevation) }], mesh };
    }
    case T_VERTEX: {
      const p = r.pt2();
      const pairs: Pair[] = xyz(p, c.elev, 10);
      if (c.opts & 1) pairs.push(num(40, r.f64()));
      if (c.opts & 2) pairs.push(num(41, r.f64()));
      if (c.opts & 4) pairs.push(num(42, r.f64()));
      if (c.opts & 8) r.u8(); // the vertex's status flag, not kept
      if (c.opts & 16) r.skip(8); // the tangent direction, not kept
      return one("VERTEX", pairs);
    }
    case T_JUMP: {
      // a JUMP record has no data of its own: it is the header of the next polyline, whose vertices follow it;
      // the option bit 0x8000 marks that polyline as closed (the DXF twin shows 70 = 1 on the second one)
      const flags = c.opts & 0x8000 ? 1 : 0;
      return { entries: [{ type: "POLYLINE", pairs: pairsOf({ code: 66, value: "1" }, { code: 70, value: String(flags) }) }], mesh: false };
    }
    case T_DIMENSION: {
      // A pre-R13 dimension, laid out as LibreDWG's dwg.spec gives it (the PRE (R_13b1) branches of the common
      // dimension data and of each kind). The block index is the u16 at byte 8 of the record. The defining point (10)
      // is two doubles in R9 and three from R10 (its z follows); the text midpoint (11) is two doubles. Then, by option
      // bits: the clone insertion point (option 1, two doubles, not kept), the kind byte (option 2, group 70: the
      // dimension type in its low bits, 128 for a text placed by hand), and the user text (option 4, a TV, not kept).
      // Then the points of the kind: 13 and 14 (options 8 and 16) for the rotated, horizontal and vertical (0) and the
      // aligned (1) kinds; 13, 14, 15 and 16 (options 8, 16, 32 and 64) for the two-line angular kind (2); 15 (option
      // 32) for diameter (3) and radius (4); 13, 14 and 15 for the three-point angular kind (5). The later values (the
      // rotation, the oblique angle, the leader length, the text rotation, the extrusion and the style handle) come
      // after these points and are not kept, so they are not read. Ordinate (6) and the rest are counted as skipped.
      const threeD = ctx.gen > 9;
      const block = new Rd(ctx.bytes, at + 8).u16();
      const d = new Rd(ctx.bytes, at + 10);
      const point = (z3: boolean): { p: Pt; z: number } => {
        const p = d.pt2();
        return { p, z: z3 ? d.f64() : 0 };
      };
      const def = point(threeD);
      const mid = point(false);
      if (c.opts & 1) d.skip(16);
      const flag = c.opts & 2 ? d.u8() : 0;
      if (c.opts & 4) d.tv(); // the user text, not kept
      const kind = flag & 0x0f;
      const pairs: Pair[] = [{ code: 2, value: oldBlockKey(block) }, ...xyz(def.p, def.z, 10), ...xyz(mid.p, mid.z, 11)];
      const at13 = (code: number, z3 = threeD): void => {
        const q = point(z3);
        pairs.push(...xyz(q.p, q.z, code));
      };
      if (kind === 0 || kind === 1) {
        if (c.opts & 8) at13(13);
        if (c.opts & 16) at13(14);
      } else if (kind === 2) {
        if (c.opts & 8) at13(13);
        if (c.opts & 16) at13(14);
        if (c.opts & 32) at13(15);
        if (c.opts & 64) at13(16, false); // the second angular line's arc point is two doubles in every release
      } else if (kind === 3 || kind === 4) {
        if (c.opts & 32) at13(15);
      } else if (kind === 5) {
        if (c.opts & 8) at13(13);
        if (c.opts & 16) at13(14);
        if (c.opts & 32) at13(15);
      } else {
        return null;
      }
      pairs.push(num(70, flag));
      return one("DIMENSION", pairs);
    }
    case T_SHAPE: {
      // A shape of a SHX shape file: the insertion point (two doubles, its z from the elevation), the size (a double),
      // the shape number (one byte, its index in the file, kept as no DXF group), then by option bits the rotation
      // (1, radians), the style index (2, one byte: its STYLE record names the shape file, not the shape, so no name
      // is kept), the width factor (4) and the oblique angle (8, radians). As the R13 reader does, the DXF groups are
      // 10, 40, 50 (degrees), 41 and 51 (degrees). The SHX file is not read, so the shape is counted as skipped.
      const ins = r.pt2();
      const size = r.f64();
      r.u8(); // the shape number in its file
      const rotation = c.opts & 1 ? r.f64() : 0;
      if (c.opts & 2) r.u8(); // the style index, not kept
      const pairs: Pair[] = [...xyz(ins, c.elev, 10), num(40, size), num(50, rotation * deg)];
      if (c.opts & 4) pairs.push(num(41, r.f64()));
      if (c.opts & 8) pairs.push(num(51, r.f64() * deg));
      return one("SHAPE", pairs);
    }
    case T_BLOCK: {
      return { entries: [] };
    }
    default:
      return null;
  }
}

/** Where the AC1.40 records start: the first type word, after the header variables (EXTENTS, LIMITS and the rest are not read). */
const R14_START = 0x202;

/**
 * Reads an AutoCAD 1.4 drawing (AC1.40). There is no header table and no size on a record: from 0x202 each object is
 * its type (RS), its layer (RS) and a body whose length its type fixes. A BLOCK record carries its name (TV) and base
 * point, and the entities after it, up to its ENDBLK, belong to that block; the INSERT names its block by TV.
 * LibreDWG's r1.4/entities.dwg and its text dump (dwgOld.check.ts) fix every layout here: POINT 16 bytes, LINE 32,
 * CIRCLE 24, ARC 40 (angles in radians), TRACE and SOLID 64 (four 2D corners), TEXT a point (16), a height (8), a
 * rotation (8, read as radians like the other angles) and a TV, INSERT a TV, a point (16), x and y scales (8 each)
 * and a rotation in radians (8), SHAPE a point (16), a size (8), a rotation (8) and an RS shape index (2), LOAD a TV,
 * REPEAT no body, ENDREP two RS and two doubles (20). A word of FFFF is followed by a layer and a 32-byte LINE body
 * that the dump does not list in model space: it is counted, not drawn. The walk stops at a zero word (the padding
 * after the last object) or at a type not listed here, which is counted as unreadable.
 * Layer names, colours and line types are not in the records, so every object is on layer "0".
 */
function readR14(bytes: Uint8Array): OldParts {
  const model: Entry[] = [];
  const blockNames: string[] = [];
  const blockEntries: Entry[][] = [];
  const bases: Pt[] = [];
  const skipped: Record<string, number> = {};
  const unreadable: Record<string, number> = {};
  const drop = (name: string): void => {
    skipped[name] = (skipped[name] ?? 0) + 1;
  };
  const LAYER: Pair = { code: 8, value: "0" };
  const pt = (p: Pt, code: number): Pair[] => [
    { code, value: String(p.x) },
    { code: code + 10, value: String(p.y) },
  ];
  const num = (code: number, v: number): Pair => ({ code, value: String(v) });
  const deg = 180 / Math.PI;
  // the entities go into model space, or into the block whose BLOCK record came last and that ENDBLK has not closed
  let target: Entry[] = model;

  let at = R14_START;
  while (at + 4 <= bytes.length) {
    const r = new Rd(bytes, at);
    const type = r.u16();
    if (type === 0) break; // padding after the last object
    try {
      if (type === 0xffff) {
        r.u16();
        r.skip(32);
        drop("FFFF RECORD");
        at = r.p;
        continue;
      }
      r.u16(); // the layer: every object is drawn on layer "0", as the layer names are not in the records
      switch (type) {
        case 1: {
          const a = r.pt2();
          const b = r.pt2();
          target.push({ type: "LINE", pairs: [LAYER, ...pt(a, 10), ...pt(b, 11)] });
          break;
        }
        case 2: {
          target.push({ type: "POINT", pairs: [LAYER, ...pt(r.pt2(), 10)] });
          break;
        }
        case 3: {
          const p = r.pt2();
          target.push({ type: "CIRCLE", pairs: [LAYER, ...pt(p, 10), num(40, r.f64())] });
          break;
        }
        case 4: {
          // SHAPE: a point, a size, a rotation in radians and the index of a shape file, which Rodeo does not read
          r.pt2();
          r.f64();
          r.f64();
          r.u16();
          drop("SHAPE");
          break;
        }
        case 5:
          drop("REPEAT");
          break;
        case 6: {
          // ENDREP: two counts, then two doubles (the dump gives 3, 2, 1 and 1)
          r.u16();
          r.u16();
          r.f64();
          r.f64();
          drop("ENDREP");
          break;
        }
        case 7: {
          const ins = r.pt2();
          const height = r.f64();
          const rotation = r.f64();
          const text = r.tv();
          target.push({ type: "TEXT", pairs: [LAYER, ...pt(ins, 10), num(40, height), num(50, rotation * deg), { code: 1, value: text }] });
          break;
        }
        case 8: {
          const p = r.pt2();
          const radius = r.f64();
          const start = r.f64();
          const end = r.f64();
          target.push({ type: "ARC", pairs: [LAYER, ...pt(p, 10), num(40, radius), num(50, start * deg), num(51, end * deg)] });
          break;
        }
        case 9:
        case 11: {
          const corners = [r.pt2(), r.pt2(), r.pt2(), r.pt2()];
          target.push({ type: type === 9 ? "TRACE" : "SOLID", pairs: [LAYER, ...corners.flatMap((p, k) => pt(p, 10 + k))] });
          break;
        }
        case 10:
          r.tv();
          drop("LOAD");
          break;
        case 12: {
          // BLOCK: the block's name and base point; its entities follow until ENDBLK
          const name = r.tv();
          const base = r.pt2();
          blockNames.push(name);
          bases.push(base);
          blockEntries.push([]);
          target = blockEntries[blockEntries.length - 1];
          break;
        }
        case 13:
          target = model;
          break;
        case 14: {
          const name = r.tv();
          const ins = r.pt2();
          const sx = r.f64();
          const sy = r.f64();
          const rotation = r.f64();
          const index = blockNames.indexOf(name);
          if (index < 0) {
            drop("INSERT");
            break;
          }
          target.push({ type: "INSERT", pairs: [LAYER, { code: 2, value: oldBlockKey(index) }, ...pt(ins, 10), num(41, sx), num(42, sy), num(43, 1), num(50, rotation * deg)] });
          break;
        }
        default:
          // a type this walk does not know: the rest cannot be located, so the walk stops here and the rest is counted
          unreadable[`TYPE${type}`] = (unreadable[`TYPE${type}`] ?? 0) + 1;
          return finishR14(model, blockNames, blockEntries, bases, skipped, unreadable);
      }
      at = r.p;
    } catch {
      unreadable[TYPE_NAMES[type] ?? `TYPE${type}`] = (unreadable[TYPE_NAMES[type] ?? `TYPE${type}`] ?? 0) + 1;
      break;
    }
  }
  return finishR14(model, blockNames, blockEntries, bases, skipped, unreadable);
}

/** The parts of an AC1.40 drawing: its one model space, its blocks by their BLOCK order, and no tables (none are read). */
function finishR14(model: Entry[], blockNames: string[], blockEntries: Entry[][], bases: Pt[], skipped: Record<string, number>, unreadable: Record<string, number>): OldParts {
  const blocks = new Map<string, Block>();
  blockNames.forEach((name, i) => {
    blocks.set(oldBlockKey(i), { name, base: bases[i] ?? { x: 0, y: 0 }, baseZ: 0, entries: blockEntries[i] ?? [] });
  });
  const tables: DxfTables = { layers: new Map(), lineTypes: new Map(), styles: new Map(), ltscale: 1 };
  return { blockNames, model, paper: [], blocks, tables, skipped, unreadable };
}

/**
 * Reads a pre-R13 drawing as a DwgDrawing: its model space, or its paper space when model space
 * draws nothing, as parseDwg does for the later releases.
 */
export function parseDwgOld(bytes: Uint8Array, code: string): DwgDrawing {
  const parts = readOldDwg(bytes, code);
  let drawing = drawingOf(parts.model, parts.blocks, 0, parts.tables);
  let space: "model" | "paper" = "model";
  const sheet = parts.paper.filter((e) => e.type !== "VIEWPORT" && e.type !== "VERTEX" && e.type !== "ATTRIB").length;
  if (drawing.entities.length === 0 && sheet > 0) {
    drawing = drawingOf(parts.paper, parts.blocks, 0, parts.tables);
    space = "paper";
  } else if (sheet > 0) {
    // the paper space is a sheet beside the model, as an R12 DXF's is (dxf read.ts paperSheetOf), not left out
    drawing = drawingOf(parts.model, parts.blocks, 0, parts.tables, [], new Map(), new Map(), { paper: paperSheetOf(parts.paper, new Map(), undefined) });
  }
  const skipped: Record<string, number> = { ...drawing.skipped };
  for (const [k, n] of Object.entries(parts.skipped)) skipped[k] = (skipped[k] ?? 0) + n;
  for (const [k, n] of Object.entries(parts.unreadable)) skipped[k] = (skipped[k] ?? 0) + n;
  return { ...drawing, skipped, release: OLD_RELEASES[code] ?? code, space, unreadable: parts.unreadable };
}
