// Checks that dxf.wasm reads the text of a DXF file in the code page its header names, as read.ts does (../rust/src/read.rs
// file_text and binary strings, johab.rs, codepage.rs). The fixtures are made here, in memory, never read from disk: ASCII
// and binary files (AC1009 with one-byte codes, AC1015, AC1032), each in every code page the module reads (ANSI_1250 to
// ANSI_1258, ANSI_874, ANSI_10000, the single-byte pages; ANSI_932, 936, 949 and 950; ANSI_1361 Johab), an unknown page
// (ANSI_437, read as Windows-1252), no page, UTF-8 text in a file that names a page, a cut UTF-8 character and a byte order
// mark. Most of each text is made of the bytes and codes the module reads in the page (the module's own answer, from
// operations 38 and 35, picks them), and some is invalid: a stray byte, a lead with no trail, a byte the page leaves
// unmapped. Each file's drawing (a layer, a TEXT and an MTEXT with \M+ and \U+ escapes in them) and its header variables
// are read by read.ts and by dxf.wasm and compared as JSON. A file the module hands to the TypeScript is counted, not
// compared. Run from web/:
//   node --import tsx packages/dxf/src/dxfCodePageRead.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { parseDxf as parseDxfTs, dxfHeaderVariables as headerTs } from "./read.ts";
import { dxfHeaderVariables, parseDxfWasm, wasm } from "./index.ts";

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// a seeded generator, so a failure is the same on every run
let seed = 0x6d2b79f5;
const rand = (n: number): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed % n;
};
const pick = <T,>(xs: readonly T[]): T => xs[rand(xs.length)];

/** The bytes a file text may hold: never a line end, or a NUL (a binary string ends at one). */
const usable = (b: number): boolean => b !== 0x0a && b !== 0x0d && b !== 0x00;
const anyByte = (): number => {
  for (;;) {
    const b = 1 + rand(255);
    if (usable(b)) return b;
  }
};
const range = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, i) => from + i).filter(usable);

/** A text of `len` bytes; `dirty` puts invalid bytes among them (half the files are clean, so most are read in the module). */
type Gen = (len: number, dirty: boolean) => number[];

/** The module's answer on each item: text for a code it reads, -1 where it hands the item to the TypeScript (operation 38). */
const decodeIn = (label: string, inputs: number[][]): unknown[] => wasm.strict(38, [inputs.map((b) => [label, Uint8Array.from(b)])]) as unknown[];

/** The one-byte codes of a code page the module reads (its own answer), by the byte. */
function singlePool(label: string): number[] {
  const bytes = range(1, 256);
  const got = decodeIn(label, bytes.map((b) => [b]));
  return bytes.filter((_, i) => typeof got[i] === "string");
}

/** The two-byte codes of a double-byte page the module reads (its own answer), as [lead, trail]. */
const pairCache = new Map<string, [number, number][]>();
function pairPool(label: string): [number, number][] {
  const cached = pairCache.get(label);
  if (cached) return cached;
  const pairs: [number, number][] = [];
  for (let lead = 0x81; lead <= 0xfe; lead++) for (let trail = 0x40; trail <= 0xfe; trail++) if (usable(lead) && usable(trail)) pairs.push([lead, trail]);
  const got = decodeIn(label, pairs.map((p) => [...p]));
  const out = pairs.filter((_, i) => typeof got[i] === "string");
  pairCache.set(label, out);
  return out;
}

/** The pool of a \M+ escape's page digit: 1 Shift_JIS, 2 Big5, 3 EUC-KR, 4 Johab, 5 GBK. */
function escapePool(digit: string): [number, number][] {
  if (digit === "4") return johabPool();
  return pairPool({ "1": "shift_jis", "2": "big5", "3": "euc-kr", "5": "gbk" }[digit] as string);
}

/** The Johab codes the module reads as a character (operation 35), as [lead, trail]. */
let johabCache: [number, number][] | null = null;
function johabPool(): [number, number][] {
  if (johabCache) return johabCache;
  const pairs: [number, number][] = [];
  for (let lead = 0x84; lead <= 0xfe; lead++) for (let trail = 0x31; trail <= 0xfe; trail++) pairs.push([lead, trail]);
  const got = wasm.strict(35, [pairs]) as unknown[];
  johabCache = pairs.filter((_, i) => typeof got[i] === "string");
  return johabCache;
}

/** A text of `len` bytes: units picked from the pools, and (when dirty) one unit in twelve invalid (any byte). */
function mixed(units: () => number[], len: number, dirty: boolean, single: () => number[]): number[] {
  const out: number[] = [];
  while (out.length < len) {
    const unit = dirty && rand(12) === 0 ? [anyByte()] : units();
    // a unit that would pass the length is not cut in two (a lead with no trail would be invalid): a single byte fills the rest
    if (out.length + unit.length > len) {
      out.push(...single());
      continue;
    }
    out.push(...unit);
  }
  return out;
}

