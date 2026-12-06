# Revit (.rvt, .rfa, .rte, .rft)

Autodesk's Revit files: a project (`.rvt`), a family (`.rfa`) and their templates (`.rte`, `.rft`). Each is a Microsoft compound file (OLE/CFB, see the container area below) of named streams: a few small text and XML streams Revit writes for other programs to read, and compressed model streams (`Global/…`, `Partitions/n`, `Formats/Latest`) that hold the elements, their parameters and the class schema. The model streams are closed; Autodesk publishes nothing about them. Rodeo reads the small streams itself (`web/src/import/rvt.ts`). A project's model is read by the vendored rvt-rs library (Apache-2.0, a clean-room reader), compiled to WebAssembly, and Rodeo turns what it gives into a drawing. Families and templates show only what their small streams say.

| | |
|---|---|
| Kind | program |
| Extensions | `.rvt`, `.rfa`, `.rte`, `.rft` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#revit-rvt-rfa) has the import/export tick for every version (2010 to 2027) |
| Byte notes | the header comments of `web/src/import/cfb.ts` (container) and `web/src/import/rvt.ts` (the small streams). The model streams' notes are rvt-rs's, embedded as strings in its WebAssembly; its source is not vendored, and only its README and the wasm are |
| Rodeo code | read: `web/src/import/rvt.ts` (file facts), `web/src/import/cfb.ts` (container), `web/src/import/rvtModel.ts` and `web/src/import/rvtBuilding.ts` (project model), `web/src/import/rvtBrowser.ts` (which WebAssembly build loads), `web/src/app/revitImport.worker.ts` and `web/src/app/revitFile.ts` (worker and window); write: none |
| Checks | `web/src/import/rvt.check.ts`, `web/src/import/rvtBuilding.check.ts`. Both read Autodesk's sample files only when `RVT_SAMPLES` names a folder of them, so the model checks need a local copy |
| References | rvt-rs, [github.com/DrunkOnJava/rvt-rs](https://github.com/DrunkOnJava/rvt-rs), Apache-2.0 (vendored, see the Ledger); ricaun.Revit.FileInfo, [github.com/ricaun-io/ricaun.Revit.FileInfo](https://github.com/ricaun-io/ricaun.Revit.FileInfo) (release years from BasicFileInfo; licence not checked here); phi-ag's TypeScript reader of BasicFileInfo and the thumbnail, MIT (survey; fileVersion table); Autodesk's revit-ifc, [github.com/Autodesk/revit-ifc](https://github.com/Autodesk/revit-ifc), LGPL-2.0 per its README (how Revit categories map to IFC, from inside Revit); the Revit API (.NET), closed, needs Revit running; open-bim-suite (`rvt_read` and revit-dll, Revit 2014 to 2026 per their READMEs; licence not checked here) |
| Test files | no Revit file is in the repo. Autodesk's public sample projects and families are the reference set; the checks read them from a folder named by `RVT_SAMPLES`. Autodesk's `rst_basic` sample project is public for every release from 2015 to 2027 (`revit.downloads.autodesk.com/download/<year>RVT_RTM/Docs/InProd/`, named `rst_basic_sample_project.rvt` to 2020 and `rstbasicsampleproject.rvt` from 2021); all thirteen read in `rvt.check.ts` and `rvtBuilding.check.ts` in the 2026-12-06 version sweep; the 2014 pair (`rac_basic_sample_project.rvt`, `rst_basic_sample_project.rvt`, Revit 2014 build 2013) and Autodesk's 2022 `rst_basic` read there too, and `rvt.check.ts` asserts each release's BasicFileInfo stream version. No private sample is named here |
| Last swept | 2026-12-06 against `3bd5b978` |

## Versions

The Year column in [docs/VERSIONS.md](../VERSIONS.md) is the year of the build Revit writes into the file (Revit 2015 is build 20140120), so it runs one year behind the release. Markers come from the file's own text: the BasicFileInfo strings and stream version (see the Ledger) and the stream names. The stream version is read from each Autodesk sample (6 in 2014, 9 in 2015, 10 in 2016 to 2018, 13 in 2019 and 2020, 14 from 2021 to 2027; `rvt.check.ts` asserts it). The Partitions numbers are **not** a per-release constant: in the samples they are the file's own partition counters (2015: 70; 2016: 446 and 448; 2017: 7 and 8; 2018: 9; 2019: 15 and 16; 2020: 17; 2021: 18; 2022: 19; 2023: 20; 2024: 21; 2025: 20; 2026: 21; 2027: 22; 2014: 240 to 242). The survey's 58 to 70 run (phi-ag, 2026-12-06 notes) does not match these files, so it is not used here.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 2010 | BasicFileInfo release (rvt-rs reads release years from 2008); no Rodeo file tried | rvt-rs reads its element records in the 32-bit record layout it names for 2011 to 2023 ("experimental"); layered joins, IFC export overrides and parameters are not read there. VERSIONS has it ⬜ | ⬜ no file tried |
| 2011 | as 2010; no Rodeo file tried | rvt-rs: element records read in the 32-bit layout of 2015 to 2023, with storeys, hosts, type names, layer sets and materials ("experimental") | ⬜ no file tried |
| 2012 | as 2011; no Rodeo file tried | as 2011 | ⬜ no file tried |
| 2013 | as 2011; no Rodeo file tried | as 2011 | ⬜ no file tried |
| 2014 | stream version 6; build "20130121_1515" (rac) and "20130123_1540(x64)" (rst) in the counted string at +14; Partitions/240 to 242 (rac) | as 2011 | 🟡 read end to end: both public 2014 samples give release 2014, metadata and a drawing (`rvtBuilding.check.ts`: rac 474 elements, 6 levels, 33 openings; rst 235 elements, 4 levels); the ledger's earlier 811-object count for the rac file is not re-checked: this sweep reads 474 elements in the import |
| 2015 | stream version 9 in BasicFileInfo; release and build in the counted string at +14: `Autodesk Revit 2015 (Build: 20140120_2215(x64))`; "Key: value" lines at an even byte. Partitions/70 (the only one in the file) | oldest release in the checks; PartAtom, ProjectInformation, TransmissionData and the preview read; model read by rvt-rs under its 2015 to 2018 record framing (framed as 2019 does, RE-180) | 🟡 metadata and model read; in the sample checks |
| 2016 | stream version 10; the "Revit Build:" key line (survey); Partitions/446 and /448 in Autodesk's sample | 🟡 same as 2015; Autodesk's 2016 `rst_basic` sample reads (metadata, and 9 walls and 445 other elements, as 2017 to 2023's copies) |
| 2017 | "Revit Build" wording; Partitions/7 and /8; stream version 10 | record layout as 2016 | 🟡 same as 2015; in the sample checks (guide) |
| 2018 | "Revit Build" wording; Partitions/9; stream version 10 | as 2017 | 🟡 same as 2015; Autodesk's 2018 `rst_basic` sample reads in both checks |
| 2019 | "Format: 2019" line in place of the Revit Build wording; the release in the counted string at +14 is "2019", the build after it ("20180123_1515(x64)"); the "Key: value" lines move to an odd byte; stream version 13; Partitions/15 and /16 | odd-byte lines (Rodeo tries both offsets); records under 2019's framing | 🟡 metadata and model read; in the sample checks |
| 2020 | "Format: 2020"; Partitions/17; stream version 13 | as 2019 | 🟡 metadata and model read; Autodesk's 2020 `rst_basic` sample reads in both checks (it saves no thumbnail) |
| 2021 | stream version 14 (sample); an extra application-name string and a 2- or 5-byte padding flag in the content (survey); Partitions/18 | the survey's 2021 to 2025 band; rvt-rs reads 2019 to 2022 records in the 2023 32-bit layout | 🟡 metadata and model read; in the sample checks |
| 2022 | stream version 14; build "20210129_1515(x64)"; Partitions/19 | rvt-rs reads its records in the 32-bit layout of 2023; Revit 2022 writes no `m_GRepId` on external symbols, which rvt-rs now follows (Rodeo's patch from commit b6359179); stairs come from saved graphics | 🟡 model read, most elements from saved meshes; Autodesk's 2022 `rst_basic` sample reads in both checks |
| 2023 | stream version 14; Partitions/20; saved meshes on by default from 2023 (rvt-rs notes) | first release with rvt-rs's own 2023 record reader (RE-81: wall joins, beam cuts, room outlines); saved graphics on from here (commit 48e9f387) | 🟡 model read; in the sample checks |
| 2024 | stream version 14; Partitions/21; rvt-rs's typed element records. The Autodesk 2024 sample gives no levels and no doors or windows through rvt-rs (its IFC has no storey and no door), so the Level-records claim is not borne out by this file | the richest record layout rvt-rs reads: walls, doors, windows, columns, slabs, rooms, levels and material layers as typed IFC elements | 🟡 model read, most typed; in the sample checks |
| 2025 | mini FAT at CFB sector 4 instead of 2 (survey; the only release in the survey with a different CFB layout); stream version 14; Partitions/20; the sample's build reads "Development Build" | rvt-rs reads the rest of the RE-21 categories (electrical devices, conduits, gutters) | 🟡 model read; the sector is followed from the header, not special-cased |
| 2026 | stream version 14; Partitions/21; rvt-rs's bounding-box marker for 2026 (BBOX_MARKER_2026) | element records with rooms, doors and windows, type names and layer sets (rvt-rs); the marker changes where the record boxes are | 🟡 model read; Autodesk's 2026 `rst_basic` sample reads in both checks (9 walls, 5 floors, as 2024's to 2027's) |
| 2027 | stream version 14; Partitions/22; 325 schema fields carry a flag whose meaning is not measured (RE-264); its own bounding-box marker and second-prologue ids | wall joins; second-prologue element ids (rvt-rs). Measured against the 2026 copy of the samples, not a 2027 export | 🟡 read; not measured on a 2027 file |

Templates: `.rte` and `.rft` have the same container and small streams as their project and family, and the kind comes from the extension. rvt-rs notes the same code reads them but "not measured", so their models are untested.

## Ledger

Status is per part of the file. Model streams and element records are decoded by the vendored rvt-rs; a line says "via rvt-rs" where that is so, and Rodeo's own TypeScript where not. No line is ✅: the element and schema decoding is rvt-rs's own and only partly known, and Rodeo reads none of the model streams itself.

### Container and header (OLE/CFB, `cfb.ts`)

Code: `web/src/import/cfb.ts`

- [ ] 🟡 **Header: signature, sector shifts, mini cutoff, first directory, mini FAT and DIFAT pointers** — all — Rodeo: reads — the 8-byte signature (+0x00) is checked; sector shift at +0x1E accepted as 9 (512-byte sectors) or 12 (4096), anything else refused; mini sector shift +0x20 (6) and the mini-stream cutoff +0x38 (4096) read; first directory +0x30, mini FAT +0x3C and first DIFAT +0x44 read. Not read: byte order (+0x1C), minor and major version (+0x18, +0x1A), the directory and FAT sector counts (+0x28, +0x2C; the FAT chain runs to its end marker), the transaction signature (+0x34), and the mini FAT and DIFAT counts (+0x40, +0x48)
- [ ] 🟡 **FAT and DIFAT** — all — Rodeo: reads — the 109 FAT sector numbers in the header (+0x4C) and the DIFAT chain (its last u32 is the next DIFAT sector), with a loop guard that refuses a repeated sector; a FAT sector past the end of the file throws "cut short or damaged"
- [ ] 🟡 **Directory entries and tree** — all — Rodeo: reads — 128-byte entries: UTF-16 name with its length at +0x40, type at +0x42 (1 storage, 2 stream, 5 root), left and right siblings (+0x44, +0x48), child (+0x4C), start sector (+0x74), size (+0x78). Walked as a tree, each entry once; paths joined with `/` ("Partitions/58"). Not read: the creation and modification times, the CLSID, and the high half of the size at +0x7C (the comment says it may hold junk in version 3 files, and it matters for 4096-byte sectors)
- [ ] 🟡 **Mini stream and mini FAT** — all — Rodeo: reads — streams under the cutoff (4096 bytes) are read from the root entry's chain in 64-byte mini sectors through the mini FAT; a stream whose chain is damaged or cut short throws only when it is read. Revit 2025's mini FAT sits at sector 4 rather than 2 (survey); the reader follows the header pointer, so there is no special case
- [ ] 🟡 **Read side only** — all — Rodeo: reads — the reader takes the whole file in memory and has no streaming and no write side; Rodeo writes no Revit file (no Revit export exists, see VERSIONS.md)

### Small streams (Rodeo's own reader, `rvt.ts`)

Code: `web/src/import/rvt.ts`

- [ ] 🟡 **BasicFileInfo** — 2014–2027 — Rodeo: reads — the stream version at +0 (now read as `streamVersion`: 6 in 2014, 9 in 2015, 10 in 2016 to 2018, 13 in 2019 and 2020, 14 from 2021 to 2027, checked against the samples), counted UTF-16 strings from +14: a four-digit release ("2019") then the build (2019 on), or one "Autodesk Revit 2015 (Build: …)" string (2014 to 2018); then "Key: value" lines at an even byte (2014 to 2018) or an odd one (2019 on). Read: the release, build, Worksharing, Locale when saved, and Format or Revit Build. Bytes +4 to +13 are zero in all fourteen samples (2014 to 2027) and are not decoded; the saved path and ids in the counted strings after the build, and the other "Key: value" lines (rvt-rs reads them all as `fileMetadata`; Rodeo does not call it) are not read. Logged: the 2025 sample's build is "Development Build", not a number
- [ ] 🟡 **ProjectInformation** — projects (`.rvt`) — Rodeo: reads — a ZIP with one entry: local header 0x04034B50, stored (method 0) or deflated (8, read as raw deflate behind a zlib header; the trailing checksum is not checked); the entry's name is skipped. Inside is the Atom XML: title, saved time (`updated`), product version (`link` / `design-file`) and the A:features groups' Project Information parameters with their units. Only the first entry is read
- [ ] 🟡 **PartAtom** — families and templates (`.rfa`, `.rft`) — Rodeo: reads — plain Atom XML: title, saved time, the category term whose scheme is `adsk:revit:grouping`, and A:family's A:part types, each with its parameters (name, display name, value, units attribute). Not read: other Atom elements
- [ ] 🟡 **TransmissionData** — files that link to others — Rodeo: reads — a u32 count of UTF-16 characters, then XML: each ExternalFileReference's type, file name (the last part of LastSavedPath, or DesiredPath) and LastSavedLoadState ("Loaded", "Not Found"). Not read: the paths, other reference fields, and the linked model's content. Keynote tables and CAD links come through here too
- [ ] 🟡 **RevitPreview4.0** — all with a saved thumbnail — Rodeo: reads — finds the PNG signature anywhere in the stream (the stream's own header before it is not decoded), reads IHDR width and height, and cuts the PNG at its IEND chunk; bytes after IEND are dropped
- [ ] 🟡 **Element ID from the record** — projects — Rodeo: reads — the Element ID is the ElementId rvt-rs reads from each record (its `type_guid`, decimal), else the number at the end of the element's name (`elementId` in `rvtBuilding.ts`). Checked on the 2014 to 2027 samples: every element's record id equals its name's trailing number wherever the name has one (2,047 elements over five files, 2026-12-06 probe), and the three names in 2024 and 2027 with no number still get their record's id. Only the record-or-name rule is proved; the record id is rvt-rs's reading, not checked against Revit
- [ ] 🟡 **Kind from the extension and the streams** — all — Rodeo: reads — `.rte` is a project template and `.rft` a family template by extension; a file with a PartAtom stream is a family, else a project (`readRevit`)

### Model streams (read by the vendored rvt-rs, `vendor/rvt-rs`)

Code: `web/vendor/rvt-rs/rvt.js` and `web/vendor/rvt-rs/rvt_bg.wasm` (rvt-rs v0.27.0, commit 72b8b6d8, plus `web/scripts/rvt-wasm.patch`), read through `web/src/import/rvtModel.ts`

- [ ] 🟡 **Compression of the model streams** — 2015–2027 — Rodeo: reads (via rvt-rs) — gzip members, with truncated gzip streams decoded (rvt-rs's own item); a per-member inflate cap (`maxInflateBytes`) and a whole-stream cap (`maxStreamBytes`; 2 GiB with `largeModel`); checksum pages stripped from Partitions, Global and Formats/Latest. Not known: the page checksum's format (rvt-rs strips it; its notes do not give it here)
- [ ] 🟡 **Formats/Latest (class schema)** — 2016–2027 — Rodeo: reads (via rvt-rs) — parsed for every class, its fields and their types: 3,490 to 4,348 classes and 9,932 to 12,687 fields per release on rvt-rs's family corpus, with 2 or 3 fields per release left unclassified (RE-323). A class's serialization tag is its definition ordinal (12 for the first); an element record's u16 at +0x4A is its class under that numbering (RE-76). Not known: the flag on 325 fields of 2027 (RE-264), and the field-type codes rvt-rs does not classify
- [ ] 🟡 **Global/ElemTable** — 2015–2027 — Rodeo: reads (via rvt-rs) — 40-byte records (or 28-byte) holding two u32 ElementIds, at +16 and +36, which agree on the corpus; rvt-rs takes the second when they differ, as the owner ElementId (RE-31). The episode number at +0x18 names the GUID in Global/History. Records fitting neither layout give no element (#421)
- [ ] 🟠 **Global/History** — 2015–2027 — Rodeo: — — a GUID per editing episode, newest first (u32 count at +0x0E, a u32-counted table at +0x66, then the count again and a Windows-order GUID per episode plus the byte 0x28). rvt-rs rebuilds Revit's IFC GlobalIds from it and Global/ElemTable; Rodeo's import does not use them
- [ ] 🟠 **Global/Latest** — 2015–2027 — Rodeo: reads (via rvt-rs) — scanned for element candidates by the walker; its AProperty carriers are not joined to their host elements (rvt-rs), so parameters are read from the element records instead. The carriers' fields are not decoded
- [ ] 🟠 **Contents** — 2014–2027 — Rodeo: — — a stream in every sample (listed in each file of the 2014 to 2027 set); nothing decoded, its size and bytes unknown
- [ ] ⬜ **Global/DocumentIncrementTable** — all — Rodeo: — — named in rvt-rs's walker; nothing decoded
- [ ] 🟡 **Partitions/n: element record stream** — 2014–2027; the number is the file's own partition counter, not the release (2015: 70; 2016: 446 and 448; 2027: 22; see Versions) — Rodeo: reads (via rvt-rs) — a chain of records, one per element: u64 ElementId, u32 size, u16 prologue constant (release constant + 28), u16 count, the body, and a 16-byte trailer repeating the size (RE-35). A first-prologue frame starts a record; a second-prologue frame (RE-30) sits inside one, and its ids come from the enclosing record. Most of the body's fields are not decoded by name
- [ ] 🟡 **Element record framing, 2008 to 2014** — 2008–2014 — Rodeo: — (via rvt-rs; no Rodeo file tried) — rvt-rs's "32-bit layout" of 2011 to 2023 records, read on 2008 to 2010 files (RE-260, "experimental") and on 2011 to 2014 (storeys, hosts, type names, layer sets, materials). Layered joins, IFC export overrides and parameters are not read on 2008 to 2010
- [ ] 🟡 **Element record framing, 2015 to 2022** — 2015–2022 — Rodeo: reads (via rvt-rs) — the 2019 to 2023 layout for 2015 to 2018 (RE-180, framed as 2019 does), and the 2023 layout for 2019 to 2022; storeys, hosts, type names, layer sets and materials. Saved graphics on 2015 to 2022 are in upstream v0.27 too; Rodeo's patch added them at v0.15 (commit b6359179)
- [ ] 🟡 **Element record framing, 2023** — 2023 — Rodeo: reads (via rvt-rs) — rvt-rs's own 2023 reader (RE-81): wall joins, beam cuts, room outlines, storeys, hosts, family and type names, materials and layer sets; saved meshes default on from 2023 (commit 48e9f387)
- [ ] 🟡 **Element record framing, 2024 and 2025** — 2024–2025 — Rodeo: reads (via rvt-rs) — the typed records: walls, doors, windows, columns, slabs, rooms, storeys (Level names and elevations, Level ElementIds on 2024 and 2025), material layers, slab plan profiles from sketch lines (OST_SketchLines), wall joins and beam cuts. Stair runs and landings on these years (at v0.15 upstream decoded stairs on 2024 and 2025 only, per commit 48e9f387)
- [ ] 🟡 **Element record framing, 2026 and 2027** — 2026–2027 — Rodeo: reads (via rvt-rs) — the bounding-box markers for 2026 (BBOX_MARKER_2026) and 2027 (BBOX_MARKER_2027), per-release element-data headers and second-prologue ids; rooms, doors, windows, type names, layer sets and, on 2027, wall joins. 2026 is the reference for 2027, not a 2027 export
- [ ] 🟡 **Class tag per record** — 2016–2027 — Rodeo: reads (via rvt-rs) — the u16 at +0x4A of each record is its class under the schema's definition ordinal (RE-76), giving its Revit category (Walls, Floors, Doors, …) for rvt-rs's element mapping
- [ ] 🟡 **ElementId** — 2015–2027 — Rodeo: reads (via rvt-rs) — the record's u64 id, and on second-prologue records the id in the enclosing record (RE-35); these are the identities rvt-rs gives each element (as `type_guid`). Rodeo's Element ID now comes from it (above). Not read: the ids in Global/ElemTable (the owner id rvt-rs takes when the two differ), and Element IDs of the elements in 2024's and 2027's samples with no name number, beyond their record id
- [ ] 🟠 **Design options and worksets** — 2016–2023 (design options), 2015–2027 (worksets) — Rodeo: — — rvt-rs reads each record's design option (RE-40, RE-315, on 2016 to 2023); worksets are not read. Rodeo uses neither. Logged: the 2024 sample's model has one element record reported as "in non-primary design option" and one "without volume" (rvt-rs diagnostics)
- [ ] 🟡 **Project phases and export phase** — 2014–2027 — Rodeo: reads — the phase list (rvt-rs's `phases`, in the file's order) is read, and a project with two or more phases gets a note saying which one is drawn (the last, rvt-rs's default) and that what exists only in the others is left out. Checked on the 2015 sample (Existing 0 elements; New Construction 4 walls, 2 floors, 70 columns, 159 beams, equal to the default) and the 2024 sample (Existing 1 room; New Construction the rest). Not done: choosing another phase, and phases as objects
- [ ] ⬜ **Global/PartitionTable and Global/ContentDocuments** — all — Rodeo: — — named neither in the code nor in rvt-rs's wasm; whether a Revit file holds them is unconfirmed (see Open questions)

### Project model, levels and categories (`rvtBuilding.ts`, `rvtModel.ts`)

Code: `web/src/import/rvtBuilding.ts`, `web/src/import/rvtModel.ts`

- [ ] 🟡 **Levels (OST_Levels)** — 2014–2027 — Rodeo: reads. Probed 2026-12-06: rvt-rs gives 4 levels on the 2014 and 2015 samples and none on the 2016 to 2027 samples (each reads as one "Level 1"; the 2024 IFC has no IFCBUILDINGSTOREY) — `building_storeys` (name, elevation in feet, converted to mm) become storeys, lowest first; with none, one "Level 1" at zero. An element's storey is its own storey index, else the highest storey at or below its foot. Not read: level extents and a level's own type
- [ ] 🟡 **Family instances and family symbols** — all — Rodeo: reads — an element named "Family:Type" is placed at its location and turn; a family type placed more than once whose instances are alike (compared by corners, whichever way each is turned or flipped) becomes a symbol, placed for each. Instances with a box body are not symbols
- [ ] 🟡 **Categories** — all — Rodeo: reads — each element's IFC class (and its predefined type where the table splits one) mapped by `CATEGORIES` to a Revit category name: walls, curtain walls, floors, roofs, stairs, doors, windows, columns, structural framing, curtain wall mullions and panels, footings, ramps, railings, ceilings, furniture, plumbing fixtures, lighting fixtures, electrical equipment, air terminals, ducts and duct fittings, pipes and pipe fittings, sprinklers, fire alarm devices, elevators, shading devices, structural rebar, rooms and generic models. A class not in the table gets its IFC name in title case; an element with no IFC class at all is "Other"
- [ ] 🟡 **Materials (names and colours)** — all — Rodeo: reads — `materials` with name, colour (rvt-rs packs it with red in the low byte, unpacked here) and transparency clamped to 0 to 1; an element names its material by index. Not read: textures, shading, appearance libraries, and the per-type material maps rvt-rs reads for 2011 to 2013 (which hold no map)
- [ ] 🟡 **Material layer sets** — walls and floors — Rodeo: reads — a layered wall's or floor's layers, outside first, with thickness and material, when the layers add up to the element's thickness within 0.01 ft; otherwise none. They are kept in the building model only: `buildingWrite.ts` uses the outside layer's material for the wall's or floor's colour (`faceMaterial`) and writes no wall components, so the drawing's walls have no layers. Roofs, ceilings and other layered elements do not get their layers here (rvt-rs draws them, stacked, in its own glTF on 2024 and 2025)
- [ ] 🟡 **Rooms (IFCSPACE)** — all with rooms; Areas as rvt-rs gives them (2015–2027) — Rodeo: reads — outline from the room's profile (Rectangle or ArbitraryClosed), else the plan box round its body; name and number from RoomName and RoomNumber, else the IFC Reference, else the element name; height from its extrusion. Rooms with no outline are skipped and counted. A room is never drawn as its box; rooms become Space objects in the drawing (commit 2d2cb4c4)
- [ ] 🟡 **Parameters (instance property set)** — all — Rodeo: reads — the element's property set, each value typed by its kind: lengths, areas and volumes converted from feet to mm, m² and m³; angles converted to degrees where the kind says radians; counts as integers; yes/no as boolean; text as text; empty values dropped. rvt-rs's reading notes (names ending in Source, Resolved or Stream, and the Join…, ElementId, BoundingBox and RevitClass ones) are left out. Probed, not used: rvt-rs's `savedParameters` (2024 sample, 3 elements) returns built-in parameters with negative ids (e.g. -1012829 on a wall, storage Double, SI value), and their names are null, so they can't be labelled without Revit's BuiltInParameter table, which is not in the repo
- [ ] 🟡 **IFC property sets from rvt-rs** — all — Rodeo: reads — rvt-rs's ElementPropertySet records for an element: Pset_ and Qto_ names kept, Revit's own parameter groups named "Revit <group>" ("Revit Constraints"); empty sets dropped
- [ ] 🟡 **Type and family names** — all — Rodeo: reads — "Family" and "Type" as text from the element name (`splitName`); the family and type key used for symbols
- [ ] 🟡 **Project name and units** — projects — Rodeo: reads — the project's name from rvt-rs (`project_name`), else the file's name; mm when type names are metric, feet and inches when they carry inch marks or fractions (`imperial`), which sets the drawing's units

### Elements: walls, floors, roofs, ceilings (`rvtBuilding.ts`)

Code: `web/src/import/rvtBuilding.ts`

- [ ] 🟡 **Straight walls (IFCWALL, Rectangle profile)** — 2015–2027 — Rodeo: reads — a Rodeo wall along the profile's longer side through its middle, thickness from the Thickness parameter when positive (else the narrow side), height from the extrusion, from its foot. Drawn when the narrow side is no thicker than that thickness plus 0.1 ft; a box much thicker than the wall is taken as a slanted one and falls back. Wall ends are the extrusion's: rvt-rs cuts them back for joins on 2024 and later, and whether Rodeo's ends always take that cut is unchecked
- [ ] 🟡 **Arc, tapered and solid-shape walls** — all — Rodeo: reads (glTF) — a wall with a solid shape, an arc or tapered source, or a profile that doesn't fit its thickness, is drawn from rvt-rs's glTF body as an object of Walls, not as a Rodeo wall
- [ ] 🟡 **Wall profile openings** — all with an edited elevation profile — Rodeo: reads — WallProfileOpening outlines (rvt-rs, with host and axis) cut as holes in a wall, set in the wall's plane from its middle, when the axis runs along the wall; across-wall outlines are dropped
- [ ] 🟡 **Floors (IFCSLAB, outline)** — all — Rodeo: reads — a slab of its profile outline (Rectangle or ArbitraryClosed; the Circle profile is not an outline and falls to its glTF body), placed at its location, thickness from the extrusion height, on its level; layers as for walls. A floor drawn from a sketch profile (ProfileResolved) is not a box
- [ ] 🟡 **Roofs (IFCROOF, IFCSLAB.ROOF)** — all — Rodeo: reads (glTF) — roofs are objects with their glTF body, never slabs, in the Roofs category; rvt-rs's stacked layers for roofs (2024 and 2025 per its notes) reach the drawing only through that glTF, not as Rodeo layers
- [ ] 🟡 **Ceilings (IFCCOVERING)** — all — Rodeo: reads (glTF) — objects of Ceilings with their glTF body
- [ ] 🟡 **Floors and roofs drawn as boxes** — all — Rodeo: reads (box) — a floor or roof whose body is only its record box (BodySource contains "box") is drawn see-through and counted in the notes, unless ProfileResolved says it has its sketch profile

### Elements: openings (`rvtBuilding.ts`)

Code: `web/src/import/rvtBuilding.ts`

- [ ] 🟡 **Doors (IFCDOOR)** — all — Rodeo: reads (the 2016 to 2027 rst samples read 0 doors through rvt-rs; the 2014 rac sample reads 33 doors and windows; LittleHouse 2) — an opening in its host wall (host_element_index): cut along the wall's line from its body's corners inside the wall's thickness (its frame, not the trim), placed on the line, with width, height and sill from the body. With no host wall, it stays an object
- [ ] 🟡 **Windows (IFCWINDOW)** — all — Rodeo: reads — as doors (kind "window"), with a sill
- [ ] 🟡 **Door and window boxes as plain panels** — all — Rodeo: reads (box) — a door or window that is only its box, in a wall, is drawn as a plain glass-blue panel the size of its opening, centred across the wall, so the box never sticks out; counted in the notes as "drawn as a plain panel"
- [ ] 🟠 **Openings and voids (IFCOPENINGELEMENT, VoidOpening, HostedCutOpening)** — all — Rodeo: — — rvt-rs emits void and hosted-cut records; Rodeo skips IFCOPENINGELEMENT (the hole is the host's or the door's and window's own cut) and never reads VoidOpening or HostedCutOpening outlines. Their holes reach the drawing only through the host walls' geometry. Blocked: none of the Autodesk samples (2014 to 2027, the 2022 sample pair included) has a VoidOpening, HostedCutOpening or IFCOPENINGELEMENT in rvt-rs's output, and the 2016 to 2027 rst samples have no door or window at all through rvt-rs; a file with openings in its walls is needed

### Elements: curtain walls, stairs, railings, ramps (`rvtBuilding.ts` and the rvt-rs patch)

Code: `web/src/import/rvtBuilding.ts`, `web/scripts/rvt-wasm.patch`

- [ ] 🟡 **Curtain walls, mullions and panels (IFCCURTAINWALL, IFCMEMBER, IFCPLATE)** — 2015–2027 — Rodeo: reads (glTF) — drawn as their panels and mullions in the Curtain Panels and Curtain Wall Mullions categories; a curtain wall with no body of its own is skipped, as its panels draw it (rvt-rs: the walls their mullions name, aggregating panels and mullions)
- [ ] 🟡 **Stairs (IFCSTAIR, IFCSTAIRFLIGHT, IFCSLAB.LANDING)** — 2015–2027 — Rodeo: reads (glTF) — flights and landings drawn from their bodies; a stair with no body is not counted as missing when the model has its flights. rvt-rs draws stair runs as their steps on 2024 to 2027 (its notes); Rodeo's patch draws 2015 to 2022 stairs from Revit's saved meshes (commit b6359179)
- [ ] 🟡 **Railings (IFCRAILING)** — 2015–2027 — Rodeo: reads (glTF, plus rails) — railing bodies from saved meshes where they fill their box; the top rail and handrails, which Revit keeps as a profile and a path with no faces, are swept by Rodeo's patch (pass four): mitred or rounded at corners, capped at the ends, only where the profile is symmetric and placed exactly (commit 969aac80). Otherwise a railing comes in without its rails, or stays a box
- [ ] 🟡 **Ramps (IFCRAMP)** — all — Rodeo: reads (glTF) — an object of Ramps with its glTF body

### Elements: structure (`rvtBuilding.ts`)

Code: `web/src/import/rvtBuilding.ts`

- [ ] 🟡 **Columns (IFCCOLUMN)** — 2015–2027 — Rodeo: reads (glTF) — an object of Columns; rvt-rs's column cuts (difference boxes) are applied on the records it reads
- [ ] 🟡 **Structural framing, beams (IFCBEAM)** — 2015–2027 — Rodeo: reads (glTF) — an object of Structural Framing; beams along their location lines from rvt-rs's beam axes (2015 to 2023 on the samples, 2024 to 2027 on the records). Under "all", a beam whose section is the plain rectangle of its record box is drawn from its saved mesh (Rodeo's patch)
- [ ] 🟡 **Structural foundations (IFCFOOTING)** — all — Rodeo: reads (glTF) — an object of Structural Foundations
- [ ] 🟡 **Structural rebar (IFCREINFORCINGBAR)** — all — Rodeo: reads (glTF, if rvt-rs gives bars) — mapped to Structural Rebar; no Revit file with rebar has been checked, and rvt-rs's rebar fields (bending parameters, mesh types) are not decoded by Rodeo
- [ ] 🟡 **Generic models (IFCBUILDINGELEMENTPROXY)** — 2015–2027 — Rodeo: reads (glTF) — objects of Generic Models, from rvt-rs's element records for the generic model category

### Elements: furniture, equipment and entourage (`rvtBuilding.ts`)

Code: `web/src/import/rvtBuilding.ts`

- [ ] 🟡 **Furniture (IFCFURNITURE)** — all — Rodeo: reads (glTF) — objects of Furniture; on 2023 to 2027 furniture comes from its saved mesh (commit 48e9f387)
- [ ] 🟡 **RPC trees (Revit's photo entourage)** — all — Rodeo: reads (box, stand-in) — a box named as a tree (tree, plant, shrub, bush, palm, conifer, deciduous, evergreen) is drawn as a plain trunk and crown filling it; counted as "RPC tree"
- [ ] 🟡 **RPC people and vehicles** — all — Rodeo: reads (box, stand-in) — a person (male, female, people, child and the like, or by shape: taller than wide, 3.5 to 8 ft) is a plain figure, and a vehicle (car, truck, van, bus and the like, or long and low) a plain car body on four wheels, each filling its box; counted in the notes. Revit keeps no model of RPCs, so these are Rodeo's own stand-ins
- [ ] 🟡 **Lighting fixtures and devices (IFCLIGHTFIXTURE, rvt-rs lighting categories)** — all — Rodeo: reads (glTF) — objects of Lighting Fixtures; rvt-rs reads lighting devices and fixtures from its 2024 and 2025 records (RE-21 categories)
- [ ] 🟡 **Electrical equipment, fixtures, data and fire-alarm devices (IFCELECTRICAPPLIANCE, IFCALARM)** — all — Rodeo: reads (glTF) — objects of Electrical Equipment and Fire Alarm Devices; rvt-rs reads electrical devices and equipment from its records (2025, without nested symbols, RE-79)
- [ ] 🟡 **Plumbing fixtures (IFCSANITARYTERMINAL, IFCWASTETERMINAL)** — all — Rodeo: reads (glTF) — objects of Plumbing Fixtures; wall-hung basins and sinks, which rvt-rs drew as boxes before its retry passes, now come in from their meshes (commits 2e723a32, bde601cf)
- [ ] 🟡 **Food-service, mechanical, site and other rvt-rs categories** — 2024–2025 — Rodeo: reads (glTF) — rvt-rs's records for food-service equipment, mechanical equipment, planting, parking, building pads, hardscape and elevators; the IFC class rvt-rs gives each decides its Rodeo category (IFCGEOGRAPHICELEMENT for site elements, IFCTRANSPORTELEMENT for elevators)
- [ ] 🟡 **Elevators and transport (IFCTRANSPORTELEMENT)** — all — Rodeo: reads (glTF) — objects of Elevators

### Elements: MEP and fittings (`rvtBuilding.ts`)

Code: `web/src/import/rvtBuilding.ts`

- [ ] 🟡 **Ducts and duct segments (IFCDUCTSEGMENT)** — all — Rodeo: reads (glTF) — objects of Ducts
- [ ] 🟡 **Duct fittings and duct transitions (IFCDUCTFITTING)** — all — Rodeo: reads (glTF) — objects of Duct Fittings; square-to-round transitions and Hermite surfaces come in from rvt-rs's second pass, kept only where they pass its checks (commit dc149b45)
- [ ] 🟡 **Air terminals (IFCAIRTERMINAL)** — all — Rodeo: reads (glTF) — objects of Air Terminals
- [ ] 🟡 **Pipes and pipe fittings (IFCPIPESEGMENT, IFCPIPEFITTING)** — all — Rodeo: reads (glTF) — objects of Pipes and Pipe Fittings; rvt-rs's pipe axes and sections on the records (RE-131)
- [ ] 🟡 **Sprinklers and shading devices (IFCFIRESUPPRESSIONTERMINAL, IFCSHADINGDEVICE)** — all — Rodeo: reads (glTF; turned boxes) — objects of Sprinklers and Shading Devices; a family instance drawn as its turned box (BodySource partition_family_instance_turned_box, RE-87) is given its saved mesh too, which is how solar panels on the 2026 sample house come in
- [ ] 🟡 **Conduits, conduit fittings, cable trays and gutters (rvt-rs OST_Conduit, OST_CableTray and OST_Gutter)** — 2024–2025 — Rodeo: reads (glTF) — rvt-rs recovers them from its records (RE-319). The IFC class rvt-rs gives each decides its Rodeo category; a class not in Rodeo's table comes in under a title-cased name. Which class each gets is not checked here

### Rooms, areas, views, sheets and annotation (not decoded)

Code: `web/src/import/rvtBuilding.ts`

- [ ] ⬜ **Grids (OST_Grids)** — all — Rodeo: — — not in rvt-rs's category list; not read
- [ ] ⬜ **Views (plans, sections, elevations, 3D views)** — all — Rodeo: — — Revit's view records are not read; rvt-rs's plan SVG (renderPlanSvg) draws a model, not a Revit view
- [ ] ⬜ **Sheets, viewports and title blocks** — all — Rodeo: — — not read; the viewport strings in rvt-rs's wasm belong to its own SVG code, not to Revit sheets
- [ ] ⬜ **Schedules (Revit schedule views)** — all — Rodeo: — — not read; Rodeo's own schedules (features/landmark) are not Revit's
- [ ] ⬜ **Dimensions, tags, text notes, detail and drafting lines (view-specific)** — all — Rodeo: — — not read; rvt-rs's sketch lines (OST_SketchLines) are read only as slab plan profiles
- [ ] ⬜ **Topography (site surface)** — all — Rodeo: — — not in rvt-rs's category list; not read
- [ ] ⬜ **Assemblies (Revit assembly records)** — all — Rodeo: — — rvt-rs groups stair parts as aggregates (RE-39); Rodeo draws each part as its own object and records no assembly

### Geometry: meshes, boxes, faces and trims

Code: `web/src/import/rvtModel.ts`, `web/src/import/rvtBuilding.ts`, `web/scripts/rvt-wasm.patch`

- [ ] 🟡 **Triangle bodies from rvt-rs's glTF** — 2015–2027 — Rodeo: reads — each element's glTF body, per entity index and per colour part, converted from glTF metres (y up) to mm (z up); a body with no faces is skipped and counted, and a stair with flights is left out by design
- [ ] 🟡 **Faces, edges and trim loops (rvt-rs geometry records)** — 2015–2027 — Rodeo: reads (via rvt-rs) — the faces, edges and trim loops rvt-rs reads from each element's solid, meshed by upstream v0.27 and by Rodeo's patch where upstream refuses; a body is kept only where its faces close on its record box
- [ ] 🟡 **Saved meshes (Revit's display meshes)** — 2015–2027 — Rodeo: reads — `savedMeshes: "all"` (Rodeo's patch: every boxed element drawn from the mesh Revit saved for display, on 2015 to 2027). A model over 256 MB reads with `largeModel`. When the first read traps the 4 GB of memory, the worker's plain reread (`readPlainWith`) takes only the doors' and windows' saved meshes (commit 9cc6bf7d)
- [ ] 🟡 **Analytic extrusions (width, depth, height, profile)** — all — Rodeo: reads — a wall's and floor's extrusion from rvt-rs (Rectangle, ArbitraryClosed or Circle profiles); a Circle profile is kept as rvt-rs gives it and not turned into an outline by Rodeo
- [ ] 🟡 **Boxes drawn see-through (BodySource contains "box")** — all — Rodeo: reads — elements rvt-rs knows only by their bounding box; drawn as the box with a box flag, counted in the notes ("drawn as its bounding box, see-through") with the reason (not decoded yet, or too big for the reader's memory on the plain read)
- [ ] 🟡 **Ruled faces between arc, ellipse and Hermite profiles** — 2015–2027 — Rodeo: reads (via rvt-rs, patch pass two) — meshed where their edges agree with neighbours within 0.003 ft, kept only where the element then passes every check (commit 10056b8a)
- [ ] 🟡 **Hermite (bicubic) surfaces and trims** — 2015–2027 — Rodeo: reads (via rvt-rs, patch pass two) — per-node point, tangents and mixed derivative, meshed inside trim loops from shared edges' samples (commit dc149b45)
- [ ] 🟡 **Constrained triangulation inside trim loops** — 2015–2027 — Rodeo: reads (via rvt-rs, patch passes one and two) — Delaunay triangulation refined inside the boundary, islands beside the outline, cavity retriangulation where flips don't recover a constraint; a face the grid refuses is meshed this way (commits 2e723a32, fbeec9c9)
- [ ] 🟡 **Curved shells that refuse for open edges (band rules, pass three)** — 2015–2027 — Rodeo: reads (via rvt-rs, patch pass three) — ruled faces gridded in bands along their twist, rows no closer than the display tolerance, with only boundary vertices joined in the rim test (rvt-wasm.patch and its README)
- [ ] 🟡 **Railing and beam retries (pass four and beam rules)** — 2015–2027 — Rodeo: reads (via rvt-rs, patch) — the swept rails of railings (see Railings) and the plain-section beams (see Structural framing) are the last additions
- [ ] 🟡 **Family instance turned boxes (RE-87)** — 2015–2027 — Rodeo: reads (via rvt-rs, patch) — a family instance drawn as its turned box gets its saved mesh (commit b6359179)
- [ ] 🟡 **Family extrusions (familyExtrusions option)** — all — Rodeo: — — rvt-rs's option (rvt-ifc `--family-extrusions`) is in Rodeo's patch, but `rvtModel.ts` does not set it
- [ ] 🟠 **solid_shape (rvt-rs's solid of an element)** — all — Rodeo: — — `rvtBuilding.ts` takes an element with a solid shape off the wall and slab paths; the solid itself is not read
- [ ] ⬜ **Saved geometry for families (.rfa)** — all — Rodeo: — — not drawn; see Families and templates

### Families and templates (`rvt.ts`, `revitFile.ts`)

Code: `web/src/import/rvt.ts`, `web/src/app/revitFile.ts`

- [ ] 🟡 **Family category** — families — Rodeo: reads — the "adsk:revit:grouping" category term (e.g. Furniture) from PartAtom
- [ ] 🟡 **Family types and their parameters** — families — Rodeo: reads — each A:part's title and parameters, with units; the display name, or the tag with underscores as spaces
- [ ] 🟡 **Project and family parameter groups** — projects and families — Rodeo: reads — A:features groups with their titles, parameter by parameter; those without a value are left out
- [ ] 🟡 **Family thumbnail** — families and templates — Rodeo: reads — the same preview as projects, placeable in an open drawing (`placePng`)
- [ ] ⬜ **Family geometry (the body of a .rfa)** — families — Rodeo: — — families are not drawn: a `.rfa` opens in a window of its details, and the convert page refuses it (`convert/read.ts`). rvt-rs gives an analytic IFC body for supported standalone families, unclassified (its notes); Rodeo does not read it
- [ ] ⬜ **Template content (.rte, .rft) model** — templates — Rodeo: — — same container as projects and families; not measured (rvt-rs notes). Rodeo reads only their small streams

## Open questions

- **A public 2022 project reads with no objects and no note.** `ModelCreation.rvt` (ADN-DevTech RevitTrainingMaterial, `Sample Drawing/`, MIT) opens with 0 objects and says nothing, while `LittleHouse.rvt` from the same folder reads 35. It is the start file of the API course's model-creation lab, so it may really be empty; check its element table before counting it as a reader gap, and say "no model elements" when a project has none. Revit 2014's public `rac_basic_sample_project.rvt` reads 811 objects, 351 of them as see-through bounding boxes, and `rst_basic_sample_project.rvt` 249 (found 2026-12-06 by the public-file hunt).
- **BasicFileInfo stream version: settled.** Read from the samples on 2026-12-06: 6 (2014), 9 (2015), 10 (2016, 2017, 2018), 13 (2019, 2020), 14 (2021 to 2027). The survey's 2017 to 2025 values agree; the 2016 one is 10.
- **Wall layers (settled 2026-12-06).** `rvtBuilding.ts` (`componentsOf`) keeps a wall's or floor's layers in the building model, but `buildingWrite.ts` only takes the outside layer's material for its colour (`faceMaterial`) and writes no components, so the guide's "Walls come in without their layers yet" is right for the drawing.
- **The CFB header's unread fields.** Byte order (+0x1C), the minor and major version (+0x18, +0x1A) and the sector counts are not read. The reader accepts sector shift 12 (version 4), but no Revit file of that version has been seen, so whether any Revit release writes one is unknown.
- **The high half of a directory size** (+0x7C) is ignored; the comment in `cfb.ts` says it may hold junk in version 3 files, and it matters for 4096-byte sectors. Nothing in the repo shows which.
- **2025's mini FAT at sector 4.** The reader follows the header and should handle it, but only a local sample run (`RVT_SAMPLES`) exercises it, not a file in the repo.
- **Global/PartitionTable and Global/ContentDocuments.** Named in the brief, but neither the code nor rvt-rs's wasm names them, so they may not exist in a Revit file. A file's directory listing would settle it.
- **Partitions numbers: the survey's run does not hold.** The samples' Partitions numbers (see Versions) are not 58 to 70 in release order; the 2016 sample has 446 and 448 and the 2025 sample has 20. The number is not a release constant, so do not use it to tell a release.
- **2010 to 2013 files.** No Autodesk URL found: `revit.downloads.autodesk.com/download/<year>RVT_RTM/Docs/InProd/rst_basic_sample_project.rvt` and `rac_basic_sample_project.rvt` return 404 for 2010 to 2014 (the 2014 pair in the samples came from elsewhere; its source is not recorded in a SOURCES.tsv). A web search for a 2013 sample found the 2014 sample page only. Nothing 2010 to 2013 is read.
- **Missing sources file.** `openvwx-scratch/version-samples/rvt/` has no `SOURCES.tsv`, so the sample files' URLs and licences are not logged; the 2022 ModelCreation and LittleHouse files are from ADN-DevTech's RevitTrainingMaterial per the notes above.
- **Rst sample levels and doors.** The 2016 to 2027 rst samples give one "Level 1" and no doors or windows through rvt-rs, though the 2014 and 2015 samples give 4 levels. Whether rvt-rs misses the levels and doors on those years, or the samples have none in its records, is unknown.
- **Area records.** rvt-rs turns OST_Areas into IfcSpace, and Rodeo turns IFCSPACE into rooms, so Areas probably come in as rooms. Not checked on a file.
- **Wall join ends.** On 2024 and later, rvt-rs cuts walls back for their joins. Rodeo takes a wall's ends from its extrusion; whether that always includes the cut is unchecked.
- **Stairs by year.** rvt-rs's current notes say stair runs are drawn on 2024 to 2027; Rodeo's commit 48e9f387 says upstream decoded stairs on 2024 and 2025 only, at v0.15. Which years draw from records and which from saved meshes is not tested here.
- **Templates.** rvt-rs says the same code reads `.rte` and `.rft` but that this was not measured. Nothing in the repo checks a template's model.
- **2008 to 2014.** VERSIONS has these ⬜, but rvt-rs reads their records and their BasicFileInfo. Whether a real file of any of them opens end to end is unknown.

## Next

1. Open a 2010 to 2013 file end to end. Blocked: no public 2010 to 2013 sample found (see Open questions). The 2014 pair is done end to end (Versions 2014).
2. Make `.rfa` families draw: set `familyExtrusions` or read the analytic family body rvt-rs gives supported standalone families. Moves "Family geometry" and "Saved geometry for families" from ⬜ toward 🟡. Not started this sweep: no `.rfa` is in the samples folder.
3. Read Revit's own view and sheet records, then grids and schedules: moves the four ⬜ lines under Rooms, areas, views, sheets and annotation; grids are the simplest. Not started this sweep.
4. Use rvt-rs's `savedParameters` for the instance properties. Probed: built-in parameters come back with negative ids and null names, so this needs Revit's BuiltInParameter names first (not in the repo). Not started.
5. Read rvt-rs's VoidOpening and HostedCutOpening outlines. Blocked: no sample has openings in rvt-rs's output; needs a file with openings in its walls.
6. Write a Revit wall's and floor's layers as Rodeo wall and slab components (`app/buildingWrite.ts`, with a wall style per layer set), so the drawing's walls have their layers; the 2014 and 2015 samples have 4 layer sets each. Moves "Material layer sets" to ✅ and the guide's limit line.
7. Pass a phase to rvt-rs or read design options, then phases as objects. Partly done: the phase list is read and noted (Project phases line). Design options and worksets not started.
8. Read the Global/History GUIDs and the ElemTable episodes, so an IFC export of a Revit drawing carries Revit's own GlobalIds the way rvt-rs's export does. Moves "Global/History" from 🟠 toward 🟡. Not started this sweep.
9. Find where the rst 2016 to 2027 samples lose their levels and doors (Open questions).
