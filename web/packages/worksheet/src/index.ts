// @rodeo.build/worksheet: reads and writes spreadsheet tables. Read: CSV, TSV (tab-delimited text), DIF, SYLK and
// XLSX workbooks, each sheet's values, bold, alignment, column widths and merges (text is UTF-8, or Windows-1252 when it
// isn't). Write: a table of text cells as tab, comma or semicolon text, DIF, SYLK, or an XLSX workbook with its formats.
// No DOM and no Node APIs in the code. The readers and the text functions are also in Rust (worksheet.wasm, see
// wasm.ts), with the same results. Once a program hands the module over, workbooks are read there (twice as fast as the
// TypeScript); so are DIF and SYLK text from a few thousand rows or characters, windows1252 of a long text, and the
// DIF and SYLK writers of a few thousand rows (the gates below are where the first call of each wins, measured in
// worksheetRoute.check.ts). The text crosses as one string with its cells' counts (delimited.ts's flatRows), not a string
// a cell, which is what made the first versions slower. Below the gates, and until a module is handed over, the
// TypeScript does the work. parseDelimited, delimitedText and formattedRows stay TypeScript: their first calls lose at
// every size measured (see RUST-COVERAGE.md).

import { NO_WASM } from "@rodeo.build/format";
import {
  readWorksheetFile as readWorksheetFileTs,
  readXlsx as readXlsxTs,
  parseDif as parseDifTs,
  readSylk as readSylkTs,
  type ImportedCell,
  type ImportedSheet,
} from "./read.ts";
import { difText as difTextTs, sylkText as sylkTextTs, windows1252 as windows1252Ts, flatRows } from "./delimited.ts";
import { expandRows, expandSheets, type CompactRows } from "./compact.ts";
import { wasm } from "./wasm.ts";

export * from "./read.ts";
export * from "./delimited.ts";
export * from "./xlsx.ts";
export { wasm } from "./wasm.ts";

/**
 * DIF text of this many characters or more is read in the module (parseDif). A fresh first call wins from about 575,000
 * characters (14.6 ms against 14.9, a 2% margin; at 510,000 characters the module is 13.8 against 13.6 and loses): 640,000 wins by 8% (5,000 rows
 * 16.1 against 17.5), so the gate is 640,000 (worksheetRoute.check.ts, five fresh processes a side).
 */
const DIF_READ_MIN_CHARS = 640_000;
/**
 * SYLK text of this many characters or more is read in the module (readSylk, parseSylk). A fresh first call loses at
 * 107,000 to 138,000 characters (7.2 against 6.8 at 123,000) and wins from 172,000 (8.4 against 8.9, 5%): the gate is 170,000.
 */
const SYLK_READ_MIN_CHARS = 170_000;
/** Text of this many characters or more is converted in the module (windows1252): 24,918 characters win on a first call (worksheetRoute.check.ts). */
const WINDOWS_MIN_CHARS = 24_000;
/** Rows from which difText gives the module its cells, as one text (delimited.ts's flatRows). */
const DIF_WRITE_MIN_ROWS = 2_500;
/** Rows from which sylkText gives the module its cells, as one text. */
const SYLK_WRITE_MIN_ROWS = 4_000;

/** The sheets a file holds: a workbook read in worksheet.wasm when `wasm` has the module, text and the rest in TypeScript. */
export function readWorksheetFile(fileName: string, bytes: Uint8Array): ImportedSheet[] {
  const ext = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? "";
  // an old Excel workbook is refused with read.ts's message; workbooks and text (CSV, TSV, DIF, SYLK) are read faster
  // in the module (worksheetWasm.check.ts times both: text files 1.4 to 1.9 times, even when tiny)
  if (ext === "xls" || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) return readWorksheetFileTs(fileName, bytes);
  const r = wasm.call(0, [fileName, bytes]);
  return r === NO_WASM ? readWorksheetFileTs(fileName, bytes) : expandSheets(r as ImportedSheet[]);
}

/** A workbook's sheets (readXlsx), in worksheet.wasm when `wasm` has the module. */
export function readXlsx(bytes: Uint8Array): ImportedSheet[] {
  const r = wasm.call(1, [bytes]);
  return r === NO_WASM ? readXlsxTs(bytes) : expandSheets(r as ImportedSheet[]);
}

/** DIF's rows (read.ts's parseDif), in worksheet.wasm from DIF_READ_MIN_CHARS characters. */
export function parseDif(text: string): (ImportedCell | null)[][] {
  if (text.length >= DIF_READ_MIN_CHARS) {
    const r = wasm.call(5, [text]);
    if (r !== NO_WASM) return expandRows(r as CompactRows);
  }
  return parseDifTs(text);
}

/** A SYLK file's cells and column widths (read.ts's readSylk), in worksheet.wasm from SYLK_READ_MIN_CHARS characters. */
export function readSylk(text: string): { rows: (ImportedCell | null)[][]; widths: (number | undefined)[] } {
  if (text.length >= SYLK_READ_MIN_CHARS) {
    const r = wasm.call(6, [text]) as { rows: CompactRows; widths: (number | undefined)[] } | typeof NO_WASM;
    if (r !== NO_WASM) return { rows: expandRows(r.rows), widths: r.widths };
  }
  return readSylkTs(text);
}

/** SYLK's cells (read.ts's parseSylk): readSylk's rows. */
export function parseSylk(text: string): (ImportedCell | null)[][] {
  return readSylk(text).rows;
}

/** The text in Windows-1252 and how many characters it lost (delimited.ts's windows1252), in worksheet.wasm from WINDOWS_MIN_CHARS characters. */
export function windows1252(text: string): { bytes: Uint8Array; lost: number } {
  if (text.length >= WINDOWS_MIN_CHARS) {
    const r = wasm.call(11, [text]);
    if (r !== NO_WASM) return r as { bytes: Uint8Array; lost: number };
  }
  return windows1252Ts(text);
}

/** The rows as DIF (delimited.ts), the cells given to the module as one text from DIF_WRITE_MIN_ROWS rows. */
export function difText(rows: readonly (readonly string[])[], title: string): string {
  if (rows.length >= DIF_WRITE_MIN_ROWS) {
    const f = flatRows(rows);
    const r = wasm.call(18, [f.text, f.cells, title]);
    if (r !== NO_WASM) return r as string;
  }
  return difTextTs(rows, title);
}

/** The rows as SYLK (delimited.ts), the cells given to the module as one text from SYLK_WRITE_MIN_ROWS rows. */
export function sylkText(rows: readonly (readonly string[])[]): string {
  if (rows.length >= SYLK_WRITE_MIN_ROWS) {
    const f = flatRows(rows);
    const r = wasm.call(19, [f.text, f.cells]);
    if (r !== NO_WASM) return r as string;
  }
  return sylkTextTs(rows);
}
