// Saving for Vectorworks 2018 and 2019: the 2021-layout records (0x50-byte headers, the layout the
// year steps of yearExport.ts start from) turned into the uncompressed 0x48-byte records those years
// save, behind their own container header. The inverse of legacyEarly.ts (earlyBody, earlyNames,
// earlyDashes) and of the 2018+ header legacy.ts gives those records: each type's body is what that
// reader makes of it, run backwards. FORMAT.md §1.4 and docs/formats/vwx.md "2018 and 2019" hold what
// was measured. Each rule below names the bytes it changes.
//
// What the years change from 2021's layout:
//   records        0x48-byte headers (the 0x50 header to the end of its GUID); a terminator is 0x50 bytes
//   material slot  no u32 at body +0x38 of a drawn object (dropped: a set material is lost, counted)
//   text           u16 point sizes per style run in 26-byte runs (2021: two f64 and 22 bytes); the
//                  line table and runs sit 4 bytes earlier
//   3D polygons    the corner count sits at +0x3a (2021: at +0x80, just before the corners)
//   hatches        the line count and the ground colour are the other way round
//   3D bodies      no ten leading bytes
//   record data    count 0 and no per-field bytes (2021 keeps one byte per field at +6)
//   components     280-byte blocks (2021: 284)
//   name table     an index list, then the names (2021: index and name together)
//   line types     2018 keeps 18 bytes and the dashes in a dash table (30); 2019 keeps 274 as 2021 does
//   symbols,       the four bytes legacyLate.ts adds to a symbol definition and a plug-in object are
//   plug-ins       taken off again
// Types the 2018 reader leaves out (style lists 102, 107, 127; profile caches 42; a type 128) have no
// 2018 layout worked out, so they are left out with what they hold, as the reader leaves them out.
// A type the reader doesn't convert is kept when it holds other records and left out otherwise.
import { concat, encodeUtf16, f64, readUtf16, setU16, setU32, setU64, u16, u32, u32be, u64 } from "./bytes.ts";
import { readContainer } from "./container.ts";
import { sizeField } from "./fileSize.ts";
import { guidOf } from "./legacy.ts";
import { headerForYear } from "./yearExport.ts";

/** the 2021-layout record header (u64 size, the 0x50-byte header with its last eight bytes) and the 2018/2019 one */
const HEAD = 0x50;
const HEAD_OLD = 0x48;
const TERMINATOR = 0;
const TYPE_AT = 0x19;
/** the next-sibling mark a record that is not last in its list keeps (the constant 2018 and 2019 files write) */
const MARK = 0x05792ca4n;

/** the settings block each year's header carries: a 2018 save and its export 0x9c0, a 2019 save 0x9d4 */
export const SETTINGS_LEN: Readonly<Record<number, number>> = { 2018: 0x9c0, 2019: 0x9d4 };
/** where the settings block starts, after the fixed part of the header */
const SETTINGS = 0x94;

const SLOT_AT = 0x38;
const SLOT = 4;
/** types kept as they are (legacyEarly.ts SAME) */
const SAME = new Set([2, 9, 17, 26, 27, 28, 33, 39, 44, 47, 49, 59, 61, 62, 70, 74, 76, 77, 79, 80, 91, 93, 94, 97, 100, 106, 108, 109, 112, 115, 119, 120, 121, 123, 124, 125]);
/** types without their material slot (legacyEarly.ts SLOTTED) */
const SLOTTED = new Set([3, 4, 5, 6, 11, 14, 18, 21, 24, 31, 40, 51, 54, 56, 57, 60, 65, 71, 78, 84, 92, 111, 122]);
/** types the reader leaves out (legacyEarly.ts LEFT_OUT) */
const LEFT_OUT = new Set([30, 42, 102, 107, 127, 128]);
/** types the reader takes through lateBody at one size (legacyLate.ts SLOTTED_AT): the 2018 body's size */
const SLOTTED_AT: Readonly<Record<number, number>> = { 13: 120, 15: 196, 34: 272, 81: 316 };
const LINE_TYPE_NEW = 274;
const LINE_TYPE_OLD = 18;
/** the dashes at the start of a dash table entry, and of a 274-byte line type after its first 16 bytes */
const DASH_DATA = 90;
const DASH_ENTRY = 268;
const COMP_HEAD = 2;
const COMP_OLD = 280;
const COMP_NEW = 284;
const DIM_NEW = 768;
const TEXT_LINES = 0xac;
const TEXT_RUNS = 0xae;
const TEXT_TABLE = 0xb4;
const RUN = 26;
const POLY_COUNT = 0x3a;
const POLY_CORNERS = 0x7c;
const FACE_VERTICES = 0x78;
const BODY_HEAD = 10;
const SYMBOL_DEF_SIZE = 258;
const PLUGIN_SIZE = 272;
/** the four bytes legacyLate.ts adds: at the end of a symbol definition, and before a plug-in object's last four */
const LATER_FIELD = [1, 0, 1, 0];

