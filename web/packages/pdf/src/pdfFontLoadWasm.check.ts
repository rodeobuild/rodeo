// Checks the PDF CMaps and fonts in Rust (rust/src/predefined.rs, font_load.rs; operations 100 to 105) against pdfCMap.ts and
// read.ts's loadFont to the bit. Run from web/:
//   npx tsx packages/pdf/src/pdfFontLoadWasm.check.ts
// Made-up CMap texts: every code space range, cidrange, cidchar, notdefrange and usecmap form, with odd hex, lengths that
// differ, byte runs past 4, whitespace of every kind, each also cut short and with characters changed; made-up files for
// predefinedCMap and collectionCharacters. The public CMaps in web/public/cmaps, and the Japan1 and GB1 characters they
// give. A trap or a difference is a failure; a hand-off to the TypeScript is counted, not failed.

import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { parseCMap, japan1Unicode, embeddedCMap, predefinedCMap, collectionCharacters, setCMapSource, type CMap } from "./pdfCMap.ts";
import { Name, Reader, Ref, loadFont, scanObjects } from "./read.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

let cases = 0;
let failures = 0;
let handed = 0;
let traps = 0;
let skipped = 0;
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

/** Compares the TypeScript's outcome with the module's for one input. */
async function both(what: string, op: number, input: unknown, ts: () => unknown): Promise<void> {
  await compare(what, outcome(ts), op, input);
}

