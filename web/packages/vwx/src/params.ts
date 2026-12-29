// Record data: the values a record format (type 47) defines, held by a record
// (type 48) under an object. A plug-in object's parameters are one of these.
//
// Record format (47), after the common header:
//   +0x50  u16   field count
//   +0x5a  u16   flags; bit 0 = a plug-in's parameters
//   +0x60  136B  per field: u16 type, u16 value offset, u16, u16 number
//                format, then the field name (UTF-16, zero-ended)
//
// A plug-in's format is written as the demos' are: its fields' types are Vectorworks' parameter
// types (popups 8, x and y coordinates 10 and 11, static text 14, classes 18...), and its records
// list their per-field bytes.
//
// Record (48):
//   +0x50  u16   name index of its format
//   +0x54  u16   n: the field count, or 0
//   +0x56  n×u8  one byte per field
//   then the values, each at its field's offset from there. Text values are
//   u32 byte length + u32 offset (from the same start) into a string pool
//   after the fixed values; reals are an f64 and two spare bytes. Some
//   records keep stale bytes after the pool. The format's own record holds
//   its default values.
//
// In the demos a data record format is exactly its fields long, each field's
// third u16 is 0, the value offsets follow the fields in order, and every
// record's per-field bytes and its u16 at +0x52 are 0. A new field is written
// that way; a dimension's number format is 5, as theirs are.

import { NO_WASM } from "@rodeo.build/format";
import { concat, encodeUtf16, f64, i32, readUtf16, setF64, setI32, setU16, setU32, setU64, u16, u32 } from "./bytes.ts";
import type { FieldKind, PluginFieldSpec, RecordField, RecordFieldSpec, RecordValue } from "./types.ts";
import { wasm } from "./wasm.ts";

export const RECORD_FORMAT = 47;
export const RECORD = 48;
const FIELD_COUNT = 0x50;
/** u16: 1 when the format holds a plug-in's parameters */
const FORMAT_PLUGIN = 0x58;
const FIELDS_AT = 0x60;
const FIELD_SIZE = 0x88;
const RECORD_FORMAT_REF = 0x50;
const RECORD_COUNT = 0x54;
const RECORD_FLAGS = 0x56;

/** Field types by how the value is stored. */
const KINDS: Record<number, FieldKind> = {
  1: "integer",
  2: "boolean",
  3: "number",
  4: "text",
  7: "dimension",
  8: "choice",
  9: "choice",
  10: "dimension",
  11: "dimension",
  14: "text",
  16: "integer",
  18: "class",
  19: "layer",
  20: "angle",
  21: "area",
  22: "volume",
  23: "integer",
  24: "integer",
  25: "integer",
  26: "integer",
  27: "integer",
  28: "color",
  29: "integer",
  30: "integer",
};
/**
 * KINDS[type] for a type code: only the codes KINDS lists. An inherited name (`constructor`, `toString`) is no kind; it
 * was read as one, which gave the field a kind that is a function (`Object.hasOwn`, as packages/RUST.md's rule 8 asks).
 */
function kindOfType(type: number | string): FieldKind | undefined {
  return Object.hasOwn(KINDS, type) ? KINDS[type as number] : undefined;
}

/** NEW_TYPES[kind]: only the kinds a new field can take (an inherited name is none of them). */
function newType(kind: FieldKind): number | undefined {
  return Object.hasOwn(NEW_TYPES, kind) ? NEW_TYPES[kind] : undefined;
}

const TEXT = new Set<FieldKind>(["text", "choice", "class", "layer"]);
const REAL = new Set<FieldKind>(["number", "dimension", "angle", "area", "volume"]);

export interface FieldDef {
  name: string;
  type: number;
  kind: FieldKind | null;
  off: number;
}

export interface FormatDef {
  parametric: boolean;
  fields: FieldDef[];
}

function sizeOf(kind: FieldKind): number {
  if (TEXT.has(kind)) return 8;
  if (REAL.has(kind)) return 10;
  return kind === "boolean" || kind === "color" ? 2 : 4;
}

