# Wavefront OBJ (.obj, .mtl)

OBJ is a text format from Wavefront Technologies (1990), kept alive by use rather than by a standard. An `.obj` is lines of statements: vertices (`v`), texture and normal coordinates (`vt`, `vn`), faces (`f`), groups and objects (`g`, `o`), smoothing, the material library (`mtllib`) and its choice of material (`usemtl`), and older free-form curve and surface statements. Its materials live in a companion `.mtl` text file. Nothing in the file says its units or its up axis. The format is published only as the informal Wavefront description, copied by every tool since.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.obj` (geometry); `.mtl` (the material library it names, not opened by Rodeo) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#wavefront-obj-obj) has the import/export tick for the format |
| Byte notes | none; the text statements below are the byte map. The file is text: UTF-8, or UTF-16 when it starts with a byte order mark (`objText` reads both) |
| Rodeo code | read: `web/src/import/mesh.ts` (`parseObj`, `readObj`, `parseObjZip`, `objText`), dispatched from `web/src/app/meshImport.ts`; write: `web/src/export/model3d.ts` (`exportObj`, `exportObjParts`) |
| Checks | `web/src/export/parts.check.ts` (the OBJ export in pieces joins to the text `exportObj` gives); `web/src/import/obj.check.ts` (the reader on hand-written text and a zip, the unread material keys counted, the free-form curves, the writer's textured zip read back, and with `OBJ_SAMPLES` set a row per public file) |
| References | the Wavefront OBJ description (informal, 1990; copied by every tool); PRONOM, The National Archives' format registry (its OBJ and MTL signature, in the open-source survey); [assimp](https://github.com/assimp/assimp) `code/AssetLib/Obj` (BSD-3-Clause, per the survey); three.js's OBJ and MTL loaders (MIT, per the survey) |
| Test files | 87 OBJ files from assimp's test models, three.js's examples and tinyobjloader's models, with their `.mtl` and images (in `version-samples/obj/`, rows in `SOURCES.tsv`); 4 free-form curve and surface files in `version-samples/obj/curves/` (ufbx, compas, and two Itaxo surfaces with no licence stated); files written by `exportObj` and `exportObjFile` |
| Last swept | 2026-12-06 against `87f1c76b` |

## Versions

How each version is told apart and what changed in its layout. OBJ has one version. The rows below are the layers of the format that tools added to it, which change what a file can hold.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| OBJ (Wavefront, 1990) | none; lines starting `v`, `vt`, `vn`, `f` | the base here: vertices, faces, groups, objects, material library | 🟡 geometry read, materials read from the `.mtl` (colour, opacity, image), lines and points read into a tree; `vn` checked but not used; bezier and bspline curves read as lines; export 🟡: vertex colours, and a textured drawing as a zip with its `.mtl` and images |
| OBJ with vertex colours | `v x y z r g b` (seven words on a `v` line) | a de facto extension (MeshLab, Blender and others read it); not in the original description | 🟡 read as each vertex's colour, which wins over the material's `Kd`; a file in 0..255 (one vertex with all three values past 1) is divided by 255, else 0..1 (see Open questions) |
| OBJ with the MTL extensions | `Pr`, `Pm`, `Ps`, `Pc`, `Pcr`, `aniso`, `norm` in `.mtl` | physically based material keys added to MTL by later tools | 🟡 not read, counted once per material by kind (Rodeo's parts have no field for them) |
| OBJ curves and surfaces | `cstype`, `deg`, `curv`, `curv2`, `surf`, `parm`, `trim`, `hole`, `scrv`, `sp`, `end` | the free-form statements from the original description | 🟡 a `curv` in a bezier or non-rational bspline block is drawn as a line; rational, other bases, `surf`, `curv2`, `trim` and the rest counted as "curve or surface" (or ignored) |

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
- [ ] 🟡 **curv u0 u1 v… (curve)** — all — Rodeo: reads — a 3D curve whose control points are the vertices it names (in order; a negative index counts back from the vertices read so far). Evaluated over `u0`..`u1` at 16 samples per knot span (8 to 400 points) into the tree's lines, with the block's `cstype` (`bezier`, or `bspline` not rational), `deg` and `parm u` knots (the `parm` may come before or after the `curv`). Checked: compas `spline.obj` (10 curves, each starting and ending at its vertices), a cubic bezier and a clamped quadratic bspline at u 0.5 against hand-computed points. A rational, `bmatrix` or `step` basis, knots that do not fit the points, or no `deg` is counted as "curve or surface" and not drawn
- [ ] ⬜ **surf s0 s1 t0 t1 v… (surface)** — all — Rodeo: — — counted as "curve or surface", not drawn. Public files found, not yet read: Itaxo `bezier_surface.obj` and `bspline_surface.obj` (no licence stated on GitHub; control point order not checked), ufbx's `synthetic_obj_zoo_0.obj` (its `surf` is rational)
- [ ] 🟡 **cstype bezier, cstype bspline** — all — Rodeo: reads — the basis of the block's `curv` statements (see curv)
- [ ] ⬜ **cstype rat …, cstype bmatrix, cstype step** — all — Rodeo: — — a block with one of these is counted, not drawn (the rational weights are not read)
- [ ] 🟡 **deg, parm u, end** — all — Rodeo: reads — `deg` gives the curve's degree, `parm u` its knots, `end` closes the block and draws its curves
- [ ] ⬜ **curv2, parm v, trim, hole, scrv, sp** — all — Rodeo: — — ignored with no count; the trimmed and parameter-space curves of a surface are not read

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
- [ ] 🟡 **map_Kd (diffuse image)** — mtl — Rodeo: reads — the image named (base name, any folder, any case) is the texture of the material's faces that have `vt`; PNG, JPEG, GIF, WebP and BMP are read by their first bytes, a TGA, DDS or TIFF is said and the faces draw plain. `-s` (scale) and `-o` (offset) move the coordinates as `u' = s·u + o` (Blender's importer does the same, checked on a test file); `-clamp`, `-blendu`, `-blendv`, `-bm`, `-imfchan`, `-type`, `-texres`, `-boost`, `-mm`, `-cc` and `-t` are read past; an unknown option takes one following word that has no dot (`-colorspace sRGB`); a file name may have spaces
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
- [ ] 🟡 **mtllib, usemtl, vt, Kd, d, map_Kd (a textured drawing)** — writes — `exportObjFile`: when a mesh has a PNG or JPEG texture and texture coordinates, the output is a zip holding the `.obj` with `mtllib <name>.mtl`, `usemtl mat<n>` per object and `vt` per distinct textured corner, the `.mtl` (`newmtl`, `Kd`, `d` below 1, `map_Kd tex<index>.png|jpg`) and the images. A drawing with no textured mesh is the plain `.obj`, no `mtllib`. Blender 4.4 reads the zip with its material, image and UV layer (checked). Not yet wired into File > Export, and the agents' export is still plain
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
- **Units and up axis are unknown.** The import asks for them (metres, y up at first, per meshImport.ts) and the export header says metres, y up.
- **o and g are the same.** A file that uses `g` for parts inside an `o` object gets one part per name, not a hierarchy.
- **Faces before their vertices.** A negative index counts back from the vertices read so far, so a file whose faces come before the vertices they use gets bad faces. Not checked against a real file (a hand-written case says so).
- **UTF-16.** Read by `objText`, which the importer and the converter call.
- **Concave faces.** Kept as polygons, not triangulated. Our face counts agree with Blender 4.4's polygon counts on the samples checked (assimp `WusonOBJ`, `spider`, `regr01`; three.js `male02`; tinyobjloader `cornell_box`).

