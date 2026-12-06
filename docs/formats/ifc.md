# IFC (.ifc, .ifcxml, .ifczip)

The Industry Foundation Classes are buildingSMART's open schema for building models: walls, slabs, doors and the rest as typed objects with properties, quantities, materials and placements. An `.ifc` file is the schema's data written in the STEP Part 21 text form ([the STEP wrapper is on its own page](step.md)), so one file is a list of `#n=IFCSOMETHING(...);` lines that name the schema in its header (IFC2X3, IFC4, IFC4X3_ADD2). The schema is published (EXPRESS, in buildingSMART's IFC4.x repository), so the format is open. Rodeo reads IFC with web-ifc, a WebAssembly parser from ThatOpen (MPL-2.0), and reads only its geometry; it writes IFC itself, as a model of meshes, storeys, spaces, doors and windows, property sets and quantities.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.ifc` (read and written). `.ifcxml` and `.ifczip` are not read (see the ledger) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#ifc-ifc) has the import/export tick for every version |
| Byte notes | none yet; the file is text, so the entity lines and their attribute counts are the notes. The STEP wrapper: [step.md](step.md) |
| Rodeo code | read: `web/src/import/ifc.ts` (web-ifc parses; Rodeo takes the meshes); write: `web/src/export/ifc.ts` |
| Checks | `web/src/export/ifc.check.ts` (every version, read back through web-ifc and parseIfc); `web/src/export/ifcWallInserts.check.ts` (doors and windows set in walls). No check reads a file made by another program |
| References | buildingSMART IFC4.x EXPRESS schemas ([IFC4.x-development](https://github.com/buildingSMART/IFC4.x-development), licence NOASSERTION); IFC4.3 docs; [IfcOpenShell](https://github.com/IfcOpenShell/IfcOpenShell) (LGPL-3.0, read for facts only: it has the most schemas in one place); [engine_web-ifc](https://github.com/ThatOpen/engine_web-ifc) (MPL-2.0, the reader Rodeo uses); [XbimEssentials](https://github.com/xBimTeam/XbimEssentials) (licence to check before copying); [ifc-lite](https://github.com/LTplus-AG/ifc-lite) (MPL-2.0); [ifcJSON](https://github.com/buildingsmart-community/ifcJSON) (MIT, the JSON encoding); [Autodesk's revit-ifc](https://github.com/Autodesk/revit-ifc) (LGPL-2.0, real exporter output to compare) |
| Test files | buildingSMART [Sample-Test-Files](https://github.com/buildingSMART/Sample-Test-Files) and IfcOpenShell's test files (public); Rodeo's own exports made by the check |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart (its `FILE_SCHEMA` name in the header) and what changes in the layout from the version before. Import and export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| IFC 1.5.1 | `IFC151` | the first public schema; no file seen, not compared | ⬜ not read; no reader in the survey claims it |
| IFC 2.0 | `IFC20` | no file seen; not compared | ⬜ not read |
| IFC 2x | `IFC2X_FINAL` | no file seen; not compared | ⬜ not read |
| IFC 2x2 | `IFC2X2_FINAL` | no file seen; not compared | ⬜ not read |
| IFC 2x3 TC1 | `IFC2X3` | against 2x2 not compared here. Against IFC4 (what the writer does differently): no triangulated face set, so each mesh is a face-based surface model of poly loops; an owner history is needed on every rooted entity (Rodeo makes one); a face is styled through a presentation style assignment and a surface style rendering; IfcSpace takes an interior-or-exterior value, not a space type; quantities have no formula; wall, column, beam and curtain wall have no predefined type; stairs and roofs need a shape type | 🟡 writes (checked by read-back and attribute counts); reads through web-ifc, foreign files not checked |
| IFC 4 ADD2 TC1 | `IFC4` | against 2x3: triangulated face sets (IfcCartesianPointList3D, IfcTriangulatedFaceSet) replace face-based surface models; owner history is optional; IfcSpace takes a space type; surface styles go on a shading; quantities take a formula; walls, columns, beams and curtain walls take a predefined type. The default for export | 🟡 writes the default (checked); reads through web-ifc |
| IFC 4.1 | `IFC4X1` | withdrawn; no file seen; not compared | ⬜ not read, not written |
| IFC 4.2 | `IFC4X2` | withdrawn; no file seen; not compared | ⬜ not read, not written |
| IFC 4.3 ADD2 | `IFC4X3_ADD2` | against IFC4: the presentation style assignment goes; the surface style hangs on the item directly; IfcCartesianPointList3D takes a tag list; an opening element takes a predefined type (`.OPENING.`) | 🟡 writes (checked by read-back and attribute counts); reads through web-ifc |

## Ledger

Every part of the file, from the outside in. Writing is Rodeo's own code; reading is web-ifc's parser with Rodeo taking the meshes, so each line says which.

### Container and header

Code: `web/src/import/ifc.ts`, `web/src/export/ifc.ts`

- [ ] 🟡 **STEP wrapper (ISO-10303-21 text)** — all — Rodeo: reads, writes — read: the file must start `ISO-10303-21;` (a byte order mark and leading spaces allowed), else "it isn't an IFC file"; web-ifc parses the rest. Write: `ISO-10303-21;`, HEADER, DATA, `END-ISO-10303-21;`, one entity a line. The wrapper itself is on [step.md](step.md)
- [ ] 🟡 **FILE_DESCRIPTION** — all — Rodeo: writes — `ViewDefinition [CoordinationView_V2.0]` for IFC2X3, `ReferenceView_V1.2` for IFC4 and IFC4X3, conformance `2;1`. Read: not used
- [ ] 🟡 **FILE_NAME** — all — Rodeo: writes — `<drawing name>.ifc`, the time to the second (UTC), author and organisation empty, preprocessor and originating system `Rodeo`. Read: not used
- [ ] 🟡 **FILE_SCHEMA** — all — Rodeo: reads, writes — read: the schema name must start `IFC`, and the file must hold an IfcProject, else "it isn't an IFC file"; writes `IFC2X3`, `IFC4` or `IFC4X3_ADD2`. Other schema names are not refused by Rodeo's own check, but web-ifc decides which it reads
- [ ] ⬜ **IFC-XML encoding (ISO 10303-28)** — IFC2X3, IFC4 — Rodeo: — `.ifcxml` is not in the importer's extensions (`web/src/convert/formats.ts` lists `.ifc` only), and an XML file fails the STEP header test. The XML schema is published in the buildingSMART repository
- [ ] ⬜ **IFC-ZIP (.ifczip)** — all — Rodeo: — a zip whose first bytes are `PK` is refused with "it is compressed (.ifczip); unzip it first". No unzip of the member, no XML or SPF member chosen
- [ ] ⬜ **IFC-JSON (ifcJSON)** — IFC4 — Rodeo: — not read or written; spec in buildingSMART's ifcJSON repository (MIT)
- [ ] ⬜ **Schemas 1.5.1, 2.0, 2x and 2x2** — old — Rodeo: — not read or written; no file seen

### Spatial structure

Code: `web/src/export/ifc.ts` (writes); `web/src/import/ifc.ts` (`storeyOf`)

- [ ] 🟡 **IfcProject** — all — Rodeo: writes — one per file, named after the drawing, with the context and unit assignment. Read: only its presence (the "is it IFC" test); its name, units and context are not read
- [ ] 🟡 **IfcSite** — all — Rodeo: writes — one, named `Site`, placed at the origin. Read: not used
- [ ] 🟡 **IfcBuilding** — all — Rodeo: writes — one, named after the drawing. Read: not used
- [ ] 🟡 **IfcBuildingStorey** — all — Rodeo: reads, writes — write: one per design layer that has a body or a Space, named after the layer, its elevation in mm (Elevation too), placed at that height. Read: each part takes the name of the storey that holds it (directly, or through its aggregate or container), storeys in file order; a storey name missing becomes `Storey n`
- [ ] 🟡 **Aggregation and containment (IfcRelAggregates, IfcRelContainedInSpatialStructure)** — all — Rodeo: reads, writes — write: project to site to building to storeys (aggregates); elements contained in their storey; spaces aggregated under their storey. Read: both relations are walked upward (containment first, then aggregation) to find a part's storey, with a loop guard
- [ ] ⬜ **IfcSpatialZone, IfcFacility and IfcFacilityPart** — IFC4, IFC4X3 — Rodeo: — not written or read; IFC4 spatial zones and IFC4X3 facility parts are the next spatial levels above storeys

### Walls, slabs, roofs

Code: `web/src/export/ifc.ts` (`CLASSES`, which matches an object's plug-in name; a wall-type object is an IfcWall by its type number)

- [ ] 🟡 **IfcWall** — all — Rodeo: reads, writes — write: any object whose plug-in name matches `wall`, or whose object type is a wall; carries its own faces as a tessellation (or a face-based surface model in IFC2X3); its PredefinedType is `$` (IFC4) and absent (IFC2X3). Read: as a mesh part, class not read
- [ ] 🟡 **IfcWallStandardCase** — IFC2X3, IFC4 — Rodeo: — the writer writes IfcWall, not the standard-case form; the reader doesn't distinguish it
- [ ] 🟡 **IfcCurtainWall** — all — Rodeo: writes — a plug-in name matching `curtain`; written as one element with its own faces. Its mullions and panels (IfcMember, IfcPlate) are not written separately
- [ ] 🟡 **IfcSlab** — all — Rodeo: writes — a plug-in name matching `slab` or `floor`; PredefinedType `$`. Read: as a mesh part
- [ ] 🟡 **IfcRoof** — all — Rodeo: writes — a plug-in name matching `roof`; ShapeType `.NOTDEFINED.` in IFC2X3 (mandatory there), `$` in IFC4. Read: as a mesh part
- [ ] ⬜ **IfcSlabStandardCase, IfcWallElementedCase, IfcRoofSlab** — — — — not written; the reader doesn't tell them apart

### Openings, doors and windows

Code: `web/src/export/ifc.ts` (the wall-insert branch), `web/src/export/ifcWallInserts.check.ts`

- [ ] 🟡 **IfcDoor** — all — Rodeo: reads, writes — write: a door set in a wall (the Door tool's plug-in object, its faces filed under the wall) or a door object on its own, placed at its insertion point and turned with its wall; OverallHeight and OverallWidth in mm from its `DoorHeight`/`Height` and `DoorWidth`/`Width` parameters when both are there, else `$`. Read: as a mesh part
- [ ] 🟡 **IfcWindow** — all — Rodeo: reads, writes — as IfcDoor with `Height` and `Width` parameters
- [ ] 🟡 **IfcOpeningElement, IfcRelVoidsElement, IfcRelFillsElement** — all — Rodeo: writes — a door or window set in a wall gets an opening with its placement, voiding the wall and filled by the element; the wall's own faces keep their holes. Read: web-ifc cuts the voids into the wall's geometry; IfcOpeningElement itself is not read as a part
- [ ] 🟡 **Door and window placement (IfcLocalPlacement at the insertion point)** — all — Rodeo: writes — the object's insertion point in the storey, x and y in mm, turned by its `turned` angle so its own axis runs along the wall. Read: the placement is applied by web-ifc
- [ ] ⬜ **IfcDoorStyle, IfcWindowStyle, IfcDoorPanel, IfcWindowPanel, IfcDoorLiningProperties** — — — — not written or read; the door's frame and leaf are one solid

### Stairs, railings and columns

Code: `web/src/export/ifc.ts` (`CLASSES`)

- [ ] 🟡 **IfcStair** — all — Rodeo: writes — a plug-in name matching `stair`; ShapeType `.NOTDEFINED.` in IFC2X3 (mandatory), `$` in IFC4. Read: as a mesh part
- [ ] ⬜ **IfcStairFlight, IfcRamp, IfcRampFlight** — all — Rodeo: — not written: a stair is one IfcStair. Read: whatever web-ifc streams for them, unchecked
- [ ] 🟡 **IfcRailing** — all — Rodeo: writes — a plug-in name matching `railing` or `handrail`; PredefinedType `$`. Read: as a mesh part
- [ ] 🟡 **IfcColumn** — all — Rodeo: writes — a plug-in name matching `column` or `pillar`. Read: as a mesh part
- [ ] 🟡 **IfcBeam** — all — Rodeo: writes — a plug-in name matching `beam` or `joist`. Read: as a mesh part

### Other elements and objects

- [ ] 🟡 **IfcBuildingElementProxy** — all — Rodeo: reads, writes — write: any object without a class above; its plug-in name is its ObjectType and its Name the object's name (or plug-in name, or type name). Read: as a mesh part named by its Name, else its IFC class
- [ ] 🟡 **IfcSpace** — all — Rodeo: reads, writes — write: each Space object is an IfcSpace aggregated under its storey (not contained in it), with its volume's meshes when shown, else a prism from its floor up by its height; LongName is its name; `InteriorOrExteriorSpace` `.INTERNAL.` in IFC2X3, `SpaceType` `.SPACE.` in IFC4 and IFC4X3; ElevationWithFlooring from its floor elevation. Read: spaces are left out and counted (`skipped.space`)
- [ ] ⬜ **IfcFurnishingElement, IfcFurniture** — all — Rodeo: — not written: furniture goes into IfcBuildingElementProxy. Read: a furniture element with geometry comes in as a mesh part, unchecked
- [ ] ⬜ **IfcAnnotation, IfcGrid, IfcGridAxis** — all — Rodeo: — not written. Read: a product with geometry comes in as a mesh part whatever its class; no annotation or grid file tried
- [ ] ⬜ **IfcCovering, IfcMember, IfcPlate** (curtain-wall parts) — all — Rodeo: — not written as such (a curtain wall is one IfcCurtainWall). Read: as mesh parts if present
- [ ] ⬜ **MEP elements (IfcDistributionElement and its subclasses, IfcFlowSegment, IfcFlowFitting, IfcFlowTerminal, IfcSanitaryTerminal, IfcLightFixture, IfcAirTerminal)** — all — Rodeo: — not written (proxy at most). Read: mesh parts for any class with geometry, unchecked

### Geometry representations

Reading is web-ifc's: it turns every representation below into triangles, and Rodeo takes the triangles (`web/src/import/ifc.ts`, `GetVertexArray` and `GetIndexArray`), dropping the slivers it can't hold. Writing is Rodeo's.

- [ ] 🟡 **IfcTriangulatedFaceSet (with IfcCartesianPointList3D)** — IFC4, IFC4X3 — Rodeo: reads, writes — write: each object's triangles as one face set over a point list, points to 0.0001 mm, triangles in the order the 3D view draws them, degenerate ones left out; the face set is styled on its item. Read: web-ifc triangulates. Not opened in a BIM tool
- [ ] 🟡 **IfcFaceBasedSurfaceModel (with IfcOpenShell, IfcFace, IfcPolyLoop)** — IFC2X3 — Rodeo: writes — the same triangles as three-point poly loops in faces of one open shell (IFC2X3 has no triangulated face set). Read: web-ifc triangulates
- [ ] 🟡 **IfcPolygonalFaceSet** — IFC4, IFC4X3 — Rodeo: — not written (triangles only). Read: web-ifc gives triangles; no file with one checked
- [ ] 🟡 **SweptSolid (IfcExtrudedAreaSolid, IfcRevolvedAreaSolid, IfcSweptDiskSolid)** — all — Rodeo: reads — read: web-ifc triangulates the swept body; Rodeo keeps the triangles. Not written (faces only). Not checked on a foreign file
- [ ] 🟡 **Brep (IfcFacetedBrep, IfcFacetedBrepWithVoids)** — all — Rodeo: reads — read: web-ifc triangulates; not written
- [ ] 🟠 **AdvancedBrep (IfcAdvancedBrep and its surfaces)** — IFC4, IFC4X3 — Rodeo: reads — read: whatever web-ifc makes of it; no file checked; not written
- [ ] 🟠 **CSG (IfcCsgSolid, IfcBooleanResult, IfcBooleanClippingResult)** — all — Rodeo: reads — read: web-ifc cuts the solids; Rodeo gets the triangles. No file checked. Not written
- [ ] 🟡 **MappedItem (IfcMappedItem, IfcRepresentationMap)** — all — Rodeo: reads — read: web-ifc resolves the instance's map into its own geometry, so each placed copy is its own part. Not written (no maps)
- [ ] ⬜ **Curves and profiles (IfcArbitraryClosedProfileDef, IfcRectangleProfileDef, IfcIndexedPolyCurve, IfcTrimmedCurve, IfcPolyline)** — all — Rodeo: — not read as curves (web-ifc makes them into triangles when they are swept); not written. Rodeo draws no 2D curves from IFC
- [ ] 🟡 **IfcShapeRepresentation and IfcProductDefinitionShape** — all — Rodeo: writes — one `Body` representation of `Tessellation` (IFC4) or `FaceBasedSurfaceModel` (IFC2X3) per object, its items the face sets. Read: web-ifc walks them. Other representation identifiers (Axis, Box, FootPrint) are not written

### Placements

- [ ] 🟡 **IfcLocalPlacement and IfcAxis2Placement3D** — all — Rodeo: reads, writes — write: each storey places at the layer's elevation, each element from its storey's placement (its origin at 0 unless a door or window), and the origin of the whole file at (0, 0, 0). Read: web-ifc applies the chain of placements; Rodeo applies the column-major matrix it gives
- [ ] ⬜ **IfcAxis2Placement2D, IfcCartesianTransformationOperator3D, IfcMappedItem's target** — all — Rodeo: — not written; read through web-ifc only
- [ ] 🟡 **IfcGeometricRepresentationContext and SubContext** — all — Rodeo: writes — one context `Model` in 3D with precision 1E-5, and a `Body` sub-context of model view; read: not used

### Materials, layers and styles

- [ ] 🟡 **IfcStyledItem, IfcSurfaceStyle, IfcSurfaceStyleShading (IFC4, IFC4X3)** — IFC4, IFC4X3 — Rodeo: reads, writes — write: one style per colour and opacity, colour as IfcColourRgb, transparency 1 minus opacity, on the item of each mesh; read: web-ifc reports each piece's colour and Rodeo splits the parts by it
- [ ] 🟡 **IfcSurfaceStyleRendering with IfcPresentationStyleAssignment** — IFC2X3 — Rodeo: writes — the same colour and transparency, with flat shading, in the 2x3 form
- [ ] 🟡 **IfcColourRgb** — all — Rodeo: reads, writes — write: `IFCCOLOURRGB($, r, g, b)` from the mesh colour; the reflectance and the other surface attributes are not written
- [ ] ⬜ **IfcMaterial, IfcMaterialLayer, IfcMaterialLayerSet (and Usage), IfcMaterialConstituent, IfcMaterialProfile** — all — Rodeo: — not written or read; the materials of a Vectorworks or Rodeo object are not carried over. Rodeo's own text says so
- [ ] ⬜ **IfcPresentationLayerAssignment, IfcPresentationLayerWithStyle** — all — Rodeo: — not written or read; Rodeo's design layers become storeys, not presentation layers
- [ ] ⬜ **IfcIndexedColourMap, IfcTextureCoordinate, IfcSurfaceTexture** — all — Rodeo: — not written or read (textures are not carried over)

### Property sets and quantities

Code: `web/src/export/ifc.ts` (`propertySets`, the Space sets); the read side is not in `web/src/import/ifc.ts`, which keeps no properties

- [ ] 🟡 **IfcPropertySet with IfcPropertySingleValue (IfcRelDefinesByProperties)** — all — Rodeo: writes — each record of an object with at least one named field becomes a property set named after the record (`Record` when it has none), one single value per named field: text as IfcLabel, yes or no as IfcBoolean, any number as IfcReal; a field Rodeo can't read as a value is `$`. The sets link to the element. Read: not read; the import guide says so
- [ ] 🟡 **Pset_SpaceCommon** — all — Rodeo: writes — Reference (the number), IsExternal `.F.`, NetPlannedArea (m²) when a proposed area is set
- [ ] 🟡 **Pset_SpaceCoveringRequirements** — all — Rodeo: writes — FloorCovering, WallCovering (the four wall finishes, joined where they differ), CeilingCovering and SkirtingBoardCovering, each only when it has a value
- [ ] 🟡 **Qto_SpaceBaseQuantities (IfcElementQuantity with IfcQuantityArea, Length, Volume)** — all — Rodeo: writes — NetFloorArea and GrossFloorArea (m²), NetPerimeter and GrossPerimeter (mm), NetVolume and GrossVolume (m³), Height (mm); the formula is `$` in IFC4 and absent in IFC2X3
- [ ] ⬜ **Quantities for elements other than spaces (Qto_WallBaseQuantities, Qto_SlabBaseQuantities, …)** — all — Rodeo: — not written; Rodeo's element quantities (length, area, volume in the record data) stay in Rodeo
- [ ] ⬜ **IfcPropertyEnumeratedValue, IfcPropertyListValue, IfcPropertyBoundedValue, IfcPropertyTableValue, IfcComplexProperty** — all — Rodeo: — not written (a record's values are single values only); not read
- [ ] ⬜ **Reading property sets of a file (any type)** — all — Rodeo: — not read: the import keeps geometry only. `web/src/import/building.ts` has a type for named property sets that an IFC reader could fill; nothing fills it from IFC
- [ ] 🟡 **Units (IfcUnitAssignment, IfcSIUnit)** — all — Rodeo: writes — length in millimetres (`.MILLI.` metre), area in square metres, volume in cubic metres, plane angle in radians; no conversion-based units. Read: web-ifc's geometry is taken as metres, y up (`web/src/import/ifc.ts` says so); Rodeo does not read the file's unit assignment, and whether web-ifc applies a file's own length prefix is not checked

### Classification and georeferencing

- [ ] ⬜ **IfcClassification, IfcClassificationReference, IfcRelAssociatesClassification** — all — Rodeo: — not written or read
- [ ] ⬜ **IfcMapConversion, IfcProjectedCRS** — IFC4, IFC4X3 — Rodeo: — not written or read; the file's origin is (0, 0, 0) and no coordinate system is named
- [ ] ⬜ **IfcSite RefLatitude, RefLongitude, RefElevation, LandTitleNumber** — all — Rodeo: — written as `$` or not at all; not read

### Types and relations

- [ ] ⬜ **IfcWallType, IfcSlabType, IfcDoorType, IfcWindowType, IfcColumnType, IfcBeamType, IfcStairType, IfcRoofType and IfcTypeProduct** — all — Rodeo: — not written: a plug-in name goes into ObjectType on each element; the type objects and IfcRelDefinesByType are not made. Read: not used
- [ ] ⬜ **IfcRelAssociatesMaterial, IfcRelAssignsToGroup, IfcRelConnectsElements, IfcRelSpaceBoundary, IfcRelDefinesByType** — all — Rodeo: — not written or read
- [ ] 🟡 **IfcRelVoidsElement, IfcRelFillsElement, IfcRelAggregates, IfcRelContainedInSpatialStructure, IfcRelDefinesByProperties** — all — Rodeo: reads, writes — the five relations the writer makes (listed above); read: only the aggregation and containment ones, to find storeys
- [ ] 🟡 **Owner history (IfcOwnerHistory, IfcPerson, IfcOrganization, IfcApplication, IfcPersonAndOrganization)** — IFC2X3 — Rodeo: writes — one person `Rodeo` and one organisation `Rodeo`, application `Rodeo`, on every rooted entity (required in IFC2X3); IFC4 and IFC4X3 write `$` for it
- [ ] 🟡 **GlobalId (22 characters, IFC's base 64)** — all — Rodeo: writes, reads — write: `ifcGuid` turns an object's or layer's UUID into the 22-character compressed form, a random one when it has none; read: not used. The encoding isn't compared with a reference implementation in the check, which compares the value with its own function

### Coordinate frame and unit handling on read

- [ ] 🟡 **Units and up axis on read** — all — Rodeo: reads — `parseIfc` takes web-ifc's geometry as metres, y up (the comment in `web/src/import/ifc.ts`), and the importer treats it so; the import guide says "in the file's own units", which is not checked against a file whose length unit is a prefix other than the base metre

## Open questions

- A file's own length prefix (a millimetre file, a foot file, an IfcConversionBasedUnit) is not read on import. web-ifc gives metres; no file with another unit has been tried. The import guide says "in the file's own units", which needs checking against a real file.
- The import keeps no property sets, types, materials or classifications, so an IFC file that holds only properties (no geometry) brings in nothing. Whether a reader for properties belongs on the import side, next to `web/src/import/building.ts`, is open.
- Openings: the import comment says web-ifc cuts voids into the geometry, and IfcOpeningElement is not read as a part. Whether that holds for every file (openings with their own geometry, IFC2X3 files from other programs) hasn't been checked.
- web-ifc's support for IFC4X1 and IFC4X2 (withdrawn) and for IFC2X2 and older is not recorded here. The version table keeps them unticked because Rodeo has no file of them, not because web-ifc can't read them.
- The GlobalId encoder is not compared with a reference implementation. Its output is only checked against itself.
- The export writes coordinates to 0.0001 mm, and the IfcSpace prism comes from `prismFaces` (a Space with no volume shown). Neither has been opened in a BIM tool; Revit, Archicad and Solibri are the checks still to run.
- Classification of objects by plug-in name (`CLASSES` in `web/src/export/ifc.ts`) matches substrings of the name, so a plug-in named for a window in a wall of another kind would be a window. Whether the names are stable enough is open.

## Next

1. Read a foreign IFC2X3 file and an IFC4 file from buildingSMART's samples through the importer, and fill the import lines for SweptSolid, Brep, Tessellation and MappedItem (🟡) with what web-ifc gives Rodeo on each.
2. Read IfcOpeningElement and the void relation on import, so an opening that web-ifc doesn't cut is seen (IfcOpeningElement and IfcRelVoidsElement lines).
3. Read property sets (IfcPropertySet, IfcPropertySingleValue, IfcRelDefinesByProperties) into the record data on import, the mirror of the export's propertySets (the property sets line and the Pset lines).
4. Read the file's unit assignment and the length prefix on import, and make the frame of the import follow it (the units line and the coordinate frame line).
5. Write IfcMaterial and IfcMaterialLayerSet from the object's material, or name it as left out in the export dialog, so the materials lines leave ⬜.
6. Write IfcWallStandardCase where a wall is a plain wall with a single layer, and IfcStairFlight for a stair's flights (the IfcWall, IfcStair and IfcStairFlight lines).
7. Make a Revit, Archicad or Solibri check of the export (the spatial structure, openings and spaces lines), and record which program opened it.
8. Read the IFC-ZIP and IFC-XML encodings: unzip the member and parse XML or SPF by its content (the IFC-XML and IFC-ZIP lines).
9. Write IfcMapConversion and the site's georeference when a drawing has one (the georeferencing lines).
10. Write IfcPolygonalFaceSet for meshes with polygon faces and check the IFC4 quads (the IfcPolygonalFaceSet line).