export function readFormat(d: Uint8Array): FormatDef {
  const n = u16(d, FIELD_COUNT);
  const fields: FieldDef[] = [];
  for (let i = 0; i < n; i++) {
    const o = FIELDS_AT + i * FIELD_SIZE;
    if (o + FIELD_SIZE > d.length) break;
    let end = o + 8;
    while (end + 1 < o + FIELD_SIZE && u16(d, end)) end += 2;
    const type = u16(d, o);
    fields.push({ name: readUtf16(d, o + 8, end - o - 8), type, kind: kindOfType(type) ?? null, off: u16(d, o + 2) });
  }
  return { parametric: u16(d, FORMAT_PLUGIN) === 1, fields };
}

/** Name index of the format a record holds values for. */
export function recordFormat(d: Uint8Array): number {
  return u16(d, RECORD_FORMAT_REF);
}

function valuesAt(d: Uint8Array): number {
  return RECORD_FLAGS + u16(d, RECORD_COUNT);
}

/** The record's values in field order; null when it doesn't fit its format. */
export function readValues(d: Uint8Array, fmt: FormatDef): RecordField[] | null {
  if (d.length < RECORD_FLAGS) return null;
  const n = u16(d, RECORD_COUNT);
  if (n !== 0 && n !== fmt.fields.length) return null;
  const at = valuesAt(d);
  const out: RecordField[] = [];
  for (const f of fmt.fields) {
    const o = at + f.off;
    let value: RecordValue = "";
    if (f.kind && o + sizeOf(f.kind) > d.length) return null;
    if (!f.kind) value = "";
    else if (TEXT.has(f.kind)) {
      const len = u32(d, o);
      const from = at + u32(d, o + 4);
      if (len % 2 || from + len > d.length) return null;
      value = readUtf16(d, from, len);
    } else if (REAL.has(f.kind)) value = f64(d, o);
    else if (f.kind === "boolean") value = u16(d, o) !== 0;
    else if (f.kind === "color") value = u16(d, o);
    else value = i32(d, o);
    out.push({ name: f.name, kind: f.kind ?? "other", value });
  }
  return out;
}

/**
 * The record with one field set. Numbers are written in place; text rebuilds
 * the string pool after the fixed values (dropping any stale bytes).
 */
export function writeValue(d: Uint8Array, fmt: FormatDef, field: string, value: RecordValue): Uint8Array {
  const values = readValues(d, fmt);
  const i = fmt.fields.findIndex((f) => f.name === field);
  if (!values || i < 0) throw new Error(`no field "${field}" in this record`);
  const f = fmt.fields[i];
  const at = valuesAt(d);
  const o = at + f.off;
  if (!f.kind) throw new Error(`field "${field}" can't be edited`);
  if (TEXT.has(f.kind)) {
    if (typeof value !== "string") throw new Error(`field "${field}" takes text`);
    if (fmt.fields.some((g) => !g.kind)) throw new Error(`field "${field}" can't be edited`);
    const fixed = Math.max(0, ...fmt.fields.map((g) => g.off + sizeOf(g.kind!)));
    const head = d.slice(0, at + fixed);
    const pool: Uint8Array[] = [];
    let next = fixed;
    fmt.fields.forEach((g, k) => {
      if (!TEXT.has(g.kind!)) return;
      const s = encodeUtf16(k === i ? value : (values[k].value as string));
      setU32(head, at + g.off, s.length);
      setU32(head, at + g.off + 4, next);
      pool.push(s);
      next += s.length;
    });
    const out = concat([head, ...pool]);
    setU64(out, 0, BigInt(out.length));
    return out;
  }
  const out = d.slice();
  if (REAL.has(f.kind)) {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`field "${field}" takes a number`);
    setF64(out, o, value);
  } else if (f.kind === "boolean") {
    setU16(out, o, value ? 1 : 0);
  } else {
    if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`field "${field}" takes a whole number`);
    if (f.kind === "color") setU16(out, o, value);
    else setI32(out, o, value);
  }
  return out;
}

/**
 * The record with each of `fields` set, in their order: the bytes writeValue would leave set one
 * after another, with the same errors, but the record read and copied once and its string pool
 * rebuilt once. An imported object with a few hundred parameters set one by one read them all a few
 * hundred times, which made most of a big import's garbage.
 */
