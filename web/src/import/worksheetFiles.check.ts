// Checks the worksheet files Rodeo writes and reads (File > Import / Export > Worksheet): the same rows
// written as tab-delimited, CSV with commas, CSV with semicolons, DIF, SYLK and an Excel workbook, each
// read back by the import. Also the encodings (UTF-8 with and without a byte order mark, UTF-16 with
// its mark, Windows-1252), line endings, the 1900 and 1904 date systems, merged cells, hidden rows and
// sheets, bold and alignment, SYLK's F records, and ZIP64 archives. Run from web/:
//   npx tsx src/import/worksheetFiles.check.ts
// Everything is built in the check, except the optional folders: WORKSHEET_SAMPLES=/path[:/path2] reads
// each top-level .xlsx, .csv, .txt, .dif, .slk or .zip there and prints one row per file: what was read, or
// the reason it was refused (which is not a failure of the check). OPENPYXL_PYTHON=/path/to/python (with openpyxl installed) also reads the
// workbook this check writes back in openpyxl, and skips that when it is not set.

import { execFileSync } from "node:child_process";
import { delimitedText, difText, sylkText, windows1252 } from "@rodeo.build/worksheet";
import { formattedRows, xlsxWorkbook, type ExportCell } from "@rodeo.build/worksheet";
import { newWorksheet } from "../app/importedSheet.ts";
import { Rec } from "@rodeo.build/vwx/records";
import { newWorksheetRecord, readWorksheet } from "@rodeo.build/vwx/worksheet";
import { blankWorksheetTemplate } from "@rodeo.build/vwx/worksheetNew";
import { zipFiles } from "@rodeo.build/codecs";
import { cellOf, decodeText, readWorksheetFile, readXlsx, readSylk, windows1252Text, type ImportedCell, type ImportedSheet } from "@rodeo.build/worksheet";
import { unzip } from "@rodeo.build/codecs";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const BOM = "﻿";
/** A value's text in a row, with a line break or tab made a space: how tab, DIF and SYLK write it. */
const oneLine = (s: string): string => s.replace(/[\t\r\n]+/g, " ");

// ---- the same rows in every format -----------------------------------------------------------

const rows: string[][] = [
  ["Name", "Qty", "Note"],
  ["Plain", "3", "x"],
  ["Comma, inside", "1.5", 'has "quotes"'],
  ["semi;colon", "-0", '"leading quote"'],
  ["Line\nbreak", "007", "tab\tinside"],
  ["café", "1e5", "€ 10 – “curly”"],
  ["Ł", "+3", "中"],
  ["", "", ""],
  ["12345678901234567890", "2026-11-01", "=1+1"],
];

/** The value each cell reads back as: the text as the file's format keeps it, then the import's rule. */
function expected(format: "tab" | "comma" | "semicolon" | "dif" | "sylk" | "xlsx"): (string | number | undefined)[][] {
  const kept = (t: string): string => {
    if (format === "tab") return oneLine(t);
    if (format === "dif" || format === "sylk") return windows1252Text(windows1252(oneLine(t)).bytes);
    return t;
  };
  return rows.map((r) => r.map((t) => (t === "" ? undefined : cellOf(kept(t))?.value)));
}

/** The rows of an imported sheet as values, `cols` wide. */
function valuesOf(sheet: ImportedSheet | undefined, cols: number): (string | number | undefined)[][] {
  return rows.map((_, r) => Array.from({ length: cols }, (_, c) => sheet?.rows[r]?.[c]?.value));
}

/** The first differing cell of two grids, for a failure's message. */
function firstDiff(a: (string | number | undefined)[][], b: (string | number | undefined)[][]): string {
  for (let r = 0; r < b.length; r++) {
    for (let c = 0; c < b[r].length; c++) {
      if (!Object.is(a[r]?.[c], b[r][c]) && a[r]?.[c] !== b[r][c]) return `row ${r + 1} col ${c + 1}: ${JSON.stringify(a[r]?.[c])} not ${JSON.stringify(b[r][c])}`;
    }
  }
  return "";
}

