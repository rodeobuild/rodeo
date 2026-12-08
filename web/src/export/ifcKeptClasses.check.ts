// Checks which IFC class the export writes for an object that came in from an IFC file, by the class its "IFC"
// record keeps (meshImport.ts writes that record on an imported part), and what it writes in each attribute the
// record keeps (ifcIdentity.ts: Name, Description, ObjectType, PredefinedType, Tag). Run from web/:
//   npx tsx src/export/ifcKeptClasses.check.ts
//   IFC_PYTHON=/path/to/python npx tsx src/export/ifcKeptClasses.check.ts   (also runs ifcopenshell's validator)
// The writer keeps the classes listed in KEPT_ONLY (IfcMember, IfcPlate, IfcCovering, IfcFurniture, IfcFurnishingElement,
// the IFC4 flow classes such as IfcPipeSegment and IfcPump, IfcDistributionFlowElement, IfcFlowTerminal, IfcRamp,
// IfcFooting, ...), and the classes in CLASSES. An IFC4 subclass the IFC2X3 schema lacks is written as the IFC2X3 class
// it falls under (IfcPipeSegment as IFCFLOWSEGMENT, IfcPump as IFCFLOWMOVINGDEVICE). Any other kept class is written
// as an IfcBuildingElementProxy. Each case is a rectangle box with one "IFC" record; the check writes the file in every
// version (IFC4, IFC4X3, IFC2X3), reads the element lines back and checks the class and, for the attribute cases, the
// tokens of the Name, Description, ObjectType, Tag and PredefinedType the element line gives.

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

type Version = "4" | "4x3" | "2x3";
const VERSIONS: { version: Version; file: string }[] = [
  { version: "4", file: "ifc-kept-classes-4.ifc" },
  { version: "4x3", file: "ifc-kept-classes-4x3.ifc" },
  { version: "2x3", file: "ifc-kept-classes-2x3.ifc" },
];

/**
 * A kept class and the entity the writer should give it in IFC4 (and IFC4X3, the same names) and in IFC2X3. A class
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

/**
 * The attribute cases: an imported element of a kept class with its record's identity fields, and what each version
 * writes for them. `tokens` gives the STEP token of each attribute the case checks, by its place in the element line
 * (0 GlobalId, 1 owner, 2 Name, 3 Description, 4 ObjectType, 5 placement, 6 representation, 7 Tag, 8 the first attribute
 * after Tag); an attribute left out of `tokens` is not checked. `entity` is the class written.
 */
