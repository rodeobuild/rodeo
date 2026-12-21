// Checks vwx.wasm's live worksheet slice (rust/src/worksheet_live*.rs; ops 1040 to 1058) against the TypeScript
// (worksheetLive.ts), to the bit, errors by message. Run from web/:
//   npx tsx packages/vwx/src/vwxWorksheetLiveWasm.check.ts </dev/null
//
// Every public sample under VWX_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively): each
// worksheet's live reads (readLive, recalcSheet with and without a kept formula), its blocks, its database rows'
// columns, its cells' values and tokens, a cell worked out for each formula, previews, plain and formula writes,
// the formula checks, databaseRowProblem and emptyBlock. Made-up sheets: cut and byte-changed records, circular
// references, references to missing and to other sheets, text in number cells, a #DIV 0! and huge counts, and a
// 2,000-row plain sheet. The data the TypeScript's callbacks reach (the other sheets' cells, the object index, refOf)
// is passed to the module as data, the same way. A hand-off to the TypeScript is counted, not failed; a trap or any
// difference fails. Ends with the timings: recalcSheet on the largest public sheet and on the 2,000-row sheet.

import { savedBefore2013 } from "./container.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import { type Rec } from "./records.ts";
import { wasm } from "./wasm.ts";
import { decode, encode } from "./formula/tokens.ts";
import { parse, toText, type ParseContext } from "./formula/text.ts";
import { type Node } from "./formula/ast.ts";
import { type ObjectIndex } from "./formula/database.ts";
import { readFormat, RECORD_FORMAT } from "./params.ts";
import { readSheet, insertRows, setFormulaCell, plainValue, laySheet, type SheetItems } from "./worksheetItems.ts";
import { readDatabaseRows, type DatabaseRow } from "./worksheetDb.ts";
import {
  cellValueAt,
  databaseRowProblem,
  emptyBlock,
  engineColumns,
  evaluateCell,
  formulaCheck,
  formulaTokens,
  isFormulaCell,
  plainUnsupported,
  previewPending,
  readLive,
  recalcSheet,
  sheetBlocks,
  storedValue,
  tokensOf,
  withDatabaseRow,
  withFormula,
  withPlain,
  type KeptFormulas,
  type RecalcContext,
  type DatabaseRowSpec,
  type PendingEntry,
} from "./worksheetLive.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

const samplesDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const sampleLimit = Number(process.env.LIVE_SAMPLES ?? 1e9);
const variantsPer = Number(process.env.LIVE_VARIANTS ?? 60);

let compared = 0;
let failures = 0;
const handed = new Map<string, number>();
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 30) shown.push(what);
}

function count(label: string): void {
  handed.set(label, (handed.get(label) ?? 0) + 1);
}

/** Waits (a bounded time) for the module to be in use again: a trap leaves it renewing in the background. */
async function ready(): Promise<void> {
  for (let i = 0; i < 200 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 50));
}

function outcome(f: () => unknown): { value?: unknown; error?: string } {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** The module's result for `op` against the TypeScript's, to the bit (differ), errors by message. */
async function same(label: string, op: number, input: unknown[], ts: () => unknown): Promise<void> {
  compared++;
  await ready();
  let rust: unknown;
  let rustError: string | undefined;
  try {
    rust = wasm.strict(op, input as never);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      count(`op ${op}`);
      return;
    }
    rustError = (e as Error).message;
  }
  const want = outcome(ts);
  if (rustError !== undefined || want.error !== undefined) {
    if (rustError !== want.error) fail(`${label}: the module gave ${rustError ?? "a value"}, the TypeScript ${want.error ?? "a value"}`);
    return;
  }
  const d = differ(rust, want.value);
  if (d) fail(`${label}: ${d}`);
}

// ---- the inputs as the module takes them -----------------------------------------------------------------------------

interface RecIn {
  type?: number;
  nameIndex?: number;
  data: Uint8Array;
  children: RecIn[];
}

/** A record as the module takes it (its bytes, its name index, its children). */
function recIn(r: { type?: number; nameIndex: number; data: Uint8Array; children: unknown[] }): RecIn {
  return { type: r.type, nameIndex: r.nameIndex, data: r.data, children: (r.children as never[]).map(recIn) };
}

