// Vectorworks 2010 (saved as VW15) records: the 2013 record stream (legacy.ts's narrow layout, u32
// sizes, a 0x28-byte header, the terminator's u32 body) with a shorter attribute block. Measured on
// one private sample of 11,947 records, whose sizes walk exactly to the end of the file.
//
//   2010 record offset   2013 record offset   what is there
//   +0x28 .. +0x37       +0x28 .. +0x3f       the attribute block: 16 bytes here, 24 in 2013
//                                             (attributes2010 has its fields)
//   +0x38 ..             +0x40 ..             plan box (top, left, bottom, right) and everything
//                                             after it, 8 bytes earlier than in 2013
//   layer +0x94          +0x9c                design name length (u8), then the name (Mac Roman)
//   layer +0xd4          +0xdc                visibility (i16: 0 visible, -1 hidden, 2 grey)
//   layer +0xf4          +0xfc                scale denominator (f64)
//   layer +0x22e         +0x236               kind (1 design, 2 sheet)
//   class +0x0e          (header)             name index, as every record's
//   class +0x6a          +0x6e                visibility (i16), 4 bytes earlier than in 2013 (its
//                                             record is 108 bytes against 112); measured as -1 on
//                                             the four hidden classes of the sample, 0 elsewhere
//
// The layer and class records are 692 and 108 bytes (2013: 764 and 112). A 2010 layer's fields
// after its kind byte are not measured (only design layers were in the sample), so a sheet layer is
// dropped with what it holds and counted. Record formats (47) and the symbol library are dropped and
// counted. Colour indices go through the file's own colour table (the NDCD aux record, 608 entries in
// the sample, which resolves every index the drawables use); the classic palette (type 80) is not
// read, since it differs from that table on 156 of its 256 entries.
//
// Decoded and checked against the drawing's preview picture: lines, polygons, polylines, arcs,
// rectangles, rounded rectangles, one-line texts (textBody2010), groups, fonts (the font list, 74, is
// the 2013 layout) and the dashes of the dash table (30), with their pens, fills and weights and their
// classes', on the sample's design layers. Not read in 2010: symbol definitions and instances,
// line markers (125; their bytes do not match the 2018+ meaning, see FORMAT.md §1.1a), images, 3D
// objects and hatches. Dimensions (63) take the 2013 converter from their shifted body; the sample's
// two are in a far-off cluster of the file, so they are not checked against the preview.
// legacy.ts's layout and record walk are unchanged; this file only gives each body.
//
// The dash table (30) gives the line types: each entry becomes a line type record with a name index
// of its own (past the name table's, which it is added to), and a drawable's style -n is the entry
// named "Dash Style-n" (lineStyles2010).

import type { BodyConversion } from "./legacy.ts";
import { i16, setF64, setI16, setI32, setU16, setU32, u16, u32 } from "./bytes.ts";
import { docBody, nameEntries, nameTableBody } from "./legacyDoc.ts";
import { shapeBody } from "./legacyShapes.ts";

const HEAD = 0x28;
/** where a 2010 record's plan box starts: 8 bytes before 2013's (+0x40) */
const PLAN_2010 = 0x38;
const SHIFT = 8;
export const LAYER_2010 = 0x2b4;
const LAYER_2013 = 0x2fc;
export const CLASS_2010 = 0x6c;
const CLASS_2013 = 0x70;
/** Rodeo's defaults for a drawable's attribute block (2013 body offsets: style i32, weight u8, opacities) */

/** Types whose bodies are measured in 2010 and converted with the 2013 shape converters. */
const DRAWN: ReadonlySet<number> = new Set([2, 3, 4, 5, 6, 10, 11, 13, 21, 63]);
/** Types dropped with what they hold: not measured in 2010 (see the header). The dash table (30) is read into the line types. */
const DROPPED: ReadonlySet<number> = new Set([9, 14, 15, 16, 17, 24, 30, 33, 34, 38, 42, 47, 48, 80, 81, 84, 86, 111, 112, 113, 114, 122, 125]);
/** Types 2010 names with a line type, whose dashes come from the dash table (30). */
const LINE_TYPE = 96;
const DASH_TABLE = 30;
const NAME_TABLE = 55;
const DASH_ENTRY = 324;
const DASH_DATA = 90;
const DASH_NAME = 260;
/** a 2018+ line type body: 16 bytes, its dashes (90), 2 bytes, then zeros (FORMAT.md §1.3) */
const LINE_TYPE_BODY = 274;
const LINE_TYPE_DASHES = 16;
const MARK = 0x05792ca4;
/** the style of a line type a 2010 drawable names with -n: the line types' name indices start past the name table's */
export interface LineStyles2010 {
  /** a drawable's or class's 2010 style (-n) to the line type's name index (its 2018+ style is the negative of it) */
  readonly styles: ReadonlyMap<number, number>;
  /** each line type's 2018+ body, by its synthetic record */
  readonly bodies: ReadonlyMap<Uint8Array, Uint8Array>;
  /** the names the line types add to the name table */
  readonly names: readonly { index: number; name: string }[];
}

