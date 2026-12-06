# glTF (.glb, .gltf)

glTF is the Khronos Group's runtime 3D format. A `.gltf` is one JSON document (the scene graph, meshes, accessors, materials and the rest) whose binary data sits in buffers, either in separate files or as base64 data URIs. A `.glb` packs the same JSON and its first buffer into one binary file with a 12-byte header and up to two chunks. The format is published (the Khronos specification and its extension repositories are public and free). Only glTF 2.0 is in use; 1.0 is retired.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.glb` (binary), `.gltf` (JSON) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#gltf-glb-gltf) has the import/export tick for every version |
| Byte notes | none; the spec's binary container and accessor rules are the byte map |
| Rodeo code | read: `web/src/import/mesh.ts` (`parseGltf` and its helpers), dispatched from `web/src/app/meshImport.ts`; write: `web/src/export/model3d.ts` (`exportGlb`, which hands a scene to three.js's `GLTFExporter`, loaded only when a model is exported) |
| Checks | `web/src/export/glbColour.check.ts` (a colour written with `exportGlb` is read back by `parseGltf` and comes back the same). No check of the reader on a file from outside |
| References | Khronos glTF 2.0 specification (`KhronosGroup/glTF`, `specification/2.0`); the Khronos extension repository (`extensions/2.0/Khronos` and vendor folders); [KhronosGroup/glTF-Validator](https://github.com/KhronosGroup/glTF-Validator) (Apache-2.0, per the survey: a validator that could run in tests); the Kaitai Struct `gltf_binary` grammar (container layout); [three.js](https://github.com/mrdoob/three.js) `GLTFExporter` (MIT, used for writing) |
| Test files | the Khronos sample models (`KhronosGroup/glTF-Sample-Assets`, public, listed in [VERSIONS.md](../VERSIONS.md#where-to-find-test-files)); files written by `exportGlb` |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md. The reader refuses anything whose `asset.version` does not start with `2`, and a GLB whose header version is not 2.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| glTF 1.0 (2015) | `"version": "1.0"` in `asset`; a GLB with a header version of 1 | a different layout (techniques, shaders and a binary-glTF extension rather than GLB chunks); the survey lists one open 1.0 loader. Retired by Khronos | ⬜ not read; `parseGltf` refuses it ("it is a glTF 1 file; only glTF 2 is read"); not written |
| glTF 2.0 (2017) | `"version": "2.0"` in `asset`; a GLB with header version 2 | the base here: GLB container, accessors and buffer views, materials as pbrMetallicRoughness, extensions by name | 🟡 read: the lines below; written by three.js's exporter (export 🟡 in VERSIONS.md, colours checked only) |

## Ledger

Every part of the file, from the outside in. One line per part. Where a line says "refused", the reader throws and the import stops with that message; nothing is drawn from the file.

### Container: GLB header and chunks

Code: `web/src/import/mesh.ts` (`parseGltf`)

- [ ] 🟡 **GLB header: magic `glTF` (0x46546C67, little endian)** — 2.0 — Rodeo: reads — a file of 12 bytes or more starting with the magic is a GLB; otherwise the bytes are read as JSON text
- [ ] 🟡 **GLB header: version (uint32 at 4, must be 2)** — 2.0 — Rodeo: reads — any other value refused ("it is a glTF 1 file; only glTF 2 is read")
- [ ] 🟡 **GLB header: total length (uint32 at 8)** — 2.0 — Rodeo: — — not read; the chunk walk runs to the end of the bytes given, and a chunk running past the end is taken as is
- [ ] 🟡 **Chunk header: length, type (uint32 each)** — 2.0 — Rodeo: reads — walked while 8 bytes remain; a chunk's body is the `length` bytes after its header; padding to 4 bytes is not checked
- [ ] 🟡 **JSON chunk (type 0x4E4F534A)** — 2.0 — Rodeo: reads — the first one, decoded as UTF-8 and parsed; a GLB with none is refused ("the file has no glTF description")
- [ ] 🟡 **BIN chunk (type 0x004E4942)** — 2.0 — Rodeo: reads — the first one is buffer 0 when buffer 0 has no `uri`; later BIN chunks and any unknown chunk type are skipped by their length
- [ ] ⬜ **Second and later JSON or BIN chunks, unknown chunk types** — 2.0 — Rodeo: — — skipped by length, not looked at; a second JSON chunk is never read

### JSON document, buffers and the .gltf form

Code: `web/src/import/mesh.ts` (`parseGltf`, `readJson`)

- [ ] 🟡 **asset (version; the other fields are not read)** — 2.0 — Rodeo: reads — `asset` must exist and `asset.version`, when given, must start with "2"; `generator`, `copyright`, `minVersion` are not read
- [ ] 🟡 **extensionsRequired** — 2.0 — Rodeo: reads — any name other than `KHR_materials_unlit` and `KHR_texture_transform` is refused ("it needs X (compressed or extended geometry), which isn't read yet"); the two listed are accepted and have no effect (see the extension lines)
- [ ] 🟠 **extensionsUsed** — 2.0 — Rodeo: — — not read; an optional extension is ignored by name, so its data is read as if it were not there (see Open questions)
- [ ] 🟡 **buffers (uri, byteLength)** — 2.0 — Rodeo: reads — a buffer with no `uri` is the GLB's BIN chunk (buffer 0 only, else "a buffer is missing"); a `data:…;base64,` URI is decoded; any other URI is refused ("its geometry is in a separate file; export it as a single .glb"). `byteLength` is not checked against the data
- [ ] ⬜ **buffers: external .bin files** — 2.0 — Rodeo: — — refused as above, not read; a `.gltf` with separate files cannot be imported (the guide says so)
- [ ] 🟡 **bufferViews (buffer, byteOffset, byteLength, byteStride)** — 2.0 — Rodeo: reads — buffer, offset and stride are used; `byteLength` and `target` are not read; an accessor running past its buffer is refused ("an accessor runs past its buffer")
- [ ] ⬜ **bufferViews: target (34962 vertex, 34963 index), and the bufferView's own extensions** — 2.0 — Rodeo: — — not read; see the compression extensions for the extension case

### Accessors

Code: `web/src/import/mesh.ts` (`parseGltf`, the `read` helper, `COMPONENT_BYTES`)

- [ ] 🟡 **accessors: bufferView, byteOffset, count, type** — 2.0 — Rodeo: reads — values read with the view's stride (or the element size when none is given) and the accessor's offset; a `type` other than the one a use needs gives an unreadable primitive
- [ ] 🟡 **accessors: componentType FLOAT (5126)** — 2.0 — Rodeo: reads — 32-bit float; the only type POSITION may have here
- [ ] 🟡 **accessors: componentType 5121, 5123, 5125 (unsigned byte, short, int)** — 2.0 — Rodeo: reads — as raw integers; used for indices
- [ ] 🟡 **accessors: componentType 5120, 5122 (signed byte, short)** — 2.0 — Rodeo: reads — as raw integers; no use reads them yet (positions must be float)
- [ ] ⬜ **accessors: `normalized` flag** — 2.0 — Rodeo: — — not read; integer values are not scaled to 0..1 or -1..1
- [ ] ⬜ **accessors: sparse (count, indices, values)** — 2.0 — Rodeo: — — any accessor with `sparse` is unreadable; a primitive using one is counted "unreadable primitive" and drawn as nothing
- [ ] ⬜ **accessors: no bufferView (zero-filled)** — 2.0 — Rodeo: — — unreadable (zero-filled data is not made); counted "unreadable primitive"
- [ ] ⬜ **accessors: min, max** — 2.0 — Rodeo: — — not read (the reader does not need them)

### Scene graph: scenes, nodes and transforms

Code: `web/src/import/mesh.ts` (`parseGltf`, `place`, `localMatrix`, `multiply`)

- [ ] 🟡 **scene and scenes[].nodes (the default scene is 0)** — 2.0 — Rodeo: reads — the scene's root nodes; with no scene, every node no other node holds is a root
- [ ] 🟡 **nodes: children** — 2.0 — Rodeo: reads — walked depth first; nesting deeper than 64 is cut off silently
- [ ] 🟡 **nodes: matrix (16, column-major)** — 2.0 — Rodeo: reads — used when it has 16 finite numbers
- [ ] 🟡 **nodes: translation, rotation (unit quaternion x, y, z, w), scale** — 2.0 — Rodeo: reads — composed as T · R · S into a matrix, when no `matrix` is given; the quaternion is taken as unit
- [ ] 🟡 **nodes: mesh (index)** — 2.0 — Rodeo: reads — each primitive placed through the node's world matrix; a mirroring placement (negative determinant) turns each face's corners round
- [ ] 🟡 **nodes: name** — 2.0 — Rodeo: reads — a part's name is the node's name, else the mesh's name
- [ ] 🟡 **nodes: extras** — 2.0 — Rodeo: reads — kept on each part as `extras` (the Revit reader's element index is held there); other extras are not read
- [ ] ⬜ **nodes: camera** — 2.0 — Rodeo: — — not read; no views come in
- [ ] ⬜ **nodes: skin, weights (morph default)** — 2.0 — Rodeo: — — ignored; a skinned mesh is drawn at its POSITION values (the bind pose)
- [ ] ⬜ **nodes: extensions (EXT_mesh_gpu_instancing and others)** — 2.0 — Rodeo: — — not read; instance transforms are not applied (see Open questions)

### Meshes and primitives

Code: `web/src/import/mesh.ts` (`parseGltf`, `place`)

- [ ] 🟡 **meshes[].primitives: mode 4 (TRIANGLES, the default), 5 (TRIANGLE_STRIP), 6 (TRIANGLE_FAN)** — 2.0 — Rodeo: reads — triangles from the index list (or the vertices in order when there is none); strips alternate winding as the spec gives; a triangle with a repeated corner or an index past the vertices is dropped
- [ ] ⬜ **primitives: mode 0 (POINTS), 1 (LINES), 2 (LINE_LOOP), 3 (LINE_STRIP)** — 2.0 — Rodeo: — — counted in `skipped` as "point primitive" or "line primitive"; not drawn
- [ ] 🟡 **attributes.POSITION (VEC3, float)** — 2.0 — Rodeo: reads — the only attribute read; any other type (normalized or quantised integers) counts "unreadable primitive"
- [ ] 🟡 **indices (accessor, any unsigned type)** — 2.0 — Rodeo: reads — three to a triangle; the accessor's type is not checked (a SCALAR is expected)
- [ ] 🟡 **primitive material → pbrMetallicRoughness.baseColorFactor (RGB)** — 2.0 — Rodeo: reads — converted from linear light to sRGB; primitives with the same colour in one mesh are one part; the factor's alpha is not read
- [ ] ⬜ **attributes.NORMAL** — 2.0 — Rodeo: — — not read; shading normals are dropped
- [ ] ⬜ **attributes.TANGENT** — 2.0 — Rodeo: — — not read
- [ ] ⬜ **attributes.TEXCOORD_n** — 2.0 — Rodeo: — — not read; no texture coordinates come in
- [ ] ⬜ **attributes.COLOR_n (vertex colours)** — 2.0 — Rodeo: — — not read; a vertex-coloured mesh comes in with its material colour or none
- [ ] ⬜ **attributes.JOINTS_n, WEIGHTS_n (skinning)** — 2.0 — Rodeo: — — not read
- [ ] ⬜ **primitives.targets (morph targets) and mesh.weights** — 2.0 — Rodeo: — — not read; only the base POSITION comes in
- [ ] ⬜ **primitives: extras and extensions (KHR_draco_mesh_compression and others)** — 2.0 — Rodeo: — — not read; see the extension lines
- [ ] ⬜ **meshes: name, extras** — 2.0 — Rodeo: — — name read as the fallback part name; extras not read

### Materials, textures, images and samplers

Code: `web/src/import/mesh.ts` (`parseGltf`); none of these is read beyond the base colour

- [ ] 🟡 **materials[].pbrMetallicRoughness.baseColorFactor** — 2.0 — Rodeo: reads — see the primitive line above (the only material value read)
- [ ] ⬜ **materials: baseColorTexture, metallicRoughnessTexture, normalTexture, occlusionTexture, emissiveTexture (with texCoord)** — 2.0 — Rodeo: — — not read
- [ ] ⬜ **materials: metallicFactor, roughnessFactor, emissiveFactor, alphaMode (OPAQUE, MASK, BLEND), alphaCutoff, doubleSided, name** — 2.0 — Rodeo: — — not read; a BLEND material comes in opaque
- [ ] ⬜ **textures (sampler, source), images (uri, mimeType, bufferView), samplers (filters, wrap)** — 2.0 — Rodeo: — — not read

### Cameras, lights, skins and animation

Code: none; not read

- [ ] ⬜ **cameras (perspective, orthographic)** — 2.0 — Rodeo: — — not read; the nodes that hold them are placed with no mesh
- [ ] ⬜ **skins (joints, skeleton, inverseBindMatrices)** — 2.0 — Rodeo: — — not read
- [ ] ⬜ **animations (channels, samplers: LINEAR, STEP, CUBICSPLINE)** — 2.0 — Rodeo: — — not read; the scene is taken at its rest pose

### Extensions Rodeo meets

Code: `web/src/import/mesh.ts` (the `extensionsRequired` check)

- [ ] 🟡 **KHR_materials_unlit** — 2.0 — Rodeo: — — accepted in `extensionsRequired` and not used; the material's base colour comes in as lit (its unlit flag is not read)
- [ ] ⬜ **KHR_texture_transform** — 2.0 — Rodeo: — — accepted in `extensionsRequired`; no texture is read, so it has no effect yet
- [ ] ⬜ **KHR_draco_mesh_compression** — 2.0 — Rodeo: — — refused when required ("it needs KHR_draco_mesh_compression…"); when optional the primitive's extension is ignored and the fallback accessors are read, if the file has them (not checked)
- [ ] ⬜ **EXT_meshopt_compression, KHR_meshopt_compression** — 2.0 — Rodeo: — — refused when required; when optional the buffer views are read as raw bytes, which are compressed data (see Open questions)
- [ ] ⬜ **KHR_mesh_quantization** — 2.0 — Rodeo: — — positions in integer types are "unreadable primitive"; the file is refused if it lists the extension as required
- [ ] ⬜ **KHR_texture_basisu, EXT_texture_webp** — 2.0 — Rodeo: — — textures not read
- [ ] ⬜ **EXT_mesh_gpu_instancing** — 2.0 — Rodeo: — — ignored; each node is placed once, its instances are not
- [ ] ⬜ **KHR_lights_punctual** — 2.0 — Rodeo: — — not read
- [ ] ⬜ **KHR_materials_emissive_strength, clearcoat, transmission, volume, sheen, specular, ior, anisotropy, iridescence, dispersion, variants** — 2.0 — Rodeo: — — not read (the survey lists the material set; the specs are in the Khronos extension repository)
- [ ] ⬜ **KHR_materials_pbrSpecularGlossiness** — 2.0 — Rodeo: — — not read (deprecated by Khronos)

### Writer (export/model3d.ts)

Code: `web/src/export/model3d.ts` (`exportGlb`)

- [ ] 🟡 **GLB container and JSON, written by three.js's GLTFExporter (binary)** — 2.0 — Rodeo: writes — one binary file; metres, y up; one node per layer and a mesh per object; checked only as a colour round trip
- [ ] 🟡 **Positions and computed normals (float, non-indexed)** — 2.0 — Rodeo: writes — one POSITION and one NORMAL per corner, from the drawing's triangles, without an index buffer
- [ ] 🟡 **Materials: pbrMetallicRoughness base colour (linear light), one per colour and opacity** — 2.0 — Rodeo: writes — roughness 0.8, double sided; a see-through material with opacity below 1 is transparent
- [ ] ⬜ **Textures, UVs, indices, skins, morph targets, cameras, lights, animations, extensions** — 2.0 — Rodeo: — — none written
- [ ] ⬜ **.gltf (JSON with separate .bin) form** — 2.0 — Rodeo: — — only `.glb` is written

## Open questions

- **Optional compression read as raw.** The reader checks `extensionsRequired` but not `extensionsUsed` or a buffer view's own `extensions`. A meshopt or Draco file that lists the extension as optional, with its compressed data in a buffer view, would have those bytes read as if they were plain values. Not tested on a file; the code shows it.
- **Sparse and zero-filled accessors.** Both come in as "unreadable primitive" with no data, so a file whose geometry is built that way draws nothing and says only that a primitive was unreadable.
- **Alpha.** The base colour's alpha and `alphaMode` are not read, so a glass material comes in opaque. The exporter writes see-through materials with opacity and BLEND, so a Rodeo file round-trips its glass as opaque (not tested).
- **Colour space.** The reader converts `baseColorFactor` from linear light to sRGB (added with commit e4ec3785, 2026-11-30), and `glbColour.check.ts` tests that the writer's colour comes back. Whether a file from another exporter holds colour already in sRGB was not checked.
- **Instances.** EXT_mesh_gpu_instancing is ignored, so an instanced file draws only the nodes' own meshes (if any). Not checked against a file that uses it.
- **Skins.** A skinned character comes in at its POSITION values, which the spec defines as the bind pose; whether that is what a user wants was not decided.
- **Depth.** Nesting deeper than 64 nodes is cut off with no count.
- **Units and axes.** glTF is metres and y up by definition, so the import does not ask (meshImport.ts says so); a file that uses its own scale in a root node gets it applied through the node matrix.

## Next

1. Read `baseColorTexture` with `TEXCOORD_0` and its image (`MeshTexture`), so textured models come in textured. Moves the texture lines and TEXCOORD_n to 🟡.
2. Read `alphaMode` and the base colour alpha into a part's `opacity`, and make the exporter's round trip keep glass. Moves the alpha line to 🟡.
3. Read `NORMAL` into the part (or keep it for shading), so the imported smoothing is the file's. Moves NORMAL to 🟡.
4. Decode `EXT_meshopt_compression` and `KHR_draco_mesh_compression` (or refuse them when optional too), moving the compression lines to 🟡 or to a clear refusal.
5. Read `sparse` accessors and `KHR_mesh_quantization` (dequantise by the `normalized` flag), moving the sparse, normalized and quantised lines to 🟡.
6. Read `EXT_mesh_gpu_instancing` as symbols and instances, the way the COLLADA reader treats `instance_node`.
7. Read `cameras` (perspective and orthographic) into views, with the Rhino reader's view shape.
8. Check the reader against the Khronos sample models (`glTF-Sample-Assets`, public) and write the results into Open questions.
