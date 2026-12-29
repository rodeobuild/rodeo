// Saving for Vectorworks 2010 (VW15, format 153): Rodeo's records (the 2021 layout, as readContainer gives them)
// made the 2010 records legacyOld.ts reads back. It is the inverse of that reader, and the record pipeline is
// write2016.ts's (convertRecords), with the 2010 body converters below in place of the 2013 ones. FORMAT.md §1.1a
// holds what was measured: the 16-byte attribute block, the plan box and what follows it 8 bytes early, the
// 692-byte layers, the 108-byte classes with their visibility at +0x6a, the one-line texts (textBody2010), and the
// line styles as a dash table (30) of numbered entries, "Dash Style-n", with no line type records.
//
// Each inverse, with the reader it undoes:
//   attr10      attributes2010   the 2013 block's 24 bytes as 2010's 16 (style as a signed byte, -n for the line type n)
//   shrink      shiftedBody      the 2013 body with the block made 16 bytes and the rest 8 bytes earlier (lines, polygons,
//                                polylines, arcs, rectangles, rounded rectangles, groups, one-line texts)
//   layer10     layerBody13     the 2013 layer's first 16 bytes and the rest 8 bytes earlier, cut to 692 bytes (sheet layers are left out)
//   class10     classBody13     the class fields at the 2010 offsets, its visibility at +0x6a (2013's +0x6e)
//   dashRecord  lineStyles2010  the dash table: 18 entries at most, each 324 bytes (dashes, then the name at +260)
//
// Symbol instances and plug-in objects are written as groups (11) of copies of their plain shapes, placed by their
// matrix (expandSymbols); the 2010 reader reads a group's shapes as drawn, and not the 15 or 86 that hold them.
// Left out and counted in the notes: the types the 2010 reader doesn't convert (loci, symbol definitions, lights,
// record formats, palette, line markers), multi-line texts, sheet layers, dimensions (2013's writer doesn't write
// them either), symbol instances and plug-in objects with no shape to copy, and any line type past the 18th. A line type's own name is
// not kept, since the file names its dash entries "Dash Style-n" (a name already in that form keeps its number).
// The header is 2010's (format 153, VW15, a settings block of 0x858 bytes), made as the 2013 header is: a measured
// layout, with the build number and the units' place not measured here, so Vectorworks 2010 may not read it.

import { concat, i16, setI16, setU16, setU32, setU32be, setU64, u16, u32, u64 } from "./bytes.ts";
import { sizeField } from "./fileSize.ts";
import { readContainer } from "./container.ts";
import { composeAffine, readInstancePlacement, readPluginMatrix, transformRecord } from "./encode.ts";
import type { Affine } from "./types.ts";
import { buildTree, Rec } from "./records.ts";
import { body13, convertRecords, cutRecords18, dropNotes, groupNotes, macRomanBytes, putUnits, template16, unitsOf, type Converted } from "./write2016.ts";
import { fileYear, recordsForYear } from "./yearExport.ts";

/** the 2013 narrow header (0x28 bytes) and the 2018+ one (0x50), whose body the converters take */
const H13 = 0x28;
const H18 = 0x50;
/** the next-sibling mark a record with a next sibling holds (0 for the last of its list) */
const MARK = 0x05792ca4;
/** the 2010 attribute block, and the shift of everything after it (2013's block is 24 bytes) */
const ATTR_10 = 0x10;
/** a 2010 layer is 692 bytes and a class 108; their bodies are these less the 0x28-byte header */
const LAYER_BODY_10 = 0x2b4 - H13;
const CLASS_BODY_10 = 0x6c - H13;
/** the dash table (30): a u16 count, then entries of 324 bytes, each with its dashes (90 bytes) and its name at +260 */
const DASH_TABLE = 30;
const DASH_ENTRY = 324;
const DASH_DATA = 90;
const DASH_NAME = 260;
/** a 2018+ line type (96) keeps its dashes at its body's +16 (the 90 bytes the entry's first 90 are) */
const LINE_TYPE = 96;
const DASH_AT = 16;
const NAME_TABLE = 55;
/** the most line types a 2010 file gives entries to (the sample's dash table has 18) */
const MAX_LINES = 18;
/** a numbered entry's name: the number is the drawable's style -n */
const NUMBERED = /^Dash Style-(\d+)$/;

