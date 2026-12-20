// Checks the flat forms of worksheet.wasm (rust/src/flat.rs, operations 16 to 19) and the routed text functions (index.ts)
// against read.ts and delimited.ts, to the bit. Run from web/:
//   npx tsx packages/worksheet/src/worksheetFlatWasm.check.ts </dev/null
// parseDelimited on made-up text: quotes doubled, quoted values with text after the closing quote, CRLF, CR, LF, tabs,
// semicolons, an odd separator, non-ASCII (UTF-16 offsets), surrogate pairs, empty and unclosed quotes. The writers on
// made-up rows, stray NUL and U+0001 (the module hands those to the TypeScript, and must not write them differently),
// holes and empty rows. windows1252 on made-up text. The routed functions from index.ts on both sides of their
// thresholds. A text the module hands to the TypeScript is counted, not compared.

import { readFileSync } from "node:fs";
import { isPlainNumber } from "./delimited.ts";
import { formattedRows as formattedRowsTs } from "./xlsx.ts";
import { NO_WASM, differ } from "@rodeo.build/format";
import { delimitedText as delimitedTextTs, difText as difTextTs, flatRows, sylkText as sylkTextTs, windows1252 as windows1252Ts } from "./delimited.ts";
import { cellOf, parseDelimited as parseDelimitedTs, parseDif as parseDifTs, readSylk as readSylkTs, readWorksheetFile as readWorksheetFileTs } from "./read.ts";
import { cellsOfFile, flatCells, rowsOfCells, rowsOfFlat, type FlatCells } from "./flat.ts";
import * as routed from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
let firstDiff = "";
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
function compare(what: string, a: unknown, b: unknown): void {
  compared++;
  const d = differ(a, b);
  if (d !== "" && firstDiff === "") firstDiff = `${what}: ${d}`;
}

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../worksheet.wasm", import.meta.url))));
check(wasm.inUse(), "worksheet.wasm starts");

// a small generator, fixed by seed
let seed = 1;
const rng = (s: number) => {
  seed = s >>> 0;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
};

const PIECES = ["a", "b c", "7", "1.5", ",", ";", "\t", "\r", "\n", "\r\n", '"', '""', "é", "€", "😀", "x y", "", " ", "|", " ", "\u0085", "ſ"];
const STRAY = ["\u0000", "\u0001"];

function randomText(r: () => number, maxPieces: number, extraChars: string[] = []): string {
  const n = (r() * maxPieces) | 0;
  let out = "";
  for (let i = 0; i < n; i++) {
    const pool = extraChars.length && r() < 0.1 ? extraChars : PIECES;
    out += pool[(r() * pool.length) | 0];
  }
  return out;
}

// --- parseDelimited (op 16): the offsets, decoded, against read.ts's parseDelimited ---------------------------------------
{
  const r = rng(11);
  const seps = [",", ";", "\t", "|", "ab"];
  const ROUNDS = 6000;
  let direct = 0;
  for (let k = 0; k < ROUNDS; k++) {
    const text = randomText(r, 40);
    const sep = seps[(r() * seps.length) | 0];
    const ts = parseDelimitedTs(text, sep);
    const got = wasm.call(16, [text, sep]);
    if (got === NO_WASM) {
      handed++;
      continue;
    }
    direct++;
    compare(`parseDelimited ${k} ${JSON.stringify(text)} sep ${JSON.stringify(sep)}`, ts, rowsOfFlat(text, got as FlatCells));
    const lean = wasm.call(20, [text, sep]);
    if (lean === NO_WASM) handed++;
    else compare(`parseDelimited (op 20) ${k} ${JSON.stringify(text)} sep ${JSON.stringify(sep)}`, ts, rowsOfCells(text, lean as Uint32Array));
  }
  check(firstDiff === "" && direct > ROUNDS / 2, `${direct} made-up texts through parseDelimited (flat), read.ts's rows: the same to the bit; ${handed} handed over`);
}
// fixed cases the made-up text might not reach
{
  const fixed: [string, string][] = [
    ['a,"b""c",d', ","],
    ['"x"y,z\r\n"unclosed', ","],
    ['"", "", ""', ","],
    ['"a\r\nb",c\n\n', ","],
    ['é,€,😀\r😀,"ü"', ","],
    ['a;b;"c;d"\t', ";"],
    ["one\ttwo\t\"three\"", "\t"],
    ['"""quoted"""', ","],
    ["", ","],
    [",", ","],
    ["\n\n\n", ","],
    ['x"y"z,w', ","],
  ];
  for (const [text, sep] of fixed) {
    const got = wasm.call(16, [text, sep]);
    if (got === NO_WASM) {
      handed++;
      continue;
    }
    compare(`parseDelimited fixed ${JSON.stringify(text)}`, parseDelimitedTs(text, sep), rowsOfFlat(text, got as FlatCells));
    compare(`parseDelimited (op 20) fixed ${JSON.stringify(text)}`, parseDelimitedTs(text, sep), rowsOfCells(text, wasm.strict(20, [text, sep]) as Uint32Array));
  }
  check(firstDiff === "", `${fixed.length} fixed texts through parseDelimited (flat): the same to the bit`);
}

