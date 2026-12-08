# Vectorworks, Archicad, Allplan, Chief Architect, Sweet Home 3D

[← Format sources](README.md)

## Vectorworks

_Nemetschek (Vectorworks, Inc.) · active_

**.vwx, .sta** — drawing and template (.sta is the same container as .vwx) · custom binary: 0x94-byte big-endian preamble, document header, then blocks of raw Snappy; records with a 0x50-byte header · spec: closed; partial clean-room notes: https://github.com/OpenAEC-Foundation/vectorworks-dll/blob/main/docs/FORMAT.md and https://github.com/lkraider/vwx-export/tree/main/docs/format

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Vectorworks 2008-2027 (format tokens VW13 to VW32) | 2008-2027 | bytes 0x0E: two NUL-terminated tokens 'VW<created> VW<saved>' (e.g. VW24.0.0 VW32.0.0); u32 build number at 0x50; 'BUILD: <n>' at 0x62. Vectorworks 2008 (VW13) was the first .vwx. Format token 'VW24.0.0' is what all 2027-saved corpus files carry | lkraider/vwx-export, OpenAEC-Foundation/vectorworks-dll, lkraider/vwx-rosetta | vwx-export docs/format/versions.md; vectorworks-dll docs/FORMAT.md (header table, 'corpus' of 787 files saved by VW 32.x and VW 28.0.4, first made with VW 12.0 to 32.0); vwx-rosetta README 'File versions' table |
| Vectorworks 2022-2026 copies saved by Vectorworks 2027 | 2022-2026 | version string 'VectorWorks 214' (2022), '217' (2023), '220' (2024), '223' (2025), '228' (2026) at 0x0E, no BUILD string, writer build 885363 at 0x50; layer name length moves to +658/+676/+674 | lkraider/vwx-rosetta, lkraider/vwx-export | vwx-rosetta README 'File versions (ledger/versions.tsv)'; vwx-export docs/format/versions.md section 'VectorWorks <n> at offset 14' |
| Vectorworks 9 to 11 | 2002-2004 | 'VectorWorks 9' / 'VectorWorks 10' / 'VectorWorks 11' at offset 14; PRONOM fmt/1139 to fmt/1141 | lkraider/vwx-export | vwx-export docs/format/versions.md, table 'Earlier containers (PRONOM signatures)'. Not checked on samples |
| Vectorworks 12.5, 2009, 2010 | 2005-2010 | u32 BE 2034 then 'VW12.5' tokens with a 84-byte preamble (PRONOM fmt/450); 2009 and 2010 use preamble 148 with 'VW14.0' / 'VW15.0' (fmt/451, fmt/686) | lkraider/vwx-export, OpenAEC-Foundation/vectorworks-dll | vwx-export docs/format/versions.md (PRONOM table); vectorworks-dll docs/FORMAT.md 'Older files' paragraph (signatures from PRONOM, not checked on samples) |
| MiniCAD 6 to 8 / VectorWorks 8 (.mcd) | 1985-1999 | u32 BE 2076 (MiniCAD 6), 2082 (MiniCAD 7), 2382 (MiniCAD/VectorWorks 8), each followed by u32 0 (PRONOM fmt/1136, fmt/1137, fmt/1138) | — | vwx-export docs/format/versions.md, table 'Earlier containers (PRONOM signatures)'. No open reader found for the body of these files |
| Vectorworks 2009 to 2027 plug-in and resource files (.vso, .vsm, .vst) | 2008-2027 | not known | — | not read by any open project found |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [lkraider/vwx-export](https://github.com/lkraider/vwx-export) | read | .vwx | Reads .vwx of the 2027 layout (format token VW24.0.0, writer VW29 to VW32) and the 2022-2026 copies; 'VectorWorks <n>' 214 to 228; documents the pre-2008 and 12.5 / 2009 / 2010 PRONOM layouts, which it reports as partial and does not export | Zig | Apache-2.0 · port | 0 | 2026-12-03 | The best independent description of the .vwx container and record layouts (docs/format/*.md, CC-BY-4.0 docs; code Apache-2.0). Its DXF writer maps objects and ACIS 3D solids to DXF 3DSOLID, which Rodeo could compare with its own DXF path. Its version table of format tokens against writer tokens is a useful test list. Apache-2.0 code, CC-BY-4.0 docs. Pushed 2026-12-03. Exports DXF only. Clean-room, built from files and Vectorworks' own exports. Repo is 0 stars |
| [OpenAEC-Foundation/vectorworks-dll](https://github.com/OpenAEC-Foundation/vectorworks-dll) | read | .vwx .sta | Reads .vwx and .sta saved by Vectorworks 2023 and later; the corpus is 786 files saved by VW 32.x and one by VW 28.0.4, first made with VW 12.0 to 32.0. Older versions are checked only as PRONOM signatures. Reads 419 of 787 corpus files to meshes; open: free-form faces, polylines, text, records, saved views, sheets | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | Facts for the Parasolid bodies inside .vwx (walls, CSG solids, sweeps) and for the record tree from parent addresses (FORMAT.md 'Addresses and the tree'). Rodeo's reader covers much more already (VERSIONS.md), so the main use is cross-checking the body and record layouts. Pre-alpha, licence NOASSERTION, README says not to make the repo public without a maintainer decision and a legal review. Treat as facts only and do not copy code. Public via the API at check time. Pushed 2026-11-24 |
| [lkraider/vwx-rosetta](https://github.com/lkraider/vwx-rosetta) | test-files | .vwx .dxf .dwg .ifc .obj .stl .fbx .gltf .3ds .sat .pdf .png | Source .vwx from Vectorworks 2027 (32.1.0) plus each one saved back as 2022 to 2026 (profiles vwx.2022 to vwx.2026); 141 cases in the manifest, 1555 pairs with Vectorworks' own exports | Python (driver), Zig (native driver CLI) | Apache-2.0 · port | 0 | 2026-11-09 | The only open reference set of .vwx files with the program's own exports beside them, and of the older-year copies. Rodeo's version ledger (VERSIONS.md) already uses a Rodeo-made version of this; this repo's ledger/manifest is the independent check. Apache-2.0. Sample files are Vectorworks output, so they are test data only. The licence of the expired Vectorworks install is not settled, the README says. The repo says it is final and no new exports will be made. Pushed 2026-11-09 |
| [vicquick/vwx-mcp](https://github.com/vicquick/vwx-mcp) | add-on |  | Vectorworks 2026 only; it drives the running application through its SDK, does not read files | Python, C++ | MIT · port | 24 | 2026-11-11 | Nothing for file reading. Listed because it is the only open project that reaches Vectorworks' own API from outside MIT. Not a format project; include only as context |

Closed SDKs (context only, nothing to ship): [Vectorworks SDK (Plug-in SDK, C/C++ headers)](https://github.com/VectorworksDeveloper/SDKExamples) (The SDK distribution and examples are on GitHub under a non-standard licence (API reports NOASSERTION). The SDK is for plug-ins inside Vectorworks, not for reading files); [Vectorworks Scripting reference (Python and Vectorworks scripts)](https://github.com/Vectorworks/developer-scripting) (Public scripting docs. Its object type numbers (GetTypeN, Function Reference Appendix D) are what vectorworks-dll and vwx-export use for record types. Vendor documentation, no file-format content); [Vectorworks Worksheets developer docs](https://github.com/Vectorworks/developer-worksheets) (Public, for worksheet/schedule plug-ins; not checked for file layout).

**Gaps:** MiniCAD .mcd and VectorWorks 8 to 12.5 bodies: no open reader. PRONOM signatures are known for MiniCAD 6-8 and VW 9-12.5, but nothing reads the record data. VW 2009 and 2010 layouts are checked only as signatures. Plug-in files (.vso, .vsm, .vst) and Vectorworks resource libraries: no open reader or spec found; vwx-rosetta has resource cases but their formats are not documented. Vectorworks 2014, 2015 and 2020 have no sample file in any open repo (the VERSIONS.md ❔ rows). The libmwaw library (Document Liberation Project) does not cover MiniCAD, VectorWorks or ClarisCAD; its wiki lists only word processors, drawing, presentation and spreadsheet formats. The .vwx Parasolid bodies outside a .vwx file (.x_t) are covered by other groups

<sub>Searched: gh search repos: vwx, vectorworks, minicad, mcd minicad, vectorworks reader, vectorworks file format (no hits), vectorworks parser (no hits), vwx vectorworks file parser (no hits), vwx-rosetta, lkraider, gh search code: 'VectorWorks 228', 'MiniCAD' (C noise only), gh api confirm: lkraider/vwx-rosetta, lkraider/vwx-export, OpenAEC-Foundation/vectorworks-dll, VectorworksDeveloper/SDKExamples, Vectorworks/developer-scripting, Vectorworks/developer-sdk, dietergeerts/dlibrary (2016 Python plug-in library, no format), zenith391/vwxml (archived XML parser, no format), WebSearch: libmwaw Document Liberation Project MiniCAD Vectorworks ClarisCAD; WebFetch sourceforge.net/p/libmwaw/wiki/Home (no CAD format listed), WebSearch: PRONOM and Vectorworks file-formats knowledgebase (Vectorworks forum: .MCD until 2008, .VWX from 2008)</sub>

## Archicad

_Graphisoft (Nemetschek) · active_

**.pln, .pla** — project (.pln) and archive (.pla) of the whole project, with views and the element database · custom binary container of 16-byte items; QuickLZ compressed blocks; object records with GUIDs (ROF, ODB records per innerscene notes) · spec: partial: clean-room SPEC v0.9 from the OpenAEC open-bim-suite loader (document not in the repo); PlaIO and pla-open document the container

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Archicad 25 to 29 (project and archive) | 2021-2025 | header fields layoutVersion and formatVersion (PlaIO reads them as raw hex values); element class GUIDs are the same in Archicad 24 to 29 (OpenAEC loader comment 'the same in Archicad 24 to 29') | IOExtend/PlaIO, helenkwok/pla-open, OpenAEC-Foundation/open-bim-suite | IOExtend/PlaIO README 'info' command (header fields); crates/suite-domain/src/loaders/archicad.rs module doc and class GUID constants; pla-open README |
| Archicad 17 to 24 (container shared, records differ) | 2013-2020 | same container header; per OpenAEC PR #40, Archicad 17 to 24 share the container but not the records | OpenAEC-Foundation/open-bim-suite | PR #40 description (OpenAEC-Foundation/open-3d-viewer, the older repo name): search snippet only, not opened. The loader itself says 24 to 29 |
| Archicad 8 to 16 (.pln) | 2002-2010 | not known | — | no open reader found |

**.bimx** — BIMx model package (read-only viewer format), cover image and container · custom binary; PNG cover image at the start, then the content · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BIMx (any version) | not known | PNG cover image at the start of the file; content offset after it | IOExtend/PlaIO | IOExtend/PlaIO README ('Reads the cover image of .bimx files and reports where the rest of the content begins') |

**.tpl, .pmk, .mod, .lcf** — template (.tpl), project-level master-library or module (.pmk, .mod) and the library container (.lcf) · probably the same container as .pln (not verified) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| any | not known | not known | — | no open reader for these found; .tpl is in the OpenAEC loader's extension list only as a note in VERSIONS.md (Rodeo reads Archicad .pln, .pla, .tpl) |

**.gsm** — library part (GDL script plus the parameters, 2D and 3D scripts of an object, door, window or lamp) · custom binary (Archicad library part); has an XML/HSF textual form via Graphisoft's LP_XMLConverter · spec: closed; GDL language reference is Graphisoft's (vendor help), not a file format spec

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Archicad 29 GDL / LP_XMLConverter XML and HSF | 2025 | GDL-XML files have a <Symbol> root tag; GDL-HSF is the plain text form (GRAPHISOFT/vscode-gdl README) | GRAPHISOFT/vscode-gdl, byewind1/openbrep | GRAPHISOFT/vscode-gdl README ('.xml files with <Symbol> root tag ... GDL-XML'); byewind1/openbrep README (converts .gsm to HSF with LP_XMLConverter bundled in the Archicad 29 app) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [IOExtend/PlaIO](https://github.com/IOExtend/PlaIO) | read | .pla .pln .bimx | Container only: detects .pla/.pln by first bytes, reads header fields layoutVersion, formatVersion and field12, indexes BL and DY blocks, decodes modes 0 (raw), 1 (zero masks) and 2 (LZ). Lists object directories. Reads .bimx cover image. Does not decode elements or geometry yet | C# (.NET 8 and 10) | MIT · port | 0 | 2026-11-26 | Container facts for the raw block tags, the mode 0/1/2 payloads and the 30-byte object directory records (class, position, count, GUID). Cross-checks Rodeo's pln.ts block reader against a second implementation. MIT. Packages on nuget.org. Pushed 2026-11-26. No stars. Element decoding is not yet written |
| [helenkwok/pla-open](https://github.com/helenkwok/pla-open) | read | .pln .pla | Read from its own study of files it made itself. Container (QuickLZ level 1, 1 MiB chunks), stories, walls with their reference line, composites, openings (doors, windows). Says a file with more than one story table (hotlinked modules) is not supported yet. No version list; tested on the files its author made | Rust | Apache-2.0 · port | 0 | 2026-11-25 | The story-table and wall/opening record layouts, with the note that hotlinked modules need a second story table. Rodeo's pln reader already covers these; use it as a second opinion on the wall reference-line codes and the composite index rule. Apache-2.0. Pushed 2026-11-25. No stars. Other elements (slabs, roofs, objects) not read |
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .pln .pla .ndw .vwx .sta | Archicad 24 to 29 (walls, slabs, columns, beams, roofs, library boxes, meshes, zones; spec v0.9). Allplan .ndw from the clean-room spec v0.3 (3D bodies, macros, colours, project folders in later spec versions per PRs #39 to #65, not opened). Vectorworks through the OpenAEC vwx reader | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | The only open reader that gets Archicad walls, slabs, roofs and their wall cross-sections in 3D, and Allplan's .ndw 3D bodies (bodies keyed to element records 0xC6 / 0xEF / 0x6F, macros 0x5A / 0xEB). Rodeo's pln reader and Allplan (none) could compare against these record classes. LGPL-3.0. Pushed 2026-12-03. Repo was renamed: PR links say OpenAEC-Foundation/open-3d-viewer, the README is the open-bim-suite name, and fluitpc/open-bim-suite is a fork. Allplan spec and Archicad SPEC v0.9 are not in the repo (checked the tree). Allplan's loader says colours and 2D elements are not read yet |
| [OpenAEC-Foundation/vectorworks-dll](https://github.com/OpenAEC-Foundation/vectorworks-dll) | read | .vwx .sta | Listed under Vectorworks above (2023 and later) | Rust | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | Also listed under Vectorworks Listed under Vectorworks; repeated here because open-bim-suite depends on it |
| [malamalca/vscode-gdl-syntax-highlighter](https://github.com/malamalca/vscode-gdl-syntax-highlighter) | spec/notes | .gdl .gsm (text form) | GDL keyword set as of 2020 (no version markers in the repo) | TypeScript (VS Code extension) | MIT · port | 4 | 2020-06-17 | A keyword list for GDL command names (ADD, PRISM_, SUBGROUP, etc.) to check the interpreter's command coverage MIT. Pushed 2020-06-17, so older than the Archicad 29 GDL in GRAPHISOFT/vscode-gdl. Stale |
| [GRAPHISOFT/vscode-gdl](https://github.com/GRAPHISOFT/vscode-gdl) | spec/notes | .gdl .xml (GDL-XML, Symbol root) .hsf | Archicad 29 GDL (its README says so) | TypeScript | MIT (from LICENSE) · port | 29 | 2026-10-08 | Graphisoft's own GDL keyword set and the GDL-XML / HSF file split, the current reference for syntax API reports NOASSERTION but the Copyright in the LICENSE is 'MIT License, Copyright 2021 Graphisoft'. Pushed 2026-10-08 |
| [runxel/GDL-sublime](https://github.com/runxel/GDL-sublime) | spec/notes | .gdl | GDL syntax; no version markers checked | Python / Sublime syntax | MIT · port | 40 | 2026-11-10 | Completion lists for GDL commands; the build system shows how GDL scripts are run through LP_XMLConverter MIT. Pushed 2026-11-10. 40 stars |
| [byewind1/openbrep](https://github.com/byewind1/openbrep) | spec/notes | .gdl .gsm (via LP_XMLConverter) .txt (GDL source) | Archicad 28 and 29 (compile checks need Archicad 28/29 installed; LP_XMLConverter path given for Archicad 29) | Python | MIT · port | 27 | 2026-10-09 | Shows the four-script structure of a library part (1d.gdl master, 2d.gdl, 3d.gdl, vl.gdl, ui.gdl) that Rodeo's gdl/host.ts runs. Also an example of HSF text, which Rodeo's GDL interpreter could be tested against MIT. Pushed 2026-10-09. 27 stars. An AI workbench; the parser part is incidental |
| [archilau0315/GDL_Tutorial](https://github.com/archilau0315/GDL_Tutorial) | spec/notes | .gdl | not stated | JavaScript | none · facts only | 0 | 2026-11-11 | Only a teaching sandbox; the interpreter covers only the chapter commands. Could serve as a list of worked GDL examples No licence file found (API licence null). Pushed 2026-11-11. Not verified beyond the search snippet |
| [runxel/archicad-objects](https://github.com/runxel/archicad-objects) | test-files | .gsm .gdl | not stated | GDL | none · facts only | 16 | 2021-06-22 | Example GDL library parts to test the interpreter against, if their licence allows Licence not checked. Pushed 2026-10-26. 16 stars. Not cloned or downloaded |

Closed SDKs (context only, nothing to ship): [Archicad API Development Kit (add-on API, JSON/Python commands)](https://github.com/GRAPHISOFT/archicad-api-devkit) (Official Graphisoft devkit (API reports NOASSERTION). It is for add-ons and the JSON command API, not for reading .pln or .gsm files directly); [LP_XMLConverter (Graphisoft, inside the Archicad app)](https://github.com/byewind1/openbrep) (Converts .gsm to XML/HSF; ships in the Archicad app bundle (path in openbrep README). Closed, read-only facts only. Not installed here, nothing run).

**Gaps:** Archicad 8 to 16 (.pln): no open reader. Archicad 17 to 24: the container is shared but records differ, and only the OpenAEC loader targets 24 to 29. .tpl, .pmk, .mod, .lcf and .gsm binary (not the HSF/XML text): no open reader found for the binary of any of them beyond what GDL text tools touch. The GDL interpreter side: among open projects only Rodeo's own interpreter in web/packages/archicad/src/gdl runs library-part scripts; the others are syntax tools, tutorials or Archicad API wrappers. Name collisions to avoid: AlexLandau/gdl-perf and mehdibolourian/gdl_interpreter are for Game Description Language (GGP), not Archicad GDL, and were not counted. Archicad's own element records (ODB, class GUIDs for elements past 24) are covered only by OpenAEC and PlaIO

<sub>Searched: gh search repos: archicad (several pages), gdl, gdl interpreter, gdl archicad, archicad library part, archicad file format (no hits), pln archicad parser, pln file, gsm archicad library, gh search code: QuickLZ archicad (no hits), calibz (noise), gh api confirm: IOExtend/PlaIO, helenkwok/pla-open, GRAPHISOFT/archicad-api-devkit, GRAPHISOFT/vscode-gdl, malamalca/vscode-gdl-syntax-highlighter, runxel/GDL-sublime, archimatika/gdl-sublime (2014), archilau0315/GDL_Tutorial, byewind1/openbrep, runxel/archicad-objects, WebSearch: Archicad .pln file format reverse engineering open source parser; GDL syntax highlighter Archicad library part interpreter github; innerscene PLN file format write-up (QuickLZ, ODB records; not opened)</sub>

## Allplan

_Nemetschek (Allplan GmbH) · active_

**.ndw** — drawing file (German 'Teilbild'): 3D bodies, macros and 2D elements of one drawing; several drawing files make a project · custom binary: 12-byte header, pages of 32760 bytes; element records with 40-byte headers · spec: partial: clean-room 'Allplan-tekenbestand (.ndw) v0.3' and later versions, used by OpenAEC; not public in the repo

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Allplan drawing file, spec v0.3 to v0.5 | not known | 12-byte header; page size 0x7FF8 (32760 bytes); drawing name in UTF-16 at offset 12 + PAGE + 4; element stream starts at the third page | OpenAEC-Foundation/open-bim-suite | crates/suite-domain/src/loaders/allplan.rs module doc and constants (PAGE, NAME_OFFSET, STREAM_START); PR #39 (spec v0.1), #47 (v0.2), #62 (v0.4), #65 (v0.5), found by search only |
| Allplan project folder (*.prj, .npl layouts) | not known | folder with the .prj extension; colours from the folder file (spec v0.4 section 10) | OpenAEC-Foundation/open-bim-suite | crates/suite-domain/src/loaders/allplan.rs (folder_extensions = prj; read_project); layouts (.npl) listed in the module doc as not read yet |

**.npl** — layouts (sheet and plot setup) of a project · not known · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| any | not known | not known | — | named as not read in open-bim-suite allplan.rs |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .ndw .prj | Drawing file per the clean-room spec v0.3, with later spec versions (PRs v0.2, v0.4, v0.5) for element names, colours and project folders; reads 3D bodies (prism or boundary, class 0xC6), element records (0xEF or 0x6F), macros (0x5A and placements 0xEB). Not read: 2D elements, layouts (.npl). The app page says Allplan .ndw is beta and that it cannot save | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | The only open reader of .ndw: the 40-byte element header, the 0xC6 body records, and how macros are placed. Use it to check any Rodeo import of Allplan drawings LGPL-3.0. Repo renamed from open-3d-viewer, see Archicad entry. Allplan also saves DWG and IFC, which Rodeo already reads (VERSIONS.md note) |

Closed SDKs (context only, nothing to ship): [Allplan PythonParts SDK](https://github.com/NemetschekAllplan/pythonparts-sdk) (Vendor SDK for Python parts (scripts inside Allplan). Does not describe .ndw. Seen as a search result only; not opened); [Allplan Python API examples](https://github.com/NemetschekAllplan/PythonPartsExamples) (Vendor examples for the Python API; no file layout).

**Gaps:** 2D elements, colours and materials (partly from the project folder), layouts (.npl), and the .ndw files of Allplan 2010 to 2026 by version: no spec or file version marker is public. No open project covers Allplan's own project database or PythonParts. Allplan's DWG and IFC output is covered by other groups

<sub>Searched: gh search repos: allplan (returned PythonParts SDK, examples and spam), ndw allplan (search failed on rate limit; retried with allplan only), gh search repos: allplan BIM and Python parts repositories, WebSearch: Allplan .ndw file format reader open source github (surfaced open-3d-viewer PR #39, #47, #62, #65 and issue #31 on OpenAEC-Foundation), gh api confirm: OpenAEC-Foundation/open-bim-suite, fluitpc/open-bim-suite (fork)</sub>

## Chief Architect

_Chief Architect, Inc. · active_

**.plan, .layout, .calibz** — .plan is the building model; .layout is the sheet set; .calibz is named in the task brief but not found in any source checked · not known (not verified) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Chief Architect X-series (plan files) | 2010s-2026 | not known | — | Chief Architect Viewer reference manual (official, does not describe the file layout); Chief Architect KB-00013 (DWG/DXF export only) |
| Chief Architect 9 and earlier (.pl1) | pre-2010 | extension .pl1; per third-party sites, not opened in a new version without conversion | — | WebSearch snippet of filext-style pages; not verified |

No open-source projects found.

**Gaps:** Nothing open for .plan, .layout or .calibz. Only export paths are documented (DWG/DXF via the program). Third-party 'PLAN' pages describing JSON are about other programs. Home Designer (Chief's sister program, which uses the same .plan extension per search snippets) has no open reader either

<sub>Searched: gh search repos: chief architect (only X16 spam and unrelated repos), gh search code: calibz (only unrelated code), WebSearch: Chief Architect .plan .calibz file format open source reader parser (only Chief's viewer manual, KB article, and third-party extension sites)</sub>

## Home Designer

_Chief Architect, Inc. · active_

**.plan** — home plan (same family as Chief Architect's .plan; search snippets say they share the extension) · not known · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Home Designer 2026 and earlier | not known | not known | — | search snippets only |

No open-source projects found.

**Gaps:** No open reader or spec. Home Designer is searched here because the brief names it with Chief Architect; the search snippets for it are spam

<sub>Searched: gh search repos: home designer (spam only), home designer plan, WebSearch: Chief Architect .plan file format (covers Home Designer's extension)</sub>

## Sweet Home 3D

_eTeks (Emmanuel Puybaret), open source · active_

**.sh3d** — home (plan, levels, walls, furniture, rooms, dimensions, labels) and the models and textures it uses · ZIP archive: entry 'Home' (Java serialization of the Home object), entry 'Home.xml' from 5.3 (DTD SweetHome3D.dtd), optional 'ContentDigests' (SHA-1, from 4.4), numbered entries for models and images · spec: published: https://www.sweethome3d.com/SweetHome3D.dtd is the XML DTD (named in the source); open source code (GPL-2.0 or later per source headers)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Sweet Home 3D 7.4 (current in the mirror) | 2024 | Home.CURRENT_VERSION = 7400 written to the 'version' attribute of the root element of Home.xml (and the Java-serialized Home) | keich/SweetHome3D, leandrodaf/3d-new-era-ai | keich/SweetHome3D src/com/eteks/sweethome3d/model/Home.java (CURRENT_VERSION = 7400); io/HomeXMLExporter.java (writeAttribute version); io/HomeXMLHandler.java (DTD: version CDATA #IMPLIED) |
| Sweet Home 3D 5.3 to 7.3 | 2016-2024 | Home.xml entry present beside Home; reader prefers Home.xml when present, falls back to Home | keich/SweetHome3D, rostskadat/FreeCAD-SH3D, leandrodaf/3d-new-era-ai | io/HomeFileRecorder.java (preferXmlEntry); FreeCAD-SH3D import_sh3d.py reads only Home.xml ('missing Home.xml' error); Sweet Home 3D forum thread on the 5.3 Home.xml entry (search snippet) |
| Sweet Home 3D 4.4 to 5.2 | 2013-2016 | Home entry only (Java serialization); ContentDigests entry from 4.4 for repair; Home had to be the first ZIP entry in old versions | leandrodaf/3d-new-era-ai, keich/SweetHome3D | WebSearch snippet of the sweethome3d.com forum on the .sh3d format; keich test resources (damagedHomeWithContentDigests.sh3d, home1.sh3d in src/test) |
| Sweet Home 3D 1.x to 4.x | 2005-2012 | Home entry (Java serialization), older class versions | — | not checked; ralic/sweethome-3d is the 5.4 tree, no old tree found |

**.sh3f** — furniture library (furniture catalogue packaged as ZIP) · ZIP archive · spec: partial: Just Solve File Format wiki (archiveteam) describes the layout; not an official spec

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| furniture library, any version | 2007-2026 | must contain PluginFurnitureCatalog.properties (metadata); models and icons as JPEG, PNG, OBJ and MTL | ralic/sweethome-3d, lcorbasson/sh3d-importedfurniture | WebSearch: justsolve.archiveteam.org Sweet Home 3D Furniture Library; GitHub code search hits for PluginFurnitureCatalog.properties in ralic/sweethome-3d and AlbrechtL/Symbols-electrical-de (sample library contents, not read) |

**.sh3t** — texture library (textures with their descriptions, ZIP) · ZIP archive · spec: closed/official usage only; sweethome3d.com says it is a ZIP that any archive tool opens

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| texture library, any version | not known | ZIP; texture images with a description (official page) | — | sweethome3d.com/import-textures (WebSearch snippet); SourceForge SweetHome3D-textures/Textures-1.1 listing |

**.sh3p** — plug-in package (Java plug-in jar, not a document) · JAR · spec: open source (SDK in the source tree)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| plug-in API | 2007-2026 | not checked | — | not read |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [keich/SweetHome3D](https://github.com/keich/SweetHome3D) | spec/notes | .sh3d .sh3f .sh3t .sh3p | Source of Sweet Home 3D 7.4 (Home.CURRENT_VERSION = 7400); has HomeFileRecorder (Home and Home.xml, ContentDigests), HomeXMLExporter and HomeXMLHandler (DTD version attribute), the example homes as XML (src/com/eteks/sweethome3d/io/resources/examples/*.xml) and test .sh3d files with damaged content | Java | GPL-2.0-or-later (from LICENSE) · port | 5 | 2024-11-07 | The reference for everything in .sh3d: the Home.xml element and attribute names, the ContentDigests repair rule, and how Home and Home.xml are both written. The source is GPL-2.0 or later, so Rodeo (AGPL-3.0) may read and learn from it, and port logic with attribution. Test homes in src/test are a read-test set UNOFFICIAL mirror of the SVN repo (official is SourceForge, not checked here). Last push 2024-11-07, so it stops at 7.4. Licence API says NOASSERTION; source headers say GPL-2.0 or later |
| [ralic/sweethome-3d](https://github.com/ralic/sweethome-3d) | test-files | .sh3d .sh3f | Sweet Home 3D 5.4 tree (repo description); 3DModels folder has PluginFurnitureCatalog.properties files (furniture library contents) | Java | none · facts only | 42 | 2017-05-02 | Old 5.4 tree, useful to compare a pre-Home.xml writer with the 7.4 one. Furniture library contents to test .sh3f reads Pushed 2017-05-02, no licence file checked |
| [rostskadat/FreeCAD-SH3D](https://github.com/rostskadat/FreeCAD-SH3D) | read | .sh3d | Home.xml only (Sweet Home 3D 5.3 and later); raises 'Invalid SweetHome3D file: missing Home.xml' for older files | Python | LGPL-3.0 · port | 10 | 2024-10-10 (archived) | A small reader of Home.xml's walls, rooms and furniture that could check Rodeo's sh3d reader if Rodeo gets one; shows the DTD-to-element mapping LGPL-3.0. Archived 2024-10-10. Read Home.xml only, no Java serialization |
| [leandrodaf/3d-new-era-ai](https://github.com/leandrodaf/3d-new-era-ai) | read | .sh3d | Home (Java serialization stream, version 5 of the stream protocol) and Home.xml (5.3 and later); models, textures and icons it references are unpacked | Rust | Apache-2.0 · port | 302 | 2026-12-05 | A Java-serialization reader written from the public stream protocol, not from SH3D code, so it shows how to read the old Home entry without Java. Its javaser.rs keeps every field and custom writeObject, which is what Home needs Apache-2.0 Rust app (open-source home design editor, 302 stars). Pushed 2026-12-05. The crate says it contains no Sweet Home 3D code. Covers the pre-5.3 Home entry as well |
| [lcgamboa/sh3dtoblender](https://github.com/lcgamboa/sh3dtoblender) | read | .sh3d (via plug-in export XML/OBJ zip) | Reads the XML/OBJ zip made by the SH3D export plug-in (version 1.3.1 and later no longer exports structure); does not read .sh3d directly | Python (Blender 2.79 script) | GPL-2.0 · facts (port only if "or later") | 36 | 2020-01-07 | Light only: a Blender route for walls and furniture from the export GPL-2.0, Blender 2.79 era, pushed 2020-01-07 |
| [DrSkunk/sh3d-ikea-models](https://github.com/DrSkunk/sh3d-ikea-models) | add-on | .sh3f | not checked | Java | GPL-2.0 · facts (port only if "or later") | 8 | 2026-10-21 | Probably nothing for file reading; listed because it writes furniture entries into a library GPL-2.0. Pushed 2026-10-21. Not read |
| [lcorbasson/sh3d-importedfurniture](https://github.com/lcorbasson/sh3d-importedfurniture) | test-files | .sh3f | not stated | none | none · facts only | 37 | 2016-10-28 | Furniture library sample content for .sh3f reads No licence. Pushed 2016-10-28. Not downloaded |

**Gaps:** Sweet Home 3D 1.x to 4.x (Home entry, older class versions): no open tree checked here, the keich mirror starts at the 4.4+ layout. .sh3t texture file layout beyond 'ZIP of images and descriptions' is not documented in any open repo found. .sh3p plug-in API: not checked. A 2026 or 7.5+ file version: not found (the mirror stops at 7.4). Rodeo has no .sh3d reader on the current VERSIONS.md list

<sub>Searched: gh search repos: sweet home 3d furniture, sweethome3d, sh3d, sh3d parser, sh3f, sweet home 3d (several pages), gh search code: PluginFurnitureCatalog.properties, Home.xml sweethome (noise filtered), gh api confirm: keich/SweetHome3D, ralic/sweethome-3d, rostskadat/FreeCAD-SH3D, lcgamboa/sh3dtoblender, DrSkunk/sh3d-ikea-models, lcorbasson/sh3d-importedfurniture, leandrodaf/3d-new-era-ai, sweethome3d/sweethome3d and GraphisoftDev (both 404, no official GitHub org repo for SH3D), WebSearch: Sweet Home 3D file format .sh3d Home.xml version history serialized Home entry; Sweet Home 3D .sh3f furniture library and .sh3t textures library format (Just Solve, sweethome3d.com)</sub>

## ACCA Edificius

_ACCA software · active_

**.edf** — BIM project (not verified) · not known · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| any | not known | not known | — | nothing found |

No open-source projects found.

**Gaps:** Nothing open found for .edf. Quick check only

<sub>Searched: gh search repos: edificius acca (no hits), edificius, WebSearch: not run separately; the repo search returned nothing</sub>

## Envisioneer

_Envisioneer (Fan, Marketing; now Ruby/Anasazi) · discontinued (not verified)_

No open-source projects found.

**Gaps:** Nothing open for Envisioneer files. Search results were spam (unrelated 'envisioneer' marketing text). Not verified whether the product is still sold

<sub>Searched: gh search repos: envisioneer (spam only)</sub>

## Punch! Home Design Studio

_Punch Software (ImagiSoft) · active (not verified)_

No open-source projects found.

**Gaps:** Nothing open for Punch's own file formats. The only hit is an install guide (ChartBossBlaze/Punch-Home-Design-Studio-Install-Guide), which is not a format project and was not read

<sub>Searched: gh search repos: punch home design (install guides only), gh search repos: home designer (spam)</sub>
