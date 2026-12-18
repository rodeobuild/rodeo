# Vectorworks plug-ins (.vso, .vsm, .vst, .vlb)

A Vectorworks plug-in is a small file made by Vectorworks' Plug-in Manager, holding one menu command (`.vsm`), one tool (`.vst`) or one object (`.vso`), with its script in Python or Vectorscript, its parameters with their types, defaults and popup choices, its display names and an icon. The file starts with `MCVS` and keeps its fields at fixed offsets, little-endian, with Pascal strings in fixed-size fields. Vectorworks publishes the scripting reference and SDK headers, but no public description of this file's layout was found; the layout here is the author's reading of Rodeo's own check files and of a few samples. `.vlb` is different: it is a compiled SDK plug-in, not this container, and Rodeo refuses it. Rodeo reads the container, runs the script, and keeps the plug-in in the browser; it writes no plug-in file.

| | |
|---|---|
| Kind | library |
| Extensions | `.vsm` (menu command), `.vst` (tool), `.vso` (object); `.vlb` (SDK, compiled, refused) |
| Versions | docs/VERSIONS.md has no plug-in row; the file's version is the u16 at 0x86, 11 to 13 seen per the header comment in `web/packages/vwplugin/src/read.ts` (see Versions) |
| Byte notes | none in FORMAT.md; the layout is the header comment of `web/packages/vwplugin/src/read.ts` (the offsets it names) |
| Rodeo code | read: the package `@rodeo.build/vwplugin` ([web/packages/vwplugin](../../web/packages/vwplugin)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`: the file starts with `MCVS`); the reader is `src/read.ts` (`readVwPlugin`, `isVwPlugin`, `looksLikeVectorscript`, `controlPointsOf`, `objectShape`); the install and store: `web/src/features/vwplugins/index.ts` (`install`, `expand`, `readInstalled`), `web/src/features/vwplugins/store.ts` (IndexedDB "openvwx-vwplugins"); the run: `web/src/features/vwplugins/run.ts` (`fieldSpecs`, `defaultValue`, `placeObject`, `editObject`, `setUpLayout`), `web/src/features/vwplugins/toolRun.ts` (tool sessions), `web/src/features/vwplugins/pathFields.ts` (path and control point fields); the script runner: `web/src/features/python/runner.ts` (not part of this page's reader); write: none for the file (the drawing's record holds the parameters, written by `web/packages/vwx/src/params.ts` `encodePluginFormat`); the reader is also in Rust (`web/packages/vwplugin/rust`, `readVwPlugin` step for step, built to `vwplugin.wasm`, 2026-12-09), for Rust programs and the check: it reads no faster than the TypeScript (a 21.2 MB plug-in in 41 ms against 43), so the editor keeps the TypeScript; `controlPointsOf` (op 1) and `objectShape` (op 2) are in Rust too (`rust/src/shape.rs`, checked on 4,000 made-up parameter lists and script sets each in `vwpluginWasm.check.ts`), routed once the module is in use and kept for parity: per call 2.8 against 0.33 µs (40 parameters) and 47 against 2.9 µs (three sources), 2026-12-18 |
| Checks | `web/packages/vwplugin/src/vwplugin.check.ts` (plug-in files written by the check's own writer in the layout above: kind, name, script, parameters, choices, display names, icon; an encrypted script recognised; objects placed, drawn, saved and reopened on blank drawings; control points and paths); `web/packages/vwplugin/src/vwpluginWasm.check.ts` (2026-12-09): `vwplugin.wasm` against read.ts, the same plug-in or error to the bit, on 21,008 made-up plug-in files (every kind and parameter type, UTF-8 and older 8-bit strings) whole, cut and changed |
| References | the open-source survey (`arch-bim-a.json`, Vectorworks entry): "Plug-in files (.vso, .vsm, .vst) ... no open reader or spec found". Vectorworks' public SDK headers and scripting reference (on GitHub) are the closer source, not read in this pass. No open-source project in the survey reads these files |
| Test files | none in the repo. `vwplugin.check.ts` builds its own; no Vectorworks-written plug-in file is public in the repo |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart. The file carries its version as a u16 at 0x86. The Ledger column says what Rodeo knows; no version is checked against a Vectorworks-written file in the repo.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| File version 11 | u16 `11` at 0x86 | unknown: the header comment says 11 to 13 were seen, but no sample is named | 🟡 read as a number and kept; the layout above is the one read at every version |
| File version 12 | u16 `12` at 0x86 | unknown | 🟡 as version 11 |
| File version 13 | u16 `13` at 0x86 | unknown | 🟡 as version 11 |
| File version 14 and later, or before 11 | any other u16 at 0x86 | unknown: no file seen | ⬜ read without a version check; no file of any other version tried |
| SDK plug-in (`.vlb`) | not this container: the file doesn't start with `MCVS` | compiled SDK code, not the Plug-in Manager's layout | ⬜ refused at install with "not a Vectorworks plug-in file" |

## Ledger

Every part of a plug-in file, from the outside in, then the parts Rodeo uses when it runs one. Offsets are the ones in the header comment of `web/packages/vwplugin/src/read.ts`; `Rodeo: reads` means the code reads it, and nothing is written back.

### Header

Code: `web/packages/vwplugin/src/read.ts` (`readVwPlugin`, `isVwPlugin`, `Reader`)

- [x] ✅ **Magic `MCVS`** — all — Rodeo: reads — four bytes at 0x00; a file without it is refused ("this isn't a Vectorworks plug-in file")
- [x] ✅ **Kind byte** — all — Rodeo: reads — u8 at 0x04: 0 menu command, 1 tool, 2 object; any other value is refused. The kind is not checked against the file's extension
- [ ] ⬜ **Byte 0x05 and the header's unnamed fields** — all — Rodeo: — — not read; nothing in the code or the comment says what it holds
- [ ] 🟡 **Name, Pascal[64]** — all — Rodeo: reads — at 0x06: a length byte and text, read as UTF-8, or as Windows-1252 when the bytes aren't UTF-8 (the older 8-bit form, unchecked against a sample). Shown as the plug-in's name in the menu and the manager
- [ ] 🟡 **Category, Pascal[64]** — all — Rodeo: reads — at 0x46; shown in Object Info's meta line with the kind and language (`index.ts`)
- [ ] 🟡 **File version, u16** — all — Rodeo: reads — at 0x86; kept as a number, not checked (see Versions)
- [ ] 🟡 **Script offset and length** — all — Rodeo: reads — u32 at 0x88 (offset) and 0x8c (length); the script is those bytes, cut at the first zero byte if there is one (the cut is the comment's rule; no file with a zero byte in its script was tried)
- [ ] 🟡 **Encrypted script signature** — all — Rodeo: reads — the first four script bytes `80 fc ff ff` mark an encrypted script; `install` refuses it ("its author encrypted its script"). The header comment says the rest is text with every bit flipped; the code does not apply that, and no encrypted sample was decoded
- [ ] 🟡 **Script text** — all — Rodeo: reads — UTF-8 (the bytes as given), CRLF and CR made LF. Its language is Vectorscript when the script opens with PROCEDURE or FUNCTION (after comments), else Python (`looksLikeVectorscript`); the runner runs it (`runner.ts`)
- [ ] 🟡 **Display-name table** — all — Rodeo: reads — u32 at 0x94 (offset) and 0x98 (end), then one Pascal[65] per parameter in parameter order; a parameter with no label in the table uses its own name
- [ ] 🟡 **Small icon (PNG)** — all — Rodeo: reads — u32 offset at 0xe2 and length at 0xe6; kept when it starts with the PNG signature and is longer than 8 bytes. Not shown anywhere in Rodeo (no code reads `icon` beyond the record)
- [ ] 🟠 **Large icon (PNG)** — all — Rodeo: — — offset at 0xf8 (the header comment's; its length presumably follows it, as the small icon's does); not read
- [ ] ⬜ **Bytes from 0x100 to 0x8af** — all — Rodeo: — — about 1.9 KB between the header and the parameter table. Nothing in the code or the comment names what it holds

### Parameters

Code: `web/packages/vwplugin/src/read.ts` (the parameter loop in `readVwPlugin`, `PARAM_KINDS`)

- [ ] 🟡 **Parameter count and offsets** — all — Rodeo: reads — u16 at 0x8b0, then a u32 offset per parameter from 0x8b2; a file too short for the table has no parameters
- [ ] 🟡 **Parameter name, Pascal[21]** — all — Rodeo: reads — the name the object's record and scripts use (`P<name>`); the code doesn't map spaces to underscores in this reader
- [ ] 🟡 **Parameter type, u16** — all — Rodeo: reads — at +21 of the parameter. This reader names 1 integer, 2 boolean, 3 number, 4 text, 7 dimension, 8 popup, 9 radio, 10 x, 11 y, 14 static and 18 class; any other code is "other". The run reads the field types of `packages/vwx/src/params.ts` (a wider table: 16, 19 to 30 among them)
- [ ] 🟡 **Default, Pascal[128]** — all — Rodeo: reads — at +23; for a dimension, the imperial default. The run turns it into a number, or a length by the drawing's units (`run.ts` `defaultValue`)
- [ ] 🟡 **Metric default, Pascal[128]** — all — Rodeo: reads — at +151; a dimension's metric default, empty elsewhere
- [ ] 🟡 **Choice count and choices** — all — Rodeo: reads — u16 at +279 (for popups and radio buttons), then for each choice a Pascal value and a Pascal label, read one after the other with no fixed size; the label falls back to the value
- [ ] ⬜ **Parameter bytes after the choices** — all — Rodeo: — — anything else in a parameter record is not read; the record's end is not known
- [ ] 🟡 **Control points (x and y types)** — all — Rodeo: reads (derived) — the x (type 10) and y (type 11) parameters paired in their declared order (`controlPointsOf`); a Reshape handle moves them (`pathFields.ts`)

### Object shape and object kind

Code: `web/packages/vwplugin/src/read.ts` (`objectShape`), `web/src/features/vwplugins/run.ts` (`SIZE_FIELDS`)

- [ ] 🟡 **Object shape (point, linear, rectangle, path)** — object — Rodeo: reads (guessed) — the file doesn't say it. `objectShape` guesses from the script and its modules: `GetCustomObjectPath` or `GetCustomObjectProfileGroup` is a path, `PBoxWidth` or `PBoxHeight` a rectangle, `PLineLength` a line, else a point. Untested in Vectorworks (commit 7323fefd)
- [ ] 🟡 **Object record size fields** — object — Rodeo: writes (into the drawing) — a linear object's record holds `LineLength`, a rectangle's `BoxWidth` and `BoxHeight`, when the plug-in doesn't declare them (`run.ts` `fieldSpecs`), in millimetres
- [ ] 🟡 **Parameter values in the record** — all — Rodeo: writes (into the drawing) — each parameter as a field of the object's record, typed by `packages/vwx/src/params.ts` `fieldKind` (unknown types kept as text), dimensions in millimetres
- [ ] 🟡 **Path field (`__Path`)** — path object — Rodeo: writes, reads (into the drawing) — a hidden text field of the record holding JSON `{closed, v: [[x, y, "corner", 0], ...]}` in millimetres from the insertion point (`pathFields.ts`). This is Rodeo's own field name and JSON, not Vectorworks'
- [ ] 🟡 **Control point fields** — object — Rodeo: reads — each control point's x and y read from the record's fields of the parameters' names (`controlPointAt`)

### Running the plug-in

Code: `web/src/features/vwplugins/run.ts`, `web/src/features/vwplugins/toolRun.ts`, `web/src/features/vwplugins/index.ts`

- [ ] 🟡 **Menu command** — `.vsm` — Rodeo: runs — `runCommand`, one run at a time (`serial`), on the drawing; the script's messages go to a toast (system) or the console
- [ ] 🟡 **Tool without events** — `.vst` — Rodeo: runs — its GetPt, GetLine and GetRect take clicks; events (`vstGetEventInfo`) are not used by this kind
- [ ] 🟡 **Tool with events** — `.vst` — Rodeo: runs — a tool whose script or modules mention `vstGetEventInfo` runs once per event (`toolRun.ts`): setup 3, cancel 4, mode 7, point added 100, point removed 101, double-click 102, draw 103, complete 104, status 105; results completed 8, cancel 9, Enter 18. Point behaviours 1 and 3 take 1 and 3 clicks, behaviours 0, 2, 101 and 102 take 2, and any other behaviour ends on a double-click
- [ ] 🟡 **Object placement and redraw** — `.vso` — Rodeo: runs — placed by the Plug-in Insertion tool at a click, along a drag (linear) or across one (rectangle), or by its corners (path); redrawn when Object Info changes it, one undo step each
- [ ] 🟡 **Object Info layout events** — `.vso` — Rodeo: runs — the script runs for setup (event 5), for greying and hiding widgets (event 41), and for a button click (event 35); the widget kinds are 12 button, 13 text, 14 and 100 divider (`index.ts` `WIDGET_KINDS`)
- [ ] ⬜ **Resource strings (`.vwr`)** — all — Rodeo: — — a plug-in's `GetVWRString` and `.vwr` resource file are not read; `GetPluginString` returns ""
- [ ] ⬜ **Licence and serial checks** — all — Rodeo: — — a plug-in that checks a Vectorworks licence or serial number stops at that check (the guide's Limits)

### Installing

Code: `web/src/features/vwplugins/index.ts` (`install`, `expand`), `web/src/features/vwplugins/store.ts`

- [ ] 🟡 **Companion files** — all — Rodeo: reads — the other files chosen with the plug-in, or the zip of its folder, are kept under the plug-in's folder (Python modules, settings files, the `.vwr` if it was chosen); each up to 5 MB, as text or as base64 (`companionText`). The `__MACOSX` copies and `._` files are left out
- [ ] 🟡 **Store record** — all — Rodeo: writes (browser) — `{id: "<kind>:<name>", file, bytes, modules, installed}` in IndexedDB "openvwx-vwplugins", or in memory when the browser blocks storage. A second plug-in of the same kind and name replaces the first
- [ ] ⬜ **Vectorscript include files and `.vwr` resources by name** — all — Rodeo: — — kept as companions under the plug-in's folder; how the runner finds them is in `runner.ts`, not read for this page

## Open questions

- Reader fix (2026-12-09, with the Rust port): text that is not UTF-8 is decoded with format's `decodeLatin1` (windows-1252, as browsers decode it) rather than a `TextDecoder("windows-1252")`, which Node decodes differently for 0x80 to 0x9f.
- The header's fixed fields are the author's reading of Rodeo's own check files and a few samples. The public repo has no Vectorworks-written plug-in file, so every offset in the header comment is unconfirmed by a file Vectorworks wrote.
- About 1.9 KB between 0x100 and 0x8af is never read. Nothing names it, and a later file version may keep data there.
- The encrypted-script rule ("text with every bit flipped") is in the header comment and not applied, and no encrypted sample was decoded. The refusal rests on the four-byte signature.
- A script ends at its first zero byte. No script with a zero byte was tried; Python and Vectorscript don't normally contain one, so the cut may not matter, but it isn't checked.
- The kind byte is not checked against the file's extension; a `.vso` with kind 0 is accepted and runs as a command.
- `objectShape` is a guess from script text. The file has no shape field that Rodeo found, and the commit that added objects says the shape guess is untested in Vectorworks.
- The parameter type codes are read in two tables: `read.ts` (1 to 18) and `packages/vwx/src/params.ts` (1 to 30). Where they disagree (for example code 14, static in one and text in the other), the one used depends on the code path.
- The large icon (0xf8) is not read, and the small icon is read but not shown.
- The parameter name is used in scripts as `P<name>` with spaces as underscores (the header comment); the mapping is not in this reader and was not checked here.
- Versions other than 11 to 13 were not seen. Whether files of 14 and later, or older ones, change the header, are unknown.

## Next

1. Get a Vectorworks-written `.vso`, `.vsm` and `.vst` (the SDK's sample plug-ins, or a plug-in from Vectorworks' public library) and check every offset in the header comment against it; moves the header lines from 🟡 to ✅ and settles the 0x100 to 0x8af region.
2. Decode the encrypted script (test "every bit flipped" against a real encrypted sample); moves Encrypted script signature to 🟡 with a decoder, then to ✅.
3. Find what the bytes from 0x100 to 0x8af hold (compare two plug-ins that differ in one parameter); moves Bytes from 0x100 to 0x8af from ⬜.
4. Read the large icon at 0xf8 and show the small icon in Object Info; moves Large icon from 🟠 and gives Small icon a use.
5. Check the parameter type codes of `read.ts` against `packages/vwx/src/params.ts` (codes 14, 16, 19 to 30) and make one table; moves Parameter type to ✅.
6. Settle the object shape from a Vectorworks object (a shape flag or a field in the parameter list); moves Object shape from 🟡 (guessed) to ✅.
7. Read the `.vwr` resource file for `GetVWRString`; moves Resource strings from ⬜.