/** What a conversion left out or could not write, for the notes. */
export interface Early2018Report {
  /** records of each type left out with what they hold (or as the reader leaves them out) */
  left: Map<number, number>;
  /** records of each type whose body isn't laid out as the year's rule expects (left out) */
  unfit: Map<number, number>;
  /** records whose material slot was set (the year has no slot for it) */
  slots: number;
  /** line types written, and dash tables (2018 only) */
  lineTypes: number;
  tables: number;
}

const newReport = (): Early2018Report => ({ left: new Map(), unfit: new Map(), slots: 0, lineTypes: 0, tables: 0 });
const bump = (m: Map<number, number>, k: number): void => void m.set(k, (m.get(k) ?? 0) + 1);

/** `b` with `count` bytes at `at` taken out. */
function without(b: Uint8Array, at: number, count: number): Uint8Array {
  const out = new Uint8Array(b.length - count);
  out.set(b.subarray(0, at), 0);
  out.set(b.subarray(at + count), at);
  return out;
}

/** `b` with its material slot (4 bytes at +0x38) taken off, or null when it is too short to have one. */
function unslot(b: Uint8Array): Uint8Array | null {
  return b.length >= SLOT_AT + SLOT ? without(b, SLOT_AT, SLOT) : null;
}

/** A copy of `b` with its u16 at `at` set to `v`. */
function withU16(b: Uint8Array, at: number, v: number): Uint8Array {
  const out = b.slice();
  setU16(out, at, v);
  return out;
}

/** The entries of a 2021 name table (index, then name, from +0x0c), or null when they don't read to its end. */
export function namesOf(table: Uint8Array): { index: number; name: string }[] | null {
  if (table.length < 0x0c) return null;
  const count = u32(table, 8);
  const out: { index: number; name: string }[] = [];
  let at = 0x0c;
  for (let k = 0; k < count; k++) {
    if (at + 8 > table.length) return null;
    const len = u32(table, at + 4);
    if (len % 2 !== 0 || at + 8 + len > table.length) return null;
    out.push({ index: u32(table, at), name: readUtf16(table, at + 8, len) });
    at += 8 + len;
  }
  return at === table.length ? out : null;
}

/**
 * A 2021 name table as 2018's: the first eight bytes kept, the count, twelve zero bytes, an index
 * list of 12-byte entries (the index, then eight zero bytes), four zero bytes, then the names in
 * order, each a u32 length and UTF-16 (legacyEarly.ts earlyNames reads it).
 */
function nameTableBack(c: Uint8Array): Uint8Array | null {
  const entries = namesOf(c);
  if (!entries) return null;
  const names = entries.map((e) => encodeUtf16(e.name));
  const out = new Uint8Array(0x18 + 12 * entries.length + 4 + names.reduce((n, b) => n + 4 + b.length, 0));
  out.set(c.subarray(0, 8), 0);
  setU32(out, 8, entries.length);
  entries.forEach((e, k) => setU32(out, 0x18 + 12 * k, e.index));
  let at = 0x18 + 12 * entries.length + 4;
  for (const b of names) {
    setU32(out, at, b.length);
    out.set(b, at + 4);
    at += 4 + b.length;
  }
  return out;
}

