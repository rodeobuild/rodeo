# FreeCAD (.FCStd)

A FreeCAD document is a ZIP archive whose root member is `Document.xml`: the object graph (each object's type, properties, links and group membership), with `SchemaVersion` and `ProgramVersion`. `GuiDocument.xml` holds the view graph (visibility, shape colour, transparency, per-face colours). Each shape is an OpenCascade BRep text member (`CASCADE Topology V1`) named by the object's `Shape` property. FreeCAD is LGPL-2.1 and is the reference writer. Rodeo reads a `.FCStd` with its own reader, `web/packages/fcstd/src/read.ts`, which draws what FreeCAD shows; cadmpeg's `fcstd` module (WebAssembly, Apache-2.0) is the fallback for a document the own reader refuses. Rodeo doesn't write `.FCStd` (the export column in VERSIONS.md is blank).

| | |
|---|---|
| Kind | program |
| Extensions | `.FCStd` (matched without case) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#freecad-fcstd) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; FreeCAD's own source for the writer |
| Rodeo code | the package `@rodeo.build/fcstd` ([web/packages/fcstd](../../web/packages/fcstd)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `web/packages/fcstd/src/read.ts` (`readFcstd`: ZIP, `Document.xml`, `GuiDocument.xml`, BRep members through OpenCascade's `ReadBrepFile`); `web/packages/mcad/src/read.ts` (the FreeCAD branch tries `readFcstd` first and falls back to cadmpeg; `BY_EXTENSION` for `.fcstd`, `MODULES.fcstd`, `WASM.fcstd`); cadmpeg module `web/vendor/cadmpeg/shared/` (since 2026-12-27; it gives a body's last shape only, where the one before gave every modelling step's: 129 public files, 4,555 faces down to 1,960); write: none. Rust (2026-12-09): the document's objects and views (`document.ts`'s documentOf, split out of read.ts: Document.xml's objects with labels, shapes, groups, IFC types, links and placements, GuiDocument.xml's views with visibility, colours, colour lists and FreeCAD 1.0 materials) are also in `web/packages/fcstd/rust` (doc.rs) built to `fcstd.wasm`; the ZIP, the OpenCascade meshing and the MeshFile stay TypeScript, and a document the TypeScript would refuse is handed back so the reasons are its own. The editor does not hand it over: 20,000 objects read in 132 ms against 196, small beside the meshing |
| Checks | `web/src/import/fcstd.check.ts` (a built document: visibility, labels, colours, per-face colours, groups, BREP placement, the body rule, refusals; native routing and title), `web/src/import/native.check.ts` (the reader and title for `.FCStd`). `web/packages/fcstd/src/fcstdWasm.check.ts` (2026-12-09) compares documentOf through the module with the TypeScript to the bit on 473 made-up documents and the 65 public samples, and the whole reader's parts on the 65 samples with and without the module |
| References | open-source survey (`mcad-native`, FreeCAD entry): [FreeCAD/FreeCAD](https://github.com/FreeCAD/FreeCAD) (LGPL-2.1; the reference writer of FCStd and of its BRep members), [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; `freecad_fcstd.md`, schemas 2 to 4, writes schema 4), OCCT (LGPL-2.1; the BRep reader, see step.md for OCCT's STEP) |
| Test files | public: FreeCAD's own examples from the 0.19, 0.21, 0.22 (tag 1.0.2) and 1.1 trees (ArchDetail, PartDesignExample, EngineBlock, RobotExample, DrawingExample, AssemblyExample, BIMExample, draft_test_objects), licence LGPL-2.1 per file; the corpus run in `fcstd.check.ts` reads any FreeCAD document given in `FCSTD_SAMPLES` |
| Last swept | 2026-12-08 against `0d78e27d`: all 65 public FreeCAD documents on hand (FreeCAD's examples and the test documents of earlier sweeps, 0.19 to 1.1.4) read; 60 by the own reader, 5 handed to cadmpeg (documents of sketches or drawings only, and one whose shape is a binary BREP) |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| FreeCAD 0.19 | `ProgramVersion` 0.19R17171; `SchemaVersion` 4 | PartDesign bodies can save an empty shape (the features then carry the drawing) | ✅ read by the own reader on FreeCAD's examples (ArchDetail, PartDesignExample, EngineBlock) |
| FreeCAD 0.21 | `SchemaVersion` 4 | none measured | ✅ read by the own reader (EngineBlock, RobotExample) |
| FreeCAD 0.22 (tag 1.0.2) | `ProgramVersion` 0.22R36908; `SchemaVersion` 4 | App::Link objects and BIM objects (Arch) | ✅ read by the own reader (AssemblyExample, BIMExample, PartDesignExample); links drawn with their targets' colours; colours from ShapeAppearance (2026-12-08); Arch per-face colours do not match the face count |
| FreeCAD 1.1 | `ProgramVersion` 1.1R14555 / 1.1R20260106; `SchemaVersion` 4 | Draft objects | ✅ read by the own reader (ArchDetail, draft_test_objects); Draft wires and edges are not drawn |
| FCStd document schema 2 | `SchemaVersion` 2 | the earliest schema the reader accepts | 🟡 accepted by the reader; no file of this schema has been checked |
| FCStd document schema 3 | `SchemaVersion` 3 | the change is not recorded | 🟡 accepted by the reader; no file of this schema has been checked |
| FCStd document schema 4 | `SchemaVersion` 4 | the schema FreeCAD 0.19 to 1.1 writes | ✅ read by the own reader on every example above |
| FCStd document schema 5 and up | `SchemaVersion` 5 | unknown | refused by name by the own reader; cadmpeg is asked |

## Ledger

Every part of a `.FCStd` file, from the outside in. ✅ is read and checked on FreeCAD's examples; 🟡 is read but not checked on real files; ⬜ is not read.

### Archive

Code: `web/packages/fcstd/src/read.ts` (`readFcstd`, `breps`)

- [x] ✅ **ZIP archive with `Document.xml` as its root member** — all — Rodeo: reads — a ZIP with no `Document.xml`, or a file that is not a ZIP, is refused
- [x] ✅ **`SchemaVersion` and `ProgramVersion`** — schema 4 read; 2 and 3 accepted, 5 refused — Rodeo: reads the schema (the warning names it); the program version is not kept
- [x] ✅ **`GuiDocument.xml` (view graph)** — all — Rodeo: reads `Visibility`, `ShapeColor`, `Transparency`, `DiffuseColor` and FreeCAD 1.0's `ShapeAppearance` per object; see the Shapes section
- [ ] ⬜ **Thumbnails (`thumbnails/Thumbnail.png`) and other members** — all — Rodeo: — not read (kept for comparison only)

### Objects (Document.xml)

Code: `web/packages/fcstd/src/read.ts` (`objectsOf`, `nodeFor`, `parentOf`, `bodyOf`)

- [x] ✅ **Object graph: type, name, label, `Group` links, `Visibility` in `GuiDocument.xml`** — all — Rodeo: reads; only objects FreeCAD shows are drawn; each one's `Label` names its part or group; containers (App::Part, DocumentObjectGroup, PartDesign::Body, Arch BuildingPart and Floor) become nested groups
- [x] ✅ **PartDesign bodies** — 0.19 to 1.1 — Rodeo: a feature is left out where its body has a shape of its own (the body's tip is that shape); a body with an empty shape shows its visible features
- [ ] 🟡 **App::Link (and App::LinkElement) with `LinkedObject` in this document** — 0.22 onward — Rodeo: draws the target's shape moved by the link's `Placement`, named by the link's label, in its target's colours unless the link sets its own; the target is not drawn where it lies (the thumbnail shows the posed copies). Verified on AssemblyExample against its thumbnail; the composition of the placement with the BREP's own placement is not checked against FreeCAD itself
- [ ] ⬜ **Links to an external file, to a whole container (App::LinkGroup, App::Part link), or a link with no shape of its own in this document** — Rodeo: counted and not drawn
- [ ] ⬜ **Parametric features (Part Design pad, pocket, fillet, pattern) as steps** — Rodeo: — not read; the result shape is what is drawn
- [ ] ⬜ **Sketcher objects (geometry, constraints, dimensions)** — Rodeo: — not read; a document of sketches only is refused
- [ ] ⬜ **Spreadsheets (cell values and aliases behind the parameters)** — Rodeo: — not read
- [ ] 🟡 **Arch, BIM and other workbench objects** — Rodeo: drawn like any shape (BIMExample: 1361 objects, 21 groups; ArchDetail 1.1 and 0.19); `IfcType` is kept as Object Info data; Arch BuildingPart per-face colour lists do not match the face count, so those parts keep `ShapeColor` only
- [ ] ⬜ **Draft wires and edges (no faces)** — Rodeo: counted as "shape that is not a BREP" or "shape with no faces"; draft_test_objects 1.1 has 28 of these, not drawn

### Shapes (BRep members)

Code: `web/packages/fcstd/src/read.ts` (`breps`, `partsOf`, `diffuseOf`, `rgbOf`), `web/packages/brep/src/occt.ts`

- [x] ✅ **Shape payloads (OCCT BRep text, archive members named by each object's `Shape`)** — all — Rodeo: reads through OpenCascade's `ReadBrepFile` (millimetres, deflection 0.001, angle 0.25); the mesh's `brep_faces` give each face's triangles. A binary BRep is refused by name
- [x] ✅ **BRep placement** — all — Rodeo: each BREP member carries its object's placement in its own location (checked on the Billet box of EngineBlock and on the Robot legs); the document's `Placement` is not applied again
- [x] ✅ **`ShapeColor` (0xRRGGBBAA) and `Transparency` (0 to 100)** — all — Rodeo: the part's colour and opacity (`1 - Transparency / 100`); an opaque object has no opacity
- [ ] 🟡 **`ShapeAppearance` (FreeCAD 1.0 on, `App::PropertyMaterialList`, version 3)** — 0.22 onward — Rodeo: reads (2026-12-08) — it takes the place of `ShapeColor` and `DiffuseColor`: a member named by the property (`ShapeAppearance`, `ShapeAppearance1`…) holding a u32 count, then per material four colour words, little-endian (ambient, diffuse, specular, emissive), shininess and transparency (f32, 0 to 1), 24 bytes each, then each material's image, image path and UUID as length-prefixed strings. The diffuse colour is the part's colour; one material per face colours each face; the `Transparency` property wins over the material's when both are there. Before this the 1.0 files came in white: BIMExample and AssemblyExample now show the colours of their thumbnails (grey walls, cream panels, a red door and blue glass; a green arm with a dark bucket), checked by eye in the app's 3D view and by a built document in `fcstd.check.ts`. Ambient, specular, emissive, shininess and the image strings are not used; the strings were empty in the files looked at
- [ ] 🟡 **`DiffuseColor` per face (`ColorList`: a count, then one word per face)** — all — Rodeo: applied one colour per face when the list has as many colours as the BRep has faces; otherwise `ShapeColor` only. Checked by a built six-face box; the mapping of FreeCAD's face order to OCCT's is not checked on a real file
- [x] ✅ **Refusals** — Rodeo: a document with nothing shown is refused ("holds no shown shape"); a shape that is not a BRep, has no faces, or is binary is skipped by name; an empty member is counted
- [ ] ⬜ **Mesh objects (Mesh workbench, `.bms` payloads) and point clouds** — not read; not shapes
- [ ] ⬜ **Shape-level transparency per face and textures** — not read

### Export

- [ ] ⬜ **Writing `.FCStd`** — all — Rodeo: — not written (VERSIONS.md export is blank). FreeCAD is the reference for the writer (survey)

## Open questions

- **Schema 2 and 3.** No document of either schema has been read. The reader accepts them as cadmpeg's spec does; the change in schema 3 is not recorded.
- **DiffuseColor order.** Per-face colours are mapped in OCCT's face order, which is checked only on a built document. The Arch BuildingPart lists (711 colours for 679 faces, 2202 for 2052, 2039 for 1876) do not match, so they are not applied.
- **App::Link composition.** The link's placement is applied to the target's BREP, which already carries its own placement. This matches the AssemblyExample thumbnail's pose; FreeCAD's own rule is not checked. A link with no colours of its own shows its target's (2026-12-08), which gives AssemblyExample its thumbnail's colours; a link that overrides its target's material (`OverrideMaterial`, `MaterialList` on the link's view) is not read.
- **Draft edges.** Wires and edges without faces are not drawn. Whether FreeCAD shows them as lines is not decided here.

## Next

1. Read a schema-2 and a schema-3 document and record each in its version row.
2. Map the colours of linked objects' view providers onto their link copies (AssemblyExample's parts), and check one Arch BuildingPart's colour list against its faces to settle the mismatch.
3. Draw Draft wires and edges as lines, if FreeCAD shows them in the view.
4. Read Part Design feature parameters (pad, pocket) as parametric steps from `Document.xml`.
5. Write `.FCStd` for the 3D model, starting with a Part object holding each body's shape. Moves the export line.
