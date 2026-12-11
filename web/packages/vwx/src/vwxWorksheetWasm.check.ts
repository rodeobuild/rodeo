// Checks vwx.wasm's worksheet slice (rust/src/worksheet.rs, worksheet_db.rs and worksheet_items.rs; ops 260 to 313)
// against the TypeScript (worksheet.ts, worksheetDb.ts, worksheetItems.ts), to the bit, and the rewrites both ways.
// Run from web/:
//   npx tsx packages/vwx/src/vwxWorksheetWasm.check.ts </dev/null
//
// Every public sample under VWX_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively): each
// worksheet (type 18) and its database blocks read both ways (grid, contents, items, rows, blocks, orders, objects),
// each worksheet image (type 56) too, and the rewrites the worksheet checks make: a formula set, its cached result
// refreshed, a plain cell set, rows and columns inserted and deleted, a database row made and its blocks unmade, a
// block built from its rows, a worksheet made anew, a cell written in place. Then seeded made-up records: cut short
// (the grid kept, its last entry moved to the new end), counts zero and huge, bytes changed, cells past the grid.
// Errors are compared by message. A hand-off to the TypeScript (to_typescript) is counted, not failed. A trap or any
// difference fails. Ends with timings: the TypeScript against the module, warm, on the largest sample with worksheets.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import { Rec } from "./records.ts";
import { wasm } from "./wasm.ts";
import * as W from "./worksheet.ts";
import * as D from "./worksheetDb.ts";
import * as I from "./worksheetItems.ts";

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
async function same(label: string, op: number, input: unknown[], ts: () => unknown): Promise<void> {
  compared++;
  if (compared % 2000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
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

// ---- seeded made-up input ------------------------------------------------------------------------------------------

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

function setU32(b: Uint8Array, at: number, v: number): void {
  new DataView(b.buffer, b.byteOffset, b.byteLength).setUint32(at, v >>> 0, true);
}

function setU16(b: Uint8Array, at: number, v: number): void {
  new DataView(b.buffer, b.byteOffset, b.byteLength).setUint16(at, v & 0xffff, true);
}

function setU64(b: Uint8Array, len: number): void {
  new DataView(b.buffer, b.byteOffset, b.byteLength).setBigUint64(0, BigInt(len), true);
}

/** A record's bytes cut to `len`, with its last table entry moved to the new end so that the grid still reads. */
function cutSheet(d: Uint8Array, len: number, counts: number, table: number): Uint8Array {
  const x = d.slice(0, len);
  const n = u16(d, counts) + u16(d, counts + 2) * (u16(d, counts) + 1) + 1;
  if (table + 8 * n <= x.length) setU32(x, table + 8 * (n - 1) + 4, len - (table - 8));
  setU64(x, len);
  return x;
}

function u16(b: Uint8Array, at: number): number {
  return b[at]! | (b[at + 1]! << 8);
}

function u32(b: Uint8Array, at: number): number {
  return (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
}

/** The made-up variants of one sheet record: cut short at many lengths, counts zero and huge, bytes changed. */
function sheetVariants(d: Uint8Array, r: () => number): Uint8Array[] {
  const out: Uint8Array[] = [];
  const cut = Math.min(d.length, W.SHEET_TABLE + 200);
  for (let len = 0x50; len < cut; len += 1 + ((r() * 3) | 0)) out.push(cutSheet(d, len, Number(W.SHEET_COUNTS), Number(W.SHEET_TABLE)));
  for (let k = 0; k < 40; k++) {
    const x = d.slice();
    const counts = [0, 1, 2, 3, 0xffff, 0x8000, 0xfff, 0x100][(r() * 8) | 0]!;
    if (r() < 0.5) setU16(x, Number(W.SHEET_COUNTS), counts);
    else setU16(x, Number(W.SHEET_COUNTS) + 2, counts);
    out.push(x);
  }
  for (let k = 0; k < 80; k++) {
    const x = d.slice();
    const flips = 1 + ((r() * 6) | 0);
    for (let f = 0; f < flips; f++) {
      const at = Number(W.SHEET_TABLE) + ((r() * (x.length - Number(W.SHEET_TABLE))) | 0);
      if (at < x.length) x[at] = (r() * 256) | 0;
    }
    out.push(x);
  }
  // cells past the grid: entry offsets moved to the end, and to beyond it
  for (let k = 0; k < 20; k++) {
    const x = d.slice();
    const n = u16(x, 0xc0) + u16(x, 0xc2) * (u16(x, 0xc0) + 1) + 1;
    const i = (r() * n) | 0;
    if (Number(W.SHEET_TABLE) + 8 * i + 8 <= x.length) setU32(x, Number(W.SHEET_TABLE) + 8 * i + 4, [0, 1, 0x7fffffff, 0xfffffff0, 4][(r() * 5) | 0]!);
    out.push(x);
  }
  return out;
}

/** The made-up variants of one block record (the same kinds). */
function blockVariants(d: Uint8Array, r: () => number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let len = 0x50; len < Math.min(d.length, 0x300); len += 1 + ((r() * 3) | 0)) out.push(cutSheet(d, len, W.BLOCK_COUNTS as unknown as number, W.BLOCK_TABLE as unknown as number));
  for (let k = 0; k < 30; k++) {
    const x = d.slice();
    setU16(x, Number(W.BLOCK_COUNTS) + (r() < 0.5 ? 0 : 2), [0, 1, 2, 0xffff, 5][(r() * 5) | 0]!);
    out.push(x);
  }
  for (let k = 0; k < 40; k++) {
    const x = d.slice();
    for (let f = 0; f < 1 + ((r() * 4) | 0); f++) {
      const at = 0x50 + ((r() * (x.length - 0x50)) | 0);
      if (at < x.length) x[at] = (r() * 256) | 0;
    }
    out.push(x);
  }
  return out;
}

// ---- the public samples ---------------------------------------------------------------------------------------------

const samplesDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 1));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