/**
 * A 2021 text's 2018 body (legacyEarly.ts textBody run backwards): each run's two point sizes
 * (f64 in 2021) rounded to the u16 2018 keeps, its 22 other bytes after them, 26 bytes a run, and
 * the material slot taken off.
 */
function textBack(c: Uint8Array): Uint8Array | null {
  const lines = u16(c, TEXT_LINES + SLOT);
  const runs = u16(c, TEXT_RUNS + SLOT);
  const table = TEXT_TABLE + SLOT;
  const at = table + 2 * Math.max(0, lines - 1);
  const big = RUN + 12;
  if (c.length < table || at + big * runs > c.length) return null;
  const out = new Uint8Array(c.length - SLOT - 12 * runs);
  out.set(c.subarray(0, SLOT_AT), 0);
  out.set(c.subarray(SLOT_AT + SLOT, at), SLOT_AT);
  let to = at - SLOT;
  for (let k = 0; k < runs; k++) {
    const from = at + big * k;
    setU16(out, to, Math.round(f64(c, from)));
    setU16(out, to + 2, Math.round(f64(c, from + 8)));
    out.set(c.subarray(from + 16, from + big), to + 4);
    to += RUN;
  }
  out.set(c.subarray(at + big * runs), to);
  return out;
}

/** A 2021 component list (u16 count, 284-byte blocks) as 2018's (280-byte blocks; the blocks' fields move back). */
function componentsBack(c: Uint8Array): Uint8Array | null {
  if (c.length < COMP_HEAD) return null;
  const n = (c.length - COMP_HEAD) / COMP_NEW;
  if (!Number.isInteger(n) || u16(c, 0) !== n) return null;
  const out = new Uint8Array(COMP_HEAD + COMP_OLD * n);
  out.set(c.subarray(0, COMP_HEAD), 0);
  for (let k = 0; k < n; k++) {
    const s = COMP_HEAD + COMP_NEW * k;
    const d = COMP_HEAD + COMP_OLD * k;
    out.set(c.subarray(s, s + 0x80), d);
    out.set(c.subarray(s + 0x80, s + 0x82), d + 0x86);
    out.set(c.subarray(s + 0x82, s + 0x88), d + 0x80);
    out.set(c.subarray(s + 0x8c, s + COMP_NEW), d + 0x88);
  }
  return out;
}

/** A 2021 3D polygon's 2018 body: the corner count back at +0x3a, and the material slot taken off. */
function polygonBack(c: Uint8Array): Uint8Array | null {
  if (c.length < POLY_CORNERS + SLOT + 2) return null;
  const out = new Uint8Array(c.length - SLOT - 2);
  out.set(c.subarray(0, SLOT_AT), 0);
  out.set(c.subarray(SLOT_AT + SLOT, SLOT_AT + SLOT + 2), SLOT_AT);
  setU16(out, POLY_COUNT, u16(c, POLY_CORNERS + SLOT));
  out.set(c.subarray(SLOT_AT + SLOT + 4, POLY_CORNERS + SLOT), POLY_COUNT + 2);
  out.set(c.subarray(POLY_CORNERS + SLOT + 2), POLY_CORNERS);
  return out;
}

/** A 2021 mesh face's 2018 body (lateBody's meshFaceBody run backwards): the count back before the vertices, the slot off. */
function meshFaceBack(c: Uint8Array): Uint8Array | null {
  if (c.length < FACE_VERTICES + SLOT + 2) return null;
  const out = new Uint8Array(c.length - 6);
  out.set(c.subarray(0, SLOT_AT), 0);
  out.set(c.subarray(SLOT_AT + SLOT, SLOT_AT + SLOT + 2), SLOT_AT);
  out.set(c.subarray(FACE_VERTICES + SLOT, FACE_VERTICES + SLOT + 2), SLOT_AT + 2);
  out.set(c.subarray(SLOT_AT + SLOT + 4, FACE_VERTICES + SLOT), SLOT_AT + 4);
  out.set(c.subarray(FACE_VERTICES + SLOT + 2), FACE_VERTICES);
  return out;
}

