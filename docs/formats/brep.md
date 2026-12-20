# OpenCascade BREP (.brep, .brp)

BREP is OpenCascade's own shape file: the text written by `BRepTools::Write` (and read by `BRepTools::Read`), used by FreeCAD (the `.brp` parts inside every `.FCStd`), CadQuery, build123d, pythonocc, Mayo and OpenCascade's Draw. A file is text: the topology version line, then the shape's geometry tables (locations, 2D curves, 3D curves, 3D polygons, polygons on triangulations, surfaces, triangulations), then the shapes (`TShapes`: vertices, edges, wires, faces, shells, solids, compounds), each pointing at the geometry by table index and at its sub-shapes by number, and last the root shape's number. It is published: OpenCascade's `dox/specification/brep_format.md` gives the grammar of every record. OpenCascade also has a binary BREP (`BinTools`), with its own header and framing, which is a different file.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.brep`, `.brp` (FreeCAD's name for the same text); the old `.rle` of OpenCascade's sample data is the same format and reads when picked, but is not claimed by drop or the picker |
| Versions | [docs/VERSIONS.md](../VERSIONS.md): V1 and V3 read, V2 untested, binary refused; see the Versions table below |
| Byte notes | none needed beyond the Ledger: OpenCascade's grammar is the byte source (github.com/Open-Cascade-SAS/OCCT, `dox/specification/brep_format.md`) |
| Rodeo code | the package `@rodeo.build/step` ([web/packages/step](../../web/packages/step)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `readBrep` in `web/packages/step/src/read.ts`, through occt-import-js's `ReadBrepFile` (OpenCascade's own `BRepTools::Read`, compiled to WebAssembly) and the STEP reader's `readShapes`, which meshes each face; wired as File › Import › Import OpenCascade BREP…, File › Open, a drop and the converter (`web/src/app/meshImport.ts`, `web/src/convert/read.ts`); write: none. Rust (2026-12-09): `writeBrep` (brepStep.ts, the STEP text OpenCascade meshes ACIS and Rhino bodies from) is also in `web/packages/brep/rust` (model.rs, step.rs) built to `brep.wasm`: the bodies cross packed in one Float64Array and the module writes the same entities, text and counts as `writeBrepTs`, which stays as the fallback (a value the module does not read makes the TypeScript write the file). The editor hands brep.wasm over beside OpenCascade (`web/src/app/occtLib.ts`): a 10,000-face solid is written in 76 ms against 169 |
| Checks | `web/packages/step/src/brep.check.ts`: a square face written in BREP text in the check (four vertices, four line edges with their curves on a plane, a wire, a face) read as two triangles 0..1000 on x and y at z 0, millimetres z up; the same after Draw's `DBRep_DrawableShape` line; the binary, not-BREP and faceless refusals; then every `.brep`, `.brp` and `.rle` under `BREP_SAMPLES`. `web/packages/brep/src/brepWasm.check.ts` (2026-12-09) compares writeBrep through the module with writeBrepTs to the byte on 3,000 made-up bodies (every surface, curve and loop kind, shared and reversed edges, voids, curve-less loops, missing weights, NaN, -0, huge and tiny numbers, cut and changed: 4,000 compared, none handed back), with the routing and wasm.use(null); the ACIS samples are not in it (a package check may not import the acis package) |
| References | OpenCascade's BREP format specification (`dox/specification/brep_format.md`, LGPL-2.1 with the OCCT exception, as OpenCascade); occt-import-js (LGPL-2.1) for the reader. No reading code of Rodeo's own: the topology and the meshing are OpenCascade's |
| Test files | OpenCascade's sample shapes from `data/occ` (LGPL-2.1 with the OCCT exception): `bottle.brep`, `hammer.brep`, `wing.brep`, `Motor-c.brep`, `MODERN_Chair_1.brep`, `Pump_Nut.brep`, `Room.brep`, `face1.brep`, `edge.brep` and `CylinderHead.rle`, all V1; V3: `torus.brep` and `cone_full.brep` (NVIDIA-Omniverse/usd-brep, Apache-2.0) and `box.brep` (partcad/partcad, Apache-2.0); V2: `tube-v2.brep` from a fuzz corpus (esaueng/remus, Apache-2.0), hand-made, which OpenCascade does not read. FreeCAD's `.brp` parts inside the public `.FCStd` samples in `version-samples/fcstd` are V1. Folder and `SOURCES.tsv` in `version-samples/brep`, outside the repo |
| Last swept | 2026-12-07 against `f9d8e4d9` |

## Versions

