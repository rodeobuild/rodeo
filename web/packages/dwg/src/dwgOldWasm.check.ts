// Checks dwg.wasm's reader for the releases before R13 (rust/src/old*.rs) against dwgOld.ts, to the bit. Run from web/:
//   npx tsx packages/dwg/src/dwgOldWasm.check.ts </dev/null
// Operation 1 (parseDwg, whole) against parseDwg, operation 30 (readOldDwg's parts) against readOldDwg, operation 32
// (parseDwgOld's drawing) against parseDwgOld, and operation 31 (decodeText) against decodeText. Each on the public
// pre-R13 samples (~/Desktop/openvwx-scratch/version-samples/dwg, recursively): whole, with bytes changed and cut short;
// and on made-up files built here for every release: random records of every type, flags and options, blocks with
// inserts and attributes, layers, line types, styles, deleted objects, paper space, damaged tables, and AC1.40's
// records. Errors must match their messages. Times the module and the TypeScript on the largest sample and on a big
// made-up drawing. A trap or any difference is a failure.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { decodeText, OLD_RELEASES, parseDwgOld, readOldDwg } from "./dwgOld.ts";
import { parseDwg } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let wholes = 0;
let parts = 0;
let drawings = 0;
let texts = 0;
let handed = 0;
let threw = 0;
const handedWhy = new Map<string, number>();
const diffs: string[] = [];
function fail(what: string): void {
  failures++;
  if (diffs.length < 16) diffs.push(what);
}

const module = readFileSync(new URL("../dwg.wasm", import.meta.url));
await wasm.use(module);
console.log(`${wasm.inUse() ? "ok  " : "FAIL"} dwg.wasm starts (${module.length.toLocaleString("en")} bytes)`);
if (!wasm.inUse()) failures++;

// ---- the comparison ---------------------------------------------------------------------------------------------------

type Outcome = { value: unknown } | { error: string };

/** The TypeScript's outcome: its value, or its error's message. */
function outcomeOf(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    threw++;
    return { error: (e as Error).message };
  }
}

/** The module's outcome, or null when it handed the input to the TypeScript (counted, with its reason). */
function moduleOutcome(op: number, input: unknown): Outcome | null {
  try {
    return { value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      const why = (e as Error).message;
      handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
      return null;
    }
    return { error: (e as Error).message };
  }
}

function compare(label: string, got: Outcome | null, expected: Outcome, bump: () => void): void {
  if (got === null) return;
  bump();
  const d = differ(got, expected);
  if (d) fail(`${label}: ${d}`);
}

/** A drawing with its hiddenLayers (and each layout's) as arrays, the form the module gives. */
function plainDrawing(d: { readonly hiddenLayers: ReadonlySet<string>; readonly layouts?: readonly { readonly paper: { readonly hiddenLayers: ReadonlySet<string> } }[] }): unknown {
  return {
    ...d,
    hiddenLayers: [...d.hiddenLayers],
    ...(d.layouts ? { layouts: d.layouts.map((l) => ({ ...l, paper: plainDrawing(l.paper) })) } : {}),
  };
}

/** The code of a file: its first six bytes, as parseDwg reads them. */
function codeOf(bytes: Uint8Array): string {
  return String.fromCharCode(...bytes.subarray(0, 6));
}

/** Every check that applies to one file of a pre-R13 release (or any file, for the parts' refusal): op 1, 30 and 32. */
function checkFile(label: string, bytes: Uint8Array): void {
  const code = codeOf(bytes);
  if (OLD_RELEASES[code]) {
    compare(`${label} (whole)`, moduleOutcome(1, [bytes, new Map()]), outcomeOf(() => plainDrawing(parseDwg(bytes))), () => wholes++);
    compare(`${label} (drawing, op 32)`, moduleOutcome(32, [bytes, code]), outcomeOf(() => plainDrawing(parseDwgOld(bytes, code))), () => drawings++);
  }
  compare(`${label} (parts, op 30)`, moduleOutcome(30, [bytes, code]), outcomeOf(() => readOldDwg(bytes, code)), () => parts++);
}