/** Compares a TypeScript outcome with the module's answer for one input. */
async function compare(what: string, t: Outcome, op: number, input: unknown): Promise<void> {
  const r = await rustOutcome(op, input);
  if (r === null) return;
  compared++;
  if (t.ok !== r.ok) fail(what, `${t.ok ? `value ${JSON.stringify(t.value).slice(0, 200)}` : `error ${t.error}`} is not ${r.ok ? `value ${JSON.stringify(r.value).slice(0, 200)}` : `error ${r.error}`}`);
  else if (t.ok && r.ok) fail(what, differ(t.value, r.value));
  else if (!t.ok && !r.ok) fail(what, t.error === r.error ? "" : `error ${t.error} is not ${r.error}`);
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

// ---- the forms: a CMap as the module gives it -----------------------------------------------

/** A CMap as {entries, codes, cids}: the entries flat [key, cid, ...] in the Map's order, the codes of the bytes, each CID. */
let mapsWithEntries = 0;
let codesRead = 0;
function cmapForm(cm: CMap, probe: Uint8Array): unknown {
  const entries: number[] = [];
  for (const [k, c] of cm.entries()) entries.push(k, c);
  if (entries.length) mapsWithEntries++;
  const codes = cm.codes(probe);
  codesRead += codes.length;
  return { entries, codes, cids: codes.map((k) => cm.cid(k)) };
}

/** A Map of CID to code point, flat [cid, code point, ...] in the Map's order. */
const tableForm = (t: Map<number, number>): number[] => [...t].flat();

// ---- made-up CMap texts -----------------------------------------------------------------------

const SPACES = [" ", "\t", "\n", "\r", " ", "　", " ", "﻿", "\u000b"];

function hex(r: () => number, n: number): string {
  let s = "";
  for (let i = 0; i < n; i++) s += "0123456789ABCDEFabcdef"[Math.floor(r() * 22)];
  return s;
}

function ws(r: () => number): string {
  const k = Math.floor(r() * 4);
  let s = "";
  for (let i = 0; i < k; i++) s += SPACES[Math.floor(r() * SPACES.length)];
  return s;
}

/** A made-up CMap text: sections of every form, hex of 1 to 5 digits, and the odd things a damaged file has. */
function madeUpCMapText(r: () => number): string {
  const parts: string[] = ["%!PS-Adobe-3.0 Resource-CMap\n/CIDInit /ProcSet findresource begin\n"];
  if (r() < 0.3) parts.push(`/Name /Made-${Math.floor(r() * 9)} def\n/CMapName /Made usecmap\n`);
  if (r() < 0.25) parts.push(`/RKSJ-H usecmap\n`);
  if (r() < 0.2) parts.push(`/UniJIS-UCS2-H usecmap\n`);
  if (r() < 0.2) parts.push(`/Nope-Name\tusecmap\n`);
  if (r() < 0.85) {
    parts.push("begincodespacerange\n");
    const n = 1 + Math.floor(r() * 4);
    for (let i = 0; i < n; i++) {
      const len = 1 + Math.floor(r() * 4);
      const lo = hex(r, r() < 0.1 ? 1 : 2 * len);
      const hi = r() < 0.2 ? hex(r, 2 * len) : hex(r, lo.length);
      parts.push(`<${lo}>${ws(r)}<${hi}>\n`);
    }
    if (r() < 0.1) parts.push("<A><FF>\n");
    parts.push("endcodespacerange\n");
  }
  for (let s = 0; s < Math.floor(r() * 3); s++) {
    parts.push("begincidrange\n");
    const n = 1 + Math.floor(r() * 5);
    for (let i = 0; i < n; i++) {
      const len = 1 + Math.floor(r() * 4);
      const lo = hex(r, 2 * len);
      const hi = r() < 0.8 ? hex(r, 2 * len) : hex(r, 2 * len + 2);
      const cid = Math.floor(r() * 70000);
      parts.push(`<${lo}>${ws(r)}<${hi}>${ws(r) || " "}${r() < 0.05 ? "x" : cid}\n`);
    }
    parts.push("endcidrange\n");
  }
  for (let s = 0; s < Math.floor(r() * 3); s++) {
    parts.push("begincidchar\n");
    const n = 1 + Math.floor(r() * 6);
    for (let i = 0; i < n; i++) {
      const len = 1 + Math.floor(r() * 5);
      parts.push(`<${hex(r, 2 * len)}>${ws(r) || " "}${Math.floor(r() * 90000)}\n`);
    }
    parts.push("endcidchar\n");
  }
  if (r() < 0.3) parts.push("beginnotdefrange\n<00> <1F> 1\nendnotdefrange\n");
  if (r() < 0.1) parts.push("begincidrange\n<00> <01> 3\n"); // no end: the section is left out
  return parts.join("");
}

/** A made-up text cut short or with characters changed (the damaged files the reader gets). */
function damaged(text: string, r: () => number): string {
  const mode = r();
  if (mode < 0.3) return text.slice(0, Math.floor(r() * text.length));
  if (mode < 0.6) {
    const chars = [...text];
    for (let i = 0; i < 1 + Math.floor(r() * 4); i++) chars[Math.floor(r() * chars.length)] = "<>0a9 \n/".charAt(Math.floor(r() * 9));
    return chars.join("");
  }
  return text;
}

const probeBytes = (r: () => number, n: number): Uint8Array => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = r() < 0.2 ? [0, 0xff, 0x80, 0x20][Math.floor(r() * 4)] : Math.floor(r() * 256);
  return out;
};

async function cmapCases(seed: number, count: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    const text = i % 2 ? damaged(madeUpCMapText(r), r) : madeUpCMapText(r);
    const probe = probeBytes(r, 1 + Math.floor(r() * 24));
    const what = `parseCMap #${i}`;
    await both(what, 100, [text, probe], () => cmapForm(parseCMap(text), probe));
    // the same text as a predefined CMap's file, and as an embedded stream (latin1 bytes) that may name one
    const files = new Map<string, string>([["UniJIS-UCS2-H", madeUpCMapText(r)], ["UniGB-UCS2-H", text], ["90ms-RKSJ-H", madeUpCMapText(r)]]);
    const latin = Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
    setCMapSource(async (name) => files.get(name) ?? null);
    const emb = await embeddedCMap(Array.from(latin, (c) => String.fromCharCode(c)).join(""));
    const tsEmb = emb ? cmapForm(emb, probe) : null;
    await both(`embeddedCMap #${i}`, 102, [latin, files, probe], () => tsEmb);
    for (const name of ["90ms-RKSJ-H", "UniGB-UCS2-H", "GBK-EUC-H", "Unknown-H"]) {
      setCMapSource(async (n) => files.get(n) ?? null);
      const cm = await predefinedCMap(name);
      await both(`predefinedCMap ${name} #${i}`, 103, [name, files, probe], () => (cm ? cmapForm(cm, probe) : null));
    }
    for (const ordering of ["Japan1", "GB1", "Adobe"]) {
      setCMapSource(async (n) => files.get(n) ?? null);
      const table = await collectionCharacters(ordering);
      await both(`collectionCharacters ${ordering} #${i}`, 104, [ordering, files], () => (table ? tableForm(table) : null));
    }
    // japan1Unicode of made-up Unicode CMaps (the texts as they are, in order)
    const maps = [text, madeUpCMapText(r), madeUpCMapText(r)].slice(0, 1 + Math.floor(r() * 3));
    await both(`japan1Unicode #${i}`, 101, [maps], () => tableForm(japan1Unicode(maps.map((t) => parseCMap(t)))));
  }
}

