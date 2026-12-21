# Houdini geometry (.geo, .bgeo)

SideFX's Houdini keeps the geometry of a node as a `.geo` file (JSON text) or a `.bgeo` file (binary JSON: the same tree of values in typed tokens). Both hold one value tree: a flat list of key and value pairs for the file, the header, the topology, each attribute (its metadata and its values), the primitives and the primitive groups. The published account is SideFX's HDK notes on the geometry format (the key names and the `fileversion` string). The binary token codes and the length rule are the ones the open readers agree on. Houdini 12 and older wrote a classic form (`PGEOMETRY`, or a `Bgeo` magic); it is refused. Compressed `.bgeo.sc` (Blosc) and `.lzma` files are refused too.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.geo`, `.bgeo`, and their `.gz` forms (`.geo.gz`, `.bgeo.gz`, read). `.bgeo.sc` (Blosc) and `.lzma` refused. The `.hip` scenes and `.hda` libraries are not here (see the backlog row). |
| Versions | [docs/VERSIONS.md](../VERSIONS.md): 13.0 to 19.5 and 22.0 read, 20 and 21 untested, Houdini 12 and `.bgeo.sc` refused; see the Versions table below |
| Byte notes | this page: the binary token table and the layouts, checked against the public samples below |
| Rodeo code | read: `web/packages/houdini/src/read.ts` (`readHoudiniGeo`), wired as File › Import › Import Houdini…, File › Open, a drop and the converter (`web/src/app/meshImport.ts`, `web/src/convert/read.ts`); metres, y up, from the file, so nothing is asked; write: none; the package `@rodeo.build/houdini` ([web/packages/houdini](../../web/packages/houdini)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the reader is also in Rust (`web/packages/houdini/rust`, step for step, built to `houdini.wasm`, 2026-12-09: its own JSON and binary-JSON parser builds the reader's tree directly), which the editor's import and the converter fetch the first time a Houdini file is read |
| Checks | `web/packages/houdini/src/houdini.check.ts` (47 checks, no environment needed): a cube as text and as binary (little and big endian), paged point data, the short token names (`s_v`, `n_p`, `r_v`, `p_r`), a concave L, groups (`i8` and `boolRLE`), a material name, Cd by point and by vertex, an open polygon as a 3D polyline turned z up, a file of points alone as 3D loci, a gzipped `.geo`, the refusals; polygon soups (standalone, as a `run`, and a mixed triangle and quad block); packed geometry placed by its point, pivot and 3x3 transform (a scale, a pivot, and the row-vector rotation convention, each worked by hand); a packed disk counted by its file's kind; point groups as loci's classes; an `ordered` group; `arraydata`, `stringarray` and `dictarray` attributes read past. With `HOUDINI_SAMPLES=<folder>`, every `.geo` and `.bgeo` under it (recursively), one row each, and each `.bgeo` against its `.geo` twin. In the browser: `H16_fragment_crash.bgeo` (16.0), `cube_multi_groups_16_5.bgeo`, `e1337_model.geo` (17.5), `e1340_ganymede.geo` (19.5) and `hapi-rs_hapi.geo` (22.0, a cube coloured per face) open and draw; the 16.0 volume file says it left out one volume; `web/packages/houdini/src/houdiniWasm.check.ts` (2026-12-09): `houdini.wasm` against read.ts, the same model or error to the bit, on the check's trees as text and binary, 1,500 made-up files (709 of them read to a model) whole, cut and bit-flipped, 3,006 JSON texts against JSON.parse, the 180 public .geo and .bgeo samples, and a 13.0 MB mesh of 90,000 quads (read.ts 160 to 240 ms, houdini.wasm 95 ms as .geo, 114 ms as .bgeo, 135 ms gzipped) |
| References | SideFX, HDK geometry notes (the key names and `fileversion`), public; LaikaStudios/bgeo_reader (Apache-2.0 or MIT; `bgeo/parser/*.cpp` read for the token codes, the length rule, the paging rule and the Polygon_run and run layouts; no code copied); towazumi/blender_bgeo_script (Unlicense; `bgeo_writer.py` read for the magic, the length and token writes, and the 16.x short names); nyue/hougeo (MIT; `json.cpp` read for the binary form); permahorse/geoconverter (GPL-3.0; `bgeo_constants.rs` read for the token values only, no code); danleesmith/fmehougeo (MIT; read, not used) |
| Test files | public samples only, in `version-samples/houdini/<major.minor>/` with `SOURCES.tsv`, and 87 more in `version-samples/houdini/laika-geo/<major.minor>/` (LaikaStudios' packed, polygon soup, disk and points files, 13.0 to 16.5, Apache-2.0 OR MIT): LaikaStudios' `test/geo` (13.0 to 16.5, each as a `.geo` and a `.bgeo` of the same scene), nyue/hougeo's `tests` (13.0.288, MIT), madjestic's e1337 and e1340 and e1338 `resources/models` (BSD-3-Clause; 17.5, 18.0, 19.0, 19.5), alexxbb/hapi-rs `hapi.geo` (22.0.368, MIT), ef-ex/polyfactory's citygen style (22.0.398, MIT, empty geometry) |
| Last swept | 2026-12-07 against `181e6683` |

## Versions

How each version is told apart and what changed. The marker is the `fileversion` string at the head of the file (`major.minor.build.patch`); a binary file has the same string in the same place after the magic.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 12 and older | `PGEOMETRY` or `Bgeo` at byte 0 | classic form, not JSON | ⬜ refused with the advice to re-save in 13 or later; no sample read |
| 13.0 (13.0.288 to 13.0.509) | `"fileversion","13.0.343"` | the first JSON form. No `hasindex` key. Primitives are `run` (runtype `Poly`, one vertex list per polygon) or `Poly`. Binary files page their point data (`rawpagedata`). Groups have a `defaults` entry | 🟡 read: text and binary, Poly and run, groups, paged point data |
| 14.0 (14.0.201.13) | `"fileversion","14.0.201.13"` | `hasindex` key appears (false). Otherwise as 13.0 | 🟡 same as 13.0 |
| 15.0 (15.0.244.16) | `"fileversion","15.0.244.16"` | as 14.0 | 🟡 same as 13.0 (run and Poly; Volume and PackedGeometry counted) |
| 15.5 (15.5.482, 15.5.565) | `"fileversion","15.5.565"` | `PackedGeometry` primitives appear, with their embedded detail in `sharedprimitivedata`; `run` of Poly still used. A `PolySoup` (15.5 on, `psoup_*` files) | 🟡 PackedGeometry placed by its transform, its embedded detail drawn when it is a polygon detail (a sphere detail is counted); PolySoup read; PackedDisk counted by file kind |
| 16.0 (16.0.450, 16.0.504.20) | `"fileversion","16.0.450"` | `Polygon_run` (startvertex, nprimitives, nvertices_rle or nvertices) replaces `run` for polygons. Binary files use the short token names `s_v`, `n_p`, `n_v`, `r_v` and `p_r`. Volume point data is paged, as in 13.0. A soup is a `run` of runtype `PolySoup` (its vertex list and `polyinfo`) | 🟡 read: Polygon_run, the short names, paged points, PolySoup (both forms); a Volume is counted |
| 16.5 (16.5.268) | `"fileversion","16.5.268"` | as 16.0, with `nvertices_rle` in the text too | 🟡 read: as 16.0 |
| 17.5 (17.5.333) | `"fileversion","17.5.333"` | text only in the sample set. Polygon_run with `nvertices_rle` | 🟡 read (text); no binary file from 17 read |
| 18.0 (18.0.327) | `"fileversion","18.0.327"` | Polygon_run with a plain `nvertices` list (one count per polygon) as well as `nvertices_rle`. Attributes may be `fpreal64` | 🟡 read (text) |
| 19.0 and 19.5 (19.0.455, 19.5.454) | `"fileversion","19.5.454"` | as 18.0 | 🟡 read (text) |
| 20 and 21 | not in any public sample found | unknown | ⬜ no sample |
| 22.0 (22.0.368, 22.0.398) | `"fileversion","22.0.368"` | attributes may be `dict`, `dictarray`, `arraydata`, `stringarray`: `arraydata` and `stringarray` are decoded (drawn nothing new), `dict` and `dictarray` are counted as left out. Groups with `i8` | 🟡 read (text); the dict kinds are not read |

## Ledger

Every part of the file, from the outside in. Code: `web/packages/houdini/src/read.ts`.

### Container

- [x] ✅ **Magic byte 0x7f and the binary magic** — binary — Rodeo: reads — `NSJb` (bytes 4e 53 4a 62) is little-endian and `bJSN` (62 4a 53 4e) big-endian; both checked (the check writes both). Any other byte after 0x7f is refused with its magic
- [x] ✅ **Gzip wrapper** — text and binary — Rodeo: reads — a file that starts 1f 8b is inflated with the repo's gzip helper, then read as either form
- [x] ✅ **Text form** — text — Rodeo: reads — the whole file is JSON (`JSON.parse`); a byte-order mark is skipped
- [x] ✅ **Classic form refused** — Houdini 12 and older — Rodeo: refuses — a file starting `PGEOMETRY` or `Bgeo` is refused with the advice to save it again from Houdini 13 or later
- [ ] 🟠 **Blosc (.sc) and LZMA** — Houdini 16 on — Rodeo: refuses by name (`.sc`, `.lzma`) — the file's own bytes are not looked at; Blosc is not decoded
- [ ] 🟠 **The 0x7f files without the magic (e1340's `.bgeo` samples)** — unknown — Rodeo: refuses — three `.bgeo` files from madjestic/e1340 start `01 00 00 00 00 00 00 00` then 8-byte counts, with no 0x7f and no `PGEOMETRY`: probably another program's export. Kept in `not-houdini/`

### Binary token table

Read from the codes both readers use; each is a token in a `.bgeo`. The `seen` column says whether the 90 sample files exercise it (the others are decoded from the readers' tables and by the check's own writer).

- [x] ✅ **0x00 null** — binary — Rodeo: reads — `null` (seen: no; from the reference tables)
- [x] ✅ **0x7b `{` and 0x7d `}` map** — binary — Rodeo: reads — an object; its keys are text tokens, then one value each (seen: yes, `info`, `options`)
- [x] ✅ **0x5b `[` and 0x5d `]` array** — binary — Rodeo: reads — a list; a flat key and value list is a list of alternating keys and values (seen: yes, every binary file)
- [x] ✅ **0x10 bool, 0x30 false, 0x31 true** — binary — Rodeo: reads — a single bool, and the two constants; a uniform bool array packs 32 to a block (below) (seen: the uniform bool form in the paged flags of 16.0; the constants not checked against the bytes)
- [x] ✅ **0x11 int8, 0x12 int16, 0x13 int32, 0x14 int64** — binary — Rodeo: reads — little or big endian as the magic says; int64 read as a JavaScript number (seen: 0x11 for small counts in the 16.5 binaries; 0x13 and 0x14 by the readers and the check's writer)
- [x] ✅ **0x18 real16, 0x19 real32, 0x1a real64** — binary — Rodeo: reads — half-precision by its bit layout; 0x19 is every point (seen: 0x19, in the uniform arrays of every file)
- [x] ✅ **0x21 uint8, 0x22 uint16** — binary — Rodeo: reads (seen: no; the writers' tables only)
- [x] ✅ **0x27 string** — binary — Rodeo: reads — a length, then UTF-8 bytes (seen: yes, the 16.5 `info` values)
- [x] ✅ **0x2b token definition** — binary — Rodeo: reads — a length (the id), then a string; the string may be a short name (below); a token is defined for the rest of the file (or until 0x2d)
- [x] ✅ **0x26 token reference** — binary — Rodeo: reads — a length (the id), the text the token was defined as
- [x] ✅ **0x2d token undefinition** — binary — Rodeo: reads — removes the id (seen: no; from the reference tables)
- [x] ✅ **0x40 uniform array** — binary — Rodeo: reads — the element type byte, then a length, then the elements; a bool array is packed (below); a string array has a length and text per element
- [x] ✅ **0x2c value separator, 0x3a key separator** — binary — Rodeo: skipped in lists and maps (seen: no; the readers skip them)
- [x] ✅ **Length code** — binary — Rodeo: reads — a byte under 0xf1 is the length; 0xf2, 0xf4, 0xf8 are followed by a 2, 4 or 8 byte length (seen: 0xf2 in long attribute names of 16.5)
- [x] ✅ **Bool arrays, packed** — binary — Rodeo: reads — blocks of 32 bits (an unsigned word in the file's byte order), least significant bit first, the last block short
- [x] ✅ **Short token names (16.0 on)** — binary — Rodeo: reads — the defined text `s_v` is `startvertex`, `n_p` is `nprimitives`, `n_v` is `nvertices`, `r_v` is `nvertices_rle`, `p_r` is `Polygon_run`; only a token is expanded, never a plain string. Read from 16.0 and 16.5 files (the reader's table, `SHORT_NAMES`); other short names may exist (see Open questions)

### The JSON layout (text .geo, and the same tree in .bgeo)

Top level, all as key and value pairs:

- [x] ✅ **fileversion** — all — Rodeo: reads — `major.minor.build.patch` text; the major number is the version (13 and up are read)
- [x] ✅ **hasindex** — 14 on — Rodeo: skipped — a boolean; the samples say false
- [x] ✅ **pointcount, vertexcount, primitivecount** — all — Rodeo: reads — the element counts of the point, vertex and primitive attribute lists
- [x] ✅ **info** — all — Rodeo: skipped — the writer's record (date, software, artist, hostname, bounds, summaries); not part of the geometry
- [x] ✅ **topology** (`pointref`, `indices`) — all — Rodeo: reads — each vertex's point number, the vertex order every polygon uses
- [x] ✅ **attributes** (`pointattributes`, `vertexattributes`, `primitiveattributes`, `globalattributes`) — all — Rodeo: reads point, vertex and primitive lists (`P`, `Cd`, `shop_materialpath`); global lists are not read
- [x] ✅ **primitives** — all — Rodeo: reads Poly, run (runtype Poly), Polygon_run; counts the rest by type (below)
- [x] ✅ **primitivegroups** — all — Rodeo: reads — each group's name and its `selection`: `unordered` with `i8` (a flag per primitive) or `boolRLE` (pairs of a count and a flag). The `defaults` entry of a 13.0 group is skipped
- [ ] 🟡 **pointgroups** — 14 on — Rodeo: reads — flags per point (`unordered` with `i8` or `boolRLE`, as primitive groups); a loose point (a file of points alone) takes the first point group it is in as its class (`tag`). Proof: the check's point group `near` (loci 1 and 3 in it, 2 not). No public point file here has a point group, so this is checked in code only. **edgegroups** — skipped (not in any sample)
- [ ] 🟡 **ordered selections** — all — Rodeo: reads — `ordered` lists the primitive numbers in the group (not flags). Proof: the check's group `two` (faces 0 and 2, 4 triangles). No public sample has one, so this is checked in code only
- [ ] 🟡 **sharedprimitivedata** — 15.5 on — Rodeo: reads — each `gu:embeddedgeo` entry is the detail of the packed primitives whose `parameters.embedded` names its key (`embed:0x...`). **index, indexposition** — skipped (a Volume's and a point index, not needed for polygons). The Volume's shared voxel data is still not read

Attribute entries are a list of two lists: `[ [scope, type, name, options], [size, storage, defaults, values or indices, strings] ]`:

- [x] ✅ **scope, type, name, options** — all — Rodeo: reads type and name; `options.type` (`point`, `color`, `normal`, `texturecoord`) is not used
- [x] ✅ **type `numeric`** — all — Rodeo: reads — numbers, `size` to an element; each element's `size` numbers come as `tuples` or `arrays`
- [x] ✅ **type `string`** — all — Rodeo: reads — `strings` is the table; `indices` (a numeric list, size 1) picks each element's text
- [ ] 🟡 **type `arraydata`, `stringarray`** — 18 to 22 — Rodeo: decoded, drawn nothing new: `arraydata` is one list of numbers per element (`values`), `stringarray` is a text table (`strings`) with one list of indices per element (`indices`). Proof: the check reads a cube with both added (the faces unchanged). Seen in 22.0's `hapi.geo` (`my_float_array`, `my_str_array`)
- [ ] 🟠 **type `dict`, `dictarray`** — 18 to 22 — Rodeo: counted as left out (`dict attribute`, `dictarray attribute`); the layout (`dicts`, each a map of typed values) is not decoded. `hapi.geo` (22.0) has one `dictarray` and a `dict` global attribute
- [x] ✅ **storage `fpreal32`, `fpreal64`, `int32`, `int64`** — all — Rodeo: reads — as numbers; the 32-bit float is what the file holds for points and colours
- [ ] 🟡 **storage other than those four** — all — Rodeo: — — not seen; the numbers are read as numbers whatever the storage says
- [ ] 🟡 **PackedDisk** — 15.5 on — Rodeo: counted by the kind of file it names (`packed disk primitive (.bgeo file)`); the file named by `parameters.filename` is never opened, and its transform and pivot are not read. Proof: the check (a `sphere.bgeo` disk counted under `.bgeo`); on public files, Laika's `packed_disk`, `packed_disk_frames` (30 counted in all in `laika-geo`)
- [ ] 🟡 **AlembicRef** — Rodeo: counted by name (`packed Alembic primitive`); no public sample here, not decoded
- [x] ✅ **defaults** — all — Rodeo: skipped — the value of an element with nothing set; the lists are full length, so it is not needed
- [x] ✅ **size** — all — Rodeo: reads — tuple size (3 for points and normals, 4 for homogeneous `P`, 1 for a string index)

Paged numbers (binary files, and Volume point data in 16.0):

- [x] ✅ **rawpagedata with pagesize, packing and constantpageflags** — binary 13 on — Rodeo: reads — each page holds one block per pack of components (`packing` gives each pack's width, for example `[3,1]` for xyz and w); a pack flagged constant on a page is stored once, else element by element. Checked: a paged `P` in the check gives the same faces as the plain one, and 13.0 to 16.5 `.bgeo` files give the same parts as their `.geo` twins (the twin check)
- [ ] 🟠 **constantpageflags as a flat list** — binary — Rodeo: reads — read as one flag per pack and page, in pack order; no sample with a flat list

Primitives: each entry is `[ header, data ]`, the header a flat list starting with `type`:

- [x] ✅ **Poly** — all — Rodeo: reads — `vertex` (vertex numbers into the topology) and `closed`; one polygon per entry
- [x] ✅ **run, runtype Poly** — 13 to 15 — Rodeo: reads — `varyingfields` (the `vertex` field) and `uniformfields` (`closed`); the data is one entry per polygon, each a list with its vertex list
- [x] ✅ **Polygon_run** — 16 on — Rodeo: reads — `startvertex` (the first vertex), `nprimitives`, and the corner counts: `nvertices_rle` (pairs of corners and how many polygons have them) or `nvertices` (one count per polygon, 18.0 and 19.5 text). The vertices run on from `startvertex` in order
- [ ] 🟠 **run with runtype other than Poly (Volume)** — 13 to 16 — Rodeo: counted in `skipped` — not drawn
- [ ] 🟠 **Volume** — 13 to 16 — Rodeo: counted as `volume` — its voxel data is not read, nor drawn
- [ ] 🟡 **PackedGeometry** — 15.5 on — Rodeo: reads — its point (`vertex` into the topology, the packed position P), `pivot`, the 3x3 `transform` (nine numbers, the rows are the detail's axes, so world = P + (x − pivot) × M as a row-vector product) and its embedded detail. A polygon detail is drawn in place; a sphere, fragment or other detail is counted inside the packed primitive (`inside a packed primitive: sphere`). Proof: the check's scale (x2 at x 10 gives 9 to 11), pivot (x 0.5 gives 9 to 10) and rotation (the corner (0.5, −0.5, 0.5) lands at (10.5, 0.5, 0.5)), each worked by hand. On a public file: Laika's `pack1_xform` (16.5) carries a non-identity transform and a pivot, and its embedded Sphere's bounds (y from −1 to 1.8 about its point (0, 0.4, 0)) match the row convention, not the column one. The pivot's meaning in a render is not confirmed in Houdini (open question)
- [x] ✅ **PolySoup** — 15.5 on (standalone, or a `run` of runtype `PolySoup` with `vertex` and `polyinfo`) — Rodeo: reads — `polyinfo` is three lists: the sides of each block, the count of polygons in each block, then the vertices of all blocks in order (Laika's PolySoup reader reads them the same way). Each soup is one primitive, so its polygons share its primitive attributes (colour, material). Proof: the check (a standalone cube, the run form equal to it, a triangle block and a quad block: 3 triangles); on the public files `psoup_simple` (1 soup: 5 quads and 2 triangles, 12 triangles) and `psoup_cubes` (4 soups, 152 triangles, Laika test/geo, 15.5 and 16.0)
- [ ] ⬜ **Sphere, Tube, PackedFragment, Part, Circle, NURBS and Bézier curves and surfaces, metaballs, tetrahedra** — all — Rodeo: counted by a readable name (`sphere`, `NURBS curve`…, any other as `<type> primitive`) — none in the samples read; their layouts are not decoded. A packed fragment (`PackedFragment`, Laika's `pack_fragments2`) is counted as `packed fragment` and is the next packed kind to read
- [x] ✅ **Open polygon (`closed` false)** — all — Rodeo: reads — a curve: it comes in as an open 3D polyline through its points (the file then comes as a tree, turned z up by the reader)
- [x] ✅ **Points no vertex uses, in a file with no faces or curves** — all — Rodeo: reads — a particle system or scattered points: since 2026-12-21 one point cloud a first point group (the group's name its class; the ungrouped ones together), with the points' `Cd` colours, as one point-cloud object each ([rodeo.md](rodeo.md)); every point kept up to 40,000,000, past it 1 in n with a warning. Before, each was a 3D locus, up to 200,000. Checked by `houdini.check.ts` (9b, 16) and `houdiniWasm.check.ts` (points alone, with and without `Cd`). A mesh's stray unused points are not drawn, as Houdini's shaded view does not show them; a volume's or packed primitive's own point is used by its vertex and stays with it

Groups and colours:

- [x] ✅ **Primitive group flags** — all — Rodeo: reads — a primitive is in a group when its flag is set; a part takes its first group in the file's order
- [x] ✅ **Cd (point, vertex or primitive class)** — all — Rodeo: reads — averaged over a polygon's corners; parts are split by colour while there are at most 256 colours, then averaged per part
- [x] ✅ **shop_materialpath (primitive or vertex string)** — all — Rodeo: reads — the material name, which names the part (else the first group, else the file's name)
- [ ] 🟠 **uv, N (normals), other attributes** — all — Rodeo: — — read into the attribute list, not drawn (no texture or shading); the `uv` of 13.0 to 19.5 files is seen

## Open questions

- Reader fixes (2026-12-09, with the Rust port; the 218 files of the public folder read the same before and after): a map's keys never reach an object's prototype; counts read from the file are never reservations (a polygon run and a group's members are kept as runs); attribute sizes, page sizes, packs and polygon-soup sides must be whole numbers; the corners of the primitives that own their vertices (Poly, a Poly run's items, Polygon_run) may not outnumber the topology's vertices, since each vertex belongs to one primitive (a PolySoup's polygons share the topology's vertices and are not counted). A malformed file that broke that rule used to read with corners past the end; it is now refused.
- The three `.bgeo` files from madjestic/e1340 (`models/box.bgeo`, `box2.bgeo`, `PNK_yaw.bgeo`; in `version-samples/houdini/not-houdini/`) start with 8-byte little-endian counts and no 0x7f magic. They are not Houdini JSON. Whether a Houdini release or another exporter wrote them is not known.
- No binary `.bgeo` from Houdini 17 to 22 was found in public. The 16.5 layout is the newest binary read; 17 to 22 binary files may differ (new storage types, new primitive kinds).
- The short token names known are five (`s_v`, `n_p`, `n_v`, `r_v`, `p_r`). Other abbreviated names may exist in files from other releases; a token not in the table is read as its own text, which would then mismatch a key the reader wants.
- Paged point data in a 16.0 Volume file (`atmos_vol_lo_16.0054.bgeo`) is decoded (the Volume is skipped); a paged point list of an actual mesh has only been checked against the Laika and nyue binaries.
- The classic PGEOMETRY and Bgeo forms (Houdini 12 and older) have no sample here and are refused.
- Packed placement: the transform's convention (row vectors) is read from the file's own bounds, but whether a pivot is the point the packed primitive sits on (world = P + (x − pivot) × M, as here) is not confirmed against a Houdini render. A packed primitive with a non-zero pivot and a visible detail is needed (Laika's `pack1_xform` details are spheres, which are not drawn).
- A `PackedDisk` names another file (`parameters.filename`, often a `.bgeo` next to it); it is counted by that file's extension and never opened.
- Attribute `dict` and `dictarray` (seen in 22.0's `hapi.geo`): their layout is not decoded and they are counted as left out.
- A Houdini 20 or 21 file was not found in any public repository searched (the only 21.0 text file, chunleili/HoudiniGeoIOSchema's `testHip/default.geo`, has no licence and was left out).

## Next

1. Find a public binary `.bgeo` from Houdini 17 to 22 (the 22.0 `hapi.geo` has only a text form in the samples), and check the paged layout and the short names there.
2. Decode `dict` and `dictarray` (hapi.geo, 22.0): they are counted as left out today.
3. Read `PackedFragment` (Laika's `pack_fragments2`, `pack_fragments6`): counted today.
4. Confirm the packed pivot against a Houdini render: a packed polygon detail with a non-zero pivot and a non-identity transform (none in the public files; the Laika details are spheres).
5. Find a Houdini 20 or 21 sample.
