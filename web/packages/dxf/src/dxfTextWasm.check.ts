// Checks the text readers of dxf.wasm (probe operations 30 to 37 in ../rust/src/text.rs and johab.rs) against the TypeScript:
// read.ts's addText, imageEntity, underlay, sectionObject and wipeout (the entities drawn from TEXT, MTEXT, ATTRIB, ATTDEF,
// IMAGE, the PDF, DWF and DGN underlays, SECTIONOBJECT and WIPEOUT), its textCodes, unicodeEscapes, mtextRuns, textOf and
// dxfFontFamily, and dxfJohab.ts's johabChar and JohabDecoder. The same values to the bit, or the same error. Run from web/:
//   npx tsx packages/dxf/src/dxfTextWasm.check.ts </dev/null
// Made-up files (a seeded generator: every entity kind the readers take, their groups with numbers, blanks, odd values and
// escape codes, the same files cut short and with values changed), strings of escapes (thousands, from every \ code, %%
// code, \U+ and \M+ length, Johab, nested and unbalanced braces, lone surrogates), every two-byte Johab code, and the public
// samples under DXF_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/dxf, recursively). A trap or a difference
// fails. A hand-off to the TypeScript (a null in the module's answer, or HandedToTypeScript) is counted, not compared.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Walk } from "./read.ts";
import { addText, entriesOf, imageEntity, mtextRuns, readPairs, sectionObject, sectionsOf, textCodes, textOf, underlay, unicodeEscapes, wipeout, dxfFontFamily } from "./read.ts";
import type { DxfStyle, DxfAttribute, DxfTextStyle } from "./read.ts";
import { JohabDecoder, johabChar } from "./dxfJohab.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../dxf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `dxf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing one call -----------------------------------------------------------------------------------------------

const counts: Record<string, { compared: number; handed: number; diffs: number }> = {};
let firstDiff = "";
let firstHanded = "";

/** The module's answer on the arguments: its value, or "handed" when the module gives the TypeScript the input. */
function rustCall(op: number, args: unknown[]): { ok?: unknown; handed?: boolean; error?: string } {
  try {
    return { ok: wasm.strict(op, args) };
  } catch (e) {
    // a string with a lone surrogate cannot cross to WebAssembly: the module never sees it, as a hand-off
    if (e instanceof HandedToTypeScript || /unpaired surrogate/.test((e as Error).message)) return { handed: true };
    if (e instanceof WebAssembly.RuntimeError) return { error: `TRAP ${e.message}` };
    return { error: (e as Error).message };
  }
}

/** Compares one group: the module's array of per-item answers (null where handed) with the TypeScript's per item. */
function sameItems(group: string, op: number, args: unknown[], tsItems: () => unknown[]): void {
  const c = (counts[group] ??= { compared: 0, handed: 0, diffs: 0 });
  const r = rustCall(op, args);
  if (r.error !== undefined) {
    c.diffs++;
    if (!firstDiff) firstDiff = `${group}: ${r.error}`;
    return;
  }
  if (r.handed) {
    c.handed++;
    firstHanded ||= `${group} (whole call)`;
    return;
  }
  const rust = r.ok as unknown[];
  const ts = tsItems();
  for (let i = 0; i < ts.length; i++) {
    c.compared++;
    const got = rust[i];
    if (got === null) {
      c.handed++;
      firstHanded ||= `${group}: ${JSON.stringify(args[0] ?? "").slice(0, 200)}`;
      continue;
    }
    const d = differ(got, ts[i]);
    if (d) {
      c.diffs++;
      if (!firstDiff) firstDiff = `${group} item ${i}: ${d}`;
    }
  }
}

/** A string with an unpaired surrogate: WebAssembly cannot be given it, so it is handed to the TypeScript (counted). */
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const lone = (s: string): boolean => LONE.test(s);
let loneHanded = 0;
/** The entities probe 30 compared (the TypeScript's, on files that read). */
let entityTotal = 0;
/** What the TypeScript drew, by kind, so the run shows which paths were exercised. */
const coverage: Record<string, number> = {};
function tally(key: string, n = 1): void {
  coverage[key] = (coverage[key] ?? 0) + n;
}

