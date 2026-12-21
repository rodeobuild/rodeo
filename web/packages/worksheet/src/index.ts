// @rodeo.build/worksheet: reads and writes spreadsheet tables. Read: CSV, TSV (tab-delimited text), DIF, SYLK and
// XLSX workbooks, each sheet's values, bold, alignment, column widths and merges (text is UTF-8, or Windows-1252 when it
// isn't). Write: a table of text cells as tab, comma or semicolon text, DIF, SYLK, or an XLSX workbook with its formats.
// No DOM and no Node APIs in the code. The readers and the text functions are also in Rust (worksheet.wasm, see
// wasm.ts), with the same results. Once a program hands the module over, workbooks are read there (twice as fast as the
// TypeScript); so are DIF and SYLK text from a few thousand rows or characters, windows1252 of a long text, and the
// DIF and SYLK writers of a few thousand rows (the gates below are where the first call of each wins, measured in
// worksheetRoute.check.ts). The text crosses as one string with its cells' counts (delimited.ts's flatRows), not a string
// a cell, which is what made the first versions slower. CSV and TSV (parseDelimited, delimitedText, readWorksheetFile's
// text) and formattedRows' number test go to the lean operations 20 to 23 (rust/src/cells.rs), which reach little code
// on a first call and send a long text a part at a time; each has an unwarmed gate (where a cold first call wins) and a
// warmed one (every size, once the editor's warm-up, warmWith below, has run). Below the gates, and until a module is
// handed over, the TypeScript does the work.

import { NO_WASM } from "@rodeo.build/format";
import {
  readWorksheetFile as readWorksheetFileTs,
  readXlsx as readXlsxTs,
  parseDif as parseDifTs,
  readSylk as readSylkTs,
  parseDelimited as parseDelimitedTs,
  cellOf,
  csvSeparatorTs,
  decodeTextTs,
  type ImportedCell,
  type ImportedSheet,
} from "./read.ts";
import {
  difText as difTextTs,
  sylkText as sylkTextTs,
  windows1252 as windows1252Ts,
  delimitedText as delimitedTextTs,
  flatRows,
  type DelimitedFormat,
} from "./delimited.ts";
import { formattedRows as formattedRowsTs, type ExportCell, type ExportMerge } from "./xlsx.ts";
import type { WorksheetGrid } from "@rodeo.build/vwx/worksheet";
import { cellsOfFile, flatCells, rowsOfCells } from "./flat.ts";
import { WARM_1252, WARM_CSV, WARM_GRID, WARM_ROWS } from "./warm.ts";
import { expandRows, expandSheets, type CompactRows } from "./compact.ts";
import { wasm } from "./wasm.ts";

export * from "./read.ts";
export * from "./delimited.ts";
export * from "./xlsx.ts";
export { wasm } from "./wasm.ts";

/**
 * DIF text of this many characters or more is read in the module (parseDif) while the module's op 5 is unwarmed. Chromium
 * (2026-12-15, the first call on a fresh page whose module came from the cache, op 5 not yet run there; TypeScript against
 * module, ms): 640,000 characters 8.68 against 9.68 (loses 11%), 740,000 9.78 against 10.96, 800,000 10.41 against 11.60
 * (loses), 900,000 13.80 against 12.47 (wins 10%), 1.1 million 15.8 against 13.9, 1.5 million 20.9 against 18.3. Gate
 * raised from 640,000 (which lost on this first call). Warm (op 5 run on the module, warmed by warmWith below) it wins at
 * every size measured: 2,000 characters 20.2 against 14.3 µs, 20,000 205 against 138, 640,000 6.6 against 4.4 ms.
 */
const DIF_READ_MIN_CHARS = 900_000;
/** The same once op 5 has run on the module (`wasm.warm(5)`): it wins from 2,000 characters on. */
const DIF_READ_WARM_MIN_CHARS = 0;
/**
 * SYLK text of this many characters or more is read in the module (readSylk, parseSylk) while op 6 is unwarmed. Chromium
 * (2026-12-15, cached-module fresh page, first call, TypeScript against module, ms): 120,000 characters 3.9 against 5.9
 * (loses 52%), 170,000 5.1 against 7.3 (loses 42%), 300,000 8.3 against 9.5 (loses 15%), 500,000 13.4 against 13.3 (wins 1%),
 * 800,000 23.5 against 19.2 (wins 18%). Gate raised from 170,000 (which lost on this first call). Warm it wins at every size
 * measured: 2,000 characters 35 against 31 µs, 20,000 368 against 288, 300,000 5.5 against 4.4 ms.
 */
