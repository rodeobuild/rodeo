// Checks which IFC class the export writes for an object that came in from an IFC file, by the class its "IFC"
// record keeps (meshImport.ts writes that record on an imported part). Run from web/:
//   npx tsx src/export/ifcKeptClasses.check.ts
//   IFC_PYTHON=/path/to/python npx tsx src/export/ifcKeptClasses.check.ts   (also runs ifcopenshell's validator)
// The writer keeps the classes listed in KEPT_ONLY (IfcMember, IfcPlate, IfcCovering, IfcFurnishingElement,
// IfcDistributionFlowElement, IfcFlowTerminal, IfcRamp, IfcFooting, ...), and the classes in CLASSES. Any other kept
// class is written as an IfcBuildingElementProxy, so an imported IfcFurniture or IfcFlowSegment comes back as a proxy.
// Each case below is a rectangle box with one "IFC" record whose Class is the kept class; the check reads the
// IFC lines back and counts what each one became.

import { blankDrawing } from "../core/blank.ts";
import { openVwx } from "../core/index.ts";
import type { Mesh3D, VwxDocument } from "../core/types.ts";
import { exportIfc, ifcGuid } from "./ifc.ts";
import { validationResult } from "./ifcValidate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The kept class and the entity the writer should give it: a proxy for every class the writer doesn't keep. */
const CASES: { kept: string; entity: string }[] = [
  { kept: "IfcFurnishingElement", entity: "IFCFURNISHINGELEMENT" },
  { kept: "IfcFurniture", entity: "IFCBUILDINGELEMENTPROXY" },
  { kept: "IfcMember", entity: "IFCMEMBER" },
  { kept: "IfcPlate", entity: "IFCPLATE" },
  { kept: "IfcCovering", entity: "IFCCOVERING" },
  { kept: "IfcFlowTerminal", entity: "IFCFLOWTERMINAL" },
  { kept: "IfcFlowSegment", entity: "IFCBUILDINGELEMENTPROXY" },
  { kept: "IfcPipeSegment", entity: "IFCBUILDINGELEMENTPROXY" },
  { kept: "IfcDuctSegment", entity: "IFCBUILDINGELEMENTPROXY" },
  { kept: "IfcPump", entity: "IFCBUILDINGELEMENTPROXY" },
  { kept: "IfcAirTerminal", entity: "IFCBUILDINGELEMENTPROXY" },
  { kept: "IfcWall", entity: "IFCWALL" },
];

const s = openVwx(blankDrawing("mm"), "ifc-kept-classes.vwx");
const ground = s.doc.layers()[0].id;
const ids = s.addObjects(ground, CASES.map((_, i) => ({ kind: "rect" as const, x0: i * 2000, y0: 0, x1: i * 2000 + 900, y1: 600 })));
const format = s.createRecordFormat("IFC", [
  { name: "GlobalId", kind: "text", value: "" },
  { name: "Class", kind: "text", value: "" },
]);
const guids = CASES.map((_, i) => ifcGuid(`0c1a7e3b-4d2f-4a8e-9b61-${String(i).padStart(12, "0")}`));
s.attachRecords(ids.map((id, i) => ({ id, format, fields: { GlobalId: guids[i], Class: CASES[i].kept } })));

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
const meshes: Mesh3D[] = ids.map((id, i) => ({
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

const text = exportIfc(doc, new Set([ground]), "ifc-kept-classes.ifc");
const validated = validationResult(text, "ifc-kept-classes.ifc");
if (validated) check(validated.ok, validated.what);

// the entity each case's GlobalId is written on (a product line carries its GlobalId first)
const lines = text.split("\n");
CASES.forEach((c, i) => {
  const line = lines.find((l) => l.includes(`'${guids[i]}'`) && /^#\d+=IFC[A-Z0-9]+\('/.test(l));
  const entity = line ? /=(IFC[A-Z0-9]+)\(/.exec(line)?.[1] : undefined;
  check(entity === c.entity, `an imported ${c.kept} is written as ${c.entity} (${entity ?? "no product line"})`);
});
check(!text.includes("IFCFURNITURE("), "no IfcFurniture is written, from any kept class");
check(!text.includes("IFCFLOWSEGMENT(") && !text.includes("IFCPIPESEGMENT("), "no IfcFlowSegment or IfcPipeSegment is written");

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
