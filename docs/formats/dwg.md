# AutoCAD DWG (.dwg)

AutoCAD's native drawing format, from Release 1 (1982) to the 2018 layout that AutoCAD 2018 to 2026 still save. It is a custom binary format, not published by Autodesk as a spec. The file is a set of named sections (header, classes, object map, objects; from R2004 each section is cut into compressed, sometimes encrypted pages) and every object is a bit-packed record whose fields depend on the release. The reference is the Open Design Alliance's "Open Design Specification for .dwg files" (v5.4.1 is the version Rodeo's reader follows); LibreDWG and ACadSharp were used as cross-checks. Rodeo reads R9 (AC1004), R10 (AC1006) and R11/R12 (AC1009) through `web/src/import/dwgOld.ts`, and R13 (AC1012) to the 2018 layout (AC1032); it decodes only the objects it draws; it does not write DWG (it writes DXF, see [dxf.md](dxf.md)).

| | |
|---|---|
| Kind | program |
| Extensions | `.dwg` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#autocad-dwg-dwg) has the import/export tick for every version |
| Byte notes | none in FORMAT.md. The reference is the ODA Open Design Specification for .dwg files, v5.4.1 (the reader's stated basis; LibreDWG's diff against 5.4.2 is in the survey). Section names come from ACadSharp, not checked against a file here |
| Rodeo code | read: `web/src/import/dwg.ts` (R13 to 2018), `web/src/import/dwgOld.ts` (R9, R10, R11 and R12), `web/src/import/xclip.ts` (clipped inserts), `web/src/convert/versions.ts` (which releases open); write: none |
| Checks | `web/src/import/dwg.check.ts` (built R2000 and R2004 files: STYLE text, RAY, XLINE, TOLERANCE, MLINE, LWPOLYLINE widths and ids, proxy graphics (8-byte header, counted records), WIPEOUT; the VIEW table (parallel and perspective, R2000 and R2004); SORTENTSTABLE draw order and the R2004 owned-object order, each on built files; with `DWG_SAMPLES` set, every public sample against its DXF twin, the named views and draw order included, the draw order enforced from R2004), `web/src/import/dwgOld.check.ts` (built R9, R10 and R11 files, with the STYLE table and the TEXT style; with `DWG_SAMPLES`, each pre-R13 sample against its DXF twin, object by object, its DIMENSION's block link, and what it draws by type (the twin's ATTRIB left out)), `web/src/import/xclip.check.ts` |
| References | LibreDWG (GPL-3.0, C, reads all releases from R1.2 and writes DWG; the widest reader, with its own R2007 page code); ACadSharp (MIT, C#, reads and writes R14 to 2018; its object model is the cross-check for the object decoders); yun-petrel DwgParser (Apache-2.0, C#, AC1015 to AC1032 with cross-version conversion); ODA Open Design Specification for .dwg files (free, Open Design Alliance); ODA File Converter (closed binary; one of the checks named in VERSIONS.md) |
| Test files | public sample files only: LibreDWG's test data (one folder per release) and ACadSharp's samples, read through `DWG_SAMPLES`. The 2026-12-06 sweep ran `dwg.check` (all checks pass, with and without `DWG_SAMPLES` over the whole folder; the R2004 to R2018 summary, preview and app info sections read on every sample that has them) and `dwgOld.check` (10 pre-R13 samples read: AC1004 and AC1006 entities.dwg and AC1009 entities-2d.dwg match their DXF twins object by object, DIMENSION points included; ACEB10 and the libredwg files read with no object unread, no twin). Added this round: AC1027/gh109_1.dwg (R2013) and AC1024/gh209_1.dwg (R2010), LibreDWG test-data, read only (no DXF twin, so their draw order is not checked against a twin). The 2026-12-06 round (dwg.check, dwgOld.check, dxf.check, all passing with and without `DWG_SAMPLES`): 41 DWG samples read, 11 DXF twins compared; dwgOld.check: 10 pre-R13 samples compared, each drawing what its twin draws by type. Not run here: AC1.40, AC2.10 and AC1003 beyond a refusal check (see Releases before R13) |
| Last swept | 2026-12-06 against `f13b6113` |

## Versions

Marker: the six bytes at 0x00. Rodeo's reader takes R9 (AC1004), R10 (AC1006) and R11/R12 (AC1009) through `dwgOld.ts`, and R13 on through `dwg.ts`; releases before R9 are refused with a message that says to save them as DXF or as a newer DWG. The version rows are in [docs/VERSIONS.md](../VERSIONS.md#autocad-dwg-dwg).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| AutoCAD 1.0 | `MC0.0` | first MicroCAD release; a layout of its own, not read (LibreDWG reads it; the ODA spec's pre-R13 chapter is not checked here) | ⬜ refused |
| AutoCAD 1.2 | `AC1.2` | pre-R13 layout, same family as 1.0; refused | ⬜ refused |
| AutoCAD 1.4 | `AC1.40` | pre-R13 layout; refused | ⬜ refused |
| AutoCAD 2.0 | `AC1.50` | pre-R13 layout; refused | ⬜ refused |
| AutoCAD 2.10 | `AC2.10` | pre-R13 layout; refused | ⬜ refused |
| AutoCAD 2.5 | `AC1002` | pre-R13 layout; refused | ⬜ refused |
| AutoCAD 2.6 | `AC1003` | pre-R13 layout; refused | ⬜ refused |
| AutoCAD Release 9 | `AC1004` | the R9 layout: size-chained records, 2D lines and points, 37-byte table records, EED skipped; read by `dwgOld.ts`. its JUMP record is read as the header of the second polyline, so AC1004/entities.dwg matches its DXF twin in full | 🟡 read |
| AutoCAD Release 10 | `AC1006` | R10 adds z to lines and points (no flag 4) and a 187-byte line type record; read by `dwgOld.ts`, its JUMP record is read as the second polyline's header, as in R9 (AC1006/entities.dwg matches its twin in full) | 🟡 read |
| AutoCAD Release 11 and 12 | `AC1009` | R11 and R12 share one layout: two trailing bytes per record, a 16-bit line type index, 45/41/191-byte table records; read by `dwgOld.ts` | 🟡 read |
| AutoCAD Release 13 | `AC1012` | first layout read. Section locator table at 0x15 (records 0 header, 1 classes, 2 object map). Text is code-page TV strings in the data stream. Object headers carry the entity's EED before its handle, and entities have previous and next links. Thickness and extrusion are full-width BD / 3BD | 🟡 read |
| AutoCAD Release 14 | `AC1014` | same object forms as R13 for every type Rodeo reads (the reader takes R13 and R14 as one branch). The header reads the current viewport handle | 🟡 read |
| AutoCAD 2000 to 2002 | `AC1015` | single-bit forms BT and BE (zero thickness, default extrusion). Handle stream offset (RL) given before the handle. Layer and line type handles move into the entity head after the colour. DD (default-relative) doubles in LINE and LWPOLYLINE. Previous and next entity links still there unless their bit is set. Header read from here (for $INSUNITS and $LTSCALE) | 🟡 read |
| AutoCAD 2004 to 2006 | `AC1018` | encrypted file header at 0x80, page map and section map, LZ77 page compression (R2004 variant). Colours in CMC form (true colour, colour book, names). No prev/next links; owned-object counts on block headers; xdic presence bit | 🟡 read |
| AutoCAD 2007 to 2009 | `AC1021` | Reed-Solomon coded system pages (read without correction), the R2007 LZ77 variant, UTF-16 text (TU) moved to a string stream after the data, sized in bits just before the handles | 🟡 read |
| AutoCAD 2010 to 2012 | `AC1024` | object type as an OT code (2-bit forms, 0x1F0 + byte for a class), handle-stream size (MC) before the object, maintenance byte (0x0B) gates an extra header field and class field, visual style handles in the entity head | 🟡 read |
| AutoCAD 2013 to 2017 | `AC1027` | REQUIREDVERSIONS in the header (BLL); binary-data bit in the entity head; new spline scenarios; ACIS data of solids, regions and bodies leaves the entity for the AcDsPrototype_1b section | 🟡 read |
| AutoCAD 2018 and newer | `AC1032` | an ATTRIB can hold multi-line MTEXT (a kind byte, 2 and 4); one more RL in the header and in the classes section; otherwise the 2013 layout | 🟡 read |
| not in VERSIONS.md: AutoCAD 2005 code | `AC1019` | code defined but not used by any release (LibreDWG notes it). Rodeo refuses it: not in its release list | ⬜ refused |
| not in VERSIONS.md: 2027 or later | `AC10xx` above 1032 (none seen) | no sample and no code seen. `fileOf` refuses any code above 1032 with a message to save as DXF or as an AutoCAD 2018 DWG (dwgOld.check.ts checks AC1033) | ⬜ refused |