/** The records of a file: its worksheets with their blocks, and its worksheet images. */
interface Sample {
  name: string;
  recs: Rec[];
  names: Map<number, string>;
  units: string;
}

function samplesOf(): Sample[] {
  const out: Sample[] = [];
  const files = walk(samplesDir).filter((_, i) => i % stride === 0);
  console.log(`${files.length} public samples under ${samplesDir}`);
  for (const p of files) {
    try {
      const session = openVwx(new Uint8Array(readFileSync(p)), p.slice(samplesDir.length + 1));
      const doc = (session as unknown as { doc: { recs: Rec[]; names: Map<number, string>; info: { units: string } } }).doc;
      out.push({ name: p.slice(samplesDir.length + 1), recs: doc.recs, names: doc.names, units: doc.info.units ?? "" });
    } catch {
      // a file the reader refuses has no worksheets to check
    }
  }
  return out;
}

/** A Rec as the module reads it: its type, its bytes, and the records it holds (the name index is in the bytes). */
function recIn(r: Rec): unknown {
  return { type: r.type, data: r.data, children: r.children.map(recIn) };
}

function blocksOf(rec: Rec): Map<number, D.DatabaseBlockRecords> {
  const blocks = new Map<number, D.DatabaseBlockRecords>();
  for (const b of rec.children) {
    if (b.type !== W.DATABASE_BLOCK) continue;
    const child = (type: number): Uint8Array | null => b.children.find((k) => k.type === type)?.data ?? null;
    blocks.set(b.nameIndex, { data: b.data, order: child(W.DATABASE_ORDER), objects: child(W.DATABASE_OBJECTS) });
  }
  return blocks;
}

/** A formula cell's tokens (its item's token bytes), or synthetic tokens when the sheet has none. */
function tokensOf(d: Uint8Array): Uint8Array {
  const g = W.gridAt(d, Number(W.SHEET_COUNTS), Number(W.SHEET_TABLE));
  if (g) {
    for (let r = 0; r < g.rows; r++) {
      for (let c = 0; c < g.cols; c++) {
        const p = W.cellAt(g, r, c);
        if (p !== null && d[p + 0x6a] === W.KIND_FORMULA) {
          const n = u32(d, p + 0x6a + 2);
          return d.slice(p + 0x6a + 6 + W.RESULT_SIZE, p + 0x6a + 6 + W.RESULT_SIZE + n);
        }
      }
    }
  }
  return new Uint8Array([0x9b, 0x02, 0x90, 0x06]);
}

const CACHED: unknown[] = [2.5, -7, 7, 0, true, false, { textResult: 3 }, "text", null, undefined, 1e20, -0];