// ---- the samples -----------------------------------------------------------------------------------------------------

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.dwg$/i.test(name)) out.push(p);
  }
  return out;
}

/** Changed bytes (a few bits at several points) and cut-short copies, as dwgReadWasm.check.ts makes them. */
function variants(bytes: Uint8Array, n: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let seed = 4242;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  for (let i = 0; i < n; i++) {
    const b = new Uint8Array(bytes);
    const at = 0x20 + (rnd() % Math.max(1, b.length - 0x20));
    for (let k = 0; k < 3; k++) b[Math.min(b.length - 1, at + k * 7)] ^= 1 << (rnd() % 8);
    out.push(b);
  }
  for (let i = 1; i <= n; i++) out.push(bytes.subarray(0, Math.floor((bytes.length * i) / (n + 1))));
  return out;
}

const ROOT = "/Users/cal/Desktop/openvwx-scratch/version-samples/dwg";
const samples = walk(ROOT, []).sort().filter((p) => OLD_RELEASES[String.fromCharCode(...readFileSync(p).subarray(0, 6))]);
console.log(`${samples.length} pre-R13 public samples`);
let sampleBytes = 0;
for (const p of samples) {
  const label = p.replace(/^.*version-samples\//, "");
  const bytes = new Uint8Array(readFileSync(p));
  sampleBytes += bytes.length;
  checkFile(label, bytes);
  for (const v of variants(bytes, 6)) checkFile(`${label} (changed or cut)`, v);
}

// ---- the made-up drawings --------------------------------------------------------------------------------------------

/** A little-endian byte writer for the made-up drawings. */
class W {
  readonly out: number[] = [];
  u8(v: number): this {
    this.out.push(v & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v).u8(v >> 8);
  }
  u32(v: number): this {
    return this.u16(v & 0xffff).u16(Math.floor(v / 0x10000) & 0xffff);
  }
  s16(v: number): this {
    return this.u16(v < 0 ? v + 0x10000 : v);
  }
  f64(v: number): this {
    const b = new DataView(new ArrayBuffer(8));
    b.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) this.out.push(b.getUint8(i));
    return this;
  }
  /** a fixed-length name, NUL padded */
  name(s: string, n: number): this {
    for (let i = 0; i < n; i++) this.out.push(i < s.length ? s.charCodeAt(i) : 0);
    return this;
  }
  /** a text value: a 16-bit length, then the characters */
  tv(s: string): this {
    this.u16(s.length);
    for (const c of s) this.out.push(c.charCodeAt(0));
    return this;
  }
  pad(n: number): this {
    for (let i = 0; i < n; i++) this.out.push(0);
    return this;
  }
}

/** One object record: type, flag, size (counted from the type byte), layer and options, then the optional common fields the flag names, then the body. */
function record(gen: number, type: number, flag: number, layer: number, opts: number, body: W, elev = 0): number[] {
  const w = new W().u8(type).u8(flag).u16(0).u16(layer).u16(opts);
  if (flag & 0x40) w.u8(0);
  if (flag & 1) w.u8(0);
  if (flag & 2) (gen === 11 ? w.u16(0) : w.u8(0));
  const noElev = type === 1 || type === 2 || type === 21 || type === 22;
  if (gen === 9 ? flag & 4 : flag & 4 && !noElev) w.f64(elev);
  const out = [...w.out, ...body.out];
  if (gen === 11) out.push(0, 0);
  out[2] = out.length & 0xff;
  out[3] = out.length >> 8;
  return out;
}

/** A seeded generator (mulberry32): the made-up drawings are the same on every run. */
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

/** A number for a body: mostly ordinary, sometimes odd (NaN, infinities, -0, huge, tiny). */
function oddNumber(r: () => number): number {
  const k = r();
  if (k < 0.05) return Number.NaN;
  if (k < 0.08) return Infinity;
  if (k < 0.1) return -0;
  if (k < 0.12) return 1e300;
  if (k < 0.5) return Math.floor(r() * 200) - 50;
  return (r() - 0.5) * 40;
}

