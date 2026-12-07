# STEP (.stp, .step)

STEP is ISO 10303, the international exchange standard for product data. A file is ISO 10303-21 clear text: a `HEADER` section, then a `DATA` section of numbered entity instances (`#12=CARTESIAN_POINT('',(0.,0.,0.));`). Which entities a file may hold is set by its application protocol (AP203, AP214, AP242 here), named in `FILE_SCHEMA`. The standard is published by ISO (paid); the schemas are free from NIST and the CAx-IF. Rodeo reads STEP through OpenCascade (occt-import-js 0.0.23, LGPL-2.1), which turns the B-rep into triangles, so Rodeo decodes only the file's structure, its shape-to-part tree and its colours. It writes STEP itself, for the 3D model (AP214 by default, AP203 and AP242 on request), and writes a STEP file of ACIS solids for OpenCascade to mesh.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.stp`, `.step` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#step-stp-step) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; the structure below is from the code. The protocols are in ISO 10303-21 and the AP schemas (closed) |
| Rodeo code | read: `web/src/import/step.ts`, `web/src/import/stepSplit.ts`, `web/src/import/stepLayers.ts` (layers, read from the text), `web/src/import/stepAssembly.ts` (placements, read from the text), `web/src/import/occt.ts`; write: `web/src/export/step.ts`; STEP for OpenCascade (ACIS solids): `web/src/import/brepStep.ts`, `web/src/import/solids.ts` |
| Checks | `web/src/import/step.check.ts` (layers: a writer file on two layers, headback.stp on layer 030, every AS1 part on 256 (AP214 and AP203 edition 2); placements: the planar solids' centres of eight CAx-IF files against occt, and the single parts' x and y; a hand-made MAPPED_ITEM against occt; the .stpZ (gzip) and .stpz (zip) containers, their refusals, and the header's schema (`STEPZ_SAMPLES` for public files); Rodeo's own files read back; the public files below; `ACEB10.stp` with `DWG_SAMPLES`; the unit and frame cases from occt-import-js's cube-units files and the generated frame files), `web/src/import/stepSplit.check.ts`, `web/src/import/brepStep.check.ts`, `web/src/export/step.check.ts`, `web/src/import/stepColours.check.ts` (the colour chain read straight from the text, the sRGB encode, and the CAx-IF and AP242 colour files, with `STEP_SAMPLES`) |
| References | open-source survey (`kernels-neutral`, STEP and OpenCASCADE entries); the sources it names: [stepcode/stepcode](https://github.com/stepcode/stepcode) (C, generates readers and writers from the EXPRESS schemas; licence not stated in the survey), [ricosjp/ruststep](https://github.com/ricosjp/ruststep) (Rust, Apache-2.0), [virtualritz/step-p21](https://github.com/virtualritz/step-p21) (Rust Part 21 reader and writer, Apache-2.0), [fougue/mayo](https://github.com/fougue/mayo) (C++ STEP and IGES, BSD-2-Clause), [OCCT DataExchange](https://github.com/Open-Cascade-SAS/OCCT) (TKDESTEP, LGPL-2.1), [41Opty41/xtopen](https://github.com/41Opty41/xtopen) (MIT, AP214 and AP242 writer for Parasolid solids), NIST STEP library and the CAx-IF test files (see VERSIONS.md) |
| Test files | public: the CAx-IF's AS1 assembly saved as AP203 edition 2 (`as1-tu-203.stp`) and as AP214 (`as1-oc-214.stp`), and the other CAx-IF and CAD files occt-import-js ships in its package (`test/testfiles`, installed with npm), read by `step.check.ts` and `stepColours.check.ts`; LibreDWG's public `ACEB10.stp`, a seven-part Inventor assembly, read by `step.check.ts` with `DWG_SAMPLES`; FreeCAD's `as1-ac-214_small.stp` (edition 1, `CONFIG_CONTROL_DESIGN`) read once by hand in the 2026-12-06 version sweep; the AP242 file `inkbox-all-screen-keyboard-lidLeft.step` (MIT, InkboxSoftware/all-screen-keyboard, 121,763 bytes, AP242 managed model-based 3D engineering with B-rep and 5 styled items), read by `stepColours.check.ts` with `STEP_SAMPLES`; the public gzipped STEMFIE beam `Beam-AGD-TSH-SYM-BU03x02x01.stpz` (a gzip file despite its name; FreeCAD / OCC 7.4 writer, AP214; STEMFIE repository, no licence stated, used for a local read check only, not committed), read by `step.check.ts` with `STEPZ_SAMPLES`; generated here by OCP (OpenCascade's Python binding) in the venv: `step/generated/box-mm-ap214.stp`, `box-mm-ap203.stp`, `frame-rotated-root.stp`, `frame-moved-root.stp` (the same 1000 x 2000 x 3000 mm box, the last two with their root frame turned or moved) |
| Last swept | 2026-12-07 against `6a536d5c` |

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
| Zipped Part 21 (.stpz) | zip member | Part 21 zipped | 🟡 read: a zip holding one .stp or .step member (the zip is built in `step.check.ts`; no public zip .stpz found, see Open questions) |
| Gzipped Part 21 (.stpZ) | gzip file (1f 8b) | Part 21 gzipped | 🟡 read: STEMFIE's beam (AP214, FreeCAD / OCC 7.4), 10,720 triangles |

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
- [ ] 🟡 **FILE_SCHEMA in the header** — all — Rodeo: reads — `schemaNote` (step.ts) puts the schema and the protocol it stands for in the read's warnings: AP203, AP203 edition 2, AP214, AP214 CC1, AP242; any other name as the file writes it. Checked on the three writer versions and an unnamed schema. The schema's OID is shown, not decoded (the AP242 editions are not told apart yet)
- [ ] 🟡 **Part 21 zipped form (.stpz) and gzipped (.stpZ)** — all — Rodeo: reads — `stepTextBytes` (step.ts) unzips a zip holding one `.stp` or `.step` member (refused with the reason when it holds none or several) and inflates a gzip file. The public `.stpZ` files of STEMFIE and KiCad's libraries are gzip, not zip (magic 1f 8b): the brief's zip assumption was wrong for them. Read: the STEMFIE beam (gzip, AP214) and a built zip and gzip in `step.check.ts`. Not done: the extension list (`convert/formats.ts`, the planner's) takes only `.stp` and `.step`, so the import refuses the name until `stpz` and `stpZ` are added The import takes `.stpz` and `.stpZ` names (`meshImport.ts`, the Open picker, `convert/formats.ts`); the STEMFIE beam opens in the app (one mesh, 10,720 faces).
- [ ] ⬜ **Part 28 XML form (.stpx)** — all — Rodeo: — ISO 10303-28 XML; not read or written (survey: closed standard)

### Application protocols

Code: `web/src/export/step.ts` (`SCHEMA`, `PROTOCOL`), `web/src/convert/versions.ts`

- [ ] 🟡 **AP203 configuration-controlled design** — 1994 — Rodeo: writes — geometry plus configuration entities; no colours, no layers (left out by design). Read by OpenCascade
- [ ] 🟡 **AP214 automotive design** — 2000 — Rodeo: writes (default) — geometry, colours (STYLED_ITEM), layers (PRESENTATION_LAYER_ASSIGNMENT). Read by OpenCascade
- [ ] 🟡 **AP242 managed model-based 3D engineering** — 2011 protocol — Rodeo: writes — AP214 content under the AP242 schema name; no PMI, no tessellated geometry
- [ ] ⬜ **AP209 (FEM), AP210 (electronics), AP219 (documents), AP238 (STEP-NC), PDM schemas** — — Rodeo: — listed by the survey as generated by stepcode; no file seen, not read or written
- [ ] ⬜ **AP242 PMI (dimensions, tolerances, datums)** — AP242 — Rodeo: — DIMENSIONAL_SIZE, DIMENSIONAL_LOCATION, GEOMETRIC_TOLERANCE and its kinds, DATUM, DATUM_FEATURE, SHAPE_ASPECT, the annotation presentation; not read or written. OpenCascade's XCAF reader may hold some of it (not checked) Census: DIMENSIONAL_SIZE, GEOMETRIC_TOLERANCE and DATUM are absent from the 55-file corpus; SHAPE_ASPECT (45, in as1_pe_203, dm1-pe-214, as1-tu-203, sg1-c5-214, io1-tu-203) is the nearest.
- [ ] ⬜ **AP242 validation properties** — AP242 — Rodeo: — PROPERTY_DEFINITION, PROPERTY_DEFINITION_REPRESENTATION, VALIDATION_PROPERTY and their representations; not read or written

### Product structure (assemblies)

Code: `web/src/export/step.ts` (product entities), `web/src/import/step.ts` (`collect`, `holdsParts`)

- [ ] 🟡 **PRODUCT, PRODUCT_CONTEXT, MECHANICAL_CONTEXT, PRODUCT_RELATED_PRODUCT_CATEGORY** — all — Rodeo: writes — one product per file, named after the drawing (`part`, or `detail` for AP203); the product's name is the file's title
- [ ] 🟡 **PRODUCT_DEFINITION_FORMATION (_WITH_SPECIFIED_SOURCE), PRODUCT_DEFINITION, PRODUCT_DEFINITION_CONTEXT, DESIGN_CONTEXT** — all — Rodeo: writes — one definition with the `design` context; AP203 uses the specified-source form with `.NOT_KNOWN.`
- [ ] 🟡 **PRODUCT_DEFINITION_SHAPE, SHAPE_DEFINITION_REPRESENTATION, SHAPE_REPRESENTATION** — all — Rodeo: writes, reads (tree) — the shape representation holds the frame `AXIS2_PLACEMENT_3D` at the origin; the read side makes each assembly node a group named after it and each leaf a part named after its shape (checked by `step.check.ts` on the seven-part assembly: the group is named `EBC-10.iam (LevelofDetail1)`)
- [ ] 🟡 **NEXT_ASSEMBLY_USAGE_OCCURRENCE, PRODUCT_DEFINITION_RELATIONSHIP, CONTEXT_DEPENDENT_SHAPE_REPRESENTATION, ITEM_DEFINED_TRANSFORMATION** — AP214, AP242 — Rodeo: — occt applies the placements on import. `stepAssembly.ts` reads each usage's ITEM_DEFINED_TRANSFORMATION (the child's frame taken to the parent's) and walks the usages down to every solid's box in millimetres. `step.check.ts` compares centres with occt's parts for every planar solid (a solid whose vertex box is its mesh's box): AS1 as AP214 11 of 11, AS1 as AP203 edition 2 11 of 11, AS1 in inches (`as1_pe_203.stp`) 11 of 11, dm1-oc-214 4 of 4, dm1-id-214 4 of 4, dm1-pe-214 4 of 4, and the s1 single parts' x and y (`s1_pe_214/head_back_prt.stp`, `s1-tu-203/headback.stp`). Curved solids are not compared: a vertex box is smaller than a curved mesh, so its centre is wrong (the screw's vertices stop about 9 mm short of its mesh in y, while its lower y bound agrees with occt exactly; the dm1 bolts and nuts agree in their planar extents). Fixed this round: the length unit comes from the file's GLOBAL_UNIT_ASSIGNED_CONTEXT, so an INCH conversion on a centimetre base is 25.4 mm (dm1-id and dm1-pe were 2.54 times out, the reader's bug). Refused by OCCT, so refused here too: `s1-c5-214.stp` and `s1-tu-203/s1-tu-203.stp` (assemblies with no shapes), `s1_pe_214/foot_asm.stp`. MAPPED_ITEM with REPRESENTATION_MAP: done in `stepAssembly.ts` (the map's origin goes to the item's target, a point goes to target(origin^-1(p))), checked on a hand-made file against occt. None of the 14 MAPPED_ITEMs in the corpus is a body: all sit in DRAUGHTING_MODEL, the drawing's copies of a solid whose body is in the file's own shape representation
- [ ] ⬜ **External references (a part's file named by its link)** — all — Rodeo: — a reference to another file's product (EXTERNALLY_DEFINED_*, DOCUMENT_FILE) is not followed; only the file given is read
- [ ] ⬜ **Configurations and design variants (AP203 configuration tables)** — AP203 — Rodeo: — not read; AP203 writing keeps only the configuration-management entities of one design

### Shape representation, units and frame

Code: `web/src/import/step.ts` (`readShapes`, frame), `web/src/export/step.ts`, `web/src/import/brepStep.ts`

- [ ] 🟡 **SHAPE_REPRESENTATION, ADVANCED_BREP_SHAPE_REPRESENTATION, MANIFOLD_SURFACE_SHAPE_REPRESENTATION, SHAPE_REPRESENTATION_RELATIONSHIP** — all — Rodeo: writes — solids in the advanced form, open shells in the manifold-surface form, each linked to the root with the frame. Reading: OpenCascade
- [ ] 🟡 **GEOMETRIC_REPRESENTATION_CONTEXT(3), GLOBAL_UNIT_ASSIGNED_CONTEXT, GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT, REPRESENTATION_CONTEXT** — all — Rodeo: writes — 3D context, uncertainty 1.E-04 (export) or 1.E-06 (ACIS to STEP for meshing), units millimetre, radian, steradian. The read side does not read the units: `step.ts` gives every STEP file as millimetres whatever the file says (OpenCascade converts)
- [ ] 🟡 **LENGTH_UNIT, PLANE_ANGLE_UNIT, SOLID_ANGLE_UNIT, SI_UNIT** — all — Rodeo: writes — SI units only (`.MILLI.` `.METRE.`). Read: not read by Rodeo; OpenCascade gives millimetres whatever the file's unit, checked on a millimetre file and an inch file (`step.check.ts`)
- [ ] 🟡 **CONVERSION_BASED_UNIT, LENGTH_MEASURE_WITH_UNIT in other units (inch, foot)** — all — Rodeo: reads (through OpenCascade) — OpenCascade applies the conversion factor: an inch file reads at 25.4 mm a unit and a foot file at 304.8 (`step.check.ts`, the cube-units files). The unit's name (INCH, FOOT) is not used, only the factor. Rodeo's own reader does not read units
- [ ] 🟡 **Frame: AXIS2_PLACEMENT_3D, CARTESIAN_POINT, DIRECTION** — all — Rodeo: writes, reads (through OpenCascade) — OpenCascade applies the root frame of the shape representation: a moved origin and a turned Z axis both come through (`step.check.ts`, `frame-moved-root.stp` and `frame-rotated-root.stp`). Rodeo writes z up and takes every file as z up; it does not read the frame itself
- [ ] 🟡 **UNCERTAINTY_MEASURE_WITH_UNIT** — all — Rodeo: writes — `distance_accuracy_value` (confusion accuracy)

### Geometry: curves

Code: `web/src/import/brepStep.ts` (`curveOf`), `web/src/export/step.ts`

- [ ] 🟡 **LINE with VECTOR** — all — Rodeo: writes — edges of exported bodies, straight edges of ACIS curve-less edges; the VECTOR carries a unit magnitude as the writer's edge length
- [ ] 🟡 **CIRCLE** — all — Rodeo: writes (`brepStep.ts`, ACIS ellipses of ratio 1) — placement along the ellipse's normal, radius from the major axis
- [ ] 🟡 **ELLIPSE** — all — Rodeo: writes (`brepStep.ts`) — semi-axes from the ellipse's major vector and ratio; a negative ratio runs the curve the other way (`flip`)
- [ ] 🟡 **B_SPLINE_CURVE_WITH_KNOTS** — all — Rodeo: writes (`brepStep.ts`) — the ACIS knot vector is completed to count + degree + 1 knots and written as distinct knots with multiplicities. The ACIS reader never produces a spline curve (see ACIS page), so this path is used only by other readers that do
- [ ] 🟡 **RATIONAL_B_SPLINE_CURVE (complex form)** — all — Rodeo: writes (`brepStep.ts`) — weights from the curve; checked by `brepStep.check.ts` only through the surfaces it makes
- [ ] ⬜ **POLYLINE, COMPOSITE_CURVE, TRIMMED_CURVE, CONIC variants (HYPERBOLA, PARABOLA), OFFSET_CURVE_3D, SURFACE_CURVE, SEAM_CURVE, INTERSECTION_CURVE, B_SPLINE_CURVE (unknots)** — all — Rodeo: — listed in AP203 and AP214 (EXPRESS). Not written. OpenCascade reads most of them, not checked here Census (55 files): TRIMMED_CURVE (26, in as1_pe_203 and the s1_pe_214 parts), POLYLINE (5, in dm1-id-214, io1-tu-203, io1-cm-214), SURFACE_CURVE (411); OpenCascade reads them, not checked here.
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
- [ ] ⬜ **SURFACE_OF_REVOLUTION, OFFSET_SURFACE, DEGENERATE_TOROIDAL_SURFACE, CURVE_BOUNDED_SURFACE, RECTANGULAR_COMPOSITE_SURFACE, SURFACE_OF_LINEAR_EXTRUSION (general)** — all — Rodeo: — not written. Revolved and offset surfaces come into Rodeo only as the 3D view's flat facets Census (55 files): none of these appears. Seen: CYLINDRICAL_SURFACE (143), SPHERICAL_SURFACE (35, the s1-c5-214 parts), CONICAL_SURFACE (2, conical-surface and sg1-c5-214), TOROIDAL_SURFACE (1, io1-cm-214), B_SPLINE_SURFACE_WITH_KNOTS (231), QUASI_UNIFORM_SURFACE (5, dm1-id-214).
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
- [ ] 🟠 **Tessellated geometry (COORDINATES_LIST, TRIANGULATED_FACE, COMPLEX_TRIANGULATED_FACE, TESSELLATED entities)** — AP242 — Rodeo: — not read by Rodeo or written; the batch splitter's list above is the only trace Census: no TRIANGULATED_FACE, COMPLEX_TRIANGULATED_FACE or TESSELLATED entity in the 55-file corpus.
- [ ] 🟡 **B-rep to triangles (through OpenCascade)** — all — Rodeo: reads — `readStep` meshes every shape at 0.001 of its average bounding box and 0.25 rad (about 14 degrees); triangles are checked for degeneracy (`bad face` counted in `skipped`). Which entities OpenCascade fails on is not measured per type

### Colours, styles, layers, names

Code: `web/src/export/step.ts` (`styleOf`), `web/src/import/step.ts` (`rgb`, `partsOf`)

- [ ] 🟡 **COLOUR_RGB, FILL_AREA_STYLE_COLOUR, FILL_AREA_STYLE, SURFACE_STYLE_FILL_AREA, SURFACE_SIDE_STYLE, SURFACE_STYLE_USAGE, PRESENTATION_STYLE_ASSIGNMENT** — AP214, AP242 — Rodeo: writes — one style per colour, made once. Surfaces are `.BOTH.`; a body takes the colour most of its faces have
- [ ] 🟡 **STYLED_ITEM and MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION** — AP214, AP242 — Rodeo: writes — each body styled, and each face of another colour styled on its own; the presentation representation holds them all
- [ ] 🟡 **Face colour on import** — all — Rodeo: reads — OpenCascade gives each face's colour in linear light (it takes the file's numbers as sRGB and decodes them, so 0.827 comes out as 0.65). `rgb()` in `step.ts` encodes it back to sRGB, so the file's own numbers come out (`stepColours.check.ts` round-trips grey #808080 and brown #a0522d through the writer). `partsOf` splits a shape's triangles into one part per colour, a face without one taking the shape's colour, else none. "Colours mostly don't come through" for CAD parts (see the CAD pages)
- [ ] 🟡 **STYLED_ITEM and OVER_RIDING_STYLED_ITEM read directly (colour chain)** — AP203 edition 2, AP214, AP242 — Rodeo: reads (`stepColours.ts`) — the colour each styled item gives is read from the file's text, following PRESENTATION_STYLE_ASSIGNMENT, SURFACE_STYLE_USAGE, SURFACE_SIDE_STYLE and the fill-area chain to COLOUR_RGB or DRAUGHTING_PRE_DEFINED_COLOUR (also SURFACE_STYLE_RENDERING); complex instances are read, and an override restyles one face. Checked on the nine CAx-IF colour files and the AP242 file: every colour OpenCascade gives a part is one a shape is styled with in the file, and every override shows in OpenCascade's colours. Files whose styled items are not on shapes (curves, text) are not compared
- [ ] ⬜ **Other styles (CURVE_STYLE, POINT_STYLE, TEXT_STYLE, SURFACE_STYLE_TRANSPARENT, DRAUGHTING entities, COLOUR_SPECIFICATION variants)** — all — Rodeo: — not written; not read by Rodeo (SURFACE_STYLE_RENDERING and the pre-defined colour are read by `stepColours.ts`)
- [ ] 🟡 **PRESENTATION_LAYER_ASSIGNMENT (layers)** — AP203 edition 2, AP214, AP242 — Rodeo: writes, reads — each layer of the model is a presentation layer holding its bodies. Read: `stepLayers.ts` reads each layer's name and the solids it holds, from the text (occt-import-js gives no layers: its result has no layer field, though its WebAssembly holds XCAF's layer tool, which the JavaScript doesn't return). A solid's layer comes from the file's assignment; `placedSolidsOf` (stepAssembly.ts) places every solid as the file's usages do, and a mesh takes the layer of the placed solid its centre matches (within 0.5 mm, or 0.5% of its diagonal). Checked: the writer's two bodies on Walls and Roof, headback.stp on layer 030, and every one of the AS1's 18 parts on layer 256 (as1-oc-214, as1-tu-203; the file has five solids on that one layer). Not seen in the app's UI yet: the tags are set, but the Classes panel was not opened. Open: a curved solid's tag depends on its centre match too, and is not separately shown
- [ ] 🟡 **Names (PRODUCT id and name, the body's name, group names)** — all — Rodeo: writes, reads — written as `stepString` of the title or the object's name; read from OpenCascade's node names (an assembly node's name is its group, a shape's name its part)
- [ ] 🟡 **Layer and class assignments on import** — all — Rodeo: reads — a STEP part's layer is its tag, the class it comes in (the layers line above). A mesh is matched to its placed solid by where it sits; else by its product's name or its box (the old rule, kept for files the placement reader can't place)

### PMI, validation, annotation

- [ ] 🟠 **Presentation of annotation (ANNOTATION_PLANE, DRAUGHTING_MODEL, DRAUGHTING_CALLOUT, TEXT_LITERAL, ANNOTATION_OCCURRENCE)** — AP214, AP242 — Rodeo: — not read or written. Located in the occt test corpus: DRAUGHTING_MODEL (15 instances, in as1-tu-203, io1-tu-203, io1-cm-214 and the AP203 edition 2 files mainbodyback and footfront), ANNOTATION_OCCURRENCE (15), TEXT_LITERAL (4, in io1-tu-203 and io1-cm-214)
- [ ] ⬜ **Measure and units of measure (MEASURE_REPRESENTATION_ITEM, LENGTH_MEASURE, PLANE_ANGLE_MEASURE)** — all — Rodeo: — values only in the uncertainty entity and the accuracy written; not read Census: MASS_MEASURE_WITH_UNIT and MEASURE_WITH_UNIT are in the corpus (dm1-pe-214 and dm1-id-214).
- [ ] ⬜ **Mass, volume and centre properties (MASS_PROPERTY, VOLUME_MEASURE)** — AP242 — Rodeo: — not written or read Census: MASS_UNIT (17) and MASS_MEASURE_WITH_UNIT (6, in dm1-pe-214 and dm1-id-214); no MASS_PROPERTY in the corpus.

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
- **Layers on import.** Answered. The placed solids (`placedSolidsOf`) give each occurrence its solid and that solid's layer, so the AS1's 18 parts all come out on 256, the file's own layer (the five solids are on it). The earlier note that only the plate matched by name is out of date
- **Colours in linear light.** occt-import-js gives face colours in linear light, so the same file colour reads brighter than the file says. Fixed in `step.ts` by encoding back to sRGB (`stepColours.ts`). Found by the round trip of Rodeo's own writer (a file value of 0.827 came back as 0.65); the CAx-IF comparison confirms it on the other files.
- **OpenCascade refusals.** Some public STEP files are refused outright: `s1-c5-214.stp` (CAx-IF, 198 instances, only assembly and product-data entities) has no shape, so OpenCascade gives nothing. Rodeo reports the refusal and does not guess shapes from the text.
- **Placements.** Checked by centres against occt on eight CAx-IF files (see the placements line). Every planar solid agrees. The curved ones are not compared (their vertex box is not their box), and the screw's disagreement is that: its lower y bound agrees with occt exactly. The inch disagreement was the reader's unit, now fixed. The step check compares centres, not boxes, for the planar solids only
- **OpenCascade limits.** The 25 MB text ceiling and the 12 MB batch size come from measurement, not from a spec (commit b1afdb58 and the guide); the 250,000-triangle cap is applied by the caller, not in `step.ts`.
- **Non-planar export.** The 3D view's curved solids are exported flat-faceted, so an exported cylinder has as many faces as facets. Whether CAD programs take this is untested (the guide says it has not been opened in a commercial CAD program).

- **Length unit (2026-12-07).** `layersOfStep` took the first SI metre in the text, which for an inch file is the centimetre the inch is defined on (dm1-id-214, dm1-pe-214: `LENGTH_MEASURE_WITH_UNIT(2.54, CENTI)` as CONVERSION_BASED_UNIT 'INCH'). The unit is now the global context's length unit: an SI prefix, or a conversion's factor times the unit it converts. The first SI metre stays as the fallback for a file with no such context. On dm1-id-214 the planar solids' centres now agree with occt's (4 of 4), where they were 2.54 times out
- **MAPPED_ITEM in the corpus (2026-12-07).** The 14 MAPPED_ITEMs of occt-import-js's files (as1-tu-203 5, io1-tu-203 1, the s1-tu-203 files 8) each map a representation of the same body as the file's own solid: `REPRESENTATION_MAP(origin, ADVANCED_BREP_SHAPE_REPRESENTATION)`. All 14 sit in DRAUGHTING_MODEL, so they are the drawing's copies, not extra bodies. Reading them as bodies would double every part, so only the shape representations' items are read. A file where a mapping places a body in its shape representation is not in the corpus: the check makes one by hand
- **Public zipped and gzipped STEP (2026-12-07).** STEMFIE's `.stpZ` files are gzip (magic 1f 8b), and KiCad's `.stpZ` are the same format; the one zip-looking `.stpz` tried (`makerspet/oomwoo-pcb`, `Coestaris/hw-nixie`, all from GitHub code search) are Git LFS pointers of about 130 bytes, not files. The zip path is proven only on a built zip
- **PMI and tessellated geometry search (2026-12-07).** GitHub code search for `TRIANGULATED_FACE`, `DIMENSIONAL_SIZE` and `GEOMETRIC_TOLERANCE` returned hits in OCCT (LGPL-2.1, its `src/` and `dox/` only, no test STEP file found under that name), in forks (no licence) and in NIST's DT4SM (licence not stated by the repository). The search then hit the API's rate limit, so no file with a stated licence and PMI or tessellated bodies is downloaded yet
- **Census (2026-12-06).** The 55 STEP files of occt-import-js's test folder (cax-if, s1, s1-c5, s1-tu, cube and conical sets, all public, shipped in the npm package; a few are in two places) hold about 17,500 CARTESIAN_POINTs and 1,435 AXIS2_PLACEMENT_3Ds in all. Families: AS1, dm1, io1, sg1 and s1 assemblies in AP203 ed2 and AP214; the cube sets are AP214. Not in the corpus: tessellated geometry, DIMENSIONAL_SIZE, GEOMETRIC_TOLERANCE, DATUM, SURFACE_OF_REVOLUTION, OFFSET_SURFACE, SURFACE_OF_LINEAR_EXTRUSION. The only AP209 file is the samples folder's ATS1-out.stp, and no AP210 or AP238 file was read.

## Next

1. Curved surfaces on export: blocked here. `Model3D` (export/scene3d.ts) holds only triangles per piece, so the analytic parameters of a sweep, a revolved shape or a cylinder, sphere or cone primitive never reach `export/step.ts`. The fix is in the model (the core and app side): a piece that carries its surface (kind, axis, radius, angle, knots), then `export/step.ts` writes it with brepStep.ts's surface writers and the check reads it back through occt-import-js. Moves the flat-faceting gap to 🟡 across the curve and surface lines.
2. Placements of curved solids: compare them without the vertex box. A cylinder's or a sphere's box from its surface parameters (or from its mesh, which occt gives per instance, against the placed solid's origin) would let the screw, the dm1 bolts and the screw into the check. Moves the placements line to ✅ once every solid of the eight files is compared.
3. The files occt refuses (`s1-c5-214.stp`, `s1-tu-203/s1-tu-203.stp`, `s1_pe_214/foot_asm.stp`): assemblies with no shapes. Nothing to read; list them as refused and leave the lines 🟡 until a file with their geometry turns up.
4. AP242 tessellated geometry (TRIANGULATED_FACE_SET, COMPLEX_TRIANGULATED_FACE) in a read check. The corpus has none: a public CAD export with tessellated bodies and a stated licence is needed (the GitHub search was rate-limited on 2026-12-07; OCCT's and NIST's hits lack a stated licence for the files). Moves the tessellated lines from 🟠.
5. Read PMI (DIMENSIONAL_*, GEOMETRIC_TOLERANCE, DATUM) into annotations, using the AP242 MIM names. The corpus has none: a public AP242 PMI file with a stated licence is needed (same search). Moves the PMI lines from ⬜.
6. A public zip `.stpz` (not gzip) for the read check: none found yet (the ones seen are Git LFS pointers). The zip path is proven on a built file only.
