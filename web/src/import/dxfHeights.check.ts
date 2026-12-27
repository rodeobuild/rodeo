// Checks that a survey's heights live through a DXF: points and 3D polylines that stand off the ground come in as 3D loci
// and 3D polygons at their heights, one at height 0 stays the 2D object it was, and all of them go out again at the same
// heights, from the TypeScript writer, vwx.wasm's and dxf.wasm's alike, and through a DWG. Run from web/:
//   npx tsx src/import/dxfHeights.check.ts

import { readFileSync } from "node:fs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { wasm as vwxWasm } from "@rodeo.build/vwx/wasm";
import { wasm as dxfWasm } from "@rodeo.build/dxf/wasm";
import { flatDxfGather } from "@rodeo.build/dxf/dxfGatherFlat";
import { gatherDxf } from "@rodeo.build/dxf/dxfGather";
import { parseDwg } from "@rodeo.build/dwg/read";
import { exportDwg } from "@rodeo.build/dwg/write";
import { parseDxf } from "@rodeo.build/dxf/read";
import { exportDxfHeld, exportDxfPartsTs } from "@rodeo.build/dxf/write";
import { placeDxf } from "../convert/place.ts";

await vwxWasm.use(readFileSync(new URL("../../packages/vwx/vwx.wasm", import.meta.url)));
await dxfWasm.use(readFileSync(new URL("../../packages/dxf/dxf.wasm", import.meta.url)));

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number | undefined, b: number): boolean => a !== undefined && Math.abs(a - b) < 1e-6;

const point = (x: number, y: number, z: number, layer = "SURVEY"): (string | number)[] => [0, "POINT", 8, layer, 62, 1, 10, x, 20, y, 30, z];
const poly3 = (points: number[][], flags: number): (string | number)[] => [
  0, "POLYLINE", 8, "CONTOUR", 66, 1, 10, 0, 20, 0, 30, 0, 70, flags,
  ...points.flatMap(([x, y, z]) => [0, "VERTEX", 8, "CONTOUR", 10, x, 20, y, 30, z, 70, 32]),
  0, "SEQEND", 8, "CONTOUR",
];
// metres: the heights of four points, one point on the ground, an open breakline, a closed contour and a flat 3D polyline
const HEIGHTS = [0.5, 12.25, -3.125, 104.0625];
const file = [
  0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 6, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES",
  ...HEIGHTS.flatMap((z, i) => point(10 * i, 5, z)),
  ...point(3, 3, 0),
  ...poly3([[0, 0, 1], [10, 0, 2.5], [20, 5, 0]], 8),
  ...poly3([[0, 0, 7], [10, 0, 7], [10, 10, 7]], 9),
  ...poly3([[0, 0, 0], [30, 0, 0]], 8),
  0, "LINE", 8, "0", 10, 0, 20, -5, 11, 40, 21, -5,
  0, "ENDSEC", 0, "EOF",
].join("\n");

const s = openVwx(blankDrawing("mm"), "heights.vwx");
const layer = s.doc.layers()[0]!.id;
s.setLayerElevation?.(layer, 0);
const placed = placeDxf(s, layer, parseDxf(file));
check(placed.count === 9 && Object.keys(placed.skipped).length === 0, `nine objects placed, none left out (${placed.count}, ${JSON.stringify(placed.skipped)})`);

