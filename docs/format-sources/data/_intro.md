Gathered 2026-12-05 by thirteen researchers, one per group of apps, each told to list only projects it had confirmed through the GitHub API and to say where it read each version claim. Every GitHub project below was checked again by `format-sources.ts fetch`; the headline finds in this section were checked by hand against their own READMEs, LICENSE files and source. Version claims marked "not stated" or "not checked" in the pages weren't confirmed. To add a project or an app, follow [data/_brief.md](data/_brief.md) and edit the group's JSON.

## Where to start

### What Rodeo already uses has moved on

rvt-rs and openskp were taken up on 2026-12-05 and 06, after this survey; cadmpeg still waits.

| Project | Rodeo pins | Upstream now | What's new for Rodeo |
|---|---|---|---|
| [rvt-rs](https://github.com/DrunkOnJava/rvt-rs) | v0.27.0 (`web/vendor/rvt-rs`, from v0.15.0 in `299e1f1c`) | v0.27.0 | Taken up. Per-year stream layouts for Revit 2016–2027 (`src/basic_file_info.rs`, `docs/compatibility.md`), elements with geometry from 2023–2025 files |
| [openskp](https://github.com/iamahsanmehmood/openskp) | 1.8.0 (`web/package.json`, from 1.5.0 in `0553779b`) | 1.8.0 (2026-12-04) | Taken up: Export SketchUp writes SketchUp 2025. A writer for the SketchUp 2021+ format; reads SketchUp 3 to 2027 |
| [cadmpeg](https://github.com/cadmpeg/cadmpeg) | c688932a (2026-11-08) | history rewritten, ~9,600 commits on | Now lists Inventor `.iam`, CATIA V5, Creo View `.pvz`, eDrawings, Alibre, Solid Edge `.asm` and Onshape bundles, with a write-up per format in `docs/formats/` (Rhino archive versions 1 to 90 among them) |

### Formats Rodeo doesn't read, with code it may port

Allplan `.ndw` has been read since `89a94029` (2026-12-06), ported from open-bim-suite's loader.

| Format | Project | Licence | What it gives |
|---|---|---|---|
| Allplan `.ndw` (now read, `web/packages/allplan/src/read.ts`) | [open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) `crates/suite-domain/src/loaders/allplan.rs` | LGPL-3.0 | ~4,000 lines of Rust from a clean-room spec: 3D bodies, macros (doors, windows, furniture), element categories |
| Archicad 24–29 | same suite, `loaders/archicad.rs` | LGPL-3.0 | ~6,000 lines: a second reading of the records Rodeo's own reader decodes, to compare against |
| Tekla Structures `.db1` | [tekla-db1-sdk](https://github.com/SchoolerN1/tekla-db1-sdk) | AGPL-3.0 | Schemas for model formats 8.74 to 9.66. (open-bim-suite's Tekla reader is in a private repo; only its adapter is public.) |
| Navisworks `.nwd` `.nwc` `.nwf` | [NwcIO](https://github.com/IOExtend/NwcIO) | MIT | Reads all three and writes `.nwc`: scene tree, properties, materials, viewpoints, meshes |
| MicroStation DGN | [GDAL's DGN driver](https://github.com/OSGeo/gdal), [dgnlib](https://github.com/omni360/dgnlib-1.1) (V7); [microstation-dll](https://github.com/OpenAEC-Foundation/microstation-dll) (V8) | MIT; LGPL-3.0 | V7 elements; a V8 / V8i / CONNECT revision table |
| 3ds Max `.max` | [io_scene_max](https://github.com/nrgsille76/io_scene_max) (Blender extension, up to Max 2023), [BlenderMax](https://github.com/Tzeentchnet/BlenderMax) | GPL-2.0 on GitHub; GPL-3.0 | Meshes, materials and the container layout (`ClassDirectory`, `ClassDirectory2`, `ClassDirectory3`); Rodeo refuses `.max` today |
| Houdini `.hip` | [hou-scene-inspector](https://github.com/Ahmed-Hindy/hou-scene-inspector) | MIT | The only open `.hip` reader: CPIO records, nodes, parameters |
| Parasolid `.x_t` `.x_b` on their own | [parasolid-kit](https://github.com/monozukuri-ai/parasolid-kit), [xtopen](https://github.com/41Opty41/xtopen) | MIT | A schema-aware X_T/X_B parser with a schema catalogue; a clean-room XT and NX `.prt` reader and writer with its own STEP AP214/AP242 export |
| ACIS SAB and Autodesk ASM | [InventorLoader](https://github.com/jmplonka/InventorLoader) | GPL-2.0 | Binary SAB and ShapeManager variants (Inventor, Fusion, AutoCAD solids), to check `acis.ts` against |
| LightWave, trueSpace, Silo | [Assimp](https://github.com/assimp/assimp) | BSD | LWOB/LWO2/LWO3 and LWS, COB/SCN text and binary, SIB |
| MagicaVoxel `.vox` | [voxel-model spec](https://github.com/ephtracy/voxel-model), [dot_vox](https://github.com/dust-engine/dot_vox) | MIT | A small chunked format, quick to port |
| AVEVA PDMS / E3D `.rvm` `.att` | [rvmparser](https://github.com/cdyk/rvmparser) | MIT | Primitives, grouping, attributes |
| Point clouds | [copc.js](https://github.com/connormanning/copc.js); [EPCC](https://github.com/EPCCdev/EPCC) | MIT; Apache-2.0 | COPC by HTTP range requests in TypeScript; ReCap `.rcs` and Trimble RealWorks reads |
| GDTF fixtures, IES/LDT | [python-gdtf](https://github.com/open-stage/python-gdtf) + [python-mvr](https://github.com/open-stage/python-mvr); [ies-tools](https://github.com/bhouston/ies-tools) | MIT | GDTF 1.2 / MVR 1.6 read and write (Rodeo's `mvr.ts` leaves GDTF out); every LM-63 edition and EULUMDAT in TypeScript |
| Datasmith (Twinmotion, Unreal) | [bl_datasmith](https://github.com/botero-dev/bl_datasmith) | AGPL-3.0 | Reads and writes `.udatasmith`: the way architects take models into Twinmotion |
| MaterialX, Unreal meshes | [mtlx](https://github.com/bhouston/mtlx); [threenative-engine](https://github.com/ThreeNativeHQ/threenative-engine) `packages/raw-unreal` | MIT | MaterialX parsing in TypeScript; static meshes straight from `.uasset` (UE4.2x and UE5.x mesh layouts) |
| EnergyPlus `.idf` `.epJSON` | [idfkit-js](https://github.com/idfkit/idfkit-js) | MIT | Read and write in TypeScript |

### Version facts for docs/VERSIONS.md (learn, don't copy)

- **SketchUp**: the 2026+ container's model revision, 17 = `{26.2.0}` (web app), 18 = `{27.0.267}` (SketchUp 2027, also what its "save as 2021" writes); a Kaitai grammar `ksy/skp.ksy` and saves from each release ([skpwright](https://github.com/hew3d/skpwright), GPL-3.0). PRONOM has a signature per SketchUp version (1–19).
- **Vectorworks before 2008**: PRONOM signatures for MiniCAD 6–8 and VectorWorks 9–12.5 (`fmt/1136`…), collected in [vwx-export](https://github.com/lkraider/vwx-export) `docs/format/versions.md`.
- **SolidWorks**: release codes 44 to 19000, the OLE container before 2015 and the custom one after ([sldprt-format-research](https://github.com/blussyya/sldprt-format-research), CC-BY-SA).
- **Inventor**: RSe schema, PmBRep and SAB versions ([inventor-kit](https://github.com/monozukuri-ai/inventor-kit): PolyForm Noncommercial, facts only).
- **CATIA V5**: R15 to R32 from the `CNEXTINFOS` marker ([catpart-parser](https://github.com/MadManJohnSmith/catpart-parser), Apache-2.0; its geometry is weak).
- **Blender 5.0**: header `BLENDER17-01v0500` (4-digit version, larger block headers); zstd files found by the seek-table magic `0x8F92EAB1` (Blender's own `blo_core_blend_header.cc`).
- **DWG**: every release string with its years in libmagic's [`magic/Magdir/cad`](https://github.com/file/file/blob/master/magic/Magdir/cad). It also lists `AC1035` as "AutoCAD 2021", which nothing else backs (AutoCAD 2021 saves AC1032).
- **grandMA2** XML show versions 2.5.3 to 3.9.63 ([gma2-version-convertor](https://github.com/chienchuanw/gma2-version-convertor)); **IES** edition markers 1986, IESNA91, 1995, 2002, 2019 (ies-tools `source.ts`).

### Licence traps

- **Look open, aren't**: the JT toolkit [dxjt_toolkit](https://github.com/bitbybit3d/dxjt_toolkit) ships a closed DLL; open-bim-suite's Tekla reader (`tekla-dll`) is a private repo. (Its Cargo.toml still calls the Vectorworks, SolidWorks and Solid Edge readers private, but those repos are public now.)
- **Non-commercial**: inventor-kit, jDwgParser and sldfile are PolyForm Noncommercial: read for facts, copy nothing.
- **Can't be mixed into AGPL code**: xbim (CDDL), LibreCAD (GPL-2.0 only). Several projects show GPL-2.0 on GitHub without saying "or later" (io_scene_max, InventorLoader): check their file headers before porting.

### Where nothing open exists

Chief Architect `.plan`, SketchUp LayOut, Grasshopper's binary `.gh`, CATIA V4, Creo assemblies and drawings, Solid Edge drafts, Alias `.wire`, Cinema 4D past R5, Mudbox, Marvelous Designer, Lumion, Enscape, FARO `.fls`, Leica `.lgs`, 12d, Plant 3D, CADWorx, Autodesk Fabrication, MagiCAD, and most old drafting apps (TurboCAD, DesignCAD, Generic CADD, Vellum, PowerCADD, DataCAD, MiniCAD bodies). Each app's page lists what was searched.