/** A 2010 record's body (from +0x28) with 8 zero bytes where 2013 has its attribute bytes before the plan box. */
function insertShift(rec: Uint8Array): Uint8Array {
  const out = new Uint8Array(rec.length - HEAD + SHIFT);
  out.set(rec.subarray(HEAD, PLAN_2010), 0);
  out.set(rec.subarray(PLAN_2010), PLAN_2010 - HEAD + SHIFT);
  return out;
}

/**
 * A 2010 drawable's 16-byte attribute block (record +0x28) as the 2013 block's first 0x18 bytes
 * (body offsets: style i32 at 0, weight u8 at 4, fill fore u16 at 6, fill back u16 at 8, pen fore
 * u16 at 0xa, pen back u16 at 0xc, fill and pen opacities at 0xe and 0xf, pattern i16 at 0x14).
 * 2010 stores the style as a signed byte (2 solid, 0 none, -n a line type n), the weight in mils,
 * the colours as u16 indices into the colour table (256 white, 257 black), opacities as bytes and
 * the fill pattern as a byte at +0x3c (its place in 2013's block, which 2010 lacks, is body 0x14).
 * Byte 0x29 is 0 on most lines, which the sample draws as its thinnest line, so 0 becomes 1 mil.
 */
export function attributes2010(rec: Uint8Array, styles?: ReadonlyMap<number, number>): Uint8Array {
  const out = new Uint8Array(0x18);
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  setI32(out, 0, styleOf(dv.getInt8(0x28), styles));
  out[4] = Math.max(1, rec[0x29]);
  setU16(out, 6, dv.getUint16(0x2a, true));
  setU16(out, 8, dv.getUint16(0x2c, true));
  setU16(out, 0x0a, dv.getUint16(0x2e, true));
  setU16(out, 0x0c, dv.getUint16(0x30, true));
  out[0x0e] = rec[0x32];
  out[0x0f] = rec[0x33];
  setI16(out, 0x14, rec[0x34]);
  return out;
}

/**
 * The 2013-form body (from +0x28) of a 2010 drawable: its attribute block (attributes2010), then the
 * 8 zero bytes and the rest of the record.
 */
export function shiftedBody(rec: Uint8Array, styles?: ReadonlyMap<number, number>): Uint8Array {
  const out = insertShift(rec);
  out.set(attributes2010(rec, styles), 0);
  return out;
}

/** A 2010 (or 2008) layer as a 2013 layer body (from +0x28), padded to 2013's length; null for a sheet layer (not measured). */
function layerBody13(rec: Uint8Array, size: number): Uint8Array | null {
  if (rec.length !== size) throw new Error(`its layers are ${rec.length}-byte records, not the ${size} Rodeo reads`);
  if (rec[0x22e] === 2) return null;
  const out = new Uint8Array(LAYER_2013 - HEAD);
  out.set(insertShift(rec), 0);
  return out;
}

/**
 * A 2010 class as a 2013 class body (from +0x28). Its attribute block is laid out as a drawable's
 * (colours at +0x2a, +0x2c, +0x2e and +0x30: fill fore, fill back, pen fore, pen back; style a byte
 * at +0x32; weight a byte at +0x33; pattern a byte at +0x34; opacities at +0x39 and +0x3a), which
 * 2013 keeps at +0x2a..+0x3e with a 4-byte style and two more opacity-era bytes. The visibility
 * moved 4 bytes on (see the header). Most drawn objects take their weight, pen colour and style from
 * their class (the BY_CLASS bits, 0x38 on 6,619 of 10,780 in the sample), so these are read.
 */
