// Worksheets as Excel workbooks (File > Export > Export Worksheet…, Excel): one sheet holding the
// rows, a plain number as a number cell and anything else as text, the columns as wide as their
// longest value. A cell can be bold or aligned left, centre or right: each (bold, alignment) pair
// used gets one style, and a merged range is written as a mergeCells entry. The workbook is the
// least SpreadsheetML Excel, Numbers and LibreOffice open (a workbook, its sheet and the styles),
// zipped (zipFiles of @rodeo.build/codecs).

import type { WorksheetGrid } from "@rodeo.build/vwx/worksheet";
import { isPlainNumber } from "./delimited.ts";
import { zipFiles } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export type ExportAlign = "left" | "center" | "right";

/** A cell to write: its text, and how it shows. A plain string is a cell with neither. */
export interface ExportCell {
  text: string;
  bold?: boolean;
  align?: ExportAlign;
}

/** A merged range, 0-based and inclusive: its top left and bottom right cells. */
export interface ExportMerge {
  from: { row: number; col: number };
  to: { row: number; col: number };
}

/** The column's letters: A to Z, then AA, AB and on. */
function columnName(col: number): string {
  let s = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Text for XML: its markup characters escaped, the control characters XML forbids left out. */
function xmlText(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** A sheet name Excel takes: none of []:*?/\, at most 31 characters, not empty. */
export function sheetName(name: string): string {
  const s = name.replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31).trim();
  return s || "Worksheet";
}

/**
 * The cell formats used, one per (bold, alignment) pair: index 0 is the default, the others get
 * their index in cellXfs in the order first met. Each is (font, alignment) for styles.xml.
 */
class Styles {
  readonly keys = new Map<string, number>();
  readonly list: { bold: boolean; align?: ExportAlign }[] = [];

  /** The cellXfs index for a cell (0 when it has neither bold nor alignment). */
  of(cell: ExportCell): number {
    if (!cell.bold && !cell.align) return 0;
    const key = `${cell.bold ? 1 : 0}|${cell.align ?? ""}`;
    let i = this.keys.get(key);
    if (i === undefined) {
      i = this.list.length + 1;
      this.keys.set(key, i);
      this.list.push({ bold: !!cell.bold, align: cell.align });
    }
    return i;
  }

  /** styles.xml: the regular font and the bold one, then the default cell format and one per pair used. */
  xml(): string {
    const xfs = [
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
      ...this.list.map((s) => {
        const align = s.align ? `<alignment horizontal="${s.align}"/>` : "";
        return (
          `<xf numFmtId="0" fontId="${s.bold ? 1 : 0}" fillId="0" borderId="0" xfId="0"` +
          `${s.bold ? ' applyFont="1"' : ""}${s.align ? ' applyAlignment="1"' : ""}${align ? `>${align}</xf>` : "/>"}`
        );
      }),
    ];
    return (
      `${XML_HEAD}<styleSheet xmlns="${MAIN}">` +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      "</styleSheet>"
    );
  }
}

/** The sheet's XML: the rows (trailing empty ones left out), empty cells left out, merged ranges listed after the data. */
function sheetXml(rows: readonly (readonly (string | ExportCell)[])[], merges: readonly ExportMerge[], styles: Styles): string {
  const cellOf = (c: string | ExportCell): ExportCell => (typeof c === "string" ? { text: c } : c);
  const text = (r: readonly (string | ExportCell)[]): string[] => r.map((c) => cellOf(c).text);
  const plain = rows.map(text);
  let end = plain.length;
  while (end > 0 && plain[end - 1].every((v) => v === "")) end--;
  const widths: number[] = [];
  const out: string[] = [];
  for (let r = 0; r < end; r++) {
    const cells: string[] = [];
    rows[r].forEach((raw, c) => {
      const cell = cellOf(raw);
      const v = cell.text;
      if (v === "") return;
      // a loop, not Math.max(...spread): a cell of 150,000 lines overflows the stack (a RangeError)
      let longest = 0;
      for (const l of v.split(/\r?\n/)) if (l.length > longest) longest = l.length;
      widths[c] = Math.max(widths[c] ?? 0, longest);
      const ref = `${columnName(c)}${r + 1}`;
      const s = styles.of(cell);
      const style = s ? ` s="${s}"` : "";
      if (isPlainNumber(v)) cells.push(`<c r="${ref}"${style}><v>${Number(v)}</v></c>`);
      else {
        const space = /^\s|\s$|\n/.test(v) ? ' xml:space="preserve"' : "";
        cells.push(`<c r="${ref}"${style} t="inlineStr"><is><t${space}>${xmlText(v)}</t></is></c>`);
      }
    });
    if (cells.length) out.push(`<row r="${r + 1}">${cells.join("")}</row>`);
  }
  const cols = widths
    .map((w, c) => (w === undefined ? "" : `<col min="${c + 1}" max="${c + 1}" width="${Math.min(60, Math.max(8, w + 2))}" customWidth="1"/>`))
    .join("");
  const ref = (row: number, col: number): string => `${columnName(col)}${row + 1}`;
  const merged = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${ref(m.from.row, m.from.col)}:${ref(m.to.row, m.to.col)}"/>`).join("")}</mergeCells>`
    : "";
  return `${XML_HEAD}<worksheet xmlns="${MAIN}">${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${out.join("")}</sheetData>${merged}</worksheet>`;
}

/** The zip's time and date for now, as zipFiles writes them. */
export function zipClock(): { time: number; date: number } {
  const now = new Date();
  return {
    time: (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1),
    date: ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate(),
  };
}

/** xlsxWorkbook in worksheet.wasm (write.rs, op 12), or undefined when no module is in use; the probe the check compares. */
export function xlsxWorkbookWasm(name: string, rows: readonly (readonly (string | ExportCell)[])[], merges: readonly ExportMerge[] = []): Uint8Array | undefined {
  const clock = zipClock();
  const out = wasm.call(12, [sheetName(name), rows, merges, clock.time, clock.date]);
  return out === NO_WASM ? undefined : (out as Uint8Array);
}

/**
 * An Excel workbook (.xlsx) of one sheet, `name`, holding `rows` (strings, or cells with their bold
 * and alignment) and the merged ranges `merges`: written in worksheet.wasm when a program has handed it over (about
 * a sixth faster on a 600,000-cell sheet), else by xlsxWorkbookTs.
 */
export function xlsxWorkbook(name: string, rows: readonly (readonly (string | ExportCell)[])[], merges: readonly ExportMerge[] = []): Uint8Array {
  return xlsxWorkbookWasm(name, rows, merges) ?? xlsxWorkbookTs(name, rows, merges);
}

/** xlsxWorkbook in TypeScript: the reference the module is checked against, and what runs with no module in use. */
export function xlsxWorkbookTs(name: string, rows: readonly (readonly (string | ExportCell)[])[], merges: readonly ExportMerge[] = []): Uint8Array {
  const styles = new Styles();
  // the sheet is written first, so the styles it uses are known when styles.xml is
  const sheet = sheetXml(rows, merges, styles);
  const files: [string, string][] = [
    [
      "[Content_Types].xml",
      `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        "</Types>",
    ],
    ["_rels/.rels", `${XML_HEAD}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    [
      "xl/workbook.xml",
      `${XML_HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="${xmlText(sheetName(name))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `${XML_HEAD}<Relationships xmlns="${PKG_REL}">` +
        `<Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/>` +
        "</Relationships>",
    ],
    ["xl/styles.xml", styles.xml()],
    ["xl/worksheets/sheet1.xml", sheet],
  ];
  return zipFiles(files.map(([path, text]) => [path, new TextEncoder().encode(text)]));
}

/**
 * A worksheet's rows for a workbook: each cell its text with the bold and alignment it shows, and its merged
 * ranges. An alignment is written only where it isn't the one a spreadsheet gives anyway (numbers right, text
 * left), so a workbook's general cells stay general.
 */
// the reference: index.ts's formattedRows (the package's export) is this loop with each cell's isPlainNumber answered by
// worksheet.wasm's op 23 in one call. Op 14 (the whole function in the module) agrees (worksheetFormatWasm.check.ts) but
// is slower: 800 ms against 125 for 600,000 cells, the grid's objects crossing; the fused op 15 (formattedWorkbook) is
// slower than this with xlsxWorkbook too (1,246 against 1,067 ms), so it is not exported
export function formattedRows(rows: readonly (readonly string[])[], grid: WorksheetGrid): { rows: (string | ExportCell)[][]; merges: ExportMerge[] } {
  const out: (string | ExportCell)[][] = rows.map((r) => [...r]);
  const merges: ExportMerge[] = [];
  for (const c of grid.cells) {
    if (!out[c.row] || c.col >= out[c.row].length) continue;
    const general = isPlainNumber(c.text) ? "right" : "left";
    const align = c.align !== general ? { align: c.align } : {};
    if (c.bold || "align" in align) out[c.row][c.col] = { text: c.text, ...(c.bold ? { bold: true } : {}), ...align };
    if (c.rowSpan > 1 || c.colSpan > 1) merges.push({ from: { row: c.row, col: c.col }, to: { row: c.row + c.rowSpan - 1, col: c.col + c.colSpan - 1 } });
  }
  return { rows: out, merges };
}