// ---- the public CMaps -------------------------------------------------------------------------

async function publicCMaps(): Promise<void> {
  const dir = new URL("../../../public/cmaps/", import.meta.url);
  const files = new Map<string, string>();
  for (const f of readdirSync(dir)) if (!f.endsWith(".md")) files.set(f, readFileSync(join(dir.pathname, f), "utf8"));
  const r = rng(7);
  setCMapSource(async (n) => files.get(n) ?? null);
  for (const name of files.keys()) {
    const probe = probeBytes(r, 64);
    const cm = await predefinedCMap(name);
    await both(`public ${name}`, 103, [name, files, probe], () => (cm ? cmapForm(cm, probe) : null));
  }
  for (const ordering of ["Japan1", "GB1"]) {
    const table = await collectionCharacters(ordering);
    await both(`public characters ${ordering}`, 104, [ordering, files], () => (table ? tableForm(table) : null));
  }
  console.log(`public CMaps: ${files.size} files`);
}

// ---- fonts: loadFont on made-up files and on the public samples ----------------------------

const latin = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const concatAll = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** One object of a made-up file: its dictionary's entries, and its stream's data when it is a stream. */
interface Piece {
  dict: string;
  data?: Uint8Array;
  /** a bare object's body, in place of a dictionary */
  raw?: string;
}

/** A PDF file of the pieces in order: object i + 1 is pieces[i], so pieces[0] is the font (object 1). */
function assemble(pieces: Piece[]): Uint8Array {
  const parts: Uint8Array[] = [latin("%PDF-1.4\n%âãÏÓ\n")];
  pieces.forEach((p, i) => {
    const n = i + 1;
    if (p.raw !== undefined) parts.push(latin(`${n} 0 obj\n${p.raw}\nendobj\n`));
    else if (p.data) parts.push(latin(`${n} 0 obj\n<< ${p.dict} /Length ${p.data.length} >>\nstream\n`), p.data, latin("\nendstream\nendobj\n"));
    else parts.push(latin(`${n} 0 obj\n<< ${p.dict} >>\nendobj\n`));
  });
  parts.push(latin(`trailer\n<< /Root 1 0 R /Size ${pieces.length + 1} >>\n%%EOF\n`));
  return concatAll(parts);
}

/** A bare object (a number, say) for a reference to be made to. */
const bare = (raw: string): Piece => ({ dict: "", raw });

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const int = (r: () => number, n: number): number => Math.floor(r() * n);