const ASCII_TEXT = range(0x20, 0x7f);

/** The generator of a page's text, from the module's pools. */
function genFor(kind: "latin1" | "single" | "dbcs" | "johab", label: string): Gen {
  if (kind === "latin1") {
    const pool = range(0x20, 0x100);
    return (len, dirty) => mixed(() => [pick(pool)], len, dirty, () => [pick(pool)]);
  }
  if (kind === "single") {
    const pool = singlePool(label);
    return (len, dirty) => mixed(() => [pick(pool)], len, dirty, () => [pick(pool)]);
  }
  // ASCII is one byte in every double-byte page and in Johab (operation 38 has no Johab label: its ASCII is ASCII)
  const singles = kind === "johab" ? ASCII_TEXT : ASCII_TEXT.filter((b) => decodeIn(label, [[b]])[0] !== -1);
  const pairs = kind === "johab" ? johabPool() : pairPool(label);
  return (len, dirty) => mixed(() => (rand(3) === 0 ? [pick(singles)] : [...pick(pairs)]), len, dirty, () => [pick(singles)]);
}

/** UTF-8 text of whole characters, `len` bytes or a little more; cut (when asked) after the lead byte of one character. */
const UTF8_CHARS = ["П", "р", "и", "в", "е", "т", " ", "中", "文", "ü", "m", "l", "a", "u", "t", " "];
function utf8(len: number, cut: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; out.length < len; i++) out.push(...new TextEncoder().encode(UTF8_CHARS[i % UTF8_CHARS.length]));
  if (cut) {
    const at = out.findIndex((b) => b >= 0xc0);
    return out.slice(0, at + 1);
  }
  return out;
}

const PAGES: readonly { page: string | null; kind: "latin1" | "single" | "dbcs" | "johab"; label: string }[] = [
  { page: "ANSI_1250", kind: "single", label: "windows-1250" },
  { page: "ANSI_1251", kind: "single", label: "windows-1251" },
  { page: "ANSI_1252", kind: "latin1", label: "windows-1252" },
  { page: "ANSI_1253", kind: "single", label: "windows-1253" },
  { page: "ANSI_1254", kind: "single", label: "windows-1254" },
  { page: "ANSI_1255", kind: "single", label: "windows-1255" },
  { page: "ANSI_1256", kind: "single", label: "windows-1256" },
  { page: "ANSI_1257", kind: "single", label: "windows-1257" },
  { page: "ANSI_1258", kind: "single", label: "windows-1258" },
  { page: "ANSI_874", kind: "single", label: "windows-874" },
  { page: "ANSI_10000", kind: "single", label: "macintosh" },
  { page: "ANSI_932", kind: "dbcs", label: "shift_jis" },
  { page: "ANSI_936", kind: "dbcs", label: "gbk" },
  { page: "ANSI_949", kind: "dbcs", label: "euc-kr" },
  { page: "ANSI_950", kind: "dbcs", label: "big5" },
  { page: "ANSI_1361", kind: "johab", label: "johab" },
  { page: "ANSI_437", kind: "latin1", label: "windows-1252" },
  { page: null, kind: "latin1", label: "windows-1252" },
];

const VERSIONS = ["AC1009", "AC1015", "AC1032"] as const;
const ESCAPES = ["\\M+1", "\\M+2", "\\M+3", "\\M+4", "\\M+5", "\\U+4E2D", "\\U+00E9"];

/** The MTEXT's text: the page's bytes with an escape or two, the escapes as the module reads them. */
function mtextBytes(gen: Gen, dirty: boolean): number[] {
  const out = gen(8 + rand(24), dirty);
  for (let k = rand(3); k > 0; k--) {
    // a clean file's \M+ codes are codes the module reads (the page's pool); a dirty file's are made up
    const esc = pick(ESCAPES);
    let hex = Array.from({ length: 4 }, () => "0123456789ABCDEF"[rand(16)]).join("");
    if (!dirty && esc.startsWith("\\M+")) {
      const pool = escapePool(esc[3]);
      const [lead, trail] = pick(pool);
      hex = [lead, trail].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    }
    out.push(...new TextEncoder().encode(esc + hex));
  }
  return out;
}

const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

