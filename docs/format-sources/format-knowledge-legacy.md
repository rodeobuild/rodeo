# Format knowledge bases and legacy apps

[← Format sources](README.md)

## PRONOM (format registry)

_The National Archives (UK) · active_

**.dwg** — AutoCAD drawing (PRONOM family, one PUID per release) · custom binary · spec: partial: https://www.nationalarchives.gov.uk/PRONOM/ (records; the site returned 403 to WebFetch, so records were read through the Siegfried copy)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD 1.3 (fmt/23) | 1983 | AC1.3 at offset 0 (libmagic cad) | file/file, richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt23.xml (FormatName 'AutoCAD Drawing', version 1.3, ext dwg); libmagic magic/Magdir/cad |
| AutoCAD 1.4 (fmt/24), 2.0 (fmt/25), 2.1 (fmt/26), 2.2 (fmt/27) | 1983-1986 | AC1.40 / AC2.10 / AC2.21 / AC2.22 at offset 0 (libmagic cad) | file/file, richardlehane/siegfried | siegfried fmt24/25/26/27.xml; libmagic cad rules |
| AutoCAD R9 (fmt/30), R10 (fmt/31), R11/12 (fmt/32), R14 (fmt/34), 2000-2002 (fmt/35), 2004-2005 (fmt/36) | 1987-2004 | AC1004 (R9), AC1006 (R10), AC1009 (R11/12), AC1014 (R14), AC1015 (2000), AC1018 (2004) | file/file, richardlehane/siegfried | siegfried fmt30/31/32/34/35/36.xml; libmagic cad rules |

**.dxf** — AutoCAD drawing interchange (ASCII and binary, one PUID per version) · text (ASCII) or custom binary (binary DXF) · spec: published: https://www.nationalarchives.gov.uk/PRONOM/ (records only); Autodesk DXF reference is vendor-published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DXF ASCII 1.0 (fmt/64), 1.2 (fmt/65), 2.0 (fmt/68), 2.1 (fmt/69), 2.2 (fmt/70), 2.5 (fmt/71), 2.6 (fmt/72), R9 (fmt/73), R10 (fmt/74), R13 (fmt/76), 2000-2002 (fmt/78), 2004-2006 (fmt/79) | 1983-2006 | text header '  0 / SECTION' pairs; the $ACADVER variable gives the release (not checked here) | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt64..79.xml (FormatName 'Drawing Interchange File Format (ASCII)') |
| DXF binary R10 (fmt/80), R11/12 (fmt/81), R13 (fmt/82), R14 (fmt/83), 2000-2002 (fmt/84), 2004-2006 (fmt/85) | 1988-2006 | byte sequence not fetched; see the binary records fmt80-85 in the Siegfried copy | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt80..85.xml |

**.skp** — SketchUp model (one PUID per SketchUp major version) · custom binary (UTF-16 header; from SketchUp 2013 a zip after the version string) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SketchUp Version 1, 2, 3, 4, 5, 8, 13, 16, 18, 19 (fmt/1259, 1260, 1261, 1262, 1263, 1266, 1267, 1270, 1272, 1273) | SketchUp 1 to 19 (release years not verified) | UTF-16LE 'SketchUp Model' then a UTF-16 version string starting '{' and the number, e.g. FFFE FF0E ... 'SketchUp Model' FFFE FF {1} 7B 0031 (version 1) and 7B 00 31 00 38 (version 18); version bytes 7B 0031 0036 for 16 | richardlehane/siegfried, apache/tika | siegfried cmd/roy/data/pronom/fmt1259..1273.xml (ByteSequenceValue per fmt); Tika tika-parser-cad-module SketchUpParser.java class comment |

**.cob, .scn** — Caligari trueSpace object and scene · custom binary or ASCII (two flavours, same extension) · spec: partial: web.archive.org copy of the 'scncob4.zip' Caligari spec, linked from PRONOM (not fetched)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| trueSpace ASCII flavour (fmt/913) | trueSpace 1.x to 7.x (years not verified) (years not verified) | ASCII 'Caligari V00.01A' at offset 0 | richardlehane/siegfried, assimp/assimp | siegfried cmd/roy/data/pronom/fmt913.xml (ByteSequenceValue 43616C69676172692056303030 31 41); Assimp code/AssetLib/COB importer accepts text and binary flavours |
| trueSpace binary flavour (fmt/914) | trueSpace 1.x to 7.x (years not verified) | ASCII 'Caligari V00.01B' at offset 0 | richardlehane/siegfried, assimp/assimp | siegfried cmd/roy/data/pronom/fmt914.xml |

**.wire** — Alias wire (model) file · custom binary (compressed, per Autodesk help) · spec: closed (Autodesk OpenModel library is the documented route)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Alias Studio Wire 8.5 (fmt/1170) | Alias Studio 8.5 (year not verified) | 'Alias Studio' at offset 0, 13 variable bytes, then '8.5' | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt1170.xml (ByteSequenceValue 416C6961732053747564696F {13} 382E35) |

**.mcd** — MiniCAD / early Vectorworks drawing · custom binary (Mac) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MiniCAD 7 (fmt/1137) | MiniCAD 7 (late 1990s, Mac) | bytes 00 00 08 22 00 00 00 00 at offset 0 | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt1137.xml (ByteSequenceValue 0000082200000000) |

**.pln, .pla** — Archicad project and library part · custom binary (Mac and Windows variants) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Archicad 6 to 9 (fmt/1955) | Archicad 6.5 to 9 (1997-2003) | 'mm' (Intel Mac), 'MM' (big-endian), or 'WW' (Windows) at offset 0, then 4 bytes, then 'ArchiCAD' (41 72 63 68 69 43 41 44) | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt1955.xml; the PRONOM record covers 6-9 only |

**.dwg** — MacDraw drawings (one PUID per release, Mac) · custom binary (Mac resource-style data fork) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MacDraw 0.9 (fmt/1425) | 1984-1985 | bytes 4D 44 00 04 00 00 00 00 at offset 0 | richardlehane/siegfried, Distrotech/libmwaw | siegfried fmt1425.xml; libmwaw src/lib/MacDrawParser.cxx (m_version) |
| MacDraw 1.x (fmt/1426) | 1987-1989 | 'DRWGMD' then 00 06 at offset 0 | richardlehane/siegfried, Distrotech/libmwaw | siegfried fmt1426.xml |
| MacDraw II (fmt/1427) | 1990-1991 | 'DRWG' then 00 00 or 'D2' at offset 0 | richardlehane/siegfried, Distrotech/libmwaw | siegfried fmt1427.xml |
| MacDraw Pro (fmt/1428) | 1993-1996 | 'dDocD2' then FF FF at offset 0 | richardlehane/siegfried, Distrotech/libmwaw | siegfried fmt1428.xml; libmwaw src/lib/MacDrawProParser.cxx |

**** — PowerCADD drawing (no extension in PRONOM) · custom binary (Mac) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PowerCADD (fmt/1201) | unspecified | '????' then 02 57 02 57 at offset 0 | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt1201.xml (ByteSequenceValue 3F3F3F3F02570257) |

**** — Strata StudioPro Vis (model file) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| StrataPro Vis (fmt/1204) | StudioPro (1990s) | 'Vis3' at offset 0, then 7-64 bytes, then one of TATTRIBUTE, TGROUP, TMODEL or TPOLYGON | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt1204.xml |

**.lw, .lwo** — LightWave 3D object (IFF FORM) · IFF (FORM chunks) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LightWave 3D object (fmt/1205) | LightWave 3D | 'FORM' then 4 bytes then 'LWOB' at offset 0 (LWOB is the older object format; LWO2 is the newer, see Assimp) | richardlehane/siegfried, assimp/assimp | siegfried fmt1205.xml; Assimp code/AssetLib/LWO/LWOFileData.h (AI_LWO_FOURCC_LWOB, AI_LWO_FOURCC_LWO2) |

**.pic** — Softimage 3D picture (not a model) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Softimage PIC (fmt/1167) | Softimage 3D | bytes 53 80 F6 34 at offset 0, then 84 bytes, then 'PICT' | richardlehane/siegfried | siegfried fmt1167.xml |

**.obj, .mtl** — Wavefront OBJ geometry and MTL material library · text · spec: published: partial (no official spec; the PRONOM signature is the public description)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Wavefront OBJ (fmt/1210) | Wavefront Advanced Visualizer (1990s) | text 'v <num> <num> <num>' and 'f' lines near the start (PRONOM regex signature) | richardlehane/siegfried, assimp/assimp | siegfried fmt1210.xml |
| Wavefront MTL (fmt/1211) | Wavefront Advanced Visualizer | text starting 'newmtl' | richardlehane/siegfried | siegfried fmt1211.xml |

**.prj, .lft** — 3D Studio DOS project and loft object · custom binary (3DS DOS era) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3D Studio (DOS) Project (fmt/1831) | 3D Studio DOS (1990-1996) | bytes 3D C2 at offset 0, then 3 bytes, then 00 | richardlehane/siegfried | siegfried fmt1831.xml |
| 3D Studio (DOS) 2D/3D Loft (fmt/1830) | 3D Studio DOS | bytes 3D 2D at offset 0, then 2 bytes, then 00 00 | richardlehane/siegfried | siegfried fmt1830.xml |

**.fmz** — form-Z project · unknown (no signature in PRONOM) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| form*Z Project File (x-fmt/442) | form-Z (1990s on) | none: PRONOM record has no byte signature, only the extension | richardlehane/siegfried | siegfried cmd/roy/data/pronom/x-fmt442.xml (no ByteSequence) |

