# Kernels and neutral formats: Parasolid, ACIS, JT, STEP, IGES, 3D PDF

[← Format sources](README.md)

## Parasolid

_Siemens Digital Industries Software · active_

**.x_t, .x_b, .xmt_txt, .xmt_bin, .x_p, .x_d** — B-rep part transmit files (text .x_t/.xmt_txt, binary .x_b/.xmt_bin; partition .x_p; delta .x_d) · custom text or binary; ASCII header of **PART1; / **PART2; / **PART3; lines ending in **END_OF_HEADER, then a schema-keyed node stream · spec: partial: https://www.q-solid.com/Parasolid_Docs_V35/xt_index.html (third-party mirror of Parasolid XT V35 docs, cited by khoanguyen-3fc/ps-parser and monozukuri-ai/parasolid-kit); XT Format Reference (Oct 2006 PDF, third-party archived copy, cited on Wikipedia's .x_t page)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Transmit files keyed by schema SCH_<modeller>_<effective>[_<base>] | Parasolid builds from roughly 2000s to 2026; each CAD release writes its own build number | GUISE=transmit in the header, then SCH=<key>; binary files have the PS\0\0 magic after END_OF_HEADER and a length-prefixed schema name (xtopen docs/FORMAT.md). Base schema 13006 is the common base for embedded schemas. | monozukuri-ai/parasolid-kit, khoanguyen-3fc/ps-parser, 41Opty41/xtopen, 41Opty41/solidcraft-parasolid | monozukuri-ai/parasolid-kit docs/format-support.md (profiles for SCH_3000000_30000, SCH_1300000_13006, SCH_2700199_26105_13006 ... SCH_3701229_37102_13006, Parasolid 8 to 16 and schema 25001 per its README); 41Opty41/xtopen docs/FORMAT.md section 1 |
| Parasolid schema 13006 (base schema for embedded schemas) | all embedded-schema keys | the SCH_..._13006 base key; khoanguyen-3fc/ps-parser ships assets/sch_13006.s_t as its default base schema (schema 13006) | khoanguyen-3fc/ps-parser, monozukuri-ai/parasolid-kit | khoanguyen-3fc/ps-parser README (default base schema) and parasolid-kit docs/format-support.md |
| Parasolid 26 to 37 keys (SolidWorks 2014 to 2024, Onshape, iCAD, Inventor) | 2014-2024 era exports, by key | exact keys such as SCH_2700199_26105_13006 (SolidWorks), SCH_3701229_37102_13006 (SolidWorks), SCH_3401212_34101_13006 (iCAD); a key with no exact profile is matched by schema family | monozukuri-ai/parasolid-kit | parasolid-kit docs/format-support.md 'Supported profiles' table and 'Schema families' section (a SolidWorks 2024 export carries SCH_3501251_35102_13006) |

