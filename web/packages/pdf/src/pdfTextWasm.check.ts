// Checks PdfText (pdfText.ts) against its Rust port (vwx/rust/src/pdf_write/pdf_text.rs, operations 203 to 206) to the bit: a list of
// PdfText calls answered by the module and by the TypeScript (begin, pieces, spec, used, wantsCn, unwritten, finish),
// glyphWidth, winAnsiExtraNames and cyrillicName. Run from web/:
//   npx tsx packages/pdf/src/pdfTextWasm.check.ts
// Seeded made-up text sequences (PDF_TEXT_SEQS, default 400): Latin, Latin-1 and cp1252's extras, Cyrillic, Greek,
// symbols, each CJK collection, Han in both choices, emoji, lone surrogates, combining marks, empty and very long lines,
// every face, counted and not, many pages. Then every text object of the Vectorworks samples under
// ~/Desktop/openvwx-scratch/version-samples/vwx (every PDF_TEXT_STRIDE-th file, default 3), in both choices. Then
// glyphWidth and cyrillicName over code points and odd numbers. A trap or a difference is a failure.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { cyrillicName, glyphWidth, PdfText, winAnsiExtraNames, type Face } from "./pdfText.ts";

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url))));

let failures = 0;
let compared = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}`);
};

/** mulberry32: a seeded generator, so a failing case can be run again. */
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

type Call = unknown[];

/** The TypeScript's answers to a call list, each copied when it is given (a spec's names and the fonts keep changing). */
function runTs(han: "JP" | "CN", calls: Call[]): unknown[] {
  const t = new PdfText(han);
  return calls.map((c) => {
    switch (c[0]) {
      case "begin":
        t.begin();
        return undefined;
      case "pieces":
        // counted absent: the TypeScript's default (true) applies
        return structuredClone(t.pieces(c[1] as string, c[2] as Face, c[3] as boolean | undefined));
      case "spec": {
        const s = t.spec(c[1] as string);
        return s === undefined ? undefined : structuredClone(s);
      }
      case "used":
        return [...t.used];
      case "wantsCn":
        return t.wantsCn;
      case "unwritten":
        return t.unwritten;
      case "finish":
        return structuredClone(t.finish());
      default:
        throw new Error(`no call ${String(c[0])}`);
    }
  });
}

/** The module's input: each line as its UTF-16 units, since wasm.ts can't pass a string with a lone surrogate. */
function forModule(calls: Call[]): Call[] {
  return calls.map((c) => {
    if (c[0] !== "pieces") return c;
    const s = c[1] as string;
    return ["pieces", Uint16Array.from({ length: s.length }, (_, i) => s.charCodeAt(i)), ...c.slice(2)];
  });
}

/** Both answers to one call list; a difference is a failure. */
function same(han: "JP" | "CN", calls: Call[], label: string): boolean {
  const ts = runTs(han, calls);
  const out = wasm.strict(203, [han, forModule(calls)]);
  compared++;
  const d = differ(ts, out);
  if (d) fail(`${label}: ${d}`);
  return !d;
}

const FACES: Face[] = ["F1", "F2", "F3", "F4"];
const FRAGMENTS = [
  "Hello, world! 0123",
  "é ü ß ñ ¿ © ¡ «»",
  "€ “quoted” – — • … ™ Ÿ ƒ ˆ ˜ ‚ „ †‡",
  "Привет Ёё Ъъ Ђђ Ґґ Й",
  "αβγ ΑΒΓ Ωω Ά",
  "→ ← ∀ ∑ ♠ ♥ ◆ ※ ① ⇒ ⇔",
  "∂∞≠≤ ⊂⊃∈∉∅ ⊥ ⌒",
  "日本語 ひらがな カタカナ ！？",
  "한국어 한글 ᄀᄂ",
  "注音 ㄅㄆㄇ ㄈ",
  "简体中文 ㎡ 一二三 ㎏ ㎞",
  "漢字 龍 鬱 龘 ＡＢＣ ｶﾀｶﾅ",
  "😀 🎉 𠀀 ",
  "\uD800 x \uDC00 \uDBFF",
  "é ä ö",
  "a\tb\u0001c\u007fd\u0085e",
  "مرحبا שלום",
  "Ā ā Ł ł Ő ő Ẃ ẃ ḁ ẞ",
  "Ĳ ĳ Œ œ Ǆ ǅ ǈ",
  "〜「」『』【】※",
  "⑳⑴ ⅰⅱ Ⅻ ⅳ",
  "♪♀♂★☆■□▲",
  "‐‑‒―",
  "x".repeat(600),
  "",
  " ",
  "Ω ≈ ç √ ∫ Ω",
];
const NAMES = ["X1", "X2", "X3", "X4", "X5", "JP", "KR", "TW", "CN", "SY", "zz"];

function line(r: () => number): string {
  const parts = 1 + Math.floor(r() * 4);
  const out: string[] = [];
  for (let k = 0; k < parts; k++) out.push(FRAGMENTS[Math.floor(r() * FRAGMENTS.length)]);
  return out.join(r() < 0.5 ? " " : "");
}

/** A seeded call list: pages of lines in random faces, with the queries between them. */
function sequence(seed: number): { han: "JP" | "CN"; calls: Call[] } {
  const r = rng(seed);
  const han: "JP" | "CN" = r() < 0.5 ? "JP" : "CN";
  const calls: Call[] = [];
  const pages = 1 + Math.floor(r() * 4);
  for (let p = 0; p < pages; p++) {
    calls.push(["begin"]);
    const lines = Math.floor(r() * 14);
    for (let k = 0; k < lines; k++) {
      const face = FACES[Math.floor(r() * 4)];
      const c: Call = ["pieces", line(r), face];
      if (r() < 0.3) c.push(r() < 0.5);
      calls.push(c);
      if (r() < 0.1) calls.push(["used"]);
      if (r() < 0.08) calls.push(["spec", NAMES[Math.floor(r() * NAMES.length)]]);
      if (r() < 0.05) calls.push(["wantsCn"]);
      if (r() < 0.05) calls.push(["unwritten"]);
      if (r() < 0.04) calls.push(["finish"]);
    }
    calls.push(["used"], ["wantsCn"], ["unwritten"]);
    for (const name of NAMES) calls.push(["spec", name]);
    calls.push(["finish"]);
  }
  return { han, calls };
}

// ---- 1. made-up text sequences ----------------------------------------------------------------------------

const SEQS = Number(process.env.PDF_TEXT_SEQS ?? 400);
let lastBad = -1;
for (let seed = 1; seed <= SEQS; seed++) {
  const { han, calls } = sequence(seed);
  if (!same(han, calls, `made-up sequence ${seed} (${han})`)) lastBad = seed;
}
console.log(`${lastBad === -1 ? "ok  " : "FAIL"} ${SEQS} made-up text sequences, PdfText's answers the same with the module and the TypeScript`);