/** A line type's dash entry: its number (the style -n names it), its 2018+ name index and its 90 dash bytes. */
interface DashEntry {
  readonly number: number;
  readonly index: number;
  readonly dash: Uint8Array;
}

/** The line styles of a drawing as a 2010 file gives them: the entries, and the style byte for a drawable's or class's style. */
export interface LineStyles10 {
  readonly entries: readonly DashEntry[];
  /** a 2018+ style as the 2010 signed byte: 0 none, 2 solid, -n the entry numbered n (solid when the file holds no such line type) */
  byte(style: number): number;
  /** how many styles were not held and were saved solid */
  readonly solid: { n: number };
  /** the line types past the 18 entries (not written) */
  readonly overflow: number;
}

/** A 2018+ record's name table as index to name (its entries, UTF-16 names; the 2013 layout's count at +0x08). */
function namesOf(recs: readonly Uint8Array[]): Map<number, string> {
  const out = new Map<number, string>();
  const table = recs.find((r) => r[0x19] === NAME_TABLE);
  if (!table) return out;
  const B = table.subarray(H18);
  const count = u32(B, 8);
  let at = 0x0c;
  for (let k = 0; k < count && at + 8 <= B.length; k++) {
    const index = u32(B, at);
    const bytes = u32(B, at + 4);
    if (at + 8 + bytes > B.length) break;
    let name = "";
    for (let i = 0; i + 1 < bytes; i += 2) name += String.fromCharCode(B[at + 8 + i] | (B[at + 9 + i] << 8));
    out.set(index, name);
    at += 8 + bytes;
  }
  return out;
}

/**
 * The 2010 line styles of a drawing's 2018+ records: each line type (96) becomes an entry of the dash table, numbered by
 * its name when the name is "Dash Style-n" (so a 2010 file's own numbers come back), else by the smallest number unused.
 * Its 2018+ style is minus its name index, so a drawable's style -index is the entry's -n.
 */
export function lineStyles10(recs: readonly Uint8Array[], maxLines = MAX_LINES): LineStyles10 {
  const names = namesOf(recs);
  const types: { index: number; dash: Uint8Array }[] = [];
  const seen = new Set<number>();
  for (const r of recs) {
    if (r[0x19] !== LINE_TYPE || r.length < H18 + DASH_AT + DASH_DATA) continue;
    const index = u16(r, 0x1a);
    if (seen.has(index)) continue;
    seen.add(index);
    types.push({ index, dash: r.slice(H18 + DASH_AT, H18 + DASH_AT + DASH_DATA) });
  }
  const kept = types.slice(0, maxLines);
  const taken = new Set<number>();
  // a name that is "Dash Style-n" keeps n when no earlier line type took it; the rest get the smallest free number
  const named = kept.map((t) => {
    const m = NUMBERED.exec(names.get(t.index) ?? "");
    const n = m ? Number(m[1]) : 0;
    const keep = n >= 1 && n <= 127 && !taken.has(n);
    if (keep) taken.add(n);
    return { ...t, number: keep ? n : 0 };
  });
  let next = 1;
  const entries: DashEntry[] = named.map((t) => {
    if (t.number > 0) return { number: t.number, index: t.index, dash: t.dash };
    while (taken.has(next)) next++;
    taken.add(next);
    return { number: next, index: t.index, dash: t.dash };
  });
  const byIndex = new Map(entries.map((e) => [e.index, e.number]));
  const solid = { n: 0 };
  return {
    entries,
    solid,
    overflow: types.length - kept.length,
    byte(style: number): number {
      if (style === 0 || style === 2) return style;
      const n = style < 0 ? byIndex.get(-style) : undefined;
      if (n !== undefined) return -n;
      solid.n++;
      return 2;
    },
  };
}

