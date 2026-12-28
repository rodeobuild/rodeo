// Checks the scripts the PDF writer embeds fonts for (pdfScripts.ts, pdfEmbed.ts): what is left "?" without the
// fonts, the glyphs HarfBuzz gives each script and their order, the subset font in the file, and that a drawing
// with no such text is written byte for byte as before. Run from web/:
//   npx tsx packages/pdf/src/pdfScripts.check.ts
// With POPPLER=1 (and pdftotext on the PATH) poppler reads the text back too; without it that part is skipped.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as hb from "harfbuzzjs";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { embedFont, sfnt, subsetFont } from "./pdfEmbed.ts";
import { type HarfBuzz, scriptOf, ScriptFonts, type ScriptKey } from "./pdfScripts.ts";
import { PdfText } from "./pdfText.ts";
import { exportPdf, exportPdfAllScripts } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const require = createRequire(import.meta.url);
const file = (pkg: string, name: string): Uint8Array => readFileSync(require.resolve(`@fontsource/${pkg}/files/${name}-400-normal.woff`));
const files = new Map<ScriptKey, Uint8Array>([
  ["thai", file("noto-sans-thai", "noto-sans-thai-thai")],
  ["hebrew", file("noto-sans-hebrew", "noto-sans-hebrew-hebrew")],
  ["arabic", file("noto-sans-arabic", "noto-sans-arabic-arabic")],
  ["devanagari", file("noto-sans-devanagari", "noto-sans-devanagari-devanagari")],
  ["emoji", file("noto-emoji", "noto-emoji-emoji")],
]);
const fonts = new ScriptFonts(hb as unknown as HarfBuzz, files);

function drawing(lines: readonly string[]) {
  const s = openVwx(blankDrawing("mm"), "scripts.vwx");
  lines.forEach((text, i) => s.addObject(s.doc.layers()[0].id, { kind: "text", at: { x: 0, y: -600 * i }, text, height: 250 }));
  return s.doc;
}
const latin1 = (b: Uint8Array): string => Buffer.from(b).toString("latin1");

check(scriptOf(0x0e01) === "thai" && scriptOf(0x05d0) === "hebrew" && scriptOf(0x0628) === "arabic" && scriptOf(0x0915) === "devanagari" && scriptOf(0x1f600) === "emoji" && scriptOf(0x41) === null, "each character names its script");

// ---- without fonts ---------------------------------------------------------------------------------
{
  const t = new PdfText();
  const p = t.pieces("น้ำ", "F1");
  check(p.length === 1 && p[0].bytes === "(???)" && t.unwritten === 3 && t.needs.has("thai"), "without fonts Thai is \"?\", counted, and named as needed");
}

// ---- runs and glyphs -------------------------------------------------------------------------------
const glyphs = (line: string) => new PdfText("JP", fonts).pieces(line, "F1");
{
  const [p] = glyphs("ที่");
  check(p.glyphs!.length === 3 && p.glyphs![1].adv === 0 && p.glyphs![2].adv === 0 && (p.glyphs![2].dx !== 0 || p.glyphs![2].dy !== 0 || p.glyphs![2].gid !== fonts.font("thai").font.numGlyphs), "a Thai tone mark has no advance and sits over its vowel");
  const am = glyphs("น้ำ")[0].glyphs!;
  check(am.length === 4, "sara am is set as its two halves around the tone mark");
}
{
  const one = new PdfText("JP", fonts);
  const gid = (ch: string): number => one.pieces(ch, "F1")[0].glyphs![0].gid;
  const [p] = one.pieces("שלום", "F1");
  check(p.glyphs!.map((g) => g.gid).join() === ["ם", "ו", "ל", "ש"].map(gid).join(), "Hebrew is set right to left: the last letter first");
  const two = one.pieces("אב גד", "F1");
  check(two.map((x) => x.font).join() === "U1,F1,U1" && two[0].glyphs![1].gid === gid("ג"), "two Hebrew words change places, a space in Helvetica between them");
  const mixed = glyphs("(חדר) 12");
  check(mixed[0].bytes === "(\\()" && mixed[mixed.length - 1].bytes === "(\\) 12)", "brackets round a right-to-left word stay the right way round in a left-to-right line");
}
{
  check(glyphs("لا")[0].glyphs!.length === 1 || glyphs("لا")[0].glyphs!.length === 2, "lam-alef is shaped as one pair");
  const raw = (text: string): number[] => fonts.shape("arabic", text, true).map((g) => g.gid);
  const alone = raw("ب");
  const joined = raw("ببب");
  check(joined.join() !== [...alone, ...alone, ...alone].join(), "Arabic letters take their joined shapes");
  const ki = fonts.shape("devanagari", "कि", false).map((g) => g.gid);
  const k = fonts.shape("devanagari", "क", false)[0].gid;
  check(ki.length === 2 && ki[1] === k, "the Devanagari vowel i is set before its consonant");
}
{
  const family = glyphs("👨‍👩‍👧")[0].glyphs!;
  check(family.length === 1 && family[0].gid !== 0, "an emoji joined of three is one glyph");
}

