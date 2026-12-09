// Rhino linetypes, read from the file's linetype table by hand. rhino3dm (8.35) gives each linetype's name, index and
// segments, but not its "always model distances" flag, its width or its width units, so the record is decoded here from
// the layout openNURBS writes (opennurbs_linetype.cpp: ON_Linetype::Write and Read; opennurbs_archive.cpp:
// ReadArray and ReadLinetypeSegment for the segments; opennurbs_model_component.cpp: the model attributes chunk that
// holds the name, index and id from archive 60 on). Two layouts: archive 4 and older (chunk version 1: index, name,
// segments, id) and chunk version 2 (from archive 60, and written by Rhino 8 and 9: the model attributes, the segments,
// then a list of optional items, each a code byte and its value, ended by a zero byte).
// A segment is a line (a dash, length positive) or a space (a gap); a dot is a line of length 0. Its length is in the
// file's model units when `alwaysModelDistances` is set, and in printed (paper) units when it is not: the page's units,
// which openNURBS keeps as the document's page units (ON_3dmSettings m_PageUnitsAndTolerances).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** One dash or gap of a linetype: its length in the file's units, and whether it is a line (a dash) or a space. */
export interface RhinoLinetypeSegment {
  readonly length: number;
  readonly line: boolean;
}

/** A linetype as the file keeps it. */
export interface RhinoLinetype {
  /** its index in the linetype table (what an object or layer names it by; -1 is none) */
  readonly index: number;
  readonly name: string;
  /** its id, as the file gives it (a lower-case UUID) */
  readonly id: string;
  /** the dashes and gaps in order, from the start of the pattern; empty for a continuous line */
  readonly segments: readonly RhinoLinetypeSegment[];
  /** true when the lengths are model distances (the file's units, scaled with the model); false when they are printed (paper) distances */
  readonly alwaysModelDistances: boolean;
  /** the width, in `widthUnits`; 1 when the file gives none (openNURBS' default) */
  readonly width: number;
  /** openNURBS' ON::LengthUnitSystem of the width (0 is None: pixels) */
  readonly widthUnits: number;
}

const SHORT = 0x80000000;
const CRC = 0x8000;
const END_OF_TABLE = 0xffffffff;
/** TCODE_LINETYPE_TABLE, the linetype table; each of its records is a table record that holds a class record */
const LINETYPE_TABLE = 0x10000023;
/** the openNURBS class wrapper of a record, and its data */
const OPENNURBS_CLASS = 0x00027ffa;
const CLASS_DATA = 0x0002fffc;
/** the anonymous chunk the linetype is written in, and the model attributes chunk inside it (TCODE_MODEL_ATTRIBUTES_CHUNK) */
const ANONYMOUS_CHUNK = 0x40008000;
const MODEL_ATTRIBUTES = 0x40008002;
/** a segment's type as openNURBS writes it: 0 a line, 1 a space, and this for an unset one */
const SEGMENT_SPACE = 1;
const SEGMENT_UNSET = 0xffffffff;
/** the optional items after the segments in a chunk version 2 linetype (ON_LinetypeTypeCodes) */
const ITEM_CAP = 1;
const ITEM_JOIN = 2;
const ITEM_WIDTH = 3;
const ITEM_WIDTH_UNITS = 4;
const ITEM_TAPER = 5;
const ITEM_ALWAYS_MODEL = 6;
const ITEM_SHAPES = 7;
const ITEM_SHAPE_OFFSET = 8;
/** a name is at most this many characters, and a segment list at most this many segments */
const MAX_NAME = 4096;
const MAX_SEGMENTS = 10000;

const same = (code: number, want: number): boolean => (code | CRC) === (want | CRC);

interface Chunk {
  readonly code: number;
  readonly start: number;
  readonly body: number;
  readonly end: number;
}

/**
 * Every linetype of a .3dm file in the table's order. Empty when the file has no linetype table or its bytes don't read as
 * a .3dm file. A record that doesn't read is left out (the rest still come in), so a damaged table never throws.
 */
export function readLinetypes(bytes: Uint8Array): RhinoLinetype[] {
  const out = wasm.call(2, [bytes]);
  return out === NO_WASM ? readLinetypesTs(bytes) : (out as RhinoLinetype[]);
}

