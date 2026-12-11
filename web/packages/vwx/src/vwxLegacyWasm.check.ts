// Checks vwx.wasm's legacy readers (rust/src/legacy*.rs, settings.rs, blank.rs; probe ops 60 to 89) against the TypeScript
// (legacy.ts, legacyDoc.ts, legacyEarly.ts, legacyMid.ts, legacyLate.ts, legacyShapes.ts, settings.ts, blank.ts), to the
// bit, one piece at a time, and the whole file through readContainer both ways. Run from web/:
//   npx tsx packages/vwx/src/vwxLegacyWasm.check.ts </dev/null
//
// Every .vwx under VWX_SAMPLES (default ~/Desktop/openvwx-scratch, recursively) is read; the ones whose body is older
// records (legacyStart on the first 16 bytes after the header) are the legacy samples. Each piece runs on what those files
// hold (their heads, bodies, records, headers, saved-with strings) and on seeded made-up input (VWX_ROUNDS scales it,
// default 1): every converter type from 0 to 127 at many body lengths, structured and random bytes, name tables and
// dash tables, line types, saved-with strings, unit sets, and the blank header in both units. Whole legacy files are
// also run truncated and with bytes changed. Results are compared to the bit (`differ`); an error is compared by message.
// A hand-off to the TypeScript (to_typescript) is counted, not failed. A trap or any difference fails. Ends with timings:
// the TypeScript against the module, warm, on the largest legacy sample.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankHeader } from "./blank.ts";
import { readContainer, readContainerTs, readHead } from "./container.ts";
import { asciiUnits, cutRecords, guidOf, legacyHeader, legacyRecords, legacyStart, legacyStop, lengthen, longHead, savedYear, unreadableMessage, widen, type LegacyLayout } from "./legacy.ts";
import { macRoman, nameEntries, nameTableBody, docBody } from "./legacyDoc.ts";
import { earlyBody, earlyDashes, earlyNames } from "./legacyEarly.ts";
import { lateBody, lineTypeBodies, type OlderRecord } from "./legacyLate.ts";
import { midBody, midDirect } from "./legacyMid.ts";
import { shapeBody, shapeType } from "./legacyShapes.ts";
import { LENGTH_UNITS, unitsBySize, unitsName, unitsPatch } from "./settings.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

const ROUNDS = Number(process.env.VWX_ROUNDS ?? 1);
const ROOT = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop", "openvwx-scratch");

let compared = 0;
let failures = 0;
const handed = new Map<number, number>();
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 15) shown.push(what);
}

/** The module's result for probe `op` against the TypeScript's, to the bit. */
function same(op: number, input: unknown[], ts: () => unknown, label: string): void {
  compared++;
  if (process.env.VWX_TRACE) console.error(`case ${label}`);
  if (compared % 2000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  let want: { value?: unknown; error?: string };
  try {
    want = { value: ts() };
  } catch (e) {
    want = { error: (e as Error).message };
  }
  let got: { value?: unknown; error?: string };
  try {
    got = { value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed.set(op, (handed.get(op) ?? 0) + 1);
      return;
    }
    got = { error: (e as Error).message };
  }
  if (want.error !== undefined || got.error !== undefined) {
    if (got.error !== want.error) fail(`${label}: the module ${got.error === undefined ? "returned" : `threw ${got.error}`}, the TypeScript ${want.error === undefined ? "returned" : `threw ${want.error}`}`);
    return;
  }
  const d = differ(got.value, want.value);
  if (d) fail(`${label}: ${d}`);
}

// ---- seeded made-up input ---------------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failure's seed reproduces it. */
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

function bytesOf(r: () => number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.floor(r() * 256);
  return out;
}

/** Random bytes with some u16 and u32 fields set to small counts, so the structured readers get past their first check. */
function structured(r: () => number, n: number): Uint8Array {
  const out = bytesOf(r, n);
  for (let at = 0; at + 4 <= n; at += 2 + Math.floor(r() * 24)) {
    const v = Math.floor(r() * 12);
    out[at] = v & 0xff;
    out[at + 1] = (v >> 8) & 0xff;
  }
  return out;
}

const LENGTHS = [0, 1, 2, 4, 6, 8, 10, 16, 18, 24, 34, 40, 55, 64, 76, 94, 108, 118, 124, 128, 200, 256, 262, 272, 300, 324, 518, 524, 742, 764, 768, 1024];

/** A name table body: a count, then the index list, then the names as length-prefixed UTF-16. */
function nameTable(r: () => number): Uint8Array {
  const n = Math.floor(r() * 6);
  const names: Uint8Array[] = [];
  for (let k = 0; k < n; k++) {
    const len = 2 * Math.floor(r() * 8);
    const b = new Uint8Array(4 + len);
    new DataView(b.buffer).setUint32(0, len, true);
    for (let i = 0; i < len; i += 2) b[4 + i] = 0x41 + Math.floor(r() * 26);
    names.push(b);
  }
  // count at +0x08, index list from +0x18 (12 bytes an entry), the names from 0x18 + 12n + 4
  const head = 0x18 + 12 * n + 4;
  const body = new Uint8Array(head + names.reduce((s, b) => s + b.length, 0));
  const view = new DataView(body.buffer);
  view.setUint32(0x08, n, true);
  for (let k = 0; k < n; k++) view.setUint32(0x18 + 12 * k, k, true);
  let at = head;
  for (const b of names) {
    body.set(b, at);
    at += b.length;
  }
  return body;
}

/** The records of a made-up old drawing: a type, a name index and a body. */
function oldRecords(r: () => number): OlderRecord[] {
  const out: OlderRecord[] = [];
  const n = 1 + Math.floor(r() * 5);
  for (let k = 0; k < n; k++) {
    const typ = r() < 0.4 ? 96 : r() < 0.4 ? 30 : Math.floor(r() * 128);
    const body = r() < 0.5 ? bytesOf(r, 18) : structured(r, 2 * Math.floor(r() * 200));
    out.push({ type: typ, name: Math.floor(r() * 4), body });
  }
  return out;
}

// ---- the samples --------------------------------------------------------------------------------------------------

function vwxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) vwxFiles(p, out);
    else if (name.endsWith(".vwx")) out.push(p);
  }
  return out;
}

