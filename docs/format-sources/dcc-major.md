# 3ds Max, Maya, Cinema 4D, Blender, Houdini, FBX

[← Format sources](README.md)

## 3ds Max

_Autodesk · active_

**.max** — scene (objects, materials, render setup, plug-in data) · OLE/CFB · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3ds Max 1.0 to 25.0 (inspector-tested 9.0 to 2023) | 1.0-25.0 (up to 2023 release line) | OLE DocumentSummaryInformation stream (2DocumentSummaryInformation) heading pairs '3ds Max Version' (build major) and 'Saved As Version'; a major above 10 is read as year = major + 1998 (25.0 = 2023) | tsweeper/3dsmax-file-inspector, akarcode/3dsMaxMetadata | tsweeper/3dsmax-file-inspector MainWindow.xaml.cs (GetVersionInfo, MaxString, stream name) and its README compatibility line; akarcode/3dsMaxMetadata reads the same fields through ExifTool FlashPix tags |
| 3ds Max 26.0 to 28.0 (2024 to 2026), by the year formula only | 2024-2026 | same DocumentSummaryInformation fields; 28.0 would read as 2026 under the same formula | tsweeper/3dsmax-file-inspector | year formula in tsweeper MainWindow.xaml.cs; the README only claims tests to 2023, so newer majors are inferred, not tested |