/** Per format, read once for writeValues: each field's index by name (the first of a name), the fixed part's size, whether every field has a kind. */
interface Layout {
  index: Map<string, number>;
  allKinds: boolean;
  fixed: number;
  /** the indices of the text fields, in field order */
  texts: number[];
  /** each field's write class and value offset, as two numbers a field (params_flat.rs's Class codes) */
  desc: number[];
  /** the fields with a kind: where each value lies, how many bytes, whether it is text (fitsFormat's checks) */
  sized: { off: number; size: number; text: boolean }[];
}
const LAYOUTS = new WeakMap<FormatDef, Layout>();

/** The write class of a field kind (params_flat.rs): 0 no kind, 1 text, 2 real, 3 boolean, 4 color, 5 any other whole number. */
function writeClass(kind: FieldKind | null): number {
  if (!kind) return 0;
  if (TEXT.has(kind)) return 1;
  if (REAL.has(kind)) return 2;
  if (kind === "boolean") return 3;
  if (kind === "color") return 4;
  return 5;
}

function layoutOf(fmt: FormatDef): Layout {
  let l = LAYOUTS.get(fmt);
  if (!l) {
    const index = new Map<string, number>();
    fmt.fields.forEach((f, i) => {
      if (!index.has(f.name)) index.set(f.name, i);
    });
    const allKinds = fmt.fields.every((g) => !!g.kind);
    const fixed = fmt.fields.reduce((m, g) => Math.max(m, g.off + sizeOf(g.kind!)), 0);
    const texts = fmt.fields.flatMap((g, k) => (g.kind && TEXT.has(g.kind) ? [k] : []));
    const desc = fmt.fields.flatMap((g) => [writeClass(g.kind), g.off]);
    const sized = fmt.fields.flatMap((g) => (g.kind ? [{ off: g.off, size: sizeOf(g.kind), text: TEXT.has(g.kind) }] : []));
    l = { index, allKinds, fixed, texts, desc, sized };
    LAYOUTS.set(fmt, l);
  }
  return l;
}

/** Whether a WriteBatch asks the module (op 1120); the batch's answer is the same to the bit either way (vwxParamsWriteWasm.check.ts). */
export const WRITE_BATCH_ROUTED = true;
const WRITE_BATCH_OP = 1120;

/** One record to write: its bytes, its format, and the fields set (writeValues' arguments). */
export interface WriteJob {
  readonly d: Uint8Array;
  readonly fmt: FormatDef;
  readonly fields: Readonly<Record<string, RecordValue>>;
}

/** Where a value of a batch goes: its kind (the module's KIND_* codes in params_batch.rs). */
const KIND_TEXT = 0;
const KIND_NUM = 1;
const KIND_BOOL = 2;
const KIND_FALSE = 3;
const KIND_TRUE = 4;

const UTF8 = new TextEncoder();

/** A string with no unpaired surrogate: the engine's isWellFormed where it has one (2023 on), else the same test by pattern. */
const WELL_FORMED_RE = /^(?:[^\uD800-\uDFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF])*$/;
function wellFormed(s: string): boolean {
  const native = (s as unknown as { isWellFormed?: () => boolean }).isWellFormed;
  return native ? native.call(s) : WELL_FORMED_RE.test(s);
}

/** the separator between two texts in the batch's text run (a NUL: no text in a record has one, see pushValue) */
const TEXT_SEP = "\u0000";

/** A run of numbers in a Float64Array that grows by doubling; `view()` is the run so far. One element kind, so its accesses stay monomorphic. */
class F64Run {
  private a = new Float64Array(1 << 12);
  n = 0;
  push(x: number): void {
    if (this.n === this.a.length) this.grow();
    this.a[this.n++] = x;
  }
  private grow(): void {
    const b = new Float64Array(2 * this.a.length);
    b.set(this.a);
    this.a = b;
  }
  view(): Float64Array {
    return this.a.subarray(0, this.n);
  }
}

/**
 * The jobs of a batch in the module's flat layout (params_batch.rs), built as each job is added: a job's record bytes and
 * (length, format, field count) in one run; each value's field index, kind and number in another, three numbers a value;
 * each text in a list, joined and UTF-8 encoded once when the batch runs. A job whose value can't cross (a name that isn't a
 * field, a text with a lone surrogate or a NUL) is left out of the module's input and written by writeValues at its place.
 */