## Ledger

### File header and version marker

Code: `web/src/import/dwg.ts` (`fileOf`, `readDwg`, `headerOf`)

- [ ] 🟡 **Version marker (bytes 0 to 5)** — all — Rodeo: reads — six ASCII bytes such as `AC1032`; mapped to a release name. `fileOf` clamps any code above 1032 to the 2018 layout, so a later code reads as 2018 by guess
- [ ] 🟡 **Maintenance release byte (0x0B)** — R2010 on — Rodeo: reads — only gates the extra header field and class field in R2010 and R2013 (when above 3); the other values of the byte are not known
- [ ] 🟡 **Code page (0x13, a 16-bit number)** — all — Rodeo: reads — picks the text decoder for TV strings through a table of about 46 code pages (`CODE_PAGES`); a code page not in the table falls back to windows-1252; the table has not been checked entry by entry against the spec
- [ ] ⬜ **Image seeker (0x0D, a long) and reserved bytes (0x06 to 0x0A, 0x0C, 0x0E to 0x12, 0x17 to 0x18)** — all — Rodeo: — — the thumbnail's offset and zero or unknown fields; not read

### Section table, page map and section map

Code: `web/src/import/dwg.ts` (`sections15`, `sections18`, `sections21`, `systemPage`, `systemPage21`, `deinterleave`, `objectMap`)

- [ ] 🟡 **Section locator records (R13 to R2000)** — AC1012, AC1014, AC1015 — Rodeo: reads — a count at 0x15 and records of 9 bytes from 0x19 (number byte, seeker, size); records 0 (header), 1 (classes) and 2 (object map) are read, others are ignored
- [ ] 🟡 **Encrypted file header (R2004 on, 0x80, 0x6C bytes)** — AC1018, AC1021, AC1024, AC1027, AC1032 — Rodeo: reads — XORed with a fixed 16-bit LCG sequence; check text `AcFssFcAJMB` at its start (else "damaged"); page map offset at 0x54 (+0x100); section map id at 0x5C. Other fields unknown and unread
- [ ] 🟡 **R2007 file header and metadata (0x80, 0x400 bytes of interleaved Reed-Solomon blocks)** — AC1021 — Rodeo: reads — three interleaved blocks of 239 bytes de-interleaved without correction; metadata decompressed and eight 64-bit fields read at 0x18, 0x38, 0x50, 0x58, 0xB0, 0xC0, 0xC8, 0xD8; maps counted from 0x480. Remaining metadata (0x110 bytes) unread; damage is not corrected
- [ ] 🟡 **Page map (R2004 on)** — AC1018 to AC1032 — Rodeo: reads — system page of pairs (page number as i32, size as u32); a negative number is a gap that carries 16 more bytes, skipped; pages start at 0x100 and follow one another
- [ ] 🟡 **Section map (R2004 and 2010+)** — AC1018 to AC1032 — Rodeo: reads — section count, then per section its size (u64), page count, max page size, compressed flag (value 2), encrypted flag (value 1), a 64-byte name and page records (page number, size, offset as u64). Only the wanted sections are decoded (see below); other entries are stepped over
- [ ] 🟡 **Section map (R2007)** — AC1021 — Rodeo: reads — same role with a UTF-16 name of a length given in the entry and an encoding field (4 = Reed-Solomon 251-byte blocks, de-interleaved first); page ids as u64
- [ ] 🟡 **Data page header (32 bytes, R2004 on)** — AC1018 to AC1032 — Rodeo: reads — compressed size (u32 at +8) XORed with `0x4164536B` xor the page's file offset. The other header fields (page type, decompressed size, checksum) are not read and no checksum is checked
- [ ] 🟡 **Object map (AcDb:Handles)** — all — Rodeo: reads — runs of at most 2,032 bytes, each with a big-endian size, then (handle step, location step) pairs as unsigned and signed-by-bit values; each run's trailing CRC is stepped over, not checked. Zero handle steps are skipped
- [ ] 🟡 **Summary info, preview and app info sections (AcDb:SummaryInfo, AcDb:Preview, AcDb:AppInfo)** — R2004 on — Rodeo: reads — summary: a BS count of the title, subject, author, keywords, comments, last saved by, revision number, hyperlink base and property pairs (BS count then text; text in UTF-16 from R2007, else bytes), so the title and last-saved-by come through; preview: the 16-byte start mark, the overall size, then records of 9 bytes (code, start, size) giving the BMP (a DIB without the file header) or the WMF; app info: its text. Checked on R2004 to R2018 samples; AC1021 block_acad2027 has no summary section (noted in the check). AcDb:AppInfoHistory, AuxHeader, FileDepList, RevHistory, Security, VBAProject, Template, ObjFreeSpace and SecondHeader are not read
- [ ] 🟠 **Section names not read** — R2004 on — Rodeo: — — AcDb:AppInfoHistory, AcDb:AuxHeader, AcDb:FileDepList, AcDb:RevHistory, AcDb:Security, AcDb:VBAProject, AcDb:Template, AcDb:ObjFreeSpace and AcDb:SecondHeader are named in ACadSharp's section list; their data is located by the map and not read
- [ ] 🟡 **Sections read (AcDb:Header, AcDb:Classes, AcDb:Handles, AcDb:AcDbObjects, AcDb:AcDsPrototype_1b)** — R2004 on — Rodeo: reads — the five wanted names; an encrypted wanted section fails with "the drawing is password protected"; no other section is decoded

### Compression and encryption

Code: `web/src/import/dwg.ts` (`decompress18`, `decompress21`, `TAIL_COPIES`, `copyPiece`)

- [ ] 🟡 **LZ77, R2004 variant (system pages and data pages)** — AC1018 to AC1032 — Rodeo: reads — opcodes from the high nibble (literal runs, short and long copies with a 0x11 end marker; a long count is a run of zero bytes each adding 0xFF); a copy that points before the start throws. Checked only on the samples
- [ ] 🟡 **LZ77, R2007 variant (system pages and data pages)** — AC1021 — Rodeo: reads — literal runs in blocks of 32 with quarters reversed (`TAIL_COPIES` gives the tail pieces for each length below 32); copy instructions from nibble 0, 1, 2 and default. Checked only on the samples
- [ ] 🟡 **Uncompressed section pages** — R2004 on — Rodeo: reads — copied raw when the section's compressed flag is not 2; not seen on a sample checked here
- [ ] 🟠 **Encrypted section data (flag value 1)** — R2004 on — Rodeo: — — the encrypted flag makes the read fail with "password protected"; the cipher is not decoded
- [ ] 🟠 **R2007 Reed-Solomon parity (the 255 minus k bytes of each block)** — AC1021 — Rodeo: reads — parity bytes are dropped by the de-interleaving; no error correction is applied

### Bit-level data types

Code: `web/src/import/dwg.ts` (class `Bits`)

