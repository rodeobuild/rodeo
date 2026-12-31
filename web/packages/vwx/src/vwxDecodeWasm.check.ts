// Checks the drawable records' decoders in vwx.wasm (slice 5: the probe operations 160 to 219, rust/src/decode.rs)
// against the TypeScript, to the bit, with errors compared by message. Run from web/:
//   npx tsx packages/vwx/src/vwxDecodeWasm.check.ts </dev/null
// Made-up records (seeded, so a failure repeats): every field kind, text in and out of the pool, NaN and infinite
// reals, records cut short at every length, counts and offsets corrupted, and whole formats built and rebuilt. Then the
// records of every VWX_STRIDE-th public sample (default 5; VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx,
// recursively). A trap fails; a hand-off to the TypeScript (to_typescript) is counted, not failed. Ends with timings.
// `npx tsx scripts/rust.ts check` makes sure vwx.wasm was built from the Rust as it is.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import type { Model } from "./model.ts";
import { openVwx } from "./index.ts";
import {
  encodeFormat,
  encodePluginFormat,
  encodeRecord,
  fieldKind,
  type FormatDef,
  newFieldsProblem,
  RECORD,
  RECORD_FORMAT,
  readFormat,
  readValues,
  recordFormat,
  writeValue,
  writeValues,
} from "./params.ts";
import type { RecordFieldSpec, RecordValue, TexturePartChange } from "./types.ts";
import {
  addTexturePartTo,
  facePartOf,
  holdsParts,
  isTextureDict,
  type NewPart,
  newPartsOf,
  newTextureDict,
  newUvMapDict,
  newUvTextureDict,
  partLike,
  partName,
  readTextureParts,
  rebuildsExactly,
  removeTexturePartFrom,
  tailValues,
  writeTexturePart,
} from "./texmap.ts";
import { nurbsCurvePoints, nurbsPlanPoints, readNurbsCurves } from "./vwxNurbs.ts";
import { anyHeld, chunkSum, HOLD_MIN, heldPart, holdPlan, mimeName, tokenOf } from "./held.ts";
import { wasm } from "./wasm.ts";
import type { Rec } from "./records.ts";
import {
  arcBounds,
  bboxOfPoints,
  cachedTextPlacement,
  circumradius,
  cubicControls,
  decodeShape,
  filletArcs,
  isOnSheetTagData,
  isViewportAnnotations,
  isViewportCrop,
  lightAim,
  modelGroupPlan,
  onViewportSheet,
  polylineOutline,
  readRectFrame,
  readTextFrame,
  readWall,
  rectCorners,
  rectFrameIn,
  rectFrameOf,
  roundedRectPoints,
  staleRectBounds,
  standsUp,
  textBaselines,
  textCorners,
  textTop,
  viewportDrawOrder,
  viewportDrawsCache,
  viewportEntryAt,
  viewportGroupDrawn,
  viewportIsPlan,
  viewportListAt,
  viewportLists,
  viewportScale,
  viewportScaleAt,
} from "./geometry.ts";
import type { Pt, Shape } from "./types.ts";
import { encodeUtf16 } from "./bytes.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

let failures = 0;
let compared = 0;
const handed = new Map<number, number>();
const shown: string[] = [];
const timings: string[] = [];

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

/**
 * The module's result for `op` on `input` against the TypeScript's `ts()`: the same value to the bit (differ), or the
 * same error message. A hand-off is counted.
 */
