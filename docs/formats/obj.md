# Wavefront OBJ (.obj, .mtl)

OBJ is a text format from Wavefront Technologies (1990), kept alive by use rather than by a standard. An `.obj` is lines of statements: vertices (`v`), texture and normal coordinates (`vt`, `vn`), faces (`f`), groups and objects (`g`, `o`), smoothing, the material library (`mtllib`) and its choice of material (`usemtl`), and older free-form curve and surface statements. Its materials live in a companion `.mtl` text file. Nothing in the file says its units or its up axis. The format is published only as the informal Wavefront description, copied by every tool since.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.obj` (geometry); `.mtl` (the material library it names, not opened by Rodeo) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#wavefront-obj-obj) has the import/export tick for the format |
| Byte notes | none; the text statements below are the byte map. The file is text: UTF-8, or UTF-16 when it starts with a byte order mark (`objText` reads both) |
| Rodeo code | read: `web/src/import/mesh.ts` (`parseObj`, `readObj`, `parseObjZip`, `objText`), dispatched from `web/src/app/meshImport.ts`; write: `web/src/export/model3d.ts` (`exportObj`, `exportObjParts`) |
| Checks | `web/src/export/parts.check.ts` (the OBJ export in pieces joins to the text `exportObj` gives); `web/src/import/obj.check.ts` (the reader on hand-written text and a zip, the unread material keys counted, the free-form curves, the writer's textured zip read back, and with `OBJ_SAMPLES` set a row per public file); `web/src/import/objSurfaces.check.ts` (the `surf` grid against the bicubic Bernstein formula and a clamped bspline, the refused bases and knot counts, a surf read through `readObj`, and with `OBJ_SAMPLES` a row per file in `version-samples/obj/curves/`) |
| References | the Wavefront OBJ description (informal, 1990; copied by every tool); PRONOM, The National Archives' format registry (its OBJ and MTL signature, in the open-source survey); [assimp](https://github.com/assimp/assimp) `code/AssetLib/Obj` (BSD-3-Clause, per the survey); three.js's OBJ and MTL loaders (MIT, per the survey) |
| Test files | 87 OBJ files from assimp's test models, three.js's examples and tinyobjloader's models, with their `.mtl` and images (in `version-samples/obj/`, rows in `SOURCES.tsv`); 8 free-form curve and surface files in `version-samples/obj/curves/` (ufbx and compas curves; two Itaxo surfaces with no licence stated; K-3D's `OBJMeshReader.nurbs` test mesh, GPL-2.0; three CSharpGL copies of the description's examples, MIT); files written by `exportObj` and `exportObjFile` |
| Last swept | 2026-12-07 against `c0e177c7` |

## Versions

How each version is told apart and what changed in its layout. OBJ has one version. The rows below are the layers of the format that tools added to it, which change what a file can hold.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| OBJ (Wavefront, 1990) | none; lines starting `v`, `vt`, `vn`, `f` | the base here: vertices, faces, groups, objects, material library | 🟡 geometry read, materials read from the `.mtl` (colour, opacity, image), lines and points read into a tree; `vn` checked but not used; bezier and bspline curves read as lines; export 🟡: vertex colours, and a textured drawing as a zip with its `.mtl` and images |
| OBJ with vertex colours | `v x y z r g b` (seven words on a `v` line) | a de facto extension (MeshLab, Blender and others read it); not in the original description | 🟡 read as each vertex's colour, which wins over the material's `Kd`; a file in 0..255 (one vertex with all three values past 1) is divided by 255, else 0..1 (see Open questions) |
| OBJ with the MTL extensions | `Pr`, `Pm`, `Ps`, `Pc`, `Pcr`, `aniso`, `norm` in `.mtl` | physically based material keys added to MTL by later tools | 🟡 not read, counted once per material by kind (Rodeo's parts have no field for them) |
| OBJ curves and surfaces | `cstype`, `deg`, `curv`, `curv2`, `surf`, `parm`, `trim`, `hole`, `scrv`, `sp`, `end` | the free-form statements from the original description | 🟡 a `curv` in a bezier or non-rational bspline block is drawn as a line; a `surf` in one is drawn as triangles (2026-12-07; control points u fastest, see Open questions); rational, other bases, a `surf` whose knots or control points do not fit, `curv2`, `scrv`, `sp` and the rest counted as "curve or surface" (or ignored); a trimmed surface is drawn untrimmed |

## Ledger

Every part of the file, from the outside in. One line per part. The OBJ statements are listed in the order of the informal description; every statement the reader does not list is ignored without a count.

### Line syntax

Code: `web/src/import/mesh.ts` (`readObj`, `objText`)

- [x] ✅ **Comments (`#`)** — all — Rodeo: reads — a `#` takes the rest of its line, whole-line or after a statement (`f 1 2 3 # note`)
- [x] ✅ **Line continuation (a backslash at a line's end)** — all — Rodeo: reads — joined with the next line, a space between
- [x] ✅ **Whitespace and line ends (LF, CRLF, CR)** — all — Rodeo: reads — split on any run of white space; any of the three line ends
- [x] ✅ **Text encoding (UTF-8, UTF-16 with a byte order mark)** — all — Rodeo: reads — `objText` reads UTF-16 LE and BE by their byte order mark (assimp's `box_UTF16BE.obj` reads as six faces); the importer (`meshImport.ts`) and the converter (`convert/read.ts`) both call it

### Vertices

Code: `web/src/import/mesh.ts` (`readObj`, the `v`, `vt` and `vn` branches)

- [x] ✅ **v x y z (geometric vertex)** — all — Rodeo: reads — three numbers, in the file's units and axes; a value that is not a number is kept as NaN, and a face using that vertex is a bad face
- [ ] 🟡 **v x y z w (homogeneous vertex)** — all — Rodeo: reads — the fourth value `w` is read past and the coordinates are read as written, not divided by `w`. Blender 4.4 also ignores `w` (checked: tinyobjloader's `cube-vertex-w-component.obj`, `w` 0.1 to 0.8, imports as the 2-unit cube it is written as); dividing would make that file 20 units across. Whether to divide is a planner decision (see Next 1); `obj.check.ts` pins the read-as-written behaviour
- [ ] 🟡 **v x y z r g b (vertex colour extension)** — all — Rodeo: reads — the colour is taken when the line has all six numbers; it wins over the material's `Kd`; a part takes its first corner's vertex colour. The range: 0..255 when any vertex has all three values past 1, else 0..1 (see Open questions). All public vertex-colour files (assimp, three.js, tinyobjloader) are 0..1; the 0..255 case is checked by hand only
- [ ] 🟡 **vt u v [w] (texture coordinates)** — all — Rodeo: reads — `u` and `v` (`v` 0 when omitted), `w` read past; each face corner's `/vt` number picks one, negative numbers count back; a corner with no valid `vt` draws its face plain
- [ ] 🟡 **vn x y z (normals)** — all — Rodeo: reads and checks — a `vn` line of three numbers is counted; one without three numbers is a bad normal line, said in the warnings. The normals are not kept: `MeshPart` has no normals field, so faces draw flat (see Next)
- [ ] ⬜ **vp u [v] [w] (parameter-space vertices)** — all — Rodeo: — — ignored, not counted

### Faces

Code: `web/src/import/mesh.ts` (`readObj`, the `f` branch)

- [x] ✅ **f v (vertex index only)** — all — Rodeo: reads — positive indices are 1-based; negative ones count back from the latest vertex read so far (-1 is the last one); index 0, or one past the vertices read so far, makes the face a bad face
- [x] ✅ **f v/vt, f v//vn, f v/vt/vn (index forms)** — all — Rodeo: reads — the vertex is the face's geometry; `/vt` is used (texture coordinates); `/vn` is checked (see vn). A bad `/vt` or `/vn` reference keeps its face: that face draws plain, said in the warnings
- [x] ✅ **Faces of any corner count (three or more)** — all — Rodeo: reads — kept as one polygon of n corners (not triangulated; Blender's polygon count agrees on the samples checked); a face with fewer than three corners, a NaN corner or a bad vertex index is a bad face, counted in `skipped`
- [x] ✅ **Face belongs to its group and its material** — all — Rodeo: reads — the faces of one `o` or `g` name and one `usemtl` are one part (see the groups and materials lines)

### Points, lines and curves

Code: `web/src/import/mesh.ts` (`readObj`, the `l`, `p`, `curv`, `surf` branches)

- [ ] 🟡 **l v [v…] (line)** — all — Rodeo: reads — each corner's vertex, in order, as a line of its points in a tree (`MeshTreeNode.lines`, not closed); a line with fewer than two corners or a bad index is `bad line`, counted in `skipped`. Its `vt` numbers are read past
- [ ] 🟡 **p v [v…] (point)** — all — Rodeo: reads — each vertex a point in the tree (`MeshTreeNode.points`); a bad index is `bad point`, counted
- [ ] 🟡 **curv u0 u1 v… (curve)** — all — Rodeo: reads — a 3D curve whose control points are the vertices it names (in order; a negative index counts back from the vertices read so far). Evaluated over `u0`..`u1` at 16 samples per knot span (8 to 400 points) into the tree's lines, with the block's `cstype` (`bezier`, or `bspline` not rational), `deg` and `parm u` knots (the `parm` may come before or after the `curv`). `cstype` and `deg` carry over to the next block, as the description says for state-setting statements, so a block may omit them (the description's example 1, CSharpGL's `16.obj`, has a second `surf` after an `end` with neither). Checked: compas `spline.obj` (10 curves, each starting and ending at its vertices), a cubic bezier and a clamped quadratic bspline at u 0.5 against hand-computed points. A rational, `bmatrix` or `step` basis, knots that do not fit the points, or no `deg` is counted as "curve or surface" and not drawn
- [ ] 🟡 **surf s0 s1 t0 t1 v… (surface)** — all — Rodeo: reads — in a `cstype bezier` or non-rational `cstype bspline` block, the control vertices named (u varies fastest, the (i + nu·j)th is row j, column i; `deg degu degv`, `parm u`, `parm v`) are evaluated over `s0`..`s1`, `t0`..`t1` as a tensor-product grid (8 samples per knot span, 4 to 32 per direction) and drawn as two triangles per cell in the surface's group and material, untextured. Not drawn and counted as "curve or surface": a rational basis, bmatrix, cardinal or taylor, a knot count that does not fit the points (`n = knots − deg − 1` per direction must give the vertex count), a degree that is missing, an empty range, a vertex the file does not have. Checked by `objSurfaces.check.ts`: a flat deg 1 1 patch's corners and centre, a deg 3 3 patch's corners and its middle against the Bernstein formula, a clamped bspline equal to the same bezier grid, and a `readObj` of a bspline surf (128 faces for the 9 by 9 grid). Public files: K-3D `OBJMeshReader.nurbs` (bspline deg 3 2, 4 by 26 points, negative references): 512 triangles, box x −0.754..0.754, y 0..2.756, z −0.754..0.754, a revolved-looking vase; Itaxo `bezier_surface.obj` (three deg 3 3 patches sharing their edge vertices, 1 to 16, 13 to 28 and 25 to 40): 384 triangles, box x −9..9, y −6..6, z −0.537..3.017, seams closed, drawn in the browser; CSharpGL spec examples 13 (deg 1 1 surf, trimmed, 128 triangles), 16 (two trimmed deg 1 1 patches, 256), 20 (two deg 3 3 patches, the second refused, see Open questions). Itaxo `bspline_surface.obj` is refused (its `parm` has two knots per direction for four points, see Open questions); ufbx's `synthetic_obj_zoo_0.obj` `surf` is rational, refused. The `surf` is also a "curve or surface" when it sits outside any block with no `cstype` before it. Logged in the Itaxo bezier file: a `# color 80 200 255 255` and `# filled 1` comment pair, which the description does not define and the reader ignores as comments
- [ ] 🟡 **cstype bezier, cstype bspline** — all — Rodeo: reads — the basis of the block's `curv` statements (see curv)
- [ ] ⬜ **cstype rat …, cstype bmatrix, cstype step** — all — Rodeo: — — a block with one of these is counted, not drawn (the rational weights are not read)
- [ ] 🟡 **deg, parm u, parm v, end** — all — Rodeo: reads — `deg` gives the curve's degree (`deg degu degv` gives a surface's two), `parm u` and `parm v` the knots, `end` closes the block and draws its curves and surfaces; `parm` and `trim` are for the one body that gives them, `cstype` and `deg` are not
- [ ] 🟡 **trim, hole** — all — Rodeo: reads as a flag — the trim and hole loops are not read; a surface in a block with one is drawn untrimmed and the import warns "drawn untrimmed" with the count. The Wavefront examples 1 and 7 (CSharpGL copies 16 and 13) are trimmed
- [ ] ⬜ **curv2, scrv, sp** — all — Rodeo: — — ignored with no count; the parameter-space curves of a surface (`curv2`), the special curves (`scrv`) and points (`sp`) are not read

### Groups, objects and smoothing

Code: `web/src/import/mesh.ts` (`readObj`, the `o`, `g` and `usemtl` branches)

- [x] ✅ **o name (object)** — all — Rodeo: reads — the rest of the line is the name, spaces kept
- [x] ✅ **g name [name…] (group)** — all — Rodeo: reads — as `o`; several names are one name, joined by a space
- [x] ✅ **Parts of one name and material merged** — all — Rodeo: reads — faces of one name, material and texture are one part, in the order first seen. A name with two or more materials in its group reads as `name (material)` for each; one material keeps the bare name
- [ ] ⬜ **Hierarchy of o and g (the file's own nesting)** — all — Rodeo: — — not kept: `o` and `g` are read the same, so a group and the object in it are not told apart
- [ ] ⬜ **s (smoothing group)** — all — Rodeo: — — ignored, no count; shading is not taken from it (the faces draw flat)
- [ ] ⬜ **mg (merging group)** — all — Rodeo: — — ignored

### Materials: usemtl and mtllib

Code: `web/src/import/mesh.ts` (`readObj`); `web/src/app/meshImport.ts` (the OBJ import asks units and up axis)

- [ ] 🟡 **mtllib name [name…] (material library files)** — all — Rodeo: reads — the libraries are read from the files the importer passes (`readObj(text, files, objName)`), by base name without case; a space inside a name is written `\ `; a library not in the files is said in the warnings. With no mtllib line the `.mtl` with the `.obj`'s own name is read. Needs the importer to pass the other files (see Next)
- [x] ✅ **usemtl name (material for the faces that follow)** — all — Rodeo: reads — faces split into parts by material; a material not in any library is said once and its faces draw in the default colour
- [ ] 🟡 **Part colour** — all — Rodeo: reads — a vertex colour when present, else the material's `Kd` (a textured part takes no colour from `Kd`, the image shows instead)

### Material library (.mtl)

Code: `web/src/import/mesh.ts` (`readMtl`, `readMap`)

- [x] ✅ **newmtl name** — mtl — Rodeo: reads — the rest of the line is the name (names with spaces, and leading spaces, read as one)
- [ ] 🟡 **Kd r g b (diffuse colour)** — mtl — Rodeo: reads — three numbers, clamped to 0..1; `spectral` and `xyz` forms are not read
- [ ] 🟡 **d and Tr (dissolve and transparency)** — mtl — Rodeo: reads — opacity is `d` (last value on the line; `-halo` read past) or else `1 - Tr`; `d` wins when a material has both, whatever their order. The halo dissolve (`-halo`) is taken as a plain dissolve: the value is not recomputed from the normal
- [ ] 🟡 **map_Kd (diffuse image)** — mtl — Rodeo: reads — the image named (base name, any folder, any case) is the texture of the material's faces that have `vt`; PNG, JPEG, GIF, WebP and BMP are read by their first bytes, a `.tga` is decoded to a PNG (`pictureOf` in `mesh.ts`, through `tga.ts`), a DDS or TIFF is said and the faces draw plain. `-s` (scale) and `-o` (offset) move the coordinates as `u' = s·u + o` (Blender's importer does the same, checked on a test file); `-clamp`, `-blendu`, `-blendv`, `-bm`, `-imfchan`, `-type`, `-texres`, `-boost`, `-mm`, `-cc` and `-t` are read past; an unknown option takes one following word that has no dot (`-colorspace sRGB`); a file name may have spaces
- [ ] 🟡 **Ka, Ks, Ke, Ns, Ni, illum, Tf (ambient, specular, emissive, shininess, optical density, model, transmission filter)** — mtl — Rodeo: — — not read (a part has no field for them: the drawing takes its own material). Ka, Ks, Ns, Ni, illum and Tf are the classic shading constants every exporter writes, so they are not counted either (a count on every ordinary file would say nothing); a `Ke` that isn't black is counted as "emissive colour", once per material. Public: `cornell_box.mtl` (Ka, Ks), `regr01.mtl` (illum), `concave_polygon.mtl` (Ni, Ns), `issue-138.mtl` (Ke)
- [ ] 🟡 **map_Ka, map_Ks, map_Ns, map_d, map_bump / bump, disp, decal, refl (other maps)** — mtl — Rodeo: — — not read, no image comes in for them; counted as "other material map", once per material however many it has. Opacity from a map (`map_d`) has no part field, so it is not read. Public: `colorspace-issue-184.mtl` (map_Ks, map_bump), `texture-options-issue-85.mtl` (map_d, disp, map_bump and more), `refl.mtl` (refl)
- [ ] 🟡 **Tf (transmission filter)** — mtl — Rodeo: — — not read; counted as "transmission filter". Public: `concave_polygon.mtl`, `space_in_material_name.mtl`
- [ ] 🟡 **PBR keys Pr, Pm, Ps, Pc, Pcr, aniso, anisor, norm** — mtl — Rodeo: — — not read; counted as "physically based setting", and their map keys (`map_Pr`, `map_Pm`, `map_Ps`, `map_Ke`) as other material maps. Public: tinyobjloader `pbr-mat-ext.mtl` (8 settings, 4 maps), `norm-texopt.mtl` (norm)

### Writer (export/model3d.ts)

Code: `web/src/export/model3d.ts` (`exportObjParts`, `meshName`, `layerName`)

- [ ] 🟡 **Header comments: "# Rodeo 3D model", "# units: metres, y up"** — writes — the only statement of units; the reader does not read it, so the import still asks
- [ ] 🟡 **g name per layer, o name per object (names with spaces joined by underscores, an id tail)** — writes — object names are kept so `o` lines are unique
- [ ] 🟡 **v x y z r g b (vertices shared within an object, each with its object's colour)** — writes — positions in metres, y up; colours as 0..1 floats; a vertex is written once per object
- [ ] 🟡 **f a b c (triangles, one per triangle with three distinct corners)** — writes — squashed triangles left out
- [ ] 🟡 **mtllib, usemtl, vt, Kd, d, map_Kd (a textured drawing)** — writes — `exportObjFile`: when a mesh has a PNG or JPEG texture and texture coordinates, the output is a zip holding the `.obj` with `mtllib <name>.mtl`, `usemtl mat<n>` per object and `vt` per distinct textured corner, the `.mtl` (`newmtl`, `Kd`, `d` below 1, `map_Kd tex<index>.png|jpg`) and the images. A drawing with no textured mesh is the plain `.obj`, no `mtllib`. Blender 4.4 reads the zip with its material, image and UV layer (checked). File › Export downloads it (`exportModel` in `web/src/app/app.ts`), and so does the agents' `export_file` since 2026-12-07; Save As over a named `.obj` and the command-line converter (`web/src/convert/write.ts`, one output file) write the plain `.obj`, so their textures are not kept
- [ ] ⬜ **vn, curves, groups within objects, a hierarchy of o and g** — writes — none written: normals are not exported, and a curve is written as its faces

## Open questions

- **Trailing comments.** Resolved: a `#` takes the rest of its line in statements and in `.mtl` lines (the sample `issue-389-comment.obj` reads).
- **Colour range.** A file is 0..255 when any vertex has all three colour values past 1, else 0..1. Every public vertex-colour file checked (assimp `cube_with_vertexcolors`, three.js `female02_vertex_colors`, tinyobjloader `cube-vertexcol`) is 0..1, so the 0..255 branch is only checked with a hand-written file. A 0..255 file with no vertex past 1 on all three channels is read as 0..1: only a bright vertex shows its range.
- **Which colour wins.** A vertex colour beats the material's `Kd` (the vertex is the more specific); a file with both is rare and no public file was found that has both.
- **`d` against `Tr`.** `d` wins when a material has both (assimp's `tr-and-d-issue-43` has both: `d 0.75` and `Tr 0.5`, read as 0.75). Which one a viewer should use is not settled by the description; this follows the usual reading.
- **`-s` and `-o` placement.** Applied as `u' = s·u + o`, the placement Blender 4.4's importer gives (its mapping node's Scale is `-s`, its Location `-o`). The description does not say the order; Blender is the only reference checked for it. The only public file with `-o` (tinyobjloader's `texture-options-issue-85`) has no image in the download, so it is checked on a made file.
- **Normals are read and not used.** A file whose faces use `vn` draws flat. The torus file `catmark_torus_creases0.obj` has no `vn` lines and 128 normal references, which the reader counts and keeps the faces for. Keeping normals needs a field `MeshPart` lacks.
- **Smoothing groups are ignored.** `s 1` and `s off` do not change the drawing.
- **The material library is read, but its textures are not checked visually.** Textured reading is checked against assimp's `spider.obj` (4 JPEG textures, 19 parts, UVs -0.49..1.48 with tiling) and three.js's `male02` and `female02` (JPEG, 14 and 15 textured parts, tiled coordinates). Samples whose images are not in their folder (tinyobjloader `texture-*`, `issue-*`, `colorspace-*`) draw plain with a warning. Checked 2026-12-06: the tinyobjloader upstream folder has no such images (its `release` branch holds only `images/rungholt.jpg` and `images/sanmugel.png`, which no sample names), so these stay warnings-only.
- **Lines and points make a tree.** A file with `l` or `p` lines gets `MeshFile.tree` with its faces on `top.parts` and `parts` empty; a file without them keeps the flat `parts`. The importer takes `model.tree` first (`meshImport.ts` `importRead`), so a file with lines draws them whether or not it has textures.
- **A point-only cloud.** assimp's `point_cloud.obj` has `v` lines and no `p`, so nothing is drawn; a file of vertices alone is not turned into points.
- **Homogeneous vertices.** A `v` with a fourth value is read as written, not divided by `w`: Blender 4.4 ignores `w` too, and the one public file with `w` (tinyobjloader `cube-vertex-w-component.obj`, `w` 0.1 to 0.8) is a 2-unit cube that would be 20 units divided. Dividing is the planner's call (Next 1).
- **Curves are sampled, not exact.** A curve line is 16 samples per knot span, so the drawn curve is a polyline near the exact one. The bezier and bspline evaluation is checked on hand-computed points and on compas's Rhino-written file (degree 1, so its samples are its control polygon); a degree-3 or higher public file is still wanted.
- **Surface control points: u varies fastest.** The description says the control points are listed "i = 0 to K1 for j = 0, followed by i = 0 to K1 for j = 1", so the u index is fastest, and Rodeo reads them so (`objSurfaces.ts`). A second source agrees: K-3D's `modules/nurbs/nurbs_patches.cpp` takes the points of a u row as the contiguous run starting at `v × u_point_count`, and its `modules/obj_io/mesh_reader.cpp` passes `surf` points through in file order. OxideAV's `oxideav-obj` (MIT, `src/obj.rs`) reads the same way and quotes the same sentence. The file itself agrees: K-3D's `OBJMeshReader.nurbs` repeats the origin every fourth vertex (1, 5, 9 …), which is the u count (four, from its eight u knots), not the v count (26). For a square patch the other order draws the same points with u and v swapped, so only a patch with unequal degrees or counts (deg 3 2 and the like) would change. Checked on K-3D's file: a deg 3 2 grid is 4 by 26 with u fastest; the reverse would need 26 by 4.
- **Itaxo `bspline_surface.obj` is refused.** Its `parm u 0.0 1.0` and `parm v 0.0 1.0` give two knots per direction for four control points of degree 3, where a B-spline needs four plus three plus one (eight) knots. K-3D's reader refuses it too (its vertex count check), and OxideAV keeps it as captured only. Rodeo counts its three surfaces and draws none. The author's intent (a bezier-style patch) is not guessed.
- **cstype and deg carry over.** The description says the state-setting statements (`cstype`, `deg`, and the rest of the attributes) stay in effect from one curve or surface to the next, while body statements (`parm`, `trim`, `hole`, `scrv`, `sp`, `end`) belong to the body they are in. The reader does so. The description's example 1 (CSharpGL `16.obj`) relies on it: its second `surf` follows an `end` with no `cstype` or `deg` of its own, and is drawn with the first patch's.
- **A line continuation missing its backslash.** CSharpGL's `20.obj.txt` (copied from the description's example 4), its second `surf` continues on the next two lines with no `\` at the line end, so the reader takes three control vertices and counts the surf as a curve or surface. Not changed: the description joins lines with `\` only.
- **Trimmed surfaces are drawn whole.** A `trim` or `hole` loop is not read, so the surface is drawn across its full parameter range (the import says how many). The examples 1 and 7 of the description are trimmed; a drawing of such a file shows the untrimmed patch.
- **Units and up axis are unknown.** The import asks for them (metres, y up at first, per meshImport.ts) and the export header says metres, y up.
- **o and g are the same.** A file that uses `g` for parts inside an `o` object gets one part per name, not a hierarchy.
- **Faces before their vertices.** A negative index counts back from the vertices read so far, so a file whose faces come before the vertices they use gets bad faces. Not checked against a real file (a hand-written case says so).
- **UTF-16.** Read by `objText`, which the importer and the converter call.
- **Concave faces.** Kept as polygons, not triangulated. Our face counts agree with Blender 4.4's polygon counts on the samples checked (assimp `WusonOBJ`, `spider`, `regr01`; three.js `male02`; tinyobjloader `cornell_box`).

## Next

1. Homogeneous vertices (`v x y z w`): the planner's decision was to divide by `w`, but Blender 4.4 ignores `w`, and the only public file with `w` other than 1 (tinyobjloader `cube-vertex-w-component.obj`) would come out 10 to 20 times its size divided. The reader reads them as written (pinned by `obj.check.ts`). Planner to decide: keep as written, or divide.
2. Keep normals. Planner decision (2026-12-06): not yet. The drawing's meshes keep no normals and no smoothing (the 3D view draws every face flat, and the render recomputes normals), so normals a reader kept would be dropped when the model is placed. They wait on a smoothing setting on the drawing's 3D objects (Vectorworks keeps one per object; its bytes are not yet found), which would serve OBJ, FBX, USD, 3DS and Rhino at once. Until then readers count them, as now.
3. Smoothing groups (`s`): decide whether they shade anything once normals are kept.
4. Trimmed surfaces (`trim`, `hole`, with `curv2` for the loops): read the trim loops and cut the grid to them, or keep drawing the surface whole. The description's examples 1 and 7 (CSharpGL copies `16.obj` and `13.obj` in `version-samples/obj/curves/`, MIT) are the leads; the Itaxo bezier surfaces are untrimmed and show the grid works.
5. Rational curves and surfaces (`cstype rat`): the weights are the vertices' `w`, so this waits on item 1. Lead: ufbx's `synthetic_obj_zoo_0.obj` (`curv` and `surf` in `rat bspline`, MIT).
6. A textured OBJ whose image comes with it, from a source with a licence, to check the textured read on a file the upstream tinyobjloader folder does not hold images for (none found there on 2026-12-06).
