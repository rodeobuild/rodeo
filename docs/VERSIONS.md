# Version ledger

<!-- Written by web/scripts/versions.ts from web/src/convert/versions.ts. Change the table there, then run `npx tsx scripts/versions.ts write` in web/. -->

Every version of every file format Rodeo reads or writes, or means to: 348 versions of 84 formats. A row is ticked when Rodeo opens (Import) or saves (Export) that version. Rows that aren't ticked are the work left, and each one is a good first contribution.

| Mark | Meaning |
|:-:|---|
| ✅ | Works. Import: checked with a real file of that version. Export: a reader that is not Rodeo's own accepted the file as that version. |
| 🟡 | Works with the gaps the note names, or was checked only against Rodeo's own reader. |
| ❔ | Should work, as its neighbours do, but no file of that version has been tried. A test file is all it needs. |
| ⬜ | Not supported yet. |

The `--as` column is what picks a version when exporting: the Version menu in the editor's export dialogs, and `rodeo convert in.vwx out.dxf --as 2000` on the command line.

## Summary

| Format | Versions listed | Import | Export |
|---|:-:|---|---|
| [Rodeo file (.rodeo)](#rodeo-file-rodeo-rodeo) | 1 | 1 ✅ | 1 ✅ |
| [Vectorworks](#vectorworks-vwx-mcd) | 26 | 10 ✅ 8 🟡❔ | 13 🟡❔ |
| [AutoCAD DWG](#autocad-dwg-dwg) | 18 | 8 ✅ 7 🟡❔ | ⬜ |
| [Revit](#revit-rvt-rfa) | 18 | 13 ✅ 4 🟡❔ | ⬜ |
| [Archicad](#archicad-pln-pla-tpl) | 23 | 7 ✅ 7 🟡❔ | ⬜ |
| [SketchUp](#sketchup-skp) | 21 | 19 ✅ 2 🟡❔ | 1 ✅ 1 🟡❔ |
| [Rhino](#rhino-3dm) | 8 | 8 ✅ | 7 ✅ |
| [Blender](#blender-blend) | 10 | 9 ✅ 1 🟡❔ | ⬜ |
| [SolidWorks part](#solidworks-part-sldprt) | 1 | 1 🟡❔ | ⬜ |
| [Inventor part](#inventor-part-ipt) | 1 | 1 🟡❔ | ⬜ |
| [Fusion](#fusion-f3d) | 1 | 1 🟡❔ | ⬜ |
| [NX and Creo parts](#nx-and-creo-parts-prt) | 1 | 1 🟡❔ | ⬜ |
| [FreeCAD](#freecad-fcstd) | 1 | 1 🟡❔ | ⬜ |
| [MicroStation](#microstation-dgn) | 5 | 5 🟡❔ | ⬜ |
| [3ds Max](#3ds-max-max) | 5 | 5 🟡❔ | ⬜ |
| [CATIA](#catia-catpart-catproduct-model) | 3 | 1 🟡❔ | ⬜ |
| [Solid Edge](#solid-edge-par-asm-psm) | 3 | 3 🟡❔ | ⬜ |
| [Alibre Design](#alibre-design-ad_prt-ad_smp-ad_asm) | 1 | 1 🟡❔ | ⬜ |
| [IronCAD](#ironcad-ics) | 1 | 1 🟡❔ | ⬜ |
| [eDrawings](#edrawings-eprt-easm-edrw) | 1 | 1 🟡❔ | ⬜ |
| [Creo View](#creo-view-pvz) | 1 | 1 🟡❔ | ⬜ |
| [Shapr3D](#shapr3d-shapr) | 1 | 1 🟡❔ | ⬜ |
| [Plasticity](#plasticity-plasticity) | 1 | 1 🟡❔ | ⬜ |
| [Allplan](#allplan-ndw) | 2 | 2 🟡❔ | ⬜ |
| [Chief Architect](#chief-architect-plan) | 3 | ⬜ | ⬜ |
| [Navisworks](#navisworks-nwd-nwc-nwf) | 1 | 1 🟡❔ | ⬜ |
| [3D Tiles](#3d-tiles-b3dm-i3dm-pnts-cmpt) | 2 | 2 🟡❔ | ⬜ |
| [I3S scene layer package](#i3s-scene-layer-package-slpk) | 5 | 4 🟡❔ | ⬜ |
| [Alembic](#alembic-abc) | 2 | 1 🟡❔ | ⬜ |
| [OFF](#off-off) | 2 | 1 ✅ | ⬜ |
| [AC3D](#ac3d-ac-acc) | 2 | 1 ✅ | ⬜ |
| [DirectX](#directx-x) | 2 | 2 🟡❔ | ⬜ |
| [MilkShape 3D](#milkshape-3d-ms3d) | 2 | 1 ✅ 1 🟡❔ | ⬜ |
| [MagicaVoxel](#magicavoxel-vox) | 2 | 2 ✅ | ⬜ |
| [LightWave 3D](#lightwave-3d-lwo) | 3 | 3 🟡❔ | ⬜ |
| [Houdini](#houdini-geo-bgeo) | 12 | 10 🟡❔ | ⬜ |
| [AVEVA RVM](#aveva-rvm-rvm) | 4 | 3 🟡❔ | ⬜ |
| [Sweet Home 3D](#sweet-home-3d-sh3d) | 3 | 2 🟡❔ | ⬜ |
| [Tekla Structures](#tekla-structures-db1) | 3 | 2 🟡❔ | ⬜ |
| [Cinema 4D](#cinema-4d-c4d) | 4 | 4 🟡❔ | ⬜ |
| [Maya](#maya-ma-mb) | 3 | 3 🟡❔ | ⬜ |
| [AutoCAD DXF](#autocad-dxf-dxf) | 19 | 13 ✅ 3 🟡❔ | 6 ✅ 1 🟡❔ |
| [IFC](#ifc-ifc) | 10 | 3 ✅ 5 🟡❔ | 3 ✅ |
| [STEP](#step-stp-step) | 3 | 2 ✅ 1 🟡❔ | 3 ✅ |
| [OpenCascade BREP](#opencascade-brep-brep-brp) | 4 | 2 ✅ 1 🟡❔ | ⬜ |
| [IGES](#iges-igs-iges) | 4 | 1 ✅ 3 🟡❔ | 1 🟡❔ |
| [Parasolid](#parasolid-x_t-x_b) | 1 | 1 🟡❔ | ⬜ |
| [ACIS](#acis-sat-sab) | 3 | 3 🟡❔ | ⬜ |
| [JT](#jt-jt) | 3 | 3 🟡❔ | ⬜ |
| [My Virtual Rig](#my-virtual-rig-mvr) | 3 | 3 🟡❔ | ⬜ |
| [BCF](#bcf-bcf-bcfzip) | 4 | 4 🟡❔ | 2 🟡❔ |
| [GDTF](#gdtf-gdtf) | 3 | 3 🟡❔ | ⬜ |
| [ESRI Shapefile](#esri-shapefile-shp) | 1 | 1 ✅ | 1 🟡❔ |
| [GeoJSON](#geojson-geojson) | 2 | 2 🟡❔ | ⬜ |
| [LandXML](#landxml-xml-landxml) | 4 | 4 🟡❔ | ⬜ |
| [CityGML](#citygml-gml) | 3 | 3 🟡❔ | ⬜ |
| [CityJSON](#cityjson-json-cityjson-cityjsonl) | 3 | 3 🟡❔ | ⬜ |
| [gbXML](#gbxml-gbxml) | 6 | 6 🟡❔ | ⬜ |
| [DWF](#dwf-dwf-dwfx) | 2 | 2 🟡❔ | ⬜ |
| [Autodesk FBX](#autodesk-fbx-fbx) | 9 | 9 ✅ | 5 ✅ |
| [Collada](#collada-dae-zae-kmz) | 3 | 1 ✅ 2 🟡❔ | 1 ✅ 1 🟡❔ |
| [glTF](#gltf-glb-gltf) | 2 | 2 ✅ | 1 🟡❔ |
| [USD](#usd-usdz-usd-usda-usdc) | 3 | 3 ✅ | 1 🟡❔ |
| [Wavefront OBJ](#wavefront-obj-obj) | 1 | 1 ✅ | 1 🟡❔ |
| [STL](#stl-stl) | 2 | 2 ✅ | 2 ✅ |
| [PLY](#ply-ply) | 2 | 2 ✅ | 2 ✅ |
| [3D Studio](#3d-studio-3ds) | 1 | 1 ✅ | 1 🟡❔ |
| [3MF](#3mf-3mf) | 1 | 1 ✅ | 1 ✅ |
| [VRML and X3D](#vrml-and-x3d-wrl-wrz-x3d-x3dv-x3dz) | 4 | 4 🟡❔ | ⬜ |
| [AMF](#amf-amf) | 1 | 1 🟡❔ | ⬜ |
| [OpenSCAD](#openscad-scad) | 1 | 1 ✅ | ⬜ |
| [3D PDF](#3d-pdf-u3d-prc) | 2 | 1 🟡❔ | ⬜ |
| [E57 point cloud](#e57-point-cloud-e57) | 1 | 1 ✅ | ⬜ |
| [PTX point cloud](#ptx-point-cloud-ptx) | 1 | 1 ✅ | ⬜ |
| [PTS point cloud](#pts-point-cloud-pts) | 1 | 1 ✅ | ⬜ |
| [XYZ point cloud](#xyz-point-cloud-xyz-asc) | 1 | 1 ✅ | ⬜ |
| [LAS point cloud](#las-point-cloud-las-laz) | 6 | 5 ✅ 1 🟡❔ | 1 ✅ |
| [PDF](#pdf-pdf) | 9 | 5 ✅ 4 🟡❔ | 4 ✅ |
| [SVG](#svg-svg-svgz) | 2 | 2 🟡❔ | 1 🟡❔ |
| [Encapsulated PostScript](#encapsulated-postscript-eps) | 1 | ⬜ | 1 🟡❔ |
| [Windows metafile (16-bit)](#windows-metafile-16-bit-wmf) | 1 | 1 🟡❔ | ⬜ |
| [Windows metafile](#windows-metafile-emf) | 2 | 1 ✅ 1 🟡❔ | 1 🟡❔ |
| [HPGL plot file](#hpgl-plot-file-plt-hpgl-hpg-hgl) | 2 | 2 🟡❔ | ⬜ |
| [KML](#kml-kml-kmz) | 2 | 2 🟡❔ | 1 🟡❔ |

## Programs' own files

The files a CAD program saves for itself. Their formats are not published, so each version is worked out from files.

### Rodeo file (.rodeo) (.rodeo)

Checked without the program by: unzip -t and Python's zipfile test the archive; rodeo.json is plain JSON (docs/RODEO-FORMAT.md).

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Rodeo file 1 | "version": 1 | 2026 | ✅ | ✅ | `1` (default) | the first version: the drawing and every file it came from, kept as they were |

### Vectorworks (.vwx, .mcd)

Checked without the program by: pair a file with Vectorworks' own save of it for another year (github.com/lkraider/vwx-rosetta) and compare records.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| MiniCAD 7 (.mcd) | PRONOM 2082, then 0 | 1997 | 🟡 | ⬜ |  | the 2082 signature and the record stream are read (mcd.ts): each layer at its scale, lines, rectangles, ovals, polygons, texts, symbol definitions placed by their instances; arcs, polylines, rounded-rectangle radii and text sizes are not read |
| VectorWorks 8 (.mcd) |  | 1999 | ⬜ | ⬜ |  |  |
| VectorWorks 9 (.mcd) |  | 2001 | ⬜ | ⬜ |  |  |
| VectorWorks 10 (.mcd) |  | 2002 | ⬜ | ⬜ |  |  |
| VectorWorks 11 (.mcd) |  | 2004 | ⬜ | ⬜ |  |  |
| VectorWorks 12 and 12.5 (.mcd) |  | 2005 | ⬜ | ⬜ |  |  |
| Vectorworks 2008 | VW13, format 146 | 2007 | 🟡 | 🟡 | `2008` | reads: 2D only, from the 2010 layout with a 628-byte layer; symbol definitions and plug-in objects are left out; 11 public files read; writes: 2010's layout with 2008's 628-byte layers, every line solid (2008's dash table isn't understood) (write2008.ts); the eleven public 2008 saves read, write back and open again with the same layers, classes and objects; not yet opened in Vectorworks |
| Vectorworks 2009 | VW14 | 2008 | ⬜ | ⬜ |  |  |
| Vectorworks 2010 | VW15, format 153 | 2009 | 🟡 | 🟡 | `2010` | reads: 2D only; one file measured; writes: 2013's narrow layout with 2010's shorter attribute block, layers and classes (write2010.ts), the inverse of the 2010 reader; checked on made-up 2010 records and the rosetta drawings, as no public 2010 file has been found; not yet opened in Vectorworks |
| Vectorworks 2011 | VW16 | 2010 | ⬜ | ⬜ |  |  |
| Vectorworks 2012 | VW17 | 2011 | ⬜ | ⬜ |  |  |
| Vectorworks 2013 | VW18, format 175 | 2012 | 🟡 | 🟡 | `2013` | reads: 2D only; one file measured; writes: as 2016 in 2013's narrow layout; not yet opened in Vectorworks |
| Vectorworks 2014 | VW19 | 2013 | ❔ | ⬜ |  | no file seen; opens if it reads as 2013's or 2016's layout |
| Vectorworks 2015 | VW20 | 2014 | ❔ | ⬜ |  | no file seen |
| Vectorworks 2016 | VW21, format 186 | 2015 | 🟡 | 🟡 | `2016` | reads: 2D, extrudes and sweeps; writes: 2D, extrudes and sweeps in 2016's layout (write2016.ts); walls, dimensions, roofs and plug-in objects written as groups of their lines and shapes; line types, viewports, 3D bodies, images and worksheets left out; not yet opened in Vectorworks |
| Vectorworks 2017 | VW22, format 191 | 2016 | 🟡 | 🟡 | `2017` | reads: record data, images, worksheets and textures are left out; writes: 2018+ bodies without the material slot, 8-bit names (write2017.ts): 40,628 of 41,855 records match Vectorworks' own 2017 export of the same drawing byte for byte; 176 of 187 rosetta drawings open again with every object (roof faces, images and worksheets don't); not yet opened in Vectorworks |
| Vectorworks 2018 | VW23, format 195 | 2017 | ✅ | 🟡 | `2018` | as 2019, with line types in a dash table; checked on three files saved by 2018 and against Vectorworks' own 2018 export of one drawing; not yet opened in Vectorworks |
| Vectorworks 2019 | VW24, format 199 | 2018 | ✅ | 🟡 | `2019` | the 2021 layout written uncompressed with 2019's record headers (write2018.ts); every record of six public 2018 and 2019 saves comes back byte for byte, and all 187 rosetta drawings open again with their objects; styles and their components left out, as Vectorworks' own 2018 export leaves them; not yet opened in Vectorworks |
| Vectorworks 2020 | VW25, format 203 | 2019 | ✅ | ⬜ |  | a public file saved by Vectorworks 2020 reads, converted to 2021's records as it opens; not written: its settings block is 4 bytes shorter than 2021's and where is not measured |
| Vectorworks 2021 | VW26, format 210 | 2020 | ✅ | 🟡 | `2021` | stepped down from 2022: symbol definitions and plug-in objects by rules checked against Vectorworks' own export of one drawing, the default wall style; slab and roof styles, view settings, walls and materials keep the 2022 layout (the export says so); not yet opened in Vectorworks |
| Vectorworks 2022 | VW27, format 214 | 2021 | ✅ | 🟡 | `2022` | stepped down from 2023 by rules checked against Vectorworks' own 2022 saves: components and the default wall, slab and roof styles; other styles, symbol definitions, plug-in objects, materials and walls keep the 2023 layout (the export says so); not yet opened in Vectorworks |
| Vectorworks 2023 | VW28, format 217 | 2022 | ✅ | 🟡 | `2023` | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2024 | VW29, format 220 | 2023 | ✅ | 🟡 | `2024` | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2025 | VW30, format 223 | 2024 | ✅ | 🟡 | `2025` | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2026 | VW31, format 228 | 2025 | ✅ | 🟡 | `2026` | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; a Vectorworks 2026 user reported on 2026-12-18 that drawings saved by Vectorworks 2027 and exported for 2026 open there (what they held is not known); not opened in Vectorworks by Rodeo's own checks |
| Vectorworks 2027 | VW32, format 232 | 2026 | ✅ | ⬜ |  |  |

### AutoCAD DWG (.dwg)

Checked without the program by: LibreDWG's dwgread, ODA File Converter.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| AutoCAD 1.0 | MC0.0 | 1982 | ⬜ | ⬜ |  |  |
| AutoCAD 1.2 | AC1.2 | 1983 | ⬜ | ⬜ |  |  |
| AutoCAD 1.4 | AC1.40 | 1983 | 🟡 | ⬜ |  | matches its LibreDWG text dump by type, order and coordinates; layers, header variables and one FFFF record not read |
| AutoCAD 2.0 | AC1.50 | 1984 | ⬜ | ⬜ |  |  |
| AutoCAD 2.10 | AC2.10 | 1985 | 🟡 | ⬜ |  | matches its DXF twins; REPEAT arrays not expanded, and the 130-byte text style's font not checked |
| AutoCAD 2.5 | AC1002 | 1986 | 🟡 | ⬜ |  | read as 2.6 is; no public file seen, so only a file built in the check |
| AutoCAD 2.6 | AC1003 | 1987 | 🟡 | ⬜ |  | matches its DXF twin; dimensions other than aligned are not read |
| AutoCAD Release 9 | AC1004 | 1987 | 🟡 | ⬜ |  | entities.dwg matches its DXF twin in full (its JUMP record is the second polyline's header); text styles read; dimensions read as 2.6's are; views and most header variables not read |
| AutoCAD Release 10 | AC1006 | 1988 | 🟡 | ⬜ |  | entities.dwg matches its DXF twin in full (its JUMP record is the second polyline's header); text styles read; dimensions read as 2.6's are; views and most header variables not read |
| AutoCAD Release 11 and 12 | AC1009 | 1990 | 🟡 | ⬜ |  | matches its DXF twin object for object; text styles read; dimensions read as 2.6's are; views and most header variables not read |
| AutoCAD Release 13 | AC1012 | 1994 | ✅ | ⬜ |  |  |
| AutoCAD Release 14 | AC1014 | 1997 | ✅ | ⬜ |  |  |
| AutoCAD 2000 to 2002 | AC1015 | 1999 | ✅ | ⬜ |  |  |
| AutoCAD 2004 to 2006 | AC1018 | 2003 | ✅ | ⬜ |  |  |
| AutoCAD 2007 to 2009 | AC1021 | 2006 | ✅ | ⬜ |  |  |
| AutoCAD 2010 to 2012 | AC1024 | 2009 | ✅ | ⬜ |  |  |
| AutoCAD 2013 to 2017 | AC1027 | 2012 | ✅ | ⬜ |  |  |
| AutoCAD 2018 and newer | AC1032 | 2017 | ✅ | ⬜ |  |  |

### Revit (.rvt, .rfa)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Revit 2010 |  | 2009 | 🟡 | ⬜ |  | thirteen public 2010 projects from an Autodesk content set open: walls, and the other elements as see-through boxes; one holding only details opens empty |
| Revit 2011 |  | 2010 | 🟡 | ⬜ |  | one public 2011 project opens: 315 elements, all see-through boxes; 2011 families show their release only |
| Revit 2012 |  | 2011 | 🟡 | ⬜ |  | two public 2012 projects open, their elements as see-through boxes; 2012 families show their categories and types |
| Revit 2013 |  | 2012 | ⬜ | ⬜ |  | no 2013 project is public; 2013 families show their category and types |
| Revit 2014 |  | 2013 | 🟡 | ⬜ |  | Autodesk's public 2014 sample projects open: 811 and 249 objects, 351 of the first drawn as see-through boxes |
| Revit 2015 |  | 2014 | ✅ | ⬜ |  |  |
| Revit 2016 |  | 2015 | ✅ | ⬜ |  |  |
| Revit 2017 |  | 2016 | ✅ | ⬜ |  |  |
| Revit 2018 |  | 2017 | ✅ | ⬜ |  |  |
| Revit 2019 |  | 2018 | ✅ | ⬜ |  |  |
| Revit 2020 |  | 2019 | ✅ | ⬜ |  |  |
| Revit 2021 |  | 2020 | ✅ | ⬜ |  |  |
| Revit 2022 |  | 2021 | ✅ | ⬜ |  |  |
| Revit 2023 |  | 2022 | ✅ | ⬜ |  |  |
| Revit 2024 |  | 2023 | ✅ | ⬜ |  |  |
| Revit 2025 |  | 2024 | ✅ | ⬜ |  |  |
| Revit 2026 |  | 2025 | ✅ | ⬜ |  |  |
| Revit 2027 |  | 2026 | ✅ | ⬜ |  |  |

### Archicad (.pln, .pla, .tpl)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Archicad 8 |  | 2002 | ⬜ | ⬜ |  | refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked) |
| Archicad 9 |  | 2004 | ⬜ | ⬜ |  | refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked) |
| Archicad 10 |  | 2006 | ⬜ | ⬜ |  | refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked) |
| Archicad 11 |  | 2007 | ⬜ | ⬜ |  | refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked) |
| Archicad 12 |  | 2008 | ⬜ | ⬜ |  | refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked) |
| Archicad 13 |  | 2009 | ⬜ | ⬜ |  | refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked) |
| Archicad 14 |  | 2010 | ⬜ | ⬜ |  | refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked) |
| Archicad 15 |  | 2011 | ⬜ | ⬜ |  | refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked) |
| Archicad 16 |  | 2012 | ⬜ | ⬜ |  | refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked) |
| Archicad 17 |  | 2013 | ❔ | ⬜ |  |  |
| Archicad 18 |  | 2014 | ❔ | ⬜ |  |  |
| Archicad 19 |  | 2015 | ❔ | ⬜ |  |  |
| Archicad 20 |  | 2016 | ❔ | ⬜ |  |  |
| Archicad 21 |  | 2017 | 🟡 | ⬜ |  | one public file tried: its stories, layers, walls, slabs, columns, objects (33 placed with their library parts, and its 20 stair treads and risers placed as a flight, though not drawn) and two doors come in; its two doors' width and height agree with their own parameters (0.9 and 2.1 m); its four curtain walls come in with their frames, panels and segments (2026-12-08: 92 of the file's 104 frames belong to them, and their boxes lie on the walls' reference lines), drawn as frames and glass; its lines, polylines, texts, dimensions and groups come in (2026-12-27); its mesh, roofs and windows are not read yet, its stair is not drawn, and its parameter lists now read with their own layout |
| Archicad 22 |  | 2018 | 🟡 | ⬜ |  | a public test project saved back to 22 reads its walls, slab, openings, beams, layers, composites, profiles, objects and drafting as its 26 save does; 10 of its 12 columns are left out (their sections aren't read yet), its surfaces, building materials and fills aren't read, and its doors, windows and objects are boxes (their library parts aren't found) |
| Archicad 23 |  | 2019 | ✅ | ⬜ |  | a public test project saved back to 23 reads as its 26 save does, element for element (walls, slab, openings, beams, columns, objects and drafting); no roofs, meshes, stairs or curtain walls were in it |
| Archicad 24 |  | 2020 | ✅ | ⬜ |  | a public test project saved back to 24 reads as its 26 save does, element for element (walls, slab, openings, beams, columns, objects and drafting); no roofs, meshes, stairs or curtain walls were in it |
| Archicad 25 |  | 2021 | ✅ | ⬜ |  |  |
| Archicad 26 |  | 2022 | ✅ | ⬜ |  | two public projects saved by 26 open whole (the walls, slabs, doors and windows, texts, dimensions, lines and polylines of the DEMO project of Packt's Archicad book); they hold no arcs, splines or fills, which are read as 26's lines are |
| Archicad 27 |  | 2023 | ✅ | ⬜ |  |  |
| Archicad 28 |  | 2024 | ✅ | ⬜ |  | Graphisoft Japan's public 28 sample opens whole: every wall, slab, roof, beam, column, stair, railing and zone |
| Archicad 29 |  | 2025 | ✅ | ⬜ |  |  |
| Archicad 30 |  | 2026 | 🟡 | ⬜ |  | Graphisoft's Austrian and German demo projects read whole under Node (the Austrian one: 256 walls, 93 slabs, 58 roofs, 12 meshes, 45 morphs). Their walls keep no footprint of their own: 73 Austrian walls keep it in a separate object, which is read; the others are drawn from their reference lines. Both close the test browser's page while opening, as the 301 MB Japanese 28 sample does |

### SketchUp (.skp)

Checked without the program by: skpwright's verify (github.com/hew3d/skpwright) reads a 2021-on file record by record and writes it back byte for byte; its mesh command lists the faces and edges.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| SketchUp 3 | {3.0.x} | 2003 | ✅ | ⬜ |  |  |
| SketchUp 4 | {4.0.x} | 2004 | ✅ | ⬜ |  |  |
| SketchUp 5 | {5.0.x} | 2005 | ✅ | ⬜ |  |  |
| SketchUp 6 | {6.0.x} | 2007 | ✅ | ⬜ |  |  |
| SketchUp 7 | {7.0.x} | 2008 | ✅ | ⬜ |  |  |
| SketchUp 8 | {8.0.x} | 2010 | ✅ | ⬜ |  |  |
| SketchUp 2013 | {13.0.x} | 2013 | ✅ | ⬜ |  |  |
| SketchUp 2014 | {14.0.x} | 2014 | ✅ | ⬜ |  |  |
| SketchUp 2015 | {15.0.x} | 2015 | ✅ | ⬜ |  |  |
| SketchUp 2016 | {16.0.x} | 2016 | ✅ | ⬜ |  |  |
| SketchUp 2017 | {17.0.x} | 2016 | ✅ | 🟡 | `2017` (default) | written unless another version is asked for: the format of SketchUp 2013 to 2020, which SketchUp 2017 and newer open; checked with Rodeo's reader, not yet in SketchUp |
| SketchUp 2018 | {18.0.x} | 2017 | ✅ | ⬜ |  |  |
| SketchUp 2019 | {19.0.x} | 2018 | ✅ | ⬜ |  |  |
| SketchUp 2020 | {20.0.x} | 2019 | ✅ | ⬜ |  |  |
| SketchUp 2021 | {21.x.x}, model revision 8 to 11 | 2020 | ✅ | ⬜ |  | a zip container from this version on; SketchUp's own test files (github.com/SketchUp/testup-2) read |
| SketchUp 2022 | {22.x.x}, model revision 13 | 2021 | 🟡 | ⬜ |  | one public file read (SketchUp's testup-2 skp-vff-soft-block.skp, {22.0.0}); not compared with SketchUp |
| SketchUp 2023 | {23.x.x} | 2022 | 🟡 | ⬜ |  | one public file read (openskp's openskptestcube_1_2023.skp, {23.1.315}); not compared with SketchUp |
| SketchUp 2024 | {24.x.x}, model revision 14 | 2023 | ✅ | ⬜ |  |  |
| SketchUp 2025 | {25.x.x}, model revision 17 | 2024 | ✅ | ✅ | `2025` | written as {25.0.571}, revision 17, the revision SketchUp 2026 saves too: skpwright reads back every record and the same faces and edges as Rodeo's reader; not yet opened in SketchUp, and whether SketchUp 2021 to 2024 open it is untested |
| SketchUp 2026 | {26.x.x}, model revision 17 | 2025 | ✅ | ⬜ |  |  |
| SketchUp 2027 | {27.x.x}, model revision 18 | 2026 | ✅ | ⬜ |  |  |

### Rhino (.3dm)

Checked without the program by: rhino3dm (McNeel's openNURBS) writes each version itself, and reads the file back with its archive number.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Rhino 1 | archive 1 | 1998 | ✅ | ⬜ |  | openNURBS no longer writes it |
| Rhino 2 | archive 2 | 2000 | ✅ | ✅ | `2` | extruded solids go as meshes |
| Rhino 3 | archive 3 | 2002 | ✅ | ✅ | `3` | extruded solids go as meshes; 3 files checked (a light bulb, a head, a patch: breps with no render mesh, meshed by OpenCascade), each extent matching its surfaces to the sampling grid |
| Rhino 4 | archive 4 | 2007 | ✅ | ✅ | `4` | extruded solids go as meshes |
| Rhino 5 | archive 50 | 2012 | ✅ | ✅ | `5` | 3 files checked (a disk brake, a teapot, a clip: breps and meshes, the clip in inches), triangles and extents matching what Rodeo drew from the render meshes or OpenCascade's meshing of breps with none; no archive 5 file found |
| Rhino 6 | archive 60 | 2018 | ✅ | ✅ | `6` |  |
| Rhino 7 | archive 70 | 2020 | ✅ | ✅ | `7` | 3 files checked (a Rhino logo of breps, a mesh, a brep and extrusion file), triangles and extents matching the render meshes (OpenCascade meshed one brep face with none) |
| Rhino 8 | archive 80 | 2023 | ✅ | ✅ | `8` (default) |  |

### Blender (.blend)

Checked without the program by: Blender itself, from the command line.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Blender 2.4x | BLENDER_v24x | 2005 | ✅ | ⬜ |  | a scene's objects are read from its list of bases and their faces from MFace records; a public 2.48 file (4-byte addresses) reads with the objects and faces Blender 4.4 finds in it |
| Blender 2.5 to 2.7x | BLENDER-v25x to v27x | 2011 | ✅ | ⬜ |  | public files from 2.52, 2.56 (big-endian), 2.62, 2.69, 2.71, 2.76, 2.77, 2.78 and 2.79 read with the objects and faces Blender 4.4 finds in them |
| Blender 2.8 to 2.9x | BLENDER-v28x, v29x | 2019 | ✅ | ⬜ |  | files saved by 2.80, 2.82, 2.83, 2.91 and 2.93 read with the objects and faces Blender 4.4 finds in them |
| Blender 3.0 to 3.4 | BLENDER-v300 to v304 | 2021 | ✅ | ⬜ |  | zstd-packed from 3.0; public 3.0, 3.2 and 3.3 files read with the objects and faces Blender 4.4 finds in them |
| Blender 3.5 and 3.6 | BLENDER-v305, v306 | 2023 | ✅ | ⬜ |  | meshes keep their positions and corners as attributes from here; public 3.5 and 3.6 files read with Blender 4.4's counts |
| Blender 4.0 to 4.2 | BLENDER-v400 to v402 | 2023 | ✅ | ⬜ |  | public 4.0, 4.1 and 4.2 files read with Blender 4.4's counts and extents |
| Blender 4.3 | BLENDER-v403 | 2024 | ✅ | ⬜ |  | two public files and the brushes Blender 4.4 ships read with the objects and faces Blender finds in them |
| Blender 4.4 | BLENDER-v404 | 2025 | ✅ | ⬜ |  | Blender 4.4 saves the check's own files, and they read with its counts |
| Blender 4.5 | BLENDER-v405 | 2025 | ✅ | ⬜ |  | a public 4.5 file reads with Blender 4.4's counts |
| Blender 5.x | BLENDER17-01v05xx | 2025 | 🟡 | ⬜ |  | the longer header, 64-bit addresses and attribute storage are read; public 5.0 to 5.3 files come in with their meshes, not yet compared with Blender 5 |

### SolidWorks part (.sldprt)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| SolidWorks 2015 and newer |  |  | 🟡 | ⬜ |  | the Parasolid body inside is read; which years is not measured |

### Inventor part (.ipt)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Inventor |  |  | 🟡 | ⬜ |  | which years is not measured |

### Fusion (.f3d)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Fusion 360 |  |  | 🟡 | ⬜ |  |  |

### NX and Creo parts (.prt)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| NX, Creo |  |  | 🟡 | ⬜ |  | which releases is not measured |

### FreeCAD (.fcstd)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| FreeCAD 0.19 to 1.1 |  |  | 🟡 | ⬜ |  | read by Rodeo's own reader (@rodeo.build/fcstd) as FreeCAD shows it: visible objects, their labels, colours, transparency and groups; FreeCAD 1.0's appearances; assemblies posed by their links; schema 4 on FreeCAD's own examples from 0.19 to 1.1. Links to other files, sketches and drawing pages are not drawn |

### MicroStation (.dgn)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| MicroStation V7 |  | 1987 | 🟡 | ⬜ |  | 2D and 3D linework, shapes and text; GDAL's sample files and built files |
| MicroStation V8 2004 Edition | revision 5 (Dgn~H byte 280) | 2004 | 🟡 | ⬜ |  | read through cadkit-wasm 0.5.8 and the DXF reader: levels, colours, line styles, text and cells in plan; 3D elements flat, level colours not kept; public files at revision 5 from MicroStation 8.1 and Teigha DGN, none checked against MicroStation |
| MicroStation V8 XM Edition | revision 9 | 2006 | 🟡 | ⬜ |  | as V8 2004; one public file (MicroStation 8.9.3) |
| MicroStation V8i | revisions 102 to 104 | 2008 | 🟡 | ⬜ |  | as V8 2004; five public files (MicroStation 8.11.5 to 8.11.9), sheets sized by their limits |
| MicroStation CONNECT Edition | revision 202 | 2015 | 🟡 | ⬜ |  | as V8 2004; four public files (MicroStation 10.17, OpenBridge and OpenRoads 10.12) |

### 3ds Max (.max)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| 3ds Max 9 | 3ds max Version: 9.0 in the document summary | 2006 | 🟡 | ⬜ |  | one public file read: its Line splines as polylines through their knots, placed by their nodes; Plane primitives, Bevel and Extrude left out and counted |
| 3ds Max 2012 | 3ds Max Version: 14.00 | 2011 | 🟡 | ⬜ |  | one public file read: a Text spline's outline; its Bevel left out and counted |
| 3ds Max 2013 to 2021 | Version 15.00 to 23.00 | 2012 | ❔ | ⬜ |  | no public file of these years tried |
| 3ds Max 2022 | 3ds Max Version: 24.00 | 2021 | 🟡 | ⬜ |  | one public file read: 43 Editable Poly objects placed by their Position/Rotation/Scale controllers, matching the author's render; Physical materials, modifiers, lights and cameras left out |
| 3ds Max 2023 and newer | Version 25.00 and up | 2022 | ❔ | ⬜ |  | no public file tried |

### CATIA (.catpart, .catproduct, .model)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| CATIA V4 (.model) |  | 1993 | ⬜ | ⬜ |  |  |
| CATIA V5 | V5_CFV2 | 1998 | 🟡 | ⬜ |  | a .CATPart is read through cadmpeg at its level 3: 14 public NIST parts, 11 saved by V5-6R2019 (release 29) and 3 by V5-6R2021 (release 31); one R2019 part comes in with 4 triangles and 693 warnings; .CATProduct assemblies are not read |
| CATIA V6 and 3DEXPERIENCE |  | 2008 | ⬜ | ⬜ |  |  |

### Solid Edge (.par, .asm, .psm)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Solid Edge ST5 | DocVersion2 release 105, Parasolid 25 partition (PARASOLID/STREAM0.P_B) | 2013 | 🟡 | ⬜ |  | one public part (Heart Ring, CC0) read through cadmpeg at its level 2, to its 25.5 mm size; other ST releases not tried; assemblies (.asm) are refused |
| Solid Edge 2025 | DocVersion2 release 225, Parasolid 37 partition (PARASOLID/STREAM0.P_B) | 2025 | 🟡 | ⬜ |  | nine public files (MIT): the six parts and two sheet metal parts read through cadmpeg at its level 2; the assembly is refused |
| Solid Edge 2026 | DocVersion2 release 226, Parasolid 38 transmit file (PARASOLID/STREAM0.X_B) | 2026 | 🟡 | ⬜ |  | 29 public parts, one author's exercises: cadmpeg reads no solid from their transmit stream, so Rodeo's own Parasolid mesher meshes it (shape only, no colours or names); assemblies (.asm) are refused |

### Alibre Design (.ad_prt, .ad_smp, .ad_asm)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Alibre Design 28 |  |  | 🟡 | ⬜ |  | the 18 public 28.1.1 parts and sheet-metal parts read through cadmpeg, at its level 4; assemblies (.AD_ASM) are refused; other releases not tried |

### IronCAD (.ics)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| IronCAD 2025 |  | 2025 | 🟡 | ⬜ |  | the 11 public 2025 PU1 SP2 files read through cadmpeg (parts and assemblies, Parasolid and ACIS bodies), at its level 3; other releases not tried |

### eDrawings (.eprt, .easm, .edrw)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| eDrawings |  |  | ❔ | ⬜ |  | parts (.eprt) are read through cadmpeg, but no public file has been tried; assemblies and drawings are not read |

### Creo View (.pvz)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Creo View |  |  | ❔ | ⬜ |  | read through cadmpeg, but no public file has been tried |

### Shapr3D (.shapr)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Shapr3D |  |  | ❔ | ⬜ |  | its bodies are read through cadmpeg, at its level 4, but no public file has been tried |

### Plasticity (.plasticity)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Plasticity |  |  | ❔ | ⬜ |  | its bodies are read through cadmpeg, but no public file has been tried |

### Allplan (.ndw)

Checked without the program by: the Open BIM Suite's Allplan reader (OpenAEC Foundation), which Rodeo's is ported from.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Allplan drawing file, format 2 | 52 02 02 00 |  | ❔ | ⬜ |  | 3D bodies, macros and 2D lines; read as the Open BIM Suite's specification describes, checked only on files built from it |
| Allplan 2027 | 52 02 03 00 | 2026 | 🟡 | ⬜ |  | 3D bodies, macros, 2D lines, arcs and texts; hatchings, colours and layouts are left out; checked on Allplan's public 2027 template project (all 448 drawings read, 52 with something to draw) |

### Chief Architect (.plan)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Chief Architect X7 | save 2347 at bytes 2 and 3 (0x092B), PNG preview at byte 10 | 2015 | ⬜ | ⬜ |  | refused by name with its version (chiefPlanRefusal); the model is not read; header read from the Chic Cottage sample |
| Chief Architect X14 | save 3418 at bytes 2 and 3 (0x0D5A), PNG preview at byte 10 | 2022 | ⬜ | ⬜ |  | refused by name with its version; the model is not read; header read from the Gardener House sample |
| Chief Architect X17 | save 3967 at bytes 2 and 3 (0x0F7F), PNG preview at byte 40 | 2025 | ⬜ | ⬜ |  | refused by name with its version; the model is not read; header read from the Backcountry sample, and from the Austin and Tucson samples |

### Navisworks (.nwd, .nwc, .nwf)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Navisworks | #LcUStream header, navisworks 448 (lichunk-008) |  | 🟡 | ⬜ |  | NWC and NWD geometry (triangle strips), the model tree as groups and names, colours and property tabs as records; Revit-made files in feet, others taken as metres; polylines, points, text and parametric records left out and counted; a .nwf is refused with the models it names. Two public Revit NWC files (842,079 and 2,437,670 triangles) read |

### Sweet Home 3D (.sh3d)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Sweet Home 3D before 5.3 | no Home.xml entry (only the serialized Home) |  | ⬜ | ⬜ |  | refused: open it in a current Sweet Home 3D, save it, then import that |
| Sweet Home 3D 5.3 to 6.x | <home version='5300'> in Home.xml | 2016 | 🟡 | ⬜ |  | six public example homes: walls, rooms with their floors and ceilings, levels, and furniture, doors, windows and lights with their models; dimensions, labels and polylines are counted |
| Sweet Home 3D 7.x | <home version='7400'> in Home.xml |  | 🟡 | ⬜ |  | six public gallery homes: as 5.3, plus pieces' pitch, roll and colours; baseboards are counted |

### Tekla Structures (.db1)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Tekla Structures 19 | internal format 7.82 in the database header | 2013 | ⬜ | ⬜ |  | two public models: the container and its tables walk, but no 7.82 schema is known, so the model is refused naming its format (Tekla also saves IFC, which is read) |
| Tekla Structures 2020 | internal format 8.95 in the database header | 2020 | 🟡 | ⬜ |  | one public steel model of 152 parts: beams, columns, braces, angles, channels and tubes swept from their frames with exact standard sections and their start and end offsets, and contour plates at their thickness; concrete, bolts, welds and reinforcement are counted; sections with no table (cold-formed channels) are close, not exact |
| Other Tekla releases | other internal formats |  | ❔ | ⬜ |  | refused naming their internal format until a public model of that release is read |

### Cinema 4D (.c4d)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Cinema 4D R12 | QC4DC4D6, release 12xxx, level byte 01 | 2010 | 🟡 | ⬜ |  | public SDK scenes: polygon objects, and cubes, spheres, cylinders, cones, tori and planes built from their settings |
| Cinema 4D R13 to R19 | release 13xxx to 19xxx, level byte 02 | 2011 | 🟡 | ⬜ |  | as R12; some R13 and R14 scenes hold array types not decoded yet and are refused naming their release |
| Cinema 4D R20 to R26 and S22 to S26 | release 20xxx to 26xxx | 2018 | 🟡 | ⬜ |  | as R12; one R23 scene is refused on an array type not decoded yet |
| Cinema 4D 2023 to 2026 | release year × 1000 + build (2026201) | 2022 | 🟡 | ⬜ |  | a public 2026 scene's polygon objects read (1,536 triangles); 2025 primitives read |

### Maya (.ma, .mb)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Maya ASCII (.ma) | //Maya ASCII <year> scene |  | 🟡 | ⬜ |  | public files from Maya 2009, 2012, 2015 to 2019 and 2022 to 2024 read: meshes kept as data, polyCube, polySphere, polyCylinder, polyCone, polyPlane and polyTorus with their tweaks, transforms with pivots, rotate order and instances, shading-group colours; meshes made by other modelling history, NURBS, deformers and textures left out and counted |
| Maya binary, 32-bit (FOR4, to 2013) | FOR4 group of form Maya |  | 🟡 | ⬜ |  | one public Maya 8.0 file read (a polyCube): the same scene model as .ma |
| Maya binary, 64-bit (FOR8, 2014 on) | FOR8 group of form Maya | 2014 | ❔ | ⬜ |  | read on a file the check builds; no public 2014 or later binary file found |

## Exchange formats

Published formats made for passing drawings and models between programs.

### AutoCAD DXF (.dxf)

Checked without the program by: ezdxf's audit, LibreDWG, GDAL's ogrinfo.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| AutoCAD 1.0 | MC0.0 | 1982 | ⬜ | ⬜ |  |  |
| AutoCAD 1.2 | AC1.2 | 1983 | ⬜ | ⬜ |  |  |
| AutoCAD 1.4 | AC1.40 | 1983 | ⬜ | ⬜ |  | the one file tried isn't in group codes, the layout every later DXF has |
| AutoCAD 2.0 | AC1.50 | 1984 | ❔ | ⬜ |  | no file seen |
| AutoCAD 2.10 | AC2.10 | 1985 | 🟡 | ⬜ |  | its REPEAT arrays come in as their first item |
| AutoCAD 2.5 | AC1002 | 1986 | ❔ | ⬜ |  | no file seen |
| AutoCAD 2.6 | AC1003 | 1987 | ✅ | ⬜ |  |  |
| AutoCAD Release 9 | AC1004 | 1987 | ✅ | ⬜ |  |  |
| AutoCAD Release 10 | AC1006 | 1988 | ✅ | ⬜ |  |  |
| AutoCAD Release 11 and 12 | AC1009 | 1990 | ✅ | 🟡 | `r12` (default) | text beyond ASCII is written as UTF-8, which Release 12 readers show wrongly |
| AutoCAD Release 13 | AC1012 | 1994 | ✅ | ⬜ |  |  |
| AutoCAD Release 14 | AC1014 | 1997 | ✅ | ⬜ |  |  |
| AutoCAD 2000 to 2002 | AC1015 | 1999 | ✅ | ✅ | `2000` |  |
| AutoCAD 2004 to 2006 | AC1018 | 2003 | ✅ | ✅ | `2004` |  |
| AutoCAD 2007 to 2009 | AC1021 | 2006 | ✅ | ✅ | `2007` |  |
| AutoCAD 2010 to 2012 | AC1024 | 2009 | ✅ | ✅ | `2010` |  |
| AutoCAD 2013 to 2017 | AC1027 | 2012 | ✅ | ✅ | `2013` |  |
| AutoCAD 2018 and newer | AC1032 | 2017 | ✅ | ✅ | `2018` |  |
| Binary DXF (Release 10 on) | AutoCAD Binary DXF |  | ✅ | ⬜ |  | read as its ASCII twin reads; Rodeo writes ASCII |

### IFC (.ifc)

Checked without the program by: IfcOpenShell's validate; the buildingSMART validation service.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| IFC 1.5.1 | IFC151 | 1998 | ⬜ | ⬜ |  |  |
| IFC 2.0 | IFC20 | 1999 | ⬜ | ⬜ |  |  |
| IFC 2x | IFC2X_FINAL | 2000 | 🟡 | ⬜ |  | four public files (ArchiCAD 7, ADT 2005 and 2006, Allplan) open; web-ifc warns on two, and no second reader opens 2x to compare |
| IFC 2x2 | IFC2X2_FINAL | 2003 | 🟡 | ⬜ |  | five public files open (Revit 9, the EDM Revit 17 exporter, ArchiCAD 8.10 and 10, Allplan), read through IFC 2x3 with the header renamed; 2x2-only entities are not read and IFC-JSON and IFC-XML 2x2 are still refused |
| IFC 2x3 TC1 | IFC2X3 | 2007 | ✅ | ✅ | `2x3` | meshes go as face-based surface models, which this schema has |
| IFC 4 RC4 (a draft of IFC 4) | IFC4RC4 | 2012 | 🟡 | ⬜ |  | one public file (IFC Engine DLL 1.03 beta) read as IFC 4 with a note: web-ifc has no draft schema |
| IFC 4 ADD2 TC1 | IFC4 | 2017 | ✅ | ✅ | `4` (default) | textures read (in the file, or beside it in an IFC-ZIP) and written as pictures in the file |
| IFC 4.1 | IFC4X1 | 2018 | 🟡 | ⬜ |  | withdrawn; 6 public files read through web-ifc; alignments aren't meshed |
| IFC 4.2 | IFC4X2 | 2019 | 🟡 | ⬜ |  | withdrawn; 5 of 6 public files read through web-ifc; one web-ifc refuses |
| IFC 4.3 ADD2 | IFC4X3_ADD2 | 2024 | ✅ | ✅ | `4x3` | bridges and roads read; alignments and TIN terrain aren't meshed; textures read and written as in IFC 4 |

### STEP (.stp, .step)

Checked without the program by: OpenCascade reads it back (occt-import-js, and the OCP Python package), and each entity is checked against the schema's EXPRESS.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| AP203 (configuration controlled design) | CONFIG_CONTROL_DESIGN | 1994 | ✅ | ✅ | `ap203` | the CAx-IF's AS1 assembly in AP203 edition 2 reads; written as edition 1, which has no colours or layers, so they are left out |
| AP214 (automotive design) | AUTOMOTIVE_DESIGN | 2001 | ✅ | ✅ | `ap214` (default) | the CAx-IF's AS1 assembly and an Inventor assembly read |
| AP242 edition 1 (managed model-based 3D engineering) | AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF | 2014 | 🟡 | ✅ | `ap242` | Rodeo's own AP242 files read back; the one outside file tried held no shapes |

### OpenCascade BREP (.brep, .brp)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| CASCADE Topology V1 | CASCADE Topology V1, (c) Matra-Datavision |  | ✅ | ⬜ |  | OpenCascade's public sample shapes and FreeCAD's parts: faces meshed by OpenCascade, taken as millimetres; a shape with no faces is refused |
| CASCADE Topology V2 | CASCADE Topology V2 |  | ❔ | ⬜ |  | the same reader (adds triangulation normals); no public file written by OpenCascade found |
| CASCADE Topology V3 | CASCADE Topology V3 |  | ✅ | ⬜ |  | public test shapes (a box, a cone, a torus) read |
| BinTools binary BREP | Open CASCADE Topology V1 (binary) |  | ⬜ | ⬜ |  | refused: write it as text BREP or export STEP |

### IGES (.igs, .iges)

Checked without the program by: OpenCascade reads it back.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| IGES 4.0 | version flag 6 | 1988 | 🟡 | ⬜ |  | two public files (in metres and in inches) read at their own size; a CSG-only file is refused; not compared with another reader |
| IGES 5.1 | version flag 9 | 1991 | 🟡 | ⬜ |  | three public files read: two by OpenCascade, a wireframe one by Rodeo's own reader; not compared with another reader |
| IGES 5.2 | version flag 10 | 1993 | 🟡 | ⬜ |  | one public file Rhino wrote reads at its own size (its header's miscounted string made OpenCascade take inches); not compared with another reader |
| IGES 5.3 | version flag 11 | 1996 | ✅ | 🟡 | `5.3` (default) | Inventor 2019's 10 mm cube reads; the files written are read back by OpenCascade only |

### Parasolid (.x_t, .x_b)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Parasolid text and binary |  |  | 🟡 | ⬜ |  | read through cadmpeg: binary bodies such as SolidWorks, NX and Onshape write; some text files come in empty and are refused |

### ACIS (.sat, .sab)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| ACIS 1.6 to 7.0 | 106 to 700 |  | 🟡 | ⬜ |  | 106 (Release 13 and 14) and 400 (AutoCAD 2000) read from public DWG and DXF files, 105 to 700 from public .sat files (Inventor, ConceptFORGE); spline faces with an approximation read; a .sat or .sab file opens on its own, each body meshed by OpenCascade |
| ACIS R8 and newer (Spatial) | 800 and up |  | 🟡 | ⬜ |  | numbered SAT 2000 to 3100 read from public files (adapy, ANSYS, NIST); 800 to 1999 untried; tolerant edges and vertices not read |
| Autodesk ShapeManager (AutoCAD 2004 and newer) | 20800 to 22300 |  | 🟡 | ⬜ |  | every number AutoCAD writes, from 2004's 20800 to 2018's 22300, read from public DWG and DXF files; a .sat or .sab file opens on its own, each body meshed by OpenCascade |

### JT (.jt)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| JT 8 | Version 8.0 / 8.1 in the 80-byte header |  | 🟡 | ⬜ |  | three public 8.0 and 8.1 files read: the scene graph with its transforms, names, colours and units, and tri-strip shapes plain or packed (bitlength, Huffman, arithmetic); B-rep, PMI and line sets left out |
| JT 9 | Version 9.5 in the 80-byte header |  | 🟡 | ⬜ |  | the scene graph reads and the tri-strip shapes of the topologically compressed rep decode to positions and faces: example_block matches the 8.1 block (12 triangles, same box); the plate's parts are closed with the 8.0 boxes; normals, colours and texture coordinates are not read. JT 9 files are not exported |
| JT 10 | Version 10.x in the 80-byte header |  | 🟡 | ⬜ |  | segments in XZ (LZMA2) read, the scene graph reads, and the tri-strip shapes of the topologically compressed rep decode to positions and faces: the public example block gives the 8.1 block's 12 triangles and box; normals, colours and texture coordinates are not read; a segment of an unknown type is skipped. JT 10 files are not exported |

### My Virtual Rig (.mvr)

Checked without the program by: mvr.xsd and gdtf.xsd (github.com/mvrdevelopment/tools) validate the scene and its GDTFs; pymvr and pygdtf (open-stage) read them.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| MVR 1.4 | verMajor="1" verMinor="4" |  | 🟡 | ⬜ |  | two public files, 80 instruments: hanging point, unit, type, address, layer, and from the GDTF files inside each instrument's mode footprint, power, weight and beam |
| MVR 1.5 | verMajor="1" verMinor="5" |  | 🟡 | ⬜ |  | the rig's layers, fixtures, trusses, supports, scene objects and groups, with their placements, the GDTF files inside, and each scene object's 3DS or glTF mesh; two public files with 73 instruments and 100 meshes read. The editor writes a drawing's instruments in this version (Stage > Lighting Paperwork > Export MVR) |
| MVR 1.6 | verMajor="1" verMinor="6" | 2023 | ❔ | ⬜ |  | no 1.6 file tried; read the way 1.5 is |

### BCF (.bcf, .bcfzip)

Checked without the program by: bcf.check reads buildingSMART's 72 public test files; their own snapshots are the ground truth for the cameras.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| BCF 1.0 |  |  | ❔ | ⬜ |  | no 1.0 file found |
| BCF 2.0 | VersionId="2.0" |  | 🟡 | ⬜ |  | 33 public files: topics, comments and cameras as saved views and a worksheet; components' selection, visibility and colours counted |
| BCF 2.1 | VersionId="2.1" |  | 🟡 | 🟡 | `2.1` (default) | 20 public files, as 2.0; written from the model with topics, comments, viewpoints, cameras, components and snapshots (the models' and documents' own files are not written) |
| BCF 3.0 | VersionId="3.0" |  | 🟡 | 🟡 | `3.0` | 19 public files, as 2.0, with the aspect ratio; a perspective view matches its snapshot on the test model; written as 2.1 is, with comments and viewpoints inside the Topic |

### GDTF (.gdtf)

Checked without the program by: gdtf.xsd (github.com/mvrdevelopment/tools) validates description.xml; pygdtf (open-stage) reads the file.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| GDTF 1.0 | DataVersion="1.0" |  | 🟡 | ⬜ |  | the fixture's 3D look from its 3DS and glTF models, scaled to the sizes the description gives; 3 public files read, one stored with bzip2 is refused |
| GDTF 1.1 | DataVersion="1.1" |  | 🟡 | ⬜ |  | the 3D look, modes, footprints, beams, power and weight; 8 public files read |
| GDTF 1.2 | DataVersion="1.2" | 2022 | 🟡 | ⬜ |  | as 1.1; 2 public files read. Not saved on its own; written only inside an MVR export, one generic file per instrument type (one mode, a primitive body, beam, power and weight), valid against gdtf.xsd and read by pygdtf |

### ESRI Shapefile (.shp)

Checked without the program by: pyshp (MIT) reads a written set back, its record counts and bounds; GDAL's ogrinfo does the same where it runs.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Shapefile |  | 1998 | ✅ | 🟡 | `shp` (default) | the format has one version; Z, M and MultiPatch shapes are read (MultiPatch as meshes, Z shapes flat), and an export georeferenced in UTM or Pseudo-Mercator writes its .prj |

### GeoJSON (.geojson)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| GeoJSON 2008 | "crs" member | 2008 | 🟡 | ⬜ |  | named CRS84, EPSG:4326 and metre systems are used; a linked crs is not followed |
| GeoJSON (RFC 7946) |  | 2016 | 🟡 | ⬜ |  | every geometry type, properties and text sequences; the antimeridian is not cut |

### LandXML (.xml, .landxml)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| LandXML 1.0 | version="1.0" | 2002 | ❔ | ⬜ |  | read as 1.2 is; no 1.0 file found to try |
| LandXML 1.1 | version="1.1" | 2006 | 🟡 | ⬜ |  | two public files: surfaces, alignments, parcels; spirals as chords, profiles counted |
| LandXML 1.2 | version="1.2" | 2008 | 🟡 | ⬜ |  | 37 public files: TIN surfaces, points, alignments, parcels, plan features; surveys and cross-sections counted |
| LandXML 2.0 | version="2.0" |  | 🟡 | ⬜ |  | two public files; surface textures not read |

### CityGML (.gml)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| CityGML 1.0 | citygml/1.0 | 2008 | 🟡 | ⬜ |  | four public files: buildings LoD1 and LoD2, relief; textures counted |
| CityGML 2.0 | citygml/2.0 | 2012 | 🟡 | ⬜ |  | six public files, LoD2 to LoD4 and an ADE; library implicit geometry counted |
| CityGML 3.0 | citygml/3.0 | 2021 | 🟡 | ⬜ |  | five public files; classes past buildings unchecked |

### CityJSON (.json, .city.json, .city.jsonl)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| CityJSON 1.0 | "version": "1.0" | 2019 | 🟡 | ⬜ |  | 13 public files; each object's highest LoD, textures counted |
| CityJSON 1.1 | "version": "1.1" | 2021 | 🟡 | ⬜ |  | 14 public files, counts equal cjio's; textures counted |
| CityJSON 2.0 | "version": "2.0" | 2023 | 🟡 | ⬜ |  | 4 public files and a CityJSONSeq; textures counted |

### gbXML (.gbxml)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| gbXML before 0.37 |  |  | 🟡 | ⬜ |  | spaces' shell surfaces and openings; 5 public files read |
| gbXML 0.37 | version="0.37" |  | 🟡 | ⬜ |  | surfaces, openings, constructions and window types; 33 public files read |
| gbXML 5.10 to 5.12 | version="5.1x" |  | ❔ | ⬜ |  | no file found |
| gbXML 6.00 and 6.01 | version="6.01" |  | 🟡 | ⬜ |  | 6.01: 4 public files read; no 6.00 file found |
| gbXML 7.02 to 7.04 | version="7.03" |  | 🟡 | ⬜ |  | 7.03: 3 public files read; no 7.02 or 7.04 file found |
| gbXML 8.01 | version="8.01" |  | ❔ | ⬜ |  | no file found |

### DWF (.dwf, .dwfx)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| DWF 6 | (DWF V06.00) then a ZIP package | 2004 | 🟡 | ⬜ |  | each 2D sheet (ePlot section, W2D stream) as a sheet layer: lines, polylines, circles, ellipses, fills, text, colours and layers; 6.00 and 6.20 files read; 3D sections (W3D, HSF), compressed W2D blocks and indexed colour maps not read; DWF 5.5 and older (text DWF) refused by version |
| DWFx | OPC ZIP with XPS FixedPages | 2007 | 🟡 | ⬜ |  | each sheet's XPS paths, glyphs and canvases as a sheet layer; embedded fonts drawn in the default font, image brushes and gradients left out; a 3D-only DWFx refused |

### KML (.kml, .kmz)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| KML 2.2 | kml/2.2 | 2008 | 🟡 | 🟡 | `2.2` (default) | placemarks, folders and styles' colours; ground overlays and network links are not read |
| KML 2.3 | kml/2.3 | 2015 | 🟡 | ⬜ |  | Google's gx: tracks read; no 2.3 file tried |

## 3D model formats

Meshes and scenes.

### 3D Tiles (.b3dm, .i3dm, .pnts, .cmpt)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| 3D Tiles 1.0 | b3dm, i3dm, pnts and cmpt tiles (version 1) under a tileset.json with asset.version 1.0 | 2019 | 🟡 | ⬜ |  | Cesium's public sample tilesets: batched models, instanced models (one copy per instance), point clouds and composites, placed by each tile's transform and turned from earth-centred to east-north-up; Draco-compressed glTF is decoded; batch tables and point colours are not read |
| 3D Tiles 1.1 | glTF (.glb) content under a tileset.json with asset.version 1.1 | 2022 | 🟡 | ⬜ |  | Cesium's public 1.1 samples: glTF content and multiple contents read; implicit tiling and metadata are not |

### I3S scene layer package (.slpk)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| I3S 1.6 | store.version 1.6, per-node index documents |  | 🟡 | ⬜ |  | a public integrated mesh (WGS 84) reads as triangles in a local east-north-up frame; textures are not applied |
| I3S 1.7 | store.version 1.7, node pages and geometryDefinitions |  | 🟡 | ⬜ |  | a public 3D object layer (1,041,800 triangles) reads from its uncompressed buffers, and one with its Draco buffers alone reads the same; textures are not read |
| I3S 1.8 | store.version 1.8 |  | 🟡 | ⬜ |  | a public Web Mercator layer reads, scaled to true metres, Draco buffers too |
| I3S 1.9 and 1.10 | store.version 1.9 or 1.10 |  | ❔ | ⬜ |  | no public file read yet |
| I3S 2.0 point cloud | layerType PointCloud, lepcc-xyz |  | ⬜ | ⬜ |  | LEPCC-compressed points are not decoded: refused |

### Alembic (.abc)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Alembic 1.0 to 1.1 (HDF5) | \x89HDF magic | 2011 | ⬜ | ⬜ |  | refused: re-export with any Alembic 1.5 or later exporter (Ogawa), then import that |
| Alembic 1.5 on (Ogawa) | Ogawa magic | 2013 | 🟡 | ⬜ |  | public test archives: polygon meshes and subdivision cages placed by their transforms, at the first frame; points, curves, cameras, face sets and materials are counted; UVs, normals and colours are not read |

### OFF (.off)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| OFF, COFF, NOFF, STOFF, 4OFF | OFF header word, with C, N, ST or 4 before it |  | ✅ | ⬜ |  | positions and faces (concave ones too), face colours; normals and texture coordinates are passed over; public test files read |
| n-dimensional OFF | nOFF header word |  | ⬜ | ⬜ |  | refused: only three-dimensional OFF is read |

### AC3D (.ac, .acc)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| AC3D (AC3Db) | AC3Db |  | ✅ | ⬜ |  | objects with their placing, surfaces with their materials' colours and transparency, and textures beside the file; lines and lights are counted; UTF-8 and UTF-16 files too; assimp's public test files read |
| AC3D (AC3Dc and later) | AC3Dc, AC3Dd … |  | ⬜ | ⬜ |  | refused naming the version; no public file to test on |

### DirectX (.x)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| DirectX .x 0302 | xof 0302txt / bin |  | 🟡 | ⬜ |  | text and binary: frames with their matrices, meshes, material colours and textures beside the file; animation and skinning are counted; compressed files (tzip, bzip) are refused |
| DirectX .x 0303 | xof 0303txt / bin |  | 🟡 | ⬜ |  | as 0302; assimp's public test files read |

### MilkShape 3D (.ms3d)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| MilkShape 3D version 3 | MS3D000000, version 3 |  | ❔ | ⬜ |  | read by the version 4 layout; no public file to test on |
| MilkShape 3D version 4 | MS3D000000, version 4 |  | ✅ | ⬜ |  | groups with their materials' colours, transparency and textures beside the file; joints and animation are counted; public test models read |

### MagicaVoxel (.vox)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| MagicaVoxel 0.98 to 0.99.6 | VOX then int32 150 |  | ✅ | ⬜ |  | models with their palette colours, placed by the scene graph when there is one; hidden objects and layers left out; materials other than diffuse drawn as their colours; public models read |
| MagicaVoxel 0.99.7 on | VOX then int32 200 |  | ✅ | ⬜ |  | as 150; a public 200 file reads |

### LightWave 3D (.lwo)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| LightWave 5.6 and earlier | FORM … LWOB |  | 🟡 | ⬜ |  | public test objects: points, faces and surfaces' colours; detail polygons and textures are not read |
| LightWave 6 to 2015 | FORM … LWO2 | 2000 | 🟡 | ⬜ |  | public test objects: layers, faces (concave ones too), surfaces' colours and transparency, and UV-mapped pictures beside the file; subdivision patches come in as their cage; projected pictures, vertex colours and normals are not read |
| LightWave 2015 on | FORM … LWO3 | 2015 | ❔ | ⬜ |  | read by the LWO2 rules with a warning; no public file to test on |

### Houdini (.geo, .bgeo)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Houdini 12 and older | PGEOMETRY or Bgeo |  | ⬜ | ⬜ |  | the classic form: refused, save from Houdini 13 or later |
| Houdini 13.0 | fileversion 13.0.x |  | 🟡 | ⬜ |  | public text and binary pairs: points, run and Poly polygons, primitive groups, material names and Cd colours; open polygons as 3D polylines; volumes and packed primitives counted |
| Houdini 14.0 | fileversion 14.0.x |  | 🟡 | ⬜ |  | as 13.0 |
| Houdini 15.0 | fileversion 15.0.x |  | 🟡 | ⬜ |  | as 13.0 |
| Houdini 15.5 | fileversion 15.5.x |  | 🟡 | ⬜ |  | as 13.0 |
| Houdini 16.0 | fileversion 16.0.x |  | 🟡 | ⬜ |  | Polygon_run, short token names and paged points in binary |
| Houdini 16.5 | fileversion 16.5.x |  | 🟡 | ⬜ |  | as 16.0 |
| Houdini 17.5 and 18.0 | fileversion 17.5.x, 18.0.x |  | 🟡 | ⬜ |  | public text files; no binary file to test |
| Houdini 19.0 and 19.5 | fileversion 19.x |  | 🟡 | ⬜ |  | public text files; no binary file to test |
| Houdini 20 to 21 | fileversion 20.x, 21.x |  | ❔ | ⬜ |  | no public file with a licence found |
| Houdini 22.0 | fileversion 22.0.x |  | 🟡 | ⬜ |  | public text files; dictionary and string-array attributes are not read |
| Blosc-compressed (.bgeo.sc) | .sc |  | ⬜ | ⬜ |  | refused: save as .bgeo or .bgeo.gz |

### AVEVA RVM (.rvm)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| RVM 1 | HEAD version 1 |  | ❔ | ⬜ |  | read by the version 2 layout; no public file |
| RVM 2 (PDMS, E3D, Review) | HEAD version 2 |  | 🟡 | ⬜ |  | Equinor's two public Huldra files: groups, boxes, pyramids, tori, cylinders, dishes, facet groups (holes too) and lines; a .att beside it gives attributes; colours from rvmparser's material table, not checked against AVEVA's |
| CNTB version 3 and up | CNTB version 3 |  | ❔ | ⬜ |  | a group's transparency byte; no public file |
| Text RVM (Aspose.3D writer) | HEAD then text lines |  | ⬜ | ⬜ |  | refused, saying it is a text RVM |

### Autodesk FBX (.fbx)

Checked without the program by: Blender imports it from the command line.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| FBX 5.8 and older (to 2008) | 3000 to 5800 | 2001 | ✅ | ⬜ |  | meshes, their models' places, material colours and lights; no pictures; taken as centimetres, as they name no units |
| FBX 6.1 (2006 to 2010) | 6100 | 2006 | ✅ | ⬜ |  | the mesh sits in its Model; units and axes as the file gives them |
| FBX 7.1 (2011) | 7100 | 2010 | ✅ | ⬜ |  |  |
| FBX 7.2 (2012) | 7200 | 2011 | ✅ | ✅ | `7.2` | Blender 4.4 imports Rodeo's file with each object where it should be |
| FBX 7.3 (2013) | 7300 | 2012 | ✅ | ✅ | `7.3` | as 7.2 |
| FBX 7.4 (2014 and 2015) | 7400 | 2013 | ✅ | ✅ | `7.4` (default) | as 7.2 |
| FBX 7.5 (2016 to 2019) | 7500 | 2015 | ✅ | ✅ | `7.5` | 64-bit record offsets from this version on; Blender 4.4 imports Rodeo's file |
| FBX 7.7 (2020) | 7700 | 2019 | ✅ | ✅ | `7.7` | as 7.2 |
| ASCII FBX 7.x | ; FBX 7.x |  | ✅ | ⬜ |  |  |

### Collada (.dae, .zae, .kmz)

Checked without the program by: xmllint against the Khronos schema; Blender.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Collada 1.4.0 | version="1.4.0" | 2006 | 🟡 | ⬜ |  | assimp's three 1.4.0 files read with their own triangle counts; two of them write decimal commas, read as points |
| Collada 1.4.1 | version="1.4.1" | 2006 | ✅ | 🟡 | `1.4.1` (default) | SketchUp and Blender read it; names with spaces or symbols break this schema's rule for names |
| Collada 1.5.0 | version="1.5.0" | 2008 | 🟡 | ✅ | `1.5.0` | Rodeo's own 1.5.0 files read back; the outside files tried held no scene |

### glTF (.glb, .gltf)

Checked without the program by: the Khronos glTF validator.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| glTF 1.0 | "version": "1.0" | 2015 | ✅ | ⬜ |  | brought up to 2.0 as it opens: meshes, colours, pictures and cameras; its shaders and animations are left out |
| glTF 2.0 | "version": "2.0" | 2017 | ✅ | 🟡 | `2.0` (default) |  |

### USD (.usdz, .usd, .usda, .usdc)

Checked without the program by: usdchecker.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| USD text (usda 1.0) | #usda 1.0 | 2016 | ✅ | ⬜ |  |  |
| USD binary (crate 0.4 to 0.16) | PXR-USDC | 2016 | ✅ | ⬜ |  | USD 25.02 and 26.11 write a file in each crate version from 0.4.0 to 0.16.0, and each reads |
| USDZ package |  | 2018 | ✅ | 🟡 | `usdz` (default) |  |

### Wavefront OBJ (.obj)

Checked without the program by: Blender imports the zip with its material, picture and UVs.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| OBJ |  | 1990 | ✅ | 🟡 | `obj` (default) | the format has one version; a textured drawing exports as a zip of the .obj, its .mtl and pictures, which Blender and Rodeo read back with the textures |

### STL (.stl)

Checked without the program by: Blender imports it from the command line.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| STL text | solid | 1987 | ✅ | ✅ | `ascii` | several solids in one file; 8 of 8 public assimp files read |
| STL binary |  | 1987 | ✅ | ✅ | `binary` (default) | VisCAM and SolidView face colours and the Materialise COLOR= header are read; damaged and NaN facets are counted |

### PLY (.ply)

Checked without the program by: Blender imports it from the command line.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| PLY 1.0 text | format ascii 1.0 | 1994 | ✅ | ✅ | `ascii` |  |
| PLY 1.0 binary | format binary_little_endian 1.0 | 1994 | ✅ | ✅ | `binary` (default) |  |

### 3D Studio (.3ds)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| 3DS (mesh version 3) | M3D version 3 | 1994 | ✅ | 🟡 | `3` (default) | materials' colours, transparency and pictures (picked or dropped with the file); the master scale is reported, not applied; 9 of 9 public assimp files read |

### 3MF (.3mf)

Checked without the program by: lib3mf (the 3MF Consortium's reader) reads it in strict mode.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| 3MF core 1.x |  | 2015 | ✅ | ✅ | `1` (default) | colours, base materials, textures and beam lattices (as struts with sphere or half-sphere caps); sliced objects are drawn from their meshes; all 23 3MF Consortium samples read. Written as core 1.x in millimetres with base-material colours and materials-extension textures; all 23 samples written back read in lib3mf (the consortium's reader) with the same triangles |

### VRML and X3D (.wrl, .wrz, .x3d, .x3dv, .x3dz)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| VRML 1.0 | #VRML V1.0 | 1994 | 🟡 | ⬜ |  | 12 of 13 public scenes draw (faces, lines or points); an Inline reads the file picked with it; text left out |
| VRML 97 (2.0) | #VRML V2.0 | 1997 | 🟡 | ⬜ |  | 3 of 3 public scenes; PROTO bodies expanded; textures and Inline files read when picked with the scene; ROUTEs left out |
| X3D 3.x | version="3.x" | 2004 | 🟡 | ⬜ |  | 19 of 23 public files draw, XML and classic (3 have no geometry); X3D binary refused |
| X3D 4.0 | version="4.0" | 2023 | 🟡 | ⬜ |  | 3 public solids read once their lower-case tags are capitalised (refused as written); no 4.0-only node seen |

### AMF (.amf)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| AMF 1.1 | <amf | 2013 | 🟡 | ⬜ |  | 11 assimp files and Slic3r's read, zipped or plain; textures and curved triangles left out |

### OpenSCAD (.scad)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| OpenSCAD 2021.01 language | none: a text script, known by its name |  | ✅ | ⬜ |  | run by the package's own interpreter into one solid per top-level object; text(), import(), surface(), include and use are left out and counted; minkowski only of convex shapes |

### 3D PDF (.u3d, .prc)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| U3D (ECMA-363) | U3D\0 header block, version 0.0 | 2005 | 🟡 | ⬜ |  | base meshes and progressive detail with their materials' colours, placed by their nodes, from a .u3d or a PDF's 3D streams; three public files read whole, a fourth (progressive) stops partway and is left out; lines, points, textures, views and lights are counted |
| PRC (ISO 14739) | PRC magic | 2014 | ⬜ | ⬜ |  | the stream is found in a PDF and refused naming it (no public PRC with tessellation has been found to test on) |

### E57 point cloud (.e57)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| E57 1.0 |  | 2011 | ✅ | ⬜ |  | points, colour and intensity of every scan, placed by its pose; 31 public files match pye57, pictures are not read; the plan keeps at most 100,000 points |

### PTX point cloud (.ptx)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| Leica Cyclone PTX |  |  | ✅ | ⬜ |  | every scan's points, placed by its 4 x 4 matrix (metres); intensity 0 to 1 becomes 16 bits; colour when the file has it; points with no return (0 0 0) are left out |

### PTS point cloud (.pts)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| PTS text |  |  | ✅ | ⬜ |  | x y z, intensity and colour when the lines have them; the file's own intensity range is stretched to 16 bits; metres assumed |

### XYZ point cloud (.xyz, .asc)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| XYZ text |  |  | ✅ | ⬜ |  | x y z a line, split by spaces, commas or semicolons, with an intensity, a colour (0 to 255) or both; normals and other columns are left out; metres assumed |

### LAS point cloud (.las, .laz)

Checked without the program by: laspy 2.7.0 reads it back, every position, intensity and class as Rodeo had them.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| LAS 1.0 | LASF 1.0 | 2003 | ✅ | ⬜ |  | every public file matches laspy |
| LAS 1.1 | LASF 1.1 | 2005 | ✅ | ⬜ |  | every public file matches laspy |
| LAS 1.2 | LASF 1.2 | 2008 | ✅ | ✅ | `1.2` (default) | colour formats 2 and 3 too; every public file matches laspy; written as format 2 (colour) or 0 |
| LAS 1.3 | LASF 1.3 | 2010 | ✅ | ⬜ |  | waveform packets are not read; checked on laspy-made files |
| LAS 1.4 | LASF 1.4 | 2011 | ✅ | ⬜ |  | formats 6 to 10 and extra bytes |
| LAZ (LASzip) and COPC | point format with bit 7 set, a LASzip record | 2011 | 🟡 | ⬜ |  | point formats 0 to 3 and 6 to 8, chunked and COPC, decoded with laz-perf and checked point for point against laspy on 16 of 18 public files; waveform formats and LASzip 1.x refused |

## Page formats

Drawings as pages and pictures.

### PDF (.pdf)

Checked without the program by: qpdf's check (through pikepdf), pdfinfo, and pdfium drawing each version's pages the same.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| PDF 1.3 (Acrobat 4) | %PDF-1.3 | 2000 | ❔ | ⬜ |  | the one public sample is a fragment with no root object, rightly refused; writing it would drop opacity |
| PDF 1.4 (Acrobat 5) | %PDF-1.4 | 2001 | ✅ | ✅ | `1.4` | a page over 200 inches is scaled to fit |
| PDF 1.5 (Acrobat 6) | %PDF-1.5 | 2003 | ✅ | ✅ | `1.5` | a page over 200 inches is scaled to fit |
| PDF 1.6 (Acrobat 7) | %PDF-1.6 | 2004 | ✅ | ✅ | `1.6` (default) |  |
| PDF/A-1b | pdfaid:part 1 | 2005 | ❔ | ⬜ |  |  |
| PDF 1.7 (ISO 32000-1) | %PDF-1.7 | 2008 | ✅ | ✅ | `1.7` |  |
| PDF/X-4 | GTS_PDFXVersion | 2008 | ❔ | ⬜ |  |  |
| PDF/A-2b | pdfaid:part 2 | 2011 | ❔ | ⬜ |  |  |
| PDF 2.0 (ISO 32000-2) | %PDF-2.0 | 2017 | ✅ | ⬜ |  |  |

### SVG (.svg, .svgz)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| SVG 1.1 | version="1.1" | 2003 | 🟡 | 🟡 | `1.1` (default) | shapes, paths, text, use and symbols, style sheets and Inkscape or Illustrator layers; pictures are read when embedded or given beside the file, and the DOCTYPE's internal entities are expanded; a gradient is its middle colour; clips, masks and markers are not drawn |
| SVG 2 |  | 2018 | 🟡 | ⬜ |  | href is read, and written beside xlink:href; mesh gradients, paint-order and transform-origin are not |

### Encapsulated PostScript (.eps)

Checked without the program by: Ghostscript.

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| EPSF 3.0 | %!PS-Adobe-3.0 EPSF-3.0 | 1992 | ⬜ | 🟡 | `3.0` (default) |  |

### Windows metafile (16-bit) (.wmf)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| WMF |  | 1990 | 🟡 | ⬜ |  | 26 of 27 public files read through the EMF player (placeable and bare headers); the 27th is not a WMF |

### Windows metafile (.emf)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| EMF |  | 1993 | ✅ | 🟡 | `emf` (default) |  |
| EMF+ |  | 2001 | 🟡 | ⬜ |  | an EMF+ only file plays its EMF+ records: fills, lines, paths, curves, text, PNG and JPEG pictures, clips and saved states; a dual file draws its GDI records, or its EMF+ ones when the GDI records draw nothing; gradient brushes are drawn in their mean colour, and an embedded metafile and custom line caps are left out; 86 public files read |

### HPGL plot file (.plt, .hpgl, .hpg, .hgl)

| Version | In the file | Year | Import | Export | `--as` | Notes |
|---|---|---|:-:|:-:|---|---|
| HP-GL | IN; | 1977 | 🟡 | ⬜ |  | pen moves, PE encoded polylines, circles, arcs, labels and fills (solid), each pen a class; 23 public files read |
| HP-GL/2 | ESC%-1B or BP | 1990 | 🟡 | ⬜ |  | the HP-GL/2 part of a PCL file too; pen widths and colours; hatch fills are drawn solid; 11 public files read |

## Ticking a row

1. **Find a file of that version.** Use a file anyone may download: a reader's own test files, a standards body's samples, or one you made. [Where to find test files](#where-to-find-test-files) lists sources by format. Don't commit files you have no right to share; a check can take a path instead.
2. **Make it work.** Readers are in `web/src/import/` and `web/packages/vwx/src/` (Vectorworks), writers in `web/src/export/`. A writer takes its version as an option and exports the list it writes (`DXF_VERSIONS`, `IFC_VERSIONS`); a new version is a real file of that version, with only what that version allows, not the newest file with another number on it.
3. **Add a check.** A `*.check.ts` beside the code, run with `npx tsx`. For an export, write a small model in that version, read it back, and say in the pull request which outside reader accepted the file (the table under each format names one).
4. **Change the row** in `web/src/convert/versions.ts`, then run `npx tsx scripts/versions.ts write` in `web/` to write this page again. `npx tsx scripts/versions.ts check` fails when the two disagree.

A format or a program that isn't listed yet goes in the same table: add its versions first, all unticked, so the work can be seen.

## Where to find test files

| Format | Files of known versions |
|---|---|
| Vectorworks | [lkraider/vwx-rosetta](https://github.com/lkraider/vwx-rosetta): small drawings made in Vectorworks 2027, each also saved by Vectorworks for 2022 to 2026, with Vectorworks' own DXF, DWG, IFC, PDF and 3D exports of them |
| DWG, DXF | [LibreDWG's test data](https://github.com/LibreDWG/libredwg/tree/master/test/test-data), one folder per AutoCAD release; [ezdxf](https://github.com/mozman/ezdxf) writes a valid DXF of any version to compare with |
| IFC | [buildingSMART sample files](https://github.com/buildingSMART/Sample-Test-Files), [IfcOpenShell's test files](https://github.com/IfcOpenShell/IfcOpenShell) |
| STEP | the [CAx-IF test files](https://www.mbx-if.org/cax/cax_stepLib.php), OpenCascade's sample data |
| SketchUp | the test files of [openskp](https://www.npmjs.com/package/openskp) |
| Rhino | [mcneel/opennurbs](https://github.com/mcneel/opennurbs) example files; rhino3dm writes any version from 2 to 8 |
| FBX, Collada, 3DS, PLY, STL | [assimp's test models](https://github.com/assimp/assimp/tree/master/test/models) |
| Revit | Autodesk's sample projects, one per year |
| Blender | Blender's own test files; any Blender saves its own version |
| glTF, USD, 3MF | the Khronos, Pixar and 3MF Consortium sample repositories |

## Checking an export without the program

Nobody needs AutoCAD or Vectorworks to check a file. What has worked here:

- **DXF**: `python -m ezdxf audit file.dxf` must find no errors, and `ezdxf.readfile` must report the version asked for.
- **IFC**: `ifcopenshell.validate` checks every entity and attribute against the schema the file names.
- **STEP, IGES**: OpenCascade (through occt-import-js, or FreeCAD) reads the file back and must give the same solids.
- **FBX, Collada, PLY, STL, USD**: Blender imports it from the command line (`blender -b --python`), and its log says which FBX version it found.
- **Collada**: `xmllint --schema` with the Khronos schema of that version.
- **PDF**: `qpdf --check` and `pdfinfo`.
- **Rhino**: rhino3dm reads the file back and gives its archive version.
- **Vectorworks**: there is no outside reader. An older-year export is compared record by record with Vectorworks' own save of the same drawing for that year, from the rosetta files above.