const SYLK_READ_MIN_CHARS = 500_000;
/** The same once op 6 has run on the module (`wasm.warm(6)`): it wins from 2,000 characters on. */
const SYLK_READ_WARM_MIN_CHARS = 0;
/**
 * Text of this many characters or more is converted in the module (windows1252). Chromium (2026-12-15, cached-module fresh
 * page, first call, TypeScript against module, ms; the made-up text of CSV with accented and euro characters): 12,000
 * characters 0.92 against 1.56 (loses), 24,000 1.32 against 1.95 (loses 48%), 48,000 1.69 against 2.14 (loses 26%),
 * 200,000 3.41 against 3.69 (loses 8%), 400,000 6.03 against 5.85 (wins 3%). The gate is 400,000 (was 24,000, which lost
 * on this first call). Warm it is level at 12,000 to 48,000 characters and wins from 200,000 (1,780 against 1,285 µs).
 */
const WINDOWS_MIN_CHARS = 400_000;
/**
 * WINDOWS_MIN_CHARS once operation 11 has run on the module (the warm-up below). Since write.rs copies runs of ASCII
 * whole and looks up only characters from U+0100 (2026-12-17; plain node, warm, µs, module against TypeScript): CSV
 * with accented, euro and CJK characters 96 characters 1.43 against 1.50, 256 2.14 against 4.07, 5,200 29 against 80,
 * 260,000 1,025 against 3,994; plain ASCII 128 level (1.05 against 1.06), 192 1.13 against 1.56, 16,000 5.2 against
 * 111. Shorter text still loses (64 characters of ASCII 1.02 against 0.51): the call's own cost.
 */
export const WINDOWS_WARM_MIN_CHARS = 160;
/**
 * Rows from which difText gives the module its cells, as one text (delimited.ts's flatRows). Chromium (2026-12-15, cached
 * module, first call, TypeScript against module, ms; 8 cells a row): 1,000 rows 2.57 against 3.79 (loses 47%), 2,500 4.85
 * against 5.93 (loses 22%), 5,000 8.35 against 8.69 (loses 4%), 8,000 13.56 against 11.88 (wins 12%), 12,000 18.2 against
 * 15.8 (wins 13%). Gate raised from 2,500 rows (which lost on this first call). Warm it wins at every size measured.
 */
const DIF_WRITE_MIN_ROWS = 8_000;
/**
 * Rows from which sylkText gives the module its cells, as one text. Chromium (2026-12-15, cached module, first call,
 * TypeScript against module, ms; 8 cells a row): 2,000 rows 4.11 against 5.60 (loses 36%), 4,000 7.57 against 8.42 (loses
 * 11%), 8,000 14.36 against 13.64 (wins 5%). Gate raised from 4,000 rows (which lost on this first call).
 */
const SYLK_WRITE_MIN_ROWS = 8_000;
/**
 * DIF_WRITE_MIN_ROWS and SYLK_WRITE_MIN_ROWS once op 18 or 19 has run on the module (`wasm.warm(18)`, `wasm.warm(19)`:
 * the editor's warm-up, warmWith below), in the editor's state (warmModule hot, markWarm, warmHere; 8 cells a row), the
 * module's path called direct (no gate in the way). Chromium, fresh page a run, nine a side, medians, ms, module against
 * TypeScript (2026-12-18): difText first call 100 rows 0.57 against 0.40 (loses 44%), 150 rows 0.69 against 0.53 (loses
 * 30%), 200 rows 0.84 against 1.12, 300 rows 0.99 against 0.97 (2% slower), 600 rows 1.75 against 2.32; warm 100 rows
 * 0.24 against 0.26, 300 rows 0.52 against 0.69, 600 rows 0.99 against 1.39. sylkText first call 150 rows 0.69 against
 * 0.58 (loses 19%), 200 rows 0.85 against 1.09, 300 rows 1.10 against 1.08 (2% slower), 600 rows 1.74 against 2.23; warm
 * 300 rows 0.61 against 0.81. The first call crosses between 150 and 200 rows, and 300 is kept: within the 5% rule's
 * tolerance at 300 and winning from 200 (TypeScript's first call is noisy, 5 to 10%). Was 300 (the same numbers were taken
 * 2026-12-18 with a gated path in the page; not re-measured then).
 */