/** The TypeScript reader behind readLinetypes (linetype.rs gives the same to the bit once the module is handed over). */
export function readLinetypesTs(bytes: Uint8Array): RhinoLinetype[] {
  try {
    return read(bytes);
  } catch {
    return [];
  }
}

function read(b: Uint8Array): RhinoLinetype[] {
  if (b.length < 40 || String.fromCharCode(...b.subarray(0, 24)) !== "3D Geometry File Format ") return [];
  const version = parseInt(String.fromCharCode(...b.subarray(24, 32)).trim(), 10);
  if (!Number.isFinite(version)) return [];
  const r = new Reader(b, version >= 50);
  const out: RhinoLinetype[] = [];
  for (const table of r.kids(32, b.length)) {
    if (!same(table.code, LINETYPE_TABLE)) continue;
    for (const entry of r.kids(table.start, table.body)) {
      if (entry.code === END_OF_TABLE) break;
      try {
        const lt = record(r, entry);
        if (lt) out.push(lt);
      } catch {
        // a record that doesn't read is left out; the rest of the table still comes in
      }
    }
  }
  return out;
}

/** One table record: a class wrapper whose data is the linetype's chunk (see the file comment). Null when it has none. */
function record(r: Reader, entry: Chunk): RhinoLinetype | null {
  const cls = [...r.kids(entry.start, entry.body)].find((x) => same(x.code, OPENNURBS_CLASS));
  if (!cls) return null;
  const data = [...r.kids(cls.start, cls.body)].find((x) => same(x.code, CLASS_DATA));
  if (!data) return null;
  const chunk = r.chunk(data.start);
  if (!same(chunk.code, ANONYMOUS_CHUNK)) return null;
  const dv = r.dv;
  // the chunk's version: two ints, the major (1 or 2) and the minor
  const major = dv.getInt32(chunk.start, true);
  const minor = dv.getInt32(chunk.start + 4, true);
  let at = chunk.start + 8;
  let index = -1;
  let name = "";
  let id = "";
  if (major === 1) {
    // chunk version 1 (archives below 60): the index, the name, the segments, and from minor 1 the id
    index = dv.getInt32(at, true);
    at += 4;
    const v1name = wString(dv, at);
    name = v1name.s;
    const v1 = segments(dv, v1name.end);
    at = v1.at;
    if (minor >= 1) {
      id = r.uuid(at);
      at += 16;
    }
    return { index, name, id, segments: v1.segments, alwaysModelDistances: false, width: 1, widthUnits: 0 };
  }
  if (major !== 2) return null;
  // chunk version 2: the model attributes chunk (name, index and id, each with a status byte), then the segments
  const attrs = r.chunk(at);
  if (!same(attrs.code, MODEL_ATTRIBUTES)) return null;
  const named = componentAttributes(r.b, attrs.start + 8);
  index = named.index;
  name = named.name;
  id = named.id;
  const seg = segments(dv, attrs.end);
  at = seg.at;
  let width = 1;
  let widthUnits = 0;
  let always = false;
  if (minor >= 1) {
    // the optional items, each a code byte and its value, ended by a zero byte
    for (let item = dv.getUint8(at++); item !== 0; item = dv.getUint8(at++)) {
      if (item === ITEM_CAP || item === ITEM_JOIN || item === ITEM_WIDTH_UNITS) {
        const v = dv.getUint8(at);
        at += 1;
        if (item === ITEM_WIDTH_UNITS) widthUnits = v;
      } else if (item === ITEM_WIDTH) {
        width = dv.getFloat64(at, true);
        at += 8;
      } else if (item === ITEM_TAPER) {
        const n = dv.getInt32(at, true);
        if (n < 0 || n > MAX_SEGMENTS) throw new Error("a taper of the wrong size");
        at += 4 + 16 * n;
      } else if (item === ITEM_ALWAYS_MODEL) {
        always = dv.getUint8(at) === 1;
        at += 1;
      } else if (item === ITEM_SHAPES) {
        // the shapes chunk (a linetype's repeated symbols) is not read; it is passed over by its length
        at = r.chunk(at).end;
      } else if (item === ITEM_SHAPE_OFFSET) {
        at += 16;
      } else {
        break;
      }
    }
  }
  return { index, name, id, segments: seg.segments, alwaysModelDistances: always, width, widthUnits };
}