function same(op: number, input: unknown[], ts: () => unknown, label: string): void {
  compared++;
  if (compared % 2000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  let rust: { ok: true; value: unknown } | { ok: false; message: string };
  try {
    rust = { ok: true, value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed.set(op, (handed.get(op) ?? 0) + 1);
      return;
    }
    rust = { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  const want = outcome(ts);
  if (rust.ok !== want.ok) {
    fail(`${label}: ${rust.ok ? "the module gave a value" : `the module threw ${rust.message}`}; the TypeScript ${want.ok ? "gave a value" : `threw ${want.message}`}`);
    return;
  }
  if (!rust.ok && !want.ok) {
    if (rust.message !== want.message) fail(`${label}: the module threw "${rust.message}", the TypeScript "${want.message}"`);
    return;
  }
  if (rust.ok && want.ok) {
    const d = differ(rust.value, want.value);
    if (d) {
      fail(`${label}: ${d}`);
      if (process.env.DECODE_DEBUG) console.log("DEBUG", label, JSON.stringify(input, (_k, v) => (v instanceof Uint8Array ? `bytes ${Array.from(v).join(",")}` : v)));
    }
  }
}

// ---- seeded made-up inputs -------------------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failure's seed reproduces it. */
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
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  pick<T>(xs: readonly T[]): T {
    return xs[this.int(0, xs.length - 1)]!;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

const TEXTS = ["", "a", "Entrance door", "ñandú", "日本語の名前", "emoji 🚪 here", "x".repeat(70), "Straße ΣΊΣΥΦΟΣ", "İstanbul", "\u0000mid"];
const NAMES = ["Name", "name", "NAME", "Count", "Width", "Shown", "Tag", "Ünïcode", "", " padded ", "x".repeat(63), "x".repeat(64), "ΣΊΣΥΦΟΣ", "σίσυφος"];
const SPECIAL_REALS = [NaN, Infinity, -Infinity, 0, -0, 1e300, -1e300, 1e-300, 2.5];
const NEW_KINDS: RecordFieldSpec["kind"][] = ["integer", "boolean", "number", "text", "dimension"];
const TYPE_CODES = [1, 2, 3, 4, 7, 8, 9, 10, 11, 14, 16, 18, 19, 20, 21, 22, 23, 28, 29, 30, 5, 0, 65535, 24, 27];

function valueFor(r: Rng, kind: string): RecordValue {
  if (kind === "text" || kind === "choice" || kind === "class" || kind === "layer") return r.pick(TEXTS);
  if (kind === "boolean") return r.chance(0.5);
  if (kind === "number" || kind === "dimension" || kind === "angle" || kind === "area" || kind === "volume") {
    return r.chance(0.1) ? r.pick(SPECIAL_REALS.filter((x) => Number.isFinite(x))) : Math.round(r.next() * 1e6) / 1000 - 300;
  }
  return r.chance(0.1) ? r.pick([0, -1, 65535, 65536, 2 ** 31, -(2 ** 31) - 5]) : r.int(-1000, 1000);
}

/** Bytes changed: a few bytes set to odd values, a count or an offset given a huge value, or the record cut short. */
function mutate(r: Rng, d: Uint8Array): Uint8Array {
  let out = d.slice();
  const edits = r.int(1, 4);
  for (let k = 0; k < edits; k++) {
    if (!out.length) break;
    const at = r.int(0, out.length - 1);
    const what = r.next();
    if (what < 0.35) out[at] = r.int(0, 255);
    else if (what < 0.55 && at + 2 <= out.length) out.set([0xff, 0xff], at);
    else if (what < 0.7 && at + 4 <= out.length) new DataView(out.buffer).setUint32(at, r.pick([0, 1, 2, 7, 0x7fffffff, 0xffffffff]), true);
    else if (what < 0.85 && at + 8 <= out.length) new DataView(out.buffer).setFloat64(at, r.pick(SPECIAL_REALS), true);
    else out = out.slice(0, at);
  }
  return out;
}

// ---- the sample records ----------------------------------------------------------------------------------------------

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 5));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

/** Every record of a model, the children too, in tree order. */
function allRecs(recs: readonly Rec[], out: Rec[] = []): Rec[] {
  for (const r of recs) {
    out.push(r);
    allRecs(r.children, out);
  }
  return out;
}

const files = walk(sampleDir).filter((_, i) => i % stride === 0);
let samplesRead = 0;
let recordsSeen = 0;
let largest: { file: string; size: number; bytes: Uint8Array } | null = null;
const sampleModels: Model[] = [];

for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  if (!largest || bytes.length > largest.size) largest = { file, size: bytes.length, bytes };
  let doc: Model;
  try {
    doc = openVwx(bytes, file.split("/").pop()).doc as Model;
  } catch {
    continue;
  }
  samplesRead++;
  sampleModels.push(doc);
}

// ---- params.ts: record formats (47) and record data (48) -------------------------------------------------------------

function paramsChecks(): void {
  const label = (what: string, file = "made-up") => `${file} ${what}`;
  const s = openVwx(blankDrawing("mm"));
  const format = s.createRecordFormat("Values check", [
    { name: "Name", kind: "text", value: "door" },
    { name: "Count", kind: "integer", value: 2 },
    { name: "Note", kind: "text", value: "" },
    { name: "Width", kind: "number", value: 0.9 },
    { name: "Shown", kind: "boolean", value: true },
    { name: "Height", kind: "dimension", value: 2100 },
    { name: "Tag", kind: "text", value: "D-01" },
  ]);
  const model = s.doc as Model;
  const fmt = model.formatDef(format) as FormatDef;
  const defaults = model.recs.find((r) => r.type === RECORD_FORMAT && r.nameIndex === format)?.children.find((c) => c.type === RECORD)?.data;
  const formatData = model.recs.find((r) => r.type === RECORD_FORMAT && r.nameIndex === format)?.data;
  if (!fmt || !defaults || !formatData) throw new Error("no format made");
  const r = new Rng(20261211);
  const t = performance.now();
  // a plug-in's format (colour and integer fields, which a new record format can't take) and its record data
  const pluginFormat = encodePluginFormat(formatData, [
    { name: "Colour", type: 28, value: 7 },
    { name: "Id", type: 1, value: 4 },
    { name: "Size", type: 7, value: 12.5 },
    { name: "Label", type: 4, value: "plug" },
  ]);
  const pfmt = readFormat(pluginFormat);
  const pdefaults = encodeRecord(defaults, pfmt, [7, 4, 12.5, "plug"]);
  same(160, [pluginFormat], () => readFormat(pluginFormat), label("readFormat plug-in"));
  same(162, [pdefaults, pfmt], () => readValues(pdefaults, pfmt), label("readValues plug-in"));
  for (let k = 0; k < 300; k++) {
    const d = mutate(r, pdefaults);
    same(162, [d, pfmt], () => readValues(d, pfmt), label(`readValues plug-in mutated ${k}`));
    const field = r.pick(pfmt.fields.map((f) => f.name));
    const value = valueFor(r, pfmt.fields.find((f) => f.name === field)?.kind ?? "integer");
    same(163, [d, pfmt, field, value], () => writeValue(d, pfmt, field, value), label(`writeValue plug-in ${field} ${k}`));
    same(164, [d, pfmt, { [field]: value, Id: 9 }], () => writeValues(d, pfmt, { [field]: value, Id: 9 }), label(`writeValues plug-in ${k}`));
  }

  // readFormat and recordFormat on formats and records cut at every length, and corrupted
  for (const base of [formatData, defaults]) {
    for (let cut = 0; cut <= base.length; cut++) {
      const d = base.slice(0, cut);
      same(160, [d], () => readFormat(d), label(`readFormat cut ${cut}`));
      same(161, [d], () => recordFormat(d), label(`recordFormat cut ${cut}`));
    }
  }
  for (let k = 0; k < 600; k++) {
    const d = mutate(r, r.chance(0.5) ? formatData : defaults);
    same(160, [d], () => readFormat(d), label(`readFormat mutated ${k}`));
    same(161, [d], () => recordFormat(d), label(`recordFormat mutated ${k}`));
  }

  // readValues, writeValue, writeValues and encodeRecord on records of this format
  for (let k = 0; k < 1500; k++) {
    const start = k % 3 === 0 ? defaults : mutate(r, defaults);
    same(162, [start, fmt], () => readValues(start, fmt), label(`readValues ${k}`));
    const field = r.pick(fmt.fields.map((f) => f.name).concat(["Nope"]));
    const spec = fmt.fields.find((f) => f.name === field);
    const value = r.chance(0.1) ? r.pick([undefined, null, [1], 3.5, NaN] as unknown as RecordValue[]) : valueFor(r, spec?.kind ?? "integer");
    same(163, [start, fmt, field, value], () => writeValue(start, fmt, field, value), label(`writeValue ${field} ${k}`));
    const fields: Record<string, RecordValue> = {};
    for (const f of fmt.fields) if (r.chance(0.5)) fields[f.name] = valueFor(r, f.kind ?? "integer");
    if (r.chance(0.2)) fields[r.pick(NAMES)] = r.pick(TEXTS);
    same(164, [start, fmt, fields], () => writeValues(start, fmt, fields), label(`writeValues ${k}`));
    const vals = readValues(start, fmt)?.map((v) => v.value) ?? fmt.fields.map(() => 0);
    const values = vals.map((v, i) => (r.chance(0.1) ? valueFor(r, fmt.fields[i]?.kind ?? "integer") : v)) as RecordValue[];
    const from = r.chance(0.5) ? fmt.fields.map((_, i) => (r.chance(0.2) ? -1 : i)) : undefined;
    same(169, [start, fmt, values, undefined, undefined], () => encodeRecord(start, fmt, values), label(`encodeRecord ${k}`));
    if (from) same(169, [start, fmt, values, fmt, from], () => encodeRecord(start, fmt, values, fmt, from), label(`encodeRecord kept ${k}`));
  }

  // newFieldsProblem and encodeFormat on made-up field specs, and fieldKind
  for (let k = 0; k < 900; k++) {
    const n = r.int(0, 7);
    const specs: RecordFieldSpec[] = [];
    for (let j = 0; j < n; j++) {
      const kind = r.chance(0.1) ? r.pick(["constructor", "toString", "image"] as unknown as RecordFieldSpec["kind"][]) : r.pick(NEW_KINDS);
      const spec: RecordFieldSpec = { name: r.pick(NAMES), kind, value: valueFor(r, kind) };
      if (r.chance(0.3) && fmt.fields.length) spec.from = r.pick(fmt.fields.map((f) => f.name).concat(["Gone"]));
      if (r.chance(0.1)) spec.value = r.pick([undefined, 1.5, "x"] as unknown as RecordValue[]);
      specs.push(spec);
    }
    same(165, [specs], () => newFieldsProblem(specs), label(`newFieldsProblem ${k}`));
    const base = k % 2 ? formatData : defaults;
    same(166, [base, specs], () => encodeFormat(base, specs), label(`encodeFormat ${k}`));
    const cut = mutate(r, base);
    same(166, [cut, specs], () => encodeFormat(cut, specs), label(`encodeFormat cut ${k}`));
  }
  for (const type of [...TYPE_CODES, "constructor", "1", 1.5, undefined, null, true]) {
    same(167, [type], () => fieldKind(type as number), label(`fieldKind ${String(type)}`));
  }

  // encodePluginFormat: plug-in types, a text type, an inherited name, duplicates
  for (let k = 0; k < 500; k++) {
    const n = r.int(0, 5);
    const specs: { name: string; type: number; value: RecordValue }[] = [];
    for (let j = 0; j < n; j++) {
      const type = r.chance(0.1) ? (r.pick(["constructor", "1", "x"] as unknown as number[]) as number) : r.pick(TYPE_CODES);
      specs.push({ name: r.pick(NAMES), type, value: valueFor(r, "integer") });
    }
    same(168, [formatData, specs], () => encodePluginFormat(formatData, specs), label(`encodePluginFormat ${k}`));
  }
  timings.push(`params made-up ${((performance.now() - t) / 1000).toFixed(1)} s`);
}

paramsChecks();

// The sample records: every format and record of each public sample, its records read and written.
{
  const t = performance.now();
  const r = new Rng(47);
  let formatsSeen = 0;
  let recordsRead = 0;
  for (const doc of sampleModels) {
    const recs = allRecs(doc.recs);
    recordsSeen += recs.length;
    const formats = new Map<number, FormatDef>();
    for (const rec of recs) {
      if (rec.type === RECORD_FORMAT) {
        formatsSeen++;
        same(160, [rec.data], () => readFormat(rec.data), `sample format ${rec.nameIndex}`);
        same(161, [rec.data], () => recordFormat(rec.data), `sample format ${rec.nameIndex} ref`);
        if (rec.nameIndex) formats.set(rec.nameIndex, readFormat(rec.data));
      }
    }
    for (const rec of recs) {
      if (rec.type !== RECORD) continue;
      const fmt = formats.get(recordFormat(rec.data));
      if (!fmt) continue;
      recordsRead++;
      same(162, [rec.data, fmt], () => readValues(rec.data, fmt), `sample record ${rec.index}`);
      const vals = readValues(rec.data, fmt);
      if (vals) {
        const values = vals.map((v) => v.value);
        same(169, [rec.data, fmt, values, fmt, fmt.fields.map((_, i) => i)], () => encodeRecord(rec.data, fmt, values, fmt, fmt.fields.map((_, i) => i)), `sample encodeRecord ${rec.index}`);
      }
      const f = r.pick(fmt.fields);
      if (f) {
        const v = valueFor(r, f.kind ?? "integer");
        same(163, [rec.data, fmt, f.name, v], () => writeValue(rec.data, fmt, f.name, v), `sample writeValue ${rec.index} ${f.name}`);
      }
      // a truncated copy of the sample record: the short reads must fail alike
      const cut = rec.data.slice(0, r.int(0, rec.data.length));
      same(162, [cut, fmt], () => readValues(cut, fmt), `sample record cut ${rec.index}`);
    }
  }
  timings.push(`params samples: ${formatsSeen} formats, ${recordsRead} records, ${((performance.now() - t) / 1000).toFixed(1)} s`);
}

console.log(`params: checked (${compared} comparisons so far, ${failures} failures)`);

// ---- report ----------------------------------------------------------------------------------------------------------

// ---- texmap.ts: an object's texture settings (the TDMD aux record) ----------------------------------------------------

const OWNERS = [1, 24, 34, 38, 40, 68, 71, 84, 113];
const PART_IDS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 1000, 0, -1, 2];