// --- readWorksheetFile's CSV and TSV cells (op 22): parseDelimited's values through cellOf --------------------------------
{
  const r = rng(17);
  const NUMBERS = ["7", "-0", "+1", "1e5", "1E-3", " 3 ", "007", "1.", ".5", "0.25", "12345678901234567", "1,5", "Infinity", "0x1f", "1_0", '"4"2', "\u00a05", "5\u2028"];
  const pool = [...PIECES, ...NUMBERS, ...NUMBERS];
  const seps = [",", ";", "\t", "|"];
  const ROUNDS = 6000;
  let direct = 0;
  for (let k = 0; k < ROUNDS; k++) {
    let text = "";
    const n = (r() * 30) | 0;
    for (let i = 0; i < n; i++) text += pool[(r() * pool.length) | 0];
    const sep = seps[(r() * seps.length) | 0];
    const ts = parseDelimitedTs(text, sep).map((row) => row.map(cellOf));
    const got = wasm.call(22, [text, sep]);
    if (got === NO_WASM) {
      handed++;
      continue;
    }
    direct++;
    const [a, nums] = got as [Uint32Array, Float64Array];
    compare(`file cells (op 22) ${k} ${JSON.stringify(text)} sep ${JSON.stringify(sep)}`, ts, cellsOfFile(text, a, nums));
  }
  check(firstDiff === "" && direct > ROUNDS / 2, `${direct} made-up texts through op 22 (cells with cellOf's numbers): read.ts's cells to the bit`);
  // the routed readWorksheetFile on text files, each kind, against read.ts's
  const rows = Array.from({ length: 40 }, (_, i) => [String(i), `item ${i}`, i % 3 ? "1.5" : "", `"q";${i}`]);
  const files: [string, string][] = [
    ["a.csv", delimitedTextTs(rows, "comma")],
    ["b.csv", delimitedTextTs(rows, "semicolon")],
    ["c.txt", delimitedTextTs(rows, "tab")],
    ["d.tsv", "x\ty\r\n1\t2"],
    ["e.dif", difTextTs(rows, "T")],
    ["f.slk", sylkTextTs(rows)],
    ["g.txt", difTextTs(rows, "T")],
    ["h.csv", "\ufeffa,b\r\n1,2"],
  ];
  for (const [name, text] of files) {
    const bytes = new TextEncoder().encode(text);
    compare(`readWorksheetFile ${name}`, readWorksheetFileTs(name, bytes), routed.readWorksheetFile(name, bytes));
  }
  check(firstDiff === "", `readWorksheetFile on ${files.length} text files (CSV, TSV, DIF, SYLK): read.ts's sheets to the bit`);
}

// --- writers (ops 17 to 19) on made-up rows ----------------------------------------------------------------------------
{
  const r = rng(23);
  const ROUNDS = 1200;
  let direct = 0;
  let stray = 0;
  for (let k = 0; k < ROUNDS; k++) {
    const nRows = (r() * 30) | 0;
    const rows: string[][] = [];
    const dirty = r() < 0.2;
    for (let i = 0; i < nRows; i++) {
      const nCols = r() < 0.1 ? 0 : (r() * 6) | 0;
      const row: string[] = [];
      for (let j = 0; j < nCols; j++) {
        // a hole now and then, which the TypeScript writes as "" (join does the same)
        if (r() < 0.03) {
          row.length++;
          continue;
        }
        row.push(randomText(r, 4, dirty ? STRAY : []));
      }
      rows.push(row);
    }
    const hasStray = rows.some((row) => row.some((c) => STRAY.some((s) => c.includes(s))));
    if (hasStray) stray++;
    const f = flatRows(rows);
    const lean = flatCells(rows);
    const title = randomText(r, 3);
    const fmt = (["tab", "comma", "semicolon"] as const)[k % 3];
    for (const [name, ts, op, args] of [
      ["delimitedText", delimitedTextTs(rows, fmt), 17, [f.text, f.cells, fmt]],
      ["delimitedText (op 21)", delimitedTextTs(rows, fmt), 21, [lean.text, lean.cells, fmt]],
      ["difText", difTextTs(rows, title), 18, [f.text, f.cells, title]],
      ["sylkText", sylkTextTs(rows), 19, [f.text, f.cells]],
    ] as [string, unknown, number, unknown[]][]) {
      const got = wasm.call(op, args);
      if (got === NO_WASM) {
        handed++;
        check(hasStray, `${name} ${k}: handed over only for a stray separator`);
        continue;
      }
      direct++;
      compare(`${name} ${k}`, ts, got);
    }
  }
  check(firstDiff === "", `${ROUNDS} made-up sheets (${stray} with a stray separator, of which ${handed} were handed over) through the writers: the same text to the bit`);
}

