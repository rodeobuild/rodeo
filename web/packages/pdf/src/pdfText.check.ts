// Checks the text the PDF writer sets (pdfText.ts): which font each character goes in, the bytes it is
// written as and its width, the CJK collection rule, what is left as "?", the document title's string, and
// a whole file read back with Rodeo's own PDF reader. Run from web/:
//   npx tsx packages/pdf/src/pdfText.check.ts
// With POPPLER=1 (and pdftotext on the PATH) the file's text is also read by poppler and each line must come
// back; without it that part is printed as skipped, not as a pass. Nothing else needs the environment.

import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { exportPdf, layersPage } from "./write.ts";
import { PdfText, infoString, winAnsiExtraNames, glyphWidth, FALLBACK_WIDTH, cyrillicName } from "./pdfText.ts";
import { openPdf } from "./read.ts";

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

/** Chinese room-plan labels (Simplified): 客厅 and 卫生间 hold characters only GB1 maps, the others are in Japan1 too. */
const ROOM_CN = ["客厅", "卧室", "卫生间", "厨房", "阳台", "楼梯", "门", "窗"];
/** The same kind of labels written with kanji Japan1 holds: all stay JP. */
const ROOM_JP = ["寝室", "玄関", "浴室", "洗面所", "押入", "廊下", "書斎", "倉庫"];