type Tokens = Partial<Record<number, string>>;
const ATTRIBUTE_CASES: {
  label: string;
  kept: string;
  identity: {
    Name?: string;
    Description?: string;
    ObjectType?: string;
    PredefinedType?: string;
    Tag?: string;
    LongName?: string;
    InteriorOrExteriorSpace?: string;
    ElevationWithFlooring?: string;
    ShapeType?: string;
  };
  objectName: string;
  written: Record<Version, { entity: string; tokens: Tokens }>;
}[] = [
  {
    label: "a door's GATE with its name, description and tag",
    kept: "IfcDoor",
    identity: { Name: "Gate 1", Description: "Yard gate", Tag: "D-12", PredefinedType: "GATE" },
    objectName: "Gate 1",
    written: {
      // IFC4 and IFC4X3: PredefinedType is the 3rd attribute after Tag (OverallHeight, OverallWidth, PredefinedType)
      "4": { entity: "IFCDOOR", tokens: { 2: "'Gate 1'", 3: "'Yard gate'", 4: "$", 7: "'D-12'", 10: ".GATE." } },
      "4x3": { entity: "IFCDOOR", tokens: { 2: "'Gate 1'", 3: "'Yard gate'", 4: "$", 7: "'D-12'", 10: ".GATE." } },
      // IFC2X3 has no PredefinedType on a door, so the GATE is its ObjectType
      "2x3": { entity: "IFCDOOR", tokens: { 2: "'Gate 1'", 3: "'Yard gate'", 4: "'GATE'", 7: "'D-12'" } },
    },
  },
  {
    label: "a door's GATE with an ObjectType of its own (the ObjectType is kept)",
    kept: "IfcDoor",
    identity: { PredefinedType: "GATE", ObjectType: "Sliding" },
    objectName: "IfcDoor",
    written: {
      "4": { entity: "IFCDOOR", tokens: { 2: "$", 4: "'Sliding'", 10: ".GATE." } },
      "4x3": { entity: "IFCDOOR", tokens: { 2: "$", 4: "'Sliding'", 10: ".GATE." } },
      "2x3": { entity: "IFCDOOR", tokens: { 2: "$", 4: "'Sliding'" } },
    },
  },
  {
    // NOTDEFINED says nothing an ObjectType should carry, so IFC2X3's door (no PredefinedType) gets no ObjectType from it
    label: "a door that is NOTDEFINED with no ObjectType",
    kept: "IfcDoor",
    identity: { PredefinedType: "NOTDEFINED" },
    objectName: "IfcDoor",
    written: {
      "4": { entity: "IFCDOOR", tokens: { 2: "$", 4: "$", 10: ".NOTDEFINED." } },
      "4x3": { entity: "IFCDOOR", tokens: { 2: "$", 4: "$", 10: ".NOTDEFINED." } },
      "2x3": { entity: "IFCDOOR", tokens: { 2: "$", 4: "$" } },
    },
  },
  {
    label: "a slab's ROOF",
    kept: "IfcSlab",
    identity: { PredefinedType: "ROOF" },
    objectName: "IfcSlab",
    written: {
      "4": { entity: "IFCSLAB", tokens: { 2: "$", 4: "$", 8: ".ROOF." } },
      "4x3": { entity: "IFCSLAB", tokens: { 2: "$", 4: "$", 8: ".ROOF." } },
      "2x3": { entity: "IFCSLAB", tokens: { 2: "$", 4: "$", 8: ".ROOF." } },
    },
  },
  {
    label: "a slab's PAVING, which IFC4 and IFC2X3 lack (USERDEFINED with the type as its ObjectType)",
    kept: "IfcSlab",
    identity: { PredefinedType: "PAVING" },
    objectName: "IfcSlab",
    written: {
      "4": { entity: "IFCSLAB", tokens: { 4: "'PAVING'", 8: ".USERDEFINED." } },
      "4x3": { entity: "IFCSLAB", tokens: { 4: "$", 8: ".PAVING." } },
      "2x3": { entity: "IFCSLAB", tokens: { 4: "'PAVING'", 8: ".USERDEFINED." } },
    },
  },
  {
    label: "a slab the file gave no PredefinedType is written with $, not the class default NOTDEFINED",
    kept: "IfcSlab",
    identity: {},
    objectName: "IfcSlab",
    written: {
      "4": { entity: "IFCSLAB", tokens: { 8: "$" } },
      "4x3": { entity: "IFCSLAB", tokens: { 8: "$" } },
      "2x3": { entity: "IFCSLAB", tokens: { 8: "$" } },
    },
  },
  {
    label: "a covering's CEILING",
    kept: "IfcCovering",
    identity: { PredefinedType: "CEILING" },
    objectName: "IfcCovering",
    written: {
      "4": { entity: "IFCCOVERING", tokens: { 8: ".CEILING." } },
      "4x3": { entity: "IFCCOVERING", tokens: { 8: ".CEILING." } },
      "2x3": { entity: "IFCCOVERING", tokens: { 8: ".CEILING." } },
    },
  },
  {
    label: "a covering that is USERDEFINED with its ObjectType",
    kept: "IfcCovering",
    identity: { PredefinedType: "USERDEFINED", ObjectType: "Acoustic tile" },
    objectName: "Acoustic tile",
    written: {
      "4": { entity: "IFCCOVERING", tokens: { 4: "'Acoustic tile'", 8: ".USERDEFINED." } },
      "4x3": { entity: "IFCCOVERING", tokens: { 4: "'Acoustic tile'", 8: ".USERDEFINED." } },
      "2x3": { entity: "IFCCOVERING", tokens: { 4: "'Acoustic tile'", 8: ".USERDEFINED." } },
    },
  },
  {
    label: "a pipe segment's RIGIDSEGMENT",
    kept: "IfcPipeSegment",
    identity: { PredefinedType: "RIGIDSEGMENT" },
    objectName: "IfcPipeSegment",
    written: {
      "4": { entity: "IFCPIPESEGMENT", tokens: { 4: "$", 8: ".RIGIDSEGMENT." } },
      "4x3": { entity: "IFCPIPESEGMENT", tokens: { 4: "$", 8: ".RIGIDSEGMENT." } },
      // IFC2X3's IfcFlowSegment has no PredefinedType, so it is the ObjectType
      "2x3": { entity: "IFCFLOWSEGMENT", tokens: { 4: "'RIGIDSEGMENT'" } },
    },
  },
  {
    label: "a pump's ENDSUCTION",
    kept: "IfcPump",
    identity: { PredefinedType: "ENDSUCTION" },
    objectName: "IfcPump",
    written: {
      "4": { entity: "IFCPUMP", tokens: { 4: "$", 8: ".ENDSUCTION." } },
      "4x3": { entity: "IFCPUMP", tokens: { 4: "$", 8: ".ENDSUCTION." } },
      "2x3": { entity: "IFCFLOWMOVINGDEVICE", tokens: { 4: "'ENDSUCTION'" } },
    },
  },
  {
    label: "a proxy's ELEMENT (a class Rodeo writes as a proxy)",
    kept: "IfcBuildingElementProxy",
    identity: { PredefinedType: "ELEMENT" },
    objectName: "IfcBuildingElementProxy",
    written: {
      "4": { entity: "IFCBUILDINGELEMENTPROXY", tokens: { 8: ".ELEMENT." } },
      "4x3": { entity: "IFCBUILDINGELEMENTPROXY", tokens: { 8: ".ELEMENT." } },
      // IFC2X3's proxy has a CompositionType there, not a PredefinedType, so the ELEMENT is its ObjectType
      "2x3": { entity: "IFCBUILDINGELEMENTPROXY", tokens: { 4: "'ELEMENT'" } },
    },
  },
  {
    label: "a wall with no name and no type: the class name is no name (written as $)",
    kept: "IfcWall",
    identity: {},
    objectName: "IfcWall",
    written: {
      "4": { entity: "IFCWALL", tokens: { 2: "$", 4: "$", 8: "$" } },
      "4x3": { entity: "IFCWALL", tokens: { 2: "$", 4: "$", 8: "$" } },
      "2x3": { entity: "IFCWALL", tokens: { 2: "$", 4: "$" } },
    },
  },
  {
    label: "a covering's numbered name is its file name (the drawing numbers a repeated name)",
    kept: "IfcCovering",
    identity: { Name: "Ceiling A" },
    objectName: "Ceiling A 2",
    written: {
      "4": { entity: "IFCCOVERING", tokens: { 2: "'Ceiling A'", 8: "$" } },
      "4x3": { entity: "IFCCOVERING", tokens: { 2: "'Ceiling A'", 8: "$" } },
      "2x3": { entity: "IFCCOVERING", tokens: { 2: "'Ceiling A'", 8: "$" } },
    },
  },
  {
    // IFC2X3's InteriorOrExteriorSpace is mandatory; the IFC4 PredefinedType INTERNAL is that value (ifcopenshell maps it so)
    label: "a space's INTERNAL with its name, description and LongName (7 LongName, 8 CompositionType, 9 the space type)",
    kept: "IfcSpace",
    identity: { Name: "Room 101", Description: "Office", PredefinedType: "INTERNAL", LongName: "Office 101" },
    objectName: "Room 101",
    written: {
      "4": { entity: "IFCSPACE", tokens: { 2: "'Room 101'", 3: "'Office'", 4: "$", 7: "'Office 101'", 8: ".ELEMENT.", 9: ".INTERNAL.", 10: "$" } },
      "4x3": { entity: "IFCSPACE", tokens: { 2: "'Room 101'", 3: "'Office'", 4: "$", 7: "'Office 101'", 8: ".ELEMENT.", 9: ".INTERNAL.", 10: "$" } },
      "2x3": { entity: "IFCSPACE", tokens: { 2: "'Room 101'", 3: "'Office'", 4: "$", 7: "'Office 101'", 8: ".ELEMENT.", 9: ".INTERNAL.", 10: "$" } },
    },
  },
  {
    // IFC2X3 has no SPACE: the value is NOTDEFINED there and the SPACE is the ObjectType; an elevation is kept as a length
    label: "a space's SPACE with its elevation, which IFC2X3 lacks (NOTDEFINED, the SPACE its ObjectType)",
    kept: "IfcSpace",
    identity: { PredefinedType: "SPACE", ElevationWithFlooring: "3000" },
    objectName: "IfcSpace",
    written: {
      "4": { entity: "IFCSPACE", tokens: { 2: "$", 4: "$", 8: ".ELEMENT.", 9: ".SPACE.", 10: "3000." } },
      "4x3": { entity: "IFCSPACE", tokens: { 2: "$", 4: "$", 8: ".ELEMENT.", 9: ".SPACE.", 10: "3000." } },
      "2x3": { entity: "IFCSPACE", tokens: { 2: "$", 4: "'SPACE'", 8: ".ELEMENT.", 9: ".NOTDEFINED.", 10: "3000." } },
    },
  },
  {
    // a space the file gave no type to: IFC4's PredefinedType is $ and IFC2X3's mandatory value NOTDEFINED
    label: "a space with no PredefinedType and no interior value",
    kept: "IfcSpace",
    identity: {},
    objectName: "IfcSpace",
    written: {
      "4": { entity: "IFCSPACE", tokens: { 2: "$", 4: "$", 8: ".ELEMENT.", 9: "$", 10: "$" } },
      "4x3": { entity: "IFCSPACE", tokens: { 2: "$", 4: "$", 8: ".ELEMENT.", 9: "$", 10: "$" } },
      "2x3": { entity: "IFCSPACE", tokens: { 2: "$", 4: "$", 8: ".ELEMENT.", 9: ".NOTDEFINED.", 10: "$" } },
    },
  },
  {
    // the value IFC2X3 kept as the space's InteriorOrExteriorSpace (the import keeps it) is written back as it was
    label: "a space IFC2X3 gave EXTERNAL",
    kept: "IfcSpace",
    identity: { InteriorOrExteriorSpace: "EXTERNAL" },
    objectName: "IfcSpace",
    written: {
      "4": { entity: "IFCSPACE", tokens: { 4: "$", 8: ".ELEMENT.", 9: ".EXTERNAL." } },
      "4x3": { entity: "IFCSPACE", tokens: { 4: "$", 8: ".ELEMENT.", 9: ".EXTERNAL." } },
      "2x3": { entity: "IFCSPACE", tokens: { 4: "$", 8: ".ELEMENT.", 9: ".EXTERNAL." } },
    },
  },
  {
    // IFC2X3's roof, stair and ramp keep the value in ShapeType (8, the first attribute after Tag); IFC4 has it as PredefinedType
    label: "a roof's FLAT_ROOF (its ShapeType in IFC2X3)",
    kept: "IfcRoof",
    identity: { PredefinedType: "FLAT_ROOF" },
    objectName: "IfcRoof",
    written: {
      "4": { entity: "IFCROOF", tokens: { 4: "$", 8: ".FLAT_ROOF." } },
      "4x3": { entity: "IFCROOF", tokens: { 4: "$", 8: ".FLAT_ROOF." } },
      "2x3": { entity: "IFCROOF", tokens: { 4: "$", 8: ".FLAT_ROOF." } },
    },
  },
  {
    label: "a stair's STRAIGHT_RUN_STAIR (its ShapeType in IFC2X3, and its ObjectType stays $)",
    kept: "IfcStair",
    identity: { PredefinedType: "STRAIGHT_RUN_STAIR" },
    objectName: "IfcStair",
    written: {
      "4": { entity: "IFCSTAIR", tokens: { 4: "$", 8: ".STRAIGHT_RUN_STAIR." } },
      "4x3": { entity: "IFCSTAIR", tokens: { 4: "$", 8: ".STRAIGHT_RUN_STAIR." } },
      "2x3": { entity: "IFCSTAIR", tokens: { 4: "$", 8: ".STRAIGHT_RUN_STAIR." } },
    },
  },
  {
    // an IFC2X3 file's ShapeType is kept as it is: IFC4 has the same item as its PredefinedType, and IFC2X3 its ShapeType
    label: "a stair from an IFC2X3 file, its ShapeType SPIRAL_STAIR (kept), written as the PredefinedType in IFC4",
    kept: "IfcStair",
    identity: { ShapeType: "SPIRAL_STAIR" },
    objectName: "IfcStair",
    written: {
      "4": { entity: "IFCSTAIR", tokens: { 4: "$", 8: ".SPIRAL_STAIR." } },
      "4x3": { entity: "IFCSTAIR", tokens: { 4: "$", 8: ".SPIRAL_STAIR." } },
      "2x3": { entity: "IFCSTAIR", tokens: { 4: "$", 8: ".SPIRAL_STAIR." } },
    },
  },
  {
    label: "a ramp's HALF_TURN_RAMP (its ShapeType in IFC2X3)",
    kept: "IfcRamp",
    identity: { PredefinedType: "HALF_TURN_RAMP" },
    objectName: "IfcRamp",
    written: {
      "4": { entity: "IFCRAMP", tokens: { 4: "$", 8: ".HALF_TURN_RAMP." } },
      "4x3": { entity: "IFCRAMP", tokens: { 4: "$", 8: ".HALF_TURN_RAMP." } },
      "2x3": { entity: "IFCRAMP", tokens: { 4: "$", 8: ".HALF_TURN_RAMP." } },
    },
  },
  {
    // a stair's LADDER is IFC4X3's item only: IFC4 writes USERDEFINED with it as the ObjectType, IFC2X3 NOTDEFINED with it as the ObjectType
    label: "a stair's LADDER, which IFC4 and IFC2X3 lack (IFC4X3 only)",
    kept: "IfcStair",
    identity: { PredefinedType: "LADDER" },
    objectName: "IfcStair",
    written: {
      "4": { entity: "IFCSTAIR", tokens: { 4: "'LADDER'", 8: ".USERDEFINED." } },
      "4x3": { entity: "IFCSTAIR", tokens: { 4: "$", 8: ".LADDER." } },
      "2x3": { entity: "IFCSTAIR", tokens: { 4: "'LADDER'", 8: ".NOTDEFINED." } },
    },
  },
  {
    // IFC2X3's roof has no USERDEFINED item, so it is NOTDEFINED there; the USERDEFINED one keeps its ObjectType (IFC4 requires one)
    label: "a roof that is USERDEFINED with its ObjectType (IFC2X3's roof has no such item, so NOTDEFINED)",
    kept: "IfcRoof",
    identity: { PredefinedType: "USERDEFINED", ObjectType: "Pergola roof" },
    objectName: "IfcRoof",
    written: {
      "4": { entity: "IFCROOF", tokens: { 4: "'Pergola roof'", 8: ".USERDEFINED." } },
      "4x3": { entity: "IFCROOF", tokens: { 4: "'Pergola roof'", 8: ".USERDEFINED." } },
      "2x3": { entity: "IFCROOF", tokens: { 4: "'Pergola roof'", 8: ".NOTDEFINED." } },
    },
  },
];