/** The object index as the module takes it: each object's records and fields, its name index and refOf's answer (its own). */
function indexIn(index: ObjectIndex): unknown {
  return {
    units: index.units,
    names: [...index.names],
    objects: index.objects.map((o) => ({
      layerName: o.layerName,
      nameIndex: o.nameIndex,
      ref: o.nameIndex,
      records: o.records().map((r) => ({
        name: r.name,
        parametric: r.parametric,
        fields: r.fields.map((f) => ({ name: f.name, kind: f.kind, value: f.value, code: o.field(r.name, f.name)?.code ?? 0 })),
      })),
    })),
  };
}

/** The parse context as the module takes it (names and fields), built from the format records as the editor's is. */
function parseIn(names: Map<number, string>, recs: Rec[]): { names: [string, number][]; fields: [string, string, number, number][] } {
  const byName = new Map<string, number>();
  for (const [i, n] of names) if (!byName.has(n)) byName.set(n, i);
  const formats = new Map<number, ReturnType<typeof readFormat>>();
  const walk = (rs: readonly Rec[]): void => {
    for (const r of rs) {
      if (r.type === RECORD_FORMAT && !formats.has(r.nameIndex)) formats.set(r.nameIndex, readFormat(r.data));
      walk(r.children);
    }
  };
  walk(recs);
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
  return { names: [...byName] as [string, number][], fields };
}

/** A drawing's worksheets by name, with the parse contexts and the object index, as the editor's recalcContext reads them. */
interface Book {
  name: string;
  /** the drawing's file, as the module opens it for the held path */
  bytes: Uint8Array;
  recs: Map<string, Rec>;
  index: ObjectIndex;
  units: string;
  parse: ParseContext;
  parseIn: { names: [string, number][]; fields: [string, string, number, number][] };
  /** the worksheets' data by name; the variants change these */
  data: Map<string, Uint8Array>;
}

function bookOf(path: string): Book | null {
  const buf = readFileSync(path);
  const session = openVwx(new Uint8Array(buf.buffer, buf.byteOffset, buf.length), path.slice(samplesDir.length + 1)) as unknown as {
    doc: { recs: Rec[]; names: Map<number, string>; worksheets: Map<number, Rec>; databaseIndex(): ObjectIndex; formulaContext(): ParseContext; info: { units?: string } };
  };
  const doc = session.doc;
  if (doc.worksheets.size === 0) return null;
  const recs = new Map<string, Rec>();
  const data = new Map<string, Uint8Array>();
  for (const r of doc.worksheets.values()) {
    const n = doc.names.get(r.nameIndex);
    if (n === undefined) continue;
    recs.set(n, r);
    data.set(n, r.data);
  }
  return {
    name: path,
    bytes: new Uint8Array(buf),
    recs,
    index: doc.databaseIndex(),
    units: doc.info.units ?? "",
    parse: doc.formulaContext(),
    parseIn: parseIn(doc.names, doc.recs),
    data,
  };
}

/** Every worksheet's non-empty cells as [name, [[row, col, value]...]] (what the module's `sheets` hold). */
function sheetsIn(book: Book): [string, [number, number, unknown][]][] {
  const out: [string, [number, number, unknown][]][] = [];
  for (const [name, d] of book.data) {
    const s = readSheet(d);
    const cells: [number, number, unknown][] = [];
    if (s) {
      for (let r = 0; r < s.rows; r++) {
        for (let c = 0; c < s.cols; c++) {
          const v = storedValue(s.cells[r]?.[c]?.item ?? null);
          if (v !== null) cells.push([r, c, v]);
        }
      }
    }
    out.push([name, cells]);
  }
  return out;
}

/** The recalc context: the TypeScript's callbacks, and the same as data for the module. */
function ctxOf(book: Book): { ts: RecalcContext; data: unknown } {
  const sheetCell = (sheet: string, row: number, col: number): never => {
    const d = book.data.get(sheet);
    return (d ? cellValueAt(d, row, col) : { error: "#OBJ!" }) as never;
  };
  return {
    ts: { index: book.index, units: book.units, parse: book.parse, sheetCell, refOf: (o) => o.nameIndex },
    data: { index: indexIn(book.index), units: book.units, parse: book.parseIn, sheets: sheetsIn(book), missing: { error: "#OBJ!" } },
  };
}

