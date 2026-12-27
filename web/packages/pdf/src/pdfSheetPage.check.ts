// Checks that a sheet on its own page (Page Setup) writes only what its page shows: 2,000 lines and a word far off the paper
// are left out of the page's content, one line on the paper is kept, and the module's page (vwx's write_draw.rs through
// operation 210) is the TypeScript's byte for byte. Run from web/:
//   npx tsx packages/pdf/src/pdfSheetPage.check.ts
// Before the change the far objects were in the content stream, where a viewer clips them but the file carries them.

import { readFileSync } from "node:fs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { drawPagesInput, drawPagesOutput, drawPdf, gatherDrawing } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "sheetpage.vwx");
const sheet = s.createLayer("Sheet", "sheet");
s.setSheetPage(sheet, { width: 420, height: 297 } as never);
s.addObject(sheet, { kind: "line", a: { x: 0, y: 0 }, b: { x: 100, y: 100 } } as never);
for (let i = 0; i < 2000; i++) s.addObject(sheet, { kind: "line", a: { x: 90000 + i, y: 90000 }, b: { x: 90100 + i, y: 90100 } } as never);
s.addObject(sheet, { kind: "text", at: { x: 80000, y: 0 }, text: "FARAWAY", height: 20 } as never);

s.addObject(sheet, { kind: "text", at: { x: 215, y: 0 }, text: "EDGE", height: 20 } as never);
const strokes = (c: string) => c.split("\n").filter((l) => l.endsWith(" m")).length;
const [pages] = drawPdf(s.doc, { version: "1.7", title: "sheet" } as never);
check(pages.length === 1, "the sheet makes one page");
check(strokes(pages[0]!.content) === 1, `only the line on the paper is written (${strokes(pages[0]!.content)} of 2,001 lines)`);
check(!pages[0]!.content.includes("(FARAWAY)"), "a word far off the paper is not written");
check(pages[0]!.content.includes("(EDGE)"), "a word just past the paper's edge is still written");
// fitted to other paper, the sheet's own page is not what is shown
const [fitted] = drawPdf(s.doc, { version: "1.7", title: "sheet", pageSize: { width: 210, height: 297 } } as never);
check(strokes(fitted[0]!.content) === 2001 && fitted[0]!.content.includes("(FARAWAY)"), `fitted to A4 every object is written (${strokes(fitted[0]!.content)} lines)`);

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);
const d = gatherDrawing(s.doc, { version: "1.7", title: "sheet" });
const mine = drawPagesOutput(d.data, d.specs, undefined, d.options, "JP") as { pages: { content: string }[] };
const theirs = wasm.strict(210, drawPagesInput(d.data, d.specs, undefined, d.options, "JP")) as { pages: { content: string }[] };
check(theirs.pages[0]!.content === mine.pages[0]!.content, "the module's page is the TypeScript's, byte for byte");

console.log(failures === 0 ? "all ok" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
