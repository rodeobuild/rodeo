# Format ledger

How much of every CAD, BIM and 3D file format Rodeo understands, part by part and version by version. The goal is every byte of every file, of every program and every version, decoded and understood. Each format has a page here listing every part of its files (header, sections, records, entities, objects, fields) with how far it is decoded, what Rodeo does with it, and what is still unknown, so the next person can pick up where the last one stopped.

This sits under two other ledgers:

- [docs/VERSIONS.md](../VERSIONS.md): which **versions** of each format Rodeo opens and saves (one tick per version).
- [FORMAT.md](../../FORMAT.md) and [docs/RODEO-FORMAT.md](../RODEO-FORMAT.md): the byte-level notes for `.vwx` and `.rodeo`. Other formats' byte notes live in their pages here, or in the spec they point to.

## Status marks

| Mark | Meaning |
|:-:|---|
| ✅ | **Done.** Every byte of this part is understood (its meaning is known, or it is shown to be constant or padding across files), and Rodeo handles it as far as it matters: reads it, writes it, or keeps it when it carries nothing to draw. Only these lines are ticked `[x]`. |
| 🟡 | **Partly decoded.** Rodeo reads or uses it, but some fields or bytes are unknown or guessed, some variants or versions aren't handled, or it was checked on very few files. The line says what is missing. |
| 🟠 | **Located only.** Rodeo can find it (its bounds, its length, its type), skip it or carry it through byte for byte, but doesn't know what is inside. |
| ⬜ | **Not started.** Known to exist, from files, a spec or another project, and nothing is decoded or read yet. |

Each ledger line reads:

```
- [ ] 🟡 **LWPOLYLINE** — R14–2018 — Rodeo: reads, writes — vertices, bulges and widths read; constant width ignored
```

`Rodeo:` says what Rodeo does with the part: `reads` (into the drawing), `writes` (on export or save), `keeps` (carried through unchanged), or `—` (nothing).

The mark is about understanding, `Rodeo:` about use. A part decoded by a library Rodeo ships (openskp, rhino3dm, rvt-rs, cadmpeg, OpenCascade) counts as decoded, and the line says which library; a 🟡 line with `Rodeo: —` is decoded but unused, usually the easiest work left.

## Keeping it up to date

Anyone working on a file format (a reader, a writer, a new format or version, decoding records or fields, reverse-engineering bytes, an import or export fix) updates that format's page in the same commit:

1. **Change the lines you moved.** Tick a part when it is done, move it from ⬜ to 🟡 when Rodeo starts reading it, note the fields you decoded and the ones still unknown.
2. **Log what you found, even if you didn't work on it.** A record type you saw but skipped, a field that differs between versions, a flag nobody has explained, a version marker: add it as a ⬜ or 🟠 line (or under Open questions) with what you saw and where, so a later session can pick it up.
3. **Keep the Versions table and Next list current.** A new version gets a row; finished work leaves Next; new leads join it, best first.
4. **A format with no page yet** gets one copied from [_template.md](_template.md), and leaves [backlog.md](backlog.md).
5. **Run the script**, which checks every page and rewrites the index below:
   `node web/scripts/format-ledger.ts write` (and `check` to only check).

This repository is public. Never name, quote or describe a private sample file, its layers, its text or its client; call it "a private sample".

## Index

<!-- index:start -->
Written by `node web/scripts/format-ledger.ts write` from the pages; don't edit it by hand.

65 pages, 3598 parts: 292 ✅, 2125 🟡, 286 🟠, 895 ⬜. **Done** is the share of a format's parts that are ✅; **Read** counts 🟡 too.

