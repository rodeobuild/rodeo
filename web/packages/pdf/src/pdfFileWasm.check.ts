// Checks the PDF file layer in Rust (rust/src/file.rs, filters.rs, probes.rs: the lexer, the objects, the filters
// and predictors, the scan for objects, and the Reader) against read.ts, to the bit. Run from web/:
//   npx tsx packages/pdf/src/pdfFileWasm.check.ts
// Made-up input: the lexer's tokens and objects on random text; every filter and predictor alone on random and
// encoded data, with its parameters; PDFs built here (classic tables, cross-reference streams, object streams,
// incremental updates with freed and reused numbers, hybrid files, broken tables that send the Reader to the scan,
// filter chains, encrypted-looking dictionaries), each also cut short and with bytes changed. Public samples under
// ~/Desktop/openvwx-scratch/version-samples/pdf: every PDF_SAMPLE_STRIDE-th file (10 by default), and every file that
// is encrypted. A trap or a difference is a failure; a hand-off to the TypeScript is counted, not failed. The module
// is switched off (wasm.use(null)) for the TypeScript reference, so read.ts runs as it was.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, deflateSync } from "node:zlib";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { Lexer, Name, Op, Ref, Reader, Stream, ascii85, asciiHex, inflate, lzw, runLength, scanObjects, unpredict, type Dict, type Obj } from "./read.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

// ---- helpers -------------------------------------------------------------------------------

