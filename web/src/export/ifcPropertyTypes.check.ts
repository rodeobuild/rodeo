// Checks that a property the import kept as an integer is written as an IfcInteger (and a real as an IfcReal), in every
// IFC version: an imported IFCINTEGER used to come back as IFCREAL, a type its schema doesn't give. Run from web/:
//   npx tsx src/export/ifcPropertyTypes.check.ts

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

/** A 3 m × 0.3 m × 2 m box, as the 3D view gives it. */
function box(): Float32Array {
  const c = (i: number, j: number, k: number): number[] => [i ? 3000 : 0, j ? 300 : 0, k ? 2000 : 0];
  const quads: [number, number, number][][] = [
    [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]], [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]], [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]],
  ];
  const out: number[] = [];
  for (const [a, b, d, e] of quads) for (const t of [[a, b, d], [a, d, e]]) for (const p of t) out.push(...c(...p));
  return Float32Array.from(out);
}

const s = openVwx(blankDrawing("mm"), "ifc-property-types.vwx");
const ground = s.doc.layers()[0].id;
const [id] = s.addObjects(ground, [{ kind: "rect" as const, x0: 0, y0: 0, x1: 3000, y1: 300 }]);
const guid = ifcGuid("0c1a7e3b-4d2f-4a8e-8b61-000000000042");
const ifcFormat = s.createRecordFormat("IFC", ["GlobalId", "Class", "Name"].map((name) => ({ name, kind: "text" as const, value: "" })));
s.attachRecords([{ id, format: ifcFormat, fields: { GlobalId: guid, Class: "IfcWall", Name: "Wall 1" } }]);
s.setObjectName(id, "Wall 1");
const sets = { Pset_Custom: [
  { name: "Count", kind: "integer" as const, value: 3 },
  { name: "Ratio", kind: "number" as const, value: 2.5 },
  { name: "Note", kind: "text" as const, value: "a note" },
] };
const records = propertyRecords(s, [sets], false);
records.carry(id, sets);
records.attach();
const mesh: Mesh3D = { objectId: id, layerId: ground, classIndex: 0, triangles: box(), edges: new Float32Array(0), color: "#8a6a4a", opacity: 1, texture: -1 };
const doc = new Proxy(s.doc, {
  get(target, key) {
    if (key === "model3d") return () => [mesh, ...target.model3d()];
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

for (const version of ["4", "4x3", "2x3"] as const) {
  const text = exportIfc(doc, new Set([ground]), `ifc-property-types-${version}.ifc`, undefined, version);
  check(/IFCPROPERTYSINGLEVALUE\('Count',\$,IFCINTEGER\(3\),\$\)/.test(text), `IFC ${version}: an integer property is written as IFCINTEGER(3)`);
  check(/IFCPROPERTYSINGLEVALUE\('Ratio',\$,IFCREAL\(2\.5\),\$\)/.test(text), `IFC ${version}: a number property is written as IFCREAL(2.5)`);
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
