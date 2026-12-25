// Checks vwx.wasm's formula slice (rust/src/formula_names.rs, formula_ast.rs, formula_text.rs, formula_tokens.rs and
// formula_ops.rs; ops 340 to 364) against the TypeScript (formula/names.ts, text.ts, tokens.ts), to the bit.
// Run from web/:
//   npx tsx packages/vwx/src/vwxFormulaWasm.check.ts </dev/null
//
// Names: every table entry (settled and unsettled) and made-up names in several cases, as each lookup.
// Samples: every formula cell and database criteria stream of every public sample under VWX_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively): decoded, re-encoded, printed (toText) and parsed back from
// its text, each result compared. Seeded made-up input: random trees of every node kind (deep, odd numbers, unicode and
// lone surrogates, unknown tokens), random formula texts from the language's pieces and from raw characters, and
// random token streams (cut short, bytes changed, appended to). Errors are compared by message; a hand-off to the
// TypeScript (to_typescript) is counted, not failed. A trap or any difference fails.
// Ends with timings: decode, print and parse of every sample formula, the TypeScript against the module, warm.
// Evaluation (ops 365 to 367, formula_engine.rs): made-up trees over made-up cell, sheet and object tables
// (evaluate, evaluateSheet, unsupported), and the database (ops 368 to 371: matchCriteria, databaseRow, compareValues,
// fieldValue) over made-up indexes, criteria and columns, compared to the bit. The sample worksheets come with the timings.

import { savedBefore2013 } from "./container.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import { type Rec } from "./records.ts";
import { u16, u32 } from "./bytes.ts";
import { wasm } from "./wasm.ts";
import { type Node, type StringToken, type Value } from "./formula/ast.ts";
import { engineColumns, sheetBlocks, storedValue, tokensOf } from "./worksheetLive.ts";
import { readSheet, type SheetItems } from "./worksheetItems.ts";
import { readDatabaseRows } from "./worksheetDb.ts";
import { decode, encode, fromExtended, unwritable } from "./formula/tokens.ts";
import { cellText, parse, toText, type ParseContext } from "./formula/text.ts";
import { evaluate, evaluateSheet, unsupported as engineUnsupported, type Env } from "./formula/engine.ts";
import { compareValues, databaseRow, fieldValue, matchCriteria, type ColumnDef, type CriteriaOptions, type DatabaseOptions, type FieldRead, type IndexedObject, type ObjectIndex } from "./formula/database.ts";
import * as N from "./formula/names.ts";
import { readFormat, RECORD_FORMAT, type FormatDef } from "./params.ts";
import { gridAt, cellAt, rowAt, FORMAT_SIZE, RESULT_SIZE, SHEET_COUNTS, SHEET_TABLE, KIND_FORMULA, ROW_DATABASE } from "./worksheet.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

let compared = 0;
let failures = 0;
const handed = new Map<string, number>();
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 20) shown.push(what);
}

function count(label: string): void {
  handed.set(label, (handed.get(label) ?? 0) + 1);
}

/** Waits (a bounded time) for the module to be in use again: a trap leaves it renewing in the background. */
async function ready(): Promise<void> {
  for (let i = 0; i < 200 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 50));
}

/** The TypeScript's value, or its error message. */
function outcome(f: () => unknown): { value?: unknown; error?: string } {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** The module's result for `op` against the TypeScript's, to the bit (differ), errors by message. */
let showInput = false;

async function same(label: string, op: number, input: unknown[], ts: () => unknown): Promise<void> {
  compared++;
  if (compared % 5000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  await ready();
  let rust: unknown;
  let rustError: string | undefined;
  try {
    rust = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      count(`op ${op}`);
      return;
    }
    // an input string with an unpaired surrogate can't be passed to WebAssembly: the TypeScript reads it
    if ((e as Error).message.includes("unpaired surrogate")) {
      count(`op ${op} (lone surrogate in the input)`);
      return;
    }
    rustError = (e as Error).message;
  }
  const want = outcome(ts);
  if (rustError !== undefined || want.error !== undefined) {
    if (rustError !== want.error) fail(`${label}: the module gave ${rustError ?? "a value"}, the TypeScript ${want.error ?? "a value"}${showInput ? ` [input ${shownInput(input)}]` : ""}`);
    return;
  }
  const d = differ(rust, want.value);
  if (d) fail(`${label}: ${d}${showInput ? ` [input ${shownInput(input)}]` : ""}`);
}

/** The input as text for a failure's report: NaN, infinities and -0 written out. */
function shownInput(input: unknown[]): string {
  const text = JSON.stringify(input, (_k, v) => (typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0)) ? String(Object.is(v, -0) ? "-0" : v) : v));
  return text.length > 600 ? `${text.slice(0, 600)}...` : text;
}

/** mulberry32: a seeded generator, so a failure's seed reproduces it. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- names -------------------------------------------------------------------------------------------------------

const tokenList: number[] = [0, -0, 1, 2, 0x0690, 0xffff, 12345, -999, 2 ** 31, NaN, 1.5, -1.5, Infinity];
for (const m of [N.FUNCTIONS, N.KEYWORDS, N.OPERATORS, N.UNSETTLED_OPERATORS, N.UNSETTLED_FUNCTIONS]) tokenList.push(...m.keys());
for (let t = -125; t <= 0; t++) tokenList.push(t);
const nameList = ["SUM", "sum", "Sum", "LOG10", "", "x", "IN", "in", "K0348", "k0348", "{00e4}", "<=", "+", "R", "EF_A", "ſum", "ıN", "ß", "\ud800"];
for (const m of [N.FUNCTIONS, N.KEYWORDS, N.OPERATORS]) for (const name of m.values()) nameList.push(name, name.toLowerCase());
for (const name of N.UNSETTLED_FUNCTIONS.values()) nameList.push(name, name.toLowerCase());
for (const name of N.UNSETTLED_OPERATORS.values()) nameList.push(name);

for (const t of tokenList) {
  await same(`functionName ${t}`, 340, [t], () => N.functionName(t));
  await same(`keywordName ${t}`, 342, [t], () => N.keywordName(t));
  await same(`operatorSymbol ${t}`, 344, [t], () => N.operatorSymbol(t));
  await same(`anyOperatorSymbol ${t}`, 346, [t], () => N.anyOperatorSymbol(t));
  await same(`anyFunctionName ${t}`, 348, [t], () => N.anyFunctionName(t));
  await same(`hex4 ${t}`, 350, [t], () => N.hex4(t));
}
for (const name of nameList) {
  await same(`functionToken ${name}`, 341, [name], () => N.functionToken(name));
  await same(`keywordToken ${name}`, 343, [name], () => N.keywordToken(name));
  await same(`operatorToken ${name}`, 345, [name], () => N.operatorToken(name));
  await same(`anyOperatorToken ${name}`, 347, [name], () => N.anyOperatorToken(name));
  await same(`anyFunctionToken ${name}`, 349, [name], () => N.anyFunctionToken(name));
}

// ---- cellText and fromExtended ---------------------------------------------------------------------------------

const cellSeeds = [0, 1, 25, 26, 27, 701, 702, 703, 18277, 0.5, 2.5, 25.999, -1, -0.5, NaN, 1e15];
for (const row of cellSeeds) {
  for (const col of cellSeeds) {
    for (const [ar, ac] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ] as const) {
      await same(`cellText ${row} ${col}`, 351, [row, col, ar, ac], () => cellText(row, col, ar, ac));
    }
  }
}

{
  const rnd = rng(7);
  for (let k = 0; k < 4000; k++) {
    const b = new Uint8Array(10);
    for (let i = 0; i < 10; i++) b[i] = Math.floor(rnd() * 256);
    if (k % 3 === 0) b[9] = (b[9] & 0x80) | (Math.floor(rnd() * 0x40) + 0x3f); // exponents near 1
    if (k % 7 === 0) b.fill(0, 0, 8); // mantissa zero
    await same(`fromExtended ${k}`, 352, [b], () => fromExtended(b));
  }
}

// ---- the sample drawings: every formula and criteria stream ------------------------------------------------------

interface Stream {
  bytes: Uint8Array;
  at: { row: number; col: number };
  ctx: ParseContext;
  ctxArgs: { names: [string, number][]; fields: [string, string, number, number][]; at: [number, number] };
  label: string;
}

const SAMPLES = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");

function sampleFiles(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const name of entries) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sampleFiles(p, out);
    // a file saved before 2013 is one Rodeo refuses: left out
    else if (name.toLowerCase().endsWith(".vwx") && !savedBefore2013(readFileSync(p))) out.push(p);
  }
  return out;
}

function allRecs(recs: readonly Rec[], out: Rec[] = []): Rec[] {
  for (const r of recs) {
    out.push(r);
    allRecs(r.children, out);
  }
  return out;
}

/** The parse context of a drawing: its name table and the record formats' fields, as the corpus check builds them. */
function contextOf(doc: { recs: Rec[]; names: Map<number, string> }): {
  ctx: ParseContext;
  names: [string, number][];
  fields: [string, string, number, number][];
} {
  const byName = new Map<string, number>();
  for (const [i, n] of doc.names) if (!byName.has(n)) byName.set(n, i);
  const formats = new Map<number, FormatDef>();
  for (const r of allRecs(doc.recs)) {
    if (r.type === RECORD_FORMAT && !formats.has(r.nameIndex)) formats.set(r.nameIndex, readFormat(r.data));
  }
  const names = [...byName] as [string, number][];
  const fields: [string, string, number, number][] = [];
  for (const [rec, idx] of byName) {
    const fmt = formats.get(idx);
    if (!fmt) continue;
    const seen = new Set<string>();
    for (const f of fmt.fields) {
      if (seen.has(f.name)) continue;
      seen.add(f.name);
      fields.push([rec, f.name, f.type, f.off]);
    }
  }
  const ctx: ParseContext = {
    nameIndex: (n) => byName.get(n) ?? 0,
    field: (rec, f) => {
      const hit = fields.find((x) => x[0] === rec && x[1] === f);
      return hit ? { type: hit[2], offset: hit[3] } : null;
    },
  };
  return { ctx, names, fields };
}

