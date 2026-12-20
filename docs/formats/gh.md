# Grasshopper definitions (.gh, .ghx)

A Grasshopper definition: the graph of components, parameters and special objects (sliders, panels, scribbles, clusters, groups) that Rhino's Grasshopper plug-in edits. Both files hold one tree of named chunks, each with typed items and child chunks, in the GH_IO archive format. `.gh` is that tree in binary, inside one raw DEFLATE stream; `.ghx` is the same tree as XML. McNeel publishes GH_IO's API names and a 2008 labs page on the format, but no byte layout; Rodeo's reader was worked out from sample files and the layout is confirmed only against Rodeo's own writer in the checks.

| | |
|---|---|
| Kind | library |
| Extensions | `.gh` (binary), `.ghx` (XML) |
| Versions | docs/VERSIONS.md has no Grasshopper row. See the Versions table below |
| Byte notes | none; the layout is in the header comments of `web/packages/grasshopper/src/gh.ts`, `ghx.ts` and `archive.ts` |
| Rodeo code | read: the package `@rodeo.build/grasshopper` ([web/packages/grasshopper](../../web/packages/grasshopper)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`: the `.ghx` XML root; a `.gh` has no marker and is told by its extension); entry `src/index.ts`: `readGrasshopper`, `gh`; used by `web/src/features/python/rhino/grasshopper.ts` (menu rows and the panel), `grasshopperInputs.ts` (the panel's inputs) and the solver in `web/src/features/python/rhino/lib/_gh/`. Writing: none; the reader is also in Rust (`web/packages/grasshopper/rust`, step for step: the .gh archive, the .ghx XML with its own parser, the definition graph and its supplement, built to `grasshopper.wasm`, 2026-12-09), which the Rhino plug-ins' Open fetches the first time a definition is opened; a nesting past 256 chunks or clusters makes the module trap on purpose, so the TypeScript reads it |
| Checks | `web/packages/grasshopper/src/gh.check.ts` (binary reader, with its own writer), `ghx.check.ts` (XML reader), `definition.check.ts` (graph, from a `.ghx` written in the check); `web/src/features/python/rhino/gh_*.check.ts` and `grasshopperInputs.check.ts` (the solver and the panel); `web/packages/grasshopper/src/grasshopperWasm.check.ts` (2026-12-09): `grasshopper.wasm` against the TypeScript, the same graph or error (its class and message) to the bit, on the check files' trees in both forms, 700 made-up definitions in both forms, 900 cut short and scrambled, archives of random items and bytes, nestings 300, 5,000 and 100,000 deep, and a definition of 20,000 objects (.ghx 24.4 MB: TypeScript 350 to 395 ms, grasshopper.wasm 250 to 295 ms; .gh 7.5 MB: 270 to 300 ms against 175 ms); 10,952 files in all |
| References | McNeel, GH_IO namespace in the Grasshopper API reference (names only); McNeel labs page on the Grasshopper file format, https://www.rhino3d.com/kb/labs-grasshopper-fileformat/ (2008, no header bytes); mcneel/pythonstubs GH_IO stubs (MIT); tsevis/gh2ghx (MIT), for the raw DEFLATE observation |
| Test files | none in the repo. The checks write their own `.gh` bytes and `.ghx` text |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

Grasshopper has no version marker in either file. The only version information is the `plugin_version` item of the definition (Major, Minor, Revision), which Rodeo reads and does not check.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Grasshopper 0.5 onward (2008 onward) | none documented; `plugin_version` item in the definition | `.gh` and `.ghx` introduced in 0.5 (McNeel's labs page); later changes to the chunk names or items are not known to Rodeo | 🟡 read for the definitions checked; no version-specific handling |
| Explicit History `.wrm` (before 0.5) | not documented | sequential binary, obsolete from 0.5 (McNeel's labs page); not read by Rodeo | ⬜ not read |

## Ledger

Every part of the file, from the outside in. One line per part.

### Container and archive tree

Code: `web/packages/grasshopper/src/gh.ts`, `ghx.ts`, `archive.ts`

- [ ] 🟡 **.gh file: one raw DEFLATE stream** — all — Rodeo: reads — the whole file inflated with no zlib header (`inflateRaw` adds one around it); the Adler checksum is not checked; bytes left after the root chunk are refused
- [ ] 🟡 **.ghx file: XML text** — all — Rodeo: reads — root element `<Archive>` (any other root refused); BOM, prolog, comments, CDATA, the five predefined entities and numeric references handled; DTDs and namespaces not handled (`ghx.ts` says .ghx files use neither)
- [ ] 🟡 **Root chunk** — all — Rodeo: reads — its own name is not checked; the definition is its child chunk `Definition`, or the root itself when named `Document` (the form a cluster keeps)
- [x] ✅ **Chunk name, index and counts** — all — Rodeo: reads — a chunk has a name (a .NET string), an index (int32, -1 for none), an item count and a child chunk count; each count must fit in the bytes left (`Reader.count`); in .ghx these are the `name` and `index` attributes and the `<items>` and `<chunks>` sections
- [x] ✅ **.NET string** — all — Rodeo: reads — 7-bit encoded length (one to five bytes; a fifth with a continuation bit refused), then UTF-8 bytes; in .ghx, element text
- [x] ✅ **Index value -1** — all — Rodeo: reads — -1 read as "no index" (null) for chunks and items
- [ ] 🟡 **Nesting depth** — all — Rodeo: reads — 256 levels at most (`chunkOf`); a limit of Rodeo's own, not a format fact

### Items: type codes and values

Code: `web/packages/grasshopper/src/archive.ts` (`TYPE_NAMES`, `COMPOSITE_FIELDS`), `gh.ts` (`valueOf`), `ghx.ts` (`valueOf`)

- [x] ✅ **bool (1)** — all — Rodeo: reads — one byte, non-zero is true; .ghx `true`, `True`, `false` or `False`
- [x] ✅ **byte (2)** — all — Rodeo: reads — one byte; .ghx integer
- [x] ✅ **int32 (3)** — all — Rodeo: reads — little-endian int32; .ghx integer
- [x] ✅ **int64 (4)** — all — Rodeo: reads — kept as decimal text, not a number (so no precision is lost)
- [x] ✅ **single (5)** — all — Rodeo: reads — float32; .ghx rounded to single precision (`Math.fround`)
- [x] ✅ **double (6)** — all — Rodeo: reads — float64
- [x] ✅ **decimal (7)** — all — Rodeo: reads — 96-bit magnitude, scale and sign, written out as decimal text (`decimalText`)
- [ ] 🟡 **date (8)** — all — Rodeo: reads — kept as the 64-bit number's decimal text (int64 in .gh, digits in .ghx); what the number counts (probably .NET ticks) is not decoded
- [x] ✅ **guid (9)** — all — Rodeo: reads — 16 bytes, the first three fields little-endian, as lower-case text (`guidText`)
- [x] ✅ **string (10)** — all — Rodeo: reads — .NET string; .ghx text, not trimmed
- [x] ✅ **bytearray (20)** — all — Rodeo: reads — int32 count, then that many bytes; .ghx base64 in a `<stream>` child
- [x] ✅ **drawing point and size, int (30, 32, 34)** — all — Rodeo: reads — `X`, `Y` (point), `W`, `H` (size), `X`, `Y`, `W`, `H` (rectangle), each int32
- [x] ✅ **drawing point and size, float (31, 33, 35)** — all — Rodeo: reads — the same fields as float32
- [x] ✅ **colour (36)** — all — Rodeo: reads — four bytes in the file's order B, G, R, A, as `{A, R, G, B}`; .ghx `<ARGB>` with four parts
- [x] ✅ **bitmap (37)** — all — Rodeo: reads — int32 count and bytes, as bytearray; .ghx `<bitmap>` in base64
- [x] ✅ **point2d, point3d, point4d (50, 51, 52)** — all — Rodeo: reads — X, Y; X, Y, Z; X, Y, Z, W as float64
- [x] ✅ **interval1d, interval2d (60, 61)** — all — Rodeo: reads — A, B; Au, Bu, Av, Bv as float64
- [x] ✅ **line (70)** — all — Rodeo: reads — Ax, Ay, Az, Bx, By, Bz as float64
- [x] ✅ **plane (72)** — all — Rodeo: reads — origin (Ox, Oy, Oz) and the X and Y axes (Xx to Yz), nine float64; the Z axis is not stored
- [ ] 🟡 **version (80)** — all — Rodeo: reads — Major, Minor, Revision as int32; used for `plugin_version` and the library version
- [ ] ⬜ **Type codes not in `TYPE_NAMES`** — all — Rodeo: — — any other code, including every code not listed in the `TYPE_NAMES` table, makes the whole file refused ("holds an item of unknown type code"); the codes GH_IO defines are not checked here

### Definition and its header

Code: `web/packages/grasshopper/src/definition.ts` (`toDefinition`), `supplement.ts`

- [ ] 🟡 **Definition chunk** — all — Rodeo: reads — the child chunk `Definition` (or the root named `Document`); without one the file is refused ("has no Definition chunk")
- [ ] 🟡 **plugin_version item** — all — Rodeo: reads — `Major.Minor.Revision` as `pluginVersion`; not compared with any version Rodeo supports
- [ ] 🟡 **GHALibraries / Library chunks** — all — Rodeo: reads — each library's Name (older files: the first part of the assembly name), Id, Version (or AssemblyVersion) and Author, listed as `libraries`; the libraries are not loaded
- [ ] ⬜ **Other items and chunks under Definition (document settings, canvas view, user data)** — all — Rodeo: — — not read

### Objects

Code: `web/packages/grasshopper/src/definition.ts` (`toDefinitionFromRoot`, `kindOf`)

- [ ] 🟡 **Object GUID and Name (component type)** — all — Rodeo: reads — `typeId` (the GUID text) and `typeName` (the Name item); the solver finds most components by name (see Solver)
- [ ] 🟡 **Object order** — all — Rodeo: reads — objects read in their index order (`indexed`)
- [ ] 🟡 **Container: InstanceGuid and NickName** — all — Rodeo: reads — the object's id (wires point at it) and its nickname (the panel and the solver's report name it)
- [ ] 🟡 **Container: Hidden and Enabled** — all — Rodeo: reads — `preview` is the inverse of Hidden; `enabled` defaults to true; the solver skips disabled objects
- [ ] 🟡 **Attributes: Pivot** — all — Rodeo: reads — the object's canvas position (`at`)
- [ ] 🟠 **Attributes: Bounds and the other canvas items** — all — Rodeo: — — located, not read
- [ ] 🟡 **Kind of object (by type name and chunks)** — all — Rodeo: reads — `kindOf` gives panel, slider, toggle, button, valuelist, colour, scribble, relay, cluster, group (a Group with `ID_Count`), script (a `*Script` with `CodeInput` or `ScriptSource`), param (a floating parameter: persistent data and no ports), component (has ports) or other
- [ ] 🟠 **Button** — all — Rodeo: — — kind "button" is set and nothing else read; the data a Button keeps is not known
- [ ] ⬜ **Other objects with no ports (kept raw, kind other)** — all — Rodeo: keeps — the whole object chunk kept as `raw`; not read further

### Ports

Code: `web/packages/grasshopper/src/definition.ts` (`portOf`, `modifiersOf`), `supplement.ts` (`portFrom`)

- [ ] 🟡 **param_input and param_output chunks (ports)** — all — Rodeo: reads — per port, by index: InstanceGuid, Name, NickName, Access (0 item, 1 list, 2 tree), Mapping (1 flatten, 2 graft, 3 simplify), SimplifyData, InternalExpression (kept as the port's expression), Source items and PersistentData. The reverse flag is always false: no code reads it
- [ ] 🟡 **ParameterData ports (InputParam, OutputParam)** — all — Rodeo: reads — for Merge, Expression and the newer components, read by `supplement.ts` with the same fields as above, without the expression
- [ ] 🟡 **Source items (wires)** — all — Rodeo: reads — the InstanceGuid of the output a port is wired from, in index order; each becomes a wire from that output to the port; relays and floating parameters keep their source on the container
- [ ] 🟡 **PersistentData: Branch, Path and Item** — all — Rodeo: reads — each Branch's Path (`{0;1}`) and the first item of each Item chunk; any further item in an Item is not read
- [ ] 🟡 **Persistent item types (labels)** — all — Rodeo: reads — the label becomes a type: Coordinate to point, Interval to interval, string and null_string to text, ON_Data to geometry, RefID to guid, diffuse, ambient, emission, specular and color to colour, Plane, Line, Size and Integer; an int32 named number is integer; other labels kept as they are
- [ ] 🟡 **Floating parameter (param chunk)** — all — Rodeo: reads — its own output, with its PersistentData on its container and its Source on the container

### Special objects

Code: `web/packages/grasshopper/src/definition.ts` (the `switch (kind)` cases)

- [ ] 🟡 **Number Slider (Slider: Min, Max, Value, Digits)** — all — Rodeo: reads — Min, Max, Value and Digits; Digits 0 gives an integer slider; other slider settings not read
- [ ] 🟡 **Boolean Toggle (ToggleValue)** — all — Rodeo: reads — the value
- [ ] 🟡 **Value List (ListItem: Name, Expression, Selected)** — all — Rodeo: reads — each item's name, expression and selected flag; other ListItem fields not read
- [ ] 🟡 **Panel (UserText)** — all — Rodeo: reads — the text; the PanelProperties chunk (font, colour, wrapping) not read
- [ ] 🟡 **Scribble (Text)** — all — Rodeo: reads — the text; font, colour and size not read
- [ ] 🟡 **Colour Swatch (SwatchColor)** — all — Rodeo: reads — the ARGB colour
- [ ] 🟡 **Script components (CodeInput for Python; ScriptSource for C# and VB)** — all — Rodeo: reads — the code and its language (VB when the type name says VB, else C#; Python from CodeInput); the code is never run (see Solver); references and script parameters not read
- [ ] 🟡 **Cluster (ClusterDocument, a nested archive)** — all — Rodeo: reads — the bytes read as a definition with the same reader (`clusterOf`); when they don't read, the object is kept raw
- [ ] 🟡 **Group (ID items, Name, NickName, Colour)** — all — Rodeo: reads — members in index order, name, nickname and ARGB colour; used to group the panel's inputs (`grasshopperInputs.ts`)
- [ ] 🟡 **Relay (Source on its container)** — all — Rodeo: reads — a relay with no ports, its source a wire (`supplement.ts`)
- [ ] ⬜ **Scribble and panel formatting, colour and placement beyond the text** — all — Rodeo: — — not read

### What Rodeo does with the graph

Code: `web/src/features/python/rhino/grasshopper.ts`, `grasshopperInputs.ts`, `lib/_gh/`

- [ ] 🟡 **Panel of inputs** — all — Rodeo: reads — sliders, toggles, value lists, panels and colour swatches are listed in canvas order under their groups (`grasshopperInputs.ts`), and each run takes their values as overrides; a panel is listed when nothing feeds it and its output feeds something
- [ ] 🟡 **Solver: standard components** — all — Rodeo: reads — about 285 component definitions in eight families under `lib/_gh/components/` (curve 59, maths 43, sets 42, surface 35, mesh 30, vector 32, transform 27, display 16, plus a script stub); each is found by name (`names`), and a few by GUID (`type_ids`, as in `transform.py`)
- [ ] 🟡 **Solver: wires and data trees** — all — Rodeo: reads — items, lists and trees by each port's access; objects run in topological order, a cycle reports an error and what depends on it is skipped (`lib/_gh/core.py`)
- [ ] ⬜ **Add-on components (Kangaroo, Weaverbird, Lunchbox and others)** — all — Rodeo: — — not run; reported as unknown components
- [ ] 🟠 **Script components (C#, VB, Python)** — all — Rodeo: keeps — the code kept on the object; reported as "unknown component", never run
- [ ] 🟠 **Clusters** — all — Rodeo: keeps — kept and reported as "not evaluated yet"
- [ ] 🟡 **Results drawn** — all — Rodeo: writes — each run's outputs drawn into the class Grasshopper and in one group named after the definition, replacing the previous run's drawing (`lib/_gh/bake.py`)

## Open questions

- Reader fixes (2026-12-09, with the Rust port; well-formed definitions read the same before and after): a `.ghx` entity is looked up among its own names, so `&constructor;` is an unknown entity rather than the text of a JavaScript function; a persistent item named `constructor` or `__proto__` keeps its own name as its type label rather than a prototype's value. No public Grasshopper file was found, so the proof is on made-up definitions.
Things seen in the code or the sources that nobody has explained yet.

- **No version marker.** Nothing in the file says which GH_IO layout it uses. Rodeo reads `plugin_version` and does not check it, so a layout change in a newer Grasshopper would not be reported as one.
- **Type codes.** `TYPE_NAMES` was built from the corpus files the archive.ts header mentions, not from GH_IO. A file with a code Rodeo doesn't list is refused as a whole.
- **Date (code 8).** The value is kept as text. Its unit and epoch are not checked.
- **Multi-valued persistent items.** Only the first item of each PersistentData Item is read. What a second item holds in a real file is not checked.
- **Mapping codes above 3, and the reverse flag.** Rodeo knows 1 (flatten), 2 (graft) and 3 (simplify) from its own reading; the reverse flag is always false.
- **Button.** The object is recognised but its stored data is not known.
- **Raw DEFLATE trailer.** Rodeo refuses any bytes left after the root chunk, so a stream with a trailer it hasn't seen would fail to read rather than read partly.
- **Clusters.** The root name `Document` for a cluster's archive is taken from the code, not from a file in the repo.
- **Binary layout confirmation.** No real `.gh` or `.ghx` file is in the repo. `gh.check.ts` checks the reader against its own writer; the layout came from sample files outside the repo (archive.ts header).
- **Explicit History `.wrm`.** Not read; no file seen.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. Read every item of a persistent item, not only the first, once a real file with several is found. Moves PersistentData: Branch, Path and Item to ✅.
2. Find out what a Button keeps and read it. Moves Button to 🟡.
3. Decode the date item (code 8) against a file that holds one. Moves date (8) to ✅.
4. Read the reverse flag and mapping codes above 3 from GH_IO's names or a file that uses them. Moves Ports and the mapping part of param_input and param_output.
5. Read the panel's properties and the scribble's formatting, so their look comes in. Moves Panel and Scribble to ✅.
6. Read the canvas items beyond Pivot (Bounds and the rest), for laying out the panel. Moves Attributes: Bounds to 🟡.
7. Run clusters through the solver, since a cluster's definition already reads. Moves Clusters to 🟡 in the solver section.
8. Compare `plugin_version` with the versions the solver was written against, and tell the person when a file is newer. Moves plugin_version to ✅.
9. Add a public `.ghx` sample to the checks, to test the XML reader on a file written by Grasshopper rather than by Rodeo's own writer. Moves the Container lines to ✅ where the check confirms them.
10. Read the Explicit History `.wrm` only if a public sample of it turns up; it is obsolete since 0.5. Moves the `.wrm` row in Versions.