class FlatBatch {
  /** every job, in order: its bytes, format and fields (writeValues' arguments, for the jobs the module refuses) */
  private readonly ds: Uint8Array[] = [];
  private readonly fmts: FormatDef[] = [];
  private readonly fieldsOf: Readonly<Record<string, RecordValue>>[] = [];
  /** the jobs that cross, in order: a crossing job's record is the module's answer at its place */
  private readonly sent: number[] = [];
  /** the records that cross, in order (copied into the module's run once, at its size) */
  private readonly sentRecs: Uint8Array[] = [];
  private nrecs = 0;
  private readonly jobs = new F64Run();
  private readonly vals = new F64Run();
  /** the texts of the values that cross, in order */
  private readonly texts: string[] = [];
  /** each format's (class, offset) pairs as layoutOf gives them, in the order their formats were first seen */
  private readonly descs: number[][] = [];
  private readonly formatAt = new Map<FormatDef, number>();

  /** Adds a job; returns its index. */
  add(d: Uint8Array, fmt: FormatDef, fields: Readonly<Record<string, RecordValue>>): number {
    const j = this.ds.length;
    this.ds.push(d);
    this.fmts.push(fmt);
    this.fieldsOf.push(fields);
    const layout = layoutOf(fmt);
    let f = this.formatAt.get(fmt);
    if (f === undefined) {
      f = this.descs.length;
      this.descs.push(layout.desc);
      this.formatAt.set(fmt, f);
    }
    const mv = this.vals.n;
    const mt = this.texts.length;
    let n = 0;
    let crossed = true;
    for (const key of Object.keys(fields)) {
      const i = layout.index.get(key);
      if (i === undefined || !this.pushValue(i, fields[key])) {
        crossed = false;
        break;
      }
      n++;
    }
    if (!crossed) {
      this.vals.n = mv;
      this.texts.length = mt;
      return j;
    }
    this.appendRecord(d);
    this.jobs.push(d.length);
    this.jobs.push(f);
    this.jobs.push(n);
    this.sent.push(j);
    return j;
  }

  private appendRecord(d: Uint8Array): void {
    this.sentRecs.push(d);
    this.nrecs += d.length;
  }

  /** The records that cross, one run (sized once: no growing copies). */
  private recRun(): Uint8Array {
    const all = new Uint8Array(this.nrecs);
    let at = 0;
    for (const d of this.sentRecs) {
      all.set(d, at);
      at += d.length;
    }
    return all;
  }

  /** One value set: its field's index and the value's kind and number (a text goes in the text list). False where it can't cross. */
  private pushValue(i: number, v: RecordValue): boolean {
    let kind: number;
    let num = 0;
    if (typeof v === "string") {
      // a lone surrogate is the TypeScript's to write (format's encoder refuses it, and the module can't take it); a NUL
      // would split the text in the module's run
      if (!wellFormed(v) || v.includes(TEXT_SEP)) return false;
      this.texts.push(v);
      kind = KIND_TEXT;
    } else if (typeof v === "number") {
      kind = KIND_NUM;
      num = v;
    } else if (typeof v === "boolean") {
      kind = KIND_BOOL;
      num = v ? 1 : 0;
    } else {
      kind = v === undefined || v === null ? KIND_FALSE : KIND_TRUE;
    }
    this.vals.push(i);
    this.vals.push(kind);
    this.vals.push(num);
    return true;
  }

  /** The records, in job order: the module's answer where it wrote a job, else writeValues'. */
  run(): Uint8Array[] {
    const out: (Uint8Array | undefined)[] = new Array(this.ds.length);
    if (this.sent.length) {
      const descs = this.descs.flat();
      const fstart = [0];
      for (const d of this.descs) fstart.push(fstart[fstart.length - 1] + d.length / 2);
      const answer = wasm.call(WRITE_BATCH_OP, [
        this.recRun(),
        this.jobs.view(),
        this.vals.view(),
        UTF8.encode(this.texts.join(TEXT_SEP)),
        Int32Array.from(descs),
        Int32Array.from(fstart),
      ]) as [Uint8Array, Int32Array] | typeof NO_WASM;
      if (answer !== NO_WASM) {
        const [bytes, sizes] = answer;
        let at = 0;
        this.sent.forEach((j, k) => {
          const n = sizes[k];
          if (n >= 0) {
            out[j] = bytes.slice(at, at + n);
            at += n;
          }
        });
      }
    }
    return this.ds.map((d, j) => out[j] ?? writeValues(d, this.fmts[j], this.fieldsOf[j]));
  }
}