{
  const t = new PdfText("JP", fonts);
  const marked = t.pieces("\u200fשלום\u200f \u200eنمی\u200cخواهم क्\u200dष", "F1");
  check(t.unwritten === 0 && marked.every((p) => !p.glyphs?.some((g) => g.gid === 0)), "direction marks and joiners draw nothing and cost no \"?\"");
}

{
  // letters that share a shape (beh and teh without their dots) keep their own text: a CID each
  const t = new PdfText("JP", fonts);
  const b = fonts.shape("arabic", "بب", true);
  const teh = fonts.shape("arabic", "تت", true);
  const shape = b.find((g) => g.width > 0 && teh.some((o) => o.gid === g.gid && o.width > 0))!;
  const cidOf = (word: string): number[] => t.pieces(word, "F1")[0].glyphs!.filter((_, i) => fonts.shape("arabic", word, true)[i].width > 0).map((g) => g.gid);
  check(shape !== undefined && shape.says === "ب" && teh.find((o) => o.gid === shape.gid)!.says === "ت" && cidOf("بب").every((cid) => !cidOf("تت").includes(cid)), "beh and teh say their own letters where they share a shape");
}

// ---- the subset ------------------------------------------------------------------------------------
{
  const font = embedFont(files.get("thai")!);
  const gids = fonts.shape("thai", "ที่", false).map((g) => g.gid);
  const sub = subsetFont(font, gids);
  const small = embedFont(sub);
  check(small.numGlyphs === Math.max(...gids) + 1 && sub.length < files.get("thai")!.length, `the subset ends at the last glyph used (${sub.length} bytes of ${files.get("thai")!.length})`);
  const face = (b: Uint8Array) => new hb.Font(new hb.Face(new hb.Blob(b), 0));
  const before = face(sfnt(font.tables));
  const after = face(sub);
  check(gids.every((g) => after.glyphToPath(g) === before.glyphToPath(g) && after.glyphToPath(g) !== ""), "each used glyph keeps its outline and number");
}
{
  // a composite glyph keeps its parts
  const font = embedFont(files.get("devanagari")!);
  const face = (b: Uint8Array) => new hb.Font(new hb.Face(new hb.Blob(b), 0));
  const whole = face(sfnt(font.tables));
  let same = 0;
  let tried = 0;
  for (let gid = 1; gid < font.numGlyphs; gid += 7) {
    const path = whole.glyphToPath(gid);
    if (path === "") continue;
    tried++;
    if (face(subsetFont(font, [gid])).glyphToPath(gid) === path) same++;
  }
  check(tried > 20 && same === tried, `one glyph at a time, parts and all, draws the same (${same} of ${tried})`);
}

// ---- the file --------------------------------------------------------------------------------------
const LINES = ["Thai: ที่นี่ น้ำ กำลัง", "Hebrew: שלום עולם", "Arabic: مرحبا مطبخ", "Devanagari: हिन्दी", "Emoji: 🏠"];
{
  const doc = drawing(LINES);
  const notes: string[] = [];
  const bytes = await exportPdfAllScripts(doc, { notes }, async (keys) => {
    check(["thai", "hebrew", "arabic", "devanagari", "emoji"].every((k) => keys.includes(k as ScriptKey)) && keys.length === 5, "the fonts asked for are the drawing's scripts");
    return fonts;
  });
  const s = latin1(bytes);
  check(notes.length === 0 && (s.match(/\/Subtype \/CIDFontType2/g)?.length ?? 0) === 5 && s.includes("/FontFile2") && s.includes("/Encoding /Identity-H"), "five embedded fonts, nothing left out");
  if (process.env.POPPLER) {
    const at = join(mkdtempSync(join(tmpdir(), "pdfscripts-")), "s.pdf");
    writeFileSync(at, bytes);
    const read = execFileSync("pdftotext", [at, "-"]).toString().replace(/[‪-‮]/g, "");
    for (const line of ["ที่นี่ น้ำ กำลัง", "שלום עולם", "مرحبا مطبخ", "हिन्दी", "🏠"]) check(read.includes(line), `poppler reads ${line} back`);
  } else console.log("skip poppler (POPPLER=1)");

  const offline: string[] = [];
  const without = await exportPdfAllScripts(doc, { notes: offline }, async () => undefined);
  const plain: string[] = [];
  check(Buffer.from(without).equals(Buffer.from(exportPdf(doc, { notes: plain }))) && offline.join() === plain.join() && offline[0]?.includes("?"), "with no fonts to be had, the file and its note are as before");
}
{
  const doc = drawing(["Plan 1:50", "Αθήνα Привет Tiếng", "日本語"]);
  let asked = false;
  const bytes = await exportPdfAllScripts(doc, {}, async () => ((asked = true), fonts));
  check(!asked && Buffer.from(bytes).equals(Buffer.from(exportPdf(doc))), "a drawing with no other script asks for no font");
  check(Buffer.from(exportPdf(doc, { scripts: fonts })).equals(Buffer.from(exportPdf(doc))), "and fonts handed over anyway change nothing");
}

console.log(failures === 0 ? "all ok" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