/** The worksheet's record as the module takes it (its data and children). */
function sheetRec(book: Book, name: string): Rec | null {
  const r = book.recs.get(name);
  if (!r) return null;
  return { ...r, data: book.data.get(name) ?? r.data } as Rec;
}

function keptIn(kept: KeptFormulas): [number, number, string][] {
  return [...kept].map(([k, t]) => {
    const [r, c] = k.split(",").map(Number) as [number, number];
    return [r, c, t];
  });
}

function texts(_s: SheetItems, r: number, c: number, item: Uint8Array | null): string | null {
  const tokens = tokensOf(item);
  if (!tokens) return null;
  try {
    return toText(decode(tokens), { row: r, col: c });
  } catch {
    return null;
  }
}

/** The held path: the drawing opened in the module (700) with its context kept (1060), as the editor would hold it. */
let heldIds = 1000;
function holdOpen(book: Book, ctxData: unknown): number {
  const id = ++heldIds;
  wasm.strict(700, [book.bytes, id] as never);
  wasm.strict(1060, [id, ctxData] as never);
  return id;
}

function holdClose(id: number): void {
  wasm.strict(701, [id] as never);
}

// ---- made-up data ----------------------------------------------------------------------------------------------------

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

function setU16(b: Uint8Array, at: number, v: number): void {
  new DataView(b.buffer, b.byteOffset, b.byteLength).setUint16(at, v & 0xffff, true);
}

// ---- one worksheet's checks ------------------------------------------------------------------------------------------