/** Whether the four bytes lateBody adds are at `at` in `c`. */
function laterAt(c: Uint8Array, at: number): boolean {
  return at + 4 <= c.length && LATER_FIELD.every((v, i) => c[at + i] === v);
}

/**
 * The 2018 body of a record of `type` whose 2021 body is `c` (from +0x50): null to leave the record
 * out, undefined for a type the reader doesn't convert. A 274-byte line type is the 2019 body as it
 * is, and the 18-byte 2018 one (its dashes go to the table; see addDashTable) for 2018.
 */
export function earlyBack(type: number, c: Uint8Array, year: number, report?: Early2018Report): Uint8Array | null | undefined {
  if (SAME.has(type)) return c;
  if (type === 96) {
    if (c.length !== LINE_TYPE_NEW) return null;
    if (year === 2019) return c;
    const out = new Uint8Array(LINE_TYPE_OLD);
    out.set(c.subarray(0, 16), 0);
    out.set(c.subarray(16 + DASH_DATA, 16 + DASH_DATA + 2), 16);
    return out;
  }
  if (LEFT_OUT.has(type)) return null;
  if (SLOTTED.has(type)) {
    if (report && c.length >= SLOT_AT + SLOT && u32(c, SLOT_AT) !== 0) report.slots++;
    return unslot(c);
  }
  // a light's 2021 body is 316 bytes with no slot (the 396-byte light records of FORMAT.md); lateBody reads 316 back
  if (type === 81) return c.length === SLOTTED_AT[81] ? c : null;
  if (type in SLOTTED_AT) return c.length === SLOTTED_AT[type] + SLOT ? unslot(c) : null;
  if (type === 41) return meshFaceBack(c);
  switch (type) {
    case 48: {
      // record data: count 0 in 2018, its per-field bytes (one per field, at +6) taken out
      if (c.length < 6) return null;
      const n = u16(c, 4);
      if (n === 0) return c;
      if (c.length < 6 + n) return null;
      return withU16(without(c, 6, n), 4, 0);
    }
    case 69:
      return componentsBack(c);
    case 63:
      return c.length === DIM_NEW ? unslot(c) : null;
    case 10:
      return textBack(c);
    case 66: {
      // a hatch: the line count (+0x04) and the ground colour (+0x06) the other way round
      if (c.length < 8) return null;
      const out = c.slice();
      setU16(out, 4, u16(c, 6));
      setU16(out, 6, u16(c, 4));
      return out;
    }
    case 114:
      return c.length >= BODY_HEAD ? c.subarray(BODY_HEAD) : null;
    case 25:
      return polygonBack(c);
    case 55:
      return nameTableBack(c);
    case 16:
      if (c.length === SYMBOL_DEF_SIZE + SLOT + 4 && laterAt(c, c.length - 4)) return unslot(without(c, c.length - 4, 4));
      return unslot(c);
    case 86:
      if (c.length === PLUGIN_SIZE + SLOT + 4 && laterAt(c, PLUGIN_SIZE)) return unslot(without(c, PLUGIN_SIZE, 4));
      return unslot(c);
    default:
      return undefined;
  }
}

/** A record of the year's layout: `header`'s first 0x48 bytes, the size, then `body`. */
function recordOf(header: Uint8Array, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEAD_OLD + body.length);
  out.set(header.subarray(0, HEAD_OLD), 0);
  setU64(out, 0, BigInt(out.length));
  out.set(body, HEAD_OLD);
  return out;
}

/**
 * The 2021-layout records `recs` as the year's records. Each body goes through earlyBack; a record
 * left out (null, or a type not converted that holds nothing) is dropped with what it holds, and the
 * list marks are kept as the reader reads them (the record before a dropped last one takes a 0).
 * 2018 gets its dash table (addDashTable). The report counts what was left out.
 */
