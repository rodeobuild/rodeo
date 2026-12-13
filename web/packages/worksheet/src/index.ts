// @rodeo.build/worksheet: reads and writes spreadsheet tables. Read: CSV, TSV (tab-delimited text), DIF, SYLK and
// XLSX workbooks, each sheet's values, bold, alignment, column widths and merges (text is UTF-8, or Windows-1252 when it
// isn't). Write: a table of text cells as tab, comma or semicolon text, DIF, SYLK, or an XLSX workbook with its formats.
// No DOM and no Node APIs in the code. The readers are also in Rust (worksheet.wasm, see wasm.ts), with the same
// results. Once a program hands the module over, workbooks are read there (twice as fast as the TypeScript); text (CSV,
// tab-separated, DIF, SYLK) stays in the TypeScript, which V8's own string code makes as fast as the module.

import { NO_WASM } from "@rodeo.build/format";
import { readWorksheetFile as readWorksheetFileTs, readXlsx as readXlsxTs, type ImportedSheet } from "./read.ts";
import { expandSheets } from "./compact.ts";
import { wasm } from "./wasm.ts";

export * from "./read.ts";
export * from "./delimited.ts";
export * from "./xlsx.ts";
export { wasm } from "./wasm.ts";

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

// parseDelimited, csvSeparator, decodeText, parseDif, readSylk and cellOf are read.ts's own (export * above): the module
// has them too (operations 2 to 7, which worksheetWasm.check.ts compares), but each alone crosses its text in and its
// answer out for little work; a whole file read (operation 0, above) is where the module wins.
