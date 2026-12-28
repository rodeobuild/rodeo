# DWF (.dwf, .dwfx)

Autodesk's Design Web Format, a publish format for sheets and models that a viewer can open without the authoring program. A DWF 6 file is a short text header, `(DWF V06.00)`, followed by a ZIP package with a `manifest.xml`, named sections (`W2D` 2D drawing opcodes, ePlot descriptors, images, XML properties) and, for 3D, W3D or HSF streams. A DWFx is an Open Packaging Conventions package (ZIP, ISO/IEC 29500-2) whose sheets are XPS (XML Paper Specification) fixed pages. The DWF 6 layout was published by Autodesk with the DWF Toolkit's C++ source in the 2000s; the 3D streams and Autodesk's DWFx extensions are not in the open sources read here. Rodeo reads DWF 6 2D sheets, DWFx XPS sheets, and counts 3D sections without reading them.

| | |
|---|---|
| Kind | page |
| Extensions | `.dwf`, `.dwfx`; `.w2d` (the bare W2D drawing stream, read by `readW2d`) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md) has the import tick for every version: DWF 6 and DWFx read in part, export none |
| Byte notes | the W2D opcodes and the XPS mapping are written in the code headers of `web/packages/dwf/src/dwfW2d.ts` and `web/packages/dwf/src/dwfXps.ts`; the opcode numbers were checked against the DWF Toolkit's `opcode_defs.h` |
| Rodeo code | the package `@rodeo.build/dwf` ([web/packages/dwf](../../web/packages/dwf)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). Files: read: `web/packages/dwf/src/read.ts` (package, manifest, descriptors, refusals, `parseDwf`), `web/packages/dwf/src/dwfW2d.ts` (W2D), `web/packages/dwf/src/dwfXps.ts` (XPS); dispatched from `web/src/app/dxfImport.ts` (File › Import › Import DWF…, File › Open and a drop: each page a sheet layer through `placeLayoutSheets`, the first sheet shown and its page fitted) and `web/src/convert/read.ts` (the converter: the first sheet as the model, the others named in its notes). No writer; Rust (`web/packages/dwf/rust`, read.ts, dwfW2d.ts and dwfXps.ts step for step, built to `dwf.wasm`, 2026-12-09). `index.ts` routes `readDwf` and `parseDwf` to the module once a program hands it over (2026-12-13): the module sends each page's entities as flat typed arrays (`rust/src/flat.rs`), and `src/dwfFlat.ts` makes the same DxfEntity objects read.ts makes, keys in the same order. Measured against read.ts, warm and first call: 1-IRD-Addition.dwf (150,826 entities) 95 ms against 157, first call 155 against 215; autodesk-floor-plans.dwfx 132 against 214. The editor preloads the module (`withWasm`) for its DWF imports and the converter; before that, the module was slower on that sheet (181 ms against 148) because it sent a Value tree of a million small objects. No writer: the spec names no version it writes. |
| Checks | `web/packages/dwf/src/dwf.check.ts` (44 checks, all pass; packages are built in code; optional `DWF_SAMPLES=<folder>` walk prints a row per file). Opened in the app: `blocks-and-tables.dwf` (2 sheets, 4,718 and 4,756 objects), `1-IRD-Addition.dwf` (11 sheets, 2,154 to 43,971 objects), `content.dwf` (6.20, 1 sheet), `autodesk-floor-plans.dwfx` (18 sheets), `minimal-xps.dwfx`; `robot-arm.dwfx`, `Arbor-Press-3D.dwf` refused as 3D only and `legacy-ascii-v0034.dwf` by its version, each with its reason; `web/packages/dwf/src/dwfWasm.check.ts` (2026-12-09): `dwf.wasm` against the TypeScript, the same drawing or error to the bit, on 4,872 comparisons (made-up DWF and DWFx packages, W2D streams in binary and ASCII, XPS pages and path data, each whole, cut and changed, a page nested 1,100 deep, the public samples and a 60,000-polyline sheet, timed) |
| References | [flyfish-dev/dwf-viewer](https://github.com/flyfish-dev/dwf-viewer) (AGPL-3.0, same as Rodeo; TypeScript, reads DWF 6 and DWFx; used for W2D and XPS reference, credited in the code headers). Autodesk DWF Toolkit C++ source, via the [kveretennicov/dwf-toolkit](https://github.com/kveretennicov/dwf-toolkit) mirror (`opcode_defs.h` and the Whip2D spec pages; the mirror has no licence file, so only read, not copied). ECMA-388 / ISO/IEC 29500-2 for OPC; XPS specification for `FixedPage` parts. PRONOM `fmt/977` (DWF 6 is ZIP-backed) |
| Test files | 12 public files under `version-samples/dwf/` in the scratch area (see SOURCES.tsv there): Autodesk ePlot and kveretennicov DWF Toolkit samples, flyfish-dev examples, one Autodesk floor-plan DWFx, one damaged file, one 5.50-era text file |
| Last swept | 2026-12-07 against `3254f84d` |

## Versions

How each version is told apart and what Rodeo does with it. Import ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| DWF 5.50 and older | Text header `(DWF V05.50)` with no ZIP after it (`(DWF V00.34)` seen too) | Text-era DWF; no package. Refused with a message that names the version | ✅ refused |
| DWF 6.00 | `(DWF V06.00)` then ZIP; ePlot sections with `W2D` 2D streams | First ZIP package. 2D sheets read (`blocks-and-tables.dwf`, 2 sheets; `1-IRD-Addition.dwf`, 11 sheets) | 🟡 2D read |
| DWF 6.01 | `(DWF V06.01)` then ZIP | Only a 3D section was found (`Arbor-Press-3D.dwf`); refused with the 3D message. No 2D 6.01 file found | 🟠 3D counted |
| DWF 6.20 | `(DWF V06.20)` then ZIP | 2D sheet read (`content.dwf`, 1 sheet). A 3D-only file (`3DPublishOut.dwf`) refused with the 3D message | 🟡 2D read |
| DWFx (2007 on) | OPC ZIP with `FixedDocumentSequence` and XPS `.fpage` parts | Sheets are XPS pages. `minimal-xps.dwfx` (1 page) and `autodesk-floor-plans.dwfx` (18 ePlot XPS sheets, 2 eModel; 17 MB) read. `robot-arm.dwfx` has only an eModel and is refused | 🟡 2D read |
| Damaged DWF | `(DWF V06.20)` followed by text, not a ZIP (`mantle-damaged.dwf`, 55 bytes) | Refused: "the ZIP is missing" | ✅ refused |

## Ledger

Every part of the file, from the outside in. ✅ read and checked by `dwf.check.ts` or a sample; 🟡 read in part; 🟠 seen and counted or skipped, not read; ⬜ not yet seen by Rodeo.

### Header and package

Code: `web/packages/dwf/src/read.ts`

- [x] ✅ **Text header `(DWF Vmm.mm)`** — 5.50 and older, 6.00, 6.01, 6.20 — Rodeo: reads — version string taken verbatim; anything older than 6 refused by name, not as an error
- [x] ✅ **ZIP package after the header** — 6.00 and 6.20 — Rodeo: reads — offsets are file-absolute in these files and sometimes start at the ZIP start; `zipBase()` finds the base from the end-of-directory record, so both work. Backslash member paths accepted
- [x] ✅ **`manifest.xml` sections** — 6.00, 6.20 — Rodeo: reads — `dwf:Section` and `dwf:Resource` (role, href, mime), prefixed or not; `?query` and `#fragment` stripped from hrefs (DWFx ePlot hrefs carry `?dwfresource_N`)
- [x] ✅ **Refusal messages** — all — Rodeo: reads — older DWF, missing ZIP, not a DWF, no manifest, only 3D sections, no 2D sheet; each says what was found
- [ ] 🟡 **ePlot `descriptor.xml`** — 6.00, 6.20 — Rodeo: reads — `ePlot:Paper` width and height with units (inches or mm); `ePlot:GraphicResource` transform (16 numbers, scale at [0] and [5], translation at [12] and [13]). With no descriptor, 1/1200 inch per unit is assumed and noted
- [ ] ⬜ **Other XML property sections** — 6.00, 6.20 — Rodeo: — — object and document properties; not read
- [ ] ⬜ **ZGL and JPG/PNG image sections** — 6.00, 6.20 — Rodeo: — — image and ZGL resources named in the manifest; not read, and not needed by the W2D reader yet

### W2D drawing stream (2D sheets)

Code: `web/packages/dwf/src/dwfW2d.ts`

- [x] ✅ **W2D header** — 6.00, 6.20 — Rodeo: reads — `(W2D V06.00)` extended-ASCII header; revision reported
- [x] ✅ **Lines, polylines, polygons, circles and arcs** — 6.00, 6.20 — Rodeo: reads — 16-bit and 32-bit coordinate forms, relative coordinates accumulate, angles in 1/65536 turn. A circle becomes an arc shape; an ellipse is sampled to a polyline with its tilt
- [x] ✅ **Bezier curves** — 6.00, 6.20 — Rodeo: reads — 12-step sampling. Checked: 13 points, midpoint 750
- [x] ✅ **Colour (RGBA) and line weight** — 6.00, 6.20 — Rodeo: reads — weight scaled to mm by the sheet's map; zero weight gives no weight
- [x] ✅ **Layer names and layer state** — 6.00, 6.20 — Rodeo: reads — `(Layer n name)` records; one layer per sheet for DWFx
- [x] ✅ **Contours and polytriangles** — 6.00, 6.20 — Rodeo: reads — contour sets as even-odd fills; polytriangles as HATCH rings
- [x] ✅ **Complex text and fonts** — 6.00, 6.20 — Rodeo: reads — text as a TEXT shape at the drawn origin; font names and the options block are skipped by length
- [x] ✅ **Count byte and 16-bit count** — 6.00 — Rodeo: reads — a zero count byte means a 16-bit count follows
- [x] ✅ **Stream stop** — 6.00 — Rodeo: reads — a stream that hits an unknown opcode stops there and reports `stoppedAt` and the reason (`blocks-and-tables.dwf` and `content.dwf` read to the end)
- [ ] 🟡 **Gouraud-shaded polygons** — 6.00 — Rodeo: reads — each triangle (`0x07`, `g`) in the mean of its corners' colours, each polyline segment (`0x11`, `q`) in the mean of its ends'; not interpolated. A Gouraud shape's corner colours are its own: the current colour is the same after it as before (until 2026-12-07 the last corner's colour was kept, which turned the 2,024 lines after the title sheet's logo in `1-IRD-Addition.dwf` white on the white sheet)
- [ ] 🟠 **Indexed colour (colour map)** — 6.00 — Rodeo: counted — the W2D colour map is not read; the AutoCAD index is used instead
- [ ] 🟠 **Macros and block references** — 6.00 — Rodeo: counted — not drawn
- [ ] 🟠 **zlib-compressed W2D blocks** — 6.00 — Rodeo: counted — the compressed blocks (`0x11`, `0x10`, `0x123`) are skipped, not inflated; the samples read had none that mattered
- [ ] 🟠 **Line patterns, raster image opcodes, markup** — 6.00 — Rodeo: counted — markup resources (redlines) are listed as "markup resource (redline, not drawn)"
- [ ] 🟠 **ASCII (textual) W2D in a DWF section** — 6.00 — Rodeo: counted — `parseDwf` counts a section whose stream is not a binary `(W2D` as "textual W2D (not Autodesk's binary form, not read)". `readW2d` reads a bare ASCII `.w2d` (`ocean_90.w2d`: 8825 opcodes, 6977 polylines, no stop), but the in-package case is not wired

### DWFx (XPS sheets)

Code: `web/packages/dwf/src/dwfXps.ts`

- [x] ✅ **OPC package and page order** — DWFx — Rodeo: reads — `FixedDocumentSequence.fdseq` to each `FixedDocument.fdoc` to each `FixedPage` in order; relative part names resolved
- [x] ✅ **Page size and units** — DWFx — Rodeo: reads — XPS units are 1/96 inch, Y down; a 1-inch test page is checked
- [ ] 🟡 **Path** — DWFx — Rodeo: reads — `Data` mini-language (M L H V C Q S A Z, F0/F1, relative lowercase); arcs by SVG endpoint parameterisation, capped at 1024 steps; `Fill` and `Stroke` as `#AARRGGBB` with `StrokeThickness`. Brushes other than a solid colour are skipped and counted. Fill rule F1 (nonzero) is drawn as even-odd
- [ ] 🟡 **Glyphs** — DWFx — Rodeo: reads — `OriginX`, `OriginY`, `FontRenderingEmSize`, `UnicodeString`; drawn in the default font, with cap height 0.72 em. `Indices` and `FontUri` are ignored; embedded obfuscated `.odttf` fonts are not decoded
- [ ] 🟡 **Canvas** — DWFx — Rodeo: reads — `Canvas.RenderTransform` and `Left`/`Top` offsets applied (checked: Left 10, Top 20). The canvas `Name` (`dwfresource_N`) is not used as a layer. Canvases nested more than 64 deep are skipped and counted (a page nested 4,000 deep reads its shallow paths; the Rust and TypeScript readers agree, `dwfWasm.check.ts`)
- [ ] 🟠 **Damaged records** — DWF 6, DWFx — Rodeo: refused — a DataView read past the end of the file is refused as "this DWF is damaged"; not yet checked against a real damaged file (none in the corpus).
- [ ] ⬜ **Image, gradient and clip elements** — DWFx — Rodeo: — — not read; counted as skipped where they are met in a `Path`

### 3D content (eModel, W3D, HSF)

Code: `web/packages/dwf/src/read.ts` (detected and counted only)

- [ ] 🟠 **DWF 6 3D sections (W3D, HSF)** — 6.01, 6.20 — Rodeo: counted — detected by the manifest, not read. `Arbor-Press-3D.dwf` and `3DPublishOut.dwf` are 3D-only and refused with the 3D message
- [ ] 🟠 **DWFx eModel parts** — DWFx — Rodeo: counted — `autodesk-floor-plans.dwfx` has 2 eModel parts beside its 18 sheets (read); `robot-arm.dwfx` is eModel only and refused
- [ ] ⬜ **3D geometry, model tree and properties** — DWF 6, DWFx — Rodeo: — — not read; the stream layout is not in any open source read

## Open questions

- **Fixed in the reader with the Rust port (2026-12-09).** An ASCII W2D number that is missing (the stream cut short or wrong) now ends the stream with an error instead of reading as 0 and consuming nothing, so a damaged count no longer runs on past the data; a `(Layer` index past what the layer opcode can name (65,791) names nothing; XPS path data reads a number of any length (a 64-character window cut long ones short) and a path command with too few numbers counts as unknown instead of throwing a RangeError. The public samples read the same before and after; damaged files can read a few entities fewer.
- No DWF 5.5 file with 2D sheets was found in the public sources tried, so the 5.50 text form is known only by its header.
- No DWF 6.01 file with 2D sheets was found; the one 6.01 sample is 3D only.
- No DWFx written by AutoCAD 2009 was found. The sabrehagen `Demo.dwfx` download returned an HTML page, not a package.
- The fill rule of XPS `F1` (nonzero) is drawn as even-odd. A nonzero fill with overlapping rings may draw holes that a viewer would not show. Not seen in the samples read.
- Gouraud polygons are drawn in the mean of their corners' colours. The logo on `1-IRD-Addition.dwf`'s title sheet is the one sample with them; a true gradient needs a per-corner colour Rodeo's shapes do not have.
- The W2D colour map in indexed-colour files was not located in the samples.
- The DWF Toolkit's C++ source, which would settle the remaining opcode details, is not checked for licence (the mirror has none).
- 2026-12-14, the routing decision for the TypeScript helpers (no format fact): `dwfDrawing` (read.ts) is the TypeScript form of what op 0 already does in Rust, and it runs only when no module is in use, so nothing is routed through it. 2026-12-14, `parsePathData` (XPS path data) went from losing to the TypeScript at every size to routed. Profiling found two causes: its answer was objects, and the module's cubic curves called the engine's `pow` 48 times each (4.2 µs a curve). Op 3 sends the points flat (`xps.rs` `path_data_flat`, rebuilt by `dwfFlat.ts`), and works out the cubic's powers once per parse, since the 12 samples are the same for every curve. It is routed from 18,000 characters (about 650 commands), where it wins the first call and the warm one; `dwfPathRoute.check.ts` (fresh processes) gates it. readDwf still takes op 1 (which parses XPS in Rust) whenever the module is in use, so the routed `parsePathData` is reached only from the TypeScript reader's fallback. The numbers are in web/packages/RUST-COVERAGE.md.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. Read the W2D colour map (indexed colours) so the colours match the viewer. Moves the indexed-colour line to ✅.
2. Inflate the zlib-compressed W2D blocks (`0x11`, `0x10`, `0x123`). Moves the zlib line to ✅ once a sample with them is found.
3. Wire the in-package ASCII W2D case (`fixtures/text-w2d.dwf`) through `readW2d`. Moves the ASCII line to ✅.
4. Decode embedded `.odttf` fonts for XPS Glyphs so text uses the sheet's own font. Moves the Glyphs line to ✅.
5. Read XPS image brushes, gradients and clip, starting with the floor-plan sheets. Moves the image line to 🟡.
6. Find a DWF 5.5 2D file, a 6.01 2D file, and an AutoCAD 2009 DWFx, to test the older versions.
7. Read the 3D streams (W3D, HSF) for the eModel lines. Large, separate work; it moves the 3D lines from 🟠 to 🟡.