const formats: { label: string; file: string; format: "tab" | "comma" | "semicolon" | "dif" | "sylk" | "xlsx"; bytes: Uint8Array }[] = [
  { label: "tab-delimited", file: "sheet.txt", format: "tab", bytes: enc(BOM + delimitedText(rows, "tab")) },
  { label: "CSV, commas", file: "sheet.csv", format: "comma", bytes: enc(BOM + delimitedText(rows, "comma")) },
  { label: "CSV, semicolons", file: "sheet-semi.csv", format: "semicolon", bytes: enc(BOM + delimitedText(rows, "semicolon")) },
  { label: "DIF", file: "sheet.dif", format: "dif", bytes: windows1252(difText(rows, "Sheet")).bytes },
  { label: "SYLK", file: "sheet.slk", format: "sylk", bytes: windows1252(sylkText(rows)).bytes },
  { label: "Excel workbook", file: "sheet.xlsx", format: "xlsx", bytes: xlsxWorkbook("Sheet", rows) },
];

for (const f of formats) {
  const sheets = readWorksheetFile(f.file, f.bytes);
  const got = valuesOf(sheets[0], 3);
  const diff = firstDiff(got, expected(f.format));
  check(sheets.length === 1 && diff === "", `${f.label} (${f.file}) reads back the rows as the import reads them${diff ? `: ${diff}` : ""}`);
}

// the separator is told by the first line: a semicolon file with a comma in its first line still reads as semicolons
const semi = readWorksheetFile("x.csv", enc("a;b,c;d\r\n1,5;2;3\r\n"))[0];
check(semi.rows[0].map((c) => c?.value).join("|") === "a|b,c|d" && semi.rows[1][0]?.value === "1,5", "a CSV with semicolons and decimal commas reads by its first line's separator");

// ---- quoting and line breaks -----------------------------------------------------------------

const quoted = readWorksheetFile("q.txt", enc('"a\tb"\tc\r\n"x ""y"""\tz\r\n'));
check(quoted[0].rows[0][0]?.value === "a\tb" && quoted[0].rows[1][0]?.value === 'x "y"', "a tab-delimited value wrapped in quotes reads with its tab and doubled quotes");
const tabWritten = readWorksheetFile("q.txt", enc(delimitedText([['"A" and "B"', "2"]], "tab")));
check(tabWritten[0].rows[0][0]?.value === '"A" and "B"', 'a tab-delimited value that starts with a quote reads back as written');
const lines = readWorksheetFile("l.txt", enc("a\tb\r\nc\td\ne\tf\rg\th\n"));
check(lines[0].rows.length === 4 && lines[0].rows[3][1]?.value === "h", "CRLF, LF and CR line endings all end a row");
check(readWorksheetFile("l.txt", enc("a\tb\r\n"))[0].rows.length === 1, "a last empty line is no row");

// ---- encodings -------------------------------------------------------------------------------

check(decodeText(enc(BOM + "a\tb")) === "a\tb", "UTF-8 with a byte order mark reads without it");
check(decodeText(Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x80])) === "café€", "bytes that aren't UTF-8 read as Windows-1252 (é and €)");
check(decodeText(Uint8Array.from([0xff, 0xfe, 0x43, 0x00, 0xe9, 0x00, 0xac, 0x20, 0x09, 0x00, 0x78, 0x00])) === "Cé€\tx", "UTF-16 little-endian with its byte order mark reads as UTF-16");
check(decodeText(Uint8Array.from([0xfe, 0xff, 0x00, 0x43, 0x00, 0xe9, 0x20, 0xac, 0x00, 0x09, 0x00, 0x78])) === "Cé€\tx", "UTF-16 big-endian with its byte order mark reads as UTF-16");
const utf16 = readWorksheetFile("u.txt", Uint8Array.from([0xff, 0xfe, 0x41, 0x00, 0x09, 0x00, 0x31, 0x00, 0x0d, 0x00, 0x0a, 0x00]));
check(utf16[0].rows.length === 1 && utf16[0].rows[0][0]?.value === "A" && utf16[0].rows[0][1]?.value === 1, "a UTF-16 tab file reads its cells, the byte order mark deciding");
const lost = windows1252("中Ł€");
check(lost.lost === 2 && Array.from(lost.bytes).join(",") === "63,63,128", "a character Windows-1252 lacks is written as ? and counted, € is kept (0x80)");

