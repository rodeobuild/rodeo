// Checks the PDF fonts in Rust (rust/src/font.rs, glyphs.rs, standard.rs, cmap.rs, fontprobes.rs: operations 40 to 48)
// against read.ts and pdfFont.ts, to the bit. Run from web/:
//   npx tsx packages/pdf/src/pdfFontWasm.check.ts
// Made-up input: every glyph name of the Adobe Glyph List and ZapfDingbats, Greek, uniXXXX names and the names read.ts
// keeps by hand; ToUnicode CMaps of every bfchar and bfrange form; encodings with /BaseEncoding and /Differences; the
// standard 14 faces; TrueType programs (cmap formats 0, 4, 6 and 12, hmtx), CFF programs (every charset and encoding
// form, supplements, CID-keyed), Type 1 programs (cleartext encodings), each also cut short and with bytes changed.
// Public samples under ~/Desktop/openvwx-scratch/version-samples/pdf (every PDF_SAMPLE_STRIDE-th file, 10 by default):
// each font program and ToUnicode CMap in them. A trap or a difference is a failure; a hand-off to the TypeScript is
// counted, not failed.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { GLYPH_LIST, DINGBAT_LIST } from "./pdfGlyphs.ts";
import { parseFontProgram, type FontProgram, type TrueTypeProgram } from "./pdfFont.ts";
import { STANDARD_ENCODINGS, STANDARD_WIDTHS } from "./pdfStandard.ts";
import { Name, Ref, Reader, Stream, encodingNames, glyphChar, readCMap, runBox, standardFace, standardWidthTable, winAnsi, byteCodes, type Dict, type Obj } from "./read.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

// ---- helpers -------------------------------------------------------------------------------

let cases = 0;
let failures = 0;
let handed = 0;
let traps = 0;
let compared = 0;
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

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** The module's answer, or null when it handed the input to the TypeScript (counted); a trap is counted too. */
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

/** Compares the TypeScript's outcome with the module's for one input; `form` shapes the TypeScript value like the module's. */
async function both(what: string, op: number, input: unknown, ts: () => unknown, form: (v: unknown) => unknown = (v) => v): Promise<void> {
  const t = outcome(() => form(ts()));
  const r = await rustOutcome(op, input);
  if (r === null) return;
  compared++;
  if (t.ok !== r.ok) fail(what, `${t.ok ? `value ${JSON.stringify(t.value).slice(0, 200)}` : `error ${t.error}`} is not ${r.ok ? `value ${JSON.stringify(r.value).slice(0, 200)}` : `error ${r.error}`}`);
  else if (t.ok && r.ok) fail(what, differ(t.value, r.value));
  else if (!t.ok && !r.ok) fail(what, t.error === r.error ? "" : `error ${t.error} is not ${r.error}`);
}

const latin = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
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
const be16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** Each form the probes give: a Name as {name}, a dictionary as {dict: [[key, value], ...]}, a Ref as {num, gen}. */
function objForm(o: Obj | undefined): unknown {
  if (o === null || o === undefined || typeof o === "boolean" || typeof o === "number") return o ?? null;
  if (o instanceof Name) return { name: o.v };
  if (o instanceof Ref) return { num: o.num, gen: o.gen };
  if (o instanceof Uint8Array) return o;
  if (Array.isArray(o)) return o.map(objForm);
  if (o instanceof Map) return { dict: [...o].map(([k, v]) => [k, objForm(v)]) };
  throw new Error("no form");
}
// ---- the names ------------------------------------------------------------------------------