const streams: Stream[] = [];
for (const path of sampleFiles(SAMPLES)) {
  const buf = readFileSync(path);
  const session = openVwx(new Uint8Array(buf.buffer, buf.byteOffset, buf.length), "formula.vwx") as unknown as {
    doc: { recs: Rec[]; names: Map<number, string> };
  };
  const { ctx, names, fields } = contextOf(session.doc);
  for (const rec of session.doc.recs) {
    if (rec.type !== 18) continue; // WORKSHEET
    const d = rec.data;
    const g = gridAt(d, SHEET_COUNTS, SHEET_TABLE);
    if (!g) continue;
    for (let r = 0; r < g.rows; r++) {
      const head = rowAt(g, r);
      if (head !== null && u16(d, head) === ROW_DATABASE) {
        const clen = u32(d, head + 14);
        if (head + 18 + clen <= d.length) {
          streams.push({ bytes: d.slice(head + 18, head + 18 + clen), at: { row: r, col: 0 }, ctx: { ...ctx, at: { row: r, col: 0 } }, ctxArgs: { names, fields, at: [r, 0] }, label: path });
        }
      }
      for (let c = 0; c < g.cols; c++) {
        const p = cellAt(g, r, c);
        if (p === null || d[p + FORMAT_SIZE] !== KIND_FORMULA) continue;
        const len = u32(d, p + FORMAT_SIZE + 2);
        const start = p + FORMAT_SIZE + 6 + RESULT_SIZE;
        if (start + len > d.length) continue;
        streams.push({ bytes: d.slice(start, start + len), at: { row: r, col: c }, ctx: { ...ctx, at: { row: r, col: c } }, ctxArgs: { names, fields, at: [r, c] }, label: path });
      }
    }
  }
}

let decodedOk = 0;
let exact = 0;
let texts = 0;
let sameTree = 0;
let treeDiffer = 0;
let parseFailed = 0;
const sampleTrees: Node[] = [];
const sampleTexts: { text: string; s: Stream }[] = [];
for (const s of streams) {
  await same("decode sample", 362, [s.bytes], () => decode(s.bytes));
  let tree: Node | undefined;
  try {
    tree = decode(s.bytes);
  } catch {
    continue;
  }
  decodedOk++;
  sampleTrees.push(tree);
  await same("unwritable sample", 364, [tree], () => unwritable(tree as Node));
  let back: Uint8Array | undefined;
  try {
    back = encode(tree);
  } catch {
    back = undefined;
  }
  if (back) {
    if (back.length === s.bytes.length && back.every((b, i) => b === s.bytes[i])) exact++;
    await same("encode sample", 363, [tree], () => encode(tree as Node));
  }
  await same("toText sample", 361, [tree, s.at], () => toText(tree as Node, s.at));
  let text: string | undefined;
  try {
    text = toText(tree, s.at);
  } catch {
    text = undefined;
  }
  if (text !== undefined) {
    texts++;
    try {
      const again = parse(text, s.ctx);
      if (differ(again, tree) === "") sameTree++;
      else treeDiffer++;
    } catch {
      parseFailed++;
    }
    sampleTexts.push({ text, s });
    await same("parse sample", 360, [text, s.ctxArgs], () => parse(text as string, s.ctx));
  }
}
console.log(
  `samples: ${streams.length} streams, ${decodedOk} decoded, ${exact} byte-exact on re-encode, ${texts} printed; ` +
    `TypeScript parse of each print: same tree ${sameTree}, different ${treeDiffer}, failed ${parseFailed}`,
);

// ---- made-up trees -----------------------------------------------------------------------------------------------

const STR_TOKS = [0x065b, 0x0695, 0x0696] as StringToken[];
const OPS = [0x0647, 0x0646, 0x064f, 0x0648, 0x0654, -1, -2, -3, -4, -5, -6, -7, -8, 0x0641, 0x0682, 0x1234, -999];

function genNode(rnd: () => number, depth: number): Node {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const odd = [0, -0, 1.5, 1e300, 5e-324, NaN, Infinity, -Infinity, 0.1, 2 ** 53, 65.7];
  const str = ["", "a'b", "xyz", "Sheet 1", "\ud800", "é", "'", "a\u0000b"];
  const leaf = depth <= 0 || rnd() < 0.35;
  const k = leaf ? pick(["num", "int", "str", "word", "bool", "field", "sheet", "cell", "kw"]) : pick(["call", "neg", "if", "op", "post", "paren", "set", "range", "cell", "kw", "op", "call"]);
  const cell = (): Node & { k: "cell" } => ({
    k: "cell",
    row: rnd() < 0.1 ? -1 : Math.floor(rnd() * 60),
    col: rnd() < 0.1 ? pick(odd) : Math.floor(rnd() * 800),
    absRow: rnd() < 0.5,
    absCol: rnd() < 0.5,
  });
  switch (k) {
    case "num":
      return { k: "num", v: rnd() < 0.5 ? pick(odd) : (rnd() - 0.5) * 10 ** Math.floor(rnd() * 30 - 10) };
    case "int":
      return { k: "int", v: rnd() < 0.8 ? Math.floor(rnd() * 200) - 100 : pick([2 ** 31 - 1, -(2 ** 31), 2 ** 31, 1.5, NaN]) };
    case "str":
      return { k: "str", v: pick(str), ref: Math.floor(rnd() * 4), tok: pick(STR_TOKS) };
    case "word":
      return { k: "word", v: pick(["EF_A", "x*", "abc", "T", "C", "EF_*", "a?"]) };
    case "bool":
      return { k: "bool", v: rnd() < 0.5 };
    case "field":
      return {
        k: "field",
        rec: pick(["Rec", "a b", "it's", ""]),
        recRef: Math.floor(rnd() * 4),
        recQuoted: rnd() < 0.5,
        field: pick(["fld", "Area", "x'y"]),
        type: Math.floor(rnd() * 65536),
        offset: Math.floor(rnd() * 65536),
        fieldQuoted: rnd() < 0.5,
      };
    case "sheet":
      return { k: "sheet", sheet: pick(["S", "Sheet 2", "it's"]), ref: Math.floor(rnd() * 4), dRow: Math.floor(rnd() * 11) - 5, dCol: rnd() < 0.1 ? -0 : Math.floor(rnd() * 11) - 5 };
    case "cell":
      return cell();
    case "range":
      return { k: "range", a: cell(), b: cell() };
    case "kw":
      return rnd() < 0.8 ? { k: "kw", id: pick([...N.KEYWORDS.keys()]), ...(rnd() < 0.3 ? { mark: true } : {}) } : { k: "kw", id: 0x1111 };
    case "call": {
      const fn = rnd() < 0.7 ? pick([...N.FUNCTIONS.keys(), ...N.UNSETTLED_FUNCTIONS.keys()]) : pick([0x0c0c, -777, 0x1, 0x029a]);
      const n = Math.floor(rnd() * 4);
      const args = Array.from({ length: n }, () => genNode(rnd, depth - 1));
      return rnd() < 0.2 ? { k: "call", fn, args, empty: rnd() < 0.7 ? true : false } : { k: "call", fn, args };
    }
    case "neg":
      return { k: "neg", a: genNode(rnd, depth - 1) };
    case "if":
      return { k: "if", test: genNode(rnd, depth - 1), then: genNode(rnd, depth - 1), else: genNode(rnd, depth - 1) };
    case "op":
      return { k: "op", op: pick(OPS), a: genNode(rnd, depth - 1), b: genNode(rnd, depth - 1) };
    case "post":
      return { k: "post", op: 0x00e4, a: genNode(rnd, depth - 1) };
    case "paren":
      return { k: "paren", a: genNode(rnd, depth - 1) };
    case "set": {
      const items = Array.from({ length: Math.floor(rnd() * 4) }, () => genNode(rnd, depth - 1));
      return rnd() < 0.3 ? { k: "set", items, mark: true } : { k: "set", items };
    }
  }
  return { k: "num", v: 0 };
}