function classBody13(rec: Uint8Array, styles?: ReadonlyMap<number, number>): Uint8Array {
  if (rec.length !== CLASS_2010) throw new Error(`its classes are ${rec.length}-byte records, not the ${CLASS_2010} Rodeo reads`);
  const out = new Uint8Array(CLASS_2013 - HEAD);
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  setU16(out, 0x02, dv.getUint16(0x2a, true));
  setU16(out, 0x04, dv.getUint16(0x2c, true));
  setU16(out, 0x06, dv.getUint16(0x2e, true));
  setU16(out, 0x08, dv.getUint16(0x30, true));
  setI32(out, 0x0a, styleOf(dv.getInt8(0x32), styles));
  out[0x0e] = Math.max(1, rec[0x33]);
  out[0x0f] = rec[0x34];
  out[0x15] = rec[0x39];
  out[0x16] = rec[0x3a];
  setI16(out, 0x46, i16(rec, 0x6a));
  return out;
}

/** Point size (mm) per world-unit size, as the 2013 text converter writes it (point = size / 0.3528 mm). */
const POINT_MM = 0.3528;

/**
 * A one-line 2010 text (type 10) as its 2018+ body (from +0x50). Its record is the 2013 text's
 * with the plan box 8 bytes earlier, and its fields sit at these 2010 offsets (checked on one
 * sample: the size is the box height over 1.17 on all 530 texts, the origin is the anchor the
 * alignment bytes name, sin and cos are the baseline direction):
 *
 *   +0x28 .. +0x37  attribute block (attributes2010)
 *   +0x38 .. +0x57  plan box (top, left, bottom, right)
 *   +0x74           origin (y, x)                     -> 2018+ +0xa8
 *   +0x84 / +0x8c   baseline direction (sin, cos)     -> 2018+ +0xb8 / +0xc0
 *   +0xb4 / +0xb5   vertical / horizontal alignment   -> 2018+ +0xe8 / +0xe9
 *   +0xc2 / +0xcc   character count, line count       -> 2018+ +0xf6 / +0x100
 *   +0xd4 (+0xd6)   font (its place in the font list) (style bits) -> 2018+ +0x118 (+0x11a)
 *   +0xda           size, f64 world units             -> 2018+ +0x11e
 *   end - 10n       n advances then n UTF-16 characters, the same as 2018+
 *
 * The 2018+ body has 16 bytes of point sizes before the font, which 2010 lacks, and the material
 * slot at +0x88, so the record is spread as the 2013 converter spreads it. Only a one-line text
 * (line count 1) is converted here; any other gives null and takes the 2013 converter.
 */
export function textBody2010(rec: Uint8Array, styles?: ReadonlyMap<number, number>): Uint8Array | null {
  const S = rec.length;
  const n = u16(rec, 0xc2);
  const lines = u16(rec, 0xcc);
  const tail = 10 * n;
  if (lines !== 1 || n < 1 || S - tail < 0xd6 || S - tail > S) return null;
  const size = new DataView(rec.buffer, rec.byteOffset, rec.byteLength).getFloat64(0xda, true);
  if (!Number.isFinite(size) || Math.abs(size) < 1e-6 || Math.abs(size) > 1e7) return null;
  const out = new Uint8Array(S - 0xc);
  out.set(attributes2010(rec, styles), 0);
  out.set(rec.subarray(0x38, 0x58), 0x18);
  out.set(rec.subarray(0x58, 0xd4), 0x3c);
  setF64(out, 0xb8, size / POINT_MM);
  setF64(out, 0xc0, size / POINT_MM);
  out.set(rec.subarray(0xd4, S - tail), 0xc8);
  out.set(rec.subarray(S - tail), S - tail - 0xc);
  return out;
}

/** The 2018+ style of a 2010 style value: a line type it names (-n) is the negative of its name index, else the value as it is. */
function styleOf(style: number, styles?: ReadonlyMap<number, number>): number {
  const index = styles?.get(style);
  return index === undefined ? style : -index;
}

