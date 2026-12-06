# Collada (.dae)

Collada is an XML 3D interchange format, first made by Sony Computer Entertainment and later kept by Khronos. A `.dae` is one XML document (the root `COLLADA` element) with libraries of geometry, materials, effects, images, nodes, cameras, lights, controllers and animations, and one visual scene that places them. SketchUp and Blender both write and read it. Khronos no longer develops the format. A `.kmz` (Google Earth's package) is a zip holding a `doc.kml` and a `.dae`, read here the same way. The spec is published by Khronos; this page takes its element names from it and from the open readers, not from a copy of the text.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.dae`, `.kmz` (a zip of a `.dae` and `doc.kml`); `.zae` is not read |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#collada-dae) has the import/export tick for every version |
| Byte notes | none; the element list below is the byte map. XML text, so offsets do not apply |
| Rodeo code | read: `web/src/import/collada.ts` (with `web/src/import/xml.ts` for the XML and `web/src/import/zip.ts` for `.kmz`); write: `web/src/export/collada.ts` |
| Checks | `web/src/import/collada.check.ts` (round trip, a hand-written SketchUp-style file, Z and X up, a `.kmz`, and Blender when `BLENDER` is set); `web/src/export/collada.check.ts` (each version written, read back, its parts and colours checked; the schema and Blender runs are outside the check) |
| References | Khronos COLLADA specification 1.4.1 and 1.5.0 (published by Khronos; the URL is not confirmed here); [assimp](https://github.com/assimp/assimp) `code/AssetLib/Collada` (BSD-3-Clause, per the open-source survey); [three.js ColladaLoader](https://github.com/mrdoob/three.js) (MIT); the Khronos XSD schemas, used with `xmllint` in VERSIONS.md |
| Test files | assimp's test models for Collada (public, listed in [VERSIONS.md](../VERSIONS.md#where-to-find-test-files)); the files the two checks build in memory |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md. Rodeo's reader does not check the `version` attribute or the namespace; it matches element names. So the layout it needs is the same for both versions as far as it reads, and the parts of 1.5 it does not read are unknown.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Collada 1.4.1 (2006) | `version="1.4.1"`, namespace `http://www.collada.org/2005/11/COLLADASchema` | the base here; Rodeo's default writer version. Read by SketchUp and Blender | 🟡 read (import ✅ in VERSIONS.md: SketchUp and Blender files); written by default (export 🟡: names with spaces or symbols break the schema's name rule) |
| Collada 1.5.0 (2008) | `version="1.5.0"`, namespace `http://www.collada.org/2008/03/COLLADASchema` | the namespace moves to 2008 and the version attribute changes; the elements Rodeo reads are the same. Other 1.5 changes are not checked here | 🟡 read (import 🟡: the outside 1.5 files tried held no scene, so only Rodeo's own 1.5 files were read back); written (export ✅ in VERSIONS.md, checked against the schema and Blender outside the check) |
| KMZ (zip of a Collada model) | zip with `doc.kml` and a `.dae` | not a Collada version: a package. `doc.kml`'s `Model/Link/href` names the `.dae` | 🟡 read; KML placement (Location, Orientation, Scale) is ignored |

## Ledger

Every part of the file, from the outside in. One line per part. The COLLADA 1.4.1 and 1.5.0 element names are used as the spec gives them.

### Container, root and asset

Code: `web/src/import/collada.ts` (`parseCollada`, `parseKmz`), `web/src/import/xml.ts`, `web/src/import/zip.ts`

- [ ] 🟡 **XML text** — 1.4.1, 1.5.0 — Rodeo: reads — `xml.ts` keeps elements, attributes, text and CDATA and decodes the five named entities and numeric references; comments, processing instructions and the doctype are skipped; the file is decoded as UTF-8 whatever its `encoding` says (not tested with other encodings)
- [ ] 🟡 **Root `COLLADA` element and its `version` attribute** — all — Rodeo: reads — the root name must be exactly `COLLADA` (a prefixed root is refused as "it isn't a Collada file"); `version` and the namespace are not read
- [ ] 🟡 **asset/unit (`meter`, `name`)** — all — Rodeo: reads — `meter` gives millimetres per unit (1000 when absent, which is the spec's default of one metre); `name` is not read
- [ ] 🟡 **asset/up_axis** — all — Rodeo: reads — `Z_UP` as is; `X_UP` turned to y up; any other value (including the default `Y_UP`) read as y up; reported as the file's frame
- [ ] ⬜ **asset/contributor, created, modified, keywords, revision, subject, title** — all — Rodeo: — — not read; the writer fills `authoring_tool` "Rodeo" and the stamps only
- [ ] ⬜ **asset/extra and other `extra` / `technique` vendor blocks** — all — Rodeo: — — not read anywhere; a writer's own layer or tag data kept there would be lost (not checked against SketchUp's output)

### Geometry: meshes, sources and primitives

Code: `web/src/import/collada.ts` (`readMesh`, `positionsFrom`, `primitive`, `readGeometry`)

- [ ] 🟡 **library_geometries/geometry/mesh (and convex_mesh)** — all — Rodeo: reads — each mesh read as its primitives; a `convex_mesh` is read the same way; `spline` and `brep` geometries are not read and counted "curve or surface" once per geometry
- [ ] 🟡 **source/float_array with technique_common/accessor (POSITION)** — all — Rodeo: reads — the x, y, z params picked by name (in order when unnamed), with the accessor's `stride`, `offset` and `count`; other sources (non-float arrays, normals, texture coordinates) are not read
- [ ] 🟡 **vertices and its POSITION input** — all — Rodeo: reads — a VERTEX input naming a `vertices` element, or a source directly, is resolved to its POSITION source
- [ ] 🟡 **triangles (VERTEX input, p, count)** — all — Rodeo: reads — one index per input at each input's offset (the stride is the largest offset plus one); a triangle with a repeated corner is a line and dropped without a count; out-of-range indices count as "bad face"
- [ ] 🟡 **polylist (vcount, p)** — all — Rodeo: reads — each polygon's corners from `vcount`, then its indices; polygons of any corner count kept as faces
- [ ] 🟡 **polygons (p, ph with outer p and holes h)** — all — Rodeo: reads — each `p` is a face; a `ph` keeps its outer ring and drops its holes, counted as "hole" (the holes are not cut out)
- [ ] 🟠 **lines and linestrips** — all — Rodeo: — — located and counted as "line", not drawn; the element's index list is not read
- [ ] ⬜ **tristrips** — all — Rodeo: — — counted as "triangle strip", not drawn; the strip rule is known (the spec's alternate winding) but not coded here
- [ ] ⬜ **trifans** — all — Rodeo: — — counted as "triangle fan", not drawn
- [ ] ⬜ **source inputs NORMAL, TEXCOORD (with its `set`), COLOR, TANGENT, BINORMAL** — all — Rodeo: — — not read; the inputs are only stepped over by their offsets. Shading normals and texture coordinates are lost
- [ ] ⬜ **geometry curves: spline, brep, and the `extra` of a geometry** — all — Rodeo: — — counted once as "curve or surface" and left out

### Controllers: skins and morphs

Code: `web/src/import/collada.ts` (`visit`, the `instance_controller` branch)

- [ ] 🟡 **controller/skin (source geometry, bind_shape_matrix)** — all — Rodeo: reads — an `instance_controller` is drawn at its skin's source geometry, transformed by `bind_shape_matrix`; the skeleton, joints, weights and inverse bind matrices are not read, so the mesh is drawn in its bind pose
- [ ] ⬜ **controller/morph (base mesh, targets, weights)** — all — Rodeo: — — an `instance_controller` whose controller has no `skin` finds no geometry and places nothing; it is not counted in `skipped` (silent drop, see Open questions)
- [ ] ⬜ **skeleton (`skeleton` element), joint nodes (`node type="JOINT"`)** — all — Rodeo: — — not read; the node type attribute is ignored

### Materials, effects and images

Code: `web/src/import/collada.ts` (`diffuseOf`, `SHADING`)

- [ ] 🟡 **library_materials/material and its instance_effect** — all — Rodeo: reads — bound to a geometry's parts through `bind_material`/`instance_material` (symbol to target); a material with no effect gets no colour
- [ ] 🟡 **library_effects/effect/profile_COMMON/technique (phong, lambert, blinn, constant) diffuse colour** — all — Rodeo: reads — the first shading element's `diffuse/color` RGB (alpha ignored), 0..1 clamped; a `diffuse` that holds a texture gives no colour
- [ ] ⬜ **profile_COMMON transparent, transparency, specular, shininess, emission, reflective, reflectivity, bump, index_of_refraction** — all — Rodeo: — — not read. The writer emits `transparent` and `transparency` for see-through pieces, and the reader does not read them back, so opacity is lost on the way back in
- [ ] ⬜ **profile_COMMON newparam, texture, sampler2D, surface (texture chain)** — all — Rodeo: — — not read; textured diffuse gives no colour and no image
- [ ] ⬜ **library_images/image (init_from)** — all — Rodeo: — — not read
- [ ] ⬜ **profile_GLSL, profile_CG, profile_FCOLLADA and other vendor profiles** — all — Rodeo: — — not read; only `profile_COMMON` is looked at

### Scene: nodes, transforms and instances

Code: `web/src/import/collada.ts` (`transformOf`, `visit`, `symbolOf`, `placesOne`)

- [ ] 🟡 **library_visual_scenes/visual_scene and scene/instance_visual_scene** — all — Rodeo: reads — the scene the file names, else its first; a flat scene is placed node by node, a scene with `instance_node` becomes a tree (symbols and instances, z up)
- [ ] 🟡 **node (id, name, nested node)** — all — Rodeo: reads — `name`, else `id`, names the parts a node places; nested nodes are walked; the `sid` and `type` attributes are not read
- [ ] 🟡 **transform: matrix (16 row-major numbers)** — all — Rodeo: reads — multiplied in document order with the other transforms
- [ ] 🟡 **transform: translate, scale, rotate (axis and angle in degrees)** — all — Rodeo: reads — as 4 × 4 matrices in document order; a zero axis gives the identity
- [ ] ⬜ **transform: lookat** — all — Rodeo: — — ignored without a count (the reader's header says so)
- [ ] ⬜ **transform: skew** — all — Rodeo: — — ignored without a count
- [ ] 🟡 **instance_geometry (url, bind_material)** — all — Rodeo: reads — a geometry is read once however many nodes place it; each node instance is a part per material symbol, coloured by its target material's diffuse colour
- [ ] 🟡 **instance_node (url)** — all — Rodeo: reads — a flat scene walks the library node in place; a tree scene reads each library node once as a symbol (its own transform included) and each use as an instance; a node that instances itself is cut at depth 64
- [ ] ⬜ **instance_camera** — all — Rodeo: — — ignored, not counted
- [ ] ⬜ **instance_light** — all — Rodeo: — — ignored, not counted
- [ ] ⬜ **instance_effect, instance_image and the instance_physics elements on nodes** — all — Rodeo: — — ignored
- [ ] ⬜ **library_cameras and library_lights** — all — Rodeo: — — not read; the views of a Collada file are not imported
- [ ] ⬜ **library_animations, library_animation_clips, the sid/target animation channels** — all — Rodeo: — — not read; the scene is taken at its rest transforms
- [ ] ⬜ **library_physics_models, physics_scene, library_force_fields, instance_rigid_body** — all — Rodeo: — — not read

### Packaging: KMZ

Code: `web/src/import/collada.ts` (`parseKmz`), `web/src/import/zip.ts`

- [ ] 🟡 **KMZ zip container** — 1.4.1, 1.5.0 — Rodeo: reads — the zip's central directory; stored and deflated entries only (other methods refused); entries matched by their names
- [ ] 🟡 **doc.kml Model/Link/href** — all — Rodeo: reads — names the `.dae` (leading `./` or `/` stripped, case insensitive); a KML that does not parse falls back to the first `.dae`
- [ ] 🟠 **doc.kml placement (Location, Orientation, Scale)** — all — Rodeo: — — located, not applied; the model is read at its own coordinates
- [ ] ⬜ **.zae archive (META-INF/manifest.xml naming the root document)** — 1.5.0 — Rodeo: — — not read; only `.kmz` and a bare `.dae` come in

### Writer (export/collada.ts)

Code: `web/src/export/collada.ts` (`exportColladaParts`, `COLLADA_VERSIONS`)

- [ ] 🟡 **Document: root, namespace and version (1.4.1 default, 1.5.0 asked)** — 1.4.1, 1.5.0 — Rodeo: writes — the 1.5.0 file differs only in namespace and version attribute
- [ ] 🟡 **asset: unit meter="1" name="meter", up_axis Z_UP, created/modified stamps, contributor authoring_tool "Rodeo"** — all — Rodeo: writes — metres, z up; the drawing's millimetres are divided by 1000
- [ ] 🟡 **library_effects with lambert diffuse, and transparent/transparency for see-through pieces** — all — Rodeo: writes — one effect per distinct colour and opacity
- [ ] 🟡 **library_materials and bind_material on each instance_geometry** — all — Rodeo: writes — a material per effect, named after its colour and opacity
- [ ] 🟡 **library_geometries: one geometry per object, shared positions, one triangles element per piece** — all — Rodeo: writes — POSITION float array with X, Y, Z params; positions rounded to a billionth of a metre and shared where equal; every triangle is written, squashed ones included
- [ ] 🟡 **library_nodes symbols and instance_node with matrix** — all — Rodeo: writes — each symbol a node in `library_nodes`; each placement a node with a 4 × 4 matrix (metres) and `instance_node`
- [ ] 🟡 **visual_scene: one node per layer, nested group nodes, instance_geometry per object** — all — Rodeo: writes — the one scene the file names through `scene/instance_visual_scene`
- [ ] ⬜ **NORMAL, TEXCOORD, COLOR sources; textures, images; lights, cameras, animations; extra** — all — Rodeo: — — not written; `esc` drops characters XML cannot hold from names

## Open questions

- **History.** The version choice (1.4.1 or 1.5.0 on export) came in with ca50a962 (2026-11-29). Commit 2def36b4 (2026-12-04) removed the import size caps for Collada and glTF; otherwise the importer is as it was in the first public release (791a4a14).
- **Morph controllers are dropped silently.** An `instance_controller` whose controller holds a `morph` (no `skin`) finds no geometry, places nothing and is not counted in `skipped`. Not seen in a file; the code says so by its shape. A count would show it.
- **Transparency is written and not read.** `export/collada.ts` writes `transparent` and `transparency` for a see-through piece; `import/collada.ts` reads only the diffuse colour, so a round trip loses opacity. The Rodeo round-trip check does not test opacity on the way back in.
- **Holes.** A `ph` keeps only its outer ring. Whether SketchUp's exports ever use holes in a `polygons` element was not checked; the holes are counted as `hole`.
- **Scenes with no `visual_scene` element** are refused ("it has no visual scene"). The 1.5.0 files tried from outside held no scene at all (VERSIONS.md), so the 1.5.0 import tick stays 🟡.
- **Names.** Node and geometry names are taken as they are; the writer drops control characters and escapes the markup characters. A name with spaces is valid in 1.5 and breaks the 1.4.1 name rule, as VERSIONS.md notes.
- **`up_axis` with no `unit`.** A file that names neither gets one metre per unit. Whether SketchUp and Blender agree on that default for every exporter was not checked.
- **Lookat and skew** are ignored with no count, so a camera-style transform in a model's node silently moves its geometry (not tested on a real file).

## Next

1. Read the profile_COMMON `transparent` and `transparency` values into a part's `opacity`, so the writer's see-through pieces come back see-through. Moves "transparent, transparency" to 🟡 with Rodeo: reads.
2. Count morph controllers (and any instance with no geometry) in `skipped`, so a silent drop shows in the import summary. Moves "controller/morph" to 🟡.
3. Read `library_images` and the texture chain in `profile_COMMON` for diffuse textures, and TEXCOORD sources for their coordinates; the mesh model already takes `texture` and `uvs` per part.
4. Read the `ph` holes and cut them out (or triangulate the polygon), moving "polygons" holes to 🟡 with the holes kept.
5. Read the `lines` and `linestrips` elements as lines into the tree (`MeshLine`), and the `tristrips` and `trifans` as triangles. Moves 🟠 and ⬜ lines to 🟡.
6. Read `library_cameras` with `instance_camera` into views, as the Rhino reader does, and `library_lights` with `instance_light`.
7. Read `.zae` (META-INF/manifest.xml) packages next to `.kmz`.
8. Run the reader on assimp's Collada test models and move any mismatch into Open questions with the file name (public, from assimp).