// --- windows1252 (op 11) ------------------------------------------------------------------------------------------------
{
  const r = rng(31);
  const CHARS = ["€", "‚", "Ÿ", "\u0081", "\u009d", "é", "ü", "ſ", "😀", "a", " ", "\u0085", "Œ", "\t", "ÿ", " "];
  for (let k = 0; k < 800; k++) {
    let text = "";
    const n = (r() * 60) | 0;
    for (let i = 0; i < n; i++) text += CHARS[(r() * CHARS.length) | 0];
    compare(`windows1252 ${k}`, windows1252Ts(text), wasm.strict(11, [text]));
  }
  check(firstDiff === "", "made-up text through windows1252: the same bytes and lost count to the bit");
}

// --- long texts and sheets a part at a time (index.ts's parts, made small here): the parts joined are the whole ---------
{
  const r = rng(53);
  const saved = { ...routed.parts };
  const calls = new Map<number, number>();
  const slot = wasm as unknown as { call: (op: number, input: unknown) => unknown };
  const realCall = slot.call;
  slot.call = (op: number, input: unknown) => {
    calls.set(op, (calls.get(op) ?? 0) + 1);
    return realCall(op, input);
  };
  const seps = [",", ";", "\t", "|"];
  const formats = ["comma", "semicolon", "tab"] as const;
  const ROUNDS = 1500;
  let texts = 0;
  for (let k = 0; k < ROUNDS; k++) {
    routed.parts.units = 2 + ((r() * 40) | 0);
    routed.parts.cells = 1 + ((r() * 12) | 0);
    const text = randomText(r, 60);
    const sep = seps[(r() * seps.length) | 0];
    const viaParts = routed.parseDelimitedWasm(text, sep);
    if (viaParts === undefined) {
      handed++;
      continue;
    }
    texts++;
    compare(`parseDelimited in parts of ${routed.parts.units} ${JSON.stringify(text)} sep ${JSON.stringify(sep)}`, parseDelimitedTs(text, sep), viaParts);
    compare(`file cells in parts of ${routed.parts.units} ${JSON.stringify(text)}`, parseDelimitedTs(text, sep).map((row) => row.map(cellOf)), routed.delimitedSheetRowsWasm(text, sep));
    // the rows written back, a few rows at a time, some of them empty
    const rows = parseDelimitedTs(text, sep).map((row) => (r() < 0.2 ? row.map(() => "") : row));
    if (r() < 0.3) rows.push([], [""], ["", ""]);
    const format = formats[(r() * formats.length) | 0];
    const written = routed.delimitedTextWasm(rows, format);
    if (written === undefined) handed++;
    else compare(`delimitedText in parts of ${routed.parts.cells} cells ${JSON.stringify(rows)} ${format}`, delimitedTextTs(rows, format), written);
    // and as a grid, its numbers asked a part at a time
    const cells = rows.flatMap((row, i) => row.map((text, j) => ({ row: i, col: j, rowSpan: 1, colSpan: r() < 0.1 ? 2 : 1, text, align: r() < 0.5 ? "left" : "right", bold: r() < 0.3 })));
    const grid = { name: "made", colWidths: [], rowHeights: [], cells } as never;
    const formatted = routed.formattedRowsWasm(rows, grid);
    if (formatted === undefined) handed++;
    else compare(`formattedRows in parts of ${routed.parts.cells} cells`, formattedRowsTs(rows, grid), formatted);
  }
  slot.call = realCall;
  Object.assign(routed.parts, saved);
  const many = [20, 21, 22, 23].every((op) => (calls.get(op) ?? 0) > texts);
  check(firstDiff === "" && texts > ROUNDS / 2 && many, `${texts} made-up texts read and written a few characters or cells at a time (ops 20 to 23, ${[20, 21, 22, 23].map((op) => calls.get(op) ?? 0).join(", ")} calls): the TypeScript's rows, cells and text to the bit`);
}