/**
 * The line styles of a 2010 drawing: each entry of its dash table (30) is a line type, named
 * "Dash Style-n" by the entries that Vectorworks numbers (1 to 14, 16, 20 and 23 in the sample),
 * and a drawable's style -n names the line type n. The name table already has names at the small
 * indices (they name other things), so each line type takes an index past the table's largest and
 * is named in the table as well. The line type's 2018+ body is its 90 dash bytes after 16 bytes
 * the 2010 file doesn't give (zeros here; FORMAT.md §1.1a) and 2 bytes (zeros), in 274 bytes as
 * 2016 and 2017 line types are. Returns the records to walk: each line type's synthetic 18-byte
 * record, inserted after the table, owned as the table is. An entry whose name is not numbered
 * gets its line type but no style.
 */
export function lineStyles2010(recs: readonly Uint8Array[]): { recs: Uint8Array[]; styles: LineStyles2010 } {
  const at = recs.findIndex((r) => r[0x0d] === DASH_TABLE);
  const styles = new Map<number, number>();
  const bodies = new Map<Uint8Array, Uint8Array>();
  const names: { index: number; name: string }[] = [];
  const table = recs.find((r) => r[0x0d] === NAME_TABLE);
  // a name table that doesn't parse throws here, and the file fails with the year it was saved in
  const used = table ? nameEntries(table.subarray(HEAD)).map((e) => e.index) : [];
  let next = used.reduce((m, v) => Math.max(m, v), 0) + 1;
  if (at < 0) return { recs: recs.slice(), styles: { styles, bodies, names } };
  const dash = recs[at];
  const body = dash.subarray(HEAD);
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const count = body.length >= 2 ? dv.getUint16(0, true) : 0;
  const synthetic: Uint8Array[] = [];
  for (let k = 0; k < count; k++) {
    const e = 2 + DASH_ENTRY * k;
    if (e + DASH_ENTRY > body.length) break;
    const len = Math.min(body[e + DASH_NAME], DASH_ENTRY - DASH_NAME - 1);
    const name = String.fromCharCode(...body.subarray(e + DASH_NAME + 1, e + DASH_NAME + 1 + len));
    const index = next++;
    names.push({ index, name });
    const m = /^Dash Style-(\d+)$/.exec(name);
    if (m) styles.set(-Number(m[1]), index);
    const rec = new Uint8Array(HEAD + 18);
    setU32(rec, 0, rec.length);
    setU32(rec, 4, MARK);
    rec[0x0d] = LINE_TYPE;
    setU16(rec, 0x0e, index);
    setU32(rec, 0x1a, u32(dash, 0x1a));
    const made = new Uint8Array(LINE_TYPE_BODY);
    made.set(body.subarray(e, e + DASH_DATA), LINE_TYPE_DASHES);
    bodies.set(rec, made);
    synthetic.push(rec);
  }
  return { recs: [...recs.slice(0, at + 1), ...synthetic, ...recs.slice(at + 1)], styles: { styles, bodies, names } };
}

/**
 * The 2018+ body (from +0x50) of a 2010 record of `type`, as the 2013 converters give it for the
 * same types: the converted body, null to leave the record out (with what it holds), or undefined
 * for a type neither converter takes (legacy.ts keeps or drops it, as it does for 2013).
 */
export function oldBody(type: number, rec: Uint8Array, lines?: LineStyles2010, layer: number = LAYER_2010): BodyConversion | undefined {
  const styles = lines?.styles;
  if (type === 31) {
    const b = layerBody13(rec, layer);
    return b === null ? null : docBody(31, b);
  }
  if (type === 94) return docBody(94, classBody13(rec, styles));
  if (type === LINE_TYPE) return lines?.bodies.get(rec) ?? null;
  if (type === NAME_TABLE) return lines && lines.names.length > 0 ? nameTableBody(rec.subarray(HEAD), lines.names) : docBody(type, rec.subarray(HEAD));
  if (type === 57) return docBody(type, rec.subarray(HEAD));
  if (type === 74) return docBody(74, rec.subarray(HEAD));
  if (DROPPED.has(type)) return null;
  // a text that fails its sanity checks (a multi-line one, none in the sample) is left out and counted:
  // the 2013 text converter's offsets are not the 2010 ones
  if (type === 10) return textBody2010(rec, styles);
  if (DRAWN.has(type)) return shapeBody(type, shiftedBody(rec, styles));
  return undefined;
}

/** What became of the records of one type: converted, left out, or a converter that threw (left out too). */
export interface Tally {
  converted: number;
  dropped: number;
  threw: number;
}