/** A made-up ToUnicode CMap: bfchar and bfrange in the string and array forms, with names as destinations. */
function madeUpToUnicode(r: () => number): string {
  const parts = ["/CIDInit /ProcSet findresource begin\n1 begincodespacerange\n<00> <FFFF>\nendcodespacerange\n"];
  if (r() < 0.8) {
    parts.push(`${1 + int(r, 4)} beginbfchar\n`);
    for (let i = 0; i < 1 + int(r, 5); i++) {
      const dst = r() < 0.3 ? `/${pick(r, ["A", "space", "uni20AC", "bullet", "Ccedilla", "nope"])}` : `<${hex(r, pick(r, [2, 4]))}>`;
      parts.push(`<${hex(r, pick(r, [2, 4]))}> ${dst}\n`);
    }
    parts.push("endbfchar\n");
  }
  if (r() < 0.8) {
    parts.push(`${1 + int(r, 4)} beginbfrange\n`);
    for (let i = 0; i < 1 + int(r, 4); i++) {
      const lo = hex(r, 2);
      const hi = r() < 0.9 ? hex(r, 2) : hex(r, 4);
      if (r() < 0.6) parts.push(`<${lo}> <${hi}> <${hex(r, 4)}>\n`);
      else parts.push(`<${lo}> <${hi}> [<${hex(r, 4)}> <${hex(r, 4)}> /${pick(r, ["A", "bullet"])}]\n`);
    }
    parts.push("endbfrange\n");
  }
  parts.push("endcmap\n");
  return parts.join("");
}

/** A made-up Type 1 font program: cleartext with an /Encoding of names, then binary. */
function madeUpType1(r: () => number): Uint8Array {
  const names = ["A", "B", "space", "bullet", "uni20AC", "Ccedilla", "dotlessi", "zcaron"];
  const lines = ["%!PS-AdobeFont-1.0: Made 001\n/FontName /Made def\n/Encoding 256 array\n0 1 255 {1 index exch /.notdef put} for\n"];
  for (let i = 0; i < 1 + int(r, 6); i++) lines.push(`dup ${int(r, 256)} /${pick(r, names)} put\n`);
  lines.push("readonly def\ncurrentfile eexec\n");
  const bin = new Uint8Array(20 + int(r, 60));
  for (let i = 0; i < bin.length; i++) bin[i] = int(r, 256);
  return concatAll([latin(lines.join("")), bin]);
}

const BASE_FONTS = ["Helvetica", "Times-Bold", "Times-BoldItalic", "Courier", "Courier-Oblique", "Symbol", "ZapfDingbats", "ABCDEF+Arial-BoldMT", "Arial,Italic", "Foo", "CourierNew"];
const SIMPLE_ENCODINGS = ["/WinAnsiEncoding", "/MacRomanEncoding", "/StandardEncoding", "/MacExpertEncoding", "/Bogus"];
const CMAP_NAMES = ["/Identity-H", "/UniJIS-UCS2-H", "/UniJIS-UTF16-H", "/90ms-RKSJ-H", "/UniGB-UCS2-H", "/GBK-EUC-H", "/Unknown-H", "/Identity-V"];

