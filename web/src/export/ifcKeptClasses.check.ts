// Checks which IFC class the export writes for an object that came in from an IFC file, by the class its "IFC"
// record keeps (meshImport.ts writes that record on an imported part). Run from web/:
//   npx tsx src/export/ifcKeptClasses.check.ts
//   IFC_PYTHON=/path/to/python npx tsx src/export/ifcKeptClasses.check.ts   (also runs ifcopenshell's validator)
// The writer keeps the classes listed in KEPT_ONLY (IfcMember, IfcPlate, IfcCovering, IfcFurniture, IfcFurnishingElement,
// the IFC4 flow classes such as IfcPipeSegment and IfcPump, IfcDistributionFlowElement, IfcFlowTerminal, IfcRamp,
// IfcFooting, ...), and the classes in CLASSES. An IFC4 subclass the IFC2X3 schema lacks is written as the IFC2X3 class
// it falls under (IfcPipeSegment as IFCFLOWSEGMENT, IfcPump as IFCFLOWMOVINGDEVICE). Any other kept class is written
// as an IfcBuildingElementProxy. Each case below is a rectangle box with one "IFC" record whose Class is the kept class;
// the check writes the file in every version (IFC4, IFC4X3, IFC2X3), reads the IFC lines back and counts what each one became.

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

/**
 * The kept class and the entity the writer should give it in IFC4 (and IFC4X3, the same names) and in IFC2X3. A class
 * neither schema keeps (a proxy) is IFCBUILDINGELEMENTPROXY. The IFC2X3 names are from IFC2X3_TC1.exp: IFC2X3 has no
 * IfcFurniture, IfcPipeSegment, IfcPump or IfcAirTerminal, and their supertypes are the classes written.
 */
const CASES: { kept: string; ifc4: string; ifc2x3: string }[] = [
  { kept: "IfcFurnishingElement", ifc4: "IFCFURNISHINGELEMENT", ifc2x3: "IFCFURNISHINGELEMENT" },
  { kept: "IfcFurniture", ifc4: "IFCFURNITURE", ifc2x3: "IFCFURNISHINGELEMENT" },
  { kept: "IfcMember", ifc4: "IFCMEMBER", ifc2x3: "IFCMEMBER" },
  { kept: "IfcPlate", ifc4: "IFCPLATE", ifc2x3: "IFCPLATE" },
  { kept: "IfcCovering", ifc4: "IFCCOVERING", ifc2x3: "IFCCOVERING" },
  { kept: "IfcFlowTerminal", ifc4: "IFCFLOWTERMINAL", ifc2x3: "IFCFLOWTERMINAL" },
  { kept: "IfcFlowSegment", ifc4: "IFCFLOWSEGMENT", ifc2x3: "IFCFLOWSEGMENT" },
  { kept: "IfcPipeSegment", ifc4: "IFCPIPESEGMENT", ifc2x3: "IFCFLOWSEGMENT" },
  { kept: "IfcDuctSegment", ifc4: "IFCDUCTSEGMENT", ifc2x3: "IFCFLOWSEGMENT" },
  { kept: "IfcPipeFitting", ifc4: "IFCPIPEFITTING", ifc2x3: "IFCFLOWFITTING" },
  { kept: "IfcPump", ifc4: "IFCPUMP", ifc2x3: "IFCFLOWMOVINGDEVICE" },
  { kept: "IfcAirTerminal", ifc4: "IFCAIRTERMINAL", ifc2x3: "IFCFLOWTERMINAL" },
  { kept: "IfcSanitaryTerminal", ifc4: "IFCSANITARYTERMINAL", ifc2x3: "IFCFLOWTERMINAL" },
  { kept: "IfcValve", ifc4: "IFCVALVE", ifc2x3: "IFCFLOWCONTROLLER" },
  { kept: "IfcBoiler", ifc4: "IFCBOILER", ifc2x3: "IFCENERGYCONVERSIONDEVICE" },
  { kept: "IfcWall", ifc4: "IFCWALL", ifc2x3: "IFCWALL" },
  { kept: "IfcSomethingUnkept", ifc4: "IFCBUILDINGELEMENTPROXY", ifc2x3: "IFCBUILDINGELEMENTPROXY" },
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

// each version the writer makes: IFC4 (the default), IFC4X3 (the same classes) and IFC2X3, where an IFC4-only class is
// written as the IFC2X3 class it falls under
const VERSIONS: { version: "4" | "4x3" | "2x3"; file: string; expect: (c: (typeof CASES)[number]) => string }[] = [
  { version: "4", file: "ifc-kept-classes-4.ifc", expect: (c) => c.ifc4 },
  { version: "4x3", file: "ifc-kept-classes-4x3.ifc", expect: (c) => c.ifc4 },
  { version: "2x3", file: "ifc-kept-classes-2x3.ifc", expect: (c) => c.ifc2x3 },
];
for (const v of VERSIONS) {
  const text = exportIfc(doc, new Set([ground]), v.file, undefined, v.version);
  const validated = validationResult(text, v.file);
  if (validated) check(validated.ok, `${v.version}: ${validated.what}`);

  // the entity each case's GlobalId is written on (a product line carries its GlobalId first)
  const lines = text.split("\n");
  CASES.forEach((c, i) => {
    const line = lines.find((l) => l.includes(`'${guids[i]}'`) && /^#\d+=IFC[A-Z0-9]+\('/.test(l));
    const entity = line ? /=(IFC[A-Z0-9]+)\(/.exec(line)?.[1] : undefined;
    const want = v.expect(c);
    check(entity === want, `IFC ${v.version}: an imported ${c.kept} is written as ${want} (${entity ?? "no product line"})`);
  });
  // an IFC4 pipe segment has a PredefinedType after its Tag; the import keeps none, so it is written as $
  if (v.version !== "2x3") {
    const pipe = lines.find((l) => l.includes(`'${guids[CASES.findIndex((c) => c.kept === "IfcPipeSegment")]}'`) && /^#\d+=IFCPIPESEGMENT\('/.test(l));
    check(pipe !== undefined && /,\$\);$/.test(pipe), `IFC ${v.version}: the IfcPipeSegment's PredefinedType is $ (${pipe ?? "no line"})`);
  }
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
