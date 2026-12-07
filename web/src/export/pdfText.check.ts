// Checks the text the PDF writer sets (pdfText.ts): which font each character goes in, the bytes it is
// written as and its width, the CJK collection rule, what is left as "?", the document title's string, and
// a whole file read back with Rodeo's own PDF reader. Run from web/:
//   npx tsx src/export/pdfText.check.ts
// With POPPLER=1 (and pdftotext on the PATH) the file's text is also read by poppler and each line must come
// back; without it that part is printed as skipped, not as a pass. Nothing else needs the environment.

import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openVwx } from "../core/index.ts";
import { blankDrawing } from "../core/blank.ts";
import { exportPdf } from "./pdf.ts";
import { PdfText, infoString, winAnsiExtraNames, glyphWidth, FALLBACK_WIDTH, cyrillicName } from "./pdfText.ts";
import { openPdf } from "../import/pdf.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The lines the file is built from: WinAnsi's extras, the extra fonts' scripts and the CJK collections. */
const LINES = [
  "Rodeo € – — ‘ ’ “ ” • … ™ ‚ „ ƒ ˆ ‰ Š ‹ Œ Ž š œ ž Ÿ",
  "Latvian: ā č ē ģ ī ķ ļ ņ š ū ž Ā Č Ē Ģ Ī Ķ Ļ Ņ Š Ū Ž",
  "Polish: ą ć ę ł ń ó ś ź ż Ł",
  "Czech: ě ř ů ť ď ň",
  "Greek: Αθήνα αβγδ ΩΣ",
  "Cyrillic: Привет мир ё Ё",
  "Japanese: 日本語のテキスト ひらがな カタカナ ｶﾀｶﾅ 全角ＡＢＣ ※→①㎡",
  "Signs: A → B ⇒ C ≤ 5 ≠ 6 ∞ − 1 ♥",
  "Korean: 한국어 텍스트",
  "Traditional: 繁體中文 注音 ㄅㄆㄇ",
];

/** The drawing the file check writes: one text per line, from the top. */
function linesDrawing() {
  const s = openVwx(blankDrawing("mm"), "text.vwx");
  const plan = s.doc.layers()[0].id;
  s.renameLayer(plan, "Plan");
  LINES.forEach((line, i) => s.addObject(plan, { kind: "text", at: { x: 0, y: -600 * (i + 1) }, text: line, height: 250 }));
  return s.doc;
}

// ---- which font, which bytes, which width --------------------------------------------------------

const t = new PdfText();
const one = (line: string, face: "F1" | "F2" | "F3" | "F4" = "F1") => t.pieces(line, face);

