// The flat forms of worksheet.wasm's text functions (rust/src/flat.rs, operations 16 to 19, and cells.rs, 20 to 22), as
// index.ts uses them. A text crosses once; the cells come back as offsets into it, and the strings are slices of the
// text (the TypeScript's own strings, as cheap as its parser makes them). Not exported from the package.

import type { ImportedCell } from "./read.ts";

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

/**
 * The rows operation 20 (parseCells, rust/src/cells.rs) describes, as read.ts's parseDelimited makes them, added to
 * `out`. `a` is [rows, cells, units read, each row's cell count…, each cell's s and e…, pieces…]: cell k is
 * text.slice(s, e), or, where s is EXTRA, the slices its pieces list (from e in the pieces part: their count, then each
 * one's s and e) joined.
 */
export function rowsOfCells(text: string, a: Uint32Array, out: string[][] = []): string[][] {
  const count = a[0];
  const base = 3 + count + 2 * a[1];
  let k = 3 + count;
  for (let r = 0; r < count; r++) {
    const n = a[3 + r];
    const row: string[] = new Array(n);
    for (let j = 0; j < n; j++, k += 2) {
      const s = a[k];
      if (s !== EXTRA) row[j] = text.slice(s, a[k + 1]);
      else {
        let p = base + a[k + 1];
        const end = p + 1 + 2 * a[p];
        let v = "";
        for (p++; p < end; p += 2) v += text.slice(a[p], a[p + 1]);
        row[j] = v;
      }
    }
    out.push(row);
  }
  return out;
}

/** s of a cell whose value is a number (operation 22): e is its index in the numbers. */
export const NUM = 0xfffffffe;

/**
 * The cells operation 22 (parseFileCells) describes, as read.ts's readWorksheetFile makes a CSV's or TSV's rows:
 * parseDelimited's values through cellOf. `a` is operation 20's offsets but for the numbers' cells (s is NUM, e the
 * number's index in `nums`); a cell with s = e is empty (null).
 */
export function cellsOfFile(text: string, a: Uint32Array, nums: Float64Array, out: (ImportedCell | null)[][] = []): (ImportedCell | null)[][] {
  const count = a[0];
  const base = 3 + count + 2 * a[1];
  let k = 3 + count;
  for (let r = 0; r < count; r++) {
    const n = a[3 + r];
    const row: (ImportedCell | null)[] = new Array(n);
    for (let j = 0; j < n; j++, k += 2) {
      const s = a[k];
      const e = a[k + 1];
      if (s === NUM) row[j] = { value: nums[e] };
      else if (s === e) row[j] = null;
      else if (s !== EXTRA) row[j] = { value: text.slice(s, e) };
      else {
        let p = base + e;
        const end = p + 1 + 2 * a[p];
        let v = "";
        for (p++; p < end; p += 2) v += text.slice(a[p], a[p + 1]);
        row[j] = { value: v };
      }
    }
    out.push(row);
  }
  return out;
}

/**
 * Rows `start` to `end` as operation 21 (delimitedCells) takes them: each row's cells joined by NUL, the rows by U+0001,
 * and each row's count.
 */
export function flatCells(rows: readonly (readonly string[])[], start = 0, end = rows.length): { text: string; cells: Uint32Array } {
  const parts: string[] = new Array(end - start);
  const cells = new Uint32Array(end - start);
  for (let i = start; i < end; i++) {
    parts[i - start] = rows[i].join("\u0000");
    cells[i - start] = rows[i].length;
  }
  return { text: parts.join("\u0001"), cells };
}
