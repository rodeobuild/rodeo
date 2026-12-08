// Checks how the IFC export reads Vectorworks' own IFC identity records (NNA_TIfc<Class>, field IFC_UUID),
// as Vectorworks writes them beside a plug-in object of a given IFC class. Run from web/:
//   npx tsx src/export/ifcVwRecords.check.ts
// A rectangle with such a record is written as the class the record names (here IfcFurnishingElement),
// its GlobalId is the one Vectorworks derives from IFC_UUID, and the record itself is not written as a
// property set. A rectangle without one is not a product of that class.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { Mesh3D, VwxDocument } from "@rodeo.build/vwx/types";
import { exportIfc, ifcGuid } from "@rodeo.build/ifc/write";
import { validationResult } from "./ifcValidate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const UUID = "3f2a9c1e-7b4d-4e6a-8c25-1d9f0b7e6a42";
const s = openVwx(blankDrawing("mm"), "ifc-vw-records.vwx");
const ground = s.doc.layers()[0].id;
const [cabinet, plain] = s.addObjects(ground, [
  { kind: "rect", x0: 0, y0: 0, x1: 900, y1: 600 },
  { kind: "rect", x0: 2000, y0: 0, x1: 2900, y1: 600 },
]);
const format = s.createRecordFormat("NNA_TIfcFurnishingElement", [
  { name: "IFC_UUID", kind: "text", value: "" },
  { name: "instanceID", kind: "text", value: "" },
]);
s.attachRecords([{ id: cabinet, format, fields: { IFC_UUID: UUID, instanceID: "1" } }]);

// each object has a 3D box (the writer writes a product only where it has geometry), supplied as the 3D view gives it
const box = (x0: number, y0: number, x1: number, y1: number): Float32Array => {
  const c = (i: number, j: number, k: number) => [i ? x1 : x0, j ? y1 : y0, k ? 900 : 0];
  const quads: [number, number, number][][] = [
    [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]], [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]], [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]],
  ];
  const out: number[] = [];
  for (const [a, b, d, e] of quads) for (const t of [[a, b, d], [a, d, e]]) for (const p of t) out.push(...c(...p));
  return Float32Array.from(out);
};
const meshes: Mesh3D[] = [cabinet, plain].map((id, i) => ({
  objectId: id,
  layerId: ground,
  classIndex: 0,
  triangles: box(i * 2000, 0, i * 2000 + 900, 600),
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

const text = exportIfc(doc, new Set([ground]), "ifc-vw-records.ifc");
const validated = validationResult(text, "ifc-vw-records.ifc");
if (validated) check(validated.ok, validated.what);

const guid = ifcGuid(UUID);
check(text.includes(`IFCFURNISHINGELEMENT('${guid}'`), "the record's object is written as IfcFurnishingElement with the GlobalId from IFC_UUID");
check(!text.includes("NNA_TIfc"), "the identity record is not written as a property set or anywhere else");
const furnishing = text.split("\n").filter((l) => /IFCFURNISHINGELEMENT\(/.test(l)).length;
check(furnishing === 1, `one IfcFurnishingElement (${furnishing}): the plain rectangle is not one`);
check(!text.includes(`IFCFURNISHINGELEMENT('${ifcGuid(cabinet)}'`), "the record's object does not keep the random GlobalId of its id");

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