/** The dash table (30) body: a u16 count, then the entries (dashes, then the name at +260). */
function dashTable(lines: LineStyles10): Uint8Array {
  const body = new Uint8Array(2 + DASH_ENTRY * lines.entries.length);
  setU16(body, 0, lines.entries.length);
  lines.entries.forEach((e, k) => {
    const at = 2 + DASH_ENTRY * k;
    body.set(e.dash, at);
    const name = macRomanBytes(`Dash Style-${e.number}`, DASH_ENTRY - DASH_NAME - 1);
    body[at + DASH_NAME] = name.length;
    body.set(name, at + DASH_NAME + 1);
  });
  return body;
}

/** The dash table as a 2010 record (its header as the narrow layout's: size, mark, type, owner), in the owner and mark given. */
function dashRecord(owner: number, mark: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(H13 + body.length);
  setU32(out, 0, out.length);
  setU32(out, 4, mark);
  out[0x0d] = DASH_TABLE;
  setU32(out, 0x1a, owner);
  out.set(body, H13);
  return out;
}

/** The 2010 attribute block (16 bytes) of a 2013 body's 24-byte block (attributes2010's inverse). */
function attr10(b: Uint8Array, lines: LineStyles10): Uint8Array {
  const out = new Uint8Array(ATTR_10);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  out[0] = lines.byte(dv.getInt32(0, true)) & 0xff;
  out[1] = Math.min(0xff, b[4]);
  setU16(out, 2, dv.getUint16(6, true));
  setU16(out, 4, dv.getUint16(8, true));
  setU16(out, 6, dv.getUint16(0x0a, true));
  setU16(out, 8, dv.getUint16(0x0c, true));
  out[0x0a] = b[0x0e];
  out[0x0b] = b[0x0f];
  out[0x0c] = dv.getInt16(0x14, true) & 0xff;
  return out;
}

/** A 2013 body (from +0x28) as a 2010 one: its block as 16 bytes, then the rest 8 bytes earlier (shiftedBody's inverse). */
function shrink(b: Uint8Array, lines: LineStyles10): Uint8Array {
  return concat([attr10(b, lines), b.subarray(0x18)]);
}

/**
 * A 2018+ layer (2013's body through write2016's layer13) as a 2010 body of 652 bytes: the first 16 bytes as they are,
 * then the rest 8 bytes earlier; null for a sheet layer (kind 2), which the 2010 reader doesn't read.
 */
function layer10(B: Uint8Array): Uint8Array | null {
  const b = body13(31, B);
  if (b === null) return null;
  if (b[0x236 - H13] === 2) return null;
  const out = new Uint8Array(LAYER_BODY_10);
  out.set(b.subarray(0, 0x10), 0);
  out.set(b.subarray(0x18, 0x18 + LAYER_BODY_10 - 0x10), 0x10);
  return out;
}

/**
 * A one-line 2018+ text as its 2010 body (textBody2010's inverse, taken from the 2018+ body itself, not the 2013 one:
 * the 2013 body drops 4 bytes of the advance run that 2010 keeps). The attribute block, the plan box, the fields from
 * +0x58 to the font (the 2018+ point sizes and material slot are not written: the reader derives them), the font on,
 * and the n advances and characters at the end, where n is the 2018+ count at +0xf6 (body +0xa6).
 */
function text10(B: Uint8Array, lines: LineStyles10): Uint8Array | null {
  const n = u16(B, 0xa6);
  const tail = 10 * n;
  if (n < 1 || tail > B.length - 0xc8) return null;
  const attr = attr10(B, lines);
  return concat([attr, B.subarray(0x18, 0x38), B.subarray(0x3c, 0xb8), B.subarray(0xc8, B.length - tail), B.subarray(B.length - tail)]);
}

