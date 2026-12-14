// Checks the flat forms of worksheet.wasm (rust/src/flat.rs, operations 16 to 19) and the routed text functions (index.ts)
// against read.ts and delimited.ts, to the bit. Run from web/:
//   npx tsx packages/worksheet/src/worksheetFlatWasm.check.ts </dev/null
// parseDelimited on made-up text: quotes doubled, quoted values with text after the closing quote, CRLF, CR, LF, tabs,
// semicolons, an odd separator, non-ASCII (UTF-16 offsets), surrogate pairs, empty and unclosed quotes. The writers on
// made-up rows, stray NUL and U+0001 (the module hands those to the TypeScript, and must not write them differently),
// holes and empty rows. windows1252 on made-up text. The routed functions from index.ts on both sides of their
// thresholds. A text the module hands to the TypeScript is counted, not compared.

import { readFileSync } from "node:fs";
import { NO_WASM, differ } from "@rodeo.build/format";
import { delimitedText as delimitedTextTs, difText as difTextTs, flatRows, sylkText as sylkTextTs, windows1252 as windows1252Ts } from "./delimited.ts";
import { parseDelimited as parseDelimitedTs, parseDif as parseDifTs, readSylk as readSylkTs } from "./read.ts";
import { rowsOfFlat, type FlatCells } from "./flat.ts";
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
  }
  check(firstDiff === "", `${fixed.length} fixed texts through parseDelimited (flat): the same to the bit`);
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
    const title = randomText(r, 3);
    const fmt = (["tab", "comma", "semicolon"] as const)[k % 3];
    for (const [name, ts, op, args] of [
      ["delimitedText", delimitedTextTs(rows, fmt), 17, [f.text, f.cells, fmt]],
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
  // 9,000 rows is past parseDif's gate (640,000 characters) for these cells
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
    const cases: [string, unknown, () => unknown][] = [
      [`difText ${rowsN} rows`, difTextTs(rows, "T"), () => routed.difText(rows, "T")],
      [`sylkText ${rowsN} rows`, sylkTextTs(rows), () => routed.sylkText(rows)],
      [`parseDif ${rowsN} rows`, parseDifTs(dif), () => routed.parseDif(dif)],
      [`readSylk ${rowsN} rows`, readSylkTs(sylk), () => routed.readSylk(sylk)],
      [`parseSylk ${rowsN} rows`, readSylkTs(sylk).rows, () => routed.parseSylk(sylk)],
      [`windows1252 ${rowsN} rows`, windows1252Ts(dif), () => routed.windows1252(dif)],
    ];
    for (const [what, ts, routedCall] of cases) compare(`routed ${what}`, ts, routedCall());
  }
  slot.call = realCall;
  const ran = [...routedOps.keys()].sort((a, b) => a - b);
  // ops: 5 parseDif, 6 readSylk, 11 windows1252, 18 difText, 19 sylkText
  check(firstDiff === "" && [5, 6, 11, 18, 19].every((op) => ran.includes(op)), `the routed functions at ${sizes.join(", ")} rows: the same as the TypeScript to the bit, and the module ran (ops ${ran.join(", ")})`);
}

console.log(`     compared ${compared} cases, handed to the TypeScript ${handed}`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);
console.log(failures === 0 && firstDiff === "" ? "worksheet flat check passed" : `${failures} failures`);
process.exitCode = failures === 0 && firstDiff === "" ? 0 : 1;