/*
 * Chromium (2026-12-18, opt-wire-raw: the warm-up's sheet now 45 rows of the kinds a sheet holds, warm.ts), the editor's
 * state with a 50 ms idle before the call, fresh pages, fifteen a side interleaved with the old warm-up, medians, ms,
 * TypeScript against the module, first / warm, eight cells a row:
 * difText 30 rows 0.150 / 0.060 against 0.195 / 0.035 (loses first), 60 rows 0.200 / 0.105 against 0.195 / 0.060,
 * 100 rows 0.255 / 0.150 against 0.245 / 0.090 (the old warm-up: 0.325 first), 150 rows 0.335 / 0.230 against 0.325 /
 * 0.145. sylkText 60 rows 0.190 / 0.105 against 0.190 / 0.065, but 100 rows 0.210 / 0.145 against 0.255 / 0.095 and 120
 * rows 0.240 / 0.180 against 0.255 / 0.115 (lose first), 150 rows 0.320 / 0.255 against 0.325 / 0.165 (2% slower first,
 * 35% faster warm: rule 6's tolerance). So difText from 60 rows and sylkText from 150 (both were 300).
 */
export const DIF_WRITE_WARM_MIN_ROWS = 60;
/** See DIF_WRITE_WARM_MIN_ROWS. */
export const SYLK_WRITE_WARM_MIN_ROWS = 150;

/**
 * The file's text (read.ts's decodeTextTs), in worksheet.wasm's op 4 once the module is in use. The module copies the
 * bytes in and the text out: 0.58 to 0.91 ms warm against the TypeScript's 0.31 for 2.3 MB (2026-12-15), so this is
 * slower; routed for parity, checked in worksheetTextWasm.check.ts.
 */
export function decodeText(bytes: Uint8Array): string {
  const out = wasm.call(4, [bytes]);
  return out === NO_WASM ? decodeTextTs(bytes) : (out as string);
}

/**
 * The separator a CSV's first line uses (read.ts's csvSeparatorTs), in worksheet.wasm's op 3. The module takes the whole
 * text in, so it loses to the TypeScript on big files (0.23 ms warm against 0.001 for 50,000 rows, 2026-12-15); routed
 * for parity, checked in worksheetTextWasm.check.ts.
 */
export function csvSeparator(text: string): "," | ";" {
  const out = wasm.call(3, [text]);
  return out === NO_WASM ? csvSeparatorTs(text) : (out as "," | ";");
}

/**
 * The sheets a file holds (read.ts's readWorksheetFile): a workbook read in worksheet.wasm when `wasm` has the module;
 * text decoded here, then read as read.ts reads it, each reader through its gate (parseDif, readSylk, and CSV and TSV
 * through delimitedSheetRows). The whole text file went to the module (op 0) until 2026-12-14, whose first call lost
 * from about 10,000 rows of CSV (20.5 ms against 20.0) and warm or not at 100,000 (153 against 148).
 */