**.prt** — Siemens NX part files with an embedded Parasolid B-rep (not the XT file itself) · SPLMSSTR (zlib) or legacy OLE2/CFB holding the Parasolid stream · spec: closed (NX container); XT stream reads as above

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| NX .prt with SPLMSSTR and OLE2/CFB containers | NX releases with Parasolid inside .prt (year range not checked) | SPLMSSTR signature or OLE2 (CFB) header, then the embedded XT stream | 41Opty41/xtopen, 41Opty41/solidcraft-parasolid | 41Opty41/xtopen README ('Siemens NX .prt (SPLMSSTR & legacy OLE2/CFB)') |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [monozukuri-ai/parasolid-kit](https://github.com/monozukuri-ai/parasolid-kit) | read+write | .x_t .x_b | exact transmit keys: Onshape SCH_3000000_30000 and 13006 family, iCAD 34101 and 37102, SolidWorks 26105 to 37102 (SolidWorks 2024 keys), NX and Parasolid 24/26 test keys, Parasolid 8 to 16 and schema 25001 standard keys; schema families derived from exact profiles | Python | MIT · port | 20 | 2026-12-03 | The most complete schema-key catalogue for XT found: which key each modeller writes, and how an unknown key falls back to its family. Good reference for the SCH key parsing in Rodeo's cadmpeg-xt path. MIT, so code can be ported. Active (pushed 2026-12-03). Says it is not a guarantee for every Parasolid version. Schema JSON profiles and a viewer are in the repo. |
| [khoanguyen-3fc/ps-parser](https://github.com/khoanguyen-3fc/ps-parser) | read+write | .x_b | schema-aware: reads XT binary against the base schema 13006 (assets/sch_13006.s_t) and per-node embedded schemas; a file's schema must match the base or parsing aborts | Python | MIT · port | 3 | 2026-07-07 | Shows how embedded schema deltas (form-1 vs form-2 edits) are applied to node layouts. Logic to compare against cadmpeg-xt, which Rodeo already uses for Vectorworks bodies. MIT. Binary .x_b only, no text .x_t. Active (pushed 2026-07-07). |
| [41Opty41/xtopen](https://github.com/41Opty41/xtopen) | read+write | .x_b .x_t .x_p .x_d .prt | Form-1 and Form-2 binary, text, partition, delta PMARK streams; built-in schema from public XT documentation; NX .prt via SPLMSSTR and OLE2/CFB; STEP AP214/AP242 export | Python | MIT · port | 1 | 2026-11-27 | The clearest written description of the XT framing (header keys, 4-part SCH_a_b_c with max_node, length-prefixed names, form-1 vs form-2 edits) and a STEP AP214/242 writer for the solids. Useful as a second reference for Rodeo's cadmpeg-xt path. MIT. Clean-room, pushed 2026-11-27, one star. Has a FreeCAD macro (freecad/ImportParasolid.FCMacro). |
| [41Opty41/solidcraft-parasolid](https://github.com/41Opty41/solidcraft-parasolid) | read+write | .x_b .x_t .x_p .xmt_txt .xmt_bin .prt | same XT coverage as xtopen (pure-Rust port), with NX .prt; writes .x_b and .x_t | Rust | Apache-2.0 (from LICENSE) · port | 0 | 2026-12-02 | A WebAssembly Rust XT reader and writer with tests on real parts, and a note on coplanar face merging for export. Only the code's facts can be learned: the licence is not stated (NOASSERTION). Pushed 2026-12-02, 0 stars. Licence not stated, so facts only. |
| [akiselev/xt-parser](https://github.com/akiselev/xt-parser) | spec/notes | .x_t .x_b | WIP alpha Rust parser; repo ships xt-reference.md, a manual-style reference for XT logical layout, schema, embedded schemas and field types | Rust | none · facts only | 0 | 2026-10-22 | A reference document in Markdown to check field types and embedded schema rules against. Facts only if its licence stays unstated. No licence (none). Created 2026-10. The xt-reference.md text was not read in full. |
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read | .x_t .x_b .sldprt .ipt .prt .f3d .FCStd | Parasolid bodies read as the XT reader vendored by Rodeo (web/vendor/cadmpeg-xt); coverage by key not checked here | Rust | Apache-2.0 · port | 390 | 2026-12-05 | Rodeo already ships its XT reader. The repo adds the source for updates and for the schema coverage Rodeo gets from its vendored copy. Apache-2.0, so code can be bundled. Active (pushed 2026-12-05, 390 stars). The main repo for Parasolid already used in Rodeo. |
| [djbarrow/freecad_solidworks_plugin](https://github.com/djbarrow/freecad_solidworks_plugin) | add-on | .x_t .x_b .SLDPRT .SLDASM | not checked against schema keys | Python | LGPL-2.1 · port | 28 | 2026-11-24 | Limited: it is a FreeCAD add-on. Worth checking only for which library it calls for Parasolid. Active (pushed 2026-11-24). Only the description was read, not the code. |
| [deGravity/verisolid](https://github.com/deGravity/verisolid) | spec/notes | .x_t .x_b | not checked | C++ | none · facts only | 5 | 2022-08-25 | A checker of Parasolid topology, which could help test Rodeo's XT reader against a second reader. No licence; last push 2022. Not read in detail. |
| [Arshak1988/CAD_converter](https://github.com/Arshak1988/CAD_converter) | read+write | .x_t .step | not checked | C++ | none · facts only | 3 | 2026-09-08 | Minor: a second .x_t to STEP path to compare against cadmpeg-xt's output. No licence; pushed 2026-09-08, 3 stars. Not read in detail. |

Closed SDKs (context only, nothing to ship): Parasolid SDK (Siemens) (commercial licensed kernel; akiselev/parasolid-rs wraps its C API (licence needed); the vendor page was not checked).

**Gaps:** The official Siemens XT Format Reference was not reached: the only copies found are a third-party archive (Oct 2006) and the q-solid.com V35 mirror, and no page on Siemens' own site showed up. Most open readers cover only the schemas their authors had samples for, so XT versions between about 2006 and the 2026 builds are not fully covered. Parasolid 9 to 12 and the pre-2000 text forms are not covered by any repo found. Text .x_t gets less coverage than binary .x_b across the repos.

<sub>Searched: parasolid, x_t parser, parasolid xt, parasolid xt file, parasolid-rs, Parasolid XT Format Reference, xt-reference, SCH_ schema key, solidworks parasolid import, sldprt parser</sub>

## ACIS

_Spatial (Dassault Systemes) · active (Spatial ACIS SDK; newer versions use a modified SAT that is not public)_

**.sat, .sab, .asat, .asab, .smb, .smbh** — B-rep solid model: .sat/.asat text, .sab/.asab binary (the .asat/.asab forms and .smb/.smbh are named in the brief; not checked here) · text records (SAT) or tagged binary records (SAB); binary starts with a 15-byte ACIS BinaryFile signature · spec: partial: the SAT save-file specification for ACIS 7.0 (2001-era; copy seen only on Scribd and a CSDN translation, not an official Spatial page); newer SAT versions are not public per Wikipedia's ACIS article

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SAT/SAB 4.0 to 7.0 (ACIS 4.0 to 7.0+) | ACIS 4.0 to 7.0 era, about 1990s-2000s; used in DXF/DWG ACDSDATA for older files | first header number is the encoded version (400 to 700; 100 x major + minor per the Spatial-derived document); from version 700 each record has an id and a pattern pointer, and edges carry parameters and convexity (per Rodeo's acis.ts comments) | mozman/ezdxf | web/packages/acis/src/read.ts lines 1-29 (field order from version 700 'as ezdxf reads them'); VERSIONS.md ACIS 1.5 to 7.0 = 400 to 700 |
| SAT/SAB 'R8 and newer' (version 20800 and up) | ACIS R8 onward, many years | first header number 20800 or higher; SAB files begin with the 15-byte ACIS BinaryFile signature | — | Rodeo docs/VERSIONS.md (ACIS R8 and newer, 20800 and up); no open repo found that reads these headers |
| Newest SAT numbering (21800 and up; Spatial 2026 release) | ACIS 21 and later (not checked against Spatial's own release notes) | unverified: a parser library lists 21800 for ACIS 21.0+; Spatial's glossary lists ACIS 2026 1.0 as version 36.0, which does not match the 21800 scheme | — | WebSearch results (acadrust docs.rs parser; Spatial glossary) - the two numbering schemes conflict and were not resolved |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [jmplonka/InventorLoader](https://github.com/jmplonka/InventorLoader) | read | .sat .sab .smb | SAT text and SAB binary across ACIS versions, plus Autodesk ShapeManager (ASM) as embedded in Inventor .ipt, Fusion .f3d and DXF 3D solids; version gates in Acis.py (getVersion() > 4.0 / 10.0 / 15.0, isASM(), getAsmMajor()) | Python | GPL-2.0 · facts (port only if "or later") | 172 | 2024-12-17 | The only open reader of SAB and of Autodesk's ASM variant (Inventor, Fusion, AutoCAD 3D solids): its tag table and version gates are a cross-check for Rodeo's acis.ts on binary and ASM data. GPL-2.0 per GitHub, so learn the format from it unless its files say 'or later'. Added by the planner: the mcad-native group lists it under Inventor and Fusion. |
| [mozman/ezdxf](https://github.com/mozman/ezdxf) | read | .sat .sab | SAT field order from version 700 on (id and pattern pointer per record; edge parameters and convexity); earlier versions not checked in the repo | Python | MIT · port | 1563 | 2026-12-05 | The SAT/SAB field-order notes Rodeo's own reader follows come from here; MIT means code can be ported if a gap needs it. Active (pushed 2026-12-05, 1563 stars). Its ACIS code is in the DXF entity parsers, not the README. |
| [bezierC0/SatModelViewer](https://github.com/bezierC0/SatModelViewer) | read | .sat | not checked (loads SAT through the Spatial SDK, so the reader is closed) | C++ | custom · check | 1 | 2025-08-14 | Context only: a viewer sample that needs the SDK, so nothing to copy beyond the viewer layout. Facts only. Pushed 2025-08-14. Commercial SDK required; NOASSERTION licence. |

Closed SDKs (context only, nothing to ship): [Spatial ACIS SDK](https://www.spatial.com/) (commercial; bezierC0/SatModelViewer is an MFC sample built on it and states that a licence is needed).

**Gaps:** Nothing open reads the ASAT/ASAB or SMB/SMBH containers on their own, and no open reader states support for the newest ACIS releases (2021 on). The Spatial SAT specification isn't public past old versions.

<sub>Searched: acis, sat sab, sat parser, acis sat, sab acis, spatial acis, sab file reader, asat sab, smb solid modeling kernel, ACIS solid modeler file, 3d sat file, dwg acis, sat to step, ACIS SAT file format version history, SAT header version</sub>

## JT

_Siemens Digital Industries Software · active (ISO 14306 is the standard; 14306-3 Version 2 published June 2025)_

**.jt** — 3D visualisation and PMI data: a JT file holds tessellated geometry and product structure (the brief's 'JT 8.x, 9.x, 10.x' lines) · custom binary: a file header with the version as ASCII text, a table of contents, then data segments (compressed with zlib/lzma in JT 10) · spec: published: Siemens JT v10 file format reference rev B (https://www.plm.automation.siemens.com/en_us/Images/JT-v10-file-format-reference-rev-B_tcm1023-233786.pdf); JT-V10.5 Format Description (cited in bitbybit3d/dxjt_toolkit); JT-v8.1 and JT-v95 references (cited there). ISO 14306 itself is paid (ISO 14306:2012 = JT 9.5; ISO 14306:2017 = JT 10.5 Rev-A; ISO 14306-3:2025 = Version 2)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| JT 8.0 and 8.1 | Siemens JT 8 era, about 2006-2010 | file header 'Version 8.x' in ASCII at the start (header layout in the JT 8.1 reference; byte layout not verified here) | bitbybit3d/dxjt_toolkit, ian-wigley/JT-Reader | bitbybit3d/dxjt_toolkit README ('read a JT file (JT 8.0 - JT 10.5 format)', 'write to a JT file (saved as JT 8.1 format)'); ian-wigley/JT-Reader README ('partial implementations of the reader at version 8.1') |
| JT 9.5 | about 2010-2015 | file header 'Version 9.5' (per the JT 9.5 reference cited by dxjt_toolkit; not checked) | bitbybit3d/dxjt_toolkit, cbsghost/oce-jt | dxjt_toolkit README reference list (JT-v95_File_Format_Reference_Rev-D.pdf); ISO 14306:2012 is based on JT 9.5 per the ISO preview |
| JT 10.0 and 10.5 | about 2015-2026 | file header 'Version 10.x' ASCII; JT 10 uses Move-to-Front decoding (fixed in dxjt_toolkit 2023/06/15), 10.5 is the ISO 14306:2017 basis | bitbybit3d/dxjt_toolkit | dxjt_toolkit README change log ('fix the Move-to-Front decodec problem in JT 10 version', '2023/06/15') and reference list (JT-V10.5 Format Description) |
| JT Version 2 (ISO 14306-3:2025) | not checked | not checked | — | WebSearch: ISO 14306-3:2025 'Part 3: Version 2' listed on iteh.ai standards catalogue; no open reader found for it |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [bitbybit3d/dxjt_toolkit](https://github.com/bitbybit3d/dxjt_toolkit) | closed binary (no source) | .jt | reads JT 8.0 to JT 10.5; writes JT 8.1; JT 10 Move-to-Front decoder fixed 2023 | HTML | closed binary (from LICENSE) · facts only | 33 | 2026-10-14 | Not open source: its LICENSE says it ships as a prebuilt DLL with no source. Its README's list of JT versions (8.0 to 10.5) is a fact worth having; nothing can be ported. Active (pushed 2026-10-14). Code tree is C++ with OSG plug-in; the language field shows HTML because of the README-led repo. Planner check 2026-12-05: LICENSE reads "distributed as closed-source prebuilt binary (DLL)". |
| [cbsghost/oce-jt](https://github.com/cbsghost/oce-jt) | read | .jt | JT reader forked from OCCT's jt.git; the README names no version (not checked in the source) | C++ | GPL-2.0 · facts (port only if "or later") | 28 | 2019-08-04 | Facts and structure of OCCT's JT reader. GPL-2.0, so facts only, nothing copied. Last push 2019-08-04. Old fork. |
| [Open-Cascade-SAS/JT-Assistant](https://github.com/Open-Cascade-SAS/JT-Assistant) | read | .jt | not checked (README returned 404 through the readme endpoint) | C++ | GPL-2.0 · facts (port only if "or later") | 2 | 2025-01-28 | The publisher's own version of the JT reader; GPL-2.0, facts only. Pushed 2025-01-28. Only the description was read. |
| [ian-wigley/JT-Reader](https://github.com/ian-wigley/JT-Reader) | read | .jt | JT 8.1 only (partial implementation, per README) | C# | MIT · port | 1 | 2026-04-02 | A small JT 8.1 reader (MIT) to compare a header and segment layout against; partial, so it cannot be relied on for 9.5 or 10. Pushed 2026-04-02, 1 star. Partial. |
| [0x-jerry/jt_reader](https://github.com/0x-jerry/jt_reader) | read | .jt | not checked | Rust | none · facts only | 0 | 2026-02-12 | Possibly a Rust JT reader to compare with truck-stepio's approach; not read. No licence; pushed 2026-02-12. Not read. |
| [Kaicom-Solution/jt-reader](https://github.com/Kaicom-Solution/jt-reader) | read | .jt | not checked | C++ | none · facts only | 0 | 2026-02-02 | Minor: a manual binary reader, could confirm header offsets. No licence; pushed 2026-02-02. Not read. |
| [KhakiSalad/jtReader](https://github.com/KhakiSalad/jtReader) | read | .jt | not checked | Python | none · facts only | 0 | 2025-12-02 | Minor. No licence; pushed 2025-12-02. Not read. |

Closed SDKs (context only, nothing to ship): [Siemens JT Open toolkit](https://www.plm.automation.siemens.com/) (not searched for in this pass; name only).

**Gaps:** JT 10.x sub-versions below 10.5 and JT Version 2 (ISO 14306-3:2025) have no reader found. Writers for JT 9.x and 10.x are absent (dxjt_toolkit writes only 8.1). Byte-level header layouts were not verified from the Siemens PDFs in this pass (the PDFs were located but not opened).

<sub>Searched: jt file format, jt reader, jt format, jt 3d, jt file viewer, ISO 14306, JT-V10.5 format, Siemens JT file format reference, dxjt</sub>

## STEP (ISO 10303)

_ISO TC 184 (standard); implemented by many CAD apps · active_

**.stp, .step, .stpz, .stpx** — exchange of B-rep, product structure and PMI in STEP Part 21 text (.stp/.step), zipped (.stpz) and XML (.stpx, Part 28) · ISO 10303-21 clear-text (ASCII) exchange structure; .stpz is zipped Part 21; .stpx is XML · spec: closed: ISO 10303 parts are paid. Free schemas and the STEP library at the NIST STEP repository and CAx-IF test-file library are the usual open references (not reached in this pass)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AP203 (configuration controlled 3D design, 1994 and 2011 editions) | about 1994 onward | FILE_SCHEMA(('CONFIG_CONTROL_DESIGN ...')) in the header; first line ISO-10303-21; | stepcode/stepcode, fougue/mayo, ricosjp/ruststep | fougue/mayo README (AP203, 214, 242 import and export); ricosjp/ruststep README ('AP203 is most famous one in CAD') |
| AP214 (automotive design) | about 1998 onward | FILE_SCHEMA(('AUTOMOTIVE_DESIGN ...')) in the header | stepcode/stepcode, fougue/mayo | fougue/mayo README (AP214); stepcode NEWS lists its schemas |
| AP242 (managed model-based 3D engineering, editions 1 to 4) | about 2014 onward | FILE_SCHEMA with an AP242 MIM name (edition-specific string; edition-by-edition marker not verified here) | stepcode/stepcode, fougue/mayo, 41Opty41/xtopen | fougue/mayo README (AP242); stepcode NEWS 'update AP209, 210e3, 242, IFC2'; xtopen README (AP242 export) |
| Other schemas stepcode regenerates (AP209, AP210e3, AP219, AP238, IFC2, PDM) | not checked | schema name in FILE_SCHEMA | stepcode/stepcode | stepcode NEWS ('Add AP219, AP238, PDM schema, AP203a1') |

**.stpx** — STEP Part 28 XML form · XML · spec: closed (ISO 10303-28)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ISO 10303-28 XML | not checked | XML root element (not checked) | — | gap: no XML STEP reader found in this pass |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [stepcode/stepcode](https://github.com/stepcode/stepcode) | read+write | .stp .step | generates readers and writers from EXPRESS schemas: AP203, AP203a1, AP209, AP210e3, AP214, AP219, AP238, AP242, IFC2, PDM (per NEWS) | C | BSD (from LICENSE) · port | 544 | 2026-09-28 | The reference Part 21 and EXPRESS toolchain. Facts only (licence NOASSERTION; check COPYING before any port). Useful as the schema reference for AP242 entity names. Active (pushed 2026-09-28). A successor to NIST's SCL. |
| [LaurentBauer/SCView](https://github.com/LaurentBauer/SCView) | read | .stp .step | Express-G viewer built on STEPcode; versions not stated | C++ | none · facts only | 46 | 2022-12-22 | Limited: a schema viewer, not a B-rep reader. Last push 2022-12. No licence. |
| [usnistgov/STP2OWL](https://github.com/usnistgov/STP2OWL) | read+write | .stp .step | STEP to OWL translation; AP coverage not checked | C++ | custom · check | 28 | 2022-07-27 | Not useful for geometry; a semantic mapping reference. NIST, last push 2022-07. Licence NOASSERTION. |
| [usnistgov/STP2X3D](https://github.com/usnistgov/STP2X3D) | write | .stp .step .x3d | STEP to X3D; AP coverage not checked | C++ | custom · check | 100 | 2026-10-15 | A STEP tessellation to X3D reference, useful for the X3D entry. NIST, pushed 2026-10-15. Licence NOASSERTION. |
| [41Opty41/xtopen](https://github.com/41Opty41/xtopen) | write | .stp .step | native STEP AP214 and AP242 export of Parasolid solids (planes, cylinders, cones, spheres, tori, extruded/revolved/offset surfaces, NURBS) | Python | MIT · port | 1 | 2026-11-27 | An open STEP AP214/AP242 writer for B-rep surfaces, a comparison point for Rodeo's STEP export. MIT. Same repo as the Parasolid entry. |
| [ricosjp/ruststep](https://github.com/ricosjp/ruststep) | read+write | .stp .step | AP203 named in README; AP214/AP242 coverage not checked | Rust | Apache-2.0 · port | 178 | 2025-03-19 | Rust STEP reader used by truck. Apache-2.0, so code can be ported if Rodeo ever goes native Rust. Last push 2025-03-19. Ruststep is the base of truck's STEP I/O. |
| [virtualritz/step-p21](https://github.com/virtualritz/step-p21) | read+write | .stp .step | ISO 10303-21 reader and writer; the README names AP203, AP214 and AP242 vocabulary | Rust | Apache-2.0 · port | 1 | 2026-08-18 | A maintained Part 21 parser with defect fixes written down; Apache-2.0. Pushed 2026-08-18, 1 star. |
| [ricosjp/truck](https://github.com/ricosjp/truck) | read+write | .stp .step | truck-stepio crate reads and writes STEP; AP coverage not checked | Rust | Apache-2.0 · port | 1708 | 2026-11-29 | A B-rep kernel that reads and writes STEP in Rust; Apache-2.0. Active (pushed 2026-11-29, 1708 stars). |
| [Formlabs/foxtrot](https://github.com/Formlabs/foxtrot) | read | .stp .step | not checked | Rust | Apache-2.0 · port | 348 | 2022-09-06 | A Rust STEP viewer; facts only, read first. Last push 2022-09-06, 348 stars. Apache-2.0. |
| [fougue/mayo](https://github.com/fougue/mayo) | read+write | .stp .step .igs .iges .brep .stl | STEP AP203, AP214, AP242; IGES v5.3 (per README table) | C++ | BSD-2-Clause · port | 2380 | 2026-12-02 | A working OCCT-based STEP and IGES reader and writer with a format table; BSD-2-Clause, so code can be bundled if wanted. Active (pushed 2026-12-02, 2380 stars). |
| [tpaviot/pythonocc-core](https://github.com/tpaviot/pythonocc-core) | read+write | .stp .step .igs .iges .brep | via OpenCASCADE (STEP and IGES per OCCT) | SWIG | LGPL-3.0 · port | 2009 | 2026-12-01 | OCCT bindings in Python; used to compare STEP reads with occt-import-js. Active (pushed 2026-12-01, LGPL-3.0). |
| [gumyr/build123d](https://github.com/gumyr/build123d) | read+write | .stp .step .stl .3mf | via OCP (OCCT) for STEP; 3MF and STL export from its CAD exporters | Python | Apache-2.0 · port | 3977 | 2026-12-04 | Limited: code-CAD on OCCT. Its STEP writer is another comparison point for AP214/242 output. Active (pushed 2026-12-04, 3977 stars, Apache-2.0). |
| [CadQuery/cadquery](https://github.com/CadQuery/cadquery) | read+write | .stp .step .stl .amf .3mf .dxf .svg | via OCCT; AMF and 3MF exporters in cadquery/occ_impl/exporters (amf.py, threemf.py) | Python | Apache-2.0 (from LICENSE) · port | 6216 | 2026-12-04 | Working AMF and 3MF writers over OCCT: a small reference for writing both. Active (pushed 2026-12-04, 6216 stars). Licence NOASSERTION in the API. |
| [Open-Cascade-SAS/OCCT](https://github.com/Open-Cascade-SAS/OCCT) | read+write | .stp .step .igs .iges .stl .obj .ply .wrl .gltf .brep | STEP AP203 and AP214/AP242 (via TKDESTEP), IGES (TKDEIGES), STL (TKDESTL), OBJ (TKDEOBJ), PLY (TKDEPLY), VRML (TKDEVRML), glTF (TKDEGLTF); version coverage per module not checked | C++ | LGPL-2.1 · port | 3250 | 2026-11-23 | The reference reader Rodeo's STEP and IGES imports use (through occt-import-js). Its DataExchange modules are the place to check STEP and IGES details; LGPL-2.1, so code can be bundled. Active (pushed 2026-11-23, 3250 stars). |
| [kovacsv/occt-import-js](https://github.com/kovacsv/occt-import-js) | read | .stp .step .igs .iges .brep | STEP and IGES through OCCT 7.6.1 as built (per katachimo's copy) | C++ | LGPL-2.1 · port | 299 | 2024-12-03 | Rodeo's own STEP and IGES import is this package. The repo is the build recipe; LGPL-2.1. Pushed 2024-12-03 on this repo, 299 stars. |

**Gaps:** STEP AP242 editions 2 to 4 and the AP242 MIM Long Form marker were not confirmed in an open reader's source. XML (.stpx) and zipped (.stpz) STEP readers were not found beyond the generic zip tooling. AP214 year-by-year edition markers were not checked.

<sub>Searched: step parser, stepcode, ruststep, step-p21, foxtrot step, opencascade step, pythonocc, cadquery, build123d, mayo cad, stp parser, step to x3d, STEP AP242 reader, express schema, stpx</sub>

## IGES

_ANSI/US PRO (NIST-maintained spec) · legacy; IGES 5.3 (1996) is the last version_

**.igs, .iges** — surfaces, wireframe and B-rep in IGES entities (Fixed-format 80-column ASCII, plus compressed and binary forms in some tools) · 80-column fixed-format ASCII with Start, Global, Directory Entry, Parameter Data and Terminate sections · spec: published: IGES 5.3 full specification at uspro.org (http://www.uspro.org/documents/IGES5-3_forDownload.pdf, cited by ixmilia/iges README)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IGES 4.0 (version flag 6) | 1988 | version flag 6 in the Global section | — | Rodeo docs/VERSIONS.md (IGES 4.0 version flag 6, not readable by Rodeo) |
| IGES 5.1 (version flag 9) | 1991 | version flag 9 in the Global section | pyvista/pyiges | Rodeo docs/VERSIONS.md (IGES 5.1, flag 9); pyiges reads IGES entities (version flag not checked) |
| IGES 5.2 (version flag 10) | 1993 | version flag 10 in the Global section | — | Rodeo docs/VERSIONS.md (IGES 5.2, flag 10); no repo separated out 5.2 in this pass |
| IGES 5.3 (version flag 11) | 1996 | version flag 11 in the Global section; Entity 406 Form 15 supported in libIGES | cbernardo/libIGES, ixmilia/iges, pyvista/pyiges, fougue/mayo | cbernardo/libIGES README ('Implementation of the IGESv5.3 specification', added entity type 406 form 15); ixmilia/iges README (full 5.3 spec link); fougue/mayo README (v5.3) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cbernardo/libIGES](https://github.com/cbernardo/libIGES) | read+write | .igs .iges | IGES 5.3, including entity type 406 form 15 (README change log) | C++ | LGPL-2.1 · port | 64 | 2021-05-22 | A 5.3 reader and writer with entity-level detail; LGPL-2.1 so code can be bundled or read; its tools derive from idf2vrml (useful for IGES to VRML). Last push 2021-05. Some tools need SISL (AGPL-3 applies to SISL builds per README). |
| [pyvista/pyiges](https://github.com/pyvista/pyiges) | read | .igs .iges | reads all IGES entities as parsed by the module; per-version flags not checked | Python | MIT · port | 40 | 2026-11-04 | A readable Python IGES reader to check entity parsing rules against (MIT). Active (pushed 2026-11-04, 40 stars). |
| [ixmilia/iges](https://github.com/ixmilia/iges) | read+write | .igs .iges | IGES 5.3 full specification (README links the 5.3 document); writer version not checked | C# | MIT · port | 29 | 2026-08-02 | A MIT-licensed reader and writer with a sample-file index (wiz-worx IGES classes 1 and 2) for testing. Pushed 2026-08-02, 29 stars. |
| [fougue/mayo](https://github.com/fougue/mayo) | read+write | .igs .iges | IGES v5.3 (per README table) | C++ | BSD-2-Clause · port | 2380 | 2026-12-02 | A second IGES 5.3 path through OCCT to compare with Rodeo's import; BSD-2-Clause. Same repo as the STEP entry. |
| [Derek-yfqiu/OCCReader](https://github.com/Derek-yfqiu/OCCReader) | read | .stp .step .brep .igs .iges | via OCCT (version not checked) | C++ | none · facts only | 44 | 2015-08-03 | Minor: an OCCT-based visualiser; facts only, licence not stated. Last push 2015-08. |

**Gaps:** IGES 4.0, 5.1 and 5.2 readers that check the version flag: none found with an explicit version table. Writers for 4.0 to 5.2 are absent. The IGES binary and compressed forms have no open reader found.

<sub>Searched: iges parser, iges reader, igs reader, pyiges, libIGES, ixmilia iges, IGES 5.3</sub>

## VDA-FS

_VDA (German automotive industry association) · discontinued (superseded by STEP, per Wikipedia)_

**.vda** — surface model exchange (surfaces only, not solids) · text, fixed records with a header and per-entity blocks · spec: closed (VDA recommendation; no free copy found)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| VDA-FS 1.0 | about 1986-1990s | header records (not verified) | chiefenne/OpenVDAFS | chiefenne/OpenVDAFS README 'VDA-FS reader for format versions 1.0 and 2.0' |
| VDA-FS 2.0 | not found | not verified (repo claims 2.0 support; no official 2.0 document found on the web) | chiefenne/OpenVDAFS | chiefenne/OpenVDAFS README; WebSearch found no VDA-FS 2.0 document |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [chiefenne/OpenVDAFS](https://github.com/chiefenne/OpenVDAFS) | read | .vda | 1.0 and 2.0 (per README); SURF entity evaluation | Python | MIT · port | 0 | 2025-09-02 | The only open VDA-FS reader found. MIT, so ports are allowed. Its 2.0 claim cannot be checked against a published spec. Pushed 2025-09-02, 0 stars. |

**Gaps:** No VDA-FS writer found. No published VDA-FS 2.0 document found. The Wikipedia article says it relies largely on one source.

<sub>Searched: vda-fs, vdafs, VDA-FS 2.0, vda fs, VDA surface format, OpenVDAFS</sub>

## PRC (3D PDF)

_ISO 14739 (PDF Association / ISO TC 171) · active (ISO 14739-1:2014; a second edition is in draft)_

**.prc** — 3D model (B-rep, tessellation, PMI) embedded in PDF; also the stream inside PDF 2.0 3D annotations · custom binary stream (magic 'PRC' then a version number), embedded in a PDF 3D stream · spec: closed: ISO 14739-1 (paid). PDF Association's 3D formats page links to it.

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PRC 10001 (ISO 14739-1:2014 Edition 1) | 2014 onward; PDF 2.0 added PRC support | version number in the PRC header (ISO 14739-1; not read from the spec here) | XenonofArcticus/libPRC, vectorgraphics/asymptote, moethu/SharpPRC | WebSearch: PDF Association 'PRC now published as ISO 14739-1:2014' and the ISO page; libPRC README (asymptote's PRC-generation code) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [XenonofArcticus/libPRC](https://github.com/XenonofArcticus/libPRC) | write | .prc | PRC generation (README: 'PRC file format library and utilities'); version constant not checked | C++ | MIT (from LICENSE) · port | 43 | 2015-01-01 | A PRC writer and a PRC-into-PDF tool. Licence NOASSERTION, so check before porting; facts about the stream layout are the useful part. Pushed 2015-01-01 (old). Rodeo's Render Studio could export a 3D PDF through this path. |
| [vectorgraphics/asymptote](https://github.com/vectorgraphics/asymptote) | write | .prc | PRC writer in prc/ and prcfile.h (verified in the tree); version constant not checked | C++ | GPL-3.0 · port | 700 | 2026-12-05 | A working PRC writer in a mature project (GPL-3.0). Facts only, nothing copied into Rodeo. Active (pushed 2026-12-05, 700 stars). |
| [moethu/SharpPRC](https://github.com/moethu/SharpPRC) | write | .prc | not checked | C# | LGPL-3.0 · port | 0 | 2015-06-23 | Minor; LGPL-3.0, could be ported if the writer is small. Pushed 2015-06, 0 stars. |

Closed SDKs (context only, nothing to ship): Tech Soft 3D HOOPS Exchange (PRC export) (commercial SDK that exports PRC; named from memory, not verified in this pass).

**Gaps:** No open PRC reader found, so the read side of PRC has no open implementation. PRC version numbers above 10001 are not covered. ISO 14739 text was not reached.

<sub>Searched: prc 3d pdf, libPRC, prc format, PRC file, ISO 14739, 3d pdf, PRC writer</sub>

## U3D (3D PDF)

_Intel (original); Ecma International (ECMA-363) · legacy (ECMA-363 4th edition June 2007; committee inactive)_

**.u3d** — 3D model in PDF (before PRC) and in some older 3D tools · custom binary blocks with a file header (magic 'U3D') and block types · spec: published free: ECMA-363 (Ecma International download; 4th edition, June 2007, copyright Ecma)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ECMA-363 4th edition (U3D 1.x) | 2007 onward; PDF 2.0 does not use U3D | file header 'U3D' magic (ECMA-363; not read from the PDF here) | ralovich/u3d, dns-0/igz_pdf3d, alexcool-project/mesh2u3d | WebSearch: Ecma's ECMA-363 4th edition PDF; ralovich/u3d README 'U3D (Universal 3D, ECMA-363)' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [ralovich/u3d](https://github.com/ralovich/u3d) | read | .u3d | ECMA-363 U3D; README says its C API for parsing/reading is still open on the status list | Rust | MIT · port | 0 | 2026-11-27 | A Rust U3D reader (MIT) with a status list; a way to read 3D PDF meshes without a PDF library. Active (pushed 2026-11-27); zero stars; partial status. |
| [dns-0/igz_pdf3d](https://github.com/dns-0/igz_pdf3d) | write | .u3d .pdf | ECMA-363 U3D writer (version not checked) | Python | none · facts only | 4 | 2026-10-20 | A pure-Python U3D writer embedded in PDF; facts only (no licence). Pushed 2026-10-20. |
| [alexcool-project/mesh2u3d](https://github.com/alexcool-project/mesh2u3d) | write | .u3d .pdf | ECMA-363 U3D writer; HTML 3D and PDF output | Python | none · facts only | 0 | 2026-10-04 | A mesh-to-U3D path with an embedded-PDF output; facts only (no licence). Pushed 2026-10-04, 0 stars. |
| [3D-PDF-Consortium/3DPDF-IF-Epic-1](https://github.com/3D-PDF-Consortium/3DPDF-IF-Epic-1) | spec/notes | .pdf .u3d .prc | 3D PDF Interoperability Forum repository (test files and notes; contents not read) | not specified | MIT · port | 3 | 2021-03-02 | Possibly sample files and interoperability notes for U3D and PRC; check contents before use (MIT licence). Last push 2021-03-02. Contents not read. |

**Gaps:** No open U3D reader that is complete (ralovich/u3d lists its C API as unfinished). Intel's original U3D library was not located on GitHub (not searched on SourceForge in this pass). ECMA-363 later editions do not exist.

<sub>Searched: u3d, u3d format, ecma-363, ECMA-363, u3d pdf, 3d pdf, U3D writer</sub>

## VRML and X3D

_VRML: Web3D Consortium (VRML 1.0 and 97); X3D: Web3D Consortium and ISO/IEC 19775 · VRML superseded by X3D; X3D is maintained (ISO/IEC 19775 editions)_

**.wrl, .x3d, .x3dv** — scene graphs: geometry, materials, animation (VRML); XML and classic-text scene graphs (X3D) · VRML: plain text (ascii header line); X3D: XML (.x3d) or classic VRML-like text (.x3dv) · spec: published: VRML 97 (ISO/IEC 14772) and X3D (ISO/IEC 19775) at web3d.org (not checked in this pass)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| VRML 1.0 | 1994 | header line '#VRML V1.0 ascii' | — | Rodeo docs/VERSIONS.md (VRML 1.0 marker '#VRML V1.0', not read) |
| VRML 97 (2.0) | 1997 | header line '#VRML V2.0 utf8' | bartmcleod/VrmlParser, kerrambit/vrmlx, create3000/x_ite | Rodeo docs/VERSIONS.md (VRML 97 '#VRML V2.0'); bartmcleod/VrmlParser README (PEG.js grammar vrml.pegjs); kerrambit/vrmlx README (VRML parser) |
| X3D 3.x and 4.0 | 2004 onward (3.x); 4.0 in 2023 | XML root <X3D profile=... version=...> | create3000/x_ite, x3dom/x3dom, usnistgov/STP2X3D | Rodeo docs/VERSIONS.md (X3D 3.x and 4.0); x_ite README (X3D, VRML and glTF browser); x3dom README (X3D as HTML5/DOM) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [create3000/x_ite](https://github.com/create3000/x_ite) | read | .x3d .wrl .gltf | X3D and VRML 97 browser (version tables not checked) | JavaScript | MIT · port | 89 | 2026-12-05 | A JS VRML and X3D reader that runs in the browser (MIT), so it could be bundled for a web import. Active (pushed 2026-12-05, 89 stars). |
| [x3dom/x3dom](https://github.com/x3dom/x3dom) | read | .x3d | X3D scene graph in HTML5 DOM (version tables not checked) | HTML | MIT (from LICENSE) · port | 857 | 2026-11-29 | A DOM-based X3D reader; licence NOASSERTION, so facts only. Active (pushed 2026-11-29, 857 stars). |
| [bartmcleod/VrmlParser](https://github.com/bartmcleod/VrmlParser) | read | .wrl | VRML 97 grammar (vrml.pegjs); version coverage not verified | JavaScript | none · facts only | 23 | 2022-01-27 | A PEG grammar for VRML 97 that could be read for its rules; no licence stated. Pushed 2022-01-27, 23 stars. No licence. |
| [kerrambit/vrmlx](https://github.com/kerrambit/vrmlx) | read+write | .wrl .stl | VRML parser (vrmlproc) and conversion to STL (togeom); version coverage not checked | C++ | GPL-3.0 · port | 3 | 2026-07-29 | A VRML-to-STL converter, GPL-3.0 (facts only). Pushed 2026-07-29, 3 stars. |
| [usnistgov/STP2X3D](https://github.com/usnistgov/STP2X3D) | write | .stp .step .x3d | X3D output; the X3D version emitted is not checked | C++ | custom · check | 100 | 2026-10-15 | A STEP-to-X3D path to compare with Rodeo's STEP import. NIST, pushed 2026-10-15, 100 stars, licence NOASSERTION. |

**Gaps:** No open VRML 1.0 reader found. X3D 4.0 readers and writers beyond the browsers were not found. X3D binary (.x3db) has no open reader in this pass.

<sub>Searched: vrml parser, vrml97, x3d, x3d parser, x3d to gltf, VRML 1.0 reader, wrl parser</sub>

## 3MF

_3MF Consortium · active_

**.3mf** — 3D printing package: model XML plus materials and extensions, in a zip · zip (OPC) with 3D/3dmodel.model XML · spec: published free: 3MF Core specification (github.com/3MFConsortium/spec_core, BSD-2-Clause)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3MF Core 1.x | 2015 onward | model namespace http://schemas.microsoft.com/3dmanufacturing/core/2015/02 in 3D/3dmodel.model | 3MFConsortium/lib3mf, hannobraun/3mf-rs, Ghostkeeper/Blender3mfFormat, 3MFConsortium/3mf-samples, 3MFConsortium/spec_core | 3MFConsortium/lib3mf README (3MF file standard implementation); 3MFConsortium/spec_core repo (core specification); cadquery exporters threemf.py |
| 3MF extensions (materials, beam lattice, slices, secure content) | 2017 onward | extension namespaces in the model XML | 3MFConsortium/lib3mf, 3MFConsortium/3mf-samples | lib3mf README and 3mf-samples (sample and conformance tests); Rodeo's docs/VERSIONS.md says textures and beam lattices are left out on import |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [3MFConsortium/lib3mf](https://github.com/3MFConsortium/lib3mf) | read+write | .3mf | 3MF Core 1.x and the extensions the consortium ships (per lib3mf README, version 2.4.1) | C | BSD-2-Clause · port | 322 | 2026-12-03 | The reference 3MF reader and writer; BSD-2-Clause, so it could be bundled. Its extension list is the place to check beam lattice and texture support. Active (pushed 2026-12-03, 322 stars). |
| [3MFConsortium/spec_core](https://github.com/3MFConsortium/spec_core) | spec/notes | .3mf | 3MF Core specification source | not specified | BSD-2-Clause · port | 71 | 2026-10-28 | The published core spec in a repo; read the core model XML rules from it. Pushed 2026-10-28, BSD-2-Clause. |
| [3MFConsortium/3mf-samples](https://github.com/3MFConsortium/3mf-samples) | test-files | .3mf | sample files and conformance tests for 3MF (versions covered not listed in the README) | PowerShell | BSD-2-Clause · port | 59 | 2024-09-03 | Conformance and sample 3MF files for testing Rodeo's 3MF import; BSD-2-Clause. Pushed 2024-09-03, 59 stars. |
| [hannobraun/3mf-rs](https://github.com/hannobraun/3mf-rs) | read+write | .3mf | 3MF Core (crate threemf); extensions not checked | Rust | custom · check | 50 | 2026-10-20 | A Rust 3MF reader and writer, a small alternative to lib3mf; licence NOASSERTION (facts or check the file). Pushed 2026-10-20, 50 stars. |
| [Ghostkeeper/Blender3mfFormat](https://github.com/Ghostkeeper/Blender3mfFormat) | read+write | .3mf | Blender add-on; 3MF Core and the materials extension (not checked) | Python | GPL-2.0 · facts (port only if "or later") | 375 | 2024-06-14 | Facts only (GPL-2.0): how a 3MF's build items and objects map to a scene. Last push 2024-06-14, 375 stars. GPL-2.0, facts only. |
| [CadQuery/cadquery](https://github.com/CadQuery/cadquery) | write | .3mf | 3MF writer in exporters/threemf.py; version not checked | Python | Apache-2.0 (from LICENSE) · port | 6216 | 2026-12-04 | A small 3MF writer to compare with lib3mf's output. Listed in the STEP entry too. |

**Gaps:** Beam lattice and slice extensions, and 3MF secure content, need a per-extension version check that was not done. No Rodeo-side 3MF export beyond what the import table lists.

<sub>Searched: 3mf, 3mf parser, 3mf writer, 3mf rust, lib3mf, 3MF consortium</sub>

## AMF

_ASTM / ISO (ISO/ASTM 52915) · active but little used_

**.amf** — additive manufacturing model, XML with optional zip container · XML (optionally zipped) · spec: closed: ISO/ASTM 52915 (paid)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AMF 1.1 | 2013 onward | root <amf unit="..."> element; version marker not verified | CadQuery/cadquery | Rodeo docs/VERSIONS.md lists AMF 1.1 (2013); CadQuery's exporter (amf.py) writes it |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [lua-amf/lua-amf](https://github.com/lua-amf/lua-amf) | read+write | .amf | AMF library (version coverage not checked) | Lua | MIT (from LICENSE) · port | 10 | 2010-05-10 | Minor: an older AMF library to compare the XML handling. Last push 2010-05-10. Licence NOASSERTION. |
| [ohjeongwook/AMFParser](https://github.com/ohjeongwook/AMFParser) | read | .amf | not checked | C# | none · facts only | 14 | 2016-05-09 | Minor; a web-traffic AMF parser (not the format). Probably not useful. Last push 2016-05. No licence. |
| [CadQuery/cadquery](https://github.com/CadQuery/cadquery) | write | .amf | AMF writer in exporters/amf.py; version not checked | Python | Apache-2.0 (from LICENSE) · port | 6216 | 2026-12-04 | A working AMF writer to compare with Rodeo's own needs (none yet). Listed in the STEP entry too. |

**Gaps:** No AMF reader with a version table. No AMF 1.0 coverage. Rodeo has no AMF import or export.

<sub>Searched: amf format, amf parser, amf file, ISO/ASTM 52915</sub>

## STL

_3D Systems (originally); de facto standard · active (1987 format, no revisions)_

**.stl** — triangle mesh, ASCII or binary · ASCII 'solid' or 80-byte header plus 32-bit count binary · spec: published informally (3D Systems 1987 format description)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STL ASCII and binary (one format, no versions) | 1987 onward | text file starts with 'solid'; binary has an 80-byte header and a triangle count | amandaghassaei/stl-parser, dillonhuff/stl_parser, assimp/assimp | Rodeo docs/VERSIONS.md (STL text 'solid', binary 1987); amandaghassaei/stl-parser README (binary and ASCII parser in TypeScript) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [amandaghassaei/stl-parser](https://github.com/amandaghassaei/stl-parser) | read | .stl | binary and ASCII STL | TypeScript | MIT · port | 19 | 2023-07-12 | A TypeScript STL parser with binary and ASCII paths in one module (MIT), a direct fit for Rodeo's web code to compare with its own reader. Pushed 2026-04-04, 19 stars. |
| [dillonhuff/stl_parser](https://github.com/dillonhuff/stl_parser) | read | .stl | binary STL | C++ | MIT · port | 50 | 2017-01-13 | Minor: a small binary STL reader (MIT). Last push 2017-01-13, 50 stars. |
| [assimp/assimp](https://github.com/assimp/assimp) | read | .stl .obj .ply .3ds .fbx .dae .gltf | many formats in one library; per-format versions not checked | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | A multi-format reader with many test models; licence NOASSERTION (check the LICENSE before bundling). Active (pushed 2026-12-04, 13360 stars). |

**Gaps:** STL needs no version work. Coloured STL extensions (e.g. the 3MF-era colour extensions and VisCAM) were not checked.

<sub>Searched: stl parser, stl reader, stl binary, stl ascii parser</sub>

## OBJ (Wavefront)

_Wavefront Technologies (1990) · active (de facto; no revision)_

**.obj, .mtl** — triangle and polygon mesh with materials in a separate .mtl file · ASCII text · spec: published informally (Wavefront 1990 description)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OBJ (single format) | 1990 onward | text lines starting v, vt, vn, f; no version string | assimp/assimp | Rodeo docs/VERSIONS.md (OBJ 1990, one version); assimp test models list in docs/guide/import-export.md |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [assimp/assimp](https://github.com/assimp/assimp) | read+write | .obj | single OBJ format | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | Reference OBJ reader with many test models. Listed in the STL entry too. |

**Gaps:** No version gap; OBJ has no versions.

<sub>Searched: obj parser, wavefront obj</sub>

## OpenCASCADE (OCCT)

_Open CASCADE SAS · active_

**.brep, .stp, .step, .igs, .iges, .stl, .obj, .ply, .wrl, .gltf, .glb, .vtk** — OCCT data-exchange modules for B-rep and mesh formats (STEP, IGES, STL, OBJ, PLY, VRML, glTF, native BREP) · per format (text or XML); native BREP is text · spec: per format (STEP, IGES as above)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OCCT data-exchange modules by name | OCCT 7.x onward; the module list is the repo's src/DataExchange tree | module names: TKDESTEP, TKDEIGES, TKDESTL, TKDEOBJ, TKDEPLY, TKDEVRML, TKDEGLTF, TKRWMesh | Open-Cascade-SAS/OCCT, kovacsv/occt-import-js, katachimo/occt-import-js-source | gh api repos/Open-Cascade-SAS/OCCT/contents/src/DataExchange (confirmed); katachimo/occt-import-js-source README (OCCT 7.6.1) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Open-Cascade-SAS/OCCT](https://github.com/Open-Cascade-SAS/OCCT) | read+write | .brep .stp .step .igs .iges .stl .obj .ply .wrl .gltf | module-by-module; STEP AP203/214/242 per STEP readers in TKDESTEP | C++ | LGPL-2.1 · port | 3250 | 2026-11-23 | Rodeo's STEP and IGES imports run this code through occt-import-js. Its DataExchange modules are where to check any STEP or IGES detail. LGPL-2.1, so code can be bundled. Active (pushed 2026-11-23, 3250 stars). |
| [kovacsv/occt-import-js](https://github.com/kovacsv/occt-import-js) | read | .stp .step .igs .iges .brep | OCCT import functions in WebAssembly | C++ | LGPL-2.1 · port | 299 | 2024-12-03 | Rodeo's own import path (already in use). LGPL-2.1. Listed in the STEP entry too. |
| [katachimo/occt-import-js-source](https://github.com/katachimo/occt-import-js-source) | read | .stp .step .igs .iges | OCCT 7.6.1 plus occt-import-js 0.0.23 | C++ | none · facts only | 0 | 2026-10-23 | Source of a known-version build, useful when matching Rodeo's build to an OCCT version. Pushed 2026-10-23, no licence field (the description says LGPL-2.1). |
| [tegos/cad-3d-viewer](https://github.com/tegos/cad-3d-viewer) | read | .stp .step .igs .iges .brep | via occt-import-js | JavaScript | MIT · port | 11 | 2026-12-01 | A browser viewer built on the same WASM, MIT; useful for how it loads the WASM. Pushed 2026-12-01, 11 stars. |

**Gaps:** The DataExchange version coverage per module (for example STEP AP242 editions in TKDESTEP) was not checked against the source. OCCT's VRML reader and writer age is not recorded here.

<sub>Searched: opencascade, opencascade step, occt, occt-import-js</sub>

## STEPcode (EXPRESS toolkit)

_NIST (originally); community · active_

**.stp, .step** — EXPRESS schema compiler and Part 21 reader and writer generator (the toolkit, not an app) · ISO 10303-21 text · spec: closed (ISO); toolkit documentation in the repo

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Schemas stepcode regenerates | toolkit releases | schema name in FILE_SCHEMA | stepcode/stepcode | stepcode NEWS (AP209, 210e3, 242, IFC2, AP219, AP238, PDM, AP203a1) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [stepcode/stepcode](https://github.com/stepcode/stepcode) | read+write | .stp .step | see the STEP entry | C | BSD (from LICENSE) · port | 544 | 2026-09-28 | See the STEP entry. Listed in the STEP entry. |

**Gaps:** No toolkit-level version table beyond NEWS.

<sub>Searched: stepcode, step class library, express compiler</sub>

## truck (Rust B-rep kernel)

_RICOS (Japan), open source · active_

**.stp, .step** — STEP I/O in the truck-stepio crate (B-rep kernel I/O) · ISO 10303-21 text (via ruststep) · spec: closed (ISO)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| truck-stepio (AP coverage not checked) | truck 0.x and later | FILE_SCHEMA in the header | ricosjp/truck | repo contents (truck-stepio crate) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [ricosjp/truck](https://github.com/ricosjp/truck) | read+write | .stp .step | truck-stepio; AP coverage not checked | Rust | Apache-2.0 · port | 1708 | 2026-11-29 | A Rust B-rep kernel with STEP I/O that could replace OCCT for some paths; Apache-2.0. Active (pushed 2026-11-29, 1708 stars). |

**Gaps:** AP coverage and whether truck-stepio reads assemblies were not checked.

<sub>Searched: truck cad rust, truck stepio, ruststep truck</sub>

## ruststep

_RICOS (Japan), open source · active (last push 2025)_

**.stp, .step** — EXPRESS to Rust compiler (espr) and ISO 10303-21 reader and writer · ISO 10303-21 text · spec: closed (ISO)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AP203 and the EXPRESS schemas espr compiles | not applicable (toolkit) | FILE_SCHEMA | ricosjp/ruststep, virtualritz/step-p21 | ricosjp/ruststep README (AP203 named; espr) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [ricosjp/ruststep](https://github.com/ricosjp/ruststep) | read+write | .stp .step | AP203 named; others not checked | Rust | Apache-2.0 · port | 178 | 2025-03-19 | See the STEP entry. Listed in the STEP entry too. |
| [virtualritz/step-p21](https://github.com/virtualritz/step-p21) | read+write | .stp .step | ISO 10303-21 with AP203, AP214, AP242 vocabulary | Rust | Apache-2.0 · port | 1 | 2026-08-18 | See the STEP entry. Listed in the STEP entry too. |

**Gaps:** AP coverage not checked.

<sub>Searched: ruststep, step-p21, espr</sub>

## Foxtrot (Formlabs STEP viewer)

_Formlabs · stalled (last push 2022-09)_

**.stp, .step** — a fast experimental STEP viewer in Rust · ISO 10303-21 text · spec: closed (ISO)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| not checked | n/a | n/a | Formlabs/foxtrot | repo description only |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Formlabs/foxtrot](https://github.com/Formlabs/foxtrot) | read | .stp .step | not checked | Rust | Apache-2.0 · port | 348 | 2022-09-06 | Probably limited; a viewer, not a reader to reuse. Apache-2.0; not read. |

**Gaps:** Versions not checked.

<sub>Searched: foxtrot step, foxtrot</sub>

## pythonocc

_T. Paviot (community) · active_

**.stp, .step, .igs, .iges, .brep, .stl** — Python bindings for OpenCASCADE (formats come from OCCT) · per OCCT module · spec: per format

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OCCT-bound formats | tracks OCCT | per OCCT | tpaviot/pythonocc-core | repo description and OCCT module list |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [tpaviot/pythonocc-core](https://github.com/tpaviot/pythonocc-core) | read+write | .stp .step .igs .iges .brep .stl | tracks OCCT | SWIG | LGPL-3.0 · port | 2009 | 2026-12-01 | OCCT bindings to check STEP reads from Python. Active (pushed 2026-12-01, LGPL-3.0). |

**Gaps:** None beyond OCCT's.

<sub>Searched: pythonocc, pythonocc-core</sub>

## CadQuery

_CadQuery community · active_

**.stp, .step, .stl, .amf, .3mf, .dxf, .svg, .vtk, .json** — code-CAD (Python) on OCCT; exporters for STEP, STL, AMF, 3MF, DXF, SVG, VTK and JSON · per exporter · spec: per format

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Exporters by file | tracks cadquery releases | per exporter | CadQuery/cadquery | exporters directory listing (amf.py, threemf.py, dxf.py, svg.py, vtk.py) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [CadQuery/cadquery](https://github.com/CadQuery/cadquery) | write | .stp .step .stl .amf .3mf .dxf .svg | tracks OCCT and the per-exporter modules | Python | Apache-2.0 (from LICENSE) · port | 6216 | 2026-12-04 | Small AMF and 3MF writers over OCCT as references. Listed in several entries. |

**Gaps:** Writers only; reads go through OCCT.

<sub>Searched: cadquery, cadquery exporter</sub>

## build123d

_gumyr (community) · active_

**.stp, .step, .stl, .3mf** — Python code-CAD on OCP (OCCT) · per exporter · spec: per format

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OCCT-bound formats | tracks build123d releases | per OCCT | gumyr/build123d | repo description |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [gumyr/build123d](https://github.com/gumyr/build123d) | read+write | .stp .step .stl .3mf | tracks OCCT | Python | Apache-2.0 · port | 3977 | 2026-12-04 | Limited. Listed in the STEP entry too. |

**Gaps:** Not checked for exporter versions.

<sub>Searched: build123d, build123d step</sub>

## Mayo

_Fougue (community) · active_

**.stp, .step, .igs, .iges, .stl, .brep** — Qt CAD viewer and converter on OCCT, with a CLI · per format · spec: per format

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STEP AP203, AP214, AP242; IGES 5.3 | tracks Mayo releases | per format | fougue/mayo | fougue/mayo README 'Supported formats' table |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [fougue/mayo](https://github.com/fougue/mayo) | read+write | .stp .step .igs .iges .stl .brep | STEP AP203, AP214, AP242; IGES v5.3 | C++ | BSD-2-Clause · port | 2380 | 2026-12-02 | A working OCCT converter with a format table and a CLI, BSD-2-Clause; useful to compare conversions. Active (pushed 2026-12-02, 2380 stars). |

**Gaps:** Its own format list in the wiki was not read.

<sub>Searched: mayo cad, mayo step, fougue mayo</sub>
