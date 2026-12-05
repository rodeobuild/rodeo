# Modo, LightWave, ZBrush, sculpting and character apps, USD, Alembic

[← Format sources](README.md)

## Modo

_Foundry · active_

**.lxo** — scene · IFF-style chunked (FORM; 4-byte chunk ids; subchunk sizes 2 bytes) · spec: partial: https://learn.foundry.com/modo/developers/latest/SDK/pages/general/general/File%20Formats.html

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LXOB (modo scene) | not verified per release | FORM of type LXOB; VRSN chunk records the format version and saving application name | rondreas/lxoxide | Foundry Modo SDK File Formats page (VRSN chunk, LXOB name); lxoxide README table (.lxo = LXOB) |

**.lxl, .lxp, .lxe** — preset (item, assembly, environment) · IFF-style chunked, same family as .lxo · spec: partial: https://learn.foundry.com/modo/developers/latest/SDK/pages/general/general/File%20Formats.html

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LXPM (.lxl item preset), LXPR (.lxp assembly), LXPE (.lxe environment) | not verified per release | FORM type LXPM / LXPR / LXPE | rondreas/lxoxide | lxoxide README 'Supported Formats' table |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [rondreas/lxoxide](https://github.com/rondreas/lxoxide) | read | .lxo .lxl .lxp .lxe | LXOB scene plus LXPM/LXPR/LXPE presets; README says the API is early and unstable; no per-VRSN version table read | Rust | Apache-2.0 · port | 1 | 2026-11-27 | The only open reader for .lxo. Its chunk list is a checklist for a Modo importer. Its README says it was checked against real files, so it is a cross-check on the SDK wiki. Apache-2.0. Early development. The README links to docs/lxo_format_spec.md, which was not opened in this pass. |

Closed SDKs (context only, nothing to ship): [modo SDK (Foundry)](https://learn.foundry.com/modo/developers/latest/SDK/) (Published SDK docs with a File Formats page. Read as published docs only).

**Gaps:** No open .lxo writer found. Differences in the VRSN version across modo releases are not documented in any open source found. LXOB shares its chunk family with LWO2, so the LightWave entry is relevant.

<sub>Searched: lxo parser, lxo modo format, modo .lxo file format Foundry specification SDK open source parser, lxoxide</sub>

## LightWave 3D

_NewTek (LightWave Digital) · active_

**.lwo** — model (object) · IFF (FORM); LWOB uses 16-bit subchunk sizes; LWO2 and LWO3 use 32-bit chunks, LWO3 with nested forms · spec: published: https://static.lightwave3d.com/sdk/2020/html/filefmts/lwo2.html (LWO2); https://static.lightwave3d.com/sdk/2019/html/filefmts/lwo3.html (LWO3); https://docs.lightwave3d.com/2025/lightwave-object-format.html

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LWOB (LightWave 5.5 and earlier) | LightWave to 5.5 (per Assimp log) | FORM type LWOB | assimp/assimp, nangtani/blender-import-lwo | assimp code/AssetLib/LWO/LWOLoader.cpp: log 'LWO file format: LWOB (<= LightWave 5.5)'; LWOBLoader.cpp |
| LWO2 (LightWave 6 and later) | LightWave 6 onward (SDK spec dated 2001-11-09) | FORM type LWO2 | assimp/assimp, nangtani/blender-import-lwo | assimp LWOLoader.cpp: log 'LWO file format: LWO2 (>= LightWave 6)'; SDK spec page |
| LWO3 (LightWave 2018 and later) | LightWave 2018 onward per SDK; a third-party site says 2015 (SDK taken) | FORM type LWO3, fully 32-bit with nested forms | assimp/assimp | assimp LWOLoader.cpp: log 'LWO file format: LWO3 (>= LightWave 2018)' and the mIsLWO3 flag; SDK LWO3 page |

**.lws** — scene · text (keyword lines) · spec: published: LightWave SDK file-format pages (not read in this pass)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LWSC scene file | not verified per release | first token 'LWSC', then a numeric file format version | assimp/assimp | assimp code/AssetLib/LWS/LWSLoader.cpp: magic check 'LWSC' and 'LWS: Missing file format version' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [assimp/assimp](https://github.com/assimp/assimp) | read | .lwo .lws | LWOB, LWO2 and LWO3 (LWO3 flagged separately); LWS with the LWSC magic and a version number | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | The widest open LightWave reader. Its LWOB/LWO2/LWO3 split and LWS subsampled-channel code are the best reference for version handling. Check Assimp's license before porting. Large multi-format library. LWO and LWS loaders are under code/AssetLib/LWO and code/AssetLib/LWS. Read through gh api, not cloned |
| [nangtani/blender-import-lwo](https://github.com/nangtani/blender-import-lwo) | read | .lwo | LWO and LWO2 per README; LWO3 not listed | Python | MIT · port | 92 | 2025-04-20 | A separable LWO parser with checked-in LWO example files and regression tests. Good for an LWO2 test plan. MIT. Maintained as the io_scene_lwo addon. Last push 2025-04-20. Forked from blender-addons before it was removed there. |
| [ipr/Lightwave-object-loader](https://github.com/ipr/Lightwave-object-loader) | read | .lwo | not confirmed (README and source not read) | C++ | MIT · port | 2 | 2012-02-25 | A small C++ object loader, a second independent LWO parser to compare against when a file won't load. MIT. Last push 2012-02-25, so it likely predates LWO2 use in modern files. Old reference only. |

Closed SDKs (context only, nothing to ship): [LightWave SDK](https://static.lightwave3d.com/sdk/2019/html/filefmts/lwo3.html) (Published SDK with file-format pages (LWO2, LWO3, scene). Facts only).

**Gaps:** No open LWO3 writer found. No open .lws writer. The .lws scene format is covered only by Assimp's reader, and its version history is not documented in any open source found.

<sub>Searched: lightwave object loader, lwo2 loader, lightwave scene lws, lwo lightwave, blender lightwave lwo importer, LightWave LWO2 LWO3 file format specification version history, Assimp LWO LWS importer LightWave loader source</sub>

## ZBrush

_Maxon · active_

**.ztl** — tool (one sculpt object with SubTools) · custom binary; OxyBrush's research describes zlib-compressed streams; exact layout not decoded by any open project · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ZTL (ZBrush tool) | not verified per release (OxyBrush names ZBrush 2026 in its docs) | not decoded | crisprintsstuff/OxyBrush | OxyBrush docs/formats/zbrush/README.md: 'Nothing about the internal format has been decoded yet' |

**.zpr** — project (all tools and items) · custom binary; not decoded · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ZPR (ZBrush project) | not verified per release | not decoded; a third-party source says a ZPR saved in ZBrush 2026 may not open in ZBrush 2022 (unverified) | crisprintsstuff/OxyBrush | OxyBrush docs (not decoded); WebSearch result on ZPR compatibility (unverified) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [crisprintsstuff/OxyBrush](https://github.com/crisprintsstuff/OxyBrush) | read (research in progress) | .ztl .zpr | none decoded per docs/formats/zbrush/README.md. The top-level README claims .ztl/.zpr import, which the docs contradict | Rust | Apache-2.0 · port | 40 | 2026-12-04 | The only open ZBrush effort found. Its method (diff-pair experiments, records and streams layering, tail bytes kept verbatim, read-then-write byte identity) is a process Rodeo could reuse for any closed binary format. No decoded facts yet. Apache-2.0, pushed 2026-12-04. Repo claims conflict: docs say nothing is decoded, the top-level README says import works. Treat the docs as the source of truth. Its LEGAL.md limits what it will decode. |

**Gaps:** No open reader or writer for .ztl or .zpr that works in this pass. No published version table for either. OBJ, FBX and GoZ are the practical exports and are covered by other entries.

<sub>Searched: zbrush ztl, ztl zbrush tool, ZBrush ZTL ZPR file format undocumented reverse engineering tool, gh repos zbrush, ztl zpr format</sub>

## Mudbox

_Autodesk · active or discontinued: not checked_

**.mud** — project (subdivision levels, sculpt and paint layers, lights, materials, cameras) · proprietary; not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MUD (Mudbox project) | not verified | not documented | — | Autodesk Mudbox 'Model file formats' docs call .mud the proprietary project format |

No open-source projects found.

**Gaps:** No open reader or writer for .mud. minoue/UDIMTextureImporter3 imports UDIM textures made in Mudbox and does not read .mud, so it does not count. qruse/mudbox is an ML research project, not a format reader.

<sub>Searched: mudbox .mud file format undocumented open source reader, mudbox, Mudbox file format</sub>

## Softimage

_Autodesk (originally Softimage Co.) · discontinued (per search results; year not verified)_

**.xsi** — scene and model (dotXSI, ASCII) · text · spec: published: Softimage dotXSI documentation (softimage.wiki xsidocs; not read in this pass)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| dotXSI 3.0 | Softimage 3.x era | dotXSI header with its version number | Tzeentchnet/Blender_XSI | Blender_XSI README: 'ASCII dotXSI (.xsi), versions 3.0 - 6.0' |
| dotXSI 3.5 to 6.0 | not verified per release | XSI_Material shader tree from 3.5; trim curves from 3.6 | Tzeentchnet/Blender_XSI | WebSearch summary of dotXSI version notes (Okino and xsisupport pages, unverified); Blender_XSI reads to 6.0 |

**.scn, .emdl** — scene and model (native binary) · binary; a mailing-list post says .emdl is the same format as .scn and the version sits near a 'TNOC' string (community, unverified) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Native XSI 1.x BMSH models | XSI 1.x | BMSH mesh records | Tzeentchnet/Blender_XSI | Blender_XSI README: 'including early XSI 1.x BMSH models' |
| XSI 2.x to 4.x (Half-Life 2 source files) | XSI 2.x to 4.x | TNOC string with a version number (2011 SAP = 0x384, 2012 SAP = 0x3E8), per a mailing-list post (unverified) | Tzeentchnet/Blender_XSI | Blender_XSI README 'XSI 2.x - 4.x Half-Life 2 source files'; xsi_list mailing-list post (WebSearch, unverified) |

**.hrc, .dsc** — model (Softimage\|3D legacy) · binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Softimage\|3D legacy model | Softimage\|3D (before XSI) | not read | — | Okino page: .hrc and .dsc are obsolete; Autodesk dropped the Softimage\|3D importer in Softimage 2011 |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Tzeentchnet/Blender_XSI](https://github.com/Tzeentchnet/Blender_XSI) | read | .xsi .scn .emdl | dotXSI ASCII 3.0-6.0; native .scn/.emdl for XSI 1.x (BMSH) and XSI 2.x-4.x | Python | GPL-3.0 · port | 2 | 2026-11-21 | The only open reader for native Softimage binaries. Its docs/ folder holds how each piece is read (not opened here), and it is the place to look for the .scn/.emdl layout. GPL-3.0, pushed 2026-11-21. Built as a Blender 5.2 extension. GPL-3.0 code can be ported under the brief's rule, with attribution. |

Closed SDKs (context only, nothing to ship): [Autodesk Softimage SDK (2012)](https://help.sap.com/docs/r/8e4c65bb3a6c4ef6b56dc27d1d95cde6) (Cited by Blender_XSI docs for the native formats. Closed. Facts only).

**Gaps:** No open reader for native .scn/.emdl beyond what this repo claims. No open reader for .hrc/.dsc (Softimage\|3D). The version markers for 2011/2012 are community reports and need a check.

<sub>Searched: Softimage XSI file format .xsi .scn .emdl .hrc specification versions, softimage, xsi importer, Softimage XSI .scn file format</sub>

## trueSpace

_Caligari (later ANARK, then Caligari) · discontinued (last release year not verified)_

**.cob** — object · chunk-based; text or binary flavours (Assimp supports both) · spec: published (archived): http://web.archive.org/web/20060118005319/http://internet.caligari.com/pub/info/scncob4.zip (linked from PRONOM fmt/913; not opened)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| COB object | not verified per release | chunk header; not read | assimp/assimp | assimp code/AssetLib/COB/COBLoader.cpp: 'cob scn' extensions; aiImporterFlags_SupportTextFlavour \| aiImporterFlags_SupportBinaryFlavour |

**.scn** — scene · chunk-based; text or binary · spec: published (archived): same Caligari scncob4.zip spec as .cob

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SCN scene | not verified per release | chunk header; not read | assimp/assimp | assimp COBLoader.cpp ('cob scn') |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [assimp/assimp](https://github.com/assimp/assimp) | read | .cob .scn | text and binary flavours of COB/SCN; the loader does not split by trueSpace version | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | The only open trueSpace reader found. Its COBScene.h holds the chunk model; the text-versus-binary split is what the archived spec would confirm. Assimp is a large library; check its license before porting anything. Read through gh api, not cloned |

Closed SDKs (context only, nothing to ship): [Okino PolyTrans (trueSpace importer)](https://www.okino.com/conv/imp_cob.htm) (Commercial converter; reads binary .cob and .scn. Facts only).

**Gaps:** The archived Caligari spec was not opened, so its version coverage is unknown. No open writer for COB/SCN. No version table from any open source found.

<sub>Searched: trueSpace cob, trueSpace COB SCN file format specification open source importer, Caligari trueSpace file format, truespace cob scn</sub>

## Wings 3D

_Björn Gustavsson (open source) · active_

**.wings** — model (Wings native project file) · not read in this pass (src/wings_file.erl handles save and load) · spec: closed (no spec; the source is the reference)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Wings native file | not verified | not read | dgud/wings | dgud/wings src/wings_file.erl: -define(WINGS, ".wings") and the save and load path (encoding not read in this pass) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [dgud/wings](https://github.com/dgud/wings) | read+write | .wings .obj .3ds .dae | not verified per version; the .wings save path lives in src/wings_file.erl | Erlang | custom · check | 679 | 2026-12-03 | A complete open reader and writer for a subdivision modeller's own file, in source form. Its subdivision storage is the most useful part for Rodeo's SubD work. The .wings encoding was not read in this pass. License reported as NOASSERTION by the API; read the repo's license file before any port. Pushed 2026-12-03 |

**Gaps:** No format description outside the source. No historic .wings version list found.

<sub>Searched: wings3d, Wings3D file format .wings, dgud wings wings_file</sub>

## Cheetah3D

_Martin Wengenmayer (Cheetah 3D, Mac) · active (developer status not checked)_

**.jas** — scene and model · Apple binary property list (bplist), as read by Cheetah3DParser · spec: partial: Cheetah3DParser README (the author's own study; says it may be flawed or incomplete)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| JAS (bplist scene) | not verified per release | binary plist root; no version key confirmed in this pass | wholder/Cheetah3DParser | Cheetah3DParser README: '.jas files ... are encoded in Apple Binary pList format' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [wholder/Cheetah3DParser](https://github.com/wholder/Cheetah3DParser) | read (dump only) | .jas | none stated; the parser dumps takes, materials, polygons and UV coordinates | Java | MIT · port | 1 | 2020-04-09 | A study of how Cheetah3D stores objects as bplist keys. Useful for a clean-room note on the key layout, not for copying code. MIT. Last push 2020-04-09. The README calls it experimental and possibly wrong. |
| [Aclevo/LeopardCraft](https://github.com/Aclevo/LeopardCraft) | spec/notes | .lcscene | none. Its own native format. Its docs say it is NOT Cheetah3D-compatible and does not read .jas | Rust | Apache-2.0 · port | 1 | 2026-12-04 | Not a .jas reader. Listed so it is not counted as one: its repo description says 'clean-room implementation of Cheetah3D', which its own docs contradict. Apache-2.0, pushed 2026-12-04. Do not count it as Cheetah3D coverage. |
| [Lisapple/Cheetah3D-Collada-Exporter](https://github.com/Lisapple/Cheetah3D-Collada-Exporter) | write | .dae | Collada export; Collada version not stated in what was read | Objective-C | none · facts only | 1 | 2018-06-08 | A Collada writer for animation from a Mac app, a second example of what Cheetah3D's Collada output looks like. No license set. Last push 2018-06-08. Facts only. |

**Gaps:** No open .jas writer. The bplist key set beyond what Cheetah3DParser dumps is not documented. No version markers read.

<sub>Searched: cheetah3d, cheetah3d jas parser, Cheetah3D .jas file format</sub>

## Silo

_Nevercenter · active_

**.sia** — model (ASCII) · text · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SIA (Silo ASCII) | not verified | not read | — | Archive Team wiki: 'the ASCII text-based version of the format used by the Silo 3-D modeler' |

**.sib** — model (binary) · binary; undocumented · spec: closed (undocumented, per Assimp)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SIB (Silo binary) | not verified | not documented | assimp/assimp | assimp code/AssetLib/SIB/SIBImporter.cpp: 'The Nevercenter Silo SIB format is undocumented' and the importer was built 'by studying the binary files output by Silo' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [assimp/assimp](https://github.com/assimp/assimp) | read | .sib | SIB as output by Silo; no version split in the importer read | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | The only open SIB reader found. Its header comment says how it was built. For Rodeo it is a working reference for a binary model layout, not a spec. Check Assimp's license before any port. No open SIA reader found. |

**Gaps:** No open SIA reader or writer. No open SIB writer. No version table for SIB or SIA. Nevercenter's Silo Blender Bridge (in Silo 2026.1 per a search result) is closed and may be a better route than a reader.

<sub>Searched: silo sia format, silo modeler, SIA file format open source importer Blender Silo modeler, silo sib</sub>

## MagicaVoxel

_ephtracy · active_

**.vox** — voxel model or scene · RIFF-style chunks ('VOX ' id, then chunk id, content size and child size) · spec: published: https://github.com/ephtracy/voxel-model/blob/master/MagicaVoxel-file-format-vox.txt (base) and MagicaVoxel-file-format-vox-extension.txt (extensions)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| VOX base format, version 150 | spec dated 10/18/2016 (MagicaVoxel 0.98 era, per the spec's own date) | int version number 150 right after the 'VOX ' id | dust-engine/dot_vox, paulhankin/vox, minimo/vox.js, eisenwave/voxel-io, SteveSmith16384/VoxFileParser, aiekick/MagicaVoxel_File_Writer, mik14a/VOX4U, kaitai-io/kaitai_struct_formats | ephtracy base spec: '1x4 char id VOX ... 4 int version number : 150', dated 10/18/2016 |
| VOX extension chunks (nTRN, nGRP, nSHP, MATL, LAYR, rOBJ, rCAM, NOTE, IMAP) | later MagicaVoxel releases (not dated) | chunk ids in the extension spec; the base spec still says 150 | dust-engine/dot_vox, eisenwave/voxel-io | ephtracy extension spec (chunk list read via WebFetch). A CodingKiwi post says the version changed without documentation (WebSearch, unverified) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [ephtracy/voxel-model](https://github.com/ephtracy/voxel-model) | spec/notes | .vox | base spec version 150; extension spec for later chunks | text | MIT · port | 1399 | 2026-04-29 | The canonical spec. The chunk layout is small enough to implement a reader directly in TS, without porting code. MIT, pushed 2026-04-29 |
| [dust-engine/dot_vox](https://github.com/dust-engine/dot_vox) | read | .vox | base chunks plus the extension chunks (nTRN, nGRP, nSHP, LAYR, rOBJ and others); the exact version set not read in this pass | Rust | MIT · port | 69 | 2026-01-28 | The most complete open reader found, so it is the one to check against when a Rodeo import fails. MIT, last push 2026-01-28 |
| [eisenwave/voxel-io](https://github.com/eisenwave/voxel-io) | read+write | .vox .qb .qef | not confirmed per version (description: VOX, QB, QEF and more) | C++ | MIT · port | 33 | 2026-05-07 | A reader and writer in one C++ library, so its writer can be checked against the spec. MIT, pushed 2026-05-07 |
| [paulhankin/vox](https://github.com/paulhankin/vox) | read | .vox | not confirmed (README not read) | C | MIT · port | 1 | 2020-01-01 | A small reference parser with few dependencies. MIT, last push 2020-01-01 |
| [minimo/vox.js](https://github.com/minimo/vox.js) | read | .vox | not confirmed (README not read) | JavaScript | MIT · port | 14 | 2016-07-15 | A JavaScript parser with a Three.js mesh builder, the closest fit for Rodeo's three.js stack. MIT, last push 2016-07-15. Old. |
| [SteveSmith16384/VoxFileParser](https://github.com/SteveSmith16384/VoxFileParser) | read | .vox | not confirmed (description only) | C# | MIT · port | 18 | 2021-12-06 | Another independent parser, useful as a second opinion on chunk handling. MIT, last push 2021-12-06 |
| [aiekick/MagicaVoxel_File_Writer](https://github.com/aiekick/MagicaVoxel_File_Writer) | write | .vox | not confirmed (description says it writes .vox) | C++ | MIT · port | 35 | 2025-06-29 | A small writer to check Rodeo's output against. MIT, last push 2025-06-29 |
| [mik14a/VOX4U](https://github.com/mik14a/VOX4U) | read | .vox | not confirmed | C++ | MIT · port | 201 | 2023-11-11 | A UE5 plugin, a third reader to compare. MIT, last push 2023-11-11 |
| [kaitai-io/kaitai_struct_formats](https://github.com/kaitai-io/kaitai_struct_formats) | spec/notes | .vox | the Kaitai .ksy for magicavoxel_vox, citing the ephtracy spec | Kaitai Struct (YAML) | none · facts only | 797 | 2026-12-05 | A machine-readable spec that can drive a parser generator in several languages. The repo's license is reported as none by the API; the .ksy may be usable as a fact source only. Check before using |

**Gaps:** MagicaVoxel changed the file version past 150 without documenting it (CodingKiwi, WebSearch). No open reader has been checked against files from later MagicaVoxel releases, so coverage above 150 is unverified.

<sub>Searched: magicavoxel vox, vox file parser, magicavoxel, MagicaVoxel vox file format specification ephtracy voxel-model, magicavoxel --language c++</sub>

## Daz Studio

_Daz 3D · active_

**.duf** — scene, scene subset, object or preset (user-facing) · DSON (JSON), plain or gzip-compressed; DS needs the .duf extension to read it (forum test) · spec: partial: DSON spec referenced on docs.daz3d.com (public/dson_spec); not read in this pass

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DUF (DS 4.5 and later) | Daz Studio 4.5 onward (forum post, unverified) | JSON or gzip-wrapped JSON; a file_version field is expected but not confirmed in this pass | Diffeomorphic/import_daz | Diffeomorphic load_json.py imports gzip and json; WebSearch forum summary of DS 4.5 introducing .duf |

**.dsf** — data file (figure, morph, shape) · DSON (JSON); some gzip · spec: partial: docs.daz3d.com DSON spec (not read)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DSF data files | Daz Studio 4.0 era, still used for data (forum post, unverified) | JSON; version field not confirmed | Diffeomorphic/import_daz | Diffeomorphic load_json.py lists Genesis .dsf base files |

**.dbz** — binary figure data (rig fit) · binary (Diffeomorphic fileutils DbzFile) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DBZ rig data | Daz Studio 4 era (not verified) | not read | Diffeomorphic/import_daz | Diffeomorphic dbzfile.py ('DBZ fitting'); fileutils DbzFile (class name only read) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Diffeomorphic/import_daz](https://github.com/Diffeomorphic/import_daz) | read | .duf .dsf .dbz | reads DSON JSON (plain and gzip) for DUF and DSF, and DBZ rig data; version handling not read | Python | GPL-2.0-or-later (from LICENSE) · port | 202 | 2026-12-05 | The only open DUF and DSF reader found. Its DSON loader and node and geometry handling are the reference for a DSON parser in TS, if Rodeo ever reads DAZ scenes. README is one line; license reported as NOASSERTION by the API (check LICENSE before porting). Pushed 2026-12-05 |

**Gaps:** No version table from Daz's own DSON spec was read. DUF file_version values not confirmed. No open DUF writer found. The DBZ format is not documented in any open source found.

<sub>Searched: daz duf importer, daz studio blender, daz duf reader, dsf daz, daz studio importer, Daz Studio DUF file format JSON DSF version history</sub>

## Poser

_Smith Micro (Poser, from e-frontier) · active_

**.pz3** — scene · text (Poser ASCII scene, beginning '{ version { number 4 }') · spec: partial: unofficial community specs; Poser Reference Manual 'Poser File Types'

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PZ3 scene (version 4 header) | not verified per release | '{ version { number 4 }' at the top | discatte/poser_cr2_file_specification, https://sourceforge.net/projects/pojamas/ | Just Solve the File Format wiki: 'PZ3 files are plain ascii text files, but begin with: { version { number 4 }' |

**.cr2** — figure (character) · text (same structure as PZ3) · spec: partial: unofficial Kuroyume 'Unofficial CR2 File Spec' (2004) collected in the discatte repo

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CR2 figure | not verified per release | version block at the top, as PZ3 | discatte/poser_cr2_file_specification, https://sourceforge.net/projects/pojamas/ | discatte repo description; PoJamas SourceForge page ('loading, processing, and producing .cr2, pz3 (crz, pzz) files') |

**.pp2** — prop · not confirmed (expected to be text, like CR2) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PP2 prop | not verified | not read | — | Poser Reference Manual 'Poser File Types' names PP2 as the prop file type; no spec read |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [discatte/poser_cr2_file_specification](https://github.com/discatte/poser_cr2_file_specification) | spec/notes | .cr2 .pz3 .pp2 | CR2 per the Kuroyume unofficial spec (2004); PZ3 header version 4; no PP2 spec in the repo description | none (documents) | none · facts only | 6 | 2022-04-22 | The only open spec set found for Poser files. Its CR2 document is a starting point for a text parser. No license set. Last push 2022-04-22. The documents are unofficial and from the early 2000s, so expect gaps for later Poser versions |
| [sourceforge.net/projects/pojamas](https://sourceforge.net/projects/pojamas/) | read+write | .cr2 .pz3 .crz .pzz .obj | Poser 7, Poser 9 and Poser 12 editors per its feature list (off GitHub; page loads) | Python |  |  |  | A Python reader and writer for CR2 and PZ3 across Poser 7, 9 and 12. Its code is the best reference for how later Poser text files differ from the 2004 spec. Status Beta. License and source not read in this pass |

**Gaps:** No open PP2 spec or reader. No open reader for newer Poser files beyond PoJamas' stated versions. Any binary Poser files are not covered by any open source found.

<sub>Searched: poser pz3 pp2, poser figure, Poser PZ3 CR2 PP2 file format specification open source parser</sub>

## Marvelous Designer / CLO

_CLO Virtual Fashion · active_

**.zprj** — project (avatar, garments, animation) · bundle holding AVT, ZPac and an optional animation file; byte layout not documented · spec: closed (CLO support docs describe the bundle, not the bytes)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ZPRJ project | not verified | not documented (a third-party file-type site claims a 'ZPRJ CLO' string; unverified) | — | CLO support article 'Marvelous Designer File Format' (bundle structure) |

**.zpac** — garment (3D garment, 2D patterns, sewing, fabric) · closed binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ZPac garment file | not verified | not documented | — | CLO support 'Marvelous Designer File Format' table |

**.avt** — avatar (model, sizing, poses, motions, accessories) · closed binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AVT avatar file | not verified | not documented | — | CLO support 'Marvelous Designer File Format' table |

**.zfab** — fabric (physical and visual) · closed binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ZFAB fabric | not verified | not documented | — | CLO user guide (fabric file type ZFAB) |

No open-source projects found.

**Gaps:** No open reader, writer or reverse-engineering project found for .zprj, .zpac, .avt or .zfab. The structure is known from CLO's own support text only. Third-party file-type sites are inconsistent and call the program unmaintained, which CLO's own docs do not support.

<sub>Searched: marvelous designer zprj, Marvelous Designer zprj file format reverse engineering CLO zpac avt, zprj, zpac, avt file format</sub>

## Adobe Substance

_Adobe · active_

**.sbs** — source package (Substance Designer graph) · archive with XML inside, per Archive Team (unverified) and a 2018 note on the archive layout · spec: closed (Adobe docs describe the package metadata only)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SBS source (Designer) | not verified | not documented; Adobe says package metadata is JSON at assemblies/content/0000/metadata.json | amb/sbsar-builder | Adobe 'Package Metadata' docs; Archive Team wiki (XML claim, unverified) |

**.sbsar** — compiled package (distributable Substance material) · archive (a 2018 note calls it 7-zip with XML and assets); metadata moved to XMP in pysbs by 2020 · spec: closed (Substance Engine and Automation Toolkit docs)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SBSAR compiled package | not verified | metadata.json (Adobe docs); XMP metadata in pysbs (changelog, 2020) | Gentlymad-Studios/SubstanceToTexture, amb/sbsar-builder | Adobe 'Package Metadata'; Substance Automation Toolkit CHANGELOG; jdboyd.net 2018 SBSAR notes |

**.spp** — Substance Painter project · HDF5 (header '.HDF'), per Archive Team and the Universal SPP project · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SPP, Painter 8.1, 9 and 10 | Painter 8.1 to 10 (per Universal SPP, unverified) | HDF5 header '.HDF'; older inline tagged data (community) | Yeusepe/Universal-Painter-Files, Aalzard/subcraft | WebSearch summary of Universal SPP README (community, unverified) |
| SPP, Painter 11 and 12 | Painter 11 and 12 (per Universal SPP, unverified) | registry-style binary inside the HDF5 container | Yeusepe/Universal-Painter-Files | WebSearch summary of Universal SPP README (community, unverified) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [amb/sbsar-builder](https://github.com/amb/sbsar-builder) | write | .sbs .sbsar | not confirmed; builds .sbsar and .sbs from a set of images | Python | GPL-3.0 · port | 10 | 2021-02-20 | A writer that produces the package layout from images without an Adobe SDK. Useful for checking the archive and XML layout. GPL-3.0, last push 2021-02-20. Layout claims not verified in this pass |
| [Gentlymad-Studios/SubstanceToTexture](https://github.com/Gentlymad-Studios/SubstanceToTexture) | read (texture export) | .sbsar | not confirmed | C# | MIT · port | 5 | 2025-01-20 | Shows how an sbsar becomes textures for a game engine. Low value for Rodeo unless it reads the package itself. MIT, last push 2025-01-20. Its no-dependencies claim should be checked |
| [Yeusepe/Universal-Painter-Files](https://github.com/Yeusepe/Universal-Painter-Files) | read | .spp | reported: Painter 8.1, 9, 10 (inline tagged) and 11, 12 (registry-style binary). From WebSearch of the README, not read in this pass | not read | MIT (from LICENSE) · port | 81 | 2026-10-28 | The only open project found that claims to read .spp across Painter versions. Its version split is the most useful fact for an .spp reader, if it holds up. License reported as NOASSERTION by the API. Last push 2026-10-28. The split is a community claim to check against the source |
| [Aalzard/subcraft](https://github.com/Aalzard/subcraft) | read (partial, mesh only) | .spp | not stated; a pull request adds experimental .spp opening with a Painter Assbin decode for the embedded mesh | Rust | Apache-2.0 · port | 463 | 2026-12-05 | A partial reader for the mesh inside an .spp, a second source for the Assbin mesh. Apache-2.0, pushed 2026-12-05. The .spp support is a pull request, not a settled feature |
| [DigiKrafting/blender_addon_substance_painter](https://github.com/DigiKrafting/blender_addon_substance_painter) | add-on (pipeline bridge) | .spp | not applicable; does not read the .spp layout | Python | GPL-3.0 · port | 97 | 2020-06-29 | Not a format reader. Listed so it is not mistaken for one. GPL-3.0, last push 2020-06-29 |

Closed SDKs (context only, nothing to ship): [Substance Engine (Adobe)](https://substance3d.adobe.com/documentation) (Closed SDK that loads .sbsar; licence-gated. Facts only); [Substance Automation Toolkit (pysbs)](https://adobedocs.github.io/substance-automation-toolkit/CHANGELOG.html) (Adobe's Python toolkit for sbs and sbsar. The repo is public but the runtime depends on Substance Engine. Check its licence before use).

**Gaps:** No open reader for the full .sbsar XML and graph, or for Substance Engine's version history. Painter version markers come from community sources only. No open reader for SPP 11 and 12 beyond the one unverified claim.

<sub>Searched: substance sbsar, Adobe Substance .spp .sbs file format archive XML open source reader Substance Painter project, Substance designer sbsar format XML package archive versions Substance Engine, sbsar, spp substance painter</sub>

## Nomad Sculpt

_Nomad Sculpt · active (mobile sculpting app)_

**.nomad** — project (sculpt with layers) · proprietary; not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| NOMAD project | not verified | not documented | — | Nomad manual 'Files' page: NOMAD is Nomad's own format and won't load in other software |

No open-source projects found.

**Gaps:** No open reader or writer for .nomad. Export routes (OBJ, glTF, STL, PLY, FBX, USD) are standard formats covered by their own entries. A third-party converter claims to read .NOM; unverified.

<sub>Searched: nomad sculpt, Nomad Sculpt file format .nomad export OBJ open source, nomad .nom converter</sub>

## Bryce

_Daz 3D (Bryce 6 and 7; earlier versions Corel and MetaCreations) · active (Bryce 7.x, per a search result)_

**.br7** — scene · proprietary binary; a 2023 blog post says the header differs in Bryce 6 and 7 · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| BR7 (Bryce 6 and 7) | Bryce 6 and 7 (blog post, unverified) | a different file header from earlier Bryce (blog post, unverified) | — | WebSearch: 2023 blog post on the Composite File Management System (preservation.tylerthorsted.com) |

No open-source projects found.

**Gaps:** No open reader or writer for .br7 and no open spec. Search results say only Bryce and Daz Studio open it. The Axiom format discussion the blog cites was not opened.

<sub>Searched: bryce br7, bryce terragen, Bryce BR7 file format Corel Bryce 7 scene file open source reader</sub>

## Vue (E-on Vue)

_E-on Software · active (not checked)_

**.vue** — scene (landscape and environment) · proprietary; not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| VUE scene | not verified | not documented | — | Just Solve the File Format wiki entry for VUE; no version table found |

No open-source projects found.

**Gaps:** No open reader or writer for E-on Vue .vue. The .vue extension is also used by Vue.js single-file components (plain text), which pollutes search results. A WebSearch mention of an open-source release (late 2025) was not verified.

<sub>Searched: vue scene file, vue file format, Strata 3D Vue .vue scene file format open source reader Strata .smod</sub>

## Strata 3D

_Strata · not checked_

No open-source projects found.

**Gaps:** Nothing found for Strata 3D formats. No extension was confirmed by a source (the .smod name came only from the search query). A search for 'Strata 3D file format' and 'Strata smod' should be run next.

<sub>Searched: Strata 3D Vue .vue scene file format open source reader Strata .smod, strata 3d file format, strata smod</sub>

## USD (Universal Scene Description)

_Pixar / Alliance for OpenUSD (AOUSD) · active_

**.usda** — scene (text) · text · spec: published: https://openusd.org (OpenUSD docs); text grammar in the OpenUSD repo

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| usda 1.0 text | OpenUSD 2016 onward | first line '#usda 1.0' | PixarAnimationStudios/OpenUSD, lighttransport/LightUSD, assimp/assimp | Rodeo docs/VERSIONS.md ('#usda 1.0'); LightUSD README (USDA read and write) |

**.usdc, .usd** — scene (binary crate, or either form) · crate (binary, 8-byte magic 'PXR-USDC' then version) · spec: published: OpenUSD source (pxr/usd/usd crate code) and CHANGELOG.md in PixarAnimationStudios/OpenUSD

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Crate 0.7.0 | OpenUSD era ~2018 (per changelog) | crate version bytes; new files default to 0.7.0, unreadable by releases before v0.8.4 | PixarAnimationStudios/OpenUSD | WebSearch of OpenUSD CHANGELOG.md (commit c42f6d8a): new .usdc default 0.7.0, 'cannot be read in USD releases prior to v0.8.4' |
| Crate 0.8.0 | OpenUSD 20.11 default | crate version 0.8.0 (list-editable payloads); readable from v19.03 | PixarAnimationStudios/OpenUSD | WebSearch of OpenUSD CHANGELOG.md (20.11 release commit 5c027855); AOUSD forum: 0.8.0 is the minimum supported version |
| Crate 0.9.0 | later OpenUSD default (changelog) | crate version 0.9.0 | PixarAnimationStudios/OpenUSD | WebSearch of OpenUSD CHANGELOG.md: default for newly created crate files raised to 0.9.0 (the forum says 0.10 was a default too, unconfirmed) |
| Crate 0.10 to 0.15 | OpenUSD 25.x to 26.x (not confirmed) | not confirmed; a wiki page says 26.08 bumped the crate to 0.15.0 (weakest source) | — | WebSearch only; no OpenUSD source read for these versions |

**.usdz** — package (uncompressed zip of USD and assets) · zip (stored, no compression) · spec: published: OpenUSD docs on USDZ packaging

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| USDZ 2018 package | OpenUSD and Apple 2018 onward | zip local header; first file is the root USD layer | lighttransport/LightUSD, PixarAnimationStudios/OpenUSD | Rodeo docs/VERSIONS.md lists USDZ (default 'usdz'); LightUSD README loads .usdz |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [PixarAnimationStudios/OpenUSD](https://github.com/PixarAnimationStudios/OpenUSD) | read+write | .usda .usdc .usd .usdz | crate 0.7.0, 0.8.0, 0.9.0 per changelog; crate 0.4.0 is the oldest readable per the 26.11 note | C++ | custom · check | 7696 | 2026-12-04 | The reference for crate layout and the version rules. Any crate version question should be answered from crateFile.cpp (not read here). License reported as NOASSERTION by the API (OpenUSD uses Apache-2.0 per its repo; check LICENSE). Pushed 2026-12-04 |
| [lighttransport/LightUSD](https://github.com/lighttransport/LightUSD) | read+write | .usda .usdc .usdz | reads and writes USDA, USDC and USDZ per README; crate versions not read | C++ | Apache-2.0 (from LICENSE) · port | 742 | 2026-12-05 | An independent dependency-free USD reader and writer, the closest C++ comparison to Rodeo's own usd.ts and usdc.ts. Its crate code would show a second reading of the crate layout. Formerly TinyUSDZ (repo redirected from lighttransport/tinyusdz). License reported as NOASSERTION by the API. Pushed 2026-12-05 |
| [Kroxilon/usdc-parser](https://github.com/Kroxilon/usdc-parser) | read (incomplete) | .usdc | not stated; README says the parser is incomplete | 010 Editor template | MIT · port | 2 | 2023-12-15 | A 010 Editor template of crate records, a hex-level cross-check for the crate layout. MIT, last push 2023-12-15. Stale |
| [usd-wg/assets](https://github.com/usd-wg/assets) | test-files | .usda .usdc .usdz | the USD Working Group's test assets; per-version coverage not read | none (assets) | Apache-2.0 · port | 329 | 2026-10-29 | A public sample set for a USD reader test plan. Apache-2.0, last push 2026-10-29 |
| [assimp/assimp](https://github.com/assimp/assimp) | read | .usd .usda .usdc | not verified (USD loader is present under code/AssetLib/USD; its version coverage was not read) | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | Another open USD reader to compare against. The loader's internals were not read in this pass |

**Gaps:** Crate versions 0.10 to 0.15 are not confirmed from any OpenUSD source. The version map here is partly web-sourced. Rodeo's docs/VERSIONS.md says it reads crate 0.7 to 0.10, which is consistent with this but the 26.11 read cut-off (below 0.4.0) and 0.15 are new. No open USDZ writer checked against Apple's validator.

<sub>Searched: OpenUSD crate file format versions USDC 0.7 0.8 0.9 0.10 0.11 0.12 changelog, usdc parser, tinyusdz, usd crate, usd working group assets</sub>

## Alembic

_Industrial Light & Magic and Sony Pictures Imageworks (open source) · active (library maintained)_

**.abc** — animated scene cache (geometry and transforms over time) · Ogawa (default in current Alembic; compact stream format) or HDF5 (legacy) · spec: published: Alembic source (lib/Alembic/Ogawa, lib/Alembic/AbcCoreHDF5) and the Alembic project docs

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| HDF5 backend (legacy) | Alembic 1.0 onward | HDF5 file signature; the Alembic backend is AbcCoreHDF5 | alembic/alembic | alembic repo lib/Alembic/AbcCoreHDF5 directory listing; Houdini docs call HDF5 legacy |
| Ogawa backend (default) | Alembic 1.5 onward (per Houdini docs) | Ogawa stream format with a version from the stream (IStreams getVersion); exact magic not read | alembic/alembic | alembic lib/Alembic/Ogawa (IArchive.cpp getVersion; IStreams.cpp); Houdini docs (Ogawa 4x single-thread and 25x multi-thread read, 5-15% smaller, per Houdini docs) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [alembic/alembic](https://github.com/alembic/alembic) | read+write | .abc | both backends (Ogawa and HDF5) in the library; exact file version constants not read | C++ | BSD (from LICENSE) · port | 1181 | 2026-11-20 | The reference for Ogawa and HDF5 Alembic files. Rodeo would need to read the Ogawa streams to import .abc, and this source is the place to check the layout. License reported as NOASSERTION by the API (check LICENSE). Pushed 2026-11-20 |

**Gaps:** No JS or WebAssembly Alembic reader found. Version constants of the Ogawa stream (the magic and version word) were not read. Houdini's abcconvert tool converts between the two backends.

<sub>Searched: Alembic Ogawa vs HDF5 file format alembic versions Ogawa default, alembic abc, alembic ogawa, alembic wasm (not searched on GitHub)</sub>

## glTF

_Khronos Group · active_

**.gltf** — 3D asset (JSON with external or embedded buffers) · JSON text · spec: published: https://github.com/KhronosGroup/glTF/tree/main/specification (dirs 1.0 and 2.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 1.0 | 2015 spec; retired | "asset": { "version": "1.0" } | KhronosGroup/glTF | KhronosGroup/glTF specification/1.0 directory (read as a listing); Rodeo docs/VERSIONS.md marks 1.0 retired |
| glTF 2.0 | 2017 spec; current | "asset": { "version": "2.0" } | KhronosGroup/glTF, KhronosGroup/glTF-Validator, KhronosGroup/glTF-Blender-IO, assimp/assimp | KhronosGroup/glTF specification/2.0 directory; Rodeo docs/VERSIONS.md glTF 2.0 row |

**.glb** — 3D asset (binary container of the glTF JSON and buffers) · binary chunks: 12-byte header then JSON and BIN chunks · spec: published: glTF 2.0 spec (specification/2.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| GLB 2.0 | glTF 2.0 onward | 'glTF' magic then uint32 version (2) | KhronosGroup/glTF, KhronosGroup/glTF-Validator, KhronosGroup/glTF-Blender-IO, assimp/assimp | glTF 2.0 spec binary container section (specification/2.0 in KhronosGroup/glTF); spec wording, not reproduced here |

**.glb, .gltf** — extensions (compression and features) · JSON extension entries in the glTF document · spec: published: extensions/2.0/Khronos and Vendor folders in KhronosGroup/glTF

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| KHR_draco_mesh_compression | glTF 2.0 extension | extensionsUsed entry KHR_draco_mesh_compression | google/draco, KhronosGroup/glTF-Sample-Assets | KhronosGroup/glTF extensions/2.0/Khronos listing; OxyBrush README says its glTF import is 'not Draco' |
| KHR_meshopt_compression and EXT_meshopt_compression | glTF 2.0 extension (vendor and Khronos) | extensionsUsed entry KHR_meshopt_compression or EXT_meshopt_compression | zeux/meshoptimizer, KhronosGroup/glTF-Sample-Assets | zeux/meshoptimizer README links both extension READMEs; KHR_meshopt_compression is in extensions/2.0/Khronos |
| KHR_texture_basisu (KTX2 textures) | glTF 2.0 extension | extensionsUsed entry KHR_texture_basisu | KhronosGroup/KTX-Software | KhronosGroup/glTF extensions/2.0/Khronos listing; KTX-Software repo for the KTX2 tools |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [KhronosGroup/glTF](https://github.com/KhronosGroup/glTF) | spec/notes | .gltf .glb | glTF 1.0 and 2.0 specification directories; extension READMEs for 2.0 | Markdown (spec) | CC-BY (from LICENSE) · facts; docs with credit | 7912 | 2026-12-04 | The canonical spec. Rodeo uses three.js for glTF today, so this is the source to check its importer against. License reported as NOASSERTION by the API (the spec is CC-BY; check the repo's LICENSE). Pushed 2026-12-04 |
| [KhronosGroup/glTF-Validator](https://github.com/KhronosGroup/glTF-Validator) | validator | .gltf .glb | glTF 2.0 | TypeScript | Apache-2.0 · port | 488 | 2026-11-24 | An Apache-2.0 validator in TypeScript that Rodeo could run in tests or bundle to check glTF exports. Pushed 2026-11-24 |
| [KhronosGroup/glTF-Blender-IO](https://github.com/KhronosGroup/glTF-Blender-IO) | read+write | .gltf .glb | glTF 2.0 (per description 'Blender glTF 2.0 importer and exporter') | Python | Apache-2.0 · port | 1700 | 2026-11-26 | The reference Blender exporter for glTF 2.0, useful for comparing output and extension choices. Apache-2.0, pushed 2026-11-26 |
| [KhronosGroup/glTF-Sample-Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) | test-files | .gltf .glb | glTF 2.0 samples, including the Draco and meshopt extension samples (listing read) | none (assets) | none · facts only | 1195 | 2026-12-05 | A public sample set for glTF tests. License none set by the API; check the asset licenses per model before using any of them |
| [google/draco](https://github.com/google/draco) | read+write | .drc (inside glTF as KHR_draco_mesh_compression) | Draco mesh codec; the glTF extension tied to it | C++ | Apache-2.0 · port | 7579 | 2026-12-02 | The reference Draco codec. Rodeo's glTF path would need a WebAssembly build to read Draco, which OxyBrush skips. Apache-2.0, pushed 2026-12-02 |
| [zeux/meshoptimizer](https://github.com/zeux/meshoptimizer) | read+write | .glb .gltf (KHR_meshopt_compression, EXT_meshopt_compression) | meshopt encoder and decoder; the glTF extensions | C++ | MIT · port | 9091 | 2026-12-04 | The reference meshopt codec; a JS or WASM decoder build is common, so it is the cheapest compression for Rodeo to read. MIT, pushed 2026-12-04 |
| [KhronosGroup/KTX-Software](https://github.com/KhronosGroup/KTX-Software) | read+write (texture tools) | .ktx2 | KTX 2.0 (for KHR_texture_basisu) | C | custom · check | 1422 | 2026-12-05 | The KTX2 and Basis Universal reference for glTF textures. License reported as NOASSERTION by the API (Apache-2.0 for the library per its repo). Pushed 2026-12-05 |
| [assimp/assimp](https://github.com/assimp/assimp) | read | .gltf .glb | glTF 1.0 and 2.0 loaders (code/AssetLib/glTF and glTF2 directories) | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | A second open glTF reader, with both 1.0 and 2.0 loaders. The 1.0 loader is the only open one found that reads it. Loader internals not read in this pass |

**Gaps:** No open glTF 1.0 writer. Draco and meshopt readers in JS are not covered in this pass, and no KTX2 transcoding check was done. Rodeo uses three.js for glTF, so its extension support is the three.js loader's, not checked here.

<sub>Searched: gltf draco meshopt, glTF 1.0 2.0 spec, KhronosGroup glTF repos (gh api)</sub>

## Collada (COLLADA)

_Khronos Group · active standard (DAE is no longer developed by Khronos)_

**.dae** — 3D asset and scene (XML) · XML · spec: published: Khronos COLLADA specification (1.4.1 and 1.5.0); URL not confirmed in this pass

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| COLLADA 1.4.1 | 2006 spec | version="1.4.1" on the root COLLADA element | assimp/assimp | Rodeo docs/VERSIONS.md (Collada 1.4.1 row); assimp code/AssetLib/Collada (version handling not read) |
| COLLADA 1.5.0 | 2008 spec | version="1.5.0" on the root COLLADA element | assimp/assimp | Rodeo docs/VERSIONS.md (Collada 1.5.0 row); assimp code/AssetLib/Collada |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [assimp/assimp](https://github.com/assimp/assimp) | read | .dae | 1.4.1 and 1.5.0 handled by its Collada loader (directory present; version branches not read) | C++ | BSD (from LICENSE) · port | 13360 | 2026-12-05 | A second open Collada reader to compare with Rodeo's own collada.ts when a file reads differently. The Khronos collada-dom repo (KhronosGroup/collada-dom) was not found (404). Cheetah3D's Collada exporter is listed under Cheetah3D |
| [Lisapple/Cheetah3D-Collada-Exporter](https://github.com/Lisapple/Cheetah3D-Collada-Exporter) | write | .dae | not stated | Objective-C | none · facts only | 1 | 2018-06-08 | A writer from a Mac app, a second Collada writer sample. No license set. Last push 2018-06-08 |

**Gaps:** No open reader or writer's version handling was read. The Khronos collada-dom repo was not found. Rodeo already reads and writes Collada (docs/VERSIONS.md), so these repos add checks rather than coverage.

<sub>Searched: collada dae parser, collada dom, KhronosGroup collada-dom (404)</sub>