/** Every comparison for one worksheet of a book. */
async function checkSheet(book: Book, name: string, label: string, full: boolean): Promise<void> {
  const rec = sheetRec(book, name);
  if (!rec) return;
  const data = book.data.get(name)!;
  const s = readSheet(data);
  if (!s) return;
  const ctx = ctxOf(book);
  const recI = recIn(rec);
  const hid = holdOpen(book, ctx.data);
  const formulas: [number, number, string][] = [];
  for (let r = 0; r < s.rows; r++) {
    for (let c = 0; c < s.cols; c++) {
      const t = texts(s, r, c, s.cells[r]?.[c]?.item ?? null);
      if (t !== null && formulas.length < 400) formulas.push([r, c, t]);
    }
  }
  const kept: KeptFormulas = new Map(formulas.slice(0, 1).map(([r, c]) => [`${r},${c}`, "=1+1"]));
  const sheetLabel = `${label} [${name}]`;

  await same(`${sheetLabel} readLive`, 1040, [recI, indexIn(book.index), []], () => readLive(rec, book.index));
  await same(`${sheetLabel} readLive kept`, 1040, [recI, indexIn(book.index), keptIn(kept)], () => readLive(rec, book.index, kept));
  await same(`${sheetLabel} recalcSheet`, 1041, [recI, ctx.data, []], () => recalcSheet(rec, ctx.ts));
  await same(`${sheetLabel} recalcSheet kept`, 1041, [recI, ctx.data, keptIn(kept)], () => recalcSheet(rec, ctx.ts, kept));
  await same(`${sheetLabel} sheetBlocks`, 1054, [recI], () => sheetBlocks(rec));
  // the held path: the index and the other sheets' cells read from the drawing the module holds (none copied in)
  await same(`${sheetLabel} readLive held`, 1062, [recI, hid, []], () => readLive(rec, book.index));
  await same(`${sheetLabel} readLive held kept`, 1062, [recI, hid, keptIn(kept)], () => readLive(rec, book.index, kept));
  await same(`${sheetLabel} recalcSheet held`, 1061, [recI, hid, []], () => recalcSheet(rec, ctx.ts));
  await same(`${sheetLabel} recalcSheet held kept`, 1061, [recI, hid, keptIn(kept)], () => recalcSheet(rec, ctx.ts, kept));

  const rows: DatabaseRow[] = readDatabaseRows(rec.data, sheetBlocks(rec));
  for (const row of rows) {
    await same(`${sheetLabel} engineColumns row ${row.row}`, 1057, [recI, row.row], () => engineColumns(s, row));
  }

  // cell by cell (a sample of them on a big sheet)
  const cells: [number, number][] = [];
  for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) cells.push([r, c]);
  const step = Math.max(1, Math.floor(cells.length / 150));
  for (let i = 0; i < cells.length; i += step) {
    const [r, c] = cells[i]!;
    const item = s.cells[r]?.[c]?.item ?? null;
    await same(`${sheetLabel} cellValueAt ${r},${c}`, 1042, [data, r, c], () => cellValueAt(data, r, c));
    await same(`${sheetLabel} storedValue ${r},${c}`, 1056, [item], () => storedValue(item));
    await same(`${sheetLabel} tokensOf ${r},${c}`, 1055, [item], () => tokensOf(item));
    await same(`${sheetLabel} isFormulaCell ${r},${c}`, 1052, [data, r, c], () => isFormulaCell(data, r, c));
  }

  // formulas: worked out for each cell, plain-unsupported, the formula checks
  for (const [r, c, text] of formulas.slice(0, full ? 40 : 6)) {
    let node: Node;
    try {
      node = decode(tokensOf(s.cells[r]![c]!.item)!);
    } catch {
      continue;
    }
    await same(`${sheetLabel} evaluateCell ${r},${c}`, 1043, [recI, ctx.data, keptIn(kept), r, c, node], () => evaluateCell(rec, ctx.ts, kept, r, c, node));
    await same(`${sheetLabel} plainUnsupported ${r},${c}`, 1053, [node], () => plainUnsupported(node));
    await same(`${sheetLabel} formulaCheck ${r},${c}`, 1050, [text, book.parseIn, [r, c]], () => formulaCheck(text, book.parse, { row: r, col: c }));
    await same(`${sheetLabel} formulaTokens ${r},${c}`, 1046, [text, book.parseIn, [r, c]], () => formulaTokens(text, book.parse, { row: r, col: c }));
  }
  // the bad texts: a formula that doesn't parse, and a name that isn't there
  for (const text of ["=(", "=Nope(1)", "=1+", "=A1+'Missing':B2"]) {
    await same(`${sheetLabel} formulaCheck ${text}`, 1050, [text, book.parseIn, [0, 0]], () => formulaCheck(text, book.parse, { row: 0, col: 0 }));
  }

  // previews: a value and a formula typed into the first two plain cells
  const plain: [number, number][] = [];
  for (let r = 0; r < s.rows && plain.length < 2; r++) if (!rows.some((x) => x.row === r)) plain.push([r, 0]);
  if (plain.length === 2 && formulas.length) {
    const pending = new Map<string, PendingEntry>([
      [`${plain[0]![0]},${plain[0]![1]}`, { value: 7 }],
      [`${plain[1]![0]},${plain[1]![1]}`, { formula: formulas[0]![2] }],
    ]);
    await same(`${sheetLabel} previewPending`, 1044, [recI, ctx.data, [], [...pending].map(([k, e]) => { const [r, c] = k.split(",").map(Number); return [r, c, e]; })], () =>
      previewPending(rec, ctx.ts, new Map(), pending),
    );
  }

  // writes: a plain cell set to a number, text and an empty text
  for (const [r, c] of plain.slice(0, 1)) {
    for (const v of [3.5, "text", ""]) {
      await same(`${sheetLabel} withPlain ${r},${c} ${JSON.stringify(v)}`, 1045, [data, r, c, v], () => withPlain(data, r, c, v));
    }
    if (formulas.length) {
      const tokens = tokensOf(s.cells[formulas[0]![0]]![formulas[0]![1]]!.item)!;
      await same(`${sheetLabel} withFormula ${r},${c}`, 1047, [data, r, c, tokens, 2.25], () => withFormula(data, r, c, tokens, 2.25));
    }
  }

  // database rows: each row's criteria and columns made again as a spec, and the problem checks; a block of 1
  for (const row of rows.slice(0, 2)) {
    let criteria: string;
    try {
      criteria = toText(decode(row.criteria), { row: row.row, col: 0 });
    } catch {
      continue;
    }
    const columns = engineColumns(s, row).defs.map((d, c) => {
      if (!d) return null;
      return { text: toText(d.formula, { row: row.row, col: c }), summarize: d.summarize, sort: d.sort, precedence: d.precedence, sum: d.sum };
    });
    const spec: DatabaseRowSpec = { criteria, columns };
    const plainRow = plain[0]?.[0] ?? 0;
    await same(`${sheetLabel} databaseRowProblem ${row.row}`, 1049, [data, plainRow, spec, book.parseIn, indexIn(book.index)], () =>
      databaseRowProblem(data, plainRow, spec, book.parse, book.index),
    );
    await same(`${sheetLabel} withDatabaseRow ${plainRow}`, 1048, [data, plainRow, 1, spec, book.parseIn], () => withDatabaseRow(data, plainRow, 1, spec, book.parse));
  }
  await same(`${sheetLabel} emptyBlock`, 1051, [3, s.cols], () => emptyBlock(3, s.cols));
  await same(`${sheetLabel} emptyBlock fraction`, 1051, [3, 2.5], () => emptyBlock(3, 2.5));
  holdClose(hid);
}

