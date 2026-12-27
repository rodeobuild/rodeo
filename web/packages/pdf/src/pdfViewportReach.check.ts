// Checks that an object just outside a viewport's box still shows on the sheet when its pen reaches inside it: a thick line
// 1 mm past the box's edge, with a pen 2.54 mm wide (half of it reaches in), is drawn, and one 4.5 mm past is not. The sheet
// page is the TypeScript's (drawPdf) and the module's (vwx's write_draw.rs through operation 210) byte for byte. Run from web/:
//   npx tsx packages/pdf/src/pdfViewportReach.check.ts
// Before the change the thick line was dropped: the box was tested without its pen.

import { readFileSync } from "node:fs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { drawPagesInput, drawPagesOutput, gatherDrawing } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "reach.vwx");
const plan = s.doc.layers()[0].id;
s.renameLayer(plan, "Plan");
// a word inside the box makes the sheet page; the box runs from -95 to 95 across at scale 1
s.addObject(plan, { kind: "text", at: { x: 0, y: 0 }, text: "KEEP", height: 20 });
const line = (x: number) => ({ kind: "line", a: { x, y: -20 }, b: { x, y: 20 } }) as never;
s.addObject(plan, line(96), undefined, { lineWeight: 100 } as never);   // 1 mm outside, its pen reaches in
s.addObject(plan, line(99.5), undefined, { lineWeight: 100 } as never); // 4.5 mm outside, nothing shows
const sheet = s.createLayer("Sheet", "sheet");
s.createViewport(sheet, { scale: 1, box: { x0: 10, y0: 10, x1: 200, y1: 150 }, at: { x: 0, y: 0 }, layers: [{ id: plan, visibility: "visible" }], classes: [] });

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);
const d = gatherDrawing(s.doc, { version: "1.7", title: "reach" });
const mine = drawPagesOutput(d.data, d.specs, undefined, d.options, "JP") as { pages: { content: string }[] };
const theirs = wasm.strict(210, drawPagesInput(d.data, d.specs, undefined, d.options, "JP")) as { pages: { content: string }[] };
const strokes = (c: string) => c.split("\n").filter((l) => l.endsWith(" m")).length;

check(mine.pages.length === 2, "the drawing makes a model page and a sheet page");
const sheetPage = mine.pages[1]!.content;
check(strokes(sheetPage) === 1, `the sheet shows the one thick line whose pen reaches in (${strokes(sheetPage)} strokes)`);
check(theirs.pages[1]!.content === sheetPage, "the module's sheet page is the TypeScript's, byte for byte");

console.log(failures === 0 ? "all ok" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
