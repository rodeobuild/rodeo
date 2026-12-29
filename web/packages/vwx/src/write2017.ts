// Saving for Vectorworks 2017 (format 191): a 2018+ drawing (the 2021 layout, as Rodeo reads it) made
// the file Vectorworks 2017 writes. The inverse of legacyLate.ts, which reads 2017 bodies as 2018+
// ones: the material slot at body +0x38 comes out of drawn objects, text in slots goes back to a
// length byte and 8-bit Mac OS Roman, line types give their dashes to the dash table (30), and the
// container is the 2017 one (u64 sizes, 0x48-byte record headers, uncompressed, a 0x8b8-byte
// settings block). Measured on one public drawing that Vectorworks 2022 exported for 2017 and for
// 2021 (base-sheet-2021.vwx against base-sheet-2017.vwx, records paired by GUID); see write2017.check.ts
// and FORMAT.md §1.6 for what matches, what differs and what is not written back.

import { readContainer } from "./container.ts";
import { setU16, setU32, setU64, u16, u32 } from "./bytes.ts";
import { sizeField } from "./fileSize.ts";
import { macRoman, macRomanBytes } from "./legacyDoc.ts";
import { guidOf } from "./legacy.ts";

/** where the 2018+ record header ends and its body begins (0x50), and the 2017 one (0x48: the GUID's end) */
const HEAD_NEW = 0x50;
const HEAD_OLD = 0x48;
const TYPE_AT = 0x19;
/** the record's GUID (16 bytes, at +0x38 in both layouts) */
const GUID_AT = 0x38;
/** the owner pointer (u64) at +0x26 in both layouts: a 2017 terminator's body is it */
const OWNER_AT = 0x26;
const TERMINATOR = 0;
/** the fixed part of the container's header, then the settings block (0x8b8 bytes in a 2017 file) */
const FIXED_HEAD = 0x94;
const SETTINGS_2017 = 0x8b8;
const SETTINGS_AT = 0x94;
/** the format number of Vectorworks 2017 files, and the stamp they name it with ("VectorWorks 191") */
const FORMAT_2017 = 191;
const STAMP_AT = 0x0e;
const STAMP_END = 0x20;
const FORMAT_AT = 0x36;
/** the header's fixed part is copied up to here; a 2017 file's build words (0x60 to 0x90) are zero */
const BUILD_AT = 0x60;
const BUILD_END = 0x90;

/** where 2018+ has the u32 material slot in a drawn object's body (record +0x88) */
const SLOT_AT = 0x38;
const SLOT = 4;

/** What the writer did that the caller should hear about: records and text it could not keep as they were. */
export interface Write2017Report {
  /** the notes, as plain sentences without a full stop (the yearExport.ts style) */
  readonly notes: string[];
  /** records a 2017 file doesn't have, dropped, by type */
  readonly dropped: Map<number, number>;
  /** records whose type the 2017 layout is not measured for, kept with their 2021 bodies, by type */
  readonly kept: Map<number, number>;
}

/** A new report for one write. */
export function write2017Report(): Write2017Report {
  return { notes: [], dropped: new Map(), kept: new Map() };
}

/** The drawing context a body's conversion can use: the notes to add to. */
export interface Write2017Context {
  readonly report: Write2017Report;
}

const bump = (m: Map<number, number>, key: number): void => void m.set(key, (m.get(key) ?? 0) + 1);

/** `body` with `count` bytes from `at` taken out. */
function without(body: Uint8Array, at: number, count: number): Uint8Array {
  const out = new Uint8Array(body.length - count);
  out.set(body.subarray(0, at), 0);
  out.set(body.subarray(at + count), at);
  return out;
}

/** `body` with the u32 material slot (zero in 2018+) taken out of its drawn-object place at +0x38. */
function dropSlot(body: Uint8Array): Uint8Array | null {
  return body.length >= SLOT_AT + SLOT ? without(body, SLOT_AT, SLOT) : null;
}

/** An 8-bit text slot of `size` bytes: a length byte, then the characters, cut to fit (zero-filled). */
function textSlot(out: Uint8Array, at: number, size: number, s: string, ctx: Write2017Context, what: string): void {
  const bytes = macRomanBytes(s);
  const n = Math.min(bytes.length, size - 1);
  if (n < bytes.length) note(ctx, `${what} is cut to ${n} characters`);
  if (macRoman(bytes) !== s) note(ctx, `${what} has characters Mac OS Roman does not have`);
  out[at] = n;
  out.set(bytes.subarray(0, n), at + 1);
}

