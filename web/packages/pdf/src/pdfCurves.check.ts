// Checks that a polyline's bends are written as curves, and that the edges it hides are not stroked (an imported hatch's
// strokes are one polyline with the joins between them hidden), by the module and by the TypeScript. Run from web/:
//   npx tsx packages/pdf/src/pdfCurves.check.ts </dev/null

import { readFileSync } from "node:fs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { NewShape } from "@rodeo.build/vwx/types";
import { wasm } from "@rodeo.build/vwx/wasm";
import { drawPdf, exportPdf, exportPdfHeld, writePdfTs } from "./write.ts";

await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The operators of a drawing of one shape: its path's, as letters in order (its colours, widths and state left out). */
function pathOf(shape: NewShape, attrs: Record<string, number>): { ops: string; lines: string[] } {
  const s = openVwx(blankDrawing("mm"), "curves.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!;
  const id = s.addObject(layer.id, shape);
  s.setAttributes([id], attrs);
  const held = exportPdfHeld(s.doc, {});
  const ts = writePdfTs(...drawPdf(s.doc, {}));
  check(held !== null && Buffer.compare(held, ts) === 0, "  the module and the TypeScript write the same file");
  check(Buffer.compare(exportPdf(s.doc, {}), ts) === 0, "  and so does Export PDF");
  const lines = drawPdf(s.doc, {})[0][0].content.split("\n");
  return { ops: lines.map((l) => /(?:^| )(m|l|c|h|S|f|f\*|B)$/.exec(l)?.[1] ?? "").join(" ").replace(/ +/g, " ").trim(), lines };
}
const pen = { fillPattern: 0 };
const filled = { fillPattern: 1 };
const xy = (...v: number[]) => Array.from({ length: v.length / 2 }, (_, i) => ({ x: v[2 * i], y: v[2 * i + 1] }));
const poly = (points: { x: number; y: number }[], more: object): NewShape => ({ kind: "polyline", points, closed: false, ...more }) as NewShape;

console.log("a rounded corner");
let got = pathOf(poly(xy(0, 0, 1000, 0, 1000, 800), { vertices: ["corner", "arc", "corner"], radii: [0, 200, 0] }), pen);
check(got.ops === "m l c l S", `one curve between two lines (${got.ops})`);

console.log("a smooth curve, closed and filled");
got = pathOf(poly(xy(0, 0, 1000, 0, 1000, 800, 0, 800), { vertices: ["bezier", "bezier", "bezier", "bezier"], closed: true }), filled);
check(got.ops === "m c c c c h B", `four curves, filled and stroked (${got.ops})`);

console.log("three strokes with their joins hidden");
const strokes = poly(xy(0, 0, 1000, 0, 0, 500, 1000, 500, 0, 1000, 1000, 1000), { hidden: [1, 3] });
got = pathOf(strokes, pen);
check(got.ops === "m l m l m l S", `three separate lines (${got.ops})`);

console.log("a filled outline with one edge hidden");
got = pathOf(poly(xy(0, 0, 1000, 0, 1000, 800, 0, 800), { closed: true, hidden: [2] }), filled);
check(got.ops === "m l l l h f m l l l S", `filled whole, stroked without that edge (${got.ops})`);

console.log("a square with a square hole cut in it (Clip Surface: one outline, joined by an edge there and back)");
const ring = xy(0, 0, 1000, 0, 1000, 1000, 0, 1000, 0, 0, 300, 300, 300, 700, 700, 700, 700, 300, 300, 300);
got = pathOf({ kind: "polygon", points: ring, closed: true } as NewShape, filled);
const strokedPart = got.ops.slice(got.ops.indexOf("f") + 2);
check(strokedPart === "m l l l h m l l l h S", `two outlines, and no line between them (${got.ops})`);

console.log("every edge hidden");
got = pathOf(poly(xy(0, 0, 1000, 0, 1000, 800), { closed: true, hidden: [0, 1, 2] }), filled);
check(got.ops === "m l l h f S", `filled, nothing stroked (${got.ops})`);

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
