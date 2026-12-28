// Checks how the DXF writer stores text past 7-bit ASCII in an R12 (AC1009) file. R12 readers show raw UTF-8 bytes as
// mojibake, so R12 writes each such character as \U+XXXX, as AutoCAD 2000 does (dxfModern.ts's escapesText). A text
// "CAÑERÍA é" written as R12 must be ASCII only and hold CA\U+00D1ER\U+00CDA \U+00E9; the same text written as AutoCAD
// 2000 is the control. An escape is four digits and what follows it is text, both written and read, so a character above
// FFFF is two. Run from web/:
//   npx tsx packages/dxf/src/dxfR12Text.check.ts
// Checks the TypeScript writer (write.ts, dxfModern.ts). The module's side is dxfWriteWasm.check.ts.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { textCodes } from "./read.ts";
import { exportDxf, exportDxfPartsTs, type DxfVersion } from "./write.ts";
import { encodeChar, encodedPrefixTs, escapesText, fitText } from "./dxfModern.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const TEXT = "CAÑERÍA é";
const WANT = "CA\\U+00D1ER\\U+00CDA \\U+00E9";

/** The DXF text of a drawing with one TEXT entity, as the given version writes it. */
function written(version: DxfVersion): string {
  const s = openVwx(blankDrawing("mm"), "r12text.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  s.addObject(layer, { kind: "text", at: { x: 0, y: 0 }, text: TEXT, height: 5, hAlign: 1, angle: 0 });
  return exportDxf(s.doc, { version });
}

const r12 = written("r12");
const r2000 = written("2000");

// the TypeScript writer alone (the module's copy is what exportDxf takes when it is loaded)
{
  const s = openVwx(blankDrawing("mm"), "r12text.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  s.addObject(layer, { kind: "text", at: { x: 0, y: 0 }, text: TEXT, height: 5, hAlign: 1, angle: 0 });
  const ts = exportDxfPartsTs(s.doc, { version: "r12" }).join("");
  check(ts === r12, "the TypeScript writer and the module write the same R12 file");
  check(ts.includes(WANT) && !/[^\x00-\x7f]/.test(ts), "the TypeScript R12 file is escaped and ASCII only");
}

// the characters past 7-bit ASCII are in none of the R12 file
check(!/[^\x00-\x7f]/.test(r12), "an R12 file is ASCII only");
check(r12.includes(WANT), "R12 writes the text as CA\\U+00D1ER\\U+00CDA \\U+00E9");
check(r2000.includes(WANT), "the AutoCAD 2000 control writes the same escapes");

// the escape is the same character in both versions, and the TypeScript and the module agree on the R12 form
check(escapesText("r12"), "escapesText is true for R12");
check(encodeChar("Ñ", "r12") === "\\U+00D1", "encodeChar: Ñ is \\U+00D1 in R12");
check(encodeChar("\\", "r12") === "\\U+005C", "encodeChar: a backslash is \\U+005C in R12");
check(fitText(TEXT, "r12") === WANT, "fitText writes the R12 form");
check(encodedPrefixTs("Ñ", "r12", 7) === "\\U+00D1", "encodedPrefixTs keeps a whole escape");
check(encodedPrefixTs("Ñ", "r12", 5) === "", "encodedPrefixTs does not cut inside an escape");
check(encodedPrefixTs("aÑ", "2018", 9) === "aÑ", "from 2018 text stays as it is");

// what follows an escape is text, though it could be more hex digits
const READ: readonly [string, string][] = [
  ["Fa\\U+00E7ade", "Façade"],
  ["\\U+220545,6", "∅45,6"],
  ["\\U+23008", "⌀8"],
  ["\\U+22645 mm", "≤5 mm"],
  ["\\U+D83D\\U+DE00", "😀"],
  ["\\U+0001F600", "😀"], // ezdxf's form
  ["\\U+1F600", "😀"], // Rodeo's own until 2026-12-28
];
for (const [raw, want] of READ) check(textCodes(raw) === want, `${raw} reads as ${want} (${textCodes(raw)})`);
check(encodeChar("😀", "2000") === "\\U+D83D\\U+DE00", "a character above FFFF is written as its two halves");
for (const text of ["Façade", "⌀8", "柱1", "😀a"]) check(textCodes(fitText(text, "2000")) === text, `${text} comes back as it was written`);

console.log(failures ? `${failures} failure(s)` : "all R12 text checks pass");
process.exit(failures ? 1 : 0);
