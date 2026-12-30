// Saving for Vectorworks 2016 and 2013: Rodeo's records (the 2021 layout, as readContainer gives them)
// made the old year's records and the file around them. The reverse of legacy.ts: each record's body
// goes back through the converters it came in by (legacyDoc.ts, legacyShapes.ts, legacyMid.ts), its
// header is the old year's (FORMAT.md §1.1 and §1.2), and the file is the old container: a measured
// header and settings block, then the records uncompressed (container.ts's readers take it back).
//
// Records a year can't hold are left out and counted by type (the notes say so): the types the
// readers don't convert, the 3D bodies of 2013 (2016 keeps extrudes and sweeps of their measured
// size), dimensions, viewports (their 2013 layouts are not written), multi-line texts, images, and
// the line types with their dash table. A dropped record takes what it holds with it, as legacy.ts
// does when it reads.
//
// 2016 and 2013 share almost every inverse: the 2016 body is the 2013 body with its pointers grown to
// 64 bits (midBody), so the two writers are one module. What is measured, and what is not, is marked
// in docs/formats/vwx.md. The settings block and header are a Vectorworks 2016 save's (Rodeo's
// template below, its serial zeroed), and for 2013 the 2016 block shortened to 2013's length with the
// units moved to 2013's place: a 2013 header is not checked against a 2013 save.

import { concat, f64, i16, setF64, setI16, setU16, setU32, setU32be, setU64, u16, u32, u64 } from "./bytes.ts";
import { sizeField } from "./fileSize.ts";
import { readContainer } from "./container.ts";
import { macRoman } from "./legacyDoc.ts";
import { LENGTH_UNITS, unitSizes } from "./settings.ts";
import { fileYear, recordsForYear } from "./yearExport.ts";

/** The record headers: 2013's 0x28 bytes, 2016's 0x38 (the 2018+ header without its GUID), 2018+'s 0x50. */
const H13 = 0x28;
const H16 = 0x38;
const H18 = 0x50;
/** the next-sibling mark a record with a next sibling holds (0 for the last of its list) */
const MARK = 0x05792ca4;
const TERMINATOR = 0;
/** the body offset of a container's two child pointers, and the 2013 record of a class and of a layer */
const PAIR_AT = 0x38;
const CLASS_13 = 72;
const CLASS_16 = 76;
const LAYER_13 = 724;
/** the 2018+ material slot (a u32 before the pointers) and the container gap (3D box moved), both body +0x38 */
const MATERIAL = 4;
const CONTAINER_GAP = 12;
/** a group (type 11) written for a container the year can't hold, and its body (2018+ size) */
const GROUP = 11;
const GROUP_BODY = 124;
/** a 2018+ extrude and sweep body of a 2016 size (the 2016 body with the material slot in): 244 and 276 */
const SOLID_18: Readonly<Record<number, number>> = { 24: 244, 34: 276 };

/** the years this module writes */
export type OldYear = 2013 | 2016;

/**
 * The header and settings block of a 2016 save: 0x93c bytes before the records, from a Vectorworks
 * 2016 save (21.0.0, build 278524), with its serial zeroed and the units left for writeFor.
 */
