// Reads a library part's parameter defaults from its PARD section (see ./libparts.ts for the file
// layout). PARD lists every GDL parameter of the part with its type, flags and default value, in the
// order the parameters are declared. The host (../gdl/host.ts) starts a part's variables from these
// before the placed element's own values are written over them.
//
// Layout, measured on the packed .gsm files of Archicad 25, 27 and 29 samples. The section opens with
// a u32 count at +0x41 (the one record count the section keeps), and the first record starts at
// +0x51. Every record is 72 bytes: 16 bytes of data pointers, then 56 bytes that are the record
// itself. The pointers are u32 data offset (from the section start), u32 data length, u32 extra
// length and a zero. The record: u16 type code (the same codes as a placed element's GDL parameter
// list, see PARAM_TYPES), u8 array flag, u8 flags, u32 first and u32 second dimension (0 for a
// scalar; a one-dimensional array of n is stored as 1 x n in some parts), 4 bytes, the value in 8
// bytes at +0x10 (f64 for length, angle, real and colour, i32 in the low half for the others), and
// the name, 32 bytes ASCII, NUL padded, at +0x18. A scalar's value is always in the record; an
// array's values sit in the data area at the pointer's offset, row by row (f64 or i32 as the type
// says; strings NUL-ended UTF-16 one after another).

import { type GdlArray, type Value } from "./gdl/runtime.ts";
import { readGsm, type GsmFile } from "./libparts.ts";

/** One parameter of a part, as its PARD record gives it. */
export interface PardParam {
  readonly name: string;
  /** the GDL type name (integer, length, angle, real, boolean, string, penColor, material, …) */
  readonly type: string;
  /** the default: a number (GDL booleans are 0 or 1), a string, or an array with its dims */
  readonly value: Value;
  /** the parameter's description, when the section keeps one */
  readonly description?: string;
  /** flags as stored (not interpreted) */
  readonly flags?: number;
}

/** The type codes a PARD record stores (the same table as a placed element's parameter list). */
const PARAM_TYPES: readonly string[] = [
  "integer",
  "unknown",
  "length",
  "angle",
  "real",
  "lightSwitch",
  "colorRGB",
  "intensity",
  "lineType",
  "material",
  "fillPattern",
  "penColor",
  "string",
  "boolean",
  "separator",
  "title",
  "buildingMaterial",
  "profile",
  "dictionary",
];

/** Types stored as f64; the others (and strings) are i32 in the record's value. */
const REAL_CODES = new Set([2, 3, 4, 6]);

const RECORD_START = 0x51;
const COUNT_AT = 0x41;
const RECORD_BYTES = 72;
/** the older "mm" parts: 64-byte records, the data pointer inside each record at +0x38 */
const MM_RECORD_BYTES = 64;
const NAME_AT = 0x18;
const NAME_LEN = 32;
/** a string value's longest length in characters; a longer run of text is cut here (none is in the samples) */
const MAX_TEXT = 4096;
/**
 * A data pointer's block starts one byte after the stored offset: the first byte is a flag Archicad
 * writes before each block (measured: strings and number arrays both read from +1, the rest of the
 * block is where the values are).
 */
const BLOCK_PREFIX = 1;

/** The PARD section's bytes, or null when the file has none. */
function pardBytes(file: Uint8Array, gsm: GsmFile): Uint8Array | null {
  const s = gsm.sections.find((x) => x.name === "PARD");
  if (!s || s.length < RECORD_START) return null;
  return file.subarray(s.offset, s.offset + s.length);
}

/** NUL-ended UTF-16 (little-endian) from o, no further than end; the text and where the next one starts. */
function utf16z(p: Uint8Array, o: number, end: number): { text: string; next: number } {
  let text = "";
  let i = o;
  for (; i + 1 < end && text.length < MAX_TEXT; i += 2) {
    const c = p[i] | (p[i + 1] << 8);
    if (c === 0) return { text, next: i + 2 };
    text += String.fromCharCode(c);
  }
  return { text, next: i };
}

/** The name in a record's 32-byte field: ASCII up to its NUL; null when the field isn't a plain name. */
function nameAt(p: Uint8Array, o: number): string | null {
  let n = 0;
  while (n < NAME_LEN && p[o + n] !== 0) {
    const c = p[o + n];
    if (c < 0x20 || c > 0x7e) return null;
    n++;
  }
  if (n === 0) return null;
  // Whatever follows the NUL is not the name (the "mm" parts leave the rest of the field unclean).
  const s = String.fromCharCode(...p.subarray(o, o + n));
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? s : null;
}

/** Whether a record can start at r: a plain name and a known type. */
function recordAt(p: Uint8Array, dv: DataView, r: number): boolean {
  return r + 56 <= p.length && nameAt(p, r + NAME_AT) !== null && dv.getUint16(r, true) < PARAM_TYPES.length;
}

