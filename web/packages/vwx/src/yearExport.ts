// Saving for an older Vectorworks: a .vwx as Rodeo writes it (Snappy chunks over 0x50-byte record
// headers) made the file Vectorworks itself writes with File > Export > Export Vectorworks <year>.
// FORMAT.md §1.5 holds what was measured, and how far each rule is proven.
//
// A file says which year's layout its records are in by the format number in its header (232 for
// Vectorworks 2027). Between two years only a few record types change shape, so a drawing goes
// down one year at a time: each step has a rule for each type that changed that year, and every
// other record passes through as it is. A rule first checks that the record is laid out as the
// year above lays it out, and leaves it alone otherwise (a record Rodeo made from an older
// template, say), which the notes then count.
//
// Not opened in Vectorworks: the rules give Vectorworks' own exports record for record on the
// public rosetta corpus (github.com/lkraider/vwx-rosetta), which is as far as they can be checked
// without it.
import { NO_WASM } from "@rodeo.build/format";
import { readContainer, writeContainer } from "./container.ts";
import { wasm } from "./wasm.ts";

/** where the header keeps its format number, a u16 big-endian (232 for Vectorworks 2027) */
const FORMAT_AT = 0x36;
/** the header's version text: "VW<created> VW<saved>" in a saved file, "VectorWorks <format>" in an exported one */
const STAMP_AT = 0x0e;
const STAMP_END = 0x20;
/** "BUILD: <n>" and the byte before the settings block's count, both zero in an exported file */
const BUILD_AT = 0x60;
const BUILD_END = 0x90;
/** a settings byte that is 7 from 2026 and 0 before */
const SETTING_2026 = 0xa58;
/** a record's header: its body starts here */
const HEAD = 0x50;
const TYPE_AT = 0x19;

/** The format number each year's files carry. 2020's has not been seen. */
const FORMAT_OF: Readonly<Record<number, number>> = {
  2013: 175,
  2016: 186,
  2017: 191,
  2018: 195,
  2019: 199,
  2021: 210,
  2022: 214,
  2023: 217,
  2024: 220,
  2025: 223,
  2026: 228,
  2027: 232,
};

/** The years exportForYear can write, oldest first (kept in info.ts, which the version ledger reads without this module). */
export { VWX_EXPORT_YEARS } from "./info.ts";
import { VWX_EXPORT_YEARS } from "./info.ts";

/** The newest year whose layout is known: a drawing saved by a later Vectorworks isn't taken. */
const NEWEST = 2027;

/** The year whose files carry format number `format` (228 is 2026), or null for a number not seen. */
export function yearOfFormat(format: number): number | null {
  for (const [year, n] of Object.entries(FORMAT_OF)) if (n === format) return Number(year);
  return null;
}

/**
 * The year whose layout a saved file's bytes are in: from the format number in its header, or,
 * where that is 0 (a drawing Rodeo started before 2026-12-05, whose records are in the 2026 layout),
 * from the version it says it was saved with. Null when neither names a year.
 */
export function fileYear(bytes: Uint8Array): number | null {
  if (bytes.length < FORMAT_AT + 2) return null;
  const n = (bytes[FORMAT_AT] << 8) | bytes[FORMAT_AT + 1];
  if (n !== 0) return yearOfFormat(n);
  let stamp = "";
  for (let p = STAMP_AT; p < STAMP_END && bytes[p] !== 0; p++) stamp += String.fromCharCode(bytes[p]);
  const saved = /^VW[\d.]+ VW(\d+)\./.exec(stamp);
  return saved ? 1995 + Number(saved[1]) : null;
}

/**
 * The header of a drawing Rodeo started before 2026-12-05 made a Vectorworks 2026 one: those carried
 * format number 0 (Vectorworks names a file's layout by it) and a version stamp of their own, over
 * records in the 2026 layout. Their header is written as Export Vectorworks 2026 writes one
 * (headerForYear) with the 2026 settings byte set. Null for any other header, which is left as it is.
 */