const TEMPLATE_16 = "AAAIqAAAAAAAAACUACBWVzIxLjAuMCBWVzIxLjAuMAAAAAAAAAAAAAAAAAAAAAADAAAAAAAAALoBAFZlY3RvcldvcmtzABUAACADAAACAAAABD/8AASXcQAAEy4AAiaHAABCVUlMRDogMjc4NTI0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAAAAKgIAAAAAAAAAAAAAAAAAACAhLIAAGAAAAAgAAAAAABAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////7//////////vf////////+9/////////7/+QvvVK6H8AAACkMwAAYAAA//8CAAAADgAAAAAAAAAACA8iAgAAAAAAAAgPIgIAAAAAAAAAAADwP2RfeiK+YvM/Z4HuQk2u6j8qAQAAAAAAAAAAAAAgB0wKrCzOaPewIUDoVRZntHsYQAEAAQABAAEAAAAAAAAAIEBjyS+W/GIkQAAAAAAAAPA/AAAAAGZmZmZmZjlAy1LjjP4jRT+yGJx23i7xPgAAC01pbGxpbWV0ZXJzZXMAAAAAAAAAAAJtbQAAAODgxZAAAAAAYJ0iAABgAABMaM4KAQAAAAEABiBzcSBtbQDhdP9/AAABAAAABiBjdSBtbQD/fwAAYJ0BAAAAAAAAAEEMAAAAAAMAAAADAAAAAgANU3F1YXJlIE1ldGVyc2V0ZXJzAAAABSBzcSBtAAADAAAAAgADAAAADEN1YmljIE1ldGVyc2V0ZXJzAAAAAAUgY3UgbQAAAwAAAAIAAwAAAAEBAQAAAQAAAAAIAJC+9UrofwAAAAAAAB2HAAMAAAAAAAACAAAABgAXAAAAGgSMBgAAAAAAAAAAAQEAAdgEAAHgHlMAAGAAAAAAAAAAAOA///9IAEgAAQBRdWlja0RyYXcgM0QgSW50ZXJhY3RpdmUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUNt0AABgAAAAAAAAAAAAAAAA8D8AAAAAAAAAAAAAAAAAAAAAAgANRmVldCAmIEluY2hlcwAAAAAAAAAAASIAAAAA4ODFkAEnAABgnSIAAGABLQBozgoBAAAADAAGIHNxIGZ0AOF0/38AAJAAAAAGIGN1IGZ0AP9/AABgncAGAAADAAAAhgADAAAAAwAAAAMAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQBmZmZmZmYJQGZmZmZmZglAAAAAAAAAAABmZmZmZmYpQGZmZmZmZilAAAEAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAEAAAACAAAAAQJIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADwPwAAAAAAAPA/AgAAAAMAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAZmZmZmZmOUAAAAAAAAAAAAAAAQAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAGZmZmZmZglAZmZmZmZmCUBmZmZmZmYpQGZmZmZmZilAAAAAAAAAAAAAAWRkAAAAAAAAAAABAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADQPwAAAAAAAAAAAgEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** the 2016 header template as bytes (decoded once) */
export function template16(): Uint8Array {
  const s = atob(TEMPLATE_16);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ---- text ----------------------------------------------------------------------------------------

/** Mac OS Roman byte for each character of the 0x80 to 0xff half (macRoman decodes them). */
const HIGH = new Map<string, number>();
for (let b = 0x80; b < 0x100; b++) HIGH.set(macRoman(Uint8Array.of(b)), b);

/** `s` as Mac OS Roman bytes, at most `max` of them; a character with no Mac OS Roman byte is a question mark. */
export function macRomanBytes(s: string, max: number): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    if (out.length >= max) break;
    const c = ch.charCodeAt(0);
    out.push(c < 0x80 ? c : (HIGH.get(ch) ?? 0x3f));
  }
  return Uint8Array.from(out);
}

/** The UTF-16LE text of `bytes` (whole characters only). */
function utf16Of(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] | (b[i + 1] << 8));
  return s;
}