/** The made-up variants of one worksheet: cut and changed bytes, checked by the reads that take the record. */
async function checkVariants(book: Book, name: string, label: string): Promise<void> {
  const rec = sheetRec(book, name);
  const data = book.data.get(name);
  if (!rec || !data) return;
  const r = rng(data.length * 7 + 3);
  const ctx = ctxOf(book);
  const variants: Uint8Array[] = [];
  const cut = Math.min(data.length, 0x200);
  for (let len = 0x50; len < cut; len += 1 + ((r() * 9) | 0)) variants.push(data.slice(0, len));
  for (let k = 0; k < variantsPer; k++) {
    const x = data.slice();
    const flips = 1 + ((r() * 6) | 0);
    for (let f = 0; f < flips; f++) x[(r() * x.length) | 0] = (r() * 256) | 0;
    variants.push(x);
  }
  for (let k = 0; k < 8; k++) {
    const x = data.slice();
    setU16(x, 0xc0, [0, 1, 0xffff, 0x8000, 0x7fff, 3, 0xfff, 0x100][k]!);
    setU16(x, 0xc2, [0xffff, 0, 2, 0x8000, 0x7fff, 1, 0xfff, 0x100][k]!);
    variants.push(x);
  }
  let n = 0;
  for (const v of variants) {
    if (n++ >= variantsPer * 2) break;
    const vr = { ...rec, data: v } as Rec;
    const vrI = recIn(vr);
    await same(`${label} [${name}] variant ${n} recalcSheet`, 1041, [vrI, ctx.data, []], () => recalcSheet(vr, ctx.ts));
    await same(`${label} [${name}] variant ${n} readLive`, 1040, [vrI, indexIn(book.index), []], () => readLive(vr, book.index));
  }
}