{
  const rnd = rng(11);
  for (let i = 0; i < 2500; i++) {
    const tree = genNode(rnd, 1 + (i % 6));
    const at = rnd() < 0.5 ? undefined : { row: Math.floor(rnd() * 20), col: Math.floor(rnd() * 20) };
    await same(`toText tree ${i}`, 361, [tree, at], () => toText(tree, at));
    await same(`unwritable tree ${i}`, 364, [tree], () => unwritable(tree));
    await same(`encode tree ${i}`, 363, [tree], () => encode(tree));
  }
}

// ---- made-up formula texts ---------------------------------------------------------------------------------------

const PIECES = [
  "1", "2.5", "1e3", ".5", "1.", "3E-2", "99999999999", "A1", "$B$2", "AA10", "ZZZZ1", "a1", "K0348", "R", "L", "PON", "NOTINDLVP",
  "'Sheet'", "'it''s'", "'x", "'Rec'", "+", "-", "*", "/", "^", "=", "<>", "<=", ">=", "<", ">", "&", "|", "(", ")", "IF(",
  "SUM(", "COUNT(", "AREA(", "DATABASE(", "LOG10(", "TRUE", "FALSE", "IN", "IN [", "[", "]", "[1, 2]", ",", ";", "EF_*", "x*",
  "T", "C", "ALL", "Rec.fld", "'Rec'.'fld'", "Rec.Nope", "Sheet:B2", "'S':R[1]C[-1]", "'S':R[-0]C[0]", "'S':$C$3", "{00E4}", "{00e4}",
  "{00E", "..", "A1..B3", "A1..", " ", "\t", "x", " ", "ı", "ſ", "\ud800", "%", "@", "\"", "_", "9", "Q9", "Z", "A$1", "$A1",
];
const RAW = "ABCDEFGHKRSTWabcdefkrstw0123456789.+-*/^=<>&|()[]{},;:'\"$ \t_?!#";

function genText(rnd: () => number): string {
  if (rnd() < 0.4) {
    let s = "";
    const n = 1 + Math.floor(rnd() * 14);
    for (let i = 0; i < n; i++) s += rnd() < 0.8 ? PIECES[Math.floor(rnd() * PIECES.length)] : rnd() < 0.5 ? " " : "";
    return rnd() < 0.5 ? "=" + s : s;
  }
  let s = "";
  const n = 1 + Math.floor(rnd() * 24);
  for (let i = 0; i < n; i++) s += RAW[Math.floor(rnd() * RAW.length)];
  return s;
}

const ctxFake: ParseContext = {
  nameIndex: (n) => (n === "Rec" ? 1 : n === "Sheet" ? 2 : n === "S" ? 3 : n === "it's" ? 4 : n === "Sheet 2" ? 5 : 0),
  field: (rec, f) => (rec === "Rec" && f === "fld" ? { type: 5, offset: 8 } : rec === "Rec" && f === "Area" ? { type: 6, offset: 16 } : null),
  at: { row: 3, col: 4 },
};
const ctxFakeArgs = {
  names: [
    ["Rec", 1],
    ["Sheet", 2],
    ["S", 3],
    ["it's", 4],
    ["Sheet 2", 5],
  ] as [string, number][],
  fields: [
    ["Rec", "fld", 5, 8],
    ["Rec", "Area", 6, 16],
  ] as [string, string, number, number][],
  at: [3, 4] as [number, number],
};

{
  const rnd = rng(23);
  for (let i = 0; i < 6000; i++) {
    const text = genText(rnd);
    const ctx = i % 2 === 0 ? ctxFake : (streams[i % Math.max(1, streams.length)]?.ctx ?? ctxFake);
    const args = i % 2 === 0 ? ctxFakeArgs : (streams[i % Math.max(1, streams.length)]?.ctxArgs ?? ctxFakeArgs);
    await same(`parse text ${i}`, 360, [text, args], () => parse(text, ctx));
  }
}

// ---- made-up token streams ----------------------------------------------------------------------------------------

{
  const rnd = rng(31);
  const bases: Uint8Array[] = [];
  for (const s of streams.slice(0, 200)) bases.push(s.bytes);
  for (let i = 0; i < 2000; i++) {
    let b: Uint8Array;
    if (i % 5 === 0) {
      b = new Uint8Array(Math.floor(rnd() * 40));
      for (let k = 0; k < b.length; k++) b[k] = Math.floor(rnd() * 256);
    } else {
      const base = bases.length ? bases[Math.floor(rnd() * bases.length)]! : new Uint8Array(0);
      if (i % 5 === 1) b = base.slice(0, Math.floor(rnd() * (base.length + 1)));
      else if (i % 5 === 2) {
        b = base.slice();
        for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) if (b.length) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
      } else if (i % 5 === 3) {
        b = new Uint8Array(base.length + 2);
        b.set(base);
        b.set([0x90, 0x06], base.length);
      } else {
        b = base.slice(0, Math.max(0, base.length - 2));
        b = new Uint8Array([...b, 0x95, 0x02, 0xff, 0xff, 0xff, 0xff, 0x90, 0x06]);
      }
    }
    await same(`decode stream ${i}`, 362, [b], () => decode(b));
  }
}

// ---- the engine (formula/engine.ts): evaluate and evaluateSheet over made-up trees and tables (ops 365 to 367) ----------

showInput = true;

/** A value of the engine: numbers (odd ones too), text (ASCII, odd, and non-ASCII), truth values, null and errors. */
const EVAL_VALUES: unknown[] = [
  0, -0, 1, -1, 0.5, -2.5, 3, 1e308, 5e-324, NaN, Infinity, -Infinity, 1e21, 123456789.125, 2 ** 53, -(2 ** 31), 7, 10, 9, 100,
  "", " ", "0", "00", "+0", "-0", ".5", "5.", "-.5e3", "1e5", "1e", "1e+", "-", ".", "+", " 12 ", " 12 ", "　",
  "12abc", "abc", "TRUE", " true ", "False", "FALSE", "tRuE", "#VALUE!", "SUM", "a", "B", "b", "A*", "ab", "1,5", "1.0", "1.",
  "ſum",
  true, false, null,
  { error: "#VALUE!" },
  { error: "#DIV 0!" },
  { error: "#NAME?" },
];
const EVAL_WORDS = ["EF_A", "a*", "?", "*", "", "A?C", "*x*", "a.b", "[", "(x)", "$1", "x y", "ſ*", "T", "C", "abc"];
const EVAL_OPS = [0x0647, 0x0646, 0x064f, 0x0648, 0x0654, -1, -2, -3, -4, -5, -6, -7, -8, 0x0641, 0x0682, 0x1234, -999];