### Programs' own files

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [Vectorworks objects (.vwx)](vwx-objects.md) | 250 | 2 | 212 | 18 | 18 | 1% | 86% | 2026-12-06 | Line markers and drop shadow bytes (125 bytes +1, +5, +6; 101 blur against offset): a private drawing with ea… |
| [Archicad (.pln, .pla, .tpl)](pln.md) | 160 | 1 | 122 | 16 | 21 | 1% | 77% | 2026-12-06 | Wire the per-view element drawings (`geometry.ts`) into the import, so doors, windows, objects and stairs sho… |
| [Vectorworks (.vwx, .sta, .mcd)](vwx.md) | 153 | 29 | 96 | 17 | 11 | 19% | 82% | 2026-12-06 | **Open a Rodeo-written 2026 or 2027 file in Vectorworks (or the free Vectorworks Viewer).** A Vectorworks 202… |
| [AutoCAD DWG (.dwg)](dwg.md) | 146 | 8 | 100 | 19 | 19 | 5% | 74% | 2026-12-06 | Draw WIPEOUT (class) as its fill: read its layout (ACadSharp's readCadImage, see Open questions) and emit its… |
| [Revit (.rvt, .rfa, .rte, .rft)](rvt.md) | 101 | 0 | 83 | 6 | 12 | 0% | 82% | 2026-12-06 | Open a 2010 to 2013 file end to end. Blocked: no public 2010 to 2013 sample found (see Open questions). The 2… |
| [Rhino (.3dm)](3dm.md) | 96 | 1 | 59 | 11 | 25 | 1% | 63% | 2026-12-06 | Keep the z of 2D curves and points on import, so 3D lines and polylines come in at their height. Blocked: the… |
| [Blender (.blend)](blend.md) | 77 | 3 | 42 | 5 | 27 | 4% | 58% | 2026-12-06 | Compare the public 5.x files with a Blender 5 (any install; none here): object counts, face counts and extent… |
| [SketchUp (.skp)](skp.md) | 70 | 0 | 63 | 0 | 7 | 0% | 90% | 2026-12-06 | Elevated and tilted arcs as true 3D arcs: needs an arc kind in the 3D tree (moves the CArcCurve line; the tre… |
| [Allplan (.ndw)](ndw.md) | 50 | 0 | 29 | 12 | 9 | 0% | 58% | 2026-12-06 | Find the class numbers of arcs, texts and hatchings in the 2027 public template files (starting from the 2D l… |
| [Rodeo file (.rodeo)](rodeo.md) | 33 | 25 | 6 | 0 | 2 | 76% | 94% | 2026-12-06 | Check the CRC-32 of each entry when reading, and refuse a damaged one with its name (the CRC-32 line). |
| [MicroStation (.dgn)](dgn.md) | 30 | 0 | 14 | 3 | 13 | 0% | 47% | 2026-12-06 | Find a public V7 DGN with cells, text with each justification, and a 3D file with arcs (the seeds do not have… |
| [3ds Max (.max)](max.md) | 29 | 0 | 0 | 0 | 29 | 0% | 0% | 2026-12-06 | Read BlenderMax's `file-structure.md` (in BlenderMax's docs) (GPL-3.0, so facts and a port of any logic, not… |
| [Tekla Structures (.db1)](db1.md) | 29 | 0 | 0 | 0 | 29 | 0% | 0% | 2026-12-06 | Read tekla-db1-sdk's `src/container.cpp` (AGPL-3.0, so Rodeo can read it but porting needs the licence decisi… |
| [CATIA (.CATPart, .CATProduct, .model)](catpart.md) | 27 | 0 | 0 | 0 | 27 | 0% | 0% | 2026-12-06 | Read cadmpeg's `catia.md` (Apache-2.0) for the nested V5_CFV2 container and the five variant families; that i… |
| [SolidWorks part (.sldprt)](sldprt.md) | 27 | 0 | 8 | 0 | 19 | 0% | 30% | 2026-12-06 | Test the implode streams (1997 to 2010) through the reader with a public sample, and record the result on the… |
| [Navisworks (.nwd, .nwc, .nwf)](nwd.md) | 23 | 0 | 0 | 0 | 23 | 0% | 0% | 2026-12-06 | Read NwcIO's triangle-strip, polyline and stored-normal readers (MIT) and port the logic into a Rodeo reader… |
| [Inventor part (.ipt)](ipt.md) | 22 | 0 | 8 | 0 | 14 | 0% | 36% | 2026-12-06 | Record the Inventor years and their RSe schemas and majors from the public corpus, and fill the years note. M… |
| [Maya (.ma, .mb)](mb.md) | 22 | 0 | 0 | 0 | 22 | 0% | 0% | 2026-12-06 | Read chadrik's `maya_scenefile_parser` (MIT) for the ASCII block splitter and the callback model (`on_create_… |
| [NX and Creo parts (.prt)](prt.md) | 22 | 0 | 9 | 0 | 13 | 0% | 41% | 2026-12-06 | Record, for each public NX and Creo part in the corpus, its release (from the NX product header or the Creo b… |
| [Solid Edge (.par, .asm, .psm)](par.md) | 22 | 0 | 0 | 0 | 22 | 0% | 0% | 2026-12-06 | Read cadmpeg's `solidedge.md` (Apache-2.0) for the stream map and the schema-token rule; move the CFB, `PARAS… |
| [Cinema 4D (.c4d)](c4d.md) | 21 | 0 | 0 | 0 | 21 | 0% | 0% | 2026-12-06 | Read Paul Bourke's 4.x page (1997, with its C++ source) for the 12-byte header and the chunk framing; that fi… |
| [Chief Architect (.plan)](plan.md) | 18 | 0 | 0 | 0 | 18 | 0% | 0% | 2026-12-06 | Find one public Chief Architect sample plan (from the program's own sample set or its help pages) and record… |
| [Fusion (.f3d)](f3d.md) | 18 | 0 | 7 | 0 | 11 | 0% | 39% | 2026-12-06 | Read the timeline's recipes for extrude and revolve (fission's replay is a reference) into parametric feature… |
| [FreeCAD (.FCStd)](fcstd.md) | 17 | 0 | 6 | 0 | 11 | 0% | 35% | 2026-12-06 | Check FCStd placements: a document with two copies of one shape at different placements, read through `readNa… |

### Exchange formats

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [AutoCAD DXF (.dxf)](dxf.md) | 104 | 4 | 73 | 1 | 26 | 4% | 74% | 2026-12-06 | Place turned pictures (rows not along x): Rodeo's image object is square to the axes, so it needs a turned im… |
| [STEP (.stp, .step)](step.md) | 81 | 0 | 60 | 4 | 17 | 0% | 74% | 2026-12-06 | Write curved surfaces from the model (CYLINDRICAL_SURFACE, CONICAL_SURFACE, SPHERICAL_SURFACE, TOROIDAL_SURFA… |
| [IFC (.ifc, .ifcxml, .ifczip)](ifc.md) | 80 | 0 | 57 | 2 | 21 | 0% | 71% | 2026-12-06 | Revit, Archicad or Solibri check of the export (the spatial structure, openings and spaces lines), and record… |
| [Worksheet files (.xlsx, .csv, .txt, .dif, .slk)](xlsx.md) | 54 | 0 | 41 | 0 | 13 | 0% | 76% | 2026-12-06 | Fix the leading-zero export: make `isPlainNumber` use the importer's rule (no leading zero before another dig… |
| [IGES (.igs, .iges)](iges.md) | 48 | 0 | 19 | 5 | 24 | 0% | 40% | 2026-12-06 | Read IGES 5.3 on import in Rodeo for the writer's own entities (110, 126, 128, 142, 144, 186, 502 to 514), so… |
| [ACIS (.sat, .sab)](sat.md) | 46 | 0 | 30 | 6 | 10 | 0% | 65% | 2026-12-06 | Read the `spline` surface and curve subtypes into the model (`nurbs` kinds already exist in `brep.ts`, and `b… |
| [GDTF (.gdtf)](gdtf.md) | 44 | 6 | 17 | 6 | 15 | 14% | 52% | 2026-12-06 | Read Connectors and Properties/PowerConsumption per connector (voltage, frequency and the connector name), so… |
| [gbXML (.gbxml, .xml)](gbxml.md) | 42 | 7 | 21 | 11 | 3 | 17% | 67% | 2026-12-06 | Read the 6.01 and 7.03 XSDs and check every element, attribute and value name in this ledger (the `surfaceTyp… |
| [My Virtual Rig (.mvr)](mvr.md) | 38 | 8 | 9 | 3 | 18 | 21% | 45% | 2026-12-06 | Open an export in a lighting program (Vectorworks Spotlight, Capture, grandMA3 or the GDTF share's MVR viewer… |
| [Parasolid (.x_t, .x_b)](x_t.md) | 33 | 0 | 20 | 4 | 9 | 0% | 61% | 2026-12-06 | Open a bare `.x_b` file through the bare path and show its triangles (the path exists in cadmpeg; Rodeo has n… |
| [JT (.jt)](jt.md) | 23 | 0 | 0 | 0 | 23 | 0% | 0% | 2026-12-06 | Read Siemens' JT v10 file format reference rev B (published) for the header, the TOC and the segment headers,… |
| [USITT ASCII lighting (.asc)](usitt.md) | 19 | 0 | 14 | 0 | 5 | 0% | 74% | 2026-12-06 | Find the convention's text (a copy of the USITT ASCII 3.0 document, or a public console or visualiser export… |

### 3D models and scenes

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [USD (.usd, .usda, .usdc, .usdz)](usdz.md) | 89 | 13 | 53 | 5 | 18 | 15% | 74% | 2026-12-06 | Read `primvars:normals` (and `normals`) into the part, with their interpolation, so shading comes in; moves t… |
| [Autodesk FBX (.fbx)](fbx.md) | 85 | 29 | 35 | 4 | 17 | 34% | 75% | 2026-12-06 | Read LayerElementNormal (Normals with their mapping modes) into the mesh so shading comes in. Needs a normal… |
| [glTF (.glb, .gltf)](glb.md) | 82 | 1 | 55 | 2 | 24 | 1% | 68% | 2026-12-06 | Apply the PNG texture alpha: give `MeshTexture` an alpha field (from `decodePng`'s `rgba[3]`) and let the ren… |
| [Collada (.dae)](dae.md) | 56 | 0 | 42 | 2 | 12 | 0% | 75% | 2026-12-06 | Get a public 1.5.0 Collada with a visual scene (Khronos samples or a SketchUp/Blender 1.5 export) and run `DA… |
| [VRML and X3D (.wrl, .x3d, .x3dv, .x3db)](wrl.md) | 41 | 2 | 22 | 14 | 3 | 5% | 59% | 2026-12-06 | Read an X3D 4.0 file (for example from the Web3D examples), and check the `UNIT` statement and the 4.0 additi… |
| [Wavefront OBJ (.obj, .mtl)](obj.md) | 41 | 13 | 16 | 0 | 12 | 32% | 71% | 2026-12-06 | Keep normals. Planner decision (2026-12-06): not yet. The drawing's meshes keep no normals and no smoothing (… |
| [3MF (.3mf)](3mf.md) | 34 | 1 | 24 | 0 | 9 | 3% | 74% | 2026-12-06 | Draw sphere and hemisphere beam ends (`cap`), apply the `clippingmesh` and prefer the `representationmesh` wh… |
| [3D Studio (.3ds)](3ds.md) | 32 | 1 | 20 | 2 | 9 | 3% | 66% | 2026-12-06 | Find a public 3DS with a master scale other than 1.0 (a 3ds Max or lib3ds test file), and settle the directio… |
| [PLY (.ply)](ply.md) | 32 | 7 | 18 | 4 | 3 | 22% | 78% | 2026-12-06 | Check a big-endian file from a scanner (the Stanford repository's) or from Blender's exporter, and move the b… |
| [AMF (.amf)](amf.md) | 23 | 0 | 16 | 3 | 4 | 0% | 70% | 2026-12-06 | Get the ISO/ASTM 52915 text (paid, or a copy the user has) and check the element names, the unit list and the… |
| [STL (.stl)](stl.md) | 23 | 5 | 16 | 0 | 2 | 22% | 91% | 2026-12-06 | Find a public STL written by VisCAM, SolidView or Materialise (with colours), and check the bit-15 five-bit s… |

### Pages and pictures

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [PDF (.pdf)](pdf.md) | 121 | 2 | 84 | 12 | 23 | 2% | 71% | 2026-12-06 | Caps, joins and mitre limits: apply them once Rodeo's lines have a field for them (the page already notes the… |
| [Photoshop (.psd, .psb)](psd.md) | 68 | 9 | 38 | 15 | 6 | 13% | 69% | 2026-12-06 | Check the header, layer record and channel lines against Adobe's specification text, and open a few Photoshop… |
| [Windows metafile (.emf, .wmf)](emf.md) | 57 | 0 | 43 | 5 | 9 | 0% | 75% | 2026-12-06 | Read LOGFONTW's weight, italic and face name, and map them to a regular, bold or italic face of the drawing's… |
| [SVG (.svg)](svg.md) | 48 | 1 | 36 | 0 | 11 | 2% | 77% | 2026-12-06 | Pictures inside an SVG (`image` with a data URL or a sibling file) placed as image objects, the way DWG IMAGE… |
| [HPGL and HP-GL/2 (.plt, .hpgl)](hpgl.md) | 36 | 0 | 30 | 0 | 6 | 0% | 83% | 2026-12-06 | Trace the missing segments in `ezdxf__PLOTFILE.plt` (180) and `ezdxf__GB01_Stahlbau.plt` (435): the `PE` runs… |
| [Encapsulated PostScript (.eps)](eps.md) | 33 | 0 | 22 | 0 | 11 | 0% | 67% | 2026-12-06 | Run the output through Ghostscript (or another PostScript interpreter) on a set of outputs in the repo, to co… |
| [U3D and PRC (3D in PDF)](u3d.md) | 32 | 0 | 0 | 0 | 32 | 0% | 0% | 2026-12-06 | Read a PDF's 3D annotation and its stream's subtype and length (ties to the 3D annotation line in pdf.md), wi… |
| [DWF (.dwf, .dwfx)](dwf.md) | 21 | 0 | 0 | 0 | 21 | 0% | 0% | 2026-12-06 | Read flyfish-dev/dwf-viewer (AGPL-3.0, so Rodeo can read and port with its licence terms) for the `manifest.x… |

### Survey, GIS and point clouds

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [LAS and LAZ (.las, .laz)](las.md) | 45 | 19 | 7 | 12 | 7 | 42% | 58% | 2026-12-06 | Read the declared bounds (bytes 179 to 226) and compare them with the points, warning when they differ by mor… |
| [ESRI Shapefile (.shp, .shx, .dbf, .prj)](shp.md) | 42 | 0 | 30 | 0 | 12 | 0% | 71% | 2026-12-06 | Add a `shapefile.check.ts` that round-trips a set from `shapefileSet` through `parseShp` and `parseDbf`, and… |
| [CityGML (.gml)](citygml.md) | 38 | 1 | 24 | 6 | 7 | 3% | 66% | 2026-12-06 | Cut each opening out of its wall polygon (a hole in the wall) so a window and its wall share no area (lines `… |
| [E57 (.e57)](e57.md) | 30 | 21 | 4 | 5 | 0 | 70% | 83% | 2026-12-06 | Read `cartesianBounds` and skip scans or packets outside a requested window before decoding (line `cartesianB… |
| [KML (.kml, .kmz)](kml.md) | 30 | 7 | 16 | 6 | 1 | 23% | 77% | 2026-12-06 | Write `innerBoundaryIs` for faces with holes, instead of splitting them into triangles. Moves the holes line'… |
| [LandXML (.xml)](landxml.md) | 29 | 3 | 17 | 5 | 4 | 10% | 69% | 2026-12-06 | Read the tangent-form curves and lines (`PI`, `radius`, `dirStart`, `length`) by chaining from the previous e… |
| [GeoJSON (.geojson, .json)](geojson.md) | 24 | 18 | 6 | 0 | 0 | 75% | 100% | 2026-12-06 | Cut lines and polygons that cross the antimeridian (RFC 7946 section 3.1.9) in the reader, so a world file im… |

### Parts, plug-ins and scripts

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [Archicad library parts and GDL (.gsm, .gdl)](gsm.md) | 230 | 22 | 164 | 30 | 14 | 10% | 81% | 2026-12-06 | Log the unknown command and REQUEST names over the sample corpus (`GDL_CORPUS`): the most frequent of the ⬜ c… |
| [Grasshopper definitions (.gh, .ghx)](gh.md) | 65 | 21 | 35 | 4 | 5 | 32% | 86% | 2026-12-06 | Read every item of a persistent item, not only the first, once a real file with several is found. Moves Persi… |
| [Vectorworks plug-ins (.vso, .vsm, .vst, .vlb)](vwplugin.md) | 36 | 2 | 27 | 1 | 6 | 6% | 81% | 2026-12-06 | Get a Vectorworks-written `.vso`, `.vsm` and `.vst` (the SDK's sample plug-ins, or a plug-in from Vectorworks… |

<!-- index:end -->

## Backlog

Programs and formats with no page yet are listed in [backlog.md](backlog.md), from the open-source survey of 282 CAD, BIM and 3D programs and standards.