/** A text file with its header, one layer, a TEXT and an MTEXT; the byte strings are bytes of the page. */
function asciiFile(version: string, page: string | null, layer: number[], text: number[], mtext: number[], bom: boolean): Uint8Array {
  const head = [
    ...ascii("  0\nSECTION\n  2\nHEADER\n  9\n$ACADVER\n  1\n" + version + "\n"),
    ...(page === null ? [] : ascii("  9\n$DWGCODEPAGE\n  3\n" + page + "\n")),
    ...ascii("  0\nENDSEC\n  0\nSECTION\n  2\nTABLES\n  0\nTABLE\n  2\nLAYER\n  0\nLAYER\n  2\n"),
    ...layer,
    ...ascii("\n 70\n0\n  0\nENDTAB\n  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n  0\nTEXT\n  8\n"),
    ...layer,
    ...ascii("\n 10\n1\n 20\n2\n 40\n2.5\n  1\n"),
    ...text,
    ...ascii("\n  0\nMTEXT\n  8\n"),
    ...layer,
    ...ascii("\n 10\n0\n 20\n0\n 40\n3\n  1\n"),
    ...mtext,
    ...ascii("\n  0\nENDSEC\n  0\nEOF\n"),
  ];
  return Uint8Array.from(bom ? [0xef, 0xbb, 0xbf, ...head] : head);
}

/** A binary file of the same drawing: the sentinel, then each pair as a code (one byte to AC1009, else two) and a value. */
function binaryFile(version: string, page: string | null, layer: number[], text: number[], mtext: number[]): Uint8Array {
  const out: number[] = [...ascii("AutoCAD Binary DXF\r\n\x1a\0")];
  const r12 = version === "AC1009";
  const code = (c: number): void => {
    if (r12) out.push(c);
    else out.push(c & 0xff, c >> 8);
  };
  const str = (c: number, bytes: number[]): void => {
    code(c);
    out.push(...bytes, 0);
  };
  const dbl = (c: number, v: number): void => {
    code(c);
    const dv = new DataView(new ArrayBuffer(8));
    dv.setFloat64(0, v, true);
    out.push(...new Uint8Array(dv.buffer));
  };
  str(0, ascii("SECTION"));
  str(2, ascii("HEADER"));
  str(9, ascii("$ACADVER"));
  str(1, ascii(version));
  if (page !== null) {
    str(9, ascii("$DWGCODEPAGE"));
    str(3, ascii(page));
  }
  str(0, ascii("ENDSEC"));
  str(0, ascii("SECTION"));
  str(2, ascii("TABLES"));
  str(0, ascii("TABLE"));
  str(2, ascii("LAYER"));
  str(0, ascii("LAYER"));
  str(2, layer);
  code(70);
  out.push(0, 0);
  str(0, ascii("ENDTAB"));
  str(0, ascii("ENDSEC"));
  str(0, ascii("SECTION"));
  str(2, ascii("ENTITIES"));
  str(0, ascii("TEXT"));
  str(8, layer);
  dbl(10, 1);
  dbl(20, 2);
  dbl(40, 2.5);
  str(1, text);
  str(0, ascii("MTEXT"));
  str(8, layer);
  dbl(10, 0);
  dbl(20, 0);
  dbl(40, 3);
  str(1, mtext);
  str(0, ascii("ENDSEC"));
  str(0, ascii("EOF"));
  return Uint8Array.from(out);
}

/** The drawing and the header with their Maps and typed arrays as JSON, so two readers' answers compare to the bit. */
const replacer = (_k: string, v: unknown): unknown => {
  if (v instanceof Map) return { __map: [...v.entries()] };
  if (v instanceof Set) return { __set: [...v] };
  if (ArrayBuffer.isView(v)) return { __typed: v.constructor.name, data: Array.from(v as unknown as ArrayLike<number>) };
  if (typeof v === "number" && Object.is(v, -0)) return "-0";
  return v;
};
const encode = (v: unknown): string => JSON.stringify(v, replacer);

type Tally = { compared: number; handed: number; diffs: number; refused: number; refusal: string; reason: string };
const tallies = new Map<string, Tally>();
let firstDiff = "";

function tally(key: string): Tally {
  let t = tallies.get(key);
  if (!t) {
    t = { compared: 0, handed: 0, diffs: 0, refused: 0, refusal: "", reason: "" };
    tallies.set(key, t);
  }
  return t;
}