export function madeHeader(header: Uint8Array): Uint8Array | null {
  if (header.length <= SETTING_2026 || header[FORMAT_AT] !== 0 || header[FORMAT_AT + 1] !== 0) return null;
  const year = fileYear(header);
  if (year === null || !(year in FORMAT_OF)) return null;
  const out = headerForYear(header, year);
  if (year >= 2026 && out[SETTING_2026] === 0) out[SETTING_2026] = 7;
  return out;
}

/**
 * A rule: the body of a record of one type in the layout of the year above, as the year's own.
 * Null when the body isn't laid out as the year above lays it out; it is then left as it is.
 */
export type YearRule = (body: Uint8Array) => Uint8Array | null;

/** `body` without the `count` bytes at `at`. */
function without(body: Uint8Array, at: number, count: number): Uint8Array {
  const out = new Uint8Array(body.length - count);
  out.set(body.subarray(0, at), 0);
  out.set(body.subarray(at + count), at);
  return out;
}

/** `body` with `count` zero bytes put in at `at`. */
function withZeros(body: Uint8Array, at: number, count: number): Uint8Array {
  const out = new Uint8Array(body.length + count);
  out.set(body.subarray(0, at), 0);
  out.set(body.subarray(at), at + count);
  return out;
}

const u16At = (b: Uint8Array, p: number): number => b[p] | (b[p + 1] << 8);
const u32At = (b: Uint8Array, p: number): number => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;

/** Whether the `count` bytes at `at` are all there and all zero. */
function zeros(b: Uint8Array, at: number, count: number): boolean {
  if (at + count > b.length) return false;
  for (let p = at; p < at + count; p++) if (b[p] !== 0) return false;
  return true;
}

/** Whether a `u32 length + UTF-16` text sits at `at`: an even length that fits, and no zero character. */
function textAt(b: Uint8Array, at: number): boolean {
  if (at + 4 > b.length) return false;
  const len = u32At(b, at);
  if (len % 2 !== 0 || len > 2048 || at + 4 + len > b.length) return false;
  for (let p = at + 4; p < at + 4 + len; p += 2) if (b[p] === 0 && b[p + 1] === 0) return false;
  return true;
}

// ---- layers (31) ----------------------------------------------------------------------------------
//
//   2024 and before   +0x1ac f64 elevation, f64 height, u16, then the rest (kind byte at +0x1ec)
//   2025              18 bytes more before the elevation (kind at +0x1fe)
//   2026 and 2027     those 18 bytes, and no u16 after the height (kind at +0x1fc)

const LAYER_GROWN = 0x1ac;
const LAYER_KIND = 0x1ec;

/** Whether a layer's kind byte (1 design, 2 sheet, 3 viewport annotations) and its name sit `shift` bytes past their 2024 places. */
function layerAt(body: Uint8Array, shift: number): boolean {
  const kind = body[LAYER_KIND + shift];
  return body.length > LAYER_KIND + shift + 0x5a && kind >= 1 && kind <= 3 && textAt(body, LAYER_KIND + shift + 0x56);
}

const layerFor2025: YearRule = (body) => (layerAt(body, 16) && !layerAt(body, 18) ? withZeros(body, LAYER_GROWN + 18 + 16, 2) : null);
const layerFor2024: YearRule = (body) => (layerAt(body, 18) && zeros(body, LAYER_GROWN, 18) ? without(body, LAYER_GROWN, 18) : null);

// ---- the document's view settings (43) ------------------------------------------------------------
//
//   2024 and before   +0xe0 u32 11, u32 2, then the rest
//   2025              18 zero bytes before them
//   2026 and 2027     those, and a u32 (7) after the two

const VIEW_GROWN = 0xe0;

const viewFor2025: YearRule = (body) => (zeros(body, VIEW_GROWN, 18) && body.length >= VIEW_GROWN + 18 + 12 ? without(body, VIEW_GROWN + 18 + 8, 4) : null);
const viewFor2024: YearRule = (body) => (zeros(body, VIEW_GROWN, 18) && body.length >= VIEW_GROWN + 18 + 8 ? without(body, VIEW_GROWN, 18) : null);

// ---- wall and slab components (69) ----------------------------------------------------------------