/**
 * Probe 30 on one file: the TypeScript's entities (or the message it throws, which the module's error must give too), and
 * the module's entities item by item.
 */
function sameFile(group: string, input: string | Uint8Array, images: Map<string, Uint8Array>): void {
  const c = (counts[group] ??= { compared: 0, handed: 0, diffs: 0 });
  let ts: { ok?: unknown[]; error?: string };
  try {
    ts = { ok: tsEntities(input, images) };
  } catch (e) {
    ts = { error: (e as Error).message };
  }
  const r = rustCall(30, [input, images]);
  if (r.handed) {
    c.handed++;
    firstHanded ||= `${group}: a file the module hands on`;
    return;
  }
  if (r.error !== undefined || ts.error !== undefined) {
    c.compared++;
    if (r.error !== ts.error) {
      c.diffs++;
      if (!firstDiff) firstDiff = `${group}: error ${JSON.stringify(r.error)} is not ${JSON.stringify(ts.error)}`;
    }
    return;
  }
  const rust = r.ok as unknown[];
  entityTotal += ts.ok!.length;
  for (const item of ts.ok! as { entities: { type: string; shape: { kind: string }; attribute?: unknown }[]; skipped: object; missing: unknown[]; underlays: unknown[]; frames: unknown[] }[]) {
    for (const x of item.entities) {
      tally(`drawn ${x.type} as ${x.shape.kind}`);
      if (x.attribute) tally("with an attribute");
    }
    if (Object.keys(item.skipped).length > 0) tally("skipped");
    if (item.missing.length > 0) tally("missing picture");
    if (item.underlays.length > 0) tally("underlay file");
    tally("underlay frame", item.frames.length);
  }
  for (let i = 0; i < ts.ok!.length; i++) {
    c.compared++;
    if (rust[i] === null) {
      c.handed++;
      continue;
    }
    const d = differ(rust[i], ts.ok![i]);
    if (d) {
      c.diffs++;
      if (!firstDiff) firstDiff = `${group} entity ${i}: ${d}`;
    }
  }
}

