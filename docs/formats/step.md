# STEP (.stp, .step)

STEP is ISO 10303, the international exchange standard for product data. A file is ISO 10303-21 clear text: a `HEADER` section, then a `DATA` section of numbered entity instances (`#12=CARTESIAN_POINT('',(0.,0.,0.));`). Which entities a file may hold is set by its application protocol (AP203, AP214, AP242 here), named in `FILE_SCHEMA`. The standard is published by ISO (paid); the schemas are free from NIST and the CAx-IF. Rodeo reads STEP through OpenCascade (occt-import-js 0.0.23, LGPL-2.1), which turns the B-rep into triangles, so Rodeo decodes only the file's structure, its shape-to-part tree and its colours. It writes STEP itself, for the 3D model (AP214 by default, AP203 and AP242 on request), and writes a STEP file of ACIS solids for OpenCascade to mesh.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.stp`, `.step` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#step-stp-step) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; the structure below is from the code. The protocols are in ISO 10303-21 and the AP schemas (closed) |
| Rodeo code | read: `web/src/import/step.ts`, `web/src/import/stepSplit.ts`, `web/src/import/occt.ts`; write: `web/src/export/step.ts`; STEP for OpenCascade (ACIS solids): `web/src/import/brepStep.ts`, `web/src/import/solids.ts` |
| Checks | `web/src/import/step.check.ts` (Rodeo's own files read back; the public files below; `ACEB10.stp` with `DWG_SAMPLES`), `web/src/import/stepSplit.check.ts`, `web/src/import/brepStep.check.ts`, `web/src/export/step.check.ts` |
| References | open-source survey (`kernels-neutral`, STEP and OpenCASCADE entries); the sources it names: [stepcode/stepcode](https://github.com/stepcode/stepcode) (C, generates readers and writers from the EXPRESS schemas; licence not stated in the survey), [ricosjp/ruststep](https://github.com/ricosjp/ruststep) (Rust, Apache-2.0), [virtualritz/step-p21](https://github.com/virtualritz/step-p21) (Rust Part 21 reader and writer, Apache-2.0), [fougue/mayo](https://github.com/fougue/mayo) (C++ STEP and IGES, BSD-2-Clause), [OCCT DataExchange](https://github.com/Open-Cascade-SAS/OCCT) (TKDESTEP, LGPL-2.1), [41Opty41/xtopen](https://github.com/41Opty41/xtopen) (MIT, AP214 and AP242 writer for Parasolid solids), NIST STEP library and the CAx-IF test files (see VERSIONS.md) |
| Test files | public: the CAx-IF's AS1 assembly saved as AP203 edition 2 (`as1-tu-203.stp`) and as AP214 (`as1-oc-214.stp`), and the other CAx-IF and CAD files occt-import-js ships in its package (`test/testfiles`, installed with npm), read by `step.check.ts`; LibreDWG's public `ACEB10.stp`, a seven-part Inventor assembly, read by `step.check.ts` with `DWG_SAMPLES`; FreeCAD's `as1-ac-214_small.stp` (edition 1, `CONFIG_CONTROL_DESIGN`) read once by hand in the 2026-12-06 version sweep |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| AP203 (configuration controlled design) | `FILE_SCHEMA(('CONFIG_CONTROL_DESIGN'))`; protocol `config_control_design`, 1994 | The base of the three here. Adds the configuration-management entities (PERSON_AND_ORGANIZATION, CC_DESIGN_*, APPROVAL, SECURITY_CLASSIFICATION) and MECHANICAL_CONTEXT, DESIGN_CONTEXT. No colours, no layers, no styled items | VERSIONS.md: import ✅, export ✅. Ledger: 🟡 written by `export/step.ts`; read through OpenCascade: the CAx-IF's AS1 in edition 2 in `step.check.ts` (18 parts, the same names and extents as its AP214 copy), an edition 1 file by hand; not checked per entity |
| AP214 (automotive design) | `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'))`; protocol `automotive_design`, 2000 | Drops the configuration entities of AP203 and adds colours and layers: COLOUR_RGB, FILL_AREA_STYLE, SURFACE_STYLE_USAGE, STYLED_ITEM, PRESENTATION_LAYER_ASSIGNMENT. The default version Rodeo writes | VERSIONS.md: import ✅, export ✅. Ledger: 🟡 default export; colours and layers written; read through OpenCascade: the CAx-IF's AS1 (`step.check.ts`) and Inventor's ACEB10 (`DWG_SAMPLES`) |
| AP242 edition 1 (managed model-based 3D engineering) | `FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'))`; protocol `ap242_managed_model_based_3d_engineering`, 2011 | Same geometry and styling as AP214 in what Rodeo writes; the schema name and protocol differ. PMI, tessellated geometry and validation properties are AP242's additions and none is written | VERSIONS.md: import 🟡, export ✅. Ledger: 🟡 written as AP214 plus its schema name; the one outside AP242 file tried held no shapes, so reading is not shown |

Versions that show up in files but that VERSIONS.md doesn't list, found in the code or the survey:

| Version | Marker in the file | What changes | Ledger |
|---|---|---|---|
| AP203 edition 2 | `FILE_SCHEMA(('CONFIGURATION_CONTROL_3D_DESIGN_ED2_MIM_LF { 1 0 10303 403 1 1 4}'))` (the CAx-IF's `as1-tu-203.stp`) or `AP203_CONFIGURATION_CONTROLLED_3D_DESIGN_OF_MECHANICAL_PARTS_AND_ASSEMBLIES_MIM_LF` (Pro/ENGINEER's `as1_pe_203.stp`); protocol `config_control_design` or `Configuration_control_3d_design_ed2_mim_lf`, 2004 | edition 2 of AP203 (ISO 10303-203:2011) adds colours and layers in the AP214 manner | 🟡 read through OpenCascade; VERSIONS.md counts it under the AP203 row. Not written |
| AP242 editions 2 to 4 | `FILE_SCHEMA` with a later AP242 MIM name (not verified) | unknown: no file seen; the survey says the MIM names differ by edition | ⬜ not seen |
| AP209, AP210, AP219, AP238, IFC2, PDM | schema name in `FILE_SCHEMA` | the other schemas stepcode generates readers for (survey) | ⬜ not written or read by Rodeo |
| ISO 10303-28 XML (.stpx) | XML root element | the same data as XML | ⬜ not read |
| Zipped Part 21 (.stpz) | zip member | Part 21 zipped | ⬜ not read |

## Ledger

Status of every part of a STEP file, from the outside in. "Read" means Rodeo parses the part itself. Most B-rep entities are read by OpenCascade instead: those lines are 🟠 (Rodeo can find them and passes them on, their contents are OpenCascade's) or 🟡 where Rodeo checks the result. "Written" means `export/step.ts` or `brepStep.ts` writes the entity.

### Container and file structure

Code: `web/src/import/stepSplit.ts`, `web/src/export/step.ts`

- [ ] 🟡 **ISO-10303-21 envelope** — all — Rodeo: reads, writes — `ISO-10303-21;` first and `END-ISO-10303-21;` last. The writer writes both; the splitter finds `DATA` and `ENDSEC;`, and expects `END` at the tail. Other markers (`ANCHOR`, `REFERENCE`, `SIGNATURE`) not seen
- [ ] 🟡 **HEADER section** — all — Rodeo: writes, keeps — writes `FILE_DESCRIPTION(('Rodeo 3D model'),'2;1')`, `FILE_NAME` (file name, UTC time, author and organisation `'Rodeo'`), `FILE_SCHEMA` (by version). A split batch keeps the header bytes as they are. The header is not read: OpenCascade reads the schema and units
- [ ] 🟡 **FILE_NAME and FILE_DESCRIPTION fields** — all — Rodeo: writes — the time stamp is the write time, UTC, to the second; author, organisation, preprocessor version and originating system are fixed text; `FILE_POPULATION` and `FILE_SCHEMA` extras not written
- [ ] 🟡 **DATA section and entity instances** — all — Rodeo: reads (`stepSplit.ts`), writes — the splitter parses `#n=`, simple and complex instances, `'...'` strings (`''` escapes), `/* */` comments and bracketed lists; it keeps which ids each entity refers to. Attributes are not parsed; the writer numbers instances in order
- [ ] 🟡 **Complex entity instances `#n=(A() B() C())`** — all — Rodeo: writes, reads (for the splitter only) — the writer uses them for geometric context (GEOMETRIC_REPRESENTATION_CONTEXT, REPRESENTATION_CONTEXT, UNCERTAINTY, GLOBAL_UNIT_ASSIGNED) and for rational B-splines in `brepStep.ts`
- [ ] 🟡 **Strings** — all — Rodeo: writes, reads (splitter) — `'...'` with `''` escapes; `stepString` (in `export/ifc.ts`) writes them, and `\X2\...\X0\` Unicode escapes are emitted for non-ASCII names. Reading the text is OpenCascade's
- [ ] 🟡 **Enumerations and derived values** — all — Rodeo: writes — `.T.`, `.F.`, `.UNSPECIFIED.`, `.MILLI.`, `.METRE.`, `.NOT_KNOWN.`, `.AHEAD.`; `$` (unset) and `*` (derived, in ORIENTED_EDGE). Reading is OpenCascade's
- [ ] 🟡 **Reals** — all — Rodeo: writes — always with a point, exponents as `E`; `export/step.ts` rounds to a millionth, `brepStep.ts` writes the value as given (`1.E-06`, `1.E-04`)
- [ ] 🟠 **Comments and nested lists in DATA** — all — Rodeo: reads (skipped) — the splitter steps over `/* ... */` and tracks list depth; their content is not used
- [ ] ⬜ **Part 21 zipped form (.stpz)** — all — Rodeo: — the file name check takes only `.stp` and `.step`; zip member not opened (survey: zipped Part 21 exists)
- [ ] ⬜ **Part 28 XML form (.stpx)** — all — Rodeo: — ISO 10303-28 XML; not read or written (survey: closed standard)

### Application protocols

Code: `web/src/export/step.ts` (`SCHEMA`, `PROTOCOL`), `web/src/convert/versions.ts`

- [ ] 🟡 **AP203 configuration-controlled design** — 1994 — Rodeo: writes — geometry plus configuration entities; no colours, no layers (left out by design). Read by OpenCascade
- [ ] 🟡 **AP214 automotive design** — 2000 — Rodeo: writes (default) — geometry, colours (STYLED_ITEM), layers (PRESENTATION_LAYER_ASSIGNMENT). Read by OpenCascade
- [ ] 🟡 **AP242 managed model-based 3D engineering** — 2011 protocol — Rodeo: writes — AP214 content under the AP242 schema name; no PMI, no tessellated geometry
- [ ] ⬜ **AP209 (FEM), AP210 (electronics), AP219 (documents), AP238 (STEP-NC), PDM schemas** — — Rodeo: — listed by the survey as generated by stepcode; no file seen, not read or written
- [ ] ⬜ **AP242 PMI (dimensions, tolerances, datums)** — AP242 — Rodeo: — DIMENSIONAL_SIZE, DIMENSIONAL_LOCATION, GEOMETRIC_TOLERANCE and its kinds, DATUM, DATUM_FEATURE, SHAPE_ASPECT, the annotation presentation; not read or written. OpenCascade's XCAF reader may hold some of it (not checked)
- [ ] ⬜ **AP242 validation properties** — AP242 — Rodeo: — PROPERTY_DEFINITION, PROPERTY_DEFINITION_REPRESENTATION, VALIDATION_PROPERTY and their representations; not read or written

### Product structure (assemblies)

Code: `web/src/export/step.ts` (product entities), `web/src/import/step.ts` (`collect`, `holdsParts`)

- [ ] 🟡 **PRODUCT, PRODUCT_CONTEXT, MECHANICAL_CONTEXT, PRODUCT_RELATED_PRODUCT_CATEGORY** — all — Rodeo: writes — one product per file, named after the drawing (`part`, or `detail` for AP203); the product's name is the file's title
- [ ] 🟡 **PRODUCT_DEFINITION_FORMATION (_WITH_SPECIFIED_SOURCE), PRODUCT_DEFINITION, PRODUCT_DEFINITION_CONTEXT, DESIGN_CONTEXT** — all — Rodeo: writes — one definition with the `design` context; AP203 uses the specified-source form with `.NOT_KNOWN.`
- [ ] 🟡 **PRODUCT_DEFINITION_SHAPE, SHAPE_DEFINITION_REPRESENTATION, SHAPE_REPRESENTATION** — all — Rodeo: writes, reads (tree) — the shape representation holds the frame `AXIS2_PLACEMENT_3D` at the origin; the read side makes each assembly node a group named after it and each leaf a part named after its shape (checked by `step.check.ts` on the seven-part assembly: the group is named `EBC-10.iam (LevelofDetail1)`)
- [ ] 🟠 **NEXT_ASSEMBLY_USAGE_OCCURRENCE, PRODUCT_DEFINITION_RELATIONSHIP, CONTEXT_DEPENDENT_SHAPE_REPRESENTATION, ITEM_DEFINED_TRANSFORMATION** — AP214, AP242 — Rodeo: — placements of instances: Rodeo passes the file to OpenCascade, which applies them; Rodeo doesn't read them, and whether every placement comes through is not checked
- [ ] ⬜ **External references (a part's file named by its link)** — all — Rodeo: — a reference to another file's product (EXTERNALLY_DEFINED_*, DOCUMENT_FILE) is not followed; only the file given is read
- [ ] ⬜ **Configurations and design variants (AP203 configuration tables)** — AP203 — Rodeo: — not read; AP203 writing keeps only the configuration-management entities of one design

### Shape representation, units and frame

Code: `web/src/import/step.ts` (`readShapes`, frame), `web/src/export/step.ts`, `web/src/import/brepStep.ts`

- [ ] 🟡 **SHAPE_REPRESENTATION, ADVANCED_BREP_SHAPE_REPRESENTATION, MANIFOLD_SURFACE_SHAPE_REPRESENTATION, SHAPE_REPRESENTATION_RELATIONSHIP** — all — Rodeo: writes — solids in the advanced form, open shells in the manifold-surface form, each linked to the root with the frame. Reading: OpenCascade
- [ ] 🟡 **GEOMETRIC_REPRESENTATION_CONTEXT(3), GLOBAL_UNIT_ASSIGNED_CONTEXT, GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT, REPRESENTATION_CONTEXT** — all — Rodeo: writes — 3D context, uncertainty 1.E-04 (export) or 1.E-06 (ACIS to STEP for meshing), units millimetre, radian, steradian. The read side does not read the units: `step.ts` gives every STEP file as millimetres whatever the file says (OpenCascade converts)
- [ ] 🟡 **LENGTH_UNIT, PLANE_ANGLE_UNIT, SOLID_ANGLE_UNIT, SI_UNIT** — all — Rodeo: writes — SI units only (`.MILLI.` `.METRE.`). Read: not read by Rodeo; the frame is assumed millimetres (`{ mm: 1, yUp: false }`)
- [ ] ⬜ **CONVERSION_BASED_UNIT, LENGTH_MEASURE_WITH_UNIT in other units (inch, foot)** — all — Rodeo: — a file in inches is converted by OpenCascade (not checked against an inch file here)
- [ ] 🟡 **Frame: AXIS2_PLACEMENT_3D, CARTESIAN_POINT, DIRECTION** — all — Rodeo: writes — origin, z direction (0,0,1), x direction (1,0,0). Read: the file's own frame is not read; the import is z up by assumption (`step.ts`)
- [ ] 🟡 **UNCERTAINTY_MEASURE_WITH_UNIT** — all — Rodeo: writes — `distance_accuracy_value` (confusion accuracy)

### Geometry: curves

Code: `web/src/import/brepStep.ts` (`curveOf`), `web/src/export/step.ts`

- [ ] 🟡 **LINE with VECTOR** — all — Rodeo: writes — edges of exported bodies, straight edges of ACIS curve-less edges; the VECTOR carries a unit magnitude as the writer's edge length
- [ ] 🟡 **CIRCLE** — all — Rodeo: writes (`brepStep.ts`, ACIS ellipses of ratio 1) — placement along the ellipse's normal, radius from the major axis
- [ ] 🟡 **ELLIPSE** — all — Rodeo: writes (`brepStep.ts`) — semi-axes from the ellipse's major vector and ratio; a negative ratio runs the curve the other way (`flip`)
- [ ] 🟡 **B_SPLINE_CURVE_WITH_KNOTS** — all — Rodeo: writes (`brepStep.ts`) — the ACIS knot vector is completed to count + degree + 1 knots and written as distinct knots with multiplicities. The ACIS reader never produces a spline curve (see ACIS page), so this path is used only by other readers that do
- [ ] 🟡 **RATIONAL_B_SPLINE_CURVE (complex form)** — all — Rodeo: writes (`brepStep.ts`) — weights from the curve; checked by `brepStep.check.ts` only through the surfaces it makes
- [ ] ⬜ **POLYLINE, COMPOSITE_CURVE, TRIMMED_CURVE, CONIC variants (HYPERBOLA, PARABOLA), OFFSET_CURVE_3D, SURFACE_CURVE, SEAM_CURVE, INTERSECTION_CURVE, B_SPLINE_CURVE (unknots)** — all — Rodeo: — listed in AP203 and AP214 (EXPRESS). Not written. OpenCascade reads most of them, not checked here
- [ ] ⬜ **Pcurves (PCURVE, DEFINITIONAL_REPRESENTATION, 2D curves)** — all — Rodeo: — the parameter-space curves of a face's edges; not written, not read

### Geometry: surfaces

Code: `web/src/import/brepStep.ts` (`surfaceOf`), `web/src/export/step.ts`

- [ ] 🟡 **PLANE** — all — Rodeo: writes — exported faces (planar by construction) and ACIS plane surfaces: origin and normal from an AXIS2_PLACEMENT_3D
- [ ] 🟡 **CYLINDRICAL_SURFACE** — all — Rodeo: writes (`brepStep.ts`) — circular ACIS cones with zero sine of the half-angle; a negative cosHalf or ratio flips the normal
- [ ] 🟡 **CONICAL_SURFACE** — all — Rodeo: writes (`brepStep.ts`) — circular cones only; the axis turns toward the side the cone opens to. Elliptical cones return no surface and their faces are left out (counted in `skipped`)
- [ ] 🟡 **SPHERICAL_SURFACE** — all — Rodeo: writes (`brepStep.ts`) — radius written as its absolute value; a negative radius reverses the normal. A sphere face with no loops is meshed by Rodeo as a parametric grid, not written
- [ ] 🟡 **TOROIDAL_SURFACE** — all — Rodeo: writes (`brepStep.ts`) — major and minor radii absolute; a negative minor radius reverses the normal. A torus face with no loops is meshed as a grid
- [ ] 🟡 **SURFACE_OF_LINEAR_EXTRUSION (of an ELLIPSE)** — all — Rodeo: writes (`brepStep.ts`) — elliptical cylinders, as the ellipse swept along the axis
- [ ] 🟡 **B_SPLINE_SURFACE_WITH_KNOTS and RATIONAL_B_SPLINE_SURFACE** — all — Rodeo: writes (`brepStep.ts`) — control grid row by row, knots as distinct values with multiplicities, unit sign. Not produced by the ACIS reader (spline surfaces are left unknown there)
- [ ] ⬜ **SURFACE_OF_REVOLUTION, OFFSET_SURFACE, DEGENERATE_TOROIDAL_SURFACE, CURVE_BOUNDED_SURFACE, RECTANGULAR_COMPOSITE_SURFACE, SURFACE_OF_LINEAR_EXTRUSION (general)** — all — Rodeo: — not written. Revolved and offset surfaces come into Rodeo only as the 3D view's flat facets
- [ ] ⬜ **Elliptical cone (no STEP form)** — all — Rodeo: — written as nothing (`brepStep.ts` returns null); the face is left out of the mesh and counted as skipped

### Geometry: topology and B-rep entities

Code: `web/src/export/step.ts` (`faceOf`, `edgeOf`, `vertexOf`), `web/src/import/brepStep.ts` (`loopOf`, `faceOf`, shells), `web/src/import/stepSplit.ts` (`ITEMS`)

- [ ] 🟡 **CARTESIAN_POINT** — all — Rodeo: writes — vertices and surface origins; the point of each vertex is shared by exact coordinates in `brepStep.ts`
- [ ] 🟡 **VERTEX_POINT** — all — Rodeo: writes — one per vertex, shared by the edges that meet there
- [ ] 🟡 **EDGE_CURVE** — all — Rodeo: writes — once per edge (shared by the two faces that use it), with its two vertices, its curve and a same-sense flag. In `export/step.ts` the curve is always a LINE
- [ ] 🟡 **ORIENTED_EDGE** — all — Rodeo: writes — `*,*` for the edge and its orientation, one per coedge of a loop
- [ ] 🟡 **EDGE_LOOP** — all — Rodeo: writes — the ordered coedges of a loop
- [ ] 🟡 **VERTEX_LOOP** — AP214 — Rodeo: writes (`brepStep.ts`) — a loop of a cone's apex (an edge with no curve)
- [ ] 🟡 **FACE_OUTER_BOUND** — all — Rodeo: writes (`export/step.ts`) — the outer loop of a planar face
- [ ] 🟡 **FACE_BOUND** — all — Rodeo: writes (`brepStep.ts`) — inner loops (holes) and vertex loops
- [ ] 🟡 **ADVANCED_FACE** — all — Rodeo: writes — bounds, surface, same-sense flag: the face's outward normal against the surface's normal times the face's reversed flag
- [ ] 🟡 **CLOSED_SHELL** — all — Rodeo: writes — a body whose every edge is shared by two faces (export: every edge shared by two faces running opposite ways); the first closed shell is the outer shell
- [ ] 🟡 **OPEN_SHELL** — all — Rodeo: writes — a body that doesn't close (exported as a surface model)
- [ ] 🟡 **ORIENTED_CLOSED_SHELL** — all — Rodeo: writes (`brepStep.ts`) — the void shells of a BREP_WITH_VOIDS
- [ ] 🟡 **MANIFOLD_SOLID_BREP** — all — Rodeo: writes — a closed body, named as the object (or `body n` for ACIS solids)
- [ ] 🟡 **BREP_WITH_VOIDS** — all — Rodeo: writes (`brepStep.ts`) — an ACIS solid with inner shells
- [ ] 🟡 **SHELL_BASED_SURFACE_MODEL** — all — Rodeo: writes — open bodies, named as the object
- [ ] 🟠 **FACETED_BREP, TRIANGULATED_FACE_SET, TESSELLATED_SOLID, TESSELLATED_SHELL, GEOMETRIC_SET** — AP203 (faceted), AP242 (tessellated) — Rodeo: — `stepSplit.ts` knows them as bodies that must stay whole in one batch; OpenCascade reads them; none is written
- [ ] 🟠 **Tessellated geometry (COORDINATES_LIST, TRIANGULATED_FACE, COMPLEX_TRIANGULATED_FACE, TESSELLATED entities)** — AP242 — Rodeo: — not read by Rodeo or written; the batch splitter's list above is the only trace
- [ ] 🟡 **B-rep to triangles (through OpenCascade)** — all — Rodeo: reads — `readStep` meshes every shape at 0.001 of its average bounding box and 0.25 rad (about 14 degrees); triangles are checked for degeneracy (`bad face` counted in `skipped`). Which entities OpenCascade fails on is not measured per type

### Colours, styles, layers, names

Code: `web/src/export/step.ts` (`styleOf`), `web/src/import/step.ts` (`rgb`, `partsOf`)

- [ ] 🟡 **COLOUR_RGB, FILL_AREA_STYLE_COLOUR, FILL_AREA_STYLE, SURFACE_STYLE_FILL_AREA, SURFACE_SIDE_STYLE, SURFACE_STYLE_USAGE, PRESENTATION_STYLE_ASSIGNMENT** — AP214, AP242 — Rodeo: writes — one style per colour, made once. Surfaces are `.BOTH.`; a body takes the colour most of its faces have
- [ ] 🟡 **STYLED_ITEM and MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION** — AP214, AP242 — Rodeo: writes — each body styled, and each face of another colour styled on its own; the presentation representation holds them all
- [ ] 🟡 **Face colour on import** — all — Rodeo: reads — OpenCascade gives each face's colour (0 to 1) where the file has one; `partsOf` splits a shape's triangles into one part per colour, a face without one taking the shape's colour, else none. "Colours mostly don't come through" for CAD parts (see the CAD pages)
- [ ] ⬜ **Other styles (CURVE_STYLE, POINT_STYLE, TEXT_STYLE, SURFACE_STYLE_RENDERING, SURFACE_STYLE_TRANSPARENT, DRAUGHTING entities, COLOUR_SPECIFICATION variants)** — all — Rodeo: — not written; not read by Rodeo
- [ ] 🟡 **PRESENTATION_LAYER_ASSIGNMENT (layers)** — AP214, AP242 — Rodeo: writes — each layer of the model is a presentation layer holding its bodies. Read: not read by Rodeo; import groups by assembly node, not by layer (an open question below)
- [ ] 🟡 **Names (PRODUCT id and name, the body's name, group names)** — all — Rodeo: writes, reads — written as `stepString` of the title or the object's name; read from OpenCascade's node names (an assembly node's name is its group, a shape's name its part)
- [ ] ⬜ **Layer and class assignments on import** — all — Rodeo: — a STEP file's layers do not become Rodeo classes on import (the import lands in the active layer)

### PMI, validation, annotation

- [ ] ⬜ **Presentation of annotation (ANNOTATION_PLANE, DRAUGHTING_MODEL, DRAUGHTING_CALLOUT, TEXT_LITERAL, ANNOTATION_OCCURRENCE)** — AP214, AP242 — Rodeo: — not read or written
- [ ] ⬜ **Measure and units of measure (MEASURE_REPRESENTATION_ITEM, LENGTH_MEASURE, PLANE_ANGLE_MEASURE)** — all — Rodeo: — values only in the uncertainty entity and the accuracy written; not read
- [ ] ⬜ **Mass, volume and centre properties (MASS_PROPERTY, VOLUME_MEASURE)** — AP242 — Rodeo: — not written or read

### Import pipeline (what Rodeo does with a file)

Code: `web/src/import/step.ts`, `web/src/import/stepSplit.ts`, `web/src/import/occt.ts`

- [ ] 🟡 **Batching a big file** — all — Rodeo: reads — a file over 12 MB (`BATCH_BYTES`) is cut into batches of its solids and shells (`splitStepBytes`); each batch keeps the header, the skeleton (every entity no solid or shell reaches) and its solids' closures; a reference to a missing solid is dropped from a list, or the entity that holds it is dropped. Checked on 24 boxes (`stepSplit.check.ts`); not checked on a file of a gigabyte
- [ ] 🟡 **Fresh OpenCascade per batch** — all — Rodeo: reads — OpenCascade's memory (2 GB) never returns, and past about 25 MB of STEP text it returns empty meshes; each batch is read by a new instance (`load()`). A batch OpenCascade throws on is counted as `unread part`; a single-file failure is the refusal
- [ ] 🟡 **Tree and merge** — all — Rodeo: reads — each assembly node that holds parts is a group named after it; a leaf's meshes are parts named after the shape; batches' groups are merged by name
- [ ] 🟡 **Refusal** — all — Rodeo: reads — no shapes at all is refused with "no shapes could be read from this STEP file"; a file of wires only is refused the same way (see the guide)

### Export pipeline (what Rodeo writes)

Code: `web/src/export/step.ts`, `web/src/export/bodies.ts` (`objectBodies`, `closes`, `facePlane`)

- [ ] 🟡 **Planar faces only** — all — Rodeo: writes — the 3D view's triangles are merged back into the flat faces they were cut from (`core/faces3d.ts`); a curved object is written as its flat facets. Curved surfaces (cylinders, cones, spheres, splines) are not written from the model. This is the main gap
- [ ] 🟡 **Bodies** — all — Rodeo: writes — a closed body becomes a MANIFOLD_SOLID_BREP; the rest a SHELL_BASED_SURFACE_MODEL; with Export Solid as Trimmed Surfaces every face is a body of its own. Points and edges are written once per body
- [ ] 🟡 **Streaming output** — all — Rodeo: writes — the file is written in parts (`PartsWriter`), so a building's file can be gigabytes
- [ ] 🟡 **Version picked on export** — all — Rodeo: writes — `--as` (`ap203`, `ap214`, `ap242`), AP214 default; schema and protocol per version

## Open questions

- **Protocol years.** Answered: the year in APPLICATION_PROTOCOL_DEFINITION is whatever the writer puts, not the edition's date. AP214 files carry 1998 (CoCreate), 2000 (OpenCascade, so FreeCAD, and Rodeo's writer), 2001 (I-DEAS, CATIA V5, Inventor 2013), 2009 (Inventor 2019 through ST-Developer) and 2010 (NX 8); the AP203 edition 2 files carry 2004. OpenCascade reads them all alike. VERSIONS.md's year column is the edition's publication (ISO 10303-214:2001, AP242 edition 1 in 2014), so both stay as they are.
- **AP242 edition.** The schema string `AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }` gives no edition number. The editions are told apart by the MIM name or by the OID, not checked.
- **VERSIONS.md ticks and the ledger.** VERSIONS.md ticks STEP AP203 and AP214 import as ✅ on the CAx-IF files `step.check.ts` reads. The ledger can't show every byte of those files is decoded: Rodeo reads them through OpenCascade and checks the parts, names and extents, not every entity. The ledger keeps those lines at 🟡. The Pro/ENGINEER AS1 file (`as1_pe_203.stp`) declares inches for numbers that look like millimetres, so it comes in 25.4 times the size of the other AS1 copies; Rodeo follows the file.
- **Layers on import.** The writer makes presentation layers, and the file's layers are not read on import. Whether OpenCascade gives them (the XCAF layer tool) is not checked here.
- **Placements.** Whether OpenCascade applies every NEXT_ASSEMBLY_USAGE_OCCURRENCE placement in the seven-part assembly check (`ACEB10`) is checked by the part count and extents only.
- **OpenCascade limits.** The 25 MB text ceiling and the 12 MB batch size come from measurement, not from a spec (commit b1afdb58 and the guide); the 250,000-triangle cap is applied by the caller, not in `step.ts`.
- **Non-planar export.** The 3D view's curved solids are exported flat-faceted, so an exported cylinder has as many faces as facets. Whether CAD programs take this is untested (the guide says it has not been opened in a commercial CAD program).

## Next

1. Write curved surfaces from the model (CYLINDRICAL_SURFACE, CONICAL_SURFACE, SPHERICAL_SURFACE, TOROIDAL_SURFACE, B_SPLINE_SURFACE_WITH_KNOTS) in `export/step.ts`, reusing `brepStep.ts`'s surface writers, so exported solids keep their curves. Moves the flat-faceting gap in the export pipeline to 🟡 across the curve and surface lines.
2. Read the frame and units in `step.ts` (SI_UNIT, LENGTH_UNIT with CONVERSION_BASED_UNIT, AXIS2_PLACEMENT_3D of the shape representation) and check them against an inch file and a z-up file. Moves the unit and frame lines to ✅ or 🟡 with the cases named.
3. Read PRESENTATION_LAYER_ASSIGNMENT on import into classes, and test whether OpenCascade already gives layers. Moves the layer lines.
4. Record which entity families each CAx-IF test file `step.check.ts` reads holds (AS1 in AP203 edition 2 and AP214 so far), and add an AP242 one. Moves the AP lines and the B-rep lines from 🟠 to 🟡.
5. Read STYLED_ITEM colours directly, and compare with OpenCascade's face colours on the CAx-IF colour files. Moves the colour lines.
6. Add an assembly check with placements (NEXT_ASSEMBLY_USAGE_OCCURRENCE with ITEM_DEFINED_TRANSFORMATION) and compare the part positions with the file. Moves the placement line from 🟠.
7. AP242 tessellated geometry (TRIANGULATED_FACE_SET, COMPLEX_TRIANGULATED_FACE) in a read check, since they come in CAD exports that carry no B-rep. Moves the tessellated lines from 🟠.
8. Read PMI (DIMENSIONAL_*, GEOMETRIC_TOLERANCE, DATUM) into annotations, using the AP242 MIM names. Moves the PMI lines from ⬜.
9. Support Part 21 zipped (.stpz) on import by unzipping, and say the header's schema in the import message. Moves the `.stpz` line.
