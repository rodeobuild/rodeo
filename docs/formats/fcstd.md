# FreeCAD (.FCStd)

A FreeCAD document is a ZIP archive whose root member is `Document.xml`: the object graph (each object's type, its properties and its links), with `SchemaVersion` and `ProgramVersion`. `GuiDocument.xml` holds the view graph, and the payload members hold each shape. FreeCAD's own shapes are OpenCascade BRep (OCCT's text B-rep format), inside the archive as separate members. FreeCAD is LGPL-2.1 and is the reference writer; its document schemas 2 to 4 are the ones the survey's cadmpeg spec covers. Rodeo reads a `.FCStd` through cadmpeg's `fcstd` module (WebAssembly, Apache-2.0), which decodes the document and writes a STEP file that `readStep` reads. Rodeo doesn't write `.FCStd` (the export column in VERSIONS.md is blank).

| | |
|---|---|
| Kind | program |
| Extensions | `.FCStd` (matched without case) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#freecad-fcstd) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; cadmpeg's `freecad_fcstd.md` (CC-BY-4.0, not vendored here) and FreeCAD's own source for the writer |
| Rodeo code | read: `web/src/import/native.ts` (`readNative`, `BY_EXTENSION` for `.fcstd`, `MODULES.fcstd`, `WASM.fcstd`), `web/src/import/step.ts`; the module `web/vendor/cadmpeg/fcstd/` (`cadmpeg.js`, `cadmpeg.d.ts`, `cadmpeg_bg.wasm`); the build `web/scripts/cadmpeg-wasm.sh`; write: none |
| Checks | `web/src/import/native.check.ts` (the reader and the title for `.FCStd`, plus the corpus of every public FreeCAD part it finds) |
| References | open-source survey (`mcad-native`, FreeCAD entry): [FreeCAD/FreeCAD](https://github.com/FreeCAD/FreeCAD) (LGPL-2.1; the reference writer of FCStd and of its BRep members), [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; `freecad_fcstd.md`, schemas 2 to 4, writes schema 4), [djbarrow/freecad_solidworks_plugin](https://github.com/djbarrow/freecad_solidworks_plugin) (Python, LGPL-2.1; a FreeCAD-side SolidWorks import, no FCStd facts added), OCCT (LGPL-2.1; the BRep members' reader, see step.md for OCCT's STEP) |
| Test files | public: the FreeCAD documents `native.check.ts` runs through the reader (the public FreeCAD sample files, licence per file) |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| FreeCAD 0.19 to 1.0 (VERSIONS.md row) | `Document.xml` with `SchemaVersion` and `ProgramVersion` | VERSIONS.md has one row: import 🟡, export ⬜ | 🟡 read through cadmpeg; the exact programs are not measured |
| FCStd document schema 2 | `SchemaVersion` 2 in `Document.xml` | the earliest schema decode accepts (cadmpeg's spec) | 🟡 read by cadmpeg (accepted; no file of this schema checked here) |
| FCStd document schema 3 | `SchemaVersion` 3 | the middle schema decode accepts (cadmpeg's spec; the change is not recorded in the survey) | 🟡 read by cadmpeg (accepted) |
| FCStd document schema 4 | `SchemaVersion` 4; cadmpeg writes schema 4 with `FileVersion` 1 | the schema FreeCAD writes and cadmpeg writes | 🟡 read by cadmpeg (the one cadmpeg writes) |

## Ledger

Every part of a `.FCStd` file, from the outside in. Rodeo never opens the archive: cadmpeg does, and the lines say what reaches Rodeo. 🟡 is the shape read through to triangles; ⬜ is nothing read.

### Archive

Code: `web/src/import/native.ts`, `web/vendor/cadmpeg/fcstd/cadmpeg.d.ts`

- [ ] 🟡 **ZIP archive with `Document.xml` as its root member** — all — Rodeo: reads (through cadmpeg) — the archive is read by its members; `Document.xml` is the entry point
- [ ] 🟡 **`ProgramVersion` attribute and `SchemaVersion`** — schema 2 to 4 — Rodeo: reads (through cadmpeg) — the schema decides the reading rules (cadmpeg accepts 2, 3 and 4); the program version is not kept
- [ ] ⬜ **`GuiDocument.xml` (view graph: visibility, view providers, colours)** — all — Rodeo: — not read; FreeCAD's colours of objects are kept there and are not used
- [ ] ⬜ **Thumbnails and other members (`thumbnails/Thumbnail.png`, the `.brp` payloads' metadata)** — all — Rodeo: — not read

### Objects (Document.xml)

Code: `web/vendor/cadmpeg/fcstd/cadmpeg.d.ts`

- [ ] 🟡 **Object graph (each object's type, name, properties and links) for the shapes that become bodies** — all — Rodeo: reads (through cadmpeg) — the objects with a shape become parts of the STEP file; the part is titled "Name (FreeCAD part)" (`native.ts`'s `APPS.fcstd`)
- [ ] ⬜ **Parametric features (Part Design: pad, pocket, fillet, pattern; their property values and expressions)** — all — Rodeo: — not read; the result shape is what Rodeo gets
- [ ] ⬜ **Sketcher objects (geometry, constraints, dimensions)** — all — Rodeo: — not read
- [ ] ⬜ **Spreadsheets (cell values and aliases behind the parameters)** — all — Rodeo: — not read
- [ ] ⬜ **Links and their subelements (references from one object to another's face or edge)** — all — Rodeo: — not read
- [ ] ⬜ **Arch, BIM, Draft and other workbench objects (types beyond Part)** — all — Rodeo: — not read; whether cadmpeg makes shapes from them is not recorded

### Shapes (BRep members)

Code: `web/src/import/native.ts`, `web/src/import/step.ts`

- [ ] 🟡 **Shape payloads (OCCT BRep text, in archive members named by the objects)** — all — Rodeo: reads (through cadmpeg) — the shapes are turned into a STEP file by cadmpeg and read by OpenCascade as any STEP import. Which of cadmpeg's own code or OpenCascade reads the BRep text is not recorded in Rodeo's code (cadmpeg's source is not vendored here)
- [ ] 🟡 **Shape to STEP (cadmpeg's `to_step`)** — all — Rodeo: reads — the STEP is read by OpenCascade (see step.md); a file with no shapes (sketches only) is refused with cadmpeg's reason
- [ ] 🟡 **Warnings and support level** — all — Rodeo: reads (through cadmpeg) — warnings come back with the model
- [ ] ⬜ **Shape placements (each object's Placement, its transform)** — all — Rodeo: — not read by Rodeo; whether cadmpeg applies them to the STEP is not checked
- [ ] ⬜ **Shape colours and transparency (ViewObject, DiffuseColor)** — all — Rodeo: — not read (`GuiDocument.xml`)
- [ ] ⬜ **Mesh objects (Mesh workbench, `.bms` payloads) and point clouds** — all — Rodeo: — not read; not shapes

### Export

- [ ] ⬜ **Writing `.FCStd`** — all — Rodeo: — not written (VERSIONS.md export is blank). FreeCAD is the reference for the writer (survey)

## Open questions

- **Which module reads the BRep.** Rodeo gives the whole file to cadmpeg's `fcstd` module. Whether the module reads OCCT's BRep text itself or passes it to OpenCascade is not recorded; the survey's OCCT entry implies that OpenCascade is the reader for FreeCAD's BRep text, but Rodeo's code doesn't show that path for `.FCStd`.
- **Schema 3.** The survey and cadmpeg's spec list schemas 2 to 4. The change in schema 3 is not recorded anywhere in Rodeo.
- **Placements.** Whether cadmpeg applies each object's Placement when it writes the STEP is not checked.
- **Which workbench objects make shapes.** Part and Part Design objects are the ones expected to hold shapes. Whether Draft, Arch and other workbench objects come in is not measured.
- **Level.** The survey gives no support level for FCStd (cadmpeg's readme for FCStd is not in the survey).

## Next

1. Check FCStd placements: a document with two copies of one shape at different placements, read through `readNative`, to see whether cadmpeg applies them. Moves the placement line from ⬜.
2. Read the object graph's types and count which ones produce shapes (Part and Part Design expected). Moves the object-graph and workbench lines.
3. Read the Part Design feature parameters (pad, pocket) as parametric steps, starting from `Document.xml`. Moves the feature line.
4. Read `GuiDocument.xml`'s colours onto the shapes, so parts keep FreeCAD's colour. Moves the colour line.
5. Test one schema-2 and one schema-3 document, and record each one's behaviour in the version rows. Moves the schema rows from 🟡 to ✅ where measured.
6. Write `.FCStd` for the 3D model (the survey's FreeCAD writer is the reference), starting with a Part object holding each body's shape. Moves the export line.
