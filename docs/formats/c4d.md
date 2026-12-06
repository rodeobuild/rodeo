# Cinema 4D (.c4d)

Maxon's Cinema 4D scene. A `.c4d` is a tree of chunks, Maxon's HyperFile serialization: a file header, then nested chunks that each carry a plug-in id and their data. Its objects are often procedural (a generator or deformer with parameters, not the mesh it makes), so geometry is only in the file after the scene is evaluated. The format is closed from release R12 (2008) on; the 4.x layout was published in 1997 with C++ source, and R5 is reported open by Maxon staff, but no open parser of it was found. Rodeo has no reader; a `.c4d` is refused by name, with advice to export FBX.

| | |
|---|---|
| Kind | program |
| Extensions | `.c4d` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#cinema-4d-c4d) has the import/export tick for every version |
| Byte notes | none yet; the 4.x header is in Paul Bourke's page (see References) |
| Rodeo code | none yet (refused by name: `web/src/app/meshImport.ts` `ELSEWHERE`, which says export FBX) |
| Checks | none |
| References | [Paul Bourke, Cinema 4D 4.x file format](https://paulbourke.net/dataformats/cinema4d/) (1997 spec, a PDF with C++ translation source; licence not read). [assimp/assimp](https://github.com/assimp/assimp), `code/AssetLib/C4D` (BSD-3-Clause; its importer reads through the closed Cineware headers, and the mainline build may not include it; facts only). [sketchfab/c4d-plugin](https://github.com/sketchfab/c4d-plugin) (Apache-2.0; a plug-in that exports from inside Cinema 4D, not a reader). Cineware SDK and Melange (Maxon, closed). |
| Test files | none yet |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Cinema 4D 4.x (1997 spec) | 12-byte header: `FORM`, a long file size, then `MC4D` (PRONOM signature) | First published layout; a 1997 spec covers only this era | ⬜ nothing read |
| Cinema 4D R5 (1990s) | A different 16-byte header (PRONOM; the byte layout was not checked in this survey) | Header and chunk layout differ from 4.x; Maxon forum staff say the format is open, but no open parser was found | ⬜ nothing read |
| Cinema 4D R12 (2008) to R2026 | A header distinct from 4.x and 5.x (PRONOM). Release-by-release changes are not documented in any open source | Proprietary; objects are procedural (generators, deformers) rather than final geometry | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, so every line is ⬜. The 4.x spec is the only source for a layout, and it covers only that era.

### File header and chunks

Code: none yet.

- [ ] ⬜ **4.x file header** — 4.x — Rodeo: — — 12 bytes: `FORM`, a long file size, then `MC4D` (PRONOM; Paul Bourke's 1997 page)
- [ ] ⬜ **R5 file header** — R5 — Rodeo: — — 16 bytes per PRONOM; byte layout not checked
- [ ] ⬜ **R12 to R2026 file header** — R12 onward — Rodeo: — — distinct header; its fields and version key are not documented in open sources
- [ ] ⬜ **HyperFile chunk framing** — all — Rodeo: — — nested chunks; each has an id, a size and data; 4.x layout in Bourke's spec, later layouts not documented
- [ ] ⬜ **Plug-in ids in chunks** — R12 onward — Rodeo: — — each object, tag, material and setting is saved under its plug-in id; the ids are not published in open sources

### Scene objects

Code: none yet.

- [ ] ⬜ **Base document (scene settings)** — all — Rodeo: — — frame rate, units, render settings and document-level data; not decoded
- [ ] ⬜ **Object hierarchy (parents and children)** — all — Rodeo: — — the tree of objects in the scene; not decoded
- [ ] ⬜ **Object transforms (position, rotation, scale)** — all — Rodeo: — — per-object matrix; not decoded
- [ ] ⬜ **Polygon objects (points and polygons)** — all — Rodeo: — — points and polygons of editable meshes; whether the 4.x spec covers them was not checked, and later layouts are not documented
- [ ] ⬜ **Spline objects** — all — Rodeo: — — splines and their point and tangent data; not decoded
- [ ] ⬜ **Generators (procedural objects)** — R12 onward — Rodeo: — — parametric objects that make geometry when evaluated (extrude, lathe, sweep, subdivision); not decoded and not stored as meshes
- [ ] ⬜ **Deformers** — R12 onward — Rodeo: — — procedural deformation applied to other objects; not decoded
- [ ] ⬜ **Cameras and lights** — all — Rodeo: — — camera and light parameters; not decoded
- [ ] ⬜ **Null, instance and group objects** — all — Rodeo: — — empty, instance and group objects with their parameters; not decoded

### Tags and materials

Code: none yet.

- [ ] ⬜ **Tags on objects (texture, phong, protection, etc.)** — all — Rodeo: — — tags attach data to an object by plug-in id; not decoded
- [ ] ⬜ **Materials and their channels** — all — Rodeo: — — material colour, reflectance and texture channels; not decoded
- [ ] ⬜ **Texture paths and image references** — all — Rodeo: — — paths to the image files a material uses; not decoded
- [ ] ⬜ **Selection tags and UV tags** — all — Rodeo: — — named selections and UV coordinates on polygons; not decoded

### Animation and render data

Code: none yet.

- [ ] ⬜ **Tracks and keyframes** — all — Rodeo: — — animation curves per parameter; not decoded
- [ ] ⬜ **Takes and render data** — R12 onward — Rodeo: — — take (render set) and render settings; not decoded
- [ ] ⬜ **Preview and thumbnail data** — all — Rodeo: — — image stored with the file, if any; not checked

## Open questions

- The R5 layout is said to be open by Maxon staff, but no open parser was found and the byte layout was not checked.
- Which plug-in ids mean which objects in R12 to R2026 is not published by any open source read.
- Procedural objects have no open reader, so a `.c4d` with generators shows no geometry unless the generators are evaluated by a program that can run them.
- How the R12 to R2026 header relates to the 4.x and 5.x headers is not documented.
- Whether assimp's C4D importer works without the closed Cineware SDK is not stated; its code reads through the SDK headers.

## Next

1. Read Paul Bourke's 4.x page (1997, with its C++ source) for the 12-byte header and the chunk framing; that fills the 4.x header and framing lines, with the licence checked before any code is taken.
2. Check a small R5 or 4.x sample by hand (its first 16 bytes and chunk ids) to confirm PRONOM's header sizes; a reader for 4.x would be the first Cinema 4D code.
3. Build a chunk-tree dump for a recent (R20 onward) public sample with the plug-in ids and sizes, to start the R12-to-2026 lines; no open source does this, so the sample is the spec.
4. Use assimp's C4D importer (`code/AssetLib/C4D`, BSD-3-Clause) for the mapping from scene objects to meshes, transforms and materials, the same mapping Rodeo would need, with facts only where the importer needs the closed SDK.
5. Decode polygon and spline objects once the chunk ids are known, since they are the only geometry in a non-procedural scene.