// --- the routed functions of index.ts on both sides of their gates ----------------------------------------------------
// each size is compared once with the module in use (the gates route the big ones to it) and once without: the same
// answer either way; `routedOps` counts the operations the module ran, so a size past a gate is known to have gone there
{
  const r = rng(47);
  const routedOps = new Map<number, number>();
  const slot = wasm as unknown as { call: (op: number, input: unknown) => unknown };
  const realCall = slot.call;
  slot.call = (op: number, input: unknown) => {
    routedOps.set(op, (routedOps.get(op) ?? 0) + 1);
    return realCall(op, input);
  };
  // warm here (ops 5 and 6 included, their gates are 0 once warm), so parseDif and readSylk route at every size below.
  // 9,000 rows is past difText's and sylkText's gates (8,000 rows); windows1252 (op 11) is routed from 400,000 characters,
  // which these sizes do not reach, so it is not among the ops required to run here (worksheetRoute.check.ts times it).
  wasm.warmHere();
  const sizes = [3, 40, 2600, 9000];
  for (const rowsN of sizes) {
    const rows: string[][] = [];
    for (let i = 0; i < rowsN; i++) {
      const row: string[] = [];
      for (let j = 0; j < 8; j++) row.push(randomText(r, 3));
      rows.push(row);
    }
    const dif = difTextTs(rows, "T");
    const sylk = sylkTextTs(rows);
    const csv = delimitedTextTs(rows, "comma");
    const csvBytes = new TextEncoder().encode(csv);
    const grid = { name: "made", colWidths: [], rowHeights: [], cells: rows.flatMap((row, i) => row.map((text, j) => ({ row: i, col: j, rowSpan: 1, colSpan: 1, text, align: isPlainNumber(text) ? "right" : "left", bold: j === 0 }))) } as never;
    const cases: [string, unknown, () => unknown][] = [
      [`difText ${rowsN} rows`, difTextTs(rows, "T"), () => routed.difText(rows, "T")],
      [`sylkText ${rowsN} rows`, sylkTextTs(rows), () => routed.sylkText(rows)],
      [`parseDif ${rowsN} rows`, parseDifTs(dif), () => routed.parseDif(dif)],
      [`readSylk ${rowsN} rows`, readSylkTs(sylk), () => routed.readSylk(sylk)],
      [`parseSylk ${rowsN} rows`, readSylkTs(sylk).rows, () => routed.parseSylk(sylk)],
      [`windows1252 ${rowsN} rows`, windows1252Ts(dif), () => routed.windows1252(dif)],
      // warm here (ops 20 to 23 have run above), so routed from their warmed gates
      [`parseDelimited ${rowsN} rows`, parseDelimitedTs(csv, ","), () => routed.parseDelimited(csv, ",")],
      [`delimitedText ${rowsN} rows`, csv, () => routed.delimitedText(rows, "comma")],
      [`readWorksheetFile ${rowsN} rows`, readWorksheetFileTs("made.csv", csvBytes), () => routed.readWorksheetFile("made.csv", csvBytes)],
      [`formattedRows ${rowsN} rows`, formattedRowsTs(rows, grid), () => routed.formattedRows(rows, grid)],
    ];
    for (const [what, ts, routedCall] of cases) compare(`routed ${what}`, ts, routedCall());
  }
  slot.call = realCall;
  const ran = [...routedOps.keys()].sort((a, b) => a - b);
  // ops: 5 parseDif, 6 readSylk, 11 windows1252, 18 difText, 19 sylkText, 20 parseDelimited, 21 delimitedText, 22 readWorksheetFile's CSV, 23 formattedRows
  check(firstDiff === "" && [5, 6, 18, 19, 20, 21, 22, 23].every((op) => ran.includes(op)), `the routed functions at ${sizes.join(", ")} rows: the same as the TypeScript to the bit, and the module ran (ops ${ran.join(", ")})`);
}

console.log(`     compared ${compared} cases, handed to the TypeScript ${handed}`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);
console.log(failures === 0 && firstDiff === "" ? "worksheet flat check passed" : `${failures} failures`);
process.exitCode = failures === 0 && firstDiff === "" ? 0 : 1;