/** A tree for the engine: every node kind, mostly the functions it works out, text and numbers as the values above. */
function genEvalNode(rnd: () => number, depth: number): Node {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const leaf = depth <= 0 || rnd() < 0.3;
  const k = leaf
    ? pick(["num", "int", "str", "word", "bool", "field", "sheet", "cell", "cell", "kw"])
    : pick(["call", "call", "call", "neg", "if", "op", "op", "post", "paren", "set", "range"]);
  const cell = (): Node & { k: "cell" } => ({
    k: "cell",
    row: rnd() < 0.1 ? -1 : Math.floor(rnd() * 5),
    col: Math.floor(rnd() * 5),
    absRow: rnd() < 0.5,
    absCol: rnd() < 0.5,
  });
  switch (k) {
    case "num":
      return { k: "num", v: pick(EVAL_VALUES.filter((v): v is number => typeof v === "number")) };
    case "int":
      return { k: "int", v: Math.floor(rnd() * 13) - 6 };
    case "str":
      return { k: "str", v: pick(EVAL_VALUES.filter((v): v is string => typeof v === "string")), ref: 0, tok: 0x065b };
    case "word":
      return { k: "word", v: pick(EVAL_WORDS) };
    case "bool":
      return { k: "bool", v: rnd() < 0.5 };
    case "field":
      return { k: "field", rec: pick(["Rec", "rec", "it's"]), recRef: 1, recQuoted: false, field: pick(["Area", "area", "x"]), type: 0, offset: 0, fieldQuoted: false };
    case "sheet":
      return { k: "sheet", sheet: pick(["S1", "s1", "Sheet 2", ""]), ref: 0, dRow: Math.floor(rnd() * 5) - 2, dCol: Math.floor(rnd() * 5) - 2 };
    case "cell":
      return cell();
    case "range":
      return { k: "range", a: cell(), b: cell() };
    case "kw":
      return { k: "kw", id: pick([...N.KEYWORDS.keys()]) };
    case "call": {
      const fn = rnd() < 0.75 ? pick([...N.UNSETTLED_FUNCTIONS.keys()]) : pick([...N.FUNCTIONS.keys(), 0x00f3, 0x00f3, 0x029a, 0, -999]);
      const n = Math.floor(rnd() * 4);
      return { k: "call", fn, args: Array.from({ length: n }, () => genEvalNode(rnd, depth - 1)) };
    }
    case "neg":
      return { k: "neg", a: genEvalNode(rnd, depth - 1) };
    case "if":
      return { k: "if", test: genEvalNode(rnd, depth - 1), then: genEvalNode(rnd, depth - 1), else: genEvalNode(rnd, depth - 1) };
    case "op":
      return { k: "op", op: pick(EVAL_OPS), a: genEvalNode(rnd, depth - 1), b: genEvalNode(rnd, depth - 1) };
    case "post":
      return { k: "post", op: 0x00e4, a: genEvalNode(rnd, depth - 1) };
    case "paren":
      return { k: "paren", a: genEvalNode(rnd, depth - 1) };
    case "set":
      return { k: "set", items: Array.from({ length: Math.floor(rnd() * 3) }, () => genEvalNode(rnd, depth - 1)) };
  }
  return { k: "num", v: 0 };
}

/** The tables an evaluation reads, as the probe takes them: cells, sheets, the position, and the object. */
interface EvalSpec {
  cells?: [number, number, unknown][];
  sheets?: [string, [number, number, unknown][]][];
  at?: [number, number];
  object?: { fields: [string, string, unknown][]; count: number; calls: [number, unknown[], unknown][] };
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null && "error" in a && "error" in b) {
    return (a as { error: string }).error === (b as { error: string }).error;
  }
  return a === b;
}

/** The engine's callbacks over the spec's tables (the same tables the probe takes). */
function envOf(spec: EvalSpec): Env {
  const env: Env = {};
  if (spec.cells) {
    const m = new Map(spec.cells.map(([r, c, v]) => [`${r},${c}`, v] as const));
    env.cell = (r, c) => (m.get(`${r},${c}`) ?? null) as never;
    // the table's cells in row-major order: a range reads only these (the others are empty)
    const at = spec.cells.map(([r, c]) => [r, c] as const).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    env.cellsIn = (r0, c0, r1, c1) => at.filter(([r, c]) => r >= r0 && r <= r1 && c >= c0 && c <= c1);
  }
  if (spec.sheets) {
    const sm = new Map(spec.sheets.map(([name, cells]) => [name, new Map(cells.map(([r, c, v]) => [`${r},${c}`, v] as const))] as const));
    env.sheetCell = (sheet, r, c) => (sm.get(sheet)?.get(`${r},${c}`) ?? null) as never;
  }
  if (spec.at) env.at = { row: spec.at[0], col: spec.at[1] };
  if (spec.object) {
    const o = spec.object;
    env.object = {
      field: (rec, field) => {
        const f = o.fields.find(([r, n]) => r === rec && n === field);
        return f ? (f[2] as never) : undefined;
      },
      count: o.count,
      call: (fn, args) => {
        const c = o.calls.find(([f, a]) => f === fn && a.length === args.length && a.every((x, i) => sameValue(x, args[i])));
        return c ? (c[2] as never) : undefined;
      },
    };
  }
  return env;
}

/** A made-up spec: cells, sheets, a position and an object, each present or not. */
function genSpec(rnd: () => number): EvalSpec {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const cellList = (n: number): [number, number, unknown][] => {
    const seen = new Set<string>();
    const out: [number, number, unknown][] = [];
    for (let i = 0; i < n; i++) {
      const r = rnd() < 0.05 ? pick([-1, 1e9, 0.5]) : Math.floor(rnd() * 5);
      const c = Math.floor(rnd() * 5);
      if (seen.has(`${r},${c}`)) continue;
      seen.add(`${r},${c}`);
      out.push([r, c, pick(EVAL_VALUES)]);
    }
    return out;
  };
  const spec: EvalSpec = {};
  if (rnd() < 0.7) spec.cells = cellList(Math.floor(rnd() * 25));
  if (rnd() < 0.4) spec.sheets = [["S1", cellList(Math.floor(rnd() * 12))], ["Sheet 2", cellList(Math.floor(rnd() * 12))]];
  if (rnd() < 0.8) spec.at = [Math.floor(rnd() * 4), Math.floor(rnd() * 4)];
  if (rnd() < 0.5) {
    spec.object = {
      fields: [
        ["Rec", "Area", pick(EVAL_VALUES)],
        ["rec", "area", pick(EVAL_VALUES)],
        ["Rec", "x", pick(EVAL_VALUES)],
        ["it's", "x", pick(EVAL_VALUES)],
      ].filter(() => rnd() < 0.7) as [string, string, unknown][],
      count: Math.floor(rnd() * 5),
      calls: [[-109, [1, 2], pick(EVAL_VALUES)], [0x02e8, [], pick(EVAL_VALUES)]].filter(() => rnd() < 0.5) as [number, unknown[], unknown][],
    };
  }
  return spec;
}

{
  const rnd = rng(365);
  for (let i = 0; i < 3000; i++) {
    const node = genEvalNode(rnd, 1 + (i % 5));
    const spec = genSpec(rnd);
    await same(`evaluate ${i}`, 365, [node, spec], () => evaluate(node, envOf(spec)));
  }
}

{
  // evaluateSheet: a worksheet's formula cells over its other cells; the Map's order is the probe's
  const rnd = rng(366);
  const pick2 = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  for (let i = 0; i < 600; i++) {
    const positions: [number, number][] = [];
    const seen = new Set<string>();
    const n = 1 + Math.floor(rnd() * 10);
    for (let j = 0; j < n; j++) {
      const p: [number, number] = [Math.floor(rnd() * 4), Math.floor(rnd() * 4)];
      if (!seen.has(`${p}`)) {
        seen.add(`${p}`);
        positions.push(p);
      }
    }
    const formulas = positions.filter(() => rnd() < 0.6).map((p) => [p[0], p[1], genEvalNode(rnd, 1 + (i % 4))] as [number, number, Node]);
    const base: [number, number, unknown][] = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (!seen.has(`${[r, c]}`) && rnd() < 0.5) base.push([r, c, pick2(EVAL_VALUES)]);
    const extra = genSpec(rnd);
    const envSpec: EvalSpec = { sheets: extra.sheets, object: rnd() < 0.3 ? extra.object : undefined };
    await same(`evaluateSheet ${i}`, 366, [formulas, base, envSpec], () => {
      const cells = new Map(formulas.map(([r, c, node]) => [`${r},${c}`, node] as const));
      const bm = new Map(base.map(([r, c, v]) => [`${r},${c}`, v] as const));
      const res = evaluateSheet(cells, (r, c) => (bm.get(`${r},${c}`) ?? null) as never, () => envOf(envSpec), base.map(([r, c]) => [r, c] as const));
      return [...res].map(([k, v]) => {
        const [r, c] = k.split(",").map(Number) as [number, number];
        return [r, c, v];
      });
    });
  }
}

