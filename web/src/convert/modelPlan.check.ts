// A 3D model that holds a 2D curve keeps its meshes in plan when converted. Run from web/:
//   npx tsx src/convert/modelPlan.check.ts
// A mesh in a group that has a 2D drawing of its own is left to that drawing in Top/Plan (a symbol-like
// group: its plan stands for its 3D). The converter once placed a whole model in one group, so a model with
// one boundary curve or a text among its meshes lost every mesh from its PDF and SVG ("objects missing": a
// 12 KB PDF of a site boundary from 1,800 buildings). placeMesh now leaves the model's top level on the
// layer, as the editor does for a model opened as a drawing of its own. The SVG writer draws a mesh's plan
// lines, which only the PDF writer did.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { openPdf } from "@rodeo.build/pdf/read";
import { exportPdf } from "@rodeo.build/pdf/write";
import { exportSvg } from "@rodeo.build/svg/write";
import { flatFaces } from "@rodeo.build/format";
import { placeMesh } from "./place.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A box of `size` mm with its corner at (x, y), as six faces. */
function box(x: number, y: number, size: number): number[][] {
  const [a, b, c] = [x + size, y + size, size];
  return [
    [x, y, 0, a, y, 0, a, b, 0, x, b, 0],
    [x, y, c, a, y, c, a, b, c, x, b, c],
    [x, y, 0, a, y, 0, a, y, c, x, y, c],
    [a, y, 0, a, b, 0, a, b, c, a, y, c],
    [a, b, 0, x, b, 0, x, b, c, a, b, c],
    [x, b, 0, x, y, 0, x, y, c, x, b, c],
  ];
}

// twelve boxes and, among them, the one curve round them all
const model: MeshFile = {
  parts: Array.from({ length: 12 }, (_, i) => ({ name: `Block ${i + 1}`, ...flatFaces(box((i % 4) * 3000, Math.floor(i / 4) * 3000, 2000)), color: { r: 0.4, g: 0.6, b: 0.5 } })),
  shapes: [{ shape: { kind: "polygon", points: [{ x: -500, y: -500 }, { x: 12000, y: -500 }, { x: 12000, y: 9000 }, { x: -500, y: 9000 }], closed: true }, color: { r: 1, g: 0, b: 0 } }],
  skipped: {},
};

const s = openVwx(blankDrawing("mm"), "model.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design")!;
const placed = placeMesh(s, layer.id, model, { mm: 1, yUp: false }, true);
check(placed.meshes === 12 && placed.flat === 1, `12 meshes and the curve are placed (${placed.meshes}, ${placed.flat})`);

const objects = s.doc.objects(layer.id);
const meshes = objects.filter((o) => o.typeName === "mesh");
check(meshes.length === 12 && meshes.every((o) => o.parentId === null), "the meshes are on the layer, not in a group with the curve");
check(meshes.every((o) => !!o.planLines && o.planLines.length >= 16), "every mesh has its plan lines");

const svg = exportSvg(s.doc, [layer.id]);
const paths = svg.match(/<path [^>]*fill="none"[^>]*>/g) ?? [];
check(paths.length >= 12, `the SVG draws the meshes (${paths.length} unfilled paths)`);
// the first box's corner at (2000, 2000) is on one of them, y turned down as SVG has it
check(/M2000 -2000|L2000 -2000/.test(svg), "at their corners");
check(svg.includes("#ff0000") || /stroke="(red|#f00)"/.test(svg), "and the curve in its own colour");

const pdf = exportPdf(s.doc, { layerIds: [layer.id] });
const bytes = pdf instanceof Uint8Array ? pdf : (pdf as { bytes: Uint8Array }).bytes;
// each box's plan is at least four lines; the curve alone is four
const page = await (await openPdf(bytes)).page(0);
const lines = page.paths.reduce((n, p) => n + p.subpaths.reduce((m, q) => m + q.points.length - 1, 0), 0);
check(lines >= 12 * 3, `the PDF draws the meshes (${lines} lines)`);

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
