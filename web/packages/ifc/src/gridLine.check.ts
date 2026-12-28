// Checks that a grid drawn with the editor's Grid Line tool, and one brought in from an IFC, is written as an IfcGrid
// (write.ts gridLinesOf and linesGrid), the same from the TypeScript and from ifc.wasm, and reads back. Run from web/:
//   npx tsx --expose-gc packages/ifc/src/gridLine.check.ts

import { readFileSync } from "node:fs";
import type { IfcAPI } from "web-ifc";
import { openVwx, type EditSession, type Pt } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { GRID_LINE_LABEL, GRID_LINE_RECORD } from "./gridLine.ts";
import { parseIfc, type IfcReader } from "./read.ts";
import { wasm } from "./wasm.ts";
import { gatherIfc, gatherIfcSlim, writeGathered, writeIfc, type IfcVersion } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const lib = await import("web-ifc");
const api: IfcAPI = new lib.IfcAPI();
await api.Init();
const reader: IfcReader = { lib, api };
await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));

/** A grid line as the tool draws one (references.ts): its path, a shoulder, a bubble and the label in it, grouped, with the record. */
function gridLine(s: EditSession, layer: string, path: Pt[], label: string, bubble = true): string {
  const end = path[path.length - 1];
  const kids = [s.addObject(layer, { kind: "polyline", points: path, closed: false })];
  kids.push(s.addObject(layer, { kind: "polyline", points: [end, { x: end.x + 500, y: end.y }], closed: false }));
  if (bubble) {
    kids.push(s.addObject(layer, { kind: "arc", center: { x: end.x + 1000, y: end.y }, radius: 500, startAngle: 0, sweepAngle: 360 }));
    kids.push(s.addObject(layer, { kind: "text", at: { x: end.x + 1000, y: end.y }, text: label, height: 600 }));
  }
  const group = s.groupObjects(kids);
  const format = s.doc.recordFormats().find((f) => f.name === GRID_LINE_RECORD)?.format ?? s.createRecordFormat(GRID_LINE_RECORD, [{ name: GRID_LINE_LABEL, kind: "text", value: "" }]);
  s.attachRecords([{ id: group, format, fields: { [GRID_LINE_LABEL]: label } }]);
  return group;
}

const NOW = new Date(1700000000000);
/** The file with each GlobalId masked (they are drawn at random where an object has none). */
const masked = (text: string): string => text.replace(/'[0-3][0-9A-Za-z_$]{21}'/g, "'*'");
function write(s: EditSession, layers: string[], version: IfcVersion): string {
  const ids = new Set(layers);
  const text = writeIfc(gatherIfc(s.doc, ids, "grid.vwx", NOW, version, null)).join("");
  const slim = gatherIfcSlim(s.doc, ids, "grid.vwx", NOW, version);
  check(masked(writeIfc(slim).join("")) === masked(text), `IFC ${version}: the same text from what the module is sent`);
  slim.guidPool = new Uint8Array(16 * 400);
  check(masked((writeGathered(slim) ?? []).join("")) === masked(text), `IFC ${version}: the same text from ifc.wasm`);
  return text;
}
const count = (text: string, what: string): number => text.split(what).length - 1;
/** The axes a file reads back as: each line's ends, rounded, with the label at its first. */
function axes(text: string): string[] {
  const shapes = parseIfc(new TextEncoder().encode(text), reader).shapes ?? [];
  const labels = new Map(shapes.flatMap(({ shape: k }) => (k.kind === "text" ? [[`${k.at.x},${k.at.y}`, k.text] as const] : [])));
  return shapes
    .flatMap(({ shape: k }) => (k.kind === "polyline" ? [`${labels.get(`${k.points[0].x},${k.points[0].y}`) ?? "-"} ${k.points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(" ")}`] : []))
    .sort();
}

const s = openVwx(blankDrawing("mm"));
const layer = s.createLayer("Ground", "design", 50);
const one = gridLine(s, layer, [{ x: 0, y: 0 }, { x: 20000, y: 0 }], "1");
gridLine(s, layer, [{ x: 0, y: 6000 }, { x: 20000, y: 6000 }], "2");
check(count(write(s, [layer], "4"), "=IFCGRID(") === 0, "lines all one way make no grid");
gridLine(s, layer, [{ x: 3000, y: -2000 }, { x: 3000, y: 9000 }], "A");
gridLine(s, layer, [{ x: 9000, y: -2000 }, { x: 9000, y: 4000 }, { x: 11000, y: 9000 }], "B's", false);
// what isn't a grid line stays out: a loose line, and a group without the record
s.addObject(layer, { kind: "line", a: { x: 0, y: 500 }, b: { x: 700, y: 500 } });
s.groupObjects([s.addObject(layer, { kind: "line", a: { x: 0, y: 700 }, b: { x: 700, y: 700 } }), s.addObject(layer, { kind: "text", at: { x: 0, y: 700 }, text: "note", height: 100 })]);
const WANT = ["1 0,0 20000,0", "2 0,6000 20000,6000", "A 3000,-2000 3000,9000", "B's 9000,-2000 9000,4000 11000,9000"];
for (const version of ["2x3", "4", "4x3"] as const) {
  const text = write(s, [layer], version);
  check(count(text, "=IFCGRID(") === 1 && count(text, "=IFCGRIDAXIS(") === 4, `IFC ${version}: one grid of four axes`);
  const got = axes(text);
  check(got.join("|") === WANT.join("|"), `IFC ${version}: the lines and their labels read back (${got.join(" | ")})`);
}

// a label changed in the drawing is the one written
const label = s.doc.objects(layer).find((o) => o.parentId === one && o.shape?.kind === "text")!;
s.setText(label.id, "10");
check(axes(write(s, [layer], "4"))[0].startsWith("10 0,0"), "a label edited in its bubble is written");

// the lines of a grid brought in from an IFC (loose lines and labels on the class IfcGrid) go back out
const t = openVwx(blankDrawing("mm"));
const plan = t.createLayer("Ground", "design", 50);
const cls = t.createClass("IfcGrid");
for (const { shape } of parseIfc(new TextEncoder().encode(write(s, [layer], "4")), reader).shapes ?? []) t.addObject(plan, shape, cls);
const again = axes(write(t, [plan], "4"));
check(again.join("|") === ["10 0,0 20000,0", ...WANT.slice(1)].join("|"), `an imported grid is written again (${again.join(" | ")})`);

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