The first line names the version (after Draw's `DBRep_DrawableShape` line when Draw wrote the file).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| V1 | `CASCADE Topology V1, (c) Matra-Datavision` | the first layout | ✅ read. Samples: OpenCascade's ten sample shapes (one with only edges, refused for having no faces) and FreeCAD's parts |
| V2 | `CASCADE Topology V2, (c) Matra-Datavision` | triangulations may carry u, v parameters (a presence flag); edges' curve representations carry the curve's values at the parameter ends; the third flag of a curve's geometric sense is checked | 🟡 read by OpenCascade's own reader; no public file written by OpenCascade found (the one V2 file at hand is hand-made and refused) |
| V3 | `CASCADE Topology V3, (c) Open Cascade` | triangulations may carry normals (a need-to-write-normals flag) | ✅ read. Samples: a box, a cone and a torus |
| Binary V1 to V4 | `Open CASCADE Topology V1` to `V4` (BinTools) | a different file: binary framing and tokens | ⬜ refused naming it; occt-import-js's `ReadBrepFile` reads text only |

## Ledger

Every part of the file, from the outside in. OpenCascade reads every part; Rodeo's own code only tells the file apart and meshes the faces OpenCascade gives.

### Header

Code: `readBrep` in `web/packages/step/src/read.ts`

- [x] ✅ **Draw's `DBRep_DrawableShape` line** — all — Rodeo: reads — optional, before the version line; checked in brep.check
- [x] ✅ **Version line** — V1, V2, V3 — Rodeo: reads — the version number is named in the import's notes; a binary BinTools header is refused before occt is called

### Geometry tables

All read by OpenCascade (`BRepTools::Read`); Rodeo meshes the faces that use them.

- [x] ✅ **Locations** — all — Rodeo: reads (OpenCascade) — each a 3 by 4 matrix (type 1) or a product of earlier locations with powers (type 2); shapes refer to them by number
- [x] ✅ **Curve2ds** — all — Rodeo: reads (OpenCascade) — a face's edge curves in its surface's parameters; the nine curve types (line, circle, ellipse, parabola, hyperbola, Bezier, B-spline, trimmed, offset)
- [x] ✅ **Curves** — all — Rodeo: reads (OpenCascade) — 3D curves, the same nine types; the square check writes four lines
- [ ] 🟡 **Polygon3D** — all — Rodeo: — — 3D polylines standing for curves; a shape of edges only (`edge.brep`) is refused, as Rodeo draws a BREP's faces, so edge polygons and curves are not drawn
- [x] ✅ **PolygonOnTriangulations** — all — Rodeo: reads (OpenCascade) — edges' nodes in a face's triangulation; OpenCascade meshes the faces again, so a stored mesh is not needed
- [x] ✅ **Surfaces** — all — Rodeo: reads (OpenCascade) — the eleven surface types (plane, cylinder, cone, sphere, torus, linear extrusion, revolution, Bezier, B-spline, rectangular trim, offset); a plane in the square check, cylinders, cones and tori in the samples
- [ ] 🟡 **Triangulations** — all — Rodeo: — — a face's stored mesh (nodes, triangles; u, v from V2, normals from V3); occt-import-js meshes each face at Rodeo's deflection instead, so the stored mesh and its normals are not used

### Shapes

- [x] ✅ **TShapes: vertex (`Ve`)** — all — Rodeo: reads (OpenCascade) — tolerance, point, and its representations on curves and surfaces
- [x] ✅ **TShapes: edge (`Ed`)** — all — Rodeo: reads (OpenCascade) — tolerance, same-parameter, same-range and degenerated flags, its curve representations (3D curve, curve on surface, closed curve on surface, polygons), and its vertices
- [x] ✅ **TShapes: wire (`Wi`), face (`Fa`)** — all — Rodeo: reads — a face's natural-restriction flag, tolerance, surface and location, and its triangulation; each face's triangles come in
- [x] ✅ **TShapes: shell (`Sh`), solid (`So`), compsolid (`CS`), compound (`Co`)** — all — Rodeo: reads (OpenCascade) — a compound's solids come in as its parts (17 for `Motor-c.brep`, 4 for `MODERN_Chair_1.brep`)
- [x] ✅ **Shape flags** — all — Rodeo: reads (OpenCascade) — seven digits per shape (free, modified, checked, orientable, closed, infinite, convex)
- [x] ✅ **Sub-shape references and the root** — all — Rodeo: reads (OpenCascade) — `+N`, `-N`, `iN`, `eN` (orientation) and a location number per sub-shape, shapes numbered from the last written (1) back; the root's reference ends the file

### Units and axes

- [x] ✅ **Units** — all — Rodeo: reads — none in the file; OpenCascade's own unit is the millimetre, so the numbers are taken as millimetres (the notes say so), z up

## Open questions

- No V2 file written by OpenCascade itself has been found; FreeCAD writes V1 and newer OpenCascade V3.
- Binary BREP (BinTools, `Open CASCADE Topology V1` to `V4`): not read; occt-import-js exposes the text reader only.

## Next

1. Find a V2 file written by OpenCascade (an OCCT 7.0 to 7.5 era tool) and tick V2.
2. Draw a BREP's free edges and wires as 3D lines (moves Polygon3D, and `edge.brep` would read).
3. Read binary BREP, if occt-import-js gains `BinTools::Read` or a build of it is made.