/**
 * The model attributes' fields from `at` (the body of a 1.0 chunk after its version): the serial numbers, the id, the
 * component type, the index and the name, each with a status byte (1 set, 2 cleared, 0 not written). Used by the linetype
 * records (archive 60 and on) and by hatch pattern records that carry the same chunk (archive 90).
 */
export function componentAttributes(b: Uint8Array, at: number): { index: number; name: string; id: string } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let index = -1;
  let name = "";
  let id = "";
  // serial numbers: three ints when set
  if (dv.getUint8(at++) === 1) at += 12;
  // id: a UUID when set
  if (dv.getUint8(at++) === 1) {
    id = uuidAt(b, at);
    at += 16;
  }
  // component type: an int when set
  if (dv.getUint8(at++) === 1) at += 4;
  // index: an int when set
  if (dv.getUint8(at++) === 1) {
    index = dv.getInt32(at, true);
    at += 4;
  }
  // name: an ON_wString when set
  if (dv.getUint8(at++) === 1) name = wString(dv, at).s;
  return { index, name, id };
}

/** a UUID at `at` as openNURBS writes it: the first three fields little-endian, then eight bytes as they are */
export function uuidAt(b: Uint8Array, at: number): string {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const hex = (n: number, width: number): string => n.toString(16).padStart(width, "0");
  const d4 = [...b.subarray(at + 8, at + 16)].map((x) => hex(x, 2)).join("");
  return `${hex(dv.getUint32(at, true), 8)}-${hex(dv.getUint16(at + 4, true), 4)}-${hex(dv.getUint16(at + 6, true), 4)}-${d4.slice(0, 4)}-${d4.slice(4)}`;
}

/** The segment list at `at` (an int count, then a double length and an int type each); `at` after it. */
function segments(dv: DataView, at: number): { segments: RhinoLinetypeSegment[]; at: number } {
  const n = dv.getInt32(at, true);
  at += 4;
  if (n < 0 || n > MAX_SEGMENTS) throw new Error("a linetype with too many segments");
  const out: RhinoLinetypeSegment[] = [];
  for (let i = 0; i < n; i++) {
    const length = dv.getFloat64(at, true);
    const type = dv.getUint32(at + 8, true);
    at += 12;
    if (type !== 0 && type !== SEGMENT_SPACE && type !== SEGMENT_UNSET) throw new Error("a segment of an unknown type");
    out.push({ length, line: type !== SEGMENT_SPACE });
  }
  return { segments: out, at };
}

/** An ON_wString at `at`: its length in UTF-16 units (the zero included), then the units. */
function wString(dv: DataView, at: number): { s: string; end: number } {
  const n = dv.getInt32(at, true);
  if (n < 0 || n > MAX_NAME) throw new Error("a string of the wrong length");
  let s = "";
  for (let i = 0; i < n - 1; i++) s += String.fromCharCode(dv.getUint16(at + 4 + 2 * i, true));
  return { s, end: at + 4 + 2 * n };
}

/** Chunk headers in the archive's own width (4-byte lengths before archive 50, 8-byte from 50), and the table walk. */
class Reader {
  readonly dv: DataView;
  constructor(
    readonly b: Uint8Array,
    readonly wide: boolean,
  ) {
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }

  chunk(at: number): Chunk {
    const lengthSize = this.wide ? 8 : 4;
    const code = this.dv.getUint32(at, true);
    const value = this.wide ? Number(this.dv.getBigInt64(at + 4, true)) : this.dv.getInt32(at + 4, true);
    const bare = code === END_OF_TABLE || (code & SHORT) !== 0;
    const start = at + 4 + lengthSize;
    const end = bare ? start : start + value;
    if (end > this.b.length || end < start) throw new Error("a chunk past the end of the file");
    return { code, start, end, body: bare ? start : end - ((code & CRC) !== 0 ? 4 : 0) };
  }

  *kids(start: number, end: number): Generator<Chunk> {
    let at = start;
    while (at + 4 + (this.wide ? 8 : 4) <= end) {
      const c = this.chunk(at);
      if (c.end > end || c.end <= at) return;
      yield c;
      if (c.code === END_OF_TABLE) return;
      at = c.end;
    }
  }

  uuid(at: number): string {
    return uuidAt(this.b, at);
  }
}