// ---- dates -----------------------------------------------------------------------------------

const DATE_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/></numFmts>
<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="1"><fill><patternFill patternType="none"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="18" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
</styleSheet>`;

/** A workbook made of the given parts (paths and XML), zipped. */
function workbook(parts: Record<string, string>): Uint8Array {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const sheetNames = Object.keys(parts).filter((p) => /^xl\/worksheets\//.test(p));
  const all: Record<string, string> = {
    "[Content_Types].xml": `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "_rels/.rels": `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/_rels/workbook.xml.rels": `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetNames
      .map((p, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="${p.replace(/^xl\//, "")}"/>`)
      .join("")}<Relationship Id="rId9" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": DATE_STYLES,
    ...parts,
  };
  const sheets = sheetNames.map((_, i) => `<sheet name="S${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("");
  all["xl/workbook.xml"] ??= `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets}</sheets></workbook>`;
  return zipFiles(Object.entries(all).map(([p, t]) => [p, enc(t)]));
}

const sheetOf = (cells: string): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells}</sheetData></worksheet>`;

const dates = readWorksheetFile(
  "dates.xlsx",
  workbook({
    "xl/worksheets/sheet1.xml": sheetOf(
      '<row r="1"><c r="A1" s="1"><v>1</v></c></row>' +
        '<row r="2"><c r="A2" s="1"><v>59</v></c></row>' +
        '<row r="3"><c r="A3" s="1"><v>60</v></c></row>' +
        '<row r="4"><c r="A4" s="1"><v>61</v></c></row>' +
        '<row r="5"><c r="A5" s="1"><v>45000</v></c></row>' +
        '<row r="6"><c r="A6" s="2"><v>45000.5</v></c></row>' +
        '<row r="7"><c r="A7" s="3"><v>0.5</v></c></row>' +
        '<row r="8"><c r="A8" t="inlineStr"><is><t>2026-11-01</t></is></c></row>',
    ),
  }),
);
const dateWant = ["1900-01-01", "1900-02-28", "1900-02-29", "1900-03-01", "2023-03-15", "2023-03-15 12:00", "12:00", "2026-11-01"];
const dateGot = dates[0].rows.map((r) => String(r[0]?.value));
check(JSON.stringify(dateGot) === JSON.stringify(dateWant), `1900 serials 1, 59, 60, 61, 45000 and a date with time read as ${dateWant.join(", ")}${JSON.stringify(dateGot) === JSON.stringify(dateWant) ? "" : `: got ${dateGot.join(", ")}`}`);

const base1904 = readXlsx(
  workbook({
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="1"/><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/worksheets/sheet1.xml": sheetOf('<row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="1"><v>1461</v></c></row>'),
  }),
);
check(base1904[0].rows[0][0]?.value === "1904-01-02" && base1904[0].rows[0][1]?.value === "1908-01-01", "a workbook with the 1904 date system reads serial 1 as 1904-01-02 and 1462 as 1908-01-01");

// ---- merged cells, hidden rows and sheets, bold and alignment -----------------------------------

const styled: (string | ExportCell)[][] = [
  [{ text: "Head", bold: true, align: "center" }, "b"],
  [{ text: "right", align: "right" }, { text: "B", bold: true }],
];
const styledBack = readXlsx(xlsxWorkbook("Styled", styled, [{ from: { row: 0, col: 0 }, to: { row: 0, col: 1 } }]))[0];
const cellText = (c: ImportedCell | null | undefined): string => JSON.stringify([c?.value, c?.bold ?? false, c?.align ?? null]);
check(cellText(styledBack.rows[0][0]) === '["Head",true,"center"]' && cellText(styledBack.rows[1][0]) === '["right",false,"right"]', "bold and centred or right-aligned cells keep both on a round trip");
check(cellText(styledBack.rows[1][1]) === '["B",true,null]' && cellText(styledBack.rows[0][1]) === '["b",false,null]', "a bold cell without alignment and a plain cell come back as they went");
check(JSON.stringify(styledBack.merges) === '[{"from":{"row":0,"col":0},"to":{"row":0,"col":1}}]', "a merged range written on export is read back as a merge");

// the whole way: an imported workbook's merge, bold and alignment made into a Rodeo worksheet, then exported as
// Export Worksheet does (worksheetGrid → formattedRows → xlsxWorkbook) and read back
{
  const tpl = blankWorksheetTemplate();
  const made = newWorksheet("Round", styledBack);
  if (typeof made === "string") check(false, `the styled sheet makes a worksheet (${made})`);
  else {
    const rec = new Rec(newWorksheetRecord(tpl.sheet, made), 1);
    rec.children = tpl.children.map((k, i) => {
      const c = new Rec(k, i + 2);
      c.parent = rec;
      return c;
    });
    const grid = readWorksheet(rec, new Map());
    const rows = grid ? grid.rowHeights.map(() => grid.colWidths.map(() => "")) : [];
    for (const c of grid?.cells ?? []) rows[c.row][c.col] = c.text;
    const out = grid ? formattedRows(rows, grid) : { rows: [], merges: [] };
    const back = readXlsx(xlsxWorkbook("Round", out.rows, out.merges))[0];
    check(
      cellText(back.rows[0][0]) === '["Head",true,"center"]' && cellText(back.rows[1][1]) === '["B",true,null]' && JSON.stringify(back.merges) === JSON.stringify(styledBack.merges),
      `a workbook's merge, bold and centring survive import into a worksheet and Export Worksheet (${cellText(back.rows[0][0])}, ${JSON.stringify(back.merges)})`,
    );
    check(cellText(back.rows[1][0]) === '["right",false,"right"]', "a text cell aligned right keeps its alignment; a general cell is written without one");
  }
}

