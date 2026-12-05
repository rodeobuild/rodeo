# Stage lighting, photometry, interiors, kitchens, landscape

[← Format sources](README.md)

## MVR (My Virtual Rig)

_MVR development (DIN SPEC 15801) · active_

**.mvr** — scene: fixtures, trusses, video screens, layers, groups, DMX addresses, linked GDTF files · zip (PKWARE 6.3.3) holding GeneralSceneDescription.xml plus referenced GDTF and mesh files · spec: published: https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md (DIN SPEC 15801:2023-12)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MVR 1.6 (DIN SPEC 15801:2023-12) | 2023 onward (spec tag 1.6-mvr, 2023-11-21) | GeneralSceneDescription root node with verMajor and verMinor attributes (spec Table 2) and provider / providerVersion strings; spec says 'the current version of MVR reflected by this document is 1.6' | mvrdevelopment/spec, open-stage/python-mvr, mvrdevelopment/libMVRgdtf, mvrdevelopment/tools | mvrdevelopment/spec mvr-spec.md lines 78-147 (zip rule, root node, Table 2); libMVRgdtf README ('DIN SPEC 15801:2023-12 (MVR 1.6)'); python-mvr README ('Reading and Writing of most aspects of MVR 1.6') |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [mvrdevelopment/spec](https://github.com/mvrdevelopment/spec) | spec/notes | .mvr .gdtf | MVR 1.6 and GDTF 1.2 (current DIN SPECs); proposal/ folder holds the change notes, incl. mvr-update-for-gdtf12 | Markdown | none · facts only | 98 | 2026-12-04 | The normative text for the MVR scene XML and the zip layout. Rodeo's web/src/features/theatre/patch/mvr.ts already writes and reads the GeneralSceneDescription subset (layers, positions, unit, GDTFSpec, address); this spec is what to check the missing parts against: GDTF file bundling, trusses and other scene objects, and the 1.6 attributes. Not archived; pushed 2026-12-04. Also holds the GDTF spec (gdtf-spec.md, about 316 KB) and examples/ and meshes/ folders. |
| [open-stage/python-mvr](https://github.com/open-stage/python-mvr) | read+write | .mvr | MVR 1.6 | Python | MIT · port | 19 | 2026-08-23 | MIT-licensed reader and writer for the whole MVR scene, so its element-by-element handling (layers, GroupObject, Matrix ordering, GDTFSpec file names, Address) can be checked against Rodeo's mvr.ts. Portable logic, not a dependency. Pypi name pymvr. Not archived; pushed 2026-08-23. Used by BlenderDMX. |
| [mvrdevelopment/libMVRgdtf](https://github.com/mvrdevelopment/libMVRgdtf) | read | .mvr .gdtf | GDTF 1.2 (DIN SPEC 15800:2022-02) and MVR 1.6 (DIN SPEC 15801:2023-12), per the README; write support not stated | C++ | custom · check | 30 | 2026-11-26 | Reference implementation of the official MVR/GDTF parsing. Its license is NOASSERTION on GitHub, so read its code for facts only until the license is checked. Needs boost and xerces-c to build. Not archived; pushed 2026-11-26. No description set on the repo. |
| [mvrdevelopment/tools](https://github.com/mvrdevelopment/tools) | spec/notes | .gdtf .mvr | GDTF 1.2 XSD (gdtf.xsd), MVR 1.6 XSD (mvr.xsd), GDTF 1.1 Schematron additions (gdtf.sch) | Lua | none · facts only | 12 | 2026-11-06 | The XSD files are the machine-checkable schema for GDTF 1.2 and MVR 1.6, usable to validate Rodeo's MVR export in tests. Schematron rules for GDTF 1.1 cover the older edition. Also a GDTF-Share API doc. Also a Wireshark dissector for the MVR-xchange TCP mode. Not archived; pushed 2026-11-06. |
| [open-stage/blender-dmx](https://github.com/open-stage/blender-dmx) | add-on | .mvr .gdtf | GDTF via pygdtf (1.2); MVR scene import/export via pymvr (1.6); mvrxchange/ folder for MVR-xchange over TCP and WebSocket | Python | GPL-3.0 · port | 294 | 2026-12-01 | Shows how a 3D app turns MVR fixture positions and GDTF geometry into a scene, including the MVR-xchange message flow that Rodeo does not have. The mvrxchange code is the only open MVR-xchange client found. GPL-3.0 add-on: read for facts, do not copy into Rodeo (AGPL is compatible with GPL-3 only as a whole program). Latest tested host is Blender 5.0. |
| [PeramatoG/Perastage](https://github.com/PeramatoG/Perastage) | read+write | .mvr .gdtf | MVR open, merge, edit and export; GDTF library management; not version-specific in the README | C++ | GPL-3.0 · port | 127 | 2026-12-04 | A full desktop MVR and GDTF tool that round-trips MVR with 2D and 3D views. Its layout and export decisions show how a 3D app keeps the GDTF references when it saves an MVR. GPL-3.0-or-later. Active; pushed 2026-12-04. Experimental CLI from 1.7.0. |
| [vanous/PollToMVR](https://github.com/vanous/PollToMVR) | write | .mvr | not stated | Python | AGPL-3.0 · port | 1 | 2026-04-17 | Small example of writing an MVR scene from live device data, a pattern for Rodeo's MVR export of patched fixtures. AGPL-3.0. Pushed 2026-04-17. |
| [vanous/MVRtoKuma](https://github.com/vanous/MVRtoKuma) | read | .mvr .gdtf | not stated | Python | AGPL-3.0 · port | 1 | 2025-12-14 | Minor. Shows a use of MVR as an inventory source. AGPL-3.0. Pushed 2025-12-14. |
| [MomentFactory/Omniverse-MVR-GDTF-converter](https://github.com/MomentFactory/Omniverse-MVR-GDTF-converter) | read | .mvr .gdtf | not stated | C++ | MIT (from LICENSE) · port | 19 | 2024-10-18 | Maps MVR scene nodes and GDTF geometry to USD prims, a reference for how the two formats' transforms map to a scene graph. License NOASSERTION on GitHub; check before reading code closely. Pushed 2024-10-18. |

**Gaps:** MVR 1.4 and 1.5 are listed in docs/VERSIONS.md but no source here gives their markers; the spec repo has only the 1.6 text and one release tag. Trusses, video screens and other scene objects are in the 1.6 spec but not checked against the repos. MVR-xchange (live protocol) has only the BlenderDMX client code.

<sub>Searched: gh search repos mvr my virtual rig, gh search repos pygdtf, gh search repos gdtf, gh api repos mvrdevelopment/spec, libMVRgdtf, tools; open-stage/python-mvr, blender-dmx</sub>

## GDTF (General Device Type Format)

_MVR development (DIN SPEC 15800) · active_

**.gdtf** — fixture or device type: description.xml with modes, DMX channels, channel functions, geometry, physical data, plus media files (wheel images, meshes, gobos) · zip archive with description.xml at its root (plus referenced files) · spec: published: https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md (DIN SPEC 15800:2022-02)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| GDTF 1.2 (DIN SPEC 15800:2022-02) | 2021 onward (DIN SPEC 15800:2021 announced with Vectorworks, MA Lighting and Robe; 2022-02 current) | first XML node: <GDTF DataVersion="1.2"> (the DataVersion attribute is the minimal compatibility version, Major.Minor). description.xml is always the root file | mvrdevelopment/spec, open-stage/python-gdtf, mvrdevelopment/libMVRgdtf, mvrdevelopment/tools, emileduprez-ops/fixture-formats | mvrdevelopment/spec gdtf-spec.md line 132 (zip with description.xml) and 210-215 (DataVersion example 1.2); python-gdtf CHANGELOG 1.4.0 ('Full support for GDTF 1.2', 'initial GDTF writer'); libMVRgdtf README |
| GDTF 1.1 | not checked (about 2019-2020 in the DIN SPEC history per the WebSearch summary, unverified) | DataVersion="1.1" expected on the GDTF root node (not verified from a sample) | mvrdevelopment/tools, open-stage/python-gdtf | mvrdevelopment/tools README lists 'GDTF 1.1 Schematron additions' (gdtf.sch); python-gdtf CHANGELOG 1.3.0 says GDTF 1.0/1.1 features (for example visual macros) were removed from the spec but still parsed |
| GDTF 1.0 | not checked | not verified | open-stage/python-gdtf | python-gdtf CHANGELOG 1.3.0: 'There should be no breaking changes for version 1.2 GDTF files. Some of the stuff existing in GDTF 1.0/1.1 ... has been removed' |
| GDTF 0.87 and earlier (pre-DIN) | not checked | not verified | — | none read; the WebSearch for 0.87 history returned nothing usable |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [mvrdevelopment/spec](https://github.com/mvrdevelopment/spec) | spec/notes | .gdtf | GDTF 1.2 (DIN SPEC 15800:2022-02); gdtf-spec.md is the normative text | Markdown | none · facts only | 98 | 2026-12-04 | Normative GDTF 1.2 text: the description.xml element and attribute tables that a Rodeo GDTF reader must follow. Also described under the MVR entry. |
| [mvrdevelopment/libMVRgdtf](https://github.com/mvrdevelopment/libMVRgdtf) | read | .gdtf | GDTF 1.2 (README: all features of DIN SPEC 15800:2022-02) | C++ | custom · check | 30 | 2026-11-26 | Official reference reader for GDTF 1.2; check its code for facts only until the licence (NOASSERTION) is settled. Also described under the MVR entry. |
| [mvrdevelopment/tools](https://github.com/mvrdevelopment/tools) | spec/notes | .gdtf | GDTF 1.2 XSD (gdtf.xsd); GDTF 1.1 Schematron additions (gdtf.sch) | Lua | none · facts only | 12 | 2026-11-06 | The XSD and Schematron files can be used to validate Rodeo's GDTF output in tests. Also described under the MVR entry. |
| [open-stage/python-gdtf](https://github.com/open-stage/python-gdtf) | read+write | .gdtf | GDTF 1.2 (full read and an initial writer); tolerant of 1.0/1.1 files | Python | MIT · port | 16 | 2026-08-23 | The most complete open GDTF reader and writer with a changelog that tracks spec edits. MIT licence, so its channel-function and DMX-mode logic can be ported. Rodeo currently writes only the GDTFSpec file name into MVR and does not read GDTF files at all. Published on PyPI as pygdtf. Forked from jackdpage/python-gdtf. Not archived; pushed 2026-08-23. |
| [jackdpage/python-gdtf](https://github.com/jackdpage/python-gdtf) | read | .gdtf | GDTF 1.x (older; not checked) | Python | MIT · port | 4 | 2023-02-12 | Historical base for the pygdtf code. Use it only to see the earlier API if the fork changed something. MIT. Last push 2023-02-12, so no GDTF 1.2 support is expected here; prefer open-stage. |
| [cpdt/gdtf-rs](https://github.com/cpdt/gdtf-rs) | read | .gdtf | not stated in the README (badges only); not checked | Rust | MIT · port | 1 | 2026-08-11 | A Rust GDTF reader, MIT licence, which Rodeo's WASM side could in principle use as a source reference. Version coverage needs a source check. Published crate 'gdtf'. Not archived; pushed 2026-08-11. |
| [bwees/SwiftGDTF](https://github.com/bwees/SwiftGDTF) | read | .gdtf | not stated | Swift | MIT · port | 6 | 2026-07-25 | Shows which GDTF resources (mode packages, geometry files) a viewer must load together. Read for facts only (Swift). MIT. Pushed 2026-07-25. |
| [ClayPakyOfficial/gdtf-importer](https://github.com/ClayPakyOfficial/gdtf-importer) | read | .gdtf | not stated | C++ | MIT · port | 12 | 2023-07-28 | Real-world GDTF quirks from a manufacturer's own importer: bad rotation matrices, beam types and laser support. Useful as a checklist for Rodeo's GDTF reader. MIT. Last push 2023-07-28. |
| [matthewwachter/td-gdtf](https://github.com/matthewwachter/td-gdtf) | read | .gdtf | not stated | Python | MIT · port | 32 | 2023-01-05 | Minor; a second consumer of GDTF profiles that shows the channel-to-parameter mapping a media tool needs. MIT. Last push 2023-01-05. |
| [heliostate/OpenGDTFLibrary](https://github.com/heliostate/OpenGDTFLibrary) | read | .gdtf | not checked | Ruby | MIT · port | 6 | 2021-04-09 | Unknown until read. MIT. Last push 2021-04-09, so probably stale. |
| [emileduprez-ops/fixture-formats](https://github.com/emileduprez-ops/fixture-formats) | read | .gdtf .qxf .json | GDTF (zip with description.xml; 1.2 names used in README), QLC+ .qxf, Open Fixture Library fixture.json | Python | MIT · port | 1 | 2026-10-26 | One neutral model across GDTF, QLC+ and OFL. The hardened XML parsing and the coarse/fine byte offsets are a direct reference for Rodeo's DMX patch data. MIT. Pushed 2026-10-26. Python 3.9+. |
| [OpenLightingProject/open-fixture-library](https://github.com/OpenLightingProject/open-fixture-library) | write | .json .gdtf .qxf | its exporters write GDTF (plugins/gdtf) and QLC+ 4.12.2 (plugins/qlcplus_4.12.2) among others | JavaScript | MIT · port | 276 | 2026-12-04 | The GDTF export logic (plugins/gdtf/export.js) is a second open GDTF writer to compare with pygdtf. Its fixture JSON is the cleanest open fixture model found. MIT. Not archived; pushed 2026-12-04. Covered under open-fixture-library in its own app entry. |

**Gaps:** GDTF 0.87, 1.0 and 1.1 markers are not verified from any sample; no open project was found that reads GDTF files that predate 1.2 beyond python-gdtf's tolerance. Pre-1.2 DataVersion handling is unchecked.

<sub>Searched: gh search repos gdtf, gh search repos pygdtf, gh search repos gdtf (page 2 of results), gh api repos open-stage/python-gdtf CHANGELOG.md, tree, WebSearch GDTF 0.87 version 1.0 1.1 1.2 history</sub>

## Lightwright

_John McKernon (Lightwright software) · active_

**.lw5, .lw6** — show file: lighting paperwork database (instruments, channels, positions, cues, lighting paperwork) · custom binary (not confirmed) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Lightwright 6 (.lw6) | Lightwright 6.0.x (2020s; changelog builds 6.0.40 and 6.0.43 cited in search) | per PRONOM (search snippet only): a clear-text header in the first bytes followed by an 'LWFORMAT V6' marker | — | WebSearch result: The National Archives PRONOM fmt/1156 (LW6) and its XML summary; not opened in this run |
| Lightwright 5 (.lw5) | not checked | not verified | — | extension named in the brief; PRONOM fmt numbers 1151-1155 appear in search but were not opened |

**.txt, .asc** — Lightwright data exchange (text), the import route into ETC Eos · text · spec: partial: Eos documentation (ETC) says Eos imports Lightwright (.txt or .asc) files

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [danielbchapman/OpenSpotlightDataExchange](https://github.com/danielbchapman/OpenSpotlightDataExchange) | read | .txt .lw5 .lw6 | Lightwright Data Exchange format as used by Vectorworks Spotlight; no version named | Java | LGPL-3.0 · port | 4 | 2016-05-05 | The only open attempt at the Lightwright data exchange found. Its import sketch and the notes on the LightInfo record show which fields a lighting-paperwork import needs; Rodeo has no Lightwright import yet. LGPL-3.0. Last push 2016-05-05. Stale and unfinished. |

**Gaps:** No open reader for the .lw5 or .lw6 binary was found. The repo named totoathos/lightwright is a Rust Chromium automation library and is NOT Lightwright lighting software: excluded. The PRONOM marker is only from a search snippet.

<sub>Searched: gh search repos lightwright, WebSearch Lightwright 6 .lw6 file format, WebSearch Lightwright show file lw5 format</sub>

## WYSIWYG

_CAST Software (CAST Lighting) · active_

**.wyg** — lighting design project: 3D stage, fixtures, plots, data, simulation settings · not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| WYSIWYG current releases (2025 and later) | 2025 onward (2025 Update 4 release notes exist; not read) | not documented; file-info sites say only the current version can open the latest .wyg format (unverified) | — | WebSearch results: cast-soft.com support page (free WYSIWYG Viewer exists) and filext.com pages (unverified) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [WYSIWYG Viewer](https://cast-soft.com/?p=4507) (free viewer named in CAST's support page for opening a colleague's .wyg; no SDK found).

**Gaps:** No open reader or writer found. CAST's own docs are not public in the search results. Version history unknown.

<sub>Searched: gh search repos wysiwyg lighting (empty), gh search repos wysiwyg stage (rate-limited, not retried), WebSearch WYSIWYG .wyg file format Cast Software</sub>

## Capture

_Capture (Elation Professional) · active_

**.c2p** — Capture project and show data (C2P: Capture 2 project file per a file-info site; R20 named in search) · not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Capture 2 project (.c2p) | Capture 2.x (not checked) | not verified | — | WebSearch result (filext.com; unreliable) |

No open-source projects found.

**Gaps:** The brief's .c20xx extension was not confirmed; the forum post states Capture's format is not open and suggests glTF export (CAPTURE_model extension). No repo found.

<sub>Searched: gh search repos capture lighting cad (empty), WebSearch Capture lighting software .c20 file format</sub>

## Depence

_Depence · active_

No open-source projects found.

**Gaps:** Nothing found. No file format or repo surfaced.

<sub>Searched: gh search repos depence lighting (empty), WebSearch Depence show file format</sub>

## grandMA2

_MA Lighting · active_

**.xml** — show, patch, macros and layout exports (grandMA2 XML); the MA root tag holds the software version · text (XML) · spec: partial: schema referenced as http://schemas.malighting.de/grandma2/xml/<v>/MA.xsd (returns HTTP 500, per converter docs)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| grandMA2 XML 2.5.3 to 3.9.63 (header triples) | 2012 (2.5.3) to 3.9.63 (table rows; 3.9.61 first shipped 2025-07) | <MA major_vers minor_vers stream_vers> attributes and an xsi:schemaLocation path X.Y.Z; both carry the same triple in genuine exports. The *_vers attributes are what the console checks on import (verified on onPC 3.3.4.1 to 3.9.60.50) | chienchuanw/gma2-version-convertor, routmoute/ma2-patch-viewer | chienchuanw/gma2-version-convertor docs/grandma2-versions.md (table of 2.5.3 to 3.9.63 with R/I confidence) and 'Which field gates loading?' section |
| grandMA2 XML 3.9.60 to 3.9.63 (refusal rule) | 2020-09 to 2025 | same as above; on stream_vers within one major.minor line the stream number alone decides (3.9.63 refused by 3.9.0 and 3.9.60) | chienchuanw/gma2-version-convertor | docs/grandma2-versions.md 'Which field gates loading?'; the console log reads 'File is from a future software version. It cannot be imported.' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [chienchuanw/gma2-version-convertor](https://github.com/chienchuanw/gma2-version-convertor) | read+write | .xml | grandMA2 XML headers 2.5.3 to 3.9.63; rewrites the MA tag only (major_vers, minor_vers, stream_vers and schemaLocation) | TypeScript | MIT · port | 0 | 2026-11-27 | The clearest public account of how the grandMA2 XML header gates import, with a version table and verification notes. Rodeo can take the header table to tag its grandMA2 exports correctly and to explain refusals. Its rule of editing only the MA tag keeps the rest of a file byte-for-byte. MIT. Pushed 2026-11-27. Runs client-side. |
| [routmoute/ma2-patch-viewer](https://github.com/routmoute/ma2-patch-viewer) | read | .xml | grandMA2 XML patch file (version not stated) | HTML | MIT · port | 0 | 2026-08-25 | Reads a grandMA2 patch from XML into a sheet, a small reference for the patch elements (fixture ID, channel, universe, address) that Rodeo's DMX patch needs. MIT. Pushed 2026-08-25. |
| [stooEe/Ma2-Sandbox](https://github.com/stooEe/Ma2-Sandbox) | spec/notes | .xml | not checked | not set | MIT · port | 1 | 2022-10-02 | Low; a brainstorming repo, so use it only for XML element names if at all. MIT. Last push 2022-10-02. |

**Gaps:** The .show binary format is not covered (grandMA2 shows are a binary container; no reader found). Only XML exports have open tools.

<sub>Searched: gh search repos grandma2 show, gh search repos grandma2 xml, gh api chienchuanw/gma2-version-convertor docs/grandma2-versions.md</sub>

## grandMA3

_MA Lighting · active_

**.show** — show file: patch data, fixture profiles, cues, timings, 3D information, users · not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| grandMA3 show file, v1.9 or later for shows from v1.8.8.2 or earlier | manual pages cover v1.3 to v2.5 (release-by-release dates not checked) | each show records the software version it was saved in (shown in the load history); a show can only move forward in version. Shows saved in v1.8.8.2 or earlier lack Local Settings, Output Configuration and DMX Protocols and must be re-saved in v1.9+ | — | WebSearch result: grandMA3 User Manual 'Show File Handling' pages (help.malighting.com 2.5 and 1.x) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [bdstark/gma3-mcp](https://github.com/bdstark/gma3-mcp) | add-on | .show | grandMA3 onPC 2.5.1 (as in the README) | TypeScript | MIT · port | 10 | 2026-11-29 | Not a file reader. Shows how a console's patch and fixture commands can be driven from outside, which is relevant to Rodeo's MCP work. MIT. Pushed 2026-11-29. |

**Gaps:** No open reader or writer for .show found. The internal container and version markers are not documented publicly.

<sub>Searched: gh search repos grandma3 onpc, gh search repos grandma3 xml (rate-limited, retried later? no), WebSearch grandMA3 show file format .show extension version</sub>

## ChamSys MagicQ

_ChamSys · active_

**.shw, .sbk, .xhw** — .shw show file; .sbk automatic backup written on QUIT and AutoS; .xhw extras file for media (images, audio) that must travel with the show · not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MagicQ show .shw with .xhw extras | current MagicQ (not dated) | not documented | — | WebSearch result: ChamSys MagicQ help 'system management' (1-8, 1-9 sections) |

No open-source projects found.

**Gaps:** No open reader for .shw. ChamSys repos found are shortcuts, tricks and companion/OSC modules only.

<sub>Searched: gh search repos chamsys, gh search repos magicq shw (returned MagicQuill image tools), WebSearch ChamSys MagicQ show file .shw format backup show export</sub>

## ETC Eos

_ETC (Electronic Theatre Controls) · active_

**.esf, .esf3d, .asc, .csv** — show file: console show data; ESF3D adds the Augment3d model · ESF3D described as a compressed archive by a file-info site (unverified); ESF and ESF2 not documented here · spec: closed (ETC help: 'Show File Formats' page)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ESF (legacy, before Eos 2.9.0) | up to Eos 2.8 | not verified | — | WebSearch result: ETC support 'Eos Augment3d Show File Types' (ESF is legacy for Eos before 2.9.0) |
| ESF2 (no Augment3d model) | Eos 2.9 era | not verified | — | WebSearch result: ETC support (ESF2 excludes Augment3d model) |
| ESF3D (Eos 3.0.0 and later) | Eos 3.0.0 onward | not verified (file-info sites say ZIP inside) | — | WebSearch result: ETC support 'When saving a show file in Eos 3.0.0 and up' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [ikuoSAH/SAH-Eos-Archive](https://github.com/ikuoSAH/SAH-Eos-Archive) | test-files | .esf | not checked (show files, per the repo description: 'ETC Eos show files for St. Anne Catholic High School') | not set | none · facts only | 1 | 2026-12-01 | Possible sample show files for Eos version testing. Do not download; read the file list first and check the extensions. No license set. Pushed 2026-12-01. |

**Gaps:** No open ESF reader. ETC's Augment3d 3D model import (DAE, glTF, FBX, SKP) is documented but no reader repo was checked.

<sub>Searched: gh search repos eos esf etc (empty), gh search repos etc eos show (found deltronix/etc-eos, OSC only), WebSearch ETC Augment3d file format and Eos show file types</sub>

## Avolites Titan

_Avolites · active_

**.d4** — .d4 fixture personality files (Titan / Tiger Touch fixture library); show files not checked · not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Titan fixture personality .d4 | not checked | not verified | OllieCross/avolites-fixtures-web | repo README: TitanFixtureLibraryV*.exe installer, *.d4 extracted |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [OllieCross/avolites-fixtures-web](https://github.com/OllieCross/avolites-fixtures-web) | test-files | .d4 | Titan fixture library release (version not stated) | Python | none · facts only | 0 | 2026-10-19 | Gives a way to collect .d4 fixture personalities for test data without parsing them. License not set. Pushed 2026-10-19. |
| [mvr2avo/mvr2avo.github.io](https://github.com/mvr2avo/mvr2avo.github.io) | read | .mvr .gdtf .d4 | MVR and GDTF inputs; Titan personalities (version not stated) | JavaScript | none · facts only | 4 | 2026-10-16 | Matches GDTF names to console personalities by rules; a model for Rodeo's MVR-to-console patch hand-off (Rodeo's theatre/patch/mvr.ts already maps GDTF names to catalogue types). No license set. Windows desktop app; pushed 2026-10-16. |
| [AvolitesLtd/TitanManual](https://github.com/AvolitesLtd/TitanManual) | spec/notes | .d4 | Titan manual (version not stated) | JavaScript | none · facts only | 14 | 2026-12-01 | Context only. Pushed 2026-12-01. |

Closed SDKs (context only, nothing to ship): [Titan Web API](https://github.com/bitfocus/companion-module-avolites-titan) (live control API used by companion module; not a file format).

**Gaps:** Titan show file format and .avo container not found in any open source. Only fixture personalities (.d4) and the MVR hand-off are covered.

<sub>Searched: gh search repos avolites show file, gh search repos avolites titan, gh search repos chamsys (for comparison)</sub>

## L8

_not confirmed (lighting console) · unknown_

No open-source projects found.

**Gaps:** Nothing found. The brief named L8 without a vendor; the one WebSearch returned only ETC and USITT ASCII material.

<sub>Searched: WebSearch Light Converse file format or L8 lighting console show file or Martin ShowDesigner export format</sub>

## Light Converse

_not confirmed (lighting software) · unknown_

No open-source projects found.

**Gaps:** One file-info page says Light Converse converts a file to other supported formats through Save As; no formats or extensions listed. No repo found.

<sub>Searched: WebSearch Light Converse file format or L8 lighting console show file or Martin ShowDesigner export format</sub>

## Martin ShowDesigner

_Martin Professional (HARMAN) · unknown_

No open-source projects found.

**Gaps:** Nothing found for ShowDesigner or its .sdf files in any search. The brief's .sdf name is unconfirmed.

<sub>Searched: WebSearch Martin ShowDesigner .sdf file or ETC Augment3d file format lighting design, WebSearch Light Converse file format or L8 lighting console show file or Martin ShowDesigner export format</sub>

## ETC Augment3d

_ETC · active_

**.esf3d, .dae, .gltf, .glb, .fbx, .skp** — Augment3d uses ESF3D show files (which include the 3D model) and imports 3D model files; object and material definitions are stored as JSON (per ETC's Augment3d materials JSON page) · ESF3D (compressed/ZIP per file-info site, unverified); materials as JSON · spec: closed (ETC help pages)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Augment3d inside Eos 3.0.0 and later | Eos 3.0.0 onward | show file type ESF3D (Eos 3.0.0 and up) | — | WebSearch result: ETC support pages 'Eos_Augment3d_Show_File_Types' and '3D File Formats Compatible with Augment3d' |

No open-source projects found.

**Gaps:** No open reader for ESF3D. The materials JSON schema is in ETC's public help but no repo was found. Vectorworks plugin for Augment3d exists (ETC support note), not checked.

<sub>Searched: WebSearch ETC Augment3d file format, gh search repos augment3d (not run)</sub>

## Vectorworks Vision

_Nemetschek (Vectorworks, Inc.) · active_

**.vsn, .v3s, .mvr, .esc** — Vision scene (.vsn, default, with video); .v3s legacy scene for Vision before 2022; Vision also opens .mvr, glTF/glb, .3ds, .obj, .esc · not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Vision .v3s (before Vision 2022) | Vision before 2022 | not verified | — | WebSearch result: Vision 'Saving and exporting files' help (2024) |
| Vision .vsn (default) | Vision 2022 onward | not verified | — | same help page: .vsn is the default; scenes with video |

No open-source projects found.

**Gaps:** No open reader for .vsn or .v3s. Vision opens MVR, so the MVR reader covers the open exchange path. Note: .vwx is the Vectorworks design file, not Vision's.

<sub>Searched: WebSearch Vectorworks Vision file format extension .vsn or .vwx</sub>

## Vectorworks Spotlight (Lightwright data exchange)

_Nemetschek (Vectorworks, Inc.) · active_

**.txt, .asc** — Lightwright data exchange for Vectorworks Spotlight LightInfo records · text · spec: partial: repo notes only

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [danielbchapman/OpenSpotlightDataExchange](https://github.com/danielbchapman/OpenSpotlightDataExchange) | read | .txt | not stated | Java | LGPL-3.0 · port | 4 | 2016-05-05 | See the Lightwright entry: the LightInfo record fields. LGPL-3.0. Last push 2016-05-05. |

**Gaps:** No native Vectorworks Spotlight .vwx lighting data reader here (the vwx reader is in the arch-bim-a group).

<sub>Searched: gh search repos lightwright (returned OpenSpotlightDataExchange)</sub>

## QLC+

_Q Light Controller Plus (open source) · active_

**.qxf** — fixture definition (XML): creator, manufacturer, model, channels with presets, modes · text (XML, namespace http://www.qlcplus.org/FixtureDefinition) · spec: published: source code and schemas in the repo (resources/schemas)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| QLC+ fixture definition, Creator Version 4.x | QLC+ 4.x | <Creator><Version>4.10.2 GIT</Version></Creator> in the file header (sample Generic-Generic-RGB.qxf) | mcallegari/qlcplus, emileduprez-ops/fixture-formats | mcallegari/qlcplus resources/fixtures/Generic/Generic-Generic-RGB.qxf; resources/schemas folder listed |

**.qxw** — workspace: fixtures, universes, functions, GUI layout · text (XML) · spec: published: source in the repo (not read in this run)

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [mcallegari/qlcplus](https://github.com/mcallegari/qlcplus) | read+write | .qxf .qxw | QLC+ 4.x fixture definition (.qxf) with Creator Version field; resources/schemas holds the XML schemas | C++ | Apache-2.0 · port | 1601 | 2026-12-04 | The full open reader and writer for QLC+ workspaces and fixtures, Apache-2.0. The schema files are a machine check for qxf. Rodeo's DMX patch could import qxf fixtures directly. Apache-2.0. Not archived; pushed 2026-12-04. |
| [emileduprez-ops/fixture-formats](https://github.com/emileduprez-ops/fixture-formats) | read | .qxf | QLC+ .qxf fixture definitions (version not stated) | Python | MIT · port | 1 | 2026-10-26 | Small reader that maps qxf channels and wheel slots to one model; a quick reference for Rodeo's qxf import. MIT. Pushed 2026-10-26. |

**Gaps:** QLC+ .qxw workspace format is not read here; the schemas in the repo were not opened.

<sub>Searched: gh search repos qlcplus fixture, gh api repos mcallegari/qlcplus (contents resources, fixtures/Generic)</sub>

## Open Fixture Library

_Open Lighting Project (open source) · active_

**.json** — fixture definition in its internal JSON model (channels, modes, capabilities, physical data); exported to other consoles · text (JSON with a JSON Schema in schemas/) · spec: published: docs/fixture-format.md in the repo

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OFL internal fixture JSON | current | schema in schemas/ (not read in this run) | OpenLightingProject/open-fixture-library, emileduprez-ops/fixture-formats | repo README ('internal JSON format') |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [emileduprez-ops/fixture-formats](https://github.com/emileduprez-ops/fixture-formats) | read | .json | Open Fixture Library fixture.json (version not stated) | Python | MIT · port | 1 | 2026-10-26 | Reads OFL JSON into the same neutral model as GDTF and QLC+: a cross-format reference. MIT. Pushed 2026-10-26. Also listed under the GDTF and QLC+ entries. |
| [OpenLightingProject/open-fixture-library](https://github.com/OpenLightingProject/open-fixture-library) | write | .json .gdtf .qxf | exporters: gdtf, qlcplus_4.12.2, ecue, dmxcontrol3, colorsource, dragonframe, d-light, aglight, color-chief, millumin, op-z, ofl | JavaScript | MIT · port | 276 | 2026-12-04 | The best open fixture library: one JSON model with a plugin export per console, including GDTF and QLC+ 4.12.2. Rodeo could import its JSON directly for DMX fixture types. MIT. Not archived; pushed 2026-12-04. Repo has fixtures/ and an export test folder per plugin. |
| [Achorius/PhotonBoard](https://github.com/Achorius/PhotonBoard) | read | .json | Open Fixture Library import (version not stated) | TypeScript | none · facts only | 1 | 2026-12-01 | Another consumer of OFL JSON; minor. License not set. Pushed 2026-12-02. |
| [bbernstein/lacylights-node](https://github.com/bbernstein/lacylights-node) | read | .json | not stated | TypeScript | MIT · port | 2 | 2026-01-01 | Minor. MIT. Pushed 2026-01-01. |

**Gaps:** Export plugins for each console were listed but not checked for versions beyond qlcplus_4.12.2. The OFL JSON schema is in schemas/ and was not read.

<sub>Searched: gh search repos open fixture library, gh api repos OpenLightingProject/open-fixture-library (README, plugins listing)</sub>

## IES LM-63 (photometry)

_IES (Illuminating Engineering Society) · active_

**.ies** — photometric data for a luminaire: candela distribution, lamp and luminaire data, optional tilt data · text (ASCII) · spec: published: IESNA LM-63 (purchase); version markers checked from open source

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LM-63-1986 | 1986 (no version tag in the file; default when header is unrecognised) | first line with no IES version tag, or a first line not matching any later tag (ies-tools treats it as the default) | bhouston/ies-tools | bhouston/ies-tools packages/core/src/source.ts lines 58-73 |
| LM-63-1991 (IESNA91) | 1991 | first line 'IESNA91' | bhouston/ies-tools | bhouston/ies-tools packages/core/src/source.ts line 69 |
| LM-63-1995 | 1995 | first line 'IESNA:LM-63-1995' | bhouston/ies-tools | bhouston/ies-tools source.ts line 70 regex IESNA:LM-63-(1995\|2002) |
| LM-63-2002 | 2002 | first line 'IESNA:LM-63-2002' | bhouston/ies-tools, 123VincentB/eulumdat-ies, kmorin/IESparser | bhouston/ies-tools source.ts line 70; eulumdat-ies README ('IES LM-63-2002 (.ies)'); kmorin/IESparser README ('IES file parser for LM-63-2002 format files') |
| LM-63-2019 | 2019 | first line 'IES:LM-63-2019'; the second field after the TILT section is a generation code, not a multiplier (2019 note in source) | bhouston/ies-tools | bhouston/ies-tools packages/core/src/source.ts lines 23-25 and 71 |
| TILT (lamp tilt data) | all editions (block inside the file) | a line containing TILT=; with tilt data in the file; external TILT files are rejected by ies-tools | bhouston/ies-tools, mrdoob/three.js | ies-tools source.ts line 58 ('External TILT files are rejected'); three.js examples/jsm/loaders/IESLoader.js lines 308-324 |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [bhouston/ies-tools](https://github.com/bhouston/ies-tools) | read+write | .ies .ldt | LM-63-1986, IESNA91 (1991), LM-63-1995, LM-63-2002, LM-63-2019 (parse); convert IES, LDT and JSON | TypeScript | MIT · port | 4 | 2026-11-08 | The clearest open IES reader that names every edition and its header marker, with validation codes and a 3D viewer component. Rodeo's photometry path (if it adds IES lights) could follow its edition rules. MIT. Not archived; pushed 2026-11-29 (README reports 2026-11-29). Also a VS Code extension and CLI. |
| [123VincentB/eulumdat-ies](https://github.com/123VincentB/eulumdat-ies) | read+write | .ies .ldt | IES LM-63-2002 (read and write); IES Type C only | Python | MIT · port | 0 | 2026-04-14 | A small MIT converter that shows the LM-63-2002 to LDT mapping in plain Python. pypi eulumdat-ies. Pushed 2026-04-14. |
| [kmorin/IESparser](https://github.com/kmorin/IESparser) | read | .ies | LM-63-2002 (README) | C# | none · facts only | 17 | 2013-02-16 | An older reader for LM-63-2002 whose notes on manufacturer variations are worth a look. No license set. Last push 2013-02-16. |
| [Lectem/IESparser](https://github.com/Lectem/IESparser) | read | .ies | not stated | C++ | none · facts only | 6 | 2020-03-26 (archived) | Low; a game-format IES parser. Archived. Last push 2020-03-26. |
| [kalamazpi/iesReader](https://github.com/kalamazpi/iesReader) | read+write | .ies | not stated | JavaScript | none · facts only | 0 | 2018-02-26 | A browser-side IES reader and writer; check its edition handling before use. No license set. Last push 2018-02-26. |
| [mrdoob/three.js](https://github.com/mrdoob/three.js) | read | .ies | LM-63 with TILT block read (lamp-to-lumen, tilt angles and multiplier factors); edition markers not checked | JavaScript | MIT · port | 120391 | 2026-12-05 | Browser IES loader that builds a 2D intensity texture for a light; this is the closest model to what Rodeo's 3D view needs if it shows photometric lights. MIT. Part of three.js (pushed 2026-12-05). Only the loader file was read. |

**Gaps:** LM-63-1986 and 1991 markers were confirmed only through ies-tools; no sample file of each edition was checked. The 2019 edition's TILT and generation code are from one source.

<sub>Searched: gh search repos ies photometric, gh search repos ies lm-63, gh search repos ies file parser, gh search repos ies reader, gh api bhouston/ies-tools packages/core/src/source.ts, gh api mrdoob/three.js examples/jsm/loaders/IESLoader.js</sub>

## EULUMDAT (LDT)

_Axel Stockmar (Light Consult), proposed 1990 · active_

**.ldt** — photometric data, European counterpart of IES LM-63 (text, numeric blocks: luminaire, lamp sets, intensity grid) · text (may be UTF-8, Windows-1252 or Latin-1; eulumdat-core decodes both) · spec: partial: public format documentation (cited by eulumdat-core)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| EULUMDAT (1990 proposal, single format) | 1990 onward | no version field in the text checked; eulumdat-core cites 'public EULUMDAT format documentation' | mariusgrote/eulumdat-core, bhouston/ies-tools | WebSearch (Wikipedia EULUMDAT page; not opened); mariusgrote/eulumdat-core README 'Overview' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [mariusgrote/eulumdat-core](https://github.com/mariusgrote/eulumdat-core) | read+write | .ldt | EULUMDAT .ldt (single format); UGR per CIE 117:1995 and CIE 190:2010 | Rust | MIT (from LICENSE) · port | 0 | 2026-10-14 | The most complete open LDT reader and writer, with validation and CIE UGR glare. Rodeo could use it as a check on any LDT import. Licence NOASSERTION on GitHub, so read for facts first. Pushed 2026-10-14. Milestone 1 is UI-free. |
| [123VincentB/eulumdat-ies](https://github.com/123VincentB/eulumdat-ies) | read+write | .ldt .ies | EULUMDAT and IES LM-63-2002 (Type C) | Python | MIT · port | 0 | 2026-04-14 | Clean LDT to IES mapping, MIT. See the IES entry. |
| [bhouston/ies-tools](https://github.com/bhouston/ies-tools) | read+write | .ldt .ies | EULUMDAT and IES LM-63 editions | TypeScript | MIT · port | 4 | 2026-11-08 | A TypeScript LDT reader in the same language as Rodeo, MIT, with validation codes. Strongest candidate to port logic from. See the IES entry. |
| [didv097/LDT-IES](https://github.com/didv097/LDT-IES) | read+write | .ldt .ies | not stated | Python | none · facts only | 10 | 2019-11-04 | Minor. No license set. Last push 2019-11-04. |
| [h44z/eulumies](https://github.com/h44z/eulumies) | read+write | .ldt .ies | not stated | Go | none · facts only | 2 | 2021-09-01 | Minor; Go, not portable to Rodeo's TypeScript without rewrite. No license set. Last push 2021-09-01. |
| [holg/eulumdat-rs](https://github.com/holg/eulumdat-rs) | read | .ldt | not checked | Rust | AGPL-3.0 · port | 28 | 2026-11-24 | Unknown until its README is read. AGPL-3.0. Pushed 2026-11-24. |

**Gaps:** No open source confirms an LDT version field. The 1990 proposal and the PTB/CIE conventions (axis orientation C0-C180 vs C90-270) were cited only by search results.

<sub>Searched: gh search repos eulumdat, gh search repos eulumdat ldt parser, gh api mariusgrote/eulumdat-core README, WebSearch CIE photometric data file format CIE 102 EULUMDAT IES conversion</sub>

## CIE photometric files

_CIE (Commission Internationale de l'Eclairage) · active_

No open-source projects found.

**Gaps:** CIE 102 and CIE S 025 are not confirmed as file-format documents. Goniometer conventions (CIE Type A, B, C) come from eulumdat-core's source (cited by a search result). Nothing from CIE's own publications was read.

<sub>Searched: WebSearch CIE photometric data file format CIE 102 EULUMDAT IES conversion CIE S 025 file, gh search repos CIE photometric (not run)</sub>

## TM-33 (IES TM-33 XML)

_IES (Illuminating Engineering Society) · active_

**.xml, .json** — luminaire optical data with spectral power distribution for solid-state lighting (ATLA S001 is equivalent for TM-33-18 per a Rust library's docs) · XML (W3C schema) and JSON (ATLA S001) · spec: closed (IES standard, purchase); schema on W3C per search result

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IES TM-33-18 | published 2018-09-04 | not verified | — | WebSearch result: standards listings and LpR article 2019 (not opened) |
| IES TM-33-23 (ANSI/IES TM-33:2023) | 2023 onward; current edition per search | not verified | — | WebSearch result: standards listings |

No open-source projects found.

**Gaps:** No open TM-33 XML reader found. The ATLA S001 link came only from an eulumdat crate doc page (docs.rs), not read. Search for 'tm-33 photometry' hit the rate limit and was not repeated.

<sub>Searched: WebSearch IES TM-33-18 photometric data XML format specification TM-33 luminaire, gh search repos tm-33 photometry (rate-limited, not rerun)</sub>

## GLDF (Global Lighting Data Format)

_DIAL and RELUX (GLDF consortium) · active_

**.gldf** — luminaire and sensor product container: product.xml plus EULUMDAT/IES photometry, images, documents and L3D 3D geometry · zip (ZIP container with product.xml) · spec: published: gldf.io (documentation site); GitHub repos hold the libraries

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| GLDF (current) | 2023 onward (repos since 2023-06) | product.xml inside the zip (version attribute not checked) | holg/gldf-rs, globallightingdata/gldf.net | holg/gldf-rs README ('GLDF files are ZIP containers containing product.xml'); globallightingdata/gldf repo description |

**.l3d** — luminaire 3D geometry (L3D), used inside GLDF · not checked · spec: published: L3D repo (globallightingdata/l3d.net)

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [globallightingdata/gldf](https://github.com/globallightingdata/gldf) | spec/notes | .gldf | GLDF (version not stated in the repo description) | not set | MIT · port | 23 | 2023-06-22 | The consortium's own repo; read the README and schema files before relying on it. MIT. Pushed 2023-06-22. |
| [holg/gldf-rs](https://github.com/holg/gldf-rs) | read+write | .gldf .ldt .ies .l3d | GLDF (zip with product.xml); includes Eulumdat/IES photometry and L3D models; version not stated | Rust | none · facts only | 8 | 2026-11-24 | A Rust GLDF reader with WASM and Python bindings; its product.xml handling and L3D loading are the nearest open reference for a Rodeo GLDF import. License not detected on GitHub (none). Pushed 2026-11-24. Its workspace includes wasm, Bevy and IFC viewer crates. |
| [globallightingdata/gldf.net](https://github.com/globallightingdata/gldf.net) | read+write | .gldf | GLDF (version not stated) | C# | MIT · port | 4 | 2026-11-13 | The reference .NET library from the consortium; read for facts. MIT. Pushed 2026-08-14 (updated 2026-11-13 per search). Published by the consortium. |
| [globallightingdata/l3d.net](https://github.com/globallightingdata/l3d.net) | read+write | .l3d | L3D (version not stated) | C# | MIT · port | 1 | 2026-11-12 | Reference for the L3D geometry format that GLDF uses; relevant to any luminaire 3D import. MIT. Pushed 2026-11-12. |
| [globallightingdata/templates](https://github.com/globallightingdata/templates) | test-files | .gldf | not checked | not set | none · facts only | 0 | 2023-06-26 | Template files for test data. No license set. Pushed 2023-06-26. |
| [globallightingdata/examples](https://github.com/globallightingdata/examples) | test-files | .gldf | GLDF luminaire and sensor examples (version not stated) | not set | none · facts only | 2 | 2026-04-07 | Sample GLDF files for testing a reader. Pushed 2026-04-07. |

**Gaps:** GLDF version markers and the L3D version are not confirmed. DIAL and RELUX said the format would be supported in both their apps; no read of their support notes.

<sub>Searched: gh search repos gldf, gh search repos gldf global lighting data format (rate-limited, rerun gave results), gh api repos holg/gldf-rs README</sub>

## DIALux 4

_DIAL · unknown (DIALux evo is the current product line; DIALux 4.13 STF still used by open tools; vendor status not checked)_

**.dlx, .stf** — .dlx project; .stf is the building-shell exchange format (rooms, windows, doors) from CAD · .dlx not documented; .stf text · spec: closed for .dlx; .stf: DIAL knowledge base (not read)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DIALux 4.13 (STF) | 4.13 (last 4.x) | not verified | BHoM/DIALux_Toolkit | BHoM/DIALux_Toolkit README 'Known Versions of Software Supported: DIALux 4.13' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [BHoM/DIALux_Toolkit](https://github.com/BHoM/DIALux_Toolkit) | read+write | .stf | DIALux 4.13 STF | C# | LGPL-3.0 · port | 6 | 2024-01-03 | A reader and writer for STF building shells, which Rodeo could use to hand a room to DIALux (or to read one from a CAD model). LGPL-3.0. Pushed 2024-01-03. |
| [kmorin/STF-Exporter](https://github.com/kmorin/STF-Exporter) | write | .stf | STF (version not stated; Revit 2015 era) | C# | MIT · port | 14 | 2017-01-11 | How spaces and fixtures map to STF records, from a working exporter. MIT. Last push 2017-01-11. |

**Gaps:** .dlx binary/XML not covered by any open repo found. STF version history not verified.

<sub>Searched: gh search repos dialux, gh api BHoM/DIALux_Toolkit README, gh api kmorin/STF-Exporter README, WebSearch DIALux evo .evo file format .stf Relux .rlx file format</sub>

## DIALux evo

_DIAL · active_

**.evo, .stf** — .evo project; .stf import only (no export, per DIAL knowledge base), IFC for round trip · .evo not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DIALux evo 12 and later | evo 12 (current era) | not verified | — | WebSearch result: DIAL knowledge base (STF import only; use IFC instead) |

No open-source projects found.

**Gaps:** No open reader for .evo found. Other open-source repos that mention DIALux evo are MCP or agent tools only.

<sub>Searched: gh search repos dialux (dialux-mcp found, not a format reader), WebSearch DIALux evo .evo file format .stf</sub>

## Relux

_RELUX Informatik AG · active_

**.rdf, .rlx** — project files; GLDF is the shared luminaire format between DIALux and Relux · not documented · spec: closed

No open-source projects found.

**Gaps:** No public .rdf or .rlx spec or repo found. Relux's luminaire data is GLDF (see GLDF entry).

<sub>Searched: gh search repos relux lighting (Cyberpunk mod only), WebSearch DIALux evo .evo file format .stf Relux .rlx file format</sub>

## AGi32

_Lighting Analysts (Revalize) · active_

**.agi, .rsf** — AGi32 job file (.AGI) and radiosity solution file (.RSF) · not documented · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AGi32 version 19 and later | v19 onward | not verified | — | vendor FAQ (freshdesk) and docs.agi32.com via WebSearch: v19+ cannot open files from 2.0 and earlier; files from before 2.1 need conversion in v18.3 |
| AGi32 version 2.0 and earlier (legacy .A32) | 2.0 and earlier | not verified | — | same vendor FAQ |

No open-source projects found.

**Gaps:** No open reader found. The vendor FAQ on compatibility is the only version source.

<sub>Searched: gh search repos agi32 lighting (AGi32/.github only), WebSearch AGi32 lighting calculation file format .agi32 .agi version</sub>

## 20-20 Design

_20-20 Technologies · active_

**.kit** — kitchen and bath design file (CAD information used to render rooms); exported to 2020 Design Live · not documented · spec: closed

No open-source projects found.

**Gaps:** Nothing open. Vendor-only; search results say the format is unreadable outside 20-20 Design (forum claim, unverified).

<sub>Searched: WebSearch 20-20 Design .kit file format kitchen 20-20 Technologies, gh search repos 20-20 design kit (not run)</sub>

## pCon.planner / OFML

_EasternGraphics (pCon) / IBA (OFML) · active_

**.pec, .obk** — .pec = pCon Exchange Container (graphics, commercial data, material); .obk = pCon.basket native project · not documented publicly (per pCon help) · spec: closed for .pec and .obk; OFML catalog tables are published (see below)

**.csv, .ofml** — OFML library: catalog tables as semicolon-separated text in CSV files (XCF catalog tables, ODB database tables) · text (CSV-like tables in an OFML library folder) · spec: published: https://docs.pcon-solutions.com/ofml-specs/XCF/xcf_2.10_en.pdf (XCF 2.10) and https://docs.pcon-solutions.com/ofml-specs/ODB/odb_2.4_en.pdf (ODB 2.4); glossary https://docs.pcon-solutions.com/ofml-specs/OFML/ofml_glossary_1.1_en.pdf

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OFML XCF 2.10 (catalog) | not checked | spec document version 2.10 | — | WebSearch result: docs.pcon-solutions.com ofml-specs (not opened) |
| OFML ODB 2.4 (database) | not checked | spec document version 2.4 | — | WebSearch result: docs.pcon-solutions.com ofml-specs (not opened) |

No open-source projects found.

**Gaps:** No open reader for .pec or .obk. The OFML specs are published by pCon and are the best open-facing reference, but no open repo implements them (searches for ofml and 'pec eastern graphics' returned unrelated repos). The XCF/ODB PDFs were not downloaded (per brief).

<sub>Searched: gh search repos ofml (unrelated repos only), gh search repos ofml furniture (empty), gh search repos pcon planner (3D demo repos only), WebSearch OFML furniture library format pCon .pec .obk EasternGraphics format specification</sub>

## KitchenDraw

_KitchenDraw · active_

No open-source projects found.

**Gaps:** No format or repo found. One repo is an offline installer, not a reader.

<sub>Searched: gh search repos kitchendraw (installer and preview repos only)</sub>

## Winner Flex

_not confirmed · unknown_

No open-source projects found.

**Gaps:** Nothing found. The only repo for the name is unrelated.

<sub>Searched: gh search repos winner flex (unrelated repo only)</sub>

## Planner 5D

_Planner 5D · active_

**.json** — floorplan project (JSON) downloaded from Planner 5D by project identifier · text (JSON) · spec: closed

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [NuttawutMax/planner5d-parser](https://github.com/NuttawutMax/planner5d-parser) | read | .json | Planner 5D JSON project (version not stated; repo dates to 2013) | Perl | BSD-3-Clause · port | 0 | 2013-02-05 | The JSON layout of a Planner 5D project (walls, rooms, furniture) as an example of a home-planner export that Rodeo's interior kit could map. BSD-3-Clause. Last push 2013-02-05, so the format may have changed since. |

**Gaps:** Current Planner 5D JSON version unknown; the repo is from 2013 and only reads downloaded projects.

<sub>Searched: gh search repos planner 5d (planner5d-parser found), gh api NuttawutMax/planner5d-parser README</sub>

## Live Home 3D

_Live Home 3D (Belight) · active_

**.lh3d** — home design project · not documented · spec: closed

No open-source projects found.

**Gaps:** No open reader for .lh3d. The repos named Live Home 3D are unofficial setup notes or unrelated 2D/3D tools.

<sub>Searched: gh search repos live home 3d, gh search repos lh3d (not run)</sub>

## RoomSketcher

_RoomSketcher · active_

No open-source projects found.

**Gaps:** No format or reader found. Search repos are unrelated forks and prints.

<sub>Searched: gh search repos roomsketcher</sub>

## Homestyler

_Autodesk (Homestyler) · active_

No open-source projects found.

**Gaps:** No format or reader found; search repos are scrapers and unrelated code.

<sub>Searched: gh search repos homestyler</sub>

## Floorplanner (FML)

_Floorplanner · active_

**.fml** — floor plan project (per the brief; not confirmed) · not documented · spec: closed

No open-source projects found.

**Gaps:** No FML reader found. The Floorplanner API PHP client exists but is not a file reader (not verified).

<sub>Searched: gh search repos floorplanner fml, gh search repos floorplanner</sub>

## magicplan

_magicplan · active_

No open-source projects found.

**Gaps:** Nothing found.

<sub>Searched: gh search repos floorplan json magicplan (empty)</sub>

## Lands Design

_Asuni · active_

No open-source projects found.

**Gaps:** The .ldf extension was not confirmed for Lands Design; it is an AutoCAD and Rhino plug-in. No repo found.

<sub>Searched: WebSearch Lands Design .ldf file format Realtime Landscaping PRO Landscape file format</sub>

## Realtime Landscaping Pro

_Idea Spectrum · active_

No open-source projects found.

**Gaps:** No project format found in search results; Windows-only per product pages.

<sub>Searched: WebSearch Lands Design .ldf file format Realtime Landscaping PRO Landscape file format</sub>

## PRO Landscape

_not confirmed · unknown_

No open-source projects found.

**Gaps:** Nothing found; the WebSearch returned only Realtime Landscaping and Lands Design pages.

<sub>Searched: WebSearch Lands Design .ldf file format Realtime Landscaping PRO Landscape file format</sub>
