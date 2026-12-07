// Checks how the IFC export writes the plug-in objects Vectorworks' identity records name as an IfcSpace or an IfcGrid
// (NNA_TIfcSpace, NNA_TIfcGrid), as Vectorworks' own IFC writes them (2026-12-07). Neither has a 3D mesh in the drawing:
// a space is written with no body, as an IfcSpace aggregated under its storey, and a grid as an IfcGrid contained in its
// storey, whose axes are its straight plan lines on its spacing (the four lines of its bounding box are left out). A grid
// with a curved line (a polar grid's circles) is not written. Run from web/:
//   npx tsx src/export/ifcPluginSpaces.check.ts
// With ROSETTA_DIR set to the vwx-rosetta folder, it also writes plugin.combined.13 as IFC2X3 and compares its grid's axis
// counts with Vectorworks' own IFC of that drawing (2879 across and 2015 vertical axes), and its space with the one space
// of the Parking Spaces object (Vectorworks writes six, one per bay: Rodeo has no bay geometry). With IFC_PYTHON set, the
// validator reads every file the checks write.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "../core/blank.ts";
import { openVwx } from "../core/index.ts";
import type { ObjectInfo, ObjectRecord, Pt, VwxDocument } from "../core/types.ts";
import { exportIfc, ifcGuid } from "./ifc.ts";
import { validationResult } from "./ifcValidate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const SPACE_UUID = "5a1c3e7f-2b9d-4c60-8e14-7f3a9b2d1c05";
const GRID_UUID = "9e4b2d61-0c7a-4f3e-b5d8-2a6c1f9e4b77";
const POLAR_UUID = "1f7d5a3c-8e2b-4b9a-a6c4-0d3e5f7b9a21";
const when = new Date(Date.UTC(2026, 11, 7, 9, 0, 0));

const s = openVwx(blankDrawing("mm"), "ifc-plugin-spaces.vwx");
const ground = s.doc.layers()[0].id;

// Fabricated objects as the drawing lists them: the grid and its lines (its children), the polar grid with an arc, and the
// space; none has a mesh. Their records are what the plug-ins keep.
const obj = (id: string, extra: Partial<ObjectInfo>): ObjectInfo =>
  ({ id, type: 86, typeName: "plug-in-object", kind: "other", layerId: ground, parentId: null, classIndex: 0, className: "", shape: null, attrs: null, ...extra }) as unknown as ObjectInfo;
const line = (id: string, parent: string, p: Pt, q: Pt): ObjectInfo =>
  obj(id, {
    type: 2,
    typeName: "line",
    kind: "line",
    parentId: parent,
    shape: { kind: "line", points: [p, q], closed: false, bbox: { x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) } } as unknown as ObjectInfo["shape"],
  });
const GRID = "grid-rect";
const SPACE = "parking";
const POLAR = "grid-polar";
// the rectangular grid: a 2 m pitch of 4 across lines and 3 vertical ones, on the pitch from the origin, and its bounding box
// (x = -3000 and 3000, y = -1500 and 1500, off the pitch by half a unit) as four lines of the grid
const across = [-2000, 0, 2000, 4000].map((y, i) => line(`g-across-${i}`, GRID, { x: -4000, y }, { x: 4000, y }));
const vertical = [-2000, 0, 2000].map((x, i) => line(`g-vertical-${i}`, GRID, { x, y: -6000 }, { x, y: 6000 }));
const box = [
  line("g-box-1", GRID, { x: -3000.5, y: -6000 }, { x: -3000.5, y: 6000 }),
  line("g-box-2", GRID, { x: 3000.5, y: -6000 }, { x: 3000.5, y: 6000 }),
  line("g-box-3", GRID, { x: -4000, y: -6000.5 }, { x: 4000, y: -6000.5 }),
  line("g-box-4", GRID, { x: -4000, y: 6000.5 }, { x: 4000, y: 6000.5 }),
];
const polarLine = line("p-radial", POLAR, { x: 0, y: 0 }, { x: 5000, y: 0 });
const polarArc = obj("p-arc", { type: 6, typeName: "arc", kind: "arc", parentId: POLAR, shape: null });
const grid = obj(GRID, { name: "obj-rect", insertion: { x: 0, y: 0 } });
const polar = obj(POLAR, { name: "obj-polar" });
const space = obj(SPACE, { name: "obj-parking", insertion: { x: 12000, y: 0 }, turned: 90 });
const listed = [grid, ...across, ...vertical, ...box, space, polar, polarLine, polarArc];