/**
 * Records written together: add each job as it is collected (writeValuesBatch takes them all at once), then run. Not routed,
 * a job is written as it is added (writeValues, the same work in the same place); routed, the jobs go to the module in one
 * call from flat arrays (op 1120, params_batch.rs), and a job the module refuses is written by writeValues at its place.
 */
export class WriteBatch {
  private readonly flat: FlatBatch | null;

  /** `routed`: the module takes the batch when it is in use (the check runs it routed; the editor's import follows WRITE_BATCH_ROUTED). */
  constructor(routed: boolean = WRITE_BATCH_ROUTED) {
    this.flat = routed && wasm.inUse() ? new FlatBatch() : null;
  }
  /** not routed: the records as writeValues gave them, in job order */
  private readonly written: Uint8Array[] = [];

  /** Adds a job; returns its index (writeValuesBatch's order). */
  add(d: Uint8Array, fmt: FormatDef, fields: Readonly<Record<string, RecordValue>>): number {
    if (this.flat) return this.flat.add(d, fmt, fields);
    this.written.push(writeValues(d, fmt, fields));
    return this.written.length - 1;
  }

  /** The records, in job order. */
  run(): Uint8Array[] {
    return this.flat ? this.flat.run() : this.written;
  }
}

/** writeValues for each job, in order, through a WriteBatch. */
export function writeValuesBatch(jobs: readonly WriteJob[], routed: boolean = WRITE_BATCH_ROUTED): Uint8Array[] {
  const batch = new WriteBatch(routed);
  for (const job of jobs) batch.add(job.d, job.fmt, job.fields);
  return batch.run();
}

/** A text with a lone surrogate can't cross into the module (format's encoder refuses it): the TypeScript writes it. */
function crossable(v: RecordValue): boolean {
  if (typeof v !== "string") return true;
  if (!/[\uD800-\uDFFF]/.test(v)) return true;
  return /^(?:[^\uD800-\uDFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF])*$/.test(v);
}

/**
 * The input of writeValues on the module (op 1119, params_flat.rs): the record, the format's (class, offset) pairs, the indices
 * set and their values. Null when a name isn't a field or a value can't cross. Not routed: writeValues stays TypeScript
 * (the module's call costs more than the write it would replace, 2026-12-16 measurements in the commit).
 */
export function writeValuesArgs(d: Uint8Array, fmt: FormatDef, fields: Readonly<Record<string, RecordValue>>): [Uint8Array, number[], number[], RecordValue[]] | null {
  const layout = layoutOf(fmt);
  const idx: number[] = [];
  const vals: RecordValue[] = [];
  for (const key of Object.keys(fields)) {
    const i = layout.index.get(key);
    if (i === undefined || !crossable(fields[key])) return null;
    idx.push(i);
    vals.push(fields[key]);
  }
  return [d, layout.desc, idx, vals];
}

/** Whether readValues gives the record's values for `fmt` (it doesn't return null), without reading them: the same tests. */
function fitsFormat(d: Uint8Array, fmt: FormatDef): boolean {
  if (d.length < RECORD_FLAGS) return false;
  const n = u16(d, RECORD_COUNT);
  if (n !== 0 && n !== fmt.fields.length) return false;
  const at = valuesAt(d);
  for (const s of layoutOf(fmt).sized) {
    const o = at + s.off;
    if (o + s.size > d.length) return false;
    if (s.text) {
      const len = u32(d, o);
      const from = at + u32(d, o + 4);
      if (len % 2 || from + len > d.length) return false;
    }
  }
  return true;
}

/** The text a text field of `d` holds, as readValues reads it (the record must fit its format). */
function textOf(d: Uint8Array, at: number, f: FieldDef): string {
  const o = at + f.off;
  return readUtf16(d, at + u32(d, o + 4), u32(d, o));
}