{
  // unsupported: the claim on a tree, as a cell and as a column, with some functions provided
  const rnd = rng(367);
  const providesAll = [...N.FUNCTIONS.keys(), ...N.UNSETTLED_FUNCTIONS.keys(), 0xe4];
  for (let i = 0; i < 1500; i++) {
    const node = genEvalNode(rnd, 1 + (i % 5));
    const column = rnd() < 0.5;
    const list: [number, "cell" | "column"][] = [];
    for (const f of providesAll) if (rnd() < 0.4) list.push([f, rnd() < 0.5 ? "cell" : "column"]);
    await same(`unsupported ${i}`, 367, [node, column, list], () => {
      const where = column ? "column" : "cell";
      return engineUnsupported(node, where, (fn, w) => list.some(([f, x]) => f === fn && x === w));
    });
  }
}

{
  // a chain of unary minus: 300 levels worked out by the module, 900 and 1500 handed to the TypeScript (past MAX_DEPTH)
  for (const depth of [300, 900, 1500]) {
    let node: Node = { k: "num", v: 1 };
    for (let i = 0; i < depth; i++) node = { k: "neg", a: node };
    await same(`evaluate depth ${depth}`, 365, [node, {}], () => evaluate(node, {}));
  }
}

// ---- the database (formula/database.ts): criteria, rows, the natural order and field values (ops 368 to 371) -----------

/** One object's data as the probe takes it, and as the TypeScript's object reads it. */
interface MockField {
  name: string;
  kind: string | null;
  value: unknown;
  code: number;
}
interface MockRecord {
  format: number;
  name: string;
  parametric: boolean;
  fields: MockField[];
}
interface MockData {
  layerName: string;
  records: MockRecord[];
}

/** An IndexedObject over plain data: the same lookups as database.ts's Indexed (names compared ignoring case). */
class MockObject implements IndexedObject {
  readonly info = {} as never;
  readonly id: string;
  readonly nameIndex = 0;
  constructor(
    readonly ord: number,
    private readonly data: MockData,
  ) {
    this.id = `o${ord}`;
  }
  get layerName(): string {
    return this.data.layerName;
  }
  records(): never[] {
    return this.data.records as never[];
  }
  plugin(): string | null {
    return this.data.records.find((r) => r.parametric)?.name ?? null;
  }
  field(rec: string, field: string): FieldRead | undefined {
    const r = this.data.records.find((x) => x.name.toLowerCase() === rec.toLowerCase());
    const f = r?.fields.find((x) => x.name.toLowerCase() === field.toLowerCase());
    if (!f) return undefined;
    return { ...f } as unknown as FieldRead;
  }
}

interface IndexData {
  objects: MockData[];
  units: string;
  names: [number, string][];
}

function indexOf(data: IndexData): ObjectIndex {
  return {
    objects: data.objects.map((o, i) => new MockObject(i, o)),
    units: data.units,
    names: new Map(data.names),
  } as unknown as ObjectIndex;
}

/** The index as the probe takes it (database.ts's ObjectIndex, read from the drawing). */
function indexInput(data: IndexData): unknown {
  return {
    objects: data.objects.map((o) => ({
      layerName: o.layerName,
      records: o.records.map((r) => ({
        name: r.name,
        parametric: r.parametric,
        fields: r.fields.map((f) => ({ name: f.name, kind: f.kind, value: f.value, code: f.code })),
      })),
    })),
    units: data.units,
    names: data.names,
  };
}

const DB_VALUES: unknown[] = [0, -0, 1, 2.5, -3, 1e9, 9, 3, 1000, NaN, "", "Brick", "brick", "3", "12", "0", "wood", "1,5", "x", "B", "b", "", true, false, null, "TRUE", { error: "#VALUE!" }];
const DB_NAMES = ["Area", "area", "Width", "Name", "Count", "x", "it's"];
const DB_REC_NAMES = ["Rec", "rec", "Door", "Room", "it's"];
const DB_KINDS: (string | null)[] = ["dimension", "area", "volume", "boolean", "integer", "number", "text", "choice", "class", "layer", "angle", "color", null, "unknown"];
const DB_UNITS = ["", "millimeters", "Millimetres", "feet", "Inches", "meters", "feet and inches", "yards", "miles", "unknown", "constructor", "Feet & Inches"];
const DB_LAYERS = ["walls", "Walls", "Layer 1", "ceiling", "x", "Layer 1"];
const DB_CODES = [0, 0, 8, 9, 24, 1, 2];

function genIndex(rnd: () => number): IndexData {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const objects: MockData[] = [];
  const n = Math.floor(rnd() * 9);
  for (let i = 0; i < n; i++) {
    const records: MockRecord[] = [];
    for (let r = 0; r < Math.floor(rnd() * 4); r++) {
      const fields: MockField[] = [];
      for (let f = 0; f < Math.floor(rnd() * 5); f++) {
        fields.push({ name: pick(DB_NAMES), kind: pick(DB_KINDS), value: pick(DB_VALUES), code: pick(DB_CODES) });
      }
      records.push({ format: r, name: pick(DB_REC_NAMES), parametric: rnd() < 0.25, fields });
    }
    objects.push({ layerName: pick(DB_LAYERS), records });
  }
  const names: [number, string][] = [];
  for (const k of [1, 2, 3]) if (rnd() < 0.7) names.push([k, pick(["Brick", "Wood", "Steel"])]);
  return { objects, units: pick(DB_UNITS), names };
}

/** A criteria tree: comparisons of fields, keywords and literals, IN, AND, OR, bare keywords and garbage. */
function genCriteria(rnd: () => number, depth: number): Node {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const fieldNode = (): Node => ({ k: "field", rec: pick(DB_REC_NAMES), recRef: 1, recQuoted: false, field: pick(DB_NAMES), type: 0, offset: 0, fieldQuoted: false }) as Node;
  const literalNode = (): Node =>
    pick<() => Node>([
      () => ({ k: "str", v: pick(["Brick", "brick", "3", "", "wood*", "w?d", "*", "1,5", "x"]), ref: 0, tok: 0x065b }) as Node,
      () => ({ k: "word", v: pick(["Brick", "B*", "?rick", "*", "", "B?ICK", "*k", "1?"]) }) as Node,
      () => ({ k: "int", v: pick([0, 3, 9, -1]) }) as Node,
      () => ({ k: "num", v: pick([1.5, 3, 1e9, 0.1 + 0.2]) }) as Node,
      () => ({ k: "bool", v: rnd() < 0.5 }) as Node,
    ])();
  const kwNode = (): Node => ({ k: "kw", id: pick([0x0328, 0x0305, 0x0308, 0x0345, 0x031d, 0x031e, 0x0319, 0x0346, 0x0348, 0x034d, 0x0350]) }) as Node;
  if (depth <= 0 || rnd() < 0.3) {
    const k = pick(["cmp", "cmp", "cmp", "kw", "bool", "garbage"]);
    if (k === "cmp") {
      const side = rnd() < 0.8 ? (rnd() < 0.5 ? fieldNode() : kwNode()) : fieldNode();
      const other = rnd() < 0.85 ? literalNode() : fieldNode();
      return { k: "op", op: rnd() < 0.5 ? 0x0647 : 0x0646, a: rnd() < 0.5 ? side : other, b: rnd() < 0.5 ? other : side } as Node;
    }
    if (k === "kw") return kwNode();
    if (k === "bool") return { k: "bool", v: rnd() < 0.5 } as Node;
    return pick<() => Node>([() => ({ k: "num", v: 1 }) as Node, () => ({ k: "str", v: "x", ref: 0, tok: 0x065b }) as Node, () => ({ k: "call", fn: 0x02c7, args: [] }) as Node])();
  }
  const k = pick(["and", "or", "in", "paren", "db"]);
  if (k === "and") return { k: "op", op: 0x064f, a: genCriteria(rnd, depth - 1), b: genCriteria(rnd, depth - 1) } as Node;
  if (k === "or") return { k: "op", op: 0x0648, a: genCriteria(rnd, depth - 1), b: genCriteria(rnd, depth - 1) } as Node;
  if (k === "in") {
    const items: Node[] = [];
    for (let i = 0; i < 1 + Math.floor(rnd() * 3); i++) items.push({ k: "str", v: pick(["Door", "Window", "rec", "it's", "room"]), ref: 0, tok: 0x065b } as Node);
    const set = rnd() < 0.85 ? { k: "set", items } : { k: "set", items: [{ k: "int", v: 1 }] };
    return { k: "op", op: 0x0641, a: set as Node, b: { k: "kw", id: rnd() < 0.85 ? 0x0308 : 0x0305 } as Node } as Node;
  }
  if (k === "paren") return { k: "paren", a: genCriteria(rnd, depth - 1) } as Node;
  return { k: "call", fn: 0x029a, args: [genCriteria(rnd, depth - 1)] } as Node;
}

