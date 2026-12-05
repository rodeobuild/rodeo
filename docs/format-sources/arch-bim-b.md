# Revit, Navisworks, Tekla, MicroStation, IFC and openBIM

[← Format sources](README.md)

## Revit

_Autodesk · active_

**.rvt, .rfa, .rte, .rft** — project (.rvt), family (.rfa), project template (.rte), family template (.rft) · OLE/CFB · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Revit 2008 to 2014 | 2008-2014 | BasicFileInfo states the release year (2010-2014); 2008 and 2009 state the build year plus one. No Partitions/NN stream in the corpus. Only partly read. | DrunkOnJava/rvt-rs | https://github.com/DrunkOnJava/rvt-rs/blob/main/docs/compatibility.md (section 1 table, 2008-2014 row; cites RE-259) |
| Revit 2015 | 2015 | BasicFileInfo year 2015; container, streams, schema and BasicFileInfo read, PartAtom and preview not measured. No Partitions/NN marker in the corpus. | DrunkOnJava/rvt-rs | docs/compatibility.md section 1 table (2015 row); Autodesk's six 2015 sample projects |
| Revit 2016 | 2016 | Partitions/58 stream; BasicFileInfo has 'Revit Build: Autodesk Revit 2016 (Build: ...)' (2016-2018 wording); first stream-layout marker in the corpus. | DrunkOnJava/rvt-rs, ricaun-io/ricaun.Revit.FileInfo | rvt-rs docs/compatibility.md (Partitions/58); rvt-rs src/basic_file_info.rs doc comment; ricaun Utils/RevitFileUtils.cs TryMatchRevitBuild regex '^Revit Build:.*?(\d{4})' |
| Revit 2017 | 2017 | Partitions/60; 'Revit Build: Autodesk Revit 2017 (Build: ...)'. phi-ag fileVersion 10 (its comment says 2017/2018). | DrunkOnJava/rvt-rs, phi-ag/rvt, ricaun-io/ricaun.Revit.FileInfo | rvt-rs docs/compatibility.md; phi-ag/rvt src/info.ts (FileVersion comment: '10 -> Revit 2017/2018'); ricaun RevitFileUtils.cs |
| Revit 2018 | 2018 | Partitions/61; 'Revit Build: ... 2018' wording. Same BasicFileInfo fileVersion 10 as 2017 in phi-ag. | DrunkOnJava/rvt-rs, phi-ag/rvt, ricaun-io/ricaun.Revit.FileInfo | rvt-rs docs/compatibility.md; phi-ag/rvt src/info.ts |
| Revit 2019 to 2020 | 2019-2020 | BasicFileInfo text block has 'Format: 2019' (or 2020) instead of 'Revit Build:' wording; phi-ag fileVersion 13. Partitions/62 (2019), /63 (2020). | DrunkOnJava/rvt-rs, phi-ag/rvt, ricaun-io/ricaun.Revit.FileInfo | rvt-rs src/basic_file_info.rs ('Format: 2024 (2019+; 2016-2018 write Revit Build...)'); phi-ag/rvt src/info.ts ('13 -> Revit 2019/2020'); rvt-rs compatibility.md |
| Revit 2021 to 2025 | 2021-2025 | phi-ag fileVersion 14 (its comment says 2021-2025): an extra app-name string and a 2-or-5-byte content padding flag. Partitions/64 (2021) to /68 (2025). Revit 2025 alone puts its mini-FAT at CFB sector 4 instead of 2 (2016-2024 and 2026 use 2). | DrunkOnJava/rvt-rs, phi-ag/rvt | phi-ag/rvt src/info.ts (parseAppName, contentBounds, FileVersion comment); rvt-rs docs/cfb-structural-layout-2026.md (2025 first mini-FAT sector 4 divergence); rvt-rs compatibility.md |
| Revit 2026 | 2026 | Partitions/69; 'Format: 2026' in BasicFileInfo; the BasicFileInfo key/value block starts at an odd byte offset on some 2026 files (rvt-rs decodes both alignments). phi-ag's fileVersion list stops at 2025, so 2026 is read by rvt-rs only. | DrunkOnJava/rvt-rs | rvt-rs src/basic_file_info.rs (alignment note); rvt-rs compatibility.md (2026 row) |
| Revit 2027 | 2027 | Partitions/70. 325 schema fields carry a flag whose meaning is not measured (RE-264). Opens and reads; elements measured against the 2026 copy of Autodesk's sample projects, not a 2027 Revit export. | DrunkOnJava/rvt-rs | rvt-rs docs/compatibility.md (2027 row); rvt-rs docs/supported-profile.md ('Revit 2015 to 2022 and 2027 ones ... measured against ... 2026 (for 2027)') |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [DrunkOnJava/rvt-rs](https://github.com/DrunkOnJava/rvt-rs) | read | .rvt .rfa .rte .rft | Opens Revit 2016-2027 (full metadata), 2015 partly, 2008-2014 partly on local files. Elements/geometry measured on 2024-2026 (and 2015-2022 via 2019/2023 copies). Exports IFC4, glTF, SVG, CSV. | Rust (WASM build vendored) | Apache-2.0 · port | 147 | 2026-12-05 | Already in use: Rodeo vendors v0.15.0 (rvt-rs-detail is a second build). Upstream is now at v0.27.0 with 2016-2027 version gates in src/basic_file_info.rs and src/streams.rs, plus the 2025 mini-FAT note and per-year Partitions markers. Worth diffing against the vendored 0.15.0 for version gates added since. Upstream is well ahead of the vendored build (README says latest release v0.27.0). Apache-2.0 with a trademark notice in public/licences/rvt-rs.txt. |
| [phi-ag/rvt](https://github.com/phi-ag/rvt) | metadata/preview | .rvt .rfa .rte .rft | BasicFileInfo fileVersion 10 (2017/2018), 13 (2019/2020), 14 (2021-2025) per its doc comment; thumbnail extraction for all four extensions. | TypeScript | MIT · port | 26 | 2026-12-05 | A small, MIT-licensed TypeScript reader of BasicFileInfo and the RevitPreview thumbnail, with the field layout per fileVersion. The fileVersion-to-year table is the quickest way to tell a file's release without the rest of rvt-rs. Its own comment says the parser was 'implemented while staring at a hex editor' and is likely incomplete. Stops at 2025 in its version comment. |
| [ricaun-io/ricaun.Revit.FileInfo](https://github.com/ricaun-io/ricaun.Revit.FileInfo) | metadata/preview | .rvt .rfa .rte .rft | Release year from 'Revit Build: ... YYYY' (2016-2018 wording) or 'Format: YYYY' (2019 on). Test files in the repo cover 2014-2022 Family.rfa and FamilyTemplate.rft. | C# | MIT · port | 4 | 2023-04-16 | Confirms the two BasicFileInfo strings Revit uses for the release year, in code. Useful as a cross-check on any year table Rodeo builds. Last push 2023-04. MIT. |
| [Tereami/ShowRevitVersion](https://github.com/Tereami/ShowRevitVersion) | metadata/preview | .rvt .rfa | RVT: release from BasicFileInfo via OpenMcdf; RFA: <product-version> XML attribute read as text in the family file. Reads worksharing flag. | C# | MIT · port | 21 | 2026-03-05 | Gives the RFA version route (a plain-text product-version attribute) that the OLE-only readers do not mention. MIT. Windows shell tool, not a library. |
| [KennanChan/RevitFileUtility](https://github.com/KennanChan/RevitFileUtility) | metadata/preview | .rvt .rfa .rte .rft | BasicFileInfo and thumbnail; no version table in its README. | C# | none · facts only | 30 | 2023-09-24 | Facts only (no licence). Shows the thumbnail stream location for all four extensions. No licence on GitHub: facts only, nothing copied. Last push 2023-09. |
| [GGJason/OpenRevitOleStorage](https://github.com/GGJason/OpenRevitOleStorage) | metadata/preview | .rvt .rfa | BasicFileInfo for old and new releases; no version table in the repo summary. | C# | none · facts only | 6 | 2020-11-29 | Historical reference for the OLE approach (the Building Coder 2010 post it is based on). No licence. Last push 2020-11. Not opened beyond the search hit. |
| [kmorin/rfaThumbnailCreator](https://github.com/kmorin/rfaThumbnailCreator) | metadata/preview | .rfa | Old releases; the repo last changed 2013. | C# | MIT · port | 5 | 2013-11-12 | Thumbnail extraction for RFA libraries, pre-2014 era. MIT. Stale (2013). |
| [RomanLavrov/RevitFamilyBrowser](https://github.com/RomanLavrov/RevitFamilyBrowser) | metadata/preview | .rfa | Not checked. | unknown | none · facts only | 130 | 2022-01-19 | Possibly a family parameter reader; not verified. No licence. Last push 2022-01. Only the description was read. |
| [hemanth1986/rvt-holdout-models](https://github.com/hemanth1986/rvt-holdout-models) | test-files | .rvt | Held-out Revit models for 2022 and 2024-2027 (per description). | n/a | CC-BY-4.0 · facts; docs with credit | 0 | 2026-11-02 | Named by rvt-rs as the held-out validation set for 2022 and 2027 gaps in its version table. CC-BY-4.0. Data repo, nothing run. |
| [KazuhiroTakahashiAQ/rvt-viewer](https://github.com/KazuhiroTakahashiAQ/rvt-viewer) | read | .rvt | Inherits rvt-rs's coverage (its description says it uses rvt-rs compiled to WebAssembly). | JavaScript | Apache-2.0 (from LICENSE) · port | 0 | 2026-11-18 | A second browser user of the same rvt-rs WASM build; a comparison point for load time and memory. Licence reported as NOASSERTION. Not opened. |
| [Autodesk/revit-ifc](https://github.com/Autodesk/revit-ifc) | write | .rvt .rfa | IFC export inside Revit 2019 and later (README); Navisworks import 2019-2024. Only the IFC output is in scope. | C# | none · facts only | 660 | 2026-10-30 | The reference for how Revit categories map to IFC entities and property sets, from the source that runs inside Revit. Useful when checking rvt-rs's IFC output against Autodesk's own mapping. LGPL-2.0 per README (GitHub shows no licence). Bundles Autodesk.SteelConnections.ASIFC.DLL under Autodesk terms, which is not open. |

Closed SDKs (context only, nothing to ship): [Revit API (.NET)](https://www.autodesk.com/developer-network/platform-technologies/revit) (Needs Revit installed and running; one API per Revit release. Not used by any open reader here, which work from the file bytes.).

**Gaps:** No open reader for Revit 2008-2014 full structure (rvt-rs covers the container and metadata only). No reader for 2015 PartAtom or preview. Per-year changes in the element stream (not the container) are documented only inside rvt-rs. Revit 2027 flagged schema fields are unexplained. No open source for .rte/.rft beyond rvt-rs's shared reader is confirmed.

<sub>Searched: revit file format, rvt parser, revit file info, revit thumbnail extractor, rvt-rs, rfa family parser, BasicFileInfo, revit, rvt, rfa, revit parser, Revit Autodesk file, revit family, revit olefile (no hits)</sub>

## Navisworks

_Autodesk · active_

**.nwd, .nwc, .nwf** — .nwc = geometry cache of one source model; .nwd = document with all geometry plus review data; .nwf = federated list of models · custom binary (LcUStream chunk stream) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Navisworks Document, generic (2010-2012 era) | 2010-2012 (file signature) | Offset 0: '#LcUStream-V1.1 binary double release C lichunk-' followed by a three-digit number (007 and 008 seen). PRONOM 'Navisworks NWD Generic' fmt/857. | IOExtend/NwcIO | https://pronom.nationalarchives.gov.uk/fmt/857.xml (signature and BOF bytes, dated 09 Jan 2016) |
| Navisworks Document 2012 (V84) | 2012 onward (V84 in the PRONOM changelog) | Offset 0 as above; end of file within the first 1024 bytes: '#LcUStream-V1.1 binary double release utf8 navisworks:238'. Changelog gives V84, 21 January 2016. | IOExtend/NwcIO | https://pronom.nationalarchives.gov.uk/fmt/860 (signature hex decoded in the fetched page; version notes; variants list) |
| Navisworks 2016 to 2026 (all formats tested) | 2016-2026 | The lichunk number and the 'navisworks:NNN' trailer string are the only public markers. Exact per-release mapping not published. | IOExtend/NwcIO | NwcIO.Scene package page: 'tested against models saved across Navisworks 2016 through 2026' (read via https://www.nuget.org/packages/NwcIO.Scene, search summary only) |
| Navisworks 2027 | 2027 | Not checked. No open project states 2027 coverage. | — | none |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [IOExtend/NwcIO](https://github.com/IOExtend/NwcIO) | read+write | .nwc .nwd .nwf | Reads NWC, NWD and NWF without Navisworks; tested on Navisworks 2016-2026 files per its NuGet pages. Writes .nwc only (native .nwd writing not supported). Decodes triangle strips, polylines and stored normals; point records and quantised positions not supported. | C# | MIT · port | 11 | 2026-12-05 | The only open reader of NWD/NWC/NWF found. Its list of decoded record types (triangle strips, polylines, stored normals) and its unsupported ones (point records, quantised positions) are the first things to compare with Rodeo's import needs. MIT, so its parser logic can be read and ported. NuGet reports version 0.10.0 for the core package and 0.17.0 for NwcIO.Cli and NwcIO.Scene. Docs site at ioextend.github.io/NwcIO. Active (pushed 2026-12-05). |
| [Vinny-Environment/nwcreate2swig](https://github.com/Vinny-Environment/nwcreate2swig) | write | .nwc | Not stated in README; write-side wrapper only. | C++/C# | GPL-3.0 · port | 1 | 2025-09-11 | Shows the NWcreate write calls Autodesk exposes (LcNwc* classes). It needs the closed Autodesk library to run, so facts only. GPL-3.0. Only the write side. Partial (its README says 'Partially'). |

Closed SDKs (context only, nothing to ship): [Navisworks API (.NET)](https://aps.autodesk.com/developer/overview/navisworks-api) (Needs Navisworks installed; reads the open model, not the file bytes.); [ODA BimNv SDK](https://www.opendesign.com/products/bimnv.md) (Commercial; reads NWD, NWC and NWF, per the ODA product page.); [Techsoft3D Exchange Navisworks reader](https://docs.techsoft3d.com/exchange/2025.5.0/start/format/navisworks_reader.html) (Commercial reader; described in its docs, not tested.); [FME Navisworks reader (Tech Preview)](https://docs.safe.com/fme/html/FME-Form-Documentation/FME-ReadersWriters/navisworks/navisworks.htm) (Commercial FME reader, tech preview; not tested.).

**Gaps:** No open format spec for NWF. Record types beyond triangle strips and polylines (point records, quantised positions) are unread by NwcIO. No public per-release change log for NWD/NWC; the lichunk number is the only documented marker. 2027 is not covered by any open project found.

<sub>Searched: navisworks nwc, navisworks format, nwd parser, navisworks nwd, nwd, navisworks reader, navisworks file format reverse engineering (web), NwcIO (web), PRONOM Navisworks fmt/857 and fmt/860 (web)</sub>

## Tekla Structures

_Trimble · active_

**.db1, .db2, .db6, .tsc, .tsep** — .db1 = model database (the model itself); .db2 = numbering database; .tsc = exported shape file; .tsep = extension package (Tekla Warehouse); .db6 (analysis model database) per a 2026 Chinese-language support page only · custom binary (Xsteel database; may be gzip-wrapped); .tsc and .tsep are not documented here · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Xsteel internal formats 8.74, 8.95, 9.08, 9.21, 9.52, 9.66 | not mapped to Tekla releases in any open source | File starts with ASCII 'Xsteel' (bytes 0-5); byte 6 is a kind byte in 0x80-0x8F; byte 7 is a space; then a dotted internal format string (for example 8.74) ending in a space; then a 36-character hyphenated UUID. Optional gzip wrapper (magic 1F 8B). Table end delimiter 66 C0 CE DB; footer 4F 61 BC 00. | SchoolerN1/tekla-db1-sdk | https://github.com/SchoolerN1/tekla-db1-sdk src/container.cpp (parse_header, gzip_magic, table_end_magic, table_footer_magic); docs/support-matrix.md (Exact schemas for 8.74, 8.95, 9.08, 9.21, 9.52, 9.66) |
| Model-level version metadata (TeklaStructuresModel.xml) | 2021-2026 docs (file name differs between pages) | A separate XML file in the model folder records the model name and the Tekla version last saved with. It is not inside the .db1. | — | https://support.tekla.com/doc/tekla-structures/2026/sys_files_and_file_extensions (via WebSearch; model-folder file list) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [SchoolerN1/tekla-db1-sdk](https://github.com/SchoolerN1/tekla-db1-sdk) | read | .db1 .tsc | Exact schemas for Xsteel internal formats 8.74, 8.95, 9.08, 9.21, 9.52, 9.66; unknown internal structure variants fail explicitly. Reads model objects, user-defined attributes, materials, relationships, joints and macros, and geometry (straight, polyline, arc, plate, shapes). Reads xslib.db1 component catalogs and LIS profile catalogs. | C++20 | AGPL-3.0 · port | 0 | 2026-09-11 | Only open reader of .db1 found. Its header parse and its generated schema tables (by internal format) are the facts to take. Its xslib.db1 and LIS profile handling shows how sections resolve from model-local catalogs, which a Tekla import needs. Early alpha (0.1.0, per README). AGPL-3.0. Its own status says full visual parity is not reached and some profiles and rebar encodings are unsupported. Pushed 2026-09-11. |
| [razorcx/ifc-export](https://github.com/razorcx/ifc-export) | write | .ifc | Not verified. | C# | none · facts only | 9 | 2018-01-15 | An example of how Tekla itself is driven to write IFC through its API. Facts only. No licence. Last push 2018-01-15 (per GitHub API; stale). |

Closed SDKs (context only, nothing to ship): [Tekla Structures Open API (.NET)](https://github.com/TrimbleSolutionsCorporation/TSOpenAPIExamples) (Needs Tekla Structures running. Examples repo is BSD-3-Clause; the API itself is closed.); [Headless Tekla Structures](https://github.com/TrimbleSolutionsCorporation/HeadlessTeklaStructuresExample) (Runs Tekla without its UI; still needs a Tekla install.).

**Gaps:** No public spec for the .db1 header or record layout by Tekla release. No open reader for any Tekla release outside the six internal formats listed. No open reader or spec for .tsep packages (only Tekla Warehouse's file-type reference). Xsteel's own formats (a separate Tekla product) are not checked. .db6 analysis database is unconfirmed (its own support pages disagree).

<sub>Searched: tekla db1, tekla structures file format, tekla-db1 (web), Tekla Structures .db1 .tsep .tsc (web), Opening a *.db1 file in Tekla Structures (web, support page listed only)</sub>

## MicroStation (with OpenBuildings and AECOsim)

_Bentley Systems · active_

**.dgn** — design file (2D/3D drawing); V7 = Intergraph ISFF; V8 and later = OLE compound file · V7: ISFF binary element stream; V8+: OLE/CFB (MS-CFB) with zlib-compressed streams · spec: partial: https://github.com/OpenAEC-Foundation/microstation-dll (clean-room spec referenced as SPEC_v0.3.md, not in its repo tree)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MicroStation V7 (ISFF) | 1987 onward | Intergraph Standard File Format element stream (not a CFB container). The byte-level start of a V7 file was not checked in the sources read; the readers recognise it by its ISFF element stream. | omni360/dgnlib-1.1, OSGeo/gdal, dgreen52/dgn-v7-toolchain, OpenAEC-Foundation/microstation-dll | omni360/dgnlib-1.1 README (ISFF reader); GDAL ogr/ogrsf_frmts/dgn (dgnlib.h, dgnread.cpp, seed_2d.dgn/seed_3d.dgn names only); microstation-dll README 'V7 (IGDS / ISFF)' |
| MicroStation V8 2004 Edition | 2001-2004 (V8 2004 Edition) | OLE/CFB container; revision 5 per microstation-dll's version table. | OpenAEC-Foundation/microstation-dll, OSGeo/gdal | microstation-dll README version table ('V8 2004 (rev 5)'); GDAL doc/source/drivers/vector/dgnv8.rst ('Microstation DGN files from Microstation version 8.0 are supported') |
| MicroStation V8i | V8i era (release years not verified) | Format revision 103 or 104 per microstation-dll's table. Revision is written in the file, not the release year. | OpenAEC-Foundation/microstation-dll | microstation-dll README version table ('V8i (rev 103/104)') |
| MicroStation CONNECT Edition and 2023+ (and OpenRoads Designer 2024) | CONNECT and 2023+ (release years not verified); microstation-dll has not seen MicroStation 2023-2025 files without OpenRoads | Format revision 202 per microstation-dll. Unknown higher revisions are read the same way and reported. | OpenAEC-Foundation/microstation-dll | microstation-dll README ('CONNECT and 2023+ (rev 202)'; 'OpenRoads Designer 2024 writes revision 202 like CONNECT') |

**.dgnlib** — design library (named library of DGN resources: levels, text styles, line styles) · OLE/CFB (V8 family); not checked for V7 · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| V8-family DGN library | V8 onward | Not verified. | — | none read; the name only appeared in the search for omni360/dgnlib |

**.cel** — cell library; V8 cell libraries are DGN files with one model per cell; pre-V8 cell libraries keep the .cel extension and convert on attach · V7: ISFF; V8+: OLE/CFB DGN · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| V8 cell library | V8 onward | Same as the V8 DGN revision of the file (the library is a DGN file). | OpenAEC-Foundation/microstation-dll | microstation-dll README ('V8 cell libraries (.cel) open as design files with one model per cell'); WebSearch summary of Bentley's PowerDraft help |

**.i.dgn** — iModel as a read-only DGN file (Bentley's design-file form of the iModel) · OLE/CFB DGN · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| .i.dgn iModel | MicroStation V8i onward (per Bentley help) | Not verified. Per Bentley's help summary, always saved with the .i.dgn extension and read-only. | — | WebSearch summary of Bentley MicroStation help (docs.bentley.com 'Advantages of the iModel') |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [omni360/dgnlib-1.1](https://github.com/omni360/dgnlib-1.1) | read | .dgn | V7 ISFF only. README says V8 is not recognised. | C | MIT · port | 7 | 2014-06-11 | A small MIT V7 reader and the clearest description of the ISFF element stream. Element types it reads are the list to check against Rodeo's V7 import. Same code was copied into GDAL (ogr/ogrsf_frmts/dgn/dgnlib.h). Stale (2014). |
| [omni360/dgnlib](https://github.com/omni360/dgnlib) | read | .dgn | V7 ISFF, earlier version of dgnlib-1.1. | C | none · facts only | 27 | 2014-04-01 | Older copy of the same reader; prefer dgnlib-1.1 or GDAL's copy. No licence on GitHub. Stale (2014). |
| [OSGeo/gdal](https://github.com/OSGeo/gdal) | read+write | .dgn .dgnlib | V7 ISFF: read and write (dgnlib copy in ogr/ogrsf_frmts/dgn; seed_2d.dgn and seed_3d.dgn seeds). V8 (MicroStation 8.0 onward): driver DGNv8, read and write, built against the Open Design Alliance Teigha library (closed). | C++ | MIT (from LICENSE) · port | 6194 | 2026-12-05 | The V7 reader and writer are the most used open implementation. The GDAL driver's supported element list is a checklist for V7. The V8 path shows which elements Teigha reads, but Teigha is closed, so take the list, not the code. GDAL is MIT/X. Only V7 is in-tree; V8 needs Teigha at build time. Active (pushed 2026-12-05). |
| [OpenAEC-Foundation/microstation-dll](https://github.com/OpenAEC-Foundation/microstation-dll) | read | .dgn .cel .i.dgn | V7 2D and 3D; V8 2004 (rev 5); V8i (rev 103/104); CONNECT and 2023+ (rev 202). Ticked 'read and tested' for V7 and V8 2004 and V8i per its table; CONNECT and 2023+ partly. Cell libraries open as design files. | Rust (C ABI dgn.dll/libdgn.so) | LGPL-3.0 (from LICENSE) · port | 0 | 2026-11-24 | The only open reader that names revision numbers per MicroStation generation (103/104, 202) and covers V8 through to 2023+. Its element coverage table (cells, shared cells, B-splines, meshes, Parasolid counted but not read) is the list to compare with Rodeo's DGN plans. Pre-alpha. Licence not recognised by GitHub (NOASSERTION): read LICENSE.md before reusing any code. Pushed 2026-11-24. Its clean-room spec is not in the repo. |
| [dgreen52/dgn-v7-toolchain](https://github.com/dgreen52/dgn-v7-toolchain) | read+write | .dgn | MicroStation V7 design files only (README: 'MicroStation DGN v7 files'). | Python (uses GDAL) | MIT · port | 0 | 2026-07-29 | A scripted V7 round trip (extract to JSON, rebuild) that shows which element fields a V7 writer must set to produce a valid file. MIT. Pushed 2026-07-29. Writes V7 only. |
| [peeveen/tika-dgn-detector](https://github.com/peeveen/tika-dgn-detector) | metadata/preview | .dgn | Detects V7 and V8 DGN drawings by signature. | Java | none · facts only | 0 | 2022-04-23 | A signature test for V7 vs V8 in one place, for file-type detection on drop. No licence on GitHub. 2022. |
| [barisariburnu/vb-dgn-element-extractor](https://github.com/barisariburnu/vb-dgn-element-extractor) | read | .dgn | Not stated. | VBA, Python | GPL-3.0 · port | 3 | 2025-10-30 | Element-level extraction example; facts only unless its approach is confirmed. GPL-3.0. Last push 2025-10. |

Closed SDKs (context only, nothing to ship): [MicroStation DGN library / MDL and .NET API](https://www.bentley.com/) (Needs MicroStation installed. Not checked for its file-read interface.).

**Gaps:** No open reader for .i.dgn iModels or for MicroStation 2023-2025 files saved without OpenRoads (microstation-dll says not seen). Parasolid smart solids are counted but not read by microstation-dll. Dimensions, multi-line and tag elements are missing in microstation-dll for V7 and V8 (its table). No open source covers OpenBuildings-specific objects or AECOsim files beyond DGN. Revision numbers beyond 202 are not documented. The DGN library (.dgnlib) V7 form is not verified.

<sub>Searched: microstation dgn, dgn, dgnlib, libdgn, microstation v8 cell, .cel cell library .i.dgn (web), MicroStation .dgn V7 V8 V8i CONNECT revision (web), GDAL dgn driver tree</sub>

## iTwin iModel (.bim)

_Bentley Systems (iTwin platform) · active_

**.bim** — iModel: a SQLite database with BIS and EC tables (ECDb profile) holding the model · SQLite (BeSQLite profile) · spec: partial: the profile source in https://github.com/iTwin/imodel-native (iModelCore/BeSQLite, iModelCore/ECDb) and ECSQL docs (closed-doc)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BeSQLite profile versions | iTwin.js / imodeljs series | A property in the be_Prop table named ProfileVersion, stored as JSON. Upgrader steps for files older than 3.1.0.2. | iTwin/imodel-native | https://github.com/iTwin/imodel-native iModelCore/BeSQLite/BeSQLiteProfileManager.cpp (ReadProfileVersion, AssignProfileVersion, GetUpgraderSequence) |
| ECDb profile versions 4.0.0.x | iTwin.js series (4.0.0.1 onward) | The same ProfileVersion property on the ECDb profile; ProfileManager upgrades from 4.0.0.1 through 4.0.0.5 by version comparison. | iTwin/imodel-native | https://github.com/iTwin/imodel-native iModelCore/ECDb/ECDb/ProfileManager.cpp (versionBeforeUpgrade < ProfileVersion(4, 0, 0, N)) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [iTwin/imodel-native](https://github.com/iTwin/imodel-native) | read+write | .bim | ECDb profile upgraders from 4.0.0.1 to 4.0.0.5; BeSQLite profile upgrade from 3.1.0.2. Reads and writes iModel files through BeSQLite and ECDb. | C++ (N-API addon) | Apache-2.0 · port | 26 | 2026-12-04 | Tells the profile version a .bim carries, so a reader can tell a file it can open from one it must refuse. The schema-level BIS tables are the data Rodeo would map. Apache-2.0. Pushed 2026-12-04. Only C++ source; it is the engine behind itwinjs-core. |
| [iTwin/itwinjs-core](https://github.com/iTwin/itwinjs-core) | read+write | .bim | TypeScript API over the native engine: ECDb.ts and docs/learning/ECDbMeta.ecschema.md. Same profile versions as imodel-native. | TypeScript | MIT · port | 744 | 2026-12-05 | The ECDb meta-schema doc is a readable description of the EC tables; use it to read the .bim schema, not the code. MIT. Pushed 2026-12-05. |

**Gaps:** No open reader of .bim outside the iTwin engine found (a plain sqlite3 open works, per WebSearch, but the data needs the BIS and EC meaning). No public per-release table of ProfileVersion values; only the upgrader steps in source. Not checked for the .bim files written by iTwin Design Review or other Bentley apps.

<sub>Searched: imodel-native, itwin bim, imodel sqlite, iTwin iModel .bim file SQLite format open source reader python (web)</sub>

## Solibri

_Solibri (Nemetschek) · active_

**.smc, .smct** — .smc = Solibri model (native project of geometry from one or more imported sources); .smct = trial-version model, open only on the registered machine or with a licence after the trial · proprietary (not documented) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SMC model files | not mapped | Not verified. A forum error message quotes the string '25 6 0 68' for a read error, which may be a Solibri version; not confirmed. | — | WebSearch summaries of help.solibri.com and society.solibri.com (no format spec found) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Solibri/api-examples](https://github.com/Solibri/api-examples) | add-on | .smc | Not a format reader; calls Solibri's own API. | various | MIT · port | 23 | 2026-11-18 | Nothing to port for the file format; only shows the API surface. MIT. Pushed 2026-11-18. |
| [EdvardGK/solibri-toolkit](https://github.com/EdvardGK/solibri-toolkit) | add-on | .smc | Not a format reader. Drives Solibri through its REST service and a superuser SDK plugin. | Python | none · facts only | 2 | 2026-10-27 | Not useful for the file format. No licence on GitHub. Pushed 2026-10-27. |

Closed SDKs (context only, nothing to ship): [Solibri Developer Platform / APIs](https://github.com/Solibri/api-examples) (The API examples are MIT, but they need Solibri and its licence.).

**Gaps:** No open reader or spec for .smc or .smct. Solibri's own help says it does not export SMC to other formats; IFC is the usual source. Nothing found that reads the file bytes.

<sub>Searched: solibri smc, solibri, Solibri .smc file format (web)</sub>

## Advance Steel

_Autodesk · active_

**.dwg, .mdf** — .dwg = Advance Steel model (DWG with Advance Steel objects); .mdf = companion SQL Server database with the same name (bills of material, preferred sizes, project data) · DWG (AutoCAD) plus SQL Server MDF · spec: closed (Advance Steel's object data and MDF schema are not published; the DWG container is not covered by the sources read)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Advance Steel 2024 onward | 2024-2027 | SQL version of the MDF changed in 2024; the upgrade creates a '_backup' database, and a project saved in 2024 cannot be opened by older versions. | — | https://help.autodesk.com/cloudhelp/2026/ENU/AdvSteel-GetStarted/files/GUID-25AEAD93-535F-4EB9-849E-D1C1077B4AE8.htm (Model Database Upgrade, via WebSearch) |
| Advance Steel pre-2024 | earlier | MDF compatibility level 120 (SQL Server 2014) or 130 (2016), per a user forum thread. | — | https://forums.autodesk.com/t5/advance-steel-forum/do-mdf-file-have-versions-how-can-i-know-that-what-precautions/m-p/10411340 (WebSearch summary) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [DynamoDS/Dynamo-Advance-Steel](https://github.com/DynamoDS/Dynamo-Advance-Steel) | add-on | .dwg | Not verified. | C# | Apache-2.0 · port | 19 | 2026-06-24 | Not a file reader; shows which Advance Steel objects are exposed to scripting. Apache-2.0. Pushed 2026-06-24. |
| [redmeros/dbswitcher](https://github.com/redmeros/dbswitcher) | add-on | .mdf | Not verified. | unknown | none · facts only | 1 | 2026-11-12 | Possibly points an Advance Steel project at another MDF; facts only if it is confirmed. No licence. Pushed 2026-11-12. |
| [meistro57/Advance_Catalog_Studio](https://github.com/meistro57/Advance_Catalog_Studio) | add-on | .mdf | Not verified. | unknown | MIT · port | 2 | 2026-11-19 | Would show the catalog tables inside the MDF if it reads them directly; not verified. MIT. Pushed 2026-11-19. |

Closed SDKs (context only, nothing to ship): [Advance Steel API (.NET)](https://www.autodesk.com/products/advance-steel) (Needs Advance Steel running; not checked in detail.).

**Gaps:** No open reader for Advance Steel .dwg object data or for the .mdf model database by release. The search found only scripting and API add-ons. Advance Steel's SQL Server version per release is not published in the sources read.

<sub>Searched: advance steel, advance steel native file format extension .dwg database version (web), advance steel repos (gh search)</sub>

## IFC (openBIM standard)

_buildingSMART International · active (IFC4.3 ADD2 current; IFC5 in development)_

**.ifc** — building model exchange (STEP Part 21 text, ISO 10303-21) · text (STEP SPF) · spec: published: https://github.com/buildingSMART/IFC4.x-development (IFC4.x EXPRESS); IFC4.3 docs https://ifc43-docs.standards.buildingsmart.org

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IFC2X3 (TC1) | 2007 onward | HEADER FILE_SCHEMA(('IFC2X3')) (PRONOM identifies IFC2x3 this way). | IfcOpenShell/IfcOpenShell, xBimTeam/XbimEssentials, ThatOpen/engine_web-ifc | IfcOpenShell src/ifcopenshell-python (Schemas via express rules); XbimEssentials Schemas/IFC2X3_TC1.exp; engine_web-ifc src/schema-generator/IFC2X3.exp; WebSearch on the FILE_SCHEMA header |
| IFC4 (ADD2 TC1) | 2017 onward | HEADER FILE_SCHEMA(('IFC4')). | IfcOpenShell/IfcOpenShell, xBimTeam/XbimEssentials, ThatOpen/engine_web-ifc | XbimEssentials Schemas/IFC4_ADD2.exp, IFC4.exp; engine_web-ifc src/schema-generator/IFC4.exp; WebSearch (FILE_SCHEMA header) |
| IFC4X3 (ADD2) | IFC4X3 ADD2 in the 2024-2026 era; buildingSMART's docs label IFC 4.3.2.20241204 (ADD2) as under development | HEADER FILE_SCHEMA(('IFC4X3_ADD2')); the EXPRESS name is 'SCHEMA IFC4X3_ADD2;'. | IfcOpenShell/IfcOpenShell, xBimTeam/XbimEssentials, ThatOpen/engine_web-ifc | XbimEssentials Schemas/IFC4X3_ADD2.exp; IfcOpenShell src/ifcopenshell-python/ifcopenshell/express/rules/IFC4X3_ADD2.py; engine_web-ifc src/schema-generator/IFC4X3.exp; WebSearch (ifc43-docs) |
| IFC4X1 and IFC4X2 (withdrawn) | 2018-2019 (withdrawn) | HEADER FILE_SCHEMA(('IFC4X1')) and related; not in the current release list. | xBimTeam/XbimEssentials, IfcOpenShell/IfcOpenShell | XbimEssentials Schemas/IFC4x1_FINAL.exp; Rodeo VERSIONS.md lists IFC 4.1 and 4.2 as withdrawn |

**.ifcxml, .ifcXML** — IFC in XML (ISO 10303-28) · XML · spec: published: buildingSMART IFC XML schema (same IFC4.x-development repo)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IFC-XML for IFC2X3 and IFC4 | per schema | XML root element per schema; not verified. | IfcOpenShell/IfcOpenShell | WebSearch (IFC encodings); IfcOpenShell support not verified |

**.ifczip** — IFC in ZIP: an embedded .ifc (SPF) or .ifcXML file · zip · spec: published: as for IFC-SPF and IFC-XML

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IFC-ZIP | per schema | A zip whose member is an IFC-SPF or IFC-XML file; not verified beyond the encoding description. | — | WebSearch summary of IFC encodings (secondary source) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [IfcOpenShell/IfcOpenShell](https://github.com/IfcOpenShell/IfcOpenShell) | read+write | .ifc .ifcxml .ifczip | Schemas in the repo: IFC2X3 (TC1), IFC4 (ADD1, ADD2), IFC4X1, IFC4X3 (RC1-RC4, TC1, ADD1, ADD2) with rules per schema. Also ships reference libraries and property-set templates per schema (Pset_IFC2X3, Pset_IFC4X3, Pset_IFC4_ADD2). | C++ and Python | LGPL-3.0 · port | 3024 | 2026-12-05 | Reference parser and geometry engine with the most schema versions in one place (IFC2X3 through IFC4X3). Its express rules files and per-schema entity lists are the best source for which entities exist in each version, and the IDS checker lives in the same monorepo (src/ifctester). LGPL-3.0 (cannot copy into Rodeo unless the licence allows; read for facts or use as a dependency). Pushed 2026-12-05. 3,023 stars. |
| [ThatOpen/engine_web-ifc](https://github.com/ThatOpen/engine_web-ifc) | read+write | .ifc | IFC2X3, IFC4, IFC4X3 schemas compiled from src/schema-generator (IFC2X3.exp, IFC4.exp, IFC4X3.exp); src/cpp/web-ifc/schema has the IfcSchemaManager for those. | C++ compiled to WebAssembly (JS API) | MPL-2.0 · port | 1115 | 2026-12-04 | Already the IFC reader Rodeo uses (web-ifc). Its schema-generator inputs cover the three versions Rodeo imports; check its schema-names.h for the STEP header name handling. MPL-2.0 (file-level copyleft, can be bundled). Pushed 2026-12-04. Rodeo already uses it. |
| [xBimTeam/XbimEssentials](https://github.com/xBimTeam/XbimEssentials) | read+write | .ifc | Schemas folder: IFC2X3_TC1, IFC4, IFC4_ADD1, IFC4_ADD2, IFC4X1_FINAL, IFC4X3_ADD1, IFC4X3_ADD2, IFC4x3_RC1, IFC4x3_RC2, IfcAlignmentExtension (repo tree). | C# | CDDL-1.0 (from LICENSE) · check | 586 | 2026-12-04 | Another EXPRESS schema set to cross-check entity lists; its IfcAlignmentExtension.exp is the only one found for the road/alignment extension. Licence reported as NOASSERTION; check LICENSE before copying. Pushed 2026-12-04. |
| [ifcquery/ifcplusplus](https://github.com/ifcquery/ifcplusplus) | read+write | .ifc | Not verified in its README (which says the project is no longer developed). | C++ | MIT · port | 664 | 2026-10-26 | Older C++ reader with generated classes per schema; a comparison for entity coverage. MIT. Pushed 2026-10-26. Inactive per its README; points to xeoIFC as the successor (not checked). |
| [LTplus-AG/ifc-lite](https://github.com/LTplus-AG/ifc-lite) | read+write | .ifc | Not verified beyond its README (parse, view, query, edit, validate, export). The schema files were not checked. | Rust (WASM) and TypeScript | MPL-2.0 · port | 506 | 2026-12-05 | A recent Rust/WASM IFC reader that also validates; compare its validation rules with IDS checks. MPL-2.0. Pushed 2026-12-05. |
| [buildingSMART/IFC4.x-development](https://github.com/buildingSMART/IFC4.x-development) | spec/notes | .ifc | IFC4.x EXPRESS schema development (IFC4.3 ADD2 in the current docs). | EXPRESS | CC-BY (from LICENSE) · facts; docs with credit | 246 | 2026-12-04 | The schema source of truth for IFC4.x entities, read by every parser above. buildingSMART licence (NOASSERTION). Pushed 2026-12-04. |
| [buildingSMART/IFC5-development](https://github.com/buildingSMART/IFC5-development) | spec/notes | .ifc | IFC5 (next generation) in development; no reader in this group checked it. | spec | none · facts only | 245 | 2026-09-08 | Watch item: IFC5 is not in the file formats Rodeo has yet. No licence on GitHub. Pushed 2026-09-08. |
| [buildingsmart-community/ifcJSON](https://github.com/buildingsmart-community/ifcJSON) | spec/notes | .ifcjson | IFC.JSON specification (IFC4-era JSON form). | spec | MIT · port | 170 | 2024-04-08 | The JSON encoding of IFC for a web reader, if Rodeo ever needs one. MIT. Pushed 2024-04-08. |
| [Autodesk/revit-ifc](https://github.com/Autodesk/revit-ifc) | write | .ifc | IFC exporter in Revit 2019+ (IFC2x3 and IFC4 files per its releases; not verified here). | C# | none · facts only | 660 | 2026-10-30 | Real IFC files from Autodesk's own exporter, useful as test output and for the category mapping. LGPL-2.0 per README. Listed under Revit too. |

**Gaps:** IFC5 (in development) has no reader in these results. IFC4.1 and 4.2 are withdrawn and have no reader focus. IFC-XML and IFC-ZIP support is not verified for any reader here except by encoding description. Schema-to-release mapping for web-ifc and ifc-lite is not verified.

<sub>Searched: ifc parser, ifc reader, ifcopenshell, web-ifc, xbim, ifc rust, ifc golang (failed: rate limit), ifc4x3 (failed: rate limit, re-run after reset via search), IFC SPF STEP FILE_SCHEMA header (web), IFC2X3 IFC4 IFC4X3 schema versions</sub>

## BCF (BIM Collaboration Format)

_buildingSMART International · active (BCF 3.0 current; BCF-API for web services)_

**.bcf, .bcfzip** — issue and markup exchange: a zip of XML files (markup.bcf per topic, viewpoints .bcfv, optional snapshot images) · zip (BCF-XML) · spec: published: https://github.com/buildingSMART/BCF-XML (Documentation/, Schemas/)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BCF-XML 2.0 and 2.1 | 2.0 earlier, 2.1 then | bcf.version file in the zip with a Version element whose VersionId attribute is 2.1 (or 2.0). | parametricos/BCF.js | buildingSMART/BCF-XML repo tree: Test Cases/v2.0 and Test Cases/v2.1 folders each with bcf.version; BCF.js README ('read and write both BCF 2.1 and 3.0') |
| BCF-XML 3.0 | 3.0 (buildingSMART release_3_0 branch) | bcf.version with <Version VersionId="3.0" ...>, schema location release_3_0/Schemas/version.xsd. | parametricos/BCF.js, buildingSMART/BCF-XML | buildingSMART/BCF-XML Documentation/bcf.version (read directly); Schemas/version.xsd (attribute VersionId, required) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [buildingSMART/BCF-XML](https://github.com/buildingSMART/BCF-XML) | spec/notes | .bcf | BCF-XML 2.0, 2.1 and 3.0 sample test cases (Test Cases/v2.0, v2.1, v3.0) and the XSDs (Schemas/markup.xsd, project.xsd, version.xsd, visinfo.xsd, documents.xsd, extensions.xsd, shared-types.xsd). | XML | CC-BY (from LICENSE) · facts; docs with credit | 264 | 2024-10-21 | Official XSDs and sample .bcf test files for all three BCF-XML versions. Best source for a BCF importer test set. buildingSMART licence (NOASSERTION). Pushed 2026-11-17. |
| [buildingSMART/BCF-API](https://github.com/buildingSMART/BCF-API) | spec/notes |  | Web service API for BCF (REST), not the file format. | spec | CC-BY (from LICENSE) · facts; docs with credit | 242 | 2025-06-16 | Only relevant if Rodeo syncs issues with a BCF server. buildingSMART licence (NOASSERTION). Pushed 2026-11-22. |
| [xBimTeam/XbimBCF](https://github.com/xBimTeam/XbimBCF) | read+write | .bcf | Serialises and deserialises BCF files (BCF 2.1 and 3.0 per xBIM docs; not verified in source). | C# | CDDL-1.0 (from LICENSE) · check | 37 | 2023-05-11 | A second BCF reader to diff against the spec XSDs. NOASSERTION licence. Last push 2023-05. |
| [parametricos/BCF.js](https://github.com/parametricos/BCF.js) | read+write | .bcf | BCF-XML 2.1 and 3.0 (README: 'This fork was made to read and write both BCF 2.1 and 3.0 versions'); import paths @parametricos/bcf-js/2.1 and default 3.0. | JavaScript | MPL-2.0 · port | 34 | 2025-09-08 (archived) | MPL-2.0 JS reader and writer for both 2.1 and 3.0, so it could be ported or bundled. Good for Rodeo's JS side. Archived (per GitHub). Fork of an earlier bcf-js. |
| [teocomi/BCFier](https://github.com/teocomi/BCFier) | read+write | .bcf | Not verified. | C# | GPL-3.0 · port | 126 | 2024-05-24 (archived) | Desktop BCF client; facts only. GPL-3.0. Archived. Points to Speckle. |

**Gaps:** No open reader verified for BCF 2.0 beyond the test-case folder. The BCF-XML 2.0 versus 2.1 markers differ in the bcf.version VersionId only, not verified in readers. BCF-API (web service) is not a file format.

<sub>Searched: bcf reader (failed: rate limit), bcf, BCF-XML (repo), BCF.js, BCFier, BIM Collaboration Format versions (web)</sub>

## IDS (Information Delivery Specification)

_buildingSMART International · active (IDS 1.0)_

**.ids** — XML rule set that states which IFC entities, properties and values a model must have · XML · spec: published: https://github.com/buildingSMART/IDS (Schema/ids.xsd)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IDS 1.0 | IDS 1.0 (release year not verified) | The root ids element with xmlns http://standards.buildingsmart.org/IDS and the schema version attribute 1.0.0 in Schema/ids.xsd. | xBimTeam/Xbim.IDS.Validator, IfcOpenShell/IfcOpenShell | buildingSMART/IDS Schema/ids.xsd (targetNamespace and version="1.0.0", read directly) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [buildingSMART/IDS](https://github.com/buildingSMART/IDS) | spec/notes | .ids | IDS 1.0 (Schema/ids.xsd, version 1.0.0); user manual and implementer docs. | XSD / XML | CC-BY (from LICENSE) · facts; docs with credit | 336 | 2026-11-26 | The schema to validate an IDS file against, and the implementer docs for how checks map to IFC. buildingSMART licence (NOASSERTION). Pushed 2026-11-26. |
| [xBimTeam/Xbim.IDS.Validator](https://github.com/xBimTeam/Xbim.IDS.Validator) | read | .ids .ifc | IDS 1.0, validating IFC and COBie models (per its description). | C# | AGPL-3.0 · port | 17 | 2026-04-10 | An IDS 1.0 checker in code, with its facet logic; the checks Rodeo would run on an IFC export. AGPL-3.0. Pushed 2026-04-10. |
| [IfcOpenShell/IfcOpenShell](https://github.com/IfcOpenShell/IfcOpenShell) | read | .ids | IDS checker (src/ifctester, module ifctester with ids.py, facet.py, reporter.py); IDS version is not stated in what was read. | Python | LGPL-3.0 · port | 3024 | 2026-12-05 | The facet and reporter modules show how IDS specifications map onto IFC entities per schema version. LGPL-3.0 (see IFC entry). |

**Gaps:** Only IDS 1.0 in the sources read. No open tool checked for IDS 1.1 (none found). No separate IDS test-file collection found in this search.

<sub>Searched: ids validator (failed: rate limit), IDS, buildingSMART IDS repo tree</sub>

## COBie (Construction Operations Building information exchange)

_buildingSMART / NBS (standard), xBIM and BIMserver (open tools) · active (COBie 2.4)_

**.xlsx, .xml, .ifc** — facility handover data (assets, spaces, systems) in one of three encodings: spreadsheet, XML, or IFC-based · spreadsheet (xlsx, not verified here), XML, or IFC · spec: published (COBie 2.4 per xBIM docs; standard text not fetched)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| COBie 2.4 | current | Not verified in this pass; the xBIM README names COBie 2.4. | xBimTeam/XbimCobieExpress | xBimTeam/XbimCobieExpress README ('COBieExpress is a .NET library ... for working with COBie2.4') |
| COBie 2.x (earlier) | older | Not verified. | xBimTeam/XbimExchange | xBimTeam/XbimExchange description ('several COBie schemas ... serialisation functions') |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [xBimTeam/XbimCobieExpress](https://github.com/xBimTeam/XbimCobieExpress) | read+write | .xlsx .xml | COBie 2.4 (per README). | C# | CDDL-1.0 (from LICENSE) · check | 14 | 2026-02-13 | A COBie 2.4 data model with serialisers; its entity list is the checklist for a COBie export from an IFC model. NOASSERTION licence. Pushed 2026-02-13. |
| [xBimTeam/XbimExchange](https://github.com/xBimTeam/XbimExchange) | read+write | .xlsx .xml | Several COBie schemas (versions not stated in the description). | C# | CDDL-1.0 (from LICENSE) · check | 47 | 2022-05-09 (archived) | Older COBie schema set; compare with COBieExpress. NOASSERTION. Archived (per GitHub). Last push 2022-05. |
| [opensourceBIM/COBie-plugins](https://github.com/opensourceBIM/COBie-plugins) | read+write | .xlsx .xml | Not verified. | Java | none · facts only | 17 | 2017-01-11 | Facts only, as a BIMserver plugin. No licence on GitHub. Last push 2017-01. |
| [theNBS/COBie-Test-Files](https://github.com/theNBS/COBie-Test-Files) | test-files | .xlsx .ifc | Sample COBie files for the BIM Toolkit verification (versions not listed). | n/a | none · facts only | 5 | 2016-10-10 (archived) | A test set of COBie files to validate an export against. No licence on GitHub. Last push 2016-10. |

**Gaps:** COBie 2.x versions before 2.4 are not checked. The spreadsheet encoding's column layout per version is not verified. No open COBie reader verified in this pass beyond xBIM.

<sub>Searched: cobie, COBie-plugins, xbim cobie</sub>
