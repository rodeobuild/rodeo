// Checks that the PDF import reads Hebrew and Arabic in reading order: the pure reading order of a line's pieces (readingOrder),
// a drawing's own PDF export read back, words in separate Tj operators, glyphs drawn right to left in reading order, the
// /ActualText of a span (decided at its first glyph; UTF-8; a named property list), and a Latin line as it was written.
// Run from web/:
//   npx tsx packages/pdf/src/pdfRtlOrder.check.ts
// Before the change the export came back reversed (the line as drawn, left to right).

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as hb from "harfbuzzjs";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openPdf, readingOrder } from "./read.ts";
import { type HarfBuzz, ScriptFonts } from "./pdfScripts.ts";
import { exportPdfAllScripts } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- readingOrder on pieces given in page order (left to right) -------------------------------------
const pieces = (...texts: string[]) => texts.map((text, i) => ({ text, x: i }));
{
  check(readingOrder(pieces("12", " ", "עולם", " ", "שלום")) === "שלום עולם 12", "שלום עולם 12: right to left, the number last");
  check(readingOrder(pieces("12.5", " ", "ר", "ד", "ח")) === "חדר 12.5", "a number kept in order inside a right-to-left line");
  check(readingOrder(pieces("12.5", " ", "ם", "ו", "ל", "ש")) === "שלום 12.5", "a number on the left of a right-to-left word");
  check(readingOrder(pieces("(", "ם", "ו", "ל", "ש", ")")) === "(שלום)", "brackets round a right-to-left word read the right way round");
  check(readingOrder(pieces("abc", " ", "ם", "ו", "ל", "ש", " ", "def")) === "abc שלום def", "a left-to-right line reverses only its right-to-left stretch");
  check(readingOrder(pieces("abc", " ", "def")) === "abc def", "a line with no right-to-left letter is its pieces joined");
  // digit groups in a right-to-left line (UAX #9 W4 to W7 and N1): a run of digits is one group; / . , : join two groups in every
  // script, - and + only before no Arabic letter in reading order; a space never joins
  check(readingOrder(pieces("2", "8", "-", "1", "2", "-", "2", "0", "2", "6", " ", "م", "ر")) === "رم 2026-12-28", "Arabic: 28-12-2026 left of the words reads 2026-12-28 ('-' after Arabic does not join)");
  check(readingOrder(pieces("2", "8", "/", "1", "2", "/", "2", "0", "2", "6", " ", "م", "ر")) === "رم 28/12/2026", "Arabic: 28/12/2026 stays 28/12/2026 ('/' always joins)");
  check(readingOrder(pieces("2", "8", "-", "1", "2", "-", "2", "0", "2", "6", " ", "ם")) === "ם 28-12-2026", "Hebrew: 28-12-2026 stays in order ('-' after Hebrew joins)");
  check(readingOrder(pieces("1", "2", " ", "3", "4", " ", "ם")) === "ם 34 12", "a space never joins digit groups: groups read right to left");
  check(readingOrder(pieces("2", "8", "-", "1", "2", " ", "ם")) === "ם 28-12", "a '-' between two digits after Hebrew joins them, and a space outside the group stays outside");
  check(readingOrder(pieces("2", "8", "-", " ", "1", "2", " ", "ם")) === "ם 12 -28", "a '-' with a space after it is not a joiner: the groups read right to left, the '-' between them");
}

// ---- a drawing's own export, read back ---------------------------------------------------------------
const require = createRequire(import.meta.url);
const file = (pkg: string, name: string): Uint8Array => readFileSync(require.resolve(`@fontsource/${pkg}/files/${name}-400-normal.woff`));
const fonts = new ScriptFonts(hb as unknown as HarfBuzz, new Map([
  ["hebrew", file("noto-sans-hebrew", "noto-sans-hebrew-hebrew")],
  ["arabic", file("noto-sans-arabic", "noto-sans-arabic-arabic")],
]));

async function roundTrip(lines: readonly string[]): Promise<string[]> {
  const s = openVwx(blankDrawing("mm"), "rtl.vwx");
  lines.forEach((text, i) => s.addObject(s.doc.layers()[0].id, { kind: "text", at: { x: 0, y: -600 * i }, text, height: 250 }));
  const bytes = await exportPdfAllScripts(s.doc, {}, async () => fonts);
  return (await (await openPdf(bytes)).page(0)).texts.map((t) => t.text);
}
{
  const got = await roundTrip(["שלום עולם", "مرحبا بك", "Hello world", "שלום עולם 12", "مرحبا بك 2026-12-28", "חדר 12.5 m²", "שלום 28/12/2026"]);
  check(got.includes("مرحبا بك 2026-12-28"), `an Arabic line with 28-12-2026 in the drawing comes back 2026-12-28 (${JSON.stringify(got)})`);
  check(got.includes("שלום 28/12/2026"), "a Hebrew line with 28/12/2026 comes back 28/12/2026");
  check(got.includes("שלום עולם"), `Hebrew comes back in reading order (${JSON.stringify(got)})`);
  check(got.includes("مرحبا بك"), "Arabic comes back in reading order");
  check(got.includes("Hello world"), "a Latin line comes back as it was written");
  check(got.includes("שלום עולם 12"), "a Hebrew line with a number comes back in reading order");
}