/** The rewrites a sheet goes through, each run both ways: items, rows, blocks. */
async function checkSheet(s: Sample, rec: Rec, r: () => number): Promise<void> {
  const d = rec.data;
  const names = s.names;
  const units = s.units;
  const sheet = recIn(rec);
  const blocks = blocksOf(rec);
  const blockInput = new Map<number, unknown>();
  for (const [k, v] of blocks) blockInput.set(k, { data: v.data, order: v.order, objects: v.objects });

  // reads of the record
  await same(`${s.name} gridAt`, 260, [d, 0], () => W.gridAt(d, Number(W.SHEET_COUNTS), Number(W.SHEET_TABLE)));
  await same(`${s.name} readWorksheet`, 265, [sheet, names, units], () => W.readWorksheet(rec, names, units));
  await same(`${s.name} readWorksheetContents`, 266, [sheet, names, units], () => W.readWorksheetContents(rec, names, units));
  const model = I.readSheet(d);
  await same(`${s.name} readSheet`, 300, [d], () => I.readSheet(d));
  if (model) {
    await same(`${s.name} laySheet`, 301, [model], () => I.laySheet(model));
    const grid = W.gridAt(d, Number(W.SHEET_COUNTS), Number(W.SHEET_TABLE));
    if (grid) {
      for (let row = 0; row < Math.min(grid.rows, 40); row++) {
        await same(`${s.name} rowAt`, 262, [d, 0, row], () => W.rowAt(grid, row));
        for (let col = 0; col < Math.min(grid.cols, 12); col++) await same(`${s.name} cellAt`, 263, [d, 0, row, col], () => W.cellAt(grid, row, col));
      }
      const items = Math.min(grid.cols + grid.rows * (grid.cols + 1) + 1, 200);
      for (let i = 0; i < items; i++) await same(`${s.name} itemAt`, 261, [d, 0, i], () => W.itemAt(grid, i));
    }
  }
  // the database rows and their blocks
  const rowsTs = outcome(() => D.readDatabaseRows(d, blocks));
  await same(`${s.name} readDatabaseRows`, 283, [d, blockInput], () => D.readDatabaseRows(d, blocks));
  for (const [name, b] of blocks) {
    await same(`${s.name} readBlock ${name}`, 280, [b.data], () => D.readBlock(b.data));
    if (b.order) await same(`${s.name} readOrder`, 281, [b.order, 0], () => D.readOrder(b.order!, 0));
    if (b.objects) await same(`${s.name} readObjects`, 282, [b.objects], () => D.readObjects(b.objects!));
  }
  if (rowsTs.value) {
    const rows = rowsTs.value as D.DatabaseRow[];
    for (const row of rows) {
      await same(`${s.name} databaseRowHeader`, 284, [row], () => D.databaseRowHeader(row));
      for (const sr of row.subrows) {
        await same(`${s.name} subrowHeader`, 285, [sr], () => D.subrowHeader(sr));
        for (const c of sr.cells) if (c) await same(`${s.name} cellBytes`, 286, [c], () => D.cellBytes(c));
      }
      const block = blocks.get(row.block);
      if (block) {
        await same(`${s.name} blockBody`, 287, [row], () => D.blockBody(row));
        await same(`${s.name} blockRecord`, 288, [row, block.data], () => D.blockRecord(row, block.data));
      }
      await same(`${s.name} orderBody`, 289, [row.order], () => D.orderBody(row.order));
      await same(`${s.name} objectsBody`, 290, [row.objects], () => D.objectsBody(row.objects));
      // a block built from the row's own values, both with the row as the old block and without it
      const cols = row.columns.length;
      const next = {
        block: row.block,
        cols,
        subrowHeight: 15,
        firstTop: row.top,
        formats: Array.from({ length: cols }, (_, c) => row.subrows[0]?.cells[c]?.format ?? I.subrowFormat()),
        subrows: row.subrows.map((sr, i) => ({
          values: sr.cells.map((c) => (c ? c.value : null)),
          refs: row.objects.filter((o) => o.subrow === i).map((o) => o.ref),
          ...(r() < 0.3 ? { height: 12 } : {}),
        })),
        order: row.order,
      };
      await same(`${s.name} buildBlock(row)`, 313, [row, next], () => I.buildBlock(row, next));
      await same(`${s.name} buildBlock(null)`, 313, [null, { ...next, intColumns: Array.from({ length: cols }, () => r() < 0.5) }], () =>
        I.buildBlock(null, { ...next, intColumns: Array.from({ length: cols }, () => r() < 0.5) }),
      );
    }
  }
  if (!model) return;

  // the rewrites of the model
  const heights = new Map<number, number[]>();
  if (rowsTs.value) for (const row of rowsTs.value as D.DatabaseRow[]) heights.set(row.row, row.subrows.map((sr) => sr.height));

  const rows = model.rows;
  const cols = model.cols;
  await same(`${s.name} retop`, 302, [model, heights], () => I.retop(model, heights));
  for (const at of [0, Math.floor(rows / 2), rows]) {
    for (const count of [1, 3]) {
      await same(`${s.name} insertRows`, 307, [model, at, count, 15], () => I.insertRows(model, at, count, 15));
    }
    if (rows > 0 && at < rows) {
      await same(`${s.name} deleteRows`, 308, [model, at, 1, heights], () => I.deleteRows(model, at, 1, heights));
    }
  }
  for (const at of [0, Math.floor(cols / 2), cols]) {
    await same(`${s.name} insertColumns`, 309, [model, at, 2, 60], () => I.insertColumns(model, at, 2, 60));
  }
  if (cols > 1) await same(`${s.name} deleteColumns`, 310, [model, 0, 1], () => I.deleteColumns(model, 0, 1));
  const tokens = tokensOf(d);
  for (let k = 0; k < 12 && rows > 0; k++) {
    const row = (r() * rows) | 0;
    const col = (r() * Math.max(cols, 1)) | 0;
    if (cols === 0) break;
    const cached = CACHED[(r() * CACHED.length) | 0];
    const like = r() < 0.5 ? {} : { numberFormat: (r() * 13) | 0, accuracy: (r() * 9) | 0 };
    await same(`${s.name} setFormulaCell`, 303, [model, row, col, tokens, cached, like], () => I.setFormulaCell(model, row, col, tokens, cached as never, like));
    await same(`${s.name} plainValue`, 311, [model, row, col, k % 3 === 0 ? 3.25 : k % 3 === 1 ? "plain text 😀 é" : "x"], () =>
      I.plainValue(model, row, col, k % 3 === 0 ? 3.25 : k % 3 === 1 ? "plain text 😀 é" : "x"),
    );
    await same(`${s.name} setCachedResult`, 304, [model, row, col, cached], () => I.setCachedResult(model, row, col, cached as never));
  }
  // database rows made from a plain row, and their blocks unmade again
  const plain = (rows > 0 ? Array.from({ length: rows }, (_, i) => i) : []).filter((i) => model.rowHeads[i]?.item && model.rowHeads[i]!.item![0] === 2);
  for (const row of plain.slice(0, 3)) {
    const def = {
      block: 0x7f00 + row,
      criteria: new Uint8Array([0x90, 0x06]),
      subrows: 2,
      columns: Array.from({ length: cols }, (_, c) => (c === 0 ? { tokens, flags: 0x18, cached: 4, textKind: false } : null)),
      rowFlags: r() < 0.5 ? undefined : 6,
    };
    await same(`${s.name} setDatabaseRow`, 305, [model, row, def], () => I.setDatabaseRow(model, row, def as never));
  }
  await same(`${s.name} deletedBlocks`, 306, [model, 0, rows], () => I.deletedBlocks(model, 0, rows));
  await same(`${s.name} subrowFormat`, 312, [], () => I.subrowFormat());
  // a cell written in place, and a plain cell's bytes written into the record
  for (let k = 0; k < 6 && rows > 0 && cols > 0; k++) {
    const row = (r() * rows) | 0;
    const col = (r() * cols) | 0;
    const value = k % 2 === 0 ? r() * 1000 - 300 : "cell " + k;
    await same(`${s.name} writeWorksheetCell`, 268, [d, row, col, value], () => W.writeWorksheetCell(d, row, col, value));
  }
  // a worksheet made anew from this sheet's shape
  const widths = Array.from({ length: Math.max(1, cols) }, (_, c) => 40 + c * 7);
  const newRows = Array.from({ length: Math.max(1, Math.min(rows, 6)) }, (_, rr) =>
    Array.from({ length: widths.length }, (_, c) => (rr + c) % 3 === 0 ? null : { value: (rr + c) % 2 ? rr * 1.5 + c : `r${rr}c${c}`, bold: (rr + c) % 4 === 0, align: (["left", "right", "center", undefined] as const)[(rr + c) % 4], format: (rr + c) % 5 === 0 ? 5 : 0, accuracy: (rr + c) % 4 }),
  );
  const merges = [{ from: { row: 0, col: 0 }, to: { row: 1, col: 1 } }, { from: { row: 2, col: 1 }, to: { row: 2, col: 1 } }];
  const spec = { name: "made", widths, rowHeight: 17.5, rows: newRows, merges };
  await same(`${s.name} newWorksheetRecord`, 269, [d, spec], () => W.newWorksheetRecord(d, spec as never));
}