/** A body of random fields: doubles, bytes and short text values, with its length from the generator. */
function bodyOf(r: () => number): W {
  const w = new W();
  const n = Math.floor(r() * 14);
  for (let i = 0; i < n; i++) {
    const k = r();
    if (k < 0.55) w.f64(oddNumber(r));
    else if (k < 0.75) w.u8(Math.floor(r() * 256));
    else if (k < 0.9) w.u16(Math.floor(r() * 65536));
    else w.tv(["FOO", "", "Note 1", "aéb", "x".repeat(Math.floor(r() * 40))][Math.floor(r() * 5)]);
  }
  return w;
}

const ENTITY_TYPES = [1, 2, 3, 4, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 5, 6, 10, 0x81, 30];
const IN_BLOCK = ENTITY_TYPES.filter((t) => t !== 14);

/**
 * A random entity record of a type that the readers know, or a deleted one. A random INSERT has no array counts
 * (option bits 16 and 32), and none goes inside a block: random counts on an insert of a block that nests fan out
 * to millions of copies before the walk's cap (both readers take seconds to minutes on a 5 KB file), so arrays come
 * from structured's small one and blocks nest only through one plain insert (see madeUp).
 */
function randomEntity(gen: number, r: () => number, types: readonly number[] = ENTITY_TYPES): number[] {
  const type = types[Math.floor(r() * types.length)];
  const flags = [0, 1, 2, 4, 8, 0x20, 0x40, 0x80, 0x3f, 0x0c, 0x60, 0x06, 0x41, 0x84];
  const flag = r() < 0.6 ? flags[Math.floor(r() * flags.length)] : Math.floor(r() * 256);
  const layer = r() < 0.9 ? Math.floor(r() * 4) : Math.floor(r() * 300);
  const opts = r() < 0.7 ? Math.floor(r() * 64) : Math.floor(r() * 0xffff);
  return record(gen, type, flag, layer, type === 14 ? opts & ~0x30 : opts, bodyOf(r), oddNumber(r));
}

/** Structured runs: an insert with its attributes, a polyline with vertices, a mesh, and a paper space line. */
function structured(gen: number, r: () => number): number[][] {
  const out: number[][] = [];
  const att = record(gen, 16, 0, 0, Math.floor(r() * 1024), new W().f64(1).f64(2).f64(3).tv("VAL").tv("TAG").u8(0).f64(0.5).f64(0.25), 0.5);
  out.push(record(gen, 14, 0x80 | (r() < 0.5 ? 1 : 0), 0, 0x0f, new W().u16(0).f64(6).f64(1).f64(3).f64(0.5).f64(0.25).f64(0.125)));
  out.push(att, record(gen, 16, 0, 1, 0, new W().f64(4).f64(5).f64(0).tv("V2").tv("T2").u8(1)), record(gen, 17, 0, 0, 0, new W()));
  out.push(record(gen, 19, 0, 0, 1, new W().u8(1)), record(gen, 20, 0, 0, 0, new W().f64(5).f64(7)), record(gen, 20, 0, 0, 0, new W().f64(6).f64(8)), record(gen, 17, 0, 0, 0, new W()));
  out.push(record(gen, 19, 0, 0, 0x30, new W().u8(0)), record(gen, 20, 0, 0, 0, new W().f64(1).f64(1)), record(gen, 17, 0, 0, 0, new W()));
  out.push(record(gen, 18, 0, 0, 0x8000, new W()), record(gen, 20, 0, 0, 0, new W().f64(9).f64(9)), record(gen, 17, 0, 0, 0, new W()));
  out.push(record(gen, 14, 0x80, 0, 0x0f, new W().u16(1).f64(0).f64(0).f64(1).f64(1).f64(0)), record(gen, 17, 0, 0, 0, new W()));
  // an array of copies: 3 columns and 2 rows with their gaps, of the first block
  out.push(record(gen, 14, 0, 0, 0xf0, new W().u16(0).f64(1).f64(1).u16(3).u16(2).f64(2.5).f64(-1.5)));
  out.push(record(gen, 1, 0x40, 0, 0, new W().f64(70).f64(70).f64(71).f64(71)));
  // a dimension of each kind (its block index, its points and kind byte)
  for (let kind = 0; kind < 7; kind++) {
    const body = new W().f64(1).f64(2).f64(3).f64(4);
    if (gen > 9) body.f64(0.5);
    body.f64(6).f64(7);
    out.push(record(gen, 23, 0, 0, 0x7f, body));
    void kind;
  }
  void r;
  return out;
}

