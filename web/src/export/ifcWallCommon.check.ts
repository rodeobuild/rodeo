// Checks that the Pset_WallCommon values of an imported wall (its property set, kept on the object's records by the
// import) are written back in Pset_WallCommon in every IFC version: LoadBearing, IsExternal, FireRating and Reference,
// with the values as the file gave them, and nothing for a value the file didn't give. Run from web/:
//   npx tsx src/export/ifcWallCommon.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { Mesh3D, VwxDocument } from "@rodeo.build/vwx/types";
import { exportIfc, ifcGuid } from "@rodeo.build/ifc/write";
import { propertyRecords } from "../app/buildingWrite.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A 3 m × 0.3 m × 2 m box at x0, as the 3D view gives it (triangles of six faces). */
function box(x0: number): Float32Array {
  const x1 = x0 + 3000;
  const c = (i: number, j: number, k: number): number[] => [i ? x1 : x0, j ? 300 : 0, k ? 2000 : 0];
  const quads: [number, number, number][][] = [
    [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]], [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]], [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]],
  ];
  const out: number[] = [];
  for (const [a, b, d, e] of quads) for (const t of [[a, b, d], [a, d, e]]) for (const p of t) out.push(...c(...p));
  return Float32Array.from(out);
}

const WALLS: { name: string; set: Record<string, boolean | string> }[] = [
  { name: "LoadBearing true", set: { IsExternal: true, LoadBearing: true, FireRating: "2HR" } },
  { name: "LoadBearing false", set: { IsExternal: false, LoadBearing: false } },
  { name: "LoadBearing true, a second wall", set: { IsExternal: true, LoadBearing: true, FireRating: "60 min" } },
  { name: "no FireRating", set: { IsExternal: false, LoadBearing: true } },
];

const s = openVwx(blankDrawing("mm"), "ifc-wall-common.vwx");
const ground = s.doc.layers()[0].id;
const ids = s.addObjects(ground, WALLS.map((_, i) => ({ kind: "rect" as const, x0: i * 4000, y0: 0, x1: i * 4000 + 3000, y1: 300 })));
const IFC_FIELDS = ["GlobalId", "Class", "Name", "Description", "ObjectType", "PredefinedType", "Tag", "LongName", "InteriorOrExteriorSpace", "ElevationWithFlooring", "ShapeType"];
const guids = WALLS.map((_, i) => ifcGuid(`0c1a7e3b-4d2f-4a8e-8b61-${String(i).padStart(12, "0")}`));
const ifcFormat = s.createRecordFormat("IFC", IFC_FIELDS.map((name) => ({ name, kind: "text" as const, value: "" })));
s.attachRecords(ids.map((id, i) => ({ id, format: ifcFormat, fields: { GlobalId: guids[i], Class: "IfcWall", Name: `Wall ${i + 1}`, Description: "", ObjectType: "", PredefinedType: "", Tag: "" } })));
ids.forEach((id, i) => s.setObjectName(id, `Wall ${i + 1}`));
// the import's own records: propertyRecords makes one record format per property set and carries each set on its mesh
const records = propertyRecords(s, WALLS.map((w) => ({ "Pset_WallCommon": Object.entries(w.set).map(([name, value]) => ({ name, kind: typeof value === "boolean" ? "boolean" : "text", value: value as never })) })), false);
ids.forEach((id, i) => records.carry(id, { Pset_WallCommon: Object.entries(WALLS[i].set).map(([name, value]) => ({ name, kind: typeof value === "boolean" ? "boolean" : "text", value: value as never })) } as never));
records.attach();

const meshes: Mesh3D[] = ids.map((id, i) => ({
  objectId: id,
  layerId: ground,
  classIndex: 0,
  triangles: box(i * 4000),
  edges: new Float32Array(0),
  color: "#8a6a4a",
  opacity: 1,
  texture: -1,
}));
const doc = new Proxy(s.doc, {
  get(target, key) {
    if (key === "model3d") return () => [...meshes, ...target.model3d()];
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

for (const version of ["4", "4x3", "2x3"] as const) {
  const text = exportIfc(doc, new Set([ground]), `ifc-wall-common-${version}.ifc`, undefined, version);
  const lines = text.split("\n");
  WALLS.forEach((w, i) => {
    const element = lines.find((l) => l.includes(`'${guids[i]}'`) && /^#\d+=IFC[A-Z0-9]+\('/.test(l));
    const id = element ? /^#(\d+)=/.exec(element)![1] : "";
    // the property set that element's IfcRelDefinesByProperties names
    const rel = lines.find((l) => /IFCRELDEFINESBYPROPERTIES/.test(l) && new RegExp(`\\(#${id}\\),#\\d+\\);$`).test(l));
    const setId = rel ? /,#(\d+)\);$/.exec(rel)![1] : "";
    const setLine = lines.find((l) => l.startsWith(`#${setId}=IFCPROPERTYSET(`)) ?? "";
    check(/'Pset_WallCommon'/.test(setLine), `IFC ${version}: ${w.name}: the wall's Pset_WallCommon is written`);
    for (const [name, value] of Object.entries(w.set)) {
      const token = typeof value === "boolean" ? `IFCBOOLEAN(.${value ? "T" : "F"}.)` : `IFCLABEL('${value}')`;
      const want = name === "FireRating" ? `IFCLABEL('${value}')` : token;
      // the set's values are the references in its last parenthesis; one of them is this property's value
      const members = [...setLine.matchAll(/#\d+/g)].map((m) => m[0]);
      const inSet = members.some((ref) => lines.some((l) => l.startsWith(`${ref}=IFCPROPERTYSINGLEVALUE('${name}',$,${want},$)`)));
      check(inSet, `IFC ${version}: ${w.name}: ${name} is ${want} in Pset_WallCommon`);
    }
    // a value the file didn't give is left out, not written empty: a text (FireRating, shared by the set's other walls)
    if (!("FireRating" in w.set)) {
      const members = [...setLine.matchAll(/#\d+/g)].map((m) => m[0]);
      check(!members.some((ref) => lines.some((l) => l.startsWith(`${ref}=IFCPROPERTYSINGLEVALUE('FireRating'`))), `IFC ${version}: ${w.name}: no FireRating is written for a wall that has none`);
    }
  });
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
