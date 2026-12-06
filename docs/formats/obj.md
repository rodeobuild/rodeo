# Wavefront OBJ (.obj, .mtl)

OBJ is a text format from Wavefront Technologies (1990), kept alive by use rather than by a standard. An `.obj` is lines of statements: vertices (`v`), texture and normal coordinates (`vt`, `vn`), faces (`f`), groups and objects (`g`, `o`), smoothing, the material library (`mtllib`) and its choice of material (`usemtl`), and older free-form curve and surface statements. Its materials live in a companion `.mtl` text file. Nothing in the file says its units or its up axis. The format is published only as the informal Wavefront description, copied by every tool since.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.obj` (geometry); `.mtl` (the material library it names, not opened by Rodeo) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#wavefront-obj-obj) has the import/export tick for the format |
| Byte notes | none; the text statements below are the byte map. The file is UTF-8 text read as one string |
| Rodeo code | read: `web/src/import/mesh.ts` (`parseObj`), dispatched from `web/src/app/meshImport.ts`; write: `web/src/export/model3d.ts` (`exportObj`, `exportObjParts`) |
| Checks | `web/src/export/parts.check.ts` (the OBJ export in pieces joins to the text `exportObj` gives). No check of `parseObj` on a file from outside |
| References | the Wavefront OBJ description (informal, 1990; copied by every tool); PRONOM, The National Archives' format registry (its OBJ and MTL signature, in the open-source survey); [assimp](https://github.com/assimp/assimp) `code/AssetLib/Obj` (BSD-3-Clause, per the survey); three.js's OBJ and MTL loaders (MIT, per the survey) |
| Test files | assimp's test models for OBJ (public, listed in [VERSIONS.md](../VERSIONS.md#where-to-find-test-files)); files written by `exportObj` |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. OBJ has one version. The rows below are the layers of the format that tools added to it, which change what a file can hold.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| OBJ (Wavefront, 1990) | none; lines starting `v`, `vt`, `vn`, `f` | the base here: vertices, faces, groups, objects, material library | 🟡 geometry read; materials not read (import ✅ in VERSIONS.md for the geometry; export 🟡: vertex colours, no `.mtl` written) |
| OBJ with vertex colours | `v x y z r g b` (seven words on a `v` line) | a de facto extension (MeshLab, Blender and others read it); not in the original description | 🟡 read as each vertex's colour; the values are clamped to 0..1 |
| OBJ with the MTL extensions | `Pr`, `Pm`, `Ps`, `Pc`, `Pcr`, `aniso`, `norm` in `.mtl` | physically based material keys added to MTL by later tools | ⬜ not read (the `.mtl` is not opened) |
| OBJ curves and surfaces | `cstype`, `deg`, `curv`, `curv2`, `surf`, `parm`, `trim`, `hole`, `scrv`, `sp`, `end` | the free-form statements from the original description | ⬜ counted as "curve or surface" (`curv`, `surf`); the rest ignored |

## Ledger

Every part of the file, from the outside in. One line per part. The OBJ statements are listed in the order of the informal description; every statement the reader does not list is ignored without a count.

### Line syntax

Code: `web/src/import/mesh.ts` (`parseObj`)

- [ ] 🟡 **Comments and blank lines (`#`)** — all — Rodeo: reads — a line starting with `#` after trimming is skipped; a `#` after a statement is not handled (see Open questions)
- [ ] 🟡 **Line continuation (a backslash at a line's end)** — all — Rodeo: reads — joined with the next line, a space between
- [ ] 🟡 **Whitespace and line ends (LF, CRLF, CR)** — all — Rodeo: reads — split on any run of white space; any of the three line ends

### Vertices

Code: `web/src/import/mesh.ts` (`parseObj`, the `v` branch)

- [ ] 🟡 **v x y z (geometric vertex)** — all — Rodeo: reads — three numbers, in the file's units and axes; a value that is not a number is kept as NaN, and a face using that vertex is a bad face
- [ ] 🟡 **v x y z w (homogeneous vertex)** — all — Rodeo: reads — the fourth value `w` is read past and ignored; a `w` other than 1 would need dividing out, which is not done
- [ ] 🟡 **v x y z r g b (vertex colour extension)** — all — Rodeo: reads — the colour is taken when the line has all seven words and the three colour values are numbers; each clamped to 0..1, so a file in 0..255 comes in white (see Open questions); a part's colour is its first corner's vertex colour
- [ ] ⬜ **vt u v [w] (texture coordinates)** — all — Rodeo: — — not read; the texture index in a face corner is dropped
- [ ] ⬜ **vn x y z (normals)** — all — Rodeo: — — not read; the face's shading is not taken from the file
- [ ] ⬜ **vp u [v] [w] (parameter-space vertices)** — all — Rodeo: — — ignored, not counted

### Faces

Code: `web/src/import/mesh.ts` (`parseObj`, the `f` branch)

- [ ] 🟡 **f v (vertex index only)** — all — Rodeo: reads — positive indices are 1-based; negative ones count back from the latest vertex (-1 is the last one read so far); index 0, or an index past the vertices read so far, makes the face a bad face
- [ ] 🟡 **f v/vt, f v//vn, f v/vt/vn (index forms with texture or normal indices)** — all — Rodeo: reads — the first number of each corner is the vertex; the `/vt` and `/vn` numbers are not read (they are dropped with the rest of the corner)
- [ ] 🟡 **Faces of any corner count (three or more)** — all — Rodeo: reads — kept as one polygon of n corners; a face with fewer than three corners, a NaN corner or a bad index is a bad face and counted in `skipped`
- [ ] 🟡 **Face belongs to the current object or group** — all — Rodeo: reads — the part is the `o` or `g` in force when the face comes; a face before any `o` or `g` is in a part named "" (see the groups line)

### Points, lines and curves

Code: `web/src/import/mesh.ts` (`parseObj`, the `l`, `p`, `curv`, `surf` branches)

- [ ] ⬜ **l v [v…] (line)** — all — Rodeo: — — counted in `skipped` as "line", not drawn; the indices are not read
- [ ] ⬜ **p v [v…] (point)** — all — Rodeo: — — counted as "point", not drawn
- [ ] ⬜ **curv u0 u1 v… (curve on a surface)** — all — Rodeo: — — counted as "curve or surface", not drawn
- [ ] ⬜ **surf s0 s1 t0 t1 v… (surface)** — all — Rodeo: — — counted as "curve or surface", not drawn
- [ ] ⬜ **cstype (rat bspline, bezier, …), deg, curv2, parm, trim, hole, scrv, sp, end** — all — Rodeo: — — ignored with no count; the free-form curve and surface data is not read

### Groups, objects and smoothing

Code: `web/src/import/mesh.ts` (`parseObj`, `mergeNamesakes`)

- [ ] 🟡 **o name (object)** — all — Rodeo: reads — starts a part named after the rest of the line; the words are joined with a space
- [ ] 🟡 **g name [name…] (group)** — all — Rodeo: reads — as `o`; a group of several names is one part with the names joined by a space
- [ ] 🟡 **Parts of one name merged** — all — Rodeo: reads — every part with the same name, from any `o` or `g`, is one part, in the order first seen
- [ ] ⬜ **Hierarchy of o and g (the file's own nesting)** — all — Rodeo: — — not kept: `o` and `g` are read the same, so a group and the object in it are not told apart
- [ ] ⬜ **s (smoothing group, s off)** — all — Rodeo: — — ignored; shading is not taken from it
- [ ] ⬜ **mg (merging group)** — all — Rodeo: — — ignored

### Materials: usemtl and mtllib

Code: `web/src/import/mesh.ts` (`parseObj` does not look at these words); `web/src/app/meshImport.ts` (the OBJ import asks units and up axis)

- [ ] ⬜ **mtllib name (material library file)** — all — Rodeo: — — ignored; the `.mtl` file is not opened
- [ ] ⬜ **usemtl name (material for the faces that follow)** — all — Rodeo: — — ignored; faces of one object under several materials are one part, coloured only by vertex colour
- [ ] 🟡 **Part colour from vertex colours only** — all — Rodeo: reads — as the vertex colour line above; an OBJ with a `.mtl` and no vertex colours comes in with no colour, so most parts come in as the drawing's default

### Material library (.mtl), not read

Code: none; `parseObj` takes the `.obj` text only

- [ ] ⬜ **newmtl name** — mtl — Rodeo: — — not read
- [ ] ⬜ **Ka, Kd, Ks, Ke (ambient, diffuse, specular, emissive colours; RGB, spectral or xyz)** — mtl — Rodeo: — — not read
- [ ] ⬜ **Ns (specular exponent), Ni (optical density)** — mtl — Rodeo: — — not read
- [ ] ⬜ **d (dissolve) and Tr (transparency), with `-halo`** — mtl — Rodeo: — — not read; the opacity of a material is lost
- [ ] ⬜ **illum (illumination model 0 to 10)** — mtl — Rodeo: — — not read
- [ ] ⬜ **map_Ka, map_Kd, map_Ks, map_Ns, map_d, map_bump / bump, disp, decal, refl, with their options (-o, -s, -t, -clamp, -blendu, -blendv, -bm, -imfchan, -type)** — mtl — Rodeo: — — not read; no texture comes in
- [ ] ⬜ **Tf (transmission filter)** — mtl — Rodeo: — — not read
- [ ] ⬜ **PBR keys Pr, Pm, Ps, Pc, Pcr, aniso, anisor, norm** — mtl — Rodeo: — — not read

### Writer (export/model3d.ts)

Code: `web/src/export/model3d.ts` (`exportObjParts`, `meshName`, `layerName`)

- [ ] 🟡 **Header comments: "# Rodeo 3D model", "# units: metres, y up"** — writes — the only statement of units; the reader does not read it, so the import still asks
- [ ] 🟡 **g name per layer, o name per object (names with spaces joined by underscores, an id tail)** — writes — object names are kept so `o` lines are unique
- [ ] 🟡 **v x y z r g b (vertices shared within an object, each with its object's colour)** — writes — positions in metres, y up; colours as 0..1 floats; a vertex is written once per object
- [ ] 🟡 **f a b c (triangles, one per triangle with three distinct corners)** — writes — squashed triangles left out
- [ ] ⬜ **mtllib, usemtl, vt, vn, curves, groups within objects** — writes — none written; the material lives in the vertex colours only

## Open questions

- **Trailing comments.** A `#` after the statement on the same line (for example `f 1 2 3 # note`) is read as an extra corner, which is not a number, so the whole face counts as a bad face. The `#` rule in the reader only covers whole lines. Not tested on a file; the code shows it.
- **Colour range.** Vertex colours above 1 are clamped to 1. An exporter that writes 0..255 (some do) would come in white. No outside file with vertex colours was checked for its range.
- **The material library is ignored.** Most OBJ files from other programs name their colours in the `.mtl`. Those come in plain. Whether the next person should read `.mtl` (and which keys) is the first thing a survey of outside files would settle.
- **o and g are the same.** A file that uses `g` for parts inside an `o` object gets one part per name, not a hierarchy.
- **Units and up axis are unknown.** The import asks for them (metres, y up at first, per meshImport.ts) and the export header says metres, y up.
- **Faces before their vertices.** A negative index counts back from the vertices read so far, so a file whose faces come before the vertices they use gets bad faces. Not checked against a real file.

## Next

1. Read the `.mtl` next to the `.obj` (found by `mtllib`, else by name) for `Kd`, `d` and `Tr`, and split parts by `usemtl`. Moves the `usemtl`, `mtllib`, `Kd` and `d` lines to 🟡.
2. Read `vt` and `map_Kd` so textured OBJ files come in textured (MeshTexture supports images). Moves the `vt`, `map_*` lines to 🟡.
3. Read `vn` so each face's normals are the file's (or keep them for shading). Moves `vn` and `s` to 🟡.
4. Keep `l` and `p` as lines and points in the tree (`MeshLine`, `points`), instead of counting them. Moves the line and point lines to 🟡.
5. Strip a trailing `#` comment from a statement before reading it, and decide the 0..255 colour case from a real file.
6. Add a reader check for OBJ (none exists): a hand-written file with negative indices, texture indices and a bad face, read back.
