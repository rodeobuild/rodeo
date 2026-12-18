// worksheet.wasm's warm-up inputs (format's WasmSlot.warmWith, see "First calls" in format/src/wasm.ts): a made-up CSV
// text and sheet that run parseCells' and delimitedCells' usual code once (index.ts gives them to the slot), so a
// program that warms the module (the editor, while a worksheet import or export asks) finds it compiled. Their answers
// are dropped. Made up here, from no file.

/**
 * A few lines of CSV: plain values, an empty one, a quoted value holding a separator and a line break, doubled quotes,
 * text after a closing quote, CRLF and LF endings, and a non-ASCII line (UTF-16 offsets), with no line break at its end.
 */
export const WARM_CSV = 'Name,Qty,Note\r\nChair,4,"oak, waxed"\r\nTable,,"says ""hi""" ok\n"two\r\nlines",1.5,x\r\nCafé,€2,ünï';

/** WARM_CSV for windowsText (op 11): with a character Windows-1252 has no byte for, written as "?" (its lost path). */
export const WARM_1252 = `${WARM_CSV} \u2192`;

/**
 * A small sheet: plain rows (copied whole), a row with a separator, a quote and a line break (written value by value), an
 * empty row; then 40 rows of eight cells of the kinds a sheet holds (whole numbers, negative ones, two-place decimals, an
 * exponent, text, quoted text with a separator, empty cells), so a first call on a real sheet runs no path, and grows no
 * buffer, that the warm-up left cold: with the five rows alone, a 100-row difText's first call in Chromium took 0.13 ms in
 * the module against 0.07 for the next; after a call on 100 such rows, 0.095 (2026-12-18).
 */
export const WARM_ROWS: readonly (readonly string[])[] = [
  ["Name", "Qty", "Note"],
  ["Chair", "4", "oak"],
  ["Table, round", '"says"', "two\r\nlines"],
  ["Café", "€2", ""],
  ["", "", ""],
  ...Array.from({ length: 40 }, (_, i) => [
    String((i * 37) % 1000),
    ((i * 137) / 100).toFixed(2),
    `item ${i}-${i % 8}`,
    i % 5 === 0 ? `"q ${i}";${i % 8}` : "",
    String(-i * 3),
    i % 7 === 0 ? "1.5e3" : `${i}.${(i * 3) % 10}`,
    i % 3 === 0 ? "" : `text ${i}`,
    String(i * 1000 + 7),
  ]),
];

const cell = (row: number, col: number, text: string, align: "left" | "right" | "center", bold = false, span = 1) => ({
  row,
  col,
  rowSpan: span,
  colSpan: span,
  text,
  align,
  size: 10,
  bold,
  italic: false,
  wrap: false,
  fill: null,
});

/**
 * A grid over WARM_ROWS, for formattedRows (op 23): numbers and text, bold, a centred cell, a merge, cells past the rows;
 * and past the rows, one text of each kind op 23 tells apart (empty, signed, leading zeros, 16 digits, a bare point
 * either side, out of range, a comma, quotes, spaces round), so each of its paths has run.
 */
export const WARM_GRID = {
  name: "Warm",
  colWidths: [],
  rowHeights: [],
  cells: [
    cell(0, 0, "Name", "center", true, 2),
    cell(1, 1, "4", "right"),
    cell(1, 2, "oak", "left"),
    cell(2, 1, " 1.5e3 ", "left"),
    cell(3, 0, "Café", "left", true),
    cell(3, 1, "€2", "right"),
    cell(9, 0, "7", "right"),
    ...["", "-0.25", "007", "1234567890123456", "+3.", ".5", "1e999", "12,5", '"q";1', " 42 "].map((t, i) => cell(10, i, t, "left")),
  ],
};
