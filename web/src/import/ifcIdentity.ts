// The identity an element brought in from an IFC file keeps (its "IFC" property set, written by meshImport.ts): the
// GlobalId and class the writer takes back, and the attributes it puts back in their own slots. A field the file leaves
// empty is not in the set. The writer (export/ifc.ts) reads these names back; a file saved before a name was added
// simply has no such field.

import type { Property } from "@rodeo.build/vwx/building";
import type { IfcExtras, IfcWhole } from "./ifc.ts";

/** the names of the "IFC" set's fields, in the order the set lists them */
export const IFC_IDENTITY_FIELDS = [
  "GlobalId",
  "Class",
  "Name",
  "Description",
  "ObjectType",
  "PredefinedType",
  "Tag",
  "LongName",
  "InteriorOrExteriorSpace",
  "ElevationWithFlooring",
  "ShapeType",
] as const;

/**
 * An imported element's "IFC" property set: each field it has, as text (the set is written only for an element with a
 * GlobalId). ElevationWithFlooring is in mm, the unit the writer writes in.
 */
export function ifcIdentityProperties(ifc: Partial<IfcExtras>): Property[] {
  const values: Record<(typeof IFC_IDENTITY_FIELDS)[number], string | undefined> = {
    GlobalId: ifc.globalId,
    Class: ifc.type,
    Name: ifc.name,
    Description: ifc.description,
    ObjectType: ifc.objectType,
    PredefinedType: ifc.predefinedType,
    Tag: ifc.tag,
    LongName: ifc.longName,
    InteriorOrExteriorSpace: ifc.interiorOrExteriorSpace,
    ElevationWithFlooring: ifc.elevationWithFlooring === undefined ? undefined : String(ifc.elevationWithFlooring),
    ShapeType: ifc.shapeType,
  };
  const out: Property[] = [];
  for (const name of IFC_IDENTITY_FIELDS) {
    const value = values[name];
    if (value) out.push({ name, kind: "text", value });
  }
  return out;
}

/**
 * The name of the property set a part's whole is given in, beside its own "IFC" set: the whole (an IfcRoof, IfcStair or
 * IfcCurtainWall with no body of its own, whose parts carry its shape) with the same fields as the "IFC" set.
 */
export const IFC_WHOLE_SET = "IFC whole";

/** The "IFC whole" set's fields for a part's whole (IfcWhole in ifc.ts), in the order of IFC_IDENTITY_FIELDS. */
export function ifcWholeProperties(whole: IfcWhole): Property[] {
  return ifcIdentityProperties(whole);
}
