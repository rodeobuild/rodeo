// Checks that the PDF import reads Hebrew and Arabic in reading order: a drawing's own PDF export comes back
// as the words written (the export draws a right-to-left line in visual order), a span's /ActualText is the text it says,
// and a Latin line reads as it did. Run from web/:
//   npx tsx packages/pdf/src/pdfRtlOrder.check.ts
// Before the change the export came back reversed (the line as drawn, left to right).

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as hb from "harfbuzzjs";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openPdf } from "./read.ts";
import { type HarfBuzz, ScriptFonts } from "./pdfScripts.ts";
import { exportPdfAllScripts } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const require = createRequire(import.meta.url);
const file = (pkg: string, name: string): Uint8Array => readFileSync(require.resolve(`@fontsource/${pkg}/files/${name}-400-normal.woff`));
const fonts = new ScriptFonts(hb as unknown as HarfBuzz, new Map([
  ["hebrew", file("noto-sans-hebrew", "noto-sans-hebrew-hebrew")],
  ["arabic", file("noto-sans-arabic", "noto-sans-arabic-arabic")],
]));

/** The text of each line a drawing with these lines exports to, as the PDF import reads it back (a page's texts, in order). */
async function roundTrip(lines: readonly string[]): Promise<string[]> {
  const s = openVwx(blankDrawing("mm"), "rtl.vwx");
  lines.forEach((text, i) => s.addObject(s.doc.layers()[0].id, { kind: "text", at: { x: 0, y: -600 * i }, text, height: 250 }));
  const bytes = await exportPdfAllScripts(s.doc, {}, async () => fonts);
  const page = await (await openPdf(bytes)).page(0);
  return page.texts.map((t) => t.text);
}

// ---- a drawing's own export, read back -------------------------------------------------------------
{
  const got = await roundTrip(["שלום עולם", "مرحبا بك", "Hello world"]);
  check(got.includes("שלום עולם"), `Hebrew comes back in reading order (${JSON.stringify(got)})`);
  check(got.includes("مرحبا بك"), "Arabic comes back in reading order");
  check(got.includes("Hello world"), "a Latin line comes back as it was written");
}

// ---- /ActualText, in a stream of its own ---------------------------------------------------------
{
  // the span says "של" (ש and ל); its glyphs are drawn as "abc", which is no reading of it
  const ascii = "/Span << /ActualText <FEFF05E905DC> >> BDC\nBT /F1 20 Tf 10 10 Td (abc) Tj ET\nEMC\nBT /F1 20 Tf 10 50 Td (Hi) Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${ascii.length} >>\nstream\n${ascii}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const pdf = `%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF`;
  const texts = (await (await openPdf(new TextEncoder().encode(pdf))).page(0)).texts.map((t) => t.text);
  check(texts.includes("של") && !texts.some((t) => t.includes("abc")), `a span's /ActualText is its text (${JSON.stringify(texts)})`);
  check(texts.includes("Hi"), "text outside the span reads as before");
}

console.log(failures === 0 ? "all ok" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