interface Sample {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly body: number;
  readonly layout: LegacyLayout;
}

/** The legacy samples: files whose body is older records, by legacyStart. */
function legacySamples(): Sample[] {
  const out: Sample[] = [];
  let paths: string[] = [];
  try {
    paths = vwxFiles(ROOT);
  } catch {
    console.log(`no samples under ${ROOT}`);
  }
  for (const p of paths) {
    const bytes = new Uint8Array(readFileSync(p));
    let body: number;
    try {
      body = readHead(bytes, bytes.length).body;
    } catch {
      continue;
    }
    const layout = legacyStart(bytes.subarray(body, Math.min(body + 16, bytes.length)));
    if (layout) out.push({ name: p.slice(ROOT.length + 1), bytes, body, layout });
  }
  return out;
}

// ---- probes -----------------------------------------------------------------------------------------------------

function probeSample(s: Sample): void {
  const { name, bytes, body, layout } = s;
  const header = bytes.subarray(0, body);
  const other: LegacyLayout = layout === "narrow" ? "long" : "narrow";
  same(60, [bytes.subarray(body, body + 16)], () => legacyStart(bytes.subarray(body, body + 16)), `${name} legacyStart`);
  for (const l of [layout, other] as LegacyLayout[]) {
    const rest = bytes.subarray(body);
    same(61, [l, rest], () => legacyRecords(l, rest), `${name} legacyRecords ${l}`);
    same(62, [l, rest], () => legacyStop(l, rest), `${name} legacyStop ${l}`);
    same(63, [l, rest], () => cutRecords(l, rest), `${name} cutRecords ${l}`);
  }
  const recs = cutRecords(layout, bytes.subarray(body)) ?? [];
  same(64, [recs], () => longHead(recs), `${name} longHead`);
  const lh = longHead(recs);
  // each record with its own body, as the converter passes it (a body argument is copied whole, so passing the file's
  // body per record makes this loop quadratic); the first and last records of a long drawing
  const probed = recs.map((rec, i) => [rec, i] as const).filter(([, i]) => i < 150 || i >= recs.length - 50);
  for (const [rec, i] of probed) {
    const own = rec.subarray(Math.min(rec.length, 0x30));
    same(66, [rec, i, own], () => widen(rec, i, own), `${name} widen ${i}`);
    if (lh !== null) same(67, [lh, rec, i, own], () => lengthen(lh, rec, i, own), `${name} lengthen ${i}`);
    same(68, [i, rec.subarray(0, Math.min(rec.length, 16))], () => guidOf(i, rec.subarray(0, Math.min(rec.length, 16))), `${name} guidOf ${i}`);
  }
  same(69, [bytes], () => asciiUnits(bytes), `${name} asciiUnits`);
  same(70, [header], () => legacyHeader(header), `${name} legacyHeader`);
  const saved = readHead(bytes, bytes.length).savedWith;
  same(71, [saved], () => savedYear(saved), `${name} savedYear`);
  same(72, [saved], () => unreadableMessage(saved), `${name} unreadableMessage`);
  same(87, [header], () => unitsBySize(header), `${name} unitsBySize`);
  same(88, [header], () => unitsName(header), `${name} unitsName`);
  for (const u of LENGTH_UNITS) same(89, [header, u], () => unitsPatch(header, u), `${name} unitsPatch ${u}`);
  // whole files, cut short and with bytes changed (every error path)
  const r = rng(7 + bytes.length);
  for (const at of [body + 4, body + 40, body + 200, Math.floor(bytes.length / 2), bytes.length - 1]) {
    const cut = bytes.subarray(0, Math.max(0, at));
    same(49, [cut], () => readContainerTs(cut), `${name} cut at ${at}`);
  }
  for (let k = 0; k < 3 * ROUNDS; k++) {
    const bad = bytes.slice();
    const at = body + Math.floor(r() * (bad.length - body));
    bad[at] ^= 1 + Math.floor(r() * 255);
    same(49, [bad], () => readContainerTs(bad), `${name} changed at ${at}`);
  }
  same(49, [bytes], () => readContainerTs(bytes), `${name} readContainer`);
}

