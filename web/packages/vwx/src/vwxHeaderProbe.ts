// Read-only probe of the record header bytes the .vwx ledger still names (docs/formats/vwx.md, Next 7):
// +0x18 (u8), +0x1c (3 bytes), +0x1f (the flags), +0x2e (the first of the 10 bytes copied from the
// 2013 header) and +0x48 (8 bytes, after the GUID). It also reads the file's header words (0x36, 0x8f,
// 0x54, 0x58, 0x5c) from the bytes of the file itself. Nothing here changes a drawing: it tallies what
// the files hold, per record type and per saved year, and pairs records by GUID (the same record in
// a 2027 source and its save, or in one file's own records under two object states).

import { NO_WASM } from "@rodeo.build/format";
import { readContainer } from "./container.ts";
import { buildTree, Rec, splitRecords } from "./records.ts";
import { savedYear } from "./legacy.ts";
import { wasm } from "./wasm.ts";

/** The header fields of one record, read from its 0x50-byte header. */
export interface HeaderFields {
  type: number;
  /** +0x18, one byte */
  plus18: number;
  /** +0x1c, three bytes little-endian */
  plus1c: number;
  /** +0x1f, the flags */
  flags: number;
  /** +0x2e, the first of the ten bytes */
  plus2e: number;
  /** +0x48, eight bytes as hex */
  plus48: string;
  guid: string;
}

/** The header fields of a record given its bytes (at least 0x50 long). */
export function recordFields(d: Uint8Array): HeaderFields {
  let plus48 = "";
  for (let i = 0; i < 8; i++) plus48 += d[0x48 + i].toString(16).padStart(2, "0");
  const guid = Array.from(d.subarray(0x38, 0x48), (b) => b.toString(16).padStart(2, "0")).join("");
  return {
    type: d[0x19],
    plus18: d[0x18],
    plus1c: d[0x1c] | (d[0x1d] << 8) | (d[0x1e] << 16),
    flags: d[0x1f],
    plus2e: d[0x2e],
    plus48,
    guid,
  };
}

/** The file's own header words, read from the file's bytes (not from a converted header). */
export interface FileWords {
  /** u16 BE at 0x36, the format number */
  format: number;
  /** the byte at 0x8f */
  b8f: number;
  /** u32 BE at 0x54, the file size the header states */
  length54: number;
  /** u32 BE at 0x58 */
  w58: number;
  /** u32 BE at 0x5c */
  w5c: number;
}

export function fileWords(file: Uint8Array): FileWords {
  const out = wasm.call(1408, [file]);
  return out === NO_WASM ? fileWordsTs(file) : (out as FileWords);
}

/** The TypeScript body of fileWords: the fallback (no module, or a hand-off). */
export function fileWordsTs(file: Uint8Array): FileWords {
  // a byte past the end reads as 0, so a file cut short gives zeros rather than undefined
  const at = (i: number): number => file[i] ?? 0;
  const be = (i: number): number => ((at(i) << 24) | (at(i + 1) << 16) | (at(i + 2) << 8) | at(i + 3)) >>> 0;
  return {
    format: (at(0x36) << 8) | at(0x37),
    b8f: at(0x8f),
    length54: be(0x54),
    w58: be(0x58),
    w5c: be(0x5c),
  };
}

/**
 * The year of a file by its format number at 0x36, for exports: an export names only "VectorWorks <format>"
 * where a save names its versions, so the version string gives no year for those (FORMAT.md §1.5).
 */
const YEAR_BY_FORMAT: Record<number, number> = { 175: 2013, 186: 2016, 191: 2017, 195: 2018, 199: 2019, 210: 2021, 214: 2022, 217: 2023, 220: 2024, 223: 2025, 228: 2026, 232: 2027 };

/** One file as the probe sees it. `records` is empty when the body was converted from an older layout. */
export interface ProbedFile {
  name: string;
  savedWith: string;
  /** the saved year from the version string, or null */
  year: number | null;
  words: FileWords;
  /** true when the records are the file's own 0x50-byte records (2018 on); false when converted or unreadable */
  own: boolean;
  /** why `own` is false, when it is */
  note: string;
  records: Rec[];
}

