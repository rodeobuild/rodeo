# Rhino (.3dm)

McNeel's Rhino file, written by openNURBS, the C++ library behind Rhino. A file is a 32-byte start section, then a run of typecode-tagged chunks: tables (settings, properties, layers, materials, objects and the rest) with one record per item, and an end-of-file mark. Each object is a geometry record plus attributes. The format is published in the sense that openNURBS is open source (McNeel's own licence text, read for facts only here); Rodeo reads and writes it through rhino3dm, McNeel's openNURBS compiled to WebAssembly (MIT), and decodes only a few of the chunks itself.

| | |
|---|---|
| Kind | program |
| Extensions | `.3dm` (a Rhino backup, `.3dmbak`, is not handled as its own format; see Open questions) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#rhino-3dm) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; the ledger below is the byte map. Reference: openNURBS `opennurbs_3dm.h`, `opennurbs_archive.cpp` |
| Rodeo code | read: `web/src/import/rhino.ts` (with `rhino3dm.ts`, `rhinoBrep.ts`, `rhinoFields.ts`, `rhinoPages.ts`, `subd.ts`); write: `web/src/export/rhino.ts`, `web/src/export/rhinoTrip.ts` (writing back over an opened file); the Rhino source is kept by `web/src/app/rhinoSource.ts` |
| Checks | `web/src/import/rhino.check.ts` (reader, writer and the archive numbers of Rhino 2 to 8; the hatch pattern table's names, the hatch rings (holes joined and wound open, winding checked), open curves getting no fill, and with `RHINO_SAMPLES` the V8 solid hatches' colours and V7's hole-bearing hatches as outlines; the hatch records against rhino3dm's boxes on V4 and V7; hatch pattern tables built by hand in both layouts (archive 4 and archive 70) and the cut of their lines to a hatch's loops (count, direction, dashes, holes, scale, turn, too-fine families), and with `RHINO_SAMPLES` the V4 and V7 pattern tables and cuts, and V7's hatch scale, rotation and base point against rhino3dm; plot weights built in code (own, layer, none) and V8 caps and joins' three weighted polylines; dimensions and leaders built from known points (linear 8.81, ordinate 12.98, radial R4.29, angular 90°, a two-line leader) and, with `RHINO_SAMPLES`, the V4 example file's own dimensions; 3D lines and points built in code, the V6 and V7 files' raised curves and points and V8's point clouds; a 250,000-point cloud thinned to 1 in 3; the linked-block decision), `web/src/export/rhinoTrip.check.ts` (round trip over an opened file, passes after the round-4 hatch and weight work). `rhinoPages.ts`, `rhinoFields.ts` and `subd.ts` have no check of their own. Run as `npx tsx src/import/rhino.check.ts` (about a minute), with `RHINO_SAMPLES=/Users/cal/Desktop/openvwx-scratch/version-samples/3dm` for the public files |
| References | [mcneel/opennurbs](https://github.com/mcneel/opennurbs) (reference implementation, McNeel licence); [mcneel/rhino3dm](https://github.com/mcneel/rhino3dm) (MIT, the binding Rodeo loads); [cadmpeg](https://github.com/cadmpeg/cadmpeg), its Rhino page (docs/formats/rhino_3dm.md) with the layout tables (licence not checked); the mitcad/Mitcad and getcadcraft/modelcraft readers (not read here) |
| Test files | `docs/learn/files/small-shed.3dm` (in the repo's docs); openNURBS examples V1 to V8 and rhino3dm's test models (not in the repo; the survey's `version-samples/3dm/`, 180 files, logged in `version-samples/SOURCES.tsv`). `RHINO_SAMPLES` reads V4 (hatch with a Squares line pattern, dimensions, `example_file`'s Dashed line), V6 `my_curves` (raised lines), V7 (hatches with Grid, Grid60 and Squares line patterns, `my_points`) and V8 `selective_clipping` (three point clouds, three solid hatches) and V8 `caps_and_joins` (ten linetypes, three weighted polylines). No public V8 file has a line-pattern hatch. Linked blocks: no public file has one (none of the 180 does) |
| Last swept | 2026-12-06 against `2c738aa1` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md. The marker is the 8-character version field at bytes 24 to 31 of the start section, right-justified, after the 24-byte text "3D Geometry File Format ".

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Rhino 1 (1998) | archive `1` | flat chunks, no tables in the same way; end-of-file mark optional (cadmpeg). openNURBS no longer writes it | 🟡 read by rhino3dm (import ticked in VERSIONS.md); Rodeo's own chunk walk not tested on archive 1 |
| Rhino 2 (2000) | archive `2` | table sequence, 4-byte chunk lengths | 🟡 read and written (rhino3dm); extruded solids go as meshes |
| Rhino 3 (2002) | archive `3` | same framing as 2 | 🟡 written and read back; no real Rhino 3 file read |
| Rhino 4 (2007) | archive `4` | same framing as 2; no extrusion objects (Rhino 5 adds them), so Rodeo writes prisms as meshes or polysurfaces | 🟡 read and written; extruded solids go as meshes |
| Rhino 5, legacy grammar (archive `5`) | archive `5` | 4-byte lengths and the V5 grammar; distinct from archive 50 (cadmpeg) | ⬜ no file found: none in `version-samples/3dm`, none on this Mac outside the samples, none in openNURBS' `example_files` (its V5 folder holds archive 50); rhino3dm reads it, Rodeo's own walk treats it as 4-byte (see Open questions) |
| Rhino 5 (2012) | archive `50` | 8-byte chunk lengths from here (`wide` in rhinoPages.ts); extrusion objects first appear | 🟡 written; read files not yet tested (one file held nothing Rodeo draws) |
| Rhino 6 (2018) | archive `60` | 8-byte lengths; a viewport carries its target point (before 6, the target sits on the view); render content with the texture projection modes Rodeo reads | 🟡 read and written |
| Rhino 7 (2020) | archive `70` | no layout change Rodeo's reader depends on | 🟡 written; files read held surfaces with no render mesh |
| Rhino 8 (2023) | archive `80` | no layout change Rodeo's reader depends on; the default written | 🟡 read and written; the default |
| Rhino 9 (2025) | archive `90` (openNURBS 9.x branch) | adds section style, markup and pageview group tables (openNURBS 9.x, May 2025 and Jan 2026, per the survey). Rhino 9 files often have no render mesh that rhino3dm can read, so their breps are meshed by OpenCascade | 🟡 read (breps meshed by OpenCascade); not written; not in docs/VERSIONS.md |

## Ledger

Every part of the file, from the outside in. One line per part.

### Start section and chunk framing

Code: `web/src/import/rhinoPages.ts` (the only chunk walk Rodeo makes itself), `web/src/import/rhino3dm.ts` (rhino3dm does the rest)

- [x] ✅ **Start section: magic and version field** — all — Rodeo: reads — 32 bytes: "3D Geometry File Format " (24 bytes, bytes 0 to 23) and the archive version right-justified in bytes 24 to 31; read by rhinoPages.ts, refused when the magic is wrong (rhino.ts, "it isn't a Rhino 3DM file")
- [ ] 🟡 **Chunk header: typecode and length** — all — Rodeo: reads — typecode 4 bytes LE; length 4 bytes before archive 50, 8 bytes from 50 (`wide`); read in rhinoPages.ts only, for the settings table, the object table (details only) and the view records; the rest is rhino3dm's
- [ ] 🟡 **Short chunk (bit 0x80000000)** — all — Rodeo: reads — no body; the value is the length field itself; handled in rhinoPages.ts `chunk()`
- [ ] 🟡 **CRC chunk (bit 0x8000)** — all — Rodeo: reads — body ends in a 4-byte checksum, which is the CRC-32 (zlib polynomial, seed 0) of the body before it: it matches on 2097 of the 2526 chunks with a stored value across V2 to V8 and rhino3dm's tests (the other 429, on codes 0x20008037, 0x20008025, 0x20008134, 0x20008135 and 0x20008080 and others, are not explained). rhinoPages.ts skips the checksum and checks nothing, so a damaged body is not caught
- [ ] 🟡 **End of table (0xFFFFFFFF)** — all — Rodeo: reads — stops a table's child walk in rhinoPages.ts `kids()`
- [x] ✅ **End-of-file mark** — 2 to 90 — Rodeo: — — chunk 0x7FFF, last in the file; its body is the file's total length (4 bytes in archives 2 to 4, 8 bytes from 50), equal to the file length in all 153 public files that have it; archive 1 files have none (27 of them). Carries nothing to draw, so nothing is read
- [ ] 🟠 **Chunk body of an unknown typecode** — all — Rodeo: keeps — skipped by its length in rhinoPages.ts and by rhino3dm; contents not read
- [ ] ⬜ **Archive 5 (legacy V5 grammar)** — 5 — Rodeo: — — 4-byte values in the legacy grammar; not checked by Rodeo's walk; no file found (see Open questions)

### Properties table

Code: `web/src/import/rhino.ts` (`documentTextOf`), `web/src/import/rhinoFields.ts`

- [ ] 🟡 **Document user text (key and value strings)** — all — Rodeo: reads — `file.strings()` read by rhino3dm, keys starting with "." dropped; feeds the layout fields `%<DocumentText("key")>%` (rhinoFields.ts); the table's position in the file is not checked
- [ ] ⬜ **Notes** — all — Rodeo: — — the file's notes text (openNURBS properties); not read, not written
- [ ] ⬜ **Revision history** — all — Rodeo: — — author, dates and counts of saves; not read, not written
- [ ] ⬜ **Preview image** — all — Rodeo: — — the bitmap Rhino shows in the file browser; not read; export keeps none
- [ ] ⬜ **Application that wrote the file** — all — Rodeo: — — name and version of the writing program; not read

### Settings table

Code: `web/src/import/rhino.ts` (`scan`, `mmPerUnit`), `web/src/import/rhinoPages.ts` (`viewport`, `attributes`), `web/src/export/rhino.ts` (`exportNew`, `exportOver`)

- [ ] 🟡 **Model unit system** — all — Rodeo: reads, writes — the model's units become the frame's millimetres (`mmPerUnit`: Angstroms to light years, printer points and picas, custom and unset taken as millimetres); export writes millimetres, or metres for a drawing reaching more than 100 m from its origin
- [ ] 🟡 **Page unit system** — all — Rodeo: reads — the layouts' paper and detail sizes in millimetres (`pageMm`), else the model's units
- [ ] 🟡 **Model absolute tolerance** — all — Rodeo: writes — 0.001 in the file's units (0.001 mm, or 1 mm in a metre file); not read on import
- [ ] ⬜ **Model angle tolerance** — all — Rodeo: — — not read, not written
- [ ] 🟡 **Named views list (NAMED_VIEW_LIST)** — all — Rodeo: reads — each named view's name and camera (see Viewport record), read in rhinoPages.ts and listed as saved views (Named Views in the Rhino look)
- [ ] 🟡 **Model viewports list (VIEW_LIST)** — all — Rodeo: reads — each model viewport's camera, with kind "model" (`views.model`); layouts are the same list with kind "page"
- [ ] 🟡 **View record: name, viewport, target, attributes** — 6+ (target before 6 on the view) — Rodeo: reads — name (VIEW_NAME); viewport (VIEW_VIEWPORT); target (VIEW_TARGET, or the viewport's own from minor 3); attributes (VIEW_ATTRIBUTES: kind model, page or detail, paper width and height, page number from minor 2)
- [ ] 🟡 **Viewport (ON_Viewport) camera** — all — Rodeo: reads — projection (parallel or perspective, 2 is perspective), location, direction, up and right (unit vectors), frustum (six doubles), target (minor 3); the validity flags gate the camera; the viewport id from minor 1
- [ ] 🟠 **Viewport locks and symmetries** — 6+ — Rodeo: — — 5 bytes skipped after the viewport id (minor 3), meaning unknown
- [ ] 🟡 **Page settings (number)** — all — Rodeo: reads — the layout's page number, taken from the third integer of the page settings chunk inside ON_3dmView attributes (minor 2); the first two integers' meaning is not known
- [ ] ⬜ **Print and page setup (paper, margins, plot style)** — all — Rodeo: — — not read beyond paper size and number
- [ ] ⬜ **Render settings (ambient, sun, skylight, ground plane, render channels)** — all — Rodeo: — — not read; the Rodeo render uses its own
- [ ] ⬜ **Grid, snap and other document settings** — all — Rodeo: — — not read, not written
- [ ] ⬜ **Plug-in and render settings (user data on settings)** — all — Rodeo: — — not read

### Tables

Code: `web/src/import/rhino.ts` (each table through rhino3dm: `layers`, `materials`, `instanceDefinitions`, `groups`, `dimstyles`, `strings`, `views`, `renderContent`, `objects`), `web/src/export/rhino.ts`

- [ ] ⬜ **Bitmap table (pixel bitmaps of Rhino 1 to 4 era)** — 1–4 — Rodeo: — — not read
- [ ] 🟡 **Embedded texture images** — 2+ — Rodeo: reads — image files saved in the file, read by name (`getEmbeddedFileAsBase64`), PNG and JPEG only (`pictureType`); a linked image on another computer counted (NO_IMAGE), a non-picture counted (BAD_IMAGE); the table that holds them is not checked here
- [ ] 🟡 **Texture mapping (uvw transform of a material's bitmap texture)** — 2+ — Rodeo: reads — `uvwTransform` as a 4 × 4 matrix, applied to the render mesh's (u, v); projection by the model's coordinates for Planar (WCS) and Planar (WCS box) (see render content); object-level mapping (box, cylinder, sphere set on an object) not read: rhino3dm 8.35 (JS and Python) exposes no object mapping channel or mapping record, only `TextureMapping` objects a caller makes, so it needs the object attributes record read by hand (see Open questions)
- [ ] 🟡 **Material table (render materials)** — all — Rodeo: reads — diffuse colour (0 to 1 channels), transparency (opacity = 1 − transparency), bitmap texture (`getBitmapTexture`, diffuse or PBR base colour); export writes no materials. Not read: specular, ambient, emission, shine, reflectivity, bump, transparency and reflection maps
- [ ] 🟡 **Render material content (render content tree)** — 6+ — Rodeo: reads — the texture projection mode `rdk-texture-projection-mode` of the bitmap texture or PBR base colour slot: 2 is Planar (WCS), 4 is Planar (WCS box); every other parameter and node not read
- [ ] 🟡 **Linetype table** — all — Rodeo: — — rhino3dm reads each linetype's name, index and segments (`getSegment`: a length and a solid flag, 0 for a dot); `fromAttributes` gives an object's linetype by its source. Rodeo reads none of it: every line comes in solid, and the lengths are printed (paper) distances by default (see Open questions), which the shape contract cannot take yet. Public: V4 `example_file` (Dashed, 1 on and 1 off), `Prarie settle` (five types), V8 `caps_and_joins` (ten types, four of them continuous with caps and joins)
- [ ] 🟡 **Layer table** — all — Rodeo: reads, writes — name and full path (`Walls::Interior`), parent, visible (a layer is off when it or a parent is), colour, render material index; the Default layer becomes None; export writes a layer per design layer and a sublayer per class (`addLayer`, `parentLayerId`). Plot weight is read (`LayerRow.plotWeight`, the weight of its objects' curves when they take their layer's). Not read: linetype, plot colour, locked, layer-level display settings
- [ ] ⬜ **Layer viewport overrides (per-viewport visibility, colour and linetype)** — all — Rodeo: — — not read
- [ ] 🟡 **Group table** — all — Rodeo: reads, writes — each group's name; object group membership (`getGroupList`) as nested groups for top-level objects (`groupedTop`); export writes each group by its id (`groupTable.add`) and the objects' `addToGroup`. Nesting follows the file's membership
- [ ] ⬜ **Font table** — all — Rodeo: — — not read; text comes in as Rodeo's own text, sized from the dimension style
- [ ] 🟡 **Text style and dimension style table** — all — Rodeo: reads — read only for a text's height (`getTextHeight` with the text's own style, else the file's first); the other dimension style fields are not read; export writes none
- [ ] ⬜ **Light table** — all — Rodeo: — — lights in the object table are counted as skipped ("light")
- [ ] 🟡 **Hatch pattern table** — all — Rodeo: reads — each entry's index, name, fill type (0 Solid, 1 Lines) and lines (angle in radians, base point, offset, dashes; `readHatchPatterns`, rhinoHatch.ts), laid out as opennurbs_hatch.cpp writes them: a 1.2 record with the lines inline before archive 60, and 1.0 chunks from 60 (ON_HatchPattern::WriteV5 and WriteV8). Read on V4 (Grid 2 lines, Hatch1 1, Squares 2: archive 4), V7 (all nine: Hatch1, Hatch2 and Hatch3 with 1, 2 and 3 parallel lines, HatchDash with dashes 0.125 and −0.125, Grid, Grid60 at 0, 60 and 120°, Plus, Squares; archive 70) and V8 `selective_clipping` (Solid only). Not checked: archive 50 and 60 (the 1.2 and 1.0 switch), archive 90 (the layout adds fields after the lines, not read), the pattern's `always model distances` and unit fields (see Open questions)
- [ ] 🟡 **Instance definition table (blocks, linked blocks)** — all — Rodeo: reads, writes — each definition's objects read once and placed by each instance's transform (up to 8 levels, `MAX_NEST`); as symbols on import when the file places blocks. Export writes each symbol as a definition (`instanceDefinitions.add`) and each placed symbol as an instance (`addInstanceObject`). Linked (external file) definitions with no objects in the file come in as an empty symbol named by the definition, and a warning names the file they take their objects from (`linkedSourceOf`, `linkedWarnings`); their objects are not read from that file. Linked definitions that keep objects are read from them. Not checked on a real file: rhino3dm can't create one and no public file has one
- [ ] 🟡 **Object table (one record per object)** — all — Rodeo: reads, writes — read through rhino3dm (`objects`); export writes new objects into it, and rhinoTrip.ts writes over an opened file (deleted objects removed by id, the rest kept). Rodeo's own walk reads it only for detail views (below)
- [ ] ⬜ **History record table (construction history)** — 5+ — Rodeo: — — not read; export writes none
- [ ] ⬜ **User data and plug-in table (user data on objects, the document and layers)** — all — Rodeo: — — not read on import; not written; kept only as Rhino writes the file back over it
- [ ] 🟠 **Section style table** — 9 — Rodeo: — — openNURBS 9.x branch (May 2025), per the survey; not read; the walk passes over it, and object counts match the 9.2 beta on the public files tried (see Open questions). Empty (12 bytes, the end-of-table mark only) in all three public Rhino 9 files, `rhino3dm-tests` `layouts.3dm`, `posteffects.3dm` and `subduv.3dm`; no rhino3dm call exposes it
- [ ] 🟠 **Markup table** — 9 — Rodeo: — — openNURBS 9.x branch (Jan 2026), per the survey; not read; the walk passes over it, and object counts match the 9.2 beta on the public files tried (see Open questions). Empty (12 bytes) in the same three public Rhino 9 files; no rhino3dm call exposes it
- [ ] 🟠 **Pageview group table** — 9 — Rodeo: — — openNURBS 9.x branch (Jan 2026), per the survey; not read; the walk passes over it, and object counts match the 9.2 beta on the public files tried (see Open questions). Empty (12 bytes) in the same three public Rhino 9 files; no rhino3dm call exposes it
- [ ] 🟡 **Layouts (page views)** — all — Rodeo: reads — each layout from the view list (`kind` page, its id and paper), in Rhino's page order; its page-space objects as sheet layers, its title block and notes; page number and paper (rhinoPages.ts, rhino.ts `pagesOf`). A layout with no paper is as big as what is on it
- [ ] 🟡 **Layout text fields** — all — Rodeo: reads — rhinoFields.ts fills `DocumentText("key")`, `Date("format")`, `PageName()`, `PageNumber()`, `NumPages()`, `PageWidth()`, `PageHeight()` and `FileName(…)`; any other field shows `####` as Rhino does

### Object attributes

Code: `web/src/import/rhino.ts` (`readObject`, `colourOf`, `materialOf`), `web/src/export/rhino.ts` (`attributes`)

- [ ] 🟡 **Layer index (object's layer)** — all — Rodeo: reads, writes — the object's class is its layer's full path; a layer that is off or an object hidden on its own gets HIDDEN_TAG; export writes the layer index of the design layer and class
- [ ] 🟡 **Colour source and object colour** — all — Rodeo: reads, writes — the four sources: object colour, material colour, parent (block), layer colour (`colourOf`); export writes an object colour for each piece whose colour is set
- [ ] 🟡 **Material source and material index** — all — Rodeo: reads — object, parent, layer or none (`materialOf`); export writes none
- [ ] 🟡 **Object name** — all — Rodeo: reads, writes — becomes the part or shape name; export names each object after Rodeo's object
- [ ] 🟡 **Object visibility and mode** — all — Rodeo: reads — hidden on its own (visible off, or mode Hidden) comes in shown and tagged HIDDEN_TAG; objects on a hidden layer come in with the layer's class, hidden
- [ ] 🟡 **Active space and viewport id** — all — Rodeo: reads — page-space objects go to their layout (by viewport id); model-space objects to the model
- [ ] 🟡 **Object id** — all — Rodeo: reads, writes — read as the source id for rhinoTrip (matching on write-back); a new object gets the id rhino3dm assigns
- [ ] 🟡 **Group list (object's groups)** — all — Rodeo: reads, writes — top-level objects only; see Group table
- [ ] 🟡 **Instance definition flag (object is a block's member)** — all — Rodeo: reads — a block's objects are read through their instances, not on their own (`isInstanceDefinitionObject`)
- [ ] 🟡 **Object plot weight** — all — Rodeo: reads — the pen's weight in millimetres on paper: the object's own (`plotWeight`, when its source says the object), else its layer's, else its block's (`weightOf`, readObject). 0 (the default pen) and negative (not printed) give none, so the drawing's own comes in. Carried on curve shapes only (`pushShape` with the weight), not on text, dimensions, hatch loops, pattern lines or the tree's lines. Checked: a file built in code (own 0.5 mm, layer 0.35 mm, default none) and V8 `caps_and_joins` (three polylines at 2 mm)
- [ ] ⬜ **Object linetype** — all — Rodeo: — — not read into shapes; export writes none. Rhino's linetype for an object comes from `linetypes().fromAttributes(attrs)` (rhino3dm); its lengths are not yet placed (see the linetype table)
- [ ] ⬜ **Object plot colour** — all — Rodeo: — — not read; export writes none
- [ ] ⬜ **Object display order** — all — Rodeo: — — not read
- [ ] ⬜ **Object user strings and user data** — all — Rodeo: — — not read
- [ ] ⬜ **Object decoration, frozen and locked flags, section style** — all — Rodeo: — — not read

### Geometry: points, curves and 2D

Code: `web/src/import/rhino.ts` (`readGeometry`, `curveShape`, `arcShape`, `readDot`, `readText`), `web/src/export/rhino.ts` (`writeFlat`, `writeArc`, `writeText`)

- [x] ✅ **Point (ON_Point)** — all — Rodeo: reads, writes — a point on the plane z = 0 is a locus in plan; one off it is a 3D point in the tree's points (x, y, z in the file's units, its layer's class, its groups); export writes `addPoint` at the object's height
- [ ] 🟡 **Point cloud (ON_PointCloud)** — all — Rodeo: reads — every point as a 3D point in the tree's points (`readPointCloud`), on its layer's class; a cloud of more than 100,000 points keeps every n-th point and says so (`MAX_CLOUD_POINTS`, as PLY's clouds); colours, normals and values not read; a cloud that holds any hidden point (rhino3dm gives no per-point flags) is counted as "point cloud" and left out. V3 to V8 and `file3dm_stuff.3dm` have clouds; none is hidden
- [x] ✅ **Line curve (ON_LineCurve)** — all — Rodeo: reads, writes — a line on z = 0 is a 2D line in plan; one off it is a 3D line in the tree's lines (both ends, in the file's units); export writes `addLine`
- [x] ✅ **Polyline curve (ON_PolylineCurve) and polyline** — all — Rodeo: reads, writes — points in plan when all on z = 0, closed flag (a closed one repeats its first point in the file and loses it in Rodeo); off z = 0 the vertices go to the tree's lines (3D, the same closed flag), the same rule for any other curve sampled; export writes `addPolyline` (a closed one repeats its first point)
- [ ] 🟡 **Arc and circle (ON_ArcCurve)** — all — Rodeo: reads, writes — in planes parallel to XY, read as an arc in plan with its start and sweep counter-clockwise from +x; other planes sampled; export writes `addCircle` or `addArc`
- [ ] 🟡 **Ellipse and other curves (NURBS, poly curves, any other)** — all — Rodeo: reads — sampled into 128 points (`CURVE_SAMPLES`), so the curve is approximate; export writes an ellipse as 64 sampled segments (`ELLIPSE_SEGMENTS`)
- [ ] 🟡 **Text (ON_Text, annotation type Text)** — all — Rodeo: reads — plain text only (`plainText`), its plane origin and angle (plus `textRotationDegrees`), height from its own dimension style (`getTextHeight`, which the V4 example's texts 'Goodbye' 7 and 'Hello' 5 file units agree with: their styles' own text height is 1, so the object carries the size) in millimetres (default 2.5 mm); rich text formatting, alignment and frames not read; export writes a text dot (see Text dot)
- [ ] 🟡 **Text dot (ON_TextDot)** — all — Rodeo: reads, writes — text, point, and `fontHeight` in points (default 14 when 0); a dot with no text is ignored; export writes a dot with its size in points (at least 3)
- [ ] 🟡 **Dimensions (linear, aligned, angular, radial, diameter, ordinate)** — all — Rodeo: reads — linear, aligned, angular, radial and ordinate dimensions come in as 2D linework and text in plan (`rhinoAnnotation.ts`): extension lines, the dimension line, closed triangle arrows, the text at the text point, numbers to 2 decimals (the document's display precision is not in rhino3dm 8.35's API). A dimension in a vertical plane is laid flat in its own plane. Checked in `rhino.check.ts`: 8.81, 12.98, R4.29, 90° built from known points, and the V4 example file's four dimensions read back by the whole reader. Diameter is read as radial but no file with one has been checked; no fill; not written
- [ ] 🟡 **Leader** — all — Rodeo: reads — the leader's points as a polyline, an arrowhead at the first point and the landing line to its text (`leaderShapes`); text plain; open linework takes no fill (null), its arrowhead keeps the drawing's fill. Pen colour: the object's (or layer's) colour, as text and dimensions take it; checked on the V4 example (black on layer 5) and by the pen-colour path, not on a coloured leader
- [ ] 🟠 **Centermark** — all — Rodeo: — — counted as "annotation"; no public file has one and rhino3dm 8.35 has no creation call for one, so it is untested
- [ ] 🟡 **Hatch (ON_Hatch)** — all — Rodeo: reads — boundary loops decoded from the file's own record (`rhinoHatch.ts`: polyline, line, arc and NURBS loops, sampled; a loop of another class counted as "hatch loop"). A solid pattern fills each outer loop in the hatch's colour (the object's, else the layer's, else black), and its holes stay open: each hole is joined to its outer loop by two hidden bridge edges, the loops wound opposite ways, so the nonzero fill leaves them empty (`rhinoHatchFill.ts`; checked by winding number, and on V7's hole-bearing hatches in a browser canvas). Any other pattern is drawn as its outline (fill null), counted as "hatch pattern fill", until Rodeo has hatch patterns. A hole no outer loop holds is an outline. The record is matched to its object by pattern index, scale, rotation and plane origin, each record once; a hatch with no match is counted as "hatch pattern". Hatches inside blocks are not in the object table, so they are counted. A line pattern's lines are cut to the loops as open two-point lines in the hatch's colour, no fill (`hatchStrokes` in rhinoHatch.ts, which places each family as ON_Hatch does: angle turned by the hatch's rotation, base point and offset scaled and turned, the offset turned with its own line, dashes scaled, from origin + the record's base point; `patternStrokes` from dxf.ts). A family too close to draw is left out and counted ("hatch pattern too fine"). Checked: the reader's strokes on V4 (Squares, 1,088 strokes) and V7 (Grid, Grid60, Squares), and by eye in the browser harness on V4's Squares hatch and V7's grid hatches (`web/` dev server, `open-check`); V8 has no public line-pattern hatch. Not yet: the hatch's own fill-colour field, the pattern's units flag (see Open questions), and a hatch whose hole is in a different outer's island (joined to the nearest outer that holds it)
- [ ] 🟠 **Light (ON_Light)** — all — Rodeo: — — counted as "light"; the light's type and position not read
- [ ] 🟠 **Clipping plane (ON_ClippingPlane)** — not checked — Rodeo: — — counted as "other object"
- [ ] 🟠 **Morph control** — not checked — Rodeo: — — counted as "other object"

### Geometry: surfaces and solids

Code: `web/src/import/rhino.ts` (`readMesh`, `readBrep`, `readExtrusion`, `readSurface`, `readSubD`, `meshFaces`), `web/src/import/rhinoBrep.ts` (`rhinoBody`), `web/src/import/subd.ts`, `web/src/export/rhino.ts` (`pieceGeometry`, `prismExtrusion`, `flatFaces`, `pieceMesh`)

- [ ] 🟡 **Mesh (ON_Mesh): vertices and faces** — all — Rodeo: reads, writes — vertices and faces as triangles or quads (a triangle is a quad with its last corner repeated); a face with a bad index or fewer than three corners is counted ("bad face"); each mesh becomes a part. Export writes `addMesh` with coplanar triangle pairs joined into quads, normals split at 30° creases
- [ ] 🟡 **Mesh texture coordinates** — all — Rodeo: reads — `textureCoordinates` when the material has an image (applied through the uvw matrix, or projected in plan for the WCS projections); export writes none
- [ ] ⬜ **Mesh normals and vertex colours** — all — Rodeo: — — not read; the viewer computes its own normals
- [ ] 🟡 **Brep (ON_Brep): faces, render meshes** — all — Rodeo: reads, writes — each face's render mesh (`getMesh`) is a part's faces; a face with none waits for OpenCascade (see below); export writes `addBrep` for flat pieces only (a trimmed plane per part, with its holes)
- [ ] 🟡 **Brep face surface (NURBS form, orientation)** — all — Rodeo: reads — `toNurbsSurface` (points, knots, weights), `orientationIsReversed`, a double-sided flag for a non-solid brep; the face's own surface type is not kept
- [ ] 🟡 **Brep loops and trims** — all — Rodeo: reads — each loop's trims become coedges (edge index, reversal, start and end vertex); a singular trim (a pole, no edge) is dropped; rhino3dm gives no trim curves in a surface's own parameters, so OpenCascade projects the edges onto the surface
- [ ] 🟡 **Brep edges and vertices** — all — Rodeo: reads — each edge's NURBS curve (`toNurbsCurve`) and its end vertices' locations (`location`); edges shared between faces are made once; loop types (outer or inner) not read
- [ ] 🟡 **Breps with no render mesh (OpenCascade meshes them)** — all — Rodeo: reads — the brep is converted to Rodeo's neutral B-rep (rhinoBrep.ts) and meshed by OpenCascade at about the Rhino default (`RHINO_MESHING`); without a mesher they are counted as "surface without a render mesh" and left out
- [ ] 🟡 **Extrusion (ON_Extrusion)** — 5+ — Rodeo: reads, writes — its render mesh is a part; with none saved, `toBrep` then OpenCascade; export writes capped extrusions for prisms (`addExtrusion`) from archive 5 (older versions get meshes; a write-back over an older file turns the file's own extrusions into polysurfaces); the profile and path not read
- [ ] 🟡 **Surface on its own (ON_Surface: NURBS, revolution, sum, plane, sweep)** — all — Rodeo: reads — every Surface class goes through `Brep.createFromSurface` and OpenCascade (no render mesh is kept for a bare surface); each kind is not checked one by one
- [ ] 🟡 **SubD (ON_SubD): control net** — 6+ — Rodeo: reads — vertices (control point, corner flag), faces (vertex ids), creases and sharp edges (both as creases), read by its `vertices`, `faces` and `edges` walks; subdivided by Rodeo (`subd.ts`) up to three levels (fewer for big nets), creases kept sharp; export writes none
- [ ] ⬜ **SubD display mesh and vertex tags (edit state)** — 6+ — Rodeo: — — not read
- [ ] ⬜ **Trim curves in a surface's own parameters** — all — Rodeo: — — rhino3dm gives none; OpenCascade finds trims by projecting the edges (see Brep loops and trims)

### Layouts, views and details

Code: `web/src/import/rhinoPages.ts` (`readRhinoPages`), `web/src/import/rhino.ts` (`pagesOf`, `readPageObject`, `meshView`)

- [ ] 🟡 **Detail view object (ON_DetailView)** — not checked — Rodeo: reads — its rectangle on the page from its bounding box (rhino3dm), its camera (the view inside, its attributes), its scale (`pagePerModel`, from minor 1); the boundary curve chunk is skipped; a detail looking straight down is a live plan viewport at its scale, one from any other side a hidden-line drawing (rhino.ts `pagesOf`)
- [ ] 🟡 **Detail view boundary curve** — 5+ — Rodeo: — — located by its chunk and skipped
- [ ] 🟡 **Object table walk for details** — all — Rodeo: reads — only records whose type is the detail type, with their ON_DetailView class data (rhinoPages.ts); other records are not read by Rodeo's walk

### Export-only content

Code: `web/src/export/rhino.ts`, `web/src/export/rhinoTrip.ts`

- [ ] 🟡 **Write-back over an opened file (kept objects, by id)** — all — Rodeo: keeps, writes — objects the drawing still has and didn't change stay as Rhino saved them; changed ones are moved to their layer or recoloured in place; deleted ones removed by id (rhinoTrip.ts `matchRhino`); new objects written; everything Rodeo doesn't read (hatches, dimensions, SubD, lights, views and render settings) is left in the file as rhino3dm re-writes it, not checked per table
- [ ] 🟡 **Version written (archive 2 to 8)** — 2 to 8 — Rodeo: writes — the file's archive number is asked for (`toByteArrayOptions`, `options.version`); archive 1 and 9 are refused
- [ ] ⬜ **Writing user data, render content, views and materials** — all — Rodeo: — — none written; a new file's views, materials and linetypes are rhino3dm's defaults

## Open questions

Things seen in the code, commits or the survey that nobody has explained yet.

- **Archive 5 against 50.** Rodeo's walk (`wide = version >= 50`) treats archive 5 as 4-byte lengths, which is what the survey says the legacy V5 grammar uses. No archive 5 file was found (none on this Mac outside the samples, none in openNURBS' `example_files` or rhino3dm's tests). The folder `version-samples/3dm/V5` holds archive 50 files only.
- **Rhino 9 breps with no render mesh.** Commit 52ac8eea: rhino3dm 8.35 and the 9.2 beta both leave Rhino 9 breps without a mesh rhino3dm can read. The cause (a Rhino 9 mesh layout rhino3dm can't decode, or meshes not saved) is not known.
- **Chunk checksum.** The 4 bytes at the end of a CRC chunk are CRC-32 of the body in 2097 of 2526 chunks (V2 to V8 and rhino3dm's tests). The other 429 do not match this, and the reason is not known: the misses are on codes 0x20008037 (109), 0x20008025 (89), 0x20008134 (83), 0x20008135 (47) and 0x20008080 (47), among others. Rodeo checks none, so a damaged body is not caught by its own walk; refusing on a mismatch would refuse 17% of good files.
- **Document user text.** Which table holds the strings rhino3dm returns as `file.strings()` is not checked here.
- **Viewport locks and symmetries.** Five bytes after the viewport id (minor 3) are skipped; their values are unknown.
- **Page settings.** The first two integers of the page settings chunk are not known; the third is the page number.
- **Validity flags.** A viewport's camera is dropped when its validCamera or validFrustum flag is 0; what those flags mean in a file written by other Rhino versions is not checked.
- **Trim curves.** rhino3dm gives no trim curves in a surface's own parameters; the OpenCascade route projects edges, which may differ on a very curved surface. No file tested for the difference.
- **Layer "Default".** Rhino's Default layer comes in as None unless off, a choice made for the Rhino look, not a file fact.
- **Hidden by mode.** An object with mode Hidden and one with visible off both get HIDDEN_TAG; the two are not told apart in the file.
- **`.3dmbak`.** The survey says the content is presumed .3dm and not verified. Rodeo does not list it as an extension.
- **Linetype and hatch pattern units.** McNeel's binding docs (rhino3dm's `rhino3dm.d.ts` in the 9.x branch, `Linetype.AlwaysModelDistances`) say linetype patterns and widths are printed (paper) distances unless the linetype's flag is set; the same flag exists on hatch patterns (`ON_HatchPattern`, `m_always_model_distances`, written by openNURBS). rhino3dm 8.35's JS API exposes neither flag, so each file's setting is not known here. Rodeo's pattern strokes and dashes are in the loops' own units (model distances), which is right only when the flag is set. The shape contract (`lineType` in model millimetres, scaled to paper by the layer) cannot express a paper dash, so no linetype is emitted yet (team report asks for a flag on the shape).
- **Raised arcs and curves.** A curve off z = 0 that is not a line or polyline is sampled into 129 points in the tree's lines, so a raised arc or circle is approximate, not an exact arc.
- **Linked blocks.** rhino3dm 8.35 can't create a linked definition (`Add` makes a static one), so the empty-symbol path is checked on its decision only, with the update types rhino3dm names (0 to 3). No public file has one.
- **Object texture mapping.** rhino3dm 8.35 gives no object-level mapping (box, cylinder, sphere, planar on an object) in JS or Python, so the mapping can't be read through it; the mesh's own texture coordinates, saved when Rhino saved the file, are what come in.
- **Rhino 9 tables.** The section style, markup and pageview group tables (0x10000027 to 0x10000029) are empty in the three public Rhino 9 files, so their record layout is not known from a file.
- **Hidden points in a cloud.** rhino3dm gives a cloud's hidden flags only as a count (`hiddenPointCount`), so a cloud with hidden points is left out rather than read.

- **Hatch loop curve class.** Every hatch loop in the public samples (V4, V7, V8) is written under class id `5eaf1119-0b51-11d4-bffe-0010830122f0`, with a NURBS layout (order, control points, weights when rational, knots). The openNURBS copy kept for this work does not name that id, so the loops are read by their layout. They are checked against rhino3dm's boxes: V4 exactly, V7 inside its box, and V8's control points (weighted) give rhino3dm's box exactly, so the curve lies inside it.
- **Hatch pattern index.** Read as a 4-byte int. The copy of openNURBS kept here lacks `Write3dmReferencedComponentIndex`, so the int is assumed from the archives tried; the indices agree with rhino3dm's on V4, V7 and V8. Not tried on archive 90 or on a file whose pattern table differs.
- **Rhino 9 write-back.** In the batch-3 round trip, a Rhino 9 file written back through rhino3dm 8.35 loses tables 0x27, 0x28 and 0x29 and is written as archive 80, where rhino3dm 9.2 beta keeps the tables. This is an export-side risk (`web/src/export/rhinoTrip.ts`), not changed by the reader work.
- **Dimension display precision.** Dimension text uses 2 decimals. rhino3dm 8.35 does not expose the document's length display precision, so a file set to another precision shows a different number.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move. Items 3, 7 and 8 are blocked on shared types (the diffs are in the team report); item 2 on rhino3dm.

1. Linetypes on curves (Linetype table, Object linetype). Blocked on the unit question in Open questions: the shape needs a paper-distance flag on `lineType` (or the planner decides the dashes are paper millimetres). Once it has one, read the linetype by `fromAttributes`, drop the continuous ones (no gap), and check on V4 `example_file`'s Dashed line and V8 `caps_and_joins`. Moves the two lines to ✅ with the flag.
2. Read object-level texture mapping (box, cylinder, sphere, planar set on an object). Blocked on rhino3dm 8.35, which exposes no object mapping in JS or Python: the object attributes record would be read by hand (its mapping channel id and the mapping table), which is a new reader step. Moves Texture mapping's object-level part.
3. Hatch pattern units: find a public file whose hatch or linetype has `always model distances` set (the flag is in the pattern and linetype records, not in rhino3dm 8.35), and decode it by hand. Moves Hatch pattern table's units note and the linetype's flag.
4. Check a linked block on a real file. None of the 180 public files has one and rhino3dm can't create one, so the empty-symbol path is checked on its decision only. A Rhino file with a linked block (from a user) would move Instance definition table to ✅.
5. Find the cause of the 429 chunk CRC misses (codes 0x20008037, 0x20008025, 0x20008134 and others) and find an archive 5 file (none found; see Open questions). Moves CRC chunk and the archive 5 row.
6. Read the Rhino 9 tables (section style, markup, pageview group) once a Rhino 9 file has one with content: all three public Rhino 9 files have them empty. Moves the three Rhino 9 table lines.
7. Read the properties table (notes, application, preview) and the tolerances. Blocked: no MeshFile field for them. Moves the properties and tolerance lines.
8. Read mesh normals and vertex colours, which Rhino uses for shading. Blocked: `MeshPart` has no normals field. Moves Mesh normals and vertex colours.