const GLYPH_NAMES = GLYPH_LIST.split(" ").filter((_, i) => i % 2 === 0);
const DINGBAT_NAMES = DINGBAT_LIST.split(" ").filter((_, i) => i % 2 === 0);
const FIXED_NAMES = [
  "A", "é", "😀", "space", "constructor", "toString", "__proto__", "hasOwnProperty", "valueOf", "Alpha", "alpha", "Omega",
  "omega", "lambda", "Lambda", "uni0041", "uni00e9", "uni1F600", "uni110000", "uniFFFFFF", "uniD800", "uniDC00", "u1F600",
  "u0041", "u12", "uni12345678", "a1", "a191", "a192", "nope", "", "dotlessi", "Euro", "fi", "bullet", ".notdef",
];
const GLYPH_TEST_NAMES = [...new Set([...GLYPH_NAMES, ...DINGBAT_NAMES, ...FIXED_NAMES])];

// ---- ToUnicode CMaps (probe 41) ---------------------------------------------------------------

function hexOf(r: () => number, n: number): string {
  return Array.from({ length: n }, () => Math.floor(r() * 256).toString(16).padStart(2, "0")).join("");
}
function cmapText(r: () => number): Uint8Array {
  const out: string[] = ["/CIDInit /ProcSet findresource begin", "1 begincodespacerange <00> <ff> endcodespacerange"];
  const bfchars = 1 + Math.floor(r() * 12);
  out.push(`${bfchars} beginbfchar`);
  for (let i = 0; i < bfchars; i++) {
    const src = hexOf(r, 1 + Math.floor(r() * 2));
    const dst = r() < 0.7 ? `<${hexOf(r, 1 + Math.floor(r() * 4))}>` : `/${pick(r, GLYPH_TEST_NAMES.filter((n) => /^[A-Za-z0-9.]+$/.test(n)))}`;
    out.push(`<${src}> ${dst}`);
  }
  out.push("endbfchar");
  const ranges = 1 + Math.floor(r() * 6);
  out.push(`${ranges} beginbfrange`);
  for (let i = 0; i < ranges; i++) {
    const n = 1 + Math.floor(r() * 2);
    const lo = hexOf(r, n);
    const hi = r() < 0.2 ? hexOf(r, n) : `${lo.slice(0, -2)}${(Number.parseInt(lo.slice(-2), 16) + Math.floor(r() * 40)).toString(16).padStart(2, "0").slice(-2)}`;
    if (r() < 0.6) out.push(`<${lo}> <${hi}> <${hexOf(r, 1 + Math.floor(r() * 3))}>`);
    else {
      const items = Array.from({ length: Math.floor(r() * 4) }, () => `<${hexOf(r, 1 + Math.floor(r() * 2))}>`);
      out.push(`<${lo}> <${hi}> [${items.join(" ")}${r() < 0.2 ? " /x" : ""}]`);
    }
  }
  out.push("endbfrange", "endcmap CMapName currentdict /CMap defineresource pop end end");
  let text = out.join("\n");
  if (r() < 0.15) text = text.slice(0, Math.floor(r() * text.length));
  return latin(text);
}

// ---- programs --------------------------------------------------------------------------------