/** The STEP attribute tokens of an entity line, one per top-level attribute, as written (quotes and dots kept). */
function stepArgs(line: string): string[] {
  const body = line.slice(line.indexOf("(") + 1, line.lastIndexOf(")"));
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      cur += c;
      if (c === "'") {
        if (body[i + 1] === "'") {
          cur += "'";
          i++;
        } else quoted = false;
      }
      continue;
    }
    if (c === "'") quoted = true;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out;
}

const cases = [
  ...CASES.map((c) => ({ kind: "class" as const, ...c, identity: {}, objectName: c.kept })),
  ...ATTRIBUTE_CASES.map((c) => ({ kind: "attribute" as const, ...c })),
];

const s = openVwx(blankDrawing("mm"), "ifc-kept-classes.vwx");
const ground = s.doc.layers()[0].id;
const ids = s.addObjects(ground, cases.map((_, i) => ({ kind: "rect" as const, x0: i * 2000, y0: 0, x1: i * 2000 + 900, y1: 600 })));
const FIELDS = ["GlobalId", "Class", "Name", "Description", "ObjectType", "PredefinedType", "Tag", "LongName", "InteriorOrExteriorSpace", "ElevationWithFlooring", "ShapeType"];
const format = s.createRecordFormat(
  "IFC",
  FIELDS.map((name) => ({ name, kind: "text" as const, value: "" })),
);
const guids = cases.map((_, i) => ifcGuid(`0c1a7e3b-4d2f-4a8e-9b61-${String(i).padStart(12, "0")}`));
// each object's name is the one the import gives it (its part name: the element's Name, or its class when it has none), and
// a name the drawing already has is numbered ("IfcSlab 2"), as the import's own names are
const taken = new Set<string>();
const objectNames = cases.map((c) => {
  let name = c.objectName;
  for (let k = 2; taken.has(name); k++) name = `${c.objectName} ${k}`;
  taken.add(name);
  return name;
});
ids.forEach((id, i) => s.setObjectName(id, objectNames[i]));
s.attachRecords(
  ids.map((id, i) => {
    const fields: Record<string, string> = { GlobalId: guids[i], Class: cases[i].kept, Name: "", Description: "", ObjectType: "", PredefinedType: "", Tag: "" };
    for (const [k, v] of Object.entries(cases[i].identity as Record<string, string | undefined>)) if (v !== undefined) fields[k] = v;
    return { id, format, fields };
  }),
);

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
for (const v of VERSIONS) {
  const text = exportIfc(doc, new Set([ground]), v.file, undefined, v.version);
  const validated = validationResult(text, v.file);
  if (validated) check(validated.ok, `${v.version}: ${validated.what}`);

  // the element line each case's GlobalId is written on (a product line carries its GlobalId first)
  const lines = text.split("\n");
  cases.forEach((c, i) => {
    const line = lines.find((l) => l.includes(`'${guids[i]}'`) && /^#\d+=IFC[A-Z0-9]+\('/.test(l));
    const entity = line ? /=(IFC[A-Z0-9]+)\(/.exec(line)?.[1] : undefined;
    const want = c.kind === "class" ? (v.version === "2x3" ? c.ifc2x3 : c.ifc4) : c.written[v.version].entity;
    check(entity === want, `IFC ${v.version}: an imported ${c.kept} is written as ${want} (${entity ?? "no product line"})`);
    if (c.kind !== "attribute" || !line) return;
    const args = stepArgs(line);
    for (const [at, token] of Object.entries(c.written[v.version].tokens)) {
      const got = args[Number(at)];
      check(got === token, `IFC ${v.version}: ${c.label}: attribute ${at} is ${token} (${got ?? "missing"})`);
    }
  });
  // each imported IfcSpace is aggregated under its storey (IfcRelAggregates, not contained in it) and has a body
  // (its placement and representation are not $); the storeys are the file's IfcBuildingStorey lines
  const refs = (tok: string | undefined): string[] => tok?.match(/#\d+/g) ?? [];
  const storeyIds = new Set(lines.filter((l) => /^#\d+=IFCBUILDINGSTOREY\(/.test(l)).map((l) => `#${/^#(\d+)=/.exec(l)![1]}`));
  cases.forEach((c, i) => {
    if (c.kind !== "attribute" || c.kept !== "IfcSpace") return;
    const line = lines.find((l) => l.includes(`'${guids[i]}'`) && /^#\d+=IFCSPACE\('/.test(l));
    if (!line) return;
    const id = `#${/^#(\d+)=/.exec(line)![1]}`;
    const args = stepArgs(line);
    const aggregated = lines.some((l) => /^#\d+=IFCRELAGGREGATES\(/.test(l) && refs(stepArgs(l)[4]).some((r) => storeyIds.has(r)) && refs(stepArgs(l)[5]).includes(id));
    const contained = lines.some((l) => /^#\d+=IFCRELCONTAINEDINSPATIALSTRUCTURE\(/.test(l) && refs(stepArgs(l)[4]).includes(id));
    check(aggregated && !contained, `IFC ${v.version}: ${c.label}: aggregated under its storey, not contained in it`);
    check(args[5] !== "$" && args[6] !== "$", `IFC ${v.version}: ${c.label}: has a placement and a body (${args[5]}, ${args[6]})`);
  });
  // an IFC4 pipe segment has a PredefinedType after its Tag; the import keeps none, so it is written as $
  if (v.version !== "2x3") {
    const pipe = lines.find((l) => l.includes(`'${guids[CASES.findIndex((c) => c.kept === "IfcPipeSegment")]}'`) && /^#\d+=IFCPIPESEGMENT\('/.test(l));
    check(pipe !== undefined && /,\$\);$/.test(pipe), `IFC ${v.version}: an IfcPipeSegment with no kept PredefinedType has $ (${pipe ?? "no line"})`);
  }
}

// Wholes: an imported element whose shape its parts carry (an IfcRoof of slab parts, an IfcStair of a flight and a landing,
// an IfcRamp of a flight) is written as the whole once, with the attributes it kept, its parts aggregated under it and not
// contained in the storey. Each part is an object with its own "IFC" record and the "IFC whole" record of its whole (the
// import's `whole`, as meshImport.ts writes it). A whole of a class the writer doesn't write (an IfcElementAssembly) leaves
// its parts as they were: contained in the storey, aggregated under nothing.
const WHOLE_FIELDS = ["GlobalId", "Class", "Name", "Description", "ObjectType", "PredefinedType", "Tag", "LongName", "InteriorOrExteriorSpace", "ElevationWithFlooring", "ShapeType"];
const wholeGuid = (n: number): string => ifcGuid(`7f3c2a10-8b4d-4e5f-9a6b-${String(n).padStart(12, "0")}`);
const WHOLES: { label: string; whole: Record<string, string>; parts: Record<string, string>[] }[] = [
  {
    label: "a roof of two slabs",
    whole: { GlobalId: wholeGuid(1), Class: "IfcRoof", Name: "Roof 1", Description: "Pitched", ObjectType: "Pitch 30", PredefinedType: "GABLE_ROOF", Tag: "R-1" },
    parts: [
      { GlobalId: wholeGuid(11), Class: "IfcSlab", Name: "Roof slab A", PredefinedType: "ROOF" },
      { GlobalId: wholeGuid(12), Class: "IfcSlab", Name: "Roof slab B", PredefinedType: "ROOF" },
    ],
  },
  {
    label: "a stair of a flight and a landing",
    whole: { GlobalId: wholeGuid(2), Class: "IfcStair", Name: "Stair 1", ObjectType: "Stair type", PredefinedType: "STRAIGHT_RUN_STAIR" },
    parts: [
      { GlobalId: wholeGuid(21), Class: "IfcStairFlight", Name: "Flight 1", PredefinedType: "STRAIGHT" },
      { GlobalId: wholeGuid(22), Class: "IfcSlab", Name: "Landing 1", PredefinedType: "LANDING" },
    ],
  },
  {
    label: "a ramp of a flight",
    whole: { GlobalId: wholeGuid(3), Class: "IfcRamp", Name: "Ramp 1", PredefinedType: "STRAIGHT_RUN_RAMP" },
    parts: [{ GlobalId: wholeGuid(31), Class: "IfcRampFlight", Name: "Ramp flight 1", PredefinedType: "STRAIGHT" }],
  },
  {
    label: "an element assembly the writer doesn't write (its beam stays contained)",
    whole: { GlobalId: wholeGuid(4), Class: "IfcElementAssembly", Name: "Assembly 1" },
    parts: [{ GlobalId: wholeGuid(41), Class: "IfcBeam", Name: "Beam A" }],
  },
];
const sw = openVwx(blankDrawing("mm"), "ifc-wholes.vwx");
const wholeGround = sw.doc.layers()[0].id as string;
const partList = WHOLES.flatMap((w, wi) => w.parts.map((p) => ({ wi, fields: p })));
const fieldsOf = (src: Record<string, string>): Record<string, string> => Object.fromEntries(WHOLE_FIELDS.map((f) => [f, src[f] ?? ""]));
const partIds = sw.addObjects(wholeGround, partList.map((_, i) => ({ kind: "rect" as const, x0: i * 2000, y0: 0, x1: i * 2000 + 900, y1: 600 })));
const wholeFormat = sw.createRecordFormat("IFC whole", WHOLE_FIELDS.map((name) => ({ name, kind: "text" as const, value: "" })));
const partFormat = sw.createRecordFormat("IFC", WHOLE_FIELDS.map((name) => ({ name, kind: "text" as const, value: "" })));
partIds.forEach((id, i) => {
  const p = partList[i];
  sw.setObjectName(id, p.fields.Name);
  const own = fieldsOf(p.fields);
  const whole = fieldsOf(WHOLES[p.wi].whole);
  sw.attachRecords([
    { id, format: partFormat, fields: own },
    { id, format: wholeFormat, fields: whole },
  ]);
});
const wholeMeshes: Mesh3D[] = partIds.map((id, i) => ({
  objectId: id,
  layerId: wholeGround,
  classIndex: 0,
  triangles: box(i * 2000, 0, i * 2000 + 900, 600),
  edges: new Float32Array(0),
  color: "#8a6a4a",
  opacity: 1,
  texture: -1,
}));
const wholeDoc = new Proxy(sw.doc, {
  get(target, key) {
    if (key === "model3d") return () => [...wholeMeshes, ...target.model3d()];
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

/** the element line of a GlobalId, its id (#n) and its attribute tokens */
const lineOf = (lines: string[], gid: string): { id: string; entity: string; args: string[] } | undefined => {
  const line = lines.find((l) => l.includes(`'${gid}'`) && /^#\d+=IFC[A-Z0-9]+\('/.test(l));
  if (!line) return undefined;
  return { id: `#${/^#(\d+)=/.exec(line)![1]}`, entity: /=(IFC[A-Z0-9]+)\(/.exec(line)![1], args: stepArgs(line) };
};
/** the lines of one entity type that name an id in the token at `at` (a containment's elements, an aggregate's related objects) */
const relatesTo = (lines: string[], type: string, id: string, at: number): boolean =>
  lines.some((l) => new RegExp(`^#\\d+=${type}\\(`).test(l) && ((stepArgs(l)[at]?.match(/#\d+/g) ?? []) as string[]).includes(id));
const WHOLE_TOKENS: Record<string, Tokens> = {
  roof: { 2: "'Roof 1'", 3: "'Pitched'", 4: "'Pitch 30'", 7: "'R-1'", 8: ".GABLE_ROOF." },
  stair: { 2: "'Stair 1'", 3: "$", 4: "'Stair type'", 7: "$", 8: ".STRAIGHT_RUN_STAIR." },
  ramp: { 2: "'Ramp 1'", 3: "$", 4: "$", 7: "$", 8: ".STRAIGHT_RUN_RAMP." },
};
const WHOLE_ENTITY: Record<string, string> = { "IfcRoof": "IFCROOF", "IfcStair": "IFCSTAIR", "IfcRamp": "IFCRAMP" };
for (const v of VERSIONS) {
  const text = exportIfc(wholeDoc, new Set([wholeGround]), `wholes-${v.file}`, undefined, v.version);
  const validated = validationResult(text, `wholes-${v.file}`);
  if (validated) check(validated.ok, `${v.version} wholes: ${validated.what}`);
  const lines = text.split("\n");
  WHOLES.forEach((w) => {
    const whole = lineOf(lines, w.whole.GlobalId);
    const wantWhole = WHOLE_ENTITY[w.whole.Class];
    if (!wantWhole) {
      // not written: no element of the whole's GlobalId, and each part is contained and aggregated under nothing
      check(whole === undefined, `IFC ${v.version}: ${w.label}: the whole is not written`);
      for (const p of w.parts) {
        const part = lineOf(lines, p.GlobalId);
        const aggregated = part !== undefined && lines.some((l) => /^#\d+=IFCRELAGGREGATES\(/.test(l) && relatesTo([l], "IFCRELAGGREGATES", part.id, 5));
        check(part !== undefined && relatesTo(lines, "IFCRELCONTAINEDINSPATIALSTRUCTURE", part.id, 4) && !aggregated,
          `IFC ${v.version}: ${w.label}: ${p.Class} ${p.Name} is contained in its storey and aggregated under nothing (${part?.entity ?? "no line"})`);
      }
      return;
    }
    const kind = w.whole.Class === "IfcRoof" ? "roof" : w.whole.Class === "IfcStair" ? "stair" : "ramp";
    check(whole?.entity === wantWhole, `IFC ${v.version}: ${w.label}: the whole is written as ${wantWhole} (${whole?.entity ?? "no line"})`);
    if (!whole) return;
    for (const [at, token] of Object.entries(WHOLE_TOKENS[kind])) {
      const got = whole.args[Number(at)];
      check(got === token, `IFC ${v.version}: ${w.label}: the whole's attribute ${at} is ${token} (${got ?? "missing"})`);
    }
    const containers = lines.filter((l) => /^#\d+=IFCRELCONTAINEDINSPATIALSTRUCTURE\(/.test(l) && relatesTo([l], "IFCRELCONTAINEDINSPATIALSTRUCTURE", whole.id, 4));
    check(containers.length === 1, `IFC ${v.version}: ${w.label}: the whole is contained in one storey (${containers.length})`);
    const aggregates = lines.filter((l) => /^#\d+=IFCRELAGGREGATES\(/.test(l) && (stepArgs(l)[4] ?? "") === whole.id);
    const related = aggregates.flatMap((l) => stepArgs(l)[5]?.match(/#\d+/g) ?? []);
    const partIdsWritten = w.parts.map((p) => lineOf(lines, p.GlobalId));
    check(partIdsWritten.every((p) => p && related.includes(p.id)) && related.length === w.parts.length,
      `IFC ${v.version}: ${w.label}: the whole aggregates its ${w.parts.length} parts (${related.length} related)`);
    for (const p of w.parts) {
      const part = lineOf(lines, p.GlobalId);
      if (!part) {
        check(false, `IFC ${v.version}: ${w.label}: ${p.Class} ${p.Name} has a line`);
        continue;
      }
      const wantPart = { IfcSlab: "IFCSLAB", IfcStairFlight: "IFCSTAIRFLIGHT", IfcRampFlight: "IFCRAMPFLIGHT", IfcBeam: "IFCBEAM" }[p.Class];
      check(part.entity === wantPart, `IFC ${v.version}: ${w.label}: ${p.Name} is written as ${wantPart} (${part.entity})`);
      check(!lines.some((l) => /^#\d+=IFCRELCONTAINEDINSPATIALSTRUCTURE\(/.test(l) && relatesTo([l], "IFCRELCONTAINEDINSPATIALSTRUCTURE", part.id, 4)),
        `IFC ${v.version}: ${w.label}: ${p.Name} is not contained in a storey`);
      if (p.Class === "IfcSlab") check(part.args[8] === ".LANDING." || part.args[8] === ".ROOF.", `IFC ${v.version}: ${w.label}: ${p.Name}'s PredefinedType (${part.args[8]})`);
      if (p.Class === "IfcStairFlight" || p.Class === "IfcRampFlight") {
        if (v.version === "2x3") {
          // IFC2X3's flights have no PredefinedType: the value is their ObjectType, and no attribute follows it
          const flight = p.Class === "IfcStairFlight" ? part.args.length === 12 : part.args.length === 8;
          check(flight && part.args[4] === "'STRAIGHT'", `IFC 2x3: ${w.label}: ${p.Name} has the STRAIGHT as its ObjectType and ${part.args.length} attributes`);
        } else {
          const at = p.Class === "IfcStairFlight" ? 12 : 8;
          check(part.args[at] === ".STRAIGHT.", `IFC ${v.version}: ${w.label}: ${p.Name}'s PredefinedType is .STRAIGHT. (${part.args[at]})`);
        }
      }
    }
  });
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