const objects = s.doc.objects(layer);
const className = (i: number): string => s.doc.classes().find((c) => c.index === i)?.name ?? "";
const loci3 = objects.filter((o) => o.type === 9);
const lines3 = objects.filter((o) => o.type === 25);
check(loci3.length === 4 && loci3.every((o, i) => near(s.curvePoints(o.id)?.points[0]?.[2], HEIGHTS[i]! * 1000) && near(o.shape?.points[0]?.x, 10_000 * i)), "the four points are 3D loci at their heights, in millimetres, in the file's order");
check(loci3.every((o) => className(o.classIndex) === "SURVEY"), "in their layer's class");
check(new Set(loci3.map((o) => o.attrs?.penFore)).size === 1 && loci3[0]?.attrs?.penFore === objects.find((o) => o.type === 17)?.attrs?.penFore, "in the colour a flat point of the layer has");
check(objects.filter((o) => o.type === 17).length === 1, "the point at height 0 is a 2D locus");
check(lines3.length === 2 && JSON.stringify(lines3.map((o) => s.curvePoints(o.id)!.points.map((p) => p[2]))) === "[[1000,2500,0],[7000,7000,7000]]" && s.curvePoints(lines3[1]!.id)!.closed && !s.curvePoints(lines3[0]!.id)!.closed, "the two 3D polylines are 3D polygons at their heights, one a closed path");
check(s.doc.model3d().every((o) => o.triangles.length === 0), "neither has a face in 3D, as in the file");

const heightsIn = (text: string): string => {
  const d = parseDxf(text);
  return JSON.stringify(d.entities.flatMap((e) => ((e.shape.kind === "point" || e.shape.kind === "polyline") && e.shape.z !== undefined ? [e.shape.z] : [])));
};
const want = JSON.stringify([...HEIGHTS.map((z) => z * 1000), [1000, 2500, 0], [7000, 7000, 7000]]);
for (const version of ["r12", "2000", "2007", "2018"] as const) {
  const ts = exportDxfPartsTs(s.doc, { version }).join("");
  const sorted = (t: string): string => JSON.stringify((JSON.parse(t) as (number | number[])[]).map((z) => JSON.stringify(z)).sort());
  check(sorted(heightsIn(ts)) === sorted(want), `DXF ${version}: every height is written, and read back the same`);
  const lines = parseDxf(ts).entities.flatMap((e) => (e.shape.kind === "polyline" && e.shape.z ? [e.shape.closed] : []));
  check(JSON.stringify(lines.sort()) === "[false,true]" && !ts.includes("AcDbPolyFaceMesh") && !/\nMESH\r?\n/.test(ts), `DXF ${version}: the contour is closed again, with no face`);
  const held = exportDxfHeld(s.doc, { version }, true);
  check(held !== null && held.parts.join("") === ts, `DXF ${version}: vwx.wasm writes the same file`);
  const flat = dxfWasm.call(151, [flatDxfGather(gatherDxf(s.doc, { version }))]) as [string[], unknown];
  check(Array.isArray(flat) && flat[0].join("") === ts, `DXF ${version}: dxf.wasm writes the same file`);
}

{
  // the DWG is made from the DXF, and comes back at the same heights through the DWG reader and the same placing
  const dwg = exportDwg(s.doc);
  const back = openVwx(blankDrawing("mm"), "back.vwx");
  const on = back.doc.layers()[0]!.id;
  placeDxf(back, on, parseDwg(dwg.bytes));
  const z = (o: typeof s, id: string): string => JSON.stringify(o.doc.objects(id).filter((x) => x.type === 9 || x.type === 25).map((x) => o.curvePoints(x.id)!).map((c) => [c.points, c.closed]).map((c) => JSON.stringify(c)).sort());
  check(z(back, on) === z(s, layer) && JSON.parse(z(back, on)).length === 6, "out as DWG and in again: the same six at the same heights");
}

// grouped points keep their heights; one made part of a symbol is in the symbol's own frame, so it is written flat
const grouped = s.doc.objects(layer).filter((o) => o.type === 9).map((o) => o.id);
s.groupObjects(grouped.slice(0, 2));
s.createSymbol(grouped.slice(2), "Marker", { x: 0, y: 0 });
{
  const ts = exportDxfPartsTs(s.doc, { version: "2018" }).join("");
  const z = (JSON.parse(heightsIn(ts)) as (number | number[])[]).filter((v) => typeof v === "number");
  check(JSON.stringify(z) === JSON.stringify([500, 12250]), `the grouped ones are written at their heights (${JSON.stringify(z)})`);
  check(exportDxfHeld(s.doc, { version: "2018" }, true)?.parts.join("") === ts, "and vwx.wasm writes the same file");
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