/** A TrueType program: cmap subtables of the formats a font uses, hmtx, hhea and head. */
function makeTrueType(r: () => number): Uint8Array {
  const numHM = Math.floor(r() * 40);
  const unitsPerEm = pick(r, [1000, 2048, 0, 1024]);
  const head = new Uint8Array(54);
  head.set(be16(unitsPerEm), 18);
  const hhea = new Uint8Array(36);
  hhea.set(be16(numHM), 34);
  const hmtx = bytesRand(r, 4 * numHM + Math.floor(r() * 8));
  const subs: { platform: number; enc: number; body: number[] }[] = [];
  const nsubs = 1 + Math.floor(r() * 3);
  for (let k = 0; k < nsubs; k++) {
    const platform = pick(r, [0, 1, 3]);
    const enc = platform === 3 ? pick(r, [0, 1, 10]) : platform === 0 ? pick(r, [0, 3, 4]) : 0;
    const format = pick(r, [0, 4, 4, 6, 12]);
    let body: number[];
    if (format === 0) body = [0, 0, ...be16(262), 0, 0, ...Array.from({ length: 256 }, () => (r() < 0.8 ? Math.floor(r() * 200) : 0))];
    else if (format === 6) {
      const count = Math.floor(r() * 30);
      body = [0, 6, ...be16(10 + 2 * count), 0, 0, ...be16(Math.floor(r() * 65000)), ...be16(count)];
      for (let i = 0; i < count; i++) body.push(...be16(r() < 0.9 ? 1 + Math.floor(r() * 60) : 0));
    } else if (format === 12) {
      const groups = Math.floor(r() * 6);
      body = [0, 12, 0, 0, ...be32(16 + 12 * groups), 0, 0, 0, 0, ...be32(groups)];
      let c = Math.floor(r() * 0x1000);
      for (let g = 0; g < groups; g++) {
        const span = Math.floor(r() * 30);
        body.push(...be32(c), ...be32(c + span), ...be32(1 + Math.floor(r() * 200)));
        c += span + 1 + Math.floor(r() * 50);
      }
    } else {
      const segs = 1 + Math.floor(r() * 5);
      const ends: number[] = [];
      const starts: number[] = [];
      let c = Math.floor(r() * 0x800);
      for (let s = 0; s < segs; s++) {
        const span = Math.floor(r() * 40);
        starts.push(c);
        ends.push(c + span);
        c += span + 1 + Math.floor(r() * 300);
      }
      ends.push(0xffff);
      starts.push(0xffff);
      const total = segs + 1;
      const deltas = starts.map(() => (r() < 0.5 ? Math.floor(r() * 60) : -Math.floor(r() * 60)));
      const ros = starts.map((_, s) => (s < segs && r() < 0.4 ? 2 * (total - s) + 2 * Math.floor(r() * 4) : 0));
      const arrays = Math.floor(r() * 40);
      const glyphIds = Array.from({ length: arrays }, () => Math.floor(r() * 300));
      body = [0, 4, ...be16(16 + 2 * total * 4 + 2 * arrays), 0, 0, ...be16(2 * total), 0, 0, 0, 0, 0, 0];
      for (const e of ends) body.push(...be16(e));
      body.push(0, 0);
      for (const s of starts) body.push(...be16(s));
      for (const d of deltas) body.push(...be16(d & 0xffff));
      for (const ro of ros) body.push(...be16(ro));
      for (const g of glyphIds) body.push(...be16(g));
    }
    subs.push({ platform, enc, body });
  }
  const cmapHead = [0, 0, ...be16(subs.length)];
  let off = cmapHead.length + 8 * subs.length;
  const records: number[] = [];
  const bodies: number[] = [];
  for (const s of subs) {
    records.push(...be16(s.platform), ...be16(s.enc), ...be32(off));
    bodies.push(...s.body);
    off += s.body.length;
  }
  const cmap = Uint8Array.from([...cmapHead, ...records, ...bodies]);
  const tables: [string, Uint8Array][] = [
    ["cmap", cmap],
    ["head", head],
    ["hhea", hhea],
    ["hmtx", hmtx],
  ];
  return sfnt(pick(r, ["\0\x01\0\0", "true"]), tables);
}

function sfnt(scaler: string, tables: [string, Uint8Array][]): Uint8Array {
  const headLen = 12 + 16 * tables.length;
  let off = headLen;
  const recs: number[] = [];
  const datas: Uint8Array[] = [];
  for (const [tag, data] of tables) {
    recs.push(...latin(tag), ...be32(0), ...be32(off), ...be32(data.length));
    datas.push(data);
    off += (data.length + 3) & ~3;
  }
  const out = new Uint8Array(off);
  out.set(latin(scaler), 0);
  out.set(be16(tables.length), 4);
  out.set(recs, 12);
  let at = headLen;
  for (const d of datas) {
    out.set(d, at);
    at += (d.length + 3) & ~3;
  }
  return out;
}

