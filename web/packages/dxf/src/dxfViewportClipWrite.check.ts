// Checks that a sheet viewport cropped to a shape other than its box is written with that shape: a closed LWPOLYLINE on
// the paper, named by the viewport's 340 handle, and 90 with the non-rectangular clip flag (0x10000), after its 331s. The
// file must read back through Rodeo's own DXF reader with the same outline, for a cropped viewport, a turned one that is
// cropped, and a sheet with two viewports of which one is cropped (the other a plain box and gets no clip). The TypeScript
// writer and dxf.wasm's writer must give the same text. Run from web/:
//   npx tsx packages/dxf/src/dxfViewportClipWrite.check.ts </dev/null
// The drawing is made here and written as AutoCAD 2000 (the first version with layouts). A trap or any difference fails.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf, exportDxfPartsTs } from "./write.ts";
import { parseDxf } from "./read.ts";
import { parseDxfWasm } from "./index.ts";
import { NO_WASM } from "@rodeo.build/format";
import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

type P = { x: number; y: number };
const triangle: P[] = [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 100, y: 180 }];

/** The file for a sheet of viewports: each is [box, crop or null, rotation]. */
function written(views: [{ x0: number; y0: number; x1: number; y1: number }, P[] | null, number][]): string {
  const s = openVwx(blankDrawing("mm"), "viewportClip.vwx");
  const design = s.doc.layers().find((l) => l.kind === "design")!.id;
  // a second design layer, hidden in the viewports: it is frozen in them, so the file has 331 groups before 90 and 340
  const hidden = s.createLayer("Hidden", "design");
  s.setLayerVisibility(hidden, "hidden");
  s.addObject(design, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
  const sheet = s.createLayer("Sheet 1", "sheet");
  for (const [box, crop, rotation] of views) {
    const id = s.createViewport(sheet, {
      scale: 50,
      box,
      at: { x: 2000, y: 1500 },
      rotation,
      layers: [{ id: design, visibility: "visible" }, { id: hidden, visibility: "hidden" }],
      classes: [],
    });
    if (crop) s.setViewportCrop(id, crop);
  }
  const text = exportDxf(s.doc, { version: "2000" });
  const ts = exportDxfPartsTs(s.doc, { version: "2000" }).join("");
  check(ts === text, "the TypeScript writer and dxf.wasm's writer give the same 2000 file");
  return text;
}

/** The DXF text's VIEWPORT entries, each as its group pairs in order. */
function viewportBlocks(text: string): string[][] {
  const lines = text.split("\n").map((l) => l.trim());
  const out: string[][] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "VIEWPORT" && lines[i - 1] === "0") {
      const block: string[] = [];
      for (let j = i + 1; j + 1 < lines.length && !(lines[j] === "0"); j += 2) block.push(lines[j], lines[j + 1]);
      out.push(block);
    }
  }
  return out;
}

/** The value of the first group `code` in a block of pairs. */
const val = (block: string[], code: string): string | undefined => {
  for (let i = 0; i < block.length; i += 2) if (block[i] === code) return block[i + 1];
  return undefined;
};

/** The paper polyline with this handle: its vertices and whether it is closed and on the paper. */
function polyline(text: string, handle: string): { pts: P[]; closed: boolean; paper: boolean } | null {
  const lines = text.split("\n").map((l) => l.trim());
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] !== "LWPOLYLINE" || lines[i - 1] !== "0") continue;
    const block: string[] = [];
    for (let j = i + 1; j + 1 < lines.length && lines[j] !== "0"; j += 2) block.push(lines[j], lines[j + 1]);
    if (val(block, "5") !== handle) continue;
    const pts: P[] = [];
    for (let k = 0; k < block.length; k += 2) if (block[k] === "10") pts.push({ x: Number(block[k + 1]), y: Number(block[k + 3]) });
    return { pts, closed: val(block, "70") === "1", paper: val(block, "67") === "1" };
  }
  return null;
}

const sameRing = (got: readonly P[] | undefined, want: readonly P[]): boolean =>
  got !== undefined && got.length === want.length && got.every((p, i) => near(p.x, want[i].x) && near(p.y, want[i].y));

// 1. a cropped viewport, a turned one that is cropped, and a plain box beside them, all on one sheet
const box1 = { x0: 100, y0: 100, x1: 200, y1: 180 };
const box2 = { x0: 0, y0: 0, x1: 60, y1: 40 };
const turnedCrop: P[] = [{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: -60, y: 40 }];
const text = written([[box1, triangle, 0], [box2, turnedCrop, 30], [{ x0: 10, y0: 10, x1: 40, y1: 30 }, null, 0]]);

const blocks = viewportBlocks(text);
// the paper's own viewport (id 1) is one of the VIEWPORT entries, so the sheet's three make four
check(blocks.length === 4, `the paper's viewport and three sheet viewports are written (${blocks.length})`);
// the two cropped viewports name a paper polyline; the plain box names none and has no 90 clip flag
const clipped = blocks.filter((b) => val(b, "340") !== undefined);
check(clipped.length === 2, `two viewports are clipped (${clipped.length})`);
for (const b of clipped) {
  const h = val(b, "340")!;
  const poly = polyline(text, h);
  check(poly !== null && poly.paper && poly.closed, `the clip ${h} is a closed LWPOLYLINE on the paper`);
  check(val(b, "90") === "65536", `the viewport ${h} holds the non-rectangular clip flag in 90`);
  // the 90 and 340 come after the frozen layers (331), as AutoCAD writes them
  const order = b.map((c, i) => (i % 2 === 0 ? c : "")).filter((c) => c);
  check(order.includes("331") && order.lastIndexOf("331") < order.indexOf("90"), "90 and 340 follow the 331s");
}
const polyFor = (b: string[]) => polyline(text, val(b, "340")!);
check(sameRing(polyFor(clipped[0])?.pts, triangle), "the cropped viewport's outline is the triangle on the sheet");
check(sameRing(polyFor(clipped[1])?.pts, turnedCrop), "the turned cropped viewport's outline is its shape on the sheet");

// the file reads back through Rodeo's reader with the same outlines, and the plain box has none
const d = parseDxf(text);
const views = d.layouts?.[0]?.viewports ?? [];
check(views.length === 3, `the reader finds three viewports (${views.length})`);
const withClip = views.filter((v) => v.clip !== undefined);
check(withClip.length === 2, `the reader finds two clipped viewports (${withClip.length})`);
check(withClip.some((v) => sameRing(v.clip, triangle)), "the cropped viewport reads back with its triangle");
check(withClip.some((v) => sameRing(v.clip, turnedCrop)), "the turned cropped viewport reads back with its shape");
check(views.filter((v) => v.clip === undefined).length === 1, "the plain box reads back with no clip");

// through dxf.wasm, the same sheets
const w = parseDxfWasm(text);
if (w === NO_WASM) check(false, "dxf.wasm reads the file");
else check(JSON.stringify(w.layouts) === JSON.stringify(d.layouts), "dxf.wasm reads the same sheets as the TypeScript");

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