// ---- hand-made pages: a Helvetica font whose codes map to Hebrew through /ToUnicode -------------------
const CMAP: [string, string][] = [["61", "05E9"], ["62", "05DC"], ["63", "05D5"], ["64", "05DD"], ["65", "05E2"], ["78", "0078"], ["2d", "002D"]];
function pageOf(content: string, resources = ""): Uint8Array {
  const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n${CMAP.length} beginbfchar\n${CMAP.map(([c, u]) => `<${c}> <${u}>`).join("\n")}\nendbfchar\nendcmap\nend\nend\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> ${resources} >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>",
    `<< /Length ${cmap.length} >>\nstream\n${cmap}endstream`,
  ];
  return new TextEncoder().encode(`%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer\n<< /Size 7 /Root 1 0 R >>\n%%EOF`);
}
const read = async (bytes: Uint8Array): Promise<string[]> => (await (await openPdf(bytes)).page(0)).texts.map((t) => t.text);
const tf = "BT /F1 20 Tf 1 0 0 1";
{
  // "שלום" and "עולם" drawn word by word, each word its own Tj, a space between them: page order is עולם then שלום
  const texts = await read(pageOf(`${tf} 20 100 Tm <64626365> Tj ET\n${tf} 70 100 Tm <64636261> Tj ET\n`));
  check(texts.includes("שלום עולם"), `words in separate Tj operators read in reading order (${JSON.stringify(texts)})`);
  // glyphs drawn right to left in reading order (each to the left of the last): ש, ל, ו, ם
  const leftward = await read(pageOf(`${tf} 200 100 Tm <61> Tj ET\n${tf} 190 100 Tm <62> Tj ET\n${tf} 180 100 Tm <63> Tj ET\n${tf} 170 100 Tm <64> Tj ET\n`));
  check(leftward.includes("שלום"), `glyphs drawn right to left in reading order read as one word (${JSON.stringify(leftward)})`);
}
// ---- /ActualText ----------------------------------------------------------------------------------------
{
  // the span says "של" over glyphs "abc": a Hebrew ActualText is used
  const texts = await read(pageOf("/Span << /ActualText <FEFF05E905DC> >> BDC\n" + `${tf} 10 10 Tm <616263> Tj ET\nEMC\n${tf} 10 50 Tm <4869> Tj ET\n`));
  check(texts.includes("של") && !texts.some((t) => t.includes("abc")), `a span's Hebrew /ActualText is its text (${JSON.stringify(texts)})`);
  check(texts.includes("Hi"), "text outside the span reads as before");
  // a soft hyphen over a visible hyphen: the glyph is what is drawn, so it stays a hyphen
  const hyphen = await read(pageOf("/Span << /ActualText <FEFF00AD> >> BDC\n" + `${tf} 10 10 Tm <2d> Tj ET\nEMC\n`));
  check(hyphen.includes("-") && !hyphen.some((t) => t.includes("\u00ad")), `a Latin glyph keeps its own text under a soft-hyphen /ActualText (${JSON.stringify(hyphen)})`);
  // UTF-8 behind EF BB BF: Hebrew alef for a glyph "x"
  const utf8 = await read(pageOf("/Span << /ActualText <EFBBBFD790> >> BDC\n" + `${tf} 10 10 Tm <78> Tj ET\nEMC\n`));
  check(utf8.includes("א"), `an ActualText in UTF-8 is read (${JSON.stringify(utf8)})`);
  // a named property list, through the resources' /Properties
  const named = await read(pageOf("/Span /MC0 BDC\n" + `${tf} 10 10 Tm <78> Tj ET\nEMC\n`, "/Properties << /MC0 << /ActualText <FEFF05D0> >> >>"));
  check(named.includes("א"), `an ActualText in a named property list is read (${JSON.stringify(named)})`);
}

// ---- the module (pdf.wasm) reads the same text: right-to-left and ActualText pages are handed to read.ts, the others it reads
{
  const lines = ["שלום עולם 12", "مرحبا بك 2026-12-28", "Hello world", "שלום 28/12/2026", "חדר 12.5 m²"];
  const tsGot = await roundTrip(lines);
  await wasm.use(await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url))));
  const modGot = await roundTrip(lines);
  check(JSON.stringify(modGot) === JSON.stringify(tsGot), `the module's page texts equal read.ts's for a Hebrew, Arabic and Latin page (${JSON.stringify(modGot)})`);
  const tsRtl = await read(pageOf("/Span << /ActualText <FEFF05D0> >> BDC\n" + `${tf} 10 10 Tm <78> Tj ET\nEMC\n`));
  const modRtl = await read(pageOf("/Span << /ActualText <FEFF05D0> >> BDC\n" + `${tf} 10 10 Tm <78> Tj ET\nEMC\n`));
  check(JSON.stringify(modRtl) === JSON.stringify(tsRtl) && modRtl.includes("א"), `the module hands an ActualText page to read.ts, which reads its text (${JSON.stringify(modRtl)})`);
}

console.log(failures === 0 ? "all ok" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