const records = new Map<string, ObjectRecord[]>([
  [GRID, [
    { format: 2, name: "NNA_TIfcGrid", parametric: false, fields: [{ name: "IFC_UUID", kind: "text", value: `{${GRID_UUID.toUpperCase()}}` }, { name: "instanceID", kind: "text", value: "1" }] },
    { format: 1, name: "Grid - Rectangular", parametric: true, fields: [{ name: "xSpace", kind: "number", value: 2000 }, { name: "ySpace", kind: "number", value: 2000 }, { name: "showBBox", kind: "boolean", value: true }] },
  ]],
  [SPACE, [
    { format: 2, name: "NNA_TIfcSpace", parametric: false, fields: [{ name: "IFC_UUID", kind: "text", value: `{${SPACE_UUID.toUpperCase()}}` }, { name: "instanceID", kind: "text", value: "2" }] },
    { format: 1, name: "Parking Spaces", parametric: true, fields: [{ name: "No of Spaces", kind: "number", value: 6 }, { name: "Space Width", kind: "number", value: 2743.2 }] },
  ]],
  [POLAR, [
    { format: 2, name: "NNA_TIfcGrid", parametric: false, fields: [{ name: "IFC_UUID", kind: "text", value: `{${POLAR_UUID.toUpperCase()}}` }, { name: "instanceID", kind: "text", value: "3" }] },
    { format: 1, name: "Grid - Polar", parametric: true, fields: [{ name: "deltaR", kind: "number", value: 5 }] },
  ]],
]);