/** A made-up font file: a font object 1 of one subtype, each optional entry in or out at random, with its objects after it. */
function madeUpFontFile(r: () => number): { bytes: Uint8Array; files: Map<string, string> } {
  const subtype = pick(r, ["Type1", "MMType1", "TrueType", "Type0", "Type3"]);
  const pieces: Piece[] = [{ dict: "" }];
  const add = (p: Piece): number => (pieces.push(p), pieces.length);
  const optional = (p: number): boolean => r() < p;
  const numbers = (n: number, max: number): string => Array.from({ length: n }, () => String(int(r, max))).join(" ");
  const widths = (): string => `[${Array.from({ length: int(r, 8) }, () => (r() < 0.1 ? `${add(bare(String(int(r, 900))))} 0 R` : String(int(r, 1000)))).join(" ")}]`;
  const files = new Map<string, string>([
    ["UniJIS-UCS2-H", madeUpToUnicode(r)],
    ["UniGB-UCS2-H", madeUpToUnicode(r)],
    ["90ms-RKSJ-H", "/Foo usecmap\n"],
  ]);
  const descriptor = (): string => {
    const parts = [`/Type /FontDescriptor /Flags ${pick(r, [0, 4, 32, 36, 6.5])} /FontName /X`];
    if (optional(0.5)) parts.push(`/MissingWidth ${int(r, 600)}`);
    if (optional(0.6)) {
      const key = pick(r, ["FontFile", "FontFile2", "FontFile3"]);
      parts.push(`/${key} ${add({ dict: "", data: optional(0.8) ? madeUpType1(r) : latin("garbage\x00\x01") })} 0 R`);
    }
    return parts.join(" ");
  };
  if (subtype === "Type0") {
    const desc: string[] = [`/Type /Font /Subtype /${pick(r, ["CIDFontType0", "CIDFontType2"])} /BaseFont /X`];
    if (optional(0.6)) desc.push(`/DW ${int(r, 1200)}`);
    if (optional(0.6)) {
      const ws: string[] = [];
      for (let i = 0; i < 1 + int(r, 4); i++) {
        const first = int(r, 200);
        ws.push(optional(0.5) ? `${first} [${numbers(1 + int(r, 4), 1000)}]` : `${first} ${first + int(r, 40)} ${int(r, 900)}`);
      }
      desc.push(`/W [${ws.join(" ")}]`);
    }
    if (optional(0.6)) desc.push(`/CIDSystemInfo << /Registry (Adobe) /Ordering (${pick(r, ["Japan1", "GB1", "Identity", "Adobe"])}) /Supplement 2 >>`);
    if (optional(0.5)) {
      const map = optional(0.5) ? "/Identity" : `${add({ dict: "", data: Uint8Array.from({ length: int(r, 400) }, () => int(r, 256)) })} 0 R`;
      desc.push(`/CIDToGIDMap ${map}`);
    }
    if (optional(0.7)) desc.push(`/FontDescriptor << ${descriptor()} >>`);
    const descNum = add({ dict: desc.join(" ") });
    const top = [`/Type /Font /Subtype /Type0 /BaseFont /X /DescendantFonts [${descNum} 0 R]`];
    if (optional(0.9)) top.push(`/Encoding ${pick(r, CMAP_NAMES)}`);
    else if (optional(0.5)) top.push(`/Encoding ${add({ dict: "", data: latin("/Foo usecmap\n<00> <FF> 1 begincidrange\n<20> <7f> 100\nendcidrange\n") })} 0 R`);
    if (optional(0.6)) top.push(`/ToUnicode ${add({ dict: "", data: latin(madeUpToUnicode(r)) })} 0 R`);
    pieces[0].dict = top.join(" ");
  } else if (subtype === "Type3") {
    const procs = ["a", "b", "space", "c"].filter(() => optional(0.6));
    const refs = procs.map((n) => `/${n} ${add({ dict: "", data: latin(`${int(r, 1000)} 0 d0 0 0 1000 1000 re f`) })} 0 R`);
    const top = [`/Type /Font /Subtype /Type3 /BaseFont /X`];
    top.push(`/FontMatrix ${pick(r, ["[0.001 0 0 0.001 0 0]", "[0.01 0 0 0.01 0 0]", "[0.002 0 0 -0.002 0 0]", "[1 0 0 1 0 0 0]", "[0.001 0 0 0.001 0 0]"])}`);
    top.push(`/CharProcs << ${refs.join(" ")} >>`);
    if (optional(0.5)) top.push("/Resources << /Font << >> >>");
    if (optional(0.8)) top.push(`/FirstChar ${int(r, 4)} /Widths ${widths()}`);
    if (optional(0.5)) top.push(`/Encoding << /Differences [${int(r, 100)} /${pick(r, ["a", "b", "space", "c", "zz"])} ${int(r, 100)} /a] >>`);
    pieces[0].dict = top.join(" ");
  } else {
    const top = [`/Type /Font /Subtype /${subtype} /BaseFont /${pick(r, BASE_FONTS)}`];
    if (optional(0.6)) top.push(`/FirstChar ${int(r, 40)}`);
    if (optional(0.6)) top.push(`/Widths ${widths()}`);
    if (optional(0.6)) top.push(`/Encoding ${pick(r, SIMPLE_ENCODINGS)}`);
    else if (optional(0.5)) {
      const diffs = [`${int(r, 256)} /${pick(r, ["A", "B", "bullet", "space", "uniXXXX", "nope"])}`];
      for (let i = 0; i < int(r, 4); i++) diffs.push(optional(0.5) ? `/${pick(r, ["A", "Ccedilla", "dotlessi"])}` : String(int(r, 256)));
      const base = optional(0.7) ? `/BaseEncoding ${pick(r, ["/WinAnsiEncoding", "/StandardEncoding", "/MacRomanEncoding"])} ` : "";
      top.push(`/Encoding << /Type /Encoding ${base}/Differences [${diffs.join(" ")}] >>`);
    }
    if (optional(0.6)) top.push(`/ToUnicode ${add({ dict: "", data: latin(madeUpToUnicode(r)) })} 0 R`);
    if (optional(0.7)) top.push(`/FontDescriptor << ${descriptor()} >>`);
    pieces[0].dict = top.join(" ");
  }
  return { bytes: assemble(pieces), files };
}