- [x] ✅ **B (bit) and BB (two bits)** — all — Rodeo: reads — `bit()`, `bb()` read MSB first from a bit position
- [x] ✅ **RC, RS, RL, RD (raw byte, short, long, double)** — all — Rodeo: reads — `byte()`, `rs()`, `rl()`, `rd()` little-endian, from any bit position
- [x] ✅ **2RD (two raw doubles)** — all — Rodeo: reads — `rd2()`
- [x] ✅ **BS and BL (bit short, bit long)** — all — Rodeo: reads — BS codes 00 (RS), 01 (one raw byte), 10 (zero), 11 (256); BL 00 (RL), 01 (one raw byte), 10 (zero), 11 (not defined, read as zero)
- [x] ✅ **BD (bit double)** — all — Rodeo: reads — 00 (RD), 01 (1.0), 10 (0.0), 11 (not defined, read as zero)
- [ ] 🟡 **DD (double with a default)** — R2000 on — Rodeo: reads — 00 keeps the default, 11 raw double, 01 replaces the default's low four bytes, 10 replaces bytes 4 and 5 and then the low four. Its use in LINE, LWPOLYLINE, INSERT scales and 3DFACE is checked only through the samples
- [x] ✅ **BT and BE (thickness and extrusion)** — R2000 on — Rodeo: reads — BT: a single 1 bit for zero thickness, else BD; BE: a single 1 bit for (0,0,1), else 3BD. Before R2000 both are full BD forms
- [ ] 🟡 **BLL (length in three bits, then that many bytes)** — R2013 on — Rodeo: reads — used for REQUIREDVERSIONS in the header and for silhouette viewport ids; not checked on a sample
- [x] ✅ **MC (modular char) and MS (modular short)** — all — Rodeo: reads — `mc()` seven bits per byte with a continuation bit; `ms()` 15 bits per two-byte group with a continuation bit in the top bit of the high byte. Used for object sizes and handle-stream sizes
- [ ] 🟡 **OT (object type, R2010 on)** — R2010 on — Rodeo: reads — 00 gives one byte; 01 gives 0x1F0 plus one byte (a class); 10 and 11 give a raw 16-bit short. The 10 and 11 forms are not checked on a sample
- [x] ✅ **H (handle reference)** — all — Rodeo: reads — the form byte's high nibble gives the kind; codes 0 to 5 are an absolute handle of the byte count in the low nibble; 6 is the handle plus one, 8 minus one, 0x0A plus an offset, 0x0C minus an offset (all from the owning object's handle). The reference kind (soft owner, hard owner, soft pointer, hard pointer) is not kept
- [ ] 🟡 **TV (code-page string, before R2007)** — AC1012 to AC1021 — Rodeo: reads — a BS length in bytes, decoded with the file's code page; trailing NULs stripped. A TV in a string-stream position in R2007 on is read as TU
- [ ] 🟡 **TU (UTF-16 string, R2007 on)** — AC1021 to AC1032 — Rodeo: reads — a BS count of UTF-16 characters from the string stream; trailing NULs stripped. Strings are read only from the string stream; their flags are as in the object
- [ ] 🟡 **CMC (colour, colour book and names)** — all — Rodeo: reads — before R2004 a BS index; from R2004 a BS index, a BL value whose top byte gives the kind (0xC2 true colour, 0xC3 index, 0xC0 by layer, 0xC1 by block), and a flag byte for up to two names (read to keep the stream in step, then dropped)
- [ ] ⬜ **3B (three-bit code) and 3RD (three raw doubles)** — all — Rodeo: — — not read as types here; BD3 (`bd3()`) is used for 3D points and the raw forms are not needed by the decoders that exist

### Header variables section

Code: `web/src/import/dwg.ts` (`headerOf`, `readHeader`)

- [ ] 🟡 **Header section start (size, and the extra fields by release)** — R2000 on — Rodeo: reads — an RL size at the section's start; a second RL when the maintenance byte is above 3 from R2010 (and always from R2018); a third RL from R2007. R13 and R14 have no $INSUNITS and read as unitless
- [ ] 🟡 **$INSUNITS** — R2000 on — Rodeo: reads — a BS after the CELWEIGHT, ENDCAPS and JOINSTYLE flags, taken as the drawing's units when 0 to 24; else unitless
- [ ] 🟡 **$LTSCALE** — R2000 on — Rodeo: reads — a BD straight after the 19 BS drawing settings (USERI1 to TEXTQLTY); used only when above zero and finite, else 1
- [ ] ⬜ **Other header variables (about 380 of them, in ODA order)** — all — Rodeo: — — read past by type so that $INSUNITS and $LTSCALE sit at the right bit; their values are not kept (including $DIMSCALE, $LUNITS, $AUNITS, $ANGDIR, $PDMODE, $MEASUREMENT and the rest of the $DIM family)
- [ ] ⬜ **Header table handles (CLAYER, TEXTSTYLE, CELTYPE, CMLSTYLE, DIMSTYLE, the table controls, the dictionaries, the layout dictionaries, visual styles)** — R2000 on — Rodeo: — — read as handles and dropped; the current layer and style by these handles are not used
- [ ] ⬜ **Header strings (DIMPOST, DIMAPOST, MENU, HYPERLINKBASE, STYLESHEET, DIMALTMZS, DIMMZS)** — R2000 on — Rodeo: — — read past, not kept
- [ ] ⬜ **Header fields after the strings in R2007 on (the string-stream and handle-stream forms)** — R2007 on — Rodeo: — — the header's text and handles are in streams of their own; the reader reads the data stream only, so anything after the first stream is out of reach

### Classes section

Code: `web/src/import/dwg.ts` (`classesOf`)

- [ ] 🟡 **Class section header (size, maximum class number, flags)** — all — Rodeo: reads — size as RL, a second RL when the maintenance byte is above 3 from R2010 (and always from R2018), the string-stream size from R2007, the highest class number and two bytes and a bit from R2004
- [ ] 🟡 **Class record: number, proxy flags, application name, C++ name, DXF name, zombie bit, item class** — all — Rodeo: reads — the DXF name upper-cased; "entity" when the item class is 0x1F2, otherwise an object. Application and C++ names are read and dropped
- [ ] 🟡 **Class record: instance count and versions (R2004 on)** — R2004 on — Rodeo: — — five BL values stepped over: instance count, DWG version, maintenance version and two unknowns, none kept
- [ ] 🟡 **Class-defined objects (number 500 and up)** — all — Rodeo: reads — a class's name decides what is decoded: LWPOLYLINE, HATCH, MESH, ACAD_TABLE, MULTILEADER, ARC_DIMENSION, LARGE_RADIAL_DIMENSION and SPATIAL_FILTER are read (see below); other classes are counted as skipped (entities) or passed over (objects)

### Object map and object records

Code: `web/src/import/dwg.ts` (`objectMap`, `readObjects`, `readObject`)

