// Checks worksheet.wasm (the Rust in ../rust) against read.ts: the same sheets, cells, rows, widths, merges or error
// message, to the bit. Run from web/:
//   npx tsx packages/worksheet/src/worksheetWasm.check.ts </dev/null
// On made-up text files (CSV, TSV with quotes and breaks, DIF and SYLK records of every kind, byte order marks, UTF-16
// and Windows-1252), on made-up workbooks (zips of sheets, shared strings with phonetic runs, styles, dates, merges,
// widths, hidden parts, damaged entities), each cut short and with bytes changed, on the public samples in
// ~/Desktop/openvwx-scratch/version-samples/xlsx (or WORKSHEET_SAMPLES), on a big workbook and a big CSV, timed each
// alone, and on the routing of index.ts. A reference that is a lone surrogate or past U+10FFFF makes the module
// fall back (wasm.call gives NO_WASM); those are counted, not compared, and read.ts's own result is what is read.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import * as T from "./read.ts";
import * as R from "./index.ts";
import { expandRows, expandSheets } from "./compact.ts";
import type { ImportedSheet } from "./read.ts";
import { wasm } from "./wasm.ts";
import { difText, sylkText } from "./delimited.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../worksheet.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `worksheet.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// op numbers as rust/src/lib.rs lists them
const OP = { readWorksheetFile: 0, readXlsx: 1, parseDelimited: 2, csvSeparator: 3, decodeText: 4, parseDif: 5, readSylk: 6, cellOf: 7 } as const;