/** A made-up file cut short or with bytes changed, as a damaged file is read. */
function damagedBytes(b: Uint8Array, r: () => number): Uint8Array {
  if (r() < 0.4) return b.slice(0, int(r, b.length));
  const out = b.slice();
  for (let i = 0; i < 1 + int(r, 6); i++) out[int(r, out.length)] = int(r, 256);
  return out;
}

/** The codes a font is asked for: every byte value, and a few two-byte codes. */
function codesFor(r: () => number): number[] {
  const out: number[] = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0; i < 8; i++) out.push(pick(r, [0x20, 0x3042, 0x65e5, 0x2f47, 0xd840, 0xff, 0x100]) + int(r, 3) - 1);
  return out;
}

/** The module's outcome as a font form: the codes, widths, texts and Type 3 procedures a probe reads. */
function fontForm(f: FontLoad, codes: number[], probe: Uint8Array): unknown {
  const t3 = f.type3;
  return {
    twoByte: f.twoByte,
    codes: f.codes ? f.codes(probe) : null,
    widths: codes.map((c) => f.width(c)),
    texts: codes.map((c) => f.text(c)),
    type3: t3
      ? {
          matrix: t3.matrix,
          resources: t3.resources !== null,
          procs: codes.map((c) => {
            const s = t3.proc(c);
            return s ? s.raw : null;
          }),
        }
      : null,
  };
}

type FontLoad = Awaited<ReturnType<typeof loadFont>>;

/** loadFont of one font object of a file, checked with the module to the bit. */
async function fontCase(what: string, bytes: Uint8Array, num: number, gen: number, codes: number[], probe: Uint8Array, files: Map<string, string>): Promise<void> {
  setCMapSource(async (n) => files.get(n) ?? null);
  const r = new Reader(bytes);
  try {
    await r.open();
  } catch {
    skipped++;
    return;
  }
  const d = r.get(new Ref(num, gen));
  if (!(d instanceof Map)) {
    skipped++;
    return;
  }
  let t: Outcome;
  try {
    t = { ok: true, value: fontForm(await loadFont(r, d), codes, probe) };
  } catch (e) {
    t = { ok: false, error: (e as Error).message };
  }
  await compare(what, t, 105, [bytes, num, gen, codes, probe, files]);
}

async function fontCases(seed: number, count: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    const { bytes, files } = madeUpFontFile(r);
    const codes = codesFor(r);
    const probe = probeBytes(r, 1 + int(r, 24));
    await fontCase(`font #${i}`, bytes, 1, 0, codes, probe, files);
    await fontCase(`font #${i} cut`, damagedBytes(bytes, r), 1, 0, codes, probe, files);
    await fontCase(`font #${i} changed`, damagedBytes(bytes, r), 1, 0, codes, probe, files);
  }
}

// ---- the public samples' fonts ----------------------------------------------------------------

const SAMPLE_ROOT = join(homedir(), "Desktop/openvwx-scratch/version-samples/pdf");
const STRIDE = Number(process.env.PDF_SAMPLE_STRIDE ?? 10);

/** Every PDF under a folder, recursively, sorted. */
function pdfsUnder(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...pdfsUnder(p));
    else if (e.name.toLowerCase().endsWith(".pdf")) out.push(p);
  }
  return out;
}

const FONT_SUBTYPES = new Set(["Type1", "MMType1", "TrueType", "Type0", "Type3"]);

