// Checks worksheet.wasm's formatting (rust/src/read.rs is_plain_number, op 13; rust/src/write.rs formattedRows, op 14, and
// formattedWorkbook, op 15, which is formattedRows then the workbook in one call; cells.rs plainFlags, op 23, the numbers
// index.ts's routed formattedRows asks of the module) against xlsx.ts and delimited.ts, to the bit. Run from web/:
//   npx tsx packages/worksheet/src/worksheetFormatWasm.check.ts </dev/null
// isPlainNumber on made-up strings (digits, signs, exponents, spaces, unicode digits and spaces, "Infinity", "0x10", "",
// lone surrogates). formattedRows on made-up rows and grids (bold and alignment in every form, spans, rows and columns
// past the end, fractions, -0, NaN, damaged cells), and on the public xlsx samples in ~/Desktop/openvwx-scratch/
// version-samples/xlsx (or WORKSHEET_SAMPLES). formattedWorkbook against formattedRows then xlsxWorkbookTs. A reference
// the module hands to the TypeScript (a lone surrogate, a cell that is not text, a column that is no index) is counted,
// not compared. Timed on 1,000, 100,000 and 600,000 cells, median of five warm runs.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { isPlainNumber } from "./delimited.ts";
import { formattedRows, sheetName, xlsxWorkbookTs, xlsxWorkbookWasm, zipClock } from "./xlsx.ts";
import { readXlsx } from "./read.ts";
import { wasm } from "./wasm.ts";
import { formattedRowsWasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const mod = await WebAssembly.compile(readFileSync(new URL("../worksheet.wasm", import.meta.url)));
await wasm.use(mod);
check(wasm.inUse(), "worksheet.wasm starts");

// the zip's clock: pinned, so the module and the TypeScript write the same header dates
const FIXED = Date.UTC(2026, 11, 12, 9, 15, 30);
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(FIXED);
    else super(...(args as ConstructorParameters<typeof RealDate>));
  }
}
globalThis.Date = FixedDate as DateConstructor;

