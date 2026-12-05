# Mechanical CAD: SolidWorks, Inventor, CATIA, NX, Creo, Solid Edge

[← Format sources](README.md)

## SolidWorks

_Dassault Systemes · active_

**.sldprt** — part model (Parasolid B-rep, display mesh, feature tree, configurations, properties, preview) · OLE2/CFB up to SolidWorks 2014; custom block/zip-like container from SolidWorks 2015 (per-file signature, 14 00 06 00 08 00 stream headers, zlib/deflate members) · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/sldprt.md (cadmpeg clean-room, CC-BY-4.0); partial: https://github.com/blussyya/sldprt-format-research (format/ pages, CC-BY-SA-4.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SolidWorks 2015 and later (modern container) | 2015-2026 | Block envelope: 8-byte header, u32 file_id then u32 version big-endian (observed 0x00000004); stream headers carry 14 00 06 00 08 00 (version 20, flags 6, deflate 8). Last save in _MO_VERSION_<n>/History where n is the release code (2015 = 2007 + n/1000 from 2013 on; 19000 = 2026). | cadmpeg/cadmpeg, schwitters/openswx, blussyya/sldprt-format-research, blussyya/solidworks-converters | cadmpeg docs/formats/sldprt.md section 1 and 1.1; openswx README format table; blussyya format/1-container.md and format/6-version-history.md |
| SolidWorks 2014 and earlier (OLE2 compound file) | 1995-2014 (2011 sample decoded by blussyya) | OLE2 magic d0 cf 11 e0 a1 b1 1a e1; empty storage _MO_VERSION_<n> (n = release code: 44 SW95, 822 98, 1500 2000, 1750 2001, 2200 2003, 3400 2007, 3800 2008, 4100 2009, 4400 2010, 4700 2011, 5000 2012, 6000 2013); History stream lists every save with a build date YYYDDD | schwitters/openswx, blussyya/sldprt-format-research, blussyya/solidworks-converters, cadmpeg/cadmpeg | openswx README (OLE2 magic, SW 2014 and earlier); blussyya format/6-version-history.md release code table; blussyya format/1-container.md (legacy OLE2 2011) |
| SolidWorks 1997-2010 files with PKWARE implode streams | approximately 1997-2010, three real samples in the blussyya corpus | Stream bodies begin 01 06 (PKWARE DCL implode, dictionary 4/5/6 = 1/2/4 KB); Config-0-Body holds a PS transmit file (schema 13006 = Parasolid 13.0) or a Parasolid 9 bare transmit file in a stream named Default | blussyya/sldprt-format-research | blussyya format/5-pre-2011.md (chainwheel, plate4, SW2000-s01 samples) |

**.sldasm** — assembly (component references, placements, BOM, configurations) · same as .sldprt (OLE2 or modern container) · spec: closed (no published spec found; covered by open readers)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SolidWorks 2015 and later assemblies | 2015-2026 | same as .sldprt modern container; document type in the model header | schwitters/openswx, cehaho/OpenSW, dsandall/sld2step, weianweigan/sldfile | openswx README (libopenswx: document type, assembly component references); cehaho/OpenSW README (SLDASM read, BOM); dsandall/sld2step README (sldasm2step) |

**.slddrw** — drawing (sheets, views, dimensions, title block) · same as .sldprt · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SolidWorks drawings, modern and OLE2 | not measured | document type part/assembly/drawing read from the model header | schwitters/openswx, cehaho/OpenSW, weianweigan/sldfile | openswx README (per drawing sheet: name, preview, view references); cehaho/OpenSW README (sheets, views, dimensions, title block) |