- [ ] 🟡 **Object record header (size as MS, handle-stream size as MC from R2010, type)** — all — Rodeo: reads — MS size; MC handle size R2010 on; type as OT (R2010 on) or BS. Records with no size or a size past the file are skipped
- [ ] 🟡 **Object placement (offsets from the object map)** — all — Rodeo: reads — each handle's offset counts from the whole file before R2004 and from the start of the objects section from R2004 (`objects` in `Sections`)
- [ ] 🟠 **Extended entity data (EED, after the handle)** — all — Rodeo: — — each record's application handle and bytes are stepped over and not kept (so application XDATA is lost)
- [ ] 🟡 **Proxy graphics image (flag bit, then bytes)** — all — Rodeo: reads — the bytes are read into the entity (`dwgProxy.ts`). Where the proxy has no drawing of its own, its graphic draws it, for classes this reader does not decode (not WIPEOUT, IMAGE, the underlays, LIGHT, SECTIONOBJECT or AEC_*: their graphic is a fill, a picture or a model, not an outline). Commands: circle (2), circular arc (4) in the plane of the drawing, polyline (6) and polygon (7). A matrix (29, 30, 31) refuses the graphic whole and counts it as skipped; other commands (text, mesh, shell, LWPOLYLINE 33, attributes, clip) are left out, not counted. Colours and layers inside a graphic are not applied. The graphic starts with an 8-byte header (its total size and record count) and its records start at byte 8; before 2026-12-06 the walk began at byte 0, which put every record out of step. Checked against ezdxf's ProxyGraphic reader and the DXF 310 bytes of the same proxies. Not checked on a DWG proxy from AutoCAD. Checked: `dwg.check.ts` (built circle, polyline and text: the circle and the polyline come in; a matrix refuses; proxy graphics are built with the header)
- [ ] 🟡 **Handle-stream start** — all — Rodeo: reads — R13 and R14: an RL after the EED and proxy graphics; R2000 to R2007: an RL before the handle; R2010 on: the object's end less the MC handle-stream size. A start before or past its object throws
- [ ] 🟡 **Object head for non-graphic objects (owner, reactors, extension dictionary)** — R2000 on — Rodeo: reads — the owner handle, reactor count and handles, the xdic handle (R2004 on, with its presence bit) and the binary-data bit (R2013 on). Used for DICTIONARY, XRECORD and SPATIAL_FILTER only
- [ ] 🟡 **String stream (R2007 on)** — AC1021 to AC1032 — Rodeo: reads — a flag bit just before the handles; if set, the 16 bits before it (32 for a long one) give the string size in bits, ending at that field. Used for TU strings of objects
- [ ] 🟡 **Entity common data: owner space mode (BB), owner handle, reactors, xdic** — all — Rodeo: reads — mode 2 is model space and 1 paper space; mode 0 is an owned entity (a block, polyline or insert child), whose owner handle is kept. Reactor handles and the xdic are read and dropped
- [ ] 🟡 **Entity common data: layer, line type, colour, line type scale, invisibility, lineweight** — all — Rodeo: reads — layer handle (R13 and R14 in the head; R2000 on after the colour); line type handle or BY_LAYER, BY_BLOCK, CONTINUOUS by the flag pair (R2000 on) or the BIT before it (R13 and R14); colour BS with the true-colour (0x8000) and colour-book (0x4000) flags, and BL values (kinds 0xC2, 0xC3, 0xC0, 0xC1); line type scale BD (48); invisibility BS (bit 1 hides the entity); lineweight index byte (370) from R2000 on
- [ ] 🟠 **Entity common data: plot style, material, shadow, visual styles, binary data** — R2000 on — Rodeo: — — the handles and bytes after the line type are stepped over
- [ ] 🟠 **Entity common data: previous and next links (R13 to R2000)** — R13 to R2000 — Rodeo: — — two handles stepped over when the flag bit says they are there (before R2004)

### Drawn entities (decoded into DXF groups)

Code: `web/src/import/dwg.ts` (`decodeEntity` and its helpers; `ENTITY_NAMES` gives the type numbers)

