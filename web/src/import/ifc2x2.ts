// IFC 2x2 files (FILE_SCHEMA IFC2X2_FINAL, written by Revit 9, ArchiCAD 8 to 10, Allplan and others) are
// read through IFC 2x3, the schema web-ifc has that is nearest to them. web-ifc has no IFC 2x2 schema, so it
// would open such a file with none. parseIfc renames the header's schema to IFC2X3 before web-ifc opens the
// file (as it does for a draft of IFC4); this module says which of the 2x2 entities differ from IFC 2x3 and
// how the public 2x2 files use each one, which is why no line of the file is rewritten.
//
// Compared 2026-12-08 against the EXPRESS text of IFC2X2_FINAL (Addendum 1, 629 entities) and of IFC2X3 TC1
// (653 entities). Of the 164 entities in both whose parameter list differs, the five public 2x2 files
// (Revit 9, the EDM Revit 17 exporter, ArchiCAD 8.10, ArchiCAD 10 and Allplan) use these, and nothing else of
// the differing ones:
//
// - IfcRelConnectsPathElements: IFC 2x3 has 11 parameters; 2x2 adds two derived ones at the end
//   (RelatedLayerCount, RelatingLayerCount). The files write the 11 (their ConnectionGeometry, elements, priorities
//   and connection types, and the two ends' ATSTART/ATEND and ATPATH), so the trailing pair is not in any line.
// - IfcConnectionCurveGeometry and IfcPolygonalBoundedHalfSpace: a curve argument is wider in 2x3 (IfcCurveOrEdgeCurve,
//   IfcBoundedCurve), so each 2x2 value is one of its members; the same parameters.
// - IfcRelAggregates: RelatingObject and RelatedObjects are IfcObjectDefinition in 2x3 (IfcObject in 2x2); the
//   same parameters, with the same entities in them.
// - IfcDoorStyle and IfcWindowStyle: HasPropertySets is a SET in 2x3 and a LIST in 2x2; the same parenthesised list.
// - IfcMaterialLayer: IsVentilated is an IfcLogical in 2x3 and an IfcBoolean in 2x2; the files write .T. or .F. in both.
// - IfcPropertySingleValue: NominalValue is optional in 2x3 and required in 2x2; the 2x2 files always give it.
// The other differing entities (IfcAnnotationFillArea, IfcColourRgb, IfcColourSpecification, the annotation
// occurrences and the like) are not used by any of the five files, so their differences do not reach a read.
//
// Entities only in 2x2 that a file could use (IfcBuildingElementComponentType, IfcExternallyDefinedSufaceStyle,
// IfcPresentationLayerAssignmentWithStyle, IfcTextStyleWithMirror, IfcTextStyleWithSpacing): none of the five
// files has one. If a 2x2 file did, web-ifc would read the line as an unknown entity and Rodeo would count it
// as left out.

/** The header schema name of an IFC 2x2 file. */
export const IFC2X2_SCHEMA = "IFC2X2_FINAL";

/** The schema web-ifc reads an IFC 2x2 file through. */
export const IFC2X2_READ_AS = "IFC2X3";
