// Checks dxf.wasm (the Rust in ../rust) against read.ts, for the steps it ports so far: dxfHeaderVariables, which reads
// the group code pairs (ASCII and binary), the sections and the HEADER variables. The same Map, or the same error
// message, to the bit. Run from web/:
//   npx tsx packages/dxf/src/dxfWasm.check.ts </dev/null
// On the public samples (DXF_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/dxf, recursively), on made-up
// ASCII and binary files (every code range, the code pages, escapes, odd line endings, BOMs, bad codes), the same files
// cut short and scrambled, and on a 50,000-entity file and the largest sample, timed, TypeScript then WebAssembly.
// A trap or a message that differs fails. A file the module hands to the TypeScript (a code page only the engine
// decodes) is counted, not compared. Set DXF_WASM_ROUNDS for more made-up files (default 1).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { decodeLatin1, differ, HandedToTypeScript } from "@rodeo.build/format";
import {
  aciColor,
  blocksOf,
  dxfCodePage,
  dxfHeaderVariables as dxfHeaderVariablesTs,
  dxfMlineStyles as dxfMlineStylesTs,
  dxfTextDecoder,
  entriesOf,
  headerNum,
  insUnits,
  readPairs,
  sectionsOf,
  tablesOf,
} from "./read.ts";
import { dxfHeaderVariables, dxfMlineStyles } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../dxf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `dxf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing one input --------------------------------------------------------------------------------------

let compared = 0;
let handed = 0;
let firstDiff = "";

/** read.ts's result or message, and dxf.wasm's; a hand-off to the TypeScript is counted and not compared. */
function compare(input: string | Uint8Array, what: string): void {
  let ts: { ok?: unknown; error?: string };
  try {
    ts = { ok: dxfHeaderVariablesTs(input) };
  } catch (e) {
    ts = { error: (e as Error).message };
  }
  let rust: { ok?: unknown; error?: string; handed?: boolean };
  try {
    rust = { ok: wasm.strict(1, [input]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) rust = { handed: true };
    else if (e instanceof WebAssembly.RuntimeError) rust = { error: `TRAP ${e.message}` };
    else rust = { error: (e as Error).message };
  }
  compared++;
  if (rust.handed) {
    handed++;
    return;
  }
  let d: string;
  if (ts.error !== undefined || rust.error !== undefined) {
    d = ts.error === rust.error ? "" : `error ${JSON.stringify(rust.error)} is not ${JSON.stringify(ts.error)}`;
  } else {
    d = differ(rust.ok, ts.ok);
  }
  if (d && !firstDiff) firstDiff = `${d}\n     in ${what}`;
}

// ---- the public samples ---------------------------------------------------------------------------------------

/** index.ts's dxfText: the text of a non-binary file, UTF-8 when valid, else its header's code page. */
function asciiText(bytes: Uint8Array): string {
  let utf8 = true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    utf8 = false;
  }
  const encoding = utf8 ? "utf-8" : (dxfCodePage(bytes) ?? "windows-1252");
  return dxfTextDecoder(encoding).decode(bytes);
}

/** Every file under a folder, recursively, in name order. */
function filesUnder(folder: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(folder).sort()) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else if (/\.dxf$/i.test(name)) out.push(path);
  }
  return out;
}

const SAMPLES = process.env.DXF_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dxf");
const sampleFiles = existsSync(SAMPLES) ? filesUnder(SAMPLES) : [];
let sampleCount = 0;
for (const path of sampleFiles) {
  const data = new Uint8Array(readFileSync(path));
  const label = path.slice(SAMPLES.length + 1);
  // the editor's reading: a binary file as bytes, an ASCII one as its text; the bytes too (the module decodes them)
  compare(data, `${label} (bytes)`);
  if (!(data.length >= 22 && new TextDecoder("latin1").decode(data.subarray(0, 18)) === "AutoCAD Binary DXF")) compare(asciiText(data), `${label} (text)`);
  sampleCount++;
}
check(true, `${sampleCount} public samples read (${sampleFiles.length === 0 ? "no sample folder here" : SAMPLES})`);
check(!firstDiff, `public samples: the same HEADER variables as read.ts${firstDiff ? `: ${firstDiff}` : ""}`);

// ---- the Windows-1252 decoder that read.ts now uses ----------------------------------------------------------

{
  // the Encoding standard's windows-1252 for 0x80 to 0x9f (the browsers' answer); Node's own TextDecoder gives other
  // characters, or none, for these bytes, so read.ts no longer uses it
  const high = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178];
  const odd: string[] = [];
  for (let b = 0; b < 256; b++) {
    const want = b >= 0x80 && b < 0xa0 ? String.fromCharCode(high[b - 0x80]) : String.fromCharCode(b);
    if (decodeLatin1(Uint8Array.of(b)) !== want || dxfTextDecoder("windows-1252").decode(Uint8Array.of(b)) !== want) odd.push(`0x${b.toString(16)}`);
  }
  check(odd.length === 0, `read.ts's Windows-1252 decoder is the Encoding standard's table for all 256 bytes${odd.length ? `; differs at ${odd.join(", ")}` : ""}`);
}

// ---- made-up files ----------------------------------------------------------------------------------------------

/** A seeded generator (mulberry32), so a failure can be run again. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ["$INSUNITS", "$ACADVER", "$DWGCODEPAGE", "$EXTMIN", "$EXTMAX", "$LTSCALE", "$insbase", "$FOO", "$TDUPDATE", "  $SPACED ", "", "$", "$EXTMIN", "$DIMSCALE", "$CLAYER", "$PLINEGEN"];
const CODES = [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 20, 21, 30, 31, 40, 41, 42, 50, 60, 62, 70, 71, 90, 100, 140, 147, 160, 170, 210, 220, 230, 270, 280, 290, 300, 310, 370, 400, 410, 420, 440, 1000, 1001, 1004, 1010, 1040, 1071, 999];
const VALUES = [
  "1", "-0", "0", "12.5", "1e3", "0x1F", "  7  ", "", "abc", "NaN", "Infinity", "-Infinity", "1.5e400", "0.0000001", "\\U+00E9", "x\\U+4E2D", "\\M+1A2B", "\\U+D800",
  "\\U+1F600", "\\U+0041", "\\U+00410", "\\U+12345678", "\\U+0000", "ANSI_1252", "ANSI_932", "ANSI_1251", "ANSI_1361", "AC1015", "AC1009", "EOF", "SECTION", "HEADER",
  "ENDSEC", "LINE", "9", "--3", "+4", "12abc", "é café", "中文", "﻿", "a\\U+00E9b\\M+5",
];

/** A made-up ASCII file: sections, header variables with their values, entities, and the odd thing a file can hold. */
function asciiFile(r: () => number): string {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const eol = pick(["\n", "\r\n", "\r", "\n", "\r\n"]);
  const pairs: [number, string][] = [];
  if (r() < 0.9) pairs.push([0, "SECTION"], [2, "HEADER"]);
  const vars = Math.floor(r() * 12);
  for (let k = 0; k < vars; k++) {
    pairs.push([9, pick(NAMES)]);
    const n = Math.floor(r() * 4);
    for (let j = 0; j < n; j++) {
      const code = r() < 0.5 ? pick([10, 20, 30, 40, 50, 70, 90, 140, 170, 210, 270, 370, 400, 420, 1071]) : pick(CODES);
      const value = r() < 0.5 ? String(Math.round((r() - 0.5) * 1e6) / 1000) : pick(VALUES);
      pairs.push([code, value]);
    }
  }
  if (r() < 0.9) pairs.push([0, "ENDSEC"]);
  if (r() < 0.7) pairs.push([0, "SECTION"], [2, "ENTITIES"]);
  const ents = Math.floor(r() * 4);
  for (let k = 0; k < ents; k++) pairs.push([0, pick(["LINE", "CIRCLE", "text", " MTEXT "])], [8, pick(["0", "Walls", "\\U+00E9"])], [10, "1.0"], [20, pick(VALUES)]);
  if (r() < 0.8) pairs.push([0, "ENDSEC"], [0, "EOF"]);
  let text = pairs.map(([c, v]) => `${c === 0 || r() < 0.97 ? String(c).padStart(r() < 0.1 ? 3 : 1, " ") : "x"}${eol}${v}`).join(eol);
  if (r() < 0.05) text += eol + "7";
  if (r() < 0.05) text = "﻿" + text;
  return text + (r() < 0.5 ? eol : "");
}

/** The code range a code falls in, and the value a binary DXF writes for it. */
function binaryValue(code: number, r: () => number): Uint8Array {
  const out: number[] = [];
  const f64 = (x: number): number[] => Array.from(new Uint8Array(new Float64Array([x]).buffer));
  const i16 = (x: number): number[] => [x & 0xff, (x >> 8) & 0xff];
  if ((code >= 310 && code < 320) || code === 1004) {
    const n = Math.floor(r() * 6);
    out.push(n);
    for (let k = 0; k < n; k++) out.push(Math.floor(r() * 256));
  } else if ((code >= 60 && code < 80) || (code >= 170 && code < 180) || (code >= 270 && code < 290) || (code >= 370 && code < 390) || (code >= 400 && code < 410) || (code >= 1060 && code < 1071)) {
    out.push(...i16(Math.floor((r() - 0.5) * 65536)));
  } else if ((code >= 90 && code < 100) || (code >= 420 && code < 430) || (code >= 440 && code < 460) || code === 1071) {
    const v = Math.floor((r() - 0.5) * 2 ** 32);
    out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  } else if (code >= 160 && code < 170) {
    for (let k = 0; k < 8; k++) out.push(Math.floor(r() * 256));
  } else if ((code >= 10 && code < 60) || (code >= 110 && code < 150) || (code >= 210 && code < 240) || (code >= 460 && code < 470) || (code >= 1010 && code < 1060)) {
    out.push(...f64(r() < 0.1 ? NaN : (r() - 0.5) * 1000));
  } else if (code >= 290 && code <= 299) {
    out.push(Math.floor(r() * 256));
  } else {
    const strings = ["", "ABC", "EOF", "  eof  ", "\\U+00E9x", "\\M+1A2B", "\\U+D800", "\\U+4E2D\\U+1F600", "café", "éè\u0080\u0081"];
    const s = r() < 0.6 ? pickOf(strings, r) : String.fromCharCode(...Array.from({ length: Math.floor(r() * 12) }, () => 1 + Math.floor(r() * 254)));
    // a string's bytes: its characters below 256 (UTF-8 for the 2007 files is the same for ASCII)
    out.push(...Array.from(s, (c) => c.charCodeAt(0) & 0xff), 0);
  }
  return Uint8Array.from(out);
}

function pickOf<T>(xs: readonly T[], r: () => number): T {
  return xs[Math.floor(r() * xs.length)];
}

/** A made-up binary DXF: the sentinel, a version and a code page, then random pairs in the version's code width. */
function binaryFile(r: () => number): Uint8Array {
  const sentinel = Array.from("AutoCAD Binary DXF\r\n\x1a\0", (c) => c.charCodeAt(0));
  const version = pickOf(["AC1009", "AC1006", "AC1012", "AC1015", "AC1021", "AC1027", "", "AC1003"], r);
  const page = pickOf(["ANSI_1252", "ANSI_932", "ANSI_1251", "", "DOS437", "ANSI_1252"], r);
  const r12 = version <= "AC1009";
  const out: number[] = [...sentinel];
  const pair = (code: number, value: Uint8Array): void => {
    if (r12 && code < 255) out.push(code);
    else if (r12) out.push(255, code & 0xff, code >> 8);
    else out.push(code & 0xff, code >> 8);
    for (const b of value) out.push(b);
  };
  const str = (s: string): Uint8Array => Uint8Array.from([...Array.from(s, (c) => c.charCodeAt(0) & 0xff), 0]);
  pair(9, str("$ACADVER"));
  pair(1, str(version));
  pair(9, str("$DWGCODEPAGE"));
  pair(3, str(page));
  const n = Math.floor(r() * 14);
  for (let k = 0; k < n; k++) {
    if (r() < 0.2) {
      pair(9, str(pickOf(NAMES, r)));
      continue;
    }
    const code = r() < 0.3 ? pickOf([2, 6, 7, 8], r) : pickOf(CODES.filter((c) => c < 999), r);
    pair(code, binaryValue(code, r));
  }
  if (r() < 0.7) pair(0, str("EOF"));
  return Uint8Array.from(out);
}

const ROUNDS = Number(process.env.DXF_WASM_ROUNDS ?? 1);
const ASCII_FILES = 1500 * ROUNDS;
const BINARY_FILES = 1500 * ROUNDS;
const CUT = 800 * ROUNDS;

let t = performance.now();
{
  const r = rng(20261209);
  for (let k = 0; k < ASCII_FILES; k++) {
    const text = asciiFile(r);
    compare(text, `made-up ASCII ${k}`);
    compare(new TextEncoder().encode(text), `made-up ASCII ${k} (bytes)`);
  }
}
check(!firstDiff, `${ASCII_FILES.toLocaleString("en")} made-up ASCII files, whole, as text and as bytes, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
console.log(`     (${((performance.now() - t) / 1000).toFixed(1)} s)`);