export function recordsForYear2018or2019(recs: readonly Uint8Array[], year: 2018 | 2019, report: Early2018Report = newReport()): Uint8Array[] {
  const out: Uint8Array[] = [];
  const stack: { owner: bigint; last: Uint8Array | null }[] = [];
  let skipping = 0;
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    const type = rec[TYPE_AT];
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
      bump(report.left, type);
      if (type === TERMINATOR) stack.pop();
      continue;
    }
    const list = stack[stack.length - 1];
    const next = recs[i + 1];
    const nextOwner = next === undefined ? null : u64(next, 0x26);
    // a record with children: the next one opens a list of its own
    const parent = nextOwner !== null && type !== TERMINATOR && !stack.some((e) => e.owner === nextOwner);
    const own = rec.subarray(HEAD);
    let made: Uint8Array | null | undefined = own;
    if (type !== TERMINATOR) made = earlyBack(type, own, year, report);
    // a type the reader doesn't convert: kept as it is when it holds records, else left out
    const unconverted = made === undefined;
    if (unconverted) made = parent ? own : null;
    if (made === null) {
      bump(unconverted || LEFT_OUT.has(type) ? report.left : report.unfit, type);
      if (u64(rec, 0x08) === 0n && list.last) setU64(list.last, 0x08, 0n);
      if (parent) skipping = stack.length;
    } else {
      const wide = recordOf(rec, made as Uint8Array);
      out.push(wide);
      list.last = wide;
    }
    if (type === TERMINATOR) stack.pop();
  }
  if (year === 2018) addDashTable(out, recs, report);
  return out;
}

/**
 * 2018 keeps the line types' dashes in a dash table (30): each 274-byte line type of the 2021
 * drawing goes in it with its 90 dash bytes, its entry 268 bytes long (the rest zero), under its
 * name (the name table, 55, by the line type's name index). The table takes the name table's owner
 * and mark, a new GUID, and sits after the name table. Nothing is written without a name table.
 */
function addDashTable(out: Uint8Array[], recs: readonly Uint8Array[], report: Early2018Report): void {
  const names = new Map<number, string>();
  for (const r of recs) if (r[TYPE_AT] === 55) for (const e of namesOf(r.subarray(HEAD)) ?? []) names.set(e.index, e.name);
  const lines: { entry: Uint8Array; name: string }[] = [];
  for (const r of recs) {
    if (r[TYPE_AT] !== 96 || r.length - HEAD !== LINE_TYPE_NEW) continue;
    const name = names.get(u16(r, 0x1a));
    if (name === undefined) continue;
    const entry = new Uint8Array(DASH_ENTRY);
    entry.set(r.subarray(HEAD + 16, HEAD + 16 + DASH_DATA), 0);
    lines.push({ entry, name });
  }
  const at = out.findIndex((r) => r[TYPE_AT] === 55);
  if (lines.length === 0 || at < 0) return;
  const named = lines.map((l) => encodeUtf16(l.name));
  const body = new Uint8Array(2 + DASH_ENTRY * lines.length + named.reduce((n, b) => n + 4 + b.length, 0));
  setU16(body, 0, lines.length);
  lines.forEach((l, k) => body.set(l.entry, 2 + DASH_ENTRY * k));
  let p = 2 + DASH_ENTRY * lines.length;
  for (const b of named) {
    setU32(body, p, b.length);
    body.set(b, p + 4);
    p += 4 + b.length;
  }
  const head = out[at].subarray(0, HEAD_OLD).slice();
  head[TYPE_AT] = 30;
  // a GUID of its own (the name table's is kept by the name table), and no aux list
  head.set(guidOf(out.length, head.subarray(0, 0x38)), 0x38);
  setU64(head, 0x10, 0n);
  const table = recordOf(head, body);
  // the name table's mark goes to the table; the name table is followed by it, so it is not last
  setU64(table, 0x08, u64(out[at], 0x08));
  setU64(out[at], 0x08, MARK);
  out.splice(at + 1, 0, table);
  report.tables++;
  report.lineTypes += lines.length;
}

/** The 2021-layout records of a drawing as Vectorworks 2019 saves them: 0x48-byte headers, uncompressed. */
export function recordsFor2019(records: Uint8Array[]): Uint8Array[] {
  return recordsForYear2018or2019(records, 2019);
}

/** The 2021-layout records of a drawing as Vectorworks 2018 saves them: 0x48-byte headers, uncompressed. */
export function recordsFor2018(records: Uint8Array[]): Uint8Array[] {
  return recordsForYear2018or2019(records, 2018);
}