/** Adds a note once. */
function note(ctx: Write2017Context, text: string): void {
  if (!ctx.report.notes.includes(text)) ctx.report.notes.push(text);
}

/** The UTF-16 text zero-ended at `at`, at most `max` bytes long (2018+ slots). */
function utf16At(body: Uint8Array, at: number, max: number): string {
  let s = "";
  for (let p = at; p + 1 < at + max && p + 1 < body.length; p += 2) {
    const c = u16(body, p);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

/** The length-prefixed UTF-16 text at `at` (a u32 byte length, then the bytes), and the position after it. */
function lengthUtf16At(body: Uint8Array, at: number): { s: string; next: number } {
  if (at + 4 > body.length) return { s: "", next: body.length };
  const n = u32(body, at);
  let s = "";
  for (let p = at + 4; p + 1 < at + 4 + n && p + 1 < body.length; p += 2) s += String.fromCharCode(u16(body, p));
  return { s, next: at + 4 + n };
}

// ---- layers (31) ---------------------------------------------------------------------------------

const LAYER_OLD = 742;
/** the 2017 name slot: a 52-byte slot at +0x7c after four zero bytes, and the sheet title's 128-byte slot at +0x266 */
const LAYER_NAME_GAP = 0x78;
const LAYER_NAME = 0x7c;
const LAYER_AFTER_NAME = 0xb0;
const LAYER_TITLE = 0x266;
const LAYER_TITLE_SIZE = 128;
/** the 2018+ layer's fixed part ends and its strings start (record +0x292), after 16 zero bytes */
const LAYER_STRINGS = 0x242;
/** where a 2018+ layer's fixed part ends (before the zero bytes and the strings) */
const LAYER_FIXED_END = 0x232;

/** A 2018+ layer as the 2017 one (742 bytes): inverse of legacyLate.ts layerBody. */
function layerOld(body: Uint8Array, ctx: Write2017Context): Uint8Array {
  const out = new Uint8Array(LAYER_OLD);
  out.set(body.subarray(0, SLOT_AT), 0);
  out.set(body.subarray(SLOT_AT + SLOT, LAYER_NAME_GAP + SLOT), SLOT_AT);
  const name = lengthUtf16At(body, LAYER_STRINGS);
  const title = lengthUtf16At(body, name.next);
  out.set(body.subarray(LAYER_NAME_GAP + SLOT, LAYER_FIXED_END), LAYER_AFTER_NAME);
  textSlot(out, LAYER_NAME, LAYER_AFTER_NAME - LAYER_NAME, name.s, ctx, "a layer's name");
  textSlot(out, LAYER_TITLE, LAYER_TITLE_SIZE, title.s, ctx, "a sheet title");
  return out;
}

// ---- record formats (47) -------------------------------------------------------------------------

const FORMAT_HEAD = 16;
const FIELD_OLD = 70;
const FIELD_NEW = 136;

/** A record format as 2017's: its 16-byte head, then 70-byte fields (2018+ has 136, the name in UTF-16). */
function formatOld(body: Uint8Array, ctx: Write2017Context): Uint8Array {
  const n = Math.min(u16(body, 0), Math.floor((body.length - FORMAT_HEAD) / FIELD_NEW));
  const out = new Uint8Array(FORMAT_HEAD + FIELD_OLD * n);
  out.set(body.subarray(0, FORMAT_HEAD), 0);
  setU16(out, 0, n);
  for (let i = 0; i < n; i++) {
    const src = FORMAT_HEAD + FIELD_NEW * i;
    const dst = FORMAT_HEAD + FIELD_OLD * i;
    out.set(body.subarray(src, src + 4), dst);
    out.set(body.subarray(src + 6, src + 8), dst + 4);
    const name = utf16At(body, src + 8, FIELD_NEW - 8);
    textSlot(out, dst + 6, FIELD_OLD - 6, name, ctx, "a record format's field name");
  }
  return out;
}

// ---- name table (55) -----------------------------------------------------------------------------

/** 2017's name table: a u32 count at +0x08, then 68-byte entries (a u32 index, then the 64-byte slot of the name) from +0x50. */
const NT_COUNT = 0x08;
const NT_FIRST = 0x50;
const NT_ENTRY = 68;

/** A 2018+ name table as 2017's: 68-byte entries, the same first 8 bytes. Lists whatever the table holds. */
function nameTableOld(body: Uint8Array, ctx: Write2017Context): Uint8Array {
  const all: { index: number; name: string }[] = [];
  for (let at = 0x0c, k = 0; k < u32(body, NT_COUNT); k++) {
    const index = u32(body, at);
    const next = at + 8 + u32(body, at + 4);
    all.push({ index, name: utf16At(body, at + 8, next - at - 8) });
    at = next;
  }
  // the empty name at index 0 (2018+ has it; 2017's tables never do) has no 68-byte entry to be in
  const entries = all.filter((e) => e.name.length > 0);
  const out = new Uint8Array(NT_FIRST + NT_ENTRY * entries.length);
  out.set(body.subarray(0, 8), 0);
  setU32(out, NT_COUNT, entries.length);
  entries.forEach((e, k) => {
    const at = NT_FIRST + NT_ENTRY * k;
    setU32(out, at, e.index);
    textSlot(out, at + 4, NT_ENTRY - 4, e.name, ctx, "a name in the name table");
  });
  return out;
}

// ---- fonts (74) ----------------------------------------------------------------------------------

const FONT_NEW = 518;
const FONT_OLD = 262;

/** The font list with 262-byte entries (u16 0, u16 id, a length byte and 8-bit name) as 2018+ has them. */
function fontsOld(body: Uint8Array, ctx: Write2017Context): Uint8Array {
  const n = u16(body, 0);
  const out = new Uint8Array(2 + FONT_OLD * n);
  setU16(out, 0, n);
  for (let i = 0; i < n; i++) {
    const src = 2 + FONT_NEW * i;
    const dst = 2 + FONT_OLD * i;
    setU16(out, dst + 2, u16(body, src + 2));
    textSlot(out, dst + 4, FONT_OLD - 4, utf16At(body, src + 4, 512), ctx, "a font's name");
    // the byte after the name's slot is 1 in every 2017 entry (measured on the three fonts of the sample)
    out[dst + 260] = 1;
  }
  return out;
}

// ---- viewports (122), dimensions (63) ------------------------------------------------------------

/** a 2018+ viewport: the names' 128-byte slots at +0xe0 and +0x160; 2017's are 64-byte 8-bit slots at +0xdc and +0x11c */
const VIEW_SLOTS = 0xdc;
const VIEW_SLOT = 64;
const VIEW_NEW_SLOTS = VIEW_SLOTS + SLOT;

function viewportOld(body: Uint8Array, ctx: Write2017Context): Uint8Array | null {
  const at2018 = VIEW_NEW_SLOTS + 2 * 2 * VIEW_SLOT;
  if (body.length < at2018 + 0) return null;
  const out = new Uint8Array(body.length - SLOT - 2 * VIEW_SLOT);
  out.set(body.subarray(0, SLOT_AT), 0);
  out.set(body.subarray(SLOT_AT + SLOT, VIEW_NEW_SLOTS), SLOT_AT);
  textSlot(out, VIEW_SLOTS, VIEW_SLOT, utf16At(body, VIEW_NEW_SLOTS, 2 * VIEW_SLOT), ctx, "a viewport's name");
  textSlot(out, VIEW_SLOTS + VIEW_SLOT, VIEW_SLOT, utf16At(body, VIEW_NEW_SLOTS + 2 * VIEW_SLOT, 2 * VIEW_SLOT), ctx, "a viewport's second name");
  out.set(body.subarray(at2018), VIEW_SLOTS + 2 * VIEW_SLOT);
  return out;
}

const DIM_NEW = 768;
const DIM_OLD = 524;

/** A dimension of the one size measured, as 2017's 524 bytes: the inverse of legacyLate.ts dimensionBody. */
function dimensionOld(body: Uint8Array, ctx: Write2017Context): Uint8Array | null {
  if (body.length !== DIM_NEW) return null;
  const out = new Uint8Array(DIM_OLD);
  out.set(body.subarray(0, SLOT_AT), 0);
  out.set(body.subarray(SLOT_AT + SLOT, 0xea), SLOT_AT);
  textSlot(out, 0xe6, 64, utf16At(body, 0x10a, 128), ctx, "a dimension's leader");
  textSlot(out, 0x126, 64, utf16At(body, 0x18a, 112), ctx, "a dimension's trailer");
  out.set(body.subarray(0x1fa, 0x212), 0x166);
  textSlot(out, 0x17e, 64, utf16At(body, 0x212, 128), ctx, "a dimension's third text");
  out.set(body.subarray(0x292, 0x292 + (DIM_OLD - 0x1be)), 0x1be);
  return out;
}

// ---- meshes (41), 3D bodies (114), slabs (71), symbol definitions (16), plug-ins (86) ------------

/** a mesh face: its count moves from just before its vertex numbers to +0x3a (2018+ has it at +0x7c, after the points) */
const FACE_VERTICES = 0x78;

function meshFaceOld(body: Uint8Array): Uint8Array | null {
  if (body.length < FACE_VERTICES + SLOT + 2) return null;
  // 2018+ (legacyLate.ts meshFaceBody): the count's first two bytes at +0x3c, the points from +0x40, the count's others at +0x7c
  const out = new Uint8Array(body.length - 6);
  out.set(body.subarray(0, SLOT_AT), 0);
  out.set(body.subarray(SLOT_AT + SLOT, SLOT_AT + SLOT + 2), SLOT_AT);
  out.set(body.subarray(FACE_VERTICES + SLOT, FACE_VERTICES + SLOT + 2), SLOT_AT + 2);
  out.set(body.subarray(SLOT_AT + 2 * SLOT, FACE_VERTICES + SLOT), SLOT_AT + 4);
  out.set(body.subarray(FACE_VERTICES + SLOT + 2), FACE_VERTICES);
  return out;
}

/** a 3D body loses the ten bytes 2018+ puts at its start */
const BODY_HEAD = 10;

/** a slab of the one size measured: 2018+'s slot and two zero bytes at its end, taken out */
const SLAB_NEW = 190;

/**
 * A style's component list (69), one block: 286 bytes in 2021, 216 in 2017 (the inverse of legacyLate.ts's
 * componentsBody). The 2021 bytes at +34, +42, +70 to +129, +134 to +143, +197 and +235 are not kept, and 2017's
 * +127 and +165 (2021's +197 and +235) are zero; 2017 keeps 2021's +130 to +132 at +70 to +72 and its +144 to +196 and
 * +198 to +285 at +74 to +126 and +128 to +215. Measured on three components (FORMAT §1.3).
 */
function componentOld(body: Uint8Array): Uint8Array {
  const out = new Uint8Array(216);
  out.set(body.subarray(0, 70), 0);
  out.set(body.subarray(130, 133), 70);
  out.set(body.subarray(144, 197), 74);
  out.set(body.subarray(198, 286), 128);
  out[34] = 0;
  out[42] = 0;
  out[127] = 0;
  out[165] = 0;
  return out;
}

/** A style's list (102, 107, 127): 74 bytes in 2021 and 78 in 2017, which hold 64 64 00 00 at +38 (one pair each, three styles). */
function styleOld(body: Uint8Array): Uint8Array {
  const out = new Uint8Array(78);
  out.set(body.subarray(0, 38), 0);
  out.set([0x64, 0x64, 0, 0], 38);
  out.set(body.subarray(38, 74), 42);
  return out;
}

function slabOld(body: Uint8Array): Uint8Array | null {
  if (body.length !== SLAB_NEW) return null;
  return without(without(body, body.length - 2, 2), SLOT_AT, SLOT);
}

/** a symbol definition: the slot out, and the four bytes 2018+ adds at its end (for the 258-byte size) */
function symbolDefinitionOld(body: Uint8Array): Uint8Array | null {
  const slot = dropSlot(body);
  if (!slot) return null;
  return body.length === 266 ? slot.subarray(0, slot.length - 4) : slot;
}

/** a plug-in object: the slot out, and the four bytes 2018+ puts before its last four (for the 272-byte size) */
function pluginOld(body: Uint8Array): Uint8Array | null {
  const slot = dropSlot(body);
  if (!slot) return null;
  if (body.length !== 280) return slot;
  return without(slot, slot.length - 8, 4);
}

// ---- line types (96) -----------------------------------------------------------------------------

/** a 2018+ line type (274 bytes): 16 bytes, the dashes (90, in the dash table in 2017), then two bytes after them */
const LINE_TYPE_NEW = 274;
const LINE_TYPE_OLD = 18;
const DASH_DATA = 90;
const DASH_ENTRY = 324;
const DASH_NAME = 260;
/** the dash table's trailer after its entries (measured on the one table of one line type) */
const DASH_TRAILER = 24;

/** A 2018+ line type as 2017's 18 bytes: its first 16 and the two bytes after its dashes. */
function lineTypeOld(body: Uint8Array): Uint8Array | null {
  if (body.length !== LINE_TYPE_NEW) return null;
  const out = new Uint8Array(LINE_TYPE_OLD);
  out.set(body.subarray(0, 16), 0);
  out.set(body.subarray(16 + DASH_DATA, 16 + DASH_DATA + 2), 16);
  return out;
}

/**
 * The dash table (30) of a drawing's line types: a u16 count, then 324-byte entries (the 90 bytes of
 * dashes from the line type, zeros, the name's slot at +260), then the trailer. `lines` are the
 * 2018+ line type bodies with their names; the table is in their order.
 */
export function dashTableOld(lines: readonly { readonly name: string; readonly body: Uint8Array }[], ctx: Write2017Context): Uint8Array {
  const out = new Uint8Array(2 + DASH_ENTRY * lines.length + DASH_TRAILER);
  setU16(out, 0, lines.length);
  lines.forEach((l, k) => {
    const at = 2 + DASH_ENTRY * k;
    out.set(l.body.subarray(16, 16 + DASH_DATA), at);
    textSlot(out, at + DASH_NAME, DASH_ENTRY - DASH_NAME, l.name, ctx, "a line type's name");
  });
  return out;
}

// ---- the dispatcher ------------------------------------------------------------------------------

/** Types whose 2018+ bodies are 2017's as they are (every pair identical; see write2017.check.ts). */
const SAME = new Set([2, 9, 17, 27, 28, 33, 44, 70, 76, 79, 80, 91, 94, 100, 112, 119, 123, 124, 125]);
/** Types whose 2018+ bodies lose the material slot at +0x38 (every pair identical once it is taken out). */
const SLOTTED = new Set([3, 4, 5, 6, 11, 21, 24, 40, 54, 57, 65, 78, 84, 92, 111]);
/** a text's six bytes at 2017 body +0xa4 hold a session pointer in the 2018+ file and are zero in 2017's (every pair, measured) */
const TEXT_POINTER = 0xa4;
const TEXT_POINTER_SIZE = 6;
/** Types the measured drawing doesn't hold, slotted at the one size 2013 and 2016 files give them (legacyLate.ts SLOTTED_AT). */
const SLOTTED_AT: Readonly<Record<number, number>> = { 13: 120, 15: 196, 34: 272, 81: 316 };

/**
 * The 2017 body (from +0x48) of a 2018+ record of type `type` whose body (from +0x50) is `body`:
 * the inverse of legacyLate.ts's lateBody. Null to drop the record (its body doesn't have the one
 * size or shape 2017 holds), undefined for a type the 2017 layout is not measured for (the caller
 * keeps those as they are, and says so). Record data (48) and the record types 2017 lacks are
 * left to the caller.
 */
export function bodyFor2017(type: number, body: Uint8Array, ctx: Write2017Context): Uint8Array | null | undefined {
  // a terminator's 2017 body is its owner pointer (header +0x26), which only its header holds: recordsFor2017 makes it
  if (type === TERMINATOR) return undefined;
  if (SAME.has(type)) return body;
  if (type === 10) {
    const out = dropSlot(body);
    out?.fill(0, TEXT_POINTER, TEXT_POINTER + TEXT_POINTER_SIZE);
    return out;
  }
  if (SLOTTED.has(type)) return dropSlot(body);
  // a light has no material slot in 2018+ (316 bytes, as legacyLate.ts's lateBody reads it): kept as it is
  if (type === 81) return body.length === SLOTTED_AT[81] ? body : null;
  if (type in SLOTTED_AT) {
    const size = SLOTTED_AT[type];
    return body.length === size + SLOT ? without(body, SLOT_AT, SLOT) : null;
  }
  switch (type) {
    case 31:
      return body.length >= LAYER_STRINGS + 4 ? layerOld(body, ctx) : null;
    case 55:
      return nameTableOld(body, ctx);
    case 47:
      return formatOld(body, ctx);
    case 74:
      return fontsOld(body, ctx);
    case 16:
      return symbolDefinitionOld(body);
    case 86:
      return pluginOld(body);
    case 122:
      return viewportOld(body, ctx);
    case 63:
      return dimensionOld(body, ctx);
    case 41:
      return meshFaceOld(body);
    case 114:
      return body.length >= BODY_HEAD ? body.subarray(BODY_HEAD) : null;
    case 71:
      return slabOld(body);
    case 69:
      return body.length === 286 && body[0] === 1 && body[1] === 0 ? componentOld(body) : undefined;
    case 102:
    case 107:
    case 127:
      return body.length === 74 ? styleOld(body) : undefined;
    case 77:
      // 164 bytes in 2021, 132 in 2017: the 32 bytes at +32 are not 2017's (ten pairs, FORMAT §1.3)
      return body.length === 164 ? without(body, 32, 32) : undefined;
    case 26:
      // 164 bytes in 2021, 100 in 2017: the 64 bytes at the end are zeros the 2017 layout doesn't keep (two pairs)
      return body.length === 164 ? body.slice(0, 100) : undefined;
    case 96:
      return lineTypeOld(body);
    default:
      return undefined;
  }
}

// ---- records and the container --------------------------------------------------------------------

const u64At = (b: Uint8Array, p: number) => Number(new DataView(b.buffer, b.byteOffset).getBigUint64(p, true));

/**
 * The 2018+ records (0x50-byte headers) as 2017's (0x48-byte headers, the GUID's end): each body
 * through bodyFor2017, the dash table (30) made from the line types and put where the 2017 file
 * keeps it (after the line types), and the records 2017 doesn't have dropped and counted. A record
 * whose type isn't measured for 2017 keeps its 2018+ body (counted in the report, not the output's
 * correctness). Returns the records as 2017 ones, the record stream's bytes are their concatenation.
 */
export function recordsFor2017(records: readonly Uint8Array[], report: Write2017Report = write2017Report()): Uint8Array[] {
  const ctx: Write2017Context = { report };
  const out: Uint8Array[] = [];
  const lines: { name: string; body: Uint8Array }[] = [];
  let dashAt = -1;
  // the name table's names by index (a line type's name is its record header's name index)
  const names = nameMap(records);
  for (const rec of records) {
    const type = rec[TYPE_AT];
    const body = rec.subarray(HEAD_NEW);
    // a terminator's body is its owner pointer (+0x26) in 2017 (zeros in 2018+; measured on all 4209 terminators)
    let made = type === TERMINATOR ? rec.slice(OWNER_AT, OWNER_AT + 8) : bodyFor2017(type, body, ctx);
    if (made === undefined) {
      bump(report.kept, type);
      made = body;
    } else if (made === null) {
      bump(report.dropped, type);
      continue;
    }
    if (type === 96) {
      lines.push({ name: names.get(u16(rec, 0x1a)) ?? "", body });
      if (dashAt < 0) dashAt = out.length + 1;
    }
    const head = rec.slice(0, HEAD_OLD);
    const wide = new Uint8Array(HEAD_OLD + made.length);
    wide.set(head, 0);
    wide.set(made, HEAD_OLD);
    setU64(wide, 0, BigInt(wide.length));
    out.push(wide);
  }
  if (lines.length > 0 && dashAt >= 0) {
    const table = dashTableOld(lines, ctx);
    const rec = new Uint8Array(HEAD_OLD + table.length);
    rec.set(table, HEAD_OLD);
    setU64(rec, 0, BigInt(rec.length));
    rec[TYPE_AT] = 30;
    // a GUID made from the line type before it (2018+ has no dash table, so none is known)
    rec.set(guidOf(dashAt, out[dashAt - 1].subarray(0, HEAD_OLD)), GUID_AT);
    out.splice(dashAt, 0, rec);
  }
  return out;
}

/** The names of the drawing's name table (55) by index, read from its 2018+ body. */
function nameMap(records: readonly Uint8Array[]): Map<number, string> {
  const names = new Map<number, string>();
  const table = records.find((r) => r[TYPE_AT] === 55);
  if (!table) return names;
  const body = table.subarray(HEAD_NEW);
  const n = u32(body, NT_COUNT);
  for (let at = 0x0c, k = 0; k < n && at + 8 <= body.length; k++) {
    const index = u32(body, at);
    const next = at + 8 + u32(body, at + 4);
    names.set(index, utf16At(body, at + 8, next - at - 8));
    at = next;
  }
  return names;
}

/** The 2017 container header for a drawing whose 2018+ header is `header`: the fixed part as 2017 saves it and the settings block cut to 0x8b8. */
export function headerFor2017(header: Uint8Array): Uint8Array {
  const out = new Uint8Array(FIXED_HEAD + SETTINGS_2017);
  out.set(header.subarray(0, Math.min(header.length, FIXED_HEAD)), 0);
  out.set(header.subarray(SETTINGS_AT, SETTINGS_AT + SETTINGS_2017), SETTINGS_AT);
  out.fill(0, STAMP_AT, STAMP_END);
  const stamp = `VectorWorks ${FORMAT_2017}`;
  for (let i = 0; i < stamp.length; i++) out[STAMP_AT + i] = stamp.charCodeAt(i);
  out[FORMAT_AT] = FORMAT_2017 >> 8;
  out[FORMAT_AT + 1] = FORMAT_2017 & 0xff;
  out.fill(0, BUILD_AT, BUILD_END);
  // the settings block's length (u32 BE at +0x00) and its offset (u32 BE at +0x08), its own length (u32 LE at +0x94), and zero words between
  const view = new DataView(out.buffer);
  view.setUint32(0, SETTINGS_2017);
  out.fill(0, 4, 8);
  view.setUint32(8, FIXED_HEAD);
  setU32(out, SETTINGS_AT, SETTINGS_2017);
  out.fill(0, 0x90, 0x94);
  return out;
}

/**
 * A .vwx in the 2021 layout (or a 2018+ one) as Vectorworks 2017 saves it: the 2017 container
 * header, the records of recordsFor2017, uncompressed. `notes` says what was dropped, kept or cut
 * (plain sentences without a full stop). Throws when the file isn't a Rodeo-readable drawing.
 */
export function writeFor2017(bytes: Uint8Array): { bytes: Uint8Array; notes: string[] } {
  const c = readContainer(bytes);
  const records = cut(c.raw);
  const report = write2017Report();
  const made = recordsFor2017(records, report);
  const header = headerFor2017(c.header);
  let total = header.length;
  for (const r of made) total += r.length;
  const out = new Uint8Array(total);
  out.set(header, 0);
  let at = header.length;
  for (const r of made) {
    out.set(r, at);
    at += r.length;
  }
  // the file's size (u32 BE at +0x54) and the settings block's length (u32 BE at +0x00 is set in the header)
  new DataView(out.buffer).setUint32(0x54, sizeField(total));
  const notes = [...report.notes];
  for (const [type, n] of report.dropped) notes.push(`${n} record${n === 1 ? "" : "s"} of type ${type} ${n === 1 ? "was" : "were"} left out`);
  for (const [type, n] of report.kept) {
    notes.push(`${n} record${n === 1 ? "" : "s"} of type ${type} ${n === 1 ? "keeps its" : "keep their"} layout from the drawing, which Vectorworks 2017 may not read`);
  }
  // the header's settings block is 2017's length, cut from the drawing's own block (its fields aren't mapped to 2017's)
  notes.push("the settings block is cut to Vectorworks 2017's length from the drawing's own, and is not checked against Vectorworks 2017");
  return { bytes: out, notes };
}

/** The record stream `raw` cut into 2018+ records by their u64 sizes. */
function cut(raw: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let p = 0; p < raw.length; ) {
    const size = u64At(raw, p);
    if (size < HEAD_NEW || p + size > raw.length) throw new Error(`the record at +0x${p.toString(16)} doesn't fit the drawing (size 0x${size.toString(16)})`);
    out.push(raw.subarray(p, p + size));
    p += size;
  }
  return out;
}