/** The font objects of a file: their object number and generation, as the reader scans them. */
async function fontObjects(bytes: Uint8Array): Promise<[number, number][] | null> {
  const r = new Reader(bytes);
  try {
    await r.open();
  } catch {
    return null;
  }
  const out: [number, number][] = [];
  for (const [n, , gen] of scanObjects(bytes)) {
    const d = r.get(new Ref(n, gen));
    if (d instanceof Map && d.get("Subtype") instanceof Name && FONT_SUBTYPES.has((d.get("Subtype") as Name).v)) out.push([n, gen]);
  }
  return out;
}

async function sampleFonts(): Promise<{ bytes: Uint8Array; fonts: [number, number][] }[]> {
  const files = pdfsUnder(SAMPLE_ROOT).filter((_, i) => i % STRIDE === 0);
  const out: { bytes: Uint8Array; fonts: [number, number][] }[] = [];
  for (const f of files) {
    const bytes = new Uint8Array(readFileSync(f));
    const fonts = await fontObjects(bytes);
    if (fonts && fonts.length) out.push({ bytes, fonts });
  }
  return out;
}

const PUBLIC_CMAPS = new Map<string, string>();
for (const f of readdirSync(new URL("../../../public/cmaps/", import.meta.url))) {
  if (!f.endsWith(".md")) PUBLIC_CMAPS.set(f, readFileSync(new URL(`../../../public/cmaps/${f}`, import.meta.url), "utf8"));
}

async function sampleFontCases(samples: { bytes: Uint8Array; fonts: [number, number][] }[]): Promise<void> {
  const r = rng(99);
  for (const s of samples) {
    for (const [n, gen] of s.fonts) {
      await fontCase(`sample font ${n}`, s.bytes, n, gen, codesFor(r), probeBytes(r, 16), PUBLIC_CMAPS);
    }
  }
}

/** The time of loadFont (with each code's width and text) over the largest sample's fonts, module and TypeScript. */
async function fontTiming(samples: { bytes: Uint8Array; fonts: [number, number][] }[]): Promise<void> {
  if (!samples.length) return;
  const big = samples.reduce((a, b) => (b.bytes.length > a.bytes.length ? b : a));
  const codes = Array.from({ length: 256 }, (_, i) => i);
  const probe = new Uint8Array([0, 0x41, 0x30, 0x42]);
  setCMapSource(async (n) => PUBLIC_CMAPS.get(n) ?? null);
  let t0 = performance.now();
  for (const [n, gen] of big.fonts) {
    const r = new Reader(big.bytes);
    await r.open();
    const d = r.get(new Ref(n, gen));
    if (d instanceof Map) fontForm(await loadFont(r, d), codes, probe);
  }
  const ts = performance.now() - t0;
  t0 = performance.now();
  for (const [n, gen] of big.fonts) await rustOutcome(105, [big.bytes, n, gen, codes, probe, PUBLIC_CMAPS]);
  const rs = performance.now() - t0;
  console.log(`loadFont over the largest sample's ${big.fonts.length} fonts (${big.bytes.length} bytes): TypeScript ${ts.toFixed(0)} ms, module ${rs.toFixed(0)} ms`);
}

// ---- run -------------------------------------------------------------------------------------

const started = performance.now();
await cmapCases(11, Number(process.env.CMAP_CASES ?? 600));
await publicCMaps();
await fontCases(21, Number(process.env.FONT_CASES ?? 150));
const samples = await sampleFonts();
await sampleFontCases(samples);
console.log(`${samples.length} sample files, ${samples.reduce((n, s) => n + s.fonts.length, 0)} font objects`);
await fontTiming(samples);
console.log(`${skipped} skipped (not a font or a file the reader can't open)`);
console.log(`${mapsWithEntries} CMaps with entries, ${codesRead} codes read`);
console.log(`${compared} compared, ${cases} cases, ${failures} failures, ${handed} handed to the TypeScript, ${traps} traps`);
for (const [why, n] of handedWhy) console.log(`  handed (${n}): ${why}`);
console.log(`${((performance.now() - started) / 1000).toFixed(1)} s`);
if (failures > 0 || traps > 0) process.exitCode = 1;