/** The text of a zero-ended UTF-16 slot of `slots` characters at `at`. */
function slotText(b: Uint8Array, at: number, slots: number): string {
  let s = "";
  for (let i = 0; i < slots; i++) {
    const c = u16(b, at + 2 * i);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

// ---- bodies: 2018+ body to 2013 body -------------------------------------------------------------

/** `b` with `count` bytes removed at `at`. */
function without(b: Uint8Array, at: number, count: number): Uint8Array {
  return concat([b.subarray(0, at), b.subarray(at + count)]);
}

/** `b` with `count` zero bytes put in at `at`. */
function withZeros(b: Uint8Array, at: number, count: number): Uint8Array {
  return concat([b.subarray(0, at), new Uint8Array(count), b.subarray(at)]);
}

/** A 2013 body's child pointers (u32s at +0x38, +0x3c) as 2018+ ones: the low halves (the high halves are zero). */
function narrowPair(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length - 8);
  out.set(b.subarray(0, PAIR_AT), 0);
  out.set(b.subarray(PAIR_AT, PAIR_AT + 4), PAIR_AT);
  out.set(b.subarray(PAIR_AT + 8, PAIR_AT + 12), PAIR_AT + 4);
  out.set(b.subarray(PAIR_AT + 16), PAIR_AT + 8);
  return out;
}

/** The 2016 body of a 2013 body whose pointers at +0x38 are grown to 64 bits (midBody's inverse). */
function widenPair(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length + 8);
  out.set(b.subarray(0, PAIR_AT), 0);
  out.set(b.subarray(PAIR_AT, PAIR_AT + 4), PAIR_AT);
  out.set(b.subarray(PAIR_AT + 4, PAIR_AT + 8), PAIR_AT + 8);
  out.set(b.subarray(PAIR_AT + 8), PAIR_AT + 16);
  return out;
}

/** The 2013 layer (724 bytes) from a 2018+ layer (docBody's layerBody, read back: each field at its 2013 offset). */
function layer13(B: Uint8Array): Uint8Array {
  const out = new Uint8Array(LAYER_13);
  const o = (x: number) => x - H13;
  const w = (x: number) => x - H18;
  setI16(out, o(0xdc), i16(B, w(0xd8)));
  setU16(out, o(0xf8), u16(B, w(0xf4)));
  setF64(out, o(0xfc), f64(B, w(0xf8)));
  for (let k = 0; k < 9; k++) setF64(out, o(0x16c) + 8 * k, f64(B, w(0x168) + 8 * k));
  for (let k = 0; k < 3; k++) setF64(out, o(0x1b4) + 8 * k, f64(B, w(0x1b0) + 8 * k));
  out[o(0x1cc)] = B[w(0x1c8)];
  out[o(0x1ce)] = B[w(0x1ca)];
  for (let k = 0; k < 2; k++) setF64(out, o(0x1d0) + 8 * k, f64(B, w(0x1cc) + 8 * k));
  setF64(out, o(0x200), f64(B, w(0x1fc)));
  const kind = B[w(0x23c)];
  out[o(0x236)] = kind;
  setF64(out, o(0x240), f64(B, w(0x246)));
  setF64(out, o(0x248), f64(B, w(0x24e)));
  // the name, then the sheet title: each a u32 byte length and UTF-16 (layerBody)
  const at = w(0x292);
  const nb = u32(B, at);
  const name = utf16Of(B.subarray(at + 4, at + 4 + nb));
  const tAt = at + 4 + nb;
  const tb = u32(B, tAt);
  const title = utf16Of(B.subarray(tAt + 4, tAt + 4 + tb));
  const n = macRomanBytes(name, 255);
  out[o(0x9c)] = n.length;
  out.set(n, o(0x9c) + 1);
  if (kind === 2) {
    const t = macRomanBytes(title, 127);
    out[o(0x27c)] = t.length;
    out.set(t, o(0x27c) + 1);
  }
  return out;
}

/** The 2013 class (72 bytes) from a 2018+ class (classBody's fields read back at their 2013 offsets). */
function class13(B: Uint8Array): Uint8Array {
  const out = new Uint8Array(CLASS_13);
  const o = (x: number) => x - H13;
  const w = (x: number) => x - H18;
  setU16(out, o(0x2a), u16(B, w(0x52)));
  setU16(out, o(0x2c), u16(B, w(0x54)));
  setU16(out, o(0x2e), u16(B, w(0x56)));
  setU16(out, o(0x30), u16(B, w(0x58)));
  setU32(out, o(0x32), u32(B, w(0x5a)));
  out[o(0x36)] = B[w(0x5e)];
  out[o(0x38)] = u16(B, w(0x60)) & 0xff;
  out[o(0x3d)] = B[w(0x65)];
  out[o(0x3e)] = B[w(0x66)];
  out.set(B.subarray(w(0x68), w(0x68) + 10), o(0x40));
  out.set(B.subarray(w(0x72), w(0x72) + 10), o(0x4a));
  setI16(out, o(0x6e), i16(B, w(0xb6)));
  return out;
}

