# 3ds Max (.max)

Autodesk's 3ds Max scene file. A `.max` holds the scene: objects, modifiers, materials, cameras, lights, render setup and the plug-in data that objects carry. It is an OLE/CFB compound file with named streams; the scene itself is a tree of chunks inside those streams, and some files are compressed. The scene serialization is proprietary, and no open project reads its geometry. Only the file properties (which version saved it, a thumbnail) are read by open code. Rodeo has no reader for `.max`; it refuses the name with advice to export FBX.

| | |
|---|---|
| Kind | program |
| Extensions | `.max` (also the 3DS-era `.3ds`, `.prj`, `.mli`, `.mat` are listed under 3D Studio, not here) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#3ds-max-max) has the import/export tick for every version |
| Byte notes | none yet; the stream and chunk notes are in BlenderMax's researcher docs (see References) |
| Rodeo code | none yet (a `.max` is refused by name: `web/src/app/meshImport.ts` `ELSEWHERE`, which says export FBX) |
| Checks | none |
| References | [Tzeentchnet/BlenderMax](https://github.com/Tzeentchnet/BlenderMax) (GPL-3.0; `file-structure.md` (in BlenderMax's docs): CFB streams, the three class-directory variants, chunk framing; researcher-facing, some parts tentative). [nrgsille76/io_scene_max](https://github.com/nrgsille76/io_scene_max) (GPL-2.0 on GitHub per the survey, 3ds Max up to 2023 and compressed `.zip` only). [tsweeper/3dsmax-file-inspector](https://github.com/tsweeper/3dsmax-file-inspector) (no licence read; reads the version summary fields through the closed DSOFile library). [akarcode/3dsMaxMetadata](https://github.com/akarcode/3dsMaxMetadata) (GPL-3.0; the FlashPix thumbnail group). [dspinellis/lib3ds](https://github.com/dspinellis/lib3ds) (LGPL-2.1; the 3DS chunk tree, relevant to the older `.max` outer chunks). Autodesk 3ds Max SDK (closed). |
| Test files | none yet |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 3ds Max 1.0 to 25.0 (inspector-tested 9.0 to 2023) | `DocumentSummaryInformation` heading pairs: `3ds Max Version` (build major) and `Saved As Version`. A major above 10 is read as year = major + 1998 (25.0 = 2023) | Not known from open sources; the stream names and class-directory variant per release are not mapped | ⬜ nothing read |
| 3ds Max 2010 and later (asset table) | Streams `FileAssetMetaData2` or `FileAssetMetaData3` (asset GUID to path table) | Asset table added; `ClassDirectory3` is the per-file class table of the newer files | ⬜ nothing read |
| 3ds Max 2024 to 2026 | Same summary fields; 28.0 would read as 2026 under the year formula, which no open project has tested | Not known; the year formula is inferred, not tested | ⬜ nothing read |
| Compressed `.max` (up to 2023) | Stream envelope root value `0x8B1F` and zlib/gzip-compatible data (BlenderMax, tentative); io_scene_max accepts compressed files only as `.zip` up to 2023 | Whole-file compression wrapper; not in files from 2024 on (per io_scene_max's notes) | ⬜ nothing read |
| `ClassDirectory`, `ClassDirectory2`, `ClassDirectory3` | Stream names in the CFB directory. Oldest, numbered legacy, and newer per-file class table | Order of probing: BlenderMax tries `ClassDirectory3` first; no source maps the variants to release years | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, so every line is ⬜.

### Container and file properties

Code: none yet.

- [ ] ⬜ **OLE/CFB container** — all — Rodeo: — — MS-CFB file. The CFB header version is not a 3ds Max release number (BlenderMax's warning)
- [ ] ⬜ **SummaryInformation** — all — Rodeo: — — standard OLE summary properties: title, author, comments
- [ ] ⬜ **DocumentSummaryInformation heading pairs** — 1.0 onward — Rodeo: — — `3ds Max Version` (build major) and `Saved As Version`; the year formula above 10
- [ ] ⬜ **FlashPix group (thumbnail)** — all — Rodeo: — — the file's thumbnail image, as akarcode/3dsMaxMetadata reads it
- [ ] ⬜ **Stream envelope and compression wrapper** — to 2023 — Rodeo: — — root value `0x8B1F`, zlib/gzip-compatible data (tentative in BlenderMax)

### Named streams

Code: none yet.

- [ ] ⬜ **Scene** — all — Rodeo: — — the scene chunk tree: objects, modifiers, materials, render setup; layout not decoded by any open reader
- [ ] ⬜ **ClassDirectory** — oldest — Rodeo: — — unnumbered class table: class id to plug-in class name
- [ ] ⬜ **ClassDirectory2** — legacy numbered — Rodeo: — — numbered variant of the class table
- [ ] ⬜ **ClassDirectory3** — newer — Rodeo: — — per-file class table, probed first by BlenderMax; class ids of every plug-in class the file uses
- [ ] ⬜ **DllDirectory** — all — Rodeo: — — the plug-in DLLs the scene was saved with
- [ ] ⬜ **Config** — all — Rodeo: — — scene configuration block; contents not decoded
- [ ] ⬜ **VideoPostQueue** — all — Rodeo: — — video post (compositing) queue of the scene
- [ ] ⬜ **FileAssetMetaData2 and FileAssetMetaData3** — 2010 onward — Rodeo: — — asset GUID to path table; BlenderMax reads texture paths from it
- [ ] ⬜ **Other named streams** — all — Rodeo: — — the CFB directory can hold more streams than these; they are not listed in any open source read

### Chunk tree (inside streams)

Code: none yet.

- [ ] ⬜ **Chunk framing** — all — Rodeo: — — 2-byte chunk type, then a signed 4-byte size; BlenderMax's "container bit" is set in that framing, and its meaning (nested chunks) is its reading, not verified
- [ ] ⬜ **Chunk type ids** — all — Rodeo: — — the type numbers map to scene data; no public table; BlenderMax maps the ones it needs
- [ ] ⬜ **Object chunks (nodes, transforms, names)** — all — Rodeo: — — node name, transform, parent link; not read
- [ ] ⬜ **Plug-in class ids and parameter blocks** — all — Rodeo: — — each object, modifier and material carries a class id and a parameter block; the class id is named in ClassDirectory3
- [ ] ⬜ **Editable mesh and editable poly** — all — Rodeo: — — geometry of editable objects; BlenderMax reads these (its own notes)
- [ ] ⬜ **Modifiers (stack)** — all — Rodeo: — — modifier stack per object; BlenderMax reads some modifiers
- [ ] ⬜ **Materials and maps (texture paths)** — all — Rodeo: — — material parameter blocks and texture paths, which BlenderMax reads through the asset table
- [ ] ⬜ **Cameras and lights** — all — Rodeo: — — camera and light parameter blocks; not decoded by any open reader
- [ ] ⬜ **XRef objects** — all — Rodeo: — — references to other files; BlenderMax handles some
- [ ] ⬜ **Render setup and environment** — all — Rodeo: — — render settings, background, exposure; not read
- [ ] ⬜ **Layers and groups** — all — Rodeo: — — layer and group membership of objects; not read
- [ ] ⬜ **Controllers and animation keys** — all — Rodeo: — — transform and parameter controllers with their keys; not read
- [ ] ⬜ **Procedural and Biped/Character Studio data** — all — Rodeo: — — plug-in-specific chunks; no open reader

### Legacy 3DS chunks (outer `.3ds` layer)

Code: none yet.

- [ ] ⬜ **3DS main chunk and mesh version chunk** — 3D Studio DOS, early 3ds Max — Rodeo: — — mesh version chunk holds 3 (as `VERSIONS.md` names it); chunk tree per lib3ds (LGPL-2.1)
- [ ] ⬜ **3D Studio project and library files (`.prj`, `.mli`, `.mat`)** — DOS era — Rodeo: — — listed under 3D Studio in the survey; no open reader found

## Open questions

- No source maps the `ClassDirectory`, `ClassDirectory2` and `ClassDirectory3` variants to 3ds Max release years, so the version column above is open.
- The version of a file is read from the summary fields; newer majors (26.0 to 28.0) follow the year formula but no open project has tested them.
- The compression envelope (`0x8B1F`) is tentative in BlenderMax; io_scene_max says compressed files stop at 2023.
- The chunk type numbers are not published. Which numbers mean nodes, meshes or materials in each version is the main unknown.
- Autodesk Viz `.max` files were not checked separately from 3ds Max files.

## Next

1. Read BlenderMax's `file-structure.md` (in BlenderMax's docs) (GPL-3.0, so facts and a port of any logic, not a copy of its code, pending Rodeo's licence review) for the stream table and chunk framing; that gives the Named streams and Chunk framing lines their first 🟡 once a reader exists.
2. Write a read-only container check with the existing CFB reader (`web/src/import/cfb.ts`): list the streams, read the `DocumentSummaryInformation` version fields, and report the release year. That moves the version lines and the container line.
3. Use io_scene_max (GPL-2.0 on GitHub, facts only) and BlenderMax (GPL-3.0) to cross-check the mesh chunk tree of one file from 2010 to 2023.
4. Decode `ClassDirectory3` to get the class id to plug-in name table, which names every object in the file.
5. Use lib3ds (LGPL-2.1) for the legacy 3DS outer chunks, so the `.3ds` mesh path and old `.max` files share one reader.
6. Decode the asset table (`FileAssetMetaData2/3`) to list texture paths, so a scene import can report missing maps.
7. Write the editable mesh chunk reader from a 2010 to 2023 sample, once the chunk ids for it are confirmed.