## Next

1. Homogeneous vertices (`v x y z w`): the planner's decision was to divide by `w`, but Blender 4.4 ignores `w`, and the only public file with `w` other than 1 (tinyobjloader `cube-vertex-w-component.obj`) would come out 10 to 20 times its size divided. The reader reads them as written (pinned by `obj.check.ts`). Planner to decide: keep as written, or divide.
2. Export wiring: `exportObjFile` (export/model3d.ts) gives a zip for a textured drawing and the plain `.obj` otherwise; `app.ts` `exportModel` still writes `exportObjParts` and the agents' export (`features/agents/tools.ts`) writes it too. Diffs in the report; then check File > Export of a textured drawing comes back in Rodeo with its textures.
3. Keep normals. Planner decision (2026-12-06): not yet. The drawing's meshes keep no normals and no smoothing (the 3D view draws every face flat, and the render recomputes normals), so normals a reader kept would be dropped when the model is placed. They wait on a smoothing setting on the drawing's 3D objects (Vectorworks keeps one per object; its bytes are not yet found), which would serve OBJ, FBX, USD, 3DS and Rhino at once. Until then readers count them, as now.
4. Smoothing groups (`s`): decide whether they shade anything once normals are kept.
5. Surfaces (`surf`): read the bspline and bezier surfaces, with the control points in the order the file gives (check the order against a reader before trusting it). Leads: Itaxo's `bezier_surface.obj` and `bspline_surface.obj` in `version-samples/obj/curves/` (no licence stated on GitHub: ask before they are used beyond a local check).
6. Rational curves and surfaces (`cstype rat`): the weights are the vertices' `w`, so this waits on item 1. Lead: ufbx's `synthetic_obj_zoo_0.obj` (`curv` and `surf` in `rat bspline`, MIT).
7. A textured OBJ whose image comes with it, from a source with a licence, to check the textured read on a file the upstream tinyobjloader folder does not hold images for (none found there on 2026-12-06).
