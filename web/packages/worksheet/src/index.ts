// @rodeo.build/worksheet: reads and writes spreadsheet tables. Read: CSV, TSV (tab-delimited text), DIF, SYLK and
// XLSX workbooks, each sheet's values, bold, alignment, column widths and merges (text is UTF-8, or Windows-1252 when it
// isn't). Write: a table of text cells as tab, comma or semicolon text, DIF, SYLK, or an XLSX workbook with its formats.
// No DOM and no Node APIs in the code.

export * from "./read.ts";
export * from "./delimited.ts";
export * from "./xlsx.ts";