/** A CFF font: header, Name, Top DICT, String and charset, encoding and CharStrings data, in every form read.ts reads. */
function makeCff(r: () => number): Uint8Array {
  const glyphCount = 1 + Math.floor(r() * 30);
  const index = (items: Uint8Array[]): Uint8Array => {
    if (items.length === 0) return Uint8Array.from([0, 0]);
    const offs = [1];
    for (const it of items) offs.push(offs[offs.length - 1] + it.length);
    const body = cat(...items);
    return cat(Uint8Array.from([...be16(items.length), 1, ...offs.map((o) => o & 255)]), body);
  };
  const strings = Array.from({ length: Math.floor(r() * 4) }, (_, i) => latin(`x${i}name`));
  const nameIdx = index([latin("TestFont")]);
  const stringIdx = index(strings);
  const globalIdx = index([]);
  const charStrings = index(Array.from({ length: glyphCount }, () => bytesRand(r, 1 + Math.floor(r() * 4))));
  // charset: ISOAdobe (0), Expert (1), ExpertSubset (2), or data
  const charsetKind = pick(r, [0, 0, 1, 2, 3, 3, 4]);
  const cidKeyed = r() < 0.1;
  const sidsOf = (): number[] => Array.from({ length: glyphCount - 1 }, () => (r() < 0.5 ? Math.floor(r() * 391) : 391 + Math.floor(r() * (strings.length + 2))));
  let charsetData: Uint8Array = new Uint8Array(0);
  if (charsetKind >= 3) {
    const sids = sidsOf();
    const format = charsetKind === 3 ? 0 : pick(r, [1, 2]);
    if (format === 0) charsetData = Uint8Array.from([0, ...sids.flatMap((s) => be16(s))]);
    else {
      const parts: number[] = [format];
      let g = 0;
      while (g < sids.length) {
        const first = sids[g];
        let n = 0;
        while (g + n + 1 < sids.length && sids[g + n + 1] === first + n + 1 && n < 200) n++;
        parts.push(...be16(first));
        parts.push(...(format === 1 ? [n & 255] : be16(n)));
        g += n + 1;
      }
      charsetData = Uint8Array.from(parts);
    }
  }
  // encoding: standard (0), expert (1), or a format 0/1 table with supplements
  const encodingKind = pick(r, [0, 0, 1, 2, 2, 3]);
  let encodingData: Uint8Array = new Uint8Array(0);
  if (encodingKind >= 2) {
    const fmt = pick(r, [0, 1]) | (r() < 0.4 ? 0x80 : 0);
    const parts: number[] = [fmt];
    if ((fmt & 0x7f) === 0) {
      const n = Math.floor(r() * 30);
      parts.push(n);
      for (let i = 0; i < n; i++) parts.push(Math.floor(r() * 256));
    } else {
      const ranges = Math.floor(r() * 5);
      parts.push(ranges);
      for (let i = 0; i < ranges; i++) parts.push(Math.floor(r() * 200), Math.floor(r() * 12));
    }
    if (fmt & 0x80) {
      const sup = Math.floor(r() * 4);
      parts.push(sup);
      for (let i = 0; i < sup; i++) parts.push(Math.floor(r() * 256), ...be16(391 + Math.floor(r() * (strings.length + 2))));
    }
    encodingData = Uint8Array.from(parts);
  }
  // Top DICT: the offsets as 5-byte integers, so the dict's length is the same whatever they are
  const extraA = r() < 0.5;
  const extraB = r() < 0.5;
  const topOps = (charsetOff: number, encOff: number, csOff: number): number[] => {
    const i = (v: number): number[] => [29, ...be32(v)];
    const ops: number[] = [];
    if (cidKeyed) ops.push(...i(0), ...i(0), ...i(0), 12, 30);
    ops.push(...i(charsetOff), 15, ...i(encOff), 16, ...i(csOff), 17);
    if (extraA) ops.push(28, 1, 2, 12, 5);
    if (extraB) ops.push(139, 12, 7);
    return ops;
  };
  const header = [1, 0, 4, 4];
  const topLen = topOps(0, 0, 0).length;
  const topIdxLen = 2 + 1 + 2 + topLen;
  const base = header.length + nameIdx.length + topIdxLen + stringIdx.length + globalIdx.length;
  const charsetOff = charsetKind <= 2 ? charsetKind : base;
  const encOff = encodingKind < 2 ? encodingKind : base + charsetData.length;
  const csOff = base + charsetData.length + encodingData.length;
  const top = index([Uint8Array.from(topOps(charsetOff, encOff, csOff))]);
  const parts: Uint8Array[] = [Uint8Array.from(header), nameIdx, top, stringIdx, globalIdx];
  if (charsetKind >= 3) parts.push(charsetData);
  if (encodingKind >= 2) parts.push(encodingData);
  parts.push(charStrings);
  return cat(...parts);
}