/** Table records for a drawing: names, colours, line types and styles, some of them odd. */
function tableRecords(gen: number, r: () => number, names: string[]): { layers: number[][]; ltypes: number[][]; styles: number[][]; blocks: number[][] } {
  const layers: number[][] = [];
  const ltypes: number[][] = [];
  const styles: number[][] = [];
  const blocks: number[][] = [];
  const nm = (w: W, s: string, n: number): W => w.name(s, n);
  const r11 = gen === 11 ? 2 : 0;
  for (const name of names) {
    const color = Math.floor(r() * 11) - 3;
    const lt = Math.floor(r() * 3);
    const flag = r() < 0.2 ? 1 : 0;
    const w = new W().u8(flag);
    nm(w, name, 32);
    if (gen === 11) w.u16(0xffff);
    w.s16(color).u16(lt);
    layers.push(w.pad(41 + r11 - w.out.length).out);
  }
  for (const name of ["CONTINUOUS", "DASHED", "dashdot"]) {
    const w = new W().u8(0);
    nm(w, name, 32);
    if (gen === 11) w.u16(0xffff);
    w.name("Dash line", 48).u8(0).u8(Math.floor(r() * 16)).f64(0);
    for (let i = 0; i < 12; i++) w.f64(r() < 0.2 ? Number.NaN : (r() - 0.5) * 5);
    ltypes.push(w.pad(191 + r11 - w.out.length).out);
  }
  for (const name of ["NOTE", "romans", "Standard"]) {
    const w = new W().u8(0);
    nm(w, name, 32);
    if (gen === 11) w.u16(0xffff);
    w.f64(0).f64(r() < 0.2 ? -1 : 0.5 + r()).f64((r() - 0.5) * 0.4).u8(0).f64(0.2);
    styles.push(w.name(r() < 0.3 ? "" : "romans", 99 + r11 - w.out.length).out);
  }
  blocks.push(...[]);
  return { layers, ltypes, styles, blocks };
}

/**
 * A pre-R13 file: the header (the code, the entity addresses, the blocks' length), the five table locators at 0x2c
 * (BLOCK, LAYER, STYLE, LTYPE, VIEW), the table records, the entities and the blocks section, as dwgOld.ts reads them.
 */
function assemble(code: string, entities: number[], section: number[], tables: { blocks: number[][]; layers: number[][]; styles: number[][]; ltypes: number[][] }, sizes: { block: number; layer: number; style: number; ltype: number }): Uint8Array {
  const entitiesAt = 0x400;
  const sectionAt = (entitiesAt + entities.length + 0x40) & ~0xf;
  let at = (sectionAt + section.length + 0x40) & ~0xf;
  // each table's records, padded or cut to the size its locator gives, one table after another
  const place = (list: number[][], size: number): { address: number; bytes: number[] } => {
    const address = at;
    const bytes: number[] = [];
    for (const rec of list) {
      const padded = rec.slice(0, size);
      while (padded.length < size) padded.push(0);
      bytes.push(...padded);
    }
    at += bytes.length;
    return { address, bytes };
  };
  const tb = place(tables.blocks, sizes.block);
  const tl = place(tables.layers, sizes.layer);
  const ts = place(tables.styles, sizes.style);
  const tt = place(tables.ltypes, sizes.ltype);
  const file = new Uint8Array(at + 0x40);
  file.set(new W().name(code, 6).out, 0);
  file.set(new W().u32(entitiesAt).u32(entitiesAt + entities.length).u32(sectionAt).u32(section.length).out, 0x14);
  // the locators at 0x2c: BLOCK, LAYER, STYLE, LTYPE and VIEW
  const loc = (size: number, number: number, address: number): number[] => new W().u16(size).u16(number).u16(0).u32(address).out;
  file.set([...loc(sizes.block, tables.blocks.length, tb.address), ...loc(sizes.layer, tables.layers.length, tl.address), ...loc(sizes.style, tables.styles.length, ts.address), ...loc(sizes.ltype, tables.ltypes.length, tt.address), ...loc(0, 0, 0)], 0x2c);
  file.set(entities, entitiesAt);
  file.set(section, sectionAt);
  file.set(tb.bytes, tb.address);
  file.set(tl.bytes, tl.address);
  file.set(ts.bytes, ts.address);
  file.set(tt.bytes, tt.address);
  return file;
}

