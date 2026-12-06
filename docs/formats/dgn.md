# MicroStation (.dgn)

MicroStation's design file, from Bentley Systems. A `.dgn` holds the drawing as a stream of elements: lines, shapes, text, cells, and so on, each with a level and a symbology. V7 (from 1987, Intergraph's ISFF) is a flat stream of 16-bit words with no container. V8 (from 2001) is an OLE/CFB compound file with zlib-compressed streams. The format is closed; the V7 layout is public in old Intergraph material and in open readers, and the V8 layout is documented only by clean-room work. Rodeo has no reader or writer yet, so every part below is unread.

| | |
|---|---|
| Kind | program |
| Extensions | `.dgn`, `.cel`, `.dgnlib`, `.i.dgn` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#microstation-dgn) has the import/export tick for every version |
| Byte notes | none yet; the V7 element layout is in the readers named under References |
| Rodeo code | none yet (a `.dgn` is refused by name: `web/src/convert/read.ts` `refuse`) |
| Checks | none |
| References | [OpenAEC-Foundation/microstation-dll](https://github.com/OpenAEC-Foundation/microstation-dll) (licence not read; read and tested V7, V8 2004, V8i; CONNECT partly; cites a clean-room spec, SPEC_v0.3.md, not in the repo). [omni360/dgnlib-1.1](https://github.com/omni360/dgnlib-1.1) (MIT; V7 ISFF reader, stale 2014). [OSGeo/gdal](https://github.com/OSGeo/gdal), `ogr/ogrsf_frmts/dgn` (MIT/X; V7 reader and writer; V8 driver needs the closed Teigha library). [dgreen52/dgn-v7-toolchain](https://github.com/dgreen52/dgn-v7-toolchain) (MIT; V7 extract and rebuild via GDAL). Bentley's own MDL and .NET API need MicroStation installed. |
| Test files | none yet. GDAL's `data/seed_2d.dgn` and `data/seed_3d.dgn` are public V7 seed files in the GDAL repo |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| MicroStation V7 (1987) | Intergraph ISFF element stream, not a compound file. The first bytes were not checked in the sources read | First version: a flat stream of 16-bit words; each element starts with a header carrying its type, level and word count | ⬜ nothing read |
| MicroStation V8, 2004 Edition (revision 5) | OLE/CFB container; format revision 5 (microstation-dll's table) | Container becomes OLE/CFB with zlib-compressed streams; models and a richer element set (text styles, cells, shared cells, Parasolid solids) | ⬜ nothing read |
| MicroStation V8i (revision 103 or 104) | Format revision 103 or 104, written in the file. The release year is not in the file | Same container; the revision number, not the year, is what tells V8i files apart | ⬜ nothing read |
| MicroStation CONNECT and 2023+ (revision 202) | Format revision 202 (microstation-dll). Higher revisions are read the same way and reported | Same container; OpenRoads Designer 2024 writes revision 202 like CONNECT. Files from MicroStation 2023 to 2025 without OpenRoads have not been seen by any open reader | ⬜ nothing read |
| `.cel` cell library | V7: the `.cel` extension is kept and cells convert on attach. V8: a DGN file with one model per cell | Same as the DGN revision of the file | ⬜ nothing read |
| `.dgnlib` design library | OLE/CFB (V8 family) per the survey; not verified | Named library of levels, text styles and line styles | ⬜ nothing read |
| `.i.dgn` iModel | OLE/CFB DGN, always read-only. Not verified | A read-only DGN form of the iModel | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read yet, so every line is ⬜.

### V7 container and element stream

Code: none yet. `web/src/import/cfb.ts` already reads the OLE/CFB container for Revit, which the V8 part can reuse.

- [ ] ⬜ **ISFF element stream** — V7 — Rodeo: — — a flat stream of 16-bit words with no container, no file header block; first element and byte order not checked in the sources read
- [ ] ⬜ **Element header** — V7 — Rodeo: — — word 0: type (low 7 bits) and deleted flag; word 1: level and flags; word 2: words to follow. Exact bit positions per dgnlib-1.1 (MIT)
- [ ] ⬜ **Line** — V7 — Rodeo: — — two endpoints, colour, weight and style per element header
- [ ] ⬜ **Line string and shape** — V7 — Rodeo: — — vertex list; a shape is closed
- [ ] ⬜ **Curve and B-spline curve** — V7 — Rodeo: — — poles, weights and knots
- [ ] ⬜ **Ellipse and arc** — V7 — Rodeo: — — centre, axes, rotation and sweep angles
- [ ] ⬜ **Text node and text** — V7 — Rodeo: — — font, size, justification, string
- [ ] ⬜ **Cell header and cell use** — V7 — Rodeo: — — shared or cell instance with origin and range
- [ ] ⬜ **Complex chain and complex shape headers** — V7 — Rodeo: — — a header that groups the component elements that follow it
- [ ] ⬜ **Group data and linkages** — V7 — Rodeo: — — attribute and user data linked to an element
- [ ] ⬜ **Colour table** — V7 — Rodeo: — — the 256-entry colour table element
- [ ] ⬜ **Master units and global origin (header element)** — V7 — Rodeo: — — master and sub units, origin and scale; type and layout not checked in the sources read
- [ ] ⬜ **Level table and symbology** — V7 — Rodeo: — — level names and per-level colour, style and weight
- [ ] ⬜ **Dimension, multi-line and tag elements** — V7 — Rodeo: — — left out by microstation-dll's element table for V7 and V8; no open reader for them found

### V8 container and streams

Code: none yet.

- [ ] ⬜ **OLE/CFB container** — V8 2004 onward — Rodeo: — — MS-CFB file with zlib-compressed streams (microstation-dll, GDAL's DGNv8 driver reads it through Teigha)
- [ ] ⬜ **Stream names and directory** — V8 — Rodeo: — — streams named with a `Dgn~` prefix (`Dgn~H` header, `Dgn~Model`, element streams) per public implementations; exact list not verified here
- [ ] ⬜ **File header and format revision** — V8 2004 (rev 5), V8i (rev 103, 104), CONNECT (rev 202) — Rodeo: — — revision number in the header is the version key; other header fields unknown
- [ ] ⬜ **Model table** — V8 — Rodeo: — — each model (sheet, 2D, 3D) and its settings; layout not read
- [ ] ⬜ **V8 element header and typed bodies** — V8 — Rodeo: — — the V8 element set is a superset of V7 types; per-type layouts are in microstation-dll (spec not in its repo)
- [ ] ⬜ **Levels, level symbology and level filters** — V8 — Rodeo: — — level table per model
- [ ] ⬜ **Colour table and named line styles** — V8 — Rodeo: — — colour table and line style definitions
- [ ] ⬜ **Text styles, text nodes and fonts** — V8 — Rodeo: — — text style table and text node layout
- [ ] ⬜ **Cells and shared cells** — V8 — Rodeo: — — cell definitions and instances
- [ ] ⬜ **Parasolid solids (smart solids)** — V8 2004 onward — Rodeo: — — counted by microstation-dll but not read; the Parasolid payload is the same kind of data as Solid Edge's (see [par.md](par.md)); `web/src/core/parasolid.ts` is Rodeo's existing Parasolid code
- [ ] ⬜ **XAttributes and user data** — V8 — Rodeo: — — attribute handler and XAttribute records on elements
- [ ] ⬜ **Reference attachments (xrefs)** — V8 — Rodeo: — — attachment records and their model and clip settings
- [ ] ⬜ **Dimensions, multi-line and tags** — V8 — Rodeo: — — missing from microstation-dll's table for V8 as for V7
- [ ] ⬜ **Cell libraries (.cel)** — V8 — Rodeo: — — a DGN file with one model per cell (microstation-dll opens them as design files); V7 `.cel` is a V7 stream
- [ ] ⬜ **Design library (.dgnlib)** — V8 family — Rodeo: — — named levels, text styles and line styles; the layout is not verified
- [ ] ⬜ **iModel (.i.dgn)** — MicroStation V8i onward — Rodeo: — — read-only DGN form of the iModel; not verified
- [ ] ⬜ **OpenBuildings and AECOsim objects** — V8 — Rodeo: — — objects on top of DGN; no open source covers them beyond the DGN elements

## Open questions

- The first bytes of a V7 file (the header element and byte order of the 16-bit words) were not checked in any source read. dgnlib-1.1 and GDAL's `dgnlib.h` are the places to check, against `seed_2d.dgn`.
- microstation-dll's clean-room spec (SPEC_v0.3.md) is cited but not in its repo tree, so the V8 element layouts can't be taken from it yet.
- Revisions 103 and 104 both read as "V8i"; what differs between them is not stated.
- Revision numbers above 202 are unknown. Files from MicroStation 2023 to 2025 without OpenRoads have not been seen by microstation-dll.
- Whether V7 and V8 are told apart by signature alone: tika-dgn-detector says it does, but its code was not read.

## Next

1. Read dgnlib-1.1 (MIT) and GDAL's `ogr/ogrsf_frmts/dgn` (MIT/X) for the V7 element header and the line, shape, text, ellipse and arc layouts; that moves the V7 element-header and line lines toward 🟡 once a V7 reader exists.
2. Build a V7 header check on GDAL's public `seed_2d.dgn` and `seed_3d.dgn` (the first element, byte order and the level table) to settle the first open question.
3. Confirm the licence of microstation-dll before reading its code; then take its V8 revision table (rev 5, 103/104, 202) and its element coverage table into the V8 header and element lines.
4. Map the V8 `Dgn~` streams through the existing CFB reader in `web/src/import/cfb.ts`, to move the container and stream-name lines.
5. Read the V7 colour table and level table elements (the file-wide tables) so a V7 import has colours and levels.
6. Reuse Rodeo's existing Parasolid code (`web/src/core/parasolid.ts`) for the V8 smart-solid payload, once the Parasolid stream inside a V8 file is located.
7. Dimensions, multi-line and tag elements for V7 and V8: no open reader found, so start from a sample file and the GDAL element list.