/** A Type 1 font: its cleartext part with an encoding, then the eexec part (random bytes). */
function makeType1(r: () => number): Uint8Array {
  const std = r() < 0.2;
  const lines = ["%!PS-AdobeFont-1.0: Test 001", "/FontName /Test def", std ? "/Encoding StandardEncoding def" : "/Encoding 256 array", "0 1 255 {1 index exch /.notdef put} for"];
  if (!std) {
    const n = Math.floor(r() * 12);
    for (let i = 0; i < n; i++) {
      const code = Math.floor(r() * 256);
      const name = pick(r, GLYPH_TEST_NAMES.filter((x) => /^[A-Za-z0-9]+$/.test(x)));
      lines.push(`dup ${code} /${name} put`);
    }
    lines.push("readonly def");
  }
  lines.push("currentfile eexec");
  const body = cat(latin(lines.join("\n") + "\n"), bytesRand(r, Math.floor(r() * 200)));
  return r() < 0.3 ? cat(Uint8Array.from([0x80, 1]), body) : body;
}

/** Cut short, or with bytes changed (the same program damaged in two ways). */
function damaged(r: () => number, b: Uint8Array): Uint8Array[] {
  const cut = b.slice(0, Math.floor(r() * b.length));
  const changed = new Uint8Array(b);
  for (let k = 0; k < 1 + Math.floor(r() * 4); k++) changed[Math.floor(r() * changed.length)] = Math.floor(r() * 256);
  return [cut, changed];
}

// ---- the forms of a font program (fontprobes.rs: 45) ------------------------------------------

function ttForm(tt: TrueTypeProgram): unknown {
  const rows: unknown[] = [];
  for (let code = 0; code < 256; code++) {
    const g = tt.glyph(code);
    rows.push([code, g, tt.advance(g) ?? null, tt.unicode(g) ?? null]);
  }
  return { unitsPerEm: tt.unitsPerEm, hasUnicode: tt.hasUnicode, rows };
}
/** A name list as the module gives it: 256 entries for a code's names (no code past 255 reads one), all of them for glyphs. */
const namesForm = (n: (string | null)[] | null, cap: number): unknown => (n === null ? null : n.slice(0, cap).map((x) => x ?? null));
function programForm(p: FontProgram | null): unknown {
  if (p === null) return null;
  if (p.kind === "truetype") return { kind: "truetype", font: ttForm(p.font) };
  if (p.kind === "type1") return { kind: "type1", names: namesForm(p.names, 256) };
  return { kind: "cff", names: namesForm(p.names, 256), glyphs: namesForm(p.glyphs, Infinity), font: p.font ? ttForm(p.font) : null };
}

// ---- sections ----------------------------------------------------------------------------------

async function nameCases(): Promise<void> {
  for (const name of GLYPH_TEST_NAMES) {
    await both(`glyphChar ${JSON.stringify(name)}`, 40, [name], () => glyphChar(name) ?? "");
  }
}