// each character on its own, in every face and both choices, as a one-line drawing
{
  const before = failures;
  const cps: string[] = [];
  for (let u = 0x20; u < 0x3000; u++) cps.push(String.fromCodePoint(u));
  for (let u = 0xd800; u < 0xe000; u += 7) cps.push(String.fromCharCode(u));
  for (let u = 0x3000; u < 0x10000; u += 13) cps.push(String.fromCharCode(u));
  for (const han of ["JP", "CN"] as const) {
    for (const face of FACES) {
      const calls: Call[] = [["begin"]];
      for (const ch of cps) calls.push(["pieces", ch, face], ["used"]);
      calls.push(["wantsCn"], ["unwritten"], ["finish"]);
      same(han, calls, `one character per line, ${han} ${face}`);
    }
  }
  console.log(`${failures === before ? "ok  " : "FAIL"} every code point (${cps.length} characters) alone, in each face and choice`);
}

// ---- 2. the text of the Vectorworks samples ---------------------------------------------------------------

interface LooseObject {
  kind?: string;
  text?: string;
  bold?: boolean;
  italic?: boolean;
}
const SAMPLES = join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.PDF_TEXT_STRIDE ?? 3));
function vwxFiles(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) vwxFiles(p, out);
    else if (name.endsWith(".vwx")) out.push(p);
  }
  return out;
}
const files = vwxFiles(SAMPLES, []);
let samples = 0;
let textLines = 0;
const beforeSamples = failures;
for (let i = 0; i < files.length; i += stride) {
  const path = files[i];
  let doc: ReturnType<typeof openVwx>["doc"];
  try {
    doc = openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop() ?? "sample.vwx").doc;
  } catch {
    continue; // a file this reader does not open has no text to check
  }
  samples++;
  const calls: Call[] = [["begin"]];
  for (const layer of doc.layers()) {
    for (const o of doc.objects(layer.id)) {
      // a drawn object's shape carries its text (write.ts reads obj.shape)
      const obj = (o as unknown as { shape?: LooseObject }).shape;
      if (!obj || obj.kind !== "text" || !obj.text) continue;
      const face: Face = obj.bold ? (obj.italic ? "F4" : "F2") : obj.italic ? "F3" : "F1";
      for (const l of obj.text.split(/\r\n|\r|\n/)) {
        if (l === "") continue;
        calls.push(["pieces", l, face]);
        textLines++;
      }
    }
  }
  calls.push(["used"], ["wantsCn"], ["unwritten"]);
  calls.push(["finish"]);
  for (const han of ["JP", "CN"] as const) same(han, calls, `${path} (${han})`);
}
console.log(`${failures === beforeSamples ? "ok  " : "FAIL"} ${samples} Vectorworks samples (stride ${stride}), ${textLines} text lines, PdfText the same with the module and the TypeScript`);