type Out = { ok: unknown } | { err: string };
function runTs(f: () => unknown): Out {
  try {
    return { ok: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}
// the sheets and rows the module gives come compact (a bare value for a cell with no format), as index.ts expands them
const EXPAND: Record<number, (v: any) => unknown> = {
  0: (v) => expandSheets(v),
  1: (v) => expandSheets(v),
  5: (v) => expandRows(v),
  6: (v) => ({ rows: expandRows(v.rows), widths: v.widths }),
};
function runRust(op: number, input: unknown): Out | "fallback" {
  // a module that is out of use would give NO_WASM for every input and skip them all: that is a failed check, not a skip
  if (!wasm.inUse()) throw new Error("worksheet.wasm is not in use; a check must wait for it to restart");
  try {
    const r = wasm.call(op, input);
    if (r === NO_WASM) return "fallback";
    return { ok: EXPAND[op] ? EXPAND[op]!(r) : r };
  } catch (e) {
    return { err: (e as Error).message };
  }
}

let compared = 0;
let fallbacks = 0;
let firstDiff = "";
function compare(label: string, op: number, input: unknown, ts: () => unknown): void {
  const t = runTs(ts);
  const r = runRust(op, input);
  if (r === "fallback") {
    fallbacks++;
    return;
  }
  compared++;
  const d = differ(r, t);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

// ---- the inputs --------------------------------------------------------------------------------------------------

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const utf16 = (s: string, be: boolean): Uint8Array => {
  const out = new Uint8Array(2 + s.length * 2);
  out.set(be ? [0xfe, 0xff] : [0xff, 0xfe]);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[2 + 2 * i] = be ? c >> 8 : c & 0xff;
    out[3 + 2 * i] = be ? c & 0xff : c >> 8;
  }
  return out;
};

/** each file as a whole read: every op that takes it */
function compareFile(label: string, name: string, file: Uint8Array): void {
  compare(`${label} readWorksheetFile`, OP.readWorksheetFile, [name, file], () => T.readWorksheetFile(name, file));
  compare(`${label} decodeText`, OP.decodeText, [file], () => T.decodeTextTs(file));
  if (file.length > 2 && file[0] === 0x50 && file[1] === 0x4b) compare(`${label} readXlsx`, OP.readXlsx, [file], () => T.readXlsx(file));
}

/** the text of a file, read as it reads one: the ops that take text */
function compareText(label: string, text: string, seps: string[]): void {
  compare(`${label} csvSeparator`, OP.csvSeparator, [text], () => T.csvSeparatorTs(text));
  for (const sep of seps) compare(`${label} parseDelimited ${JSON.stringify(sep)}`, OP.parseDelimited, [text, sep], () => T.parseDelimited(text, sep));
  compare(`${label} parseDif`, OP.parseDif, [text], () => T.parseDif(text));
  compare(`${label} readSylk`, OP.readSylk, [text], () => T.readSylk(text));
}

// the check's own cases ------------------------------------------------------------------------------------------

const FIXED_TEXT = [
  "a\tb\r\n1\t2\r\n",
  'name,"x ""y""",z\r\n"multi\nline",007,1e5\r\n',
  "a;b;c\n1,5;2;3\n",
  "﻿BOM,first\n",
  '"unterminated,x\n',
  "x\n\"quoted\"after,\n",
  "a,b\rc,d\r",
  "",
  "\n\n",
  'ID;PWXL;N;E\nC;Y1;X1;K"hi;;there"\nC;X3;K5\nF;SDI;FG0C;W1 3 12\nC;Y2;X1;K1e5\nF;FF2R;Y2;X2\nC;Y2;X2;K-0\nE\n',
  "ID\nC;Y1;X1;K1\nE",
  "TABLE\n0,1\n\"\"\nDATA\n0,0\n\"\"\n-1,0\nBOT\n1,5\n0,0\nV\n-1,0\nBOT\n1,0\n\"a\"\"b\"\n0,0\nNA\n-1,0\nEOD\n",
  "TABLE\n0,1\nDATA\n0,0\n\"\"\n-1,0\nBOT\n0,1\n",
];
const FIXED_SHEET_NAMES = ["data.csv", "data.txt", "data.tsv", "data.CSV", "data.dif", "data.slk", "data.SYLK", "noext", "a.b.csv", "x.", ".csv", "book.xls"];
for (const [i, t] of FIXED_TEXT.entries()) {
  compareText(`fixed ${i}`, t, ["\t", ",", ";", "|", ""]);
  for (const name of FIXED_SHEET_NAMES) compareFile(`fixed ${i} ${name}`, name, enc(t));
}
check(!firstDiff, `the check's own text files read the same (${FIXED_TEXT.length} x ${FIXED_SHEET_NAMES.length} names)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up text files ----------------------------------------------------------------------------------------

let seed = 9137;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;

const CELLS = [
  "a", "b c", '"q"', '"x""y"', '"multi\nline"', "007", "1e5", "-0", "1.50", ".5", "TRUE", "é€", "", " 12 ", '"x;y"', "a,b",
  "a;b", "1,5", "2026-11-01", "12;5", '"unterminated', 'x"y', "\t", "\r", "+3", "1.", "e5", "123456789012345678", "9.99999999999999999e5",
];

function madeCsv(): string {
  const rows: string[] = [];
  const n = 1 + int(8);
  const sep = pick([",", ";", "\t"]);
  const br = pick(["\r\n", "\n", "\r"]);
  for (let r = 0; r < n; r++) {
    const cols = 1 + int(6);
    rows.push(Array.from({ length: cols }, () => pick(CELLS)).join(sep));
  }
  return rows.join(br) + (rand() < 0.5 ? br : "");
}

const DIF_FIELDS = ["0,1", "0,0", "1,0", "-1,0", "0,5", "1,\"x\"", "0,-2", "0,NA", "0,TRUE", "1,\"a\"\"b\"", "0", "1", "x,1", "0,1.5", "-1,0", "1,", " 0,3 "];
const DIF_STRINGS = ["V", "V ", "TRUE", "FALSE", "NA", "BOT", "BOT ", "EOD", "\"q\"", "\"\"", "x", "EOD", '"a""b"', "ERROR", ""];
function madeDif(): string {
  const lines = ["TABLE", pick(["0,1", "0,2", "1,0"]), '""', "DATA", "0,0", '""'];
  const n = int(30);
  for (let i = 0; i < n; i++) {
    lines.push(pick(DIF_FIELDS));
    lines.push(pick(DIF_STRINGS));
  }
  if (rand() < 0.7) lines.push("-1,0", "EOD");
  return lines.join(pick(["\n", "\r\n", "\r"]));
}

const SYLK_FIELDS = [
  "Y1", "Y2", "Y3", "Y0", "Y-3", "Y1.5", "Yabc", "Y2000000", "Y1048576", "X1", "X2", "X3", "X16384", "X16385", "X20000", "X0",
  "X2.0", "K5", "K1.5", 'K"text"', 'K"a;;b"', "K", "KTRUE", "KFALSE", "K1;;2", "SD", "SI", "SDI", "FG0C", "FF2R", "FL", "F", "FG",
  "W1 3 12", "W2 1 5", "W0 0 3", "W1.5 2 4", "W3 1 7", "W1 4096 9", "Wx y z", "W1 2", "W5 5 0", "W2 3 -4",
];
function madeSylk(): string {
  const lines = [pick(["ID;PWXL;N;E", "ID", "ID;P", "XID;", "id;"])];
  const n = int(16);
  for (let i = 0; i < n; i++) {
    const kind = pick(["C", "C", "C", "F", "F", "B", "E", "P"]);
    const fields = [kind];
    const k = 1 + int(4);
    for (let j = 0; j < k; j++) fields.push(pick(SYLK_FIELDS));
    lines.push(fields.join(";"));
  }
  if (rand() < 0.6) lines.push("E");
  return lines.join(pick(["\n", "\r\n", "\r"]));
}

/** a made-up text file's bytes: UTF-8, a byte order mark, UTF-16 (odd and even), or Windows-1252 bytes */
function textBytes(text: string): Uint8Array {
  const r = rand();
  if (r < 0.6) return enc(text);
  if (r < 0.7) return enc("﻿" + text);
  if (r < 0.8) return utf16(text, rand() < 0.5);
  if (r < 0.9) {
    const b = Array.from(enc(text), (c) => (c < 0x80 ? c : pick([0xe9, 0x80, 0x93, 0x9f, 0xa0, 0xff])));
    return Uint8Array.from(b);
  }
  return Uint8Array.from([0xff, 0xfe, 0x41]);
}

function damage(b: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.1) return b.slice(0, int(b.length + 1));
  if (r < 0.15) {
    const c = b.slice();
    if (c.length) c[int(c.length)] = int(256);
    return c;
  }
  return b;
}

const TEXT_ROUNDS = Number(process.env.WORKSHEET_WASM_ROUNDS ?? 1);
const NAMES = ["data.csv", "data.txt", "data.tsv", "data.dif", "data.slk", "data.sylk", "book.xlsx", "x.xls", "noext", "a.CSV"];
for (let k = 0; k < 1500 * TEXT_ROUNDS; k++) {
  const kind = int(4);
  const text = kind === 0 ? madeCsv() : kind === 1 ? madeDif() : kind === 2 ? madeSylk() : madeCsv().replace(/,/g, ";");
  const file = damage(textBytes(text));
  const name = pick(NAMES);
  compareFile(`text ${k}`, name, file);
  compareText(`text ${k}`, T.decodeTextTs(file), ["\t", ",", ";"]);
}
check(!firstDiff, `${(1500 * TEXT_ROUNDS).toLocaleString("en")} made-up text files, whole, cut and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up workbooks -----------------------------------------------------------------------------------------

const XML = '<?xml version="1.0" encoding="UTF-8"?>';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const CELL_REFS = ["A1", "B1", "C2", "AA3", "ab4", "A", "1", "", "A0", "XFD1", "XFE1", "AAAAAAAAAAAAAAAA1", "A1048577", "Z99999999999999999999", "C3"];
const VALUES = ["1", "0", "-0", "2.5", "1e3", "007", "abc", "", "TRUE", "Infinity", "NaN", " 12 ", "45000", "45000.75", "0.5", "60", "59.5", "1900.5", "-3", "2958465", "1e300", "&amp;", "&lt;b&gt;", "&#x41;", "&#65;", "&#X42;", "&bogus;", "&#0;", "&quot;q&apos;", "1.7976931348623157e308"];
const TYPES = ["s", "str", "e", "d", "b", "inlineStr", "n", "", "S"];

function madeSheet(): string {
  const cols = [];
  for (let c = int(3); c > 0; c--) {
    cols.push(`<col min="${pick(["1", "2", "0", "-1", "1.5", "x", "3"])}" max="${pick(["2", "3", "4096", "99999", "2.5", ""])}" width="${pick(["12.5", "8", "0", "abc", "30", "-2"])}"${rand() < 0.2 ? ' hidden="1"' : ""}/>`);
  }
  const rows: string[] = [];
  const nrows = int(6);
  for (let r = 0; r < nrows; r++) {
    const rowAttr = rand() < 0.8 ? ` r="${pick(["1", "2", "3", "0", "4", "1048576", "1048577", "5.5", "NaN", ""])}"` : "";
    const cells: string[] = [];
    for (let c = 1 + int(4); c > 0; c--) {
      const ref = rand() < 0.8 ? ` r="${pick(CELL_REFS)}"` : "";
      const s = rand() < 0.6 ? ` s="${pick(["0", "1", "2", "3", "-0", "9", "0.5", "x"])}"` : "";
      const t = rand() < 0.6 ? ` t="${pick(TYPES)}"` : "";
      const body =
        rand() < 0.15
          ? `<f>1+1</f>`
          : rand() < 0.1
            ? `<is><t>inline &amp; text</t></is>`
            : rand() < 0.1
              ? ""
              : `<v>${pick(VALUES)}</v>`;
      cells.push(rand() < 0.05 ? `<c${ref}${s}${t}/>` : `<c${ref}${s}${t}>${body}</c>`);
    }
    rows.push(`<row${rowAttr}${rand() < 0.1 ? ' hidden="1"' : ""}>${cells.join("")}</row>`);
  }
  const merges = [];
  for (let m = int(3); m > 0; m--) merges.push(`<mergeCell ref="${pick(["A1:B2", "B2", "A1:", "C3:A1", "x:y", "AA1:AB1", "A1:B2:C3", ""])}"/>`);
  return `${XML}<worksheet ${NS}>${cols.length ? `<cols>${cols.join("")}</cols>` : ""}<sheetData>${rows.join("")}</sheetData>${merges.length ? `<mergeCells>${merges.join("")}</mergeCells>` : ""}</worksheet>`;
}

function madeSharedStrings(): string {
  const items = [];
  for (let i = int(6); i > 0; i--) {
    items.push(
      pick([
        `<si><t>plain</t></si>`,
        `<si><t xml:space="preserve"> sp &amp; </t></si>`,
        `<si><r><rPh sb="0" eb="1"><t>yomi</t></rPh><t>base</t></r></si>`,
        `<si><r><t>a</t></r><r><t>b&#x31;</t></r></si>`,
        `<si><rPh><t>only phonetic</t></rPh></si>`,
        `<si><t>x<rPh>open</t></si>`,
        `<si/>`,
        `<si><r><rPh/><t>tail</t></r></si>`,
      ]),
    );
  }
  return `${XML}<sst ${NS} count="${items.length}">${items.join("")}</sst>`;
}

function madeStyles(): string {
  const xfs = [];
  for (let i = int(5); i > 0; i--) {
    const align = rand() < 0.5 ? `<alignment horizontal="${pick(["left", "right", "center", "centerContinuous", "fill", ""])}"/>` : "";
    xfs.push(`<xf numFmtId="${pick(["0", "14", "22", "164", "165", "45", "999", "x", ""])}" fontId="${pick(["0", "1", "2", "9"])}"${align ? "" : "/"}>${align}${align ? "</xf>" : ""}`);
  }
  const fonts = [`<font><b/></font>`, `<font><b val="0"/></font>`, `<font><b val="false"/></font>`, `<font><i/></font>`];
  const fmts = [`<numFmt numFmtId="164" formatCode="${pick(["yyyy-mm-dd", "#,##0", '"d" mmm', "[h]:mm:ss", "0.00"])}"/>`, `<numFmt numFmtId="165" formatCode="d/m/yy"/>`];
  return `${XML}<styleSheet ${NS}><numFmts count="2">${fmts.join("")}</numFmts><fonts>${fonts.join("")}</fonts><cellXfs>${xfs.join("")}</cellXfs></styleSheet>`;
}

function madeWorkbook(): Record<string, Uint8Array> {
  const files: Record<string, string> = {};
  const sheetCount = 1 + int(3);
  const rels = [];
  const sheets = [];
  for (let i = 1; i <= sheetCount; i++) {
    const target = pick([`worksheets/sheet${i}.xml`, `/xl/worksheets/sheet${i}.xml`, `../xl/worksheets/sheet${i}.xml`, `worksheets/missing${i}.xml`]);
    rels.push(`<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${target}"/>`);
    sheets.push(`<sheet name="${pick(["Sheet A", "S&amp;T", "", "Hidden", "x"])}" sheetId="${i}" ${rand() < 0.3 ? `state="${pick(["hidden", "veryHidden", "visible"])}" ` : ""}r:id="${rand() < 0.9 ? `rId${i}` : "rIdX"}"/>`);
    files[`xl/worksheets/sheet${i}.xml`] = madeSheet();
  }
  rels.push(`<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`);
  rels.push(`<Relationship Id="rId91" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="${pick(["styles.xml", "/xl/styles.xml", "nope.xml"])}"/>`);
  files["xl/_rels/workbook.xml.rels"] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`;
  files["xl/workbook.xml"] = `${XML}<workbook ${NS}>${rand() < 0.5 ? `<workbookPr date1904="${pick(["1", "true", "0", "false"])}"/>` : ""}<sheets>${sheets.join("")}</sheets></workbook>`;
  files["_rels/.rels"] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${pick(["xl/workbook.xml", "/xl/workbook.xml"])}"/></Relationships>`;
  files["xl/sharedStrings.xml"] = madeSharedStrings();
  files["xl/styles.xml"] = madeStyles();
  const entries = Object.entries(files).map(([n, t]): [string, Uint8Array] => [n, enc(t)]);
  return Object.fromEntries(entries.map(([n, b]) => [n, b]));
}

function workbookZip(files: Record<string, Uint8Array>, stored: boolean): Uint8Array {
  return zipFiles(Object.entries(files), stored);
}

const XLSX_ROUNDS = 400 * TEXT_ROUNDS;
let xlsxFiles = 0;
for (let k = 0; k < XLSX_ROUNDS; k++) {
  const parts = madeWorkbook();
  const zip = damage(workbookZip(parts, rand() < 0.5));
  xlsxFiles++;
  compareFile(`workbook ${k}`, pick(["book.xlsx", "book.xlsm", "data.txt"]), zip);
  compare(`workbook ${k} readXlsx`, OP.readXlsx, [zip], () => T.readXlsx(zip));
}
check(!firstDiff, `${xlsxFiles} made-up workbooks, whole and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the references the module leaves to read.ts ---------------------------------------------------------------
// A lone surrogate or a code point past U+10FFFF is read by read.ts (the module traps, and restarts in the background):
// the module gives NO_WASM for these, and read.ts gives its own result (a lone surrogate, or a RangeError).

function plainBook(sheetXml: string): Uint8Array {
  return workbookZip(
    {
      "_rels/.rels": enc(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
      "xl/workbook.xml": enc(`${XML}<workbook ${NS}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": enc(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/worksheets/sheet1.xml": enc(`${XML}<worksheet ${NS}><sheetData>${sheetXml}</sheetData></worksheet>`),
    },
    false,
  );
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
let left = 0;
for (const ref of ["&#xD800;", "&#xDFFF;", "&#x110000;", "&#1114112;", "&#99999999999999999999;", "&#x7fffffffffffffff;"]) {
  const zip = plainBook(`<row r="1"><c r="A1" t="inlineStr"><is><t>${ref}</t></is></c></row>`);
  const r = wasm.call(OP.readXlsx, [zip]);
  check(r === NO_WASM, `a reference ${ref} is left to read.ts`);
  left++;
  let waited = 0;
  while (!wasm.inUse() && waited++ < 400) await sleep(5);
  check(wasm.inUse(), `the module starts again after ${ref}`);
  const ts = runTs(() => T.readXlsx(zip));
  console.log(`     read.ts reads ${ref} as ${"err" in ts ? `an error: ${ts.err}` : "its own text"}`);
}
check(left === 6, "six references left to read.ts, each restarting the module");

// ---- the public samples ----------------------------------------------------------------------------------------

const folder = process.env.WORKSHEET_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/xlsx`;
if (existsSync(folder)) {
  const names = readdirSync(folder).filter((n) => /\.(xlsx|xlsm|slk|sylk|csv|txt|dif|tsv)$/i.test(n)).sort();
  for (const n of names) {
    const file = readFileSync(join(folder, n));
    compareFile(`sample ${n}`, n, file);
    if (/\.xlsx$/i.test(n)) compare(`sample ${n} readXlsx`, OP.readXlsx, [file], () => T.readXlsx(file));
  }
  check(!firstDiff, `${names.length} public samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no worksheet sample folder; samples not compared");

// ---- big, timed -------------------------------------------------------------------------------------------------

function timed<X>(f: () => X): { value: X; ms: number } {
  const t = performance.now();
  const value = f();
  return { value, ms: performance.now() - t };
}

{
  // a workbook of 60,000 rows of 6 cells: text, numbers and dates, shared strings, bold and centred cells
  const shared = ["alpha", "beta &amp; gamma", "delta", "epsilon"];
  const rows: string[] = [];
  for (let r = 1; r <= 60000; r++) {
    rows.push(
      `<row r="${r}"><c r="A${r}" t="s" s="1"><v>${r % 4}</v></c><c r="B${r}"><v>${r * 1.25}</v></c><c r="C${r}" s="2"><v>${45000 + (r % 900)}</v></c><c r="D${r}" t="inlineStr"><is><t>row ${r}</t></is></c><c r="E${r}" s="3"><v>${r}</v></c><c r="F${r}"><f>B${r}*2</f></c></row>`,
    );
  }
  const files: Record<string, Uint8Array> = {
    "_rels/.rels": enc(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": enc(`${XML}<workbook ${NS}><sheets><sheet name="Big" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": enc(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": enc(`${XML}<worksheet ${NS}><cols><col min="1" max="6" width="14"/></cols><sheetData>${rows.join("")}</sheetData></worksheet>`),
    "xl/sharedStrings.xml": enc(`${XML}<sst ${NS}>${shared.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`),
    "xl/styles.xml": enc(`${XML}<styleSheet ${NS}><fonts><font><b/></font></fonts><cellXfs><xf numFmtId="0" fontId="0"/><xf numFmtId="0" fontId="0"><alignment horizontal="center"/></xf><xf numFmtId="14" fontId="0"/><xf numFmtId="0" fontId="0"/></cellXfs></styleSheet>`),
  };
  const zip = workbookZip(files, false);
  const a = timed(() => T.readXlsx(zip));
  const b = timed(() => expandSheets(wasm.strict(OP.readXlsx, [zip]) as ImportedSheet[]));
  const same = differ(b.value, a.value) === "";
  check(same, `a workbook of 60,000 rows (${(zip.length / 1e6).toFixed(1)} MB) reads the same: TypeScript ${a.ms.toFixed(0)} ms, worksheet.wasm ${b.ms.toFixed(0)} ms`);
}

{
  // a CSV of 200,000 rows of 6 cells, quoted now and then
  const lines: string[] = [];
  for (let r = 0; r < 200000; r++) lines.push(`${r},"name ${r}",${r * 0.5},${r % 7 === 0 ? '"a ""quoted"" value"' : "plain"},${r % 3},2026-01-01`);
  const big = enc(lines.join("\r\n"));
  const a = timed(() => T.readWorksheetFile("big.csv", big));
  const b = timed(() => expandSheets(wasm.strict(OP.readWorksheetFile, ["big.csv", big]) as ImportedSheet[]));
  check(differ(b.value, a.value) === "", `a CSV of 200,000 rows (${(big.length / 1e6).toFixed(1)} MB) reads the same: TypeScript ${a.ms.toFixed(0)} ms, worksheet.wasm ${b.ms.toFixed(0)} ms`);
}

{
  // index.ts reads every text format in the module: each timed at two sizes, the best of five, read.ts against the
  // module's answer expanded (what readWorksheetFile gives), the sheets the same
  const best = (f: () => unknown): number => {
    let b = Infinity;
    for (let i = 0; i < 5; i++) b = Math.min(b, timed(f).ms);
    return b;
  };
  for (const rows of [2000, 50000]) {
    const grid = Array.from({ length: rows }, (_, r) => Array.from({ length: 10 }, (_, k) => (k % 3 === 0 ? String(r * 7 + k) : k % 3 === 1 ? `name ${r} ${k}` : (r / 3 + k).toFixed(2))));
    const files: [string, string][] = [
      ["t.csv", grid.map((r) => r.join(",")).join("\r\n")],
      ["t.tsv", grid.map((r) => r.join("\t")).join("\r\n")],
      ["t.dif", difText(grid, "t")],
      ["t.slk", sylkText(grid)],
    ];
    const line: string[] = [];
    for (const [name, text] of files) {
      const file = enc(text);
      const ts = () => T.readWorksheetFile(name, file);
      const rs = () => expandSheets(wasm.strict(OP.readWorksheetFile, [name, file]) as ImportedSheet[]);
      check(differ(rs(), ts()) === "", `${name} of ${rows.toLocaleString("en")} rows reads the same`);
      line.push(`${name.slice(2)} ${best(ts).toFixed(1)} / ${best(rs).toFixed(1)}`);
    }
    console.log(`     text files of ${rows.toLocaleString("en")} rows, ms, TypeScript / module: ${line.join(", ")}`);
  }
}

// ---- routing ---------------------------------------------------------------------------------------------------

{
  const sample = enc("x\ty\r\n1\t2\r\n");
  await wasm.use(null);
  check(!wasm.inUse(), "use(null) takes the module out");
  check(differ(R.readWorksheetFile("data.tsv", sample), T.readWorksheetFile("data.tsv", sample)) === "", "with no module, readWorksheetFile is read.ts's");
  check(differ(R.parseDelimited("a,b\n", ","), T.parseDelimited("a,b\n", ",")) === "", "with no module, parseDelimited is read.ts's");
  check(R.cellOf("007") !== null && differ(R.cellOf("007"), T.cellOf("007")) === "", "with no module, cellOf is read.ts's");
  await wasm.use(bytes);
  check(wasm.inUse() && differ(R.readWorksheetFile("data.tsv", sample), T.readWorksheetFile("data.tsv", sample)) === "", "with the module, readWorksheetFile gives read.ts's sheets");
  // text of every kind goes to the module, an old Excel workbook keeps read.ts's message
  for (const [name, text] of [["d.csv", "a;b\r\n1;2,5\r\n"], ["d.dif", difText([["1", "x"]], "d")], ["d.slk", sylkText([["1", "x"]])], ["notes.txt", "a\tb\n"]] as const) {
    check(differ(R.readWorksheetFile(name, enc(text)), T.readWorksheetFile(name, enc(text))) === "", `with the module, ${name} reads as read.ts reads it`);
  }
  const old = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const err = (f: () => unknown): string => {
    try {
      f();
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  check(err(() => R.readWorksheetFile("old.xls", old)) !== "" && err(() => R.readWorksheetFile("old.xls", old)) === err(() => T.readWorksheetFile("old.xls", old)), "an .xls is refused with read.ts's message");
}

console.log(`\n${compared.toLocaleString("en")} comparisons; ${fallbacks} fell back to read.ts (a lone surrogate or past U+10FFFF in a reference)`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