const merged = readXlsx(
  workbook({
    "xl/worksheets/sheet1.xml": sheetOf('<row r="1"><c r="A1" t="inlineStr"><is><t>m</t></is></c></row><row r="2"><c r="C2" t="inlineStr"><is><t>n</t></is></c></row>').replace(
      "</sheetData>",
      '</sheetData><mergeCells count="2"><mergeCell ref="A1:B1"/><mergeCell ref="C2:C4"/></mergeCells>',
    ),
  }),
)[0];
check(JSON.stringify(merged.merges) === '[{"from":{"row":0,"col":0},"to":{"row":0,"col":1}},{"from":{"row":1,"col":2},"to":{"row":3,"col":2}}]', "mergeCells ranges read as 0-based rows and columns, one cell's text in the first cell");

const hiddenSheets = readXlsx(
  workbook({
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Shown" sheetId="1" r:id="rId1"/><sheet name="Secret" sheetId="2" state="hidden" r:id="rId2"/><sheet name="Vault" sheetId="3" state="veryHidden" r:id="rId3"/></sheets></workbook>`,
    "xl/worksheets/sheet1.xml": sheetOf('<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c></row><row r="2" hidden="1"><c r="A2" t="inlineStr"><is><t>hidden row</t></is></c></row><row r="3" hidden="true"><c r="A3"><v>7</v></c></row>'),
    "xl/worksheets/sheet2.xml": sheetOf('<row r="1"><c r="A1" t="inlineStr"><is><t>b</t></is></c></row>'),
    "xl/worksheets/sheet3.xml": sheetOf('<row r="1"><c r="A1"><v>2</v></c></row>'),
  }),
);
check(hiddenSheets.length === 3 && hiddenSheets.map((s) => s.hidden ?? false).join(",") === "false,true,true", "a hidden and a very hidden sheet are listed as hidden; the shown one is not");
check(hiddenSheets[0].hiddenRows === 2 && hiddenSheets[0].rows[1]?.[0]?.value === "hidden row" && hiddenSheets[0].rows[2]?.[0]?.value === 7, "hidden rows keep their values and are counted (two here)");
check(hiddenSheets[1].hiddenRows === undefined && hiddenSheets[1].rows[0]?.[0]?.value === "b", "a sheet with no hidden row says none, and its values come in");

