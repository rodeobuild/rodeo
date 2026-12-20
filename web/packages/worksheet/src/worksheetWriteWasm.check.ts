// Checks worksheet.wasm's writers (rust/src/write.rs) against the TypeScript writers: the same delimited text (tab, comma,
// semicolon), DIF, SYLK, Windows-1252 bytes and XLSX workbook bytes, to the bit. Run from web/:
//   npx tsx packages/worksheet/src/worksheetWriteWasm.check.ts </dev/null
// Made-up tables (seeded: numbers and codes, quotes, separators, line breaks, tabs, control characters, long text,
// non-ASCII, empty rows, bold and alignment, merged ranges, sheet names that clean up) go through the module (strictly:
// a hand-back fails the check) and the TypeScript. The public workbook samples are read and written both ways, and a
// large sheet is timed both ways. The zip's clock is pinned, so both write the same header dates.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { delimitedText, difText, sylkText, windows1252, type DelimitedFormat } from "./delimited.ts";
import { readXlsx } from "./read.ts";
import { xlsxWorkbookTs, xlsxWorkbookWasm, type ExportCell, type ExportMerge } from "./xlsx.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const mod = await WebAssembly.compile(readFileSync(new URL("../worksheet.wasm", import.meta.url)));
await wasm.use(mod);
check(wasm.inUse(), "worksheet.wasm starts");

// the zip's clock: pinned, so the module and the TypeScript write the same header dates
const FIXED = Date.UTC(2026, 11, 6, 12, 30, 45);
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(FIXED);
    else super(...(args as ConstructorParameters<typeof RealDate>));
  }
}
globalThis.Date = FixedDate as DateConstructor;