/**
 * Where the records start and how many there are. The count sits 16 bytes before the first record:
 * at +0x41 in the "WW" parts, at +0x70 in the older "mm" ones (their first record is at +0x80). A
 * count that doesn't fit the section is the garbage of an encrypted section, and a first record
 * whose name doesn't read is the same, so the layout is taken from the first place that reads.
 */
function layout(p: Uint8Array, dv: DataView): { start: number; count: number; mm: boolean } {
  const mm = p[4] === 0x6d && p[5] === 0x6d;
  for (const at of mm ? [0x70, COUNT_AT] : [COUNT_AT, 0x70]) {
    // a section too short for this count has none (it read past the end before: a RangeError)
    if (at + 4 > p.length) continue;
    const n = dv.getUint32(at, true);
    const start = at + 16;
    if (n === 0 || !recordAt(p, dv, start)) continue;
    if (n > Math.floor((p.length - start) / MM_RECORD_BYTES)) continue;
    return { start, count: n, mm };
  }
  return { start: RECORD_START, count: 0, mm: false };
}

/**
 * The record after the one at r. The "mm" parts' records are 64 bytes, or 72 where a record carries
 * a little more (the 72 is the WW size), so the next is 64 bytes on when a record reads there and 72
 * otherwise.
 */
function nextRecord(p: Uint8Array, dv: DataView, r: number, mm: boolean): number {
  if (!mm) return r + RECORD_BYTES;
  return recordAt(p, dv, r + MM_RECORD_BYTES) ? r + MM_RECORD_BYTES : r + RECORD_BYTES;
}

/**
 * Reads the parameters of a library part file (.gsm), in their declared order. Returns [] when the
 * file has no PARD section or the section doesn't read as records; a record that doesn't read stops
 * the list there (the ones before it are kept).
 */
export function readPard(file: Uint8Array, gsm: GsmFile | null = readGsm(file)): PardParam[] {
  if (!gsm) return [];
  const p = pardBytes(file, gsm);
  if (!p) return [];
  const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
  const { start, count, mm } = layout(p, dv);
  const out: PardParam[] = [];
  let r = start;
  for (let k = 0; k < count; k++) {
    if (k > 0) r = nextRecord(p, dv, r, mm);
    if (r + 56 > p.length) break;
    const name = nameAt(p, r + NAME_AT);
    const code = dv.getUint16(r, true);
    if (!name || code >= PARAM_TYPES.length) break;
    const type = PARAM_TYPES[code];
    const isArray = p[r + 2] !== 0;
    const flags = p[r + 3];
    const d1 = dv.getUint32(r + 4, true);
    const d2 = dv.getUint32(r + 8, true);
    // The data pointer for this record sits in the 16 bytes before it.
    // WW records keep their data pointer in the 16 bytes before them, mm records inside (+0x38).
    // an "mm" record whose pointer runs past the section ends the list (it read past the end before: a RangeError)
    if (mm && r + 0x38 + 4 > p.length) break;
    const dataAt = mm ? dv.getUint32(r + 0x38, true) : dv.getUint32(r - 16, true);
        const real = REAL_CODES.has(code);
    const block = dataAt + BLOCK_PREFIX;
    if (!isArray) {
      let value: Value;
      if (code === 12) value = block < p.length ? utf16z(p, block, p.length).text : "";
      else if (code === 14 || code === 15) value = 0;
      else value = real ? dv.getFloat64(r + 0x10, true) : dv.getInt32(r + 0x10, true);
      out.push({ name, type, value, flags });
      continue;
    }
    // An array: d1 rows of d2 values, or d1 values when d2 is 0; its values are in the data block, row by row.
    const count = d1 * Math.max(d2, 1);
    const elems: Value[] = [];
    if (code === 12) {
      let q = block;
      for (let i = 0; i < count; i++) {
        if (q >= p.length) break;
        const s = utf16z(p, q, p.length);
        elems.push(s.text);
        q = s.next;
      }
    } else {
      const size = real ? 8 : 4;
      for (let i = 0; i < count; i++) {
        const o = block + size * i;
        if (o + size > p.length) break;
        if (real) elems.push(dv.getFloat64(o, true));
        else if (code === 13) elems.push(dv.getInt32(o, true) !== 0 ? 1 : 0);
        else elems.push(dv.getInt32(o, true));
      }
    }
    // the values ran out before the dims filled: this record doesn't read, so the list ends here (the rest used to be
    // padded with 0 or "", which let a count from the file run to billions of elements)
    if (elems.length < count) break;
    const value: GdlArray = d2 > 0 ? { kind: "array", rows: d1, cols: d2, data: elems, dynamic: false } : { kind: "array", rows: d1, cols: 0, data: elems, dynamic: false };
    out.push({ name, type, value, flags });
  }
  return out;
}