{
  const p = one("Rodeo");
  check(p.length === 1 && p[0].font === "F1" && p[0].bytes === "(Rodeo)", "ASCII stays in the base face as a literal string");
  const w = p.reduce((s, x) => s + x.em, 0);
  check(Math.abs(w - 2.946) < 1e-9, "a line's width is the sum of its Helvetica widths (R o d e o: 2.946 em)");
}
{
  const p = one("€");
  check(p.length === 1 && p[0].font === "F1" && p[0].bytes === "(\\200)" && p[0].em === 0.556, "euro is written as cp1252 byte 0x80 in Helvetica, 556 wide");
  const dashes = one("–—‘’“”•…™");
  check(dashes.length === 1 && dashes[0].bytes === "(\\226\\227\\221\\222\\223\\224\\225\\205\\231)", "cp1252 punctuation maps to its WinAnsi bytes (en dash 226 and so on)");
  check(one("–—‘’“”•…™").every((x) => x.font === "F1"), "cp1252 punctuation stays in the base face");
}
{
  const p = one("Ā");
  check(p.length === 1 && p[0].font.startsWith("X") && p[0].em === 0.667, "Ā (Latin Extended) goes in an extra simple font, 667 wide");
  const q = one("ā č");
  check(q.length === 3 && q[0].font === q[2].font && q[1].font === "F1", "a Latvian line takes its extra font for its letters and the base face for spaces");
  const g = one("αΩ");
  check(g.length === 1 && g[0].font === q[0].font, "Greek shares an extra font with the other extra letters of its face");
  check(one("ā", "F2")[0].font !== one("ā", "F1")[0].font, "each face has its own extra fonts");
  check(one("i", "F2")[0].em === 0.278 && one("i", "F1")[0].em === 0.222, "bold widths come from Helvetica-Bold's AFM");
  check(glyphWidth(0x0410, false) === FALLBACK_WIDTH, "a Cyrillic letter the AFM does not name takes the stated fallback width (556)");
}
{
  const p = one("日本語");
  check(p.length === 1 && p[0].font === "JP" && p[0].em === 3, "Japanese Han takes the JP collection, a full em each");
  const k = one("かな");
  check(k.length === 1 && k[0].font === "JP", "kana take JP");
  const h = one("한국어");
  check(h.length === 1 && h[0].font === "KR", "hangul takes KR");
  check(one("ｶﾀ")[0].em === 1, "halfwidth katakana: two halves at 0.5 em each");
  check(one("日")[0].font === "JP", "Han alone reads as Japanese");
  check(one("한日").length === 1 && one("한日")[0].font === "KR", "Han after hangul takes the hangul collection");
  check(one("ㄅ")[0].font === "TW", "bopomofo takes TW");
}
{
  const before = t.unwritten;
  const p = t.pieces("ب", "F1");
  check(t.unwritten === before + 1 && p[0].bytes === "(?)", "an Arabic letter is written as ? and counted");
  t.pieces("ب", "F1", false);
  check(t.unwritten === before + 1, "a drop shadow's repeat of a character is not counted again");
  const jp = t.pieces("注意※ 北→", "F1");
  check(jp.map((x) => x.font).join(" ") === "JP F1 JP" && jp[0].em === 3 && t.unwritten === before + 1, "※ and → in a Japanese line are set in JP, a full em each, and not counted");
  const kr = t.pieces("한국 ①", "F1");
  check(kr[kr.length - 1].font === "KR", "① in a Korean line takes the hangul collection");
  check(t.pieces("日 ㎡", "F1").every((x) => x.font !== "F1" || x.bytes === "( )"), "㎡ beside Han alone takes JP");
  const latin = t.pieces("N → ≤ ※", "F1");
  check(latin.map((x) => x.font).join(" ") === "F1 SY F1 SY F1 JP", `→ and ≤ in a Latin line take Symbol, ※ the JP collection (${latin.map((x) => x.font).join(" ")})`);
  check(latin[1].bytes === "(\\256)" && latin[1].em === 0.987 && latin[3].bytes === "(\\243)", "→ is Symbol's 0xAE, 987 wide; ≤ its 0xA3");
  check(t.unwritten === before + 1, "Symbol and CJK symbols are not counted as unwritten");
  const ja = t.pieces("北≤", "F1");
  check(ja[1]?.font === "SY", "≤ (not among the CJK symbols) takes Symbol even in a Japanese line");
  check(t.spec("SY")?.kind === "symbol", "the Symbol font's spec says so, for the EPS writer");
  check(one("a\tb").map((x) => x.bytes).join("") === "(a b)", "a tab is a space");
  check(one("a\u0001b").map((x) => x.bytes).join("") === "(ab)", "other control characters are dropped");
}
{
  const f = t.finish();
  check(f.roots.has("X1") && f.roots.has("JP"), "finish names the extra font and the JP collection");
  const sy = f.objects[f.roots.get("SY") ?? 0];
  check(typeof sy === "string" && sy.includes("/BaseFont /Symbol") && !sy.includes("/Encoding") && sy.includes("/ToUnicode %%"), "the Symbol font is the standard one in its own encoding, with a ToUnicode");
  const x1 = f.objects[f.roots.get("X1") ?? 0];
  check(typeof x1 === "string" && x1.includes("/Differences [32 /") && x1.includes("/ToUnicode %%"), "a simple font's dictionary has /Differences by glyph name and a ToUnicode reference");
  const jp = f.objects[f.roots.get("JP") ?? 0];
  check(typeof jp === "string" && jp.includes("/Encoding /UniJIS-UTF16-H") && jp.includes("/DescendantFonts ["), "the JP font is Type0 over UniJIS-UTF16-H");
  const cid = f.objects[(f.roots.get("JP") ?? 0) + 1];
  check(typeof cid === "string" && cid.includes("/Ordering (Japan1)") && cid.includes("/W [327 389 500]") && cid.includes("/DW 1000"), "the CID font is Japan1 with half width forms at 500");
  const cmap = f.objects[(f.roots.get("X1") ?? 0) + 1];
  check(typeof cmap === "object" && "data" in cmap && cmap.data.includes("beginbfchar"), "a ToUnicode stream follows each simple dictionary");
}
{
  check(infoString("Rodeo") === "(Rodeo)", "a Latin-1 title is a literal string");
  check(infoString("Ā") === "<FEFF0100>", "a title beyond Latin-1 is UTF-16BE behind its byte-order mark");
  const names = winAnsiExtraNames();
  check(names[0x80] === "Euro" && names[0x96] === "endash" && names[0x41] === null, "the cp1252 glyph names for the writers of other formats");
  check(cyrillicName(0x41f) === "afii10033" && cyrillicName(0x410) === "afii10017" && cyrillicName(0x44f) === "afii10097" && cyrillicName(0x401) === "afii10023" && cyrillicName(0x451) === "afii10071", "Cyrillic letters take the glyph list's afii names (П afii10033, as Ghostscript's Helvetica has it)");
  check(cyrillicName(0x4a0) === undefined, "a Cyrillic letter the list doesn't name has no afii name (it is uniXXXX)");
}

// ---- a whole file: Rodeo's reader and poppler ----------------------------------------------------

const bytes = exportPdf(linesDrawing(), {});
const file = await openPdf(bytes);
const page = await file.page(0);
const read = page.texts.map((x) => x.text).join("");
for (const line of LINES) {
  const plain = line.replace(/\s+/g, "");
  check(read.replace(/\s+/g, "").includes(plain), `Rodeo's reader gives back the whole line "${line.slice(0, 24)}"`);
}
check(read.includes("•"), "Rodeo's reader gives back WinAnsi's bullet (0x95), not the undefined 0x7F");
const latin = read.includes("ā");
check(latin, "Rodeo's reader gives back ā from the extra font (ToUnicode)");

if (process.env.POPPLER === "1") {
  const dir = mkdtempSync(join(tmpdir(), "rodeo-pdftext-"));
  const pdf = join(dir, "text.pdf");
  writeFileSync(pdf, bytes);
  const out = execFileSync("pdftotext", ["-raw", pdf, "-"], { encoding: "utf8" });
  const norm = (s: string) => s.replace(/\s+/g, "");
  for (const line of LINES) check(norm(out).includes(norm(line)), `poppler's pdftotext gives back the whole line "${line.slice(0, 24)}"`);
} else {
  console.log("skip poppler's pdftotext (set POPPLER=1 to read the file with it)");
}

console.log(failures === 0 ? "all pdfText checks passed" : `${failures} pdfText check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