t = performance.now();
{
  const r = rng(77);
  for (let k = 0; k < BINARY_FILES; k++) {
    const data = binaryFile(r);
    compare(data, `made-up binary ${k}`);
    compare(decodeLatin1(data), `made-up binary ${k} (as Windows-1252 text)`);
  }
}
check(!firstDiff, `${BINARY_FILES.toLocaleString("en")} made-up binary files, whole and as text, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
console.log(`     (${((performance.now() - t) / 1000).toFixed(1)} s)`);

t = performance.now();
{
  // the same files cut short, with bytes changed, and with a line dropped
  const r = rng(4242);
  for (let k = 0; k < CUT; k++) {
    const data = binaryFile(r);
    const cut = data.subarray(0, Math.floor(r() * (data.length + 1)));
    compare(cut, `cut binary ${k}`);
    const flipped = Uint8Array.from(data);
    for (let j = 0; j < 1 + Math.floor(r() * 4); j++) flipped[Math.floor(r() * flipped.length)] = Math.floor(r() * 256);
    compare(flipped, `scrambled binary ${k}`);
    const text = asciiFile(r);
    compare(text.slice(0, Math.floor(r() * (text.length + 1))), `cut ASCII ${k}`);
    const lines = text.split("\n");
    if (lines.length > 2) {
      lines.splice(Math.floor(r() * lines.length), 1);
      compare(lines.join("\n"), `ASCII ${k} with a line dropped`);
    }
  }
}
check(!firstDiff, `${(CUT * 4).toLocaleString("en")} files cut short, scrambled and with a line dropped, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
console.log(`     (${((performance.now() - t) / 1000).toFixed(1)} s)`);

// ---- escapes and the named cases ------------------------------------------------------------------------------

{
  const escapes = ["\\U+00E9", "\\U+4E2D", "\\U+D83D\\U+DE00", "\\U+1F600", "\\U+0041\\U+42", "\\U+12345678", "\\U+0000", "\\M+1A2B", "\\M+6X", "\\u+00E9", "\\U+00", "\\U+004"];
  for (const e of escapes) {
    for (const code of [2, 6, 7, 8, 1]) {
      compare(`0\nSECTION\n2\nHEADER\n9\n$X\n1\na${e}b\n${code}\nq${e}\n0\nENDSEC\n0\nEOF\n`, `escape ${e} in code ${code}`);
    }
  }
  check(!firstDiff, `escapes named in name codes, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
}

// ---- the big files, timed, TypeScript then WebAssembly -----------------------------------------------------------

function bigAscii(entities: number): string {
  const lines: string[] = ["0", "SECTION", "2", "HEADER"];
  for (let k = 0; k < 200; k++) lines.push("9", `$VAR${k}`, "40", String(k * 1.5), "10", "1.0", "20", "2.0");
  lines.push("0", "ENDSEC", "0", "SECTION", "2", "ENTITIES");
  for (let k = 0; k < entities; k++) lines.push("0", "LINE", "8", "Walls", "10", String(k), "20", String(k / 3), "11", "5.5", "21", "2.25", "62", "3");
  lines.push("0", "ENDSEC", "0", "EOF");
  return lines.join("\n") + "\n";
}

function timed(label: string, run: () => unknown): number {
  const start = performance.now();
  run();
  const ms = performance.now() - start;
  console.log(`     ${label}: ${ms.toFixed(1)} ms`);
  return ms;
}

const big = new TextEncoder().encode(bigAscii(50_000));
let tsMs = timed(`read.ts, 50,000-entity ASCII (${(big.length / 1e6).toFixed(1)} MB)`, () => dxfHeaderVariablesTs(big));
let rustMs = timed(`dxf.wasm, the same`, () => wasm.strict(1, [big]));
check(!differ(wasm.strict(1, [big]), dxfHeaderVariablesTs(big)), `the 50,000-entity file reads the same (TS ${tsMs.toFixed(0)} ms, wasm ${rustMs.toFixed(0)} ms)`);

if (sampleFiles.length > 0) {
  const largest = sampleFiles.reduce((a, b) => (statSync(a).size >= statSync(b).size ? a : b));
  // an ASCII file that is not UTF-8 is read from its text (the module hands its bytes to the TypeScript)
  const bytes = new Uint8Array(readFileSync(largest));
  const binary = bytes.length >= 22 && new TextDecoder("latin1").decode(bytes.subarray(0, 18)) === "AutoCAD Binary DXF";
  const data = binary ? bytes : asciiText(bytes);
  tsMs = timed(`read.ts, the largest sample (${(bytes.length / 1e6).toFixed(2)} MB)`, () => dxfHeaderVariablesTs(data));
  rustMs = timed(`dxf.wasm, the same`, () => wasm.strict(1, [data]));
  check(!differ(wasm.strict(1, [data]), dxfHeaderVariablesTs(data)), `the largest sample reads the same (TS ${tsMs.toFixed(1)} ms, wasm ${rustMs.toFixed(1)} ms)`);
}

// ---- step 1: the TABLES, the BLOCKS, $INSUNITS and the colour table -----------------------------------------------

/** The TABLES and BLOCKS made up: LAYER, LTYPE, STYLE and VIEW records with extended data (apps named like the
 *  Object.prototype keys too), blocks with xref flags, entities before the first block. */
function tablesAndBlocksFile(r: () => number): string {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const apps = ["AcCmTransparency", "constructor", "__proto__", "ACAD", "toString", "1234", "AcCmTransparency"];
  const rec = (kind: string): [number, string][] => {
    const out: [number, string][] = [[0, kind], [2, pick(["Walls", " walls ", "0", "Ä", "dims", "", "Rooms"])]];
    const n = Math.floor(r() * 7);
    for (let k = 0; k < n; k++) {
      const code = pick([6, 62, 70, 370, 420, 347, 3, 40, 41, 50, 49, 71, 10, 20, 11, 21, 31, 12, 22, 32, 42, 1001, 1000, 1002, 1070, 1071, 1040]);
      if (code === 1001) out.push([1001, pick(apps)]);
      else out.push([code, r() < 0.5 ? String(Math.round((r() - 0.5) * 2000) / 10) : pick(VALUES)]);
    }
    return out;
  };
  const pairs: [number, string][] = [[0, "SECTION"], [2, "TABLES"]];
  const records = Math.floor(r() * 12);
  for (let k = 0; k < records; k++) pairs.push(...rec(pick(["LAYER", "LTYPE", "STYLE", "VIEW", "VPORT", "APPID", "UCS", "BLOCK_RECORD", "DIMSTYLE", "TABLE"])));
  pairs.push([0, "ENDSEC"], [0, "SECTION"], [2, "BLOCKS"]);
  if (r() < 0.5) pairs.push([0, "LINE"], [8, "0"], [10, "1"]);
  const blocks = Math.floor(r() * 5);
  for (let k = 0; k < blocks; k++) {
    pairs.push([0, "BLOCK"], [2, pick(["Door", "door", "Door ", "x", "XREF1"])], [70, String(pick([0, 4, 8, 12, 1, 5, 9]))], [10, String(r() * 10)], [20, "0"], [30, pick(["0", "2.5", "x"])]);
    if (r() < 0.5) pairs.push([1, pick(["C:\\plans\\a.dwg", "", "a.dxf"])]);
    const ents = Math.floor(r() * 3);
    for (let j = 0; j < ents; j++) pairs.push([0, "CIRCLE"], [8, pick(["0", "Walls"])], [40, "2"]);
    pairs.push([0, "ENDBLK"]);
  }
  pairs.push([0, "ENDSEC"], [0, "EOF"]);
  return pairs.map(([c, v]) => `${c}\n${v}`).join("\n") + "\n";
}

/** The TypeScript's blocks, in dxf.wasm's shape (a Map by name, and the xrefs). */
function blocksPlain(file: string | Uint8Array): unknown {
  const s = sectionsOf(readPairs(file));
  const { blocks, xrefs } = blocksOf(entriesOf(s.get("BLOCKS") ?? []));
  const entry = (e: { type: string; pairs: { code: number; value: string }[] }) => ({ type: e.type, pairs: e.pairs.map((p) => ({ code: p.code, value: p.value })) });
  return {
    blocks: new Map([...blocks].map(([k, b]) => [k, { base: b.base, baseZ: b.baseZ, entries: b.entries.map(entry) }])),
    xrefs: xrefs.map((x) => ({ name: x.name, path: x.path, overlay: x.overlay, base: x.base })),
  };
}

/** Compares a dxf.wasm operation with a TypeScript function on one input, as `compare` does for the headers. */
function compareOp(op: number, input: string | Uint8Array, tsRun: (i: string | Uint8Array) => unknown, what: string): void {
  let ts: { ok?: unknown; error?: string };
  try {
    ts = { ok: tsRun(input) };
  } catch (e) {
    ts = { error: (e as Error).message };
  }
  let rust: { ok?: unknown; error?: string; handed?: boolean };
  try {
    rust = { ok: wasm.strict(op, [input]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) rust = { handed: true };
    else rust = { error: (e as Error).message };
  }
  compared++;
  if (rust.handed) {
    handed++;
    return;
  }
  const d = ts.error !== undefined || rust.error !== undefined ? (ts.error === rust.error ? "" : `error ${JSON.stringify(rust.error)} is not ${JSON.stringify(ts.error)}`) : differ(rust.ok, ts.ok);
  if (d && !firstDiff) firstDiff = `${d}\n     in op ${op}: ${what}`;
}

const tablesTs = (file: string | Uint8Array): unknown => {
  const s = sectionsOf(readPairs(file));
  return tablesOf(entriesOf(s.get("TABLES") ?? []), headerNum(s.get("HEADER"), "$LTSCALE", 40, 1));
};
const insTs = (file: string | Uint8Array): number => insUnits(sectionsOf(readPairs(file)).get("HEADER"));

{
  const r = rng(9090);
  const before = firstDiff;
  for (let k = 0; k < 1200 * ROUNDS; k++) {
    const text = tablesAndBlocksFile(r);
    compareOp(2, text, tablesTs, `tables ${k}`);
    compareOp(3, text, blocksPlain, `blocks ${k}`);
    compareOp(4, text, insTs, `insunits ${k}`);
    const cut = text.slice(0, Math.floor(r() * text.length));
    compareOp(2, cut, tablesTs, `cut tables ${k}`);
    compareOp(3, cut, blocksPlain, `cut blocks ${k}`);
  }
  for (const path of sampleFiles) {
    const bytes = new Uint8Array(readFileSync(path));
    const binary = bytes.length >= 22 && new TextDecoder("latin1").decode(bytes.subarray(0, 18)) === "AutoCAD Binary DXF";
    const data: string | Uint8Array = binary ? bytes : asciiText(bytes);
    compareOp(2, data, tablesTs, `${path} tables`);
    compareOp(3, data, blocksPlain, `${path} blocks`);
    compareOp(4, data, insTs, `${path} insunits`);
  }
  check(firstDiff === before, `tables, blocks and $INSUNITS of made-up and sample files read the same${firstDiff ? `: ${firstDiff}` : ""}`);
}

{
  // aciColor on whole and fractional indices, and far outside the table
  const values = [0, 1, 6.5, 7, 7.4, 7.5, -7, -0.4, 8, 9, 10, 249, 250, 255, 256, 257, -255, 1e300, -1e300, NaN, Infinity, -Infinity, 0.5, -0];
  for (let k = -300; k <= 300; k++) values.push(k);
  let bad = "";
  for (const v of values) {
    const ours = wasm.strict(5, [v]) as number;
    if (!Object.is(ours, aciColor(v)) && !bad) bad = `${v}: ${ours} is not ${aciColor(v)}`;
  }
  check(!bad, `aciColor of ${values.length} indices, whole, fractional and out of range, the same${bad ? `: ${bad}` : ""}`);
}

/** A made-up OBJECTS section: MLINESTYLE objects with their groups in any order, and other objects that share their handles. */
function objectsFile(r: () => number): string {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const handles = ["1A", "1a", "2B", "2B", "ff", "0", "", "  3c ", "NOPE", "1F"];
  const values = ["1", "-0.5", "0", "7", "256", "12.75", "1e3", "NaN", "", "abc", "16777215", "16777216", "-1", "4294967297", "BYLAYER", "bylayer", "Dashed", "CONTINUOUS", "  byblock ", "Ünï", "1.5e400"];
  const out: string[] = ["0", "SECTION", "2", "OBJECTS"];
  const objects = 1 + Math.floor(r() * 6);
  for (let k = 0; k < objects; k++) {
    const type = pick(["MLINESTYLE", "MLINESTYLE", "MLINESTYLE", "DICTIONARY", "GROUP"]);
    out.push("0", type);
    if (r() < 0.9) out.push("5", pick(handles));
    if (r() < 0.8) out.push("2", pick(["STANDARD", "  Wall  ", "", "Dup"]));
    if (r() < 0.8) out.push("70", pick(["0", "1", "2", "3", "16", "32", "64", "256", "512", "1024", "2047", "1000000000", "-5", "4294967295", "x", "2.5"]));
    const elements = Math.floor(r() * 5);
    if (r() < 0.5) out.push("62", pick(values));
    if (r() < 0.3) out.push("420", pick(values));
    for (let j = 0; j < elements; j++) {
      out.push("49", pick(values));
      if (r() < 0.7) out.push("62", pick(values));
      if (r() < 0.4) out.push("420", pick(values));
      if (r() < 0.6) out.push("6", pick(values));
      if (r() < 0.3) out.push("51", pick(values), "52", pick(values));
    }
    if (r() < 0.3) out.push("3", pick(values));
  }
  out.push("0", "ENDSEC", "0", "EOF");
  let text = "";
  for (let i = 0; i < out.length; i += 2) text += `${out[i].padStart(r() < 0.1 ? 3 : 1, " ")}\n${out[i + 1]}\n`;
  return text;
}

const mlineTs = (file: string | Uint8Array): unknown => dxfMlineStylesTs(file);

{
  const r = rng(6060);
  const before = firstDiff;
  for (let k = 0; k < 1200 * ROUNDS; k++) {
    const text = objectsFile(r);
    compareOp(6, text, mlineTs, `mline styles ${k}`);
    compareOp(6, new TextEncoder().encode(text), mlineTs, `mline styles bytes ${k}`);
    compareOp(6, text.slice(0, Math.floor(r() * text.length)), mlineTs, `cut mline styles ${k}`);
  }
  for (const path of sampleFiles) {
    const bytes = new Uint8Array(readFileSync(path));
    const binary = bytes.length >= 22 && new TextDecoder("latin1").decode(bytes.subarray(0, 18)) === "AutoCAD Binary DXF";
    const data: string | Uint8Array = binary ? bytes : asciiText(bytes);
    compareOp(6, data, mlineTs, `${path} mline styles`);
  }
  check(firstDiff === before, `MLINESTYLE objects of made-up and sample files read the same${firstDiff ? `: ${firstDiff}` : ""}`);
}

// ---- routing: index.ts gives read.ts's result with the module out -------------------------------------------------

await wasm.use(null);
{
  const sample = new TextEncoder().encode("0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n9\n$EXTMIN\n10\n1\n20\n2\n30\n3\n0\nENDSEC\n0\nEOF\n");
  check(!differ(dxfHeaderVariables(sample), dxfHeaderVariablesTs(sample)), "with the module out, index.ts's dxfHeaderVariables gives read.ts's");
  check(!differ(dxfMlineStyles(sample), dxfMlineStylesTs(sample)), "with the module out, index.ts's dxfMlineStyles gives read.ts's");
}

console.log(`${compared.toLocaleString("en")} inputs compared; ${handed} handed to the TypeScript (a code page only the engine decodes)`);
console.log(failures === 0 ? "ALL OK" : `${failures} FAILED`);
if (failures > 0) process.exit(1);