/** The 2013 name table (55): the 2018+ entries (index, UTF-16 name) as 68-byte entries with Mac OS Roman names. */
function nameTable13(B: Uint8Array): Uint8Array | null {
  const count = u32(B, 8);
  const entries: { index: number; name: string }[] = [];
  let at = 0x0c;
  for (let k = 0; k < count; k++) {
    if (at + 8 > B.length) return null;
    const index = u32(B, at);
    const bytes = u32(B, at + 4);
    if (at + 8 + bytes > B.length) return null;
    // an entry with no name, or index 0 (2018+ keeps such a slot), has no 2013 entry: a 2013 entry needs 1 to 0xffff and a name
    const name = utf16Of(B.subarray(at + 8, at + 8 + bytes));
    if (index >= 1 && index <= 0xffff && name.length > 0) entries.push({ index, name });
    at += 8 + bytes;
  }
  // 2013 body coordinates: the count at +0x08, the entries from +0x50
  const out = new Uint8Array(0x50 + 68 * entries.length);
  out.set(B.subarray(0, 8), 0);
  setU32(out, 8, entries.length);
  entries.forEach((e, k) => {
    const p = 0x50 + 68 * k;
    setU32(out, p, e.index);
    // the slot: a length byte, then the name (at most 63 bytes), as nameEntries reads it
    const n = macRomanBytes(e.name || " ", 63);
    out[p + 4] = n.length;
    out.set(n, p + 5);
  });
  return out;
}

/** The 2013 font list (74): 262-byte entries (id, Mac OS Roman name), from the 518-byte 2018+ ones (fontBody inverse). */
function fontList13(B: Uint8Array): Uint8Array {
  const n = u16(B, 0);
  const out = new Uint8Array(2 + 262 * n);
  setU16(out, 0, n);
  for (let i = 0; i < n; i++) {
    const src = 2 + 518 * i;
    const dst = 2 + 262 * i;
    setU16(out, dst + 2, u16(B, src + 2));
    const name = macRomanBytes(slotText(B, src + 4, 254), 254);
    out[dst + 4] = name.length;
    out.set(name, dst + 5);
  }
  return out;
}

/** The 2013 record formats (47): 70-byte fields with Mac OS Roman names of 63 bytes at most (formatBody inverse). */
function formats13(B: Uint8Array): Uint8Array {
  const n = Math.min(u16(B, 0), Math.max(0, Math.floor((B.length - 0x10) / 136)));
  const out = new Uint8Array(0x0c + 70 * n);
  setU16(out, 0, n);
  setU16(out, 8, u16(B, 8));
  setU16(out, 0x0a, u16(B, 0x0a));
  for (let i = 0; i < n; i++) {
    const src = 0x10 + 136 * i;
    const dst = 0x0c + 70 * i;
    setU16(out, dst, u16(B, src));
    setU16(out, dst + 2, u16(B, src + 2));
    setU16(out, dst + 4, u16(B, src + 6));
    const name = macRomanBytes(slotText(B, src + 8, 64), 63);
    out[dst + 6] = name.length;
    out.set(name, dst + 7);
  }
  return out;
}

/**
 * The 2013 text (10) from a 2018+ one-line text: the material slot, the point sizes and the 4 bytes
 * after the style run come out (textBody's one-line layout put them in). Null for a multi-line text,
 * whose layout 2013 keeps differently and Rodeo rebuilds only as one-line texts.
 */
function text13(B: Uint8Array): Uint8Array | null {
  const lines = u16(B, 0xb0);
  if (lines < 1 || lines > 50) return null;
  // the per-line entries (2 bytes each) sit before the font and the style run's end, as legacyShapes' textBody reads them
  const at = 0xb4 + 2 * (lines - 1); // the font, in 2013's body (the point sizes sit before it in 2018+)
  const e = 0xc6 + 2 * (lines - 1); // the end of the style run
  if (B.length < e + 24) return null;
  return concat([B.subarray(0, 0x38), B.subarray(0x3c, at + 4), B.subarray(at + 20, e + 20), B.subarray(e + 24)]);
}