**.eprt, .easm, .edrw** — eDrawings package: lightweight viewing copy of a part, assembly or drawing · ZIP (DEFLATE members; first member eModel) · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/edrawings.md (CC-BY-4.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| eDrawings package (.eprt, .easm) | not measured | ZIP with members eModel, preview.jpg, OLE (12 bytes 38 4a 00 00 and zeros), scene.xml; materials.xml for assemblies | cadmpeg/cadmpeg | cadmpeg docs/formats/edrawings.md section 1.1 and 1.2 |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .sldprt .eprt .easm | SolidWorks 2015 and newer parts per docs/VERSIONS.md (Rodeo's current row); spec covers the OLE2 envelope and the block envelope; eDrawings package L2 | Rust | Apache-2.0 · port | 390 | 2026-12-05 | This is the reader Rodeo already runs (pinned c688932a); the spec pages give byte-level SolidWorks container and Parasolid stream facts Rodeo can check its importer against. Assemblies and drawings are not in its SolidWorks list. Pinned Rodeo commit is older than HEAD (pushed 2026-12-05). Its corpus/ folder takes CC0 test files; NIST PMI specimens sit on a separate track. |
| [schwitters/openswx](https://github.com/schwitters/openswx) | read | .sldprt .sldasm .slddrw | SolidWorks 2015 and later (modern chunk format, marker 14 00 06 00 08 00); SolidWorks 2014 and earlier reported as unsupported OLE2 legacy | C++ | MIT · port | 53 | 2026-10-26 | Its split of container detection, Parasolid stream decoding and exact STEP export is the closest open design to a native SolidWorks path; the assembly BOM and drawing-sheet extraction cover what cadmpeg leaves out. MIT. Exact STEP export from Parasolid streams. Feature tree not decoded (README scope). |
| [cehaho/OpenSW](https://github.com/cehaho/OpenSW) | read | .sldprt .sldasm .slddrw | not stated in README; examples are NIST FTC 08 part, NIST MTC CRADA assembly and a LEGO brick drawing | Python | AGPL-3.0 · port | 28 | 2026-11-27 | Reads DimXpert PMI (dimensions, tolerances, datums) and drawing sheets with their linked texts, which no other repo here does; facts only if Rodeo wants to use the AGPL code. AGPL-3.0 (portable to Rodeo, which is AGPL-3.0). Also a web app that converts in the browser. |
| [cehaho/sldprt2xt](https://github.com/cehaho/sldprt2xt) | read | .sldprt | not stated | Python | AGPL-3.0 · port | 2 | 2026-09-08 | Small CLI sibling of OpenSW for Parasolid .x_t output; no extra format facts found. AGPL-3.0; 2 stars. |
| [dsandall/sld2step](https://github.com/dsandall/sld2step) | read | .sldprt .sldasm | not stated; vendored patch referenced in setup.sh | Python | AGPL-3.0 · port | 4 | 2026-10-15 | Assembly walk with sub-assemblies and STEP/GLB output on Linux; a check target for Rodeo's assemblies gap, not a format source. AGPL-3.0; cross-checked with FreeCAD in fccheck.py. |
| [BlinkingSun/sldprt2step](https://github.com/BlinkingSun/sldprt2step) | read | .sldprt | not stated | Python | Apache-2.0 · port | 10 | 2026-09-02 | A stdlib-only SLDPRT to STEP route, a second opinion on the Parasolid read; logic not checked. Apache-2.0; not verified against samples. |
| [blussyya/sldprt-format-research](https://github.com/blussyya/sldprt-format-research) | spec/notes | .sldprt | SolidWorks 1997-2024 saves (release codes 44 to 19000); files from SW 2011 (OLE2), 2015+ (modern), and pre-2011 implode streams | JavaScript (documentation repository) | CC-BY-SA-4.0 · facts; docs with credit | 23 | 2026-11-26 | The most complete open version history for SLDPRT: release codes, the History and Biography stream layouts, and the implode streams of 2000-era files. Facts to check against Rodeo's importer. CC-BY-SA-4.0 (text: facts only, do not copy). Says a 73-part test corpus exists, 49 built in SW 2011 and 2022. |
| [blussyya/solidworks-converters](https://github.com/blussyya/solidworks-converters) | read | .sldprt | SolidWorks 2015 and later (modern) and OLE2 from SolidWorks 2011 | JavaScript | Apache-2.0 · port | 5 | 2026-11-30 | A JavaScript reader that turns the Parasolid body into STEP and STL, the same job Rodeo's cadmpeg path does; plain JavaScript under Apache-2.0, so its logic is easy to port into Rodeo's TypeScript. Companion to blussyya/sldprt-format-research; supports exact STEP and exact volume. |
| [blussyya/sldprt-research-dump](https://github.com/blussyya/sldprt-research-dump) | test-files | .sldprt | 2011 and 2022 test parts per the research repo | JavaScript | CC-BY-SA-4.0 · facts; docs with credit | 5 | 2026-11-30 | Pointer to the research corpus and its START_HERE notes; do not download sample files for Rodeo without checking the rules first. CC-BY-SA-4.0; described as the working repository behind the format research. |
| [daeken/SLDPRT](https://github.com/daeken/SLDPRT) | spec/notes | .sldprt | SolidWorks 2015 file format (repository description) | not recorded | none · facts only | 2 | 2015-10-23 | Early notes on the 2015 container switch; no content read. No license, last push 2015-10. Treat as historical. |
| [weianweigan/sldfile](https://github.com/weianweigan/sldfile) | read+write | .sldprt .sldasm .slddrw .ske | not stated; the README warns compatibility across SolidWorks versions is limited | C# | PolyForm-Noncommercial (from LICENSE) · facts only | 10 | 2026-11-17 | One of the few open projects that writes SolidWorks files; useful only as a fact source for the write side. License NOASSERTION on GitHub; check the LICENSE file before any reuse. |
| [espresso3389/sldprt-glb](https://github.com/espresso3389/sldprt-glb) | read | .sldprt .sldasm | not stated; uses saved display meshes and regenerates them from B-rep when stale | C++ | Apache-2.0 · port | 0 | 2026-11-15 | Shows how to read SolidWorks display meshes without STEP; its 73-file validation matches the blussyya corpus. Apache-2.0. Replaces a cadmpeg-based path in its own pipeline. |
| [yanarof/blender-solidworks-importer](https://github.com/yanarof/blender-solidworks-importer) | add-on | .sldprt .sldasm | not stated; Blender 4.2+ tested on 5.2 | Python | GPL-3.0 (from LICENSE) · port | 2 | 2026-11-09 | Confirms that the display mesh is the easy path for assemblies without part files. License NOASSERTION on GitHub; 2 stars. |
| [djbarrow/freecad_solidworks_plugin](https://github.com/djbarrow/freecad_solidworks_plugin) | add-on | .sldprt .sldasm | not stated | Python | LGPL-2.1 · port | 28 | 2026-11-24 | FreeCAD-side import path; no format facts checked. LGPL-2.1. |

Closed SDKs (context only, nothing to ship): SolidWorks API (Windows COM API, needs a licensed SolidWorks install; not read); eDrawings Viewer (free Dassault viewer for .eprt/.easm/.sldprt; viewer, not an SDK).

**Gaps:** SolidWorks 95 to 2010 files other than the three pre-2011 samples (not decoded at scale); feature tree and sketches (cadmpeg and openswx leave them out; blussyya lists feature tree as in progress); sketch dimensions and relations; configurations other than the saved one; .sldasm and .slddrw container details; eDrawings version markers.

<sub>Searched: gh search repos sldprt (results returned), gh search repos sldasm (results returned), gh search repos solidworks (results returned), gh search repos eDrawings (rate-limited, not run), gh search repos "solidworks parser" (rate-limited), WebSearch github SolidWorks reader</sub>

## Autodesk Inventor

_Autodesk · active_

**.ipt** — part model (ACIS B-rep in SAB, feature history in RSe database, parameters, sketches) · OLE2/CFB with RSeStorage (RSeDb, RSeSegInfo, RSeDbRevisionInfo, M<token>/B<token> metadata and bulk stream pairs) · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/inventor.md (cadmpeg, CC-BY-4.0); partial: https://github.com/monozukuri-ai/inventor-kit (docs/support.md, non-OSI license)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Inventor RSe database, schema 31 (current registry grammar) | not mapped to years by these sources | RSeDb header: 16-byte identifier, u32 schema (31), 8-byte creation-version tuple, 8-byte save-version tuple (revision, minor, major, five state bytes); metadata stream begins RSe Meta Stream Version 8 | cadmpeg/cadmpeg, monozukuri-ai/inventor-kit, TWiesendanger/ExtrabbitCode.Inventor.MetaReader | cadmpeg docs/formats/inventor.md sections 2 and 3; inventor-kit docs/support.md |
| Inventor segment majors 15 to 31 (ACIS kernel SAB versions 22000 to 23200) | not mapped to years by these sources | Segment major in the RSe segment header (cadmpeg footer rule: majors 15-22 use 17-byte footer, 23+ use 18-byte footer); kernel bytes start ASM BinaryFile4 or ASM BinaryFile8 (ACIS SAB), or ACIS BinaryFile for the 32-bit header | cadmpeg/cadmpeg, monozukuri-ai/inventor-kit | cadmpeg inventor.md sections 1 and 3; inventor-kit docs/support.md (PmBRep majors 19/20/23/25/26/28/30/31 validated; 21/22/24/27/29 candidates; SAB 22000-23200) |
| Inventor 2026 saves | 2026 | reserved u32 in the occurrence table is 0 before 2026 and 0 or 1 from 2026 onward (assemblies; see .iam) | cadmpeg/cadmpeg | cadmpeg docs/formats/inventor.md section 2 occurrence table |

**.iam** — assembly (saved occurrences, placements, supported constraints) · OLE2/CFB with RSeStorage, UFRx schema records · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/inventor.md (cadmpeg lists .ipt and .iam at L3)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Inventor assemblies, UFRx schema 12 and 15 | not mapped to years by these sources | UFRx schema 12 (segment major 21 and 25) and schema 15 (majors 30 and 31); section-version table governs optional headers | monozukuri-ai/inventor-kit, cadmpeg/cadmpeg | inventor-kit docs/support.md (IAM row); cadmpeg inventor.md section 2 (UFRxDoc schemas 11 through 15) |

**.idw** — drawing (sheets, views) · OLE2/CFB with RSeStorage (same family as .ipt) · spec: partial: cadmpeg docs/formats/inventor.md (title covers IPT/IAM/IDW)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Inventor drawings | not measured | RSeStorage present; document type from the RSe database | monozukuri-ai/inventor-kit, TWiesendanger/ExtrabbitCode.Inventor.MetaReader | inventor-kit README (saved sheets, SVG export, experimental); ExtrabbitCode README (metadata of .idw) |

**.ipn** — presentation (exploded views, animations) · OLE2/CFB · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Inventor presentations | not measured | not documented in sources read | TWiesendanger/ExtrabbitCode.Inventor.MetaReader | ExtrabbitCode README (reads .ipn metadata) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .ipt .iam .idw | Inventor RSe schema 31, segment majors 15 to 31, kernel SAB; .iam occurrence table with 2026 reserved bit | Rust | Apache-2.0 · port | 390 | 2026-12-05 | The reader Rodeo runs for .ipt; its spec gives RSeDb, RSeSegInfo and metadata-stream layouts for checking Rodeo's importer. Rodeo refuses .iam, and cadmpeg has an L3 .iam row that could back that up. Apache-2.0; the spec says the segment footer changes at major 23. |
| [monozukuri-ai/inventor-kit](https://github.com/monozukuri-ai/inventor-kit) | read | .ipt .iam .idw | RSeDb schema 31, Meta 8, PmBRep majors 19/20/23/25/26/28/30/31 validated (21/22/24/27/29 candidates); SAB 22000-23200; IAM UFRx schema 12 and 15 | Rust (with Python API) | PolyForm-Noncommercial (from LICENSE) · facts only | 7 | 2026-12-03 | Only open reader that also gives the ordered Inventor feature tree (python -m inventor_kit --history) and IAM placements; its version table is the best per-major map of what is stored. GitHub reports licence as Other; a web summary says PolyForm Noncommercial 1.0.0 (not verified here). Treat as facts only, copy nothing. |
| [TWiesendanger/ExtrabbitCode.Inventor.MetaReader](https://github.com/TWiesendanger/ExtrabbitCode.Inventor.MetaReader) | metadata/preview | .ipt .iam .idw .ipn | not stated | C# | MIT · port | 3 | 2026-11-30 | Metadata fields (title, part number, author) from the Inventor container, for the file-info panel. MIT, last push 2026-11-30. |
| [jmplonka/InventorLoader](https://github.com/jmplonka/InventorLoader) | add-on | .ipt .sat .sab .f3d | FreeCAD 0.18 or later; Inventor parts (IPT); released 1.5; no version table | Python | GPL-2.0 · facts (port only if "or later") | 172 | 2024-12-17 | An early ACIS-in-RSe reader and the origin of the RSe stream names; read it for facts only. GPL-2.0 (treat as GPL-2.0-only: facts only for Rodeo). Last push 2024-12-17. README claims ACIS SAT and SAB import too, not verified here. |
| [SamDecrock/iptreader](https://github.com/SamDecrock/iptreader) | read+write | .ipt | not stated; reverse engineered (author note) | JavaScript | none · facts only | 2 | 2015-04-18 | Shows where license data sits in IPT files; little else. No license; last push 2015. |
| [slughot/solidcraft-ipt-importer](https://github.com/slughot/solidcraft-ipt-importer) | add-on | .ipt | not stated | Rust | Apache-2.0 · port | 0 | 2026-11-24 | Confirms the cadmpeg Inventor path is used by a second host; no new facts. Apache-2.0; 0 stars. |
| [patrickiel/solidcraft-autodesk-import](https://github.com/patrickiel/solidcraft-autodesk-import) | add-on | .ipt .iam .f3d .f3z | not stated | Rust | Apache-2.0 · port | 21 | 2026-12-05 | Its check of rebuilt geometry against the solid each file stores is a test pattern Rodeo could copy. Apache-2.0. Redirects from patrickiel/solidcraft-inventor-import. Uses the SolidCraft host (tangency-labs/solidcraft). |
| [LeonardoNardiko/TurboCAD](https://github.com/LeonardoNardiko/TurboCAD) | metadata/preview | .ipt .iam .par .psm .asm | not stated; detects by stream signature (RSeStorage, UFRxDoc, Protein for Inventor; PARASOLID, PSM for Solid Edge) | Python | GPL-2.0 · facts (port only if "or later") | 0 | 2026-11-05 | Stream-name list for telling Inventor and Solid Edge apart; no geometry. GPL-2.0 (facts only). |

Closed SDKs (context only, nothing to ship): Autodesk Inventor API (COM and .NET add-in API inside a licensed Inventor; not read); Autodesk Shape Manager (ASM) kernel (kernel that writes the SAB/ACIS streams; SDK licence not checked).

**Gaps:** Feature tree and parameters on Rodeo's current path (cadmpeg reads ACIS only, inventor-kit reads history under a non-OSI licence); Inventor year mapping for schemas 31 and majors 15 to 31; IPN presentations (metadata only); IDW sheet geometry beyond inventor-kit's experimental SVG; Inventor versions before the RSe schema 31 grammar.

<sub>Searched: gh search repos ipt (rate-limited, not run), gh search repos "inventor file format" (rate-limited), WebSearch github Autodesk Inventor IPT file reader open source, WebSearch github Autodesk Inventor RSeStorage ipt format github parser version, gh api repos checks on inventor-kit, InventorLoader, ExtrabbitCode, file(1) magic patch 2023 (Magdir/ole2compounddocs, Inventor part): https://mailman.astron.com/pipermail/file/2023-July/001211.html</sub>

## Autodesk Fusion 360

_Autodesk · active_

**.f3d** — design (ASM/ACIS B-rep, timeline recipes, sketches, components, appearances, canvases) · ZIP (stored, DEFLATE, or zstd ZIP method 93) · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/f3d.md (cadmpeg, CC-BY-4.0, large)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Fusion designs with zstd-compressed entries (current) | current Fusion; the year of the switch is not stated in sources | ZIP entries with method 93 (zstd); Manifest.dat holds {module: schema_version}; Properties.dat holds JSON docstruct with version, type (assembly-design or part-design) and subtype | cadmpeg/cadmpeg, AlexSabaka/ezf3d, monozukuri-ai/buildf3d, Bake-Ware/fission | cadmpeg docs/formats/f3d.md section 1 and Properties.dat note; ezf3d README; buildf3d README |
| Fusion designs with DEFLATE-only entries (older) | older Fusion (not dated by sources) | DEFLATE (method 8) members only; per ezf3d, InventorLoader fails on current files because they predate the zstd switch | AlexSabaka/ezf3d, cadmpeg/cadmpeg | ezf3d README 'Why this exists'; cadmpeg f3d.md section 1 |

**.f3z** — package of several linked .f3d documents with XREF and DERIVED references · ZIP · spec: partial: cadmpeg docs/formats/f3d.md (linked documents)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Fusion packages (.f3z) | current Fusion | root document identified in the package; XREF and DERIVED reference records | monozukuri-ai/buildf3d, AlexSabaka/ezf3d | buildf3d README (inspect --package, --assembly, verify); ezf3d README (XREF graph) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .f3d .f3z | zstd and DEFLATE ZIP entries; Manifest and Properties schemas; L5 support level in the README | Rust | Apache-2.0 · port | 390 | 2026-12-05 | The reader Rodeo runs for .f3d today; its payload table (Breps.BlobParts, Design1/BulkStream.dat, MetaStream.dat) is the map for any future timeline work. Apache-2.0. Rodeo lists Fusion as one 🟡 version. |
| [AlexSabaka/ezf3d](https://github.com/AlexSabaka/ezf3d) | read | .f3d .f3z | current zstd-era files; info reports schema table, Manifest versions; four real designs tested by the author | Python | MIT · port | 2 | 2026-08-28 | Headless ASM body walk with a check of every edge endpoint against its curve (2.2e-07 cm worst miss); a test idea for Rodeo's f3d import. MIT. Alpha. Feature graph and spline surfaces still on its roadmap. |
| [monozukuri-ai/buildf3d](https://github.com/monozukuri-ai/buildf3d) | read | .f3d .f3z | current zstd-era files; verifies ZIP members by CRC; f3z packages | Rust (with Python API) | MIT · port | 0 | 2026-12-04 | Clean ZIP and zstd member reader with CRC checks, plus appearance and placement reads (body colours, canvases) that cadmpeg does not expose. MIT, pushed 2026-12-04, 0 stars. |
| [Bake-Ware/fission](https://github.com/Bake-Ware/fission) | read | .f3d | current .f3d timelines (one sample design: 147 features, 133 replay as native parametric features) | Rust | none · facts only | 1 | 2026-12-02 | The only open reader found that replays the Fusion timeline into parametric features; a fact source for the feature-history gap. No licence on GitHub: facts only, nothing copied. Its README says it decoded the format from sample files. |
| [halfn0rmal/fission540](https://github.com/halfn0rmal/fission540) | read | .f3d | not stated | Python | GPL-3.0 · port | 0 | 2026-11-26 | Early attempt that stops at components; no new facts. GPL-3.0. |
| [FabianSchurig/OpenF3D](https://github.com/FabianSchurig/OpenF3D) | add-on | .f3d | not stated | Python | none · facts only | 5 | 2017-09-04 | None for file-format facts; shows the only in-app route. No licence; last push 2017; repo name redirects from Bitfroest/OpenF3D. |

Closed SDKs (context only, nothing to ship): Fusion API (Python and C++ add-ins) (runs inside a live Fusion instance; no headless mode (per ezf3d README)).

**Gaps:** Fusion feature timeline (only Bake-Ware/fission replays it, with no licence; ezf3d lists feature graph as roadmap); sketches as editable data; Fusion version-to-release mapping; the date of the zstd switch.

<sub>Searched: WebSearch github Fusion 360 f3d file reader parser open source, gh api repos checks on ezf3d, buildf3d, fission, fission540, OpenF3D, gh search repos f3d and fusion360 (rate-limited, not run)</sub>

## CATIA

_Dassault Systemes · active (V5 and 3DEXPERIENCE); V4 legacy_

**.model, .exp, .session** — CATIA V4 model, export and session files · binary, big-endian (per a web source; not verified against files) · spec: closed (no public spec found)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CATIA V4 (1993-era files) | V4 legacy; end-of-support date not checked | not documented in sources read | — | web search summaries of HOOPS Exchange and Ansys V4 reader docs (commercial readers, not open) |

**.CATPart, .CATProduct** — V5 part and product (B-rep, feature tree, product structure) · V5_CFV2 nested container inside an outer file; outer header bytes 0-32 and a CNEXTINFOS version marker · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/catia.md (cadmpeg, CC-BY-4.0); partial: https://github.com/MadManJohnSmith/catpart-parser (docs/format/)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CATIA V5 R15 to R32 | V5R15 to V5R32 (range covered by open corpus) | CNEXTINFOS marker in an 8 KB window of the header (64 KB fallback); catpart.version reads it; outer header bytes 24 to 32 in catpart.header | MadManJohnSmith/catpart-parser, cadmpeg/cadmpeg | catpart-parser README and docs/format/README.md (version scope R15-R32, header.md); cadmpeg catia.md section 1 (variant families) |
| CATIA V5 with LastSaveVersion summary | all V5 releases that write the summary property | SummaryInformation LastSaveVersion field: <Version>, <Release>, <ServicePack>, <BuildDate>, <HotFix> tags | cadmpeg/cadmpeg | cadmpeg catia.md line 97 |

**.CATDrawing** — V5 drawing · V5_CFV2 family (presumed; not checked) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CATIA V5 drawings | not measured | not documented in sources read | — | none (no open reader found) |

**.cgr** — CATIA graphical representation (tessellated visualisation of a part or product) · not documented in sources read · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CATIA CGR | not measured | not documented in sources read | — | web summaries only (eDrawings, CAD Exchanger, Glovius read it; no open reader found) |

**.3dxml** — V6 and 3DEXPERIENCE model (XML inside a ZIP) · ZIP with XML · spec: closed (Dassault provides documentation to requesters each year, royalty-free, per Wikipedia)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DXML (V6 and 3DEXPERIENCE) | not measured | ZIP member holds the main XML file; version attributes not checked | sghr/iGeo | sghr/iGeo io/I3DXMLImporter.java (exists, read by name); Wikipedia 3DXML entry (format summary) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [MadManJohnSmith/catpart-parser](https://github.com/MadManJohnSmith/catpart-parser) | read | .CATPart .CATProduct | V5R15 to V5R32 (corpus scope in docs/format/validation.md); L1 metadata 99.66% on the dev set, L2 mesh 90.44%, L3 exact B-rep 0 of 1,442 parts (quadrics fitted from tessellation) | Python (CLIs) with Rust to WebAssembly viewer | Apache-2.0 · port | 2 | 2026-12-02 | Its per-version scope table and CNEXTINFOS marker work are the nearest thing to a V5 release map, and its mesh-only L2 output is a second reader for a CATIA path. Rodeo's current CATIA row is blank. Apache-2.0, 2 stars, active (pushed 2026-12-02). Exact STEP not produced (faceted STEP only). |
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .CATPart .CATProduct | V5 variant families (standard nested V5_CFV2, FBB partial spine, E5 0D 03 stream, zero-entity a9 03, float-packed inner-no-FBB); LastSaveVersion summary | Rust | Apache-2.0 · port | 390 | 2026-12-05 | The only open project in this group whose CATIA reader covers B-rep and is wired to STEP output; Rodeo refuses CATIA today, so its L3 row is a candidate path to test on Rodeo's CATIA samples. Apache-2.0. Not wired in Rodeo (VERSIONS.md CATIA row is blank). |
| [gcourchinoux/catia-sketch-cpp](https://github.com/gcourchinoux/catia-sketch-cpp) | read | .CATPart | V5 outer signature V5_CFV2 with null terminator; sketch records only | C++ | Apache-2.0 · port | 0 | 2026-09-24 | Sketch layout notes for V5 parts; too small to take code from. Apache-2.0, 0 stars, pushed 2026-09-24. |
| [sghr/iGeo](https://github.com/sghr/iGeo) | read | .3dxml | not stated | Java | LGPL-3.0 · port | 161 | 2025-05-07 | A small ZIP-plus-XML reader that shows the 3DXML container; it is a Processing library, so take facts only. LGPL-3.0 (portable to Rodeo under its rules), last push 2025-05-07. |

Closed SDKs (context only, nothing to ship): CATIA Automation (COM) (needs a licensed CATIA instance (per catpart-parser README)); [HOOPS Exchange (Tech Soft 3D)](https://docs.techsoft3d.com/hoops/exchange/start/format/catia_v4_reader.html) (commercial; readers for CATIA V4 (.model, .exp, .session), with assembly, B-rep and PMI; not read in detail); Ansys and Altair CATIA readers (commercial product readers for V4 .model/.exp; no SDK terms read).

**Gaps:** CATIA V4 .model and .exp (no open reader; V4 files are described as big-endian with no public signature); CATDrawing; CGR (no open reader); 3DXML version handling (no maintained reader); V5 releases after R32 (catpart-parser stops at R32); exact B-rep geometry in catpart-parser (0 of 1,442); V5 assemblies beyond the product file.

<sub>Searched: WebSearch github open source CATIA V5 CATPart reader parser, WebSearch github CATIA V4 .model .exp file format reader, WebSearch github 3DXML file format reader Dassault 3DEXPERIENCE open source, WebSearch Dassault CGR cgr file format reader github open source, gh search repos catia (rate-limited, not run), gh search repos 3dxml, cgr (rate-limited, not run)</sub>

## Siemens NX

_Siemens Digital Industries Software · active_

**.prt** — part (Parasolid B-rep in partition and deltas streams, feature history, assembly references in EXTREFSTREAM) · SPLMSSTR (Siemens PLM Software Master Storage, hierarchical name to stream) or OLE2/CFB with UG_PART/UG_PART · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/siemens_nx.md (cadmpeg, CC-BY-4.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| NX 8 parts (clear transmit sections) | NX 8 | UG_PART/UG_PART sections stored as clear Parasolid transmit data | cadmpeg/cadmpeg, Hat000/nx2parasolid | cadmpeg siemens_nx.md line 630 |
| NX 9 parts (zlib members per section) | NX 9 | each section stored as a zlib member; SPLMSSTR members zlib-compressed | cadmpeg/cadmpeg, 41Opty41/solidcraft-parasolid | cadmpeg siemens_nx.md line 631 and section 1; solidcraft-parasolid README (SPLMSSTR zlib and OLE2/CFB) |
| NX product header (any release) | not mapped to releases | self-framed header (04\|05\|06) 01 text_length "NX " version_text 00 in offset-only stores | cadmpeg/cadmpeg | cadmpeg siemens_nx.md section on offset-only stores |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .prt | NX 8 and NX 9 storage variants; SPLMSSTR and CFB; L1 support level in the README | Rust | Apache-2.0 · port | 390 | 2026-12-05 | Rodeo's current NX reader (one 🟡 row); the spec's byte layouts for SPLMSSTR members are the piece to check Rodeo's NX import against. Apache-2.0. Rodeo tries NX then Creo for every .prt. |
| [Hat000/nx2parasolid](https://github.com/Hat000/nx2parasolid) | read+write | .prt | not stated in README; reads NX .prt Parasolid streams and writes .x_b/.x_t | Python | MIT · port | 0 | 2026-11-26 | Copies the Parasolid transmit streams unchanged, a clear model for a body-only NX path with self-checks (decodes its output and counts topology). MIT, pushed 2026-11-26, 0 stars. Stops on encrypted model data. |
| [41Opty41/solidcraft-parasolid](https://github.com/41Opty41/solidcraft-parasolid) | read+write | .prt .x_t .x_b .x_p | NX .prt with SPLMSSTR zlib and legacy OLE2/CFB containers | Rust | Apache-2.0 (from LICENSE) · port | 0 | 2026-12-02 | A Rust and WASM NX container reader that Rodeo could compare with its own; its licence needs checking (NOASSERTION on GitHub). Pushed 2026-12-02, 0 stars. |
| [tangency-labs/solidcraft](https://github.com/tangency-labs/solidcraft) | add-on | .prt .x_t | not stated; SolidCraft host for NX import plugins (an experimental NX import PR is open in the repo) | Rust | Apache-2.0 · port | 19998 | 2026-12-05 | A large open Rust CAD host (about 20,000 stars) that other readers plug into; not a format source. Apache-2.0, pushed 2026-12-05. |

Closed SDKs (context only, nothing to ship): Parasolid (Siemens) (kernel and transmit format; the XT reference is described as public in the nx2parasolid README (not checked)); NX Open (Siemens automation API inside a licensed NX; not read).

**Gaps:** NX releases after 9 are not mapped by any open source found; NX assembly storage beyond EXTREFSTREAM; feature history (no open reader decodes it); NX drawings; SPLMSSTR member encryption (nx2parasolid stops on it).

<sub>Searched: WebSearch github Siemens NX prt file reader parasolid open source, gh search repos nx prt (rate-limited, not run), gh api repos checks on nx2parasolid, solidcraft-parasolid, solidcraft</sub>

## Solid Edge

_Siemens Digital Industries Software · active_

**.par, .psm, .asm** — part, sheet metal and assembly (Parasolid partition and deltas inside a compound file) · Microsoft Compound File Binary (CFB); PARASOLID storage with STREAM<n> and KEY, FILE, SCH, USFLD_SIZE entries · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/solidedge.md (cadmpeg, CC-BY-4.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Solid Edge compound documents (Parasolid partition and deltas) | not mapped to releases by sources | root streams Versions, DocVersion2 and BuildVersions carry document version declarations; the Parasolid payload starts PS with a length-prefixed description and kernel schema token | cadmpeg/cadmpeg, LeonardoNardiko/TurboCAD | cadmpeg docs/formats/solidedge.md sections 1 and 5; TurboCAD README (stream signatures PARASOLID and PSM) |

**.dft, .pwd** — Solid Edge draft (.dft) and .pwd files (the .pwd kind was not checked) · CFB (presumed; not checked) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Solid Edge drawings | not measured | not documented in sources read | — | none (native-cad-viewer FORMAT_SUPPORT lists them, no reader named) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .par .psm .asm | Solid Edge compound documents with Parasolid schema tokens; L2 support in the README | Rust | Apache-2.0 · port | 390 | 2026-12-05 | Gives the CFB stream map and the Parasolid schema-token rule for Solid Edge; Rodeo's VERSIONS.md has no Solid Edge import row, so this is the candidate source. Apache-2.0. Earlier cadmpeg PRs were skeletons; the README now lists it at L2. |
| [SolidEdgeCommunity/SolidEdge.Community.Reader](https://github.com/SolidEdgeCommunity/SolidEdge.Community.Reader) | read | .par .psm .asm | not stated; written for older Solid Edge releases (last push 2015) | C# | MIT · port | 17 | 2015-09-01 (archived) | A small older CFB reader, useful to compare stream names against cadmpeg's spec. MIT, archived (read-only since 2020 per search summary), 17 stars. |
| [LeonardoNardiko/TurboCAD](https://github.com/LeonardoNardiko/TurboCAD) | metadata/preview | .par .psm .asm .pwd | not stated | Python | GPL-2.0 · facts (port only if "or later") | 0 | 2026-11-05 | Stream-signature detection rule; no geometry. GPL-2.0 (facts only). |
| [dutchman-cad/dutchman](https://github.com/dutchman-cad/dutchman) | read | .par .psm .asm | not stated in README; lists Solid Edge among its import formats | Rust | Apache-2.0 · port | 101 | 2026-12-05 | Shows a multi-format converter built on the cadmpeg codecs, the same dependency Rodeo has. Apache-2.0, 101 stars, pushed 2026-12-05. |

Closed SDKs (context only, nothing to ship): Solid Edge API (COM) (needs a licensed Solid Edge install; not read).

**Gaps:** Solid Edge version-to-release mapping; .dft and .pwd (no reader found); Solid Edge feature history (synchronous or ordered features not decoded by any open reader); .asm assembly references beyond cadmpeg's read.

<sub>Searched: WebSearch github Solid Edge .par .asm file format reader open source, gh search repos solid edge (returned no results, rate limit), gh api repos checks on SolidEdge.Community.Reader and TurboCAD</sub>

## PTC Creo (Pro/ENGINEER)

_PTC · active (Pro/ENGINEER renamed Creo 1.0 after Wildfire 5.0, per a web summary)_

**.prt** — part (PSB, Pro/E Session Binary: section directory with feature, geometry and regeneration sections) · ASCII UGC header then either legacy ASCII P_OBJECT or binary named-section directory (ND generation) · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/creo_prt.md (cadmpeg, CC-BY-4.0, large)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Creo 7 to 13 (binary ND generation) | Creo 7.0 to 13.4 | banner line #Creo  TM  <release>  <copyright> <build>; release and build tokens: 7.0 (7.0.12.0), 8.0 (8.0.12.0), 9.0 (9.0.12.0), 10.0 (10.0.2.0, 10.0.11.0), 11.0 (11.0.9.0), 12 (12.4.1.0, 12.4.5.0), 13 (13.4.2.0) | cadmpeg/cadmpeg | cadmpeg docs/formats/creo_prt.md section 1 and 'ND release declarations' table |
| Pro/ENGINEER and early Creo (legacy ASCII P_OBJECT) | Pro/ENGINEER up to Wildfire-era; release from the banner Version/Release forms | #UGC:1 or #UGC:2 header, #-END_OF_UGC_HEADER, #P_OBJECT <schema>, #END_OF_P_OBJECT, then #Pro/ENGINEER banner; @<name> field declarations | cadmpeg/cadmpeg | cadmpeg creo_prt.md section 1 (legacy ASCII layout) |

**.pvz** — Creo View package (lightweight visualization) · PSB-family (per cadmpeg spec title) · spec: partial: cadmpeg docs/formats/creo_view_pvz.md

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Creo View packages | not measured | not summarised here | cadmpeg/cadmpeg | cadmpeg README 'Creo View .pvz: L3' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .prt .pvz | Creo 7 to 13 ND banners and legacy ASCII Pro/ENGINEER layout; L1 for .prt in the README | Rust | Apache-2.0 · port | 390 | 2026-12-05 | Rodeo's current Creo reader (one 🟡 row, also used for .prt when NX fails); the release table is the way to say which Creo a file came from. Apache-2.0. The spec says Creo 10 files may not open in Creo 8 or 9 (also stated by a web source). |

Closed SDKs (context only, nothing to ship): Creo Parametric and Creo View APIs (run inside licensed Creo; not read); [HOOPS Exchange Creo reader](https://docs.techsoft3d.com/hoops/exchange/start/format/creo_reader.html) (commercial; lists Pro/ENGINEER 19.0 to Creo 13.4.0.0 support; not read in detail).

**Gaps:** Creo .asm, .drw, .xpr, .xas and .neu neutral files (no open reader found; cadmpeg covers .prt only); releases before Creo 7 in the binary generation (only the legacy ASCII layout is documented); Creo feature regeneration and parameters; release tokens for 13.x beyond 13.4.

<sub>Searched: WebSearch github PTC Creo prt Pro/ENGINEER file format reader open source, WebSearch Pro/ENGINEER prt PSB format reverse engineering github reader (returned Photoshop PSB results only), gh search repos creo and proe (rate-limited, not run)</sub>

## Onshape

_PTC · active (cloud service; offline bundles are an export)_

**.onshape-bundle** — offline export of a Part Studio or document (ZIP of JSON plus geometry members) · ZIP (stored or DEFLATE, one disk, complete central directory) · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/onshape.md (cadmpeg, CC-BY-4.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Onshape offline bundle schema 1 | cloud releases; bundle schema is the versioned field | manifest.json with schema string dutchman.onshape-bundle/1; optional consistent Boolean (true pins one snapshot, false means mixed snapshots) | cadmpeg/cadmpeg, dutchman-cad/dutchman | cadmpeg docs/formats/onshape.md section 1 |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .onshape-bundle | bundle schema 1 (dutchman.onshape-bundle/1); L4 in the README | Rust | Apache-2.0 · port | 390 | 2026-12-05 | The bundle manifest and member rules are needed to read Onshape exports at all; Rodeo does not import them today. Apache-2.0. |
| [dutchman-cad/dutchman](https://github.com/dutchman-cad/dutchman) | read | .onshape-bundle | bundle reader in-tree (issue #891 tracks moving it into cadmpeg as cadmpeg-codec-onshape) | Rust | Apache-2.0 · port | 101 | 2026-12-05 | Offline Part Studio route through a second reader; check its bundle handling against cadmpeg's spec. Apache-2.0. Downloads a Part Studio with the user's own API keys (per its README). |

Closed SDKs (context only, nothing to ship): Onshape REST API (cloud API with keys; the export is the only file form; not read).

**Gaps:** Onshape feature history (bundles keep editable history, but no open reader is verified to replay it); Onshape versions beyond schema 1; the consistent=false mixed-snapshot case in readers other than cadmpeg.

<sub>Searched: WebSearch github Onshape file format offline bundle reader open source, gh api repos checks on dutchman-cad/dutchman</sub>

## SpaceClaim (Ansys Discovery)

_Ansys · active as Ansys SpaceClaim (status not checked)_

**.scdoc, .scdocx** — document (OPC package with document.xml, SAB bodies and facets) · ZIP (OPC) with XML and binary SAB geometry · spec: closed (SpaceClaim help has a German file-format page for 2015.0.0: http://help.spaceclaim.com/2015.0.0/de/SpaceClaim_file_format.htm)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SpaceClaim 2019 R3 documents | 2019 R3 (target of the reverse-engineered reader) | OPC package; document.xml; SAB geometry blocks | BHCLLBHCLL/scdocdecoding | scdocdecoding README (targets SpaceClaim 2019 R3; opens scdoc via scdoc_parser: OPC + document.xml + SAB + facets) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [BHCLLBHCLL/scdocdecoding](https://github.com/BHCLLBHCLL/scdocdecoding) | read | .scdoc | SpaceClaim 2019 R3 (stated target); other versions not stated | Python | none · facts only | 0 | 2026-09-27 | The only open .scdoc reader found; its OPC and document.xml notes are the starting facts for any SpaceClaim import. No licence on GitHub: facts only. README calls it experimental and reverse engineered. |
| [nesso-labs/mcp-spaceclaim](https://github.com/nesso-labs/mcp-spaceclaim) | wraps-closed-sdk | .scdocx | SpaceClaim / Discovery 2025 R2 and later (repository description) | not recorded | MIT · port | 0 | 2026-10-23 | None for format facts; it only calls the licensed product. MIT, pushed 2026-10-23. README not read. |

Closed SDKs (context only, nothing to ship): SpaceClaim API (.NET) (described in scdocdecoding as the source of behavioural spec (reverse engineered); not read); PyPrimeMesh and PyAnsys Geometry (Ansys Python clients that need a licensed SpaceClaim or Discovery).

**Gaps:** SpaceClaim releases other than 2019 R3; SAB geometry details beyond scdocdecoding; facets; SpaceClaim .scdm project files (not checked).

<sub>Searched: WebSearch github SpaceClaim .scdoc file reader open source, gh search repos scdoc (rate-limited, not run), gh api repos check on BHCLLBHCLL/scdocdecoding</sub>

## IronCAD

_IronCAD LLC · active (status not checked)_

**.ics** — scene file (Brep Data, Shape Data and Document Data streams; Parasolid and ACIS bodies) · Microsoft Compound File Binary; root CLSID 0002c52b-0000-0000-c000-000000000046 · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/ironcad.md (cadmpeg, CC-BY-4.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IronCAD scene files | not measured | root CLSID 0002c52b-0000-0000-c000-000000000046 and streams Brep Data, Shape Data, Document Data | cadmpeg/cadmpeg | cadmpeg docs/formats/ironcad.md section 1.1 and 1.2 |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .ics | not stated; L0 (detection and stream list only) in the README; Parasolid and ACIS body decoding in open pull requests (#2303, #2300) per search summary | Rust | Apache-2.0 · port | 390 | 2026-12-05 | Only open reader for .ics; stream map and root CLSID are enough to tell an IronCAD scene from other CFB files. Apache-2.0. Body decoding is not confirmed merged (search summary only). |

**Gaps:** IronCAD body decoding (L0 only in the README); IronCAD versions; IronCAD feature history.

<sub>Searched: WebSearch github IronCAD .ics file reader open source, gh api repos check on tangency-labs and cadmpeg</sub>

## Alibre Design

_Alibre · active (status not checked)_

**.AD_PRT, .AD_SMP** — part and sheet-metal part (ACIS body and STEP feature model) · Microsoft Compound File Binary, flat root with streams only · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/alibre.md (cadmpeg, CC-BY-4.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Alibre parts, ACIS save format 33 | not mapped to releases | SAB_DATA stream holds an ACIS binary body (save format 33 per cadmpeg PR #2038 title); STEP_DATA holds an ALIBRE_SCHEMA feature model as STEP Part 21; VERSION stream is XML | cadmpeg/cadmpeg | cadmpeg docs/formats/alibre.md sections 1 and 2 (stream table) |
| Alibre sheet-metal parts | not mapped | same streams as .AD_PRT; detected by streams, not extension | cadmpeg/cadmpeg | cadmpeg docs/formats/alibre.md opening paragraph |

**.AD_ASM** — assembly (occurrences of component files) · CFB (presumed as for parts) · spec: closed (cadmpeg tracks it in pull requests)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Alibre assemblies | not mapped | not documented in sources read | cadmpeg/cadmpeg | cadmpeg PR #2142 (title only; merge state not confirmed) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .AD_PRT .AD_SMP .AD_ASM | ACIS save format 33 in the body stream; L3 in the README for .AD_PRT | Rust | Apache-2.0 · port | 390 | 2026-12-05 | The only open Alibre reader; its SAB reader is the same ACIS code path as Rodeo's Inventor and Fusion bodies, so one fix may cover all three. Apache-2.0. Six CC0 specimens were used for the first codec (PR #2038 title). cadmpeg's .AD_ASM work is unmerged in the search summary. |
| [100ideas/ucam-alibre-cad](https://github.com/100ideas/ucam-alibre-cad) | test-files | .AD_PRT .AD_ASM | Alibre CAD files, circa 2010 (repository description) | not recorded | none · facts only | 1 | 2016-03-17 | A public sample set of old Alibre parts and assemblies; not downloaded for this survey. No licence on GitHub; check before using any file. |

**Gaps:** Alibre versions beyond the ACIS save format 33 files; .AD_ASM geometry (in review at cadmpeg); STEP_DATA feature history (cadmpeg decodes SAB only).

<sub>Searched: WebSearch github Alibre .AD_PRT reader open source, gh search repos AD_PRT (rate-limited, not run)</sub>

## KeyCreator (CADKEY)

_Kubotek Kosmos · active (KeyCreator 2026 SP1 help page seen)_

**.ckd, .prt** — KeyCreator document (.ckd); legacy CADKEY part (.prt) · compound document (.ckd per FileExt; not verified against a file); legacy CADKEY .prt format not read · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| KeyCreator V4 and later .ckd | V4.0.0 onwards (from the version string) | application string such as KeyCreator V4.0.0 (0147) in the file (per FileExt summary; not verified) | — | web summaries: fileinfo/filext/fileformats.archiveteam.org (CKD); not read directly |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [KeyCreator CKD Viewer](https://www.kubotekkosmos.com/direct-cad/keycreator-ckd-viewer) (free read-only Windows viewer (requires an email address); a viewer, not an SDK).

**Gaps:** No open reader or parser for .ckd or the legacy CADKEY .prt found. Nothing is verified about the .ckd container beyond web summaries.

<sub>Searched: WebSearch cadkey ckd file format reverse engineering github parser, WebSearch github CADKEY .ckd KeyCreator file reader open source, gh search repos cadkey, ckd, keycreator (rate-limited, not run)</sub>

## Autodesk Alias

_Autodesk · active_

**.wire** — Alias model (proprietary compressed binary) · proprietary compressed binary (Autodesk description); the .wire extension is also used by an Adobe XD ZIP container, so it is not a safe identifier · spec: closed (Autodesk says it is binary and proprietary; OpenModel library is the programmer route)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Alias wire files | not measured | none documented in sources read | — | Autodesk Alias help 'Wire format' page (web search summary, not read) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): Alias OpenModel (Autodesk library for Alias data; licence not checked).

**Gaps:** No open Alias .wire reader found. The file-format package on crates.io (mmalecot/file-format) identifies Alias WIRE by signature only; it does not parse it.

<sub>Searched: WebSearch github Autodesk Alias .wire file format reader open source, gh search repos alias wire (rate-limited, not run)</sub>

## FreeCAD

_FreeCAD project (open source) · active (LGPL-2.1)_

**.FCStd** — document (Document.xml object graph, GuiDocument.xml view graph, plus stored payload entries) · ZIP with Document.xml as the root entry · spec: partial: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/freecad_fcstd.md (cadmpeg, CC-BY-4.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FreeCAD documents, schema 2 to 4 | FreeCAD 0.19 to 1.0 (Rodeo's VERSIONS.md row) | Document.xml with SchemaVersion (canonical spelling; write 4, FileVersion 1), ProgramVersion attribute; decode accepts schemas 2, 3 and 4 | cadmpeg/cadmpeg, FreeCAD/FreeCAD | cadmpeg docs/formats/freecad_fcstd.md lines 7-8 and 28 (SchemaVersion, FileVersion, ProgramVersion); FreeCAD/FreeCAD repository listed as the app's own source (not read for this entry) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [FreeCAD/FreeCAD](https://github.com/FreeCAD/FreeCAD) | read+write | .FCStd | FCStd schema versions as written by the app; cadmpeg documents schemas 2 to 4 | C++ | LGPL-2.1 · port | 36123 | 2026-12-05 | The reference writer for FCStd. Rodeo has no FCStd export (the export column in docs/VERSIONS.md is blank), so this is the file to read before adding one. LGPL-2.1, 36,122 stars, pushed 2026-12-05. The Inventor and SolidWorks importers listed here are separate add-ons (InventorLoader, djbarrow plugin). |
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .FCStd | FCStd document schemas 2 to 4 (decode); writes schema 4 | Rust | Apache-2.0 · port | 390 | 2026-12-05 | The FCStd spec and read rules sit alongside the SolidWorks and Inventor specs in the same repo; Rodeo imports .FCStd through cadmpeg (one 🟡 row, no export). Apache-2.0. Listed here for the FCStd read path only; the rest of cadmpeg is in the entries above. |
| [djbarrow/freecad_solidworks_plugin](https://github.com/djbarrow/freecad_solidworks_plugin) | add-on | .FCStd | not stated | Python | LGPL-2.1 · port | 28 | 2026-11-24 | Shows a FreeCAD-side SolidWorks import; no FCStd facts added. LGPL-2.1. |

**Gaps:** FCStd schema versions above 4 (the spec decodes 2 to 4); FreeCAD 1.1 and later not checked; body data in GuiDocument.xml beyond presentation.

<sub>Searched: WebSearch github FreeCAD FCStd format reader, gh api repos check on FreeCAD/FreeCAD and djbarrow/freecad_solidworks_plugin</sub>
