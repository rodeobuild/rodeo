// Checks the viewports of a DWG's sheets through the TypeScript and dwg.wasm: one cropped to a shape keeps its shape, one
// switched off stays hidden, and a render mode comes across. The drawing is made here, written as Rodeo's AutoCAD 2000 DXF
// (whose second viewport is then marked off and hidden line in the text) and from that as a DWG. Run from web/:
//   npx tsx packages/dwg/src/dwgViewports.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { exportDxf } from "@rodeo.build/dxf/write";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { parseDwgTs, parseDwgWasm } from "./read.ts";
import { wasm } from "./wasm.ts";
import { dwgFromDxf } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const crop = [{ x: -100, y: 0 }, { x: -20, y: 0 }, { x: -100, y: 60 }];
const s = openVwx(blankDrawing("mm"), "viewports.vwx");
const design = s.doc.layers().find((l) => l.kind === "design")!.id;
s.addObject(design, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
const sheet = s.createLayer("Sheet 1", "sheet");
const place = (x: number): string =>
  s.createViewport(sheet, { scale: 50, box: { x0: x, y0: 0, x1: x + 80, y1: 60 }, at: { x: 2000, y: 1500 }, layers: [{ id: design, visibility: "visible" }], classes: [] });
s.setViewportCrop(place(-100), crop);
place(20);
const text = exportDxf(s.doc, { version: "2000" });

/** The same file with the last viewport's status (90) and render mode (281) given, after its last group. */
const marked = (status: number, render: number): string => {
  const lines = text.split("\n");
  let at = lines.length - 1;
  while (at > 0 && !(lines[at] === "VIEWPORT" && lines[at - 1].trim() === "0")) at--;
  do at += 2;
  while (at < lines.length && lines[at - 1].trim() !== "0");
  return [...lines.slice(0, at - 1), "90", String(status), "281", String(render), ...lines.slice(at - 1)].join("\n");
};
const on = dwgFromDxf(marked(32800, 2)).bytes;
const off = dwgFromDxf(marked(32800 | 0x20000, 2)).bytes;

const views = parseDwgTs(on).layouts?.[0]?.viewports ?? [];
check(views.length === 2, `both viewports are on the sheet (${views.length})`);
const outline = views.find((v) => v.clip)?.clip ?? [];
check(
  outline.length >= 3 && crop.every((p) => outline.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.01)),
  `the cropped one keeps its shape (${outline.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")})`,
);
check(views.filter((v) => v.clip).length === 1 && views.every((v) => !v.clipped), "the other keeps its box");
check(views.some((v) => v.style === 2), `the hidden line one says so (${views.map((v) => v.style).join(", ")})`);
const shown = parseDwgTs(off).layouts?.[0]?.viewports ?? [];
check(shown.length === 1 && shown[0].clip !== undefined, `the one switched off isn't on the sheet (${shown.length} left)`);

const typescript = [on, off].map((b) => parseDwgTs(b));
await wasm.use(await WebAssembly.compile(readFileSync(new URL("../dwg.wasm", import.meta.url))));
check(wasm.inUse(), "dwg.wasm starts");
[on, off].forEach((b, k) => check(!differ(parseDwgWasm(b), typescript[k]), `dwg.wasm reads file ${k + 1} the same ${differ(parseDwgWasm(b), typescript[k]) ?? ""}`));
const rewritten = [32800, 32800 | 0x20000].map((status) => parseDwgTs(dwgFromDxf(marked(status, 2)).bytes).layouts); // the files hold their time, so their bytes differ
rewritten.forEach((l, k) => check(!differ(l, typescript[k].layouts), `dwg.wasm writes file ${k + 1}'s sheet the same`));

console.log(failures ? `${failures} failure(s)` : "all DWG viewport checks pass");
process.exit(failures ? 1 : 0);