/**
 * The 2013 body (from +0x28) of a 2018+ record of `type` whose body (from +0x50) is `B`: null when
 * the type can't be written for 2013 or 2016, with the record left out.
 */
export function body13(type: number, B: Uint8Array): Uint8Array | null {
  switch (type) {
    // lines, loci, line markers, the palette, aux records and libraries: the same bodies
    case 2:
    case 9:
    case 17:
    case 125:
    case 80:
    case 76:
    case 92:
      return B.slice();
    // rectangle, oval, polygon, arc, rounded rectangle, symbol instance, polyline, light: the material slot out
    case 3:
    case 4:
    case 5:
    case 6:
    case 13:
    case 15:
    case 21:
    case 81:
      return B.length >= 0x38 + MATERIAL ? without(B, 0x38, MATERIAL) : null;
    case 10:
      return text13(B);
    case 11: // group
    case 86: // plug-in object
      return B.length >= 0x38 + CONTAINER_GAP ? without(B, 0x38, CONTAINER_GAP) : null;
    case 16: // symbol definition: its attributes and plan box, the rest zero
      return B.length >= 0x38 ? concat([B.subarray(0, 0x38), new Uint8Array(250 - 0x38)]) : null;
    case 31:
      return layer13(B);
    case 47:
      return formats13(B);
    case 54: // a library folder: 64 bytes in 2013, 72 in 2016 (its pointers grown)
      return B.length === 72 ? narrowPair(B) : B.length === 64 ? B.slice() : null;
    case 55:
      return nameTable13(B);
    case 57: // class list: a zeroed list record
      return new Uint8Array(64);
    case 74:
      return fontList13(B);
    case 94:
      return class13(B);
    default:
      // 3D bodies, dimensions, viewports, images, worksheets, textures, wall styles, preview images,
      // document headers and record data are not written, and nor are the line types (96, 30)
      return null;
  }
}

/**
 * The 2016 body of a 2013 one: the containers' pointers grown to 64 bits, classes 4 bytes longer
 * (their visibility stays at 2013's place); everything else is the same (midBody's inverse).
 */
export function widen16(type: number, b13: Uint8Array): Uint8Array {
  switch (type) {
    case 11:
    case 16:
    case 31:
    case 54:
    case 57:
    case 86:
      return widenPair(b13);
    case 94:
      return withZeros(b13, b13.length, CLASS_16 - CLASS_13);
    default:
      return b13;
  }
}

/** The 2016 body of a 2018+ record: extrudes and sweeps of their 2016 size keep their material slot out (midDirect's inverse). */
function body16(type: number, B: Uint8Array): Uint8Array | null {
  if (SOLID_18[type] !== undefined) return B.length === SOLID_18[type] ? without(B, 0x38, MATERIAL) : null;
  const b13 = body13(type, B);
  return b13 === null ? null : widen16(type, b13);
}

// ---- records -------------------------------------------------------------------------------------

/** a 2016 record: the 2018+ header's first 0x38 bytes (the GUID and the 8 zero bytes after it go), its size and mark set */
function record16(rec: Uint8Array, body: Uint8Array, mark: bigint): Uint8Array {
  const out = new Uint8Array(H16 + body.length);
  out.set(rec.subarray(0, H16), 0);
  setU64(out, 0, BigInt(out.length));
  setU64(out, 8, mark);
  out.set(body, H16);
  return out;
}