/** a component's block from 2026 on (294 bytes in 2023 to 2025), and where its number sits in it */
const COMPONENT_BLOCK = 296;
const COMPONENT_NUMBER = 0x80;

/**
 * Components as 2025 keeps them: a u16 count, then one block for each. From 2026 each block has its
 * own number (a u16, counted from 0) after its 128-byte name, and the count is written again
 * after the last block; both go.
 */
const componentsFor2025: YearRule = (body) => {
  if (body.length < 4) return null;
  const count = u16At(body, 0);
  if (body.length !== 2 + COMPONENT_BLOCK * count + 2 || u16At(body, body.length - 2) !== count) return null;
  let out = without(body, body.length - 2, 2);
  for (let k = count - 1; k >= 0; k--) out = without(out, 2 + COMPONENT_BLOCK * k + COMPONENT_NUMBER, 2);
  return out;
};

// ---- viewports (122) ------------------------------------------------------------------------------
//
// A viewport ends with its layer and class list: u16 0, u16 layers, u16 classes, then 8 bytes for
// each. The list starts at +0x2e8 in 2023, and each later year puts bytes in before it:
//
//   2024   4 just before the list
//   2025   18 before the scale at +0x27c
//   2026   6 at +0xe0, the first of them 7

const VIEWPORT_LIST = 0x2e8;

/** Whether a viewport's list starts at `at` and ends the record. */
function viewportListAt(body: Uint8Array, at: number): boolean {
  return at + 6 <= body.length && u16At(body, at) === 0 && body.length === at + 6 + 8 * (u16At(body, at + 2) + u16At(body, at + 4));
}

const viewportFor2025: YearRule = (body) => (viewportListAt(body, VIEWPORT_LIST + 28) ? without(body, 0xe0, 6) : null);
const viewportFor2024: YearRule = (body) => (viewportListAt(body, VIEWPORT_LIST + 22) && zeros(body, 0x27c, 18) ? without(body, 0x27c, 18) : null);
const viewportFor2023: YearRule = (body) => (viewportListAt(body, VIEWPORT_LIST + 4) && zeros(body, VIEWPORT_LIST, 4) ? without(body, VIEWPORT_LIST, 4) : null);

// ---- wall, slab and roof style settings (102, 107, 127) -------------------------------------------
//
// From +0x28, after 40 bytes that are the same in every year:
//
//   2023            8 bytes (the last two a u16), then the settings
//   2024 and 2025   the same 8, a u16 (1) and the wall closure's name (u32 length + UTF-16), then
//                   the settings; a second closure name 64 bytes before the end
//   2026            the u16 at +0x2e is a u8 holding the opposite (1 for 0, 0 for 1); one more byte
//                   (a flag) 6 bytes into the last 64
//   2027            4 more bytes at +0x28; one more byte after that flag

/** the bytes after a style's second closure name in 2025 and before; 2026 has one more, 2027 two */
const STYLE_TAIL = 64;

/**
 * Where the `u32 length + UTF-16` text that ends `tail` bytes before the end of `body` starts: the
 * first even length whose own u32 sits that far back (a text holds no zero character, so no
 * shorter length reads as one). -1 when there is none.
 */
function textBefore(body: Uint8Array, tail: number): number {
  const end = body.length - tail;
  for (let len = 0; end - 4 - len >= 0x40 && len <= 2048; len += 2) if (u32At(body, end - 4 - len) === len) return end - 4 - len;
  return -1;
}

const styleFor2026: YearRule = (body) => {
  if (!zeros(body, 0x28, 4) || !textAt(body, 0x35) || u32At(body, 0x35) === 0 || textBefore(body, STYLE_TAIL + 2) < 0) return null;
  const out = without(body, 0x28, 4);
  return without(out, out.length - (STYLE_TAIL + 2) + 7, 1);
};

const styleFor2025: YearRule = (body) => {
  if (body[0x2e] > 1 || !textAt(body, 0x31) || u32At(body, 0x31) === 0 || textBefore(body, STYLE_TAIL + 1) < 0) return null;
  const out = withZeros(body, 0x2f, 1);
  out[0x2e] = body[0x2e] === 0 ? 1 : 0;
  return without(out, out.length - (STYLE_TAIL + 1) + 6, 1);
};

