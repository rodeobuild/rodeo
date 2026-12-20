// The cells worksheet.wasm gives. A cell with no format comes as its value alone (a number, or the text; null for an
// empty cell), so the module makes no object for each of a big sheet's cells; a cell with bold or alignment comes as
// the object read.ts makes. expandRows gives every cell its {value} in place, as read.ts's ImportedCell.

import type { ImportedCell, ImportedSheet } from "./read.ts";

/** the rows as the module gives them, before expandRows */
export type CompactRows = (ImportedCell | number | string | null)[][];

/** Each bare value in the rows becomes {value}; objects and nulls stay. Changes the rows it is given, and returns them. */
export function expandRows(rows: CompactRows): (ImportedCell | null)[][] {
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      const x = row[i];
      if (x !== null && typeof x !== "object") row[i] = { value: x };
    }
  }
  return rows as (ImportedCell | null)[][];
}

/** expandRows for each sheet of a workbook or file. */
export function expandSheets(sheets: ImportedSheet[]): ImportedSheet[] {
  for (const s of sheets) expandRows(s.rows as CompactRows);
  return sheets;
}