export function writeValues(d: Uint8Array, fmt: FormatDef, fields: Readonly<Record<string, RecordValue>>): Uint8Array {
  const keys = Object.keys(fields);
  if (!keys.length) return d;
  const fits = fitsFormat(d, fmt);
  const at = valuesAt(d);
  const layout = layoutOf(fmt);
  const out = d.slice();
  // the new text of each text field set, by field index; the pool is rebuilt once, the others' text read from d
  let pooled: (string | undefined)[] | null = null;
  for (const field of keys) {
    const value = fields[field];
    const i = layout.index.get(field) ?? -1;
    if (!fits || i < 0) throw new Error(`no field "${field}" in this record`);
    const f = fmt.fields[i];
    const o = at + f.off;
    if (!f.kind) throw new Error(`field "${field}" can't be edited`);
    if (TEXT.has(f.kind)) {
      if (typeof value !== "string") throw new Error(`field "${field}" takes text`);
      if (!layout.allKinds) throw new Error(`field "${field}" can't be edited`);
      pooled ??= [];
      pooled[i] = value;
    } else if (REAL.has(f.kind)) {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`field "${field}" takes a number`);
      setF64(out, o, value);
    } else if (f.kind === "boolean") {
      setU16(out, o, value ? 1 : 0);
    } else {
      if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`field "${field}" takes a whole number`);
      if (f.kind === "color") setU16(out, o, value);
      else setI32(out, o, value);
    }
  }
  if (!pooled) return out;
  // the fixed part, then the pool: each text field's UTF-16 units, written into one array (encodeUtf16's bytes, unit by unit)
  const fixed = layout.fixed;
  const texts = layout.texts.map((k) => pooled![k] ?? textOf(d, at, fmt.fields[k]));
  const size = texts.reduce((n, s) => n + 2 * s.length, 0);
  const whole = new Uint8Array(at + fixed + size);
  whole.set(out.subarray(0, at + fixed));
  let next = fixed;
  layout.texts.forEach((k, j) => {
    const g = fmt.fields[k];
    const s = texts[j];
    setU32(whole, at + g.off, 2 * s.length);
    setU32(whole, at + g.off + 4, next);
    const base = at + next;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      whole[base + 2 * i] = c & 0xff;
      whole[base + 2 * i + 1] = c >>> 8;
    }
    next += 2 * s.length;
  });
  setU64(whole, 0, BigInt(whole.length));
  return whole;
}

/** Field type codes for the kinds a new field can take. */
const NEW_TYPES: Partial<Record<FieldKind, number>> = { integer: 1, boolean: 2, number: 3, text: 4, dimension: 7 };
/** a field name's most UTF-16 units: the name and its terminator fill the field's 128 bytes */
export const MAX_FIELD_NAME = 63;

/** `value` as the field kind takes it, or an error. */
function checkValue(kind: FieldKind, name: string, value: RecordValue): RecordValue {
  if (TEXT.has(kind)) {
    if (typeof value !== "string") throw new Error(`field "${name}" takes text`);
  } else if (REAL.has(kind)) {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`field "${name}" takes a number`);
  } else if (kind === "boolean") {
    if (typeof value !== "boolean") throw new Error(`field "${name}" takes true or false`);
  } else if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`field "${name}" takes a whole number`);
  return value;
}

/**
 * How many of a spec list give each name (lower-cased), and how many times each spec object is listed: what checkFieldName
 * counts, made once per list rather than once per field, which was quadratic in a format's fields.
 */
interface NameCounts {
  names: Map<string, number>;
  refs: Map<RecordFieldSpec, number>;
}

function nameCounts(specs: readonly RecordFieldSpec[]): NameCounts {
  const names = new Map<string, number>();
  const refs = new Map<RecordFieldSpec, number>();
  for (const x of specs) {
    const k = x.name.toLowerCase();
    names.set(k, (names.get(k) ?? 0) + 1);
    refs.set(x, (refs.get(x) ?? 0) + 1);
  }
  return { names, refs };
}

/** Throws unless `name` (`spec`'s, trimmed) can name a field among the specs `counts` counts. */
function checkFieldName(name: string, spec: RecordFieldSpec, counts: NameCounts): void {
  if (!name) throw new Error("every field needs a name");
  if (name.length > MAX_FIELD_NAME) throw new Error(`"${name}" is longer than ${MAX_FIELD_NAME} characters`);
  const lower = name.toLowerCase();
  // the other specs that give this name, plus `spec` itself (named `name`) wherever the list holds it
  const self = counts.refs.get(spec) ?? 0;
  const sameAsSelf = spec.name.toLowerCase() === lower ? self : 0;
  const others = (counts.names.get(lower) ?? 0) - sameAsSelf;
  if (others + self > 1) throw new Error(`two fields are named "${name}"`);
}