/** A column formula: fields, literals, IF, the post token, products, equality, COUNT, CONCAT, and the engine's own functions. */
function genColumn(rnd: () => number, depth: number): Node {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const leaf = depth <= 0 || rnd() < 0.35;
  const fieldNode = (): Node => ({ k: "field", rec: pick(DB_REC_NAMES), recRef: 1, recQuoted: false, field: pick(DB_NAMES), type: 0, offset: 0, fieldQuoted: false }) as Node;
  if (leaf) {
    return pick<() => Node>([
      fieldNode,
      fieldNode,
      () => ({ k: "int", v: pick([0, 1, 5, -2]) }) as Node,
      () => ({ k: "num", v: pick([2.5, -0.5, 1e9]) }) as Node,
      () => ({ k: "str", v: pick(["a", "", "Brick", "x y"]), ref: 0, tok: 0x065b }) as Node,
      () => ({ k: "bool", v: rnd() < 0.5 }) as Node,
      () => ({ k: "call", fn: 0x02c7, args: [] }) as Node,
    ])();
  }
  const k = pick(["if", "post", "eq", "mul", "concat", "paren", "engine", "engine"]);
  const sub = (): Node => genColumn(rnd, depth - 1);
  if (k === "if") return { k: "if", test: sub(), then: sub(), else: sub() } as Node;
  if (k === "post") return { k: "post", op: 0x00e4, a: sub() } as Node;
  if (k === "eq") return { k: "op", op: rnd() < 0.5 ? 0x0647 : 0x0646, a: sub(), b: sub() } as Node;
  if (k === "mul") return { k: "op", op: 0x0654, a: sub(), b: sub() } as Node;
  if (k === "concat") return { k: "call", fn: 0x00f3, args: [sub(), sub()] } as Node;
  if (k === "paren") return { k: "paren", a: sub() } as Node;
  return pick<() => Node>([
    () => ({ k: "call", fn: pick([-101, -102, -103, -104, -105, -106, -107, -120, -121]), args: [sub()] }) as Node,
    () => ({ k: "call", fn: -101, args: [fieldNode(), fieldNode()] }) as Node,
    () => ({ k: "neg", a: sub() }) as Node,
    () => ({ k: "word", v: "x" }) as Node,
  ])();
}

function genColumns(rnd: () => number): (ColumnDef | null)[] {
  const out: (ColumnDef | null)[] = [];
  for (let i = 0; i < Math.floor(rnd() * 5); i++) {
    if (rnd() < 0.1) {
      out.push(null);
      continue;
    }
    out.push({
      formula: genColumn(rnd, 1 + Math.floor(rnd() * 3)),
      summarize: rnd() < 0.25,
      sort: (["none", "none", "ascending", "descending"] as const)[Math.floor(rnd() * 4)]!,
      precedence: Math.floor(rnd() * 4) - 1,
      sum: rnd() < 0.3,
    });
  }
  return out;
}

/** The result as the probe returns it: the objects by their ords. */
function rowOut(r: ReturnType<typeof databaseRow>): unknown {
  return {
    subrows: r.subrows.map((s) => ({ values: s.values, objects: s.objects.map((o) => o.ord) })),
    order: r.order,
    orderKnown: r.orderKnown,
    header: r.header,
    unsupported: r.unsupported,
  };
}

{
  // matchCriteria: made-up criteria over made-up objects, with and without an unnamed keyword's value
  const rnd = rng(368);
  for (let i = 0; i < 1500; i++) {
    const data = genIndex(rnd);
    const criteria = genCriteria(rnd, 1 + (i % 4));
    const table: [number, boolean][] | undefined = rnd() < 0.3 ? [[0x031d, rnd() < 0.5], [0x0346, true]] : undefined;
    // database.ts reads `opt.unnamedKeyword?.(id) ?? default`, so a token not in the table gives undefined here; the
    // declared type says boolean, so the cast says what the mock does.
    const opt: CriteriaOptions = table ? { unnamedKeyword: (t: number) => table.find(([k]) => k === t)?.[1] as boolean } : {};
    await same(`matchCriteria ${i}`, 368, [indexInput(data), criteria, table ? { unnamed: table } : {}], () => {
      const m = matchCriteria(indexOf(data), criteria, opt);
      return { objects: m.objects.map((o) => o.ord), unsupported: m.unsupported };
    });
  }
}

{
  // databaseRow: criteria, columns (formulas, Summarize, sort, precedence, Sum), the units, and the file's rank
  const rnd = rng(369);
  for (let i = 0; i < 1200; i++) {
    const data = genIndex(rnd);
    const criteria = genCriteria(rnd, 1 + (i % 3));
    const columns = genColumns(rnd);
    const units = data.units;
    const rankTable: [number[], number][] | undefined = rnd() < 0.3 ? data.objects.map((_, o) => [[o], Math.floor(rnd() * 3)] as [number[], number]) : undefined;
    const opt: DatabaseOptions = rankTable ? { rank: (objs: readonly IndexedObject[]) => rankTable.find(([k]) => k.length === objs.length && k.every((x, j) => x === objs[j]!.ord))?.[1] } : {};
    await same(`databaseRow ${i}`, 369, [indexInput(data), criteria, columns, units, rankTable ? { rank: rankTable } : {}], () =>
      rowOut(databaseRow(indexOf(data), criteria, columns, units, opt)),
    );
  }
}