/** The blocks section: each BLOCK entity (its base point, then the entities of the block, then its ENDBLK); offsets are the BLOCK's position. */
function blocksSection(gen: number, blocks: number[][][], prefix: number): { section: number[]; offsets: number[] } {
  const section: number[] = [];
  const offsets: number[] = [];
  for (const b of blocks) {
    offsets.push((section.length | prefix) >>> 0);
    section.push(...record(gen, 12, 0, 0, 0, new W().f64(0).f64(0)));
    for (const e of b) section.push(...e);
    section.push(...record(gen, 13, 0, 0, 0, new W()));
  }
  return { section, offsets };
}

/** A drawing of a release with random content, as the seed gives it. */
function madeUp(code: string, gen: number, seed: number): Uint8Array {
  const r = rng(seed);
  const names = ["0", "WALLS", "off", "Doors", "WALLS2"].slice(0, 2 + Math.floor(r() * 4));
  const t = tableRecords(gen, r, names);
  const blockNames = ["BLK1", "door", "WINDOW", "*U1", "", "X"].slice(0, 1 + Math.floor(r() * 5));
  const blocks: number[][][] = blockNames.map(() => {
    const n = Math.floor(r() * 4);
    const out: number[][] = [];
    for (let i = 0; i < n; i++) out.push(r() < 0.6 ? record(gen, 1, 0, 0, 0, new W().f64(2).f64(3).f64(4).f64(5)) : randomEntity(gen, r, IN_BLOCK));
    // now and then one plain insert of a block (this one or another): nesting and recursion to the depth cap
    if (r() < 0.4) out.push(record(gen, 14, 0, 0, 0, new W().u16(Math.floor(r() * blockNames.length)).f64(1).f64(2)));
    return out;
  });
  const { section, offsets } = blocksSection(gen, blocks, code === "AC2.10" ? 0 : 0x40000000);
  const blockRecs = blockNames.map((name, i) => {
    const w = new W().u8(0).name(name, 32);
    if (gen === 11) w.u16(0xffff);
    w.u32(offsets[i] ?? 0);
    return w.pad(37 + (gen === 11 ? 8 : 0) - w.out.length).out;
  });
  const ents: number[] = [];
  const count = 6 + Math.floor(r() * 40);
  for (let i = 0; i < count; i++) ents.push(...randomEntity(gen, r));
  for (const s of structured(gen, r)) ents.push(...s);
  // a paper space run and an unknown object
  ents.push(...record(gen, 1, 0x40, 0, 0, new W().f64(70).f64(70).f64(71).f64(71)));
  ents.push(...record(gen, 14, 0, 0, 0, new W().u16(blockNames.length + 2).f64(0).f64(0)));
  const sizes = { block: 37 + (gen === 11 ? 8 : 0), layer: 41 + (gen === 11 ? 2 : 0), style: 99 + (gen === 11 ? 2 : 0), ltype: 191 + (gen === 11 ? 2 : 0) };
  const tables = { blocks: blockRecs, layers: t.layers, styles: t.styles, ltypes: t.ltypes };
  // damaged tables now and then: a short section, or a number of records the file does not hold
  if (r() < 0.15) return assemble(code, ents.slice(0, Math.floor(ents.length * r())), section, tables, sizes);
  return assemble(code, ents, section, tables, sizes);
}

