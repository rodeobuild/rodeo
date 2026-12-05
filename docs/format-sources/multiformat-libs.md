# Multi-format libraries and viewers

[← Format sources](README.md)

## Assimp

_Open Asset Import Library (community) · active_

**.3ds** — model · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS (all) | current | not checked | assimp/assimp | code/AssetLib/3DS in assimp/assimp |

**.fbx** — model · custom binary or ASCII · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FBX (experimental) | current | not checked | assimp/assimp | doc/Fileformats.md marks FBX experimental |

**.dae** — model · XML · spec: published: https://www.khronos.org/collada/

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| COLLADA | current | not checked | assimp/assimp | doc/Fileformats.md |

**.stp, .step** — model · text · spec: published: ISO 10303

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STEP (import) | current | not checked | assimp/assimp | doc/Fileformats.md lists STEP; the AssetLib folder has STEPParser |

**.x3d, .wrl** — model · XML / text · spec: published: ISO/IEC 19775

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| X3D / VRML | current | not checked | assimp/assimp | code/AssetLib/X3D, VRML |

**.blend** — model · Blender binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BLEND (deprecated) | current | not checked | assimp/assimp | doc/Fileformats.md says BLEND support is deprecated |

**.3mf** — model · zip · spec: published: 3MF Consortium

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3MF (experimental) | current | not checked | assimp/assimp | doc/Fileformats.md |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [assimp/assimp](https://github.com/assimp/assimp) | read+write | .3ds .fbx .dae .stp .step .x3d .wrl .blend .3mf .obj .stl .ply .ifc .usd .gltf .lwo .md2 .md3 .md5 .ms3d .off .dxf .b3d .ogex .q3bsp .xgl | README says 40+ import formats and a growing export set. The AssetLib folder lists 3DS 3MF AC AMF ASE B3D BVH Blender C4D COB CSM Collada DXF FBX HMP IFC IQM Irr LWO LWS M3D MD2-MD5 MDC MDL MMD MS3D NDO NFF OFF Obj Ogre OpenGEX Ply Q3BSP Q3D Raw SIB SMD Step Terragen USD Unreal VRML X X3D XGL glTF glTF2. Per-format version handling was not checked. | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | Broadest open importer set in one place. Rodeo can use it as a fallback reader for legacy 3DS, MS3D, MD*, Irrlicht and similar mesh-only formats it does not read. Version details need checking in each importer before reuse. Licence reported by GitHub as NOASSERTION; read the LICENSE file before reuse. Blender-era BLEND support is deprecated. |
| [kovacsv/assimpjs](https://github.com/kovacsv/assimpjs) | read | .3ds .fbx .dae .obj .stl .ply .x3d .step .gltf | Emscripten build of assimp; inherits the assimp version set. Last push 2024-04-01. | C++ / JavaScript | MIT · port | 152 | 2024-04-01 | Shows a working assimp-to-wasm build and its JS glue; a browser fallback reader for mesh formats. MIT, same author as occt-import-js. Last npm release 0.0.10 (2023). |
| [taucad/libassimp](https://github.com/taucad/libassimp) | read+write | .3ds .fbx .dae .obj .stl .ply .step .gltf .usd .3mf | README: import 69 formats, export 15 formats, native Node-API and WebAssembly backends. | C++ / TypeScript | Apache-2.0 · port | 0 | 2026-11-14 | A current assimp WASM build with an export path; useful if Rodeo needs assimp-based export. Apache-2.0. Pushed 2026-11-14. The npm package carries the per-platform binaries. |
| [Fripe070/assimpts](https://github.com/Fripe070/assimpts) | wraps-closed-sdk |  | not checked | TypeScript | MIT (from LICENSE) · port | 3 | 2025-11-12 | Minimal example of a TypeScript assimp WASM wrapper. Last push 2025-11-12; MIT per npm. Not a format reader of its own. |

**Gaps:** Per-format version tables for FBX, 3DS, STEP and 3MF were not verified from source. The BLEND reader is deprecated.

<sub>Searched: gh api repos/assimp/assimp README and doc/Fileformats.md, npm search assimp, gh api code/AssetLib listing</sub>

## OpenCASCADE (OCCT) and occt-import-js

_Open CASCADE SAS · active_

**.stp, .step** — model (B-rep, AP203/AP214/AP242) · text (ISO 10303-21) · spec: published: ISO 10303

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STEP AP203, AP214, AP242 | current | FILE_SCHEMA in the header | Open-Cascade-SAS/OCCT, kovacsv/occt-import-js | src/DataExchange/TKDESTEP (RWStepAP203, RWStepAP214, RWStepAP242) in Open-Cascade-SAS/OCCT |

**.igs, .iges** — model (B-rep) · text (fixed-column IGES) · spec: published: IGES 5.3

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IGES 5.3 | current | 'S', 'G', 'D' sections; start section says version | Open-Cascade-SAS/OCCT, kovacsv/occt-import-js | src/DataExchange/TKDEIGES (IGESControl, IGESData) in OCCT; Mayo README lists IGES v5.3 |

**.brep** — model (B-rep, OCCT native) · text · spec: closed (OCCT format)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OCCT BREP | current | 'DBRep_DrawableShape' header | Open-Cascade-SAS/OCCT | OCCT TKBRep; occt-import-js ReadBrepFile |

**.stl** — mesh · binary or ASCII · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STL | current | none | Open-Cascade-SAS/OCCT | src/DataExchange/TKDESTL (RWStl) |

**.obj** — mesh · text · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OBJ | current | none | Open-Cascade-SAS/OCCT | src/DataExchange/TKDEOBJ (RWObj) |

**.ply** — mesh · text or binary · spec: published (Stanford)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PLY | current | 'ply' magic | Open-Cascade-SAS/OCCT | src/DataExchange/TKDEPLY (RWPly) |

**.gltf, .glb** — mesh with materials · JSON or GLB · spec: published: Khronos glTF 2.0

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2.0 | current | asset.version | Open-Cascade-SAS/OCCT | src/DataExchange/TKDEGLTF (RWGltf) |

**.wrl** — mesh · text · spec: published: VRML97

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| VRML 2.0 (VRML97) | current | #VRML V2.0 utf8 header | Open-Cascade-SAS/OCCT | src/DataExchange/TKDEVRML |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Open-Cascade-SAS/OCCT](https://github.com/Open-Cascade-SAS/OCCT) | read+write | .stp .step .igs .iges .brep .stl .obj .ply .gltf .wrl | STEP AP203/AP214/AP242 (RWStepAP*), IGES (IGESControl), glTF (RWGltf), OBJ, PLY, STL and VRML 2.0 modules in src/DataExchange (TKDESTEP, TKDEIGES, TKDEGLTF, TKDEOBJ, TKDEPLY, TKDESTL, TKDEVRML, TKRWMesh, TKXCAF). XBF was not checked. | C++ | LGPL-2.1 · port | 3250 | 2026-11-23 | The reference STEP/IGES reader Rodeo already relies on through occt-import-js. Its XCAF layer keeps colours, names and assembly structure, and the glTF writer shows a clean mesh export path. LGPL-2.1 with OCCT exception. Pushed 2026-11-23. |
| [kovacsv/occt-import-js](https://github.com/kovacsv/occt-import-js) | read | .stp .step .igs .iges .brep | ReadStepFile, ReadIgesFile and ReadBrepFile over the OCCT release it is built from; the STEP AP set and IGES 5.3 come from OCCT. | C++ (emscripten) | LGPL-2.1 · port | 299 | 2024-12-03 | Rodeo's current STEP and IGES path. It returns JSON meshes plus the product tree, and its linearDeflection options show how to set tessellation. LGPL-2.1. Last push 2024-12-03, so it lags OCCT. Also used by Online 3D Viewer. |
| [andymai/occt-wasm](https://github.com/andymai/occt-wasm) | read+write | .stp .step .igs .iges .brep | Tracks OCCT 5.24.x (npm 5.24.1). STEP, IGES and BREP via the TypeScript API. | C++ / TypeScript | MIT · port | 81 | 2026-12-03 | A newer OCCT build than occt-import-js, with a worker API. Worth comparing if Rodeo moves to a newer kernel. Dual MIT / Apache-2.0 with LGPL-2.1 OCCT. Pushed 2026-12-03. |
| [tx-code/occt-js](https://github.com/tx-code/occt-js) | read | .stp .step .igs .iges .brep | not checked | C++ / JavaScript | LGPL-2.1 (from LICENSE) · port | 0 | 2026-06-07 | Another OCCT import build; check its OCCT version before using it as a reference. LGPL-2.1 per npm. Last push 2026-06-07. |
| [taucad/opencascade.js](https://github.com/taucad/opencascade.js) | wraps-closed-sdk |  | OCCT port, version not checked | C++ / JavaScript | LGPL-2.1 · port | 16 | 2026-11-12 | A full OCCT WASM build, if the whole kernel is needed in the browser. LGPL-2.1. Pushed 2026-11-12. |

**Gaps:** OCCT's BRep and XCAF readers are open. Its native readers for CATIA, NX and Parasolid are not in OCCT's own data-exchange set and need separate work. The OCCT 'Draw' test scripts were not checked.

<sub>Searched: gh api repos/Open-Cascade-SAS/OCCT/contents/src/DataExchange, gh api repos/kovacsv/occt-import-js/readme, npm search occt wasm, npm search occt-import-js</sub>

## FreeCAD

_FreeCAD community · active_

**.FCStd** — document (parametric) · zip · spec: published: FreeCAD source

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FreeCAD 0.19 to 1.0 | 2020-2025 | Document.xml Version attribute | FreeCAD/FreeCAD | src/App (Document.xml); not checked version by version |

**.stp, .step** — model (B-rep) · text · spec: published: ISO 10303

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STEP AP203/AP214/AP242 | current | FILE_SCHEMA | FreeCAD/FreeCAD | src/Mod/Import/App/ReaderStep.cpp, WriterStep.cpp |

**.igs, .iges** — model (B-rep) · text · spec: published: IGES

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IGES | current | fixed-column IGES | FreeCAD/FreeCAD | src/Mod/Import/App/ReaderIges.cpp, WriterIges.cpp |

**.gltf, .glb** — mesh · JSON or binary · spec: published: Khronos glTF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2.0 | current | asset.version | FreeCAD/FreeCAD | src/Mod/Import/App/ReaderGltf.cpp, WriterGltf.cpp |

**.ifc** — BIM model · text (ISO 10303-21) · spec: published: buildingSMART IFC

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IFC2X3 and IFC4 via IfcOpenShell | 0.19+ | FILE_SCHEMA | FreeCAD/FreeCAD | src/Mod/BIM/importers/importIFC.py; not checked which schemas |

**.dae** — model · XML · spec: published: COLLADA

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| COLLADA | current | version attribute | FreeCAD/FreeCAD | src/Mod/BIM/importers/importDAE.py |

**.3ds** — model · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS | current | not checked | FreeCAD/FreeCAD | src/Mod/BIM/importers/import3DS.py |

**.obj** — mesh · text · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OBJ | current | none | FreeCAD/FreeCAD | src/Mod/BIM/importers/importOBJ.py |

**.jt** — model (JT) · binary · spec: published: ISO 14306

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| JT (reader) | current | not checked | FreeCAD/FreeCAD | src/Mod/Import/JtReader directory listing |

**.dxf** — 2D/3D drawing · text · spec: published: AutoCAD DXF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DXF | current | not checked | FreeCAD/FreeCAD | src/Mod/Import/App/dxf directory |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [FreeCAD/FreeCAD](https://github.com/FreeCAD/FreeCAD) | read+write | .FCStd .stp .step .igs .iges .gltf .glb .ifc .dae .3ds .obj .jt .dxf .stl .ply | STEP, IGES, glTF readers/writers under src/Mod/Import/App; BIM importers (IFC, DAE, OBJ, 3DS, GBXML, SH3D, SHP, JSON, WebGL) in src/Mod/BIM/importers; JT reader in src/Mod/Import/JtReader; dxf folder in Import/App. Version handling not checked file by file. | C++ / Python | LGPL-2.1 · port | 36123 | 2026-12-05 | The BIM importer folder is a second opinion on IFC, SH3D and gbXML. The JT reader is a concrete source for JT, which Rodeo has no reader for. LGPL-2.1. Pushed 2026-12-05. |
| [FreeCAD/FreeCAD-addons](https://github.com/FreeCAD/FreeCAD-addons) | add-on |  | legacy index for FreeCAD below 1.0 (its README says so) | Python | none · facts only | 1138 | 2026-12-04 | Lists add-ons by name; the current add-on list is in the FreeCAD Addon Manager. Pushed 2026-12-04. |
| [easyw/ezDXF-FreeCAD-importer](https://github.com/easyw/ezDXF-FreeCAD-importer) | add-on | .dxf | not checked | Python | GPL-3.0 · port | 1 | 2023-10-17 | A DXF import route through ezdxf that fills gaps in FreeCAD's own DXF reader. GPL-3.0. Last push 2023-10-17. |
| [trots/FreecadImportMod](https://github.com/trots/FreecadImportMod) | add-on |  | example only | Python | MIT · port | 0 | 2023-09-02 | A minimal template for an importer add-on. MIT. Last push 2023-09-02. |
| [KeithSloan/FreeCAD_ImportGPSlog](https://github.com/KeithSloan/FreeCAD_ImportGPSlog) | add-on |  | not checked | Python | none · facts only | 0 | 2017-04-30 | Off-topic for CAD; listed for the add-on pattern only. No licence. Last push 2017-04-30. |

**Gaps:** FreeCAD's own BIM importer for IFC versions and its FCStd Document.xml version history were not checked. Add-ons for Revit, SketchUp and DWG were not found in the search; the BIM workbench covers IFC.

<sub>Searched: gh api repos/FreeCAD/FreeCAD/contents/src/Mod/Import/App, gh api repos/FreeCAD/FreeCAD/contents/src/Mod/BIM/importers, gh search repos 'freecad importer', gh api repos/FreeCAD/FreeCAD-addons</sub>

## BRL-CAD

_US Army Research Laboratory (BRL-CAD project) · active_

**.g** — model (BRL-CAD database, combinatorial solids) · custom binary · spec: published: BRL-CAD docs

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BRL-CAD database | current | not checked | BRL-CAD/brlcad | src/conv/gcv (converter root) |

**.3dm** — model (Rhino) · openNURBS archive · spec: published: openNURBS

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Rhino 3DM via openNURBS | current | archive version | BRL-CAD/brlcad | src/conv/3dm/3dm-g.c (Rhino 3DM to BRL-CAD) |

**.stp, .step** — model (STEP AP203/AP214/AP242, IFC via ifc-g) · text · spec: published: ISO 10303

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STEP AP203, AP214, AP242 | current | FILE_SCHEMA | BRL-CAD/brlcad | src/conv/step (ap203, ap214, ap242 folders) |

**.dxf** — drawing · text · spec: published: AutoCAD DXF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DXF | current | not checked | BRL-CAD/brlcad | src/conv/dxf (Formats.csv: importer and exporter) |

**.iges, .igs** — model · text · spec: published: IGES

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IGES | current | not checked | BRL-CAD/brlcad | src/conv/iges |

**.obj, .stl, .ply, .off, .vrml, .wrl, .x3d, .gltf, .nff, .egg, .shp, .nastran, .bdf** — mesh and other · various · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| various (see Formats.csv) | current | none | BRL-CAD/brlcad | src/conv/Formats.csv lists importers and exporters, e.g. OBJ export, PLY import, STL both, VRML export, X3D export, ComGeom (several versions), Patch, Tankill, Jack |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [BRL-CAD/brlcad](https://github.com/BRL-CAD/brlcad) | read+write | .g .3dm .stp .step .iges .dxf .obj .stl .ply .off .vrml .x3d .gltf .nff .egg .shp .nastran | Converter folder src/conv holds the gcv driver (gcv.c), 3dm-g.c (Rhino 3DM), step (ap203, ap214, ap242, ifc-g, g-step), iges, stl, dxf, obj, ply, off, shp, gltf, vrml, nastran, and many g-* converters. Formats.csv gives importer and exporter per format; per-version details are GIFT ComGeom versions and the STEP APs. | C / C++ | GPL (version unstated) (from LICENSE) · check | 1048 | 2026-12-05 | src/conv/step shows STEP AP203/214/242 import with repair passes (B-rep seam and loop fixes), and the 3dm converter shows Rhino's archive mapped into a solid model. Both are useful for Rodeo's CSG handling. The header of 3dm-g.c says LGPL-2.1. GitHub reports NOASSERTION. The GitHub repo is the live source (pushed 2026-12-05). The older brlcad/brlcad repo is a profile README and is not the source. |

**Gaps:** Version history of the BRL-CAD database (.g) format was not checked. The gcv importers for Pro/Engineer and Unigraphics (Formats.csv lists them as importers only) were not read.

<sub>Searched: gh api repos/BRL-CAD/brlcad/contents/src/conv, gh search repos 'BRL-CAD', gh search repos 'gcv brlcad'</sub>

## Blender

_Blender Foundation · active_

**.blend** — scene (native) · custom binary, optionally zstd-packed · spec: partial: Blender source (DNA)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Blender 2.8 to 4.x | 2019-2025 | BLENDER-v28x header | blender/blender | see Rodeo docs/VERSIONS.md (Blender rows) |

**.fbx** — model · binary or ASCII · spec: closed (Autodesk)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FBX (io_scene_fbx) | current | FBXVersion in header | blender/blender-addons | io_scene_fbx in blender-addons |

**.gltf, .glb** — model · JSON or GLB · spec: published: Khronos glTF 2.0

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2.0 | current | asset.version | blender/blender-addons | io_scene_gltf2 in blender-addons |

**.x3d, .wrl** — model · XML · spec: published: ISO/IEC 19775

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| X3D | current | not checked | blender/blender-addons | io_scene_x3d in blender-addons |

**.3ds** — model · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS | current | not checked | blender/blender-addons | io_scene_3ds in blender-addons |

**.dxf** — drawing · text · spec: published: AutoCAD DXF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DXF import and export | current | not checked | blender/blender-addons | io_import_dxf and io_export_dxf in blender-addons |

**.stl** — mesh · binary or ASCII · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STL | current | none | blender/blender-addons | io_mesh_stl in blender-addons |

**.svg** — curve · XML · spec: published: W3C SVG

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SVG | current | none | blender/blender-addons | io_curve_svg in blender-addons |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [blender/blender](https://github.com/blender/blender) | read+write | .blend | Blender's own file-version headers (BLENDER-v28x through v45x and the Blender 5 header in Rodeo's docs/VERSIONS.md). Core OBJ, PLY and USD importers are C++ in this repo. | C / C++ | GPL (version unstated) (from LICENSE) · check | 23088 | 2026-12-05 | The DNA and blend-file reader is the reference for .blend. Rodeo already reads these versions (see VERSIONS.md). Licence reported by GitHub as NOASSERTION (Blender is GPL); read the LICENSE file before reuse. Pushed 2026-12-05. |
| [blender/blender-addons](https://github.com/blender/blender-addons) | read+write | .fbx .gltf .glb .x3d .3ds .dxf .stl .svg | Add-ons for FBX, glTF 2.0, X3D, 3DS, DXF (import and export), STL, SVG curves. Versions were not checked file by file. | Python | none · facts only | 394 | 2025-06-17 (archived) | Python readers for FBX, DXF and 3DS are a second opinion on the same formats. The DXF importer may help with DXF entity mapping. Licence reported by GitHub as NOASSERTION (Blender is GPL); read the LICENSE file before reuse. Read-only official mirror, archived 2025-06-17; the active add-on set moved to the extensions platform. |

**Gaps:** The extensions platform at extensions.blender.org was not searched through its API, and no third-party Blender format add-on was confirmed. A GitHub search for 'blender importer format' returned nothing usable.

<sub>Searched: gh api repos/blender/blender-addons contents, gh api repos/blender/blender readme, gh search repos 'blender importer format'</sub>

## three.js loaders

_three.js community · active_

**.fbx** — model · binary or ASCII · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FBX | current | FBXVersion | mrdoob/three.js | examples/jsm/loaders/FBXLoader.js |

**.dae** — model · XML · spec: published: COLLADA

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| COLLADA | current | version attribute | mrdoob/three.js | examples/jsm/loaders/ColladaLoader.js |

**.3dm** — model (Rhino) · openNURBS archive · spec: published: openNURBS

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DM | current | not checked | mrdoob/three.js | examples/jsm/loaders/3DMLoader.js (uses rhino3dm) |

**.3mf** — mesh · zip · spec: published: 3MF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3MF | current | not checked | mrdoob/three.js | examples/jsm/loaders/3MFLoader.js |

**.usd, .usdz, .usda, .usdc** — scene · text or crate · spec: published: OpenUSD

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| USD / USDZ | current | not checked | mrdoob/three.js | examples/jsm/loaders/USDLoader.js, USDZLoader.js |

**.gltf, .glb** — model · JSON or GLB · spec: published: Khronos glTF 2.0

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2.0 | current | asset.version | mrdoob/three.js | examples/jsm/loaders/GLTFLoader.js |

**.lwo** — model · IFF · spec: published: LightWave

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LWO (LightWave) | current | FORM header | mrdoob/three.js | examples/jsm/loaders/LWOLoader.js |

**.obj, .mtl, .stl, .ply, .3ds, .vtk, .pcd, .xyz, .wrl, .gcode, .amf, .svg, .md2, .mdd, .kmz** — mesh, point cloud or other · various · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| various | current | none | mrdoob/three.js | examples/jsm/loaders: OBJLoader, MTLLoader, STLLoader, PLYLoader, TDSLoader, VTKLoader, PCDLoader, XYZLoader, VRMLLoader, GCodeLoader, AMFLoader, SVGLoader, MD2Loader, MDDLoader, KMZLoader |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [mrdoob/three.js](https://github.com/mrdoob/three.js) | read | .fbx .dae .3dm .3mf .usd .usdz .gltf .glb .lwo .obj .stl .ply .3ds .vtk .pcd .xyz .wrl .gcode .amf .svg .md2 .mdd .kmz .splat .ksplat .spz | Loader list in examples/jsm/loaders, including Gaussian-splat loaders (GaussianSplatPLYLoader, SPLATLoader, KSPLATLoader, SPZLoader). Version handling is per loader; not checked file by file. | JavaScript | MIT · port | 120391 | 2026-12-05 | Rodeo already uses three.js. Its loaders are a ready browser reader for the mesh formats above, including the splat formats and a 3DM loader through rhino3dm. MIT. Pushed 2026-12-05. |

**Gaps:** Per-loader version coverage was not checked.

<sub>Searched: gh api repos/mrdoob/three.js/contents/examples/jsm/loaders</sub>

## Babylon.js loaders

_Babylon.js (Microsoft-backed open source) · active_

**.glb, .gltf** — model · JSON or GLB · spec: published: Khronos glTF 2.0

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2.0 | current | asset.version | BabylonJS/Babylon.js | packages/dev/loaders/src/glTF |

**.fbx** — model · binary or ASCII · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FBX | current | not checked | BabylonJS/Babylon.js | packages/dev/loaders/src/FBX |

**.obj, .stl** — mesh · text or binary · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OBJ, STL | current | none | BabylonJS/Babylon.js | packages/dev/loaders/src/OBJ, STL |

**.usd, .usdz** — scene · text or crate · spec: published: OpenUSD

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| USD / USDZ | current | not checked | BabylonJS/Babylon.js | packages/dev/loaders/src/USD |

**.splat** — point cloud (Gaussian splat) · binary · spec: de facto

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SPLAT | current | none | BabylonJS/Babylon.js | packages/dev/loaders/src/SPLAT |

**.bvh** — animation · text · spec: published (Biovision)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BVH | current | none | BabylonJS/Babylon.js | packages/dev/loaders/src/BVH |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [BabylonJS/Babylon.js](https://github.com/BabylonJS/Babylon.js) | read | .glb .gltf .fbx .obj .stl .usd .usdz .splat .bvh | Loader folders BVH, FBX, OBJ, SPLAT, STL, USD, glTF and legacy. Version handling per loader not checked. | TypeScript | Apache-2.0 · port | 26595 | 2026-12-05 | A second WebGL FBX and USD reader in TypeScript, for comparison with three.js. Apache-2.0. Pushed 2026-12-05. |

**Gaps:** Loader version coverage not checked.

<sub>Searched: gh api repos/BabylonJS/Babylon.js/contents/packages/dev/loaders/src</sub>

## OpenSceneGraph plugins

_OpenSceneGraph community · active_

**.osg, .ive, .osgb, .osgt** — scene · binary or text · spec: published: OSG source

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OSG native | current | not checked | openscenegraph/OpenSceneGraph | src/osgPlugins/osg, src/osgPlugins/ive |

**.3ds** — model · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS | current | not checked | openscenegraph/OpenSceneGraph | src/osgPlugins/3ds |

**.fbx** — model · binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FBX | current | not checked | openscenegraph/OpenSceneGraph | src/osgPlugins/fbx |

**.dae** — model · XML · spec: published: COLLADA

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| COLLADA | current | not checked | openscenegraph/OpenSceneGraph | src/osgPlugins/dae |

**.dxf** — drawing · text · spec: published: AutoCAD DXF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DXF | current | not checked | openscenegraph/OpenSceneGraph | src/osgPlugins/dxf |

**.iv, .wrl** — model · text · spec: published: Open Inventor / VRML

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Inventor | current | not checked | openscenegraph/OpenSceneGraph | src/osgPlugins/Inventor |

**.ply, .stl, .obj, .lwo, .lws, .md2, .mdl, .p3d, .x, .ac, .shp, .las, .gdal, .svg, .dicom, .bvh, .bsp, .pdf** — mesh, scene, GIS and other · various · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| various | current | none | openscenegraph/OpenSceneGraph | src/osgPlugins directory listing |

**.iges, .igs, .step, .stp, .brep** — model (B-rep) · text · spec: published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| via OpenCASCADE plugin | current | not checked | openscenegraph/OpenSceneGraph | src/osgPlugins/OpenCASCADE |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [openscenegraph/OpenSceneGraph](https://github.com/openscenegraph/OpenSceneGraph) | read | .osg .ive .3ds .fbx .dae .dxf .iv .wrl .ply .stl .obj .lwo .lws .md2 .mdl .p3d .x .ac .shp .las .svg .bvh .bsp .pdf .iges .step .brep | Plugin folders in src/osgPlugins: 3ds, fbx, dae, dxf, ac, obj, ply, stl, lwo, lws, md2, mdl, p3d, x, bvh, bsp, Inventor, OpenCASCADE (STEP/IGES/BREP), ogr/gdal (GIS), las, shp, svg, pdf, dicom, osgjs, ive. Versions not checked file by file. | C++ | GPL-2.0-or-later (from LICENSE) · port | 3637 | 2026-11-10 | The OpenCASCADE plugin is a second route from OCCT to a scene graph. The FBX and DXF plugins are alternative readers. Licence reported by GitHub as NOASSERTION; read the LICENSE file before reuse. Pushed 2026-11-10. |

**Gaps:** Per-plugin version coverage not checked.

<sub>Searched: gh api repos/openscenegraph/OpenSceneGraph/contents/src/osgPlugins</sub>

## VTK

_Kitware · active_

**.vtk, .vtu, .vtp, .vts, .vtr, .vti, .pvd, .vtm** — scientific mesh and field data · XML or legacy text/binary · spec: published: VTK file formats

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| VTK legacy and XML | current | '# vtk DataFile' header or XML VTKFile version | Kitware/VTK | IO/Legacy and IO/XML |

**.ifc** — BIM model · text (ISO 10303-21) · spec: published: buildingSMART IFC

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IFC | current | FILE_SCHEMA | Kitware/VTK | IO/IFC/vtkIFCReader.cxx |

**.stp, .step, .igs, .iges, .brep** — model (B-rep) · text · spec: published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| via OCCT | current | not checked | Kitware/VTK | IO/OCCT/vtkOCCTReader.cxx |

**.citygml, .gml** — city model · XML · spec: published: OGC CityGML

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CityGML | current | not checked | Kitware/VTK | IO/CityGML |

**.geojson** — GIS · JSON · spec: published: RFC 7946

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| GeoJSON | current | not checked | Kitware/VTK | IO/GeoJSON |

**.las, .laz** — point cloud · binary · spec: published: ASPRS LAS

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LAS (via PDAL) | current | not checked | Kitware/VTK | IO/LAS, IO/PDAL |

**.usd, .usda, .usdc** — scene · text or crate · spec: published: OpenUSD

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| USD | current | not checked | Kitware/VTK | IO/USD |

**.ply** — mesh · text or binary · spec: published (Stanford)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PLY | current | ply magic | Kitware/VTK | IO/PLY |

**.exo, .e, .cgns, .ensight, .h5** — simulation results · HDF5 or text · spec: published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Exodus, CGNS, EnSight, Xdmf | current | not checked | Kitware/VTK | IO/Exodus, IO/CGNS, IO/EnSight, IO/Xdmf3 |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Kitware/VTK](https://github.com/Kitware/VTK) | read | .vtk .vtu .vtp .vts .vtr .vti .pvd .ifc .stp .step .igs .iges .brep .gml .geojson .las .laz .usd .ply .exo .cgns .h5 | IO folders: Legacy and XML (VTK file versions), IFC (vtkIFCReader), OCCT (vtkOCCTReader and vtkOCCTPDCReader), CityGML, GeoJSON, LAS and PDAL, USD, PLY, Exodus, CGNS, EnSight, Xdmf2/Xdmf3, Alembic. Versions not checked file by file. | C++ | BSD (from LICENSE) · port | 3244 | 2026-12-05 | vtkIFCReader and vtkOCCTReader are reference readers for mesh extraction from IFC and STEP, and VTK's CityGML and GeoJSON readers are small references. Licence reported by GitHub as NOASSERTION; read the LICENSE file before reuse. Mirror, pushed 2026-12-05. The IFC reader is listed as a module. |

**Gaps:** Version coverage for each IO module was not checked.

<sub>Searched: gh api repos/Kitware/VTK/contents/IO</sub>

## MeshLab and VCGlib

_CNR ISTI Visual Computing Lab · active_

**.ply, .stl, .obj, .off, .ctm, .asc, .ptx, .raw, .smf, .vmi, .nvm, .gts, .fbx, .dae, .vrml, .iv, .u3d, .idtf, .dxf, .3ds, .3mf, .x3d, .json, .gltf, .e57, .pdb** — mesh and point cloud · various · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| various (VCGlib import/export set) | current | none | cnr-isti-vclab/vcglib, cnr-isti-vclab/meshlab | wrap/io_trimesh/import_*.h and export_*.h in vcglib; src/meshlabplugins/io_* in meshlab |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cnr-isti-vclab/vcglib](https://github.com/cnr-isti-vclab/vcglib) | read+write | .ply .stl .obj .off .ctm .asc .ptx .raw .smf .vmi .nvm .gts .fbx .dae .dxf .3ds .vrml .iv .u3d .idtf | wrap/io_trimesh has import_ and export_ headers for ASC, CTM, COLLADA (dae), DXF, FBX, FIELD, GTS, NVM, OBJ, OFF, PLY, PTX, RAW, SMF, STL, VMI and VRML, and export headers for 3DS, DAE, DXF, FBX, IDTF, IV, OBJ, OFF, PLY, SMF, STL, U3D and VRML. Version handling not checked. | C++ | GPL-3.0 · port | 1300 | 2026-12-05 | Header-only, GPL-3.0 readers for FBX, DXF, Collada and PTX that could be checked as a second source for those formats. Rodeo cannot copy them. GPL-3.0. Pushed 2026-12-05. |
| [cnr-isti-vclab/meshlab](https://github.com/cnr-isti-vclab/meshlab) | read+write | .3ds .3mf .dae .e57 .gltf .x3d .u3d .ctm .pdb .json .txt .tri .bre .nxs .expe | io_ plugins: 3ds, 3mf, base, bre, collada, ctm, e57, expe, gltf, json, pdb, tri, txt, u3d, x3d. io_e57 is the one that uses E57's own library. | C++ | GPL-3.0 · port | 5950 | 2026-11-02 | The E57 import plugin is a plain example of the point-cloud reader pattern. GPL-3.0. Pushed 2026-11-02. |

**Gaps:** Version coverage for the VCGlib readers was not checked.

<sub>Searched: gh api repos/cnr-isti-vclab/vcglib/contents/wrap/io_trimesh, gh api repos/cnr-isti-vclab/meshlab/contents/src/meshlabplugins</sub>

## CloudCompare

_Daniel Girardeau-Montaut (EDF) · active_

**.e57** — point cloud · XML plus binary · spec: published: ASTM E2807

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| E57 ASTM E2807 | current | E57 file header | CloudCompare/CloudCompare | plugins/core/IO/qE57IO |

**.las, .laz** — point cloud · binary · spec: published: ASPRS LAS

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LAS 1.x | current | LASF header | CloudCompare/CloudCompare | plugins/core/IO/qLASIO and qLASFWFIO (wave form), qPDALIO |

**.fbx** — model · binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FBX | current | not checked | CloudCompare/CloudCompare | plugins/core/IO/qFBXIO |

**.drc** — mesh · binary · spec: published: Google Draco

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Draco | current | not checked | CloudCompare/CloudCompare | plugins/core/IO/qDracoIO |

**.stp, .step** — model (B-rep) · text · spec: published: ISO 10303

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STEP | current | FILE_SCHEMA | CloudCompare/CloudCompare | plugins/core/IO/qStepCADImport (via OCCT) |

**.ptx, .pts, .ply, .obj, .stl, .vtk, .dxf, .mesh, .rdb, .csv** — point cloud or mesh · various · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| various | current | none | CloudCompare/CloudCompare | plugins/core/IO/qAdditionalIO, qCoreIO, qRDBIO, qCSVMatrixIO, MeshIO |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [CloudCompare/CloudCompare](https://github.com/CloudCompare/CloudCompare) | read+write | .e57 .las .laz .fbx .drc .stp .step .ptx .pts .ply .obj .stl .vtk .dxf | Plugins in plugins/core/IO: qE57IO (E57), qLASIO and qLASFWFIO (LAS with waveform), qPDALIO, qFBXIO (FBX SDK), qDracoIO, qStepCADImport (OCCT), qPhotoscanIO, qRDBIO, qCSVMatrixIO, qAdditionalIO, MeshIO. Versions not checked file by file. | C++ | GPL (version unstated) (from LICENSE) · check | 4917 | 2026-12-02 | A plugin set per format. qE57IO and qLASIO are the readers to compare with the E57 and LAS readers Rodeo may need. qStepCADImport shows an OCCT import used inside a viewer. Licence reported by GitHub as NOASSERTION; read the LICENSE file before reuse. Pushed 2026-12-02. |

Closed SDKs (context only, nothing to ship): [Autodesk FBX SDK](https://www.autodesk.com/developer-network/platform-technologies/fbx-sdk-overview) (free, licence needed; qFBXIO links it).

**Gaps:** Version coverage of qE57IO and qLASIO not checked against E57 and LAS version tables.

<sub>Searched: gh api repos/CloudCompare/CloudCompare/contents/plugins/core/IO</sub>

## Open3D

_Intel-led open source (isl-org) · active_

**.ply** — point cloud or mesh · text or binary · spec: published (Stanford)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PLY | current | ply magic | isl-org/Open3D | cpp/open3d/io/file_format/FilePLY.cpp |

**.pcd** — point cloud · text or binary · spec: published: PCL PCD

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PCD | current | VERSION line | isl-org/Open3D | cpp/open3d/io/file_format/FilePCD.cpp |

**.gltf, .glb** — mesh · JSON or GLB · spec: published: Khronos glTF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2.0 | current | asset.version | isl-org/Open3D | cpp/open3d/io/file_format/FileGLTF.cpp |

**.obj, .stl, .off, .pts, .xyz, .xyzn, .xyzrgb** — mesh or point cloud · text or binary · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| various | current | none | isl-org/Open3D | cpp/open3d/io/file_format: FileOBJ, FileSTL, FileOFF, FilePTS, FileXYZ, FileXYZN, FileXYZRGB |

**.fbx, .dae, .3ds** — model · various · spec: closed or published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| via ASSIMP | current | not checked | isl-org/Open3D | cpp/open3d/io/file_format/FileASSIMP.cpp |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [isl-org/Open3D](https://github.com/isl-org/Open3D) | read+write | .ply .pcd .gltf .glb .obj .stl .off .pts .xyz .fbx .dae .3ds .json .png .jpg .log | file_format folder: FileASSIMP (assimp), FileBIN, FileGLTF, FileJPG, FileJSON, FileLOG, FileOBJ, FileOFF, FilePCD, FilePLY, FilePNG, FilePTS, FileSTL, FileTUM, FileXYZ, FileXYZN, FileXYZRGB. Versions not checked. | C++ | MIT (from LICENSE) · port | 14289 | 2026-12-02 | Clean point-cloud readers for PLY and PCD with binary and ASCII branches. Licence reported by GitHub as NOASSERTION; read the LICENSE file before reuse. Pushed 2026-12-02. |

**Gaps:** Version coverage not checked.

<sub>Searched: gh api repos/isl-org/Open3D/contents/cpp/open3d/io/file_format</sub>

## trimesh

_Michael Dawson-Haggerty (open source) · active_

**.obj** — mesh · text · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OBJ | current | none | mikedh/trimesh | trimesh/exchange/obj.py |

**.stl** — mesh · binary or ASCII · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STL | current | none | mikedh/trimesh | trimesh/exchange/stl.py |

**.ply** — mesh · text or binary · spec: published (Stanford)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PLY | current | ply magic | mikedh/trimesh | trimesh/exchange/ply.py |

**.glb, .gltf** — mesh · JSON or GLB · spec: published: Khronos glTF 2.0

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2.0 | current | asset.version | mikedh/trimesh | trimesh/exchange/gltf |

**.dae** — model · XML · spec: published: COLLADA

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| COLLADA | current | not checked | mikedh/trimesh | trimesh/exchange/dae.py |

**.3mf** — mesh · zip · spec: published: 3MF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3MF | current | not checked | mikedh/trimesh | trimesh/exchange/threemf.py |

**.stp, .step, .igs, .iges** — model (B-rep, via cascade) · text · spec: published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| via cascadio (OCCT) | current | not checked | mikedh/trimesh | trimesh/exchange/cascade.py |

**.urdf, .xaml, .off, .xyz, .binvox** — robot, UI and voxel formats · various · spec: published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| various | current | none | mikedh/trimesh | trimesh/exchange: urdf.py, xaml.py, off.py, xyz.py, binvox.py |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [mikedh/trimesh](https://github.com/mikedh/trimesh) | read+write | .obj .stl .ply .glb .gltf .dae .3mf .stp .step .igs .iges .urdf .xaml .off .xyz .binvox | exchange folder: obj, stl, ply, gltf (glTF 2.0), dae, threemf, cascade (STEP and IGES through OCCT), off, xyz, urdf, xaml, binvox. Versions not checked. | Python | MIT · port | 3744 | 2026-12-02 | Small, readable Python readers for OBJ, PLY and STL. cascade.py is a clean example of calling OCCT for STEP/IGES. MIT. Pushed 2026-12-02. |

**Gaps:** Version coverage not checked.

<sub>Searched: gh api repos/mikedh/trimesh/contents/trimesh/exchange</sub>

## meshio

_Nico Schlömer (open source) · active_

**.vtk, .vtu** — FE mesh · text or binary · spec: published: VTK

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| VTK legacy and VTU | current | not checked | nschloe/meshio | src/meshio/vtk, vtu |

**.msh** — FE mesh · text · spec: published: Gmsh MSH 2 and 4

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Gmsh MSH | current | $MeshFormat header | nschloe/meshio | src/meshio/gmsh |

**.xdmf, .h5** — FE mesh · HDF5 + XML · spec: published: XDMF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| XDMF | current | not checked | nschloe/meshio | src/meshio/xdmf |

**.obj, .ply, .stl, .off** — mesh · various · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| various | current | none | nschloe/meshio | src/meshio/obj, ply, stl, off |

**.exo, .med, .cgns, .mdpa, .inp, .bdf, .su2, .ugrid, .tec, .avs, .svg** — FE mesh and simulation · various · spec: published or de facto

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| many FE solver formats | current | not checked | nschloe/meshio | src/meshio folders abaqus, ansys, cgns, exodus, med, nastran, su2, ugrid, tecplot, avsucd, svg |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [nschloe/meshio](https://github.com/nschloe/meshio) | read+write | .vtk .vtu .msh .xdmf .obj .ply .stl .off .exo .med .cgns .mdpa .inp .bdf .su2 .ugrid .tec .avs .svg .h5 | Folders for abaqus, ansys, cgns, dolfin, exodus, flac3d, gmsh (MSH), h5m, hmf, mdpa, med, medit, nastran, netgen, neuroglancer, obj, off, permas, ply, stl, su2, svg, tecplot, tetgen, ugrid, vtk, vtu, wkt, xdmf. Version handling not checked. | Python | MIT · port | 2350 | 2024-07-23 | Finite-element mesh formats (Abaqus, Nastran, Ansys, Exodus) that Rodeo's FEM path could use for solver-deck export. MIT. Last push 2024-07-23, so it is no longer active. |

**Gaps:** Version coverage not checked.

<sub>Searched: gh api repos/nschloe/meshio/contents/src/meshio</sub>

## Mayo

_Fougue (open source) · active_

**.stp, .step** — model (B-rep) · text · spec: published: ISO 10303

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STEP AP203, AP214, AP242 | current | FILE_SCHEMA | fougue/mayo | README table: AP203, 214, 242 import and export |

**.igs, .iges** — model (B-rep) · text · spec: published: IGES

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IGES 5.3 | current | start section | fougue/mayo | README table: v5.3 |

**.brep** — model (B-rep) · text · spec: closed (OCCT)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OCCT BREP | current | not checked | fougue/mayo | README table |

**.glb, .gltf** — mesh · JSON or GLB · spec: published: Khronos glTF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 1.0 and 2.0 | current | asset.version | fougue/mayo | README table: 1.0, 2.0 and GLB |

**.obj, .stl, .ply** — mesh · text or binary · spec: published (de facto)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OBJ, STL, PLY | current | none | fougue/mayo | README table |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [fougue/mayo](https://github.com/fougue/mayo) | read+write | .stp .step .igs .iges .brep .obj .glb .gltf .stl .ply | README table: STEP AP203/214/242, IGES v5.3, BREP (OCCT), OBJ, glTF 1.0/2.0 and GLB, STL and PLY in ASCII and binary. The wiki lists more CAD formats; not checked. | C++ | BSD-2-Clause · port | 2380 | 2026-12-02 | A working reference for OCCT's XCAF and STEP import with a product tree, and a clean example of a CAD converter CLI. BSD-2-Clause. Pushed 2026-12-02. |

**Gaps:** Wiki-listed formats not checked.

<sub>Searched: gh api repos/fougue/mayo/readme</sub>

## f3d

_Kitware · active_

**.stp, .step, .igs, .iges, .brep** — model (B-rep) · text · spec: published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| via OCCT plugin | current | not checked | f3d-app/f3d | plugins/occt |

**.gltf, .glb, .fbx, .obj, .dae, .3ds, .stl, .ply, .wrl, .x3d** — mesh and scene · various · spec: published or closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| via Assimp plugin | current | not checked | f3d-app/f3d | plugins/assimp |

**.usd, .usda, .usdc, .usdz** — scene · text or crate · spec: published: OpenUSD

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| USD | current | not checked | f3d-app/f3d | plugins/usd |

**.ifc** — BIM model · text · spec: published: buildingSMART IFC

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IFC via web-ifc | current | FILE_SCHEMA | f3d-app/f3d | plugins/webifc |

**.drc** — mesh · binary · spec: published: Google Draco

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Draco | current | not checked | f3d-app/f3d | plugins/draco |

**.vdb** — volume · binary · spec: published: OpenVDB

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OpenVDB | current | not checked | f3d-app/f3d | plugins/vdb |

**.abc** — animated scene · HDF5 (Ogawa) · spec: published: Alembic

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Alembic | current | not checked | f3d-app/f3d | plugins/alembic |

**.las, .laz, .e57** — point cloud · binary · spec: published: ASPRS LAS, ASTM E57

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| via PDAL plugin | current | not checked | f3d-app/f3d | plugins/pdal |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [f3d-app/f3d](https://github.com/f3d-app/f3d) | read | .stp .step .igs .iges .brep .gltf .glb .fbx .obj .dae .3ds .stl .ply .wrl .x3d .usd .usdz .ifc .drc .vdb .abc .las .laz .e57 | Plugins: occt, assimp, usd, webifc (IFC), draco, vdb (OpenVDB), alembic, pdal (LAS/LAZ/E57), hdf, native. Versions not checked. | C++ | BSD-3-Clause · port | 5152 | 2026-12-05 | The only desktop viewer here that wraps web-ifc (the library Rodeo uses), so it shows how web-ifc is driven from a viewer. Its plugin split is a model for Rodeo's reader layout. BSD-3-Clause. Pushed 2026-12-05. |

**Gaps:** Version coverage not checked.

<sub>Searched: gh api repos/f3d-app/f3d/readme, gh api repos/f3d-app/f3d/contents/plugins</sub>

## Online 3D Viewer

_Viktor Kovacs (kovacsv) · active_

**.3dm** — model (Rhino) · openNURBS archive · spec: published: openNURBS

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Rhino 3DM via rhino3dm | current | archive version | kovacsv/Online3DViewer | source/engine/import/importer3dm.js |

**.ifc** — BIM model · text · spec: published: buildingSMART IFC

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IFC via web-ifc | current | FILE_SCHEMA | kovacsv/Online3DViewer | source/engine/import/importerifc.js |

**.fcstd** — document (FreeCAD) · zip · spec: published: FreeCAD source

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FCStd | current | Document.xml | kovacsv/Online3DViewer | source/engine/import/importerfcstd.js |

**.bim** — BIM model · JSON · spec: closed (Online 3D Viewer format)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BIM (JSON) | current | not checked | kovacsv/Online3DViewer | source/engine/import/importerbim.js |

**.stp, .step, .igs, .iges, .brep** — model (B-rep) · text · spec: published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| via occt-import-js | current | not checked | kovacsv/Online3DViewer | source/engine/import/importerocct.js (read through occt-import-js, listed under OpenCASCADE) |

**.3dm, .3ds, .3mf, .amf, .brep, .dae, .fbx, .gltf, .ifc, .iges, .obj, .off, .ply, .stl, .step, .wrl, .fcstd, .bim** — list from README · various · spec: various

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| README import list | current | none | kovacsv/Online3DViewer | README 'Supported file formats' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [kovacsv/Online3DViewer](https://github.com/kovacsv/Online3DViewer) | read | .3dm .3ds .3mf .amf .brep .dae .fbx .fcstd .gltf .ifc .iges .step .obj .off .ply .stl .wrl .bim .svg | README: import 3dm, 3ds, 3mf, amf, bim, brep, dae, fbx, fcstd, gltf, ifc, iges, step, stl, obj, off, ply, wrl; export 3dm, bim, gltf, obj, off, stl, ply. Import modules importer3dm, importerifc, importerfcstd, importerocct, importerbim, importer3ds, importerfiles, importerbase. Per-version not checked. | JavaScript | MIT · port | 3786 | 2026-06-24 | Rodeo's closest comparison: the same mix of three.js, web-ifc, rhino3dm and occt-import-js in a browser app. Its FCStd and BIM importers show how to read FreeCAD and its own BIM JSON. MIT. Pushed 2026-06-24. The occt-import-js author maintains it. |

**Gaps:** Version coverage not checked.

<sub>Searched: gh api repos/kovacsv/Online3DViewer/readme, gh api repos/kovacsv/Online3DViewer/contents/source/engine/import</sub>

## open-bim-suite and OpenAEC readers

_OpenAEC Foundation (Netherlands) · active_

**.rvt, .rfa** — BIM project and family · OLE/CFB with compression · spec: closed (Autodesk)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Revit 2014-2026 | 2014-2026 | file version in the basic-file-info stream | OpenAEC-Foundation/revit-dll | revit-dll README: 'Input: .rvt project files (Revit 2014–2026)' |

**.skp** — model · classic MFC archive (3 to 2020), ZIP/VFF (2021+) · spec: closed (Trimble)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SketchUp 3 to 2020 | 2000-2020 | classic header | OpenAEC-Foundation/sketchup-dll | sketchup-dll README: classic 3-2020 MFC archives |
| SketchUp 2021+ | 2020-2026 | ZIP/VFF container | OpenAEC-Foundation/sketchup-dll | sketchup-dll README: 2021+ ZIP/VFF containers |

**.dgn** — design file · OLE/CFB with zlib · spec: closed (Bentley)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| V7 (ISFF) | 1990s-2000s | IGDS / ISFF header | OpenAEC-Foundation/microstation-dll | microstation-dll README |
| V8 2004, V8i (rev 103/104) | 2004-2013 | revision number | OpenAEC-Foundation/microstation-dll | microstation-dll README version table |
| CONNECT and 2023+ (rev 202) | 2016-2026 | revision 202 | OpenAEC-Foundation/microstation-dll | microstation-dll README version table |

**.3dm** — model (Rhino) · openNURBS archive · spec: published: openNURBS

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Rhino 1 to 9 | 1998-2025 | archive version 1, 2, 3, 4, 5, 50, 60, 70, 80, 90 | OpenAEC-Foundation/rhino-dll | rhino-dll README: 'Rhino 1 to 9 (archive versions 1, 2, 3, 4, 5, 50, 60, 70, 80 and 90)' |

**.vwx, .sta** — Vectorworks document and template · custom · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Vectorworks 2023+ | 2023-2027 | not checked | OpenAEC-Foundation/vectorworks-dll | vectorworks-dll README: 'as saved by Vectorworks 2023 and later' (pre-alpha) |

**.sldprt, .sldasm** — SolidWorks part and assembly · OLE2 compound file · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SolidWorks up to 2016 | up to 2016 | OLE2 container | OpenAEC-Foundation/solidworks-dll | solidworks-dll README: 'as SolidWorks wrote them up to at least 2016' |

**.par, .psm, .asm** — Solid Edge part, sheet metal and assembly · OLE2 compound file · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Solid Edge (version not stated) | not stated | OLE2 container, Preview stream in newer files | OpenAEC-Foundation/solidedge-dll | solidedge-dll README |

**.dwg** — AutoCAD Architecture objects · DWG · spec: published: ODA/Autodesk DWG spec, plus open codec

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD Architecture 2008 and 2025 | 2008, 2025 | not checked | OpenAEC-Foundation/autocad-dll | autocad-dll README: 111 sample drawings of AutoCAD Architecture 2008 and 2025 |

**.ipt, .iam** — Inventor part and assembly · OLE2 compound file · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Inventor (version not stated) | not stated | not checked | OpenAEC-Foundation/inventor-dll | inventor-dll README: 'pre-alpha' |

**.vxz, .vxm, .btl** — Vertex BD project and BTL timber machine file · closed (Vertex BD) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BTL V10.5 (named in the code's sample) | not stated | VERSION line 'BTL V10.5' | — | crates/suite-domain/src/loaders/vertex.rs; read by the closed vertex.dll v0.7.0 binary (vendor/vertex/README.md) |

**.ndw** — Allplan drawing file (Teilbild) · paged binary (32760-byte pages) · spec: partial: OpenAEC clean-room spec 'Allplan-tekenbestand (.ndw) v0.3' (not public)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Allplan (version not stated) | not stated | 12-byte header | OpenAEC-Foundation/open-bim-suite | crates/suite-domain/src/loaders/allplan.rs header comment |

**.pln, .pla** — Archicad project and archive · 16-byte items with QuickLZ groups · spec: partial: OpenAEC clean-room spec 'SPEC v0.9' (not public)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Archicad 24 to 29 | 2021-2025 | not checked | OpenAEC-Foundation/open-bim-suite | crates/suite-domain/src/loaders/archicad.rs header comment |

**.db1** — Tekla Structures model · DB1 (Tekla) · spec: closed (Trimble)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Tekla 19.0, 20.0, 2020, 2021, 2026 | 2017-2026 | database version string | OpenAEC-Foundation/open-bim-suite | open-bim-suite README: 'Tekla Structures (19.0, 20.0, 2020, 2021 and 2026)'. The tekla-read crate is pinned from OpenAEC-Foundation/tekla-dll, which GitHub returns 404 for (private). |

**.ifcx** — IFC5 (IFCX, alpha) · JSON · spec: published: buildingSMART IFC5 alpha

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IFCX (alpha) | 2025- | header | OpenAEC-Foundation/ifcx-rs | ifcx-rs README |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .rvt .rfa .skp .dgn .3dm .vwx .sldprt .sldasm .par .psm .asm .dwg .dxf .ipt .iam .vxz .vxm .btl .ndw .pln .pla .db1 .ifc .ifcx .step .stp .iges .igs .fcstd .fbx .3ds .3mf .amf .obj .stl .ply .gltf .dae .usd .e57 .las .laz .copc.laz .pts .ptx .pcd .xodr .urdf .vox .dcm .inp .bdf .msh .s2k .xlsx .vtk .splat .spz .svx.json .3dtiles .citygml .cityjson .geojson .shp .landxml .vrml .x3d .off .amf | App README claims: Revit (.rvt, .rfa) via revit-dll; SketchUp 3 and later (classic and ZIP/VFF); Tekla 19.0, 20.0, 2020, 2021, 2026; Archicad 24 to 29 (crates/suite-domain/src/loaders/archicad.rs); Allplan .ndw (clean-room spec v0.3); DGN V7, V8, V8i, CONNECT; Rhino 1 to 9 (per rhino-dll); Vertex BD and BTL (vertex.dll v0.7.0); Inventor parts and assemblies (inventor-dll, pre-alpha); Vectorworks 2023+ (vwx-dll, pre-alpha); SolidWorks up to 2016; AutoCAD Architecture 2008 and 2025 objects (autocad-dll, pre-alpha). Crates in crates/suite-domain/src/loaders/ are the adapters. | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | Covers Tekla, Allplan, Archicad, Vertex BD and BTL, DGN V8 and CONNECT, Inventor assemblies and SolidWorks parts, none of which Rodeo reads (see docs/VERSIONS.md). Its readers are the most direct comparison for Rodeo's own rvt-rs and Archicad work. Its readers are the most direct map of which Revit and DGN versions another open project reads. Repos for Tekla, Archicad, Allplan and Vertex are not public. LGPL-3.0 (README). Repo pushed 2026-12-03. Format knowledge is moving out of the app into per-format -dll repos (docs/architecture/readers.md); the planned tekla-dll, archicad-dll, allplan-dll and vertex-dll repos do not exist publicly (GitHub 404). |
| [OpenAEC-Foundation/revit-dll](https://github.com/OpenAEC-Foundation/revit-dll) | read | .rvt .rfa | Revit 2014 to 2026 (README). Levels, grids, rooms, views, schedules, phases, fonts and images read through rvt_read and rvt_export (as open-bim-suite's docs say). | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | A second Revit reader to check against rvt-rs, which Rodeo already uses. Its README says it exports to IFC, STEP and DWG. Licence NOASSERTION in GitHub API. Pushed 2026-11-24. Repo README warns against committing Autodesk samples. |
| [OpenAEC-Foundation/sketchup-dll](https://github.com/OpenAEC-Foundation/sketchup-dll) | read | .skp | Classic SketchUp 3 to 2020 (MFC archives) and 2021+ (ZIP/VFF containers); crate skp-reader, ported from openskp 1.3 and 1.4.0 | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | A Rust port of the openskp logic (Rodeo already uses openskp). Use it to cross-check the 2021+ container. Pushed 2026-11-24. |
| [OpenAEC-Foundation/microstation-dll](https://github.com/OpenAEC-Foundation/microstation-dll) | read | .dgn | V7 (ISFF, IGDS), V8 2004 (rev 5), V8i (rev 103/104), CONNECT and 2023+ (rev 202); 2D and 3D; cell libraries (.cel) read as design files | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | The only open DGN reader here with V8i and CONNECT revision numbers. Rodeo does not read DGN at all. Pushed 2026-11-24. Its README describes the readers as clean-room. |
| [OpenAEC-Foundation/rhino-dll](https://github.com/OpenAEC-Foundation/rhino-dll) | read | .3dm | Rhino 1 to 9 (archive versions 1, 2, 3, 4, 5, 50, 60, 70, 80, 90); meshes, SubD, curves, texts and hatches | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | Its explicit archive-version list (1 to 90) is a version map Rodeo can compare with rhino3dm. Pushed 2026-11-24. Status alpha. |
| [OpenAEC-Foundation/vectorworks-dll](https://github.com/OpenAEC-Foundation/vectorworks-dll) | read | .vwx .sta | Vectorworks 2023 and later (pre-alpha); the README reports open-rate figures for a 2027 install that were not checked in full | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | A second VWX reader. Rodeo already reads VWX (docs/VERSIONS.md). Pushed 2026-11-24. Pre-alpha. |
| [OpenAEC-Foundation/solidworks-dll](https://github.com/OpenAEC-Foundation/solidworks-dll) | read | .sldprt .sldasm | SolidWorks files up to at least 2016 (OLE2 container) | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | A SolidWorks reader that does not need SolidWorks. Rodeo has the solidworks-part row unticked; this reader's version limit is a fact to check. Pushed 2026-11-24. |
| [OpenAEC-Foundation/solidedge-dll](https://github.com/OpenAEC-Foundation/solidedge-dll) | read | .par .psm .asm | Solid Edge parts, sheet metal and assemblies; newer assemblies carry a Preview stream. Version range not stated. | Rust | LGPL-3.0 (from LICENSE) · port | 1 | 2026-11-24 | Adds Solid Edge, which Rodeo has no reader for. Pushed 2026-11-24. |
| [OpenAEC-Foundation/autocad-dll](https://github.com/OpenAEC-Foundation/autocad-dll) | read | .dwg | AutoCAD Architecture objects from 111 sample drawings of AutoCAD Architecture 2008 and 2025 (README) | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | Object-level reading of AEC DWG (walls, doors, slabs) that Rodeo's DWG reader does not do. Pre-alpha. Pushed 2026-11-24. |
| [OpenAEC-Foundation/inventor-dll](https://github.com/OpenAEC-Foundation/inventor-dll) | read | .ipt .iam | Not stated; pre-alpha | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | Inventor parts and assemblies, which Rodeo does not read (Inventor part row is unticked). Pushed 2026-11-24. |
| [OpenAEC-Foundation/ifcx-rs](https://github.com/OpenAEC-Foundation/ifcx-rs) | read+write | .ifcx | IFC5 IFCX (alpha) | Rust | none · facts only | 0 | 2026-11-19 | An IFC5 reader and validator in Rust. Rodeo's IFC path goes through web-ifc (IFC4 and earlier). Pushed 2026-11-19. Licence NOASSERTION. Also a git dependency of open-bim-suite. |
| [OpenAEC-Foundation/ifccad](https://github.com/OpenAEC-Foundation/ifccad) | read+write | .dxf .dwg | IFCCAD open 2D drawing model with DXF/DWG conversion (repo description) | Rust | MPL-2.0 · port | 22 | 2026-12-04 | Open DXF/DWG conversion code, MPL-2.0, so it can be ported with notice. Pushed 2026-12-04. |
| [OpenAEC-Foundation/3d-tiles-dll](https://github.com/OpenAEC-Foundation/3d-tiles-dll) | read | .3dtiles .b3dm .i3dm .pnts .cmpt .terrain | 3D Tiles 1.0 and 1.1 plus quantized-mesh terrain (README) | Rust | LGPL-3.0 · port | 0 | 2026-11-18 | 3D Tiles and compressed glTF (Draco, meshopt, KTX2) in plain Rust. LGPL-3.0. Pushed 2026-11-18. |
| [OpenAEC-Foundation/splat-dll](https://github.com/OpenAEC-Foundation/splat-dll) | read | .ply .spz .gltf | Splat PLY, SPZ and glTF with KHR_gaussian_splatting | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-18 | A Gaussian splat reader in Rust that uses no other library. Pushed 2026-11-18. |
| [OpenAEC-Foundation/fem-dll](https://github.com/OpenAEC-Foundation/fem-dll) | read | .inp .bdf .msh .s2k .vtk | FEM input decks (.inp), bulk data (.bdf), finite element meshes (.msh), structural text models (.s2k) and VTK meshes | Rust | LGPL-3.0 · port | 0 | 2026-11-18 | FEM input readers that meshio does not cover (for example .s2k). LGPL-3.0. Pushed 2026-11-18. |
| [OpenAEC-Foundation/saf-dll](https://github.com/OpenAEC-Foundation/saf-dll) | read | .xlsx | SAF, the open Structural Analysis Format (xlsx) | Rust | LGPL-3.0 · port | 0 | 2026-11-18 | An open structural analysis format reader. LGPL-3.0. Pushed 2026-11-18. |
| [OpenAEC-Foundation/3mf-dll](https://github.com/OpenAEC-Foundation/3mf-dll) | read | .3mf | 3MF core with its extensions (materials, beam lattice, slices) and slicer project files | Rust | LGPL-3.0 · port | 0 | 2026-11-18 | 3MF extensions beyond core. LGPL-3.0. Pushed 2026-11-18. |
| [OpenAEC-Foundation/svx-dll](https://github.com/OpenAEC-Foundation/svx-dll) | read | .svx.json | Smithsonian Voyager scenes (SVX) | Rust | LGPL-3.0 · port | 0 | 2026-11-18 | Voyager scene reader. LGPL-3.0. Pushed 2026-11-18. |
| [OpenAEC-Foundation/ply-dll](https://github.com/OpenAEC-Foundation/ply-dll) | read | .ply | PLY ASCII, binary little endian and big endian | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | Compact PLY reader covering all three encodings. Pushed 2026-11-24. |
| [OpenAEC-Foundation/OpenCADStudio](https://github.com/OpenAEC-Foundation/OpenCADStudio) | read+write | .dwg .dxf | DWG and DXF support (repo description) | Rust | GPL-3.0 · port | 6 | 2026-11-09 | A Rust CAD app with DWG and DXF support, possibly useful for comparison. GPL-3.0, so facts only. Pushed 2026-11-09. |
| [openaec-foundation/tekla-dll](https://github.com/OpenAEC-Foundation/tekla-dll) 🔒 private | read | .db1 | Tekla 19.0 to 2026 (named in open-bim-suite README); the repo itself could not be read | Rust |  |  |  | The only open-looking Tekla reader found; it cannot be read or checked here, so it is listed as not public. Not public (GitHub 404). The tekla-read crate is used by open-bim-suite, so a public copy may appear. |

Closed SDKs (context only, nothing to ship): [Revit API](https://www.autodesk.com/developer-network/platform-technologies/revit) (not used by revit-dll; the reader parses the file).

**Gaps:** Versions for Allplan, Archicad, Vertex BD and BTL, Inventor, SolidWorks, Solid Edge and AutoCAD Architecture are claims without public readers to check. The Archicad, Allplan, Tekla and Vertex readers are in open-bim-suite or private repos. Revit versions beyond 2026, and SketchUp versions after 2026, are not claimed. DGN V7 and V8 coverage is claimed but its version table was not verified against sample files.

<sub>Searched: gh api repos/OpenAEC-Foundation/open-bim-suite/readme, gh api repos/OpenAEC-Foundation/open-bim-suite/contents/docs/architecture/readers.md, gh api orgs/OpenAEC-Foundation/repos, gh api repos/OpenAEC-Foundation/tekla-dll, gh api repos/OpenAEC-Foundation/vertex-dll, gh api repos/OpenAEC-Foundation/archicad-dll, gh api repos/OpenAEC-Foundation/allplan-dll, gh api repos/OpenAEC-Foundation/open-bim-suite/contents/vendor/vertex/README.md, gh api repos/OpenAEC-Foundation/open-bim-suite/contents/tools/format-dashboard/index.html, gh api repos/OpenAEC-Foundation/open-bim-suite/contents/Cargo.toml</sub>

## Speckle

_Speckle Systems · active_

**.rvt** — host application (via Revit API) · closed (Autodesk) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Revit 2023-2027 | 2023-2027 | host API version | specklesystems/speckle-sharp-connectors | speckle-sharp-connectors README: Revit connector 2023-2027 |

**.3dm** — host application (via Rhino SDK) · openNURBS · spec: published: openNURBS

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Rhino 7-9 | 2019-2025 | host API | specklesystems/speckle-sharp-connectors | speckle-sharp-connectors README: Rhino 7 to 9 |

**.dwg** — host application (via AutoCAD API) · DWG · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD and Civil 3D 2023-2027 | 2023-2027 | host API | specklesystems/speckle-sharp-connectors | speckle-sharp-connectors README: AutoCAD Connector 2023 - 2027 |

**.skp** — host application (via SketchUp API) · SKP · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SketchUp (version not stated) | not stated | host API | specklesystems/speckle-sketchup | speckle-sketchup repo (Apache-2.0) |

**.pln, .pla** — host application (via Archicad API) · PLN · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Archicad (version not stated) | not stated | host API | specklesystems/speckle-archicad | speckle-archicad repo (Apache-2.0) |

**.db1** — host application (via Tekla Open API) · DB1 · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Tekla 2023-2026 | 2023-2026 | host API | specklesystems/speckle-sharp-connectors | speckle-sharp-connectors README: Tekla 2023 - 2026 |

**.ifc** — IFC import · text · spec: published: buildingSMART IFC

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IFC via IfcOpenShell | 2025 | FILE_SCHEMA | specklesystems/speckleifc | speckleifc repo description (archived) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [specklesystems/speckle-sharp-connectors](https://github.com/specklesystems/speckle-sharp-connectors) | wraps-closed-sdk | .rvt .3dm .dwg .db1 | Connectors: AutoCAD and Civil 3D 2023-2027, Rhino 7-9 (macOS beta for 8 and 9), Revit 2023-2027, CSi ETABS 21-23, Tekla 2023-2026. Importers: Rhino. | C# | Apache-2.0 · port | 72 | 2026-12-03 | Reveals which object types each host exposes (walls, levels, grids, Tekla parts and drawings) and the version set each host API was tested on. It does not read files directly. Apache-2.0 per SDK. Pushed 2026-12-03. |
| [specklesystems/speckle-sharp](https://github.com/specklesystems/speckle-sharp) | wraps-closed-sdk |  | Older .NET SDK and connectors (Revit, Rhino, Grasshopper, Dynamo, ETABS, AutoCAD, Civil3D) | C# | Apache-2.0 · port | 440 | 2025-07-11 (archived) | Earlier generation of the same connectors; archived. Apache-2.0, archived 2025-07-11. |
| [specklesystems/speckle-sketchup](https://github.com/specklesystems/speckle-sketchup) | wraps-closed-sdk | .skp | SketchUp host API (version not stated) | Ruby | Apache-2.0 · port | 23 | 2026-11-26 | Shows the SketchUp object model a connector sees. Apache-2.0. Pushed 2026-11-26. |
| [specklesystems/speckle-archicad](https://github.com/specklesystems/speckle-archicad) | wraps-closed-sdk | .pln .pla | Archicad host API (version not stated) | C# / C++ | Apache-2.0 · port | 9 | 2026-11-26 | Archicad element types as exposed through its API. Apache-2.0. Pushed 2026-11-26. |
| [specklesystems/speckleifc](https://github.com/specklesystems/speckleifc) | read | .ifc | IFC via IfcOpenShell (version not stated) | Python | Apache-2.0 · port | 0 | 2025-07-28 (archived) | A reference of IFC element mapping onto Speckle objects. Archived 2025-07-28. |
| [specklesystems/speckle-bundle-spec](https://github.com/specklesystems/speckle-bundle-spec) | spec/notes |  | Speckle's own bundle format (eav, envelope, geometries) | n/a | none · facts only | 3 | 2026-12-04 | Not a CAD format; listed as the neutral model that connectors write. Pushed 2026-12-04. |

Closed SDKs (context only, nothing to ship): [Autodesk Revit API](https://www.autodesk.com/developer-network/platform-technologies/revit) (Speckle connectors wrap host APIs, not file formats).

**Gaps:** Speckle does not read most CAD formats itself; it reads through host APIs. Versions for SketchUp, Archicad, Tekla beyond the stated ranges and Revit beyond 2027 were not stated.

<sub>Searched: gh search repos 'speckle' --owner specklesystems, gh api repos/specklesystems/speckle-sharp-connectors/readme, gh api repos/specklesystems/speckle-sharp-connectors/contents/Connectors</sub>

## Bentley iTwin connectors

_Bentley Systems · active_

**.rvt, .dgn, .dwg, .3dm, .ifc, .sldprt** — host application (via closed connectors) · various · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| connector-specific | not checked | not checked | iTwin/connector-framework | framework README; the connectors that read each format are closed |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [iTwin/connector-framework](https://github.com/iTwin/connector-framework) | spec/notes |  | Framework version 2.x on iTwin.js 4.x | TypeScript | MIT · port | 5 | 2026-09-10 | Nothing format-specific; the framework's sync model is an example of connector design. Licence MIT (GitHub API). Pushed 2026-09-10. |
| [iTwin/connector-samples](https://github.com/iTwin/connector-samples) | spec/notes | .xlsx | COBie Excel and tag-elements samples | TypeScript | MIT · port | 6 | 2026-02-03 (archived) | Sample connectors (COBie Excel); not a CAD format reader. Pushed 2026-02-03. |

Closed SDKs (context only, nothing to ship): [iModel connectors (Revit, MicroStation, AutoCAD, Rhino, IFC and others)](https://www.itwinjs.org/learning/imodel-connectors/) (closed; only the framework is open).

**Gaps:** The Revit, MicroStation, AutoCAD and Rhino connectors that read those formats are closed. No open reader for them was found in iTwin.

<sub>Searched: gh search repos 'itwin connector', gh api repos/iTwin/connector-framework/readme, gh api repos/iTwin/connector-samples/readme</sub>

## ODA (Open Design Alliance) SDKs

_Open Design Alliance · active_

**.dwg** — drawing · DWG · spec: closed (ODA publishes version table)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD R12 (AC1009) to AutoCAD 2025 (AC1032) | 1992-2024 | AC10xx header string | — | opendesign.com/node/3463 'Supported Versions of .dwg Files and ODA releases'; Drawings Datasheet 2025 (opendesign.com) says AC1009 to AC1032 |

**.dxf, .dxb** — drawing · text or binary · spec: closed (ODA version table)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DXF / DXB from ACAD9 and ACAD10 to ACAD2018 (per an older ODA FAQ) | older | $ACADVER | — | ODA FAQ quoted in the search result; older than the Datasheet's range, so may be stale |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [ODA Drawings SDK](https://www.opendesign.com/products/drawings) (commercial licence; reads and writes DWG and DXF; the published version table is the ground truth for DWG versions); [ODA Mechanical SDK](https://docs.intellicad.org/files/oda/2023_10/oda_mechanical_docs/mech_versions.html) (per-release table of mechanical formats); [ODA Civil SDK](https://docs.intellicad.org/files/oda/2023_10/oda_civil_docs/TC_Versions.html) (per-release table of civil formats).

**Gaps:** Only a published version list was reached; ODA's own table is the ground truth and was not read in full. Its formats beyond DWG and DXF (IFC, RVT, SKP) are not in the ODA set.

<sub>Searched: web: ODA Drawings SDK supported DWG versions table</sub>

## CAD Exchanger SDK

_CAD Exchanger · active_

**.sldprt, .sldasm** — model (SolidWorks) · OLE2 · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SOLIDWORKS 2004 to 2025 | 2004-2025 | not checked | — | cadexchanger.com SDK formats page (CAD Exchanger's own page; polygonal representations limited for 2004, 2007, 2008) |

**.rvt** — BIM (Revit) · closed · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Revit 2025 (read) | 2023-2025 | not checked | — | CAD Exchanger 3.24.13 release notes, via search |

**.ipt, .iam** — model (Inventor) · closed · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Inventor 2022 (3.22.0) and 2026 (3.24.13) | 2022-2026 | not checked | — | CAD Exchanger release notes, via search |

**.prt** — model (NX and Creo) · closed · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| NX 2506 and Creo 12 (3.24.13) | 2025 | not checked | — | CAD Exchanger 3.24.13 release notes, via search |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [CAD Exchanger SDK](https://docs.cadexchanger.com/sdk/sdk_supported_formats.html) (commercial; the supported-formats page is the ground truth for the version table).

**Gaps:** The search gave release notes and a formats page, not a complete version table. The SDK formats page at docs.cadexchanger.com was not fetched in full. Revit to Inventor conversion is not supported, per their page.

<sub>Searched: web: CAD Exchanger supported formats versions Revit SolidWorks Inventor</sub>

## HOOPS Exchange

_Tech Soft 3D · active_

**.prt** — model (NX, Parasolid) · closed (Parasolid) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Parasolid up to version 39; NX UG11 to UG18, NX5 to NX12, NX1847 to NX2512, Designcenter 2606 | various | not checked | — | docs.techsoft3d.com/exchange/latest/start/supported-formats.html (search snippet) |

**.jt** — model (JT) · binary · spec: published: ISO 14306

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| JT 8.1, 9.5, 10 (writer); reader up to v10.9 | 2019-2025 | not checked | — | HOOPS Exchange 2025.4.0 release page and export footnote (search snippets) |

**.catpart, .catproduct** — model (CATIA V5) · closed · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CATIA V5 2025 (2025.4.0) | 2025 | not checked | — | HOOPS Exchange 2025.4.0 release notes (search snippet) |

**.ipt, .iam** — model (Inventor) · closed · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Inventor 2026 (2025.4.0) | 2026 | not checked | — | HOOPS Exchange 2025.4.0 release notes (search snippet) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [HOOPS Exchange](https://docs.techsoft3d.com/exchange/latest/start/supported-formats.html) (commercial; its File Formats page has import and export tables by version).

**Gaps:** The search returned fragments only, so the full version table was not read. Its USD writer is experimental (2025.4.0).

<sub>Searched: web: HOOPS Exchange supported file formats versions list</sub>