/**
 * A 2018+ class as a 2010 body of 68 bytes, at the offsets legacyOld.ts's classBody13 reads: colours at +0x2a to +0x30,
 * style byte +0x32, weight +0x33, pattern +0x34, opacities +0x39 and +0x3a, visibility i16 at +0x6a.
 */
function class10(B: Uint8Array, lines: LineStyles10): Uint8Array {
  const out = new Uint8Array(CLASS_BODY_10);
  for (let k = 0; k < 4; k++) setU16(out, 2 + 2 * k, u16(B, 2 + 2 * k));
  out[0x0a] = lines.byte(new DataView(B.buffer, B.byteOffset, B.byteLength).getInt32(0x0a, true)) & 0xff;
  out[0x0b] = B[0x0e];
  out[0x0c] = u16(B, 0x10) & 0xff;
  out[0x11] = B[0x15];
  out[0x12] = B[0x16];
  setI16(out, 0x42, i16(B, 0x66));
  return out;
}

/**
 * The 2010 body (from +0x28) of a 2018+ record of `type` (its body from +0x50), the inverse of oldBody: null to leave the
 * record out (and with it what it holds), as legacy.ts's reader leaves out what it doesn't convert.
 */
function body10(type: number, B: Uint8Array, lines: LineStyles10, layer: (B: Uint8Array) => Uint8Array | null = layer10): Uint8Array | null {
  switch (type) {
    // the drawn types: the 2013 body, its block and the rest shifted
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 11:
    case 13:
    case 21: {
      const b = body13(type, B);
      return b === null ? null : shrink(b, lines);
    }
    // a one-line text (textBody2010); a multi-line one is left out (the reader's offsets are for one line only)
    case 10: {
      if (B.length < 0xd6 || u16(B, 0xb0) !== 1) return null;
      return text10(B, lines);
    }
    case 31:
      return layer(B);
    case 94:
      return class10(B, lines);
    // the lists, fonts and the name table: the 2013 bodies, which the 2010 reader takes as they are
    case 54:
    case 55:
    case 57:
    case 74:
    case 76:
    case 92:
      return body13(type, B);
    // line types become dash table entries (written by lineStyles10); the rest the 2010 reader drops
    default:
      return null;
  }
}

/** The record stream as a 2010 file holds it: the converted records, the dash table after the name table, and the counts. */
export interface Written2010 extends Converted {
  /** the line types written as dash table entries */
  readonly dashes: number;
  /** the styles that the file doesn't hold, saved solid */
  readonly solid: number;
}

/**
 * What differs between the 2010 save and another narrow-record year that shares its bodies (Vectorworks 2008 in write2008.ts):
 * the year, the most dash table entries it holds (0 for none), and its layer body (layer10, or another that keeps 2010's fields).
 */
export interface Layout10 {
  readonly year: number;
  readonly maxLines: number;
  readonly layer: (B: Uint8Array) => Uint8Array | null;
}
export const LAYOUT_2010: Layout10 = { year: 2010, maxLines: MAX_LINES, layer: layer10 };

const SYMBOL = 15;
const GROUP_TYPE = 11;
const SYMBOL_DEF = 16;
const PLUGIN_OBJECT = 86;
const GROUP_18 = 124;
/** the plain shapes a symbol or plug-in object copies out: the 2010 reader reads these, and transformRecord places them */
const PLAIN_COPY: ReadonlySet<number> = new Set([2, 3, 5, 6, 10, 13, 21]);
const SYMBOL_DEPTH = 8;

/**
 * Copies of the plain shapes under `children` placed by `m`, each with a fresh id and `owner`. A symbol instance inside
 * recurses through its definition (defs by index). Groups and loci, lights and the rest are not copied.
 */