/** The made-up circumstances: set formulas and values through the TypeScript's own writes, then compare the recalcs. */
async function checkMadeUp(book: Book, name: string, label: string): Promise<void> {
  const rec = sheetRec(book, name);
  const data = book.data.get(name);
  if (!rec || !data) return;
  const s = readSheet(data);
  if (!s || s.rows < 3 || s.cols < 2) return;
  // cell references and other sheets' names can't be written as Vectorworks formulas: they are held as text (kept)
  const others = [...book.data.keys()].filter((x) => x !== name);
  const cases: [string, [number, number, string][], boolean][] = [
    ["circular", [[1, 0, "=B2+1"], [1, 1, "=A2"]], false],
    ["missing sheet", [[1, 0, "='NoSuchSheet':A1+1"]], false],
    ["other sheet", [[1, 0, others.length ? `='${others[0]}':A1+1` : "=A1+1"]], false],
    ["div zero", [[1, 0, "=1/0"]], false],
    ["count", [[1, 0, "=COUNT(DATABASE('x'))"]], false],
    ["text in a number", [[1, 0, "=A1+1"]], true],
  ];
  for (const [what, entries, textInCell] of cases) {
    const cur = textInCell ? withPlain(data, 0, 0, "12 apples") : data;
    const r2 = { ...rec, data: cur } as Rec;
    const kept: KeptFormulas = new Map(entries.map(([r, c, t]) => [`${r},${c}`, t] as [string, string]));
    book.data.set(name, cur);
    const c2 = ctxOf(book);
    await same(`${label} [${name}] made-up ${what} recalcSheet`, 1041, [recIn(r2), c2.data, keptIn(kept)], () => recalcSheet(r2, c2.ts, kept));
    const hid = holdOpen(book, c2.data);
    await same(`${label} [${name}] made-up ${what} recalcSheet held`, 1061, [recIn(r2), hid, keptIn(kept)], () => recalcSheet(r2, c2.ts, kept));
    await same(`${label} [${name}] made-up ${what} readLive held`, 1062, [recIn(r2), hid, keptIn(kept)], () => readLive(r2, book.index, kept));
    holdClose(hid);
    await same(`${label} [${name}] made-up ${what} readLive`, 1040, [recIn(r2), indexIn(book.index), keptIn(kept)], () => readLive(r2, book.index, kept));
    const [pr, pc] = [entries[0]![0], entries[0]![1]];
    await same(`${label} [${name}] made-up ${what} evaluateCell`, 1043, [recIn(r2), c2.data, keptIn(kept), pr, pc, parse("=1+1", { ...book.parse, at: { row: pr, col: pc } })], () =>
      evaluateCell(r2, c2.ts, kept, pr, pc, parse("=1+1", { ...book.parse, at: { row: pr, col: pc } })),
    );
  }
  book.data.set(name, data);
}

/** The sample's worksheet with `rows` more plain rows under it: a value in column A and =A*2 in column B on each. */
function bigSheet(data: Uint8Array, rows: number, parseCtx: ParseContext): Uint8Array {
  const s0 = readSheet(data);
  if (!s0) throw new Error("the sample's worksheet can't be read");
  let s = insertRows(s0, s0.rows, rows, 15);
  for (let i = 0; i < rows; i++) {
    const r = s0.rows + i;
    s = plainValue(s, r, 0, i + 1);
    // a constant: a cell reference can't be written as a Vectorworks formula (it is held as text, see checkMadeUp)
    s = setFormulaCell(s, r, 1, encode(parse(`=${i + 1}*2`, { ...parseCtx, at: { row: r, col: 1 } })), 0);
  }
  return laySheet(s);
}