const styleFor2023: YearRule = (body) => {
  const second = textBefore(body, STYLE_TAIL);
  if (!textAt(body, 0x32) || u32At(body, 0x32) === 0 || second < 0x32 + 4 + u32At(body, 0x32)) return null;
  const out = without(body, second, 4 + u32At(body, second));
  return without(out, 0x30, 2 + 4 + u32At(body, 0x32));
};

// ---- the fields symbol definitions (16) and plug-in objects (86) share ------------------------------
//
// Both end their fixed part with the same few fields, which moved three times:
//
//   2023            u32 B, u8 C, u8 B again, 10 bytes
//   2024 and 2025   B is a u64: u64 B, u8 C, u8 B again, 10 bytes
//   2026            u64 B, u8 C, then u8 A (1) and f64 D in place of the last 11
//   2027            A and D first: u8 A, f64 D, u64 B, u8 C
//
// A symbol definition has them at +0x112 and nothing after (290 bytes in 2023, 294 in 2024 and
// 2025, 292 since). A plug-in object has them at +0x127, after seven flag bytes at +0x118 and 8
// zero bytes, and its own data after; 2024 and 2025 have an eighth flag byte (the fourth), so the
// fields start at +0x128 there (351 bytes at the least in 2023, 356 in 2024 and 2025, 353 since).

/** 2027's fields at `at` as 2026 has them: B and C before A and D. */
function fieldsFor2026(body: Uint8Array, at: number): Uint8Array {
  const out = body.slice();
  out.set(body.subarray(at + 9, at + 18), at);
  out.set(body.subarray(at, at + 9), at + 9);
  return out;
}

/** 2026's fields at `at` as 2025 has them: B's low byte again and 10 zero bytes where A and D were. */
function fieldsFor2025(body: Uint8Array, at: number): Uint8Array {
  const out = withZeros(without(body, at + 9, 9), at + 9, 11);
  out[at + 9] = body[at];
  return out;
}

/** 2024's fields at `at` as 2023 has them: B a u32. Null when B doesn't fit one. */
function fieldsFor2023(body: Uint8Array, at: number): Uint8Array | null {
  return zeros(body, at + 4, 4) ? without(body, at + 4, 4) : null;
}

const SYMBOL_FIELDS = 0x112;

// ---- materials (19) ------------------------------------------------------------------------------
//
// A material's body is 225 bytes in 2027 and 223 in 2023 (resource.material.simple, a 2027 source
// and its 2023 save): the 2027 one holds a u16 2 at +0xd2 that the 2023 one lacks, and the rest of
// the body is the same. The corpus has one material save (2023), so the step's year is the one the
// ledger gave for materials: a 2026 material is taken as the 2027 layout, and 2025 down as the 2023
// one. Only a body of that exact size with that u16 is changed; any other is left as it is and counted
// in the notes.

const MATERIAL_EXTRA = 0xd2;
const MATERIAL_2027 = 225;

const materialFor2025: YearRule = (body) =>
  body.length === MATERIAL_2027 && u16At(body, MATERIAL_EXTRA) === 2 ? without(body, MATERIAL_EXTRA, 2) : null;

// ---- components again, for 2022 (69) --------------------------------------------------------------
//
// 2023 keeps each component block at 294 bytes, as 2025 does; 2022 keeps 284. In each of the twelve
// blocks of the four 2022 saves (default components) the 2022 block is the 2023 block with the 10
// bytes from +0x82 taken out: nine zeros, and a first byte that is 3 in the third component of each
// case and 0 in the other eight.
// +0x82 is the one cut position that gives the 2022 block in all twelve (the others fit some of them).
// A block whose nine bytes after the first aren't zero is left as it is and counted in the notes.

const COMPONENT_BLOCK_2023 = 294;
const COMPONENT_CUT_AT = 0x82;
const COMPONENT_CUT = 10;

