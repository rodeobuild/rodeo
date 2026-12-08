// Checks how the IFC export writes the plug-in objects Vectorworks' identity records name as an IfcSpace or an IfcGrid
// (NNA_TIfcSpace, NNA_TIfcGrid), as Vectorworks' own IFC writes them (2026-12-07). Neither has a 3D mesh in the drawing:
// a space is written with no body, as an IfcSpace aggregated under its storey, and a grid as an IfcGrid contained in its
// storey, whose axes are its straight plan lines on its spacing (the four lines of its bounding box are left out), or, for
// a polar grid, its rays and its rings on its steps (its bounding ring left out). A grid with a part of a circle is not
// written. Run from web/:
//   npx tsx src/export/ifcPluginSpaces.check.ts
// With ROSETTA_DIR set to the vwx-rosetta folder, it also writes plugin.combined.13 as IFC2X3 and compares its grid's axis
// counts with Vectorworks' own IFC of that drawing (2879 across and 2015 vertical axes), and its space with the one space
// of the Parking Spaces object (Vectorworks writes six, one per bay: Rodeo has no bay geometry). With IFC_PYTHON set, the
// validator reads every file the checks write.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { ObjectInfo, ObjectRecord, Pt, VwxDocument } from "@rodeo.build/vwx/types";
import { exportIfc, ifcGuid } from "@rodeo.build/ifc/write";
import { validationResult } from "./ifcValidate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const SPACE_UUID = "5a1c3e7f-2b9d-4c60-8e14-7f3a9b2d1c05";
const GRID_UUID = "9e4b2d61-0c7a-4f3e-b5d8-2a6c1f9e4b77";
const POLAR_UUID = "1f7d5a3c-8e2b-4b9a-a6c4-0d3e5f7b9a21";
const BROKEN_UUID = "6b2e8c4a-1d3f-4a5b-9c7e-2f8a0b4d6e13";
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
// the polar grid: four rays every 30° from its centre (5 m long), and rings every 1 m to 5 m, with a bounding ring at
// 5.5 m off the ring step; plus a second polar grid with a part of a circle, which the writer can't give axes
const POLAR_CENTRE = { x: 20000, y: 0 };
const ring = (id: string, parent: string, r: number, sweep = -360): ObjectInfo =>
  obj(id, {
    type: 6,
    typeName: "arc",
    kind: "arc",
    parentId: parent,
    shape: { kind: "arc", points: [], closed: false, center: POLAR_CENTRE, rx: r, ry: r, startAngle: 0, sweepAngle: sweep, bbox: { x0: POLAR_CENTRE.x - r, y0: -r, x1: POLAR_CENTRE.x + r, y1: r } } as unknown as ObjectInfo["shape"],
  });
const rays = [0, 30, 60, 90].map((deg, i) => line(`p-ray-${i}`, POLAR, POLAR_CENTRE, { x: POLAR_CENTRE.x + 5000 * Math.cos((deg * Math.PI) / 180), y: 5000 * Math.sin((deg * Math.PI) / 180) }));
const rings = [1000, 2000, 3000, 4000, 5000].map((r, i) => ring(`p-ring-${i}`, POLAR, r));
const polarParts = [...rays, ...rings, ring("p-bbox", POLAR, 5500)];
const BROKEN = "grid-polar-broken";
const brokenParts = [line("b-ray", BROKEN, POLAR_CENTRE, { x: POLAR_CENTRE.x + 5000, y: 0 }), ring("b-ring", BROKEN, 1000, -90)];
const grid = obj(GRID, { name: "obj-rect", insertion: { x: 0, y: 0 } });
const polar = obj(POLAR, { name: "obj-polar", insertion: POLAR_CENTRE });
const broken = obj(BROKEN, { name: "obj-polar-broken", insertion: POLAR_CENTRE });
const space = obj(SPACE, { name: "obj-parking", insertion: { x: 12000, y: 0 }, turned: 90 });
const listed = [grid, ...across, ...vertical, ...box, space, polar, ...polarParts, broken, ...brokenParts];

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
    { format: 1, name: "Grid - Polar", parametric: true, fields: [{ name: "deltaR", kind: "number", value: 1000 }, { name: "dTheta", kind: "number", value: 30 }] },
  ]],
  [BROKEN, [
    { format: 2, name: "NNA_TIfcGrid", parametric: false, fields: [{ name: "IFC_UUID", kind: "text", value: `{${BROKEN_UUID.toUpperCase()}}` }, { name: "instanceID", kind: "text", value: "4" }] },
    { format: 1, name: "Grid - Polar", parametric: true, fields: [{ name: "deltaR", kind: "number", value: 1000 }, { name: "dTheta", kind: "number", value: 30 }] },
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
    check(counts(lib.IFCSPACE) === 1 && counts(lib.IFCGRID) === 2, `${version}: web-ifc reads one IfcSpace and two IfcGrids, the rectangular and the polar one (${counts(lib.IFCSPACE)}, ${counts(lib.IFCGRID)}); the grid with a part of a circle is not written`);
    api.CloseModel(model);

    const spaceLine = linesOf(text, "IFCSPACE")[0] ?? "";
    check(spaceLine.includes(`'${ifcGuid(SPACE_UUID)}'`) && spaceLine.includes("'obj-parking'") && spaceLine.includes("'Parking Spaces'"), `${version}: the space keeps its record's GlobalId, its name and its plug-in as its type`);
    check(/,\$,\$,\.ELEMENT\.,(\$|\.NOTDEFINED\.),\$\);$/.test(spaceLine),`${version}: the space has no body (its representation is $)`);
    const gridLine = linesOf(text, "IFCGRID")[0] ?? "";
    check(gridLine.includes(`'${ifcGuid(GRID_UUID)}'`) && gridLine.includes("'obj-rect'"), `${version}: the grid keeps its record's GlobalId and its name`);
    const { u, v } = axisCounts(gridLine);
    check(u === across.length && v === vertical.length, `${version}: the grid's axes are its pitch lines (${u} across, ${v} vertical; the box's four lines are not axes)`);
    const polarLine = linesOf(text, "IFCGRID").find((l) => l.includes(`'${ifcGuid(POLAR_UUID)}'`)) ?? "";
    const polarAxes = axisCounts(polarLine);
    check(polarAxes.u === rays.length && polarAxes.v === rings.length, `${version}: the polar grid's axes are its ${rays.length} rays and its ${rings.length} rings on the ring step (${polarAxes.u}, ${polarAxes.v}; the bounding ring is not an axis)`);
    check(linesOf(text, "IFCCIRCLE").length === rings.length && linesOf(text, "IFCCIRCLE").every((l) => /IFCCIRCLE\(#\d+,[0-9.]+\)/.test(l)), `${version}: each ring is an IfcCircle round the grid's centre`);
    check(!text.includes(`'${ifcGuid(BROKEN_UUID)}'`), `${version}: a polar grid with a part of a circle is not written`);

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
    const rodeoPolar = axisCounts(linesOf(rodeo, "IFCGRID").find((l) => l.includes("'obj-13'")) ?? "");
    const vwPolar = axisCounts(linesOf(vw, "IFCGRID").find((l) => l.includes("'obj-13'")) ?? "");
    check(rodeoPolar.u === vwPolar.u && rodeoPolar.v === vwPolar.v, `plugin.combined.13's polar grid: ${rodeoPolar.u} rays and ${rodeoPolar.v} rings, as Vectorworks' ${vwPolar.u} and ${vwPolar.v}`);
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