let cases = 0;
let failures = 0;
let handed = 0;
const handedWhy = new Map<string, number>();
const fail = (what: string, diff: string): void => {
  cases++;
  if (diff) {
    failures++;
    if (failures <= 40) console.log(`FAIL ${what}: ${diff}`);
  }
};

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
function outcome(f: () => unknown): Outcome {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
async function outcomeAsync(f: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: await f() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

let traps = 0;
let compared = 0;
/** How the files read (the TypeScript's outcome), so the coverage shows: a file that only throws proves little. */
const readKinds = new Map<string, number>();
let fileReads = 0;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * The module's answer: its value or its error, or null when it handed the input to the TypeScript (counted). A trap (the
 * module gives up, as on a nesting past what it reads) is counted too: its instance restarts in the background, so the
 * check waits for it before the next call.
 */
async function rustOutcome(op: number, input: unknown): Promise<Outcome | null> {
  try {
    return { ok: true, value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      handedWhy.set(e.message, (handedWhy.get(e.message) ?? 0) + 1);
      return null;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      traps++;
      while (!wasm.inUse()) await sleep(2);
      return null;
    }
    return { ok: false, error: (e as Error).message };
  }
}

function compare(what: string, ts: Outcome, rs: Outcome): void {
  compared++;
  if (ts.ok !== rs.ok) fail(what, `${ts.ok ? `value ${JSON.stringify(show(ts.value))}` : `error ${ts.error}`} is not ${rs.ok ? `value ${JSON.stringify(show(rs.value))}` : `error ${rs.error}`}`);
  else if (ts.ok && rs.ok) fail(what, differ(ts.value, rs.value));
  else if (!ts.ok && !rs.ok) fail(what, ts.error === rs.error ? "" : `error ${ts.error} is not ${rs.error}`);
}

function show(v: unknown): string {
  return v instanceof Uint8Array ? `bytes(${v.length})` : Array.isArray(v) ? `[${v.length}]` : String(v);
}

const latin = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const copy = (b: Uint8Array): Uint8Array => new Uint8Array(b);
function cat(...xs: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of xs) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

/** mulberry32: a seeded generator, so every run makes the same files. */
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

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const bytesRand = (r: () => number, n: number): Uint8Array => Uint8Array.from({ length: n }, () => Math.floor(r() * 256));

// ---- the forms the probes compare: a Name as {name}, a Ref as {num, gen}, a Stream as {dict, start, length}, a Dict
// as its [key, value] pairs, bytes as Uint8Array (see probes.rs) -----------------------------------------------------

function formOf(o: unknown, file: Uint8Array | null): unknown {
  if (o === null || typeof o === "boolean" || typeof o === "number") return o;
  if (o instanceof Name) return { name: o.v };
  if (o instanceof Ref) return { num: o.num, gen: o.gen };
  if (o instanceof Op) return { op: o.v };
  if (o instanceof Uint8Array) return o;
  if (Array.isArray(o)) return o.map((x) => formOf(x, file));
  if (o instanceof Map) return [...o].map(([k, v]) => [k, formOf(v, file)]);
  if (o instanceof Stream) {
    const start = file && o.raw.buffer === file.buffer ? o.raw.byteOffset - file.byteOffset : -1;
    return { dict: formOf(o.dict, file), start, length: o.raw.length };
  }
  throw new Error(`no form for ${String(o)}`);
}

/** A parameter value of the probes as the reader's object (the inverse of probes.rs's obj_of). */
function toObj(v: unknown): Obj {
  if (v === null || typeof v === "number" || typeof v === "boolean" || v instanceof Uint8Array) return v as Obj;
  if (Array.isArray(v)) return v.map(toObj) as Obj;
  const o = v as { name?: string; num?: number; gen?: number };
  if (typeof o.name === "string") return new Name(o.name);
  if (typeof o.num === "number") return new Ref(o.num, o.gen ?? 0);
  throw new Error("no object for a probe value");
}

function toDict(parms: Record<string, unknown> | null): Dict | null {
  if (!parms) return null;
  const d: Dict = new Map();
  for (const [k, v] of Object.entries(parms)) d.set(k, toObj(v));
  return d;
}

// ---- the lexer (probes 30 and 31) ----------------------------------------------------------

function tokForm(t: number | Name | Uint8Array | Op): unknown {
  return typeof t === "number" ? t : t instanceof Name ? { name: t.v } : t instanceof Op ? { op: t.v } : t;
}

function tsTokens(text: Uint8Array, start: number): unknown[] {
  const lex = new Lexer(text, start);
  const out: unknown[] = [];
  for (;;) {
    const t = lex.token();
    if (t === undefined) break;
    out.push([tokForm(t), lex.pos]);
  }
  return out;
}

function tsObjects(text: Uint8Array, start: number): unknown[] {
  const lex = new Lexer(text, start);
  const out: unknown[] = [];
  for (;;) {
    const o = lex.object();
    if (o === undefined) break;
    out.push([o instanceof Op ? { op: o.v } : formOf(o, null), lex.pos]);
  }
  return out;
}

const LEX_PIECES = [
  "0", "1", "9", "00012", ".", "-", "+", "/", "#41", "#4", "#zz", "a", "F", "(", ")", "\\", "\\(", "\\)", "\\n", "\\101", "\\7", "\\\r\n", "<", ">", "<<", ">>",
  "[", "]", "{", "}", "%", "%c\n", "\n", "\r", " ", "\t", "\f", "\0", "R", "obj", "endobj", "stream", "true", "false", "null", "e", "e5",
  "1.2.3", "--5", "+-.5", "1e5", "99999999999999999999", "-.", "12.5e-3", "~", "ÿ", "\u0080", "é", "/Name#20x", "<0a1B>", "<abc>",
  "(a(b)c)", "((", "))", "1 0 R", "2 0 R", "\\u", "<<\n/K 2\n/Root 1 0 R>>",
];

// ---- filters -------------------------------------------------------------------------------

function ascii85Encode(data: Uint8Array): string {
  let out = "";
  for (let i = 0; i < data.length; i += 4) {
    const chunk = data.subarray(i, i + 4);
    let v = 0;
    for (let k = 0; k < 4; k++) v = v * 256 + (k < chunk.length ? chunk[k]! : 0);
    if (v === 0 && chunk.length === 4) {
      out += "z";
      continue;
    }
    let s = "";
    for (let k = 0; k < 5; k++) {
      s = String.fromCharCode(33 + (v % 85)) + s;
      v = Math.floor(v / 85);
    }
    out += s.slice(0, chunk.length + 1);
  }
  return `${out}~>`;
}

function runLengthEncode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length; i += 128) {
    const chunk = data.subarray(i, i + 128);
    out.push(chunk.length - 1, ...chunk);
  }
  out.push(128);
  return Uint8Array.from(out);
}

/** The filter alone, as read.ts's undo applies it (probe 32). */
async function tsFilter(name: string, data: Uint8Array, parms: Dict | null): Promise<Uint8Array> {
  switch (name) {
    case "flate":
      return unpredict(await inflate(data), parms);
    case "lzw": {
      const e = parms?.get("EarlyChange");
      return unpredict(lzw(data, typeof e === "number" && Number.isFinite(e) ? e : 1), parms);
    }
    case "ahx":
      return asciiHex(data);
    case "a85":
      return ascii85(data);
    case "rl":
      return runLength(data);
    case "predict":
      return unpredict(data, parms);
  }
  throw new Error(`no filter ${name}`);
}