function probeMadeUp(seed: number): void {
  const r = rng(seed);
  for (let k = 0; k < 40 * ROUNDS; k++) {
    const head = bytesOf(r, 16);
    if (r() < 0.5) new DataView(head.buffer).setUint32(4, 0, true);
    if (r() < 0.5) new DataView(head.buffer).setUint32(12, 0, true);
    same(60, [head], () => legacyStart(head), `made-up legacyStart ${seed}.${k}`);
  }
  const savedStrings = ["", "VW", "VW18.0.0", "VW21.0.1", "VW22.1.2", "VW24.0.0", "VW99.9.9", "VectorWorks 195", "VectorWorks 210", "garbage"];
  for (const s of savedStrings) {
    same(71, [s], () => savedYear(s), `saved year ${s}`);
    same(72, [s], () => unreadableMessage(s), `unreadable ${s}`);
  }
  for (const mm of [true, false]) same(86, [mm], () => blankHeader(mm ? "mm" : "ftin"), `blank header ${mm ? "mm" : "ftin"}`);
  for (let k = 0; k < 4 * ROUNDS; k++) {
    const h = bytesOf(r, 0x300 + Math.floor(r() * 64));
    same(87, [h], () => unitsBySize(h), `made-up unitsBySize ${k}`);
    same(88, [h], () => unitsName(h), `made-up unitsName ${k}`);
    same(89, [h, LENGTH_UNITS[k % LENGTH_UNITS.length]], () => unitsPatch(h, LENGTH_UNITS[k % LENGTH_UNITS.length]!), `made-up unitsPatch ${k}`);
  }
  for (let k = 0; k < 6 * ROUNDS; k++) {
    const b = structured(r, LENGTHS[k % LENGTHS.length]! + Math.floor(r() * 4));
    same(73, [b], () => macRoman(b), `macRoman ${k}`);
    const nt = nameTable(r);
    same(74, [nt], () => nameEntries(nt), `nameEntries ${k}`);
    same(75, [nt], () => nameTableBody(nt), `nameTableBody ${k}`);
    same(78, [nt], () => earlyNames(nt), `earlyNames ${k}`);
    same(79, [nt], () => [...(earlyDashes(nt))].map(([name, dash]) => ({ name, dash })), `earlyDashes ${k}`);
  }
  for (let t = 0; t < 128; t++) {
    same(85, [t], () => shapeType(t), `shapeType ${t}`);
    for (const len of LENGTHS) {
      for (const body of [bytesOf(r, len), structured(r, len)]) {
        const label = `type ${t} length ${len}`;
        same(76, [t, body], () => docBody(t, body), `docBody ${label}`);
        same(77, [t, body], () => earlyBody(t, body), `earlyBody ${label}`);
        same(80, [t, body], () => midBody(t, body), `midBody ${label}`);
        same(81, [t, body], () => midDirect(t, body), `midDirect ${label}`);
        same(82, [t, body], () => lateBody(t, body), `lateBody ${label}`);
        same(84, [t, body], () => shapeBody(t, body), `shapeBody ${label}`);
      }
    }
  }
  for (let k = 0; k < 12 * ROUNDS; k++) {
    const recs = oldRecords(r);
    const names = Array.from({ length: 4 }, (_, i) => ({ index: i, name: "Line " + "ABCD".slice(0, i) }));
    const early = r() < 0.5;
    same(83, [recs, names, early], () => {
      const m = lineTypeBodies(recs, new Map(names.map((n) => [n.index, n.name])), early ? earlyDashes : undefined);
      return recs.map((rec) => m.get(rec) ?? null);
    }, `lineTypeBodies ${k}`);
  }
}

// ---- run --------------------------------------------------------------------------------------------------------

const samples = legacySamples();
console.log(`${samples.length} legacy samples under ${ROOT}`);
for (const s of samples) probeSample(s);
for (let seed = 1; seed <= 3; seed++) probeMadeUp(seed);

if (samples.length) {
  const largest = [...samples].sort((a, b) => b.bytes.length - a.bytes.length)[0]!;
  const warm = (f: () => unknown): number => {
    f();
    const a = performance.now();
    f();
    return performance.now() - a;
  };
  const tsMs = warm(() => readContainerTs(largest.bytes));
  const modMs = warm(() => readContainer(largest.bytes));
  console.log(`largest legacy sample: ${largest.name}, ${(largest.bytes.length / 1048576).toFixed(1)} MB`);
  console.log(`readContainer (whole file, warm): TypeScript ${tsMs.toFixed(0)} ms, module ${modMs.toFixed(0)} ms`);
}

console.log(`${compared} comparisons, ${failures} failures, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
if (handed.size) console.log(`handed to the TypeScript: ${[...handed].map(([k, v]) => `op ${k} ${v}`).join(", ")}`);
for (const s of shown) console.log(`FAIL ${s}`);
if (failures) process.exit(1);