function texmapChecks(): void {
  const label = (what: string, file = "made-up") => `${file} ${what}`;
  const r = new Rng(7777);
  const t = performance.now();
  const TEXTURES = [0, -1, 1, 5, 12, 300, -5, 2.5];

  // partName, newPartsOf and isTextureDict on the values that matter
  for (let k = 0; k < 800; k++) {
    const part = r.pick([...PART_IDS, 2.5, NaN]);
    const owner = r.pick(OWNERS.concat([0, 999]));
    const comp = r.pick([0, 1, 2, 5]);
    same(171, [part, owner, comp], () => partName(part, owner, comp), label(`partName ${part} ${owner} ${comp}`));
    same(171, [part, owner], () => partName(part, owner), label(`partName no component ${part} ${owner}`));
    const usual = { flag: r.int(0, 255), mapping: r.int(0, 8) };
    const texture = r.pick(TEXTURES);
    same(170, [owner, texture, usual], () => newPartsOf(owner, texture, usual), label(`newPartsOf ${owner} ${texture}`));
  }
  for (const data of [new Uint8Array(0x60), new Uint8Array(200).fill(0x54)]) {
    for (const ty of [76, 77]) same(172, [ty, data], () => isTextureDict({ type: ty, data } as unknown as Rec), label(`isTextureDict ${ty}`));
  }

  // made-up dictionaries, built by the TypeScript
  const dicts: Uint8Array[] = [];
  for (let k = 0; k < 120; k++) {
    const n = r.int(0, 4);
    const parts: NewPart[] = [];
    for (let j = 0; j < n; j++) parts.push({ part: r.pick(PART_IDS), texture: r.pick(TEXTURES), flag: r.int(0, 255), mapping: r.int(0, 7) });
    const tail = r.chance(0.8) ? [r.pick([0, 1, 5])] : [];
    const place = r.chance(0.5) ? parts.map(() => (r.chance(0.7) ? [r.range(-5, 5), 1, 2, 2, 0.5, 1000] : undefined)) : undefined;
    const axes = r.chance(0.5) ? parts.map(() => (r.chance(0.7) ? [1, 0, 0, 0, 1, 0, 0, 0, 1, 3, 4, 5] : undefined)) : undefined;
    dicts.push(newTextureDict(parts, tail, place as number[][] | undefined, axes as number[][] | undefined));
  }
  dicts.push(newUvTextureDict(12));
  for (let k = 0; k < 30; k++) {
    const faces = r.pick([0, 1, 2, 3, 1.5, 0.25, -1]);
    const normals = Array.from({ length: r.int(0, 6) }, () => r.pick([0, 1, -1, 0.5, NaN]));
    const uvs = Array.from({ length: r.int(0, 6) }, () => r.range(-1, 1));
    same(184, [normals, uvs, faces], () => newUvMapDict(normals, uvs, faces), label(`newUvMapDict ${faces}`));
  }
  same(183, [12], () => newUvTextureDict(12), label("newUvTextureDict"));

  for (const d of dicts) {
    // the record cut at every length, and mutated
    for (let cut = 0; cut <= d.length; cut++) {
      const c = d.slice(0, cut);
      same(179, [c], () => rebuildsExactly(c), label(`rebuildsExactly cut ${cut}`));
      same(174, [c], () => holdsParts(c), label(`holdsParts cut ${cut}`));
      same(175, [c], () => partLike(c), label(`partLike cut ${cut}`));
      same(177, [c], () => tailValues(c), label(`tailValues cut ${cut}`));
      same(173, [c, 40], () => readTextureParts(c, 40), label(`readTextureParts cut ${cut}`));
    }
    for (let k = 0; k < 40; k++) {
      const m = mutate(r, d);
      same(179, [m], () => rebuildsExactly(m), label("rebuildsExactly mutated"));
      same(173, [m, r.pick(OWNERS)], () => readTextureParts(m, 68), label("readTextureParts mutated"));
      same(175, [m], () => partLike(m), label("partLike mutated"));
      const part = r.pick(PART_IDS);
      same(180, [m, part], () => addTexturePartTo(m, part), label(`addTexturePartTo mutated ${part}`));
      same(181, [m, part], () => removeTexturePartFrom(m, part), label(`removeTexturePartFrom mutated ${part}`));
    }
    for (const part of PART_IDS) {
      same(180, [d, part], () => addTexturePartTo(d, part), label(`addTexturePartTo ${part}`));
      same(181, [d, part], () => removeTexturePartFrom(d, part), label(`removeTexturePartFrom ${part}`));
    }
    same(179, [d], () => rebuildsExactly(d), label("rebuildsExactly"));
    same(173, [d, 76], () => readTextureParts(d, 76), label("readTextureParts"));
    same(174, [d], () => holdsParts(d), label("holdsParts"));
    same(175, [d], () => partLike(d), label("partLike"));
    same(177, [d], () => tailValues(d), label("tailValues"));
    // writeTexturePart: the record changed in place, and the flag that says whether the part is there
    for (let k = 0; k < 25; k++) {
      const change: { -readonly [K in keyof TexturePartChange]: TexturePartChange[K] } = {};
      if (r.chance(0.5)) change.texture = r.pick([0, -1, 7, 2.5, NaN]);
      if (r.chance(0.4)) change.offsetU = r.range(-10, 10);
      if (r.chance(0.3)) change.offsetV = r.pick([NaN, 0.5]);
      if (r.chance(0.3)) change.scale = r.range(0.1, 3);
      if (r.chance(0.3)) change.rotation = r.range(-180, 180);
      if (r.chance(0.2)) change.radius = r.range(0, 1000);
      if (r.chance(0.4)) change.mapType = r.pick(["plane", "autoPlane", "sphere", "cylinder", "perimeter", "surfaceUV", "imported", "shader"]) as TexturePartChange["mapType"];
      if (r.chance(0.3)) change.flip = r.chance(0.5);
      if (r.chance(0.3)) change.repeatH = r.chance(0.5);
      if (r.chance(0.2)) change.repeatV = r.chance(0.5);
      if (r.chance(0.2)) change.longestEdge = r.chance(0.5);
      if (r.chance(0.2)) change.worldZ = r.chance(0.5);
      if (r.chance(0.2)) change.worldOrigin = r.chance(0.5);
      if (r.chance(0.15)) change.axes = r.chance(0.8) ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : [1, 2];
      if (r.chance(0.15)) change.origin = r.chance(0.8) ? [1, 2, 3] : [4];
      const part = r.chance(0.8) ? r.pick(PART_IDS) : 999;
      const target = k % 3 === 0 ? mutate(r, d) : d;
      same(176, [target, part, change], () => {
        const c = target.slice();
        const ret = writeTexturePart(c, part, change);
        return { ret, bytes: c };
      }, label(`writeTexturePart ${part} ${k}`));
    }
    // facePartOf on the record as an extrude's, a wall's and a mesh's
    for (const type of [24, 34, 38, 68, 40]) {
      for (let k = 0; k < 12; k++) {
        const normal: [number, number, number] = [r.pick([0, 1, -1, 0.5, NaN, 1e300]), r.pick([0, 1, -1, 0.1]), r.pick([0, 1, -1, 0.0009])];
        same(182, [type, d, normal], () => facePartOf(type, d, normal), label(`facePartOf ${type}`));
      }
    }
  }
  same(182, [24, new Uint8Array(20), [0, 0, 1]], () => facePartOf(24, new Uint8Array(20), [0, 0, 1]), label("facePartOf short"));
  timings.push(`texmap made-up: ${((performance.now() - t) / 1000).toFixed(1)} s`);
}