/** AC1.40: records with no size and no table locators, each a type word, a layer word and a body whose length its type fixes. */
function rec14(type: number, layer: number, body: W): number[] {
  return [...new W().u16(type).u16(layer).out, ...body.out];
}
function r14Bytes(seed: number): Uint8Array {
  const r = rng(seed);
  const w = new W().name("AC1.40", 6).pad(0x202 - 6);
  const types = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0xffff, 15, 0];
  const n = 5 + Math.floor(r() * 30);
  for (let i = 0; i < n; i++) {
    const type = types[Math.floor(r() * types.length)];
    const body = new W();
    if (type === 0xffff) body.u16(0).pad(32);
    else {
      const k = Math.floor(r() * 8);
      for (let j = 0; j < k; j++) body.f64(oddNumber(r));
      if (r() < 0.5) body.tv(["BLK", "door", "", "x y"][Math.floor(r() * 4)]);
      if (r() < 0.2) body.u16(Math.floor(r() * 4));
      if (r() < 0.2) body.f64(r());
    }
    if (type === 0) {
      w.u16(0).u16(0);
      break;
    }
    w.out.push(...rec14(type, Math.floor(r() * 3), body));
  }
  w.pad(16);
  return Uint8Array.from(w.out);
}

let madeCount = 0;
const releases: [string, number][] = [["AC2.10", 9], ["AC1002", 9], ["AC1003", 9], ["AC1004", 9], ["AC1006", 10], ["AC1009", 11]];
for (const [code, gen] of releases) {
  for (let seed = 1; seed <= 25; seed++) {
    const bytes = madeUp(code, gen, seed * 7919 + gen);
    madeCount++;
    checkFile(`made ${code} #${seed}`, bytes);
    for (const v of variants(bytes, 2)) checkFile(`made ${code} #${seed} (changed or cut)`, v);
  }
}
for (let seed = 1; seed <= 20; seed++) {
  const bytes = r14Bytes(seed * 104729);
  madeCount++;
  checkFile(`made AC1.40 #${seed}`, bytes);
  for (const v of variants(bytes, 2)) checkFile(`made AC1.40 #${seed} (changed or cut)`, v);
}
// the header refusals and the short files: a code no reader takes, and a file too short for its header
for (const text of ["AC1015", "AC1019", "AC1009"]) {
  const bytes = new Uint8Array(new TextEncoder().encode(text));
  checkFile(`short ${text}`, bytes);
}
checkFile("a file of two bytes", new Uint8Array([0x41, 0x43]));

// the text decoding: every byte alone, and seeded runs of bytes (windows-1252 as the browsers read it)
const decodeOutcome = (b: Uint8Array): Outcome => ({ value: decodeText(b) });
for (let b = 0; b < 256; b++) {
  const bytes = Uint8Array.from([b, 0x41, 0]);
  compare(`decodeText byte ${b}`, moduleOutcome(31, bytes), decodeOutcome(bytes), () => texts++);
}
{
  const r = rng(99);
  for (let i = 0; i < 400; i++) {
    const n = Math.floor(r() * 40);
    const bytes = new Uint8Array(n);
    for (let k = 0; k < n; k++) bytes[k] = r() < 0.2 ? 0 : Math.floor(r() * 256);
    compare(`decodeText run ${i}`, moduleOutcome(31, bytes), decodeOutcome(bytes), () => texts++);
  }
}

console.log(`${madeCount} made-up drawings, ${sampleBytes.toLocaleString("en")} bytes of pre-R13 samples read`);

// ---- timing ---------------------------------------------------------------------------------------------------------