async function winAnsiAndBoxes(): Promise<void> {
  for (let c = 0; c < 256; c++) await both(`winAnsi ${c}`, 46, [c], () => winAnsi(c));
  const r = rng(7);
  for (let i = 0; i < 400; i++) {
    const p = (): [number, number] => [Math.round((r() - 0.5) * 2000) / 10, Math.round((r() - 0.5) * 2000) / 10];
    const angle = pick(r, [0, 90, -45, 180, 30.5, 1e-9, 359.99, 12]);
    const size = pick(r, [0, 1, 10, 12.5, -3]);
    const [s, e] = [p(), p()];
    await both(`runBox ${i}`, 47, [s, e, angle, size], () => {
      const b = runBox({ x: s[0], y: s[1] }, { x: e[0], y: e[1] }, angle, size);
      return [b.x0, b.y0, b.x1, b.y1];
    });
  }
  for (let i = 0; i < 200; i++) {
    const b = bytesRand(r, Math.floor(r() * 12));
    const two = r() < 0.5;
    await both(`byteCodes ${i}`, 48, [b, two], () => byteCodes(b, two));
  }
}

async function standardCases(): Promise<void> {
  const bases = [
    "Helvetica", "Helvetica-Bold", "ABCDEF+Times-BoldItalic", "Arial,Bold", "Courier-Oblique", "Symbol", "ZapfDingbats", "Foo",
    "TIMES-ROMAN", "Helvetica-Black", "AbcdeF+Symbol", "XYZ+Times", "Times-Italic", "Dingbats", "courier", "NotAFont", "ABCDEFG+Helvetica",
  ];
  for (const b of bases) await both(`standardFace ${b}`, 42, [b], () => standardFace(b));
  await both("standardFace null", 42, [null], () => standardFace(null));
  for (const key of [...Object.keys(STANDARD_WIDTHS), "Courier", "Nope"]) {
    await both(`standardWidthTable ${key}`, 43, [key], () => [...standardWidthTable(key)]);
  }
  void STANDARD_ENCODINGS;
}

async function encodingCases(): Promise<void> {
  const r = rng(11);
  const std = STANDARD_ENCODINGS.StandardEncoding.join(" ").split(" ");
  const fallbacks = ["StandardEncoding", "WinAnsiEncoding", "MacRomanEncoding"] as const;
  const families = [null, "Symbol", "ZapfDingbats", "Helvetica"];
  for (let i = 0; i < 300; i++) {
    const kind = Math.floor(r() * 6);
    let enc: Obj;
    if (kind === 0) enc = null;
    else if (kind === 1) enc = new Name(pick(r, ["WinAnsiEncoding", "MacRomanEncoding", "StandardEncoding", "MacExpertEncoding", "Foo"]));
    else {
      const d: Dict = new Map();
      if (r() < 0.6) d.set("BaseEncoding", new Name(pick(r, ["WinAnsiEncoding", "MacRomanEncoding", "StandardEncoding", "Bar"])));
      if (r() < 0.9) {
        const diffs: Obj[] = [];
        const n = Math.floor(r() * 10);
        for (let k = 0; k < n; k++) {
          const x = r();
          if (x < 0.3) diffs.push(Math.floor(r() * 260));
          else if (x < 0.4) diffs.push(pick(r, [-1, 1.5, 300, -0, 1e20]));
          else diffs.push(new Name(pick(r, GLYPH_TEST_NAMES.filter((g) => /^[A-Za-z0-9]+$/.test(g)))));
        }
        d.set("Differences", diffs);
      }
      enc = d;
    }
    const family = pick(r, families);
    const fbIdx = Math.floor(r() * 3);
    const builtIn = r() < 0.4 ? std.map((n) => (r() < 0.1 ? null : n === "-" ? null : n)) : null;
    await both(`encodingNames ${i}`, 44, [objForm(enc), family, fbIdx, builtIn], () =>
      encodingNames(new Reader(new Uint8Array(0)), enc, family, fallbacks[fbIdx], builtIn),
    );
  }
}

async function cmapCases(bytes: Uint8Array[]): Promise<void> {
  for (const b of bytes) {
    await both(`readCMap ${b.length}`, 41, [b], () => [...readCMap(b)], (m) => (m as [number, string][]));
  }
}