texmapChecks();

// The sample texture records: every settings record of each public sample, read and rewritten.
{
  const t = performance.now();
  const r = new Rng(76);
  let records = 0;
  for (const doc of sampleModels) {
    for (const rec of allRecs(doc.recs)) {
      if (!isTextureDict(rec)) continue;
      records++;
      const owner = rec.parent?.type ?? 0;
      const d = rec.data;
      same(179, [d], () => rebuildsExactly(d), `sample rebuildsExactly ${rec.index}`);
      same(173, [d, owner], () => readTextureParts(d, owner), `sample readTextureParts ${rec.index}`);
      same(174, [d], () => holdsParts(d), `sample holdsParts ${rec.index}`);
      same(175, [d], () => partLike(d), `sample partLike ${rec.index}`);
      same(177, [d], () => tailValues(d), `sample tailValues ${rec.index}`);
      const part = r.pick([3, 4, 5, 6, 7]);
      same(180, [d, part], () => addTexturePartTo(d, part), `sample addTexturePartTo ${rec.index}`);
      same(181, [d, part], () => removeTexturePartFrom(d, part), `sample removeTexturePartFrom ${rec.index}`);
      const change: TexturePartChange = { offsetU: 3, mapType: "autoPlane", flip: true, rotation: 45 };
      same(176, [d, part, change], () => {
        const c = d.slice();
        const ret = writeTexturePart(c, part, change);
        return { ret, bytes: c };
      }, `sample writeTexturePart ${rec.index}`);
      same(182, [24, d, [0.2, 0.3, 0.9]], () => facePartOf(24, d, [0.2, 0.3, 0.9]), `sample facePartOf ${rec.index}`);
    }
  }
  timings.push(`texmap samples: ${records} texture records, ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
console.log(`texmap: checked (${compared} comparisons so far, ${failures} failures)`);

// ---- vwxNurbs.ts: a type-111 record's NURBS curves --------------------------------------------------------------------

/** A made-up type-111 record: 1 to 3 curves of 2 to 7 points, weighted, with knots (degree below the point count). */
function nurbsRecord(r: Rng, ill = false): Uint8Array {
  const out: number[] = new Array(0x8c).fill(0);
  const u32 = (v: number) => out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  const f64 = (v: number) => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, true);
    out.push(...b);
  };
  u32(r.int(1, 3));
  const curves = out[0x8c];
  for (let c = 0; c < curves; c++) {
    const n = r.int(2, 7);
    const p = ill && r.chance(0.5) ? n + r.int(0, 2) : r.int(1, Math.max(1, Math.min(3, n - 1)));
    const k = ill && r.chance(0.2) ? n + p : n + p + 1;
    u32(n);
    u32(k);
    u32(p);
    u32(0);
    for (let i = 0; i < n; i++) {
      const w = r.chance(0.7) ? 1 : r.range(0.2, 3);
      const coords = [r.range(-100, 100), r.chance(0.05) ? NaN : r.range(-100, 100), r.range(-5, 5)];
      for (const x of coords) f64(x * w);
      f64(w);
    }
    let t = 0;
    for (let i = 0; i < k; i++) {
      if (i > p && i < n) t += r.chance(0.6) ? 1 : 0;
      f64(t);
    }
  }
  return new Uint8Array(out);
}

function nurbsChecks(): void {
  const label = (what: string, file = "made-up") => `${file} ${what}`;
  const r = new Rng(111);
  const t = performance.now();
  for (let k = 0; k < 500; k++) {
    const d = nurbsRecord(r, k % 4 === 0);
    same(185, [d], () => readNurbsCurves(d), label(`readNurbsCurves ${k}`));
    same(187, [d], () => nurbsPlanPoints(d), label(`nurbsPlanPoints ${k}`));
    const curves = readNurbsCurves(d) ?? [];
    for (const c of curves) {
      const perSpan = r.pick([undefined, 1, 8, 32] as (number | undefined)[]);
      same(186, [c, perSpan], () => nurbsCurvePoints(c, perSpan), label(`nurbsCurvePoints ${k}`));
    }
    // the record cut at every length in some of them, and mutated
    if (k % 10 === 0) {
      for (let cut = 0; cut <= d.length; cut++) {
        const c = d.slice(0, cut);
        same(185, [c], () => readNurbsCurves(c), label(`readNurbsCurves cut ${cut}`));
        same(187, [c], () => nurbsPlanPoints(c), label(`nurbsPlanPoints cut ${cut}`));
      }
    }
    for (let m = 0; m < 6; m++) {
      const mut = mutate(r, d);
      same(185, [mut], () => readNurbsCurves(mut), label("readNurbsCurves mutated"));
      same(187, [mut], () => nurbsPlanPoints(mut), label("nurbsPlanPoints mutated"));
    }
  }
  timings.push(`vwxNurbs made-up: ${((performance.now() - t) / 1000).toFixed(1)} s`);
}

nurbsChecks();

// The sample type-111 records: each read, its plan and its curve points.
{
  const t = performance.now();
  let records = 0;
  for (const doc of sampleModels) {
    for (const rec of allRecs(doc.recs)) {
      if (rec.type !== 111) continue;
      records++;
      const d = rec.data;
      same(185, [d], () => readNurbsCurves(d), `sample readNurbsCurves ${rec.index}`);
      same(187, [d], () => nurbsPlanPoints(d), `sample nurbsPlanPoints ${rec.index}`);
      for (const c of readNurbsCurves(d) ?? []) same(186, [c], () => nurbsCurvePoints(c), `sample nurbsCurvePoints ${rec.index}`);
    }
  }
  timings.push(`vwxNurbs samples: ${records} records, ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
console.log(`vwxNurbs: checked (${compared} comparisons so far, ${failures} failures)`);

// ---- held.ts: the pure parts of parts left in their file while a drawing is open -------------------------------------

/** A held token, as held.ts writes it: the magic, the table, the entry, the length and the picture kind. */
function tokenBytes(r: Rng): Uint8Array {
  const t = new Uint8Array(32);
  t.set([0x52, 0x6f, 0x64, 0x65, 0x6f, 0x48, 0x4c, 0x44], 0);
  const dv = new DataView(t.buffer);
  dv.setUint32(8, r.int(0, 9), true);
  dv.setUint32(12, r.int(0, 9), true);
  dv.setUint32(16, r.int(0, 1 << 30), true);
  dv.setUint32(20, r.int(0, 3), true);
  dv.setUint32(24, r.pick([0, 1, 2, 7]), true);
  return t;
}

/** An image record (type 14) of 0x1b0 bytes whose picture starts at 0x190, with `token` at its end when given. */
function imageRecord(r: Rng, token?: Uint8Array): Uint8Array {
  const d = new Uint8Array(0x1b0);
  d[0x19] = 14;
  for (let i = 0x190; i < 0x1b0; i++) d[i] = r.int(0, 255);
  if (token) d.set(token, 0x190);
  return d;
}

/** A body record (type 114) of 0xda bytes with one section (id 17) at 0xba, 32 bytes long, holding `token` when given. */
function bodyRecord(r: Rng, token?: Uint8Array): Uint8Array {
  const d = new Uint8Array(0xda);
  d[0x19] = 114;
  const dv = new DataView(d.buffer);
  dv.setUint16(0x5a, 1, true);
  dv.setUint32(0x5c, 0xda - 0x60, true);
  dv.setUint16(0x60, 17, true);
  dv.setUint32(0x62, 0xba - 0x60, true);
  for (let i = 0xba; i < 0xda; i++) d[i] = r.int(0, 255);
  if (token) d.set(token, 0xba);
  return d;
}

function heldChecks(): void {
  const label = (what: string, file = "made-up") => `${file} ${what}`;
  const r = new Rng(414);
  const t = performance.now();
  const MINS = [0, 1, 32, 33, 64, 4096, HOLD_MIN];
  // chunkSum on blocks of every small length and a few large ones
  for (const n of [0, 1, 2, 31, 32, 33, 64, 100, 1000, 5000, 70000]) {
    for (let k = 0; k < 4; k++) {
      const b = new Uint8Array(n);
      for (let i = 0; i < n; i++) b[i] = r.int(0, 255);
      same(188, [b], () => chunkSum(b), label(`chunkSum ${n}`));
    }
  }
  // the token readers, on tokens, and on things near them
  for (let k = 0; k < 300; k++) {
    const tok = tokenBytes(r);
    same(189, [tok], () => tokenOf(tok), label("tokenOf"));
    const near = tok.slice(0, r.pick([0, 31, 33]));
    if (near.length > 0 && r.chance(0.5)) near[r.int(0, near.length - 1)] ^= 1 << r.int(0, 7);
    same(189, [near], () => tokenOf(near), label("tokenOf near"));
    const img = imageRecord(r, tok);
    same(190, [img], () => heldPart(img), label("heldPart image"));
    const body = bodyRecord(r, tok);
    same(190, [body], () => heldPart(body), label("heldPart body"));
    const plain = r.chance(0.5) ? bodyRecord(r) : imageRecord(r);
    same(190, [plain], () => heldPart(plain), label("heldPart none"));
    same(191, [[plain, img]], () => anyHeld([plain, img]), label("anyHeld"));
    same(191, [[plain]], () => anyHeld([plain]), label("anyHeld none"));
    const m = r.pick([0, 1, 2, 3, -1, 1.5, NaN]);
    same(192, [m], () => mimeName(m), label(`mimeName ${m}`));
    for (const min of MINS) {
      same(193, [img, img.length, min], () => holdPlan(img, img.length, min), label(`holdPlan image ${min}`));
      same(193, [body, body.length, min], () => holdPlan(body, body.length, min), label(`holdPlan body ${min}`));
    }
    const size = img.length + r.int(0, 1 << 20);
    same(193, [img, size, HOLD_MIN], () => holdPlan(img, size, HOLD_MIN), label("holdPlan image size"));
    for (let j = 0; j < 4; j++) {
      const mut = mutate(r, r.chance(0.5) ? body : img);
      same(190, [mut], () => heldPart(mut), label("heldPart mutated"));
      const min = r.pick(MINS);
      same(193, [mut, mut.length, min], () => holdPlan(mut, mut.length, min), label("holdPlan mutated"));
      const head = mut.slice(0, r.int(0, 40));
      same(189, [head], () => tokenOf(head), label("tokenOf mutated"));
    }
  }
  // every cut of a token-bearing body and image record
  for (const d of [bodyRecord(r, tokenBytes(r)), imageRecord(r, tokenBytes(r))]) {
    for (let cut = 0; cut <= d.length; cut++) {
      const c = d.slice(0, cut);
      same(190, [c], () => heldPart(c), label(`heldPart cut ${cut}`));
      same(193, [c, c.length, HOLD_MIN], () => holdPlan(c, c.length, HOLD_MIN), label(`holdPlan cut ${cut}`));
    }
  }
  timings.push(`held made-up: ${((performance.now() - t) / 1000).toFixed(1)} s`);
}

heldChecks();

// The sample records of the body and image kinds, and the chunks of the sample files.
{
  const t = performance.now();
  let records = 0;
  for (const doc of sampleModels) {
    const recs = allRecs(doc.recs).filter((rec) => rec.type === 114 || rec.type === 14);
    records += recs.length;
    const datas = recs.map((rec) => rec.data);
    same(191, [datas], () => anyHeld(datas), "sample anyHeld");
    for (const rec of recs) {
      const d = rec.data;
      same(190, [d], () => heldPart(d), `sample heldPart ${rec.index}`);
      same(193, [d, d.length, HOLD_MIN], () => holdPlan(d, d.length, HOLD_MIN), `sample holdPlan ${rec.index}`);
      same(193, [d, d.length, 1], () => holdPlan(d, d.length, 1), `sample holdPlan min 1 ${rec.index}`);
      same(188, [d], () => chunkSum(d), `sample chunkSum ${rec.index}`);
    }
  }
  timings.push(`held samples: ${records} body and image records, ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
console.log(`held: checked (${compared} comparisons so far, ${failures} failures)`);

// ---- geometry.ts: the record readers, the polyline maths and decodeShape (slice 5b: ops 200 to 235, rust/src/geometry.rs)

/** A record as the module reads it: its type, bytes, the records it holds (`down` levels) and the record that holds it. */
function plain(r: Rec, down = 2, up = true): unknown {
  return {
    type: r.type,
    data: r.data,
    children: down > 0 ? r.children.map((c) => plain(c, down - 1, false)) : [],
    parent: up && r.parent ? plain(r.parent, 1, true) : null,
  };
}

/** A record with what decodeShape and the frame readers read: its type, bytes and the type and bytes of its parents. */
function lite(r: Rec): unknown {
  return { type: r.type, data: r.data, children: [], parent: r.parent ? lite(r.parent) : null };
}

/** A made-up record as a plain object (the TypeScript reads a Rec by its fields alone). */
function mkRec(type: number, data: Uint8Array, children: Rec[] = [], parent: Rec | null = null): Rec {
  return { type, data, children, parent, index: 0 } as unknown as Rec;
}

const DRAWABLE = [2, 17, 81, 3, 13, 5, 9, 25, 111, 21, 4, 6, 10, 14];
const KINDS = ["corner", "bezier", "cubic", "arc", "through"] as const;
const WORDS = [0, 1, 2, 3, 4, 5, 255];

/** A made-up record body of `size` bytes: plausible coordinates, the odd NaN, infinity or -0, and counts that may be wrong. */
function randomBody(r: Rng, size: number, type: number): Uint8Array {
  const d = new Uint8Array(size);
  const view = new DataView(d.buffer);
  for (let off = 8; off + 8 <= size; off += 8) {
    const roll = r.next();
    const v = roll < 0.08 ? r.pick(SPECIAL_REALS) : roll < 0.12 ? r.range(-1e9, 1e9) : r.range(-400, 400);
    view.setFloat64(off, v, true);
  }
  if (size > 0x19) d[0x19] = type;
  if (size > 0x8d && r.chance(0.5)) d[0x8d] = r.int(0, 2);
  for (const c of [0x8e, 0xd0, 0xf6, 0x100]) if (c + 2 <= size && r.chance(0.6)) view.setUint16(c, r.chance(0.1) ? 65535 : r.int(0, 40), true);
  return d;
}

/** A polyline (21) record's vertices: each a point, a kind word and a radius, every kind and edge flag. */
function polylineRecord(r: Rng, n: number, closed: number): Uint8Array {
  const size = 0x90 + 36 * n + 64;
  const d = randomBody(r, size, 21);
  const view = new DataView(d.buffer);
  view.setUint16(0x8e, n, true);
  d[0x8d] = closed;
  for (let i = 0; i < n; i++) {
    const off = 0x90 + 36 * i;
    const kind = r.pick(WORDS);
    const word = ((kind << 8) | (r.chance(0.7) ? 0x80 : 0)) >>> 0;
    view.setUint32(off + 16, word, true);
    if (r.chance(0.3)) view.setFloat64(off + 20, r.pick([0, 0, 4, 10, -3, 1e9, NaN]), true);
    if (r.chance(0.1)) view.setFloat64(off + 28, r.pick([0, NaN, 5]), true);
  }
  return d;
}

/** A text (10) record: u16 count at +0xf6, the text as UTF-16LE at the end, a line table and a frame. */
function textRecord(r: Rng, text: string, lines: number): Uint8Array {
  const body = encodeUtf16(text);
  const size = Math.max(0xf8, 0x11e + 2 * lines + 16) + body.length + (r.chance(0.2) ? 0 : 16);
  const d = randomBody(r, size, 10);
  const view = new DataView(d.buffer);
  view.setUint16(0xf6, text.length, true);
  d.set(body, size - body.length);
  view.setUint16(0x100, lines, true);
  let at = 0;
  for (let i = 0; i < lines - 1; i++) {
    at += r.int(0, Math.max(1, Math.floor(text.length / Math.max(1, lines))));
    view.setUint16(0x108 + 2 * i, r.chance(0.2) ? r.int(0, text.length + 3) : at, true);
  }
  if (r.chance(0.6)) {
    view.setFloat64(0xb8, 0, true);
    view.setFloat64(0xc0, 1, true);
  }
  d[0xe8] = r.int(0, 6);
  d[0xe9] = r.int(0, 4);
  return d;
}

/** A group (11) or viewport's aux record: its tag at +0x50. */
function tagRecord(tag: string): Uint8Array {
  const d = new Uint8Array(0x60);
  d[0x19] = 76;
  for (let i = 0; i < 4; i++) d[0x50 + i] = tag.charCodeAt(i);
  return d;
}

let geomCompared = 0;
function geomSame(op: number, input: unknown[], ts: () => unknown, label: string): void {
  geomCompared++;
  same(op, input, ts, label);
}

/** Every reader that applies to one record, both ways. */
function recordChecks(rec: Rec, label: string, all = false): void {
  const d = rec.data;
  const t = rec.type;
  // on the raw bytes: the readers that take a record's data alone (for the samples, only the type each one reads)
  if (all || t === 68) geomSame(200, [d], () => readWall(d), `${label} readWall`);
  if (all || t === 81) geomSame(201, [d], () => lightAim(d), `${label} lightAim`);
  if (all || t === 122) geomSame(202, [d], () => viewportScaleAt(d), `${label} viewportScaleAt`);
  if (all || t === 122) geomSame(203, [d], () => viewportScale(d), `${label} viewportScale`);
  if (all || t === 76) geomSame(205, [d], () => isOnSheetTagData(d), `${label} isOnSheetTagData`);
  if (all || t === 122) geomSame(212, [d], () => viewportIsPlan(d), `${label} viewportIsPlan`);
  if (all || t === 122) geomSame(213, [d], () => viewportListAt(d), `${label} viewportListAt`);
  if (all || t === 122) geomSame(215, [d], () => viewportLists(d), `${label} viewportLists`);
  if (all || t === 11) geomSame(216, [d], () => modelGroupPlan(d), `${label} modelGroupPlan`);
  if (all || t === 3 || t === 13) geomSame(220, [d], () => readRectFrame(d), `${label} readRectFrame`);
  if (all || t === 3 || t === 13) geomSame(223, [d], () => rectFrameOf(d), `${label} rectFrameOf`);
  if (all) geomSame(214, [t, 3], () => viewportEntryAt(t, 3), `${label} viewportEntryAt`);
  // on the records that hold them: groups and viewports
  if (t === 11 || t === 122) {
    const g = plain(rec);
    if (t === 11) {
      geomSame(204, [g], () => onViewportSheet(rec), `${label} onViewportSheet`);
      geomSame(206, [g], () => isViewportCrop(rec), `${label} isViewportCrop`);
      geomSame(207, [g], () => isViewportAnnotations(rec), `${label} isViewportAnnotations`);
      geomSame(208, [g], () => viewportGroupDrawn(rec), `${label} viewportGroupDrawn`);
    }
    geomSame(209, [g], () => viewportDrawsCache(rec), `${label} viewportDrawsCache`);
    const kids = rec.children.map((c) => plain(c, 1, false));
    const order = viewportDrawOrder(rec.children);
    geomSame(211, [kids], () => order.map((c) => rec.children.indexOf(c)), `${label} viewportDrawOrder`);
  }
  if (all || t === 10) geomSame(210, [plain(rec, 0, true)], () => cachedTextPlacement(rec), `${label} cachedTextPlacement`);
  if (all || t === 3 || t === 13 || t === 10) {
    geomSame(224, [lite(rec)], () => rectFrameIn(rec), `${label} rectFrameIn`);
    geomSame(225, [lite(rec)], () => staleRectBounds(rec), `${label} staleRectBounds`);
  }
  // the shape the record decodes to, and its readers
  const shapeOut = outcome(() => decodeShape(rec));
  geomSame(234, [lite(rec)], () => decodeShape(rec), `${label} decodeShape`);
  if (!shapeOut.ok) return;
  const s = shapeOut.value as Shape | null;
  if (!s) return;
  if (s.points) geomSame(218, [s.points], () => bboxOfPoints(s.points!), `${label} bboxOfPoints`);
  if (s.kind === "arc") geomSame(219, [s], () => arcBounds(s), `${label} arcBounds`);
  if (s.text !== undefined) {
    geomSame(229, [s], () => textBaselines(s), `${label} textBaselines`);
    const f = outcome(() => readTextFrame(d, s.text!));
    if (f.ok) {
      const frame = f.value as ReturnType<typeof readTextFrame>;
      geomSame(226, [d, s.text], () => readTextFrame(d, s.text!), `${label} readTextFrame`);
      geomSame(227, [frame], () => textTop(frame), `${label} textTop`);
      geomSame(228, [frame], () => textCorners(frame), `${label} textCorners`);
    }
  }
  if (s.vertices && s.points) {
    const pts: Pt[] = s.points;
    const kinds = s.vertices.map((v: { kind: string }) => v.kind);
    geomSame(230, [pts, kinds, s.closed], () => polylineOutline(pts, kinds as never, s.closed), `${label} polylineOutline`);
    geomSame(232, [pts, kinds, s.closed], () => cubicControls(pts, kinds as never, s.closed), `${label} cubicControls`);
    const verts = s.vertices.map((v: { p: Pt; kind: string; radius: number }) => ({ p: v.p, kind: v.kind, radius: v.radius }));
    geomSame(233, [verts, s.closed], () => filletArcs(verts as never, s.closed), `${label} filletArcs`);
  }
  if (s.points && s.points.length >= 3) {
    const [a, b, c] = s.points as [Pt, Pt, Pt];
    geomSame(231, [a, b, c], () => circumradius(a, b, c), `${label} circumradius`);
  }
  if (t === 3 || t === 13) {
    const frame = readRectFrame(d);
    geomSame(221, [frame], () => rectCorners(frame), `${label} rectCorners`);
    if (s.roundRect) {
      const { rx, ry } = s.roundRect;
      geomSame(222, [frame, rx, ry], () => roundedRectPoints(frame, rx, ry), `${label} roundedRectPoints`);
    }
  }
  if (t === 11 || t === 122) {
    const plan = modelGroupPlan(d);
    if (plan) {
      for (const c of rec.children) {
        const cs = outcome(() => decodeShape(c));
        if (cs.ok && cs.value) {
          const sh = cs.value as Shape;
          geomSame(217, [sh, plan], () => standsUp(sh, plan), `${label} standsUp`);
        }
      }
    }
  }
}

/** Made-up records of every drawable type: every length cut short, corrupted counts, NaN and infinite reals. */
function geometryMadeUp(): void {
  const r = new Rng(0x6e0 + 5);
  const texts = ["", "a", "Entrance door", "ñandú", "日本語の名前", "line one\rline two\nthree", "x".repeat(300), "wrapped text with spaces that break", "\r\n", "emoji 🚪 here"];
  for (const type of [...DRAWABLE, 11, 122, 76, 68, 24, 113, 0, 7]) {
    for (let k = 0; k < 40; k++) {
      const size = r.pick([0x60, 0x80, 0xb0, 0x100, 0x140, 0x200, 0x280]);
      const body = randomBody(r, size, type);
      recordChecks(mkRec(type, body), `made-up type ${type} ${k}`, true);
      if (k % 8 === 0) {
        // every length short, of the first few records of this type
        for (let len = 0; len <= Math.min(size, 0x140); len++) recordChecks(mkRec(type, body.subarray(0, len)), `made-up type ${type} cut ${len}`, true);
      }
    }
  }
  for (let k = 0; k < 40; k++) {
    recordChecks(mkRec(10, textRecord(r, r.pick(texts), r.pick([1, 2, 3, 7, 1000]))), `made-up text ${k}`, true);
  }
  // an extrude's profile (24 holds the rectangle), a NURBS surface's trim, a viewport with a cache
  for (let k = 0; k < 60; k++) {
    const owner = mkRec(24, randomBody(r, 0x100, 24));
    recordChecks(mkRec(3, randomBody(r, 0xc0, 3), [], owner), `made-up rect in extrude ${k}`, true);
    const solid = mkRec(113, randomBody(r, 0x100, 113));
    recordChecks(mkRec(111, randomBody(r, 0x140, 111), [], solid), `made-up nurbs in a surface ${k}`, true);
    const cache = mkRec(11, randomBody(r, 0x100, 11), [mkRec(76, tagRecord("hcac"))]);
    const cached = mkRec(10, textRecord(r, "cached", 1));
    const box = mkRec(5, randomBody(r, 0x100, 5), [cached], cache);
    const cachedInBox = mkRec(10, cached.data, [], box);
    recordChecks(cachedInBox, `made-up cached text ${k}`, true);
    const vp = mkRec(122, randomBody(r, 0x400, 122), [cache, mkRec(11, randomBody(r, 0x80, 11), [mkRec(76, tagRecord("porc"))]), mkRec(76, tagRecord("onna"))]);
    recordChecks(vp, `made-up viewport ${k}`, true);
    recordChecks(cache, `made-up render group ${k}`, true);
  }
  // the polyline maths on their own: every vertex kind, degenerate fillets and arcs, collinear and repeated points
  const pts: Pt[][] = [
    [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
    [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }],
    [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }],
    [{ x: 0, y: 0 }, { x: 10, y: 1e-12 }, { x: 20, y: 0 }],
    [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }],
    [{ x: NaN, y: 0 }, { x: 10, y: 3 }, { x: 0, y: Infinity }],
    [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }, { x: 5, y: -5 }, { x: 0, y: 0 }],
  ];
  for (const [i, p] of pts.entries()) {
    for (const closed of [false, true]) {
      for (let rep = 0; rep < 12; rep++) {
        const kinds = p.map(() => (rep === 0 ? undefined : r.pick([...KINDS])));
        const label = `polyline maths ${i} ${closed} ${rep}`;
        const kindList = kinds.map((k) => (k === undefined ? "corner" : k));
        geomSame(230, [p, kinds, closed], () => polylineOutline(p, kinds as never, closed), `${label} outline`);
        geomSame(232, [p, kindList, closed], () => cubicControls(p, kindList as never, closed), `${label} controls`);
        const verts = p.map((v, j) => ({ p: v, kind: kindList[j], radius: r.pick([0, 1, 3, 50, NaN, -2]) }));
        geomSame(233, [verts, closed], () => filletArcs(verts as never, closed), `${label} fillets`);
      }
    }
  }
  for (let k = 0; k < 200; k++) {
    const a = { x: r.range(-5, 5), y: r.range(-5, 5) };
    const b = { x: r.range(-5, 5), y: r.range(-5, 5) };
    const c = r.chance(0.2) ? b : { x: r.range(-5, 5), y: r.range(-5, 5) };
    geomSame(231, [a, b, c], () => circumradius(a, b, c), `circumradius ${k}`);
  }
  // polylines with every vertex kind and edge flag, decoded whole
  for (let k = 0; k < 120; k++) {
    const n = r.int(0, 12);
    recordChecks(mkRec(21, polylineRecord(r, n, r.int(0, 1))), `made-up polyline record ${k} (${n} vertices)`, true);
  }
  // readWall and light aims with short and odd records
  for (let k = 0; k < 200; k++) {
    const body = randomBody(r, r.pick([0x60, 0xf8, 0xfb, 0x100, 0x120, 0x126, 0x140]), r.pick([68, 81]));
    if (r.chance(0.5) && body.length > 0xe2) body[0xe2] = r.int(0, 4);
    geomSame(200, [body], () => readWall(body), `made-up wall ${k}`);
    geomSame(201, [body], () => lightAim(body), `made-up light aim ${k}`);
  }
  // corrupted counts: the count fields of a few records set to each extreme
  for (const count of [0, 1, 2, 65535, 40000]) {
    for (const type of [5, 21, 25, 10]) {
      const body = randomBody(r, 0x200, type);
      new DataView(body.buffer).setUint16(type === 25 ? 0xd0 : type === 10 ? 0xf6 : 0x8e, count, true);
      recordChecks(mkRec(type, body), `count ${count} in type ${type}`, true);
    }
  }
}

/** The public samples: every RECORD_STRIDE-th record of each file (all records of the made-up set above), decoded and read, both ways. */
const RECORD_STRIDE = Math.max(1, Number(process.env.VWX_RECORD_STRIDE ?? 25));
function geometrySamples(): number {
  let n = 0;
  for (const doc of sampleModels) {
    allRecs(doc.recs).forEach((rec, i) => {
      if (i % RECORD_STRIDE !== 0) return;
      recordChecks(rec, `sample record ${rec.index} type ${rec.type}`);
      n++;
    });
  }
  return n;
}

{
  const t = performance.now();
  geometryMadeUp();
  console.log(`geometry: made-up records (${geomCompared} comparisons so far, ${failures} failures, ${((performance.now() - t) / 1000).toFixed(1)} s)`);
  const samples = geometrySamples();
  console.log(`geometry: ${samples} sample records (${geomCompared} comparisons so far, ${failures} failures, ${((performance.now() - t) / 1000).toFixed(1)} s)`);
  timings.push(`geometry readers: ${geomCompared} comparisons in ${((performance.now() - t) / 1000).toFixed(1)} s`);
}

// decodeShape over every drawable record of the largest public sample: TypeScript against one call that decodes the list
if (largest) {
  const doc = openVwx(largest.bytes, largest.file.split("/").pop()).doc as Model;
  const recs = allRecs(doc.recs).filter((rec) => DRAWABLE.includes(rec.type));
  const list = recs.map((rec) => lite(rec));
  const tsOut = () => recs.map((rec) => decodeShape(rec));
  const rustOut = () => wasm.strict(235, [list]);
  same(235, [list], tsOut, "largest sample decodeShape list");
  const reps = 5;
  let tsBest = Infinity;
  let rustBest = Infinity;
  for (let i = 0; i < reps; i++) {
    const a = performance.now();
    tsOut();
    tsBest = Math.min(tsBest, performance.now() - a);
    const b = performance.now();
    rustOut();
    rustBest = Math.min(rustBest, performance.now() - b);
  }
  timings.push(`decodeShape over ${recs.length} drawable records of ${largest.file.split("/").pop()} (${(largest.size / 1e6).toFixed(1)} MB): TypeScript ${tsBest.toFixed(1)} ms, module (one call, copies in and out) ${rustBest.toFixed(1)} ms, best of ${reps}`);
}

const handedTotal = [...handed.values()].reduce((a, b) => a + b, 0);
for (const line of timings) console.log(line);
console.log(`${compared.toLocaleString("en")} comparisons over ${samplesRead} of ${files.length} samples (${recordsSeen.toLocaleString("en")} records); ${handedTotal} handed to the TypeScript (${[...handed].map(([op, n]) => `op ${op}: ${n}`).join(", ") || "none"})`);
for (const s of shown) console.log(`FAIL ${s}`);
console.log(`${failures === 0 ? "ok" : "FAIL"}: ${failures} failures, ${((performance.now() - t0) / 1000).toFixed(1)} s in all`);
if (failures) process.exit(1);
