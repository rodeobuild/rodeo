# Archicad library parts and GDL (.gsm, .gdl)

A library part is one Archicad object (a door, window, lamp, chair, plant, stair part, railing part…) saved as a `.gsm` file. Its shape and its plan symbol are not stored as geometry: they are scripts in **GDL**, Archicad's BASIC-like language, plus a parameter list (PARD) and some binary data. A `.gsm` is a section directory over a few text scripts (1DSC master, 2DSC, 3DSC, PRSC, UISC, VLSC, FMSC/BMSC) and a few binary ones (PARD, ANCS, and 3DBN for parts converted from other programs). The file is custom binary, Graphisoft's own, and closed; the scripts are text and the GDL language is documented in Graphisoft's GDL Reference Guide (public, https://gdl.graphisoft.com/reference-guide). Library parts reach Rodeo inside an Archicad project ([pln.md](pln.md)), which packs every part it places; a `.gsm` on its own is not opened, and a standalone `.gdl` text file is not opened either. Rodeo runs each part's scripts in its own interpreter (`web/packages/archicad/src/gdl/`), so a placed part comes in as its real 3D body and plan symbol; nothing is written back. Graphisoft's XML and HSF text forms of a part (`LP_XMLConverter`) are not read.

| | |
|---|---|
| Kind | library |
| Extensions | `.gsm`, `.gdl` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md) has no library-part rows; the versions below are the ones the code and commits name |
| Byte notes | the layout comments at the top of `web/packages/archicad/src/libparts.ts` (container, packed library, element parameter lists), `web/packages/archicad/src/pard.ts` (PARD), `web/packages/archicad/src/gdl/binary.ts` (3DBN) and `web/packages/archicad/src/gdl/README.md` (the interpreter); no FORMAT.md section |
| Rodeo code | read: `web/packages/archicad/src/libparts.ts`, `web/packages/archicad/src/pard.ts`, `web/packages/archicad/src/gdlParts.ts`, `web/packages/archicad/src/gdl/` (lexer, parser, interpreter and command modules, host); write: none; in Rust (2026-12-09, slice F1 of the archicad port): `web/packages/archicad/rust/src/gdl/` (lexer.rs, parser.rs, ast.rs: a typed Program the interpreter's later slices will run directly; archicad.wasm's op 300 lex and op 301 parse, probe-only: parse is faster on the largest public script, 268 ms against 362, but nothing runs the Rust Program yet; nesting past 200 levels is handed to the TypeScript); slice F2a (2026-12-09): `rust/src/gdl/runtime.rs` (values, matrices, the coordinate stack, draw state, arcSegments, Model3, Plan2, PartMaterials, the runtime and a command registry), `functions.rs` (every built-in function, the seeded RND) and `attribute_requests.rs` (REQUEST over the project's attributes), probes 302 to 312, nothing routed until the interpreter runs in Rust; the interpreter in Rust (2026-12-11, slice F2b): `web/packages/archicad/rust/src/gdl/interp.rs` runs a parsed script against the runtime (op 320), handing a command it doesn't have yet, a lone surrogate and a value nested past 100 levels to the TypeScript; probe-only, as fast as the TypeScript (3.1 s against 3.0 on the check's runs) and nothing calls it until the command modules are ported; the 2D commands in Rust (2026-12-11, slice F3a): `web/packages/archicad/rust/src/gdl/polygon.rs` (contours, signedArea, triangulate; probes 321 to 323) and `prims2d.rs` (LINE2, RECT2, ARC2, CIRCLE2, TEXT2, RICHTEXT2, the POLY2 family, WALLBLOCK2, SPLINE2, TEXTBLOCK, PARAGRAPH, STYLE, LINE_TYPE, FILL and the hotspots), run by op 320, which now returns the plan's items; PROJECT2 and DRAWING3 (they read the part's 3D bodies) hand over; probe-only: 2D runs take 1.8 s in the module against 5.2 s in the TypeScript; the prisms and 3D primitives in Rust (2026-12-11, slice F3b): `web/packages/archicad/rust/src/gdl/prisms.rs` (PRISM_ and its family, SLAB_, CROOF_, BWALL_; probe 324 signedVolume) and `prims3d.rs` (BLOCK, BRICK, CYLIND, CONE, SPHERE, ELLIPS, ELBOW, PYRAMID, ARMC, ARME, RECT, POLY, PLANE, CIRCLE, ARC, LIN_, TEXT, PICTURE, LIGHT), run by op 320, which now returns the model's bodies; probe-only: 3D runs take 1.2 s in the module against 3.0 s in the TypeScript; a library part's parameter defaults (PARD) and the plan contours and bodies Archicad's import builds in Rust (2026-12-11, slice G1): `web/packages/archicad/rust/src/pard.rs`, `bodies.rs`, `host_inputs.rs` (ops 400 to 416), probe-only, both slower than the TypeScript (readPard 0.4–0.5×, the outline helpers 0.26×: most of the time is building the output objects); the stair and railing globals and parts (componentGlobals, railingGlobals, stairParts, railingParts) are still TypeScript only; a PARD section cut short now ends the list where it used to throw a RangeError, and an array whose values run out ends it where it used to be padded to the count the file gives; the globals Archicad hands stair and railing component parts, and the stair and railing parts drawn from the element's own data, in Rust (2026-12-11, slice G2): `web/packages/archicad/rust/src/component_globals.rs`, `stair_parts.rs`, `railing_globals.rs`, `railing_parts.rs` (ops 420 to 430), probe-only (stairs 0.86×, railings 0.41× the TypeScript on the largest public project with both: each call copies and reads the parts in again); a GUID that names an Object.prototype member no longer reads as a stair or railing record, and a tread level or rail profile that isn't finite is left out; GDL's sweeps, BODY primitives and binary bodies in Rust (2026-12-11, slice F3c): `web/packages/archicad/rust/src/gdl/sweeps.rs` (EXTRUDE, PYRAMID, REVOLVE and its variants, RULED, SWEEP, TUBE, TUBEA, COONS, MASS), `primitives.rs` (the BASE/VERT/EDGE/PGON/BODY primitives, brepFaces), `binary.rs` (the 3DBN section's layout and reader; BINARY still hands over, the run input carries no 3DBN section yet), probes 325 to 327; every command that makes points or faces now cuts its counts to the budget left before making them (fitCount, Runtime.room), and a polygon's triangulation is charged its quadratic work (corners² / 64, rounded up) so a profile of hundreds of thousands of corners is cut short where it ran for minutes; the 212 public 2D and 3D scripts run as before to the byte; still handed over: CUTPLANE, CUTPOLYA, GROUP, BINARY, lone surrogates; GDL's cuts and groups in Rust (2026-12-11, slice F3d): `web/packages/archicad/rust/src/gdl/cuts.rs` (CUTPLANE and its variants, CUTPOLY, CUTPOLYA, CUTSHAPE, CUTEND, the groups and their booleans through the csg crate; probes 328 to 335), wired into the interpreter so no cut or group command hands over; the cuts and their caps are charged to the budget (faces clipped, triangulations at corners² / 64) and their corner counts cut to the room left; the 212 public scripts run as before to the byte; still handed over: BINARY (no 3DBN section in the run input), ISECTLINES, lone surrogates |
| Checks | `web/packages/archicad/src/gdl/*.check.ts` (13 files), `web/packages/archicad/src/libparts.check.ts`, `web/packages/archicad/src/pard.check.ts`, `web/packages/archicad/src/componentGlobals.check.ts`, `web/packages/archicad/src/railingGlobals.check.ts`, `web/packages/archicad/src/railingParts.check.ts`; the sample-project checks run only when `GDL_CORPUS` is set; `web/packages/archicad/src/archicadGdlParseWasm.check.ts` (op 300 and 301 against lex and parse to the bit, errors by message: every script of every library part in the public projects, the hand-made scripts of parser.check and interp.check, and seeded cut and changed copies: 71,684 outcomes); `web/packages/archicad/src/archicadGdlRuntimeWasm.check.ts` (probes 302 to 312 against the TypeScript to the bit: 15,449 cases, with every built-in call with literal arguments in the public scripts); 2026-12-11 `web/packages/archicad/src/archicadGdlInterpWasm.check.ts` (the interpreter against the TypeScript: 3,725 runs of made-up scripts, targeted cases and the public library parts' 593 scripts, 3,564 finished in the module and the same, 161 handed over); 2026-12-11 `web/packages/archicad/src/archicadGdl2dWasm.check.ts` (op 320 with the plan against the TypeScript on the public library parts' 2D scripts, the gdl checks' 2D cases and seeded made-up 2D scripts: 1,843 runs, 1,516 finished in the module and the same, 327 handed over; 1,500 polygon probes); 2026-12-11 `web/packages/archicad/src/archicadGdl3dWasm.check.ts` (op 320 with the bodies against the TypeScript on the public library parts' 3D scripts and made-up ones: 1,475 runs, 1,140 finished in the module and the same, 1,378,997 faces; and the arc charges change no public run); 2026-12-11 `web/packages/archicad/src/archicadHostInputsWasm.check.ts` (readPard on 212 public library parts and 1,500 cut and changed PARD sections, every type tag; 6,000 made-up outlines and arcs with NaN, infinities and zero-length edges; the public projects' element outlines, 9,205 comparisons); 2026-12-11 archicadHostInputsWasm.check.ts widened (1,382 stair bodies; the railing globals, built-in bodies, bodies, lines and panel shares of 470 public railing parts and made-up railings); 2026-12-11 archicadGdl3dWasm.check.ts widened (REVOLVE{2..5}, RULED{2}, TUBE{2}, TUBEA, COONS{2}, MESH, MASS, PGON{2}, huge counts against the budget; probes 325 to 327; GDL_DUMP writes the TypeScript's public runs for a before-and-after compare); 3D over 1,258 runs: TypeScript 9.9 s, module 7.2 s; 2026-12-11 archicadGdl3dWasm.check.ts widened (53 cut and group edge-case scripts, 500 seeded made-up ones, probes 328 to 335; 1,846 runs finish in the module, TypeScript 11.4 s against 7.0) |
| References | Graphisoft's GDL Reference Guide (public: https://gdl.graphisoft.com/reference-guide), the basis of every command layout in the code; [GRAPHISOFT/vscode-gdl](https://github.com/GRAPHISOFT/vscode-gdl) (Archicad 29 GDL keyword set, GDL-XML and HSF; licence MIT per the survey), [byewind1/openbrep](https://github.com/byewind1/openbrep) (converts .gsm to HSF through Graphisoft's LP_XMLConverter), [malamalca/vscode-gdl-syntax-highlighter](https://github.com/malamalca/vscode-gdl-syntax-highlighter) (keyword list, stale since 2020), [runxel/GDL-sublime](https://github.com/runxel/GDL-sublime) (completion lists). Source: the open-source survey `arch-bim-a` |
| Test files | Graphisoft's public sample projects (Hillside House, Villa Patio, Grow, S-Office named in the checks); the Water Educational Center and Vacation Home samples; a private sample for the rest. Every check on real parts needs the packed-library corpus (see [web/packages/archicad/src/gdl/README.md](../../web/packages/archicad/src/gdl/README.md)) |
| Last swept | 2026-12-29 (dictionaries, HASKEY, groups, sloped prisms, 3DBN, locked parts; the rest 2026-12-06 against `81949346`) |

## Versions

Library parts have no version number of their own in Rodeo's docs. The rows are what the code distinguishes: the `.gsm` file's own format word (the u16 at +0x02), the parameter-record layout (`mm` or `WW`), and the GDL version a script is run as. The Archicad version of each `.gsm` is not known; the project's own version is in [pln.md](pln.md).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Older parts (`mm`) | Magic `mm` (not `WW`) at 0x00; format word not known | 64-byte PARD records; PARD count at +0x70, first record at +0x80. Section directory and scripts as in `WW` (the comment in `libparts.ts` says the layout is the same in all, but the older records are only read by the PARD reader) | 🟡 PARD read by layout guess; scripts as `WW` |
| Format 0x19 | `WW`, u16 0x19 | Reference layout: directory at 0x80, PARD count at +0x41, 72-byte records. Archicad version that wrote it not known | 🟡 directory and scripts read; PARD read; flags not decoded |
| Format 0x26 | `WW`, u16 0x26 | Same layout as 0x19 as far as the code reads it (the comment says "laid out the same in all") | 🟡 as 0x19 |
| Format 0x28 | `WW`, u16 0x28 | Same as 0x19 as far as the code reads it | 🟡 as 0x19 |
| Format 0x2b | `WW`, u16 0x2b | Same as 0x19 as far as the code reads it | 🟡 as 0x19 |
| Project packs of Archicad 25, 27 and 29 | Parts packed in `.pln`/`.pla` (see [pln.md](pln.md)); each `.gsm` keeps its own format word | Element parameter lists (VBElem::CurrentGDLParamList and kin) and the packed-library records are the same in 25, 27 and 29 (`libparts.ts`) | 🟡 read in all three; no Archicad 28 or 30 pack is named for library parts |
| GDL as Archicad 27 | Not in the file; the interpreter answers REQUEST PROGRAM_VERSION and ARCHICAD_VERSION with 2700 | Scripts see Archicad 27 answers (NAME_OF_PROGRAM "ArchiCAD") | 🟡 answers are fixed values, not per-part |
| GDL command variants `{2}` to `{6}` | Suffix on the command name in the script (`REVOLVE{3}`, `POLY2_B{5}`, `PROJECT2{4}`…) | Each suffix adds arguments or a mode. The interpreter takes the base name when a variant is not registered (interp.ts, `commandOf`). Notes per command in the ledger below | 🟡 most variants read; some not registered |
| GDL in Archicad 29 | Survey: Graphisoft's GDL keyword set and GDL-XML/HSF (`vscode-gdl`, Archicad 29) | Not known what 29 adds beyond the keyword set; no 29 script was checked against the interpreter for new commands | ❔ unknown: not separated from 27 |

## Ledger

Each line gives one part of the file or of the language, the Archicad versions it appears in where known, what Rodeo does with it, and what is still unknown. "supported" lines are ✅ or 🟡; "partly" lines are 🟡; "ignored" lines are 🟠 (recognised and skipped on purpose); "not drawn yet" lines are 🟠 (recognised, warn, draw nothing); commands the interpreter does not know are ⬜ (a warning, then skipped). Every script command that is not registered is skipped and counted as a warning, so one unknown word never stops a part.

### Library part file: header and section directory

Code: `web/packages/archicad/src/libparts.ts` (`readGsm`, `gsmScript`)

- [ ] 🟡 **Magic** — all — Rodeo: reads — `WW` or `mm` at 0x00 (`mm` is the older form); anything else, or a file under 0x80 bytes, is not a library part
- [ ] 🟡 **Format word** — all — Rodeo: reads — u16 at +0x02 (values 0x19, 0x26, 0x28, 0x2b seen); kept as `version` and used for nothing else
- [ ] 🟡 **Section count** — all — Rodeo: reads — u32 at +0x24
- [ ] 🟡 **Signature** — all — Rodeo: reads — 4 ASCII bytes at +0x28; kept as `signature`, not used
- [ ] 🟡 **Directory entry marker** — all — Rodeo: reads — `DAEH` at +0x30, checked; its u32 offset (0x80) and length at +0x34 are the directory's place
- [ ] 🟡 **Main GUID** — all — Rodeo: reads — 16 bytes at +0x48 as a Windows GUID (u32, u16, u16 little-endian, 8 bytes); the part's identity
- [ ] 🟡 **Revision GUID** — all — Rodeo: reads — 16 bytes at +0x58
- [ ] 🟡 **Header bytes not decoded** — all — Rodeo: —  — +0x08 to +0x23, +0x2c to +0x2f, +0x38 to +0x47, +0x50 to +0x57 and +0x60 to +0x7f are not read; the layout word differs between `WW` and `mm`
- [ ] 🟡 **Section directory entry** — all — Rodeo: reads — 16 bytes per entry from +0x80: name (4 bytes, stored reversed), u32 offset (+4) and u32 length (+8) from the file start; the last 4 bytes (+12) are not read. A section past the file's end refuses the whole file
- [ ] 🟠 **Section header (16 bytes)** — all — Rodeo: skips — each section starts with its name, `WW`, u16 version, u32 length and u32 0; `gsmScript` steps over the 16 bytes and reads the rest, so the header's version and length are not used

### Sections of a `.gsm`

Code: `web/packages/archicad/src/libparts.ts` (sections), `web/packages/archicad/src/gdl/host.ts` (`scriptsOf`, `binary`), `web/packages/archicad/src/pard.ts`

- [ ] 🟡 **1DSC master script** — all — Rodeo: reads (runs) — UTF-8 text, a BOM is skipped, lines ended by CR LF, LF or CR alone (82 scripts of the public samples, read as one line until 2026-12-29); run in front of 2DSC and 3DSC as one program, so labels and subroutines of the master are reached from them; a compile error is kept as a warning and the part is then drawn without it
- [ ] 🟠 **A script section's header (16 bytes)** — all — Rodeo: reads one bit — the u16 at +0x0e: bit 0 set on every section of a part saved with a password (2026-12-29: 38 placed parts of four public projects). Its text can't be read; Rodeo doesn't try, draws nothing for the part and says so. The rest of the header is not named
- [ ] 🟡 **2DSC plan script** — all — Rodeo: reads (runs) — compiled with the master in front; produces the plan symbol (`PlanItem`s)
- [ ] 🟡 **3DSC 3D script** — all — Rodeo: reads (runs) — compiled with the master in front; produces the 3D bodies. A part without 3DSC has no 3D from scripts
- [ ] ⬜ **PRSC parameter script** — all — Rodeo: — — named in `libparts.ts`; not compiled or run. Archicad runs it when a parameter changes (to check or set parameters); the effect of its statements is not reproduced
- [ ] ⬜ **VLSC values script** — all — Rodeo: — — named in `libparts.ts`; not run. The VALUES statements in 2D/3D scripts are skipped (see the interface area)
- [ ] ⬜ **UISC interface script** — all — Rodeo: — — named in `libparts.ts`; not read. The dialog (UI_*) commands are skipped silently
- [ ] ⬜ **FMSC and BMSC migration scripts** — all — Rodeo: — — named in `libparts.ts` (the migration of old parameter sets); not read
- [ ] 🟡 **ANCS ancestry** — all — Rodeo: reads — u32 count at +0x14, then from +0x30 pairs of main and revision GUIDs (32 bytes each), root first; `kindOf` takes the part's kind (door, window, skylight, lamp, object) from them; `readGsm` returns the list as `ancestry`
- [ ] 🟡 **PARD parameter defaults** — all — Rodeo: reads — u32 count at +0x41 (`WW`) or +0x70 (`mm`), records from +0x51 (or +0x80); see the parameter area below; read by `readPard` into the variables a run starts from
- [ ] 🟡 **3DBN binary 3D model** — all — Rodeo: reads (runs as BINARY) — `NBD3` header with layout word 4012 or 4020; a body's polygons, edges and corners; read only when a script says BINARY, a macro's from the macro's own file (2026-12-29); most parts of the embedded libraries seen are one BINARY and nothing else; layouts other than 4012 and 4020 are refused; line bodies (no polygons) are not drawn; stored materials are not read
- [ ] ⬜ **Other sections (keywords, comment, copyright, preview picture, call tree, MIGR tables, help text)** — all — Rodeo: — — not named in the code, the survey or any file read here; `readGsm` keeps every directory entry, so a later session can list the names a file holds
- [ ] 🟠 **Section bodies not read by name** — all — Rodeo: — — any other section is located by its directory entry and not decoded

### Packed library and placed parameter lists

Code: `web/packages/archicad/src/libparts.ts`

- [ ] 🟡 **LM::EmbeddedLibItem (the project's embedded library tree)** — 25 27 29 — Rodeo: reads — folder and file items: level by level from the root, a name, time (Unix seconds), size and the file itself; read in `libparts.ts`; its library parts are run like the packed ones (2026-12-29; until then their objects counted as missing), found by their main GUID, as one may have a packed part's name. Open: in a `.pln` with no packed library they are not used (4 placed in the public Austrian 30 sample, 18 in the German one)
- [ ] 🟡 **DatabaseLibraryContainerSymbolHeader** — 25 27 29 — Rodeo: reads — the file name of each `.gsm` and `.gdl` in the packed library (`01 00 01 00 01 00 03 00 00` then the name)
- [ ] 🟠 **DatabaseLibraryContainerLibPartHeader** — 25 27 29 — Rodeo: reads (names only) — the file name of the non-GDL files (images, text, lists); their contents are not used
- [ ] 🟡 **DatabaseLibraryContainerLibPartContent** — 25 27 29 — Rodeo: reads — file name, MIME type (`model/vnd.gs-gdl` for parts), a 4-letter tag, two time stamps and the file's bytes; not read unless the caller asks (`LIBPART_CONTENT_CLASS`, it is large)
- [ ] 🟡 **VBElem::LibPartReference** — 25 27 29 — Rodeo: reads — per placed element: the part's main and revision GUIDs, its file name and name, the subtype GUID (its parent in the ancestry), the library name and the references to its three parameter lists; the element's link to the part
- [ ] 🟠 **VBElem::PersistentLibPartID** — 25 27 29 — Rodeo: — — collected with the other library classes; its fields (main, revision GUIDs, file name, name) are not used beyond what LibPartReference gives
- [ ] 🟡 **VBElem::UserGDLParamList, CurrentGDLParamList, ProgramGDLParamList** — 25 27 29 — Rodeo: reads — `readGdlParams`: a block of u32 count, 8 zero bytes and 72-byte records, values in a data area; the Current list holds the values in effect and is what runs use; the Program list is a subset Archicad sets; the User list is usually the same. Descriptions are not kept here
- [ ] 🟡 **Placed element header (class version chain and the element's own fields)** — 25 27 29 — Rodeo: reads — the element header's version words (`09 00 83 00` in 29, `09 00 82 00` in 27, `07 00 04 00 82 00` in 25) are recognised; the 0x62 + 4n block after them is skipped in 29. Used by the opening, object and lamp readers (see [pln.md](pln.md))

### Parameter types

Code: `web/packages/archicad/src/pard.ts`, `web/packages/archicad/src/libparts.ts` (the same table in placed lists)

The type code is a u16 at the record's start. Codes 2, 3, 4 and 6 store an f64 in the 8-byte value; the others store an i32 in its low half; strings and separators have their own encoding. A parameter's array flag (u8 at +0x02) and dimensions (two u32s, 0 for a scalar) are read as well.

- [ ] 🟡 **PARD record (72 bytes, `WW`)** — all — Rodeo: reads — 16 bytes of data pointers (u32 offset from the section start, u32 length, u32 extra length, u32 0), then the record: type (u16 +0), array (u8 +2), flags (u8 +3, stored, not read), dimensions (u32 +4, +8), value (8 bytes at +0x10), name (32 bytes ASCII at +0x18). The data block starts one byte after the stored offset
- [ ] 🟡 **PARD record (64 bytes, `mm`)** — all — Rodeo: reads — the older form: data pointer at +0x38 inside each record; the layout is found by taking the first record that reads
- [ ] 🟡 **Flags byte of a parameter** — all — Rodeo: — — stored at record +0x03 in PARD and in placed lists; the bits are not interpreted. Hidden, fixed, bold and child flags are not known to be among them
- [ ] 🟡 **Integer (code 0)** — all — Rodeo: reads — i32 value; arrays of i32 from the data area
- [ ] 🟡 **Unknown (code 1)** — all — Rodeo: reads (as type "unknown") — the value is read as an i32 like the others; the code's meaning is not known
- [ ] 🟡 **Length (code 2)** — all — Rodeo: reads — f64, in metres (GDL's unit for lengths); feet-and-inch values are converted in the script's lexer, not here
- [ ] 🟡 **Angle (code 3)** — all — Rodeo: reads — f64 degrees
- [ ] 🟡 **Real (code 4)** — all — Rodeo: reads — f64
- [ ] 🟡 **Light switch (code 5)** — all — Rodeo: reads — i32; a lamp's on/off (`gs_light_switch`) is read from it
- [ ] 🟡 **Colour RGB (code 6)** — all — Rodeo: reads — f64 per component (0 to 1); a lamp's colour is three of these (`gs_color_red`, `gs_color_green`, `gs_color_blue`)
- [ ] 🟡 **Intensity (code 7)** — all — Rodeo: reads — i32 in the low half (`gs_light_intensity`); the scale is not checked
- [ ] 🟡 **Line type (code 8)** — all — Rodeo: reads — i32 attribute index; a name is looked up at run time only when a script gives one
- [ ] 🟡 **Material (code 9)** — all — Rodeo: reads — i32 index into the project's surfaces; PARD gives the default
- [ ] 🟡 **Fill pattern (code 10)** — all — Rodeo: reads — i32 index
- [ ] 🟡 **Pen colour (code 11)** — all — Rodeo: reads — i32 pen number
- [ ] 🟡 **String (code 12)** — all — Rodeo: reads — NUL-ended UTF-16 in the data area, one after another for an array; capped at 4096 characters
- [ ] 🟡 **Boolean (code 13)** — all — Rodeo: reads — i32 non-zero is 1; arrays of booleans too
- [ ] 🟡 **Separator (code 14)** — all — Rodeo: reads — no value; kept as a parameter so its position is known; shown by the interface only (not read)
- [ ] 🟡 **Title (code 15)** — all — Rodeo: reads — no value, as separators
- [ ] 🟡 **Building material (code 16)** — all — Rodeo: reads — i32 index into the project's building materials; a profile's or material's surface is answered by REQUEST (attributeRequests.ts)
- [ ] 🟡 **Profile (code 17)** — all — Rodeo: reads — i32 index into the project's profiles; used by REQUEST PROFILE_* answers
- [ ] 🟡 **Dictionary (code 18)** — all — Rodeo: reads as its i32 value, an empty dictionary — a dictionary parameter keeps no contents: it is empty until a script or a caller sets its keys (2026-12-29: Archicad 29's kitchen cabinets, whose `cabinetGeometry` is empty in every placed one); not known what the i32 means
- [ ] 🟡 **Arrays (any code with array flag set)** — all — Rodeo: reads — values row by row in the data area, f64 for codes 2, 3, 4, 6, i32 for the others (padded to 8 bytes); one or two dimensions; a PARD array of n may be stored as 1 by n
- [ ] 🟠 **Parameter descriptions** — all — Rodeo: — — the reader has a `description` field, but no part's description is read from the file
- [ ] ⬜ **Parameter validity and VALUES lists** — all — Rodeo: — — the value sets a VALUES statement gives in VLSC are not read (see the sections above)

### Lexing and parsing

Code: `web/packages/archicad/src/gdl/lexer.ts`, `web/packages/archicad/src/gdl/parser.ts`

- [x] ✅ **Comments with `!`** — all — Rodeo: reads — a `!` ends the line; checked by `parser.check.ts`
- [x] ✅ **Keywords and names are case-insensitive** — all — Rodeo: reads — every name and keyword is upper-cased for lookup; checked by the interpreter checks
- [ ] 🟡 **Numbers (decimal, exponent, leading point)** — all — Rodeo: reads — `1.5`, `.5`, `2e-3`; a number glued to a name is read as the number then the name
- [ ] 🟡 **Feet and inches (1'-6", 4', 1'-6 1/2")** — all — Rodeo: reads — converted to metres (0.0254 per inch, 0.3048 per foot); the dash joins feet and inches, not a minus (commit 1c4496ba); checked by `parser.check.ts`
- [ ] 🟡 **Inch fractions (3/4", 1 3/4")** — all — Rodeo: reads — a whole number then `/n"` is a fraction of an inch (commit 40cf6431); a name over an inch length stays a division
- [ ] 🟡 **Strings (" ' ` and the typographic pairs)** — all — Rodeo: reads — ended by the first matching closing quote; no escape sequences are read (none is known to the code)
- [ ] 🟡 **Statement end (newline, `:`)** — all — Rodeo: reads — a newline ends a statement unless it follows a comma, an operator, `(` or `[`, or a backslash
- [ ] 🟡 **Continuation (`\`, trailing comma)** — all — Rodeo: reads — a backslash joins the next line (over blank lines, with a comment after it); a comma or operator at the end continues; checked by `parser.check.ts`
- [ ] 🟡 **Labels (`100:` and `"name":`)** — all — Rodeo: reads — at the start of a statement, possibly followed by a statement; numeric labels are GOTO targets too
- [ ] 🟡 **Several statements on a line after ELSE, ENDIF, ENDWHILE, NEXT, UNTIL** — all — Rodeo: reads — the block word may be followed by a statement on the same line
- [ ] 🟡 **Two-word statements (SET x, DEFINE x, DEL TOP, PARAGRAPH x)** — all — Rodeo: reads — the second word is part of the command name; unknown two-word names are dispatched by their first word, which may be silent (see the DEFINE rule under "Commands the interpreter does not know")
- [ ] 🟡 **Syntax errors** — all — Rodeo: throws — a `GdlSyntaxError` at the first text it cannot read (an unclosed block, ELSE without IF, a stray token); the part's script is then null and the error is a warning

### Values, expressions, variables, arrays and dictionaries

Code: `web/packages/archicad/src/gdl/parser.ts` (precedence), `web/packages/archicad/src/gdl/interp.ts`, `web/packages/archicad/src/gdl/functions.ts`, `web/packages/archicad/src/gdl/runtime.ts`

- [x] ✅ **Arithmetic (+, -, multiply, /, ^, MOD, %)** — all — Rodeo: reads — `^` and `**` bind tighter than a sign, as the parser notes; checked by `parser.check.ts`
- [x] ✅ **Comparison (= <> # < > <= >=)** — all — Rodeo: reads — numbers and strings; `#` is `<>`
- [x] ✅ **Logic (AND & OR | EXOR @ NOT)** — all — Rodeo: reads — a number is true unless 0 (or NaN), a string unless empty; arrays and dictionaries are true (`truthy`, functions.ts)
- [ ] 🟡 **Unary sign and NOT** — all — Rodeo: reads — `-x`, `+x`, NOT binds as the parser's unary level; not checked against the reference's precedence table
- [x] ✅ **Assignment and LET** — all — Rodeo: reads — `x = …`, `LET x = …`; an array or dictionary is copied, so two names never share it
- [ ] 🟡 **Scalars (number, string)** — all — Rodeo: reads — a string that reads as a number is taken as that number by `num`; a number is rounded to 6 places by STR
- [ ] 🟡 **DIM (one and two dimensions, dynamic `DIM a[]`)** — all — Rodeo: reads — 1-based; a dynamic array grows when written past its end; reading past the end gives 0; checked by `parser.check.ts`
- [ ] 🟡 **Array element and two-dimensional access** — all — Rodeo: reads — row by row (`cols` is 0 for one dimension); a missing container is made on write and read as null
- [ ] 🟡 **Arrays as argument lists** — all — Rodeo: reads — an array argument spreads its elements (`rt.numbers`); a lone array argument to SPLIT receives the pieces
- [ ] 🟡 **DICT names and key access** — all — Rodeo: reads — a dictionary keeps its keys upper-cased; HASKEY tests a key; a key that isn't there reads as 0 in sums, and a comparison with it doesn't hold, whichever way it is written (2026-12-29). Seen: KitchenCabinetMacro ends when `cabinetGeometry.numValidEdges < 3`, its dictionary is empty in every placed cabinet, and Archicad's own stored sections show the cabinets whole; only `<` is proven by a file, the other five comparisons are taken to go the same way; no key listing or deletion is known to the code
- [ ] 🟡 **VARTYPE codes (1 number, 2 string, 3 array, 4 dictionary)** — all — Rodeo: reads — the codes are the interpreter's guess (functions.ts says the reference's codes are not in reach)
- [ ] 🟡 **VARDIM1, VARDIM2** — all — Rodeo: reads — row and column counts of an array; 0 for anything else
- [ ] 🟡 **GET(n), USE(n), NSP, PUT (buffer)** — all — Rodeo: reads — a per-run buffer of values; GET takes them out, USE leaves them; a macro starts with an empty buffer and what it leaves is returned to the caller; checked by `interp.check.ts`
- [ ] 🟡 **IND(kind, name)** — all — Rodeo: reads — index of a material, texture, fill, line type, style, pen, profile or building material by name; a texture is one the part's own scripts defined; names not in the project give 0
- [ ] 🟡 **HASKEY, STRLEN, STRSTR, STRSUB, STRTOLOWER, STRTOUPPER** — all — Rodeo: reads — HASKEY(dictionary.key) or HASKEY(dictionary.list[i]): one argument, whether that key or element is there (2026-12-29: all 30 distinct uses in the public samples; Rodeo knew only a two-argument form and always answered 0, so every Archicad 29 kitchen cabinet was a plain box); the string functions are as the interpreter's own table has them; their argument order is not checked against the reference
- [ ] 🟡 **STR and STR{2}** — all — Rodeo: reads — number to text, with width and precision; a `%` format is read past its conversion letters (m, cm, ffi), and the value comes out as a plain number
- [ ] 🟡 **SPLIT(text, separator, outs…)** — all — Rodeo: reads — fills out-arguments or a dynamic array; an empty separator splits into characters
- [ ] 🟡 **STW (text width)** — all — Rodeo: reads — an estimate: 0.6 of the character size per character (not the font's real widths)
- [ ] 🟡 **Built-in globals (GLOB_, SYMB_, WALL_ and WIDO_ names)*** — all — Rodeo: reads — set by the host before a run (see the globals area)

### Control flow

Code: `web/packages/archicad/src/gdl/parser.ts` (blocks compiled to jumps), `web/packages/archicad/src/gdl/interp.ts` (`exec`), `web/packages/archicad/src/gdl/ast.ts`

- [x] ✅ **IF … THEN … ELSE … ENDIF (block and one-line; `IF x THEN GOTO n`)** — all — Rodeo: reads — compiled to jumps; an ELSE belongs to the nearest open block IF; a one-line IF with a statement after ELSE is complete without ENDIF; checked by `parser.check.ts` (4 cases) and `interp.check.ts`
- [x] ✅ **FOR … TO … STEP … NEXT (with or without the name)** — all — Rodeo: reads — one loop instruction with an exit index, patched when NEXT closes it; checked by `interp.check.ts` (8 cases); STEP is optional
- [x] ✅ **WHILE … DO … ENDWHILE, and WHILE on its own line closing a DO** — all — Rodeo: reads — the condition first; `DO … WHILE cond` runs while cond holds; checked by `parser.check.ts` (2 cases)
- [x] ✅ **REPEAT … UNTIL** — all — Rodeo: reads — loops until the condition is true; checked by `parser.check.ts`
- [x] ✅ **GOTO n / GOTO "name"** — all — Rodeo: reads — a label in the same program or in the master (scripts run as one program); an unknown label is counted as a warning and the run goes on
- [x] ✅ **GOSUB and RETURN** — all — Rodeo: reads — a return stack; checked by `interp.check.ts` (3 cases)
- [ ] 🟡 **END and EXIT** — all — Rodeo: reads — both compile to one instruction that stops the run and returns its values (the values a macro's RETURNED_PARAMETERS gets); EXIT is not named in any check
- [ ] 🟡 **Run budget and macro depth** — all — Rodeo: reads — 50,000,000 instructions per run, 64 nested macros; a run that goes over stops (counted as "budget"); not a rule of GDL, a guard of Rodeo
- [ ] ⬜ **BREAKPOINT** — all — Rodeo: — — not registered: counted as "unknown command" and skipped (a debugging stop, so skipping it is the harmless reading)

### Macros and parameters

Code: `web/packages/archicad/src/gdl/interp.ts` (`callMacro`, `resolveMacro`), `web/packages/archicad/src/gdl/host.ts`, `web/packages/archicad/src/modelViewOptions.ts`

- [ ] 🟡 **CALL name (positional, named, and ALL)** — all — Rodeo: reads — the macro's own variables start from its PARAMETERS defaults, then the caller's variables of the same names when ALL is given, then named values, then positional ones, given to the macro's own parameters in their order: past ZZYZX, AC_show2DHotspotsIn3D, ac_bottomlevel and ac_toplevel, which Archicad gives every part of its own accord, and with a comma after the name or none (2026-12-29: the kitchens of Graphisoft's Japanese 28 and MEP Designer samples, `call "nmlwal" WAA, WAB, WH1, 3, H` to a cabinet whose parameters are A, B, those four, C, D, E; every positional call in the public samples is theirs); the macro runs its script of the caller's kind (3D or 2D) with the master in front; checked by `interp.check.ts` (7 cases)
- [ ] 🟡 **PARAMETERS name = value (and RETURNED_PARAMETERS)** — all — Rodeo: reads — PARAMETERS assigns the named variables of the running script at once; the values a macro's END gives are what its caller gets back
- [ ] 🟡 **Macro lookup in the packed library** — all — Rodeo: reads — the name as given, without `.gsm`, with it, and in lower and upper case; a name the library lacks counts as "no macro" and the call is skipped. A part's macros come from its own packed library first (the `.lcf` its folders name), since a project can pack a migration library with its own copies of the same macros (dfc7bb93)
- [ ] 🟡 **Macro's own transformations and buffer** — all — Rodeo: reads — a macro's DEL cannot reach its caller's transformations (it starts above them); its PUT/GET buffer starts empty
- [ ] 🟡 **Library global parameters (LIBRARYGLOBAL object, parameter, out)** — all — Rodeo: reads — the value from the project's Model View Options combination in use (`modelViewOptions.ts`, see [pln.md](pln.md)), else the object's parameter default; 0 when the part is not found (4b03f7a1). Saved views that use another combination are not followed
- [ ] ⬜ **CALLFUNCTION (Archicad add-on functions)** — 25 27 29 — Rodeo: — — not registered; a stair beam's script calls it (commit 147edda4) and Rodeo draws that beam with its stringer fallback instead
- [ ] ⬜ **OPEN, INPUT, OUTPUT, CLOSE (file add-ons)** — all — Rodeo: — — not registered; a script that uses them is skipped at those statements

### Transformation stack

Code: `web/packages/archicad/src/gdl/interp.ts` (commands), `web/packages/archicad/src/gdl/runtime.ts` (`Space`)

- [x] ✅ **ADD, ADDX, ADDY, ADDZ** — all — Rodeo: reads — push a translation onto the coordinate stack; checked by `interp.check.ts`
- [x] ✅ **ADD2** — all — Rodeo: reads — the plan's translation (x, y), pushed on the same stack
- [ ] 🟡 **ROT (axis angle), ROTX, ROTY, ROTZ** — all — Rodeo: reads — push a rotation in degrees; ROT takes four numbers; no check names these commands
- [ ] 🟡 **ROT2** — all — Rodeo: reads — a plan rotation about z; no check names it
- [ ] 🟡 **MUL, MULX, MULY, MULZ, MUL2** — all — Rodeo: reads — push a scaling (missing factors are 1); no check names them
- [ ] 🟡 **XFORM (twelve values, row by row)** — all — Rodeo: reads — push a 3 by 4 matrix; missing values are the identity's, with a warning
- [x] ✅ **DEL n [, begin] and DEL TOP** — all — Rodeo: reads — pop n transformations, or what the running script pushed; checked by `interp.check.ts` (3 cases)
- [x] ✅ **NTR()** — all — Rodeo: reads — number of transformations on the stack; checked by `interp.check.ts`
- [ ] 🟡 **Stack across groups** — all — Rodeo: reads — ENDGROUP puts the stack back as it was at GROUP (commit baa91b41); a part that leaves ADD or ROT on the stack no longer moves what follows its group
- [ ] 🟡 **Stack depth limit** — all — Rodeo: — — no depth limit is set for the transformation stack; the limit Archicad uses is not known

### 3D primitives

Code: `web/packages/archicad/src/gdl/prims3d.ts`, `web/packages/archicad/src/gdl/prisms.ts`, `web/packages/archicad/src/gdl/sweeps.ts`, `web/packages/archicad/src/gdl/primitives.ts`, `web/packages/archicad/src/gdl/binary.ts`

- [x] ✅ **BLOCK, BRICK (a, b, c)** — all — Rodeo: reads — a box from the origin along +x, +y, +z; checked by `prims3d.check.ts`
- [x] ✅ **CYLIND (h, r)** — all — Rodeo: reads — from z 0 to h; checked by `prims3d.check.ts`
- [x] ✅ **SPHERE (r)** — all — Rodeo: reads — about the origin; checked by `prims3d.check.ts`
- [ ] 🟡 **CONE (h, r1, r2, alpha1, alpha2)** — all — Rodeo: reads — a frustum from z 0; h 0 makes an annulus in x-y
- [ ] 🟡 **ELLIPS (h, r)** — all — Rodeo: reads — a half ellipsoid
- [ ] 🟡 **ELBOW (r1, alpha, r2)** — all — Rodeo: reads — a tube along an arc in the x-z plane
- [ ] 🟡 **PYRAMID (n, h, mask)** — all — Rodeo: reads — n-sided pyramid to an apex at z h; layout taken from the sample projects, not the reference
- [x] ✅ **RECT (a, b)** — all — Rodeo: reads — a face in the x-y plane; checked by `prims3d.check.ts`
- [x] ✅ **POLY (n, x, y…) and POLY_ (with status)** — all — Rodeo: reads — x-y faces; a status of -1 starts a hole; checked by `prims3d.check.ts`
- [ ] 🟡 **PLANE (n, x, y, z…) and PLANE_ (with status)** — all — Rodeo: reads — a face on any plane; PLANE_ takes a status per node
- [ ] 🟠 **ARMC, ARME (tube branches)** — all — Rodeo: — — not drawn yet: registered, warn, draw nothing
- [ ] 🟡 **LIN_, ARC, CIRCLE (3D lines, arcs and circles)** — all — Rodeo: reads (2026-12-29) — drawn as open 3D lines in the script's pen, beside the part's bodies and in one object with them: moved by the coordinate stack, cut by the CUT commands in force (`cutLine`: a plane keeps its side, a convex piece takes out what is inside it), and joined where one starts on the end of the last. ARC runs anticlockwise from its first angle to its second, in RESOL's (TOLER's, RADIUS's) segments. Parts use them for a glazing bar at the simplified detail level (Archicad 29's Skylight Flat Panel, `Skylight_MVOSettings.iDetlevel3D` 2: 18 lines a skylight, the same 18 Archicad stores in Villa Patio 29's own 3D document) and for the triangle that shows which way a door or window opens (Archicad's stored sections and elevations draw it for every kind of opening checked: 16 of 20 face-on views of a sliding window, 83 of 141 of an M2V House casement). Not drawn: a line in a GROUP (none in 9 public samples), the lines of stair and railing parts (none seen), and in plan by PROJECT2
- [ ] 🟠 **TEXT, PICTURE, LIGHT (3D)** — all — Rodeo: — — ignored: a TEXT or PICTURE in 3D isn't drawn; a lamp's light is set by its parameters, not by LIGHT
- [ ] 🟡 **PRISM (n, h, x, y…) and PRISM_ (with status)** — all — Rodeo: reads — flat prism of height h from z 0 (below 0 when h is negative); holes kept, arcs divided by status (polygon.ts bits: 1 lower edge, 2 vertical, 4 upper, 8 side, 64 current direction only, 100 and up are segment, arc, move codes)
- [ ] 🟡 **CPRISM_ (top, bottom, side, n, h, x, y, status)** — all — Rodeo: reads — flat prism with its own materials
- [ ] 🟡 **CPRISM_{2} (with z per point and side material)** — all — Rodeo: reads — layout from the sample projects
- [ ] 🟡 **CPRISM_{3}, CPRISM_{4} (top, bottom, side, mask, n, h, rows as {2})** — all — Rodeo: reads — a flat prism like CPRISM_{2}; the mask between the materials and n (texture and edge options) is skipped, not applied (6aca5756). Archicad's library draws window frames, mirrors and shelf rods with them; `prisms.check.ts` covers both
- [ ] 🟡 **BPRISM_ (bent prism, radius)** — all — Rodeo: reads — the prism bent on a radius
- [ ] 🟡 **SPRISM_ and SPRISM_{2}, {3}, {4} (sloped prism)** — all — Rodeo: reads — cut by one sloped plane (SPRISM_) or standing between two (SPRISM_{2}: the top plane's line, height and angle come first, then the bottom's; the other way round until 2026-12-29, which put the top material underneath). {3} and {4} have one more value, a mask, before the count of corners (from the parts Archicad writes when a selection is saved as an object); what the mask's bits do, and how {4} differs from {3}, is not known
- [ ] 🟡 **FPRISM_ and HPRISM_ (hill prism, rounded ramp)** — all — Rodeo: reads — HPRISM_'s status 1 hides the hill's edges; FPRISM_ and HPRISM_ take the hill's height and thickness as given
- [ ] 🟡 **CROOF_ (sloped roof from a polygon)** — all — Rodeo: reads — ramp faces left out where a status says so; a roof angle of 90 degrees is not drawn (warning)
- [ ] ⬜ **CROOF (plain), POLYROOF** — all — Rodeo: — — not registered
- [ ] 🟡 **SLAB, SLAB_, CSLAB_ (z per point)** — all — Rodeo: reads — slabs with their own z per node; CSLAB_ takes top, bottom and side materials
- [ ] 🟠 **BWALL_ (bent wall)** — all — Rodeo: — — not drawn yet: registered, warns, draws nothing
- [ ] ⬜ **BWALL, CWALL, CWALL_, XWALL, XWALL_, BEAM** — all — Rodeo: — — named in `web/packages/archicad/src/gdl/README.md` (listed under prisms.ts) but not registered; only BWALL_ is, as not drawn yet; counted as unknown commands
- [ ] 🟡 **EXTRUDE (n, dx, dy, dz, mask, rows of x, y, s)** — all — Rodeo: reads — a profile moved in a straight line; masks 1 base, 2 top, 4 closing side; sides always drawn (commit 518ac25c)
- [ ] 🟡 **REVOLVE (v1) and REVOLVE{2}** — all — Rodeo: reads — turned about the x axis; v1 masks 1 and 4 for the start, 2 and 8 for the end; {2} uses 4 and 8
- [ ] 🟡 **REVOLVE{3}, {4}, {5}** — all — Rodeo: reads — as {2} with a second snap angle (beta offset and beta), which draws nothing; {4} and {5} use the {3} reader
- [ ] 🟡 **RULED and RULED{2}** — all — Rodeo: reads — a planar curve joined to a space curve; mask 0 gives sides (commit 518ac25c)
- [ ] 🟡 **SWEEP (n, m, alpha, scale, mask, rows…)** — all — Rodeo: reads — a profile carried along a path, turning and scaling; the path is moved along z to start in the profile's plane (commit e01487d3)
- [ ] 🟡 **TUBE, TUBE{2}, TUBEA** — all — Rodeo: reads — a profile carried round a path, its y axis kept up; TUBE{2} takes top and bottom materials before its cut value
- [ ] 🟡 **COONS and COONS{2}** — all — Rodeo: reads — a patch of four boundary curves
- [ ] 🟡 **MESH (a, b, m, n, mask, heights)** — all — Rodeo: reads — a height field on a rectangle
- [ ] 🟡 **MASS (top, bottom, side, n, m, mask, h, rows)** — all — Rodeo: reads — a polygon with a skirt; the m ridge nodes are not drawn yet (the comment says so)
- [ ] ⬜ **EXTRUDEDSHELL, REVOLVEDSHELL, RULEDSHELL** — all — Rodeo: — — not registered; the shells Archicad makes from these are left out of the import with a note (see the guide's "Revolved shells" line)
- [ ] 🟡 **VERT, EDGE, PGON, PGON{2}, BODY, BASE** — all — Rodeo: reads — GDL's own B-rep: corners, edges and faces with signed edges and hole zeros; BODY closes the lists into faces; a closed body with negative volume is turned; PGON{2}'s texture coordinates are not kept
- [ ] 🟡 **TEVE (vertex with texture coordinates)** — all — Rodeo: reads — the corner only; the texture coordinates are not kept
- [ ] 🟠 **VECT, COOR** — all — Rodeo: — — ignored: accepted, draw nothing
- [ ] 🟠 **PIPG** — all — Rodeo: — — not drawn yet: warns, draws nothing
- [ ] 🟡 **BINARY (mode, section, body)** — all — Rodeo: reads — draws a part's 3DBN model (see the sections area); mode 0 draws in the current material; the stored materials are not read

### Cuts and groups

Code: `web/packages/archicad/src/gdl/cuts.ts`

- [ ] 🟡 **CUTPLANE (plain, angle, intercepts), CUTPLANE{2}, CUTPLANE{3}, CUTEND** — all — Rodeo: reads — cuts every later body with a plane and closes the section with a cap; a cut opens until its CUTEND and cuts nest
- [ ] 🟡 **CUTPOLY and CUTPOLYA** — all — Rodeo: reads — a prism cut, convex pieces each a list of half-spaces; checked by `cuts.check.ts`
- [ ] 🟡 **CUTSHAPE** — all — Rodeo: reads — a shape cut of the same kind as CUTPOLY; no check names it
- [ ] 🟡 **CUTFORM (method 1 prism, method 2 solid)** — all — Rodeo: reads — method 2 subtracts a closed solid through csg.ts; **CUTFORM{2}** is the same reader
- [ ] 🟠 **CUTFORM method 3 (wedge)** — all — Rodeo: — — not cut yet (the comment says so)
- [ ] 🟡 **GROUP … ENDGROUP** — all — Rodeo: reads — bodies kept in the frame they were made in; ENDGROUP restores the stack (commit baa91b41); a macro called in a definition may define groups of its own, each kept apart (2026-12-29: the parts Archicad writes when a selection is saved as an object); VERT, EDGE and PGON are numbered from 1 again at GROUP and at ENDGROUP; a cut opened in the definition cuts its bodies, one open around it waits for PLACEGROUP (2026-12-29: until then a cut in a definition did nothing). Lines drawn in a group (LIN_) are left out; group names are one list for a part and its macros
- [ ] 🟡 **PLACEGROUP and KILLGROUP** — all — Rodeo: reads — place a group with the stack it runs under; KILLGROUP drops it
- [ ] 🟡 **ADDGROUP, SUBGROUP, ISECTGROUP (and {2}, {3})** — all — Rodeo: reads — boolean union, difference and intersection of groups by csg.ts; return a group handle; an open body of the first group (a sheet: Roof Surfacer's simple standing seams) keeps the part of its surface outside or inside the second group's solids and stays open (2026-12-29); an open body anywhere else in a boolean leaves the groups as they are, with a warning; checked by `cuts.check.ts`
- [ ] 🟡 **CREATEGROUPWITHMATERIAL (group, what, pen, material)** — all — Rodeo: reads (2026-12-29) — a new group of the group's bodies, all in the material when bit 1 of `what` is set (2) and in the pen when bit 0 is (1; Rodeo's bodies keep no pen); arguments read from the parts Archicad writes when a selection is saved as an object
- [ ] 🟠 **ISECTLINES, SWEEPGROUP** — all — Rodeo: — — not built yet: warn and return a group of the bodies given (no line intersections, no sweep)

### 2D symbols and projection

Code: `web/packages/archicad/src/gdl/prims2d.ts`, `web/packages/archicad/src/gdl/polygon.ts`

- [ ] 🟡 **LINE2 (x1, y1, x2, y2)** — all — Rodeo: reads — a line in the plan with the current pen and line type; WALLLINE2 is the same reader
- [ ] 🟡 **RECT2, ARC2, WALLARC2, CIRCLE2** — all — Rodeo: reads — rectangle, arc (divided by RESOL, TOLER or RADIUS), circle; WALLARC2 is ARC2; no check names RECT2 beyond `prims2d.check.ts`
- [ ] 🟡 **TEXT2** — all — Rodeo: reads — text in the current style (size and font from DEFINE STYLE); checked by `prims2d.check.ts`
- [ ] 🟡 **RICHTEXT2** — all — Rodeo: reads — writes a text block a line per paragraph at its angle; the block's width and alignment are not laid out
- [ ] 🟠 **RICHTEXT (3D)** — all — Rodeo: — — ignored (noop in the 3D interpreter)
- [ ] 🟡 **POLY2 (status rows)** — all — Rodeo: reads — polygon from (x, y, status) rows; status bits as in polygon.ts; the contours of a status code of 100 and up are the arc and move codes
- [ ] 🟡 **POLY2_ (with status per point)** — all — Rodeo: reads — as POLY2 with stride 3
- [ ] 🟡 **POLY2_A (arrowhead, pen at argument 3)** — all — Rodeo: reads — the arrowhead's pen
- [ ] 🟡 **POLY2_B and POLY2_B{2}, {3}, {5}, {6}** — all — Rodeo: reads — with the method and a fill and background pen; {3} has its header of 10 values, {5} and {6} carry the fill's pens after the count, the method and two flags, then the fill's orientation; the fill is drawn with the pens named
- [ ] 🟡 **WALLBLOCK2, WALLBLOCK2{2}** — all — Rodeo: reads — as POLY2_B with a wall's fill pens
- [ ] 🟠 **WALLHOLE2** — all — Rodeo: — — ignored: a cut through a wall, which the plan has no geometry for
- [ ] 🟡 **SPLINE2 and SPLINE2A** — all — Rodeo: reads — a spline through the points, with the count first; SPLINE2 takes three values per point, SPLINE2A five (the extra two are read past); no check names SPLINE2
- [ ] 🟠 **FRAGMENT2** — all — Rodeo: — — ignored: another 2D symbol placed here; the placed symbol is not read
- [ ] 🟠 **PICTURE2, PICTURE2{2}** — all — Rodeo: — — ignored: an image in the symbol has no geometry here; pictures are not brought in
- [ ] 🟠 **DRAWINDEX, LINE_PROPERTY** — all — Rodeo: — — ignored: draw order and line properties the plan does not keep
- [ ] 🟠 **HOTSPOT, HOTLINE, HOTARC (3D) and HOTSPOT2, HOTLINE2, HOTARC2 (2D)** — all — Rodeo: — — ignored: for the program to act on, not for the plan
- [ ] 🟡 **TEXTBLOCK, PARAGRAPH, PARAGRAPH PEN, PARAGRAPH STYLE, PARAGRAPH TEXT, ENDPARAGRAPH** — all — Rodeo: reads — paragraphs and their lines kept by name; TEXTBLOCK gathers them (commit 48b1b3c7)
- [ ] 🟠 **PARAGRAPH MATERIAL** — all — Rodeo: — — ignored
- [ ] 🟡 **PROJECT2 projection, angle, method [, parts] and PROJECT2{2}, {3}, {4}, DRAWING3** — all — Rodeo: reads, in Rust too (2026-12-11, slice G4e: `web/packages/archicad/rust/src/gdl/prims2d.rs`, with the part's 3D run again for each call from `gdl_host.rs`), so no placed part hands PROJECT2 over any more (WC 21.gsm, which uses PROJECT2{3}, ran in the TypeScript before) — draws the plan of the part's own 3D bodies; projections 3 (plan), -3 (from below) and 4 (front) only; other codes are a warning; {3} takes the parts bits (1 cut polygons, 2 cut edges, 4 view polygons, 8 view edges); {4} takes the cut-plane arguments not yet; DRAWING3 is PROJECT2's older name
- [ ] 🟡 **DEFINE STYLE name, font, size, anchor (and {2})** — all — Rodeo: reads — the style's text size and anchor (1 to 9) for TEXT2 and TEXTBLOCK
- [ ] 🟡 **LINE_TYPE, SET LINE_TYPE, FILL, SET FILL, STYLE, SET STYLE** — all — Rodeo: reads — set the current line type (by index or name), fill and text style for later 2D commands

### Drawing state and attributes

Code: `web/packages/archicad/src/gdl/interp.ts`, `web/packages/archicad/src/gdl/runtime.ts`

- [ ] 🟡 **PEN** — all — Rodeo: reads — the current pen by index or name
- [ ] 🟡 **MATERIAL and SET MATERIAL** — all — Rodeo: reads — the current surface by index or name
- [ ] 🟡 **BUILDING_MATERIAL and SET BUILDING_MATERIAL** — all — Rodeo: reads — sets the surface of the building material given (the project's own surface, when the file has it)
- [ ] 🟡 **DEFINE MATERIAL name, type, surface, …, ADDITIONAL_DATA** — all — Rodeo: reads — a material of the part's own: colour (types 0, 10 and 20 with ambient, diffuse, specular, transparency), glass (type 4), and a texture reference; types 11 to 17 take the textured forms
- [ ] 🟡 **DEFINE TEXTURE name, picture, width, height, mask, angle** — all — Rodeo: reads — the mask decides cut-out; the picture itself is not brought in (a textured material with a dark colour is shown grey)
- [ ] 🟡 **RESOL, TOLER, RADIUS** — all — Rodeo: reads — how arcs are divided; the last one set wins
- [ ] 🟡 **MODEL SOLID, SURFACE, WIRE** — all — Rodeo: reads — the body's model kind; other words warn
- [ ] 🟡 **SHADOW ON, OFF or value** — all — Rodeo: reads — sets a flag on the draw state; what reads the flag is not checked
- [ ] 🟠 **SECT_FILL, SECT_ATTRS, WALLNICHE, FILE_DEPENDENCE** — all — Rodeo: — — ignored: section fills and attributes are not drawn; a door's niche is cut by the importer, not the script
- [ ] 🟠 **DEFINE FILL, DEFINE LINE_TYPE and other DEFINE words with no command here** — all — Rodeo: — — ignored: DEFINE words with no command are skipped silently

### Interface, parameter values and other statements the plan and the 3D do not use

Code: `web/packages/archicad/src/gdl/interp.ts` (`isSilent`, `noop`)

- [ ] 🟠 **UI_DIALOG, UI_INFIELD, UI_OUTFIELD, UI_BUTTON, UI_SEPARATOR, UI_CONTROL, UI_PICTURE, UI_PAGE** — all — Rodeo: — — ignored: every name starting UI_ is skipped silently; the dialog is not built
- [ ] 🟠 **VALUES, VALUES{2}** — all — Rodeo: — — ignored: the value lists of parameters
- [ ] 🟠 **LOCK, HIDEPARAMETER** — all — Rodeo: — — ignored: the locks and hiding of parameters in Archicad's dialog
- [ ] 🟠 **PRINT** — all — Rodeo: — — ignored: a message in Archicad's log
- [ ] 🟠 **FILE_DEPENDENCE, WALLNICHE** — all — Rodeo: — — ignored (see above)

### Functions and REQUEST

Code: `web/packages/archicad/src/gdl/functions.ts`, `web/packages/archicad/src/gdl/attributeRequests.ts`, `web/packages/archicad/src/gdl/host.ts` (`answerRequest`)

- [x] ✅ **Math (ABS, CEIL, INT, FRA, ROUND_INT, SGN, SQR, EXP, LOG, LGT, MIN, MAX, PI)** — all — Rodeo: reads — as the reference; trig in degrees (SIN, COS, TAN, ASN, ACS, ATN); a non-finite result is 0
- [ ] 🟡 **Trigonometry in degrees (SIN, COS, TAN, ASN, ACS, ATN)** — all — Rodeo: reads — angles in degrees, the reference's convention; not checked by name
- [ ] 🟡 **RND** — all — Rodeo: reads — seeded per part run (the part's GUID and drawing), so a file opens the same way each time; not Archicad's generator, which varies between regenerations (commit 8d7a6e2e)
- [ ] 🟡 **BITTEST, BITSET** — all — Rodeo: reads — bit tests on the integer part of a number; not checked by name
- [ ] 🟡 **REQUEST host answers: NAME_OF_MAIN, ID_OF_MAIN, WORKING_LENGTH_UNIT** — all — Rodeo: reads — the part's name, its main GUID, and metres as the working unit
- [ ] 🟡 **REQUEST PROFILE_COMPONENTS, PROFILE_DEFAULT_BOUNDINGBOX, PROFILE_DEFAULT_GEOMETRY, PROFILE_COMPONENT_INFO** — all — Rodeo: reads — a complex profile's parts, box and outline from the project's own profiles (commit f3c0be35); arcs divided every 10 degrees; each contour closed by a point of status -1; gs_profile_bmat, gs_profile_surface, gs_profile_comp_surfaces, gs_profile_fill, gs_profile_fillpen and gs_profile_bkgpen are answered, gs_profile_outlinepen is not
- [ ] 🟡 **REQUEST BUILDING_MATERIAL_INFO (gs_bmat_surface)** — all — Rodeo: reads — the material's surface
- [ ] 🟡 **REQUEST built-in answers (NAME_OF_PROGRAM, PROGRAM_VERSION 2700, ARCHICAD_VERSION 2700, STORY 0, HOME_STORY 0, NAME_OF_MATERIAL, NAME_OF_FILL, LINETYPE_NAME, PEN_OF_RGB, RGB_OF_MATERIAL, NAME_OF_PLAN, MODEL_VIEW_OPTION, AREA_DIMENSION, CALC_AREA_UNIT, CALC_LENGTH_UNIT, CALC_VOLUME_UNIT, LINEAR_DIMENSION, LEVEL_DIMENSION, and a few more)** — all — Rodeo: reads — fixed values (version 27, metric units with two decimals, story 0); the true project settings are not read
- [ ] 🟡 **REQUEST TEXTBLOCK_INFO (block; width, height)** — all — Rodeo: reads — a text block's size in mm from its style (commit 48b1b3c7)
- [ ] 🟠 **REQUEST other names** — all — Rodeo: — — not answered: counted as "a REQUEST it could not answer" and returns 0
- [ ] 🟠 **APPLICATION_QUERY, REFERENCE_COLLISION_DETECTION** — all — Rodeo: — — stubbed: always 0
- [ ] 🟠 **PARVALUE_DESCRIPTION** — all — Rodeo: — — stubbed: always an empty string
- [ ] 🟡 **STR, STRLEN, STRSUB, STRSTR, STRTOLOWER, STRTOUPPER, SPLIT, STW** — all — Rodeo: reads — see the values area
- [ ] 🟡 **NAME_OF_… and CALC_… unit formats (AREA_DIMENSION, CALC_LENGTH_UNIT, LINEAR_DIMENSION)** — all — Rodeo: reads — answered with metric and two decimals (`%.2sqm`, `%.2m`)

### Archicad globals and placed values

Code: `web/packages/archicad/src/gdl/host.ts` (`globalsFor`), `web/packages/archicad/src/componentGlobals.ts`, `web/packages/archicad/src/railingGlobals.ts`

- [ ] 🟡 **GLOB_CONTEXT, GLOB_SCRIPT_TYPE, GLOB_VIEW_TYPE** — all — Rodeo: reads — set for a 3D run (3, 3) or a plan run (2, 1), so a script can tell which it is
- [ ] 🟡 **GLOB_MODPAR_NAME, GLOB_SCALE, GLOB_NORTH_DIR, GLOB_FRAME_NR, GLOB_FEEDBACK_MODE, GLOB_DRAWING_BGD_PEN** — all — Rodeo: reads — the part's file name without `.gsm`; scale 100; north 0; frame -1; feedback 0; background pen 0 (fixed values)
- [ ] 🟡 **GLOB_HSTORY_ELEV, GLOB_CSTORY_ELEV, GLOB_HSTORY_HEIGHT, GLOB_CSTORY_HEIGHT, GLOB_ELEVATION** — all — Rodeo: reads — the story's level and height from the file's stories, and the element's height above the level
- [ ] 🟡 **GLOB_PROJECT_LONGITUDE, LATITUDE, ALTITUDE, EYEPOS_X/Y/Z, TARGPOS_X/Y/Z, SUN_AZIMUTH, SUN_ALTITUDE, PREVIEW_MODE, UI_BUTTON_ID, INTGUID, STRUCTURE_DISPLAY, DIAGNOSTICS_MODE, SEO_TOOL_MODE, CUTPLANES_INFO, and the other GLOB_ names set to zero** — all — Rodeo: reads (as 0) — the project position, view and sun are unknown to the host; a script that reads them gets 0
- [ ] 🟡 **SYMB_POS_X, SYMB_POS_Y, SYMB_POS_Z (and SYMB_POS_Z_TEMP), SYMB_ROTANGLE, SYMB_MIRRORED** — all — Rodeo: reads — the placed symbol's position (metres), turn in degrees and mirror flag
- [ ] 🟡 **SYMB_VIEW_PEN, SYMB_SECT_PEN, SYMB_LINETYPE, SYMB_FILL, SYMB_FILL_PEN, SYMB_FBGD_PEN** — all — Rodeo: reads — fixed defaults (pen 1, line type 1, fill 1, background pen 0)
- [ ] 🟡 **SYMB_A_SIZE, SYMB_B_SIZE, SYMB_Z_SIZE** — all — Rodeo: reads — the placed A, B and height parameters (libparts' +0x46, +0x4e and the ZZYZX parameter)
- [ ] 🟡 **WALL_CAB, WALL_DIRECTION, WALL_FILL, WALL_HEIGHT, WALL_HUNG, WALL_INCL, WALL_LINETYPE, WALL_MAT_A, WALL_MAT_B, WALL_MAT_EDGE, WALL_MOUNT, WALL_RESOL, WALL_SECT_PEN, WALL_SKINS_NUMBER, WALL_SKINS_PARAMS, WALL_THICKNESS, WALL_VIEW_PEN** — all — Rodeo: reads — the host wall a door or window sits in, set for openings only
- [ ] 🟡 **WIDO_FRAME_THICKNESS, WIDO_HEAD_DEPTH, WIDO_LEFT_JAMB, WIDO_RIGHT_JAMB, WIDO_ORIENTATION, WIDO_ORIG_DIST, WIDO_REVEAL_ON, WIDO_REVEAL_SIDE, WIDO_SILL, WIDO_SILL_HEIGHT, WIDO_SUBFL_THICKNESS, WIDO_THRES_DEPTH** — all — Rodeo: reads — a door's or window's frame, jambs, reveal and sill, from the opening element (libparts.ts) and its wall
- [ ] 🟡 **Stair and railing globals (STAIR_TREAD_GEOMETRY, STAIR_STRUCTURE_GEOMETRY, STAIR_RISER_GEOMETRY, RAIL_CUTS, RAIL_POLYLINE_GEOMETRY, RAILINGPOST_ names and the others named in the two globals files)** — all — Rodeo: reads — set from the stair or railing's own data for their parts (`componentGlobals.ts`, `railingGlobals.ts`); the tube's virtual cut points are on the rail's line (commit f371e673)
- [ ] 🟡 **ac_railProfileID, ac_railHeight, ac_railWidth, ac_postWidth, ac_postThickness, ac_panelThickness** — all — Rodeo: reads — railing parameters; a profiled rail naming profile 1 or -1 is drawn plain (commit f371e673)
- [ ] 🟡 **Placed parameters (name, type, value)** — all — Rodeo: reads — the element's Current list over the PARD defaults; the scripts start with these names as variables

### Placed parts: kind, scripts and fall-backs

Code: `web/packages/archicad/src/libparts.ts` (`kindOf`, `SUBTYPE`), `web/packages/archicad/src/gdl/host.ts`, `web/packages/archicad/src/gdlParts.ts`, `web/packages/archicad/src/stairParts.ts`, `web/packages/archicad/src/railingParts.ts`

- [ ] 🟡 **Kind of a part (door, window, skylight, lamp, object, other)** — 25 27 29 — Rodeo: reads — from the ancestry (ANCS) first, then the subtype GUID; the Archicad built-in subtypes are in `SUBTYPE`
- [ ] 🟡 **Scripts run for a placed part** — all — Rodeo: reads — master and 3DSC for the 3D body, master and 2DSC for the plan symbol; a part whose script stops on something unknown comes in as a see-through box of its size (the guide's note)
- [ ] 🟡 **Stair parts: treads, risers, stringers (drawn from the stair's data when the library's scripts are in Archicad's own library)** — 25 27 29 — Rodeo: draws (not the scripts) — by subtype (`stairTread`, `stairRiser`, `stairStructure`, `stairBeam`), so Italian and Portuguese libraries are told apart by GUID
- [ ] 🟡 **Railing parts (rails, posts, balusters, panels) drawn from the railing's nodes and segments** — 25 27 29 — Rodeo: draws — its own geometry at a 1 m rail height when the scripts are not in the project
- [ ] 🟡 **Parts whose scripts drew nothing** — all — Rodeo: — — counted and left as they are (no fall-back body for most kinds)

### Commands the interpreter does not know

Code: `web/packages/archicad/src/gdl/interp.ts` (unknown command warning)

- [ ] ⬜ **OPEN, CLOSE, INPUT, OUTPUT (file and terminal statements)** — all — Rodeo: — — not registered; listed above with the add-ons
- [ ] ⬜ **Any other name with no command** — all — Rodeo: — — counted as "unknown command NAME" in the run's warnings and skipped; the warnings a corpus run produces are the list a later session reads from

## Open questions

2026-12-11, fixed while porting the 3D primitives: every arc's segments are now charged to the step budget (contours, arc rings, circles, ELLIPS, ELBOW, the hill prisms, the sweeps), and no public script's result changes; prims3d pushed a fan of faces with a spread, which overflowed the engine's stack past about 200,000 faces (CYLIND after RESOL 200000 lost its body). Open: the budget is checked between instructions, so one command (ELBOW 1E9, 1E9, 360; PYRAMID with a huge side count) can still build a body big enough to run out of memory; the hill ramp's warning uses the engine's message text.2026-12-11, fixed while porting the 2D commands (no public script's result changes): an arc divided into an infinite number of segments (an infinite radius with TOLER, or an infinite RESOL) looped without end; it is one segment now, and a finite count is cut at 1,048,576 (MAX_ARC_SEGMENTS). triangulate sorted holes with a comparator that gave NaN for a NaN x, leaving the order to the engine's sort; NaN now sorts last. Open: arc points are not charged to the step budget, so a script of many huge arcs can still use a lot of memory.2026-12-11, fixed while porting the interpreter (no public script changes): the step budget now also counts the work done inside one instruction (copying an array or text, joining texts, growing an array, DIM's zeros), so no script can run long inside the budget; a NaN array index is refused with an `array index` warning (it used to set a property nothing reads); a NaN DIM size makes an empty array (it used to throw with the engine's words); copyValue refuses a value nested past 100 levels (it used to recurse until the engine's stack ran out).- Fixed 2026-12-09 with the Rust port of GDL's runtime, each agreeing with the old code on the public scripts' calls and contours: DEL with a NaN count threw, and a begin past the stack's end grew the stack's products with holes; MIN and MAX of an array past the engine's argument limit (about 200,000 values) threw; STR padded to any width asked (1e9 threw); a profile contour whose arc angle was junk (past a full turn, or not a number) divided its arc without end, and is now drawn as its chord.
- Fixed 2026-12-09 with the Rust port of the lexer and parser, all agreeing with the old code on the 5,710 public scripts: a number, inch length or version suffix longer than the 40-character window the lexer matched in was cut in two (a 50-digit number gave a syntax error); a numeric label with a unit (`1":`) was keyed "NaN" (now by its value, as GOTO reads it); and an ELSE whose statement closed blocks (`ELSE NEXT`, `ELSE ENDIF`) removed the wrong open block, so `ELSE NEXT` failed with "IF block is never closed".
- The PARD and placed-list flags byte (record +0x03) is stored and not used. By where they are set (the Japanese kitchens, 2026-12-29) bit 7 (0x80) looks like hidden (ac_bottomlevel, ac_toplevel, SetProgram and the like), bit 0 a parameter indented under the title before it, bit 1 a bold name. Not checked against Archicad's dialog, and fixed is not found.
- The `.gsm` format word (0x19, 0x26, 0x28, 0x2b) and the `mm` magic have no Archicad version attached. Which Archicad version writes each one has not been established.
- PRSC, VLSC, UISC, FMSC and BMSC are named in `libparts.ts` but never compiled. What a parameter's validity checks or VALUES lists do to a placed part is unknown to the code.
- The 3DBN section is read only with layouts 4012 and 4020 (Designer Chair 01 and 13 sample parts). Other layouts, and whether the section also holds materials, are not known.
- `gdl/README.md` lists CWALL_, XWALL_ and BEAM under prisms.ts, but `prisms.ts` registers only BWALL_ (as not drawn yet). The README is out of date there; the commands are unknown to the interpreter.
- CPRISM_{3} and CPRISM_{4}, and SPRISM_{3} and SPRISM_{4}, keep a mask between the materials and n. Rodeo skips it; which bits set which texture and edge options is not applied or checked.
- CUTFORM method 3 (wedge), ISECTLINES and SWEEPGROUP are named and not built. Whether the sample corpus uses them is not recorded.
- MASS draws its outline but not the m ridge nodes (sweeps.ts). Which library parts use MASS, and what the missing ridge changes, is not recorded.
- PROJECT2 draws only projections 3, -3 and 4. The reference's other projection codes, and PROJECT2{4}'s cut-plane arguments, are not read.
- `STW` is an estimate (0.6 of the character size per character) and BITTEST/BITSET are not checked against any file.
- `VARTYPE` codes and REQUEST's fixed answers (story 0, scale 100, version 2700) are the interpreter's own guesses where the code says so.
- REQUEST names beyond those listed in the ledger are not answered and count as warnings; the list of the ones the sample corpus asks for is not kept.
- Commit `147edda4` says the stair beam scripts call Archicad's add-on functions through CALLFUNCTION; the functions they call are not identified.
- Seen on 2026-12-29 while running every placed part of nine public projects, and left: cabinets with doors warn of INITADDONSCOPE, PREPAREFUNCTION, CALLFUNCTION and CLOSEADDONSCOPE (add-on calls; 6 placed parts); the macro `Resize_A_B_ZZYZX` is called and packed in none of the archives; POLY_ of fewer than three corners is refused (Recessed Spot); FPRISM_'s and HPRISM_'s ramp angle and CONE's end inclinations are not applied; XWALL_{2} is unknown (a cash register of the Gino sample).
- Electrical symbols of the M2V House sample (wall and ceiling lights 77, sockets about 47) and 79 parts of the Japanese 28 sample give no 3D: some have macros the archive lacks, some may be plan symbols only. Which, and what Archicad shows for them, is not looked into (2026-12-29).
- Placed parts alike share one run of their scripts, so a part whose script reads SYMB_ROTANGLE, SYMB_MIRRORED or SYMB_POS_X, _Y, _Z gets the first one's. No sample was found where it shows (2026-12-29).
- PICTURE, PICTURE2 and the texture pictures are not brought in. Which parts depend on a picture for their shape or colour is not recorded.

## Next

1. Log the unknown command and REQUEST names over the sample corpus (`GDL_CORPUS`): the most frequent of the ⬜ command lines (CALLFUNCTION, BWALL, XWALL, CWALL, BEAM, CROOF, the shells) move to 🟡 or 🟠 by count, and this list names them. Lines moved: the unknown-command lines above, plus CALLFUNCTION.
2. Decode the flags byte (record +0x03) of the PARD and placed parameter records against a few parts whose parameters are hidden, fixed or bold in Archicad's dialog. Moves the parameter-type lines from 🟡 to ✅ and adds the flags as a line.
3. Read the PRSC and VLSC scripts: parse VALUES lists (the sets a parameter may take) and the parameter checks, first as data, not run. Moves the PRSC, VLSC, VALUES and LOCK lines.
4. Register the wall and beam family (BWALL, CWALL, CWALL_, XWALL, XWALL_, BEAM) from the reference, with the samples that use them. Moves the ⬜ wall and beam lines to 🟡.
5. Register CROOF (plain), POLYROOF and the EXTRUDEDSHELL, REVOLVEDSHELL and RULEDSHELL families (the revolved shell is already drawn as a profile turned by the importer; the other two are left out with a note). Moves those lines.
6. Draw MASS's ridge nodes and CUTFORM method 3 (wedge), then ISECTLINES and SWEEPGROUP. Moves the 🟡 MASS line to ✅ and the 🟠 cut lines to 🟡.
7. Find the layouts of ARMC and ARME (tube branches), then draw them. Moves their 🟠 lines to 🟡.
8. Extend PROJECT2 to the other projection codes and PROJECT2{4}'s cut-plane arguments. Moves the PROJECT2 line.
9. Map the `.gsm` format words (0x19, 0x26, 0x28, 0x2b) and the `mm` form to Archicad versions with a file of each; list any other section names in a file (the directory's names). Moves the Versions rows and the section lines.
10. Read the 3DBN layouts a part from another program can use beyond 4012 and 4020, and the stored materials. Moves the 3DBN line.