async function programCases(progs: Uint8Array[]): Promise<void> {
  for (let i = 0; i < progs.length; i++) {
    const p = progs[i]!;
    await both(`parseFontProgram ${i} (${p.length} bytes)`, 45, [p], () => programForm(parseFontProgram(p)));
  }
}

/** Made-up programs: each kind as built, cut short and changed. */
function madeUpPrograms(): Uint8Array[] {
  const r = rng(23);
  const out: Uint8Array[] = [];
  for (let i = 0; i < 150; i++) {
    const kind = i % 3;
    const b = kind === 0 ? makeType1(r) : kind === 1 ? makeCff(r) : makeTrueType(r);
    out.push(b, ...damaged(r, b));
  }
  out.push(latin("not a font"), new Uint8Array(0), Uint8Array.from([0, 1, 0, 0]));
  return out;
}

async function madeUpCMaps(): Promise<Uint8Array[]> {
  const r = rng(29);
  return Array.from({ length: 300 }, () => cmapText(r));
}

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

/** The font programs and ToUnicode maps of the public samples: each stream the reader decodes that reads as one. */
async function sampleStreams(): Promise<{ fonts: Uint8Array[]; maps: Uint8Array[] }> {
  const stride = Math.max(1, Number(process.env.PDF_SAMPLE_STRIDE ?? 10));
  const files = sampleFiles();
  const fonts: Uint8Array[] = [];
  const maps: Uint8Array[] = [];
  for (let f = 0; f < files.length; f += stride) {
    const bytes = new Uint8Array(readFileSync(files[f]!));
    try {
      const r = new Reader(bytes);
      await r.open();
      for (const n of r.numbers()) {
        const o = r.get(new Ref(n, 0));
        if (!(o instanceof Stream)) continue;
        const data = await r.decode(o).catch(() => null);
        if (!data || data.length < 4) continue;
        const head = String.fromCharCode(...data.subarray(0, 4));
        if (head === "OTTO" || head === "true" || head.startsWith("%!") || (data[0] === 0 && data[1] === 1 && data[2] === 0 && data[3] === 0) || (data[0] === 1 && data[1] === 0) || (data[0] === 0x80 && data[1] === 1)) fonts.push(data);
        else if (/begincmap/.test(String.fromCharCode(...data.subarray(0, Math.min(data.length, 4096))))) maps.push(data);
      }
    } catch {
      // a file the reader doesn't open is not a font source
    }
  }
  return { fonts, maps };
}

async function timing(progs: Uint8Array[]): Promise<void> {
  const largest = progs.reduce((a, b) => (b.length > a.length ? b : a), new Uint8Array(0));
  if (largest.length === 0) return;
  const reps = 20;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) programForm(parseFontProgram(largest));
  const ts = (performance.now() - t0) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) wasm.call(45, [largest]);
  const rs = (performance.now() - t0) / reps;
  console.log(`parseFontProgram on the largest program (${largest.length} bytes): TypeScript ${ts.toFixed(2)} ms, module ${rs.toFixed(2)} ms`);
}

// ---- run ---------------------------------------------------------------------------------------

const started = performance.now();
await nameCases();
await winAnsiAndBoxes();
await standardCases();
await encodingCases();
const made = madeUpPrograms();
await programCases(made);
await cmapCases(await madeUpCMaps());
const { fonts, maps } = await sampleStreams();
await programCases(fonts);
await cmapCases(maps);
await timing(fonts);
console.log(`${compared} compared, ${cases} cases, ${failures} failures, ${handed} handed to the TypeScript, ${traps} traps`);
for (const [why, n] of handedWhy) console.log(`  handed (${n}): ${why}`);
console.log(`sample streams: ${fonts.length} font programs, ${maps.length} ToUnicode maps`);
console.log(`${((performance.now() - started) / 1000).toFixed(1)} s`);
if (failures > 0 || traps > 0) process.exitCode = 1;
