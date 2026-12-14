// The flat forms of worksheet.wasm's text functions (rust/src/flat.rs, operations 16 to 19), as index.ts uses them. A
// text crosses once; the cells come back as offsets into it, and the strings are slices of the text (the TypeScript's
// own strings, as cheap as its parser makes them). Not exported from the package.

/** parseDelimitedFlat's answer: cell k is text.slice(s[k], e[k]), or extra[e[k]] where s[k] is EXTRA; rows[r] cells in row r. */
export interface FlatCells {
  s: Uint32Array;
  e: Uint32Array;
  rows: Uint32Array;
  extra: string[];
}

/** s[k] of a cell whose text is extra[e[k]] (a value of more than one piece). */
export const EXTRA = 0xffffffff;

/** The rows a flat answer describes, as read.ts's parseDelimited makes them: text is the text it was read from. */
export function rowsOfFlat(text: string, f: FlatCells): string[][] {
  const { s, e, rows, extra } = f;
  const out: string[][] = new Array(rows.length);
  let k = 0;
  for (let r = 0; r < rows.length; r++) {
    const n = rows[r];
    const row: string[] = new Array(n);
    for (let j = 0; j < n; j++, k++) row[j] = s[k] === EXTRA ? extra[e[k]] : text.slice(s[k], e[k]);
    out[r] = row;
  }
  return out;
}