/** a 2013 record: the header fields narrowed (widen's inverse, legacy.ts), the size and mark set */
function record13(rec: Uint8Array, body: Uint8Array, mark: number): Uint8Array {
  const out = new Uint8Array(H13 + body.length);
  setU32(out, 0, out.length);
  setU32(out, 4, mark);
  setU32(out, 8, Number(u64(rec, 0x10) & 0xffffffffn));
  out[0x0c] = rec[0x18];
  out[0x0d] = rec[0x19];
  out.set(rec.subarray(0x1a, 0x1c), 0x0e);
  out.set(rec.subarray(0x1c, 0x1f), 0x10);
  out[0x13] = rec[0x1f];
  out.set(rec.subarray(0x20, 0x24), 0x14);
  out.set(rec.subarray(0x24, 0x26), 0x18);
  setU32(out, 0x1a, Number(u64(rec, 0x26) & 0xffffffffn));
  out.set(rec.subarray(0x2e, 0x38), 0x1e);
  out.set(body, H13);
  return out;
}

/** Whether a 2018+ record has a next sibling in its list (its mark is not 0); the old layouts keep this as MARK or 0. */
function hasNext(rec: Uint8Array): boolean {
  return u64(rec, 8) !== 0n;
}

/** Sets a written record's mark to 0 (its list ends with it), in the year's layout. */
function clearMark(out: Uint8Array, year: number): void {
  if (year === 2016) setU64(out, 8, 0n);
  else setU32(out, 4, 0);
}

/**
 * The records of one year's layout, from 2018+ records (in the 2021 layout), in their order. Each
 * body goes through its inverse; a record left out (null) takes its subtree with it (as legacy.ts's
 * convert does when it reads), and the last record of a list it closed gets a zero mark. `dropped`
 * counts what was left out by type, subtrees included.
 */
export function convertRecords(records: readonly Uint8Array[], year: number, bodyFor: (type: number, B: Uint8Array) => Uint8Array | null): Converted {
  const out: Uint8Array[] = [];
  const dropped = new Map<number, number>();
  const grouped = new Map<number, number>();
  // terminators closing a left-out list are not counted: they hold no drawing content
  const drop = (type: number) => {
    if (type !== TERMINATOR) dropped.set(type, (dropped.get(type) ?? 0) + 1);
  };
  const stack: { owner: bigint; last: Uint8Array | null }[] = [];
  let skipping = 0;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const type = rec[0x19];
    const owner = u64(rec, 0x26);
    if (stack.length > 0 && stack[stack.length - 1].owner === owner) {
      // in the current list
    } else if (stack.some((e) => e.owner === owner)) {
      while (stack[stack.length - 1].owner !== owner) stack.pop();
    } else {
      stack.push({ owner, last: null });
    }
    if (skipping && stack.length <= skipping) skipping = 0;
    if (skipping) {
      if (type === TERMINATOR) stack.pop();
      drop(type);
      continue;
    }
    const list = stack[stack.length - 1];
    const next = records[i + 1];
    const nextOwner = next === undefined ? null : u64(next, 0x26);
    const parent = nextOwner !== null && type !== TERMINATOR && !stack.some((e) => e.owner === nextOwner);
    let made: Uint8Array | null;
    if (type === TERMINATOR) {
      // a terminator's body is its parent's offset: u64 in 2016, u32 in 2013
      const body = rec.subarray(H18);
      made = year === 2016 ? record16(rec, body.subarray(0, 8), hasNext(rec) ? BigInt(MARK) : 0n) : record13(rec, body.subarray(0, 4), hasNext(rec) ? MARK : 0);
    } else {
      const body = bodyFor(type, rec.subarray(H18));
      made = body === null ? null : year === 2016 ? record16(rec, body, hasNext(rec) ? BigInt(MARK) : 0n) : record13(rec, body, hasNext(rec) ? MARK : 0);
    }
    if (made === null && parent && type !== TERMINATOR) {
      // a container the year can't hold: written as a plain group, its children kept inside it
      const asGroup = new Uint8Array(rec);
      asGroup[0x19] = GROUP; // record13 and record16 both take the type from here
      const body = bodyFor(GROUP, new Uint8Array(GROUP_BODY));
      if (body !== null) {
        made = year === 2016 ? record16(asGroup, body, hasNext(rec) ? BigInt(MARK) : 0n) : record13(asGroup, body, hasNext(rec) ? MARK : 0);
        grouped.set(type, (grouped.get(type) ?? 0) + 1);
      }
    }
    if (made === null) {
      drop(type);
      if (!hasNext(rec) && list.last) clearMark(list.last, year);
      if (parent) skipping = stack.length;
    } else {
      out.push(made);
      list.last = made;
    }
    if (type === TERMINATOR) stack.pop();
  }
  return { records: out, dropped, grouped };
}