type Out = { ok: unknown } | { err: string };
/** the TypeScript's answer, or its error's message */
function ts(f: () => unknown): Out {
  try {
    return { ok: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}
/** the module's answer, strictly; "handed" when the module hands the input to the TypeScript */
function viaModule(op: number, input: unknown[]): Out | "handed" {
  try {
    return { ok: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return "handed";
    // a string with a lone surrogate cannot be passed at all (wasm.strict throws, where wasm.call gives NO_WASM)
    if ((e as Error).message.includes("unpaired surrogate")) return "handed";
    return { err: (e as Error).message };
  }
}

/** formattedRows with op 23's numbers (index.ts), whatever the size; "handed" when it gives the grid to the TypeScript */
let flagged = 0;
function viaFlags(rows: string[][], grid: Record<string, unknown>): Out | "handed" {
  try {
    const r = formattedRowsWasm(rows, grid as never);
    if (r === undefined) return "handed";
    flagged++;
    return { ok: r };
  } catch (e) {
    return { err: (e as Error).message };
  }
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

let compared = 0;
let handed = 0;
let firstDiff = "";
function compare(where: string, a: Out, b: Out | "handed"): void {
  if (b === "handed") {
    handed++;
    return;
  }
  compared++;
  const d = differ(a, b);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${where}`;
}

// --- isPlainNumber (op 13) ---------------------------------------------------------------------------------------------

const TOKENS = [
  "0", "1", "9", "5", "00", "007", "-", "+", ".", "e", "E", " ", "\t", "\n", "\r", " ", " ", "　", "﻿",
  "x", "I", "n", "f", "i", "t", "y", "a", "٠", "۹", "１", "\ud800", "\udc00", "😀", "0x10", "Infinity",
  "1e400", "1e-400", "-0", "+.5", "1.", ".", "+-", "E+5", "123456789012345", "1234567890123456", "0.0", "1.50", "12 mm",
  "99999999999999999999", "2.5e-3", "e5", "NaN", "",
];
const EDGE = [
  "", " ", "0", "-0", "+0", ".5", "5.", "1e5", "1E+05", "e5", "1e", "1e+", "--1", "1-", " 12 ", " 12 ", "12 ",
  "﻿12", "12﻿", "0x10", "0b1", "Infinity", "-Infinity", "NaN", "1e309", "1e-400", "1.7976931348623157e308",
  "123456789012345", "1234567890123456", "0.1234567890123456", "000000000000000000001", "1٠", "\ud800", "1\ud800", "\udc00",
];

{
  const ROUNDS = Number(process.env.WORKSHEET_FORMAT_ROUNDS ?? 4000);
  const inputs: string[] = [...EDGE];
  for (let seed = 1; seed <= ROUNDS; seed++) {
    const r = rng(seed);
    const n = Math.floor(r() * 7);
    let s = "";
    for (let i = 0; i < n; i++) s += pick(r, TOKENS);
    inputs.push(s);
  }
  for (const v of inputs) compare(`isPlainNumber ${JSON.stringify(v)}`, ts(() => isPlainNumber(v)), viaModule(13, [v]));
  check(compared > 0 && firstDiff === "", `${inputs.length} strings through isPlainNumber: the module's answer is the TypeScript's`);
  // the same strings in batches through op 23 (joined by NUL, a byte each back); a batch holding a lone surrogate or a
  // NUL is handed to the TypeScript
  let batches = 0;
  const crossing = inputs.filter((v) => !/[\ud800-\udfff]/.test(v));
  for (let i = 0; i < inputs.length + crossing.length; i += 37) {
    const batch = i < inputs.length ? inputs.slice(i, Math.min(i + 37, inputs.length)) : crossing.slice(i - inputs.length, i - inputs.length + 37);
    const got = viaModule(23, [batch.join("\u0000"), batch.length]);
    if (got !== "handed" && "ok" in got) got.ok = Array.from(got.ok as Uint8Array, (x) => x === 1);
    if (got !== "handed") batches++;
    compare(`plainFlags at ${i}`, ts(() => batch.map(isPlainNumber)), got);
  }
  compare("plainFlags of a text with a NUL", { err: "handed" }, viaModule(23, ["1\u00002", 1]) === "handed" ? { err: "handed" } : { err: "ran" });
  check(batches > 0 && firstDiff === "", `${inputs.length} strings in ${batches} batches through plainFlags (op 23): isPlainNumber's answers`);
}

// --- formattedRows (op 14) ---------------------------------------------------------------------------------------------

const TEXTS = [
  "", "12", "-3.5", "1e3", " 7 ", "abc", "007", "1.", "12345678901234567890", "line\nbreak", "é", "😀", "a\ud800", "\ud800",
  "0x10", "Infinity", "  lead", "100%", "x".repeat(20), "3.14159", "-", "+4", "e5",
];
const ALIGNS = [undefined, "left", "center", "right", "", "general", "right", "left"] as const;
const BOLDS = [true, false, undefined, null, 1, 0, "yes", ""] as const;
const SPANS = [1, 1, 1, 2, 3, 0, -1, 1.5, NaN, undefined, "2", null] as const;

/** made-up rows: text cells, some empty rows, some short ones, and damage (a number in a row, now and then) */
function madeRows(r: () => number): unknown[][] {
  const n = Math.floor(r() * 9);
  const out: unknown[][] = [];
  for (let i = 0; i < n; i++) {
    if (r() < 0.08) {
      out.push([]);
      continue;
    }
    const cols = Math.floor(r() * 8);
    out.push(Array.from({ length: cols }, () => (r() < 0.02 ? 42 : pick(r, TEXTS))));
  }
  return out;
}

/** a made-up grid over the rows: entries for some of their cells, with odd rows, columns, spans and formats */
function madeGrid(r: () => number, rows: unknown[][]): Record<string, unknown> {
  const cells: Record<string, unknown>[] = [];
  rows.forEach((row, i) =>
    row.forEach((text, j) => {
      if (r() < 0.45) return;
      let row_ = i;
      let col = j;
      const x = r();
      if (x < 0.03) row_ = i + 4;
      else if (x < 0.05) col = j + 3;
      else if (x < 0.06) row_ = -1;
      else if (x < 0.07) col = j + 0.5;
      else if (x < 0.075) col = -0;
      else if (x < 0.08) row_ = NaN;
      const entry: Record<string, unknown> = {
        row: row_,
        col,
        rowSpan: pick(r, SPANS),
        colSpan: pick(r, SPANS),
        text: r() < 0.02 ? 7 : r() < 0.02 ? "" : text,
        align: pick(r, ALIGNS),
        bold: pick(r, BOLDS),
      };
      cells.push(entry);
    }),
  );
  // a grid as the editor makes it, now and then damaged: no cell list, or a cell that is no object
  const damage = r();
  if (damage < 0.02) return {};
  if (damage < 0.03) return { name: "x", cells: [...cells, null] };
  return { name: "made", colWidths: [], rowHeights: [], cells };
}

{
  const ROUNDS = Number(process.env.WORKSHEET_FORMAT_ROUNDS ?? 4000) / 10;
  for (let seed = 1; seed <= ROUNDS; seed++) {
    const r = rng(seed * 7919);
    const rows = madeRows(r);
    const grid = madeGrid(r, rows);
    compare(`formattedRows ${seed}`, ts(() => formattedRows(rows as string[][], grid as never)), viaModule(14, [rows, grid]));
    compare(`formattedRows (op 23) ${seed}`, ts(() => formattedRows(rows as string[][], grid as never)), viaFlags(rows as string[][], grid));
  }
  // a few hand-written cases with the exact forms the editor produces
  const fixed: [string, unknown[][], Record<string, unknown>][] = [
    ["number right, text left, bold", [["12", "a"]], { cells: [{ row: 0, col: 0, text: "12", align: "right", bold: true, rowSpan: 1, colSpan: 1 }, { row: 0, col: 1, text: "a", align: "left", bold: false, rowSpan: 1, colSpan: 1 }] }],
    ["align undefined keeps its key", [["a", "7"]], { cells: [{ row: 0, col: 0, text: "a", align: undefined, bold: false, rowSpan: 1, colSpan: 1 }, { row: 0, col: 1, text: "7", align: undefined, bold: false, rowSpan: 2, colSpan: 2 }] }],
    ["merges from spans, -0 column", [["a", "b"], ["c", "d"]], { cells: [{ row: 0, col: -0, text: "a", align: "left", bold: false, rowSpan: 2, colSpan: 2 }] }],
    ["no grid cells", [["a"]], { cells: [] }],
    ["empty rows", [], { cells: [] }],
  ];
  for (const [name, rows, grid] of fixed) {
    compare(`formattedRows: ${name}`, ts(() => formattedRows(rows as string[][], grid as never)), viaModule(14, [rows, grid]));
    compare(`formattedRows (op 23): ${name}`, ts(() => formattedRows(rows as string[][], grid as never)), viaFlags(rows as string[][], grid));
  }
  check(compared > 0 && firstDiff === "", `${ROUNDS} made-up rows and grids through formattedRows, and the fixed cases: the module's rows and merges are the TypeScript's`);
  // a grid holding a lone surrogate or a cell whose text is no string (about two in three of these) is the TypeScript's
  check(flagged > ROUNDS / 4, `${flagged} of them through index.ts's formattedRowsWasm (op 23's numbers): the same rows and merges`);
}

// --- the public samples: their cells as a grid (each bold or aligned cell an entry, each merge a spanning entry) -----------

const SAMPLES = process.env.WORKSHEET_SAMPLES ? process.env.WORKSHEET_SAMPLES.split(":") : [join(homedir(), "Desktop/openvwx-scratch/version-samples/xlsx")];
function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return files(p);
    return /\.xlsx$/i.test(f) ? [p] : [];
  });
}
let samples = 0;
let sampleSkipped = 0;
/** one sheet as a table of text and the grid formattedRows takes */
function sampleOf(sheet: { rows: ({ value: unknown; bold?: boolean; align?: string } | null)[][]; merges?: { from: { row: number; col: number }; to: { row: number; col: number } }[] }): { rows: string[][]; grid: Record<string, unknown> } {
  const rows = sheet.rows.map((row) => row.map((c) => (c === null ? "" : String(c.value))));
  const cells: Record<string, unknown>[] = [];
  sheet.rows.forEach((row, i) =>
    row.forEach((c, j) => {
      if (c && (c.bold || c.align)) cells.push({ row: i, col: j, rowSpan: 1, colSpan: 1, text: rows[i][j], align: c.align ?? "left", bold: !!c.bold });
    }),
  );
  for (const m of sheet.merges ?? []) {
    cells.push({ row: m.from.row, col: m.from.col, rowSpan: m.to.row - m.from.row + 1, colSpan: m.to.col - m.from.col + 1, text: rows[m.from.row]?.[m.from.col] ?? "", align: "left", bold: false });
  }
  return { rows, grid: { name: "sample", cells } };
}
for (const root of SAMPLES) {
  for (const path of files(root)) {
    let sheets;
    try {
      sheets = readXlsx(new Uint8Array(readFileSync(path)));
    } catch {
      sampleSkipped++;
      continue;
    }
    for (const sheet of sheets) {
      const { rows, grid } = sampleOf(sheet as never);
      samples++;
      compare(`${path} ${sheet.name} formattedRows`, ts(() => formattedRows(rows, grid as never)), viaModule(14, [rows, grid]));
      compare(`${path} ${sheet.name} formattedRows (op 23)`, ts(() => formattedRows(rows, grid as never)), viaFlags(rows, grid));
    }
  }
}
check(samples > 0 ? firstDiff === "" : true, `${samples} public sheets through formattedRows (${sampleSkipped} files the reader refuses)${samples ? "" : " (no samples here)"}`);

// --- formattedWorkbook (op 15): formattedRows then xlsxWorkbookTs, to the bit ------------------------------------------

const NAMES = ["Sheet", "Data: 2026/12", "", "x".repeat(40), "a'b'", "[bad]*name?", "é"];
{
  const ROUNDS = Number(process.env.WORKSHEET_FORMAT_ROUNDS ?? 4000) / 40;
  for (let seed = 1; seed <= ROUNDS; seed++) {
    const r = rng(seed * 104729);
    const rows = madeRows(r);
    const grid = madeGrid(r, rows);
    const name = pick(r, NAMES);
    const clock = zipClock();
    compare(
      `formattedWorkbook ${seed}`,
      ts(() => {
        const f = formattedRows(rows as string[][], grid as never);
        return xlsxWorkbookTs(name, f.rows, f.merges);
      }),
      viaModule(15, [sheetName(name), rows, grid, clock.time, clock.date]),
    );
  }
  for (const path of SAMPLES.flatMap((root) => files(root))) {
    let sheets;
    try {
      sheets = readXlsx(new Uint8Array(readFileSync(path)));
    } catch {
      continue;
    }
    for (const sheet of sheets) {
      const { rows, grid } = sampleOf(sheet as never);
      const clock = zipClock();
      compare(
        `formattedWorkbook ${path} ${sheet.name}`,
        ts(() => {
          const f = formattedRows(rows, grid as never);
          return xlsxWorkbookTs(sheet.name, f.rows, f.merges);
        }),
        viaModule(15, [sheetName(sheet.name), rows, grid, clock.time, clock.date]),
      );
    }
  }
  check(firstDiff === "", `made-up sheets and the public samples through formattedWorkbook: the module's bytes are the TypeScript's`);
}

// --- timing: made-up sheets of 1,000, 100,000 and 600,000 cells, every cell in the grid ----------------------------------

function madeSheet(cellCount: number): { name: string; rows: string[][]; grid: Record<string, unknown> } {
  const r = rng(cellCount);
  const cols = 10;
  const nRows = cellCount / cols;
  const rows: string[][] = [];
  const cells: Record<string, unknown>[] = [];
  for (let i = 0; i < nRows; i++) {
    const row: string[] = [];
    for (let j = 0; j < cols; j++) {
      const x = r();
      const text = x < 0.35 ? String((r() * 1000) | 0) : x < 0.5 ? (r() * 100).toFixed(2) : x < 0.9 ? `item ${i}-${j}` : "";
      row.push(text);
      const e: Record<string, unknown> = { row: i, col: j, rowSpan: 1, colSpan: 1, text, align: text === "" ? "left" : isPlainNumber(text) ? "right" : "left", bold: r() < 0.2, size: 11, italic: false, wrap: false, fill: null };
      if (r() < 0.004) {
        e.rowSpan = 2;
        e.colSpan = 2;
      }
      cells.push(e);
    }
    rows.push(row);
  }
  return { name: `Made ${cellCount}`, rows, grid: { name: "Made", colWidths: [], rowHeights: [], cells } };
}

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

const timings: Record<string, Record<string, number>> = {};
for (const size of [1_000, 100_000, 600_000]) {
  const { name, rows, grid } = madeSheet(size);
  const clock = zipClock();
  const label = size.toLocaleString("en");
  const t: Record<string, number> = {};
  t.formattedRowsTs = time(() => formattedRows(rows, grid as never));
  t.formattedRowsModule = time(() => wasm.strict(14, [rows, grid]));
  t.formattedRowsFlags = time(() => formattedRowsWasm(rows, grid as never));
  t.editorTs = time(() => {
    const f = formattedRows(rows, grid as never);
    return xlsxWorkbookTs(sheetName(name), f.rows, f.merges);
  });
  t.editorModuleWriter = time(() => {
    const f = formattedRows(rows, grid as never);
    return xlsxWorkbookWasm(name, f.rows, f.merges);
  });
  t.fused = time(() => wasm.strict(15, [sheetName(name), rows, grid, clock.time, clock.date]));
  timings[label] = t;
  // the fused bytes are the TypeScript's, and so are the rows and merges
  const f = formattedRows(rows, grid as never);
  const tsBytes = xlsxWorkbookTs(sheetName(name), f.rows, f.merges);
  const fused = wasm.strict(15, [sheetName(name), rows, grid, clock.time, clock.date]);
  const modRows = wasm.strict(14, [rows, grid]) as { rows: unknown; merges: unknown };
  compare(`timed ${label} workbook`, { ok: tsBytes }, { ok: fused });
  compare(`timed ${label} rows`, { ok: { rows: f.rows, merges: f.merges } }, { ok: modRows });
  compare(`timed ${label} rows (op 23)`, { ok: { rows: f.rows, merges: f.merges } }, viaFlags(rows, grid));
}
for (const [label, t] of Object.entries(timings)) {
  console.log(
    `     ${label} cells, median of 5 warm runs (ms): formattedRows TypeScript ${t.formattedRowsTs.toFixed(1)}, module ${t.formattedRowsModule.toFixed(1)}, with op 23's numbers ${t.formattedRowsFlags.toFixed(1)}; ` +
      `workbook: formattedRows+xlsxWorkbook TypeScript ${t.editorTs.toFixed(1)}, formattedRows TypeScript + module writer ${t.editorModuleWriter.toFixed(1)}, fused module ${t.fused.toFixed(1)}`,
  );
}
check(firstDiff === "", "the timed sheets' rows, merges and workbook bytes are the TypeScript's");

// isPlainNumber's own timing: 100,000 strings, one call each
{
  const r = rng(99);
  // no lone surrogates here: a string that can't cross would be timed as a hand-over
  const plain = TOKENS.filter((t) => !/[\ud800-\udfff]/.test(t));
  const strings = Array.from({ length: 100_000 }, () => (r() < 0.5 ? String((r() * 1e6) | 0) : pick(r, plain)));
  const tsMs = time(() => {
    let n = 0;
    for (const s of strings) if (isPlainNumber(s)) n++;
    return n;
  });
  const modMs = time(() => {
    let n = 0;
    for (const s of strings) if (wasm.strict(13, [s])) n++;
    return n;
  });
  console.log(`     isPlainNumber, 100,000 strings, median of 5 warm runs (ms): TypeScript ${tsMs.toFixed(1)}, module ${modMs.toFixed(1)}`);
}

console.log(`     compared ${compared} cases, handed to the TypeScript ${handed}`);
globalThis.Date = RealDate;
if (firstDiff) console.log(`     first difference: ${firstDiff}`);
console.log(failures === 0 && firstDiff === "" ? "worksheet format check passed" : `${failures} failures`);
process.exitCode = failures === 0 && firstDiff === "" ? 0 : 1;