**.blend** — Blender scene (for comparison) · custom binary (blocks with DNA1) · spec: published: https://projects.blender.org/blender/blender (source only)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Blender 3D 32-bit (fmt/902, PRONOM id 1707) | Blender 2.x onwards | 'BLENDER' then '_' or '-' (32/64-bit pointers), 'v' or 'V' (endian), then 3 version digits | richardlehane/siegfried, file/file | siegfried fmt902.xml (FormatID 1707, 'Blender 3D' 32 bit); libmagic magic/Magdir/blender |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .dwg .dxf .skp .cob .scn .wire .mcd .pln .pla .fmz .obj .mtl .prj .lft .blend .stu | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). |
| [Distrotech/libmwaw](https://github.com/Distrotech/libmwaw) | spec/notes | .blend .cob .dwg .dxf .fmz .lft .lw .lwo .mcd .mtl .obj .pic .pla .pln .prj .scn .skp .wire | MacDraw 0.9-1.7, MacDraw II 1.0-1.1, MacDraw Pro 1.0-1.5 (per the SourceForge wiki table); the 2015 GitHub mirror has MacDrawParser.cxx and MacDrawProParser.cxx with a m_version state, and no Canvas or Cricket parser | C++ | LGPL-2.1 · port | 3 | 2015-12-30 | The only open reader for MacDraw found; its MacDraw Pro parser shows the header and record layout to check against PRONOM signatures, and the same library reads Canvas (see Canvas). The GitHub mirror is from 2015 (Mirror of git://git.code.sf.net/p/libmwaw/libmwaw); the current code is on SourceForge and was not cloned. License on file headers: MPL 2.0 / LGPL 2.1+. Mirror licence reported as LGPL-2.1. Added to this app so covered_by agrees with repos. |
| [apache/tika](https://github.com/apache/tika) | spec/notes | .blend .cob .dwg .dxf .fmz .lft .lw .lwo .mcd .mtl .obj .pic .pla .pln .prj .scn .skp .wire | DWG 2000-2010 and 2013+ (AC1027, AC1032 test files), DGN 8 (DGN7 test file present), SketchUp through the 2020 CDib preview and the zip thumbnails after, Blender (compressed and plain), CADKEY PRT text | Java | Apache-2.0 · port | 4180 | 2026-12-05 | SketchUp's UTF-16 header and the CDib-then-zip thumbnail split is the clearest description read so far of how to get a preview out of an .skp file, and the Tika DWG tests list which AutoCAD releases have been read. Apache-2.0. Tika's DWG parser may depend on LibreDWG or a Java reader; not confirmed in the files read. Added to this app so covered_by agrees with repos. |
| [assimp/assimp](https://github.com/assimp/assimp) | read | .blend .cob .dwg .dxf .fmz .lft .lw .lwo .mcd .mtl .obj .pic .pla .pln .prj .scn .skp .wire | COB/SCN text and binary, LWO (LWOB and LWO2), 3DS (version not separated), XSI (version not checked), DXF, OBJ | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | Only route in this group to read trueSpace .cob/.scn; its LWO loader gives the LWOB and LWO2 markers; its 3DS loader is a second check for Rodeo's 3DS v3 reader. GitHub reports NOASSERTION; the project is a BSD-style licence (check LICENSE before shipping code). Last push 2026-12-05. Added to this app so covered_by agrees with repos. |
| [file/file](https://github.com/file/file) | spec/notes | .blend .cob .dwg .dxf .fmz .lft .lw .lwo .mcd .mtl .obj .pic .pla .pln .prj .scn .skp .wire | DWG releases to AC1035, DGN v8 and v7 markers, Kompas 5.8 to 12.0, Blender pointer size and version digits, glTF/FBX/PLY/VRML | C | BSD (from LICENSE) · port | 1707 | 2026-12-03 | The DWG marker table (every AutoCAD release string from AC1.2 to AC1035 with its year) is the cheapest source of version markers for docs/VERSIONS.md; the Blender rule shows the 3-digit version in bytes 9-11. GitHub mirror is read-only and says not to send pull requests; the bug tracker is authoritative. GitHub licence reported as NOASSERTION (file's own BSD-2-style licence). Mirror pushed 2026-12-03. Added to this app so covered_by agrees with repos. |

**Gaps:** PRONOM has no records for Ashlar Vellum (.vc6/.vlm), DataCAD, Ray Dream (.rds), Infini-D, Electric Image (.fact), Lightscape, Sculpt 3D, Swivel 3D, Bryce, Generic CADD, DesignCAD, AutoSketch, TurboCAD, ClarisCAD or Canvas in the copy read (searches for Vellum, Canvas, Bryce, Infini returned nothing). The live TNA pages returned 403 to WebFetch, so the field list is from the Siegfried copy (a Siegfried release may lag TNA).

<sub>Searched: siegfried code search: AutoCAD, 3D Studio, SketchUp, trueSpace, Alias, form*Z, Lightwave, Softimage, Caligari, MacDraw, PowerCADD, Wavefront, Strata, Vellum, Canvas, Bryce, Infini, WebSearch: PRONOM trueSpace, PRONOM Alias wire</sub>

## DROID

_The National Archives (UK) · active_

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [digital-preservation/droid](https://github.com/digital-preservation/droid) | spec/notes | .dwg .dxf .skp .cob .scn .wire .mcd .pln .pla .fmz .obj .blend | the DROID tool reads the PRONOM signature file (the binary signature file is distributed by TNA, not in this repo as far as the tree showed); the repo has no CAD-specific signatures of its own | Java | BSD-3-Clause · port | 402 | 2026-12-02 | Only useful if we need DROID's own signature file to match PUIDs for CAD files; the same signatures are in the Siegfried copy of PRONOM. BSD-3-Clause. The DROID signature file (DROID_SignatureFile_V*.xml) is published by TNA and was not fetched here. |

**Gaps:** The DROID signature file was not downloaded (brief says do not download binaries). Its CAD entries are assumed to match PRONOM.

<sub>Searched: GitHub tree of digital-preservation/droid for 'sig' and '.xml' (no hits at master), WebSearch DROID CAD signatures (not run)</sub>

## Siegfried

_Richard Lehane · active_

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .dwg .dxf .skp .cob .scn .mcd .pln .pla .prj .lft .obj .blend | its default.sig and PRONOM records (cmd/roy/data/pronom/) cover the CAD PUIDs listed under PRONOM; cmd/roy/data/default.sig is the compiled signature set | Go | Apache-2.0 · port | 276 | 2026-12-01 | An identifier to test our CAD version markers against the PRONOM set: run siegfried on a folder of CAD samples and check which PUID each file gets. Apache-2.0. Same repo as the PRONOM entry; listed here as the tool. Not run on samples (brief: do not download samples). |

**Gaps:** Siegfried identifies by PRONOM; anything PRONOM lacks (see PRONOM gaps) it cannot name.

<sub>Searched: GitHub code search in richardlehane/siegfried for AutoCAD, 3D Studio, SketchUp, trueSpace, Alias, LightWave, Softimage, form*Z, Strata, MacDraw, PowerCADD, Wavefront</sub>

## Library of Congress Sustainability of Digital Formats

_Library of Congress · active_

**.dwg** — AutoCAD drawing (format description FDD000445) · custom binary · spec: published: https://www.loc.gov/preservation/digital/formats/fdd/fdd000445.shtml (description; not a spec)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD R13 to 2018 (AC1032) | R13 (1994) to 2018 | not given on the LOC page; see libmagic cad rules | — | LOC fdd000445 page (search snippet; page text quoted only in part) |

**.dxf** — AutoCAD DXF, ASCII variant (FDD000446) · text · spec: published: https://www.loc.gov/preservation/digital/formats/fdd/fdd000446.shtml

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DXF ASCII (all releases) | 1983-2026 | text '  0' SECTION pairs | — | LOC fdd000446 (search snippet) |

No open-source projects found.

**Gaps:** LOC has no 3D model format description beyond DWG and DXF in the pages read. Its recommendation (2025-2026 statement) lists DWG and DXF as acceptable but not preferred. The DWG page dates from 2020, so its version coverage is old.

<sub>Searched: WebSearch: Library of Congress Sustainability of Digital Formats CAD AutoCAD DWG 3D model</sub>

## Archive Team Just Solve the File Format Problem (fileformats.archiveteam.org)

_Archive Team · active_

**.skd, .skf, .skt** — AutoSketch drawing (.skd DOS/Windows 2.x, .skf Windows 5-10) and template .skt · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoSketch .skd (DOS 1-3, Windows 2.x) | DOS 1-3, Windows 2.x | ASCII 'AutoSketch drawing database' at offset 0 | — | https://fileformats.archiveteam.org/wiki/AutoSketch (fetched) |
| AutoSketch .skf (Windows 5-10) | Windows 5-10 | bytes 0A 00 00 00 00 0B 03 34 at offset 0, then 2 bytes that give the version | — | https://fileformats.archiveteam.org/wiki/AutoSketch (fetched; which 2 bytes map to which version is not given) |

**.tcw, .tct** — TurboCAD for Windows drawing and template · OLE2 (Microsoft Compound File) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| TurboCAD TCW | TurboCAD for Windows (versions not listed) | none listed; OLE2 container magic D0 CF 11 E0 A1 B1 1A E1 applies | — | https://fileformats.archiveteam.org/wiki/TCW (fetched): 'based on the OLE2 document container format' |

**.vc6, .vlm** — Ashlar Vellum drawing (.vlm) and Graphite drawing (.vc6) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Vellum .vlm (older) | Vellum (1990s) | not given | — | https://fileformats.archiveteam.org/wiki/VLM (search snippet, not fetched) |
| Graphite .vc6 | Graphite (later) | bytes 00 AB CD E0 00 at offset 0 (Archive Team, 'appear to start'; not checked against a file) | — | https://fileformats.archiveteam.org/wiki/VC6 (search snippet, not fetched) |

**.mcd** — MiniCAD drawing (Vectorworks predecessor) · custom binary (Mac) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MiniCAD 7 | late 1990s | header 00000822 (Archive Team); PRONOM fmt/1137 gives 00 00 08 22 00 00 00 00 | — | Archive Team MiniCAD page (search snippet); PRONOM fmt/1137 |
| MiniCAD 6 | mid 1990s | header 0000081C (Archive Team) | — | Archive Team MiniCAD page (search snippet, not fetched) |

**.fmz** — form-Z project · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| form*Z Project File | unspecified | version 'n/a'; PRONOM PUID x-fmt/442; no magic | — | https://fileformats.archiveteam.org/wiki/Ext:fmz (fetched) |

No open-source projects found.

**Gaps:** Archive Team has no Strata, Electric Image, Ray Dream, Imagine, DesignCAD or Generic CADD page reached by these searches; the Strata page returned 404 at the wiki path tried.

<sub>Searched: WebFetch fileformats.archiveteam.org: AutoSketch, TCW, Ext:fmz, Strata_StudioPro (404), WebSearch: Archive Team VC6, VLM, MiniCAD</sub>

## Kaitai Struct formats gallery

_Kaitai Struct project · active_

**.glb** — glTF 2.0 binary container · binary chunks (JSON + BIN) · spec: published: Khronos glTF spec (Kaitai file names it)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2 binary | 2017- | 'glTF' at offset 0, then uint32 version, then uint32 length (3d/gltf_binary.ksy) | kaitai-io/kaitai_struct_formats | 3d/gltf_binary.ksy meta (file-extension glb, xref mime model/gltf-binary) |

**.stl** — STL mesh (binary) · binary · spec: published (informal)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STL binary | - | 80-byte header then uint32 triangle count | kaitai-io/kaitai_struct_formats | media/stl.ksy (read for path only) |

**.blend** — Blender scene · custom binary (blocks, DNA1 schema) · spec: published: Blender source (writefile.cc) cited in the .ksy

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Blender 2.x to 4.x | all | 'BLENDER' at offset 0, ptr size byte ('-' 64-bit, '_' 32-bit), endian byte ('v' LE, 'V' BE), 3 digit version (e.g. '402') | kaitai-io/kaitai_struct_formats | media/blender_blend.ksy header type; license CC0-1.0; xref pronom fmt/902, fmt/903 |

**.chg** — MONOMAKH-SAPR project container (reinforced-concrete design; CAD in the broad sense) · custom binary (title plus blocks) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MONOMAKH-SAPR CHG | 2017 tests | 10-byte ASCII title at offset 0 | kaitai-io/kaitai_struct_formats | cad/monomakh_sapr_chg.ksy |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [kaitai-io/kaitai_struct_formats](https://github.com/kaitai-io/kaitai_struct_formats) | spec/notes | .glb .stl .blend .chg | gltf_binary (glTF 2), stl (binary), blender_blend (2.x-4.x via header), monomakh_sapr_chg; no DWG, DXF, SKP, 3DS, MAX, trueSpace, LightWave or Softimage parser in the 263-path tree | Kaitai Struct | none · facts only | 797 | 2026-12-05 | Blender header layout is a clean reference for version checks (pointer size, endian, 3-digit version), and the glTF binary header is what Rodeo's glb reader should match. Repo has no single licence; .ksy files carry their own (blender_blend says CC0-1.0). Brief names this repo; it has no DWG or SKP spec. |

**Gaps:** No Kaitai spec for DWG, DXF, SketchUp, 3DS, trueSpace, Alias, Softimage, LightWave, Strata, MiniCAD or Archicad in the repo tree read.

<sub>Searched: GitHub tree of kaitai-io/kaitai_struct_formats (263 paths) for cad, 3d, media, dwg, dxf, skp, 3ds, max, rhino, step, iges, ifc, revit</sub>

## ImHex-Patterns

_WerWolv (ImHex project) · active_

**.3ds** — 3D Studio (.3ds) chunk tree · chunked binary (u16 type, u32 size) · spec: closed (pattern says heavily based on ZiZi's 010 Editor template)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS mesh and editor chunks | 3D Studio R3 (1994) on | main chunk 0x4D4D at offset 0; version chunk 0x0002 with value (3 in files Rodeo reads) | WerWolv/ImHex-Patterns | patterns/3ds.hexpat (ChunkIdentifier enum) |

**.blend** — Blender scene · custom binary · spec: published: source references in the pattern (projects.blender.org)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Blender (incl. zstd-compressed files) | 2.5+ | magic 'BLENDER' (#pragma magic at 0); version digits in header; zstd variant tested | WerWolv/ImHex-Patterns | patterns/blend.hexpat; tests/patterns/test_data/blend.hexpat/blend_zstd.hexpat.blend |

**.fbx** — Autodesk FBX (binary) · binary records · spec: closed (Autodesk FBX SDK)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FBX binary | 6.x on | 'Kaydara FBX Binary  ' then version uint32 (see patterns/fbx.hexpat) | WerWolv/ImHex-Patterns | patterns/fbx.hexpat; tests/patterns/test_data/fbx.hexpat.fbx |

**.glb, .gltf** — glTF · JSON or binary · spec: published: Khronos

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2 binary | 2017- | 'glTF' magic | WerWolv/ImHex-Patterns | patterns/gltf.hexpat; tests/patterns/test_data/gltf.hexpat.glb |

**.stl** — STL (ASCII and binary) · text or binary · spec: published (informal)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STL binary and EBU STL | - | 80-byte header and count | WerWolv/ImHex-Patterns | patterns/stl.hexpat, patterns/ebu_stl.hexpat |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [WerWolv/ImHex-Patterns](https://github.com/WerWolv/ImHex-Patterns) | spec/notes | .3ds .blend .fbx .glb .stl | 3ds: chunk-level (3DS mesh/editor/version chunks); blend: header plus DNA; fbx: binary header; gltf: glb; stl: binary and EBU | ImHex Pattern Language | GPL-2.0 · facts (port only if "or later") | 1054 | 2026-11-08 | The 3DS chunk enum is the quickest list of chunk IDs to check Rodeo's 3DS reader against; the blend pattern shows the block layout incl. the thumbnail. GPL-2.0 (GitHub). Not 3ds Max: patterns/max_v104.hexpat is a Mechanized Assault and Exploration game save (its name matches 'max' only). The ImHex magic/ folder has no CAD signatures (only Arma 3, Nintendo Switch and PE). |

**Gaps:** No ImHex pattern for DWG, SKP, RVT, 3DM, SLDPRT or any legacy app above.

<sub>Searched: git tree of WerWolv/ImHex-Patterns for cad, dwg, dxf, skp, 3ds, max, blend, fbx, stl, step, iges, revit, rhino, vw, mcd, macdraw, canvas, read patterns/max_v104.hexpat and 3ds.hexpat</sub>

## SweetScape 010 Editor templates

_SweetScape Software · active_

**.3ds** — 3D Studio (3DS) scene (the official template says 3D Studio MAX scene files) · chunked binary · spec: closed (community templates derived from it)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS chunked files | - | chunk tree from offset 0 (official template 'CAD 3DS.bt') | — | https://www.sweetscape.com/010editor/repository/templates/ (search snippet, not fetched) |

**.stl** — binary STL · binary · spec: published (informal)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| binary STL | - | 80-byte header | — | official repository STL.bt (search snippet) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [jandk/010-templates](https://github.com/jandk/010-templates) | spec/notes | .3ds .stl | game archives, models and asset formats per the description; 3DS or STL templates not checked in the tree | 010 Editor templates (.bt) | MIT · port | 0 | 2026-11-28 | Only as a check for 3DS chunk layout if a 3DS template is in the tree; the official SweetScape repository is the better source. MIT (GitHub). The official SweetScape repository is not on GitHub. |
| [Synide/010-Editor-Templates](https://github.com/Synide/010-Editor-Templates) | spec/notes |  | Modo and games per the description; no CAD template confirmed | 010 Editor templates (.bt) | none · facts only | 28 | 2020-04-09 | Not useful for CAD on what was read. No licence on GitHub; last push 2020. |
| [henrygab/010editor_binary_templates](https://github.com/henrygab/010editor_binary_templates) | spec/notes |  | not read | 010 Editor templates (.bt) | none · facts only | 0 | 2019-12-31 | Possible 3DS or DWG template; not checked. No licence on GitHub; last push 2019. Not an official SweetScape repository (the official search snippet said so). |
| [ViRb3/010-editor-templates](https://github.com/ViRb3/010-editor-templates) | spec/notes |  | not read | 010 Editor templates (.bt) | none · facts only | 1 | 2022-02-22 | Possible CAD template; not checked. No licence on GitHub; last push 2022. |

**Gaps:** No open DWG or SKP 010 template was found in these results.

<sub>Searched: WebSearch: 010 Editor template CAD dwg 3ds sketchup skp github</sub>

## Synalyze It! grammars

_Synalysis · active_

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [synalysis/Grammars](https://github.com/synalysis/Grammars) | spec/notes |  | no CAD or 3D grammar seen in the results (bplist, bson, bitmap, pyc, cv, elm and others) |  | MIT · port | 101 | 2024-09-19 | None for CAD on what was read. MIT (GitHub). Grammar tree not fully read. Third-party grammars found by search (tibiamaps/tibia-map-grammar, nidem/kerberosgrammar) are not CAD. |

**Gaps:** No Synalyze It! grammar for DWG, DXF, SKP, 3DS or any app in this group was found.

<sub>Searched: WebSearch: Synalyze It! binary grammar CAD dwg 3ds, GitHub guessed names SynalyzeIt/Grammars and Synalyze/Grammars (404)</sub>

## Hachoir

_Victor Stinner (community) · active_

**.3ds** — 3D Studio chunk file · chunked binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS file format version chunk | - | chunk 0x0002 'File version' (UInt32) inside main chunk 0x4D4D | vstinner/hachoir | hachoir/parser/misc/file_3ds.py readVersion(), chunk_id_by_type |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [vstinner/hachoir](https://github.com/vstinner/hachoir) | read | .3ds | 3DS: reads the file-version chunk value and the main, materials/objects and other chunk types; per-version behaviour not separated | Python | GPL-2.0 · facts (port only if "or later") | 673 | 2026-11-16 | A short 3DS chunk parser that reads the version field, a second reference for Rodeo's 3DS reader alongside Blender's. GPL-2.0 (GitHub). The repo has no DWG, SKP or Max parser; 'file_3do' is a different (game-console) format. |

**Gaps:** No DWG, SKP, MAX, MiniCAD or other app format parser in Hachoir.

<sub>Searched: GitHub tree of vstinner/hachoir for cad, dwg, 3ds, blend, dxf, skp, autocad, 3d, mesh, obj</sub>

## Apache Tika (CAD parsers)

_Apache Software Foundation · active_

**.dwg** — AutoCAD drawing (metadata and text) · custom binary · spec: partial: LibreDWG notes and Tika code

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD DWG 2000 to 2010 and mechanical 2004-2007 | 2000-2010 | version release names come from the test file names (AC1015, AC1018, AC1021, AC1024, AC1027, AC1032); the parser was not read for the byte check | apache/tika | tika-parser-cad-module test resources testDWG2000.dwg, testDWG2004.dwg, testDWG2007.dwg, testDWG2010.dwg, testDWGmech2004..2007.dwg, testDWG-AC1027.dwg, testDWG-AC1032.dwg; DWGParser.java |

**.dgn** — MicroStation DGN v8 drawing · OLE2 (POIFS) for v8 · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MicroStation DGN 8 (image/vnd.dgn; version=8) | MicroStation 95 and later (v8 files) | OLE2 container with v8 streams; DGN7 test file kept as a separate case | apache/tika | DGN8Parser.java (SUPPORTED_TYPES image/vnd.dgn; version=8; POIFS container branch); test testDGN7.dgn and testDGN8.dgn |

**.skp** — SketchUp model · UTF-16 header then OLE-like CDib (to 2020) or zip (later) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SketchUp to 2020 (CDib preview) | SketchUp 1-2020 | 'SketchUp Model' as length-prefixed UTF-16LE, then the version string; CDib record (class tag ff ff, schema 3) holds the preview | apache/tika | SketchUpParser.java class comment |
| SketchUp 2021 and later (zip) | 2021- | zip begins a few bytes after the version string; meta/model_thumbnail.png and meta/preview_thumbnail.png inside | apache/tika | SketchUpParser.java class comment |

**.blend** — Blender scene · custom binary (blocks) · spec: published: Blender source

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Blender (incl. compressed) | 2.x-4.x | BLENDER header; BlendCompression handles compressed blends | apache/tika | tika-parser-cad-module BlenderDetector.java, BlenderParser.java, BlendCompression.java |

**.prt** — CADKEY part/drawing (text extraction only) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CADKEY PRT (test files testCADKEY.prt, testCADKEY2.prt) | CADKEY (1990s) | not documented in the parser | apache/tika | prt/PRTParser.java (class comment: 'basic text extracting parser for the CADKey PRT') |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [apache/tika](https://github.com/apache/tika) | metadata/preview | .dwg .dgn .skp .blend .prt | DWG 2000-2010 and 2013+ (AC1027, AC1032 test files), DGN 8 (DGN7 test file present), SketchUp through the 2020 CDib preview and the zip thumbnails after, Blender (compressed and plain), CADKEY PRT text | Java | Apache-2.0 · port | 4180 | 2026-12-05 | SketchUp's UTF-16 header and the CDib-then-zip thumbnail split is the clearest description read so far of how to get a preview out of an .skp file, and the Tika DWG tests list which AutoCAD releases have been read. Apache-2.0. Tika's DWG parser may depend on LibreDWG or a Java reader; not confirmed in the files read. |

**Gaps:** Tika has no Rhino, Revit, Archicad, Vectorworks, 3DS or LightWave parser in the cad module tree.

<sub>Searched: GitHub tree of apache/tika (8,209 paths) for cad, dwg, 3ds, sketchup, autocad, dgn, ifc, max, dwf, prt</sub>

## ExifTool

_Phil Harvey · active_

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [exiftool/exiftool](https://github.com/exiftool/exiftool) | metadata/preview |  | no CAD or 3D module found | Perl | GPL-3.0 · port | 5357 | 2026-12-03 | None for CAD on what was checked; ExifTool's generic OLE and XMP tags could read a Rodeo file's document properties if we ever need them. GPL-3.0 (GitHub). Code search may miss tags inside ExifTool.pm itself; not read end to end. |

**Gaps:** ExifTool does not appear to read DWG, SKP, 3DS, RVT, 3DM or SLDPRT metadata.

<sub>Searched: GitHub directory listing of lib/Image/ExifTool (CAD and 3D names), gh search code 'AutoCAD' and '3DS' in exiftool/exiftool</sub>

## libmagic (file)

_Christos Zoulas and file developers · active_

**.dwg** — AutoCAD drawing, one magic string per release · custom binary · spec: partial: LibreDWG notes

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD releases 1.0 to 2021 (AC1.2 to AC1035) | 1982-2020 | 6-char ASCII at offset 0: MC0.0, AC1.2, AC1.3, AC1.40, AC1.50, AC2.10, AC2.21, AC2.22, AC1001, AC1002, AC1003, AC1004 (R9), AC1006 (R10), AC1009 (R11/12), AC1012 (R13), AC1013 (R13c3), AC1014 (R14), AC1015 (2000), AC1018 (2004), AC1021 (2007), AC1024 (2010), AC1027 (2013), AC1032 (2018), AC1035 (2021) | file/file | magic/Magdir/cad (file 1.33 rules, 2026/10/22) |

**.dgn** — Bentley/Intergraph MicroStation drawing and cell library · binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MicroStation DGN 2D or 3D | MicroStation (1990s-) | binary rules in magic/Magdir/cad: a 0x0809 short at the start and 0x02FE at offset 2 of the sub-record; 2D or 3D from bit 0x40 of the byte at 1214 (rule-based, not tested on a file) | file/file | magic/Magdir/cad rules 'Bentley/Intergraph Microstation CAD drawing' |

**** — Kompas-3D drawing (Russian CAD) · binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Kompas drawing 5.8 to 12.0 SP1 | 5.8-12.0 | 'KF' at 0, then a 32-bit version value at offset 2 (e.g. 0x4E00000C for 12.0 SP1) | file/file | magic/Magdir/cad 'Kompas drawing' rules |

**.step, .stp** — STEP (ISO 10303-21) exchange file · text · spec: published: ISO 10303-21

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| STEP Part 21 | - | 'ISO-10303-21;' at offset 0 | file/file | magic/Magdir/cad 'STEP File' |

**.glb, .fbx, .ply, .wrl, .x3d, .dae, .3mf, .amf** — 3D interchange formats (glTF, FBX binary, PLY, VRML, X3D, COLLADA, 3MF, AMF) · binary or XML · spec: published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF binary | 2.0 | 'glTF' then uint32 version (4) and length (8) | file/file | magic/Magdir/cad |
| FBX binary | 6.x- | 'Kaydara FBX Binary  ' then uint32 version | file/file | magic/Magdir/cad |
| PLY | - | 'ply' newline then 'format ascii' or 'format binary' and version | file/file | magic/Magdir/cad |
| VRML 1.0 and VRML 97 | - | '#VRML V1.0 ascii' and '#VRML V2.0 utf8' | file/file | magic/Magdir/cad |
| X3D and COLLADA (XML) | - | XML with '<!DOCTYPE X3D' or '<COLLADA' within 1000 bytes | file/file | magic/Magdir/cad |

**.blend** — Blender scene with version · binary · spec: published: Blender source

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Blender 2.5 to 4.x (32-bit and 64-bit pointers) | 2.5+ | 'BLENDER' at 0, then '_' or '-' (pointer size), 'v' or 'V' (endian), then the 3-digit version | file/file | magic/Magdir/blender |

**** — AutoCAD slide · binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD Slide version 2 | AutoCAD (1990s) | 'AutoCAD Slide' then CR LF, 1A, 00 at 0; version 2 byte at offset 17 | file/file | magic/Magdir/cad |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [file/file](https://github.com/file/file) | spec/notes | .dwg .dgn .step .glb .fbx .ply .wrl .x3d .dae .3mf .amf .blend .kdw | DWG releases to AC1035, DGN v8 and v7 markers, Kompas 5.8 to 12.0, Blender pointer size and version digits, glTF/FBX/PLY/VRML | C | BSD (from LICENSE) · port | 1707 | 2026-12-03 | The DWG marker table (every AutoCAD release string from AC1.2 to AC1035 with its year) is the cheapest source of version markers for docs/VERSIONS.md; the Blender rule shows the 3-digit version in bytes 9-11. GitHub mirror is read-only and says not to send pull requests; the bug tracker is authoritative. GitHub licence reported as NOASSERTION (file's own BSD-2-style licence). Mirror pushed 2026-12-03. |

**Gaps:** magic/Magdir/cad has no 3DS, SKP, 3DM, RVT, SLDPRT, MAX or Archicad rule; the broader Magdir list was not fully searched (a full grep over every Magdir file timed out).

<sub>Searched: magic/Magdir/cad (full read), magic/Magdir/blender (read), grep of the Magdir listing for 3DS, sketchup, rhino, archicad, vectorworks, revit, solidworks, lightwave, softimage (timed out; not complete)</sub>

## TrID

_Marco Pontello · active_

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [dubfr33/trid](https://github.com/dubfr33/trid) | spec/notes |  | triddefs.trd mirror; CAD definitions not checked | Python | none · facts only | 7 | 2016-07-08 | Possible CAD signatures, unverified; the definitions file is large and was not read. No licence on GitHub; last push 2016. |
| [Byxs20/trid](https://github.com/Byxs20/trid) | spec/notes |  | triddefs.trd only (per search snippet); not read |  | none · facts only | 2 | 2022-10-10 | Same as above. No licence on GitHub; last push 2022. |
| [attilabuti/trid](https://github.com/attilabuti/trid) | read |  | none (Go package that calls TrID) | Go | MIT · port | 0 | 2024-08-01 | None; a wrapper around the TrID program. MIT (GitHub). |

**Gaps:** Definitions for SketchUp, 3DS or DWG were not found in any open repo read; the official definitions archive (mark0.net, 22,898 XML definitions) was not downloaded.

<sub>Searched: WebSearch: TrID TRID.DEF sketchup 3ds dwg definitions github</sub>

## Preview and thumbnail extractors (CAD)

_various (open source) · active_

**.dwg** — AutoCAD preview bitmap (BMP/WMF in the header) · custom binary · spec: partial: LibreDWG

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DWG preview section (2000 and later with preview) | 2000- | THUMBNAILIMAGE section in the DWG header (LibreDWG dwgbmp) | LibreDWG/libredwg, IOExtend/DwgIO, mattmy/laravel-dwg-converter | mattmy/laravel-dwg-converter README (dwgbmp thumbnail); IOExtend/DwgIO README ('dwgio preview') |

**.sldprt, .sldasm, .slddrw** — SolidWorks saved preview (PNG or DIB) · OLE/CFB (pre-2015) and a section container (2015+) · spec: closed (projects read the stream)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SolidWorks OLE files (before 2015) | to 2014 | root stream 'PreviewPNG' (or length-prefixed 'Preview' DIB) | cmeister2/catwalk3d, weianweigan/sldfile, markwoozley/Icon-image | catwalk3d PR #36 description; sldfile README (CFB and section archive); Icon-image README |
| SolidWorks 2015 and later container | 2015- | section archive with the preview image (not OLE) | weianweigan/sldfile, schwitters/openswx, MeKo-Tech/sw-viewer-core | sldfile README; openswx README (stored full-sheet preview); sw-viewer-core README (thumbnail fallback) |

**.3dm** — Rhino saved preview (ON_WindowsBitmap) · OpenNURBS archive · spec: published: OpenNURBS (McNeel, source)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Rhino 3 to 8 saved viewport preview | Rhino 3-8 | preview chunk in the OpenNURBS properties block (Rhino saves it only when 'Save Small' is unchecked) | kartikddoshi/Rhino3dmViewer, cmeister2/catwalk3d, rudalabs/TeamCraft | kartikddoshi/Rhino3dmViewer README (ON_WindowsBitmap via OpenNURBS CLI, Save Small note); cmeister2/catwalk3d PR #37; TeamCraft PR #205; developer.rhino3d.com extracting-thumbnail-preview-images (search snippet) |

**.skp** — SketchUp preview (CDib to 2020, zip thumbnails 2021+) · custom binary then zip · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SketchUp to 2020 and 2021+ | all | see Apache Tika entry | apache/tika | SketchUpParser.java class comment |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [IOExtend/DwgIO](https://github.com/IOExtend/DwgIO) | metadata/preview | .dwg | reads DWG files without AutoCAD and exports the stored preview | C# | MIT · port | 1 | 2026-12-04 | Another DWG reader with a preview command, for cross-checking our DWG preview extraction. MIT (GitHub); pushed 2026-12-04. |
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | metadata/preview | .dwg | DWG releases R13 to 2018 (per the dwg-2d group file); dwgbmp command writes the preview | C | GPL-3.0 · port | 1702 | 2026-12-05 | The reference DWG preview extractor (dwgbmp) and the DWG header parser. GPL-3.0 (GitHub). Mirror of the upstream project. |
| [mattmy/laravel-dwg-converter](https://github.com/mattmy/laravel-dwg-converter) | metadata/preview | .dwg | via LibreDWG dwgbmp (versions as LibreDWG) | PHP | MIT · port | 0 | 2026-11-27 | Confirms dwgbmp is the thumbnail route; no own code to take. MIT (GitHub). |
| [cmeister2/catwalk3d](https://github.com/cmeister2/catwalk3d) | metadata/preview | .sldprt .sldasm .slddrw .3dm | SolidWorks saved previews (OLE PreviewPNG, Preview DIB), Rhino 3 to 8 viewport images; snapshot tests per format | Rust | MIT (from LICENSE) · port | 3 | 2026-12-05 | Clear split of SolidWorks preview streams (PreviewPNG first, DIB fallback) and the Rhino viewport-image reader with CRC and DIB checks. Licence NOASSERTION on GitHub; check LICENSE before reuse. |
| [weianweigan/sldfile](https://github.com/weianweigan/sldfile) | read+write | .sldprt .sldasm .slddrw | legacy CFB and section-archive (2015+) SolidWorks containers, PNG and BMP preview export | C# | PolyForm-Noncommercial (from LICENSE) · facts only | 10 | 2026-11-17 | Reference for both SolidWorks containers in one library. Licence NOASSERTION on GitHub. |
| [schwitters/openswx](https://github.com/schwitters/openswx) | metadata/preview | .sldprt .sldasm .slddrw | 2015+ section container as implied by the description; pre-2015 not stated | C++ | MIT · port | 53 | 2026-10-26 | C++ reference for the 2015+ SolidWorks preview. MIT (GitHub); last push 2026-10-26. |
| [MeKo-Tech/sw-viewer-core](https://github.com/MeKo-Tech/sw-viewer-core) | metadata/preview | .sldprt .sldasm | display meshes and the embedded thumbnail; versions not stated | TypeScript | MIT · port | 0 | 2026-11-21 | Browser-side decoder; the thumbnail fallback is a short route for a Rodeo preview. MIT (GitHub). |
| [markwoozley/Icon-image](https://github.com/markwoozley/Icon-image) | metadata/preview | .sldprt .sldasm .slddrw | old OLE and 2015+ container (per search snippet) | C++ | none · facts only | 0 | 2026-11-22 | Windows Explorer thumbnail provider for both containers. No licence on GitHub. |
| [kartikddoshi/Rhino3dmViewer](https://github.com/kartikddoshi/Rhino3dmViewer) | metadata/preview | .3dm | reads the saved ON_WindowsBitmap preview with OpenNURBS; versions per OpenNURBS | C# | MIT · port | 0 | 2026-11-21 | Confirms that a Rhino preview comes out of the OpenNURBS property block and that Save Small removes it. MIT (GitHub). |
| [rudalabs/TeamCraft](https://github.com/rudalabs/TeamCraft) | read | .3dm .sldprt | Rhino 1-8 through the OpenNURBS archive (per PR #205 snippet); SolidWorks 2015+ previews; pre-2015 OLE not covered | Rust | MPL-2.0 · port | 0 | 2026-11-30 | Fallback to a stored bitmap when a model was saved without meshes; compare with Rodeo's own 3dm reader. MPL-2.0 (GitHub). An open-source PDM/PLM app, so it is more than a preview tool. |
| [LunarWerxs/SageThumbs-2k](https://github.com/LunarWerxs/SageThumbs-2k) | metadata/preview | .dwg .skp .3dm | claims CAD thumbnails for 366 file types (CAD list not read) | Rust (GitHub reports PowerShell) | PolyForm-Noncommercial (from LICENSE) · facts only | 534 | 2026-12-05 | Shows which CAD types a thumbnail provider covers; not read in detail. GitHub licence NOASSERTION; the listed CAD formats were not confirmed. |
| [apache/tika](https://github.com/apache/tika) | spec/notes | .3dm .dwg .skp .sldasm .slddrw .sldprt | DWG 2000-2010 and 2013+ (AC1027, AC1032 test files), DGN 8 (DGN7 test file present), SketchUp through the 2020 CDib preview and the zip thumbnails after, Blender (compressed and plain), CADKEY PRT text | Java | Apache-2.0 · port | 4180 | 2026-12-05 | SketchUp's UTF-16 header and the CDib-then-zip thumbnail split is the clearest description read so far of how to get a preview out of an .skp file, and the Tika DWG tests list which AutoCAD releases have been read. Apache-2.0. Tika's DWG parser may depend on LibreDWG or a Java reader; not confirmed in the files read. Added to this app so covered_by agrees with repos. Added to this app so covered_by agrees with repos. |

Closed SDKs (context only, nothing to ship): [RhinoCommon File3dm.ReadPreviewImage / GetPreviewImage](https://developer.rhino3d.com/guides/cpp/extracting-thumbnail-preview-images/) (McNeel SDK, free with Rhino developer tools; needs Rhino for RhinoCommon).

**Gaps:** No open Revit (.rvt) thumbnail extractor found. No open Vectorworks (.vwx) or Archicad (.pln) preview route found in these searches (Rodeo's own reader is the closest). The Shell-Thumbs DWG shell extension named in one search result returned 404 on GitHub and was dropped.

<sub>Searched: WebSearch: github DWG thumbnail extractor preview from dwg, WebSearch: github SolidWorks sldprt preview thumbnail PreviewPNG, WebSearch: github rhino 3dm preview thumbnail opennurbs, gh search repos 'dwg thumbnail extractor', 'sldprt thumbnail', 'sketchup skp thumbnail', 'vectorworks vwx thumbnail preview', 'rhino 3dm thumbnail', 'revit rvt thumbnail extractor' (empty)</sub>

## 3ds Max

_Autodesk · active_

**.max** — 3ds Max scene (also Autodesk Viz scene; unverified) · OLE/CFB (Compound File Binary) with named streams and nested chunks · spec: partial: https://github.com/Tzeentchnet/BlenderMax/blob/main/docs/file-structure.md (researcher notes; the .max serialization is proprietary)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ClassDirectory (oldest, unnumbered class table) | not mapped by sources | stream named 'ClassDirectory' in the CFB directory | Tzeentchnet/BlenderMax, nrgsille76/io_scene_max | Tzeentchnet/BlenderMax docs/file-structure.md (Common named streams table, 'Confirmed') |
| ClassDirectory2 (legacy numbered variant) | not mapped by sources | stream 'ClassDirectory2' | Tzeentchnet/BlenderMax, nrgsille76/io_scene_max | Tzeentchnet/BlenderMax docs/file-structure.md |
| ClassDirectory3 (newer per-file class table) | not mapped by sources | stream 'ClassDirectory3' (probed first by BlenderMax) | Tzeentchnet/BlenderMax, nrgsille76/io_scene_max | Tzeentchnet/BlenderMax docs/file-structure.md |
| 3ds Max 2010 and later (asset table) | 2010- | streams 'FileAssetMetaData2' or 'FileAssetMetaData3' (asset GUID to path table) | Tzeentchnet/BlenderMax | Tzeentchnet/BlenderMax docs/file-structure.md (common streams table; scene-data.md texture paths) |
| Compressed .max (zip wrapper, 3ds Max up to 2023) | to 2023 | stream envelope root value 0x8B1F and zlib/gzip-compatible data (BlenderMax, 'tentative') | Tzeentchnet/BlenderMax, nrgsille76/io_scene_max | Blender Extensions page for io-scene-max (compressed files only as .zip and 3ds Max up to 2023; search snippet); BlenderMax file-structure.md 'Stream envelope and compression' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [nrgsille76/io_scene_max](https://github.com/nrgsille76/io_scene_max) | read | .max | Extension page: compressed files only as .zip and only up to 3ds Max 2023; 'legacy MAX files' and 2026 metadata added in later versions (version history, search snippet); no version table in the README | Python | GPL-2.0 · facts (port only if "or later") | 100 | 2026-11-28 | A working Blender reader for .max that Rodeo could cross-check against for meshes, materials and UV; its README says textures must sit beside the .max file. GPL-2.0 on GitHub (the extension page says GPL v3 or later in one search result, not confirmed). Blender 4.2 LTS and later. Extension version 1.9.2 on Blender's page vs 1.9.4 on GitHub. Free: no 3ds Max install needed. |
| [Tzeentchnet/BlenderMax](https://github.com/Tzeentchnet/BlenderMax) | read+write | .max | ClassDirectory, ClassDirectory2 and ClassDirectory3 scene variants; 3ds Max 2010+ asset tables; editable mesh and poly, modifiers, XRef; compressed streams tentative; 'version-specific' support stated in its limitations | Python | GPL-3.0 · port | 0 | 2026-12-05 | The best written description of the .max container so far: CFB streams, the three class-directory variants and the chunk framing (2-byte type, signed 4-byte size with container bit). The docs warn that the CFB header version is not a 3ds Max release number. GPL-3.0 (GitHub); pushed 2026-12-05. Targets Blender 5.2 LTS (so it is a fork of nrgsille76/io_scene_max). Docs are researcher-facing and mark some parts tentative. |

Closed SDKs (context only, nothing to ship): [Autodesk 3ds Max SDK](https://help.autodesk.com/view/3DSMAX/ (SDK is in the 3ds Max install)) (Class_ID constants referenced by BlenderMax; needs a 3ds Max install to get the headers; not used).

**Gaps:** No source maps the ClassDirectory variants or the chunk types to 3ds Max release years, so the version column for .max stays open. Autodesk Viz .max files were not checked separately. Stream-level compression beyond 0x8B1F is tentative in BlenderMax. The Blender add-on question is answered: an open Blender add-on imports .max (NRGSille's io_scene_max, and BlenderMax as a fork).

<sub>Searched: gh search repos 'import 3ds max .max blender' and 'Import Autodesk MAX blender' (rate-limited, then retried), WebSearch: Blender extension import Autodesk 3ds Max .max; Import Autodesk MAX blender NRGSille, Blender extensions page for io-scene-max (403 to WebFetch; facts from search snippets), GitHub search for ImHex max_v104 false positive, gh api Tzeentchnet/BlenderMax docs/file-structure.md and README, gh api nrgsille76/io_scene_max README</sub>

## Assimp (import reference for legacy 3D)

_Open Asset Import Library project · active_

**.cob, .scn** — trueSpace (Caligari) object and scene (importer) · text and binary flavours · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| trueSpace COB/SCN importer (text and binary flavours) | trueSpace 1-7 | see the trueSpace entry (V00.01A, V00.01B) | assimp/assimp | code/AssetLib/COB/COBLoader.cpp ('TrueSpace COB/SCN importer', aiImporterFlags_SupportTextFlavour \| aiImporterFlags_SupportBinaryFlavour) |

**.lwo, .lws** — LightWave object and scene · IFF · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LWOB and LWO2 | LightWave 3D | FORM then 'LWOB' or 'LWO2' (AI_LWO_FOURCC_LWOB, AI_LWO_FOURCC_LWO2) | assimp/assimp | code/AssetLib/LWO/LWOFileData.h; LWOBLoader.cpp; LWOLoader.cpp |

**.3ds** — 3D Studio mesh · chunked binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS importer | - | chunk tree; version not separated in this pass | assimp/assimp | doc/Fileformats.md importer list |

**.xsi** — Softimage XSI (ASCII) scene · text · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| XSI importer | Softimage XSI 3-7 | text header; version not checked | assimp/assimp | doc/Fileformats.md ('X' importer) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [assimp/assimp](https://github.com/assimp/assimp) | read | .cob .scn .lwo .lws .3ds .xsi .obj .dxf .fbx .dae .ply .stl | COB/SCN text and binary, LWO (LWOB and LWO2), 3DS (version not separated), XSI (version not checked), DXF, OBJ | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | Only route in this group to read trueSpace .cob/.scn; its LWO loader gives the LWOB and LWO2 markers; its 3DS loader is a second check for Rodeo's 3DS v3 reader. GitHub reports NOASSERTION; the project is a BSD-style licence (check LICENSE before shipping code). Last push 2026-12-05. |
| [jrbedard/3d-converter](https://github.com/jrbedard/3d-converter) | read | .3ds .xsi .lwo .ma .mb .dxf .obj | not stated beyond the README list; 3DS and XSI versions not checked | C++ | MIT · port | 183 | 2014-10-18 | A small C++ converter that reads 3DS and XSI; useful as a third 3DS and XSI reference. MIT (GitHub). Last push 2014; abandoned. |

**Gaps:** Assimp does not read .max, Ray Dream, Infini-D, Electric Image, Imagine .iob, form-Z, Strata, Bryce or Lightscape.

<sub>Searched: Assimp doc/Fileformats.md importer list, code/AssetLib/COB/COBLoader.cpp, code/AssetLib/LWO/LWOFileData.h, gh search repos 3d converter (jrbedard)</sub>

## Blender add-ons for 3D Studio and Autodesk MAX (3DS and .max)

_Blender Foundation and community · active_

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [blender/blender-addons](https://github.com/blender/blender-addons) | read+write | .3ds | 3DS import and export (version 2.5.1 of the add-on, Blender 4.2.0 minimum per bl_info); chunk version not separated | Python | none · facts only | 394 | 2025-06-17 (archived) | Blender's own 3DS reader and writer are the most used open 3DS code; a reference for the 3DS chunk layout Rodeo reads (v3). GPL-2.0-or-later (SPDX header in __init__.py). |
| [nrgsille76/io_scene_max](https://github.com/nrgsille76/io_scene_max) | read | .max | see the 3ds Max entry | Python | GPL-2.0 · facts (port only if "or later") | 100 | 2026-11-28 | See the 3ds Max entry. Same repo as in the 3ds Max entry. |

**Gaps:** No Blender add-on for legacy 3D formats of this group (Ray Dream, Imagine, Infini-D, Electric Image, Strata, Lightscape, Softimage HRC) was found.

<sub>Searched: blender/blender-addons tree (io_scene_3ds), WebSearch: Blender add-on 3ds Max .max extensions</sub>

## BlenderMax (3ds Max .max fork)

_community · active_

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Tzeentchnet/BlenderMax](https://github.com/Tzeentchnet/BlenderMax) | read+write | .max | see the 3ds Max entry | Python | GPL-3.0 · port | 0 | 2026-12-05 | The most detailed .max container notes found; see the 3ds Max entry. GPL-3.0. Blender 5.2 LTS. Listed again so a reader of this group sees the fork. |

**Gaps:** No version table from any source for .max releases.

<sub>Searched: Tzeentchnet/BlenderMax README and docs</sub>

## TurboCAD

_IMSI (IMSI Design) · active_

**.tcw, .tct** — 2D and 3D drawing (TCW) and drawing template (TCT) · OLE2 (Microsoft Compound File) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| TurboCAD for Windows TCW | TurboCAD for Windows (version list not in source) | OLE2 magic D0 CF 11 E0 A1 B1 1A E1; no version string listed | — | https://fileformats.archiveteam.org/wiki/TCW (fetched) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [Turuboviewer](https://www.turbocad.com/content/turboviewer) (free viewer by TurboCAD; reads TCW among other formats; not a format SDK).

**Gaps:** No open reader or spec of TCW/TCT versions was found. OLE2 streams could be exposed with any CFB reader (the Archive Team page says the format is OLE2), but the drawing streams are undocumented. Export to DXF, DWG or STEP from TurboCAD is the documented route.

<sub>Searched: WebFetch fileformats.archiveteam.org/wiki/TCW, WebSearch: TurboCAD .tcw .tct file format specification reader open source</sub>

## DesignCAD

_Upperspace (DesignCAD) · active_

**.dc, .dw2, .dc2, .dc3** — 2D drawing (binary .dc, .dw2 'DesignCAD 2D Version 8 Drawing'; ASCII .dc2/.dc3 variants reported by one site, unverified) · custom binary (ASCII variants reported) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DesignCAD 2D version 8 (.dw2) | DesignCAD 8 | not known | — | PC Matic file-extension listing (search snippet; low confidence) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [DesignCAD Viewer](https://www.upperspace.com/) (free viewer and printer for DW2 files (forum post); not open source).

**Gaps:** No open reader, spec or version marker for DesignCAD .dc or .dw2 was found. Export to DXF or DWG from DesignCAD is the route suggested in forum posts (not verified).

<sub>Searched: WebSearch: DesignCAD .dc .dw2 file format open source reader</sub>

## Generic CADD (General CADD Pro)

_Generic Software (later General CADD Pro) · unclear (replaced by General CADD Pro; discontinuation date not found)_

**.gcd, .gxd** — Generic CADD drawing (.gcd) and General CADD Pro drawing (.gxd) · unknown (no spec found) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Generic CADD .gcd | 1990s (users report files back to 1992 read by General CADD) | not found | — | search snippets (fileinfo.com, Autodesk community; not fetched) |
| General CADD Pro .gxd | later | not found | — | search snippet |

No open-source projects found.

**Gaps:** No open reader, spec or magic for .gcd or .gxd. Note that .gcd is also a disc-image extension (Prassi), so an extension check alone misleads.

<sub>Searched: WebSearch: Generic CADD .gcd .gxd file format reader open source</sub>

## AutoSketch

_Autodesk (discontinued 2016) · discontinued (2016)_

**.skd** — AutoSketch drawing database (DOS and early Windows) · custom binary (ASCII header line) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoSketch DOS 1-3 and Windows 2.x (.skd) | DOS 1-3, Windows 2.x (1980s-1990s) | 'AutoSketch drawing database' ASCII at offset 0; a blog reports a version value at byte 0x1D9 (unverified) | — | https://fileformats.archiveteam.org/wiki/AutoSketch (fetched); preservation.tylerthorsted.com blog (search snippet) |

**.skf** — AutoSketch drawing (Windows) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoSketch Windows 5-10 (.skf) | Windows 5-10 (1990s-2000s) | bytes 0A 00 00 00 00 0B 03 34 at offset 0, then 2 bytes of version | — | https://fileformats.archiveteam.org/wiki/AutoSketch (fetched) |

**.skt** — AutoSketch template · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| template | - | as .skf (not checked) | — | Archive Team AutoSketch page |

No open-source projects found.

**Gaps:** No open reader. The .skd version byte (0x1D9 per a blog) and the .skf version bytes are not mapped to releases by any source found. The AutoSketch 2.1 patch converts old .skd files (per Archive Team) but is not open.

<sub>Searched: WebFetch fileformats.archiveteam.org/wiki/AutoSketch, WebSearch: AutoSketch .skd .skf file format reader open source Autodesk</sub>

## Ashlar Vellum and Graphite

_Ashlar-Vellum · active (Graphite is current)_

**.vlm** — Vellum 2D and 3D drawing (older) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Vellum (VLM) | Vellum (1990s) | not found | — | https://fileformats.archiveteam.org/wiki/VLM (search snippet) |

**.vc6** — Graphite 2D and 3D drawing · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Graphite (VC6) | Graphite (2000s-) | bytes 00 AB CD E0 00 at offset 0 (Archive Team; not checked against a file) | — | https://fileformats.archiveteam.org/wiki/VC6 (search snippet) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [Graphite Share](https://ashlar.com/products/share.html) (free viewer that opens, views, prints and exports Graphite and older Vellum 2D and 3D files (vendor page)).

**Gaps:** No open reader or spec for VC6 or VLM. The VC6 magic is from an Archive Team page and was not checked against any file.

<sub>Searched: WebSearch: Ashlar Vellum .vc6 .vlm reader open source Graphite, WebFetch fileformats.archiveteam.org VC6 (search snippet only)</sub>

## PowerCADD

_Engineered Software · active (PowerCADD 2020s)_

**.pc6, .pc7** — PowerCADD drawing (extensions reported by directory sites; no plain .pc confirmed) · custom binary (Mac) · spec: closed (a PowerCADD forum post says the format is not well documented)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PowerCADD (PRONOM fmt/1201) | PowerCADD (1990s on) | '????' then 02 57 02 57 at offset 0 | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt1201.xml |
| PowerCADD 6 and 7 (.pc6, .pc7) | 6, 7 | not known | — | file-extension sites (low confidence) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .pc6 .pc7 | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

**Gaps:** No open reader for PowerCADD. The only route found is PowerCADD itself on Mac, plus a forum suggestion that the vendor export an XML translator (not known to exist).

<sub>Searched: WebSearch: PowerCADD file format .pc Mac CAD version reader open source</sub>

## ClarisCAD

_Claris · discontinued (1990s)_

**** — ClarisCAD drawing (Mac; extension not known) · custom binary (Mac file type CAD2, creator CCAD) · spec: closed (a RealCADD forum post says it is not public)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ClarisCAD (file type CAD2, creator CCAD) | 1990s | Mac file type 'CAD2' and creator 'CCAD' (not the file bytes; a blog post) | — | cad-3d.blogspot.com 'Digital Archeology' (search snippet) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [Claris translator (ClarisCAD to DXF)](http://cad-3d.blogspot.com/2013/03/digital-archeology-recovering-old.html) (original Claris utility, Mac; a commercial one-step translator also exists (price per search snippet)).

**Gaps:** No open reader or spec for ClarisCAD. The route is the original app (run in Classic emulation or SheepShaver, an open-source emulator) and DXF export.

<sub>Searched: WebSearch: ClarisCAD file format reader open source</sub>

## MacDraw, MacDraw Pro, MacDraw II

_Apple (MacDraw), Claris (MacDraw Pro) · discontinued (1990s)_

**** — MacDraw drawing (no extension on Mac; PRONOM has no extension) · custom binary (Mac) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MacDraw 0.9 to 1.7 | 1984-1989 | 4D 44 00 04 at offset 0 (0.9); 'DRWGMD' 00 06 (1.x) | Distrotech/libmwaw, richardlehane/siegfried | PRONOM fmt1425/fmt1426 via Siegfried; libmwaw wiki table 'MacDraw v0.9 to v1.7, vector Yes' |
| MacDraw II 1.0 to 1.1 | 1990-1991 | 'DRWG' then 00 00 or 'D2' (PRONOM) | Distrotech/libmwaw, richardlehane/siegfried | PRONOM fmt1427; libmwaw wiki table |
| MacDraw Pro 1.0 to 1.5 | 1993-1996 | 'dDocD2' then FF FF (PRONOM fmt1428) | Distrotech/libmwaw, richardlehane/siegfried | PRONOM fmt1428; libmwaw src/lib/MacDrawProParser.cxx; libmwaw SourceForge wiki table 'MacDraw Pro v1.0 to v1.5 Vector Yes' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Distrotech/libmwaw](https://github.com/Distrotech/libmwaw) | read |  | MacDraw 0.9-1.7, MacDraw II 1.0-1.1, MacDraw Pro 1.0-1.5 (per the SourceForge wiki table); the 2015 GitHub mirror has MacDrawParser.cxx and MacDrawProParser.cxx with a m_version state, and no Canvas or Cricket parser | C++ | LGPL-2.1 · port | 3 | 2015-12-30 | The only open reader for MacDraw found; its MacDraw Pro parser shows the header and record layout to check against PRONOM signatures, and the same library reads Canvas (see Canvas). The GitHub mirror is from 2015 (Mirror of git://git.code.sf.net/p/libmwaw/libmwaw); the current code is on SourceForge and was not cloned. License on file headers: MPL 2.0 / LGPL 2.1+. Mirror licence reported as LGPL-2.1. |
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes |  | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

**Gaps:** MacDraw 1.x and II have no version marker in the parser that was read, only the PRONOM strings. Mac-only; no Windows versions.

<sub>Searched: WebFetch sourceforge.net/p/libmwaw/wiki/Home/ (drawing table), gh search repos libmwaw (mirrors), gh api Distrotech/libmwaw src/lib MacDraw* files, WebSearch: libmwaw supported formats MacDraw Canvas ClarisWorks PowerCADD</sub>

## Canvas

_Deneba Systems (later ACD Systems) · discontinued (2000s, Canvas now sold by ACD)_

**.cvs, .cnv** — Canvas drawing (vector and raster) · custom binary (Mac, with Windows variants) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Canvas 2 to 10 (vector) | Canvas 2-10 (1989-2000s) | not checked | Distrotech/libmwaw | SourceForge libmwaw wiki table 'Canvas v2 to v10, vector Yes, raster Yes (v5 to v10)' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Distrotech/libmwaw](https://github.com/Distrotech/libmwaw) | read | .cvs | Canvas 2-10 vector per the SourceForge wiki table; the 2015 mirror has no Canvas parser file in src/lib, so the Canvas reader is in the current SourceForge tree only | C++ | LGPL-2.1 · port | 3 | 2015-12-30 | If the current libmwaw reads Canvas, it is the only open reader for it; check the SourceForge tree before relying on it. Stale mirror; see the MacDraw entry. |

**Gaps:** The Canvas version table is from the wiki only; the parser was not located in an up-to-date tree. No Canvas PRONOM record found.

<sub>Searched: SourceForge libmwaw wiki (fetched), WebSearch: libmwaw supported formats Canvas</sub>

## MiniCAD

_Diehl Graphsoft (renamed Vectorworks in 1998) · discontinued (renamed to Vectorworks)_

**.mcd** — MiniCAD drawing (Mac, 2D and 3D) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MiniCAD 7 | late 1990s | 00 00 08 22 00 00 00 00 at offset 0 (PRONOM fmt/1137); Archive Team header 00000822 | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt1137.xml |
| MiniCAD 6 | mid 1990s | 0000081C (Archive Team) | — | Archive Team MiniCAD page (search snippet) |
| MiniCAD 5 and earlier | early 1990s | a Vectorworks forum post says a converter handles 5 and later | — | Vectorworks community forum thread (search snippet) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .mcd | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

Closed SDKs (context only, nothing to ship): [Vectorworks (older versions as converters)](https://forum.vectorworks.net/index.php?/topic/55685-how-to-convert-old-minicad-mcd-files/) (vendor advice: open old MiniCAD files in an intermediate Vectorworks version, then save).

**Gaps:** No open reader for MiniCAD. Rodeo's VERSIONS lists MiniCAD 7 (.mcd) as unticked, so the header bytes above could go in as the marker. Beta-file caveat from a forum thread: some MC 7 files from beta builds differ.

<sub>Searched: WebSearch: MiniCAD .mcd file format version 7 6 reader open source parser, PRONOM fmt/1137 via Siegfried</sub>

## DataCAD

_DataCAD (Data Technologies) · active_

**.dc5, .aec, .dc3, .dbk, .arf** — DataCAD drawing (DC3, DC5, AEC), backup (DBK), autorecover (ARF) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DC3 and DC5 | DataCAD 3-5 era | not found | — | DataCAD reference manual (search snippet) |
| AEC (DataCAD 16 and later) | DataCAD 16-21 | not found; DataCAD 16 converts DC3/DC5 to AEC on first open (one-way) | — | DataCAD 16 manual (search snippet) |

No open-source projects found.

**Gaps:** No open reader or spec. DCViewer (a free AEC viewer) is gone; the forum suggests PDF export or the o2c plug-in. Current DataCAD reads DC3, DC5 and AEC.

<sub>Searched: WebSearch: DataCAD .dc5 .aec file format reader open source</sub>

## Drafix

_Foresight Resources (Drafix) · unclear_

No open-source projects found.

**Gaps:** One search returned nothing for Drafix .drw; no reader, spec or marker found.

<sub>Searched: WebSearch: ClarisCAD file format reader open source OR Drafix .drw file format reader (Drafix part returned nothing)</sub>

## Archicad for Mac (pre-8)

_Graphisoft · active (Archicad 29 and later); pre-8 versions discontinued_

**.pln, .pla** — Archicad project and library part (pre-8 Mac and Windows) · custom binary · spec: closed (Graphisoft does not publish the layout, per a third-party site)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Archicad 6.5 to 9 (PRONOM) | 6.5-9 (1997-2003) | 'mm' / 'MM' / 'WW' at offset 0, 4 bytes, then 'ArchiCAD' | richardlehane/siegfried | PRONOM fmt/1955 via Siegfried |
| Archicad 4 and 5 | 1990s | not found | — | no source found |
| Archicad 7 and 8.0 (up-saved by the Archicad 10 converter) | 7.0-8.0 | not found | — | Graphisoft support (search snippet): the Archicad 10 File Converter up-saves 6.5, 7.0 and 8.0 files |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .pla .pln | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

Closed SDKs (context only, nothing to ship): [Archicad 10 File Converter](https://support.graphisoft.com/hc/en-us/articles/18840473910801-Archicad-File-Converter) (free Graphisoft converter: up-saves 6.5, 7.0 and 8.0 files to version 10; files older than 8.1 must be opened and saved in Archicad 10 first (vendor text via search snippet); Intel Macs and macOS 10.13 or older per user report).

**Gaps:** No open reader for pre-8 Archicad, and no source gives a header layout for versions 4-7. Rodeo's own Archicad reader (see docs/VERSIONS.md Archicad rows 25-29 ticked, 8-16 unticked) is the only reader in this area; the pre-8 route is the converter on a Mac or Windows PC.

<sub>Searched: WebSearch: Archicad pre-8 .pln file format version 4 5 6 7 Mac header reader, PRONOM fmt/1955 via Siegfried</sub>

## form-Z

_AutoDesSys · active_

**.fmz** — form-Z project · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| form*Z Project File | unspecified (form-Z 6.73 reads some older files, per a French archive guide) | none in PRONOM; Archive Team says version 'n/a' | richardlehane/siegfried | siegfried x-fmt442.xml; Archive Team Ext:fmz (fetched) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .fmz | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

**Gaps:** No open reader, spec or signature for .fmz. PRONOM has the extension only.

<sub>Searched: WebSearch: form-Z .fmz file format reader open source specification, WebFetch fileformats.archiveteam.org/wiki/Ext:fmz, gh search repos 'form-z fmz' (no results)</sub>

## Strata StudioPro

_Strata Inc. · discontinued (StudioPro 1990s; Strata 3D later)_

**** — Strata StudioPro Vis (model or scene) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| StrataPro Vis (PRONOM fmt/1204) | StudioPro (1990s) | 'Vis3' at offset 0, then 7-64 bytes, then one of TATTRIBUTE, TGROUP, TMODEL, TPOLYGON | richardlehane/siegfried | siegfried cmd/roy/data/pronom/fmt1204.xml |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes |  | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

**Gaps:** No open reader. The Archive Team page for Strata is not in the wiki at the path tried (404). Strata's own .stu or .sp extensions are not confirmed by any source found.

<sub>Searched: WebSearch: Strata StudioPro file format reader open source .stu .sp Bryce .br, PRONOM fmt/1204 via Siegfried, WebFetch fileformats.archiveteam.org/wiki/Strata_StudioPro (404)</sub>

## Alias PowerAnimator (wire)

_Alias Research (now Autodesk) · discontinued as PowerAnimator (Alias Studio and Maya lines continue)_

**.wire** — Alias wire model (PowerAnimator and Studio) · custom binary (compressed, per Autodesk help) · spec: closed (Autodesk OpenModel library)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Alias Studio Wire 8.5 (PRONOM fmt/1170) | Alias Studio 8.5 (year not verified) | 'Alias Studio' then 13 bytes then '8.5' | richardlehane/siegfried | siegfried fmt1170.xml |
| Alias wire v.7 (PRONOM, per a search snippet; not confirmed) | Alias PowerAnimator era | 'Alias PowerAnimator' at offset 12 (search snippet, not fetched) | — | PRONOM record via WebSearch snippet (PRONOM blocked) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .wire | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

Closed SDKs (context only, nothing to ship): [Autodesk OpenModel](https://knowledge.autodesk.com/support/alias-products/learn-explore/caas/CloudHelp/cloudhelp/2014/ENU/Alias/files/GUID-3A8E451E-F937-4637-9976-0FBB383DB46E-htm.html) (Autodesk library that reads, writes and queries wire files; the documented route (via Autodesk help snippet)).

**Gaps:** No open reader or spec for .wire. Okino PolyTrans reads it commercially (per a MoI forum post). The v.7 marker is unconfirmed.

<sub>Searched: WebSearch: Alias PowerAnimator .wire file format reader open source, PRONOM fmt/1170 via Siegfried, WebSearch: Autodesk Alias wire format help</sub>

## Softimage 3D

_Softimage Co. (later Avid, then Autodesk) · discontinued (Softimage 3D; Softimage\|XSI discontinued 2014)_

**.hrc, .dsc, .ani, .cam** — Softimage 3D scene (.dsc), hierarchy (.hrc) and animation and camera files · custom binary (per soft2scene issue text) · spec: closed (Okino says .hrc and .dsc are obsolete)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Softimage 3D .dsc (SDSC3.7) | Softimage 3D (1990s) | 'SDSC3.7' (soft2scene issue #1 text) | theclashingfritz/soft2scene | https://github.com/theclashingfritz/soft2scene/issues/1 (search snippet) |
| Softimage 3D .hrc (HRCH00) | Softimage 3D (1990s) | 'HRCH00' (soft2scene issue #1 text) | theclashingfritz/soft2scene | soft2scene issue #1 (search snippet) |
| Softimage 3D PIC (picture, not model) | Softimage 3D | 53 80 F6 34 then 84 bytes then 'PICT' (PRONOM fmt/1167) | richardlehane/siegfried | siegfried fmt1167.xml |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [theclashingfritz/soft2scene](https://github.com/theclashingfritz/soft2scene) | read | .dsc .hrc .ani .cam | Softimage 3D .dsc (SDSC3.7) and .hrc (HRCH00) per the issue text; the code depends on an SAA.h header (not in repo, per the issue); no maintainer answer found | C | BSD-3-Clause · port | 3 | 2026-05-31 | The only open code for .dsc and .hrc found; the SAA.h dependency means its parsing is not visible, so treat it as a lead for the file layout, not as a reader to port. BSD-3-Clause (GitHub); last push 2026-05-31. |
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .ani .cam .dsc .hrc | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

Closed SDKs (context only, nothing to ship): [Okino PolyTrans (Softimage 3D importer)](https://www.okino.com/conv/impsft5.htm) (commercial converter; Okino says .hrc and .dsc are obsolete and the last practical reader is Softimage 2010 SP1 or earlier (vendor page)).

**Gaps:** No open .hrc or .dsc reader that does not depend on the SAA header. Assimp's XSI reader is for Softimage XSI (ASCII), not Softimage 3D.

<sub>Searched: WebSearch: Softimage 3D .hrc .dsc file format parser open source, gh api theclashingfritz/soft2scene (BSD-3-Clause), gh issue text via search snippet</sub>

## Wavefront Advanced Visualizer

_Wavefront Technologies (now Autodesk) · discontinued (merged into Alias\|Wavefront, 1990s)_

**.obj, .mtl** — Wavefront geometry (OBJ) and material library (MTL) · text · spec: published: informal (Wavefront's OBJ spec is not in the search results; the PRONOM signature describes the common form)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Wavefront OBJ (one version) | 1990s on | text 'v <n> <n> <n>' lines and 'f' lines near the start (PRONOM regex) | richardlehane/siegfried, assimp/assimp | siegfried fmt1210.xml; Rodeo VERSIONS.md (OBJ 'has one version') |
| Wavefront MTL | 1990s on | text 'newmtl' | richardlehane/siegfried, assimp/assimp | siegfried fmt1211.xml |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [assimp/assimp](https://github.com/assimp/assimp) | read | .obj | OBJ and MTL (one version in practice) | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | OBJ readers are everywhere; Rodeo already reads OBJ (VERSIONS.md). Nothing new for version markers. See the Assimp entry. |
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .mtl .obj | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

**Gaps:** None for OBJ. Advanced Visualizer-only extensions (for example, Wavefront's own 'Advanced' keywords) are not documented in what was read.

<sub>Searched: PRONOM fmt1210, fmt1211 via Siegfried, Assimp doc/Fileformats.md</sub>

## Imagine (Impulse)

_Impulse Inc. · discontinued (2000s)_

**.iob** — Imagine object (3D mesh, IFF TDDD) · IFF (FORM chunks, TDDD type) · spec: closed (the ipr repo says its spec is unknown; the format is derived from Impulse's TurboSilver)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Imagine TDDD object (IFF) | Imagine (era not verified; Impulse IFF TDDD lineage) | 'FORM' then size then 'TDDD' (IobTags.h: ID_FORM, ID_TDDD); chunks OBJ, DESC, EXTR, TOBJ, INFO (cell files only) | ipr/Imagine-object-loader | ipr/Imagine-object-loader IobTags.h and IobReader.cpp (handleChunk switch) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [ipr/Imagine-object-loader](https://github.com/ipr/Imagine-object-loader) | read | .iob | TDDD object files (OBJ, DESC, EXTR, TOBJ chunks) and TurboSilver cell files (INFO); the README says the spec is 'unknown - find out' and the project is a placeholder | C++ | MIT · port | 1 | 2012-02-26 | The only open Imagine reader; its IFF chunk names (OBJ, DESC, EXTR, TOBJ) and FORM/TDDD header are the markers to test a sample against. MIT-style licence (repo says MIT; LICENSE.txt present). Last push 2012; placeholder. |

**Gaps:** No open Imagine .iob reader beyond this placeholder; the 'Pygott' program named on Wikipedia was not checked. Sculpt 3D and Swivel 3D share none of this.

<sub>Searched: WebSearch: Imagine 3D Impulse .iob file format reader open source, gh api ipr/Imagine-object-loader (README, IobTags.h, IobReader.cpp)</sub>

## Ray Dream Studio and Infini-D

_Ray Dream (MetaCreations); Infini-D by Specular (MetaCreations) · discontinued (merged into Carrara)_

**.rds, .id4, .inf** — Ray Dream Studio scene (.rds); Infini-D scene and object library (Infini-D 3.0 to 3.5 per Bourke) · custom binary (Infini-D object library: tagged blocks) · spec: partial: Specular R&D 1996 document hosted by Paul Bourke (https://paulbourke.net/dataformats/infini/), covers Infini-D 3.0 to 3.5 scene and object library (search snippet, not fetched)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Infini-D 3.0 to 3.5 object library | Infini-D 3.0-3.5 (1996-1997) | file header block, then path model, profile and outline blocks (Bourke summary) | — | paulbourke.net/dataformats/infini/ (search snippet) |
| Ray Dream Studio .rds (final 5.5.1) | 1999 final | not found | — | Wikipedia / filext snippets; not verified |

No open-source projects found.

**Gaps:** No open reader for .rds, or for Infini-D 4.0 (.id4). The Archive Team page for Ray Dream was suggested by a search result but not reached. Bryce exports .rds and .id4 (DAZ support article) so Bryce can convert.

<sub>Searched: WebSearch: Ray Dream Studio .rds Infini-D file format specification reader, WebSearch: Sculpt 3D Swivel 3D Bryce Infini-D file format open source parser</sub>

## Electric Image Animation System

_Electric Image Inc. · discontinued (2000s)_

**.fact** — Electric Image FACT 3D model (IFF FORM container) · IFF (FORM chunks, big-endian) · spec: partial: https://paulbourke.net/dataformats/fact/ (structure notes; some inconsistency noted in the page's own group header description)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FACT 3DFL | EIAS (1990s-2000s) | 'FORM' then size then '3DFL'; file header FORM with FHDR; groups GRUP; vertices in CORD (size/12 = vertex count; X, Y, Z float32); faces index the vertices | — | paulbourke.net/dataformats/fact/ (search snippet, not fetched) |

No open-source projects found.

**Gaps:** No open reader in the search. Bourke's page links a Perl script (by Edward Smith-Rowland) that converts FACT to Inventor/VRML, which is a converter, not a reader in this group. EIAS reads the format; LightWave-like layout per the page.

<sub>Searched: WebSearch: Electric Image .fact file format reader Imagine .iob, WebSearch: Electric Image FACT format Paul Bourke header 3DFL</sub>

## Lightscape

_Lightscape Technologies (later Discreet, then Autodesk) · discontinued (retired; 3ds Max 2012 had the last import)_

**.lp, .ls** — Lightscape project (.lp) and solution (.ls) with radiosity and ray-tracing data · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Lightscape .lp and .ls | Lightscape 3.x (1990s-2000s) | not found | — | Autodesk 3ds Max 2012 reference page (search snippet) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [3ds Max 2012 Lightscape import](https://download.autodesk.com/us/3dsmax/2012help/files/GUID-4F1AA0DC-4D76-498F-802B-A1F4EB7AFFF-2836.htm) (Autodesk 3ds Max 2012 or earlier had the import utility; later versions removed it (search snippet)).

**Gaps:** No open reader. The only open lead was an SGI Performer reader for .lsb (a different format), in a pastebin, unverified.

<sub>Searched: WebSearch: Lightscape .lp .ls file format radiosity reader open source, gh search repos lightscape (name collisions only)</sub>

## 3D Studio DOS

_Autodesk (3D Studio, originally Yost Group) · discontinued (DOS 3D Studio R4 1994-1996)_

**.3ds** — 3D Studio DOS mesh and scene · chunked binary (u16 type, u32 size) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS mesh version 3 | 3D Studio R3 and R4 (1994-1996) | main chunk 0x4D4D; version chunk 0x0002 with value 3 (Hachoir readVersion; ImHex 3ds.hexpat) | vstinner/hachoir, WerWolv/ImHex-Patterns, blender/blender-addons, assimp/assimp, jrbedard/3d-converter | hachoir/parser/misc/file_3ds.py; ImHex patterns/3ds.hexpat; Blender io_scene_3ds (import_3ds.py); Rodeo VERSIONS.md (3DS mesh version 3 ticked) |
| 3DS project (.prj) | 3D Studio DOS | bytes 3D C2 at offset 0 (PRONOM fmt/1831) | richardlehane/siegfried | siegfried fmt1831.xml |
| 3D Studio loft object (.lft) | 3D Studio DOS | bytes 3D 2D at offset 0 (PRONOM fmt/1830) | richardlehane/siegfried | siegfried fmt1830.xml |

**.prj** — 3D Studio DOS project · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| project file (see above) | 3D Studio DOS | 3D C2 | richardlehane/siegfried | siegfried fmt1831.xml |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [blender/blender-addons](https://github.com/blender/blender-addons) | read+write | .3ds .prj | 3DS mesh chunks (version chunk read; which versions beyond 3 are not stated); exports 3DS | Python | none · facts only | 394 | 2025-06-17 (archived) | The main open 3DS reader and writer; check its chunk handling against Rodeo's v3 reader. GPL-2.0-or-later (SPDX header). |
| [vstinner/hachoir](https://github.com/vstinner/hachoir) | read | .3ds | 3DS version chunk value and main chunk types | Python | GPL-2.0 · facts (port only if "or later") | 673 | 2026-11-16 | Short reference for 3DS chunk names and the version field. GPL-2.0. |
| [WerWolv/ImHex-Patterns](https://github.com/WerWolv/ImHex-Patterns) | spec/notes | .3ds | ChunkIdentifier enum (mesh, editor and version chunks) | ImHex Pattern Language | GPL-2.0 · facts (port only if "or later") | 1054 | 2026-11-08 | Full chunk ID list. GPL-2.0. Based on ZiZi's 010 template. |
| [assimp/assimp](https://github.com/assimp/assimp) | read | .3ds | 3DS importer; version not separated | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | Another 3DS reader to test against. See Assimp entry. |
| [jrbedard/3d-converter](https://github.com/jrbedard/3d-converter) | read | .3ds | not stated | C++ | MIT · port | 183 | 2014-10-18 | Small C++ 3DS reader. MIT; abandoned 2014. |
| [richardlehane/siegfried](https://github.com/richardlehane/siegfried) | spec/notes | .3ds .prj | every PRONOM record it ships (cmd/roy/data/pronom/fmtN.xml, about 1,500 records), with byte signatures; the CAD records above were read from it | Go | Apache-2.0 · port | 276 | 2026-12-01 | The fastest way to read PRONOM byte signatures for CAD versions without the blocked TNA site: SketchUp UTF-16 version markers, trueSpace 'Caligari V00.01A/B', MiniCAD 7 and Archicad 6-9 magic, and Strata 'Vis3' markers can go straight into docs/VERSIONS.md as signatures to test. Siegfried is Apache-2.0. Its data is a copy of PRONOM, so the TNA site is the authority when they differ. The filename number is the PRONOM PUID number (fmt1259.xml is fmt/1259). Added to this app so covered_by agrees with repos. |

**Gaps:** No open reader for 3D Studio DOS .prj or .lft in the repos read (PRONOM gives the magic only). 3DS chunk versions other than 3 are not documented in what was read.

<sub>Searched: gh api Blender io_scene_3ds, gh api hachoir file_3ds.py, PRONOM fmt1830, fmt1831 via Siegfried, WebSearch: 3dsmax dos prj file parser (not run; gh search empty)</sub>

## Autodesk Viz

_Autodesk (Discreet) · discontinued (Viz 2008 was the last)_

**.max** — Viz scene (3ds Max based; same extension as 3ds Max, not verified) · OLE/CFB (assumed from 3ds Max) · spec: partial: BlenderMax docs (same family, unverified for Viz)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Viz .max | Viz 2005-2008 | not checked | Tzeentchnet/BlenderMax | assumption only; see the 3ds Max entry |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Tzeentchnet/BlenderMax](https://github.com/Tzeentchnet/BlenderMax) | spec/notes | .max | ClassDirectory, ClassDirectory2 and ClassDirectory3 scene variants; 3ds Max 2010+ asset tables; editable mesh and poly, modifiers, XRef; compressed streams tentative; 'version-specific' support stated in its limitations | Python | GPL-3.0 · port | 0 | 2026-12-05 | The best written description of the .max container so far: CFB streams, the three class-directory variants and the chunk framing (2-byte type, signed 4-byte size with container bit). The docs warn that the CFB header version is not a 3ds Max release number. GPL-3.0 (GitHub); pushed 2026-12-05. Targets Blender 5.2 LTS (so it is a fork of nrgsille76/io_scene_max). Docs are researcher-facing and mark some parts tentative. Added to this app so covered_by agrees with repos. |

**Gaps:** No source checked for Viz-specific files. The .max readers in this group may or may not read Viz scenes; test with a real Viz file.

<sub>Searched: WebSearch: 3ds Max .max Viz (not run; covered by .max searches)</sub>

## Bryce

_MetaCreations (later DAZ 3D) · active (DAZ Bryce)_

**.br, .br5, .br7** — Bryce scene (native format not identified in this pass) · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Bryce native scene | not verified | not found | — | no source found |

No open-source projects found.

**Gaps:** No native Bryce format, spec or reader found. Bryce exports Ray Dream (.rds), RayShade (.hf), Infini-D 4.0 (.id4) and OBJ, per the DAZ support article (search snippet), so those are the only routes.

<sub>Searched: WebSearch: Strata StudioPro file format and Bryce .br, WebSearch: Sculpt 3D Swivel 3D Bryce Infini-D file format, gh search repos bryce (unrelated results only)</sub>

## Sculpt 3D

_Byte by Byte (Amiga; later Sculpt 4D and Sculpt Animate) · discontinued_

No open-source projects found.

**Gaps:** No format, spec or reader found. A search lead is the freeware Noesis tool (reverse-engineers many formats; coverage of Sculpt not confirmed) and Amiga preservation forums.

<sub>Searched: WebSearch: Sculpt 3D Swivel 3D Bryce Infini-D file format open source parser reverse engineered</sub>

## Swivel 3D

_not verified · discontinued (not verified)_

No open-source projects found.

**Gaps:** No format, spec or reader found (searches returned nothing specific).

<sub>Searched: WebSearch: Sculpt 3D Swivel 3D Bryce Infini-D file format open source parser reverse engineered</sub>

## Autodesk AutoCAD for Mac (1990s)

_Autodesk · discontinued (Mac release ended about 1994; the sources read say no Mac AutoCAD from 1994 to 2010)_

**.dwg, .dxf** — AutoCAD drawing and interchange of the Mac releases (same DWG and DXF as Windows) · custom binary (DWG), text (DXF) · spec: partial: LibreDWG and the ODA DWG spec notes; PRONOM records

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD Mac releases of the 1990s (R12 and R13 era) | 1990-1994 | same AC1009 (R12) and AC1012 (R13) strings at offset 0 (libmagic cad rules); the Mac build is not separated in the marker | file/file, LibreDWG/libredwg | magic/Magdir/cad; LibreDWG (dwg-2d group file) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read | .dwg | DWG from R13 to 2018 per dwg-2d.json (R12 and earlier partly); the Mac releases use the same markers | C | GPL-3.0 · port | 1702 | 2026-12-05 | Reads the Mac-era DWG files, since they share the Windows marker strings. GPL-3.0. |
| [file/file](https://github.com/file/file) | spec/notes | .dwg .dxf | DWG releases to AC1035, DGN v8 and v7 markers, Kompas 5.8 to 12.0, Blender pointer size and version digits, glTF/FBX/PLY/VRML | C | BSD (from LICENSE) · port | 1707 | 2026-12-03 | The DWG marker table (every AutoCAD release string from AC1.2 to AC1035 with its year) is the cheapest source of version markers for docs/VERSIONS.md; the Blender rule shows the 3-digit version in bytes 9-11. GitHub mirror is read-only and says not to send pull requests; the bug tracker is authoritative. GitHub licence reported as NOASSERTION (file's own BSD-2-style licence). Mirror pushed 2026-12-03. Added to this app so covered_by agrees with repos. Added to this app so covered_by agrees with repos. |

**Gaps:** No Mac-specific DWG marker or difference was found; Mac-only AutoCAD file differences are unverified.

<sub>Searched: libmagic cad (DWG strings), LibreDWG via dwg-2d.json, AutoCAD DWG Mac version search (not run)</sub>

## CCA Digital Archives Processing Manual (format guide)

_California College of the Arts · active_

**.dwg, .dxf, .dwf, .rvt, .max, .3ds, .fmz, .wire, .skp, .stl, .iges, .step, .ifc, .dae, .sldprt** — archive handling notes for CAD and 3D formats (guide, not a spec) · mixed · spec: notes only

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [CCA-Public/digital-archives-manual](https://github.com/CCA-Public/digital-archives-manual) | spec/notes | .dwg .dxf .rvt .max .3ds .fmz .wire .skp | no version tables; the guide says DWG can be read by AutoCAD 2014 and DWG TrueView, and that Revit files open in Revit 2014 |  | none · facts only | 37 | 2026-01-07 | A practical list of which viewers the archive uses per format, and a DWG note that backup .bak files are older copies renamed to .dwg. No licence on GitHub. The guide has some placeholder text ('lorem ipsum') in the Revit section. |

**Gaps:** No version tables; the guide is about viewing and handling rather than format versions.

<sub>Searched: gh api CCA-Public/digital-archives-manual guides/cadformats.md</sub>