/** Made-up variants of a sheet and its blocks: every one read and rewritten both ways. */
async function checkVariants(s: Sample, rec: Rec, r: () => number): Promise<void> {
  const variants = sheetVariants(rec.data, r);
  const blocks = [...blocksOf(rec).values()];
  for (const v of variants) {
    const rec2 = new Rec(v, 1);
    rec2.children = rec.children;
    await same(`variant readWorksheet`, 265, [recIn(rec2), s.names, s.units], () => W.readWorksheet(rec2, s.names, s.units));
    await same(`variant readWorksheetContents`, 266, [recIn(rec2), s.names, s.units], () => W.readWorksheetContents(rec2, s.names, s.units));
    await same(`variant readSheet`, 300, [v], () => I.readSheet(v));
    const m = I.readSheet(v);
    if (m) {
      await same(`variant laySheet`, 301, [m], () => I.laySheet(m));
      if (m.rows > 0) await same(`variant deleteRows`, 308, [m, 0, 1, []], () => I.deleteRows(m, 0, 1, new Map()));
      if (m.cols > 0) await same(`variant insertColumns`, 309, [m, 0, 1, 30], () => I.insertColumns(m, 0, 1, 30));
      const g = W.gridAt(v, Number(W.SHEET_COUNTS), Number(W.SHEET_TABLE));
      if (g && g.rows > 0 && g.cols > 0) {
        const row = (r() * g.rows) | 0;
        const col = (r() * g.cols) | 0;
        await same(`variant writeWorksheetCell`, 268, [v, row, col, "v"], () => W.writeWorksheetCell(v, row, col, "v"));
        await same(`variant writeWorksheetCell num`, 268, [v, row, col, 12.5], () => W.writeWorksheetCell(v, row, col, 12.5));
      }
    }
    await same(`variant readDatabaseRows`, 283, [v, new Map(blocks.map((b) => [0, { data: b.data, order: b.order, objects: b.objects }]))], () => D.readDatabaseRows(v, new Map()));
  }
  for (const b of blocks.slice(0, 2)) {
    for (const bv of blockVariants(b.data, r)) {
      await same(`variant readBlock`, 280, [bv], () => D.readBlock(bv));
      await same(`variant readOrder`, 281, [bv, 1], () => D.readOrder(bv, 1));
      await same(`variant readObjects`, 282, [bv], () => D.readObjects(bv));
    }
  }
}