/** Reads one file both ways and compares: the drawing (or the same refusal), and the header variables. */
/** Whether the module handed the file to the TypeScript (the file is then counted, not compared). */
function compareFile(key: string, data: Uint8Array): boolean {
  const t = tally(key);
  let tsText: string | null = null;
  let tsError = "";
  try {
    tsText = encode(parseDxfTs(data));
  } catch (e) {
    tsError = (e as Error).message;
    t.refused++;
    t.refusal ||= tsError;
  }
  let modText: string | null = null;
  let modError = "";
  let handed = false;
  try {
    const d = parseDxfWasm(data);
    if (d === NO_WASM) handed = true;
    else modText = encode(d);
  } catch (e) {
    modError = (e as Error).message;
  }
  if (handed) {
    t.handed++;
    if (!t.reason && cleanCase) {
      // the module's own reason, for the report (the same read again, strict)
      try {
        wasm.strict(150, data);
      } catch (e) {
        t.reason = (e as Error).message;
      }
    }
    return true;
  }
  t.compared++;
  const same = tsError !== "" ? modError === tsError : tsText === modText && modError === "";
  if (!same) {
    t.diffs++;
    if (!firstDiff) firstDiff = `${key}: TypeScript ${tsError || `${tsText?.slice(0, 200)}`} / module ${modError || `${modText?.slice(0, 200)}`}`;
  }
  if (tsError === "") {
    const hTs = encode([...headerTs(data)]);
    const hMod = encode([...dxfHeaderVariables(data)]);
    if (hTs !== hMod) {
      t.diffs++;
      if (!firstDiff) firstDiff = `${key}: header variables differ`;
    }
  }
  return false;
}

/** Files the module handed on whose text was clean (only pool bytes and codes): a decoding the module should give itself. */
let cleanHanded = 0;
/** Whether the file being compared is a clean one (its reason is kept for the report). */
let cleanCase = false;

// ---- every code page, in ASCII and binary, several texts each -----------------------------------------------------------

const PER_CASE = 24;
for (const version of VERSIONS) {
  for (const { page, kind, label } of PAGES) {
    const gen = genFor(kind, label);
    const name = `${page ?? "no page"} ${version}`;
    for (let n = 0; n < PER_CASE; n++) {
      const dirty = rand(2) === 0;
      cleanCase = !dirty;
      const layer = gen(3 + rand(6), dirty);
      const text = gen(4 + rand(40), dirty);
      const mtext = mtextBytes(gen, dirty);
      const a = compareFile(`ascii ${name}`, asciiFile(version, page, layer, text, mtext, false));
      const b = compareFile(`binary ${name}`, binaryFile(version, page, layer, text, mtext));
      if (!dirty && (a || b)) cleanHanded++;
    }
  }
}

// ---- UTF-8 text, a byte order mark, a cut character, and a page the file names but its text is not in ----------------

const latin = genFor("latin1", "windows-1252");
const cyr = genFor("single", "windows-1251");
for (let n = 0; n < PER_CASE; n++) {
  const layer = utf8(4, false);
  const text = utf8(20 + rand(20), false);
  const mtext = mtextBytes((len) => utf8(len, false), false);
  if (compareFile("ascii UTF-8 in ANSI_1251", asciiFile("AC1015", "ANSI_1251", layer, text, mtext, false))) cleanHanded++;
  if (compareFile("ascii UTF-8 with a byte order mark", asciiFile("AC1015", "ANSI_1251", layer, text, mtext, true))) cleanHanded++;
  compareFile("ascii UTF-8 cut, page ANSI_1252", asciiFile("AC1015", "ANSI_1252", layer, utf8(9 + rand(9), true), mtext, false));
  compareFile("ascii page text in ANSI_1251 (not UTF-8)", asciiFile("AC1015", "ANSI_1251", layer, cyr(12, true), mtextBytes(cyr, true), false));
  compareFile("binary UTF-8 cut (AC1032)", binaryFile("AC1032", "ANSI_1251", layer, utf8(9 + rand(9), true), mtext));
  compareFile("binary Latin-1 text (AC1009, no page)", binaryFile("AC1009", null, layer, latin(12, true), mtextBytes(latin, true)));
}

// ---- report -------------------------------------------------------------------------------------------------------------

let compared = 0;
let handed = 0;
let diffs = 0;
for (const [key, t] of tallies) {
  compared += t.compared;
  handed += t.handed;
  diffs += t.diffs;
  const refusal = (t.refused > 0 ? ` (first: ${t.refusal})` : "") + (t.handed > 0 && t.reason ? ` (module's first: ${t.reason})` : "");
  console.log(`${t.diffs === 0 ? "ok  " : "FAIL"} ${key}: ${t.compared} compared, ${t.handed} handed to the TypeScript, ${t.diffs} differ, ${t.refused} refused by read.ts${refusal}`);
}
check(diffs === 0, `every file the module reads is the TypeScript's drawing and header to the bit (${compared} compared, ${handed} handed)`);
check(compared > handed, "most files are read in the module (the ones handed on are counted, not compared)");
console.log(`clean texts handed on (every byte and code one the module reads): ${cleanHanded}`);
check(cleanHanded === 0, "no clean text is handed to the TypeScript");
if (firstDiff) console.log(`first difference: ${firstDiff}`);
process.exitCode = failures === 0 ? 0 : 1;