**.3ds** — mesh and scene (legacy 3D Studio, DOS era) · custom binary (chunk tree) · spec: partial: no official spec; chunk layout is in lib3ds source

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3DS mesh version 3 | 3D Studio DOS / early 3ds Max | chunk ids in the 3DS main chunk; mesh version chunk holds 3 (as Rodeo's VERSIONS names it) | dspinellis/lib3ds, assimp/assimp | dspinellis/lib3ds README (library for 3DS files, LGPL-2.1); assimp code/AssetLib/3DS (3DSLoader.cpp, 3DSExporter.cpp) |

**.prj, .mli, .mat** — 3D Studio project, library of objects (.mli), material library (.mat) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3D Studio project and library files | 3D Studio DOS / 3ds Max era | not checked | — | no open repo found that reads these; not checked further |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [tsweeper/3dsmax-file-inspector](https://github.com/tsweeper/3dsmax-file-inspector) | metadata/preview | .max | reads 3ds Max Version and Saved As Version for 1.0 to 25.0 per the README; tested on 9.0 to 2023 | C# | MIT · port | 13 | 2022-06-24 | The only open repo that says how a .max names its version: DocumentSummaryInformation fields and the year mapping. Use it to tell 3ds Max builds apart before refusing a file with a clear message. Last push 2022. Scans file properties only; the README's malware string check is heuristic and should not be ported |
| [akarcode/3dsMaxMetadata](https://github.com/akarcode/3dsMaxMetadata) | metadata/preview | .max | reads the 3ds Max version field from file properties; thumbnail saving uses the FlashPix thumbnail; no version list | PowerShell | GPL-3.0 · port | 5 | 2026-02-17 | Confirms the FlashPix group in a .max carries the version and a thumbnail, which Rodeo could use for file previews and the open dialog. GPL-3.0, so facts only. The thumbnail extractor's source is a forum post of unknown license |
| [dspinellis/lib3ds](https://github.com/dspinellis/lib3ds) | read+write | .3ds | 3DS mesh version 3 and the chunk tree of the 3D Studio format | C | LGPL-2.1 · port | 4 | 2025-10-31 | A known-good reference for the 3DS chunk tree, which the legacy .3ds and the outer chunks of older .max files share. Rodeo's 3DS reader could be checked against it. LGPL-2.1: code can be linked or ported with the LGPL terms; last push 2025-10 |
| [assimp/assimp](https://github.com/assimp/assimp) | read+write | .3ds | 3DS importer and exporter (code/AssetLib/3DS); not .max | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | Second 3DS reader to cross-check against; BSD-3-Clause, so code can be ported with the notice kept. Listed here for .3ds only; Assimp's other apps are in other groups |

Closed SDKs (context only, nothing to ship): [3ds Max SDK (C++ and MAXScript)](https://help.autodesk.com/view/3DSMAX/) (Autodesk SDK and scripting reference; not fetched or checked for the file format itself).

**Gaps:** No open reader or spec for the .max scene contents (geometry, materials, modifiers, plug-in data) in any version. Only the OLE summary fields are read by open code. Versions 2024 to 2026 are not tested by any open project. The .prj, .mli and .mat formats have no open reader found.

<sub>Searched: gh search repos '3ds max file' (tsweeper/3dsmax-file-inspector, akarcode/3dsMaxMetadata, Autodesk-Forge sample repos, 3dsMaxMetadata), gh search repos '3ds format' (dspinellis/lib3ds, ethiy/free3ds), WebSearch '3ds Max .max file format parser open source reverse engineering' (found Kaetemi OLE2 blog series, libgsf, Blender add-on proposal PR 105013, Khronos forum thread; none read beyond search snippets; blender.org pages return 403), WebSearch 'Blender import max add-on' (Blender add-on proposal 'New Addon: Import Autodesk .max' PR 105013, on projects.blender.org; could not be read, status unknown), gh api repos/assimp/assimp code/AssetLib directory listing (3DS, no MAX importer)</sub>

## Maya

_Autodesk · active_

**.ma** — scene, ASCII MEL-style commands · text · spec: partial: published: https://download.autodesk.com/us/maya/2011help/files/Maya_ASCII_file_format_Overview_of_Maya_ASCII_file_format.htm (and 2009/2010 help pages for the section order)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Maya ASCII 1.0 style header (2009 spec example) | older Maya releases as in the 2009 docs | first line '//Maya ASCII 1.0 scene' (first six characters must be '//Maya'); 'requires maya "<version>";' after the header; 'fileInfo "product" "Maya <year>";' from 2010 help | chadrik/maya-scenefile-parser | Autodesk Maya ASCII file format pages (2009, 2010, 2011 help) via search snippets; chadrik README says the parser supports Maya 8.5 to 2017 |
| Maya ASCII 2018 to 2026 | 2018-2026 | same header and fileInfo keys expected; exact 2026 header string not confirmed in any source read | Shinobubu/MayaAsciiParser, leixingyu/mayaAsciiViewer | Shinobubu/MayaAsciiParser README: written and tested for Maya 2025, should work to 2022; leixingyu/mayaAsciiViewer loads blocks and fileInfo (asciiLoader.py handles 'requires' and 'fileInfo') |

**.mb** — scene, binary · IFF-style chunks (FOR4 or FOR8 groups with 'Maya' type) · spec: closed (Autodesk documents only the ASCII sibling); reverse-engineered by open parsers

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Maya binary 32-bit (before 2014) | before 2014 | file starts with FOR4 then 'Maya' (PRONOM 32-bit signature); header chunk 'VERS' holds the app version string | chadrik/maya-scenefile-parser, westernx/mayatools, yamins81/cgkit | chadrik/maya-scenefile-parser maya_scenefile_parser binary parser (MAYA_BINARY_32 when magic is FOR4); westernx/mayatools mayatools/binary.py ('VERS' app version, FOR4/FOR8/MAYA constants); PRONOM signatures via search snippet |
| Maya binary 64-bit (2014 onward) | 2014-2026 | file starts with FOR8 then 'Maya' (PRONOM 64-bit signature); 64-bit indices, files can exceed 2 GB | chadrik/maya-scenefile-parser, westernx/mayatools | chadrik/maya-scenefile-parser binary.py comment 'Maya 2014+ files begin with a FOR8 block' and MAYA_BINARY_64; Autodesk 2014 note on 64-bit indices via search snippet |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [chadrik/maya-scenefile-parser](https://github.com/chadrik/maya-scenefile-parser) | read | .ma .mb | states Maya 8.5 to 2017; MB 32-bit (FOR4) and 64-bit (FOR8) layouts | Python | MIT · port | 1 | 2023-06-05 | The most complete open Maya reader for both ASCII and binary. The FOR4/FOR8 magic check is the one to port for telling the two binary layouts apart. MIT. Last push 2023-06, experimental. Its README lists westernx/mayatools and cgkit as alternatives |
| [westernx/mayatools](https://github.com/westernx/mayatools) | read+write | .mb | IFF binary read and write, 'VERS' app-version header; FOR4 and FOR8 constants defined | Python | BSD-3-Clause · port | 29 | 2016-03-03 | Only open repo that writes .mb. Its IFF tag list (headers, cache headers) is a fact source for Rodeo's own binary reader. BSD-3-Clause. Last push 2016, so it may miss 2016+ tags. Its docs describe it as built for reverse-engineering |
| [yamins81/cgkit](https://github.com/yamins81/cgkit) | read | .ma .mb | cgkit's mayaascii and mayabinary modules (MAReader, MBReader), era about 2008 to 2011 | Python | MPL-2.0 (from LICENSE) · port | 24 | 2011-04-29 | The original callback reader that the newer Python parsers descend from; check it for early Maya ASCII and binary edge cases. Dan Yamins' GitHub port; the original cgkit is hosted on SourceForge. License shown as NOASSERTION by GitHub, so check the license file before porting |
| [leixingyu/mayaAsciiViewer](https://github.com/leixingyu/mayaAsciiViewer) | read | .ma | loads any .ma (asciiLoader.py treats 'requires' and 'fileInfo' as top-level blocks); no version list | Python | MIT · port | 63 | 2023-12-03 | A small block splitter for .ma: top-level blocks with line indexes, useful for a fast scan of large scenes and for reading the requires and fileInfo lines. MIT, last push 2023-12. Viewer tool, not a full translator |
| [Shinobubu/MayaAsciiParser](https://github.com/Shinobubu/MayaAsciiParser) | read | .ma | README: tested for Maya 2025, should work to Maya 2022 | Python (Maya script) | MIT · port | 2 | 2025-05-01 | Shows what Maya itself reports after loading, which can serve as a ground truth for Rodeo's .ma reader on 2022 to 2025 files. Not a standalone reader. MIT, last push 2025-05. Needs Maya installed to run, so it is context only for Rodeo |

Closed SDKs (context only, nothing to ship): [Maya SDK (C++ API, ma translator and filter examples)](https://help.autodesk.com/cloudhelp/2016/ENU/Maya-SDK/) (Autodesk SDK; the ma translator example is in its reference. Not fetched beyond search results).

**Gaps:** No open reader covers Maya 2018 to 2026 binary .mb layouts beyond the 64-bit IFF tags; the 2026 header string and any 2016+ IFF tag changes are not documented anywhere open. Maya 2026 fileInfo keys and the requires version scheme are unverified. Maya binary caches (.mc, .mcx) are not covered by this group.

<sub>Searched: WebSearch 'Maya ASCII .ma file parser python github', WebSearch 'Maya .mb binary IFF format reverse engineering reader', WebSearch 'Maya .mb file parser github mayatools mb reader rust OR go OR javascript' (no Rust, Go or JavaScript .mb reader found), WebSearch 'Autodesk Maya ASCII file format documentation version header requires fileInfo', WebSearch '//Maya ASCII scene header line version requires maya example', WebSearch 'Autodesk Maya ASCII 2026 fileInfo product Maya 2026 header example' (no 2026 sample found), gh search repos 'maya ascii parser', 'maya mb reader' (rate limited; one search returned Shinobubu/MayaAsciiParser)</sub>

## Cinema 4D

_Maxon · active_

**.c4d** — scene (objects, generators, deformers, materials, tags, render data) · IFF-style chunks (FORM ... MC4D) · spec: closed for R12 onward; published (old): https://paulbourke.net/dataformats/cinema4d/ (4.x, 1997, with C++ translation source)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Cinema 4D 4.x (1997 spec) | 4.x | 12-byte header: 'FORM', long file size, 'MC4D' (PRONOM signature) | — | Paul Bourke's 4.x page (PDF with C++ source) via search snippet; PRONOM signature via search snippet. Not opened in this pass |
| Cinema 4D R5 | R5 (1990s) | different 16-byte header, per PRONOM (search snippet); byte layout not checked | — | Maxon developer forum post (search snippet): 'the older R5 format is open'; no open parser found |
| Cinema 4D R12 to R2026 (current chunk format) | R12 (2008) to 2026 | distinct header from 4.x and 5.x per PRONOM; release-by-release changes not documented in any open source | — | PRONOM format record and Maxon forum posts (search snippets): the format is proprietary, changes with each version, and stores procedural objects (generators, deformers) rather than final geometry |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [assimp/assimp](https://github.com/assimp/assimp) | read | .c4d | code/AssetLib/C4D (C4DImporter.cpp, C4DImporter.h) reads .c4d through the Cineware headers (c4d_file.h); version scope not stated in the source read | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | Shows the mapping from Cineware objects to meshes, transforms and materials, which is the same mapping Rodeo would need. Facts only: the importer cannot be built without the closed SDK. BSD-3-Clause for Assimp itself. The importer source says Cinema4D support lives in a branch of Assimp, so the mainline build may not include it |
| [sketchfab/c4d-plugin](https://github.com/sketchfab/c4d-plugin) | add-on | .c4d | not read | Python | Apache-2.0 · port | 71 | 2021-11-15 | Only as a way to get C4D content out of the app as glTF or similar, not a file reader. Apache-2.0, last push 2021-11. Not a reader |

Closed SDKs (context only, nothing to ship): [Cineware SDK](https://developers.maxon.net) (Maxon SDK for reading and writing C4D files; closed, needs a Maxon account and license. Assimp's C4D importer is written against it); [Melange (Maxon exchange library)](https://developers.maxon.net) (Maxon's library for C4D file exchange; closed. Maxon staff say it is the only way to read the current .c4d format, per search snippets).

**Gaps:** No open parser or spec for .c4d from R12 onward, so no open source covers R12 to 2026 chunk layouts or the procedural objects in them. Release-by-release changes are not documented in open sources. The R5 layout is reported as open by Maxon staff but no open parser of it was found. The 4.x spec is from 1997 and covers only that era.

<sub>Searched: WebSearch 'Cinema 4D .c4d file format reverse engineering parser github', WebSearch 'Cinema 4D R5 R12 file format specification pdf Paul Bourke c4d chunk', WebSearch 'Cinema 4D file format reverse engineered open source c4d reader R15 R20 github', WebSearch 'Cinema 4D c4d file importer blender addon github open source c4d reader' (Blender Extensions 'import maxon cinema4d' is closed/paid; C4D2Blender is a paid Superhive product), gh search repos 'c4d file', 'c4d reader', 'cinema4d parser' (rate limited; only unrelated repos returned, plus a CVE write-up for a C4D R2024.2.0 parser bug that was not opened), gh api repos/assimp/assimp code/AssetLib (C4D directory) and contrib (no cineware directory)</sub>

## Blender

_Blender Foundation · active_

**.blend** — scene and data-blocks (objects, meshes, materials, scenes; the whole Main database) · custom binary: header, then blocks (BHead) with a DNA1 struct table (SDNA) describing each struct · spec: partial: published: https://formats.kaitai.io/blender_blend (Kaitai Struct spec, CC0-1.0); legacy write-up: Blender archive wiki 'Structure DNA'

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Blender 2.4x | 2.40 to 2.49 (2002-2005) | legacy header 'BLENDER' + '_' (32-bit) or '-' (64-bit) + 'v' + 3-digit version (e.g. 'BLENDER_v248' per Rodeo's table); 4-byte block codes and 4-byte BHead in the oldest files | kaitai-io/kaitai_struct_formats, blender/blender | blender/blender source/blender/blenloader_core/intern/blo_core_blend_header.cc (legacy branch, header_bytes[7] '_' or '-'); tests/files/io_tests/blend_parsing/BHead4.blend and BHead4_big_endian.blend; Kaitai blender_blend.ksy (magic 'BLENDER', pointer-size byte) |
| Blender 2.5x to 2.7x | 2.50 to 2.79 | legacy header as 2.4x, 3-digit version; 8-byte block headers (SmallBHead8) from 2.5x | kaitai-io/kaitai_struct_formats, lukebitts/blend, blender/blender | lukebitts/blend README: tests were done on files from 2.72 to 2.80; blender/blender tests/files/io_tests/blend_parsing/SmallBHead8.blend; Kaitai blender_blend.ksy |
| Blender 2.8x to 4.x (legacy header, uncompressed) | 2.80 to 4.5 | legacy 12-byte header 'BLENDER' + '-' (64-bit) + 'v' + 3-digit version (3 digits, so 4.5 is '405') | kaitai-io/kaitai_struct_formats, lukebitts/blend, blender/blender | blender/blender blo_core_blend_header.cc (MIN 12, MAX 17 bytes; legacy version digits at 9-11); lukebitts/blend README 2.72 to 2.80; blender/blender BLO_core_blend_header.hh doc comment |
| Blender 3.0 to 4.x zstd-compressed files | 3.0 onward (compression is an option at save) | compressed files start with the zstd frame format; a seekable zstd stream ends with seek-table magic 0x8F92EAB1; gzip-compressed files are read by a gzip reader as well | blender/blender | blender/blender source/blender/blenlib/intern/filereader_zstd.cc (seek-table magic 0x8F92EAB1 at end of file, 'zstd_read_seek_table'), filereader_gzip.cc, writefile.cc (ZstdWriteWrap, ZSTD_COMPRESSION_LEVEL 3, 1 MB frames); zstd support added in 3.0 per Blender bug 93858 search snippets |
| Blender 5.0 onward (17-byte header, large block headers) | 5.0 (Nov 2025) onward | 17-byte header 'BLENDER17-01v0500' for 5.0: 'BLENDER', header size '17', '-', format version '01', 'v', 4-digit BLENDER_FILE_VERSION (0500 = 5.0; the source at HEAD has BLENDER_VERSION 504); blocks use LargeBHead8 (64-bit length) when written | blender/blender | blender/blender source/blender/blenloader_core/BLO_core_blend_header.hh (documented 13-16 digits and sizes), blo_core_blend_header.cc (header_bytes[9] '-', [10..11] format version must be 1, [12] 'v', [13..16] version), writefile.cc (get_blend_file_header and the file-format comment 'BLENDER17-01v0500'). Blender 5.0 header and LargeBHead8 confirmed from source; Blender 4.5 can not fully open 5.0 files per search snippets |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [blender/blender](https://github.com/blender/blender) | read+write | .blend .fbx | every .blend version in the loader and writer: legacy headers (2.4x onward), zstd and gzip readers, 5.0 17-byte header and LargeBHead8; FBX importer and exporter for FBX 6100 to 7700 | C, C++, Python | GPL (version unstated) (from LICENSE) · check | 23088 | 2026-12-05 | The authoritative source for every .blend header form, the zstd seek-table layout, and the test files for each block-header size. The header code is the one to check Rodeo's 5.x reader against, and the four blend_parsing test files are small enough to vendor as test data if licensing allows. GPL-2.0-or-later: facts only unless the code is ported under GPL. Mirror on GitHub; the canonical repo is projects.blender.org. Note the repo's current BLENDER_VERSION is 504 (5.4 dev), so the 5.x header section is current |
| [kaitai-io/kaitai_struct_formats](https://github.com/kaitai-io/kaitai_struct_formats) | spec/notes | .blend | one .ksy for every .blend block layout (header, blocks, DNA1 SDNA); version notes are general, not per release | Kaitai Struct (.ksy); generates parsers for C++, Java, Python, Ruby, Rust, C#, PHP, JavaScript | none · facts only | 797 | 2026-12-05 | A compact, machine-checkable spec of the block and SDNA layouts. Use it as a second reading of the DNA1 table when writing Rodeo's reader for each version. CC0-1.0. Last push 2026-12. Does not mention compression or the 5.0 header; those need blender/blender |
| [lukebitts/blend](https://github.com/lukebitts/blend) | read | .blend | README: tests on files from 2.72 to 2.80; no compressed files; no writing | Rust | MIT · port | 143 | 2026-07-29 | A small DNA-driven reader that handles the 2.7x to 2.8x blocks; a second example for the SDNA walk, not a source for 5.x. MIT. Last push 2026-07. Does not read zstd or gzip, so Rodeo's reader covers more |

**Gaps:** No open source reads Blender 5.x files written by Blender's current writer beyond the header and the LargeBHead8 fields; only the blender/blender source describes them. The 5.0 header is confirmed from source at HEAD, not from a release note. Blend 2.4x to 2.6x files are covered only by Kaitai and Blender's test files (no open reader tested against them). Blender-specific struct changes between releases (versioning code) are only in blender/blender. Blender Asset Tracer (Blender's blendfile module, Python) is hosted on projects.blender.org and is not on GitHub; its PyPI page shows version 2.2.1 and no license field, and projects.blender.org returned 403 to the fetch tool, so it is listed here as context rather than in repos.

<sub>Searched: WebSearch 'Kaitai Struct blender_blend .blend file format spec', WebSearch 'blender-asset-tracer blendfile.py github repository' (found projects.blender.org/blender/blender-asset-tracer, archived blender-file repo, PyPI 2.2.1), WebSearch 'Blender 5.0 new .blend file header format version change zstd compressed', gh api repos/kaitai-io/kaitai_struct_formats (media/blender_blend.ksy), gh api repos/blender/blender source and tests paths, gh search repos 'blend file parser' (rate limited; lukebitts/blend found via crates.io instead), crates.io search 'blend' and 'blend-inspect-rs' (no repo link), WebSearch 'blender-asset-tracer' on projects.blender.org (403 on fetch)</sub>

## Houdini

_SideFX · active_

**.hip, .hipnc, .hiplc** — scene (networks, parameters, channels, takes; .hipnc is the non-commercial Apprentice variant, .hiplc the Indie variant) · old portable CPIO archive of text and binary records (SideFX forum: 'a hip file is basically a cpio file'; hexpand and hcollapse unpack and repack) · spec: closed; SideFX does not publish a spec. Record names observed in files are described in hou-scene-inspector's compatibility notes

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Houdini 21.0 .hip (old portable CPIO) | 21.0 | archive records named .start, .variables, .def, .parm, .chn, .takes, .data, .net; global metadata in .start and .variables (houdini_version exposed by the reader) | Ahmed-Hindy/hou-scene-inspector | Ahmed-Hindy/hou-scene-inspector docs/compatibility.md ('Houdini 21.0 .hip files saved as old portable CPIO archives') and README (HipFile.load, hip.houdini_version) |
| Houdini before 21.0 .hip | older releases | not documented in any open source found | — | SideFX forum thread via search snippet: hexpand and hcollapse work on .hip; hipnc and hiplc variants are restricted in use |

**.bgeo, .bgeo.sc** — geometry (points, primitives, attributes), binary · binary JSON with 'Bgeo' magic; .bgeo.sc is gzip-compressed (per splashsurf's gzip check) · spec: partial: published: https://www.sidefx.com/docs/houdini/io/formats/geo.html (format description, no byte-level spec); HDK JSON reader/writer (UT_JSONWriter, UT_JSONParser); reference code shipped in $HFS/houdini/public/binary_json and public/hgeo

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BGEO (Houdini 12 onward binary geometry) | Houdini 12 onward | first four bytes 'Bgeo' (per splashsurf parse_magic_bytes); a second, newer magic form is also parsed by splashsurf | InteractiveComputerGraphics/splashsurf | splashsurf_lib src/io/bgeo_format.rs: magic bytes [66,103,101,111] ('Bgeo'), parse_magic_bytes, parse_new_magic_bytes, gzip detection in load_bgeo_file; SideFX forum 'Houdini 12 .bgeo/.geo (new) format' via search snippet |

**.geo** — geometry, ASCII · text, JSON · spec: published: https://www.sidefx.com/docs/houdini/io/formats/geo.html (format description)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| GEO (ASCII JSON, Houdini 12 onward) | Houdini 12 onward | text JSON; SideFX forum and docs say .geo is JSON and .bgeo is binary JSON | — | SideFX forum via search snippet; SideFX docs format table (the table's .json entry differs by version, per the snippet) |

**.otl, .hda, .hdalc** — digital asset library (node type definitions, parameters, scripts; sections of binary data) · binary archive of sections (hotl utility expands to Contents.mime or Contents.dir) · spec: published: SideFX HDK and docs describe it (https://www.sidefx.com/docs/hdk/_h_d_k__h_d_a_intro.html); byte layout not published

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| HDA / OTL libraries (Houdini 20 and 21 as documented) | all current versions | not checked; hou-scene-inspector says HDA definitions are not parsed | — | SideFX docs and forum snippets; hou-scene-inspector docs/compatibility.md 'real HDA definition parsing is not implemented' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Ahmed-Hindy/hou-scene-inspector](https://github.com/Ahmed-Hindy/hou-scene-inspector) | read | .hip | Houdini 21.0 .hip (old portable CPIO); records, node hierarchy, parameters, channels, spare parameters, takes; HDA definitions not parsed; binary geometry payloads preserved, not decoded | Python | MIT · port | 1 | 2026-06-01 | The only open .hip reader found. Its record names and CPIO handling (.def, .parm, .chn, .takes, .start, .variables) are the facts Rodeo would need to read the scene graph and parameters of a .hip without Houdini. MIT. Created 2026-05, so young. Fixtures generated with hython and cross-checked with Houdini itself (an 'Oracle' export). Houdini 21 only; .hipnc and .hiplc not mentioned in the docs read |
| [InteractiveComputerGraphics/splashsurf](https://github.com/InteractiveComputerGraphics/splashsurf) | read+write | .bgeo .bgeo.sc | BGEO binary with 'Bgeo' magic and the newer magic form; gzip-compressed .sc; positions and point attributes | Rust | MIT · port | 319 | 2026-12-04 | A small, tested BGEO reader and writer. Read the header and the attribute tables for a Rodeo .bgeo reader; the gzip detection covers .bgeo.sc. MIT. Particle-focused: it reads positions and point attributes, not full polygon or primitive lists, so it does not cover all of .bgeo |
| [alexxbb/hapi-rs](https://github.com/alexxbb/hapi-rs) | wraps-closed-sdk | .hip .hda .otl | wraps the Houdini Engine C API; version-specific only through the Houdini install it loads | Rust | MIT · port | 76 | 2026-09-20 | Context only: the way to load and cook .hda assets with a real Houdini install. Rodeo cannot ship it without the closed Houdini Engine runtime. MIT wrapper; the Houdini Engine runtime is SideFX's closed SDK |

Closed SDKs (context only, nothing to ship): [HDK (Houdini Development Kit)](https://www.sidefx.com/docs/hdk/) (SideFX C++ SDK with headers and JSON reader/writer (UT_JSONParser); ships with Houdini. Closed headers under SideFX terms); [Houdini Engine C API (HAPI)](https://www.sidefx.com/docs/hengine/) (Closed C API; alexxbb/hapi-rs wraps it in Rust. Not fetched).

**Gaps:** No open reader for .hipnc or .hiplc, nor for .hip files before Houdini 21.0. No open spec or parser for HDA/OTL definitions (hou-scene-inspector says so). No open parser for the full .bgeo polygon and primitive data (splashsurf is particle-only). The JSON .geo layout is documented only in SideFX's own forum and docs, not in a parser found here. Houdini's own reference JSON readers ship inside a Houdini install (public/binary_json, public/hgeo), so an open copy was not found.

<sub>Searched: WebSearch 'Houdini .hip .bgeo file format parser open source github' (found the GPD library on SourceForge, GPLv2; not read), WebSearch 'Houdini JSON geometry format .geo .bgeo spec sidefx docs geometry formats', WebSearch 'github bgeo parser python houdini binary geometry reader' (splashsurf_lib via docs.rs), WebSearch 'github hgeo JSON houdini geometry loader three.js OR rust OR go' (no hgeo loader in other languages found), WebSearch 'Houdini .hip file format version header reverse engineering hipnc hiplc', WebSearch 'Houdini .hda .otl digital asset file format structure cpio OR binary header', gh search repos 'bgeo', 'houdini geometry', 'hip houdini' (rate limited; hip repos returned were sample scene collections, not readers; Ahmed-Hindy/hou-scene-inspector found via search), gh api repos/wdas/partio (particle library; not checked for .bgeo support), crates.io 'bgeo', 'houdini'; npm 'bgeo', 'houdini' (no format readers beyond splashsurf and hapi-rs)</sub>

## FBX (Autodesk exchange format)

_Autodesk · active_

**.fbx** — exchange: meshes, skeletons, animation, materials, scene tree; binary and ASCII · binary node tree (Kaydara header, 32- or 64-bit node offsets) or ASCII text tree · spec: closed: Autodesk FBX SDK is the reference; partial: ufbx, Blender and three.js readers document the layout

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FBX 6.1 (6100), 2006 to 2010 | 2006-2010 | binary: 'Kaydara FBX Binary  ' + NUL + 0x1A + NUL then uint32 version 6100; ASCII: a '; FBX x.y.z project file' comment line (form from ufbx) | ufbx/ufbx, blender/blender | ufbx.c ufbxi_binary_magic and 'FBX ASCII files begin with a magic comment of form "; FBX 7.7.0 project file"'; ufbx.c special case 'Blender 6100 ASCII file' detection; blender parse_fbx.py (_HEAD_MAGIC, read_uint version); Rodeo's VERSIONS table lists 6100 as an older layout |
| FBX 7.1 to 7.4 (7100 to 7400), 2011 to 2015 | 2011-2015 | same magic; version uint32 7100, 7200, 7300 or 7400; 32-bit node offsets; ASCII comment '; FBX 7.x.0 project file' | ufbx/ufbx, Tavrin/fbx-rs, lo48576/fbxcel, blender/blender, mrdoob/three.js, alexanderalber/penumbra | ufbx.c line 8972 (header size 13 below 7500, 25 from 7500); ufbx.c line 14974 and 13443 ('version <= 7100' blend shapes inline); three.js FBXLoader.js (version < 6400 rejected; 64-bit node header at version >= 7500); lo48576/fbxcel README 'Only FBX binary format is supported' |
| FBX 7.5 (7500), 2016 to 2019 | 2016-2019 | same magic with uint32 7500; 64-bit node end offset and property count; 25-byte node header | ufbx/ufbx, Tavrin/fbx-rs, lo48576/fbxcel, blender/blender, mrdoob/three.js, alexanderalber/penumbra | blender parse_fbx.py comment 'FBX 7500 (aka FBX2016) introduces incompatible changes at binary level' and init_version; ufbx.c header_size (version >= 7500 ? 25 : 13); three.js FBXLoader.js parseNode (version >= 7500 uses getUint64) |
| FBX 7.7 (7700), 2020 onward | 2020-2026 (current) | same as 7500 with uint32 7700; ASCII '; FBX 7.7.0 project file' | ufbx/ufbx, Tavrin/fbx-rs, lo48576/fbxcel, blender/blender | ufbx.c magic comment example '; FBX 7.7.0 project file'; ufbx README 'Supports binary and ASCII FBX files starting from version 3000' (so 7700 is covered); Tavrin/fbx-rs README (binary and ASCII 7.x, bit-exact with ufbx 0.23.1) |
| FBX ASCII 7.x (any version) | all 7.x | text header '; FBX 7.x.0 project file' then nodes with ':' properties | ufbx/ufbx, Tavrin/fbx-rs, blender/blender, mrdoob/three.js, picode7/fbx-parser, alexanderalber/penumbra | ufbx.c ASCII branch (from_ascii, version >= 7200 for 'i' int types); fbx-rs README; penumbra fbx-reader README 'binary and ASCII'; picode7/fbx-parser README 'parses FBX text files' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [ufbx/ufbx](https://github.com/ufbx/ufbx) | read | .fbx | binary and ASCII FBX from version 3000 on; 604 test FBX files; header-size and 64-bit offset switch at 7500; 6100 ASCII special case | C | MIT (from LICENSE) · port | 1461 | 2026-12-04 | The best open reference for FBX version handling, from 3000 to 7700, and the test corpus behind it. Use it to check Rodeo's FBX reader across 6100 to 7700 and its binary offsets. README license section: 'ALTERNATIVE A - MIT License' and a second alternative (the user picks one); GitHub reports NOASSERTION. Last push 2026-12-04. Ports are possible under the MIT option |
| [nem0/OpenFBX](https://github.com/nem0/OpenFBX) | read | .fbx | geometry, skeleton, animation, materials; version handling not read | C++ | MIT · port | 1356 | 2026-11-19 (archived) | Historical; its compressed-array handling is a useful second reading next to ufbx. MIT, abandoned in favour of ufbx. Last push 2026-11 |
| [assimp/assimp](https://github.com/assimp/assimp) | read+write | .fbx | FBX importer and exporter in code/AssetLib/FBX (FBXParser, FBXTokenizer, FBXBinaryTokenizer, FBXImporter, FBXExporter); version scope not read | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | A second FBX reader and an exporter to cross-check Rodeo's writer against. BSD-3-Clause. Assimp's Blender importer is deprecated per the search snippet |
| [mrdoob/three.js](https://github.com/mrdoob/three.js) | read | .fbx | binary FBX from 6400 (rejects below 6400) to 7.x; ASCII from 7000 (rejects below 7000); 64-bit node headers from 7500 | JavaScript | MIT · port | 120391 | 2026-12-05 | A browser-side reader in JavaScript: the same version checks Rodeo's TypeScript reader needs, and it runs in any browser without a native build. MIT. The loader is part of a large library; the file is examples/jsm/loaders/FBXLoader.js |
| [blender/blender](https://github.com/blender/blender) | read+write | .fbx | import and export of binary and ASCII FBX; parse_fbx.py branches on version < 7500 and the 7500 header; fbx2json converts to JSON | Python | GPL (version unstated) (from LICENSE) · check | 23088 | 2026-12-05 | A full FBX import and export in Python that the Blender team tests against many versions; the best reference for exporting FBX that other tools accept. GPL-2.0-or-later: facts only unless ported under GPL. Same repo as the .blend reader |
| [lo48576/fbxcel](https://github.com/lo48576/fbxcel) | read+write | .fbx | binary FBX pull parser and writer; versions not itemised in its README; no ASCII | Rust | Apache-2.0 · port | 96 | 2026-04-11 | A small binary-only writer that re-encodes FBX byte-for-byte in its test fixtures (per the penumbra notes), which is the bar for a correct Rodeo FBX writer. Apache-2.0 or MIT. Last push 2026-04. No ASCII support |
| [Tavrin/fbx-rs](https://github.com/Tavrin/fbx-rs) | read | .fbx | binary and ASCII FBX 7.x static scenes; checked bit-exact against ufbx 0.23.1 across a corpus | Rust | Apache-2.0 · port | 1 | 2026-11-08 | A second open reader whose results match ufbx on a corpus: useful as a parity harness for Rodeo's FBX reader. Apache-2.0. Last push 2026-11 |
| [alexanderalber/penumbra](https://github.com/alexanderalber/penumbra) | read+write | .fbx | crate fbx-reader: FBX 7.x binary and ASCII (meshes, materials, animation, skin); re-encodes a staged 7400 box fixture byte for byte (per its README) | Rust | Apache-2.0 · port | 20 | 2026-12-05 | A second round-trip reference for binary 7400 and 7500 files, and it follows ufbx's format knowledge (README). Apache-2.0. The repo is a TouchDesigner-style app in Rust; only the crates/fbx part is about FBX. Last push 2026-12 |
| [OxideAV/oxideav-fbx](https://github.com/OxideAV/oxideav-fbx) | read | .fbx | binary FBX decoder (32- and 64-bit node layouts per the README's 7400 and 7500 fixtures); ASCII not mentioned | Rust | MIT · port | 2 | 2026-11-15 | Another binary decoder to cross-check the 7.x binary layouts. MIT. Last push 2026-11 |
| [mickvangelderen/fbx](https://github.com/mickvangelderen/fbx) | read | .fbx | not stated in the repo description; version handling not read | Rust | Apache-2.0 · port | 4 | 2023-11-20 | Minor; a small older reader. Apache-2.0. Last push 2023-11 |
| [nannafudge/pyfbx](https://github.com/nannafudge/pyfbx) | read | .fbx | not stated in the README read; description says pure Python parser, no bindings | Python | MIT · port | 59 | 2022-01-16 | A Python reference for the node-tree walk, to compare with Blender's parse_fbx.py. MIT. Last push 2022-01 |
| [ikorin24/FbxParser](https://github.com/ikorin24/FbxParser) | read | .fbx | low-level binary parser; version handling not read | C# | MIT · port | 13 | 2021-11-11 | A C# cross-check for the binary node tree. MIT. Last push 2021-11 |
| [koshkokoshka/c-fbx-parser](https://github.com/koshkokoshka/c-fbx-parser) | read | .fbx | not read | C | MIT · port | 3 | 2023-09-13 | Small C reference for the binary node tree, short enough to read whole. MIT. Last push 2023-09 |
| [picode7/fbx-parser](https://github.com/picode7/fbx-parser) | read | .fbx | ASCII FBX text (per its npm description); version not read | JavaScript | MIT · port | 19 | 2023-10-19 | A JavaScript ASCII-FBX tokenizer to compare with Rodeo's ASCII reader. MIT. Last push 2023-10 |
| [Filyus/draco-rust](https://github.com/Filyus/draco-rust) | read+write | .fbx | binary FBX read and write in WebAssembly (meshes, model tree, materials, skin); version not read | Rust | Apache-2.0 · port | 7 | 2026-12-05 | A WebAssembly binary FBX reader and writer, which suits Rodeo's stack (WASM) if the layouts check out against ufbx. Apache-2.0. Last push 2026-12 |
| [Comfy-Org/fbx-exporter-three](https://github.com/Comfy-Org/fbx-exporter-three) | write | .fbx | binary FBX writer with skinning and animation; version not read | JavaScript | MIT · port | 5 | 2026-09-29 | A browser-side binary FBX writer to compare with Rodeo's writer. MIT. Last push 2026-09 |
| [fourthtemple/three-js-fbx-exporter](https://github.com/fourthtemple/three-js-fbx-exporter) | write | .fbx | binary and ASCII FBX writer; version not read | JavaScript | MIT · port | 0 | 2026-06-12 | A second writer for binary and ASCII output to check Rodeo's ASCII writer. MIT. Last push 2026-06 |
| [aras-p/test-fbx-parsers](https://github.com/aras-p/test-fbx-parsers) | test-files | .fbx | benchmark of several FBX parsers on shared test files; versions depend on the files it uses | C++ | none · facts only | 65 | 2025-05-05 | A way to see which parsers agree on the same files; use it for ideas on a corpus, not for code. No license file read: facts only. Last push 2025-05 |

Closed SDKs (context only, nothing to ship): [Autodesk FBX SDK](https://aps.autodesk.com/developer/overview/fbx-sdk) (Free Autodesk SDK, closed source; the reference reader and writer for every FBX version. Not fetched; its license terms apply to any use).

**Gaps:** No open reader or writer covers FBX 6100 binary with the same confidence as 7.x (ufbx covers it, the others mostly do not). The Autodesk FBX SDK is closed, and no open spec exists. ASCII writers for 7.5 and 7.7 are rare; most open writers are binary only. Not checked: FBX embedded textures and any FBX 2020+ schema additions beyond the 7700 version tag.

<sub>Searched: gh search repos 'fbx parser' (BobLChen/fbx-stage3d, Larry955/FbxParser, lo48576/fbxcel, nannafudge/pyfbx, ikorin24/FbxParser, simnalamburt/fbx, koshkokoshka/c-fbx-parser, aras-p/test-fbx-parsers), gh search repos 'fbx reader' and 'fbx binary' (rate limited on one call; results cross-checked by gh api), WebSearch 'FBX binary' and 'FBX ASCII version' via ufbx.c and FBXLoader source reads, crates.io search 'fbx' (mickvangelderen/fbx, OxideAV/oxideav-fbx, Tavrin/fbx-rs, alexanderalber/penumbra fbx-reader, fbxcel, bevy_mod_fbx, animsmith-fbx wraps ufbx), npm search 'fbx' (@picode/fbx, fbx-parser, @comfyorg/fbx-exporter-three, three-js-fbx-exporter, @draco-rust/fbx, three-fbx-loader), gh api repos/ufbx/ufbx ufbx.c (version branches), repos/mrdoob/three.js FBXLoader.js, repos/blender/blender parse_fbx.py, repos/assimp/assimp code/AssetLib/FBX</sub>