const componentsFor2022: YearRule = (body) => {
  if (body.length < 2) return null;
  const count = u16At(body, 0);
  if (body.length !== 2 + COMPONENT_BLOCK_2023 * count) return null;
  const blocks: Uint8Array[] = [];
  for (let k = 0; k < count; k++) {
    const block = body.subarray(2 + COMPONENT_BLOCK_2023 * k, 2 + COMPONENT_BLOCK_2023 * (k + 1));
    if (!zeros(block, COMPONENT_CUT_AT + 1, COMPONENT_CUT - 1)) return null;
    blocks.push(without(block, COMPONENT_CUT_AT, COMPONENT_CUT));
  }
  const out = new Uint8Array(2 + (COMPONENT_BLOCK_2023 - COMPONENT_CUT) * count);
  out.set(body.subarray(0, 2), 0);
  blocks.forEach((block, k) => out.set(block, 2 + block.length * k));
  return out;
};

const symbolFor2026: YearRule = (body) => (body.length === 292 ? fieldsFor2026(body, SYMBOL_FIELDS) : null);
const symbolFor2025: YearRule = (body) => (body.length === 292 ? fieldsFor2025(body, SYMBOL_FIELDS) : null);
const symbolFor2023: YearRule = (body) => (body.length === 294 ? fieldsFor2023(body, SYMBOL_FIELDS) : null);

// Which flag byte 2024 added to a plug-in object is measured (the fourth); that 2026 took the same
// one out again is not, so a plug-in object with flags set is counted in the notes on the way to
// 2025.

const PLUGIN_FLAGS = 0x118;
const PLUGIN_FIELDS = 0x127;
/** the least a plug-in object's body is in 2026 and 2027 */
const PLUGIN_SIZE = 353;

const pluginFor2026: YearRule = (body) => (body.length >= PLUGIN_SIZE ? fieldsFor2026(body, PLUGIN_FIELDS) : null);
const pluginFor2025: YearRule = (body) => (body.length >= PLUGIN_SIZE ? withZeros(fieldsFor2025(body, PLUGIN_FIELDS), PLUGIN_FLAGS + 3, 1) : null);
const pluginFor2023: YearRule = (body) => {
  const made = body.length >= PLUGIN_SIZE + 3 ? fieldsFor2023(body, PLUGIN_FIELDS + 1) : null;
  return made && without(made, PLUGIN_FLAGS + 3, 1);
};

/** Whether a plug-in object has any of its seven flags set (2026 and 2027 layout). */
function pluginFlagged(body: Uint8Array): boolean {
  return body.length >= PLUGIN_SIZE && !zeros(body, PLUGIN_FLAGS, 7);
}

// ---- the steps ------------------------------------------------------------------------------------

const STYLES = [102, 107, 127];
const forTypes = (types: readonly number[], rule: YearRule): [number, YearRule][] => types.map((t) => [t, rule]);

/** The rules that take a drawing from the layout of year + 1 to `year`'s, by record type. */
const STEPS: Readonly<Record<number, ReadonlyMap<number, YearRule>>> = {
  2026: new Map<number, YearRule>([[16, symbolFor2026], [86, pluginFor2026], ...forTypes(STYLES, styleFor2026)]),
  2025: new Map<number, YearRule>([
    [16, symbolFor2025],
    [19, materialFor2025],
    [31, layerFor2025],
    [43, viewFor2025],
    [69, componentsFor2025],
    [86, pluginFor2025],
    [122, viewportFor2025],
    ...forTypes(STYLES, styleFor2025),
  ]),
  2024: new Map<number, YearRule>([
    [31, layerFor2024],
    [43, viewFor2024],
    [122, viewportFor2024],
  ]),
  2023: new Map<number, YearRule>([[16, symbolFor2023], [86, pluginFor2023], [122, viewportFor2023], ...forTypes(STYLES, styleFor2023)]),
  // 2022 has its own components (69). Its style types (102, 107, 127) have no rule (see UNDETERMINED),
  // so a drawing for 2022 would carry them in the 2023 layout: that is why 2022 isn't in VWX_EXPORT_YEARS.
  // Layers, view settings and viewports are the same in 2022 as in 2023 on the four rosetta cases.
  2022: new Map<number, YearRule>([[69, componentsFor2022]]),
};