// ---- SYLK F records: bold, alignment, widths -------------------------------------------------

const sylk = readSylk(
  [
    "ID;PRodeo",
    "F;P0;FG0C;SD;Y1;X1",
    'C;Y1;X1;K"Head"',
    "F;P4;FF2R;Y2;X2",
    "C;Y2;X2;K5",
    "F;SD;Y3;X1",
    'C;Y3;X1;K"x"',
    "F;W1 2 10",
    "F;P0;FG0L;Y4;X1",
    "E",
  ].join("\r\n"),
);
check(cellText(sylk.rows[0][0]) === '["Head",true,"center"]', "a SYLK F record's S field D makes its cell bold, and its F field's C centres it");
check(cellText(sylk.rows[1][1]) === '[5,false,"right"]', "a SYLK F field ending R right-aligns its cell");
check(cellText(sylk.rows[2][0]) === '["x",true,null]', "a SYLK S field alone makes a bold cell with no alignment");
check(sylk.widths[0] === 56 && sylk.widths[1] === 56 && sylk.widths[2] === undefined, "a SYLK W field sets its columns' widths (10 characters is 56 points)");
check(sylk.rows[3] === undefined || sylk.rows[3].length === 0, "a format with no value makes no cell");

// ---- ZIP64 -----------------------------------------------------------------------------------

/** A zip archive with ZIP64 records: each entry's 32-bit size and offset are 0xFFFFFFFF with their values in the extra field, and the directory is found by the ZIP64 end record. */
function zip64(files: [string, Uint8Array][]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  for (const [name, data] of files) {
    const n = enc(name);
    const local = new Uint8Array(30 + n.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, n.length, true);
    local.set(n, 30);
    parts.push(local, data);
    const entry = new Uint8Array(46 + n.length + 4 + 24);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, 0xffffffff, true);
    cv.setUint32(24, 0xffffffff, true);
    cv.setUint16(28, n.length, true);
    cv.setUint16(30, 4 + 24, true);
    cv.setUint32(42, 0xffffffff, true);
    entry.set(n, 46);
    const x = 46 + n.length;
    cv.setUint16(x, 0x0001, true);
    cv.setUint16(x + 2, 24, true);
    cv.setBigUint64(x + 4, BigInt(data.length), true);
    cv.setBigUint64(x + 12, BigInt(data.length), true);
    cv.setBigUint64(x + 20, BigInt(at), true);
    central.push(entry);
    at += local.length + data.length;
  }
  const cdSize = central.reduce((s, e) => s + e.length, 0);
  const end64 = new Uint8Array(56);
  const e64 = new DataView(end64.buffer);
  e64.setUint32(0, 0x06064b50, true);
  e64.setBigUint64(4, 44n, true);
  e64.setBigUint64(24, BigInt(files.length), true);
  e64.setBigUint64(32, BigInt(files.length), true);
  e64.setBigUint64(40, BigInt(cdSize), true);
  e64.setBigUint64(48, BigInt(at), true);
  const locator = new Uint8Array(20);
  const lo = new DataView(locator.buffer);
  lo.setUint32(0, 0x07064b50, true);
  lo.setBigUint64(8, BigInt(at + cdSize), true);
  lo.setUint32(16, 1, true);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 0xffff, true);
  ev.setUint16(10, 0xffff, true);
  ev.setUint32(12, 0xffffffff, true);
  ev.setUint32(16, 0xffffffff, true);
  const all = [...parts, ...central, end64, locator, eocd];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const chunk of all) {
    out.set(chunk, p);
    p += chunk.length;
  }
  return out;
}

