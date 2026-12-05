# SketchUp, Rhino, Grasshopper and friends

[← Format sources](README.md)

## SketchUp

_Trimble · active_

**.skp** — model (geometry, components, groups, materials, layers, tags, scenes, styles, camera, document settings) · two containers behind one shared UTF-16 header: classic MFC CArchive object stream (SketchUp 3 to 2020); ZIP archive holding model.dat TLV records (SketchUp 2021 onward) · spec: published: https://github.com/hew3d/skpwright/blob/main/docs/SKP_FORMAT.md (clean-room, with Kaitai grammar ksy/skp.ksy); also https://github.com/iamahsanmehmood/openskp/blob/main/docs/BINARY_FORMAT.md (clean-room, sections 1-7 VFF, section 8 classic)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SketchUp 3 | 2003 | UTF-16LE 'SketchUp Model' document record at 0x00 (FF FE FF 0E ...), then version record '{3.x.x}'; classic stream | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (real V3 project save read in all readers since 1.8.0, #705); skpwright corpus/3/ and README support matrix |
| SketchUp 4 | 2004 | {4.x.x}; classic stream; no instance or group names stored | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4; skpwright corpus/4/ |
| SketchUp 5 | 2005 | {5.x.x}; the wild file in openskp issue #284 is {5.0.262} | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (a real wild V5 file fails the TypeScript reader, not tested elsewhere); skpwright corpus/5/ |
| SketchUp 6 | 2007 | {6.x.x}; classic stream | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4; skpwright corpus/6/ |
| SketchUp 7 | 2008 | {7.x.x}; classic stream; instance GUIDs gated at version 14 and later | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (ver >= 14 instance-GUID gate); skpwright corpus/7/ |
| SketchUp 8 | 2010 | {8.x.x}; classic stream. Numbering goes 8 then 2013, no 9 to 12 releases | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (numbering note); skpwright corpus/8/ |
| SketchUp 2013 | 2013 | {13.x.x}; classic stream with the 2013-2016 header shape (model GUID at 0x34, not 0x38) | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (nesting_2013.skp); skpwright docs/SKP_FORMAT.md section 2 and corpus/2013/ |
| SketchUp 2014 | 2014 | {14.x.x}; classic stream | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (multi-version project save read in all published readers); skpwright corpus/2014/ |
| SketchUp 2015 | 2015 | {15.x.x}; classic stream | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (scene_capture_flags_2015 fixture); skpwright corpus/2015/ |
| SketchUp 2016 | 2016 | {16.x.x}; classic stream | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (face_colors_2016 fixture); skpwright corpus/2016/ |
| SketchUp 2017 | 2016 | {17.x.x}; classic stream; the header is 0x38 GUID, saved empty path string at 0x48, stream at 0x4C. openskp writes {17.0.1}; skpwright's corpus is {17.3.116} | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/BINARY_FORMAT.md section 8 (blank v17 document, 6,068 bytes, SKP {17.0.1}); skpwright docs/SKP_FORMAT.md section 2 layout; skpwright corpus/2017/ (authored minimal pairs) |
| SketchUp 2018 | 2017 | {18.x.x}; classic stream; scene list layout may be compact (schema 12) | iamahsanmehmood/openskp, hew3d/skpwright | openskp CHANGELOG (SketchUp 2018 classic scenes, #754); openskp docs/LANGUAGE_PARITY.md section 4 (classic_scenes_2018.skp, {18.0.16975}); skpwright corpus/2018/ |
| SketchUp 2019 | 2018 | {19.x.x}; classic stream; line-style list from this version (spec 14.5) | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4; skpwright docs/SKP_FORMAT.md section 4 (line-style list from 2019) and corpus/2019/ |
| SketchUp 2020 | 2019 | {20.x.x}; last classic stream. Real fixture gondola_v20.skp is {20.1.235} | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (gondola_v20.skp); skpwright corpus/2020/ |
| SketchUp 2021 | 2020 | {21.x.x}; the container changes to header + ZIP with model.dat TLV. skpwright: a 2021 file holds model revision 8 in meta/meta.dat. Header marker still '{21...}' under the UTF-16 header | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/BINARY_FORMAT.md section 1 (VFF) and docs/LANGUAGE_PARITY.md section 4 (arcs_2021, real 2021 save); skpwright README support matrix (revision 8) |
| SketchUp 2022 | 2021 | {22.x.x}; VFF. skpwright: a 2022 file holds model revision 13 | iamahsanmehmood/openskp, hew3d/skpwright | skpwright README support matrix ('a 2022 file 13'); openskp docs/LANGUAGE_PARITY.md section 4 (2021+ row, not a 2022 fixture) |
| SketchUp 2023 | 2022 | {23.x.x}; VFF. No fixture found in either repo for this build | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (2021+ row covers {21.*}-{27.*}); skpwright README (2021 to 2025 read as revisions up to 18) |
| SketchUp 2024 | 2023 | {24.x.x}; VFF. openskp fixture scene_hidden_entities_2024.skp; the ID-BOX parser reads '{24.0.594}' as SU 2024 | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (scene_hidden_entities_2024.skp); chengcheng067/ID-BOX src/shared/skpVersion.ts (doc comment example) |
| SketchUp 2025 | 2024 | {25.0.x}; VFF. openskp real 2025 save and SketchUp 2025 blank template {25.0.571} (writer); meta.dat holds the save history | iamahsanmehmood/openskp, hew3d/skpwright | openskp docs/LANGUAGE_PARITY.md section 4 (real multi-version project's 2025 save); openskp CHANGELOG 1.8.0 (blank VFF = {25.0.571}); openskp docs/BINARY_FORMAT.md section 1.3 |
| SketchUp 2026 | 2025 | {26.2.0} in the web app (model revision 17); {26.2.243} in the openskp fixture definition_attribute_dictionaries_2026.skp | iamahsanmehmood/openskp, hew3d/skpwright | skpwright README support matrix and corpus/2026/ (web-app saves of the 2017 corpus); openskp docs/LANGUAGE_PARITY.md section 4 (2026 fixture) |
| SketchUp 2027 | 2026 | {27.0.267} (model revision 18, SketchUp Pro 2027); the 'save as 2021' option also writes {27.0.267} | iamahsanmehmood/openskp, hew3d/skpwright | skpwright README support matrix and corpus/2027/ (one feature per file); openskp docs/LANGUAGE_PARITY.md section 4 (text_labels_2027.skp, annotation_colors_2027.skp) |

**.skb** — backup copy of a .skp (SketchUp writes it beside the model) · presumed to be the same as .skp (not verified) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| all SketchUp releases with backups | unknown | none verified. SketchUp help says Windows backups carry .skb, macOS appends ~ to the name | — | https://help.sketchup.com/en/troubleshooting-corrupted-file (Windows .skb vs macOS ~); SketchUp community forum says renaming .skb to .skp usually opens it (unverified) |

**.skm** — standalone material (colour or texture) · unknown. Inside a .skp, 2021+ materials are materials/*/material.xml with texture images in a ZIP · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| standalone .skm | unknown | not verified | — | gap; only the material records inside .skp are documented (openskp docs/BINARY_FORMAT.md section 7.3, skpwright docs/SKP_FORMAT.md) |

**.skc** — standalone component · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| standalone .skc | unknown | not verified | — | gap; component definitions inside .skp are documented (openskp docs/BINARY_FORMAT.md section 3.3, skpwright docs/SKP_FORMAT.md section 4) |

**.style** — standalone style (edge, face and background settings) · unknown as a file. Inside a .skp, 2021+ styles are styles/*/style.xml in the ZIP; classic files keep CSkpStyle records · spec: partial: https://github.com/iamahsanmehmood/openskp/blob/main/docs/BINARY_FORMAT.md (section 8, CSkpStyle inside .skp)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| standalone .style | unknown | not verified. openskp notes a saved CSkpStyle keeps its source .style path (blanked) | — | openskp docs/BINARY_FORMAT.md section 8 (CSkpStyle path rows); standalone file not read by any repo found |

**.layout** — LayOut document (sheets, viewports of SketchUp models) · unverified. A file-type site claims a ZIP of XML plus PNG previews; not checked against a sample · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LayOut documents | unknown | not verified | — | no reader or spec found; a web search returned only unrelated .layout formats (Code::Blocks, LyX, RustGIS, balfieri/layout) |

**.rbz** — SketchUp extension package (Ruby scripts and assets) · zip (expected; not verified here) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| all releases with extensions | unknown | not verified | — | not checked in this pass; repo search turned up only Ruby extension sources (e.g. specklesystems/speckle-sketchup, SketchUp/sketchup-ruby-api-tutorials), not .rbz readers |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [iamahsanmehmood/openskp](https://github.com/iamahsanmehmood/openskp) | read+write | .skp | reads SketchUp 3 to 2027: classic MFC 3 to 2020, VFF 2021 onward including {26.x} and {27.x}. Writes classic {17.0.1} in all six languages and VFF (SketchUp 2025 blank, {25.0.571}) in Python and TypeScript, the latter since 1.8.0 | Python, TypeScript, .NET (C#), Dart, C++, Rust | MIT · port | 219 | 2026-12-05 | The widest read coverage in the open set: every release from 3 to 2027 with fixtures, plus the only open VFF writer for 2021+ files. Rodeo pins openskp 1.5.0 (web/package.json) and writes only the 2017 classic form; 1.8.0 (npm, 2026-12-04) adds the VFF writer, the SketchUp 3 real-file read (#705), scenes and styles, and classic style/attribute fixes. Upgrading or copying the VFF writer's tag tables (BINARY_FORMAT section 7) would let Rodeo write 2021+ files. MIT. Rodeo's pinned 1.5.0 is from 2026-11-03; latest is 1.8.0 (2026-12-04). Known gap: a real wild SketchUp 5 file ({5.0.262}) fails the TypeScript reader. Its npm package is 'openskp'; @totla/openskp is a fork (see below). |
| [hew3d/skpwright](https://github.com/hew3d/skpwright) | spec/notes | .skp | reads and writes the stream container (releases 3-8 and 2013-2020, corpus per release) and the 2026 container ({26.2.0} revision 17, {27.0.267} revision 18); 2021 to 2025 are read as model revisions 8 to 17 (2021 = rev 8, 2022 = rev 13) | Rust (plus a C ABI, CLI and Kaitai grammar ksy/skp.ksy) | GPL-3.0 · port | 22 | 2026-11-30 | The best open specification: a full byte-level document, a Kaitai grammar, and a corpus with per-release checkpoint files and COLLADA/JSON ground truth from SketchUp's own exports. Use it to check Rodeo's classic and VFF reads and to explain the 2017, 2021, 2026 and 2027 header and revision rules. The model-revision gate (meta.dat) is a fact openskp does not state. GPL-3.0 (GitHub) and GPL-3.0-only (crate). That is outside the brief's list of licences that can be ported, so take the facts and the grammar and do not copy code without a decision. Its repo earlier lived at hew3d/openskp (crates openskp 0.5.0, now redirects here). Some corpus files are in the repo, so do not copy them into Rodeo's samples tree. |
| [francisreboucas/constructcraft](https://github.com/francisreboucas/constructcraft) | read+write | .skp | VFF 2021+ (header, version string, meta.dat units) and classic 3 to 2020 via its legacy module; writer as openskp does | Rust | GPL-3.0 · port | 323 | 2026-12-05 | A second Rust port with a documented version-string extractor and meta.dat unit tags; little beyond openskp for Rodeo's JavaScript stack. Crate is MIT per Cargo.toml; the repository is GPL-3.0 and says the crate is derived from MIT code. Active (pushed 2026-12-05). |
| [WARR-eV/TeamCraft](https://github.com/WARR-eV/TeamCraft) | read | .skp | VFF 2021+ read by its own tag reader; classic 3 to 2020 by a vendored openskp Rust port | Rust | MPL-2.0 · port | 9 | 2026-12-04 | The clearest public account of the VFF tag map and the instance-transform rule (the 13th double is a scale term, rows of R, translation in m9..m11), each checked against real files. Useful for reading and cross-checking Rodeo's VFF reader. MPL-2.0 (repository). Preview-only: meshes and placements, no writer. |
| [pietrobb/Ketchup](https://github.com/pietrobb/Ketchup) | read | .skp | via the vendored openskp (third_party/openskp); ketchup-skp crate | Rust | Apache-2.0 · port | 16 | 2026-12-05 | Confirms a Rust CAD app shipping openskp unchanged; no new format facts. Apache-2.0. Open-source SketchUp-alternative Rust CAD; repo pushed 2026-12-05. |
| [cinderblock/cad-preview](https://github.com/cinderblock/cad-preview) | metadata/preview | .skp | magic FF FE FF 0E then 'SketchUp'; source comment says verified on legacy (v6) and modern (VFF) files | TypeScript | MIT · port | 0 | 2026-07-05 | A cheap file-picker or file-check preview: pull the thumbnail PNG out of any .skp without parsing the model. Rodeo's 'looks right?' card could show it. MIT. Thumbnail is the first PNG after the header. |
| [chengcheng067/ID-BOX](https://github.com/chengcheng067/ID-BOX) | metadata/preview | .skp | reads '{major.minor.build}' from the first 128 bytes; labels majors 17 and up as SU 2017 onward and older majors as SU n | TypeScript | none · facts only | 3 | 2026-12-04 | A ready header-only version parser for an import card. Its label rule (major 17 = 2017) matches openskp's header table. No licence file, so facts only. Chinese-language asset manager (Electron). |
| [Sembiance/dexvert](https://github.com/Sembiance/dexvert) | spec/notes | .skp | identification only: the magic 'SketchUp Model' and PRONOM fmt/1263 to fmt/1268 ids; converter is a polygon-to-glb route, noted as 'a bunch of C++ object graph classes ... TOUGH to support' | JavaScript (repo Python) | Unlicense (from LICENSE) · port | 178 | 2026-12-01 | The PRONOM ids and the ArchiveTeam format wiki link are a quick way to name the file type in a drop zone. GitHub reports the licence as NOASSERTION, so check before copying anything. Repo active (pushed 2026-12-01). |
| [file/file](https://github.com/file/file) | spec/notes | .skp | magic only: 0 string FF FE FF 0E + UTF-16 'SketchUp Model'; MIME application/vnd.sketchup.skp | C (magic database) | BSD (from LICENSE) · port | 1707 | 2026-12-03 | The same 'SketchUp Model' UTF-16 signature for a magic test in Rodeo's file identification. file(1) is BSD-2-Clause; the GitHub mirror reports NOASSERTION. Signature only; no version detection. |
| [trailofbits/polyfile](https://github.com/trailofbits/polyfile) | spec/notes | .skp | magic only, the same entry as file(1)'s | Python | Apache-2.0 · port | 396 | 2026-12-01 | Confirms the same signature in a second database. Apache-2.0. No version detection. |
| [martijnberger/sketchup_importer](https://github.com/martijnberger/sketchup_importer) | wraps-closed-sdk | .skp | README: SketchUp files up to and including 2025.1 (through the SDK) | Python (Cython, slapi_rs Rust examples) | none · facts only | 309 | 2025-05-04 | Its importer runs the real SDK, so its output is an oracle for checking Rodeo's reads of a model; do not copy code. Repo names pyslapi in its README. No licence in the repo; treat as facts only. Latest push 2025-05-04. |
| [SketchUp/sketchup-live-c-api](https://github.com/SketchUp/sketchup-live-c-api) | wraps-closed-sdk | .skp | SketchUp C API examples; the README says the C API reads and writes .skp in other apps | C++ (CMake) | MIT · port | 31 | 2023-06-16 | Official usage notes for the C API (which library to link on each platform). Little format fact; not for copying. MIT examples; the SDK itself is closed. Last push 2023-06-16. |
| [moethu/SketchUpNET](https://github.com/moethu/SketchUpNET) | wraps-closed-sdk | .skp | depends on the SDK version it is built against (not stated) | C++/CLI and C# | MIT · port | 116 | 2022-09-16 | Nothing Rodeo can use directly; it documents the C API's object model (surfaces, instances) for reference. MIT. Last push 2022-09-16. Ships Dynamo and Grasshopper nodes, not a file format. |
| [iamahsanmehmood/blender-openskp](https://github.com/iamahsanmehmood/blender-openskp) | add-on | .skp | via the bundled OpenSKP (Blender 4.2.4 and later) | Python | GPL-3.0 · port | 29 | 2026-12-05 | Shows how components become Blender collection instances and tags become collections; a reference for mapping SketchUp hierarchy to a scene graph. GPL-3.0. Active (pushed 2026-12-05). |
| [iamahsanmehmood/freecad-openskp](https://github.com/iamahsanmehmood/freecad-openskp) | add-on | .skp | via the bundled OpenSKP (FreeCAD 1.1 and later) | Python | MIT · port | 18 | 2026-12-05 | Imports SketchUp solids as B-rep rather than meshes; a reference for turning SketchUp faces into solids. MIT. Active (pushed 2026-12-05). |
| [gurkanerol/sketchup-imparator](https://github.com/gurkanerol/sketchup-imparator) | add-on | .skp | bundles OpenSKP (version not stated) | Python | GPL-3.0 · port | 10 | 2026-11-08 | Nothing new beyond openskp. GPL-3.0. Last push 2026-11-08. |
| [djbarrow/freecad_sketchup_plugin](https://github.com/djbarrow/freecad_sketchup_plugin) | add-on | .skp | not checked | Python | LGPL-2.1 · port | 3 | 2026-10-20 | Possibly an independent FreeCAD reader; not opened in this pass. LGPL-2.1. Last push 2026-10-20. |
| [hakkokimkr/openskp-fork](https://github.com/hakkokimkr/openskp-fork) | read+write | .skp | same as openskp at the fork point, adds VFF writer and classic extras per its description (not verified) | Python | MIT · port | 0 | 2026-10-03 | Nothing new known; use upstream openskp instead. Fork, MIT. Last push 2026-10-03. |
| [pranavtotla/openskp](https://github.com/pranavtotla/openskp) | read+write | .skp | the fork ships as npm @totla/openskp 1.5.0-fork.1; same line as openskp 1.5.0 | TypeScript | MIT · port | 0 | 2026-11-09 | Do not confuse with the official openskp npm package that Rodeo pins; it is a fork with the same name root. MIT. Last push 2026-11-09. |
| [MTPython406/skp2ifc](https://github.com/MTPython406/skp2ifc) | read | .skp | via openskp's record layout (per openskp README) | Python | MIT · port | 0 | 2026-08-05 | SketchUp to IFC4 converter, a second worked example of OpenSKP's geometry-to-IFC mapping. MIT. Last push 2026-08-05. |

Closed SDKs (context only, nothing to ship): [SketchUp C API (SketchUp SDK)](https://extensions.sketchup.com/sketchup-sdk) (free download under SketchUp's developer API terms; reads and writes .skp and runs in the app as a Ruby C extension. Windows and macOS binaries only: martijnberger/sketchup_importer says the SDK has no Linux libraries. Headers and libraries are closed; the examples are MIT (SketchUp/sketchup-live-c-api)); [SketchUp Ruby API (in-app)](https://ruby.sketchup.com/) (runs inside SketchUp, so it reads the open model, not a file. Speckle's SketchUp connector (specklesystems/speckle-sketchup, Apache-2.0) uses this route; it tells us nothing about the byte layout).

**Gaps:** .skb (backup) content not read by any repo; standalone .skm, .skc and .style files are not documented anywhere open; LayOut .layout has no reader or spec (only third-party claims); .rbz is not checked (expected zip). Classic SketchUp 5 wild file ({5.0.262}) fails the TypeScript reader. Per-release fixtures for 2022 and 2023 builds are not in either main repo (only model-revision evidence from skpwright). The 2021-2025 VFF writer is not in any open project except openskp's Python and TypeScript writers, and no open reader has been tested in real SketchUp for writing. Model revisions 19 and up are refused by SketchUp 2027 desktop (skpwright) and there is no real file above 18.

<sub>Searched: gh search repos sketchup (rate-limited, retried), gh search repos skp format / sketchup importer / sketchup reader / sketchup parser (empty or rate-limited, retried), gh search code FF FE FF 0E, gh search code SketchUp Model, gh search code skpwright, gh search code LayOut (empty), gh search code sketchup filename skp.ksy (empty), gh search repos import_3dm; 3dm blender, npm search openskp / sketchup; npm search 3dm rhino, crates.io search skp, sketchup, 3dm, rhino, PyPI openskp, rhino3dm, sketchup-skp, pyslapi, WebSearch SketchUp .skb .skm .skc .style; WebSearch LayOut .layout reader, openskp docs (LANGUAGE_PARITY, BINARY_FORMAT, ARCHITECTURE, CHANGELOG) and README ecosystem tables, skpwright README, docs/SKP_FORMAT.md, corpus README, CHANGELOG, libmagic file and polyfile cad magic</sub>

## Rhino

_Robert McNeel & Associates · active_

**.3dm** — model (geometry, layers, materials and render materials, groups, blocks, layouts, views, user data) · binary chunk stream (openNURBS): 32-byte start section, then typecode-tagged chunks and tables, end-of-file chunk; compressed buffers for meshes and previews · spec: published: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/rhino_3dm.md (machine-checked layout tables in docs/layouts/rhino.md); the reference is McNeel's openNURBS source, https://github.com/mcneel/opennurbs (its licence is a custom McNeel licence, see notes)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Rhino 1 | 1998 | start section '3D Geometry File Format ' followed by the archive version right-justified in bytes 24-31 (openNURBS GetFirst32BytesOf3dmFile): '1' | mcneel/opennurbs, cadmpeg/cadmpeg | cadmpeg docs/formats/rhino_3dm.md section 1 (archive 1 = flat chunks, EOF optional) and section 2; openNURBS example_files/V1 (29 files) |
| Rhino 2 | 2000 | '2' in the same field; table sequence, 4-byte chunk values | mcneel/opennurbs, cadmpeg/cadmpeg, mcneel/rhino3dm, getcadcraft/modelcraft | cadmpeg docs/formats/rhino_3dm.md section 1; openNURBS example_files/V2 (38 files); rhino3dm writes archive 2 to 8 per Rodeo's docs/VERSIONS.md; modelcraft read.js reads 2-4 |
| Rhino 3 | 2002 | '3' in the same field | mcneel/opennurbs, cadmpeg/cadmpeg, mcneel/rhino3dm, getcadcraft/modelcraft | cadmpeg docs/formats/rhino_3dm.md section 1; openNURBS example_files/V3 (37 files); modelcraft read.js (versions 2-4) |
| Rhino 4 | 2007 | '4' in the same field | mcneel/opennurbs, cadmpeg/cadmpeg, mcneel/rhino3dm, getcadcraft/modelcraft | cadmpeg docs/formats/rhino_3dm.md section 1; openNURBS example_files/V4 (15 files); modelcraft read.js (versions 2-4); Rodeo VERSIONS.md (extruded solids go as meshes for Rhino 4 and older) |
| Rhino 5 (legacy V5 grammar) | 2010 | archive version '5' (not '50'): 4-byte chunk value width, the legacy V5 grammar. Version 5 and version 50 are distinct in the header | cadmpeg/cadmpeg, mcneel/opennurbs | cadmpeg docs/formats/rhino_3dm.md section 1 and section 2 ('Version 5 and version 50 are distinct'); openNURBS example_files/V5 (20 files, archive version not stated per file) |
| Rhino 5 | 2012 | '50' in the header field; 8-byte chunk values (V5 band) | cadmpeg/cadmpeg, mcneel/opennurbs, mcneel/rhino3dm, getcadcraft/modelcraft, mitcad/Mitcad | cadmpeg docs/formats/rhino_3dm.md section 1; mitcad core/3dm/README.md ('archive versions 50 to 80'); modelcraft read.js (50); openNURBS example_files/V5 |
| Rhino 6 | 2018 | '60' in the header field (V6 band, 8-byte chunk values) | cadmpeg/cadmpeg, mcneel/opennurbs, mcneel/rhino3dm, getcadcraft/modelcraft, mitcad/Mitcad | cadmpeg docs/formats/rhino_3dm.md section 1; openNURBS example_files/V6 (12 files); mitcad README; Rodeo VERSIONS.md (Rhino 6 row) |
| Rhino 7 | 2020 | '70' in the header field (V7 band) | cadmpeg/cadmpeg, mcneel/opennurbs, mcneel/rhino3dm, getcadcraft/modelcraft, mitcad/Mitcad, LTplus-AG/ifc-lite | cadmpeg docs/formats/rhino_3dm.md section 1; openNURBS example_files/V7 (14 files); ifc-lite docs/architecture/rhino-3dm-import.md (tests on V7 and V8 samples) |
| Rhino 8 | 2023 | '80' in the header field (V8 band) | cadmpeg/cadmpeg, mcneel/opennurbs, mcneel/rhino3dm, getcadcraft/modelcraft, mitcad/Mitcad, LTplus-AG/ifc-lite | cadmpeg docs/formats/rhino_3dm.md section 1 (cadmpeg writes 50, 60, 70, 80); openNURBS example_files/V8 (3 files); rhino3dm README (model.Write(path, 8)) |
| Rhino 9 | 2025 | '90' in the header field (V9 band). openNURBS 9.x branch adds section style, markup and pageview group tables (May 2025 and Jan 2026, V9). The rule in openNURBS: a stable Rhino N saves archive 10*N | cadmpeg/cadmpeg, mcneel/opennurbs, mcneel/rhino3dm | cadmpeg docs/formats/rhino_3dm.md section 1 (band V9, version 90) and decode notes; openNURBS 9.x branch opennurbs_3dm.h (TCODE_SECTION_STYLE_TABLE 'May 2025, V9') and opennurbs_archive.h (CurrentArchiveVersion = 10*N); rhino3dm CHANGELOG 9.0.0-beta (2026-10-07), 9.2.0-beta.2 (2026-11-23) |

**.3dmbak** — Rhino backup copy of a .3dm · presumed to be .3dm (not verified) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Rhino backup files | unknown | not verified | — | gap; no repo found that reads .3dmbak specifically (code search for 3dmbak returned only unrelated hits) |

**.gh** — Grasshopper definition, binary (nested dictionaries of components, parameters and data) · binary nested dictionary stream (GH_IO); compression not confirmed by McNeel's page (a web summary said deflate, not verified) · spec: partial: https://www.rhino3d.com/kb/labs-grasshopper-fileformat/ (McNeel labs page, dated 2008; names GH_IO.dll and GH_IO_Viewer, gives no header bytes)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Grasshopper 0.5 onward | 2008 onward (page says GH 0.5 introduced .gh and .ghx) | none documented: McNeel's page gives no header bytes or version tags | — | McNeel labs page (above); GH_IO API surface in mcneel/pythonstubs stubs/GH_IO (GH_Archive, Serialization). No open reader of the binary .gh found |

**.ghx** — Grasshopper definition, XML (same nested dictionaries as .gh, comments kept) · XML 1.0 · spec: partial: McNeel labs page above; McNeel says no XML schema validates a Grasshopper file (forum statement, from a web search)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Grasshopper 0.5 onward | 2008 onward | XML root with <chunk name="Definition"> children in the sample files (e.g. jhorikawa/GrasshopperHowtos); no version attribute documented | — | code search for chunk name="Definition" hits in jhorikawa/GrasshopperHowtos, specklesystems/GrasshopperAsyncComponent (SampleGhFile.ghx), mcneel/rhino.inside-revit docs/update_components_data.ghx; McNeel labs page |

**.wrm** — Explicit History definition, Grasshopper's predecessor · sequential binary, hard for third parties to parse (per McNeel page) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Explicit History (pre-0.5) | before 2008 | not documented | — | McNeel labs page: .wrm obsolete from Grasshopper 0.5, can still be opened but not written |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [mcneel/opennurbs](https://github.com/mcneel/opennurbs) | read+write | .3dm | the reference for archive 1 to 90 (default branch 9.x): archive word table, Archive3dmVersion, ArchiveOpenNURBSVersionToWrite (archives 2-4 and 50 take a converted version), CurrentArchiveVersion = 10*N, V9 tables in opennurbs_3dm.h | C++ | custom · check | 578 | 2026-11-16 | The ground truth for every 3dm read rule. Rodeo's Rhino 8 and Rhino 9 questions are answered in these sources. The example_files (V1 to V8 folders) are a corpus Rodeo could test against, without copying them into samples. LICENSE is McNeel's own text (copyright 1993-2018, 'as is', with zlib). It is not an OSI licence and is not in the brief's permitted list, so take facts only until the full terms are read. Default branch is 9.x; no Rhino 9 example files are in the repo. Repo pushed 2026-11-16. |
| [mcneel/rhino3dm](https://github.com/mcneel/rhino3dm) | read+write | .3dm | reads and writes archive 2 to 8 (Rodeo's VERSIONS.md states write 2 to 8); 9.x beta (9.2.0-beta.2, 2026-11-23) generated from RhinoCommon for Rhino 9 | C# core, Python and JavaScript (WebAssembly) bindings | MIT · port | 779 | 2026-12-04 | Rodeo's current 3dm reader and writer. The 9.2 beta is the path to Rhino 9 reads; the Rodeo notes say many Rhino 9 files carry no render meshes, which rhino3dm does not mesh itself. MIT. Default install is 8.35.0 (PyPI, npm); 9.2 is a pre-release with API changes (migration doc in docs/migrating-to-9.md). Repo pushed 2026-12-04. |
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | read+write | .3dm | decodes archive 1 to 90 (Rhino 1 to 9, including the V5 legacy and V5 bands); source-less writing to archive 50, 60, 70 and 80 only | Rust | Apache-2.0 · port | 390 | 2026-12-05 | The best open 3dm specification found: archive bands, header, primitive encodings, chunk framing with CRC rules, the EOF record, the Brep and version gates (section 19), and a machine-checked layout table. Apache-2.0, so code can be ported. Its explicit 'unknown class stays opaque' rule is the model for Rodeo's round-trip of objects it does not change. Apache-2.0. Repo pushed 2026-12-05. Rust 1.88. Writer only for 50 to 80, so Rhino 9 output is not covered. |
| [mitcad/Mitcad](https://github.com/mitcad/Mitcad) | read | .3dm | archive versions 50 to 80 (Rhino 5 to 8) for bodies and blocks | Rust | MIT · port | 651 | 2026-12-05 | Hostile-file rules for a chunk reader: every count and offset checked against the chunk, chunk nesting bounded at 64, B-spline knots and weights validated as they are read. These fit Rodeo's large-file import. MIT. Repo pushed 2026-12-05. Imports only bodies and blocks; no geometry writer. |
| [getcadcraft/modelcraft](https://github.com/getcadcraft/modelcraft) | read | .3dm | archive versions 2 to 4, 50, 60, 70 and 80 (read.js comment) | JavaScript (DOM-free, no dependencies) | Apache-2.0 · port | 54 | 2026-11-30 | A dependency-free JavaScript 3dm reader that covers Rhino 2 to 4, which rhino3dm does not give Rodeo as cleanly. Its table order and unit table (units codes to metres) are a second check against openNURBS. Apache-2.0 (SPDX header on index.js). Covers Rhino 5 legacy only via archive 50. Repo pushed 2026-11-30. |
| [LTplus-AG/ifc-lite](https://github.com/LTplus-AG/ifc-lite) | read+write | .3dm | via the pinned rhino3dm.js 8.35.0; tests use Rhino samples from V7 and V8 (branch 8.x) and rhino3dm tests/models 8.35.0 | TypeScript | MPL-2.0 · port | 506 | 2026-12-05 | A worked design for reading a 3dm into a BIM viewer: Attribute User Text as properties, layers as a tree, a far-away model moved to a global transform, and a clear list of what stays out of scope (exact NURBS display, annotations, textures). MPL-2.0. Repo pushed 2026-12-05. |
| [mrdoob/three.js](https://github.com/mrdoob/three.js) | read | .3dm | via rhino3dm.js 8.32.1 pinned in the loader's comments | JavaScript | MIT · port | 120391 | 2026-12-05 | The browser-side pattern: decode on a worker, load the wasm only when a 3dm opens. Rodeo already loads rhino3dm lazily (docs/guide/import-export.md). MIT. The loader is one file of the three.js repo (pushed 2026-12-05). |
| [VJigouline/mc-3dm-import](https://github.com/VJigouline/mc-3dm-import) | read | .3dm | via rhino3dm (version not pinned in the README) | TypeScript | MIT · port | 0 | 2026-11-25 | Shows the units (metres, Y up) and the light and block mapping a three.js scene needs. MIT. Made for SceneEditor. Repo pushed 2026-11-25. |
| [jesterKing/import_3dm](https://github.com/jesterKing/import_3dm) | add-on | .3dm | via rhino3dm.py (Blender 4.2 and later) | Python | MIT · port | 417 | 2026-02-24 | A reference for mapping layers, blocks and render materials into a DCC scene graph. MIT. Repo pushed 2026-02-24. The most-starred 3dm importer found (417). |
| [KeithSloan/ImportExport_3DM](https://github.com/KeithSloan/ImportExport_3DM) | read+write | .3dm | V1 to V6 sample files in its gallery; rhino3dm 8.32 recommended for trimmed surfaces (the trim-topology read API) | Python | GPL-2.0 (from LICENSE) · facts (port only if "or later") | 7 | 2026-10-06 | The clearest account of NURBS round trip and trimmed-face rebuild through rhino3dm. Its cross-check against Serpentine3D's area and render meshes is a method Rodeo could reuse. Licence reported as NOASSERTION by GitHub: check the LICENSE file before copying. Repo pushed 2026-10-06. |
| [KeithSloan/ImportNURBS](https://github.com/KeithSloan/ImportNURBS) | read | .3dm | via rhino3dm (README asks for rhino3dm built for FreeCAD's Python) | Python | GPL-2.0 (from LICENSE) · facts (port only if "or later") | 13 | 2026-04-20 | Superseded; use ImportExport_3DM. Licence NOASSERTION. Superseded by KeithSloan/ImportExport_3DM. |
| [chisomobanzi/Serpentine3D](https://github.com/chisomobanzi/Serpentine3D) | read+write | .3dm | via rhino3dm (archive version chosen by the writer's default, 8 in write()) | Python | MIT · port | 179 | 2026-12-05 | Rhino-style NURBS modeller that reads hatches, pages and dimensions in blocks through rhino3dm; a second opinion for trimmed Breps. MIT. Repo pushed 2026-12-05. KeithSloan's gallery calls it an independent .3dm reader; its file I/O is in fact built on rhino3dm. |
| [evgeni17/H3DM](https://github.com/evgeni17/H3DM) | read+write | .3dm | via rhino3dm; 0.4.0 export writes unchanged Breps back exactly from the source file; trimmed Breps rebuilt in a running Rhino 8 | Python | Apache-2.0 · port | 0 | 2026-10-07 | Keeps unchanged objects byte-identical from the source file, the same idea as Rodeo's 3DM round trip (docs/guide/import-export.md). Apache-2.0. First public release pending per README. Repo pushed 2026-10-07. |
| [rdeioris/cadaclysm-sdk](https://github.com/rdeioris/cadaclysm-sdk) | wraps-closed-sdk | .3dm | not stated in the repo | Rust (plus C, C#, Go, Python, Java and others) | Apache-2.0 · port | 0 | 2026-11-26 | Nothing usable: a closed library behind Apache-2.0 wrappers. Facts only. Apache-2.0 wrappers. Pushed 2026-11-26. |
| [specklesystems/speckle-sharp-connectors](https://github.com/specklesystems/speckle-sharp-connectors) | wraps-closed-sdk | .3dm | through the Rhino and Grasshopper SDKs installed with each version | C# | Apache-2.0 · port | 72 | 2026-12-03 | Shows how Rhino objects, layers and blocks map to a neutral schema; says nothing about the bytes. Apache-2.0 (connectors). Pushed 2026-12-03. |
| [mcneel/pythonstubs](https://github.com/mcneel/pythonstubs) | spec/notes | .gh .ghx | not a file reader; stub names only (GH_IO-stubs Serialization and Types) | Python (stubs) | MIT · port | 85 | 2024-08-12 | The class names of GH_IO (GH_Archive and its serialization) are the handles any open .gh reader would follow. MIT. Pushed 2024-08-12. |
| [mcneel/rhino-developer-samples](https://github.com/mcneel/rhino-developer-samples) | wraps-closed-sdk | .3dm | SDK samples (C++), including a file-version sample plug-in | C++ | MIT (from LICENSE) · port | 791 | 2026-12-04 | Official usage notes only. Licence NOASSERTION. Pushed 2026-12-04. |
| [jhorikawa/GrasshopperHowtos](https://github.com/jhorikawa/GrasshopperHowtos) | test-files | .ghx | Grasshopper XML files from GH 0.5 onward; no version stated | XML (sample files) | none · facts only | 294 | 2020-10-18 | A set of .ghx definitions to test an XML reader against; do not copy into Rodeo's samples tree. No licence file. Pushed 2020-10-18. |
| [specklesystems/GrasshopperAsyncComponent](https://github.com/specklesystems/GrasshopperAsyncComponent) | test-files | .ghx | one SampleGhFile.ghx, GH version not stated | C# | Apache-2.0 · port | 156 | 2026-11-26 | One more .ghx sample. Apache-2.0. Pushed 2026-11-26. |

Closed SDKs (context only, nothing to ship): [Rhino SDK / RhinoCommon](https://developer.rhino3d.com/guides/rhinocommon/what-is-rhinocommon/) (the full Rhino .NET and C++ SDK, closed; mcneel/rhino-developer-samples (NOASSERTION) are its C++ samples. Speckle's Rhino and Grasshopper connectors call it directly, so they show the object model but not the bytes); [GH_IO.dll (Grasshopper serialization)](https://www.rhino3d.com/kb/labs-grasshopper-fileformat/) (the official .gh and .ghx reader and writer, shipped with Grasshopper. McNeel's 2008 page says source was available on request under the GPL; the current build is not in the repos found, and mcneel/pythonstubs has MIT stubs of its API (GH_IO-stubs: Serialization, Types)).

**Gaps:** .3dmbak content not documented anywhere open; Rhino render material files outside a .3dm (the .rmtl idea) not found; no open reader or spec for the binary .gh (only McNeel's 2008 labs page, which gives no header bytes and no version tags); no open test corpus of .gh files found, and only .ghx samples; no Rhino 9 example files in openNURBS (its example_files stop at V8); Rhino 5 archive 5 (legacy grammar) has no reader besides cadmpeg. Rhino 9 writing is not covered by any open writer found.

<sub>Searched: gh search repos import_3dm; 3dm blender; 3dm parser; rhino 3dm; grasshopper ghx parser; grasshopper definition parser; gh file grasshopper reader; ghx, gh search code '3D Geometry File Format'; GH_IO; GH_Archive; GH_IO.dll; chunk name="Definition"; 3dmbak; ghx grasshopper parser; rmtl rhino material, npm search 3dm rhino; crates.io search 3dm and rhino; PyPI rhino3dm and ghx, WebSearch Grasshopper .gh binary format GH_Archive open source parser ghx reader, WebFetch McNeel labs Grasshopper file format page (redirected to rhino3d.com/kb), openNURBS source: opennurbs_archive.cpp, opennurbs_archive.h, opennurbs_3dm.h, LICENSE; rhino3dm README and CHANGELOG, cadmpeg docs/formats/rhino_3dm.md and crates/cadmpeg-codec-rhino README and lib.rs, quick checks, no open reader found: MoI (moi3d) and form•Z (.fmz), Plasticity (.plasticity), Autodesk FormIt (.axm); searched gh search repos formz fmz, plasticity file format, formit axm, moi, Shapr3D (.shapr): v3trov/shapr-converter (MIT, converts .shapr to STL, STEP, OBJ, 3MF, GLB, PLY on Windows; 11 of 18 projects) and unfernandito/shapr3d-mcp (MIT, reads .shapr projects over MCP); approach not read</sub>

## Grasshopper

_Robert McNeel & Associates · active_

No open-source projects found.

**Gaps:** covered inside the Rhino app entry above (.gh, .ghx, .wrm)

<sub>Searched: see the Rhino entry</sub>

## MoI 3D

_unverified (MoI 3D) · active_

**.moi3d** — model (quick check only) · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MoI 3D files | unknown | not checked | — | gh search repos moi3d/moi: no open reader or spec found in this pass |

No open-source projects found.

**Gaps:** no open reader, writer or spec found in a quick check; a 3dm route may exist through MoI's own export (not checked)

<sub>Searched: gh search repos moi3d, gh search repos moi</sub>

## form·Z

_AutoDesSys · active_

**.fmz** — model (quick check only) · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| form·Z files | unknown | not checked | — | gh search repos formz fmz and gh search code fmz formZ: no open reader or spec found (code hits were unrelated) |

No open-source projects found.

**Gaps:** no open reader or spec found in a quick check

<sub>Searched: gh search repos formz fmz, gh search code fmz formZ</sub>

## Plasticity

_unverified (Plasticity) · active_

**.plasticity** — model (quick check only) · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Plasticity files | unknown | not checked | — | gh search repos plasticity file format; gh search code plasticity: no open reader found |

No open-source projects found.

**Gaps:** no open reader or spec found in a quick check

<sub>Searched: gh search repos plasticity file format, gh search code plasticity</sub>

## Shapr3D

_Shapr3D · active_

**.shapr** — project (quick check only) · unknown (not read) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Shapr3D projects | unknown | not checked | v3trov/shapr-converter | v3trov/shapr-converter README: 11 of 18 test projects converted (experimental); exported formats STL, STEP, OBJ, 3MF, GLB, PLY |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [v3trov/shapr-converter](https://github.com/v3trov/shapr-converter) | read | .shapr | not stated; experimental, 11 of 18 projects | not checked | MIT · port | 1 | 2026-10-16 | A working converter from .shapr to STEP and meshes; its report of body versions and units points to the internal layout without reading it here. MIT. Windows x64 build; pushed 2026-10-16. |
| [unfernandito/shapr3d-mcp](https://github.com/unfernandito/shapr3d-mcp) | read | .shapr | not stated | not checked | MIT · port | 0 | 2026-11-23 | Unclear; not opened in this pass. MIT. Unofficial. Pushed 2026-11-23. |

**Gaps:** the .shapr container and its version history are not documented in any repo read here; the converter is the only open reader found

<sub>Searched: gh search repos shapr3d shapr, gh search repos shapr converter</sub>

## Autodesk FormIt

_Autodesk · active_

**.axm** — model (quick check only) · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FormIt files | unknown | not checked | — | gh search repos formit axm: no open reader or spec found |

No open-source projects found.

**Gaps:** no open reader or spec found in a quick check

<sub>Searched: gh search repos formit axm</sub>
