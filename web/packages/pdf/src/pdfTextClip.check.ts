// Checks that a word a viewport's clip cuts is in the PDF's text only where the picture shows it: the characters the clip
// leaves out are not written (a copied or searched text would otherwise carry words past the viewport's edge). Run from web/:
//   npx tsx packages/pdf/src/pdfTextClip.check.ts
// Made-up drawing: a plan layer with words, and a sheet with one plan viewport that cuts some of them. The TypeScript
// writer (drawPdf and writePdfTs) makes the file; Rodeo's own reader gives back the sheet page's text. The module's writer
// (vwx's write_draw.rs) is held to the same bytes by pdfDrawWriteWasm.check.ts.

import { readFileSync } from "node:fs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { drawPagesInput, drawPagesOutput, drawPdf, gatherDrawing, writePdfTs } from "./write.ts";
import { openPdf } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "clip.vwx");
const plan = s.doc.layers()[0].id;
s.renameLayer(plan, "Plan");
// at scale 1 the model's origin is the viewport box's centre and 1 mm is 1 mm: the box runs from -95 to 95 across. The first
// word sits inside it, the second starts inside and is cut by its right edge (its first letters show), the third lies outside
s.addObject(plan, { kind: "text", at: { x: 0, y: 0 }, text: "KEEP", height: 20 });
s.addObject(plan, { kind: "text", at: { x: 60, y: 0 }, text: "WORDCUT", height: 20 });
s.addObject(plan, { kind: "text", at: { x: 400, y: 0 }, text: "AWAYAWAY", height: 20 });
const sheet = s.createLayer("Sheet", "sheet");
s.createViewport(sheet, { scale: 1, box: { x0: 10, y0: 10, x1: 200, y1: 150 }, at: { x: 0, y: 0 }, layers: [{ id: plan, visibility: "visible" }], classes: [] });

const [pages, images, title, version, fonts, groups] = drawPdf(s.doc, { version: "1.7", title: "clip" } as never);
const bytes = writePdfTs(pages, images, title, version, fonts, groups);
const file = await openPdf(bytes);
const sheetPage = await file.page(1);
const read = sheetPage.texts.map((t) => t.text).join("");

check(read.includes("KEEP"), `a word inside the viewport is written whole (${JSON.stringify(read)})`);
check(!read.includes("AWAYAWAY"), "a word wholly outside the viewport is not written");
check(!read.includes("WORDCUT"), "a word cut by the viewport's edge is not written whole");
check(read.includes("WOR") && !read.includes("WORD"), "the part of a cut word the viewport shows is written, the rest is not");
check(!read.includes("CUT"), "the characters past the edge are left out of the text");

// the module's drawing step (vwx's write_draw.rs, operation 210) gives the same page content
const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);
const d = gatherDrawing(s.doc, { version: "1.7", title: "clip" });
const mine = drawPagesOutput(d.data, d.specs, undefined, d.options, "JP") as { pages: { content: string }[] };
const theirs = wasm.strict(210, drawPagesInput(d.data, d.specs, undefined, d.options, "JP")) as { pages: { content: string }[] };
check(mine.pages.length === 2 && theirs.pages.length === 2, "the module draws the same two pages");
check(mine.pages[1].content === theirs.pages[1].content, "the module's sheet page is the TypeScript's, byte for byte");
check(!theirs.pages[1].content.includes("(WORDCUT)"), "the module leaves the cut word out of the sheet's text too");

console.log(failures === 0 ? "all ok" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
