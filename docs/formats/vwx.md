# Vectorworks (.vwx, .sta, .mcd)

Vectorworks' own drawing format, from Nemetschek (Vectorworks, Inc.). A `.vwx` file is a big-endian preamble and a settings block (length unit, page, display options), then a body that is either Snappy chunks of records (from 2021 on, see below) or the record stream uncompressed (2013 to 2019). A `.sta` template is the same container. Every record has a 0x50-byte header with a size, a type, a name index, a class index, an owner pointer and a GUID, and the drawing is a tree of records. The format is closed. Public notes are partial clean-room work (see References), and Rodeo's reading is measured against files and against Vectorworks' own exports, not against a spec.

The body is Snappy chunks of records from the 2021 layout on (2020 by FORMAT.md §1.5, not seen in a file), or the record stream uncompressed in 2013 to 2019 (their own layouts, converted on open). Rodeo saves Snappy chunks under the header of its blank drawings (the 2026 layout), so a 2013 to 2019 file that it opens is saved in that new layout; the year export (§1.5) writes 2023 to 2026 layouts.

| | |
|---|---|
| Kind | program |
| Extensions | `.vwx`, `.sta` (the same container; Rodeo opens and saves templates), `.mcd` (MiniCAD 7 to VectorWorks 12.5: no reader) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#vectorworks-vwx-mcd) has the import/export tick for every version |
| Objects | [vwx-objects.md](vwx-objects.md) |
| Byte notes | [FORMAT.md](../../FORMAT.md) §1 (container, settings block, 2013 to 2019 bodies, year export), §2 (record header and tree), §3 (name table), §5 (layers and stories), §6 (classes), §8 (open questions). §4 and §7 are on the objects page |
| Rodeo code | read: `web/src/core/container.ts`, `legacy.ts`, `legacyDoc.ts`, `legacyMid.ts`, `legacyLate.ts`, `legacyEarly.ts`, `records.ts`, `snappy.ts`; write: `web/src/core/container.ts` (`writeVwx`), `yearExport.ts`, `blank.ts`, `blankTemplate.ts` |
| Checks | `web/src/core/container.check.ts`, `legacy.check.ts`, `legacyDoc.check.ts`, `legacyMid.check.ts`, `legacyLate.check.ts`, `legacyEarly.check.ts`, `blank.check.ts`, `yearExport.check.ts`, `held.check.ts`, `layerRead.check.ts`, `newResources.check.ts`, `textureShaders.check.ts`, `vwxMeasure.check.ts` (the measuring readers in `vwxMeasure.ts`; `ROSETTA_DIR` walks the public corpus), `vwxHeaderProbe.check.ts` (the read-only record header probe in `vwxHeaderProbe.ts`; `VWX_PROBE_DIRS` walks the public files, `VWX_TWINS_DIR` pairs each rosetta source with its saves) |
| References | [lkraider/vwx-export](https://github.com/lkraider/vwx-export) (Apache-2.0 code, CC-BY-4.0 docs): an independent `.vwx` container and 2027-layout reader, with its docs/format/versions.md. [OpenAEC-Foundation/vectorworks-dll](https://github.com/OpenAEC-Foundation/vectorworks-dll) (its docs/FORMAT.md): pre-alpha, licence not stated, the maintainers ask that it be read for facts only. [lkraider/vwx-rosetta](https://github.com/lkraider/vwx-rosetta) (Apache-2.0): 2027 sources with each saved back for 2022 to 2026, plus Vectorworks' own exports. PRONOM signatures fmt/450, 451, 686 and 1136 to 1141 (MiniCAD and VectorWorks 6 to 12.5), as cited by vwx-export. Vectorworks' scripting reference ([Vectorworks/developer-scripting](https://github.com/Vectorworks/developer-scripting)) gives the object type numbers |
| Test files | vwx-rosetta cases (public; the 2027 sources and their 2022 to 2026 saves and exports). FORMAT.md describes its 2016, 2017 and 2018/2019 files as public (not named here); the 2013 file, the 2022 reference and the 2023 to 2026 demo saves are a private sample 2026-12-07 search, no new file: GitHub code search for `.vwx` (7 hits: Ladybug's installers already here, and JSON files named `.vwx` in VoltWeaveStudio, which are not Vectorworks); repositories of Vectorworks' SDK and developer examples (their `.vso` plug-in files, licence not stated, are not drawings); a web search for a 2013 to 2015 sample found only sample pages and a community file with no licence. A `.vwx` in mrock87/Road-Case-Creator (licence none) and a shared 2016 residential file (a Dropbox link, no licence) were not fetched. So no 2013, 2014, 2015, 2018 save or 2020 save with a licence that allows a test file was found, and no file with a story or a hidden-line or perspective layer (Next 2, 8 and 9 stay open). |
| Last swept | 2026-12-07 against `c0e177c7`; a public-file search for Vectorworks files of 2013 to 2020 and for stories and hidden-line layers found no new licensed file (Test files); the ledger's marks are unchanged |

## Versions

How each version is told apart, and what changes in its layout from the version before. Where the layout is not measured, the row says so. Markers come from [docs/VERSIONS.md](../VERSIONS.md#vectorworks-vwx-mcd); the "Ledger" column is the state of reading that version's files (import), with the export state after it where Rodeo writes that year.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| MiniCAD 7 (.mcd) | PRONOM: u32 BE `2082`, then u32 0 (fmt/1137; survey only) | unknown: no file seen, no open reader | ⬜ no reader |
| VectorWorks 8 (.mcd) | PRONOM: u32 BE `2382`, then u32 0 (survey only) | unknown: no file seen | ⬜ no reader |
| VectorWorks 9 (.mcd) | `VectorWorks 9` at offset 14 (fmt/1139; survey only) | unknown | ⬜ no reader |
| VectorWorks 10 (.mcd) | `VectorWorks 10` at offset 14 (fmt/1140; survey only) | unknown | ⬜ no reader |
| VectorWorks 11 (.mcd) | `VectorWorks 11` at offset 14 (fmt/1141; survey only) | unknown | ⬜ no reader |
| VectorWorks 12 and 12.5 (.mcd) | u32 BE `2034`, then `VW12.5`, an 84-byte preamble (fmt/450; survey only) | unknown | ⬜ no reader |
| Vectorworks 2008 | `VW13` | the first `.vwx` (the survey: a 0x94-byte big-endian preamble and raw Snappy blocks); record layout not measured. One public 2008 save seen: its header is laid out as the later years' (`BUILD:` at 0x62) | ⬜ header seen on one public file; body not tried |
| Vectorworks 2009 | `VW14` (`VW14.0` in a preamble of 148 bytes; fmt/451, signature only) | unknown: no file seen | ⬜ no file seen |
| Vectorworks 2010 | `VW15` (`VW15.0`, preamble 148; fmt/686, signature only) | unknown: no file seen | ⬜ no file seen |
| Vectorworks 2011 | `VW16` | unknown: no file seen | ⬜ no file seen |
| Vectorworks 2012 | `VW17` | unknown: no file seen | ⬜ no file seen |
| Vectorworks 2013 | `VW18`, format 175; saved as 18.0.5, build 208827 | §1.1: the body is the record stream uncompressed, with u32 sizes and a 0x28-byte record header with no GUID; a 0x880-byte settings block with the length unit as ASCII; Mac OS Roman names; 68-byte name entries | 🟡 2D only; one file measured |
| Vectorworks 2014 | `VW19` | unknown: no file seen. Opens if its body reads as the 2013 or the 2016 layout end to end (`legacy.ts`) | ⬜ no file seen (VERSIONS.md ❔) |
| Vectorworks 2015 | `VW20` | unknown: no file seen (as 2014) | ⬜ no file seen (VERSIONS.md ❔) |
| Vectorworks 2016 | `VW21`, format 186; byte 0x45 = 21 | §1.2: u64 sizes and pointers, a 0x38-byte header (the 2018+ header without its GUID), uncompressed; 0x8a8 settings block with the units as three f64 and an 8-bit name at 0x190; layers 732 bytes, classes 76 | 🟡 2D, extrudes and sweeps; three public files |
| Vectorworks 2017 | `VW22`, format 191 | §1.3: u64 sizes, a 0x48-byte header (the 2018+ header to the end of its GUID), terminator 0x50; 0x8b8 settings block; layers 742 bytes with 8-bit names in slots; line types take dashes from a dash table | 🟡 2D and 3D; one drawing a 2022 export made for 2017, no file saved by 2017 seen |
| Vectorworks 2018 | `VW23`, format 195 | §1.4: still 0x48-byte headers and uncompressed, but names and text are UTF-16; the name table is an index list then names; text point sizes are u16 per run; 3D polygon corner count moves; hatch line count and ground colour are swapped | 🟡 VERSIONS ✅ on public files Vectorworks exported for 2018 (their header says `VectorWorks 195`), which read; the layout measured on those and on two 2019 saves. No file saved by 2018 itself seen |
| Vectorworks 2019 | `VW24`, format 199 | as 2018 in every body measured (§1.4) | 🟡 VERSIONS ✅: two files saved by 2019 read the same way, one of them public (a Marionette node survey drawing, `VW23.0.4 VW24.0.6`) |
| Vectorworks 2020 | `VW25` | unknown: no file seen. FORMAT §1.5 says every year from 2020 uses the §2 layout (Snappy chunks, 0x50-byte headers), not confirmed by a file | ⬜ no file seen (VERSIONS.md ❔) |
| Vectorworks 2021 | `VW26`, format 210 | §2 layout: Snappy chunks, 0x50-byte record headers with GUIDs (the layout of the 2022 reference) | 🟡 VERSIONS ✅: a public file saved by 2021 reads (the Road Case Creator tool, github.com/mrock87/Road-Case-Creator, `VW24.0.0 VW26.0.5`); record sizes from public 2021 files and a 2022 export made for 2021; no 2021 layout test |
| Vectorworks 2022 | `VW27`, format 214; the reference file is 2022 SP3 (`VW23.0.2 VW27.0.3`, build 636848) | the reference layout for §2 (0x9e0-byte settings block). Against 2018 and 2019 bodies, 2022 drops the 3D body caches and keeps text point sizes unrounded (§1.4). The step from 2021 is not measured | ✅ import (the reference file, read in full); unknowns in the ledger below |
| Vectorworks 2023 | `VW28`, format 217 | the 2024 layout less the §1.5 steps to 2023: viewport 4 zero bytes at +0x2e8, symbol definition's B as u32 (290 bytes), plug-in flags, style closure names. The 2022 to 2023 step is not measured (2022 is not written) | ✅ import (186 sources per year read, FORMAT §1.5); 🟡 export |
| Vectorworks 2024 | `VW29`, format 220 | the 2025 layout less the steps to 2024: layer 18 bytes at +0x1ac, view settings 18 zero bytes at +0xe0, viewport 18 zero bytes at +0x27c, plug-in objects gain a fourth flag byte | ✅ import; 🟡 export |
| Vectorworks 2025 | `VW30`, format 223 | the 2026 layout less the steps to 2025: layer 2 zero bytes at +0x1ce, view settings u32 (7) at +0xfa removed, components 294-byte blocks, viewport 6 bytes at +0xe0, style settings u8 to u16, symbol definition A and D removed | ✅ import; 🟡 export |
| Vectorworks 2026 | `VW31`, format 228 | the 2027 layout less the steps to 2026: style settings 4 zero bytes at +0x28, symbol definition's last 18 bytes reordered, the layer's kind and strings 16 bytes later (blank drawings are this layout), setting 0xa58 = 7 | ✅ import; 🟡 export |
| Vectorworks 2027 | `VW32`, format 232 | the newest layout measured (the rosetta sources are 2027 files, 32.1.0); the year exports step down from it | ✅ import; export ⬜ (not written) |

## Ledger

Each area starts with a `Code:` line. Versions: `all` means every layout the body can take. `§2` is the Snappy layout of §2 (2021 onward measured; 2020 not seen). `2013`, `2016`, `2017`, `2018–19` and `2023–26` are the years named in the Versions table. Nothing in this file is about drawn objects (lines, polygons, text, walls, 3D bodies, viewports), which are on [vwx-objects.md](vwx-objects.md); a line here is for the file, its records and its resources.

### Preamble and settings block

Code: `web/src/core/container.ts`, `web/src/core/settings.ts`, `web/src/core/blank.ts`, `web/src/core/yearExport.ts`

- [ ] 🟡 **Blank drawing (`blankTemplate.ts`, written by `web/scripts/blank-template.ts`)** — 2026 — Rodeo: writes — every new drawing starts from the empty millimetre drawing Vectorworks 2027 saved in vwx-rosetta (`control.blank.mm`, Apache-2.0, sha256-checked), stepped to 2026 by exportForYear: header stamp `VectorWorks 228` at 0x0e, format 228, no `BUILD` text, setting 0xa58 = 7, and the 112 record types a real 2026 blank holds (Rodeo's own blank held 11). blank.ts writes its units, page size, layer scale and new record GUIDs over it; blank.check.ts compares the header and record types with rosetta's own 2026 export when `ROSETTA_DIR` is set. Not yet opened in Vectorworks 2026
- [x] ✅ **0x00, 0x08: settings block length and offset (u32 BE)** — all — Rodeo: reads, keeps — 0x9e0 and 0x94 in the 2022 reference; the body starts at offset + length; readHead refuses an offset or length outside the file
- [x] ✅ **0x3a: `VectorWorks` signature** — all — Rodeo: reads — looked for in 0x30 to 0x50 (`hasSignature`); a file without it is refused as not a Vectorworks file
- [ ] 🟡 **0x0c: u16 BE length, then `VW<created> VW<saved>`** — all — Rodeo: reads — the two versions (`createdWith`, `savedWith`) drive the year message for pre-2018 files; exports write `VectorWorks <format>` here instead, which names no year. Shape known; the u16 is kept as it is (likely, FORMAT §1)
- [ ] 🟡 **0x36: format number (u16 BE)** — 2018 on — Rodeo: reads, writes — 175 (2013), 186, 191, 195, 199, 210, 214, 217, 220, 223, 228, 232 by year (`fileYear`, `headerForYear`). New drawings write 228; before 2026-12-06 they wrote 0, which Vectorworks 2026 refuses ("older file", then "may be a newer version"), and a Rodeo-saved file with 0 gets a 2026 header when it is opened or exported (`madeHeader`, yearExport.ts). 2020's value (VW25) not seen. Its place in 2013 to 2017 files is not checked; those are read by their layout
- [ ] 🟠 **0x45: major version byte** — 2013 to 2026 — keeps — 0 in every file measured in 2018 and 2022 to 2027 (2026-12-07: the 342 rosetta files, the 187 2027 sources included, and the six Ladybug 2018 and 2022 drawings); the values 13, 21, 26 and 29 that FORMAT §1.2 cites come from files not in this corpus and were not re-measured; not read
- [x] ✅ **0x50: build number (u32 BE)** — 2013 on — Rodeo: reads, keeps — readHead; blank drawings write 885363, the build of the Vectorworks 2027 (32.1.0) that saved rosetta's blank (834101, VW31.2.0, before 2026-12-06); exports keep their exporter's build
- [x] ✅ **0x54: total file size (u32 BE)** — all — Rodeo: reads, writes — readHead refuses a file cut short or longer than this says; writeContainer rewrites it; a file of 4 GB or more keeps the low 32 bits
- [ ] 🟠 **0x58 and 0x5c: u32 BE each** — all — keeps — differ in every file, saved or exported; not understood; preserved as they are (FORMAT §1, §8). Swept 2026-12-06 over 348 files (table under Header words below): 0x58 is a different value in nearly every file; for six files, neither word equals the file's length (0x54), its stream length or its record count
- [ ] 🟡 **0x62: `BUILD: <n>` text** — 2008 on — Rodeo: writes — `BUILD: ` and the build number in ASCII, zero-padded to 0x8e, after a zero u16 at 0x60. At 0x62 in every save seen, from 2008 (VW13) to 2027 (VW32), public files and rosetta's alike, so FORMAT §1's 0x60 was wrong and is fixed. Blank drawings, as exports, now leave 0x60 to 0x8f zero (they wrote `BUILD: 834101` there before 2026-12-06). Exports zero 0x60 to 0x8f. The byte at 0x8f is on its own line below
- [ ] 🟠 **0x8f: one byte, zero in every save before 2027** — 2022 to 2027 — keeps, exports write 0 — swept 2026-12-06: 0 in all 139 rosetta 2023 saves and in the 2024, 2025 and 2026 saves of four cases each; 0x23 in 133 of 187 rosetta 2027 sources, 0x28 in 27, 0x26 in 13, 0x27 in 11, 0x24 in 2, 0x29 in 1 (their value differs by case, not by year). The two 2022 Ladybug drawings hold 0x95 and 0x02 (`version-samples/vwx`, not rosetta). It is the byte before the settings block's count (`yearExport.ts`), so the count is the likely thing it follows; not checked
- [ ] 🟡 **Settings block length by layout** — 2013 0x880; 2016 0x8a8; 2017 0x8b8; 2018 on 0x9e0 — all — Rodeo: reads (the length is in the first u32 of the block) — FORMAT §1.1 to §1.3; the block is the header's, copied whole
- [x] ✅ **Length unit in an inch (f64 at 0x1ac)** — 2018 on — Rodeo: reads, writes — 25.4 for millimetres, 1 for feet and inches (counted in inches); `unitsName` checks it against the unit's table entry
- [x] ✅ **Area and volume units per square and cubic inch (f64 at 0x1b4, 0x1bc)** — 2018 on — Rodeo: writes (reads for pre-2018 sizes, `unitsBySize`) — 0.0254² and 0.0254³ for metres, 1/144 and 1/1728 for feet
- [x] ✅ **Unit names, marks and their squares and cubes (UTF-16 slots at 0x1c6, 0x1f0, 0x202, 0x214, 0x228, 0x246, 0x278, 0x2a2, 0x2c0, 0x2ea)** — 2018 on — Rodeo: reads (length unit name, area name), writes (all) — zero-ended text in fixed slots; `unitsPatch` writes one of nine unit sets (Millimeters, Centimeters, Meters, Kilometers, Inches, Feet, Feet & Inches, Yards, Miles)
- [ ] 🟡 **Feet-and-inches style and factors (u16 at 0x1c4, 0x226, 0x242, 0x260)** — 2018 on — Rodeo: writes (style read by `unitsBySize`) — 2 for feet and inches, 12, 144 and 1728 inches per foot, square and cube; 1 otherwise. FORMAT calls these likely
- [ ] 🟠 **0x264 to 0x276: u16s, rounding and display options** — 2018 on — keeps — differ between the two unit sets seen; `unitsPatch` leaves them alone
- [ ] 🟡 **0xa58: settings byte** — 2026 and 2027 = 7; 2025 and before = 0 — all 2018 on — Rodeo: writes — `headerForYear` sets 0 for exports up to 2025
- [ ] 🟠 **Rest of the settings block (page, display preferences, everything else to 0xa74)** — 2018 on — keeps — FORMAT §1 gives no field for it; only the units are read or written
- [ ] 🟡 **Page size, width then height (f64 at 0x190 and 0x198, inches)** — 2018 on — Rodeo: writes — blank drawings write A3 landscape (420 × 297 mm) or 17 × 11 in; FORMAT §1 places them at 0x94 + 0xfc; in 2016 files the same offset holds the units. Not read by the settings code
- [ ] 🟡 **Units before 2018 (three f64 and a u16 style, then an 8-bit name)** — 2013 (0x178), 2016 (0x190), 2017 — Rodeo: reads — told by their sizes (`unitsBySize`) because the name is in the application's language and can end a longer name it replaced; ASCII names (`asciiUnits`) as a fallback. Unknown units read as millimetres

### Snappy body and chunks

Code: `web/src/core/snappy.ts`, `web/src/core/container.ts`, `web/src/core/held.ts`

- [x] ✅ **Raw Snappy block codec** — §2 — Rodeo: reads, writes — no framing; the length is a little-endian varint; literals and copies; Rodeo's encoder is greedy with a 4-byte hash and a 64 KiB window
- [x] ✅ **Chunk framing: `[u32 LE compressed size][raw Snappy block]`** — §2 — Rodeo: reads, writes — each block decodes to at most 1 MiB (the last shorter); the size must end where the block does (`bad chunk` otherwise); the record stream round-trips byte for byte. Compressed bytes need not match Vectorworks'
- [ ] 🟠 **Held parts: 3D body sections 17 and 19 (Parasolid caches) and picture bytes (14)** — 2018 on — keeps — left in the file while it is open and put back on save (`held.ts`); their contents are not read here

### 2013 layout (narrow records)

Code: `web/src/core/legacy.ts`, `web/src/core/legacyDoc.ts`, `web/src/core/legacyShapes.ts`

- [ ] 🟡 **Uncompressed narrow body** — 2013 — Rodeo: reads — the body is the record stream itself; the sizes must land on the end of the file (`legacyStart`, `legacyStop`). Measured on one file of 8,602 records
- [ ] 🟡 **Narrow record header 0x28 bytes** — 2013 — Rodeo: reads, widens to the 0x50 header — size u32 +0x00, next mark u32 +0x04, aux pointer u32 +0x08, type +0x0d, name index +0x0e, flags +0x13, class +0x14, by-class +0x18, owner u32 +0x1a, ten bytes +0x1e copied across (meaning unknown). No GUID: one is made from the record's place. The byte at +0x0c and the 3 bytes at +0x10 (zero in all but 2 records) go to +0x18 and +0x1c
- [ ] 🟡 **2013 terminator** — 2013 — Rodeo: reads — body is a u32 (the parent's offset, 722 of 723), widened to u64
- [ ] 🟡 **2013 name table (55)** — 2013 — Rodeo: reads — count at body +0x08, 68-byte entries from +0x50 (u32 index, then a 64-byte slot: a length byte, Mac OS Roman, and whatever the slot held before); a table of any other size is searched for entries. 419 entries in the one file. Mac OS Roman is an assumption, confirmed only for a degree sign (0xa1)
- [ ] 🟡 **2013 class (94, 72 bytes to 188)** — 2013 — Rodeo: reads — colours (fill and pen, u16 each) at +0x2a to +0x30, line style +0x32, weight +0x36, pattern +0x38, opacities +0x3d and +0x3e, markers +0x40 and +0x4a, visibility i16 at +0x6e. No RenderWorks texture or text style in 2013 (both set to none)
- [ ] 🟡 **2013 layer (31, 764 bytes)** — 2013 — Rodeo: reads — visibility +0xdc, story +0xf8, scale +0xfc, view matrix +0x16c, origin +0x1b4, projection +0x1cc, render mode +0x1ce, elevation +0x200, kind +0x236, page +0x240, design name as a u8 length and Mac OS Roman at +0x9c, sheet title at +0x27c
- [ ] 🟡 **2013 class list (57)** — 2013 — Rodeo: reads, writes — converted as an empty list record; its classes are its children
- [ ] 🟡 **2013 palette (80)** — 2013 — Rodeo: reads — the first 1,536 bytes (256 RGB16 entries) copied as they are
- [ ] 🟡 **2013 font list (74, 262-byte entries)** — 2013 — Rodeo: reads — Mac OS Roman names converted to the 518-byte entries of 2018 on
- [ ] 🟡 **2013 record formats (47, 70-byte fields)** — 2013 — Rodeo: reads — converted to 136-byte fields, names to UTF-16
- [ ] ⬜ **Document header (33) and record data (48)** — 2013 — — — dropped on conversion; record data's 2013 layout is not decoded
- [ ] ⬜ **Textures (97), wall styles (127), preview images (119), worksheets (18)** — 2013 — — — left out with what they hold
- [ ] ⬜ **3D objects (extrude 24, sweep 34, multiple extrude 38, profile 42, solid 84, 3D bodies 111 to 114) and images (14)** — 2013 — — — left out with what they hold; their 2013 layouts not converted
- [ ] ⬜ **Hatches (66) and other types with no 2013 converter** — 2013 — — — `legacy.ts` keeps such a record with its 2013 body only when it holds records (`parent`), and drops it otherwise, so a 2013 hatch is not decoded; only aux 76, libraries 54 and 92 are kept as they are with no test

### 2016 layout (u64 sizes, 0x38 headers)

Code: `web/src/core/legacyMid.ts`, `web/src/core/legacy.ts`, `web/src/core/legacyDoc.ts`

- [ ] 🟡 **u64 records with a 0x38-byte header** — 2016 — Rodeo: reads — the 2018 header without its GUID (size +0x00, mark +0x08, aux +0x10, type +0x19, name +0x1a, class +0x20, by-class +0x24, owner +0x26, ten bytes +0x2e). A GUID is made (`guidOf`, FNV hash of the header and the record's place). Three files, 422 records; every mark 0x05792ca4 or 0; terminator 0x40 bytes with a u64 body
- [ ] 🟡 **Containers' two child pointers at body +0x38 (8 bytes each)** — 2016 — Rodeo: reads — narrowed to 2013's 4 bytes before conversion. Layers 732 bytes, groups 120, plug-in objects 268, symbol definitions 258, lists 54 and 57 at 72. A layer of another size refuses the file
- [ ] 🟡 **2016 class (76 bytes)** — 2016 — Rodeo: reads — 2013's 72 bytes and four more; visibility is at +0x46 or +0x4a, whichever holds −1 or 2 (none of the seven classes was hidden or grey, so the four extra bytes' place is not known)
- [ ] 🟡 **2016 name table, font list, record formats, palette** — 2016 — Rodeo: reads — the same layouts as 2013 (name table: count at +0x08, entries from +0x50, within 64 bytes each; 8-bit encoding unconfirmed: no byte past 0x7f in three files)
- [ ] 🟡 **Extrudes (240 bytes) and sweeps (272) in 2016** — 2016 — Rodeo: reads — come in as 3D with the 2018 material slot put in (`midDirect`); the three extrudes and one sweep of the files build solids of their 3D box's size
- [ ] 🟡 **Rectangles, ovals, arcs, rounded rectangles, texts, viewports in 2016** — 2016 — Rodeo: reads (only when the record fits 2013's layout) — not in any of the three files; a text is taken if its trailing UTF-16 characters read as text, a viewport if its layer and class list runs to the record's end; anything else is left out
- [ ] ⬜ **Solids (84, 302 bytes), 3D bodies, slabs and other 3D types in 2016** — 2016 — — — left out
- [ ] ⬜ **Hidden and grey classes, sheet layers, dimensions in 2016** — 2016 — — — not in any of the three files; their 2016 layouts are unmeasured, and dimensions keep only their attributes and plan box (§1.1)

### 2017 format (u64 sizes, 0x48 headers)

Code: `web/src/core/legacyLate.ts`, `web/src/core/legacy.ts`, `web/src/core/legacyDoc.ts`

- [ ] 🟡 **u64 records with a 0x48-byte header and terminator 0x50** — 2017 — Rodeo: reads — the 2018 header to the end of its GUID; the GUID is kept. Measured on one drawing a 2022 export made for 2017 (41,942 records); no file saved by 2017 seen. Error reports whose sizes fit this layout are not files read here
- [ ] 🟡 **Layer (742 bytes)** — 2017 — Rodeo: reads — name as a u8 length and 8-bit text in a 52-byte slot at +0x7c; sheet title in a 128-byte slot at +0x266; both converted to UTF-16 after the fixed part (2018 layout)
- [ ] 🟡 **Name table, font list, record formats, layers' names** — 2017 — Rodeo: reads — 68-byte entries as in 2013 (172 of 180 names equal the 2021 file's under the same index; the other 8 are plug-in names an export doesn't keep); font entries as 2013's; record format fields 70 bytes with the value offset kept as it is (it counts into the record data, which is not laid out the same)
- [ ] 🟡 **Line types (96, 18 bytes) and the dash table (30, 324-byte entries)** — 2017 — Rodeo: reads — dashes come from the entry with the line type's name: 90 bytes of dashes (`01`, a count byte, up to 11 f64) at the start of each entry, the name in a slot at +260; the 2018 line type is 274 bytes
- [ ] 🟡 **Symbol definitions (16, 258 bytes) and plug-in objects (86, 272 bytes)** — 2017 — Rodeo: reads — the material slot put in, and four bytes (`01 00 01 00`) at the end of a symbol definition or before a plug-in object's last four bytes (266 and 280 once converted)
- [ ] ⬜ **Record data (48), slab and wall components and styles (69, 102, 107, 127), profile caches (42), a type 128, images (14), worksheets (18), multiple extrudes (38), textures (97)** — 2017 — — — left out with what they hold; their 2017 layouts are not worked out

### 2018 and 2019 (uncompressed, 0x48 headers, UTF-16 text)

Code: `web/src/core/legacyEarly.ts`, `web/src/core/legacy.ts`

- [ ] 🟡 **Told from 2017 by the name table** — 2018–19 — Rodeo: reads — a 0x48-header body whose name table is a UTF-16 index list (`earlyNames`) is 2018 or 2019; a 2017 table is 8-bit entries in fixed slots. Four 2022 exports made for 2018 and two 2019 saves measured (243,964 records paired by GUID for the first)
- [ ] 🟡 **Name table as an index list (12-byte entries, then names as u32 length and UTF-16)** — 2018–19 — Rodeo: reads, writes (rewritten in the 2018 layout) — every name equal to the 2022 file's under the same index in the pairs
- [ ] 🟡 **Dash table (30, 268-byte entries, UTF-16 names after them)** — 2018–19 — Rodeo: reads — read into the line types, as 2017's
- [ ] 🟡 **Text point sizes** — 2018–19 — Rodeo: reads — u16 point sizes per style run (26-byte block) become two f64 (12 bytes more a run); 2022 keeps them unrounded (7.08 for 7), so the 2018 value is rounded
- [ ] 🟡 **Hatch line count and ground colour** — 2018–19 — Rodeo: reads — body +0x04 holds the line count and +0x06 the ground colour; the 2018 layout has them the other way round (`hatchBody` swaps them)
- [ ] ⬜ **Record data (48), slab and wall components and styles (69, 102, 107, 127), profile caches (42), type 30 and 96 outside the dash table, a type 128** — 2018–19 — — — left out with what they hold

### Saving for an older year (§1.5)

Code: `web/src/core/yearExport.ts`, `web/src/core/yearExport.check.ts`

- [ ] 🟡 **Header of an export** — 2023 to 2026 — Rodeo: writes — 0x0e becomes `VectorWorks <format>`, 0x36 the year's format number, `BUILD` zeroed (0x60 to 0x8f), 0xa58 set to 0 for 2025 and before. Matches Vectorworks' own exports record for record on rosetta, but not opened in Vectorworks
- [ ] 🟡 **Years written** — 2023, 2024, 2025, 2026 (`VWX_EXPORT_YEARS`) — Rodeo: writes — 2022 and before are not written (no 2027 drawing measured against them); 2020 has no format number on file
- [ ] 🟡 **Layers (31), the year steps** — 2023–26 — Rodeo: writes — 2 zero bytes at +0x1ce (to 2025), 18 at +0x1ac (to 2024). Layer records that do not fit the year above are left as they are and counted in the notes
- [ ] 🟡 **View settings (43)** — 2023–26 — Rodeo: writes — u32 (7) at +0xfa removed (to 2025); 18 zero bytes at +0xe0 (to 2024)
- [ ] 🟡 **Components (69)** — 2023–26 — Rodeo: writes — 296-byte blocks become 294 (to 2025), and each block loses the u16 component number at +0x80; the count written again after the last block is removed
- [ ] 🟡 **Viewports (122)** — 2023–26 — Rodeo: writes — 6 bytes at +0xe0 (to 2025), 18 zero bytes at +0x27c (to 2024), 4 zero bytes at +0x2e8 before the layer and class list (to 2023); hidden layers' entries dropped from the list
- [ ] 🟡 **Style settings (102, 107, 127)** — 2023–26 — Rodeo: writes — 4 zero bytes at +0x28 (to 2026), the u8 at +0x2e a u16 holding the opposite (to 2025), the u16 at +0x30 and the second closure name removed (to 2023)
- [ ] 🟡 **Symbol definitions (16) and plug-in objects (86)** — 2023–26 — Rodeo: writes — the last 18 bytes reordered (to 2026); A and D removed and 10 zero bytes added (to 2025); B a u32 (to 2023). Plug-in objects: the fields move to +0x127 after seven flag bytes at +0x118 and 8 zero bytes; a fourth flag byte is present in 2024 and 2025 (measured in demo saves; that 2026 drops it again is assumed). All 47 demo plug-in objects had their flags zero at each step
- [ ] ⬜ **Walls (68) and materials (19)** — 2023–26 — keeps — left in the 2027 layout in exports (the export says how many); walls hold a style's settings and 611-byte blocks that lose bytes on the way to 2023; what Vectorworks does with them is not known
- [ ] ⬜ **Records Vectorworks adds on export** — 2023–26 — — — 14 record formats named `[HVAC]-…`, `[Security]-…`, `[Privacy]-…`, `[Preservation]-…` with 42 records (48), 8 aux records and a type 128; tagged dictionaries (`TDcc`, `modl`, `rdxo`, `vpdn`) with cached boxes; a document pointer table (33) whose count follows the session. Rodeo does not add them, and a file without them reads the same
- [ ] ⬜ **Session bytes (not compared)** — 2023–26 — — — the pointers at +0x3c and +0x44 of every drawn object, layer, list and resource; the state byte at +0x05; a layer's cached box, state bits and saved-view tail; a 3D body's u16 at +0x0a. They differ between Vectorworks' own saves of one drawing, so no rule can check them

### Record stream and record header (§2)

Code: `web/src/core/records.ts`, `web/src/core/container.ts`, `web/src/core/legacy.ts`, `web/src/core/blank.ts`

- [x] ✅ **+0x00 u64: record size, including the header** — §2 — Rodeo: reads, writes — the stream is records end to end with no gaps (56,923 in the sample); `joinRecords` sets it
- [x] ✅ **+0x08 u64: next-sibling mark** — §2 — Rodeo: reads, writes — 0 for the last of a list, otherwise 0x05792ca4; a terminator carries 0 and the item before it keeps the mark
- [ ] 🟡 **+0x10 u64: aux-list pointer** — §2 — Rodeo: reads, writes — non-zero exactly when the record has aux records, and unique; clones take a fresh value; what the value points to is not known (FORMAT says likely)
- [ ] 🟠 **+0x18 u8 and +0x1c 3 bytes** — §2 — keeps — **+0x18** is non-zero only on type 0 terminators, in every year (in the 354 public files that hold their own records: 4,105 of 4,299 terminators in 2021, 166 of 184 in 2022, 2,268 of 3,131 in 2023, 22 in 2024, 13 in 2025, 2,782 in 2026 and 3,161 in 2027), and also on 14 and 11 type-76 records in 2024 and 2025. It differs between terminators of one file, so it is not a per-object value; what it counts is not known. **+0x1c** (three bytes, +0x1c to +0x1e) is zero on every record of the public files but two kinds: solids (84) and plug-in objects (86) hold 0x080000 (the byte at +0x1e is 0x08) in 2021 (one file), 2023 (three and five files), 2026 (two and one) and 2027 (six and six). So the 2013 three bytes do not carry over, and this is not "zero everywhere" as earlier notes said. What the 0x08 means is not known; not tied to an object state yet
- [x] ✅ **+0x19 u8: object type** — §2 — Rodeo: reads — `TYPE_NAMES` names the types Rodeo meets (the names are on the objects page); unknown values read as `type-n`
- [x] ✅ **+0x1a u16: name index** — §2 — Rodeo: reads, writes — into the name table (§3); 0 for unnamed
- [ ] 🟡 **+0x1f u8: flags** — §2 — Rodeo: reads, copies on clone — **not one value per type**: in each year's files several values occur within one type (the 2027 sources have more than one for 24 record types, the 2023 saves for 22, the 2026 files for 30). Lines (2) are 0x41 on 15,964 of 16,031 records in the 2023 saves and 0x40 or 0x48 on the rest. The common values are 0x00 (type 0 terminators, and type 116 in some files), 0x40 (containers, styles and classes), 0x41 (drawn objects and their lists), 0x48, and 0xc0 on the palette (type 80). Exports keep the value on the paired records of a 2027 source and its 2023 save (lines 15,981 of 15,981, terminators 3,111 of 3,112), except a few records of types 3, 5, 15, 17, 24, 95 and 124 (2 to 6 each), and the palette, where type 80 goes from 0xc0 to 0x40 on all 139 records. No public file pairs a changed lock, hidden or class state with an unchanged one (see Next 7). The bits' meaning is not known
- [x] ✅ **+0x20 u32: class index** — §2 — Rodeo: reads, writes — into the name table (classes are in the name table, §3)
- [ ] 🟡 **+0x24 u16: by-class flags** — §2 — Rodeo: reads — which attributes come from the class (§6); the bits in use are on the Classes line below. Bits 2, 7, 8 and 10 are not drawn; 0xffff sets all (confirmed on 2023 and 2026)
- [x] ✅ **+0x26 u64: owner pointer** — §2 — Rodeo: reads, writes — the address of the parent at save time, shared by siblings; the tree is rebuilt from it (`buildTree`)
- [x] ✅ **+0x38: 16-byte GUID** — §2 — Rodeo: reads, writes — little-endian first three groups; new records take a version-4 GUID. Records from 2013 to 2016 have none and get one made in the reader
- [ ] 🟡 **+0x2e: first of the 10 bytes copied from the 2013 header** — 2013 on — keeps — **0x20** on 3D bodies: solids (84) of walls, slabs, columns and roofs, extrudes (24), meshes (40), and types 5 and 71 in a few files. Every nonzero value seen in the public files is 0x20 (177 records); zero on every other type, and in every 2022, 2024 and 2025 file. Exports keep it (equal on every paired record of each 2027 source against its 2022 to 2026 saves, and 3,112 of 3,112 terminators and 15,981 of 15,981 lines against the 2023 saves). The other nine bytes are not looked at. What the 0x20 marks is not known; it is on the 3D body of an object, not on every solid (the 2027 sources hold it on 30 records in the cases `building.*`, `landscape.hardscape.single`, `plugin.combined.09` and `resource.*_style.named`)
- [ ] 🟠 **+0x48: 8 bytes after the GUID** — §2 — keeps — **most likely a saved memory address**, like the owner (+0x26) and aux (+0x10) pointers. Non-zero in some files of every year but 2023 and 2025: 2021 (1 of 2 files), 2022 (2 of 6), 2024 (2 of 6), 2026 (6 of 10; 19,664 records, bedlam among them) and in all 187 2027 files; zero in every 2023 and 2025 file. Where set, the values sit in the same heap range as the file's own owner and aux pointers (bedlam: owners 0x20588348a10 to 0x208bba30240, +0x48 0x20593dc9d40 to 0x208bbc87730; the 2027 hidden-layer source: owners to 0x60001f9d4d00, +0x48 0x60000a3b8320) and differ from record to record. It is **not object state**: in the 2026 bedlam file 100% of the records on a hidden layer and 98% of those on a visible one have it set; in the 2027 hidden-layer source 0% and 6%. Exports drop it on most types (2027 source against its 2023 save: 15,912 of 15,981 lines, 688 of 723 type 11, 553 of 624 type 5, 300 of 305 type 15), but never on types 47, 91, 94, 119 or 123. So the "2027 only" reading was wrong: it is set by the saver, per file. Whether a saved address is its meaning is likely, not proven; no Vectorworks-written pair with a changed state has been found
- [x] ✅ **Tree rebuild from owner pointers (`buildTree`)** — §2 — Rodeo: reads — pre-order: a parent, its aux records, its children, then a type-0 terminator. Reproduces the 56,923-record sample's tree
- [ ] 🟡 **Writing a new record by cloning a template** — §2 — Rodeo: writes — copy a same-type record with its aux children, a new GUID, fresh +0x10 values, the parent's child-list owner, and a fresh owner for each container inside. Works in openvwx and the TypeScript reader; not opened in Vectorworks
- [ ] 🟡 **Terminator (type 0)** — §2 — Rodeo: reads, writes — 0x58 bytes in new drawings (`blank.ts`); the u64 at +0x50 is not understood and is written as zero (FORMAT §8: close to but not equal to a stream offset)
- [ ] 🟡 **Top-level order: document data, then the layer list** — §2 — Rodeo: reads, writes — root data: aux 76, header 33, name table 55, symbol library 54, class list 57, the rest, palette 80 last; then layers 31 in stacking order, each with its records, and a terminator

### Header words and record-header bytes by year (swept 2026-12-06)

Read from the bytes of each file (the header from the file itself, the records from the decompressed stream). The 2018 Ladybug drawings are left out of the record columns: the reader converts a 2018 file to the 2018+ layout, so its records are not the file's own.

| group (files) | format at 0x36 | 0x8f | +0x1c | +0x2e non-zero on | +0x48 non-zero on | +0x18 non-zero on |
|---|---:|---|---|---|---|---|
| rosetta 2027 sources, `VW32.1.0` (187) | 232 | 0x23 in 133, 0x28 in 27, 0x26 in 13, 0x27 in 11, 0x24 in 2, 0x29 in 1 | 0 | types 84, 24, 5, 40 | most types (0x10 to 0xf0 in steps of 0x10): 31, 11, 2, 5, 21, 86, 24, 84, 17, walls (68), 69 and others | type 0 only |
| rosetta 2023 saves, `VectorWorks 217` (139) | 217 | 0 in all | 0 | types 84, 24, 5 | none | type 0 only |
| rosetta 2026 saves (4 cases) | 228 | 0 | 0 | none | none | type 0 only |
| rosetta 2025 saves (4 cases) | 223 | 0 | 0 | none | none | type 0 only |
| rosetta 2024 saves (4 cases) | 220 | 0 | 0 | none | none | type 0 only |
| rosetta 2022 saves (4 cases) | 214 | 0 | 0 | none | none | type 0 only |
| Ladybug 2022 drawings (3) | 214 | 0x95 in 2, 0x02 in 1 | 0 | none | types 2, 5, 6, 10, 21, 31, 86 | type 0 only |

Per-value notes:

- **+0x58 and +0x5c** differ in nearly every file (the 2027 sources alone have about 90 distinct values of each). For six files neither equals the file's length (0x54), its stream length or its record count. Still unknown.
- **0x8f** is zero in every save from 2018 to 2026 and in the rosetta 2022 saves; the 2027 sources, and the 2022 Ladybug drawings, have it set. It is the byte before the settings block's count, so it is probably tied to the settings, not the year.
- **+0x1c** is zero except on solids (84) and plug-in objects (86), which hold 0x080000 (byte +0x1e = 0x08) in 2021, 2023, 2026 and 2027 files (2026-12-07 public sweep, below).
- **+0x18** is non-zero only on type 0 terminators (and 14 and 11 type-76 records in 2024 and 2025 files), in every year.
- **+0x2e** is 0x20 on solids, extrudes, meshes and a few others (types 84, 24, 40, 5, 71), and zero on every other record of the public files.
- **+0x48** is a saved memory address where the saver wrote one: set in some files of 2021, 2022, 2024, 2026 and in all 2027 files, zero in every 2023 and 2025 file. Not object state (see the ledger line).
- **+0x1f** flags are not one value per type: several values occur within a type in every year (table below). The bits' meanings are not known.

**By saved year, public files only (swept 2026-12-07 against `d27b2016`).** Each file counted once by hash; the year is from its version string, or from the format number at 0x36 for exports, which name only "VectorWorks <format>". Files read by their own 0x50-byte records; converted files (2016 x3, 2017 x1, 2018 x2) and the 2008 file and an empty file are left out.

| saved year | files | records | +0x2e non-zero (types) | +0x48 non-zero | types with more than one +0x1f value |
|---|---:|---:|---|---|---:|
| 2021 | 2 | 42,753 | 11 (71, 84) | 47 in 1 file | 21 |
| 2022 | 6 | 2,357 | 0 | 153 in 2 files | 6 |
| 2023 | 139 | 81,096 | 24 (5, 24, 84) | 0 | 22 |
| 2024 | 6 | 987 | 0 | 33 in 2 files | 4 |
| 2025 | 4 | 713 | 0 | 0 | 1 |
| 2026 | 10 | 42,548 | 112 (84) | 19,664 in 6 files | 30 |
| 2027 | 187 | 84,435 | 30 (5, 24, 40, 84) | 23,337 in all 187 files | 24 |

The type-by-type tallies (per year, record type, flags, +0x1c, +0x2e and +0x48 values) were made from the public files and are summed up above.

### Name table (type 55)

Code: `web/src/core/names.ts`, `web/src/core/legacyDoc.ts`, `web/src/core/legacyEarly.ts`

- [x] ✅ **2018-on table: u32 count at +0x58, then `u32 index, u32 byte length, UTF-16 name`** — §3 — Rodeo: reads, writes — `readNameTable` / `writeNameTable`; holds classes, symbols, record formats, line types, hatches; 235 entries in the sample
- [ ] 🟡 **Names unique across the table** — §3 — Rodeo: writes — rename, clear and new names take a fresh index when the old one is shared (`names.ts` rules, FORMAT §3)
- [ ] 🟠 **Layer name indices not in the table** — §3 — reads — layers' name indices (334, 183 in the sample) have no entry: layer names are stored inline (§5); the index space is shared; why the entries are absent is not known
- [ ] 🟡 **Index for a new name** — §3 — writes — an index above the highest used anywhere in the file (2092 in the sample; the table's own maximum 1811). Whether Vectorworks caches a count or a maximum is not known
- [ ] 🟡 **Table in 2013, 2016 and 2017 files** — 2013–17 — reads — 68-byte entries (see the 2013, 2016 and 2017 areas); Mac OS Roman in 2013 files
- [ ] 🟡 **Table in 2018 and 2019 files** — 2018–19 — reads — index list, then names (see the 2018–19 area)

### Layers (31) and the layer list

Code: `web/src/core/layerView.ts`, `web/src/core/stories.ts`, `web/src/core/blank.ts`, `web/src/core/legacyDoc.ts`, `web/src/core/legacyLate.ts`

- [ ] 🟡 **+0xd8: i16 visibility** — §5 — Rodeo: reads — 0 visible, −1 hidden, 2 grayed (likely; no other values seen)
- [x] ✅ **+0xf4: u16 name index of the design layer's story** — §5 — Rodeo: reads, writes — a type-76 `YRTS` record of that name; 0 for none; every floor's layers name theirs in the 2023 and 2026 demos
- [x] ✅ **+0xf8: f64 scale denominator** — §5 — Rodeo: reads, writes — 48, 100, 50, 200 for design layers; 1 for sheet layers
- [ ] 🟠 **+0x14c: 3 × f64** — §5 — keeps — varies per layer; "extent?" in FORMAT. Public rosetta layers (1,156 across the 2022 to 2027 files) hold no rule yet: in 618 the first and third values have the same magnitude, in the rest they don't; the 2023 saves' values look like (16500, −13500, 16500) and the 2027 sources' like (−4310, −3040, 4310) mm. Not tied to the objects on the layer yet 2026-12-07: on the sheet-style layers (viewports, sheets, the planar cases) the first and third values are equal and opposite and the middle is 0.70569 of the first; the triple scales with the layer's scale (the 2027 sheet layer holds −86.236, −60.856, 86.236 at 1:1 and −4311.777, −3042.790, 4311.777 at 1:50, a factor of 50 exactly; the 2023 sheet's 1:1 layer holds −10.533, −7.433, 10.533). The 2023 design layers hold asymmetric triples (3.733, −6.779, 58.017), so it is not a plain sheet size; not tied to the page or the objects yet
- [ ] 🟡 **+0x168: 3 × 3 f64 view matrix M** — §5 — Rodeo: reads, writes — columns are the screen's right, up and toward-the-viewer directions in the model (`layerView.ts`); the identity in Top/Plan; orthonormal in every layer seen (likely)
- [ ] 🟡 **+0x1b0: f64 × 3 view origin t, mm** — §5 — Rodeo: reads, writes — −M·t is a perspective view's eye, or the point an orthogonal view is centred on; 0 in Top/Plan (likely)
- [ ] 🟡 **+0x1c8: u8 projection** — §5 — Rodeo: reads, writes — 6 Top/Plan (every sheet layer), 0 orthogonal, 1 perspective (likely)
- [ ] 🟡 **+0x1ca: u8 render mode** — §5 — Rodeo: reads, writes — 0 wireframe (always in Top/Plan), 11 OpenGL; 6 (hidden line) and 7 (dashed hidden line) as Vectorworks' scripting numbers them, not seen in the files (likely). Public check 2026-12-06: 0 in all 1,156 layers of the rosetta 2022 to 2027 files (every one projection 6, Top/Plan); 6, 7 and 11 are not in the public corpus at all
- [x] ✅ **+0x1fc: f64 elevation of a design layer, mm** — §5 — Rodeo: reads, writes — confirmed; +0x20e in 2025 and 2026 files. Objects are saved at their heights in the model, the elevation already in them
- [x] ✅ **+0x23c: u8 layer kind** — §5 — Rodeo: reads, writes — 1 design, 2 sheet, 3 viewport annotations and the top-level copies of a referenced file's layers. Moves by 18 bytes in 2025 files and 16 in 2026 (blank drawings: kind at +0x24c); openvwx finds the shift per record
- [ ] 🟡 **+0x246: f64 × 2 sheet page, inches** — §5 — Rodeo: reads — width then height, moving with the kind byte; every demo sheet holds 36 × 24 in; a design layer holds none (likely). Page centred on the sheet's origin
- [x] ✅ **Name: `u32 len + UTF-16` (+0x292 in 2023; design layers' name, or the sheet number)** — §5 — Rodeo: reads, writes — renaming changes the record's length; only its size field is updated
- [x] ✅ **Sheet title: `u32 len + UTF-16`, after the name** — §5 — Rodeo: reads, writes — empty for design layers
- [ ] 🟠 **Layer trailer (u32 at the end)** — §5 — keeps
- [ ] 🟡 **Layer list order** — §2, §5 — Rodeo: reads, writes — layers are in stacking order; each layer and everything under it is a contiguous run, so reordering permutes runs (`reorderLayers` in `web/src/core/edit.ts`; openvwx's `reorder_layers` does the same)
- [ ] 🟡 **Saved view of a layer (projection, render mode, camera)** — §5 — Rodeo: reads, writes — every 3D view in the 2023 to 2026 demos (perspectives at eye height, an isometric, elevations); not checked in Vectorworks

### Stories (76, `YRTS` and `LRTS`) (§5.1)

Code: `web/src/core/stories.ts`, `web/src/core/blank.ts`

- [ ] 🟡 **`LRTS` list record (76, 84 bytes: header and tag)** — 2023–26 — Rodeo: reads, writes — under the class list's root; its children are the story records by owner, the last with a 0 mark; an empty list has 0 at +0x10. Blank drawings write it empty
- [ ] 🟡 **Story (`YRTS` at +0x50; node kind 0x1100)** — 2023–26 — Rodeo: reads, writes — suffix (string), elevation (f64, mm); the name is the record's name index
- [ ] 🟡 **Levels node (kind 2)** — 2023–26 — Rodeo: reads, writes — a count, then one child per level in order
- [ ] 🟡 **Level fields [0] to [3]** — 2023–26 — Rodeo: reads, writes — [0] type (`Finish Floor`, `Top of Slab`…), [1] elevation above the story (f64), [2] the design layer at the level ("" for none), [3] id (u32, unique within one story, not across stories)
- [ ] 🟠 **Level fields [4] and [5] (u32)** — 2023–26 — keeps — 1 and 209 on slab and footing levels in 2023, 1 and 0 in 2026, 0 and 0 on the others; not decoded. A new level takes 0 and 0. Public check 2026-12-06: no file of the 346 public `.vwx` files holds a story (`YRTS`) record, so these can't be measured from public files (the demo stories are a private sample and are not used here)
- [ ] 🟠 **Bytes after the story tree** — 2023–26 — keeps — stale copies of level nodes (95 or 105 bytes in three of five stories); kept as they are; the tree writes back byte for byte in all 20 demo stories
- [ ] 🟡 **Story node fields and deletion rule** — 2023–26 — Rodeo: writes — deleting or renaming a story is refused: 34 other records name it as text, and data visualisations test it by name (FORMAT §5.1)

### Classes (94) and the class list (57) (§6)

Code: `web/src/core/attrs.ts`, `web/src/core/legacyDoc.ts`, `web/src/core/legacyMid.ts`, `web/src/core/blank.ts`

- [x] ✅ **+0x1a: name index** — §6 — Rodeo: reads, writes — into the name table
- [ ] 🟡 **+0x52 and +0x54: fill foreground and background (u16)** — §6 — Rodeo: reads, writes — colour indices (likely)
- [x] ✅ **+0x56 and +0x58: pen foreground and background (u16)** — §6 — Rodeo: reads, writes — confirmed: grid lines take the Grid class's teal
- [x] ✅ **+0x5a: i32 line style** — §6 — Rodeo: reads, writes — 0 none, 2 solid, −n a line type; confirmed
- [x] ✅ **+0x5e: u8 line weight, mils** — §6 — Rodeo: reads, writes — confirmed
- [ ] 🟡 **+0x60: fill pattern** — §6 — Rodeo: reads, writes — likely (the attribute bits in `attrs.ts`)
- [ ] 🟡 **+0x65 and +0x66: fill and pen opacity (u8)** — §6 — Rodeo: reads, writes — likely
- [ ] 🟡 **+0xb6: i16 visibility** — §6 — Rodeo: reads, writes — 0 visible, −1 hidden, 2 grayed (likely; both candidate places for 2016 classes are listed below)
- [x] ✅ **+0x9e: i32 RenderWorks texture name index** — §6 — Rodeo: reads, writes — 0 none; a type-97 name index; used by objects set to "by class"; confirmed on 2023 and 2026
- [ ] 🟡 **+0xb8: i32 text style name index (type 109; 0 none)** — §6 — Rodeo: reads, writes — likely: 7 of 139 classes in the 2023 demo name one; texts with −2 are in such a class
- [ ] 🟠 **+0x68 and +0x72: start and end line markers (10 bytes each, the type-125 layout)** — §6 — keeps — every class in the 2023 demo has them hidden; markers by class have no known by-class bit. Bytes +1, +5 and +6 of a marker are not known (§8)
- [ ] 🟡 **By-class flags (bits in the object's +0x24)** — §6 — Rodeo: reads (drawing) — bit 3 (0x8) line weight; bit 4 (0x10) pen colours; bit 5 (0x20) line style; bit 6 (0x40) fill, pattern and both colours; bit 9 (0x200) fill and pen opacity. Setting an attribute clears its bit. Bits 2, 7, 8 and 10 are not drawn (probably markers, drop shadow, text style)
- [ ] 🟡 **Visibility of containers** — §6 — Rodeo: reads (drawing) — a hidden or grey plug-in, symbol or viewport class hides or greys everything inside it; groups (11) and walls (68) keep to their own classes; a None-class object goes by its container alone
- [ ] 🟡 **A viewport's class list** — §6, §7 — Rodeo: reads (drawing) — governs which classes it shows from its design layers; what a viewport's list flags mean is not known (§8)
- [ ] 🟡 **Class list (57) and classes as its children** — §2, §6 — Rodeo: reads, writes — classes, record formats and the story list are children of the list; the list is the container of every class
- [ ] 🟡 **Class visibility in 2016 files (two candidate places)** — 2016 — Rodeo: reads — whichever of +0x46 and +0x4a holds −1 or 2 (see the 2016 area)
- [ ] 🟡 **Class None (index 2, 188 bytes)** — 2018 on — Rodeo: writes — the class new objects take (`blank.ts`). Rodeo's own blank gave it a solid black 0.254 mm pen and no fill; since 2026-12-06 new drawings take rosetta's blank, whose None class is Vectorworks' own, and an object filled by class comes out solid white, as in Vectorworks

### Colour table, palette and font list

Code: `web/src/core/attrs.ts`, `web/src/core/blank.ts`, `web/src/core/fonts.ts`, `web/src/core/legacyDoc.ts`

- [ ] 🟡 **Colour table (aux 76, tagged `TDMD` with `NDCD`, a root record)** — 2018 on — Rodeo: reads (all ten sections, `vwxMeasure.ts`), writes (`blank.ts`) — the directory at +0x5a (u16 count 10) and +0x60 (u16 id, u32 offset from +0x60); each section u16 element type (8 = 4-byte, 1 = byte), u32 count, data. Measured on all 346 public files (342 rosetta files and 4 Ladybug drawings; each has the table): **section 1** (u32) the slots in use: 1,236 in a default palette, 1,237 to 1,261 in files that added colours; it equals the number of slots with a name length above 0. **Sections 2 to 5** C, M, Y and K float32, one per slot; 1,250 slots, grown by 32 when full (1,282 in 4 files). Slots 0 to 255 are the classic palette; slot 0 is 0,0,0,0 and slot 255 is 0,0,0,1, and 256 is 0,0,0,0 (white) and 257 is 0,0,0,1 (black) in C, M, Y, K. **Section 6** one byte per slot: 1 on 256 and 257 in every file, and on the slots a drawing adds past 1,235 (27 files; 148 such slots, all unnamed); 0 otherwise. **Section 7** u32 offset of each slot's name in the pool (section 10); **section 8** u32 length of the name with its 2-byte terminator (0 for a free slot, 2 for an unnamed one). **Section 9** (u32) the pool bytes in use: the end of the last name in every file (2,500 in a default palette, 2,554 at most). **Section 10** the UTF-16LE name pool, 2,594 bytes in all 346 files (the pool was never grown in the corpus). Open: what a flag on a slot past 257 means, and about 16 slots per file (5,536 in all) that carry the name "1" (`"1\0"`, 4 bytes) with no known reason
- [ ] 🟡 **Palette (80, 256 RGB16 entries after a 0x50-byte header)** — all — Rodeo: reads, writes — indices below 256 use it; 2013 files' copied as they are (1,536 bytes). Public check 2026-12-06: the 1,536-byte body has the same layout in the 2018, 2022 and 2023 files (6 bytes per slot, R, G, B as u16). The 2018 to 2022 difference is the drawing's colours, not the year: the Ladybug 2018 drawings (Mac and Windows) hold changed colours in slots 2 to 7 and 9 (slot 2 is f0f0 9393 9393 in RGB16 on Windows, not the default 0000 ffff ffff), while the 2022 Ladybug drawing and 133 of 139 2023 saves hold the default palette. Six 2023 saves change slots 2 to 4 (`building.door.free`, `building.window.free`, `building.wall.with_door_window`, `plugin.combined.12` and `13`, `building.site_model.points`). The record's 0x50-byte header is not measured
- [x] ✅ **Font list (74): u16 count at +0x50, 518-byte entries from +0x52** — 2018 on — Rodeo: reads, writes — each entry u16 0 at +0, u16 font id at +2, the name in UTF-16 (NUL-terminated, in a fixed field of 510 bytes), a u16 at +514, u8 1 at +516 and a last u8 at +517. A text names its font by its place in this list, not by the id (`fonts.ts`). Checked on 344 entries of the public files (Arial, Meiryo UI, Helvetica Neue, Osaka; 2018 to 2027): +516 is 1 in every entry; +514 and +517 are 0 in every entry but one (a 2022 Ladybug drawing's Meiryo UI entry, where they and the bytes after the name hold stale 8-byte pointers from the program's memory): padding that the file keeps, not a field
- [x] ✅ **Font list entry's u16 (+514) and last u8 (+517)** — 2018 on — keeps — zero in 343 of 344 public entries, and the one exception holds stale memory (see the font list line): padding, not a field; read and written as they are

### Document-level resources

Code: `web/src/core/resources.ts`, `web/src/core/builtins.ts`, `web/src/core/params.ts`, `web/src/core/textureShaders.ts`, `web/src/core/names.ts`

- [ ] 🟠 **Symbol library (54) and symbol folders (92)** — 2018 on — Rodeo: reads (names, folder by `folderOf`) — a library's folders hold definitions; the other contents are not read here
- [ ] 🟡 **Symbol definitions (16)** — 2013 on — Rodeo: reads, writes — the body changes by year: 250 in 2013, 258 in 2016 and 2017 (as read; 266 once converted), 266 in a 2021 file, 292 in 2026, 294 in 2025, 290 in 2023 (FORMAT §1.1 to §1.5; 2022 saves have 90 bytes more than 2018 and 2019 do, §1.4, and both shapes are read). Its seven aux records (insertion options, thumbnails?) are not understood (§8)
- [ ] 🟡 **Hatches (66, 0x58 bytes and up)** — 2018 on — Rodeo: reads, writes — flags +0x51 (bit 0: sized on the page, not the world); background colour u16 +0x54; line count u16 +0x56; 60-byte lines from +0x58: base point, period vector and offset as (y, x) f64 in inches, dash fraction; each line's colour u16 at +0x38 and pen weight u8 at +0x3a of the line. Previews are children (256 and 64 pixels). Other flags unknown (gypsum sets 0x80, world-sized library hatches 0x08); what the axis length means is open
- [ ] 🟡 **Tiles (108)** — 2018 on — Rodeo: reads — a motif (a type-11 child group in mm) repeats along two vectors stored (y, x) at +0x5a and +0x6a; one tile in the demos, so an unaligned repeat is not checked
- [ ] 🟡 **Gradients (120)** — 2018 on — Rodeo: reads, writes — u16 stop count at +0x52, then 24-byte stops from +0x54: f64 position (0 to 1), f64 midpoint (where the blend to the next stop is half way, as a fraction of the gap), u16 red, green, blue (0 to 255), u16 opacity (0 to 100); two preview children (256 and 64 pixels)
- [ ] 🟡 **Text styles (109)** — 2018 on — Rodeo: reads, writes — u16 font (its place in the font list) at +0x52, f64 size in inches at +0x58, u8 vertical alignment at +0x62 and horizontal at +0x63; +0x56, +0x57, +0x60 and +0x64 not known; 110 bytes in every demo. Public check 2026-12-06: the only text style in the 346 public files is `resource.text_style.applied` (the 2027 source and its 2023 save, byte-identical: font 0, size 1/6 inch, +0x56 1, +0x57 1, +0x60 0, +0x64 1), so the four bytes can't be compared across styles yet
- [ ] 🟡 **Textures (97)** — 2018 on — Rodeo: reads; writes (`imageTexture`, `colorTexture`) — the size is an f64 at +0x5a, in inches (a "24x24 tile" reads 24); each shader is a type-48 child; an image shader holds its image in a type-93 child as a type-119 preview; a mask shader ("Transparency") cuts the image out. Texture 0 is none, −1 the class
- [ ] 🟡 **Texture shaders (48 records, named by their record format)** — 2018 on — Rodeo: reads, writes — families 1 colour, 2 reflectivity, 3 transparency, 4 bump, 8 preview and shadow options; first three fields Family, Prototype, Version; the rest through the format. Plain colour, image colour and options formats are built in; field types 1, 2, 3 and 7 known (`textureShaders.ts`)
- [ ] 🟡 **Shader format list (76 tagged `TMFH`)** — 2018 on — Rodeo: reads, writes — names where a texture shader's formats are; `NNA`-prefixed format names
- [ ] 🟡 **Previews (119)** — 2018 on — Rodeo: reads, writes — width and height u32 at +0x7c and +0x80; a QuickTime image description from +0x94 (its size, codec `png ` or `jpeg` stored backwards, the image size again at +0xb4 and +0xb6, the image's length at +0xc0, the compressor name at +0xc6, depth at +0xe6 (32, 24, or 8), colour table id at +0xe8); an 8-bit image adds a 0x808-byte colour table; the image starts at +0xea (or +0xfa with the gama atom)
- [ ] 🟡 **Line types (96, 354 bytes in a new drawing)** — 2018 on — Rodeo: reads, writes — dash count u8 at +0x61, up to 11 f64 dash and gap values from +0x62, f64 −1 at +0x58, u8 1 at +0x60, 168 bytes from +0xba zero in the template (a later edit can leave a first dash repeated there: FORMAT §4.2)
- [ ] 🟡 **Record formats (47)** — 2018 on — Rodeo: reads, writes — u16 field count at +0x50, u16 flags at +0x5a (bit 0: a plug-in's parameters), fields of 136 bytes from +0x60: u16 type, u16 value offset, u16 (0 in demos), u16 number format, UTF-16 name. Field types seen: popups 8, x and y coordinates 10 and 11, static text 14, classes 18; the rest not known (`params.ts`)
- [ ] 🟡 **Record data (48)** — 2018 on — Rodeo: reads, writes — u16 name index of its format at +0x50, n field count at +0x54, n bytes (one per field) at +0x56, then the values at each field's offset: text as u32 length and u32 offset into a string pool, reals as f64 with two spare bytes. Stale bytes after the pool are kept. Format records hold default values
- [ ] 🟠 **Materials (19), worksheets (18), background (115), slab styles (102), render styles (106), roof styles (107), wall styles (127)** — 2018 on — keeps (names read) — found and named by `RESOURCE_TYPES`; contents not decoded. Their year rules are in the export area; a worksheet's 2013 to 2017 layout is left out
- [ ] 🟠 **Other tagged dictionaries (76)** — 2018 on — keeps — self-describing; the ones named above are read; the rest (for example `rdxo` and `vpdn` in exports) are kept
- [ ] 🟠 **Document pointer table (33)** — 2017 on — keeps — `u32 count`, then 12-byte entries (a pointer and a u32); 19 in every source, 10 to 28 in exports. Dropped on conversion from 2013 and 2016 files
- [ ] 🟡 **Saved views (view settings 43)** — 2023–26 — Rodeo: reads (window view, written by `yearExport`) — the window's view with session bytes at +0x04 and +0x2c; year rules as above
- [ ] 🟡 **Sheet layers** — 2018 on — Rodeo: reads — layer kind 2 with a page and a sheet number and title (§5); viewports and sections are on the objects page

## Open questions

- **Header bytes 0x58 and 0x5c.** u32 BE each, differ between every pair of files, kept as they are. Nothing says what they count (the 2026-12-06 table above rules out the file length, the stream length and the record count for six files).
- **0x45 and 0x0c.** The major byte is 13, 21, 26 or 29 in the files named (and 0 in every 2018 and 2022 to 2027 file measured on 2026-12-07); the `VW<created> VW<saved>` field's u16 length is kept as it is. Neither is checked against files outside those years.
- **Settings block beyond the units and the page.** Rounding and display fields at 0x264 to 0x276 and the rest to 0xa74 are not understood; 0xa58 is 7 in 2026 and 2027 and 0 before.
- **Page or units at 0x190.** In 2016 files the same offset holds the units (the three f64 and style); in 2018 on it holds the page. Confirm which a 2017 or 2018 file means at 0x190.
- **Terminator payload.** The u64 at +0x50 of a terminator is close to, but not equal to, stream offsets (FORMAT §8). Rodeo writes zero.
- **Active layer and active class.** Stored by pointer or by name index? Deleting the active layer might confuse Vectorworks (FORMAT §8).
- **Whether Vectorworks accepts edited files.** Renamed or reordered layers, new classes and objects cloned from templates re-read cleanly in both readers; no file has been opened in Vectorworks or in the free Vectorworks Viewer (FORMAT §8).
- **Class and layer counts.** Whether any count is cached (creating or deleting classes and layers re-reads cleanly, but Vectorworks may keep a count).
- **Name indices.** Layers name indices (334, 183 in the sample) that the table lacks; new names take an index above 2092, while the table's own maximum is 1811. Whether Vectorworks has a limit, or a cached maximum, is unknown.
- **Symbol definition aux records.** The seven aux records (insertion options, thumbnails?) are copied from an existing definition when one is made.
- **Colour table sections 6 to 10.** Measured 2026-12-06 (the colour table line): 6 is a flag per slot (1 on 256, 257 and on added slots); 7 to 10 are the name pool. Still open: what a flag on an added slot means, and why 16 slots per file are named "1".
- **Font list entry.** Answered 2026-12-06: the u16 at +514 and last u8 at +517 are padding (zero, with stale memory in one 2022 file). Whether the 10-byte entries after a text's size carry style runs: one font for a whole text is all that is read and written.
- **Text style bytes.** +0x56, +0x57, +0x60 and +0x64 of a text style are not known; the public corpus has one text style, so they can't be compared yet.
- **Line type bytes after the dashes.** 168 bytes from +0xba are zero in the template; some sample line types repeat their first dash there (FORMAT §4.2), so a later edit of the dashes would leave it stale.
- **Layer fields.** +0x14c (3 f64): no rule found on the public layers (618 of 1,156 have the first and third at the same magnitude). +0x1ca values 6 and 7 and 11 are not in the public corpus (all 1,156 layers are 0), projection values other than 0, 1 and 6, and sheet pages on design layers (none seen).
- **Story level fields [4] and [5].** Not decoded (1, 209, 1, 0, 0, 0 in the samples); what makes a level get 209 is not known. No public file has a story record, so nothing public can settle it.
- **Record header bytes.** +0x18 (type 0 terminators, plus type 76 in 2024 and 2025), +0x1c (0x080000 on solids and plug-in objects), +0x2e (0x20 on 3D bodies) and +0x48 (a saved address, set per file) are measured in the table above, and the flags at +0x1f vary within a type. None is tied to an object state yet: no public pair differs in a lock, a hidden class or a changed layer, and Rodeo has no lock state to write one.
- **A 2008 save exists.** A public file saved by Vectorworks 2008 (`VW13.0.1` at 0x0e) was seen in the 2026-12-06 version sweep; its header matches the later ones (the 0x0c length 0x0020, `BUILD:` at 0x62). Its body was not tried, so VERSIONS.md's 2008 row stays ⬜.
- **2020 has no file, and its format number is unseen.** FORMAT §1.5 assumes 2020 uses the §2 layout; nothing confirms it.
- **2013 and 2016 coverage.** One 2013 file, three 2016 files, and no 2014 or 2015 file. A 2016 name table's 8-bit encoding is unconfirmed (no byte past 0x7f). Whether the 2013 layout has hatches, textures and worksheets in files that were not read.
- **2016 class visibility.** Two candidate places (+0x46 and +0x4a); neither class in the file was hidden or grey, so which one a hidden class uses is not shown.
- **Record data (48) in 2017.** Its values are laid out differently from 2018 on (the 2017 file's offsets count into a record data layout that is not worked out), so 2017 record data is left out.
- **Export walls and materials.** Materials (19): the 2027 u16 2 at +0xd2 is taken out on the way to 2025 (`yearExport.ts`), checked on one material (resource.material.simple, 2027 source against its 2023 save). Walls (68) are still left in the 2027 layout: the 2027 wall is 79 bytes longer than its 2023 save in three cases (143 bytes in the wall with a door and a window; see vwx-objects, Walls). Searched 2026-12-06: the rosetta 2022, 2024, 2025 and 2026 saves (four cases each: `planar.rect.asym`, `annotation.viewport.sheet`, `resource.hatch.two_layer`, `spatial.extrude.asym`) hold no wall (68), and no other public file in the 346 has a 2024 to 2026 save, so the corpus has no wall to split the 79 bytes into year steps. Whether Vectorworks reads those walls is not known.
- **Export records Vectorworks adds.** The `[HVAC]`, `[Security]`, `[Privacy]` and `[Preservation]` record formats, their records and the tagged dictionaries are data Rodeo does not write. Whether a file without them differs for Vectorworks is not known.
- **Session bytes.** The pointers at +0x3c and +0x44, the state byte at +0x05, a layer's cached box and state bits, and 3D body +0x0a differ between Vectorworks' own saves of the same drawing. Whether any of them is checked on read is not known.
- **Saved views.** Session bytes in type 43 (+0x04, +0x2c) and the window's view are not checked against Vectorworks' own window state.
- **Preview image variants.** The gama atom (0x16 bytes after the description), 8-bit colour tables and the 24-bit depth are read; 32-bit and JPEG variants are only in the demos.
- **MiniCAD and VectorWorks 8 to 12.5 bodies.** The PRONOM signatures are known; no open project reads the record data (survey). Rodeo reads none of them.

## Next

Done 2026-12-06 and taken off the list: the colour table's sections (item 5 of round 2), the font list's bytes (item 6, the font part; the text style part is blocked), and the story and layer questions (item 9, now blocked on public files). The rest, best first.

1. **Open a Rodeo-written 2026 or 2027 file in Vectorworks (or the free Vectorworks Viewer).** A Vectorworks 2026 user found Rodeo's old blank drawings refused (format 0 at 0x36); new drawings now start from rosetta's 2026 blank, untried in Vectorworks. Blank drawings, exports for 2023 to 2026 and a file with a layer, a class and a story. Moves the export lines and the blank-drawing lines (`blank.ts`, the layer, class and story areas) from 🟡 toward ✅, and settles the Open question on edited files.
2. **Find a 2018 save and a 2020 save.** 2018 is the only year ticked ✅ in VERSIONS.md with no save by that year. Searched 2026-12-07: the public files in the 2018 format found are exports, not saves (their 0x0c stamp is `VectorWorks 195`): the install and sample drawings of Ladybug Tools for Vectorworks (github.com/onokennote/Ladybug-tool_for_Vectorworks, `etc/`, GPL-3.0). The 50 MB sample opens with 11 layers and 15,946 objects; 14,597 of those are groups that hold nothing in the file, and its plug-ins inside selection groups (gles) are left out as elsewhere. A 2020 file gives the format number (0x36) and whether the §2 layout holds. Moves the 2018, 2020 and 2021 rows and the 0x36 line.
3. **Settle the 0x58 and 0x5c header words (`BUILD` is settled at 0x62; 0x8f is measured, see the table).** 0x8f is zero in every save but the 2027 sources and two 2022 Ladybug drawings; what 0x58, 0x5c and 0x8f count is still open. Needs a source that says what they count, or a 2024 to 2026 corpus with the same case in several years.
4. **Decode walls (68) and materials (19) for the year exports.** Materials: a rule for 2025 is in `yearExport.ts` (one sample). Walls: the 2027 and 2023 saves of three cases differ by 79 bytes (two "Wall Closure-1" name blocks of 34 and 32 bytes, two 4-byte words, one 5-byte run and four flag bytes that are 01 in 2027 and 00 in 2023; see vwx-objects); no 2024 to 2026 wall save exists in the corpus (searched 2026-12-06, the 2022 to 2026 rosetta saves hold no wall), so the rule for the wall steps can't be checked yet. Moves the walls and materials line and the export header line.
5. **Colour table: what a section 6 flag on an added slot means, and the "1" names (16 slots per file).** The sections themselves are read (`vwxMeasure.ts`). The palette's 2018 to 2022 difference is the drawing's own colours (done). Needs a drawing where a colour is added and named by hand, saved in 2023 and 2027.
6. **Text style's four unknown bytes (+0x56, +0x57, +0x60, +0x64).** The font list's bytes are settled (padding). The public corpus has one text style; a file with two or three styles that differ in font, size and alignment would settle them.
7. **Name the record header bytes +0x18, +0x1c, +0x2e, +0x48 and the flags at +0x1f.** Swept 2026-12-07 over the public files (the year table above): +0x48 is a saved address (same heap range as the owner pointers, set per file, not object state), +0x2e is 0x20 on 3D bodies, +0x1c is 0x080000 on solids and plug-in objects, +0x18 is type 0 terminators. The flags vary within a type. Still open: what the flags, the 0x20 and the 0x08 mean. The way to settle them is a Vectorworks save of one drawing with one object locked, hidden through a hidden class, or moved to a hidden layer, paired with the same drawing unchanged (the public corpus has no such pair; `container.symbol.hidden_class_2d`, `container.layer.hidden_design` and `container.group.hidden_class_member_visible` are sources with no save). Rodeo cannot write the change itself: its model has no lock state.
8. **Find one more 2013 file and one 2014 or 2015 file.** Moves the 2013 hatch, texture and worksheet ⬜ lines and the 2014 and 2015 rows (currently ⬜ no file seen).
9. **Story level fields [4] and [5], and layer fields +0x14c and +0x1ca's values 6 and 7.** Blocked on public files (no story in the 346 files; render mode 0 in all 1,156 layers). Needs a Vectorworks save with a story and a hidden-line or perspective layer; it moves the story and layer lines.
10. **Look at the MiniCAD 7 and VectorWorks 8 to 12.5 preambles against the PRONOM signatures.** No reader exists; this only moves the ⬜ rows from "no reader" to "signature seen" and needs a file from those years.