function copiesIn(children: readonly Rec[], m: Affine, defs: ReadonlyMap<number, Rec>, owner: bigint, depth: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  if (depth > SYMBOL_DEPTH) return out;
  for (const c of children) {
    if (c.type === SYMBOL) {
      const inner = defs.get(u16(c.data, 0x8e));
      if (inner) out.push(...copiesIn(inner.children, composeAffine(m, readInstancePlacement(c.data)), defs, owner, depth + 1));
      continue;
    }
    // a group in a symbol holds shapes the same way: its shapes are copied, not the group
    if (c.type === GROUP_TYPE) {
      out.push(...copiesIn(c.children, m, defs, owner, depth + 1));
      continue;
    }
    if (!PLAIN_COPY.has(c.type)) continue;
    let d: Uint8Array | null;
    try {
      d = transformRecord(c.data, c.type, m);
    } catch {
      d = null;
    }
    if (!d) continue;
    setU64(d, 0x26, owner);
    out.push(d);
  }
  return out;
}

/** The last record of a subtree in the flat list (its children and their children, in order). */
function lastIndexIn(rec: Rec): number {
  let last = rec.index;
  for (const c of rec.children) last = Math.max(last, lastIndexIn(c));
  return last;
}

/**
 * Symbol instances (15) and plug-in objects (86) with their drawn shapes become groups (11) holding copies of those
 * shapes, placed by the instance's or object's matrix, the way write2016 writes containers the year can't hold. An
 * instance or object with no shape to copy stays as it is (and is then left out). Returns the flat records and the
 * count of each type written as a group.
 *
 * The group keeps the instance's record (its id at +0x10, which its copies name as owner), and the copies come next
 * in the flat list, where the instance's children were; its own children, and the records under them, are left out.
 */
export function expandSymbols(records: readonly Uint8Array[]): { records: Uint8Array[]; groups: Map<number, number> } {
  const recs = records.map((d, i) => new Rec(d, i));
  buildTree(recs);
  const defs = new Map<number, Rec>();
  for (const r of recs) if (r.type === SYMBOL_DEF) defs.set(r.nameIndex, r);
  const out: Uint8Array[] = [];
  const groups = new Map<number, number>();
  let skipTo = -1;
  for (let i = 0; i < records.length; i++) {
    if (i <= skipTo) continue;
    const rec = recs[i];
    // a symbol's shapes are its definition's (placed by the instance); a plug-in object's are its own children
    const placed = rec.type === SYMBOL ? readInstancePlacement(rec.data) : rec.type === PLUGIN_OBJECT ? readPluginMatrix(rec.data) : null;
    const source = rec.type === SYMBOL ? defs.get(u16(rec.data, 0x8e))?.children : rec.children;
    const id = u64(rec.data, 0x10);
    const copies = placed && source ? copiesIn(source, placed, defs, id, 0) : [];
    if (copies.length === 0) {
      out.push(records[i]);
      continue;
    }
    // the instance's (or object's) own children in the flat list are replaced by the copies
    if (rec.children.length > 0) skipTo = lastIndexIn(rec);
    const group = new Uint8Array(H18 + GROUP_18);
    group.set(records[i].subarray(0, H18), 0);
    group[0x19] = GROUP_TYPE;
    out.push(group);
    copies.forEach((c, n) => {
      setU64(c, 8, n + 1 < copies.length ? 1n : 0n);
      out.push(c);
    });
    groups.set(rec.type, (groups.get(rec.type) ?? 0) + 1);
  }
  return { records: out, groups };
}

/** A drawing's 2018+ records as Vectorworks 2010 records (in their order), with what was left out, grouped and given a dash table. */
export function recordsFor2010(records: readonly Uint8Array[]): Written2010 {
  return recordsForLayout(records, LAYOUT_2010);
}

