# DWF (.dwf, .dwfx)

Autodesk's Design Web Format, a publish format for sheets and models that a viewer can open without the authoring program. DWF 6 (`.dwf`) is a ZIP package with a `manifest.xml` and named sections: `W2D` (2D drawing opcodes), `ZGL`, JPG and PNG images, and XML property sections; 3D content is W3D or HSF streams in the same package. DWFx (`.dwfx`, from 2007) is an Open Packaging Conventions package (ZIP, ISO/IEC 29500-2) whose pages are XPS (XML Paper Specification) pages. The DWF 6 format was published by Autodesk with the DWF Toolkit's C++ source in the 2000s; the DWFx and 3D details are not in open sources read here. Rodeo has no DWF reader or writer; a `.dwf` or `.dwfx` is refused by the converter, which has no reader registered for it.

| | |
|---|---|
| Kind | page |
| Extensions | `.dwf`, `.dwfx`, `.w2d` (the `W2D` drawing payload inside a DWF, not a container of its own) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#dwf-dwf-dwfx) has the import/export tick for every version |
| Byte notes | none yet; the DWF 6 section and opcode layout is in Autodesk's DWF Toolkit (see References) |
| Rodeo code | none yet. `.dwf` and `.dwfx` are in no extension table; refused by `web/src/convert/read.ts` `refuse` |
| Checks | none |
| References | [flyfish-dev/dwf-viewer](https://github.com/flyfish-dev/dwf-viewer) (AGPL-3.0; TypeScript with WebGL and WASM; reads DWF and DWFx 2D and 3D packages in the browser; version 0.6.5; active, 2026-11-26; one maintainer). Autodesk DWF Toolkit (C++ source published in the 2000s; not on GitHub; not checked online for this sweep). ODA Drawings SDK and RealDWG (closed, context only). PRONOM `fmt/977` (DWF 6 is ZIP-backed). Autodesk help "About DWF and DWFx Files" (for DWFx being XPS-based). |
| Test files | none yet |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| DWF 6 (`.dwf`) | ZIP package with a `manifest.xml` (PRONOM `fmt/977` lists DWF 6 as ZIP-backed). Release year not verified | First version of the package; sections named in the manifest | ⬜ nothing read |
| DWFx (`.dwfx`, 2007 on) | OPC package (ZIP, ISO/IEC 29500-2) with XPS page parts, per Autodesk help | Pages are XPS, so a DWFx is also a readable XPS document; the Autodesk-specific parts are not described in open sources read | ⬜ nothing read |
| 3D content in DWF 6 | W3D or HSF streams as sections of the package. Version markers not checked | 3D sections sit beside the 2D ones; not decoded | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, so every line is ⬜.

### DWF 6 package

Code: none yet.

- [ ] ⬜ **ZIP package** — DWF 6 — Rodeo: — — a ZIP archive; the file's first entry and compression per member not checked here
- [ ] ⬜ **`manifest.xml`** — DWF 6 — Rodeo: — — lists the sections of the package and their types; the only index of the file
- [ ] ⬜ **Section list and section types** — DWF 6 — Rodeo: — — each manifest entry names a section by type (W2D, ZGL, image, XML, 3D); the section type list is in the DWF Toolkit
- [ ] ⬜ **Package property sections (XML)** — DWF 6 — Rodeo: — — XML property sections (title, author, object properties); not decoded

### W2D drawing sections

Code: none yet.

- [ ] ⬜ **W2D header and version** — DWF 6 — Rodeo: — — start of the W2D stream; its header fields and version are not read here
- [ ] ⬜ **W2D opcodes (drawing primitives)** — DWF 6 — Rodeo: — — the W2D opcode stream: lines, polylines, polygons, circles and arcs, text and fills, each an opcode with its data; the opcode numbers are in the DWF Toolkit, not copied here
- [ ] ⬜ **W2D colour, line style and layer state** — DWF 6 — Rodeo: — — colour, weight and layer opcodes that set the state of the drawing ops after them; not decoded
- [ ] ⬜ **W2D text and fonts** — DWF 6 — Rodeo: — — text opcodes with font and placement; not decoded
- [ ] ⬜ **W2D images and raster data** — DWF 6 — Rodeo: — — raster image opcodes that refer to the JPG or PNG sections; not decoded
- [ ] ⬜ **W2D page and sheet extents** — DWF 6 — Rodeo: — — page size and the drawing's extents; not decoded

### Other sections

Code: none yet.

- [ ] ⬜ **ZGL section** — DWF 6 — Rodeo: — — a DWF section type named in the survey; its contents and compression are not described in sources read
- [ ] ⬜ **JPG and PNG image sections** — DWF 6 — Rodeo: — — embedded raster images referenced by the W2D stream; not decoded
- [ ] ⬜ **Object property sections** — DWF 6 — Rodeo: — — properties per object, linked to the drawing objects; not decoded

### 3D content (W3D, HSF)

Code: none yet.

- [ ] ⬜ **W3D 3D sections** — DWF 6 — Rodeo: — — Autodesk's 3D stream in a DWF; the section layout is not in any open source read
- [ ] ⬜ **HSF 3D sections** — DWF 6 — Rodeo: — — HOOPS Stream Format, the stream used by Tech Soft 3D's HOOPS products for 3D in DWF; not decoded here
- [ ] ⬜ **3D model tree and properties** — DWF 6 — Rodeo: — — the 3D model's structure and properties; not decoded
- [ ] ⬜ **3D geometry (tessellation)** — DWF 6 — Rodeo: — — triangle and line data for the 3D model; not decoded

### DWFx package

Code: none yet.

- [ ] ⬜ **OPC package** — DWFx 2007 on — Rodeo: — — ZIP with Open Packaging Conventions parts, `[Content_Types].xml` and relationships (ISO/IEC 29500-2); not checked here
- [ ] ⬜ **XPS fixed document and pages** — DWFx — Rodeo: — — the document's page list and each `FixedPage` XML part; XPS is a published format, so the page parts can be read with the XPS spec
- [ ] ⬜ **XPS resources (fonts, images, paths)** — DWFx — Rodeo: — — fonts, images and resource parts that the XPS pages reference; not decoded
- [ ] ⬜ **Autodesk DWFx extension parts** — DWFx — Rodeo: — — Autodesk-specific parts beyond XPS (drawing data, 3D, properties); not described in open sources read

## Open questions

- The DWF 6 section types and their W2D opcode numbers are not in any open source read. The DWF Toolkit's C++ source (published in the 2000s) is the place to check, and its licence was not verified.
- The release year and marker of DWF 6 were not verified; PRONOM gives only the ZIP backing.
- W3D versus HSF: which DWF 6 files use which 3D stream, and from which release, is not stated.
- DWFx's Autodesk-specific parts (beyond XPS pages) are not described in open sources read.
- The ZGL section's contents and compression are not described.

## Next

1. Read flyfish-dev/dwf-viewer (AGPL-3.0, so Rodeo can read and port with its licence terms) for the `manifest.xml` and section handling of DWF and DWFx, which fills the package and manifest lines.
2. Use the XPS specification (a published format) to read a DWFx's fixed pages, since its page parts are standard XPS; that gives the first working DWFx lines with no Autodesk code.
3. Decode the W2D opcode stream for the basic primitives (lines, polylines, polygons, circles, text) using the DWF Toolkit reference, then move the W2D primitive lines toward 🟡.
4. Decode the W2D colour and layer state so a DWF page keeps its colours and layers.
5. Check a DWF 6 file's W3D or HSF section against dwf-viewer's 3D path, to decide which 3D stream a real file carries.