/** the TypeScript's answer, or the module's, as a value: an error is its message */
function outcome(f: () => unknown): unknown {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** The module's answer, strictly: a hand-back throws, which is reported as the answer. */
function viaModule(op: number, input: unknown[]): unknown {
  return outcome(() => wasm.strict(op, input));
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

const TEXTS = [
  "", "007", "00", "1e5", "-0", " 12 ", "1.50", ".5", "+3", "1.", "e5", "12 mm", "1e999", "-", "a;b", 'a"b', '"start',
  "line1\nline2", "crlf\r\nend", "tab\there", "x".repeat(40), "café", "😀 emoji", "&<>'\"", "\u0001ctl", "  lead", "trail  ",
  "Ünï", "ﬁ ligature", "\r", "\n", "a\rb", "12345678901234567890", "3.14159", "-2.5e-3", "sheet:name", " nbsp", "﻿bom",
  "\u0080euro", "\u009d", "€", "‚ƒ„", "\t\t", ";;", "a\r\n\r\nb",
  // XML's forbidden characters (left out of an XLSX cell) and near misses that share their first bytes: U+FFEF, U+FFBF
  "\ufffe\uffffx", "a\u000bb\u000cc\u001fd\u0000", "\uffef\uffbf\ufffd", "\u0008\u0009\u000a\u000d\u000e", "&\ufffe<",
];
const NAMES = ["Sheet", "Data: 2026/12", "", "x".repeat(40), "a'b'", "[bad]*name?", "'  quoted  '", "é"];
const FORMATS: DelimitedFormat[] = ["tab", "comma", "semicolon"];

/** a made-up table of text */
function table(r: () => number): string[][] {
  const rows = Math.floor(r() * 9);
  const out: string[][] = [];
  for (let i = 0; i < rows; i++) {
    if (r() < 0.1) {
      out.push([]);
      continue;
    }
    const cols = Math.floor(r() * 7);
    out.push(Array.from({ length: cols }, () => (r() < 0.25 ? "" : pick(r, TEXTS))));
  }
  return out;
}

/** a made-up table of cells, some bold, some aligned, and some merged ranges inside it */
function cells(r: () => number, rows: string[][]): { rows: (string | ExportCell)[][]; merges: ExportMerge[] } {
  const out: (string | ExportCell)[][] = rows.map((row) =>
    row.map((text): string | ExportCell => {
      const x = r();
      if (x < 0.6) return text;
      if (x < 0.7) return { text, bold: true };
      if (x < 0.78) return { text, bold: false };
      if (x < 0.86) return { text, align: pick(r, ["left", "center", "right"] as const) };
      return { text, bold: r() < 0.5, align: pick(r, ["left", "center", "right"] as const) };
    }),
  );
  const merges: ExportMerge[] = [];
  const n = Math.floor(r() * 3);
  for (let i = 0; i < n && rows.length; i++) {
    const row = Math.floor(r() * rows.length);
    const col = Math.floor(r() * 4);
    merges.push({ from: { row, col }, to: { row: row + Math.floor(r() * 3), col: col + Math.floor(r() * 3) } });
  }
  return { rows: out, merges };
}

let compared = 0;
let firstDiff = "";
function compare(where: string, a: unknown, b: unknown): void {
  compared++;
  const d = differ(a, b);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${where}`;
}

const rounds = Number(process.env.WORKSHEET_WRITE_ROUNDS ?? 300);
for (let seed = 1; seed <= rounds; seed++) {
  const r = rng(seed);
  const rows = table(r);
  const format = pick(r, FORMATS);
  const title = pick(r, TEXTS);
  compare(`delimitedText ${seed} ${format}`, outcome(() => delimitedText(rows, format)), viaModule(8, [rows, format]));
  compare(`difText ${seed}`, outcome(() => difText(rows, title)), viaModule(9, [rows, title]));
  compare(`sylkText ${seed}`, outcome(() => sylkText(rows)), viaModule(10, [rows]));
  const text = rows.flat().join("\n") + pick(r, TEXTS);
  compare(`windows1252 ${seed}`, outcome(() => windows1252(text)), viaModule(11, [text]));
  const { rows: grid, merges } = cells(r, rows);
  const name = pick(r, NAMES);
  compare(`xlsxWorkbook ${seed}`, outcome(() => xlsxWorkbookTs(name, grid, merges)), outcome(() => xlsxWorkbookWasm(name, grid, merges) ?? (() => { throw new Error("no module"); })()));
}
// wide sheets, past column Z and past ZZ (the column letters AA, AZ, BA, ZZ, AAA), with merges across them
for (const cols of [27, 53, 703, 705]) {
  const grid = [Array.from({ length: cols }, (_, c) => (c % 2 ? String(c) : `c${c}`)), Array.from({ length: cols }, (_, c) => (c === cols - 1 ? "last" : ""))];
  const merges: ExportMerge[] = [{ from: { row: 0, col: cols - 3 }, to: { row: 1, col: cols - 1 } }];
  compare(`xlsxWorkbook of ${cols} columns`, outcome(() => xlsxWorkbookTs("Wide", grid, merges)), outcome(() => xlsxWorkbookWasm("Wide", grid, merges) ?? (() => { throw new Error("no module"); })()));
}
check(compared > 0 && firstDiff === "", `${rounds} made-up tables written as delimited text, DIF, SYLK, Windows-1252 and XLSX: the module's bytes are the TypeScript's`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);

// the public workbooks, read and written both ways (rows as text, their bold and alignment, and their merges)
const SAMPLES = process.env.XLSX_SAMPLES ? process.env.XLSX_SAMPLES.split(":") : [join(homedir(), "Desktop/openvwx-scratch/version-samples/xlsx")];
function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return files(p);
    return /\.xlsx$/i.test(f) ? [p] : [];
  });
}
let samples = 0;
let skipped = 0;
for (const root of SAMPLES) {
  for (const path of files(root)) {
    let sheets;
    try {
      sheets = readXlsx(new Uint8Array(readFileSync(path)));
    } catch {
      skipped++;
      continue;
    }
    for (const sheet of sheets) {
      const grid = sheet.rows.map((row) =>
        row.map((c): string | ExportCell => (c === null ? "" : { text: String(c.value), ...(c.bold ? { bold: true } : {}), ...(c.align ? { align: c.align } : {}) })),
      );
      const merges: ExportMerge[] = (sheet.merges ?? []).map((m) => ({ from: m.from, to: m.to }));
      samples++;
      compare(`${path} ${sheet.name}`, outcome(() => xlsxWorkbookTs(sheet.name, grid, merges)), outcome(() => xlsxWorkbookWasm(sheet.name, grid, merges) ?? (() => { throw new Error("no module"); })()));
    }
  }
}
check(samples > 0 && firstDiff === "", `${samples} public sheets written as workbooks (${skipped} files the reader refuses): the same`);

// timing: a large sheet, warm, both ways: the module's writers and the TypeScript's
{
  const r = rng(7);
  const big: string[][] = Array.from({ length: 60_000 }, (_, i) => [
    String(i),
    `item ${i}`,
    (r() * 1000).toFixed(3),
    pick(r, TEXTS),
    String(i * 7),
    `"quoted ${i}"`,
    "",
    "x".repeat(i % 20),
    String((r() * 1e6) | 0),
    pick(r, TEXTS),
  ]);
  const bigCells = big.map((row, i) => row.map((text, c): string | ExportCell => (c === 0 && i % 5 === 0 ? { text, bold: true } : text)));
  // the median of five warm runs: one run is too noisy to pick a side by
  const time = (f: () => unknown): number => {
    f();
    const runs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      f();
      runs.push(performance.now() - t0);
    }
    return runs.sort((a, b) => a - b)[2];
  };
  const format = (label: string, ts: () => unknown, probe: () => unknown): void => {
    const tsMs = time(ts);
    const modMs = time(probe);
    console.log(`     ${label}, 600,000 cells, warm: the module ${modMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms`);
  };
  format("delimited text (tab)", () => delimitedText(big, "tab"), () => wasm.strict(8, [big, "tab"]));
  format("DIF", () => difText(big, "Big"), () => wasm.strict(9, [big, "Big"]));
  format("SYLK", () => sylkText(big), () => wasm.strict(10, [big]));
  format("XLSX workbook", () => xlsxWorkbookTs("Big", bigCells, []), () => xlsxWorkbookWasm("Big", bigCells, []));
  compare("big workbook", outcome(() => xlsxWorkbookTs("Big", bigCells, [])), outcome(() => xlsxWorkbookWasm("Big", bigCells, []) ?? (() => { throw new Error("no module"); })()));
  compare("big delimited", outcome(() => delimitedText(big, "tab")), viaModule(8, [big, "tab"]));
  check(firstDiff === "", "the large sheet's text and workbook are the TypeScript's");
}

globalThis.Date = RealDate;
console.log(failures === 0 ? "worksheet write check passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
