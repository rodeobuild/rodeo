# Maya (.ma, .mb)

Autodesk Maya's scene files, in two forms of the same data. `.ma` (Maya ASCII) is text: MEL-style commands (`createNode`, `setAttr`, `connectAttr`) that build the scene node by node, with a header of `requires` and `fileInfo` lines. `.mb` (Maya Binary) is an IFF-style chunk file, a `FOR4` group (32-bit, before 2014) or `FOR8` group (64-bit, 2014 on) with the form type `Maya`. Autodesk documents the ASCII form; the binary form is known from open parsers that reverse-engineered it. Rodeo has no reader for either; a `.ma` or `.mb` is refused by name, with advice to export FBX.

| | |
|---|---|
| Kind | program |
| Extensions | `.ma`, `.mb` (binary caches `.mc` and `.mcx` are not covered) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#maya-ma-mb) has the import/export tick for every version |
| Byte notes | none yet; Autodesk's Maya ASCII overview (2009 to 2011 help) is the published spec of the ASCII form |
| Rodeo code | none yet (refused by name: `web/src/app/meshImport.ts` `ELSEWHERE`, which says export FBX) |
| Checks | none |
| References | [chadrik/maya-scenefile-parser](https://github.com/chadrik/maya-scenefile-parser) (MIT; Python; ASCII and binary; states Maya 8.5 to 2017; `MAYA_BINARY_32` for FOR4 and `MAYA_BINARY_64` for FOR8; last push 2023-06). [westernx/mayatools](https://github.com/westernx/mayatools) (BSD-3-Clause; Python; IFF binary read and write, `VERS` app-version header, FOR4 and FOR8 constants; last push 2016). [yamins81/cgkit](https://github.com/yamins81/cgkit) (licence shown as NOASSERTION; check the licence file before porting; era about 2008 to 2011). [leixingyu/mayaAsciiViewer](https://github.com/leixingyu/mayaAsciiViewer) (MIT; splits a `.ma` into top-level blocks). [Shinobubu/MayaAsciiParser](https://github.com/Shinobubu/MayaAsciiParser) (MIT; runs inside Maya; tested for 2025, should work to 2022; context only). Maya SDK (closed). |
| Test files | none yet |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Maya ASCII (2009 to 2026) | First line `//Maya ASCII <version> scene` (the first six characters are `//Maya`). Then `requires maya "<version>";` and, from the 2010 help on, `fileInfo "product" "Maya <year>";` | The ASCII header keys are the same across releases; the exact 2026 header string is not confirmed in any source read | ⬜ nothing read |
| Maya binary 32-bit (before 2014) | File starts with `FOR4` then the form type `Maya` (PRONOM 32-bit signature). A `VERS` header chunk holds the application version string | 32-bit indices; the survey's 64-bit note (2014 on) is the change that lets files pass 2 GB | ⬜ nothing read |
| Maya binary 64-bit (2014 onward) | File starts with `FOR8` then `Maya` (PRONOM 64-bit signature) | 64-bit indices; files can exceed 2 GB (chadrik's `MAYA_BINARY_64` comment: "Maya 2014+ files begin with a FOR8 block") | ⬜ nothing read |
| Maya 2016 to 2026 binary | Same `FOR8` and `Maya` start, as far as the sources read; any IFF tag changes after 2016 are not documented | Unknown; mayatools (last push 2016) may miss tags added later | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, so every line is ⬜. The two forms are listed separately because they share the scene data but not the bytes.

### ASCII header (`.ma`)

Code: none yet.

- [ ] ⬜ **Header line** — ASCII all — Rodeo: — — `//Maya ASCII <version> scene`; first six characters `//Maya`
- [ ] ⬜ **`requires` lines** — ASCII all — Rodeo: — — `requires maya "<version>";` and any plug-in requirements; mayaAsciiViewer treats them as top-level blocks
- [ ] ⬜ **`fileInfo` lines** — ASCII 2010 help onward — Rodeo: — — `fileInfo "product" "Maya <year>";` and other key/value pairs; the 2026 keys are not confirmed
- [ ] ⬜ **`currentUnit`, `fileInfo` units and time settings** — ASCII all — Rodeo: — — linear, angular and time units and the frame rate
- [ ] ⬜ **`file -rfr` references** — ASCII all — Rodeo: — — reference file records

### ASCII scene commands (`.ma`)

Code: none yet.

- [ ] ⬜ **`createNode`** — ASCII all — Rodeo: — — creates a node (transform, mesh, camera, shader, and others) with a name and optional parent; chadrik's parser calls `on_create_node`
- [ ] ⬜ **`setAttr`** — ASCII all — Rodeo: — — sets a node attribute to a value, typed by `-type` (for example `double3`); chadrik's `on_set_attr`
- [ ] ⬜ **`connectAttr`** — ASCII all — Rodeo: — — connects one attribute to another (the scene graph's links, including shading)
- [ ] ⬜ **`addAttr` and dynamic attributes** — ASCII all — Rodeo: — — attributes added to a node after creation; not decoded
- [ ] ⬜ **Mesh data (`vtx`, `face`, `uvSet`, `edge`)** — ASCII all — Rodeo: — — mesh vertex, face and UV values inside a `setAttr` block; not decoded
- [ ] ⬜ **Shading networks** — ASCII all — Rodeo: — — materials, shading groups and texture nodes connected by `connectAttr`; not decoded
- [ ] ⬜ **`select` and `sets`** — ASCII all — Rodeo: — — selection and set membership; not decoded

### Binary IFF container (`.mb`)

Code: none yet.

- [ ] ⬜ **`FOR4` group** — binary before 2014 — Rodeo: — — IFF group with 32-bit sizes, form type `Maya` (chadrik `MAYA_BINARY_32`)
- [ ] ⬜ **`FOR8` group** — binary 2014 onward — Rodeo: — — IFF group with 64-bit sizes; the same chunk tree as FOR4 with wider indices (chadrik `MAYA_BINARY_64`)
- [ ] ⬜ **Form type `Maya`** — binary all — Rodeo: — — the form type that marks a Maya scene inside the group
- [ ] ⬜ **`VERS` header chunk** — binary all — Rodeo: — — holds the application version string (mayatools)
- [ ] ⬜ **Chunk ids and framing** — binary all — Rodeo: — — chunks carry a four-character id and a size; the full id list is not copied here and is to be read from mayatools' binary code
- [ ] ⬜ **Node creation chunks** — binary all — Rodeo: — — the binary form of `createNode` (node type and name); not decoded
- [ ] ⬜ **Attribute chunks (typed values)** — binary all — Rodeo: — — the binary form of `setAttr`, with typed values (integers, doubles, strings, arrays); not decoded
- [ ] ⬜ **Connection chunks** — binary all — Rodeo: — — the binary form of `connectAttr`; not decoded
- [ ] ⬜ **Dictionary and string tables** — binary all — Rodeo: — — shared strings and names; not decoded
- [ ] ⬜ **Cache headers** — binary all — Rodeo: — — mayatools' cache headers, which mark geometry caches; caches (`.mc`, `.mcx`) are not covered by this group

## Open questions

- The 2026 ASCII header string and the 2016-plus binary chunk tags are not documented in any source read. The first sample from a recent release is needed to check them.
- mayatools was last pushed in 2016, and chadrik's parser states Maya 8.5 to 2017; the release-by-release tag changes after 2017 are unknown.
- Whether the binary chunk ids of mayatools and chadrik agree on every tag is not checked here.
- The licence of cgkit (shown as NOASSERTION) must be checked before any code is taken from it.
- Binary caches (`.mc`, `.mcx`) are outside this group.

## Next

1. Read chadrik's `maya_scenefile_parser` (MIT) for the ASCII block splitter and the callback model (`on_create_node`, `on_set_attr`), and port the ASCII reader first: it needs no binary work and covers `createNode`, `setAttr` and `connectAttr`, moving those lines toward 🟡.
2. Use mayaAsciiViewer (MIT) to cross-check block boundaries and the `requires` and `fileInfo` header on a 2022 to 2025 sample.
3. Read mayatools' `binary.py` (BSD-3-Clause) for the IFF chunk ids and the `VERS` header, then check the same ids in chadrik's binary parser to settle the chunk-id lines.
4. Decode the mesh data inside `setAttr` (`vtx`, `face`, `uvSet`), since most scenes' geometry is there.
5. Check a 2026 `.ma` and `.mb` against the open parsers to find the first header string and chunk changes after 2017.
6. Use Shinobubu's MayaAsciiParser output (run inside Maya, which only needs a local install) as ground truth for the attribute values of one scene.