/**
 * Types whose layout changes on the way down but whose rule isn't worked out, with the steps (by
 * the year they lead to) in which they change. Walls (68) hold a style's settings, which change in
 * 2026, 2025 and 2023, and blocks of their own. The style types (102, 107, 127) change in 2022 by 233
 * or 237 bytes of a block that holds non-zero bytes, and the four 2022 saves show no cut of the 2023
 * bytes that gives the 2022 ones (the 2022 wall style's 9 bytes match one window of the 2023 block,
 * the roof style's 93 match none). A symbol definition, a plug-in object and a material have no 2022
 * save in the corpus at all. Materials (19) and the 2023 rules are in STEPS.
 */
const UNDETERMINED: ReadonlyMap<number, { steps: readonly number[]; name: string }> = new Map([
  [68, { steps: [2026, 2025, 2023, 2022], name: "wall" }],
  [102, { steps: [2022], name: "wall style" }],
  [107, { steps: [2022], name: "slab style" }],
  [127, { steps: [2022], name: "roof style" }],
  [16, { steps: [2022], name: "symbol definition" }],
  [86, { steps: [2022], name: "plug-in object" }],
  [19, { steps: [2022], name: "material" }],
]);

/** What a conversion left as it found it, to say in the notes. */
export interface YearReport {
  /** records of a type with a rule that weren't laid out as their year lays them out, by type */
  readonly unfit: Map<number, number>;
  /** records of a type whose rule isn't worked out, by type */
  readonly undetermined: Map<number, number>;
  /** plug-in objects with flags set that crossed into the 2025 layout */
  flaggedPlugins: number;
}

const bump = (m: Map<number, number>, key: number): void => void m.set(key, (m.get(key) ?? 0) + 1);

/** Records in the layout of year `from` as the layout of year `to` (`to` below `from`); `report` hears what was left. */
export function recordsForYear(records: readonly Uint8Array[], from: number, to: number, report?: YearReport): Uint8Array[] {
  let out = records.slice();
  if (report) {
    for (const rec of records) {
      const open = UNDETERMINED.get(rec[TYPE_AT]);
      if (open?.steps.some((year) => year < from && year >= to)) bump(report.undetermined, rec[TYPE_AT]);
    }
  }
  for (let year = from - 1; year >= to; year--) {
    const rules = STEPS[year];
    if (!rules) continue;
    out = out.map((rec) => {
      const rule = rules.get(rec[TYPE_AT]);
      if (!rule) return rec;
      const body = rec.subarray(HEAD);
      const made = rule(body);
      if (made === null) {
        if (report) bump(report.unfit, rec[TYPE_AT]);
        return rec;
      }
      if (year === 2025 && rec[TYPE_AT] === 86 && report && pluginFlagged(body)) report.flaggedPlugins++;
      const wide = new Uint8Array(HEAD + made.length);
      wide.set(rec.subarray(0, HEAD), 0);
      wide.set(made, HEAD);
      // a record's size is a u64; none is 4 GB
      new DataView(wide.buffer).setUint32(0, wide.length, true);
      return wide;
    });
  }
  return out;
}

/** The record stream `raw` cut into records. */
function cut(raw: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let p = 0; p < raw.length; ) {
    const size = p + 4 <= raw.length ? u32At(raw, p) : 0;
    if (size < HEAD || p + size > raw.length) throw new Error(`the record at +0x${p.toString(16)} doesn't fit the drawing (size 0x${size.toString(16)})`);
    out.push(raw.subarray(p, p + size));
    p += size;
  }
  return out;
}

/** The container header `header` as Vectorworks writes it on a file exported for `year`. */
export function headerForYear(header: Uint8Array, year: number): Uint8Array {
  const out = header.slice();
  const format = FORMAT_OF[year];
  out.fill(0, STAMP_AT, STAMP_END);
  const stamp = `VectorWorks ${format}`;
  for (let i = 0; i < stamp.length; i++) out[STAMP_AT + i] = stamp.charCodeAt(i);
  out[FORMAT_AT] = format >> 8;
  out[FORMAT_AT + 1] = format & 0xff;
  if (out.length >= BUILD_END) out.fill(0, BUILD_AT, BUILD_END);
  if (year < 2026 && out.length > SETTING_2026) out[SETTING_2026] = 0;
  return out;
}