// ---- 3. the helpers ---------------------------------------------------------------------------------------

{
  const before = failures;
  const numbers: number[] = [];
  for (let u = 0; u < 0x3000; u++) numbers.push(u);
  numbers.push(-0, 0.5, -1, 1e10, 8722.5,Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 65.00000001, 1e300);
  for (const bold of [false, true]) {
    for (const u of numbers) {
      compared++;
      const d = differ(glyphWidth(u, bold), wasm.strict(204, [u, bold]));
      if (d) fail(`glyphWidth(${u}, ${bold}): ${d}`);
    }
  }
  console.log(`${failures === before ? "ok  " : "FAIL"} glyphWidth on ${numbers.length * 2} inputs`);
}
{
  compared++;
  const d = differ(winAnsiExtraNames(), wasm.strict(205, []));
  if (d) fail(`winAnsiExtraNames: ${d}`);
  console.log(`${d ? "FAIL" : "ok  "} winAnsiExtraNames`);
}
{
  const before = failures;
  const numbers: number[] = [];
  for (let u = 0; u < 0x500; u++) numbers.push(u);
  numbers.push(1040.5, 1025.0000001, -0, Number.NaN, Number.POSITIVE_INFINITY, 1e9, 1169, 1168.5, 1046, 1071, 1072.25);
  for (const u of numbers) {
    compared++;
    const d = differ(cyrillicName(u), wasm.strict(206, [u]));
    if (d) fail(`cyrillicName(${u}): ${d}`);
  }
  console.log(`${failures === before ? "ok  " : "FAIL"} cyrillicName on ${numbers.length} inputs`);
}

// the module's time against the TypeScript's on a big drawing's text (warm, the copies in and out included)
{
  const r = rng(99);
  const calls: Call[] = [["begin"]];
  for (let k = 0; k < 3000; k++) calls.push(["pieces", line(r), FACES[k % 4]]);
  calls.push(["finish"]);
  const time = (fn: () => unknown, runs: number): number => {
    fn();
    let best = Infinity;
    for (let k = 0; k < runs; k++) {
      const t = performance.now();
      fn();
      best = Math.min(best, performance.now() - t);
    }
    return best;
  };
  const tsMs = time(() => runTs("JP", calls), 3);
  const modInput = forModule(calls);
  const modMs = time(() => wasm.strict(203, ["JP", modInput]), 3);
  console.log(`time 3,000 lines of text with finish: PdfText module ${modMs.toFixed(1)} ms, TypeScript ${tsMs.toFixed(1)} ms`);
}

console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} comparisons, ${failures} failure${failures === 1 ? "" : "s"}`);
if (failures > 0) process.exit(1);