// ---- the stand-alone helpers, on made-up input ------------------------------------------------------------------------

async function checkNumbers(r: () => number): Promise<void> {
  const values: number[] = [0, -0, 1, -1, 0.5, 1.5, 2.5, -2.5, 0.125, 1e-7, 123456.789, 1e21, -9.99e15, 5e-324, 2.2250738585072014e-308, 1 / 3, 99.995, 0.0001];
  for (let i = 0; i < 300; i++) values.push((r() - 0.5) * 10 ** ((r() * 40) | 0 - 10));
  for (const v of values) {
    await same(`extended ${v}`, 267, [v], () => W.extended(v));
    for (const f of [0, 1, 2, 3, 4, 5, 6, 11, 12, 99]) {
      for (const acc of [0, 1, 2, 3, 4, 8, 10, 11]) {
        const units = ["", "feet", "inches", "m", "Feet and inches"][(r() * 5) | 0]!;
        await same(`formatNumber ${v} ${f} ${acc}`, 264, [v, f, acc, units], () => W.formatNumber(v, f, acc, units));
      }
    }
  }
}

// ---- run ----------------------------------------------------------------------------------------------------------

const samples = samplesOf();
let sheetCount = 0;
let imageCount = 0;
let largest: { s: Sample; rec: Rec; size: number } | null = null;
const seed = Number(process.env.VWX_SEED ?? 7);
const r = rng(seed);
for (const s of samples) {
  for (const rec of s.recs) {
    if (rec.type === W.WORKSHEET) {
      sheetCount++;
      if ((!largest || rec.data.length > largest.size) && I.readSheet(rec.data)) largest = { s, rec, size: rec.data.length };
      await checkSheet(s, rec, r);
    } else if (rec.type === W.WORKSHEET_IMAGE) {
      imageCount++;
      await same(`${s.name} readWorksheetImage`, 270, [rec.data], () => W.readWorksheetImage(rec.data));
      const img = W.readWorksheetImage(rec.data);
      if (img) {
        const top = { x: img.box.x0 * 1.5 + 2, y: img.box.y1 - 3 };
        await same(`${s.name} writeWorksheetImage`, 271, [rec.data, 7, top, 120, 80, 0.5], () => {
          const copy = rec.data.slice();
          W.writeWorksheetImage(copy, 7, top, 120, 80, 0.5);
          return copy;
        });
      }
    }
  }
}
// made-up variants, on the first few sheets of the samples
let variantSheets = 0;
for (const s of samples) {
  for (const rec of s.recs) {
    if (rec.type !== W.WORKSHEET || variantSheets >= 12) continue;
    variantSheets++;
    await checkVariants(s, rec, r);
  }
}
await checkNumbers(r);