/** Reads a file and splits its records (the file's own records only: 2018 on, not converted). */
export function probeFile(name: string, file: Uint8Array): ProbedFile {
  const words = fileWords(file);
  try {
    const c = readContainer(file);
    const year = savedYear(c.savedWith) ?? YEAR_BY_FORMAT[words.format] ?? null;
    if (c.converted !== null) {
      return { name, savedWith: c.savedWith, year, words, own: false, note: `converted from ${c.converted}`, records: [] };
    }
    const records = splitRecords(c.raw);
    buildTree(records);
    return { name, savedWith: c.savedWith, year, words, own: true, note: "", records };
  } catch (e) {
    return { name, savedWith: "", year: null, words, own: false, note: `unreadable: ${(e as Error).message}`, records: [] };
  }
}

/** Tallies of one field: value → count. */
export type Tally = Map<string, number>;

/** One row of the per-year, per-type table. */
export interface TypeRow {
  year: number | null;
  type: number;
  records: number;
  flags: Tally;
  plus18Nonzero: number;
  plus1c: Tally;
  plus2e: Tally;
  plus48: Tally;
}

function bump(t: Tally, key: string): void {
  t.set(key, (t.get(key) ?? 0) + 1);
}

/** Per saved year and record type, what each header field holds across the files given. */
export function typeTable(files: readonly ProbedFile[]): TypeRow[] {
  const rows = new Map<string, TypeRow>();
  for (const f of files) {
    if (!f.own) continue;
    for (const r of f.records) {
      const key = `${f.year}|${r.type}`;
      let row = rows.get(key);
      if (!row) {
        row = { year: f.year, type: r.type, records: 0, flags: new Map(), plus18Nonzero: 0, plus1c: new Map(), plus2e: new Map(), plus48: new Map() };
        rows.set(key, row);
      }
      const h = recordFields(r.data);
      row.records++;
      bump(row.flags, h.flags.toString(16).padStart(2, "0"));
      if (h.plus18 !== 0) row.plus18Nonzero++;
      bump(row.plus1c, h.plus1c.toString(16));
      bump(row.plus2e, h.plus2e.toString(16).padStart(2, "0"));
      bump(row.plus48, h.plus48 === "0000000000000000" ? "0" : h.plus48);
    }
  }
  return [...rows.values()].sort((a, b) => (a.year ?? 0) - (b.year ?? 0) || a.type - b.type);
}

/** A record of one file paired with the record of the same GUID in another file. */
export interface GuidPair {
  guid: string;
  type: number;
  a: HeaderFields;
  b: HeaderFields;
  /** the two records, so the caller can read their state (their layer, their tree) */
  recA: Rec;
  recB: Rec;
}

/** Records of `a` and `b` paired by their GUID (+0x38); unpaired records are left out. */
export function pairByGuid(a: readonly Rec[], b: readonly Rec[]): GuidPair[] {
  const byGuid = new Map<string, Rec>();
  for (const r of b) byGuid.set(recordFields(r.data).guid, r);
  const out: GuidPair[] = [];
  for (const r of a) {
    const ha = recordFields(r.data);
    const other = byGuid.get(ha.guid);
    if (other) out.push({ guid: ha.guid, type: ha.type, a: ha, b: recordFields(other.data), recA: r, recB: other });
  }
  return out;
}

/**
 * The layer (type 31) that holds each record, found by walking up the tree, and that layer's visibility
 * (i16 at +0xd8 in 2018 on: 0 visible, -1 hidden, 2 grayed, as layerView.ts reads it). Records outside
 * any layer (the document's own data) get `layer` null.
 */
export interface ObjectState {
  rec: Rec;
  type: number;
  layerVisibility: number | null;
  /** true when the record sits in a group or other container below its layer */
  nested: boolean;
}

export function objectStates(recs: readonly Rec[]): ObjectState[] {
  const out: ObjectState[] = [];
  for (const r of recs) {
    if (r.type === 31 || r.type === 0) continue;
    let p: Rec | null = r.parent;
    let nested = false;
    let layer: Rec | null = null;
    while (p) {
      if (p.type === 31) {
        layer = p;
        break;
      }
      nested = true;
      p = p.parent;
    }
    const vis = layer && layer.data.length >= 0xda ? ((layer.data[0xd8] | (layer.data[0xd9] << 8)) << 16) >> 16 : null;
    out.push({ rec: r, type: r.type, layerVisibility: vis, nested });
  }
  return out;
}