/** One item through the TypeScript: its value, or the error it throws (compared as the module's error would be). */
function tsItem(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

// ---- a seeded generator -----------------------------------------------------------------------------------------------

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = prng(20261209);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const chance = (p: number): boolean => rand() < p;

const TEXT_TOKENS: readonly string[] = [
  "^I", "^J", "^M", "^ ", "^", "\\S1^ 2;", "\\P", "\\X", "\\~", "\\\\", "\\{", "\\}", "\\S1^2;", "\\S1#2;", "\\S3/4", "\\S", "\\H2x;", "\\H1.5;", "\\H;", "\\Hx;", "\\H0;", "\\H-2;",
  "\\H1e308x;", "\\H1e308x;\\H0x;", "\\C1;", "\\C2;", "\\C255;", "\\C256;", "\\C0;", "\\C;", "\\c16711680;", "\\c255;", "\\c-1;", "\\c;",
  "\\c4294967296;", "\\fArial|b0;", "\\pxqc;", "\\W0.5;", "\\Q15;", "\\T2;", "\\A1;", "\\L", "\\O", "\\K", "\\l", "\\U+0041", "\\U+00e9",
  "\\U+1F600", "\\U+01F600", "\\U+0001F600", "\\U+D83D\\U+DE00", "\\U+D83D\\U+0041", "\\U+D83D\\U+DE001", "\\U+220545,6", "Fa\\U+00E7ade", "\\U+23008", "\\U+12345678", "\\U+D800", "\\U+DC00", "\\U+004", "\\U+00411", "\\U+", "\\U+0041\\U+0042", "\\M+1889",
  "\\M+2A4B", "\\M+30A1", "\\M+4B0A", "\\M+4C0A", "\\M+41A1", "\\M+4", "\\M+", "\\M+5FFF", "\\M+4D9E", "\\M+4DA1", "\\M+4E2D", "\\M+4DEE",
  "\\M+4ADA", "\\M+4AE3", "\\M+4D", "\\M+6ABC", "\\M+4\u00e9ab", "{", "}", "{\\C1;", "}", "\\", "{{", "}}", "%%c", "%%d", "%%p", "%%%",
  "%%u", "%%o", "%%C", "%%D", "%%127", "%%128", "%%129", "%%65", "%%200", "%%300", "%%0", "%%1234", "%%12", "%%", "%", "%%%%", "%%%c", "%%1",
  "a", "é", "漢", "😀", " ", "\t", ";", "^", "#", "/", "Ω", "\uFEFF", "\u00a0", "\u2028", "\uD800", "\\\u00e9", "\\😀",
];

/** A made-up escape string: tokens (and sometimes a hex Johab code) in a random run. */
function randomText(): string {
  const n = 1 + Math.floor(rand() * 24);
  let s = "";
  for (let i = 0; i < n; i++) {
    if (chance(0.08)) s += `\\M+4${Math.floor(rand() * 65536).toString(16).padStart(4, "0")}`;
    else if (chance(0.05)) s += `\\U+${Math.floor(rand() * 0x1000000).toString(16).padStart(pick([4, 5, 6, 8]), "0")}`;
    else s += pick(TEXT_TOKENS);
  }
  return s;
}

const NUMBER_VALUES: readonly string[] = ["0", "1", "-1", "2.5", "1e3", " 12 ", "abc", "", "-0", "360", "255", "256", "300", "1000000", "127", "128", "129", "3.9999", "9e99", "NaN", "Infinity", "0.5x", "x", "70", "8", "3", "2", "4", "7", "1.0", "-2.5e-3"];
const NUMBER_CODES: readonly number[] = [10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 40, 41, 42, 44, 50, 62, 63, 70, 71, 72, 73, 74, 210, 220, 230, 280, 281, 282, 283, 290, 370, 421, 1071];
const TEXT_CODES: readonly number[] = [1, 2, 3, 5, 7, 8, 102];
const DXF_TYPES: readonly string[] = ["TEXT", "MTEXT", "ATTRIB", "ATTDEF", "IMAGE", "PDFUNDERLAY", "DWFUNDERLAY", "DGNUNDERLAY", "SECTIONOBJECT", "WIPEOUT", "LINE", "TEXT", "MTEXT", "IMAGE", "WIPEOUT"];
const IMAGE_FILES: readonly string[] = ["pic.png", "PIC.PNG", "dir\\pic.png", "a/b/A.BMP", "missing.jpg", "", " pic.png "];

/** The value of one group: a number's text, a text with its escapes, or a file name. */
function valueOf(code: number): string {
  if (code === 1 && chance(0.2)) return pick(IMAGE_FILES);
  if (TEXT_CODES.includes(code)) return randomText();
  if (chance(0.15)) return randomText();
  if (chance(0.5)) return pick(NUMBER_VALUES);
  return (rand() * 2000 - 1000).toFixed(pick([0, 1, 3, 6]));
}

/** A coordinate: mostly a number, sometimes one of the odd ones (zero, negative zero, a round value). */
function coord(): string {
  return chance(0.7) ? (rand() * 40 - 10).toFixed(pick([0, 1, 2])) : pick(["0", "1", "-0", "2.5", "100", "-7.25"]);
}

/**
 * An IMAGE, WIPEOUT, underlay or SECTIONOBJECT with its points, sizes, clip boundary and flags, so that the picture, outline,
 * underlay frame and clip paths are all taken (random groups rarely give every point).
 */
function geometricEntity(type: string): string {
  const pairs: [number, string][] = [];
  const add = (code: number, value: string): void => {
    pairs.push([code, value]);
  };
  add(10, coord());
  add(20, coord());
  add(11, coord());
  add(21, coord());
  add(12, coord());
  add(22, coord());
  add(13, pick(["10", "20", "5.5", "0", "-4", "3"]));
  add(23, pick(["8", "3.5", "-2", "4"]));
  for (let k = 0; k < Math.floor(rand() * 5); k++) {
    add(14, coord());
    add(24, coord());
  }
  add(70, pick(["1", "3", "7", "8", "0", "9", "15", "5"]));
  add(280, pick(["0", "1", "1", "2"]));
  add(290, pick(["0", "1"]));
  add(283, pick(["0", "50", "120", "-3"]));
  add(281, pick(["50", "0", "90"]));
  add(282, pick(["50", "10"]));
  add(1, pick(IMAGE_FILES));
  add(2, pick(["1", "2", "x", ""]));
  add(41, pick(["1", "2", "0.5", "-1"]));
  add(42, pick(["1", "2", "0.5", "-1"]));
  add(50, pick(["0", "45", "-90", "360"]));
  add(210, pick(["0", "0", "1e-12"]));
  add(220, "0");
  add(230, pick(["1", "-1", "1"]));
  for (let k = 0; k < Math.floor(rand() * 6); k++) {
    add(11, coord());
    add(21, coord());
  }
  if (chance(0.3)) add(101, "");
  if (chance(0.3)) add(1001, "AcCmTransparency");
  if (chance(0.3)) add(1071, pick(["0", "16777216", "33554432"]));
  for (let g = 0; g < Math.floor(rand() * 4); g++) pairs.splice(Math.floor(rand() * pairs.length), 0, [pick(extraCodes()), valueOf(pick(extraCodes()))]);
  return `0\n${type}\n` + pairs.map(([c, v]) => `${c}\n${v}\n`).join("");
}

const extraCodes = (): number[] => [...NUMBER_CODES, ...TEXT_CODES, 1, 3, 11, 21, 13, 23];

/** One made-up entity: its type and groups, with the 101 marker, extended data and other groups in random places. */
function randomEntity(): string {
  const type = pick(DXF_TYPES);
  if (["IMAGE", "WIPEOUT", "PDFUNDERLAY", "DWFUNDERLAY", "DGNUNDERLAY", "SECTIONOBJECT"].includes(type) && chance(0.75)) return geometricEntity(type);
  const pairs: [number, string][] = [];
  const groups = Math.floor(rand() * 26);
  const extra = [...NUMBER_CODES, ...TEXT_CODES, 1, 3, 101, 1000, 1001, 1002, 1040, 1071, 11, 21, 13, 23, 14, 24];
  for (let g = 0; g < groups; g++) {
    const code = pick(extra);
    pairs.push([code, valueOf(code)]);
  }
  if (chance(0.4)) pairs.splice(Math.floor(rand() * pairs.length), 0, [101, ""]);
  if (chance(0.5)) pairs.push([1, randomText()]);
  if (chance(0.3)) pairs.push([1001, "AcCmTransparency"]);
  if (chance(0.3)) pairs.push([5, pick(["1A", "ff", " 2b ", "", "10"])]);
  return `0\n${type}\n` + pairs.map(([c, v]) => `${c}\n${v}\n`).join("");
}

/** A made-up DXF text: a file with an ENTITIES section of random entities, a few cut short or changed (see below). */
function randomFile(): string {
  const n = 1 + Math.floor(rand() * 8);
  const body = Array.from({ length: n }, () => randomEntity()).join("");
  let text = `0\nSECTION\n2\nENTITIES\n${body}0\nENDSEC\n0\nEOF\n`;
  if (chance(0.2)) text = text.slice(0, Math.floor(rand() * text.length));
  if (chance(0.2)) {
    const at = Math.floor(rand() * text.length);
    text = text.slice(0, at) + pick(NUMBER_VALUES) + text.slice(at + 1);
  }
  return text;
}

// ---- the TypeScript's readers, with a Walk to write into --------------------------------------------------------------

const STYLES: Map<string, DxfTextStyle> = new Map([
  ["STANDARD", { font: "", widthFactor: 1, oblique: 0, height: 0 }],
  ["ARIAL", { font: "Arial.ttf", widthFactor: 0.8, oblique: 15, height: 2.5 }],
  ["FIXED", { font: "txt", widthFactor: 1, oblique: 0, height: 5 }],
]);
const MATRIX = { a: 2, b: 0.5, c: -0.25, d: 1.5, e: 10, f: -20 };
const STYLE = { color: 0x123456, index: undefined } as unknown as DxfStyle;

/** A fresh walk for one entry, with the images given (by image key), as the probe gives them. */
function walkFor(images: Map<string, Uint8Array>): Walk {
  return {
    blocks: new Map(),
    tables: { styles: STYLES },
    insunits: 0,
    xrefs: new Map(),
    materials: new Map(),
    sources: new Map(),
    images,
    missing: new Set(),
    underlays: new Set(),
    underlayFrames: [],
    open: [],
    hidden: new Set(),
    entities: [],
    skipped: {},
    copies: 0,
    meshes: [],
    solids: [],
    rays: [],
    faceRun: null,
    current: null,
    lights: [],
  } as unknown as Walk;
}

/** read.ts's numOf for an entry (the probe's attribute facts): its first number for the code, else 0. */
function numberOf(e: { pairs: { code: number; value: string }[] }, code: number, fallback = 0): number {
  const t = (e.pairs.find((p) => p.code === code)?.value ?? "").trim();
  const n = t !== "" ? Number(t) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** The ATTRIB or ATTDEF facts the probe builds from an entry's own groups (see probe_attribute in text.rs). */
function attributeOf(e: { type: string; pairs: { code: number; value: string }[] }): DxfAttribute {
  const raw = (code: number): string | undefined => e.pairs.find((p) => p.code === code)?.value;
  const attribute: Record<string, unknown> = {
    kind: e.type,
    tag: raw(2) ?? "",
    block: "",
    flags: numberOf(e, 70, 0),
    fieldLength: numberOf(e, 73, 0),
  };
  if (raw(3) !== undefined) attribute.prompt = raw(3);
  if (raw(1) !== undefined) attribute.defaultValue = raw(1);
  return attribute as unknown as DxfAttribute;
}

/** One entry through the TypeScript readers, as the probe 30 does: its walk's drawn entities, skips, names and frames. */
function tsEntity(e: { type: string; pairs: { code: number; value: string }[] }, images: Map<string, Uint8Array>): unknown {
  const w = walkFor(images);
  w.current = e as never;
  const layer = (e.pairs.find((p) => p.code === 8)?.value ?? "0").trim();
  const entry = e as never;
  switch (e.type) {
    case "TEXT":
    case "MTEXT":
      addText(w, MATRIX, entry, layer, STYLE);
      break;
    case "ATTRIB":
    case "ATTDEF":
      addText(w, MATRIX, entry, layer, STYLE, attributeOf(e));
      break;
    case "IMAGE":
      imageEntity(w, MATRIX, entry, layer, STYLE);
      break;
    case "PDFUNDERLAY":
    case "DWFUNDERLAY":
    case "DGNUNDERLAY":
      underlay(w, MATRIX, entry, layer, STYLE);
      break;
    case "SECTIONOBJECT":
      sectionObject(w, MATRIX, entry, STYLE);
      break;
    case "WIPEOUT":
      wipeout(w, MATRIX, entry, layer, STYLE);
      break;
  }
  return {
    entities: w.entities,
    skipped: w.skipped,
    missing: [...w.missing],
    underlays: [...w.underlays],
    frames: w.underlayFrames,
  };
}

/** The probe 30 answer for a file: each ENTITIES entry through tsEntity. */
function tsEntities(input: string | Uint8Array, images: Map<string, Uint8Array>): unknown[] {
  const entries = entriesOf(sectionsOf(readPairs(input)).get("ENTITIES") ?? []);
  return entries.map((e) => tsEntity(e, images));
}

/** The images the probe's map holds: by the image key of each name the test files give. */
function imageMap(): Map<string, Uint8Array> {
  const m = new Map<string, Uint8Array>();
  m.set("PIC.PNG", Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
  m.set("A.BMP", Uint8Array.of(66, 77, 1, 2, 3));
  return m;
}

// ---- made-up files: probe 30 --------------------------------------------------------------------------------------------

{
  const t0 = performance.now();
  const images = imageMap();
  const files: string[] = [];
  for (let i = 0; i < 700; i++) files.push(randomFile());
  // the same files cut short, and with their values changed (their entities, not the file's frame, so they still read)
  for (let i = 0; i < 300; i++) {
    const f = files[i];
    files.push(f.slice(0, Math.floor(rand() * f.length)));
    files.push(f.replace(/\n(-?\d+(\.\d+)?)\n/g, () => (chance(0.1) ? `\n${pick(NUMBER_VALUES)}\n` : `\n${(rand() * 400 - 200).toFixed(2)}\n`)));
  }
  for (const f of files) {
    if (lone(f)) {
      loneHanded++;
      continue;
    }
    sameFile("entities (made up)", f, images);
  }
  console.log(`made-up files: ${files.length} files (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

// ---- MTEXT wrapped at its width (group 41): probe 30 on hand-made entries that wrap --------------------------------------

{
  const images = imageMap();
  const texts = [
    "THIS IS A LONG NOTE THAT AUTOCAD WRAPS AT THE COLUMN WIDTH OF THIRTY MILLIMETRES EACH LINE",
    "a verylongwordthatcannotbreakanywhereatall and then some short words",
    "{\\C1;red words that wrap} then {\\H0.5x;small words that wrap onto more lines} and more",
    "\u4e2d\u6587\u6587\u672c\u6362\u884c\u6d4b\u8bd5\u6587\u672c\u6362\u884c\u6d4b\u8bd5 mixed Latin and \u65e5\u672c\u8a9e",
    "first\\Pa second paragraph that is long enough to wrap at the width given",
    "   leading and trailing spaces   that wrap   ",
    "\\pxi-17,l17;BOARD ID:\tA\\PCLIENT:\tB\\PDRAWING SERIES:\tC",
    "\\pl3;indented\tfirst tab\\P\\pxt2;A\tB\\PC\tD",
    "\\pxi-3,l4t4;1.\tfirst item of a list that wraps\\P2.\tsecond\\pxt1,r5,c8;\tx\tyy",
    "\\pi1;\\pl*;indent reset\\pxt*;\tgrid",
  ];
  let n = 0;
  for (const text of texts) {
    for (const width of [0, 4, 9, 17, 40]) {
      const pairs = [
        { code: 10, value: "1" },
        { code: 20, value: "2" },
        { code: 40, value: "1.5" },
        { code: 41, value: String(width) },
        { code: 71, value: "1" },
        { code: 1, value: text },
      ];
      sameFile("entities (MTEXT wrapped)", `0\nSECTION\n2\nENTITIES\n0\nMTEXT\n8\n0\n${pairs.map((p) => `${p.code}\n${p.value}`).join("\n")}\n0\nENDSEC\n0\nEOF\n`, images);
      n++;
    }
  }
  // with AutoCAD's drawn height (43, for 1 to 5 lines) and widest line (42): the lines it drew, from the same text
  for (const text of texts) {
    for (const width of [4, 9, 17]) {
      for (const lines of [1, 2, 3, 5]) {
        const drawn = 1.5 * (1 + ((lines - 1) * 5) / 3);
        const pairs = [
          { code: 10, value: "1" },
          { code: 20, value: "2" },
          { code: 40, value: "1.5" },
          { code: 41, value: String(width) },
          { code: 42, value: String(width * 0.9) },
          { code: 43, value: String(drawn) },
          { code: 44, value: lines === 2 ? "2" : "1" },
          { code: 73, value: lines === 5 ? "2" : "1" },
          { code: 71, value: "1" },
          { code: 1, value: text },
        ];
        sameFile("entities (MTEXT wrapped to drawn lines)", `0\nSECTION\n2\nENTITIES\n0\nMTEXT\n8\n0\n${pairs.map((p) => `${p.code}\n${p.value}`).join("\n")}\n0\nENDSEC\n0\nEOF\n`, images);
        n++;
      }
    }
  }
  console.log(`MTEXT wrap cases: ${n}`);
}

// ---- the public samples: probe 30 on each whole file --------------------------------------------------------------------

{
  const root = process.env.DXF_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dxf");
  const paths: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.dxf$/i.test(name)) paths.push(p);
    }
  };
  walk(root);
  const t0 = performance.now();
  const images = imageMap();
  for (const p of paths) {
    const data = new Uint8Array(readFileSync(p));
    sameFile("entities (samples)", data, images);
  }
  console.log(`samples: ${paths.length} DXF files under ${root} (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

// ---- made-up strings: probes 31 to 33 ----------------------------------------------------------------------------------

{
  const all: string[] = [];
  for (let i = 0; i < 4000; i++) all.push(randomText());
  for (const t of TEXT_TOKENS) all.push(t, `x${t}y`, `${t}${t}`);
  // every \M+ and \U+ length on its own, with a digit from each code page
  for (const page of "12345") for (let k = 0; k < 40; k++) all.push(`\\M+${page}${Math.floor(rand() * 65536).toString(16).padStart(4, "0")}`);
  for (let len = 1; len <= 9; len++) all.push(`\\U+${"0".repeat(Math.max(0, len - 4))}${"41".repeat(Math.ceil(len / 2)).slice(0, len)}`);
  for (let code = 0; code < 256; code++) all.push(`%%${String(code).padStart(3, "0")}`, `a%%${code}b`);
  const strings = all.filter((s) => !lone(s));
  loneHanded += all.length - strings.length;
  const t0 = performance.now();
  sameItems("textCodes", 31, [strings], () => strings.map((s) => tsItem(() => textCodes(s))));
  sameItems("unicodeEscapes", 32, [strings], () => strings.map((s) => tsItem(() => unicodeEscapes(s))));
  const base = { height: 1.5, color: 0x102030, index: undefined };
  sameItems("mtextRuns", 33, [strings], () =>
    strings.map((s) =>
      tsItem(() => mtextRuns(s, base).map((line) => line.map((r) => ({ text: r.text, height: r.height, color: r.color, index: r.index })))),
    ),
  );
  console.log(`strings: ${strings.length} each (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

// ---- Johab: probe 34 (streamed chunks) and 35 (every two-byte code) -------------------------------------------------------

{
  const t0 = performance.now();
  const items: Uint8Array[][] = [];
  for (let i = 0; i < 1500; i++) {
    const n = 1 + Math.floor(rand() * 4);
    const chunks: Uint8Array[] = [];
    for (let k = 0; k < n; k++) {
      const len = Math.floor(rand() * 9);
      chunks.push(Uint8Array.from({ length: len }, () => (chance(0.6) ? 0x80 + Math.floor(rand() * 128) : Math.floor(rand() * 128))));
    }
    items.push(chunks);
  }
  sameItems("johab decode (streamed)", 34, [items], () =>
    items.map((chunks) => {
      const dec = new JohabDecoder();
      return chunks.map((c, k) => dec.decode(c, { stream: k + 1 < chunks.length })).join("");
    }),
  );
  const pairs: number[][] = [];
  for (let lead = 0; lead < 256; lead++) for (let trail = 0; trail < 256; trail++) pairs.push([lead, trail]);
  sameItems("johabChar (every code)", 35, [pairs], () => pairs.map(([lead, trail]) => johabChar(lead, trail) ?? undefined));
  console.log(`johab: ${items.length} decodes, ${pairs.length} codes (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

// ---- timing: the module against the TypeScript, warm, on the escape and run readers (the same strings, the same results) --

{
  const many = Array.from({ length: 20000 }, () => randomText()).filter((s) => !lone(s));
  const base = { height: 1.5, color: 0x102030, index: undefined };
  const runTs = (): number => {
    const t = performance.now();
    for (const s of many) tsItem(() => mtextRuns(s, base));
    return performance.now() - t;
  };
  const runRust = (): number => {
    const t = performance.now();
    wasm.strict(33, [many]);
    return performance.now() - t;
  };
  runTs();
  runRust();
  const ts = Math.min(runTs(), runTs());
  const rust = Math.min(runRust(), runRust());
  console.log(`timing: mtextRuns on ${many.length.toLocaleString("en")} MTEXT strings, warm: TypeScript ${ts.toFixed(0)} ms, WebAssembly ${rust.toFixed(0)} ms`);
  // the same strings through textCodes, which gives strings back (no objects): the cost of the module's own work
  const runTsCodes = (): number => {
    const t = performance.now();
    for (const s of many) tsItem(() => textCodes(s));
    return performance.now() - t;
  };
  const runRustCodes = (): number => {
    const t = performance.now();
    wasm.strict(31, [many]);
    return performance.now() - t;
  };
  runTsCodes();
  runRustCodes();
  const tsCodes = Math.min(runTsCodes(), runTsCodes());
  const rustCodes = Math.min(runRustCodes(), runRustCodes());
  console.log(`timing: textCodes on the same strings, warm: TypeScript ${tsCodes.toFixed(0)} ms, WebAssembly ${rustCodes.toFixed(0)} ms`);
}

// ---- textOf (probe 36) and dxfFontFamily (probe 37) ----------------------------------------------------------------------

{
  const t0 = performance.now();
  const byteItems: Uint8Array[] = [];
  for (let i = 0; i < 1500; i++) {
    if (chance(0.5)) {
      byteItems.push(new TextEncoder().encode(randomText()));
    } else {
      byteItems.push(Uint8Array.from({ length: Math.floor(rand() * 40) }, () => Math.floor(rand() * 256)));
    }
  }
  byteItems.push(Uint8Array.of(0xef, 0xbb, 0xbf, 0x41), Uint8Array.of(0x41, 0xc3), Uint8Array.of(0xa9, 0x41));
  sameItems("textOf", 36, [byteItems], () => byteItems.map((b) => tsItem(() => textOf(b))));
  const parts = ["arial", "ARIAL", "Arial", "arialbd", "times", "constructor", "__proto__", "toString", "txt", "TXT", "simplex", "isocp", "isocp2", "isocp12", "swiss", "swissl", "SWISSC", "swisscb", "swisscl", "swissck", "swisscbo", "extfont1", "extfont", "romans", "hztxt", "Arial Unicode MS", "foo bar", "héllo", "ǆungla", "ßtraße", "\u212Aelvin", "x\ny", "x\u2028y", "stem", "ＡＢ", "a.b", "😀font", "MY FONT", "  ", ""];
  const dirs = ["", "dir/", "dir\\", "C:\\fonts\\", "/x/", "a/b\\c/"];
  const exts = ["", ".ttf", ".TTC", ".otf", ".shx", ".SHX", ".dwg", ".TTF ", "."];
  const names: (string | undefined)[] = [undefined, "", "  ", "\n"];
  for (let i = 0; i < 2000; i++) names.push(pick(dirs) + pick(parts) + pick(exts));
  for (const p of parts) names.push(p, p + ".ttf", p + ".shx");
  sameItems("dxfFontFamily", 37, [names], () => names.map((n) => dxfFontFamily(n)));
  console.log(`text and fonts: ${byteItems.length} byte strings, ${names.length} names (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

// ---- the counts ---------------------------------------------------------------------------------------------------------

for (const [group, c] of Object.entries(counts)) {
  console.log(`${c.diffs === 0 ? "ok  " : "FAIL"} ${group}: ${c.compared.toLocaleString("en")} compared, ${c.handed.toLocaleString("en")} handed to the TypeScript, ${c.diffs} differ`);
  if (c.diffs > 0) failures++;
}
console.log(`coverage (made-up and samples, what the TypeScript drew): ${Object.entries(coverage).map(([k, v]) => `${k} ${v}`).join("; ")}`);
console.log(`entities compared through probe 30: ${entityTotal.toLocaleString("en")}`);
console.log(`handed for a lone surrogate (not passable to WebAssembly): ${loneHanded}`);
if (firstDiff) console.log(`first difference: ${firstDiff}`);
if (firstHanded) console.log(`first hand-off: ${firstHanded}`);
check(failures === 0, "every text reader gives the TypeScript's answer to the bit");
process.exitCode = failures === 0 ? 0 : 1;