- [ ] 🟡 **TEXT (type 1)** — R13 on — Rodeo: reads — insertion point, alignment point (when given), height, rotation, value, horizontal and vertical justification; drawn with its style's font name, width factor and oblique (STYLE, below). Not read: elevation, thickness, generation flags
- [ ] 🟡 **ATTRIB (type 2)** — R13 on — Rodeo: reads — as TEXT, with its value, justification, flags (70) and multi-line kind (R2018: MTEXT attribs shown as one line). The tag and field length are read and dropped, so the attribute's name is not kept
- [ ] 🟠 **ATTDEF (type 3)** — R13 on — Rodeo: — — read as a definition and not drawn; its prompt, tag and default are not kept (the reader returns no entity)
- [ ] 🟠 **BLOCK (type 4), ENDBLK (type 5), SEQEND (type 6)** — R13 on — Rodeo: — — the markers are located and skipped; the block contents come from the block header (BLOCK_HEADER) and the owned entities. The DXF walker writes its own SEQEND after a polyline or an insert with attributes
- [ ] 🟡 **INSERT (type 7)** — R13 on — Rodeo: reads — insertion point, scale in x, y and z (three encodings, R2000 on), rotation, extrusion, the block's handle (its block header gives the name), an attribute count (R2004 on) left unread; the attributes are linked by their owner. Clip filter from its extension dictionary (see XCLIP below)
- [ ] 🟡 **MINSERT (type 8)** — R13 on — Rodeo: reads — as INSERT, plus the array's column and row counts (70, 71) and spacings (44, 45); the DXF walker expands the array into copies
- [ ] 🟡 **VERTEX of a 2D polyline (type 10)** — R13 on — Rodeo: reads — flags, point, start width (end width read when start is not negative), bulge. The tangent and vertex id are not read; the widths are dropped
- [ ] 🟡 **VERTEX of a 3D polyline (type 11)** — R13 on — Rodeo: reads — flags and point; nothing else of the vertex is read here
- [ ] 🟡 **VERTEX of a polygon mesh (type 12)** — R13 on — Rodeo: reads — flags (64 added) and point. Kept as a mesh vertex
- [ ] 🟡 **VERTEX of a polyface mesh, position (type 13)** — R13 on — Rodeo: reads — flags (128 and 64 added) and point
- [ ] 🟡 **VERTEX of a polyface mesh, face record (type 14)** — R13 on — Rodeo: reads — four vertex indices (BS each, 0 for none), kept as the face's corners
- [ ] 🟡 **POLYLINE, 2D (type 15)** — R13 on — Rodeo: reads — flags (the vertex-fit and spline-fit bits 8, 16 and 64 removed), curve type (read and dropped), start and end width (dropped), thickness, elevation, extrusion. Vertices follow as objects of their own and are joined to it by owner
- [ ] 🟡 **POLYLINE, 3D (type 16)** — R13 on — Rodeo: reads — spline fit (dropped), closed flag (bit 0). The 3D flag (8) is set; vertices follow
- [ ] 🟡 **POLYLINE, polyface mesh (type 29)** — R13 on — Rodeo: reads — vertex and face counts (read and dropped); the flag 64 is set; vertices and faces follow
- [ ] 🟡 **POLYLINE, polygon mesh (type 30)** — R13 on — Rodeo: reads — flags, smooth type, M and N counts and densities (all kept as 70 to 75)
- [ ] 🟡 **ARC (type 17)** — R13 on — Rodeo: reads — centre, radius, start and end angles (as degrees), extrusion. Thickness (BT) is read and dropped, so a thick arc draws flat
- [ ] 🟡 **CIRCLE (type 18)** — R13 on — Rodeo: reads — centre, radius, extrusion. Thickness is read and dropped
- [ ] 🟡 **LINE (type 19)** — R13 on — Rodeo: reads — both ends in x and y (the end as a DD change from the start from R2000). The z values are read when the flat bit is off and dropped, so only x and y come in. Thickness and extrusion are not read, so a line in a turned plane is taken as in the world
- [ ] 🟡 **DIMENSION, ordinate (type 20)** — R13 on — Rodeo: reads — the clone insertion point (group 12) and the block the dimension draws through (its anonymous block, by handle). The text middle point (11), the typed override text (1), the defining points (10, 13, 14, 15, 16) and the measured angle are read as the DXF twin gives them (checked on every public DIMENSION file); the drawing still comes from the block
- [ ] 🟡 **DIMENSION, linear (type 21)** — R13 on — Rodeo: as type 20 (drawn from its anonymous block; defining points and override text read as in type 20; drawn from the block)
- [ ] 🟡 **DIMENSION, aligned (type 22)** — R13 on — Rodeo: as type 20
- [ ] 🟡 **DIMENSION, angular 3-point (type 23)** — R13 on — Rodeo: as type 20
- [ ] 🟡 **DIMENSION, angular 2-line (type 24)** — R13 on — Rodeo: as type 20
- [ ] 🟡 **DIMENSION, radius (type 25)** — R13 on — Rodeo: as type 20
- [ ] 🟡 **DIMENSION, diameter (type 26)** — R13 on — Rodeo: as type 20
- [ ] 🟡 **POINT (type 27)** — R13 on — Rodeo: reads — insertion point only. Thickness, extrusion and the x-axis angle are not read; the point style ($PDMODE) is not applied
- [ ] 🟡 **3DFACE (type 28)** — R13 on — Rodeo: reads — four corners (the first raw and the rest as changes from the one before from R2000) and the invisible-edge flags (70), or none when the no-flags bit is set; a triangle's fourth corner is its third
- [ ] 🟡 **SOLID (type 31) and TRACE (type 32)** — R13 on — Rodeo: reads — four corners (in the OCS), elevation read and dropped, extrusion. Thickness is read and dropped
- [ ] 🟠 **SHAPE (type 33)** — R13 on — Rodeo: — — its record is located and counted as skipped (shape number, style and insertion not decoded)
- [ ] 🟡 **VIEWPORT (type 34)** — R13 on — Rodeo: reads — the paper-space viewport's centre, width and height (all releases), and from R14 on the view centre, view height and the scale fields as the DXF VIEWPORT gives them (checked against the twins). Frozen layers and the other viewport fields are not read; R13 takes the first fields only, since its layout past the height does not match its twin. The viewport is not used to pick the sheet's view
- [ ] 🟡 **ELLIPSE (type 35)** — R13 on — Rodeo: reads — centre, major axis end, extrusion (3BD), axis ratio, start and end parameters (in radians). No thickness in the spec
- [ ] 🟡 **SPLINE (type 36)** — R13 on — Rodeo: reads — flags (closed, periodic, rational), degree, knots, control points with weights, fit points, end tangents (given only when set). From R2013 the scenario (fit or control) follows the knot-parameter field, not checked on a sample. Knot and control tolerances are read and dropped
- [ ] 🟡 **REGION (type 37), 3DSOLID (type 38), BODY (type 39)** — R13 on — Rodeo: reads — ACIS data for the solid: before R2013 from the entity (version 1: blocks of ciphered SAT text; version 2: the SAT or SAB data up to its end marker), from R2013 from the AcDsPrototype_1b section by handle. The wireframe data (points, isolines, silhouettes) is stepped over. The B-rep itself is read by `acis.ts`, see [sat.md](sat.md)
- [ ] 🟡 **RAY (type 40), XLINE (type 41)** — R13 on — Rodeo: reads — the point (3BD) and the unit direction (3BD): a RAY runs from its point to the drawing's extents, an XLINE both ways (the extents as the DXF walker takes them: the drawn things' bounds grown by a tenth of the larger side). A ray past them that points away is skipped and counted. Checked: `dwg.check.ts` (built R2000 RAY and XLINE) and `example_2000`: RAY and XLINE match the DXF twin to floating-point precision
- [ ] 🟠 **OLEFRAME (type 43)** — R13 on — Rodeo: — — located and counted as skipped; the OLE object's data is not read (the older form of OLE2FRAME)
- [ ] 🟡 **MTEXT (type 44)** — R13 on — Rodeo: reads — insertion point, direction, height, attachment, text (as stored, with inline codes such as `\P` not interpreted here), and its text style (font, width factor, oblique) applied through the style handle. Rectangle width and height, drawing direction, line spacing, background and columns are read and dropped
- [ ] 🟡 **LEADER (type 45)** — R13 on — Rodeo: reads — annotation and path type, and the path's points. The arrowhead, the dogleg and the text or block at its end (other objects) are not read
- [ ] 🟡 **TOLERANCE (type 46)** — R13 on — Rodeo: reads — before R2004 a BS and two BDs (height and dimension gap, not kept), then insertion (3BD), x direction (3BD), normal (3BD), text (TV or TU), dimension style handle. Drawn as its text in a closed box about it, as the DXF walker does. Checked: `example_2000`: the box and the insertion point match the DXF twin; the text matches apart from `^J`, which is a line break here and a space in the DXF text
- [ ] 🟡 **MLINE (type 47)** — R13 on — Rodeo: reads — scale, justification, base point, extrusion, flags (3 closed, 1 open, as ACadSharp reads them), style line count (RC), vertex count (BS); then each vertex: position, direction, miter (3BD each), and for each style line its segment parameters and area fill parameters (BS counts, BD values). The element offsets come out as the DXF walker draws them. Dashes, caps, fills and the MLINESTYLE are not read. Checked: `example_2000`: its four vertices and both elements match the DXF twin to floating-point precision; `dwg.check.ts` (a built two-element MLINE)
- [ ] 🟡 **LWPOLYLINE (type 77)** — R13 on — Rodeo: reads — flags (closed, and the counts of vertices, bulges, vertex ids and widths), constant width (43, the pen weight unless the entity has its own 370), elevation and thickness (dropped), extrusion, vertices (the first raw, the rest as DD changes from R2000), bulges, then vertex ids (read and dropped) and per-vertex start and end widths (40 and 41, read and not drawn as a taper). Checked: `dwg.check.ts` (a built polyline with ids and widths reads its two vertices and keeps its width as the weight); `dxf.check.ts` (the weight rule)
- [ ] 🟡 **HATCH (type 78)** — R13 on — Rodeo: reads — from R2004 the gradient (its first colour as 421, with a gradient flag); elevation, extrusion, pattern name, solid fill flag, associativity; loops as polylines (bulges, closed, points) or as edges (lines, arcs, ellipse arcs, splines with their control points, weights and knots); pattern lines (angle, origin, offset, dashes) when not solid; pixel size when the loop is derived. The seed points are not read; the count of a loop's source objects is read and dropped (their handles are in the handle stream)
- [ ] 🟡 **MESH (class MESH, R2010 on)** — R2010 on — Rodeo: reads — version, blend crease, subdivision level, vertices (as 3D points) and the face list (each face's corner count and indices). The subdivision levels, edges and creases are not read: the base cage is drawn
- [ ] 🟡 **ACAD_TABLE (class)** — R2010 on — Rodeo: reads — as INSERT of its anonymous block, which holds the table's lines and cell text; the table's own cell and row data is not read
- [ ] 🟡 **MULTILEADER (class, R2010 on)** — R2010 on — Rodeo: reads — the context (leader roots with points and dogleg, the text as MTEXT or the block by handle, scale and rotation), path type, landing and dogleg flags, arrowhead (by handle; "none" and the default are told apart by `_NONE` and a null handle), content type, text and block attributes. The leader line colour, weight and style and most text fields are read and dropped
- [ ] 🟠 **ARC_DIMENSION and LARGE_RADIAL_DIMENSION (classes)** — R2010 on — Rodeo: reads — read as DIMENSION (through their anonymous block); the defining points are dropped
- [ ] 🟠 **IMAGE (class) with IMAGEDEF and IMAGEDEF_REACTOR** — R2010 on — Rodeo: — — the image entity is class-defined and counted as skipped; the picture file path and the clip boundary are not read
- [ ] 🟡 **WIPEOUT (class)** — R13 on (a class object) — Rodeo: reads — the class fields (common data, class version, insert point, u and v vectors, size, flags, clip state, brightness, contrast, fade, clip mode from R2010, clip boundary) are read and emitted as the DXF WIPEOUT codes (90, 10 to 13, 70, 280, 71, 91, 14 and 24), which `dxf.ts` draws as a paper-coloured fill. Matches the DXF twin on each of the seven R13 to 2018 samples that have one, with `DWG_SAMPLES`. Its mask is not applied to what is under it beyond that fill
- [ ] 🟠 **PDF, DWF and DGN underlays (classes PDFUNDERLAY, DWFUNDERLAY, DGNUNDERLAY)** — R2010 on — Rodeo: — — class entities counted as skipped; the underlay's file and clip are not read
- [ ] 🟠 **POINTCLOUD and related point-cloud objects (class)** — R2013 on — Rodeo: — — counted as skipped; the point data is not read
- [ ] 🟠 **LIGHT, SUN and surfaces (classes or entity types with no reader)** — R2007 on — Rodeo: — — class entities counted as skipped; their data is not read (the SUN object is a non-graphic object, see below)
- [ ] 🟡 **ACAD_PROXY_ENTITY (type 498, as Rodeo's table lists it)** — R2000 on — Rodeo: reads — its proxy graphic is drawn (see the proxy graphics line). Counted as skipped when it has no graphic, or the graphic is refused. See Open questions for the number
- [ ] 🟠 **Class entities with no decoder (any class name not decoded above)** — all — Rodeo: — — counted as skipped under their class name; a class number with no class record is passed over without a count

### Table records and control objects

Code: `web/src/import/dwg.ts` (`readObject`, `blockHeader`, `layerRecord`, `lineTypeDashes`)

- [ ] 🟡 **BLOCK_HEADER (type 49)** — R13 on — Rodeo: reads — name, anonymous, has-attributes, xref and overlay bits, loaded bit, owned-object count (R2004 on, not for xrefs), base point, and for an xref or overlay its file path (TV). The block's entities come through their owner handle. `*Model_Space` and `*Paper_Space` are found by name
- [ ] 🟡 **LAYER (type 51)** — R13 on — Rodeo: reads — name; the on/frozen bits (R2000 on: flag bits 1 frozen, 2 off; R13 and R14: frozen and off bits); the weight index (bits 5 to 9 of the flags, R2000 on); the colour (index or true colour; a negative index is off); external reference block, plot style, material and line type handles. Frozen in new viewports, locked and plot flags are not kept
- [ ] ⬜ **BLOCK_CONTROL (type 48), LAYER_CONTROL (50), STYLE_CONTROL (52), LTYPE_CONTROL (56), VIEW_CONTROL (60), UCS_CONTROL (62), VPORT_CONTROL (64), APPID_CONTROL (66), DIMSTYLE_CONTROL (68), VP_ENT_HDR_CONTROL (70)** — R13 on — Rodeo: — — the table controls are not read; the tables are read from their records
- [ ] 🟡 **LTYPE (type 57)** — R13 on — Rodeo: reads — name, description (read and dropped), pattern length, alignment, and the dash list: each dash's length (BD) is kept; its shape number, offsets, scale, rotation and shape flags are read and dropped. Used for drawing dashed lines (scaled by $LTSCALE)
- [ ] 🟡 **STYLE (type 53)** — R13 on — Rodeo: reads — name (through the table), font file (3), big font (dropped), fixed height (40; a fixed height wins over the entity's own), width factor (41), oblique angle (50, radians turned to degrees). A TEXT, ATTRIB or MTEXT takes the style its style handle names, as the DXF path does for group 7. Generation flags are not read. Checked: `dwg.check.ts` (a built R2000 file: width 0.75 and oblique 0.5 radians on a TEXT; fixed height 3; a plain TEXT has no font), and the public samples' texts match their DXF twins' fonts and heights
- [ ] 🟡 **VIEW (type 61)** — R13 on — Rodeo: reads — the named views of the VIEW table: name (from the table preface), height, width, centre (2RD), target (3BD), direction (3BD), twist, lens, front and back clip, and the view mode (BS, bit 0 = perspective). They reach `DxfDrawing.views` for DWG as they do for DXF. Checked: dwg.check.ts on built R2000 and R2004 files (a parallel TOP and a perspective EYE, targets read), and with `DWG_SAMPLES` the views of example_2000 and LiveSection1 match their twins' VIEW entries. Not checked: a perspective view in a real file (no sample with one), the clip values (not compared), and the LibreDWG spec's 4-bit view mode, which the samples do not bear out (BS is what matches)
- [ ] ⬜ **UCS (type 63), VPORT (type 65), APPID (type 67), DIMSTYLE (type 69), VP_ENT_HDR (type 71)** — R13 on — Rodeo: — — user coordinate systems, viewport settings, application ids and dimension styles are not read. The DIMENSION's own block carries its drawing, so dimension styles do not change what is drawn
- [ ] ⬜ **GROUP (type 72) and MLINESTYLE (type 73)** — R13 on — Rodeo: — — group membership and multiline styles are not read
- [ ] ⬜ **LAYOUT (type 82) and PLOTSETTINGS** — R2000 on — Rodeo: — — the layouts are not read; paper space is taken from the `*Paper_Space` block when model space draws nothing, and its paper size is not read
- [ ] ⬜ **ACDBPLACEHOLDER (type 80), VBA_PROJECT (type 81), LONG_TRANSACTION (type 76)** — R13 on — Rodeo: — — non-graphic objects passed over (not decoded; not counted)

### Non-graphic objects

Code: `web/src/import/dwg.ts` (`readObject`, `dictionaryOf`, `invertedMark`, `spatialFilter`)

- [ ] 🟡 **DICTIONARY (type 42)** — R13 on — Rodeo: reads — its entries (names as TV, handles after the object's own). Every dictionary is kept by handle; only ACAD_FILTER, SPATIAL and ACAD_XREC_ROUNDTRIP are looked up. Its other fields (cloning, hard owner) read and dropped
- [ ] 🟡 **XRECORD (type 79)** — R13 on — Rodeo: reads — its data bytes are scanned for the text ACAD_INVERTEDCLIP_ROUNDTRIP (so a clip that shows what is outside is marked). Its typed values are not decoded
- [ ] 🟡 **SPATIAL_FILTER (class)** — R13 on — Rodeo: reads — the boundary points (a BS count, then raw 2D points), the 24 doubles of the two matrices, the clip-on flag. Normal, origin and front and back clip distances are read and dropped. Used by XCLIP
- [ ] ⬜ **DICTIONARYWDFLT, DICTIONARYVAR and other dictionary-like objects** — R13 on — Rodeo: — — non-graphic objects passed over
- [ ] 🟡 **SORTENTSTABLE (class-defined object, name SORTENTSTABLE)** — R2000 on — Rodeo: reads — its block and its sort handles (the count and the handles in the data stream, the entity handles in the handle stream) give each entity a draw key; model space, paper space and blocks draw in that order, entities with no key keep file order, and an entity of handle 0 (deleted) is left out. Checked: dwg.check.ts on built R2000 and R2004 files (a lower sort key draws first; a deleted entry is left out; from R2004 a block's owned list gives the order); with `DWG_SAMPLES`, every R2004 to R2018 sample with a DXF twin draws in the twin's entity order by type and layer. The R13 and R2000 samples with twins (example_r13, example_2000) still differ, see Open questions. Owner, reactors and xdic of the table are not read
- [ ] ⬜ **Dynamic block parameters and actions (BLOCKVISIBILITYPARAMETER, BLOCKPOLARPARAMETER and other class objects)** — R2007 on — Rodeo: — — passed over. A dynamic block is drawn in the state its block holds; its parameters and visibility states are not applied
- [ ] ⬜ **FIELD, FIELDLIST and the associative objects (ACDBASSOCNETWORK and the like)** — R2007 on — Rodeo: — — passed over; field text is drawn as stored
- [ ] ⬜ **MLEADERSTYLE, TABLESTYLE, MATERIAL, VISUALSTYLE, SCALE, SUN and LIGHT settings objects** — R2007 on — Rodeo: — — passed over. The styles behind MULTILEADER and ACAD_TABLE are not read; materials and the sun are not used
- [ ] ⬜ **ACAD_PROXY_OBJECT (class, non-graphic)** — R2000 on — Rodeo: — — passed over; the proxy's data is not kept

### Xrefs, XCLIP and 3D solids

Code: `web/src/import/dwg.ts` (`blockHeader`, `partsOf`, `clipOfInsert`, `modelerEntity`, `acisData`, `acisOfPrototype`); `web/src/import/xclip.ts`

- [ ] 🟡 **External references (xref blocks and overlays)** — R13 on — Rodeo: reads — the block's name, its file path (TV) and its base point. The walk lists each xref by name; `dwgSource` reads the file it names (files dropped with the drawing are used, otherwise a dialog asks for them). An overlay is not drawn inside another xref. Its layers come in named with the xref prefix (as `SITEPLAN|WALLS`)
- [ ] 🟡 **XCLIP (clipped inserts)** — R13 on — Rodeo: reads — from an INSERT's extension dictionary: ACAD_FILTER, then SPATIAL, then the SPATIAL_FILTER record; an inverted clip (ACAD_INVERTEDCLIP_ROUNDTRIP in its dictionary's XRECORD) is not clipped and is drawn whole. `xclip.ts` cuts lines, polylines and arcs where they cross the boundary, intersects fills (polygon-clipping), keeps a point or text whose insertion point is inside; 3D faces, meshes and solids are drawn whole; text is not cut letter by letter
- [ ] 🟡 **Solids, regions and bodies: ACIS data before R2013** — R13 to R2010 — Rodeo: reads — the entity's data after its wireframe block: an unknown bit, a version (1 or 2), then SAT blocks with the character swap undone (version 1) or the data up to the end marker (version 2); line ends made LF. SAB binary kept as is. The data is handed to `acis.ts` (see [sat.md](sat.md)); the entity's other fields are not read
- [ ] 🟡 **Solids, regions and bodies: ACIS data from R2013 (AcDsPrototype_1b section)** — R2013 on — Rodeo: reads — the section's file header gives its segment, schema and data indexes; schemas list their properties; a record whose schema has an ASM_Data property holds the solid's data, which may be spread over blob pages. A section that fails to read leaves the solids without data (counted)
- [ ] 🟠 **Wireframe data of solids (point, isolines, silhouettes)** — R13 on — Rodeo: — — stepped over; not drawn

### Releases before R13 (dwgOld.ts)

Code: `web/src/import/dwgOld.ts` (`readOldDwg`, `readEntities`, `readBlocks`, `decode`, `commonOf`); the layout follows LibreDWG's decode_r11.c and dwg.spec for these releases, checked against the public samples and their DXF twins (`dwgOld.check.ts`)

- [ ] 🟡 **Header: entity and block addresses, and five table locators** — AC1004, AC1006, AC1009 — Rodeo: reads — entities start and end at 0x14 and 0x18, blocks at 0x1C with their size at 0x20; locators at 0x2C, 10 bytes each (BLOCK, LAYER, STYLE, LTYPE, VIEW): size RS, number RS, flags RS, address RL. Other header variables are not read
- [ ] 🟡 **Object records (size chain)** — AC1004, AC1006, AC1009 — Rodeo: reads — type RC, flag RC, size RS (counted from the type byte, so the next record is at start plus size), layer RS, options RS, then the extras the flag names (paper byte, colour, line type, elevation, handle). R11 records carry two trailing bytes. Types above 127 are deleted objects and are skipped
- [ ] 🟡 **Extended entity data (EED)** — AC1004, AC1006, AC1009 — Rodeo: — — one block: an RS size, then that many bytes, stepped over and not kept, so application data is lost. ACEB10.dwg has EED on its entities and reads with no object unread
- [ ] 🟡 **BLOCK, LAYER and LTYPE table records** — AC1004, AC1006, AC1009 — Rodeo: reads — 37, 37 and 187 bytes in R9 and R10, 45, 41 and 191 in R11 (two more bytes after the name); layer colour (a negative colour is off) and line type index; line type dash lists. A block record's offset finds its BLOCK entity in the blocks section
- [ ] 🟡 **STYLE table records (194 and 198)** — AC1004, AC1006, AC1009 — Rodeo: reads — the name (32 bytes after the flag byte), width factor (41), oblique (49), fixed height (33) and primary font (66); R11 has two more bytes after the name, so each field after it is two bytes further on. Checked: `dwgOld.check.ts` (a built STYLE "NOTE" with font romans, width 0.5, oblique 0.25 read through a TEXT that names it by index). VIEW (61) is not read
- [ ] 🟡 **LINE, POINT, CIRCLE, ARC, TRACE, SOLID, 3DFACE and 3DLINE** — AC1004, AC1006, AC1009 — Rodeo: reads — R9 lines and faces are 2D (per-corner z flags on 3DFACE); R10 and R11 lines hold z unless flag 4 says 2D; points hold z from R10; arc angles are radians in the file and degrees here; TRACE and SOLID corners carry the elevation in groups 30 to 33
- [ ] 🟡 **TEXT** — AC1004, AC1006, AC1009 — Rodeo: reads — insertion point, height, value (a 16-bit length), and rotation, width factor, oblique, justification and alignment by option bits; the style index (option 0x08, a STYLE record by its table index) names the font, and the TEXT takes that style's font name, width and oblique; the generation flags are skipped
- [ ] 🟡 **INSERT** — AC1004, AC1006, AC1009 — Rodeo: reads — block index (the block is `*OLD` plus its table index), point, scales in x, y and z and rotation by option bits 1, 2, 4 and 8, column and row counts and spacings; an insert with attributes is marked (its attributes are not read)
- [ ] 🟡 **POLYLINE and VERTEX (2D)** — AC1004, AC1006, AC1009 — Rodeo: reads — flags, elevation, closed flag; vertices with point, widths and bulge; the SEQEND of an open polyline. Polyface and polygon meshes (option bits 16 and 32) are not drawn and their vertices are skipped
- [ ] 🟡 **JUMP (type 18) standing for a polyline header** — AC1004, AC1006 — Rodeo: reads — the JUMP record (size 8, no data of its own) is the header of the second polyline: option 0x8000 makes it closed. Its vertices and SEQEND follow and are read as usual. AC1004/entities.dwg and AC1006/entities.dwg match their DXF twins in full
- [ ] 🟡 **DIMENSION (23), aligned kind only** — AC1004, AC1006, AC1009 — Rodeo: reads — the kind byte (1 = aligned) at byte 42 (R9) or 50 (R10, R11) of the record; then the defining point (10), the text middle point (11, 2D), the extension origins (13, 14) with z from R10. Matches the DXF twins of AC1004, AC1006 and entities-2d.dwg (AC1009) point for point, group 70 included. The block index is the u16 at byte 8 of the record (2 in every sample: the anonymous `*D` block, which the DXF twin names `*D2`), and the block draws the dimension line, arrowheads and points, as the twin does: dwgOld.check.ts checks the block link and that each sample draws what its twin draws, by type (the twin's ATTRIB, an insert's attribute, left out). Not read: the other kinds (counted as skipped), and bytes 43 to 45 of the record (01 00 20 in every sample; meaning not known). AC1009 entities-3d.dwg also has one, read with no twin to compare
- [ ] 🟠 **SHAPE (4), ATTDEF (15), ATTRIB (16) and VIEWPORT (24) of R9 to R11** — AC1004, AC1006, AC1009 — Rodeo: — — located and counted as skipped. ATTRIB and ATTDEF inside an insert are not read
- [ ] ⬜ **R2.x and pre-R9 layouts (AC1.2, AC1.40, AC1.50, AC2.10, AC1002, AC1003)** — AC1.40 (1152 bytes), AC2.10 (2236), AC1003 (2.6; entities.dwg 3347 bytes, dim.dwg 4253) — Rodeo: — — refused with "Rodeo reads DWG files from R9 to 2018, not this early" and a save-as-DXF hint. Only the code at 0x00 was looked at: no header, section or record layout was read. AC1.40 has no DXF twin in the public folder; AC1003 and AC2.10 have entities.dxf twins in dxf/ for a later check. Whether a decoder for them is worth it is open

### Fonts and shapes (SHX)

Code: `web/src/import/dwg.ts` (no reader; text is drawn in the default font)

- [ ] 🟡 **Text style font names and width, oblique** — R13 on — Rodeo: reads — the font name (TTF or SHX), width factor and oblique angle from STYLE (see the STYLE line); the big font and the generation flags are not read
- [ ] ⬜ **SHX font files and big fonts** — all — Rodeo: — — a font file is not read; the survey (`dwg-2d`) lists three small open SHX parsers. Not used by Rodeo

## Open questions

- **Codes above 1032.** `fileOf` refuses any AC10xx above 1032 with a message to save as DXF or as an AutoCAD 2018 DWG (checked by dwgOld.check.ts with AC1033). No sample of a 2027 or later code has been seen, so whether a later release exists, and its layout, is not known.
- **AC1019 (2005).** The survey notes this code is defined but not used by any release. Rodeo refuses it. Whether any file carries it is not known.
- **Proxy entity number 498.** Rodeo's table lists 498 as ACAD_PROXY_ENTITY. The ODA spec numbers proxies by class (500 and up), and this number was not checked against it or a file.
- **Section names.** The names beyond the five wanted (AcDb:Preview, AcDb:SummaryInfo and so on) come from ACadSharp's list from memory of its source. They were not checked against a file in this sweep.
- **Object type numbers.** The fixed numbers for entities and controls that Rodeo decodes were checked by the code and by the checks; those in the table above that Rodeo does not decode (e.g. 33 SHAPE, 40 RAY, 46 TOLERANCE, 73 MLINESTYLE, 80 PLACEHOLDER, 81 VBA_PROJECT, 82 LAYOUT) are from the ODA object-type list as recalled, not checked against the spec text in this sweep.
- **Thickness and extrusion dropped.** ARC, CIRCLE, POINT, SOLID, TRACE and LWPOLYLINE read their thickness and drop it; LINE does not read its thickness or extrusion at all. The DXF walker never reads group 39, so the drawing matches the walker for now. Walker gap for dxf.ts (not owned here): a tilted-OCS entity with a nonzero elevation drops its normal's z term when projected to plan (circle with normal (0, 0.6, 0.8) and centre (5, 2, 3) lands at plan (5, -0.16) instead of (5, 2)).
- **LWPOLYLINE widths.** Per-vertex start and end widths are read and kept as groups 40 and 41 on each vertex, and the constant width as group 43. The DXF walker does not draw 40 or 41 (`lwVertices` ignores them), so no taper is drawn. Walker diff for dxf.ts, not owned here: read 40 and 41 per vertex and draw the taper as a filled strip. No public sample checked uses the widths.
- **Text style.** STYLE (53) is read, so each TEXT, MTEXT and ATTRIB takes its style's font name, width factor and oblique. Rodeo draws the text in its own font, so the glyph shapes still differ from AutoCAD's; the font name is kept with the text.
- **ATTRIB tag.** The attribute's tag is read and dropped, so only values come in. Whether anything in the DXF walker needs the tag is not checked.
- **Header variables.** Only $INSUNITS and $LTSCALE are kept. The read-past count depends on the ODA variable order for each release. An error there sets units wrongly with no message (it falls back to unitless).
- **Maintenance byte.** The R2010 and R2013 extra fields are gated on the maintenance byte being above 3. Files with a lower value in those releases were not checked.
- **Pre-R13 JUMP record.** Resolved for AC1004 and AC1006: the JUMP is the second polyline's header; option 0x8000 makes it closed. The DXF twins show 70 = 1 on that polyline, and both entities.dwg files match their twins in full.
- **Pre-R13 DIMENSION and its anonymous block.** The aligned kind's points are read and match the twins, and the block index at byte 8 links the anonymous block (`*D`, `*D2` in the twin), which draws the dimension line, so the DWG draws the dimension as the twin does (dwgOld.check.ts). Other kinds are not read, and bytes 43 to 45 are not decoded. dwg.check.ts still skips these pre-R13 twins for the drawing comparison.
- **DWG draw order.** SORTENTSTABLE sets the order of model space, paper space and blocks from R13 on (see the SORTENTSTABLE line). From R2004 every sample with a twin matches it. The R13 example (`example_r13.dwg`, entity 1521: LINE against the twin's MTEXT, on TAVOLO_3) and the R2000 example (`example_2000.dwg`, entity 225: LINE against MTEXT, on Tavolo 3) still draw in a different order from their twins, and the reason is not known: the entity prev/next links that the R13 to R2000 layout carries were read as 0 in many records and did not reproduce the twins' order. The gap is logged as a note by dwg.check.ts, not a failure. dxf.ts's sort (`inDrawOrder`) is not used by the DWG path.
- **SORTENTSTABLE handle stream.** The sort handles are read from the data stream (the handle-stream read gave invalid codes), and the entity handles from the handle stream; the table's owner handle, reactors and xdic are not kept. Only the two samples that carry the table with a twin are checked for order (R2004 to R2018).
- **INSERT attributes before R13.** The attribute values (ATTRIB) inside a pre-R13 INSERT are not read, so the twins' ATTRIB entries are not drawn (dwgOld.check.ts leaves them out of its drawing comparison).
- **Pre-R13 block names.** The DWG names the block `*D` and the DXF names it `*D2`, numbered where names repeat. Blocks are matched by their place in the table.
- **WIPEOUT.** Read since 2026-12-06 from the class fields (see the WIPEOUT line). The seven R13 to 2018 samples with a DXF twin match it, and dwg.check.ts no longer prints the known-gap note. AC1014/example_r14 and AC1014/Leader keep their MULTILEADER as proxies in the twin and are excluded (`PROXY_MULTILEADER_TWINS`).
- **Checks run.** The built R2000 and R2004 files are small (two layers, a line, a text, a block with a circle and an insert). This sweep also ran `DWG_SAMPLES` for dwg.check.ts and dwgOld.check.ts (see Test files above). Statuses for R13 to R2018 are 🟡 unless a line says otherwise.
- **Object map CRC.** The CRC after each object map run is stepped over, not checked. A damaged map is read as far as it parses.
- **Reed-Solomon.** R2007 system pages are read without correction. A damaged file is not repaired and may read wrong without an error.
- **Encryption.** Encrypted sections fail with "password protected". Whether AutoCAD's own password protection uses this flag was not checked on a file.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. Find the R13 and R2000 draw-order rule (example_r13 entity 1521, example_2000 entity 225: LINE drawn against the twin's MTEXT). The links were read as 0 in many records, so the next step is the R2000 entity-link layout against the ODA spec text. Moves the SORTENTSTABLE line to ✅ for R13 to R2000.
2. Decide on the R2.x layouts (AC1.40, AC2.10, AC1003): read them (their layouts are not known yet) or keep the refusal. Moves the R2.x row from ⬜ toward 🟡 only if a file matches a twin.
3. Confirm the R2013 ACIS prototype reader and the version-2 solid data on samples from each of R2013 to R2018 (`DWG_SAMPLES`), and record the result on the solid lines. The ACIS info lines in dwg.check.ts show 0 bytes differ for the R2013 sample and 4 to 12 bytes differ after the first 128 on the R2018 sample: check whether those bytes are real differences. Moves the solid lines from 🟡 to ✅ where they match.
4. Read the sections named beyond the three read (AcDb:AppInfoHistory, AuxHeader, RevHistory) against files, if a sample holds them.
5. Read the UCS and VPORT tables (VIEW was read on 2026-12-06). Moves those ⬜ lines toward 🟡.
6. Find a file with a perspective VIEW to confirm the view mode bit (BS bit 0), which is not checked against any sample yet.
7. Decode the pre-R13 INSERT attributes (ATTRIB), so the twins' ATTRIB entries are read as well as their inserts. Moves the pre-R13 INSERT line toward ✅.