/** "3 walls" / "1 wall" for a note. */
function counted(n: number, word: string): string {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}

/**
 * `bytes` (a .vwx as Rodeo saves it) as Vectorworks saves it for `year`. Throws for a year not in
 * VWX_EXPORT_YEARS, and for a drawing whose own year isn't known or is newer than 2027. A file
 * already of that year or older comes back unchanged with a note saying so. The notes are plain
 * sentences without a full stop.
 */
export function exportForYear(bytes: Uint8Array, year: number): { bytes: Uint8Array; notes: string[] } {
  const from = VWX_EXPORT_YEARS.includes(year) ? fileYear(bytes) : null;
  if (from !== null && from <= NEWEST && from > year) {
    const out = wasm.call(1140, [bytes, year]);
    if (out !== NO_WASM) return out as { bytes: Uint8Array; notes: string[] };
  }
  return exportForYearTs(bytes, year);
}

/** exportForYear in TypeScript: the same bytes and notes as vwx.wasm's (operation 1140, year_export.rs). */
export function exportForYearTs(bytes: Uint8Array, year: number): { bytes: Uint8Array; notes: string[] } {
  if (!VWX_EXPORT_YEARS.includes(year)) throw new Error(`Rodeo doesn't write Vectorworks ${year} files (it writes ${VWX_EXPORT_YEARS.join(", ")})`);
  const from = fileYear(bytes);
  if (from === null) throw new Error("this drawing doesn't say which Vectorworks saved it, so it can't be saved for an older one");
  if (from > NEWEST) throw new Error(`this drawing is from Vectorworks ${from}, which is newer than Rodeo can save back from (${NEWEST})`);
  if (from <= year) {
    // a drawing Rodeo started before 2026-12-05 says no format: its header is made a 2026 one
    const made = madeHeader(bytes.subarray(0, Math.min(bytes.length, SETTING_2026 + 1)));
    if (!made) return { bytes, notes: from < year ? [`it is a Vectorworks ${from} drawing already, which Vectorworks ${year} opens as it is`] : [] };
    const out = bytes.slice();
    out.set(made, 0);
    return { bytes: out, notes: [] };
  }
  const c = readContainer(bytes);
  const report: YearReport = { unfit: new Map(), undetermined: new Map(), flaggedPlugins: 0 };
  const records = recordsForYear(cut(c.raw), from, year, report);
  const raw = new Uint8Array(records.reduce((n, r) => n + r.length, 0));
  let at = 0;
  for (const r of records) {
    raw.set(r, at);
    at += r.length;
  }
  const notes: string[] = [];
  for (const [type, n] of report.undetermined) {
    const open = UNDETERMINED.get(type);
    // the records stay in the layout of the year their first unknown step leads from: the drawing's own, or the year after
    const first = Math.max(...(open?.steps ?? []).filter((s) => s < from && s >= year));
    const left = Number.isFinite(first) ? first + 1 : from;
    const name = open?.name ?? `type ${type} record`;
    notes.push(`${counted(n, name)} ${n === 1 ? "keeps its" : "keep their"} Vectorworks ${left} layout, which Vectorworks ${year} may not read`);
  }
  const unfit = [...report.unfit.values()].reduce((a, b) => a + b, 0);
  if (unfit > 0) {
    const one = unfit === 1;
    notes.push(`${counted(unfit, "record")} ${one ? "was" : "were"} not laid out as Vectorworks ${from} lays ${one ? "it" : "them"} out and ${one ? "was left as it was" : "were left as they were"}`);
  }
  if (report.flaggedPlugins > 0) {
    notes.push(`${counted(report.flaggedPlugins, "plug-in object")} had ${report.flaggedPlugins === 1 ? "its" : "their"} flags placed for Vectorworks 2025 and before by a rule that is not checked against Vectorworks`);
  }
  return { bytes: writeContainer(headerForYear(c.header, year), raw), notes };
}