{
  // compareValues: the natural order of sort keys, text as localeCompare with numeric and base sensitivity
  const rnd = rng(370);
  const alphabet = "aAbBzZ09 ";
  const word = (): string => Array.from({ length: Math.floor(rnd() * 6) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join("");
  const pickValue = (): unknown => (rnd() < 0.75 ? word() : pick3(rnd, [0, -0, 1, 2.5, -3, 10, 9, NaN, true, false, null, "", "Brick", "b10", "B9", "a-b", "é"]));
  for (let i = 0; i < 4000; i++) {
    const a = pickValue();
    const b = pickValue();
    await same(`compareValues ${i}`, 370, [a, b], () => compareValues(a as never, b as never));
  }
}

{
  // fieldValue: a record field's value in the drawing's units, with its kind, its code and the name table
  const rnd = rng(371);
  for (let i = 0; i < 1500; i++) {
    const data = genIndex(rnd);
    const field: MockField = { name: pick3(rnd, DB_NAMES), kind: pick3(rnd, DB_KINDS), value: pick3(rnd, DB_VALUES), code: pick3(rnd, DB_CODES) };
    const units = pick3(rnd, DB_UNITS);
    const names = data.names;
    await same(`fieldValue ${i}`, 371, [{ name: field.name, kind: field.kind, value: field.value, code: field.code }, units, names], () =>
      fieldValue({ ...field } as unknown as FieldRead, units, new Map(names)),
    );
  }
}

function pick3<T>(rnd: () => number, xs: readonly T[]): T {
  return xs[Math.floor(rnd() * xs.length)] as T;
}

// ---- timings ----------------------------------------------------------------------------------------------------

function time(label: string, reps: number, f: () => void): number {
  f();
  const t = performance.now();
  for (let r = 0; r < reps; r++) f();
  const ms = (performance.now() - t) / reps;
  console.log(`  ${label}: ${ms.toFixed(1)} ms`);
  return ms;
}

const timed = streams;
const decodeTs = (): void => {
  for (const s of timed) {
    try {
      decode(s.bytes);
    } catch {
      /* the stream's own error */
    }
  }
};
const decodeWasm = (): void => {
  for (const s of timed) {
    try {
      wasm.strict(362, [s.bytes]);
    } catch {
      /* counted by same */
    }
  }
};
console.log(`timings over ${timed.length} sample formula streams (warm, copy in and out included):`);
if (timed.length) {
  const a = time("decode, TypeScript", 3, decodeTs);
  const b = time("decode, module", 3, decodeWasm);
  console.log(`  decode: module is ${(a / b).toFixed(2)} times the TypeScript's speed`);
}
const printable = sampleTrees.slice(0, 600);
const printTs = (): void => {
  for (const t of printable) {
    try {
      toText(t, { row: 1, col: 1 });
    } catch {
      /* the tree's own error */
    }
  }
};
const printWasm = (): void => {
  for (const t of printable) {
    try {
      wasm.strict(361, [t, { row: 1, col: 1 }]);
    } catch {
      /* counted by same */
    }
  }
};
if (printable.length) {
  const a = time("toText, TypeScript", 3, printTs);
  const b = time("toText, module", 3, printWasm);
  console.log(`  toText: module is ${(a / b).toFixed(2)} times the TypeScript's speed`);
}
const parseTimed = sampleTexts;
const parseTs = (): void => {
  for (const { text, s } of parseTimed) {
    try {
      parse(text, s.ctx);
    } catch {
      /* the text's own error */
    }
  }
};
const parseWasm = (): void => {
  for (const { text, s } of parseTimed) {
    try {
      wasm.strict(360, [text, s.ctxArgs]);
    } catch {
      /* counted by same */
    }
  }
};
if (parseTimed.length) {
  const a = time("parse, TypeScript", 3, parseTs);
  const b = time("parse, module", 3, parseWasm);
  console.log(`  parse: module is ${(a / b).toFixed(2)} times the TypeScript's speed`);
}

// ---- huge ranges: the aggregates read the cells that exist, so a range of 4 billion cells finishes both ways ----

{
  const cellAt = (row: number, col: number): Node => ({ k: "cell", row, col, absRow: false, absCol: false });
  const rangeCall = (fn: number, col: number, lastRow: number): Node => ({ k: "call", fn, args: [{ k: "range", a: cellAt(0, col), b: cellAt(lastRow, col) }] } as Node);
  const spec: EvalSpec = {
    cells: [
      [5, 3, 7],
      [9, 3, "x"],
      [11, 3, 2.5],
      [4294967294, 3, 0.5],
    ],
  };
  const last = 4294967294; // A4294967295
  for (const [fn, want] of [
    [N.FN.SUM, 10],
    [N.FN.MAX, 7],
    [N.FN.MIN, 0.5],
    [N.FN.AVERAGE, 10 / 3],
  ] as const) {
    const node = rangeCall(fn, 3, last);
    const t = performance.now();
    // strict: a hand-off or a trap fails here (it would count as handed over in same)
    const mod = wasm.strict(365, [node, spec] as never);
    compared++;
    const ts = evaluate(node, envOf(spec));
    if (differ(mod, ts) !== "") fail(`huge aggregate ${fn.toString(16)}: module ${JSON.stringify(mod)}, TypeScript ${JSON.stringify(ts)}`);
    const ms = performance.now() - t;
    if (ms > 5000) fail(`huge aggregate ${fn.toString(16)} took ${ms.toFixed(0)} ms`);
    const got = evaluate(node, envOf(spec));
    if (!(typeof got === "number" && Math.abs(got - want) < 1e-12)) fail(`huge aggregate ${fn.toString(16)} gives ${JSON.stringify(got)}, not ${want}`);
  }
  // evaluateSheet: a formula over the same huge range, and one that reads a formula cell inside it
  const cells = new Map<string, Node>([
    ["0,0", rangeCall(N.FN.SUM, 3, last)],
    ["1,0", rangeCall(N.FN.AVERAGE, 4, last)],
    ["12,3", { k: "op", op: 0x0647, a: { k: "num", v: 2 }, b: { k: "num", v: 3 } } as Node],
    ["13,0", rangeCall(N.FN.MAX, 3, last)],
  ]);
  const base: [number, number, unknown][] = [
    [5, 3, 7],
    [9, 3, "x"],
    [11, 3, 2.5],
  ];
  const held = [[5, 3], [11, 3], [4294967294, 3]] as const;
  const sheetArgs = [[...cells].map(([k, n]) => [...k.split(",").map(Number), n]), base, {}];
  const modSheet = wasm.strict(366, sheetArgs as never);
  compared++;
  const bm = new Map(base.map(([r, c, v]) => [`${r},${c}`, v] as const));
  const tsSheet = [
    ...evaluateSheet(cells, (r, c) => (bm.get(`${r},${c}`) ?? null) as never, () => ({}), held.map((p) => [p[0], p[1]] as const)),
  ].map(([k, v]) => {
    const [r, c] = k.split(",").map(Number) as [number, number];
    return [r, c, v];
  });
  if (differ(modSheet, tsSheet) !== "") fail(`huge evaluateSheet: module ${JSON.stringify(modSheet)}, TypeScript ${JSON.stringify(tsSheet)}`);
  const sumOf = tsSheet.find(([r, c]) => r === 0 && c === 0);
  if (!sumOf || sumOf[2] !== 9.5) fail(`huge evaluateSheet: A1 is ${JSON.stringify(sumOf)}, not 9.5`);
}

// ---- the sample worksheets: every formula cell (372), every database row (373), every formula's text (374) ----

type Index = ObjectIndex;

interface BookSheet {
  name: string;
  rec: Rec;
  s: SheetItems;
  formulas: [number, number, Uint8Array][];
  base: [number, number, Value][];
}

interface Book {
  index: Index;
  units: string;
  sheets: BookSheet[];
  sheetMaps: Map<string, Map<string, Value>>;
  indexVal: unknown;
  sheetsVal: [string, [number, number, Value][]][];
  ctx: ParseContext;
  ctxArgs: { names: [string, number][]; fields: [string, string, number, number][] };
  texts: [string, [number, number]][];
}

/** An object index as the module takes it (ops 368 to 373): each object's records and fields, a field's type code with it. */
function indexValue(index: Index): unknown {
  return {
    units: index.units,
    names: [...index.names],
    objects: index.objects.map((o) => ({
      layerName: o.layerName,
      records: o.records().map((r) => ({
        name: r.name,
        parametric: r.parametric,
        fields: r.fields.map((f) => ({ name: f.name, kind: f.kind, value: f.value, code: o.field(r.name, f.name)?.code ?? 0 })),
      })),
    })),
  };
}

/** A drawing's worksheets, their formula cells and stored values, its objects and its parse context. */
function bookOf(path: string): Book {
  const buf = readFileSync(path);
  const session = openVwx(new Uint8Array(buf.buffer, buf.byteOffset, buf.length), "formula.vwx") as unknown as {
    doc: { recs: Rec[]; names: Map<number, string>; worksheets: Map<number, Rec>; databaseIndex(): Index; info: { units?: string } };
  };
  const doc = session.doc;
  const index = doc.databaseIndex();
  const sheets: BookSheet[] = [];
  for (const rec of doc.worksheets.values()) {
    const s = readSheet(rec.data);
    if (!s) continue;
    const formulas: [number, number, Uint8Array][] = [];
    const base: [number, number, Value][] = [];
    for (let r = 0; r < s.rows; r++) {
      const head = s.rowHeads[r]?.item;
      const isDb = !!head && u16(head, 0) === ROW_DATABASE;
      for (let c = 0; c < s.cols; c++) {
        const item = s.cells[r]?.[c]?.item ?? null;
        const v = storedValue(item);
        if (v !== null) base.push([r, c, v]);
        if (isDb) continue;
        const tokens = tokensOf(item);
        if (tokens) formulas.push([r, c, tokens]);
      }
    }
    sheets.push({ name: doc.names.get(rec.nameIndex) ?? "", rec, s, formulas, base });
  }
  const sheetMaps = new Map<string, Map<string, Value>>();
  for (const sh of sheets) sheetMaps.set(sh.name, new Map(sh.base.map(([r, c, v]) => [`${r},${c}`, v] as const)));
  const { ctx, names, fields } = contextOf(doc);
  const texts: [string, [number, number]][] = [];
  for (const sh of sheets) {
    for (const [r, c, tokens] of sh.formulas) {
      try {
        texts.push([toText(decode(tokens), { row: r, col: c }), [r, c]]);
      } catch {
        /* a formula that doesn't print is not parsed back */
      }
    }
  }
  return {
    index,
    units: index.units,
    sheets,
    sheetMaps,
    indexVal: indexValue(index),
    sheetsVal: sheets.map((sh) => [sh.name, sh.base] as [string, [number, number, Value][]]),
    ctx,
    ctxArgs: { names, fields },
    texts,
  };
}

/** A worksheet's plain formula cells worked out as recalcSheet's plain path does (worksheetLive.ts's plainEnv and evaluateSheet). */
function sheetValuesTs(book: Book, sh: BookSheet): [number, number, unknown][] {
  const nodes = new Map<string, Node>();
  for (const [r, c, tokens] of sh.formulas) {
    try {
      nodes.set(`${r},${c}`, decode(tokens));
    } catch {
      /* not decoded: the cell keeps its value, as recalcSheet leaves it */
    }
  }
  const bm = new Map(sh.base.map(([r, c, v]) => [`${r},${c}`, v] as const));
  const env: Omit<Env, "cell" | "cellsIn" | "at"> = {
    sheetCell: (sheet, r, c) => {
      const m = book.sheetMaps.get(sheet);
      return m ? ((m.get(`${r},${c}`) ?? null) as never) : ({ error: "#OBJ!" } as never);
    },
    criteriaCall: (fn, args) => {
      if (fn !== 0x02c7 || args.length !== 1) return undefined;
      const m = matchCriteria(book.index, { k: "call", fn: 0x029a as never, args: [args[0]!] });
      return m.unsupported ? undefined : m.objects.length;
    },
  };
  const held = sh.base.map(([r, c]) => [r, c] as const);
  const res = evaluateSheet(nodes, (r, c) => (bm.get(`${r},${c}`) ?? null) as never, () => env, held);
  return [...res].map(([k, v]) => {
    const [r, c] = k.split(",").map(Number) as [number, number];
    return [r, c, v];
  });
}

/** Every database row of a worksheet: criteria decoded and matched, and (when matched) its columns worked out (ops 369, 373). */
function rowsOf(sh: BookSheet): { criteria: Uint8Array | null; defs: (ColumnDef | null)[]; columns: unknown[] }[] {
  return readDatabaseRows(sh.rec.data, sheetBlocks(sh.rec)).map((row) => {
    const { defs, constant } = engineColumns(sh.s, row);
    const columns = defs.map((d, c) => {
      if (!d) return null;
      const formula = constant[c] ? d.formula : tokensOf(sh.s.cells[row.row]![c]!.item);
      return { formula, summarize: d.summarize, sort: d.sort, precedence: d.precedence, sum: d.sum };
    });
    return { criteria: row.criteria, defs, columns };
  });
}

function databaseRowsTs(book: Book, rows: ReturnType<typeof rowsOf>): unknown[] {
  return rows.map((row) => {
    let criteria: Node;
    try {
      criteria = decode(row.criteria as Uint8Array);
    } catch {
      return null;
    }
    const match = matchCriteria(book.index, criteria);
    const result = match.unsupported ? null : databaseRow(book.index, criteria, row.defs, book.units);
    return {
      unsupported: match.unsupported ?? null,
      result: result
        ? {
            subrows: result.subrows.map((x) => ({ values: x.values, objects: x.objects })),
            order: result.order,
            orderKnown: result.orderKnown,
            header: result.header,
            unsupported: result.unsupported,
          }
        : null,
    };
  });
}

{
  const books: { path: string; book: Book }[] = [];
  for (const path of sampleFiles(SAMPLES)) books.push({ path, book: bookOf(path) });
  let sheetCount = 0;
  let formulaCount = 0;
  let rowCount = 0;
  let textCount = 0;
  const sheetInputs: { label: string; input: unknown[]; ts: () => unknown; book: Book; sh: BookSheet }[] = [];
  const rowInputs: { label: string; input: unknown[]; ts: () => unknown }[] = [];
  const parseInputs: { label: string; input: unknown[]; ts: () => unknown }[] = [];
  for (const { path, book } of books) {
    for (const sh of book.sheets) {
      sheetCount++;
      formulaCount += sh.formulas.length;
      const label = `${path.slice(SAMPLES.length + 1)} / ${sh.name}`;
      const input = { cells: sh.formulas, base: sh.base, sheets: book.sheetsVal, index: book.indexVal };
      sheetInputs.push({ label, input: [input], ts: () => sheetValuesTs(book, sh), book, sh });
      const rows = rowsOf(sh);
      rowCount += rows.length;
      const rowInput = { index: book.indexVal, rows: rows.map((r) => ({ criteria: r.criteria, columns: r.columns })) };
      rowInputs.push({ label: `${label} rows`, input: [rowInput], ts: () => databaseRowsTs(book, rows) });
    }
    textCount += book.texts.length;
    const parseInput = { ctx: book.ctxArgs, items: book.texts.map(([t, at]) => [t, at]) };
    parseInputs.push({
      label: `${path.slice(SAMPLES.length + 1)} parse`,
      input: [parseInput],
      ts: () =>
        book.texts.map(([text, at]) => {
          try {
            return parse(text, { ...book.ctx, at: { row: at[0], col: at[1] } });
          } catch (e) {
            return { error: (e as Error).message };
          }
        }),
    });
  }
  console.log(`worksheets: ${sheetCount} in ${books.length} drawings, ${formulaCount} formula cells, ${rowCount} database rows, ${textCount} printed formulas`);
  for (const x of sheetInputs) await same(`formulas ${x.label}`, 372, x.input, x.ts);
  for (const x of rowInputs) await same(`database rows ${x.label}`, 373, x.input, x.ts);
  for (const x of parseInputs) await same(`parse batch ${x.label}`, 374, x.input, x.ts);

  // timings, warm, copy in and out included: one call per worksheet (the module) against the same work in the TypeScript
  const runWasm = (op: number, inputs: { input: unknown[] }[]): (() => void) => {
    return () => {
      for (const x of inputs) {
        try {
          wasm.strict(op, x.input as never);
        } catch (e) {
          if (!(e instanceof HandedToTypeScript)) throw e; // a drawing with names outside ASCII: compared above, timed up to its handover
        }
      }
    };
  };
  const tsFormulas = (): void => {
    for (const x of sheetInputs) x.ts();
  };
  const tsRows = (): void => {
    for (const x of rowInputs) x.ts();
  };
  const tsParse = (): void => {
    for (const x of parseInputs) x.ts();
  };
  const sheetRuns = time("formulas (decode and evaluate), TypeScript", 3, tsFormulas);
  const sheetWasm = time("formulas (decode and evaluate), module", 3, runWasm(372, sheetInputs));
  console.log(`  formulas: module is ${(sheetRuns / sheetWasm).toFixed(2)} times the TypeScript's speed`);
  const rowRuns = time("database rows (match and fill), TypeScript", 3, tsRows);
  const rowWasm = time("database rows (match and fill), module", 3, runWasm(373, rowInputs));
  console.log(`  database rows: module is ${(rowRuns / rowWasm).toFixed(2)} times the TypeScript's speed`);
  // what each call pays before any work: the drawing's object index copied in (op 373 with no rows)
  const indexObjects = books.reduce((n, x) => n + x.book.index.objects.length, 0);
  time(`index copy alone, ${indexObjects} objects in ${books.length} drawings, module`, 3, () => {
    for (const { book } of books) wasm.strict(373, [{ index: book.indexVal, rows: [] }] as never);
  });
  const parseRuns = time("parse every printed formula, one list per drawing, TypeScript", 3, tsParse);
  const parseWasm = time("parse every printed formula, one list per drawing, module", 3, runWasm(374, parseInputs));
  console.log(`  parse batch: module is ${(parseRuns / parseWasm).toFixed(2)} times the TypeScript's speed`);
}

const hand = [...handed].map(([k, v]) => `${k}: ${v}`).join(", ");
console.log(`handed to the TypeScript: ${handed.size ? hand : "none"}`);
console.log(`${compared} comparisons, ${shown.length ? `${failures} FAILED` : "0 failures"}, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
for (const s of shown) console.log(`  ${s}`);
if (failures) process.exit(1);
