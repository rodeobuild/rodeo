# Collada (.dae)

Collada is an XML 3D interchange format, first made by Sony Computer Entertainment and later kept by Khronos. A `.dae` is one XML document (the root `COLLADA` element) with libraries of geometry, materials, effects, images, nodes, cameras, lights, controllers and animations, and one visual scene that places them. SketchUp and Blender both write and read it. Khronos no longer develops the format. A `.kmz` (Google Earth's package) is a zip holding a `doc.kml` and a `.dae`, and a `.zae` is the COLLADA package: a zip holding a `META-INF/manifest.xml` whose `dae_root` names the root `.dae`. Both packages are read here the same way, with the pictures the model names taken from the package. The spec is published by Khronos; this page takes its element names from it and from the open readers, not from a copy of the text.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.dae`, `.kmz` (a zip of a `.dae` and `doc.kml`), `.zae` (a zip with `META-INF/manifest.xml`); all three are routed from `meshImport.ts` and the converter |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#collada-dae) has the import/export tick for every version |
| Byte notes | none; the element list below is the byte map. XML text, so offsets do not apply |
| Rodeo code | read: `web/src/import/collada.ts` (`parseCollada`, `parseKmz`, `parseZae`, `decodeCollada`; with `web/src/import/xml.ts` for the XML and `web/src/import/zip.ts` for the packages); write: `web/src/export/collada.ts` |
| Checks | `web/src/import/collada.check.ts` (round trip with opacity, a hand-written SketchUp-style file, Z and X up, a `.kmz`, hand-written feature checks for opacity, textures, holes, strips, lines, cameras, morphs, concave faces, decimal commas, UTF-16 and a `.zae`; `DAE_SAMPLES=<folder>` prints one row per public file; Blender when `BLENDER` is set); `web/src/export/collada.check.ts` (each version written, read back, its parts and colours checked; the schema and Blender runs are outside the check) |
| References | Khronos COLLADA specification 1.4.1 and 1.5.0 (published by Khronos; the URL is not confirmed here; its text was not checked for this sweep); [assimp](https://github.com/assimp/assimp) `code/AssetLib/Collada` and its test models (BSD-3-Clause); [three.js ColladaLoader](https://github.com/mrdoob/three.js) (MIT); the Khronos XSD schemas, used with `xmllint` in VERSIONS.md |
| Test files | 32 rows in `version-samples/collada/SOURCES.tsv`: 26 assimp 1.4.x files (25 `.dae` and `AsXML.xml`), three assimp `.zae` packages, and three 1.5.0 `.dae` of unrecorded origin (no visual scene); the files the two checks build in memory |
| Last swept | 2026-12-06 against `bbe91d43` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md. Rodeo's reader does not check the `version` attribute or the namespace; it matches element names. So the layout it needs is the same for both versions as far as it reads, and the parts of 1.5 it does not read are unknown.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Collada 1.4.0 (2008 files) | `version="1.4.0"`, namespace `http://www.collada.org/2005/11/COLLADASchema` | the same layout as 1.4.1 as far as Rodeo reads. Three assimp files (earthCylindrical, teapots, regr01) read with their own counts. Two of them (earthCylindrical, teapots) write decimal commas (`0,000000`) in every float array, a European-locale export that is not valid Collada: read as points (see Open questions). Blender reads regr01 and none of the other two | 🟡 read (3 files: triangles match each file's own polygon counts; regr01 matches Blender's triangles and bounds) |
| Collada 1.4.1 (2006) | `version="1.4.1"`, namespace `http://www.collada.org/2005/11/COLLADASchema` | the base here; Rodeo's default writer version. Read by SketchUp and Blender | 🟡 read (import ✅ in VERSIONS.md: SketchUp and Blender files; 22 files read, 20 of them match Blender's triangle counts and bounds, see the Checks row); written by default (export 🟡: names with spaces or symbols break the schema's name rule) |
| Collada 1.5.0 (2008) | `version="1.5.0"`, namespace `http://www.collada.org/2008/03/COLLADASchema` | the namespace moves to 2008 and the version attribute changes; the elements Rodeo reads are the same. Other 1.5 changes are not checked here | 🟡 read (import 🟡: the three 1.5.0 files tried have no visual scene, so only packages and Rodeo's own 1.5.0 files were read back); written (export ✅ in VERSIONS.md, checked against the schema and Blender outside the check) |
| ZAE (zip package with META-INF/manifest.xml) | `META-INF/manifest.xml` with `<dae_root>` naming the root `.dae` (percent-encoded, `./` allowed) | not a Collada version: a package. The root document inside is 1.4.1 in the assimp packages (duck.zae, human.zae) | 🟡 read (`parseZae`; two packages and one without a manifest read with their pictures); imported from the file picker, a drop and the converter |
| KMZ (zip of a Collada model) | zip with `doc.kml` and a `.dae` | not a Collada version: a package. `doc.kml`'s `Model/Link/href` names the `.dae` | 🟡 read; KML placement (Location, Orientation, Scale) is ignored |

## Ledger

Every part of the file, from the outside in. One line per part. The COLLADA 1.4.1 and 1.5.0 element names are used as the spec gives them.

### Container, root and asset

Code: `web/src/import/collada.ts` (`parseCollada`, `decodeCollada`, `numberOf`), `web/src/import/xml.ts`, `web/src/import/zip.ts`

- [ ] 🟡 **XML text** — 1.4.0, 1.4.1, 1.5.0 — Rodeo: reads — `xml.ts` keeps elements, attributes, text and CDATA and decodes the five named entities and numeric references; comments, processing instructions and the doctype are skipped. `decodeCollada` reads the bytes: UTF-8 (a byte order mark dropped) or UTF-16 with its byte order mark (either order), read in the sample `cube_UTF16LE.dae`. The XML's own `encoding` declaration is not read. `meshImport.ts` and the converter read through `decodeCollada`
- [ ] 🟡 **Root `COLLADA` element and its `version` attribute** — all — Rodeo: reads — the root name must be exactly `COLLADA` (a prefixed root is refused as "it isn't a Collada file"); `version` and the namespace are not read; all 25 assimp 1.4.x `.dae` files are read with the version the file says
- [ ] 🟡 **asset/unit (`meter`, `name`)** — all — Rodeo: reads — `meter` gives millimetres per unit (1000 when absent, which is the spec's default of one metre); a decimal comma in `meter` is read as a point (see the decimal-comma row); `name` is not read. The 1.4.0 files' `0,010000` gives 10 mm per unit, as their own `0.01` in regr01 does
- [ ] 🟡 **asset/up_axis** — all — Rodeo: reads — `Z_UP` as is; `X_UP` turned to y up; any other value (including the default `Y_UP`) read as y up; reported as the file's frame. Checked on the assimp files against Blender's own up axis (21 of 25 match on bounds; the four that do not are the two 1.4.0 files Blender reads nothing from, `ConcavePolygon.dae` and `cube_tristrips.dae`)
- [ ] ⬜ **asset/contributor, created, modified, keywords, revision, subject, title** — all — Rodeo: — — not read; the writer fills `authoring_tool` "Rodeo" and the stamps only
- [ ] ⬜ **asset/extra and other `extra` / `technique` vendor blocks** — all — Rodeo: — — not read anywhere; a writer's own layer or tag data kept there would be lost (not checked against SketchUp's output)

### Geometry: meshes, sources and primitives

Code: `web/src/import/collada.ts` (`readMesh`, `primitive` inside it, `floatsFrom`, `triangulate`, `convexFace`, `subFace`)

- [ ] 🟡 **library_geometries/geometry/mesh (and convex_mesh)** — all — Rodeo: reads — each mesh read as its primitives; a `convex_mesh` is read the same way; `spline` and `brep` geometries are not read and counted "curve or surface" once per geometry
- [ ] 🟡 **source/float_array with technique_common/accessor (POSITION)** — all — Rodeo: reads — the x, y, z params picked by name (in order when unnamed), with the accessor's `stride`, `offset` and `count`; a decimal comma between digits is read as a point (the 1.4.0 files); other sources are read only for TEXCOORD (below)
- [ ] 🟡 **vertices and its POSITION input** — all — Rodeo: reads — a VERTEX input naming a `vertices` element, or a source directly, is resolved to its POSITION source
- [ ] 🟡 **triangles (VERTEX input, p, count)** — all — Rodeo: reads — one index per input at each input's offset (the stride is the largest offset plus one); a missing `count` means every triangle in `p`; a triangle with a repeated corner is a line and dropped without a count; out-of-range indices count as "bad face". Checked: the sphere, cube and duck files match Blender's triangle counts
- [ ] 🟡 **polylist (vcount, p)** — all — Rodeo: reads — each polygon's corners from `vcount`, then its indices; a convex polygon of four or more corners is kept whole (the SketchUp six-quad test relies on it); a concave one is cut into triangles by ear clipping, so a fan never covers what lies outside it (`ConcavePolygon.dae`, see Open questions)
- [ ] 🟡 **polygons (p, ph with outer p and holes h)** — all — Rodeo: reads — each `p` is a polygon (as polylist); a `ph` is its outer ring with its `h` holes cut out: triangulated by ear clipping in the plane of the outer ring, with each hole joined to the ring by a bridge from its furthest corner to the nearest corner it can see, triangles keeping the outer ring's winding. A hole that cannot be joined, or a ring of more than 1500 corners, or a ring that won't clip, is counted as a "bad face" and its polygon dropped. Checked: a square with a square hole gives triangles covering 12 of 16 units, none inside the hole (hand-written)
- [ ] 🟡 **lines and linestrips** — all — Rodeo: reads — each `lines` pair of corners and each `linestrips` `p` as a polyline, placed with its node; they come back as `tree.top.lines` (or a symbol's lines). A file with any lines is read as a tree, as SketchUp's are, z up. Checked: hand-written lines and a linestrip moved by a node; no assimp file has lines (see Open questions)
- [ ] 🟡 **tristrips** — all — Rodeo: reads — each `p` is one strip: triangle i is (i, i+1, i+2) for even i and (i+1, i, i+2) for odd i, so each faces the way the strip runs. Checked: hand-written (two triangles); `cube_tristrips.dae` gives the cube's 12 triangles while Blender imports nothing from it (see Open questions)
- [ ] 🟡 **trifans** — all — Rodeo: reads — each `p` is one fan, triangles (0, i, i+1). Checked: hand-written (two triangles)
- [ ] 🟠 **source inputs NORMAL, COLOR, TANGENT, BINORMAL** — all — Rodeo: — — not read; the inputs are only stepped over by their offsets. Shading normals are lost (the faces are flat in Rodeo)
- [ ] 🟡 **source inputs TEXCOORD (with its `set`)** — all — Rodeo: reads — each TEXCOORD set's (S, T) or (U, V) pairs are read per corner of a face, kept on the face so a textured part can place them; a face whose TEXCOORD index is out of range has no uvs for that set and is drawn untextured. The texture's channel is bound by the instance's `bind_vertex_input` (default set 0). Checked: a textured quad's uvs (hand-written); duck.zae and human.zae's textured parts (see Textures)
- [ ] ⬜ **geometry curves: spline, brep, and the `extra` of a geometry** — all — Rodeo: — — counted once as "curve or surface" and left out

### Controllers: skins and morphs

Code: `web/src/import/collada.ts` (`visit`, the `instance_controller` branch)

- [ ] 🟡 **controller/skin (source geometry, bind_shape_matrix)** — all — Rodeo: reads — an `instance_controller` is drawn at its skin's source geometry, transformed by `bind_shape_matrix`; the skeleton, joints, weights and inverse bind matrices are not read, so the mesh is drawn in its bind pose. No assimp sample with a skin gives a checked result beyond its counts (cube_tristrips and box_nested_animation hold one each)
- [ ] 🟡 **controller/morph (base mesh, targets, weights)** — all — Rodeo: reads — a morph controller places nothing (the base mesh and targets are not read, so no morph shape is drawn) and is now counted: `skipped["morph controller"]`. Checked: hand-written (a morph-only controller counted once). No public sample with a morph was found
- [ ] ⬜ **skeleton (`skeleton` element), joint nodes (`node type="JOINT"`)** — all — Rodeo: — — not read; the node type attribute is ignored
- [ ] 🟡 **an instance with no geometry (missing geometry, missing controller, missing node)** — all — Rodeo: reads — counted in `skipped` as "missing geometry", "missing controller", "missing node" instead of dropped silently. Checked: hand-written (a missing geometry counted once)

### Materials, effects and images

Code: `web/src/import/collada.ts` (`shadingOf`, `diffuseOf`, `opacityOf`, `textureOf`, `imageIndex`, `pictureOf`)

- [ ] 🟡 **library_materials/material and its instance_effect** — all — Rodeo: reads — bound to a geometry's parts through `bind_material`/`instance_material` (symbol to target); a material with no effect gets no colour. A primitive with no `material` attribute takes the one material its instance binds, when it binds exactly one (human.zae's polylists have none; with two or more the primitive is unbound and gets no colour, as before)
- [ ] 🟡 **library_effects/effect/profile_COMMON/technique (phong, lambert, blinn, constant) diffuse colour** — all — Rodeo: reads — the first shading element's `diffuse/color` RGB (alpha ignored), 0..1 clamped; a `diffuse` that holds a texture gives no colour
- [ ] 🟡 **profile_COMMON transparent, transparency** — 1.4.1, 1.5.0 — Rodeo: reads — a part's `opacity` (set only below 1). `opaque` A_ONE (the default): the transparent colour's alpha times the transparency factor; RGB_ZERO: one minus the colour's luminance times the factor (black is opaque); A_ZERO and RGB_ONE (1.5): the same from alpha and luminance. A missing `transparency` is factor 1. One exception, for the inverted exporters: an opaque white colour at a factor of exactly 0 is read as opaque (the 1.4.0 Illusoft plug-in writes it on the opaque materials of teapots.DAE and earthCylindrical.DAE, and of regr01.dae's walls). Checked: A_ONE alpha 0.4 gives 0.4; alpha 1 at factor 0.5 gives 0.5; RGB_ZERO grey 0.2 gives 0.8; no `transparent` gives no opacity; the Illusoft case stays opaque, and factor 0.4 reads 0.4; the writer's see-through piece reads back at 0.5 in the round trip. See Open questions for Blender's reading
- [ ] ⬜ **profile_COMMON specular, shininess, emission, reflective, reflectivity, bump, index_of_refraction** — all — Rodeo: — — not read
- [ ] 🟡 **profile_COMMON newparam, texture, sampler2D, surface (texture chain)** — all — Rodeo: reads — a diffuse `texture` is followed: its `texture` (sampler sid) to the sampler2D's `source` (surface sid) to the surface's `init_from` (an image element's id); the texcoord channel is the texture's `texcoord`. A texture with no image readable is no texture (the colour stays unset). Checked: an embedded PNG through the full chain (hand-written), a package path, and a TGA refusal; duck.zae's diffuse picture (its textured part) and human.zae's eye (`./textures/brown_eye.png`) read through the package
- [ ] 🟡 **library_images/image (init_from)** — all — Rodeo: reads — `init_from` is a data: URI (base64 PNG or JPEG, read directly) or a path relative to the model's folder in its package (read through the package's pictures; a bare `.dae` has no pictures, so its images are left out and warned: `texture <name>: image <path> is not in the file`, counted `texture image not saved in the file`). PNG, JPEG, GIF, BMP and WebP are textures; TGA and others are refused and counted `texture image not in PNG or JPEG`. A texture's size is one metre across (a Collada image has no size in the model; the file's own unit gives it), which is a guess (see Open questions)
- [ ] ⬜ **profile_GLSL, profile_CG, profile_FCOLLADA and other vendor profiles** — all — Rodeo: — — not read; only `profile_COMMON` is looked at

### Scene: nodes, transforms and instances

Code: `web/src/import/collada.ts` (`transformOf`, `visit`, `symbolOf`, `place`, `viewOf`)

- [ ] 🟡 **library_visual_scenes/visual_scene and scene/instance_visual_scene** — all — Rodeo: reads — the scene the file names, else its first; a flat scene is placed node by node, a scene with `instance_node` (or any file with lines) becomes a tree (symbols and instances, z up). The three 1.5.0 files tried have no visual scene and are refused ("it has no visual scene")
- [ ] 🟡 **node (id, name, nested node)** — all — Rodeo: reads — `name`, else `id`, names the parts a node places; nested nodes are walked; the `sid` and `type` attributes are not read
- [ ] 🟡 **transform: matrix (16 row-major numbers)** — all — Rodeo: reads — multiplied in document order with the other transforms
- [ ] 🟡 **transform: translate, scale, rotate (axis and angle in degrees)** — all — Rodeo: reads — as 4 × 4 matrices in document order; a zero axis gives the identity
- [ ] ⬜ **transform: lookat** — all — Rodeo: — — ignored without a count (the reader's header says so)
- [ ] ⬜ **transform: skew** — all — Rodeo: — — ignored without a count
- [ ] 🟡 **instance_geometry (url, bind_material)** — all — Rodeo: reads — a geometry is read once however many nodes place it; each node instance is a part per material symbol and per texture, coloured by its target material's diffuse colour (or textured, with its opacity). Checked against Blender: 21 of the 25 assimp 1.4.x `.dae` files give the same triangle counts and bounds
- [ ] 🟡 **instance_node (url)** — all — Rodeo: reads — a flat scene walks the library node in place; a tree scene reads each library node once as a symbol (its own transform included) and each use as an instance; a node that instances itself is cut at depth 64. Checked: teapot_instancenodes.DAE matches Blender (2 objects, 1984 triangles, same bounds)
- [ ] 🟡 **instance_camera (url) with library_cameras/camera optics** — all — Rodeo: reads — each instance is a named view (`views.named`), in millimetres and z up: the location is the node's origin, the direction its −z, the up its +y, right their cross product. A perspective camera's frustum is from `xfov`/`yfov` (both, or one and `aspect_ratio`, 40 degrees when neither) at `znear` (0.1 when absent); an orthographic camera's from `xmag`/`ymag` as a parallel view. Checked: hand-written perspective (location, direction, up, right, frustum) and orthographic (frustum). Real files: COLLADA.dae (2 cameras), duck.dae (1), cameras.dae (3) read (see Open questions for their convention)
- [ ] ⬜ **instance_light (library_lights)** — all — Rodeo: — — not read; each light is counted in the warnings ("N lights not read"), not placed
- [ ] ⬜ **instance_effect, instance_image and the instance_physics elements on nodes** — all — Rodeo: — — ignored
- [ ] ⬜ **library_animations, library_animation_clips, the sid/target animation channels** — all — Rodeo: — — not read; the scene is taken at its rest transforms (the assimp animation files place their rest pose)
- [ ] ⬜ **library_physics_models, physics_scene, library_force_fields, instance_rigid_body** — all — Rodeo: — — not read

### Packaging: KMZ and ZAE

Code: `web/src/import/collada.ts` (`readPackage`, `parseKmz`, `parseZae`, `pictureIn`), `web/src/import/zip.ts`

- [ ] 🟡 **KMZ zip container** — 1.4.1, 1.5.0 — Rodeo: reads — the zip's central directory; stored and deflated entries only (other methods refused); entries matched by their names, the case ignored when no exact match
- [ ] 🟡 **doc.kml Model/Link/href** — all — Rodeo: reads — names the `.dae` (leading `./` or `/` stripped, case insensitive); a KML that does not parse falls back to the manifest or the first `.dae`
- [ ] 🟠 **doc.kml placement (Location, Orientation, Scale)** — all — Rodeo: — — located, not applied; the model is read at its own coordinates
- [ ] 🟡 **ZAE package: META-INF/manifest.xml `dae_root`** — 1.5.0 (package) — Rodeo: reads — `dae_root` (percent-decoded, a leading `./` dropped) names the root; without a manifest or with an unreadable one the first `.dae` is read. A picture path inside the model is relative to the model's folder in the archive, with `..` resolved. Checked: a hand-written ZAE whose model's picture is in `textures/` (hand-written); duck.zae and duck_nomanifest.zae (two root documents, one with no manifest) and human.zae read through `parseZae`, which the import and the converter call for a `.zae`
- [ ] ⬜ **.zae archive with more than one document or a non-Collada entry** — 1.5.0 — Rodeo: — — only the root named is read; other documents and the archive's other entries (textures beyond the ones a model names) are not read

### Writer (export/collada.ts)

Code: `web/src/export/collada.ts` (`exportColladaParts`, `COLLADA_VERSIONS`)

- [ ] 🟡 **Document: root, namespace and version (1.4.1 default, 1.5.0 asked)** — 1.4.1, 1.5.0 — Rodeo: writes — the 1.5.0 file differs only in namespace and version attribute
- [ ] 🟡 **asset: unit meter="1" name="meter", up_axis Z_UP, created/modified stamps, contributor authoring_tool "Rodeo"** — all — Rodeo: writes — metres, z up; the drawing's millimetres are divided by 1000
- [ ] 🟡 **library_effects with lambert diffuse, and transparent/transparency for see-through pieces** — all — Rodeo: writes — one effect per distinct colour and opacity; a see-through piece writes `transparent` A_ONE with alpha = its opacity and `transparency` 1, which the reader above reads back as that opacity (round trip check)
- [ ] 🟡 **library_materials and bind_material on each instance_geometry** — all — Rodeo: writes — a material per effect, named after its colour and opacity
- [ ] 🟡 **library_geometries: one geometry per object, shared positions, one triangles element per piece** — all — Rodeo: writes — POSITION float array with X, Y, Z params; positions rounded to a billionth of a metre and shared where equal; every triangle is written, squashed ones included
- [ ] 🟡 **library_nodes symbols and instance_node with matrix** — all — Rodeo: writes — each symbol a node in `library_nodes`; each placement a node with a 4 × 4 matrix (metres) and `instance_node`
- [ ] 🟡 **visual_scene: one node per layer, nested group nodes, instance_geometry per object** — all — Rodeo: writes — the one scene the file names through `scene/instance_visual_scene`
- [ ] ⬜ **NORMAL, TEXCOORD, COLOR sources; textures, images; lights, cameras, animations; extra** — all — Rodeo: — — not written; `esc` drops characters XML cannot hold from names

## Open questions

- **Blender reads the 1.4.0 teapots and earth files as nothing.** `earthCylindrical.DAE` and `teapots.DAE` (Illusoft's 1.4.0 export) hold decimal commas in every float array (`0,000000`), which is not valid Collada. The reader reads a comma between digits as a point and gets 1920 and 2976 triangles, the files' own polygon counts (960 × 2 and 992 × 3). Blender imports zero objects from them, also from a copy with the commas turned to points, so there is no outside check of their geometry. Cause not found.
- **Decimal commas are a choice.** The reader takes them as points, so a file that means a comma as a separator in a list reads wrong. No Collada file uses a comma in a number list otherwise.
- **Transparency: spec reading against Blender.** Blender reads `regr01.dae`'s wall material "Mur" (white transparent colour, factor 0, Illusoft 1.4.0) at alpha 0 and its window "Vindue" (factor 0.4) at alpha 0.4. The reader reads the wall as opaque (the Illusoft exception) and the window at 0.4, which matches Blender for the window only. The exception is a deliberate departure from Blender and the spec's own reading of factor 0; `teapots.DAE`'s "Teapot02" at factor 0.2 reads 0.2 by the spec formula; Blender imports no object from `teapots.DAE`, so there is no comparison. RGB_ZERO and the 1.5 modes (A_ZERO, RGB_ONE) follow the spec's formulas as this page understands them; the spec text was not checked here, and no sample file uses RGB_ZERO with a factor.
- **Concave polygon that touches itself.** `ConcavePolygon.dae` has one 66-corner polygon that visits vertex 31 twice. The reader's ear clipping gives 64 triangles; Blender gives no triangles from the same polygon, though it reads the same vertices (bounds match). Not resolved which is right.
- **tristrips and Blender.** `cube_tristrips.dae` gives the cube's 12 triangles (bounds ±50, the same cube as cube_emptyTags.dae, which Blender matches); Blender imports no object from it. Its strips are read by the rule above and checked by hand only.
- **Lines have no public sample.** No assimp file holds a `lines` or `linestrips` element; lines are checked by hand-written files only.
- **Morph controllers have no public sample.** A morph is counted and places nothing; no file was found to show the count against Blender.
- **Images in the assimp files are not in the .dae.** `duck.dae` (`duckCM.tga`, a TGA: refused), `kwxport_test_vcolors.dae` (three `.tga` images beside it, outside the folder) and `regr01.dae` (two images) are read with their images left out and warned. Their texture coordinates are kept on the faces; the package versions (duck.zae, human.zae) show the textured result.
- **A texture's size is a guess.** A Collada image has no size in the model, so one metre across (in the file's own unit) is used. The uv origin is taken as the lower left (Collada's and OpenGL's convention, `t` up); neither was checked against a rendered file.
- **Cameras' convention is taken from the spec's description, not checked.** A camera looks down its node's −z with +y up, and its frustum uses the field of view the file gives. `COLLADA.dae`, `duck.dae` and `cameras.dae` read cameras; the views were not compared with Blender's camera import.
- **Holes and triangulation limits.** A polygon with holes is cut by ear clipping; a ring of more than 1500 corners, a hole that cannot be joined, or a ring that will not clip is dropped and counted `bad face`. Concave polygons without holes are cut the same way. No assimp file has holes (`ph`).
- **A primitive with no material and two bindings.** The reader gives it no colour (it cannot tell which material it means). None of the samples does this.
- **Lookat and skew** are ignored with no count, so a camera-style transform in a model's node silently moves its geometry (not tested on a real file).
- **Lights** are counted in the warnings, not placed; COLLADA.dae (2 lights) and duck.dae (1 light) say so.
- **1.5.0 files.** The three 1.5.0 files from outside (`created_1_5.dae`, `no_limit_1_5.dae`, `revision_1_5.dae`, origin not recorded in SOURCES.tsv) have no visual scene; the 1.5.0 import tick stays 🟡. Public 1.5.0 Collada with a scene is still needed (Khronos' samples were not found through gh).
- **History.** The version choice (1.4.1 or 1.5.0 on export) came in with ca50a962 (2026-11-29). Commit 2def36b4 (2026-12-04) removed the import size caps for Collada and glTF; otherwise the importer is as it was in the first public release (791a4a14), plus this sweep.

## Next

1. Get a public 1.5.0 Collada with a visual scene (Khronos samples or a SketchUp/Blender 1.5 export) and run `DAE_SAMPLES` on it.
2. Settle the Illusoft transparency case against a rendered reference (Blender's alpha is the other reading) and the concave polygon in `ConcavePolygon.dae`.
3. Read `library_lights` with `instance_light` into the scene (a light placed, not drawn).
4. Read NORMAL (shading) and COLOR sources: the faces are flat in Rodeo today.
5. Read `lookat` and `skew` (or count them) so a camera-style transform is not silently applied.
6. Write TEXCOORD and NORMAL sources in the writer so a textured piece survives a round trip.