/**
 * The 2016 records of a drawing's 2018+ records (2021 layout), in order: the records a year can hold
 * (see the module's note), their bodies and headers made 2016's, and what was left out by type.
 */
export function recordsFor2016(records: readonly Uint8Array[]): Converted {
  return convertRecords(records, 2016, body16);
}

/** The 2013 records of a drawing's 2018+ records, as recordsFor2016 gives them for 2016. */
export function recordsFor2013(records: readonly Uint8Array[]): Converted {
  return convertRecords(records, 2013, body13);
}

/** The records of a year's layout, what was left out by type, and the containers written as groups by type. */
export type Converted = { records: Uint8Array[]; dropped: Map<number, number>; grouped: Map<number, number> };

/** The 2018+ records of a record stream (each record's size is its u64 at +0x00). */
export function cutRecords18(raw: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  for (let p = 0; p < raw.length; ) {
    const size = p + 8 <= raw.length ? Number(dv.getBigUint64(p, true)) : 0;
    if (size < H18 || p + size > raw.length) throw new Error(`the record at +0x${p.toString(16)} doesn't fit the drawing (size 0x${size.toString(16)})`);
    out.push(raw.subarray(p, p + size));
    p += size;
  }
  return out;
}

// ---- names of the types, for the notes -----------------------------------------------------------

/** The words the notes use for the records of a type left out, singular and plural. */
const TYPE_NAMES: Readonly<Record<number, readonly [string, string]>> = {
  2: ["line", "lines"],
  3: ["rectangle", "rectangles"],
  4: ["oval", "ovals"],
  5: ["polygon", "polygons"],
  6: ["arc", "arcs"],
  10: ["text", "texts"],
  11: ["group", "groups"],
  13: ["rounded rectangle", "rounded rectangles"],
  14: ["image", "images"],
  15: ["symbol", "symbols"],
  18: ["worksheet", "worksheets"],
  21: ["polyline", "polylines"],
  24: ["extrude", "extrudes"],
  30: ["dash table", "dash tables"],
  31: ["layer", "layers"],
  33: ["document header", "document headers"],
  34: ["sweep", "sweeps"],
  48: ["record data entry", "record data entries"],
  63: ["dimension", "dimensions"],
  68: ["wall", "walls"],
  84: ["solid", "solids"],
  86: ["plug-in object", "plug-in objects"],
  96: ["line type", "line types"],
  97: ["texture", "textures"],
  119: ["preview image", "preview images"],
  122: ["viewport", "viewports"],
  127: ["wall style", "wall styles"],
};

/** One note per type left out, and the year it is written for (plain sentences, no full stop). */
/** The notes of containers written as groups of their children, as "N walls written as groups of their lines and shapes". */
export function groupNotes(grouped: ReadonlyMap<number, number>): string[] {
  const notes: string[] = [];
  for (const type of [...grouped.keys()].sort((a, b) => a - b)) {
    const n = grouped.get(type)!;
    const names = TYPE_NAMES[type] ?? [`type ${type} record`, `type ${type} records`];
    notes.push(`${n} ${n === 1 ? names[0] : names[1]} ${n === 1 ? "was" : "were"} written as groups of their lines and shapes`);
  }
  return notes;
}