/** Why a new record format can't have these fields, all new, or null when it can: the checks encodeFormat makes. */
export function newFieldsProblem(specs: readonly RecordFieldSpec[]): string | null {
  try {
    const counts = nameCounts(specs);
    for (const spec of specs) {
      const name = spec.name.trim();
      checkFieldName(name, spec, counts);
      if (newType(spec.kind) === undefined) throw new Error(`a new field can't be a ${spec.kind} field`);
      checkValue(spec.kind, name, spec.value);
    }
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

/**
 * The format record `d` with its fields replaced by `specs`. A spec naming an old field (`from`)
 * keeps that field's definition, renamed; any other is a new field of its kind.
 */
export function encodeFormat(d: Uint8Array, specs: readonly RecordFieldSpec[]): Uint8Array {
  const old = readFormat(d);
  if (old.parametric) throw new Error("a plug-in's parameters can't be edited as a record format");
  if (old.fields.some((f) => !f.kind)) throw new Error("this format has a field Rodeo can't read, so it can't be edited");
  const kept = new Set<string>();
  const counts = nameCounts(specs);
  const defs: Uint8Array[] = [];
  let off = 0;
  for (const spec of specs) {
    const i = spec.from === undefined ? -1 : old.fields.findIndex((f) => f.name === spec.from);
    const f = old.fields[i];
    // a kept field keeps its whole definition, so a name it already has needn't pass the checks
    const name = f && spec.name === f.name ? spec.name : spec.name.trim();
    if (name !== f?.name) checkFieldName(name, spec, counts);
    let def: Uint8Array;
    let kind: FieldKind;
    if (spec.from !== undefined) {
      if (!f || kept.has(spec.from)) throw new Error(`no field "${spec.from}" to keep`);
      if (f.kind !== spec.kind) throw new Error(`field "${f.name}" can't change its kind`);
      kept.add(spec.from);
      def = d.slice(FIELDS_AT + i * FIELD_SIZE, FIELDS_AT + (i + 1) * FIELD_SIZE);
      kind = f.kind!;
      if (name !== f.name) {
        def.fill(0, 8);
        def.set(encodeUtf16(name), 8);
      }
    } else {
      const type = newType(spec.kind);
      if (type === undefined) throw new Error(`a new field can't be a ${spec.kind} field`);
      def = new Uint8Array(FIELD_SIZE);
      setU16(def, 0, type);
      setU16(def, 6, spec.kind === "dimension" ? 5 : 0);
      def.set(encodeUtf16(name), 8);
      kind = spec.kind;
    }
    checkValue(kind, name, spec.value);
    setU16(def, 2, off);
    defs.push(def);
    off += sizeOf(kind);
  }
  const head = d.slice(0, FIELDS_AT);
  setU16(head, FIELD_COUNT, specs.length);
  const out = concat([head, ...defs]);
  setU64(out, 0, BigInt(out.length));
  return out;
}

/** How a field of Vectorworks' type `type` holds its value; null for types Rodeo doesn't read. */
export function fieldKind(type: number): FieldKind | null {
  return kindOfType(type) ?? null;
}

/**
 * The format record `d` holding a plug-in's parameters (+0x58 = 1, flag bit 0 set, as most of the
 * demos' plug-in formats have) with these fields, each of its own type, laid out as a new data
 * field is; dimensions and coordinates take number format 5, as data dimensions do.
 */
export function encodePluginFormat(d: Uint8Array, specs: readonly PluginFieldSpec[]): Uint8Array {
  const counts = nameCounts(specs.map((s) => ({ name: s.name, kind: kindOfType(s.type) ?? "text", value: s.value })));
  const defs: Uint8Array[] = [];
  let off = 0;
  for (const spec of specs) {
    const kind = kindOfType(spec.type);
    if (!kind) throw new Error(`a plug-in parameter can't be of type ${spec.type}`);
    checkFieldName(spec.name, { name: spec.name, kind, value: spec.value }, counts);
    checkValue(kind, spec.name, spec.value);
    const def = new Uint8Array(FIELD_SIZE);
    setU16(def, 0, spec.type);
    setU16(def, 2, off);
    setU16(def, 6, kind === "dimension" ? 5 : 0);
    def.set(encodeUtf16(spec.name), 8);
    defs.push(def);
    off += sizeOf(kind);
  }
  const head = d.slice(0, FIELDS_AT);
  setU16(head, FIELD_COUNT, specs.length);
  setU16(head, FORMAT_PLUGIN, 1);
  setU16(head, FORMAT_PLUGIN + 2, u16(head, FORMAT_PLUGIN + 2) | 1);
  const out = concat([head, ...defs]);
  setU64(out, 0, BigInt(out.length));
  return out;
}

/** A plug-in's format `d` with `specs` after the fields it has. Their names are Vectorworks' own, some of them there twice. */
export function encodePluginFields(d: Uint8Array, specs: readonly PluginFieldSpec[]): Uint8Array {
  const { fields } = readFormat(d);
  let off = fields.reduce((m, f) => Math.max(m, f.off + (f.kind ? sizeOf(f.kind) : 0)), 0);
  const defs = specs.map((spec) => {
    const kind = kindOfType(spec.type);
    if (!kind) throw new Error(`a plug-in parameter can't be of type ${spec.type}`);
    const def = new Uint8Array(FIELD_SIZE);
    setU16(def, 0, spec.type);
    setU16(def, 2, off);
    setU16(def, 6, kind === "dimension" ? 5 : 0);
    def.set(encodeUtf16(spec.name), 8);
    off += sizeOf(kind);
    return def;
  });
  const out = concat([d.subarray(0, FIELDS_AT + FIELD_SIZE * fields.length), ...defs]);
  setU16(out, FIELD_COUNT, fields.length + specs.length);
  setU64(out, 0, BigInt(out.length));
  return out;
}

/**
 * A record of format `fmt` holding `values` (in field order), keeping `d`'s header and whether
 * it lists its per-field bytes. With `old` (`d`'s format) and `from` (each field's index there,
 * or −1 for a new one), a kept field starts from its old bytes, so a real keeps its spare two.
 */
export function encodeRecord(d: Uint8Array, fmt: FormatDef, values: readonly RecordValue[], old?: FormatDef, from?: readonly number[]): Uint8Array {
  if (d.length < RECORD_FLAGS) throw new Error("not a record");
  const n = u16(d, RECORD_COUNT) === 0 ? 0 : fmt.fields.length;
  const fixed = fmt.fields.reduce((m, f) => Math.max(m, f.off + sizeOf(f.kind!)), 0);
  const at = RECORD_FLAGS + n;
  const head = new Uint8Array(at + fixed);
  head.set(d.subarray(0, RECORD_COUNT));
  setU16(head, RECORD_COUNT, n);
  const pool: Uint8Array[] = [];
  let next = fixed;
  const was = old ? valuesAt(d) : 0;
  fmt.fields.forEach((f, i) => {
    const kind = f.kind!;
    const v = checkValue(kind, f.name, values[i]);
    const o = at + f.off;
    const g = old && from && from[i] >= 0 ? old.fields[from[i]] : undefined;
    if (g && was + g.off + sizeOf(kind) <= d.length) {
      head.set(d.subarray(was + g.off, was + g.off + sizeOf(kind)), o);
      // an unchanged value keeps its bytes as they were (a true stored as other than 1, say)
      const same = REAL.has(kind)
        ? f64(head, o) === v
        : kind === "boolean"
          ? (u16(head, o) !== 0) === v
          : kind === "color"
            ? u16(head, o) === v
            : !TEXT.has(kind) && i32(head, o) === v;
      if (same) return;
    }
    if (TEXT.has(kind)) {
      const s = encodeUtf16(v as string);
      setU32(head, o, s.length);
      setU32(head, o + 4, next);
      pool.push(s);
      next += s.length;
    } else if (REAL.has(kind)) setF64(head, o, v as number);
    else if (kind === "boolean") setU16(head, o, v ? 1 : 0);
    else if (kind === "color") setU16(head, o, v as number);
    else setI32(head, o, v as number);
  });
  const out = concat([head, ...pool]);
  setU64(out, 0, BigInt(out.length));
  return out;
}