// the timings: the largest sample's worksheets, read and rewritten, TypeScript against the module, warm
let tsRead = 0;
let rustRead = 0;
let tsRewrite = 0;
let rustRewrite = 0;
if (largest) {
  const L = largest as { s: Sample; rec: Rec; size: number };
  const { s, rec } = L;
  const rounds = 5;
  for (let k = 0; k < rounds; k++) {
    let t = performance.now();
    for (const x of s.recs) if (x.type === W.WORKSHEET) W.readWorksheet(x, s.names, s.units);
    tsRead += performance.now() - t;
    await ready();
    t = performance.now();
    for (const x of s.recs) if (x.type === W.WORKSHEET) wasm.strict(265, [recIn(x), s.names, s.units]);
    rustRead += performance.now() - t;
    const model = I.readSheet(rec.data)!;
    t = performance.now();
    for (let j = 0; j < 4; j++) I.laySheet(I.insertRows(I.readSheet(rec.data)!, 0, 1, 15));
    tsRewrite += performance.now() - t;
    await ready();
    t = performance.now();
    for (let j = 0; j < 4; j++) wasm.strict(301, [wasm.strict(307, [wasm.strict(300, [rec.data]), 0, 1, 15])]);
    rustRewrite += performance.now() - t;
    void model;
  }
  console.log(`timings on the largest sample with worksheets (${s.name}, ${rec.data.length} bytes, ${sheetCount} sheets in all):`);
  console.log(`  readWorksheet of every worksheet in it, ${rounds} rounds: TypeScript ${(tsRead / rounds).toFixed(1)} ms, module ${(rustRead / rounds).toFixed(1)} ms per round`);
  console.log(`  read + insert a row + lay out, 4 times: TypeScript ${(tsRewrite / rounds).toFixed(1)} ms, module ${(rustRewrite / rounds).toFixed(1)} ms per round`);
}

const total = [...handed.entries()].sort((a, b) => a[0].localeCompare(b[0]));
console.log(`${sheetCount} worksheets, ${imageCount} worksheet images, ${variantSheets} sheets made into variants, ${compared} comparisons`);
for (const [k, v] of total) console.log(`  handed to the TypeScript: ${k}: ${v}`);
for (const f of shown) console.log(`FAILED: ${f}`);
console.log(failures === 0 ? `ok: ${compared} comparisons agree (seed ${seed}), ${((performance.now() - t0) / 1000).toFixed(1)} s` : `FAIL: ${failures} differences`);
if (failures) process.exit(1);