/** The drawing the file check writes: one text per line, from the top. */
function linesDrawing(lines: readonly string[] = LINES) {
  const s = openVwx(blankDrawing("mm"), "text.vwx");
  const plan = s.doc.layers()[0].id;
  s.renameLayer(plan, "Plan");
  lines.forEach((line, i) => s.addObject(plan, { kind: "text", at: { x: 0, y: -600 * (i + 1) }, text: line, height: 250 }));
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
// ---- simplified Chinese: a line with no kana, hangul or bopomofo, by the UniGB-only table -----------

{
  const c = new PdfText();
  const fonts = (line: string, face: "F1" | "F2" = "F1") => c.pieces(line, face).map((x) => x.font).join(" ");
  check(fonts("客厅") === "CN", "a simplified line with 厅 (only GB1 maps it) is set in CN");
  check(fonts("这们说") === "CN" && fonts("这") === "CN", "a line of simplified characters only GB1 maps (这, 们, 说) is set in CN");
  check(fonts("寝室玄関浴室") === "JP", "a kanji-only Japanese line (寝室 玄関 浴室, all in Japan1) stays JP");
  check(fonts("卧室厨房阳台") === "JP", "卧, 厨, 阳 and 台 are in Japan1 too, so a line of them stays JP");
  check(fonts("门") === "JP" && fonts("楼") === "JP", "门 and 楼 are in UniJIS-UTF16-H (CIDs 14061 and 4054), so they stay JP");
  check(fonts("かな这") === "JP","a line with kana and a simplified character takes the kana's JP, the character too");
  check(fonts("한这") === "KR", "a simplified character in a hangul line takes KR, the line's collection");
  check(fonts("한。北") === "KR JP", "a weak punctuation mark in a hangul line stays JP and 北 takes it, as before");
  check(fonts("Room 客厅") === "F1 CN", "a mixed Latin and Chinese line: the Latin in the base face, 客厅 in CN");
  const cnSym = c.pieces("客厅※①", "F1");
  check(cnSym.length === 1 && cnSym[0].font === "CN" && cnSym[0].em === 4, "CJK symbols in a CN line (※ and ①) are set in CN, a full em each");
  check(fonts("客厅⇒") === "CN JP", "a CN line's arrow that UniGB-UTF16-H does not map (⇒, U+21D2) keeps JP, as before");
  check(fonts("客厅廊") === "CN JP", "a compatibility ideograph UniGB-UTF16-H does not map (U+F928, in Japan1) keeps JP in a CN line");
  check(fonts("这是门。") === "CN","ideographic punctuation in a Han-only line with a CN character takes CN");
  check(fonts("日本。") === "JP", "ideographic punctuation in a Japanese Han-only line stays JP");
  check(fonts("かな。") === "JP", "ideographic punctuation in a kana line stays JP");
  check(c.pieces("客", "F1")[0].em === 1, "a CN ideograph is a full em wide");
  check(c.pieces("门", "F1")[0].bytes === "(\\225\\350)", "门 in a JP line is written as its UTF-16 code 95E8 (bytes 0x95 0xE8)");
  const f = c.finish();
  check(f.roots.has("CN") && f.roots.has("JP"), "finish names the CN and the JP collections once both are set");
  const cnRoot = f.roots.get("CN") ?? 0;
  const cn = f.objects[cnRoot];
  check(typeof cn === "string" && cn.includes("/BaseFont /STSong-Light-UniGB-UTF16-H") && cn.includes("/Encoding /UniGB-UTF16-H") && cn.includes("/DescendantFonts ["), "the CN font is Type0 over UniGB-UTF16-H");
  const cid = f.objects[cnRoot + 1];
  check(typeof cid === "string" && cid.includes("/Ordering (GB1)") && cid.includes("/Supplement 6") && cid.includes("/DW 1000") && cid.includes("/W []"), "the CID font is GB1 supplement 6, every character 1000 wide");
  const tu = f.objects[cnRoot + 3];
  check(typeof tu === "object" && "data" in tu && tu.data.includes("<5385> <5385>"), "the CN ToUnicode maps 厅 (U+5385) back to itself");
}
// ---- a drawing whose text reads as Chinese: every Han-only line in CN ----------------------------------

{
  const seen = (lines: string[]) => {
    const t = new PdfText();
    for (const line of lines) t.pieces(line, "F1");
    return t.wantsCn;
  };
  check(seen(["客厅", "卧室"]), "a line only GB1 maps and a Han line left JP, with no kana: the drawing wants CN");
  check(!seen(["客厅", "卫生间"]), "every Han line already CN: nothing to set again");
  check(!seen(["寝室", "玄関"]), "Han lines Japan1 holds and none only GB1 maps: JP as before");
  check(!seen(["客厅", "卧室", "トイレ"]), "a kana line anywhere keeps each Han line's own choice");
  check(!seen(["客厅", "卧室", "한"]), "so does a hangul line");
  const cn = new PdfText("CN");
  const fonts = (line: string) => cn.pieces(line, "F1").map((x) => x.font).join(" ");
  check(fonts("卧室厨房阳台") === "CN" && fonts("门") === "CN", "set in CN, Han lines Japan1 also holds go to CN");
  check(fonts("客厅⇒") === "CN JP" && fonts("\uF928") === "JP", "a character UniGB-UTF16-H does not map (⇒, U+F928) keeps JP");
  check(fonts("かな这") === "JP" && fonts("한这") === "KR", "lines with kana or hangul take their own collection");
  check(fonts("。") === "CN", "a line of CJK punctuation alone goes to CN too");
  check(!cn.wantsCn, "a PdfText set in CN never asks to be set again");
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

// a Chinese room plan and a Japanese one: each file names only its own collection, and Rodeo's reader gives the labels back
const cnBytes = exportPdf(linesDrawing(ROOM_CN), {});
const jpBytes = exportPdf(linesDrawing(ROOM_JP), {});
const cnText = Buffer.from(cnBytes).toString("latin1");
const jpText = Buffer.from(jpBytes).toString("latin1");
// the Chinese plan has 客厅 and 卫生间 (GB1 only) and also 卧室 and 门 (Japan1 holds them): the drawing reads as
// Chinese, so every label is set in CN
check(cnText.includes("/UniGB-UTF16-H") && !cnText.includes("/UniJIS-UTF16-H"), "the Chinese room plan's file names UniGB-UTF16-H for all its labels and no Japan1 CMap");
check(jpText.includes("/UniJIS-UTF16-H") && !jpText.includes("/UniGB-UTF16-H"), "the Japanese room plan's file names UniJIS-UTF16-H and no GB1 CMap");
const mixedText = Buffer.from(exportPdf(linesDrawing([...ROOM_CN, "トイレ"]), {})).toString("latin1");
check(mixedText.includes("/UniGB-UTF16-H") && mixedText.includes("/UniJIS-UTF16-H"), "with a kana label in the drawing, each Han line keeps its own choice (客厅 CN, 卧室 JP)");
const cnDoc = linesDrawing(ROOM_CN);
const eps = layersPage(cnDoc, cnDoc.layers().map((l) => l.id), 1);
check(eps !== null && eps.fonts?.get("CN")?.kind === "cid" && !eps.fonts.has("JP"), "the page for the EPS writer sets the Chinese plan in CN too");
const cnRead = (await (await openPdf(cnBytes)).page(0)).texts.map((x) => x.text).join("");
for (const label of ROOM_CN) check(cnRead.includes(label), `Rodeo's reader gives back the Chinese room label "${label}"`);
const jpRead = (await (await openPdf(jpBytes)).page(0)).texts.map((x) => x.text).join("");
for (const label of ROOM_JP) check(jpRead.includes(label), `Rodeo's reader gives back the Japanese room label "${label}"`);

if (process.env.POPPLER === "1") {
  const dir = mkdtempSync(join(tmpdir(), "rodeo-pdftext-"));
  const pdf = join(dir, "text.pdf");
  writeFileSync(pdf, bytes);
  const out = execFileSync("pdftotext", ["-raw", pdf, "-"], { encoding: "utf8" });
  const norm = (s: string) => s.replace(/\s+/g, "");
  for (const line of LINES) check(norm(out).includes(norm(line)), `poppler's pdftotext gives back the whole line "${line.slice(0, 24)}"`);
  for (const [name, buf, labels] of [["cn", cnBytes, ROOM_CN], ["jp", jpBytes, ROOM_JP]] as const) {
    const p = join(dir, `${name}-room.pdf`);
    writeFileSync(p, buf);
    const txt = execFileSync("pdftotext", ["-raw", p, "-"], { encoding: "utf8" });
    for (const label of labels) check(norm(txt).includes(label), `poppler's pdftotext gives back the ${name} room label "${label}"`);
  }
} else {
  console.log("skip poppler's pdftotext (set POPPLER=1 to read the file with it)");
}

// ---- letters shown one at a time, as some programs write them ---------------------------------------

{
  // each letter placed by its own Tm, the spaces between words shown on their own; Helvetica's widths, 10 points
  const content = `BT /F 10 Tf ${[..."to be"].map((c, i) => `1 0 0 1 ${[20, 22.78, 28.34, 31.12, 36.68][i]} 50 Tm (${c}) Tj`).join(" ")} 1 0 0 1 20 20 Tm (far) Tj ET`;
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>", `<</Length ${content.length}>>\nstream\n${content}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/FirstChar 32/LastChar 116/Widths[278 " + Array.from({ length: 84 }, (_, i) => (i + 33 === 116 ? 278 : 556)).join(" ") + "]>>"];
  const { texts } = await (await openPdf(new TextEncoder().encode(`%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer\n<</Size 6/Root 1 0 R>>\n%%EOF`))).page(0);
  check(texts.length === 2 && texts[0].text === "to be", `a space shown on its own is kept between its words (${JSON.stringify(texts.map((x) => x.text))})`);
  check(Math.abs((texts[0]?.width ?? 0) - 22.24) < 0.01, `and the line's width runs to its last letter's end (${texts[0]?.width?.toFixed(2)})`);
}

console.log(failures === 0 ? "all pdfText checks passed" : `${failures} pdfText check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