const timeOf = (f: () => unknown, reps: number): number => {
  let best = Infinity;
  for (let i = 0; i < reps; i++) {
    const t = performance.now();
    try {
      f();
    } catch (e) {
      if (!(e instanceof HandedToTypeScript)) throw e;
      handed++;
      return NaN;
    }
    best = Math.min(best, performance.now() - t);
  }
  return best;
};
let largest = samples[0];
for (const p of samples) if (statSync(p).size > statSync(largest).size) largest = p;
const largestBytes = new Uint8Array(readFileSync(largest));
const largestCode = codeOf(largestBytes);
const lt = timeOf(() => parseDwg(largestBytes), 3);
const lw = timeOf(() => wasm.strict(1, [largestBytes, new Map()]), 3);
console.log(`largest ${largest.replace(/^.*version-samples\//, "")} (${largestBytes.length.toLocaleString("en")} bytes, ${largestCode}): parseDwg TypeScript ${lt.toFixed(1)} ms, ${Number.isNaN(lw) ? "the module hands it to the TypeScript" : `module (op 1) ${lw.toFixed(1)} ms, ${(lt / lw).toFixed(2)}x`}`);

// a big made-up drawing: many lines and text in model space, a block of inserts, and the tables
{
  const r = rng(5);
  const gen = 11;
  const ents: number[] = [];
  for (let i = 0; i < 60000; i++) {
    if (i % 4 === 0) ents.push(...record(gen, 1, 0, i % 3, 0, new W().f64(i % 977).f64(i % 311).f64(i % 13).f64(i % 17).f64(0).f64(0)));
    else if (i % 4 === 1) ents.push(...record(gen, 7, 4, 1, 0x20, new W().f64(i % 503).f64(i % 211).f64(0.5).tv("TEXT " + i).u8(0).u8(0).f64(1).f64(2)));
    else if (i % 4 === 2) ents.push(...record(gen, 14, 0, 0, 0x0f, new W().u16(0).f64(i % 101).f64(i % 103).f64(1).f64(1).f64(0)));
    else ents.push(...record(gen, 8, 0, 0, 0, new W().f64(r() * 9).f64(r() * 9).f64(1).f64(0).f64(Math.PI)));
  }
  const { section, offsets } = blocksSection(gen, [[record(gen, 1, 0, 0, 0, new W().f64(1).f64(1).f64(2).f64(2))]], 0x40000000);
  const blockRec = new W().u8(0).name("BIG", 32).u16(0xffff).u32(offsets[0]).pad(8).out;
  const layers = [new W().u8(0).name("0", 32).u16(0xffff).s16(7).u16(0).pad(4).out, new W().u8(0).name("L1", 32).u16(0xffff).s16(3).u16(0).pad(4).out];
  const big = assemble("AC1009", ents, section, { blocks: [blockRec], layers: layers.map((l) => l.slice(0, 45)), styles: [], ltypes: [] }, { block: 45, layer: 41, style: 99, ltype: 191 });
  const bt = timeOf(() => parseDwg(big), 2);
  const bw = timeOf(() => wasm.strict(1, [big, new Map()]), 2);
  const ref = outcomeOf(() => plainDrawing(parseDwg(big)));
  const got = moduleOutcome(1, [big, new Map()]);
  compare("big made-up drawing (whole)", got, ref, () => wholes++);
  console.log(`big made-up AC1009 drawing (${big.length.toLocaleString("en")} bytes, ${ents.length.toLocaleString("en")} bytes of entities): parseDwg TypeScript ${bt.toFixed(1)} ms, module (op 1) ${bw.toFixed(1)} ms, ${(bt / bw).toFixed(2)}x`);
}

console.log(`${failures === 0 ? "ok  " : "FAIL"} ${wholes} whole files compared (op 1), ${drawings} drawings (op 32), ${parts} parts (op 30), ${texts} text runs (op 31); ${threw} threw the same way`);
console.log(`${handed} handed to the TypeScript`);
for (const [why, n] of handedWhy) console.log(`  handed to the TypeScript ${n}x: ${why}`);
for (const d of diffs) console.log(`  ${d}`);
if (failures > 0) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all passed");