const doc = new Proxy(s.doc, {
  get(target, key) {
    if (key === "objects") return (layerId: string) => (layerId === ground ? [...listed, ...target.objects(layerId)] : target.objects(layerId));
    if (key === "records") return (id: string) => records.get(id) ?? target.records(id);
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

/** The IFC entity lines of one class, as text (one line each; Vectorworks' files write `#n= IFCGRID(`, with a space). */
function linesOf(text: string, entity: string): string[] {
  const at = new RegExp(`=\\s*${entity}\\(`);
  return text.split("\n").filter((l) => at.test(l));
}
/** The axes a grid lists: its UAxes and VAxes as counts (the 7th and 8th attributes of IFCGRID). */
function axisCounts(gridLine: string): { u: number; v: number } {
  const lists = [...gridLine.matchAll(/\(((?:#\d+,?)+)\)/g)].map((m) => m[1].split(",").length);
  return { u: lists[0] ?? 0, v: lists[1] ?? 0 };
}

async function main(): Promise<void> {
  const lib = await import("web-ifc");
  const api = new lib.IfcAPI();
  await api.Init();
  const layers = new Set([ground]);

  for (const version of ["2x3", "4", "4x3"] as const) {
    const text = exportIfc(doc, layers, "ifc-plugin-spaces.vwx", when, version);
    const validated = validationResult(text, `ifc-plugin-spaces-${version}.ifc`);
    if (validated) check(validated.ok, `${version}: ${validated.what}`);

    // read back: web-ifc opens it, and the space and grid are the classes the records name
    const model = api.OpenModel(new TextEncoder().encode(text), { COORDINATE_TO_ORIGIN: false });
    const counts = (type: number): number => api.GetLineIDsWithType(model, type).size();
    check(counts(lib.IFCSPACE) === 1 && counts(lib.IFCGRID) === 1, `${version}: web-ifc reads one IfcSpace and one IfcGrid (${counts(lib.IFCSPACE)}, ${counts(lib.IFCGRID)}); the polar grid is not written`);
    api.CloseModel(model);

    const spaceLine = linesOf(text, "IFCSPACE")[0] ?? "";
    check(spaceLine.includes(`'${ifcGuid(SPACE_UUID)}'`) && spaceLine.includes("'obj-parking'") && spaceLine.includes("'Parking Spaces'"), `${version}: the space keeps its record's GlobalId, its name and its plug-in as its type`);
    check(/,\$,\$,\.ELEMENT\.,(\$|\.NOTDEFINED\.),\$\);$/.test(spaceLine),`${version}: the space has no body (its representation is $)`);
    const gridLine = linesOf(text, "IFCGRID")[0] ?? "";
    check(gridLine.includes(`'${ifcGuid(GRID_UUID)}'`) && gridLine.includes("'obj-rect'"), `${version}: the grid keeps its record's GlobalId and its name`);
    const { u, v } = axisCounts(gridLine);
    check(u === across.length && v === vertical.length, `${version}: the grid's axes are its pitch lines (${u} across, ${v} vertical; the box's four lines are not axes)`);
    check(!text.includes(`'${ifcGuid(POLAR_UUID)}'`), `${version}: a grid with a curved line is not written (the polar grid)`);

    // the space is aggregated under its storey, the grid contained in it
    const spaceId = spaceIdOf(text);
    const gridId = gridIdOf(text);
    const listsId = (entity: string, id: string | null) => id !== null && linesOf(text, entity).some((l) => new RegExp(`[(,]${id}[,)]`).test(l));
    check(listsId("IFCRELAGGREGATES", spaceId), `${version}: the space is aggregated under its storey`);
    check(listsId("IFCRELCONTAINEDINSPATIALSTRUCTURE", gridId), `${version}: the grid is contained in its storey`);
  }

  // the same grid moved to (10 m, 5 m) and turned 30°, with a label's text among its parts: its spacing runs from its own
  // insertion point along its own turn, so the same lines are its axes, and the text is not one
  const turn = (30 * Math.PI) / 180;
  const place = (pt: Pt): Pt => ({ x: 10000 + pt.x * Math.cos(turn) - pt.y * Math.sin(turn), y: 5000 + pt.x * Math.sin(turn) + pt.y * Math.cos(turn) });
  const moved = [...across, ...vertical, ...box].map((l) => {
    const sh = l.shape as unknown as { points: Pt[] };
    return line(`m-${l.id}`, GRID, place(sh.points[0]), place(sh.points[1]));
  });
  const label = obj("m-label", { type: 10, typeName: "text", kind: "text", parentId: GRID, shape: { kind: "text" } as unknown as ObjectInfo["shape"] });
  const movedGrid = obj(GRID, { name: "obj-rect", insertion: { x: 10000, y: 5000 }, turned: 30 });
  const movedDoc = new Proxy(s.doc, {
    get(target, key) {
      if (key === "objects") return (layerId: string) => (layerId === ground ? [movedGrid, ...moved, label, ...target.objects(layerId)] : target.objects(layerId));
      if (key === "records") return (id: string) => records.get(id) ?? target.records(id);
      const v = Reflect.get(target, key, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as VwxDocument;
  for (const version of ["2x3", "4"] as const) {
    const text = exportIfc(movedDoc, layers, "ifc-plugin-spaces-moved.vwx", when, version);
    const validated = validationResult(text, `ifc-plugin-spaces-moved-${version}.ifc`);
    if (validated) check(validated.ok, `${version} (moved, turned grid): ${validated.what}`);
    const { u, v } = axisCounts(linesOf(text, "IFCGRID")[0] ?? "");
    check(u === across.length && v === vertical.length, `${version}: a grid moved to (10 m, 5 m) and turned 30°, with a label, has the same axes (${u} across, ${v} vertical)`);
  }

  // Vectorworks' own IFC of plugin.combined.13, against Rodeo's: the rectangular grid's axes and the parking space
  const rosetta = process.env.ROSETTA_DIR;
  if (!rosetta) {
    console.log("ROSETTA_DIR not set: Vectorworks' own IFC not compared");
  } else {
    const name = "plugin.combined.13";
    const src = openVwx(new Uint8Array(readFileSync(join(rosetta, "sources", `${name}.vwx`))), `${name}.vwx`);
    const ids = new Set(src.doc.layers().map((l) => l.id));
    const rodeo = exportIfc(src.doc, ids, `${name}.ifc`, when, "2x3");
    const vw = readFileSync(join(rosetta, "files", name, `${name}.ifc`), "utf8");
    const rodeoGrid = linesOf(rodeo, "IFCGRID").find((l) => l.includes("'obj-18'")) ?? "";
    const vwGrid = linesOf(vw, "IFCGRID").find((l) => l.includes("'obj-18'")) ?? "";
    const r = axisCounts(rodeoGrid);
    const w = axisCounts(vwGrid);
    check(r.u === w.u && r.v === w.v, `plugin.combined.13's rectangular grid: ${r.u} across and ${r.v} vertical axes, as Vectorworks' ${w.u} and ${w.v}`);
    const rodeoSpace = linesOf(rodeo, "IFCSPACE").length;
    const vwSpaces = linesOf(vw, "IFCSPACE").length;
    check(rodeoSpace === 1 && vwSpaces === 6, `the Parking Spaces object: one IfcSpace here (Rodeo has no bay geometry), Vectorworks writes ${vwSpaces}`);
  }

  console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

/** The id of the IfcSpace line in the text (its #number), or null. */
function spaceIdOf(text: string): string | null {
  return linesOf(text, "IFCSPACE")[0]?.match(/^(#\d+)=/)?.[1] ?? null;
}
/** The id of the IfcGrid line in the text (its #number), or null. */
function gridIdOf(text: string): string | null {
  return linesOf(text, "IFCGRID")[0]?.match(/^(#\d+)=/)?.[1] ?? null;
}

void main();