const z = unzip(zip64([["xl/a.txt", enc("hello zip64")], ["b/c.xml", enc("<x/>")]]));
check([...z.keys()].join(",") === "xl/a.txt,b/c.xml" && new TextDecoder().decode(z.get("xl/a.txt")!()) === "hello zip64", "a ZIP64 archive (its end record, locator and entries' extra fields) reads its files");

// a small archive over 65,535 entries is built in the check too: the entry count comes from the ZIP64 end record only
const many: [string, Uint8Array][] = Array.from({ length: 65537 }, (_, i) => [`d/f${i}.txt`, enc(String(i % 10))]);
const manyFiles = unzip(zip64(many));
check(manyFiles.size === 65537 && new TextDecoder().decode(manyFiles.get("d/f65536.txt")!()) === "6", "a ZIP64 archive of 65,537 entries reads every entry by its count");

// ---- openpyxl reads what Rodeo writes -------------------------------------------------------

const py = process.env.OPENPYXL_PYTHON;
if (!py) console.log("skip openpyxl: set OPENPYXL_PYTHON to a Python with openpyxl installed");
else {
  const dir = mkdtempSync(join(tmpdir(), "worksheet-check-"));
  const file = join(dir, "styled.xlsx");
  writeFileSync(file, xlsxWorkbook("Styled", styled, [{ from: { row: 0, col: 0 }, to: { row: 0, col: 1 } }]));
  const script = `import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb.worksheets[0]
out = {"merged": [str(r) for r in ws.merged_cells.ranges],
       "a1": [ws["A1"].value, bool(ws["A1"].font.b), ws["A1"].alignment.horizontal],
       "a2": [ws["A2"].value, bool(ws["A2"].font.b), ws["A2"].alignment.horizontal],
       "b2": [ws["B2"].value, bool(ws["B2"].font.b), ws["B2"].alignment.horizontal]}
print(json.dumps(out))`;
  try {
    const out = JSON.parse(execFileSync(py, ["-I", "-c", script, file], { encoding: "utf8" }));
    check(JSON.stringify(out.merged) === '["A1:B1"]', "openpyxl reads the merged range A1:B1");
    check(JSON.stringify(out.a1) === '["Head",true,"center"]' && JSON.stringify(out.a2) === '["right",false,"right"]', "openpyxl reads bold and centred or right-aligned cells");
    check(JSON.stringify(out.b2) === '["B",true,null]', "openpyxl reads the bold cell without alignment");
  } catch (err) {
    check(false, `openpyxl could not read the workbook: ${String(err).slice(0, 200)}`);
  }
}

// ---- optional folders of public files --------------------------------------------------------

const folders = (process.env.WORKSHEET_SAMPLES ?? "").split(":").filter(Boolean);
const READ = /\.(xlsx|xlsm|csv|txt|dif|slk|sylk)$/i;
for (const folder of folders) {
  for (const name of readdirSync(folder).sort()) {
    const path = join(folder, name);
    if (!statSync(path).isFile()) continue;
    const bytes = new Uint8Array(readFileSync(path));
    try {
      if (/\.zip$/i.test(name)) {
        const files = unzip(bytes);
        const sizes = [...files].map(([, read]) => read().length);
        console.log(`ok   ${name}: zip, ${files.size} entries, ${sizes.reduce((a, b) => a + b, 0)} bytes read`);
      } else if (READ.test(name)) {
        const sheets = readWorksheetFile(name, bytes);
        const detail = sheets
          .map((s) => `${s.name}${s.hidden ? " (hidden)" : ""}: ${s.rows.length} rows${s.merges ? `, ${s.merges.length} merges` : ""}${s.hiddenRows ? `, ${s.hiddenRows} hidden rows` : ""}`)
          .join("; ");
        console.log(`ok   ${name}: ${detail}`);
      }
    } catch (err) {
      // a file the reader refuses prints its reason; the walker reports it and doesn't fail on it
      console.log(`refused ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