async function main(): Promise<void> {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir).sort()) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(vwx|sta)$/i.test(n) && !savedBefore2013(readFileSync(p))) files.push(p);
    }
  };
  walk(samplesDir);
  let largest: { book: Book; name: string; size: number } | null = null;
  let sampled = 0;
  for (const f of files) {
    if (sampled >= sampleLimit) break;
    const book = bookOf(f);
    if (!book) continue;
    sampled++;
    const label = f.slice(samplesDir.length + 1);
    for (const name of book.data.keys()) {
      const size = book.data.get(name)!.length;
      if (readSheet(book.data.get(name)!) && (!largest || size > largest.size)) largest = { book, name, size };
      await checkSheet(book, name, label, true);
    }
    const first = [...book.data.keys()][0];
    if (first !== undefined) {
      await checkVariants(book, first, label);
      await checkMadeUp(book, first, label);
    }
    if (sampled % 10 === 0) console.log(`${sampled} drawings, ${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }
  console.log(`${sampled} drawings with worksheets read; ${compared} comparisons, ${failures} failures`);
  for (const [k, v] of handed) console.log(`handed to the TypeScript: ${k} x${v}`);
  for (const s of shown) console.log(`FAIL ${s}`);
  if (largest) {
    const book = largest.book;
    const d = book.data.get(largest.name)!;
    const rec = sheetRec(book, largest.name)!;
    const ctx = ctxOf(book);
    const reps = 5;
    const timeOf = (f: () => unknown): number => {
      f();
      const t = performance.now();
      for (let i = 0; i < reps; i++) f();
      return (performance.now() - t) / reps;
    };
    const tsMs = timeOf(() => recalcSheet(rec, ctx.ts));
    const recI = recIn(rec);
    const wasmMs = timeOf(() => wasm.strict(1041, [recI, ctx.data, []] as never));
    const bare = { ...(ctx.data as object), index: { units: "", names: [], objects: [] }, sheets: [] };
    const bareMs = timeOf(() => wasm.strict(1041, [recI, bare, []] as never));
    console.log(`  of which the index and the other sheets' cells copied in: ${(wasmMs - bareMs).toFixed(2)} ms; the bare call ${bareMs.toFixed(2)} ms`);
    console.log(`recalcSheet, largest public sheet (${largest.size} bytes, ${largest.name}): TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms (warm, copy in and out included)`);
    const hid0 = holdOpen(book, ctx.data);
    const heldMs0 = timeOf(() => wasm.strict(1061, [recI, hid0, []] as never));
    const tsRead0 = timeOf(() => readLive(rec, book.index));
    const idx0 = indexIn(book.index);
    const readMs0 = timeOf(() => wasm.strict(1040, [recI, idx0, []] as never));
    const heldRead0 = timeOf(() => wasm.strict(1062, [recI, hid0, []] as never));
    holdClose(hid0);
    console.log(`  held: recalcSheet ${heldMs0.toFixed(2)} ms (module, context kept); readLive TypeScript ${tsRead0.toFixed(2)} ms, module ${readMs0.toFixed(2)} ms, held ${heldRead0.toFixed(2)} ms`);

    // the timed sheets of the same made-up plain shape at 2,000 and 20,000 rows: each recalc and readLive, TypeScript
    // against the module, copied in and held
    for (const n of [2000, 20000]) {
      const big = bigSheet(d, n, book.parse);
      const bigBook: Book = { ...book, data: new Map(book.data) };
      bigBook.data.set(largest.name, big);
      const bigRec = { ...rec, data: big } as Rec;
      const bigCtx = ctxOf(bigBook);
      const bigI = recIn(bigRec);
      const checked = failures;
      await same(`${n}-row made-up recalcSheet`, 1041, [bigI, bigCtx.data, []], () => recalcSheet(bigRec, bigCtx.ts));
      const hid = holdOpen(bigBook, bigCtx.data);
      await same(`${n}-row made-up recalcSheet held`, 1061, [bigI, hid, []], () => recalcSheet(bigRec, bigCtx.ts));
      await same(`${n}-row made-up readLive held`, 1062, [bigI, hid, []], () => readLive(bigRec, bigBook.index));
      console.log(`${n}-row made-up sheet checked: ${failures === checked ? "no differences" : `${failures - checked} differences`}`);
      const tsBig = timeOf(() => recalcSheet(bigRec, bigCtx.ts));
      const wasmBig = timeOf(() => wasm.strict(1041, [bigI, bigCtx.data, []] as never));
      const heldBig = timeOf(() => wasm.strict(1061, [bigI, hid, []] as never));
      const readTs = timeOf(() => readLive(bigRec, bigBook.index));
      const idxBig = indexIn(bigBook.index);
      const readWasm = timeOf(() => wasm.strict(1040, [bigI, idxBig, []] as never));
      const readHeld = timeOf(() => wasm.strict(1062, [bigI, hid, []] as never));
      // what an edit of the drawing costs the held path: the context sent again (setLive), with the recalc after it
      const setBig = timeOf(() => wasm.strict(1060, [hid, bigCtx.data] as never));
      holdClose(hid);
      console.log(
        `recalcSheet, made-up ${n}-row plain sheet (${big.length} bytes): TypeScript ${tsBig.toFixed(2)} ms, module ${wasmBig.toFixed(2)} ms, held ${heldBig.toFixed(2)} ms, context sent again ${setBig.toFixed(2)} ms`,
      );
      console.log(`readLive, made-up ${n}-row plain sheet: TypeScript ${readTs.toFixed(2)} ms, module ${readWasm.toFixed(2)} ms, held ${readHeld.toFixed(2)} ms`);
    }

  }
  console.log(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  if (failures) process.exitCode = 1;
}

await main();