export function readWorksheetFile(fileName: string, bytes: Uint8Array): ImportedSheet[] {
  const ext = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? "";
  // an old Excel workbook is refused with read.ts's message
  if (ext === "xls" || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) return readWorksheetFileTs(fileName, bytes);
  if (ext === "xlsx" || ext === "xlsm" || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return readWorksheetFileWasm(fileName, bytes) ?? readWorksheetFileTs(fileName, bytes);
  const base = fileName.replace(/\.[^.]+$/, "");
  const text = decodeText(bytes);
  if (ext === "dif" || /^TABLE\r?\n0,1/.test(text)) return [{ name: base, rows: parseDif(text), widths: [] }];
  if (ext === "slk" || ext === "sylk" || /^ID;/.test(text)) {
    const sylk = readSylk(text);
    return [{ name: base, rows: sylk.rows, widths: sylk.widths }];
  }
  return [{ name: base, rows: delimitedSheetRows(text, ext === "csv" ? csvSeparator(text) : "\t"), widths: [] }];
}

/**
 * CSV or TSV text of this many characters or more is read as a sheet in the module (delimitedSheetRows, op 22) while it
 * is unwarmed. Chromium (2026-12-15, cached-module fresh page, op 22 not yet run there; TypeScript against module, ms,
 * the made-up CSV of 8 cells a row): 10,000 characters 0.75 against 1.57 (loses), 25,000 1.65 against 1.79 (loses 8%),
 * 30,000 1.90 against 1.95 (loses 3%), 40,000 2.45 against 2.20 (wins 10%), 50,000 2.47 against 2.33 (wins 5%). The gate is
 * 30,000: the first call within 3% of the TypeScript's, and warm it wins from 1,000 characters on (30,000: 680 against 179 µs).
 * Was 50,000 (from fresh-process numbers with no cache). worksheetRoute.check.ts times it in fresh processes.
 */
export const FILE_READ_MIN_CHARS = 30_000;
/**
 * The same once op 22 has run on the module (`wasm.warm(22)`, the editor's warm-up), in the editor's state, the module's
 * path called direct. Chromium (2026-12-18, one fresh page a run, first call; module against TypeScript, ms, 8 cells a
 * row): 2 rows (99 characters) 0.28 against 0.30, 10 rows (536 characters) 0.30 against 0.34, warm 0.01 against 0.01 to 0.04.
 * Node (worksheetRoute.check.ts, 2026-12-18, warmed side, first call): 10 rows 0.47 against 0.76 ms, 100 rows 0.58 against
 * 1.04, 1,000 rows 1.64 against 7.52. The gate is 0: the module's first call is no slower than the TypeScript's at any
 * size measured, in Node or Chromium.
 */
export const FILE_READ_WARM_MIN_CHARS = 0;

/** Whether delimitedSheetRows reads this text in the module: it is in use, and the text is past the gate for how warm it is. */
export function fileReadRouted(text: string): boolean {
  return wasm.inUse() && text.length >= (wasm.warm(22) ? FILE_READ_WARM_MIN_CHARS : FILE_READ_MIN_CHARS);
}

/** A CSV's or TSV's cells as readWorksheetFile reads them (parseDelimited, then cellOf), in worksheet.wasm past fileReadRouted's gate. */
export function delimitedSheetRows(text: string, sep: string): (ImportedCell | null)[][] {
  if (fileReadRouted(text)) {
    const r = delimitedSheetRowsWasm(text, sep);
    if (r) return r;
  }
  return parseDelimitedTs(text, sep).map((r) => r.map(cellOf));
}

/** delimitedSheetRows in the module (op 22, cells.rs), whatever the size; undefined when the module is not in use or hands it back. */
export function delimitedSheetRowsWasm(text: string, sep: string): (ImportedCell | null)[][] | undefined {
  const out: (ImportedCell | null)[][] = [];
  const read = textInParts(text, sep, 22, (part, r) => {
    const [a, nums] = r as [Uint32Array, Float64Array];
    cellsOfFile(part, a, nums, out);
    return a[2];
  });
  return read ? out : undefined;
}

/**
 * UTF-16 units of text one call of operations 20 and 22 reads at most. A longer text goes to the module a part at a
 * time, each part to its last whole row, so the module's memory stays about ten megabytes: a call reserves four times
 * its input, and a first call that grows the memory by tens of megabytes (100,000 rows of CSV, 6.7 million characters,
 * took it to 41 MB) brought on two full collections in the engine, and lost (53 ms against the TypeScript's 45; 34 ms
 * with the memory grown beforehand). 2026-12-14.
 */
const PART_UNITS = 1 << 20;
/**
 * Cells one call of operations 21 and 23 takes at about most, for the same reason: a bigger sheet goes a part of whole
 * rows at a time, each part ending at a row with a value in it (the module drops a part's trailing empty rows, as
 * delimitedText drops the sheet's); a bigger grid a part of its cells at a time.
 */
const PART_CELLS = 1 << 17;
/** The part sizes in use, which worksheetFlatWasm.check.ts makes small to check that the parts join to the bit. */
export const parts = { units: PART_UNITS, cells: PART_CELLS };

/**
 * Sends `text` to operation `op` (20 or 22) a part at a time, each answer to `take` with its part, which gives how many
 * units the part's rows were; a part with no whole row (a quoted value longer than a part) is sent again twice as long.
 * False when the module is not in use or hands a part back.
 */
function textInParts(text: string, sep: string, op: number, take: (part: string, r: unknown) => number): boolean {
  const n = text.length;
  let at = 0;
  let size = parts.units;
  do {
    let end = at + size;
    const last = end >= n;
    if (last) end = n;
    // a part never ends between the two units of a surrogate pair, which could not cross alone
    else if ((text.charCodeAt(end - 1) & 0xfc00) === 0xd800) end--;
    const part = at === 0 && last ? text : text.slice(at, end);
    const r = wasm.call(op, [part, sep, !last]);
    if (r === NO_WASM) return false;
    const read = take(part, r);
    if (last) break;
    if (read === 0) size *= 2;
    else {
      at += read;
      size = parts.units;
    }
  } while (at < n);
  return true;
}

/** readWorksheetFile in the module (op 0), whatever the file; undefined when the module is not in use or hands it back. */
export function readWorksheetFileWasm(fileName: string, bytes: Uint8Array): ImportedSheet[] | undefined {
  const r = wasm.call(0, [fileName, bytes]);
  return r === NO_WASM ? undefined : expandSheets(r as ImportedSheet[]);
}

/** A workbook's sheets (readXlsx), in worksheet.wasm when `wasm` has the module. */
export function readXlsx(bytes: Uint8Array): ImportedSheet[] {
  const r = wasm.call(1, [bytes]);
  return r === NO_WASM ? readXlsxTs(bytes) : expandSheets(r as ImportedSheet[]);
}

/** DIF's rows (read.ts's parseDif), in worksheet.wasm from DIF_READ_MIN_CHARS characters (DIF_READ_WARM_MIN_CHARS once warm). */
export function parseDif(text: string): (ImportedCell | null)[][] {
  if (text.length >= (wasm.warm(5) ? DIF_READ_WARM_MIN_CHARS : DIF_READ_MIN_CHARS)) {
    const r = wasm.call(5, [text]);
    if (r !== NO_WASM) return expandRows(r as CompactRows);
  }
  return parseDifTs(text);
}

/** A SYLK file's cells and column widths (read.ts's readSylk), in worksheet.wasm from SYLK_READ_MIN_CHARS characters (SYLK_READ_WARM_MIN_CHARS once warm). */
export function readSylk(text: string): { rows: (ImportedCell | null)[][]; widths: (number | undefined)[] } {
  if (text.length >= (wasm.warm(6) ? SYLK_READ_WARM_MIN_CHARS : SYLK_READ_MIN_CHARS)) {
    const r = wasm.call(6, [text]) as { rows: CompactRows; widths: (number | undefined)[] } | typeof NO_WASM;
    if (r !== NO_WASM) return { rows: expandRows(r.rows), widths: r.widths };
  }
  return readSylkTs(text);
}

/** SYLK's cells (read.ts's parseSylk): readSylk's rows. */
export function parseSylk(text: string): (ImportedCell | null)[][] {
  return readSylk(text).rows;
}

/** The text in Windows-1252 and how many characters it lost (delimited.ts's windows1252), in worksheet.wasm from WINDOWS_MIN_CHARS characters (WINDOWS_WARM_MIN_CHARS once warm). */
export function windows1252(text: string): { bytes: Uint8Array; lost: number } {
  if (text.length >= (wasm.warm(11) ? WINDOWS_WARM_MIN_CHARS : WINDOWS_MIN_CHARS)) {
    const r = wasm.call(11, [text]);
    if (r !== NO_WASM) return r as { bytes: Uint8Array; lost: number };
  }
  return windows1252Ts(text);
}

/** The rows as DIF (delimited.ts), the cells given to the module as one text from DIF_WRITE_MIN_ROWS rows. */
export function difText(rows: readonly (readonly string[])[], title: string): string {
  if (wasm.inUse() && rows.length >= (wasm.warm(18) ? DIF_WRITE_WARM_MIN_ROWS : DIF_WRITE_MIN_ROWS)) {
    const f = flatRows(rows);
    const r = wasm.call(18, [f.text, f.cells, title]);
    if (r !== NO_WASM) return r as string;
  }
  return difTextTs(rows, title);
}

/** The rows as SYLK (delimited.ts), the cells given to the module as one text from SYLK_WRITE_MIN_ROWS rows. */
export function sylkText(rows: readonly (readonly string[])[]): string {
  if (wasm.inUse() && rows.length >= (wasm.warm(19) ? SYLK_WRITE_WARM_MIN_ROWS : SYLK_WRITE_MIN_ROWS)) {
    const f = flatRows(rows);
    const r = wasm.call(19, [f.text, f.cells]);
    if (r !== NO_WASM) return r as string;
  }
  return sylkTextTs(rows);
}

/**
 * Text of this many characters or more is parsed in the module (parseDelimited, op 20) while it is unwarmed. Node (2026-12-18,
 * fresh processes, first call from a collected heap, module against TypeScript, ms, the route check's made-up CSV):
 * 770,855 characters (12,000 rows) 14.7 against 14.3 (loses 3%, twice), 971,902 (15,000 rows) 12.5 against 13.5, 1.3 million
 * (20,000 rows) 13.2 against 22.2. So the gate is 900,000 characters; was 640,000, which routed the loss at 770,855.
 */
export const DELIMITED_READ_MIN_CHARS = 900_000;
/**
 * The same once op 20 has run on the module (`wasm.warm(20)`), in the editor's state. Chromium (2026-12-18, one fresh page a
 * run, first call; module against TypeScript, ms): 2 rows (99 characters) 0.185 against 0.23, 10 rows (536) 0.195 against
 * 0.24, which wins there, but Node (worksheetRoute.check.ts, 2026-12-18, warmed side) has the module 9% behind at 10 rows
 * (0.24 against 0.22 ms) and 5% at 100 rows (0.46 against 0.44), and wins from 1,000 rows (1.23 against 2.15). Both must
 * hold within 5%, so the gate stays at 3,000 characters (about 25 rows).
 * Chromium (2026-12-18, opt-wire-raw: the warm-up's sheet now 45 rows of the kinds a sheet holds, warm.ts), the editor's
 * state with a 50 ms idle before the call, fresh pages, fifteen a side interleaved with the old warm-up, medians, ms,
 * TypeScript against the module, first / warm, eight cells a row:
 * 100 rows (5,566 characters) 0.325 / 0.060 against 0.195 / 0.050, 150 rows (8,415) 0.360 / 0.075 against 0.245 / 0.095,
 * 300 rows (17,751) 0.420 / 0.095 against 0.325 / 0.105, 600 rows (35,635) 0.600 / 0.185 against 0.480 / 0.200, 1,000
 * rows (59,485) 0.795 / 0.605 against 0.665 / 0.310, 2,000 rows 1.135 / 0.620 against 1.050 / 0.565, 4,000 rows 1.90 /
 * 1.27 against 1.78 / 1.12. The first call wins at every size, but from 150 to 600 rows the module loses warm (rule 6:
 * a routed size must win warm), the old warm-up alike, so the gate is 59,000 characters (was 3,000). Next: what the
 * module's path costs warm there (the cells' slices made in JavaScript from the offsets).
 */
export const DELIMITED_READ_WARM_MIN_CHARS = 59_000;
/**
 * Sheets of this many cells or more are written in the module (delimitedText, op 21) while it is unwarmed: level from
 * 5,000 to 7,000 rows of eight cells (4.28 ms against 4.24 at 7,000), winning from 9,000 (4.7 against 5.5); 80,000 cells.
 */
export const DELIMITED_WRITE_MIN_CELLS = 80_000;
/**
 * The same once op 21 has run on the module (`wasm.warm(21)`), in the editor's state, the module's path called direct (a
 * gate cannot hide it). Chromium (2026-12-18, one fresh page a run, first call; module against TypeScript, ms, 8 cells a
 * row): 1 row 0.175 against 0.205, 2 rows 0.175 against 0.23, 4 rows 0.18 against 0.26, 10 rows 0.16 against 0.26 (base
 * module; 0.175 against 0.26 with the sized writer), 100 rows 0.28 against 0.435, 500 rows 0.75 against 0.99, 2,000 rows
 * 1.60 against 2.68 (the base module, 1.51 with the current one); warm, every size from 1 row level or better, 2,000 rows
 * 1.13 against 1.49. Node (worksheetRoute.check.ts, 2026-12-18, warmed side, first call): 10 rows 0.20 against 0.36 ms,
 * 100 rows 0.29 against 0.36, 1,000 rows 1.01 against 1.42. The gate is 0.
 * Was 24,000 cells (3,000 rows), from a 2,000-row first call that lost 15%: that run never reached the module, since
 * 2,000 rows is 16,000 cells, under the gate it measured.
 */
export const DELIMITED_WRITE_WARM_MIN_CELLS = 0;

/** Cells in a sheet's rows. */
function cellCount(rows: readonly (readonly string[])[]): number {
  let n = 0;
  for (let i = 0; i < rows.length; i++) n += rows[i].length;
  return n;
}

/** Whether parseDelimited reads this text in the module: it is in use, and the text is past the gate for how warm it is. */
export function delimitedReadRouted(text: string): boolean {
  return wasm.inUse() && text.length >= (wasm.warm(20) ? DELIMITED_READ_WARM_MIN_CHARS : DELIMITED_READ_MIN_CHARS);
}

/** Whether delimitedText writes these rows in the module: it is in use, and the sheet is past the gate for how warm it is. */
export function delimitedWriteRouted(rows: readonly (readonly string[])[]): boolean {
  return wasm.inUse() && cellCount(rows) >= (wasm.warm(21) ? DELIMITED_WRITE_WARM_MIN_CELLS : DELIMITED_WRITE_MIN_CELLS);
}

/** Delimited text's rows (read.ts's parseDelimited), in worksheet.wasm past delimitedReadRouted's gate. */
export function parseDelimited(text: string, sep: string): string[][] {
  if (delimitedReadRouted(text)) {
    const r = parseDelimitedWasm(text, sep);
    if (r) return r;
  }
  return parseDelimitedTs(text, sep);
}

/** The rows as delimited text (delimited.ts's delimitedText), in worksheet.wasm past delimitedWriteRouted's gate. */
export function delimitedText(rows: readonly (readonly string[])[], format: DelimitedFormat): string {
  if (delimitedWriteRouted(rows)) {
    const r = delimitedTextWasm(rows, format);
    if (r !== undefined) return r;
  }
  return delimitedTextTs(rows, format);
}

/** parseDelimited in the module (op 20, cells.rs), whatever the size; undefined when the module is not in use or hands it back. */
export function parseDelimitedWasm(text: string, sep: string): string[][] | undefined {
  const out: string[][] = [];
  const read = textInParts(text, sep, 20, (part, r) => {
    rowsOfCells(part, r as Uint32Array, out);
    return (r as Uint32Array)[2];
  });
  return read ? out : undefined;
}

/** delimitedText in the module (op 21, cells.rs), whatever the size; undefined when the module is not in use or hands it back. */
export function delimitedTextWasm(rows: readonly (readonly string[])[], format: DelimitedFormat): string | undefined {
  let text = "";
  let start = 0;
  while (start < rows.length || start === 0) {
    let end = start;
    let cells = 0;
    while (end < rows.length && cells < parts.cells) cells += rows[end++].length;
    while (end < rows.length && rows[end - 1].every((v) => v === "")) end++;
    const f = start === 0 && end === rows.length ? flatCells(rows) : flatCells(rows, start, end);
    const r = wasm.call(21, [f.text, f.cells, format]);
    if (r === NO_WASM) return undefined;
    text += r as string;
    if (end === rows.length) break;
    start = end;
  }
  return text;
}

// the module's warm-up (format's WasmSlot.warmWith): a made-up CSV text read and a made-up sheet written as CSV and as
// tab-delimited text, so ops 20 and 21's usual code runs once; here (warmHere) through parseDelimitedWasm and
// delimitedTextWasm, so their TypeScript (flatCells, rowsOfCells) runs too
wasm.warmWith(
  () => {
    const f = flatCells(WARM_ROWS);
    const r = flatRows(WARM_ROWS);
    return [
      [20, [WARM_CSV, ","]],
      [20, [WARM_CSV, ",", true]],
      [21, [f.text, f.cells, "comma"]],
      [21, [f.text, f.cells, "tab"]],
      [22, [WARM_CSV, ","]],
      [23, [WARM_GRID.cells.map((c) => c.text).join("\u0000"), WARM_GRID.cells.length]],
      // DIF and SYLK reads (parseDif, readSylk), warmed so their gates drop to 0 (the DIF and SYLK constants above)
      [5, [difTextTs(WARM_ROWS, "warm")]],
      [6, [sylkTextTs(WARM_ROWS)]],
      // DIF and SYLK writes (difText, sylkText), warmed so their gates drop (DIF_WRITE_WARM_MIN_ROWS, SYLK_WRITE_WARM_MIN_ROWS)
      [18, [r.text, r.cells, "warm"]],
      [19, [r.text, r.cells]],
      // Windows-1252 text (windows1252), warmed so its gate drops (WINDOWS_WARM_MIN_CHARS)
      [11, [WARM_1252]],
    ];
  },
  () => {
    delimitedSheetRowsWasm(WARM_CSV, ",");
    parseDelimitedWasm(WARM_CSV, ",");
    delimitedTextWasm(WARM_ROWS, "comma");
    delimitedTextWasm(WARM_ROWS, "tab");
    formattedRowsWasm(WARM_ROWS, WARM_GRID);
    wasm.call(5, [difTextTs(WARM_ROWS, "warm")]);
    wasm.call(6, [sylkTextTs(WARM_ROWS)]);
    const f = flatRows(WARM_ROWS);
    wasm.call(18, [f.text, f.cells, "warm"]);
    wasm.call(19, [f.text, f.cells]);
    wasm.call(11, [WARM_1252]);
  },
);

/**
 * Grids of this many cells or more are formatted with the module's numbers (formattedRows, op 23) while it is unwarmed:
 * a fresh first call loses to 3,500 rows of eight cells (5.9 ms against 5.0), is level at 5,000 (6.6 against 6.7) and
 * wins from 7,000 (8.0 against 9.0); 60,000 cells (7,500 rows).
 */
export const FORMAT_MIN_CELLS = 60_000;
/**
 * The same once op 23 has run on the module (`wasm.warm(23)`). Warm calls (plain node, 2026-12-17, eight cells a row,
 * µs, module against TypeScript): 2 rows 2.2 against 2.4, 5 rows 3.6 against 6.1, 100 rows 55 against 122, 1,000 rows
 * 546 against 1,153; one row of eight loses (1.7 against 1.2: the call's own cost). A first call after the warm-up is
 * level with the TypeScript's at 2 to 100 rows (worksheetRoute.check.ts's warmed column, 0.17 to 0.42 ms either way: the
 * loop around the numbers, which both run, is most of it). Was 800 cells, set from first calls alone.
 * Chromium (2026-12-18, the editor's state, first call; module against TypeScript, ms, eight cells a row): 2 rows 0.28
 * against 0.225 (loses), 10 rows 0.265 against 0.27, 30 rows 0.36 against 0.37 (wins 3%), 100 rows 0.55 against 0.585,
 * 400 rows 1.10 against 1.48, 1,000 rows 2.00 against 2.85. So 240 cells (30 rows): the first call is level or better from
 * there, and warm the module wins at every size measured. Was 16 cells, which lost the first call at 2 rows.
 * Chromium (2026-12-18, opt-wire-raw: the warm-up's sheet now 45 rows of the kinds a sheet holds, warm.ts), the editor's
 * state with a 50 ms idle before the call, fresh pages, fifteen a side interleaved with the old warm-up, medians, ms,
 * TypeScript against the module, first / warm, eight cells a row:
 * 3 rows 0.135 / 0.000 against 0.145 / 0.005 (loses), 5 rows 0.150 / 0.005 against 0.135 / 0.005, 10 rows 0.170 /
 * 0.015 against 0.170 / 0.010, 20 rows 0.190 / 0.040 against 0.180 / 0.020, 30 rows 0.210 / 0.055 against 0.200 /
 * 0.035. So 40 cells (5 rows; was 240).
 */
export const FORMAT_WARM_MIN_CELLS = 40;

/** Whether formattedRows asks the module which cells are numbers: it is in use, and the grid is past the gate for how warm it is. */
export function formatRouted(grid: WorksheetGrid): boolean {
  const cells = grid.cells;
  return wasm.inUse() && Array.isArray(cells) && cells.length >= (wasm.warm(23) ? FORMAT_WARM_MIN_CELLS : FORMAT_MIN_CELLS);
}

/**
 * A worksheet's rows for a workbook (xlsx.ts's formattedRows), past formatRouted's gate with each grid cell's
 * isPlainNumber (nine tenths of the TypeScript's time) answered by the module in one call.
 */
export function formattedRows(rows: readonly (readonly string[])[], grid: WorksheetGrid): { rows: (string | ExportCell)[][]; merges: ExportMerge[] } {
  if (formatRouted(grid)) {
    const r = formattedRowsWasm(rows, grid);
    if (r) return r;
  }
  return formattedRowsTs(rows, grid);
}

/**
 * formattedRows with the module's numbers (op 23), whatever the size: the grid's texts cross as one text joined by NUL,
 * a byte a cell comes back, and the rest is xlsx.ts's loop. Undefined when the module is not in use or hands it back,
 * or a cell is no object with a text (xlsx.ts's own then runs, and fails or not as it does).
 */
export function formattedRowsWasm(rows: readonly (readonly string[])[], grid: WorksheetGrid): { rows: (string | ExportCell)[][]; merges: ExportMerge[] } | undefined {
  const cells = grid.cells;
  if (!Array.isArray(cells) || cells.length === 0) return undefined;
  const texts: string[] = new Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (c === null || typeof c !== "object" || typeof c.text !== "string") return undefined;
    texts[i] = c.text;
  }
  // a part of parts.cells texts at a time (PART_CELLS)
  let plain: Uint8Array;
  if (cells.length <= parts.cells) {
    const flags = wasm.call(23, [texts.join("\u0000"), cells.length]);
    if (flags === NO_WASM) return undefined;
    plain = flags as Uint8Array;
  } else {
    plain = new Uint8Array(cells.length);
    for (let at = 0; at < cells.length; at += parts.cells) {
      const part = texts.slice(at, at + parts.cells);
      const flags = wasm.call(23, [part.join("\u0000"), part.length]);
      if (flags === NO_WASM) return undefined;
      plain.set(flags as Uint8Array, at);
    }
  }
  const out: (string | ExportCell)[][] = rows.map((r) => [...r]);
  const merges: ExportMerge[] = [];
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (!out[c.row] || c.col >= out[c.row].length) continue;
    const general = plain[i] ? "right" : "left";
    const align = c.align !== general ? { align: c.align } : {};
    if (c.bold || "align" in align) out[c.row][c.col] = { text: c.text, ...(c.bold ? { bold: true } : {}), ...align };
    if (c.rowSpan > 1 || c.colSpan > 1) merges.push({ from: { row: c.row, col: c.col }, to: { row: c.row + c.rowSpan - 1, col: c.col + c.colSpan - 1 } });
  }
  return { rows: out, merges };
}