/** A record stream cut into its records by their u64 sizes (0x50 headers at least). */
export function cutRecords50(raw: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let p = 0; p < raw.length; ) {
    const size = p + 8 <= raw.length ? Number(u64(raw, p)) : 0;
    if (size < HEAD || p + size > raw.length) throw new Error(`the record at +0x${p.toString(16)} doesn't fit the drawing (size 0x${size.toString(16)})`);
    out.push(raw.subarray(p, p + size));
    p += size;
  }
  return out;
}

/**
 * The header of a 2018 or 2019 file over a body of `bodyLen` bytes: the settings block cut to the
 * year's length (its own length field and the header's both set), the stamp and format number as
 * an export writes them (headerForYear), the BUILD text zeroed, and the file's size at 0x54. The
 * units are where the source's are (they sit before the cut); the rest of the block is the source's
 * first bytes, which Vectorworks' own block differs from in places not measured.
 */
export function headerFor2018or2019(header: Uint8Array, year: 2018 | 2019, bodyLen: number): Uint8Array {
  const len = SETTINGS_LEN[year];
  if (u32be(header, 0) < len) throw new Error(`the settings block is ${u32be(header, 0)} bytes, shorter than the ${year} block (${len})`);
  const out = new Uint8Array(SETTINGS + len);
  out.set(header.subarray(0, SETTINGS), 0);
  out.set(header.subarray(SETTINGS, SETTINGS + len), SETTINGS);
  setU32(out, SETTINGS, len);
  setU32be(out, 0, len);
  const stamped = headerForYear(out, year);
  const size = out.length + bodyLen;
  setU32be(stamped, 0x54, sizeField(size));
  return stamped;
}

/** u32 big-endian at `at`. */
function setU32be(b: Uint8Array, at: number, v: number): void {
  b[at] = (v >>> 24) & 0xff;
  b[at + 1] = (v >>> 16) & 0xff;
  b[at + 2] = (v >>> 8) & 0xff;
  b[at + 3] = v & 0xff;
}

/**
 * `bytes` (a .vwx in any layout Rodeo reads) as Vectorworks 2018 or 2019 saves it: its drawing's
 * records in the year's layout, uncompressed, behind the year's header. The notes say what was
 * left out or lost, in plain sentences without a full stop.
 */
export function writeFor2018or2019(bytes: Uint8Array, year: 2018 | 2019): { bytes: Uint8Array; notes: string[] } {
  const c = readContainer(bytes);
  const report = newReport();
  const body = concat(recordsForYear2018or2019(cutRecords50(c.raw), year, report));
  const header = headerFor2018or2019(c.header, year, body.length);
  const file = new Uint8Array(header.length + body.length);
  file.set(header, 0);
  file.set(body, header.length);
  return { bytes: file, notes: notesFor(report, year) };
}

/** The notes for a conversion's report (plain sentences, no full stop). */
export function notesFor(report: Early2018Report, year: number): string[] {
  const notes: string[] = [];
  const left = [...report.left.values()].reduce((a, b) => a + b, 0);
  if (left > 0) {
    const types = [...report.left.keys()].sort((a, b) => a - b).join(", ");
    notes.push(`${left} record${left === 1 ? " was" : "s were"} left out of Vectorworks ${year} (type ${types}), as Rodeo reads them: no ${year} layout is worked out for them`);
  }
  const unfit = [...report.unfit.values()].reduce((a, b) => a + b, 0);
  if (unfit > 0) notes.push(`${unfit} record${unfit === 1 ? " was" : "s were"} not laid out as Vectorworks ${year} lays them out and ${unfit === 1 ? "was" : "were"} left out`);
  if (report.slots > 0) notes.push(`${report.slots} record${report.slots === 1 ? " had its" : "s had their"} material slot set, which Vectorworks ${year} has no place for`);
  if (report.tables > 0) notes.push(`${report.lineTypes} line type${report.lineTypes === 1 ? "" : "s"} written with ${report.lineTypes === 1 ? "its" : "their"} dashes in a dash table, as Vectorworks ${year} keeps them`);
  return notes;
}