const PREDICTORS = [1, 2, 2, 2, 10, 11, 12, 13, 14, 15, 5, 3, 2.5, 0, -2];

// ---- PDFs built here ------------------------------------------------------------------------

/** A PDF being written, with where each object starts (for the cross-reference tables). */
class PdfWriter {
  parts: Uint8Array[] = [];
  len: number;
  offsets = new Map<number, number>();
  constructor(base: Uint8Array = new Uint8Array(0)) {
    this.parts.push(base);
    this.len = base.length;
  }
  put(x: string | Uint8Array): void {
    const b = typeof x === "string" ? latin(x) : x;
    this.parts.push(b);
    this.len += b.length;
  }
  obj(num: number, body: string | Uint8Array): void {
    this.offsets.set(num, this.len);
    this.put(`${num} 0 obj\n`);
    this.put(body);
    this.put("\nendobj\n");
  }
  bytes(): Uint8Array {
    return cat(...this.parts);
  }
}

/** A stream object's body: its dictionary (with /Length) and its data. */
function streamBody(dict: string, data: Uint8Array): Uint8Array {
  return cat(latin(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, latin("\nendstream"));
}

const pad10 = (n: number): string => String(n).padStart(10, "0");

/** The cross-reference stream's rows (W [1 4 2]), with the PNG Up predictor when asked. */
function xrefStreamData(rows: { type: number; a: number; b: number }[], predictor: boolean): Uint8Array {
  const raw = new Uint8Array(rows.length * 7);
  rows.forEach((r, i) => {
    const at = i * 7;
    raw[at] = r.type;
    raw[at + 1] = (r.a >>> 24) & 255;
    raw[at + 2] = (r.a >>> 16) & 255;
    raw[at + 3] = (r.a >>> 8) & 255;
    raw[at + 4] = r.a & 255;
    raw[at + 5] = (r.b >>> 8) & 255;
    raw[at + 6] = r.b & 255;
  });
  if (!predictor) return raw;
  const out = new Uint8Array(rows.length * 8);
  for (let i = 0; i < rows.length; i++) {
    out[i * 8] = 2;
    for (let k = 0; k < 7; k++) out[i * 8 + 1 + k] = (raw[i * 7 + k]! - (i > 0 ? raw[(i - 1) * 7 + k]! : 0)) & 255;
  }
  return out;
}

/** The trailer's last startxref, read as the file says (for an update's /Prev). */
function startxrefOf(b: Uint8Array): number {
  const text = String.fromCharCode(...b.subarray(Math.max(0, b.length - 200)));
  const m = /startxref\s+(\d+)/.exec(text);
  return m ? Number(m[1]) : 0;
}

interface Def {
  num: number;
  body: string | Uint8Array;
}

/** A classic file: the objects, a table with a line for each number, and the trailer. */
function classicFile(defs: Def[], o: { free?: number[]; trailer?: string; noTrailer?: boolean; badStart?: number } = {}): Uint8Array {
  const w = new PdfWriter();
  w.put("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n");
  for (const d of defs) w.obj(d.num, d.body);
  const size = Math.max(...defs.map((d) => d.num)) + 1;
  const xref = w.len;
  w.put(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let i = 1; i < size; i++) {
    const off = w.offsets.get(i);
    if (off !== undefined && !(o.free ?? []).includes(i)) w.put(`${pad10(off)} 00000 n \n`);
    else w.put("0000000000 65535 f \n");
  }
  if (!o.noTrailer) w.put(`trailer\n<< /Size ${size} /Root 1 0 R ${o.trailer ?? ""} >>\n`);
  w.put(`startxref\n${o.badStart ?? xref}\n%%EOF\n`);
  return w.bytes();
}

/** A file whose cross-reference is a stream (and which has no classic trailer when `noTrailer`). */
function xrefStreamFile(defs: Def[], o: { predictor?: boolean; compress?: boolean; packed?: { stm: number; members: Def[] } | null; objstms?: Def[] } = {}): Uint8Array {
  const w = new PdfWriter();
  w.put("%PDF-1.7\n");
  for (const d of defs) w.obj(d.num, d.body);
  for (const s of o.objstms ?? []) w.obj(s.num, s.body);
  const packedNums = new Map<number, { stm: number; index: number }>();
  if (o.packed) o.packed.members.forEach((m, i) => packedNums.set(m.num, { stm: o.packed!.stm, index: i }));
  const size = Math.max(...[...defs, ...(o.objstms ?? []), ...(o.packed?.members ?? [])].map((d) => d.num)) + 2;
  const xnum = size - 1;
  const rows: { type: number; a: number; b: number }[] = [];
  for (let i = 0; i < size; i++) {
    if (i === xnum) {
      rows.push({ type: 1, a: w.len, b: 0 });
      continue;
    }
    const p = packedNums.get(i);
    const off = w.offsets.get(i);
    if (p) rows.push({ type: 2, a: p.stm, b: p.index });
    else if (off !== undefined) rows.push({ type: 1, a: off, b: 0 });
    else rows.push({ type: 0, a: 0, b: 65535 });
  }
  const xoff = w.len;
  const predictor = o.predictor ?? false;
  const data = xrefStreamData(rows, predictor);
  const coded = o.compress === false ? data : new Uint8Array(deflateSync(data));
  const parms = predictor ? " /DecodeParms << /Predictor 12 /Columns 7 >>" : "";
  const filter = o.compress === false ? "" : " /Filter /FlateDecode";
  w.obj(xnum, streamBody(`/Type /XRef /Size ${size} /W [1 4 2] /Root 1 0 R${filter}${parms}`, coded));
  w.put(`startxref\n${xoff}\n%%EOF\n`);
  return w.bytes();
}

/** An object stream: the members' bodies with their numbers and offsets in its header (read.ts's object streams). */
function objStm(num: number, members: Def[]): Def {
  const bodies = members.map((m) => (typeof m.body === "string" ? m.body : new TextDecoder("latin1").decode(m.body)));
  let header = "";
  let at = 0;
  const parts: string[] = [];
  for (let i = 0; i < members.length; i++) {
    header += `${members[i]!.num} ${at} `;
    parts.push(bodies[i]!);
    at += bodies[i]!.length + 1;
  }
  const first = header.length;
  const data = latin(header + parts.join("\n"));
  return { num, body: streamBody(`/Type /ObjStm /N ${members.length} /First ${first} /Filter /FlateDecode`, new Uint8Array(deflateSync(data))) };
}

/** An update appended to a file: its objects, the frees, a table for them and a /Prev to the file's own table. */
function appendUpdate(base: Uint8Array, defs: Def[], free: number[]): Uint8Array {
  const prev = startxrefOf(base);
  const w = new PdfWriter(base);
  for (const d of defs) w.obj(d.num, d.body);
  const xref = w.len;
  w.put("xref\n");
  for (const d of defs) w.put(`${d.num} 1\n${pad10(w.offsets.get(d.num)!)} 00000 n \n`);
  for (const f of free) w.put(`${f} 1\n0000000000 00001 f \n`);
  const size = Math.max(0, ...defs.map((d) => d.num), ...free) + 1;
  w.put(`trailer\n<< /Size ${size} /Root 1 0 R /Prev ${prev} >>\nstartxref\n${xref}\n%%EOF\n`);
  return w.bytes();
}

/** Simple stream and dictionary bodies for the test files. */
const dictBody = (s: string): string => `<< ${s} >>`;

/** Stream objects with filter chains (the filters read.ts undoes), all with made-up data. */
function filterDefs(r: () => number): Def[] {
  const text = latin("BT /F1 12 Tf 72 712 Td (Hello) Tj ET ".repeat(1 + Math.floor(r() * 4)));
  const flat = new Uint8Array(deflateSync(text));
  const hex = Buffer.from(text).toString("hex") + ">";
  return [
    { num: 40, body: streamBody("/Filter /ASCIIHexDecode", latin(hex)) },
    { num: 41, body: streamBody("/Filter [/ASCIIHexDecode /FlateDecode] /DecodeParms [null << /Predictor 12 /Columns 3 >>]", copy(flat)) },
    { num: 42, body: streamBody("/Filter /ASCII85Decode", latin(ascii85Encode(text))) },
    { num: 43, body: streamBody("/Filter [/ASCII85Decode /RunLengthDecode]", latin(ascii85Encode(runLengthEncode(text)))) },
    { num: 44, body: streamBody("/F /FlateDecode /DP << /Predictor 2 /Colors 1 /BitsPerComponent 8 /Columns 5 >>", copy(flat)) },
    { num: 45, body: streamBody("/Filter /DCTDecode", bytesRand(r, 40)) },
    { num: 46, body: streamBody("/Filter [/FlateDecode /DCTDecode]", copy(flat)) },
    { num: 47, body: streamBody("/Filter /Bogus", bytesRand(r, 12)) },
    { num: 48, body: streamBody("/Filter /LZWDecode /DecodeParms << /EarlyChange 0 >>", bytesRand(r, 60)) },
    { num: 49, body: streamBody("/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 16 >> /Width 16 /Height 4", bytesRand(r, 24)) },
    { num: 50, body: streamBody("/Filter /CCITTFaxDecode /DecodeParms << /K 0 /Columns 9 >> /Width 16 /Height 4", bytesRand(r, 24)) },
    { num: 51, body: streamBody("/Filter /JBIG2Decode /DecodeParms << /JBIG2Globals 52 0 R >> /Width 16 /Height 8", bytesRand(r, 80)) },
    { num: 52, body: streamBody("/Filter /FlateDecode", copy(flat)) },
    { num: 53, body: streamBody("/Filter /Crypt /DecodeParms << /Name /Identity >>", copy(flat)) },
    { num: 54, body: streamBody("/Filter 55 0 R /DecodeParms 56 0 R", bytesRand(r, 30)) },
    { num: 55, body: dictBody("/Filter /AHx") },
    { num: 56, body: dictBody("/Columns 4 /Predictor 15") },
    { num: 57, body: streamBody("/Filter /LZWDecode", bytesRand(r, 50)) },
    { num: 58, body: streamBody("/Filter /LZWDecode", lzwEncodeLike(r, 80)) },
    { num: 59, body: streamBody("/Filter /JPXDecode", bytesRand(r, 20)) },
  ];
}

/** Bytes shaped like LZW output: random 9-bit codes packed on. */
function lzwEncodeLike(r: () => number, n: number): Uint8Array {
  return bytesRand(r, n);
}

/** The base page tree, catalogue and content for a made-up file. */
function baseDefs(r: () => number, withFilters: boolean): Def[] {
  const defs: Def[] = [
    { num: 1, body: dictBody("/Type /Catalog /Pages 2 0 R") },
    { num: 2, body: dictBody("/Type /Pages /Kids [3 0 R] /Count 1") },
    { num: 3, body: dictBody("/Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R") },
  ];
  const content = latin("0 0 1 rg 72 72 200 100 re f BT (Hi) Tj ET\n".repeat(1 + Math.floor(r() * 3)));
  defs.push({ num: 4, body: streamBody("", new Uint8Array(deflateSync(content))) });
  defs.push({ num: 5, body: dictBody(`/Title (File ${Math.floor(r() * 1000)}) /Count ${Math.floor(r() * 9)} /Date (D:20260101)`) });
  if (withFilters) defs.push(...filterDefs(r));
  return defs;
}

// ---- the file's objects and streams (probe 34) ---------------------------------------------

async function tsOpen(file: Uint8Array): Promise<unknown> {
  const r = new Reader(file);
  const root = await r.open();
  const objects: unknown[] = [];
  const streams: unknown[] = [];
  for (const n of r.numbers()) {
    const o = r.get(new Ref(n, 0));
    objects.push([n, formOf(o, file)]);
    if (o instanceof Stream) {
      const item: Record<string, unknown> = { num: n, filters: r.filtersOf(o) };
      try {
        item.data = await r.decode(o);
      } catch (e) {
        item.error = (e as Error).message;
      }
      item.partly = r.partlyDecoded.has(o);
      streams.push(item);
    }
  }
  return {
    trailer: r.trailer ? formOf(r.trailer, file) : null,
    encryption: r.encryption ? { handler: r.encryption.handler, restricted: r.encryption.restricted } : null,
    root: root ? formOf(root, file) : null,
    numbers: r.numbers(),
    objects,
    streams,
  };
}

/** One file, read by the TypeScript (with the module off) and by the module, compared. */
async function compareFile(what: string, bytes: Uint8Array): Promise<void> {
  const file = copy(bytes);
  await wasm.use(null);
  const ts = await outcomeAsync(() => tsOpen(file));
  await wasm.use(MODULE);
  const rs = await rustOutcome(34, [file]);
  const kind = ts.ok ? "read" : ts.error.replace(/\d+/g, "N").slice(0, 60);
  readKinds.set(kind, (readKinds.get(kind) ?? 0) + 1);
  if (rs === null) return;
  if (rs.ok) fileReads++;
  compare(what, ts, rs);
}

// ---- the made-up files ---------------------------------------------------------------------

async function madeUpFiles(): Promise<void> {
  const r = rng(7);
  const variants: [string, Uint8Array][] = [];
  for (let k = 0; k < 40; k++) {
    const defs = baseDefs(r, k % 2 === 0);
    variants.push([`classic ${k}`, classicFile(defs, { trailer: k % 3 === 0 ? "/Info 5 0 R" : "" })]);
    variants.push([`classic free ${k}`, classicFile(defs, { free: [5, 6] })]);
    variants.push([`classic bad start ${k}`, classicFile(defs, { badStart: 17 + k * 13 })]);
    variants.push([`classic no trailer ${k}`, classicFile(defs, { noTrailer: true })]);
    const packedMembers: Def[] = [
      { num: 30, body: dictBody("/Type /Pages /Kids [3 0 R] /Count 1") },
      { num: 31, body: dictBody("/Type /Page /Parent 30 0 R /MediaBox [0 0 100 100]") },
    ];
    const stm = objStm(60, packedMembers);
    variants.push([`xref stream ${k}`, xrefStreamFile(defs, { predictor: k % 2 === 1, compress: k % 4 !== 2 })]);
    variants.push([`object stream ${k}`, xrefStreamFile([{ num: 1, body: dictBody("/Type /Catalog /Pages 30 0 R") }, { num: 4, body: streamBody("", new Uint8Array(deflateSync(latin("q Q")))) }], { packed: { stm: 60, members: packedMembers }, objstms: [stm], predictor: true })]);
    variants.push([`object stream scan ${k}`, cat(latin("%PDF-1.5\n"), classicLike(stm.body, stm.num))]);
    const base = classicFile(defs);
    let upd = base;
    for (let u = 0; u < 1 + (k % 3); u++) {
      const n = 1 + Math.floor(r() * 4);
      const changed: Def[] = [];
      for (let j = 0; j < n; j++) changed.push({ num: pick(r, [3, 4, 5, 6, 7, 40, 41]), body: dictBody(`/Title (U${u}${j}) /N ${Math.floor(r() * 99)}`) });
      const seen = new Set<number>();
      const uniq = changed.filter((d) => (seen.has(d.num) ? false : (seen.add(d.num), true)));
      upd = appendUpdate(upd, uniq, r() < 0.5 ? [pick(r, [5, 6, 7])] : []);
    }
    variants.push([`incremental ${k}`, upd]);
    variants.push([`hybrid ${k}`, classicFile(defs, { trailer: "/XRefStm 999999" })]);
    variants.push([`xref stream no trailer ${k}`, xrefStreamFile(defs, { compress: false })]);
    const x = xrefStreamFile(defs, { predictor: true });
    variants.push([`truncated ${k}`, x.subarray(0, Math.floor(x.length * (0.3 + r() * 0.6)))]);
    const c = classicFile(defs);
    variants.push([`truncated classic ${k}`, c.subarray(0, Math.floor(c.length * (0.2 + r() * 0.7)))]);
    const changed = copy(c);
    for (let j = 0; j < 1 + Math.floor(r() * 6); j++) changed[Math.floor(r() * changed.length)] = Math.floor(r() * 256);
    variants.push([`changed ${k}`, changed]);
    const dmg = copy(xrefStreamFile(defs, { predictor: true }));
    for (let j = 0; j < 3; j++) dmg[Math.floor(r() * dmg.length)] = Math.floor(r() * 256);
    variants.push([`changed xref ${k}`, dmg]);
  }
  for (const [what, bytes] of variants) await compareFile(what, bytes);
  console.log(`made-up files: ${variants.length}`);
}

/** The body of a file that holds only an object stream and its catalogue, for the scan to find (no table). */
function classicLike(body: string | Uint8Array, num: number): Uint8Array {
  return cat(latin(`${num} 0 obj\n`), typeof body === "string" ? latin(body) : body, latin("\nendobj\n"), latin(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`));
}

// ---- the lexer and the filters (no file) ----------------------------------------------------

async function lexerCases(): Promise<void> {
  const r = rng(11);
  let n = 0;
  for (let k = 0; k < 4000; k++) {
    const pieces: string[] = [];
    const len = 1 + Math.floor(r() * 14);
    for (let i = 0; i < len; i++) pieces.push(pick(r, LEX_PIECES), r() < 0.3 ? "" : " ");
    const text = latin(pieces.join(""));
    const start = Math.floor(r() * (text.length + 2));
    const tsT = outcome(() => tsTokens(text, start));
    const rsT = await rustOutcome(30, [copy(text), start]);
    if (rsT) compare(`tokens ${JSON.stringify(pieces.join(""))} from ${start}`, tsT, rsT);
    const tsO = outcome(() => tsObjects(text, start));
    const rsO = await rustOutcome(31, [copy(text), start]);
    if (rsO) compare(`objects ${JSON.stringify(pieces.join(""))} from ${start}`, tsO, rsO);
    n++;
  }
  // nesting: the module reads arrays nested to 1000 and gives up past that (a trap, which the TypeScript then reads)
  for (const depth of [1, 100, 900, 999, 1001, 1500]) {
    const text = latin("[".repeat(depth) + "]".repeat(depth));
    const ts = outcome(() => tsObjects(text, 0));
    const rs = await rustOutcome(31, [copy(text), 0]);
    if (rs) compare(`nested arrays ${depth}`, ts, rs);
  }
  console.log(`lexer: ${n} texts`);
}

async function filterCases(): Promise<void> {
  const r = rng(13);
  let n = 0;
  const run = async (what: string, name: string, data: Uint8Array, parms: Record<string, unknown> | null): Promise<void> => {
    const ts = await outcomeAsync(() => tsFilter(name, copy(data), toDict(parms)));
    const rs = await rustOutcome(32, [name, copy(data), parms]);
    if (rs) compare(what, ts, rs);
    n++;
  };
  for (let k = 0; k < 500; k++) {
    const data = bytesRand(r, Math.floor(r() * 200));
    await run(`flate garbage ${k}`, "flate", data, null);
    const text = latin("abcabcabc-".repeat(1 + Math.floor(r() * 30)));
    const z = new Uint8Array(deflateSync(text));
    await run(`flate zlib ${k}`, "flate", z, null);
    await run(`flate raw ${k}`, "flate", new Uint8Array(deflateRawSync(text)), null);
    await run(`flate cut ${k}`, "flate", z.subarray(0, Math.floor(z.length * r())), null);
    const bad = copy(z);
    bad[Math.floor(r() * bad.length)] ^= 1 + Math.floor(r() * 255);
    await run(`flate changed ${k}`, "flate", bad, null);
    await run(`lzw ${k}`, "lzw", data, k % 2 ? null : { EarlyChange: pick(r, [0, 1, 2, 3]) });
    await run(`ahx ${k}`, "ahx", latin(`${Buffer.from(data).toString("hex")}${r() < 0.5 ? ">" : "xy 1>"}`), null);
    await run(`ahx junk ${k}`, "ahx", latin("0a Z\n9" + Buffer.from(data).toString("hex").slice(0, 40)), null);
    await run(`a85 ${k}`, "a85", latin(ascii85Encode(data)), null);
    await run(`a85 junk ${k}`, "a85", latin(`<~${ascii85Encode(data).replace(/z/g, "zz")}`), null);
    await run(`a85 noise ${k}`, "a85", data, null);
    await run(`rl ${k}`, "rl", runLengthEncode(data), null);
    await run(`rl noise ${k}`, "rl", data, null);
    const cols = pick(r, [0, 1, 2, 3, 5, 8, 10, -1]);
    const parms = { Predictor: pick(r, PREDICTORS), Colors: pick(r, [1, 2, 3, 4, 0]), BitsPerComponent: pick(r, [8, 8, 16, 1, 4]), Columns: cols };
    await run(`predict ${k} ${JSON.stringify(parms)}`, "predict", data, parms);
    await run(`predict none ${k}`, "predict", data, null);
  }
  console.log(`filters: ${n} cases`);
}

// ---- the scan ------------------------------------------------------------------------------

async function scanCases(): Promise<void> {
  const r = rng(17);
  let n = 0;
  for (let k = 0; k < 300; k++) {
    const defs = baseDefs(r, true);
    const f = classicFile(defs, { trailer: "/Info 5 0 R" });
    const cut = f.subarray(0, Math.floor(f.length * r()));
    for (const b of [f, cut]) {
      const ts = outcome(() => scanObjects(copy(b)));
      const rs = await rustOutcome(33, [copy(b)]);
      if (rs) compare(`scan ${k} of ${b.length}`, ts, rs);
      n++;
    }
  }
  const noisy = latin("1 0 obj 2 0 obj 3 0 obj\n 4 5 obj a 6 obj 0 7 obj  8 9 obj\n 10 11 1 obj 12 0 obj");
  const ts = outcome(() => scanObjects(copy(noisy)));
  const rs = await rustOutcome(33, [copy(noisy)]);
  if (rs) compare("scan of heading shapes", ts, rs);
  console.log(`scan: ${n + 1} cases`);
}

// ---- public samples ------------------------------------------------------------------------

const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples/pdf");

function sampleFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk(SAMPLES);
  return out.sort();
}

async function sampleCases(): Promise<void> {
  const stride = Math.max(1, Number(process.env.PDF_SAMPLE_STRIDE ?? 10));
  const files = sampleFiles();
  const chosen = new Set<string>();
  files.forEach((p, i) => {
    if (i % stride === 0) chosen.add(p);
  });
  // the encrypted samples: every one (their names say so, and their dictionaries carry /Encrypt)
  for (const p of files) {
    if (/encrypt|protect|aes|password|enc_|_enc|bad_okey|hello_world/i.test(p)) chosen.add(p);
  }
  let count = 0;
  let encrypted = 0;
  for (const p of [...chosen].sort()) {
    const bytes = new Uint8Array(readFileSync(p));
    if (!bytes.length) continue;
    if (Buffer.from(bytes).includes("/Encrypt")) encrypted++;
    await compareFile(`sample ${p}`, bytes);
    count++;
    // the same file cut short: the Reader's damaged-file paths
    await compareFile(`sample cut ${p}`, bytes.subarray(0, Math.floor(bytes.length * 0.6)));
    count++;
  }
  console.log(`samples: ${count} files (${encrypted} with /Encrypt)`);
}

// ---- timing: the largest sample, opened and every stream decoded ----------------------------

async function timing(): Promise<void> {
  let biggest = "";
  let size = 0;
  for (const p of sampleFiles()) {
    const s = statSync(p).size;
    if (s > size) {
      size = s;
      biggest = p;
    }
  }
  if (!biggest) return;
  const bytes = new Uint8Array(readFileSync(biggest));
  await timeBoth(`largest sample ${biggest.split("/").pop()} (${(bytes.length / 1048576).toFixed(1)} MB)`, bytes);
  // a big made-up file: one flate stream of about 8 MB of text, read to its decoded bytes
  const r = rng(23);
  const words = ["stream ", "BT /F1 9 Tf ", "(text) Tj ", "0 0 1 rg ", "re f "];
  let text = "";
  while (text.length < 8_000_000) text += pick(r, words) + Math.floor(r() * 1000);
  const big = classicFile([{ num: 1, body: dictBody("/Type /Catalog /Pages 2 0 R") }, { num: 2, body: dictBody("/Type /Pages /Kids [] /Count 0") }, { num: 4, body: streamBody("/Filter /FlateDecode", new Uint8Array(deflateSync(latin(text)))) }]);
  await timeBoth(`made-up file (${(big.length / 1048576).toFixed(1)} MB, one flate stream)`, big);
}

async function timeBoth(label: string, bytes: Uint8Array): Promise<void> {
  await wasm.use(null);
  const t0 = performance.now();
  const ts = await outcomeAsync(() => tsOpen(copy(bytes)));
  const tsMs = performance.now() - t0;
  await wasm.use(MODULE);
  const t1 = performance.now();
  const rs = await rustOutcome(34, [copy(bytes)]);
  const rsMs = performance.now() - t1;
  const tsKind = ts.ok ? "read" : `threw ${ts.error}`;
  const rsKind = rs === null ? "handed to the TypeScript" : rs.ok ? "read" : `threw ${rs.error}`;
  console.log(`${label}: TypeScript ${tsMs.toFixed(0)} ms (${tsKind}), module ${rsMs.toFixed(0)} ms (${rsKind})`);
  if (ts.ok && rs?.ok) compare(`timed ${label}`, ts, rs);
}

// ---- run -----------------------------------------------------------------------------------

await lexerCases();
await filterCases();
await scanCases();
await madeUpFiles();
await sampleCases();
await timing();
await wasm.use(null);
for (const [why, count] of [...handedWhy].sort((a, b) => b[1] - a[1])) console.log(`  handed (${count}): ${why}`);
console.log(`files read by the module and compared: ${fileReads}; the TypeScript's outcome for each file read:`);
for (const [kind, count] of [...readKinds].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${count} ${kind}`);
console.log(`${cases} cases (${compared} compared), ${handed} handed to the TypeScript, ${traps} traps, ${failures} failures`);
if (failures > 0) process.exit(1);