export function dropNotes(dropped: ReadonlyMap<number, number>, year: number): string[] {
  const notes: string[] = [];
  const types = [...dropped.keys()].sort((a, b) => a - b);
  for (const type of types) {
    const n = dropped.get(type)!;
    const names = TYPE_NAMES[type] ?? [`type ${type} record`, `type ${type} records`];
    const word = n === 1 ? names[0] : names[1];
    const what = n === 1 ? "was" : "were";
    notes.push(`${n} ${word} ${what} left out: Vectorworks ${year} files hold them in a layout Rodeo doesn't write`);
  }
  return notes;
}

// ---- the container -------------------------------------------------------------------------------

/** A 2016 or 2013 header's units: the length unit's three sizes and style at `base` (2016 at 0x190, 2013 at 0x178), then its name. */
export function putUnits(h: Uint8Array, base: number, name: string): void {
  const u = unitSizes(name) ?? unitSizes("Millimeters")!;
  const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
  dv.setFloat64(base, u.perInch, true);
  dv.setFloat64(base + 8, u.perSquareInch, true);
  dv.setFloat64(base + 16, u.perCubicInch, true);
  dv.setUint16(base + 24, u.feet ? 2 : 0, true);
  const bytes = Uint8Array.from(name, (c) => c.charCodeAt(0) & 0x7f);
  h[base + 26] = bytes.length;
  h.set(bytes, base + 27);
  h.fill(0, base + 27 + bytes.length, base + 27 + bytes.length + 16);
}

/** The length unit a file's header says it has, or millimetres. */
export function unitsOf(units: string): string {
  return (LENGTH_UNITS as readonly string[]).includes(units) ? units : "Millimeters";
}

/** The 2016 header: the template, the units and the total size (set once the body is known). */
function header16(units: string): Uint8Array {
  const h = template16();
  putUnits(h, 0x190, unitsOf(units));
  return h;
}

/**
 * The 2013 header: the 2016 template shortened to 2013's settings block (0x880 bytes), its version
 * and format and build set to 2013's (18.0.5, format 175, build 208827), and the units at 2013's place.
 */
function header13(units: string): Uint8Array {
  const h = template16().slice(0, 0x94 + 0x880);
  setU32be(h, 0, 0x880);
  h.fill(0, 0x0e, 0x2e);
  h.set(new TextEncoder().encode("VW18.0.5 VW18.0.5"), 0x0e);
  h[0x36] = 175 >> 8;
  h[0x37] = 175 & 0xff;
  h[0x46] = 18;
  setU32be(h, 0x50, 208827);
  h.fill(0, 0x62, 0x8e);
  h.set(new TextEncoder().encode("BUILD: 208827"), 0x62);
  putUnits(h, 0x178, unitsOf(units));
  return h;
}

/** A file in `year`'s layout from a .vwx in the 2021 layout: its records made `year`'s, and the notes. */
export function writeFor(bytes: Uint8Array, year: OldYear): { bytes: Uint8Array; notes: string[] } {
  const c = readContainer(bytes);
  // the inputs are the 2021 layout: a newer drawing is stepped down to it first (yearExport.ts), since its records differ from 2021 for some types
  const from = fileYear(bytes) ?? 2021;
  const recs = from > 2021 ? recordsForYear(cutRecords18(c.raw), from, 2021) : cutRecords18(c.raw);
  const { records, dropped, grouped } = year === 2016 ? recordsFor2016(recs) : recordsFor2013(recs);
  const head = year === 2016 ? header16(c.units) : header13(c.units);
  const out = concat([head, ...records]);
  setU32be(out, 0x54, sizeField(out.length));
  return { bytes: out, notes: [...groupNotes(grouped), ...dropNotes(dropped, year)] };
}

/** A .vwx in the 2021 layout as Vectorworks 2016 saves one: the records of 2016's layout, uncompressed, and the notes. */
export function writeFor2016(bytes: Uint8Array): { bytes: Uint8Array; notes: string[] } {
  return writeFor(bytes, 2016);
}

/** A .vwx in the 2021 layout as Vectorworks 2013 saves one: the records of 2013's layout, uncompressed, and the notes. */
export function writeFor2013(bytes: Uint8Array): { bytes: Uint8Array; notes: string[] } {
  return writeFor(bytes, 2013);
}
