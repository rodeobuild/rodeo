// Checks writeValues on flat input (op 1119, rust/src/params_flat.rs, a probe: writeValues itself stays TypeScript) against
// writeValues (params.ts), to the bit: the same record bytes, or the module hands the call to the TypeScript (counted, not
// failed). A value from the module where the TypeScript throws is a failure. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/vwxParamsWriteWasm.check.ts </dev/null
// Made-up records (seeded, so a failure repeats): plug-in formats of every field kind this op writes, a record format
// made in a drawing, values of the right and wrong types (NaN, infinite, non-whole, text with lone surrogates, astral
// characters), fields set in several orders, unknown names, records cut short and corrupted. Ends with timings.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import type { Model } from "./model.ts";
import { openVwx } from "./index.ts";
import { encodePluginFormat, encodeRecord, fieldKind, type FormatDef, RECORD, RECORD_FORMAT, readFormat, writeValues, writeValuesArgs, writeValuesBatch, type WriteJob } from "./params.ts";
import type { RecordValue } from "./types.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not load");

const WRITE_VALUES = 1119;
const WRITE_BATCH = 1120;
let failures = 0;
let compared = 0;
let handed = 0;
let modelled = 0;
let skipped = 0;
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 15) shown.push(what);
}

/** Runs `fn`, giving its value or its error's message. */
function outcome(fn: () => unknown): { ok: true; value: unknown } | { ok: false; message: string } {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** The module's writeValues on `args` (op 1119) against the TypeScript's `ts()`: the same bytes, or a hand-off. */
function same(args: unknown[] | null, ts: () => unknown, label: string): void {
  compared++;
  const want = outcome(ts);
  if (!args) {
    // a name that isn't a field, or a text the module can't take: the TypeScript writes it, the module is never asked
    skipped++;
    return;
  }
  let rust: { ok: true; value: unknown } | { ok: false; message: string };
  try {
    rust = { ok: true, value: wasm.strict(WRITE_VALUES, args) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    rust = { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  modelled++;
  if (!rust.ok) {
    fail(`${label}: the module threw ${rust.message}`);
    return;
  }
  if (!want.ok) {
    fail(`${label}: the module gave a value where the TypeScript threw ${want.message}`);
    return;
  }
  const diff = differ(rust.value, want.value);
  if (diff) fail(`${label}: ${diff}`);
}

class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(a: number, b: number): number {
    return Math.floor(a + (b - a + 1) * this.next());
  }
  pick<T>(xs: readonly T[]): T {
    return xs[this.int(0, xs.length - 1)];
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

const TEXTS = ["", "a", "Entrance door", "ñandú", "日本語の名前", "emoji 🚪 here", "x".repeat(70), "Straße ΣΊΣΥΦΟΣ", "\u0000mid", "lone \uD800 surrogate", "\uDC00"];
const REALS = [NaN, Infinity, -Infinity, 0, -0, 1e300, -1e300, 1e-300, 2.5, -7.25];
const WHOLES = [0, -1, 65535, 65536, 2 ** 31, -(2 ** 31) - 5, 2 ** 40 + 0.5, 3, -12];

/** A value for a field of `kind`, mostly right, sometimes of the wrong type. */
function valueFor(r: Rng, kind: string): RecordValue {
  const wrong: RecordValue = r.pick<RecordValue>(["text", 3, true, false, NaN, 1.5, undefined as unknown as RecordValue]);
  if (r.chance(0.05)) return wrong;
  if (kind === "text" || kind === "choice" || kind === "class" || kind === "layer") return r.pick(TEXTS);
  if (kind === "boolean") return r.chance(0.5);
  if (kind === "number" || kind === "dimension" || kind === "angle" || kind === "area" || kind === "volume") {
    return r.chance(0.15) ? r.pick(REALS) : Math.round(r.next() * 1e6) / 1000 - 300;
  }
  return r.chance(0.15) ? r.pick(WHOLES) : r.int(-1000, 1000);
}

/** Bytes changed: a few bytes set to odd values, or the record cut short. */
function mutate(r: Rng, d: Uint8Array): Uint8Array {
  if (r.chance(0.1)) return d.slice(0, r.int(0, d.length));
  const out = d.slice();
  const edits = r.int(1, 4);
  for (let e = 0; e < edits; e++) out[r.int(0, out.length - 1)] = r.int(0, 255);
  return out;
}

// the drawing's record formats (a text, integer, boolean and real fields, and a dimension) and a plug-in's (every kind)
const s = openVwx(blankDrawing("mm"));
const model = s.doc as Model;
const made = s.createRecordFormat("Params write check", [
  { name: "Name", kind: "text", value: "door" },
  { name: "Count", kind: "integer", value: 2 },
  { name: "Note", kind: "text", value: "" },
  { name: "Width", kind: "number", value: 0.9 },
  { name: "Shown", kind: "boolean", value: true },
  { name: "Height", kind: "dimension", value: 2100 },
  { name: "Tag", kind: "text", value: "D-01" },
]);
const madeFmt = model.formatDef(made) as FormatDef;
const madeFormat = model.recs.find((x) => x.type === RECORD_FORMAT && x.nameIndex === made)?.data;
const madeDefaults = model.recs.find((x) => x.type === RECORD_FORMAT && x.nameIndex === made)?.children.find((c) => c.type === RECORD)?.data;
if (!madeFmt || !madeFormat || !madeDefaults) throw new Error("no format made");

const PLUGIN_TYPES = [1, 2, 3, 4, 7, 8, 9, 10, 11, 14, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30];
/** a default value a field of `type` takes (encodePluginFormat checks it against the kind) */
const defaultFor = (type: number): RecordValue => {
  const kind = fieldKind(type);
  if (kind === "text" || kind === "choice" || kind === "class" || kind === "layer") return "t";
  if (kind === "boolean") return true;
  if (kind === "number" || kind === "dimension" || kind === "angle" || kind === "area" || kind === "volume") return 1.5;
  return 1;
};
const pluginFormat = encodePluginFormat(madeFormat, PLUGIN_TYPES.map((type, i) => ({ name: `F${i}`, type, value: defaultFor(type) })));
const plug = readFormat(pluginFormat);
const plugDefaults = encodeRecord(madeDefaults, plug, PLUGIN_TYPES.map((type) => defaultFor(type)));

// one known-good record: each format's own defaults
const formats: { name: string; fmt: FormatDef; d: Uint8Array }[] = [
  { name: "made", fmt: madeFmt, d: madeDefaults },
  { name: "plugin", fmt: plug, d: plugDefaults },
];

const r = new Rng(20261215);
const t0 = performance.now();
const N = 4000;
for (let k = 0; k < N; k++) {
  const f = r.pick(formats);
  const d = r.chance(0.15) ? mutate(r, f.d) : f.d;
  const names = f.fmt.fields.map((x) => x.name);
  const count = r.int(1, 3);
  const fields: Record<string, RecordValue> = {};
  for (let j = 0; j < count; j++) {
    const field = r.chance(0.03) ? "NoSuchField" : r.pick(names);
    const spec = f.fmt.fields.find((x) => x.name === field);
    fields[field] = valueFor(r, spec ? (spec.kind ?? "integer") : "integer");
  }
  const label = `${f.name} #${k} ${JSON.stringify(Object.keys(fields))}`;
  same(writeValuesArgs(d, f.fmt, fields), () => writeValues(d, f.fmt, fields), label);
}

// every field of each format set alone, to every kind of value, on the good record and cut at each length
for (const f of formats) {
  for (const spec of f.fmt.fields) {
    for (const v of [...TEXTS, ...REALS, ...WHOLES, true, false, "x"] as RecordValue[]) {
      const fields = { [spec.name]: v };
      const label = `${f.name} ${spec.name}=${String(v)}`;
      same(writeValuesArgs(f.d, f.fmt, fields), () => writeValues(f.d, f.fmt, fields), label);
    }
  }
  for (let cut = 0; cut <= f.d.length; cut++) {
    const d = f.d.slice(0, cut);
    const fields = { [f.fmt.fields[0].name]: f.fmt.fields[0].kind === "text" ? "cut" : 5 } as Record<string, RecordValue>;
    same(writeValuesArgs(d, f.fmt, fields), () => writeValues(d, f.fmt, fields), `${f.name} cut at ${cut}`);
  }
}

// the batch (writeValuesBatch, op 1120): the same bytes as writeValues job by job, in batches of 50 so a record the module
// refuses sits among others. A job the TypeScript throws on is left out (a batch throws as a whole, so it can't be isolated).
{
  const rb = new Rng(7);
  const jobs: WriteJob[] = [];
  let thrown = 0;
  // the module's answers to op 1120: the records it wrote (a length of 0 or more), counted as they come back
  const w = wasm as unknown as { call: (op: number, input: unknown) => unknown };
  const realCall = w.call;
  let answered = 0;
  w.call = (op: number, input: unknown): unknown => {
    const got = realCall(op, input);
    if (op === WRITE_BATCH && Array.isArray(got)) {
      const sizes = got[1] as ArrayLike<number>;
      for (let k = 0; k < sizes.length; k++) if (sizes[k] >= 0) answered++;
    }
    return got;
  };
  for (let k = 0; k < 3000; k++) {
    const f = rb.pick(formats);
    const d = rb.chance(0.15) ? mutate(rb, f.d) : f.d;
    const names = f.fmt.fields.map((x) => x.name);
    const fields: Record<string, RecordValue> = {};
    for (let j = 0; j < rb.int(1, 3); j++) {
      const field = rb.chance(0.03) ? "NoSuchField" : rb.pick(names);
      const spec = f.fmt.fields.find((x) => x.name === field);
      fields[field] = valueFor(rb, spec ? (spec.kind ?? "integer") : "integer");
    }
    if (outcome(() => writeValues(d, f.fmt, fields)).ok) jobs.push({ d, fmt: f.fmt, fields });
    else thrown++;
  }
  // the module's batch (routed) and the TypeScript's (not routed, the editor's default): both give writeValues' bytes
  for (const routed of [true, false]) {
    const answeredBefore = answered;
    for (let s0 = 0; s0 < jobs.length; s0 += 50) {
      const part = jobs.slice(s0, s0 + 50);
      const got = writeValuesBatch(part, routed);
      part.forEach((job, j) => {
        compared++;
        const want = writeValues(job.d, job.fmt, job.fields);
        const diff = differ(got[j], want);
        if (diff) fail(`batch (routed ${routed}) ${s0 + j}: ${diff} (fields ${JSON.stringify(job.fields, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v))}; record ${job.d.length} bytes, count ${job.d[0x2c] ?? "?"}; format ${job.fmt.fields.length} fields; got ${got[j]?.length} want ${want.length})`);
        else modelled++;
      });
    }
    if (routed && answered === answeredBefore) fail("batch: the module answered no record in the routed batch");
    console.log(`batch (routed ${routed}): ${jobs.length} jobs in batches of 50, ${thrown} left out (the TypeScript throws on them), the module wrote ${answered - answeredBefore} records`);
  }
  w.call = realCall;
}

// timings: three fields of a plug-in record written, in TypeScript (writeValues) and by the module's call (op 1119)
const fmt = plug;
const d0 = plugDefaults;
const fields = { F0: 3, F2: 2.5, F3: "a text that is longer than the default" } as Record<string, RecordValue>;
const args = writeValuesArgs(d0, fmt, fields)!;
const reps = 4000;
const ms = (fn: () => void): number => {
  const t = performance.now();
  for (let i = 0; i < reps; i++) fn();
  return performance.now() - t;
};
ms(() => writeValues(d0, fmt, fields));
const tsMs = ms(() => writeValues(d0, fmt, fields));
ms(() => wasm.call(WRITE_VALUES, args));
const moduleMs = ms(() => wasm.call(WRITE_VALUES, args));

console.log(`${compared} comparisons: ${modelled} answered by the module, ${handed} handed to the TypeScript, ${skipped} never asked (a name that isn't a field, or a lone surrogate)`);
console.log(`${reps} writes of a ${d0.length}-byte plug-in record: TypeScript ${tsMs.toFixed(1)} ms, module call ${moduleMs.toFixed(1)} ms (${((performance.now() - t0) / 1000).toFixed(1)} s in all)`);
for (const x of shown) console.log("FAIL", x);
console.log(failures ? `${failures} FAILED` : "ok");
process.exit(failures ? 1 : 0);