/** recordsFor2010 for any layout of the narrow-record years: the same converters, the layout's layer, and as many dash table entries as it holds. */
export function recordsForLayout(records: readonly Uint8Array[], layout: Layout10): Written2010 {
  const lines = lineStyles10(records, layout.maxLines);
  const expanded = expandSymbols(records);
  // line types have no children and no body of their own here: taken out first, so the list logic doesn't make them groups
  const kept = expanded.records.filter((r) => r[0x19] !== LINE_TYPE);
  const done = convertRecords(kept, layout.year, (t, B) => body10(t, B, lines, layout.layer));
  for (const [type, n] of expanded.groups) done.grouped.set(type, (done.grouped.get(type) ?? 0) + n);
  const at = done.records.findIndex((r) => r[0x0d] === NAME_TABLE);
  let dashes = 0;
  if (lines.entries.length > 0 && at >= 0) {
    // the dash table goes after the name table, in its list and with its mark; the name table now has a next sibling
    const table = done.records[at];
    const dash = dashRecord(u32(table, 0x1a), u32(table, 4), dashTable(lines));
    setU32(table, 4, MARK);
    done.records.splice(at + 1, 0, dash);
    dashes = lines.entries.length;
  }
  // the line types past the table's 18 entries are left out and counted; with no name table, none are written and all are
  const total = lines.entries.length + lines.overflow;
  if (dashes > 0 && lines.overflow > 0) done.dropped.set(LINE_TYPE, lines.overflow);
  if (dashes === 0 && total > 0) done.dropped.set(LINE_TYPE, total);
  return { ...done, dashes, solid: lines.solid.n };
}

/** One short note per thing the 2010 save did with the drawing (plain sentences, no full stop, as the other writers' notes). */
export function notesFor2010(done: Written2010, year = 2010): string[] {
  const notes = [...groupNotes(done.grouped), ...dropNotes(done.dropped, year)];
  if (done.dashes > 0) {
    notes.push(`${done.dashes} line ${done.dashes === 1 ? "type was" : "types were"} written as dash table entries named Dash Style-1 onward, so their own names are not kept`);
  }
  if (done.solid > 0) notes.push(`${done.solid} line ${done.solid === 1 ? "style was" : "styles were"} not in the file and ${done.solid === 1 ? "was" : "were"} saved solid`);
  notes.push(`Vectorworks ${year} may not read this file: its header is not checked against a ${year} save`);
  return notes;
}

/** The 2010 header: the 2016 template cut to 2010's settings block (0x858 bytes), VW15 and format 153, the units at 2013's place. */
function header10(units: string): Uint8Array {
  const h = template16().slice(0, 0x94 + 0x858);
  setU32be(h, 0, 0x858);
  setU32(h, 0x94, 0x858);
  h.fill(0, 0x0e, 0x2e);
  h.set(new TextEncoder().encode("VW15.0.2 VW15.0.2"), 0x0e);
  setU16be(h, 0x36, 153);
  h[0x46] = 15;
  h.fill(0, 0x50, 0x54);
  h.fill(0, 0x62, 0x8e);
  putUnits(h, 0x178, unitsOf(units));
  return h;
}

/** A big-endian u16 at `at`. */
function setU16be(b: Uint8Array, at: number, v: number): void {
  b[at] = v >> 8;
  b[at + 1] = v & 0xff;
}

/** A .vwx in the 2021 layout as Vectorworks 2010 saves one: the records of 2010's layout, uncompressed, and the notes. */
export function writeFor2010(bytes: Uint8Array): { bytes: Uint8Array; notes: string[]; grouped: Map<number, number> } {
  const c = readContainer(bytes);
  // as writeFor: a newer drawing is stepped down to the 2021 layout first
  const from = fileYear(bytes) ?? 2021;
  const recs = from > 2021 ? recordsForYear(cutRecords18(c.raw), from, 2021) : cutRecords18(c.raw);
  const done = recordsFor2010(recs);
  const out = concat([header10(c.units), ...done.records]);
  setU32be(out, 0x54, sizeField(out.length));
  return { bytes: out, notes: notesFor2010(done), grouped: done.grouped };
}
