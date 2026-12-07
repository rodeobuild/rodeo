# glTF (.glb, .gltf)

glTF is the Khronos Group's runtime 3D format. A `.gltf` is one JSON document (the scene graph, meshes, accessors, materials and the rest) whose binary data sits in buffers, either in separate files or as base64 data URIs. A `.glb` packs the same JSON and its first buffer into one binary file with a 12-byte header and up to two chunks. The format is published (the Khronos specification and its extension repositories are public and free). Only glTF 2.0 is in use; 1.0 is retired.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.glb` (binary), `.gltf` (JSON) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#gltf-glb-gltf) has the import/export tick for every version |
| Byte notes | none; the spec's binary container and accessor rules are the byte map |
| Rodeo code | read: `web/src/import/mesh.ts` (`parseGltf` and its helpers), with the meshopt decoder in `web/src/import/glbMeshopt.ts` and the PNG decoder in `web/src/import/glbPng.ts`; dispatched from `web/src/app/meshImport.ts`; write: `web/src/export/model3d.ts` (`exportGlb`, which hands a scene to three.js's `GLTFExporter`, loaded only when a model is exported) |
| Checks | `web/src/import/gltf.check.ts` (builds GLBs in code for each reader item and asserts exact results, the morph targets, a camera under a turned parent and the KHR_lights_punctual lights (a spot under a turned node, point, directional, an unknown type) included; with `GLTF_SAMPLES` it also reads the Khronos sample files, one row each, and compares the quantised Duck with the Duck .glb, the Cameras sample's views, the MorphPrimitivesTest triangle and the SimpleSkin bind pose); `web/src/import/gltfMeshopt.check.ts` (an in-code encoder round-trips vertex streams in versions 0 and 1 with every channel, and index sequences; the octahedral and quaternion filters are checked on known answers and by round trips with a spec encoder; real meshopt streams are checked against their fallback; with `GLTF_MESHOPT_SAMPLES` it walks the meshopt files, compares every view with its fallback, and checks each octahedral and quaternion view against the spec's formula and for unit length); `web/src/import/gltfPng.check.ts` (the inflater against zlib, and PNGs of every colour type and depth with the five filters); `web/src/import/gltfGlass.check.ts` (a 40% fill written with `exportGlb` reads back as opacity 0.4); `web/src/export/glbColour.check.ts` (a colour written with `exportGlb` is read back by `parseGltf`); `web/src/import/rvt.check.ts` and `rvtBuilding.check.ts` (the Revit reader feeds rvt-rs's glTF through `parseGltf`, with its node `extras`) |
| References | Khronos glTF 2.0 specification (`KhronosGroup/glTF`, `specification/2.0`); the Khronos extension repository (`extensions/2.0/Khronos` and vendor folders); [KhronosGroup/glTF-Validator](https://github.com/KhronosGroup/glTF-Validator) (Apache-2.0, per the survey: a validator that could run in tests); the Kaitai Struct `gltf_binary` grammar (container layout); [three.js](https://github.com/mrdoob/three.js) `GLTFExporter` (MIT, used for writing) |
| Test files | the Khronos sample models (`KhronosGroup/glTF-Sample-Assets`, public, in `openvwx-scratch/version-samples/gltf/2.0/`, listed in its `SOURCES.tsv`; and `version-samples/glb/2.0/LightsPunctualLamp.glb` (KHR_lights_punctual, CC-BY 4.0, listed in `version-samples/SOURCES.tsv`); also in [VERSIONS.md](../VERSIONS.md#where-to-find-test-files)); the meshopt set in `version-samples/gltf/2.0-meshopt/` (Cesium gltf-pipeline and 3d-tiles-tools, ForgeAX, ponko, shallot, and the Khronos DragonAttenuation and BrainStem models), listed in `version-samples/SOURCES.tsv`; its `derived-v0/` folder (the Khronos Duck with its index buffer re-encoded at index codec version 0, a TRIANGLES and an INDICES view) and `gltfpack-1.3/` folder (gltfpack 1.3's output of the Khronos MeshPrimitiveModes, Duck and Box), both derived and listed there; the Khronos morph samples `version-samples/gltf/2.0/morph/` (MorphPrimitivesTest, AnimatedMorphCube); files written by `exportGlb`; the synthetic GLBs and streams in the checks |
| Last swept | 2026-12-07 against `30213438` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md. The reader refuses anything whose `asset.version` does not start with `2`, and a GLB whose header version is not 2.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| glTF 1.0 (2015) | `"version": "1.0"` in `asset`; a GLB with a header version of 1 | a different layout (techniques, shaders and a binary-glTF extension rather than GLB chunks); the survey lists one open 1.0 loader. Retired by Khronos | ⬜ not read; `parseGltf` refuses it ("it is a glTF 1 file; only glTF 2 is read"); not written |
| glTF 2.0 (2017) | `"version": "2.0"` in `asset`; a GLB with header version 2 | the base here: GLB container, accessors and buffer views, materials as pbrMetallicRoughness, extensions by name | 🟡 read: the lines below. Of the Khronos samples in the folder, all read except Box-glTF-Draco (Draco not decoded) and MeshoptCubeTest (its external .bin is refused); the quantised Duck reads when its Duck.bin is inlined, as the walk does. Written by three.js's exporter (export 🟡 in VERSIONS.md, colours and opacity checked) |

## Ledger

Every part of the file, from the outside in. One line per part. Where a line says "refused", the reader throws and the import stops with that message; nothing is drawn from the file. Where it says "left out", the part is counted in `skipped` and not drawn.

### Container: GLB header and chunks

Code: `web/src/import/mesh.ts` (`parseGltf`)

- [ ] 🟡 **GLB header: magic `glTF` (0x46546C67, little endian)** — 2.0 — Rodeo: reads — a file of 12 bytes or more starting with the magic is a GLB; otherwise the bytes are read as JSON text
- [ ] 🟡 **GLB header: version (uint32 at 4, must be 2)** — 2.0 — Rodeo: reads — any other value refused ("it is a glTF 1 file; only glTF 2 is read")
- [ ] 🟡 **GLB header: total length (uint32 at 8)** — 2.0 — Rodeo: — — not read; the chunk walk runs to the end of the bytes given, and a chunk running past the end is taken as is (the Khronos GLB samples all have a length that matches, not checked)
- [ ] 🟡 **Chunk header: length, type (uint32 each)** — 2.0 — Rodeo: reads — walked while 8 bytes remain; a chunk's body is the `length` bytes after its header; padding to 4 bytes is not checked
- [ ] 🟡 **JSON chunk (type 0x4E4F534A)** — 2.0 — Rodeo: reads — the first one, decoded as UTF-8 and parsed; a GLB with none is refused ("the file has no glTF description")
- [ ] 🟡 **BIN chunk (type 0x004E4942)** — 2.0 — Rodeo: reads — the first one is buffer 0 when buffer 0 has no `uri`; later BIN chunks and any unknown chunk type are skipped by their length
- [ ] 🟠 **Second and later JSON or BIN chunks, unknown chunk types** — 2.0 — Rodeo: — — skipped by length, not looked at; a second JSON chunk is never read (located and skipped, as the spec lets a reader do with unknown chunks)

### JSON document, buffers and the .gltf form

Code: `web/src/import/mesh.ts` (`parseGltf`, `readJson`, `dataUri`)

- [ ] 🟡 **asset (version; the other fields are not read)** — 2.0 — Rodeo: reads — `asset` must exist and `asset.version`, when given, must start with "2"; `generator`, `copyright`, `minVersion` are not read
- [ ] 🟡 **extensionsRequired** — 2.0 — Rodeo: reads — any name other than `KHR_materials_unlit`, `KHR_texture_transform`, `KHR_mesh_quantization`, `EXT_mesh_gpu_instancing`, `EXT_meshopt_compression` and `KHR_meshopt_compression` is refused ("it needs X (compressed or extended geometry), which isn't read yet"); the six listed are accepted (see the extension lines)
- [ ] 🟠 **extensionsUsed** — 2.0 — Rodeo: — — not read; an optional extension is ignored by name, so its data is read as if it were not there, except where a buffer view or primitive carries a compression extension (see the bufferViews and extension lines)
- [ ] 🟡 **buffers (uri, byteLength)** — 2.0 — Rodeo: reads — a buffer with no `uri` is the GLB's BIN chunk (buffer 0) or, otherwise, an empty placeholder (the meshopt fallback buffer, which a file requiring the extension may leave without bytes: a view that reads it finds none and is refused); a `data:…;base64,` URI is decoded; any other URI is refused ("its geometry is in a separate file; export it as a single .glb"). `byteLength` is not checked against the data
- [ ] 🟡 **buffers: external .bin files** — 2.0 — Rodeo: reads — a `uri` that isn't a data: URI is looked up, percent-decoded, by its lower-case base name among the files picked or dropped with the `.gltf` (File › Import glTF takes several files, and a drop of a `.gltf` with others leads them); one not given is refused naming it ("pick or drop the .gltf together with it"), except a meshopt `fallback` buffer, which is left empty. Folders in the URI are not kept, so two files of one name in different folders would clash. The converter reads one file, so it still refuses these. Checked: a hand-built `.gltf` with `My%20Model.bin` and a picture in `textures/`; Khronos DragonAttenuation (meshopt, `.gltf` with `.bin`, a JPEG and a PNG) imports in the browser with 134,995 faces and its checkerboard texture
- [ ] 🟡 **bufferViews (buffer, byteOffset, byteLength, byteStride)** — 2.0 — Rodeo: reads — buffer, offset and stride are used; `byteLength` and `target` are not read; an accessor running past its buffer is refused ("an accessor runs past its buffer")
- [ ] 🟡 **bufferViews: extensions (EXT_meshopt_compression, KHR_meshopt_compression): buffer, byteOffset, byteLength, byteStride, count, mode** — 2.0 — Rodeo: reads — the compressed bytes are decoded whole (glbMeshopt.ts), then read as the uncompressed view had them. Modes ATTRIBUTES (vertex codec, versions 0 and 1), TRIANGLES (triangle index codec, versions 0 and 1) and INDICES (index sequence codec, versions 0 and 1) are decoded. Checked: every ATTRIBUTES and TRIANGLES view of meshopt-fallback, meshopt-no-fallback, DragonAttenuation and BrainStem is byte-equal to the reference decoder (before filters), and the fallback copies match exactly (vertex) or as the same triangles (index). Version 0 index streams: the Khronos Duck re-encoded at index version 0 (`derived-v0/`, a TRIANGLES view and an INDICES view) decodes byte-equal to its uncompressed fallback (triangles turned by the encoder, as the walk accepts). INDICES version 1: gltfpack 1.3's MeshPrimitiveModes line view, equal to the plain file's indices. A view whose buffer or count is missing is refused with a message
- [x] ✅ **bufferViews: meshopt fallback placeholder (a buffer with no URI, flagged `fallback`, or none)** — 2.0 — Rodeo: reads — the placeholder holds no bytes; its views are read from their compressed copy (meshopt-no-fallback, meshopt.gltf, required-meshopt, all checked)
- [ ] 🟡 **bufferViews: meshopt filter EXPONENTIAL** — 2.0 — Rodeo: reads — 2^e × m per 32-bit value (glbMeshopt.ts `decodeExponential`), applied after decoding; checked on meshopt.gltf (positions match the file's min and max) and byte-equal to the reference before the filter on BrainStem
- [x] ✅ **bufferViews: meshopt filters OCTAHEDRAL and QUATERNION** — 2.0 — Rodeo: reads — decoded after the codec by the spec's Appendix B formulas (glbMeshopt.ts `decodeOctahedral`, `decodeQuaternion`; stride 4 or 8, and 8 for QUATERNION, else refused). Checked on known answers, on round trips with an encoder written from the spec (400 random unit vectors at 8 and 16 bits, 400 random quaternions at 12 and 16 bits), and with `GLTF_MESHOPT_SAMPLES` on every filtered view: DragonAttenuation (137,831 normals), BrainStem (13,624 quaternions) and gltfpack's own file: each equals the spec's formula within 1 unit and is unit length within 1 unit (normals) or 1 unit (quaternions). No accessor reads a normal or animation yet, so the output is read only where a POSITION or TEXCOORD view carries the filter
- [ ] 🟠 **bufferViews: meshopt, a view with no `count` or `byteStride`** — 2.0 — Rodeo: — — refused with "a compressed view (…) has no count or byte stride"; not seen on a real file
- [x] ✅ **bufferViews: target (34962 vertex, 34963 index)** — 2.0 — Rodeo: — — a hint for the GPU; the reader reads the values from the view and not from its target, so nothing is drawn differently (gltfpack writes 34962 and 34963 on meshopt-fallback views)

### Accessors

Code: `web/src/import/mesh.ts` (`parseGltf`, the `readValues` and `read` helpers, `component`, `COMPONENT_BYTES`)

- [ ] 🟡 **accessors: bufferView, byteOffset, count, type** — 2.0 — Rodeo: reads — values read with the view's stride (or the element size when none is given) and the accessor's offset; a POSITION that is not VEC3, or a TEXCOORD that is not VEC2, leaves the primitive out ("unreadable primitive")
- [ ] 🟡 **accessors: componentType FLOAT (5126)** — 2.0 — Rodeo: reads — 32-bit float
- [ ] 🟡 **accessors: componentType 5121, 5123, 5125 (unsigned byte, short, int)** — 2.0 — Rodeo: reads — as integers, or as 0..1 when `normalized` (checked: synthetic 5121 normalised uvs, 5123 quantised positions); used for indices
- [ ] 🟡 **accessors: componentType 5120, 5122 (signed byte, short)** — 2.0 — Rodeo: reads — as integers, or as -1..1 when `normalized` (the signed scaling is written but no check file uses it)
- [ ] 🟡 **accessors: `normalized` flag** — 2.0 — Rodeo: reads — an unsigned integer is divided by its maximum, a signed one by its maximum and floored at -1 (KHR_mesh_quantization's rule); checked on the synthetic file. The Khronos quantised Duck is one .gltf with an external .bin, so it is refused, not read
- [ ] 🟡 **accessors: sparse (count, indices, values)** — 2.0 — Rodeo: reads — the base elements (or zeros, with no bufferView) are replaced by the sparse values at their indices; an index past `count` is refused. Checked on a synthetic file (both forms) and on SimpleSparseAccessor
- [ ] 🟡 **accessors: no bufferView (zero-filled)** — 2.0 — Rodeo: reads — zero-filled, as the spec gives; except on a Draco primitive, whose accessors without bytes are left out (see the extension lines)
- [x] ✅ **accessors: min, max** — 2.0 — Rodeo: — — not read, and not needed: the reader takes each value from the accessor's bytes, so bounds that disagree with the data are not checked

### Scene graph: scenes, nodes and transforms

Code: `web/src/import/mesh.ts` (`parseGltf`, `place`, `localMatrix`, `multiply`, `viewOf`)

- [ ] 🟡 **scene and scenes[].nodes (the default scene is 0)** — 2.0 — Rodeo: reads — the scene's root nodes; with no scene, every node no other node holds is a root. A file whose meshes no node places draws nothing (ForgeAX's meshopt-triangle has meshes and no nodes; the spec says so, and the reader does the same)
- [ ] 🟡 **nodes: children** — 2.0 — Rodeo: reads — walked depth first; nesting deeper than 64 is cut off silently
- [ ] 🟡 **nodes: matrix (16, column-major)** — 2.0 — Rodeo: reads — used when it has 16 finite numbers
- [ ] 🟡 **nodes: translation, rotation (unit quaternion x, y, z, w), scale** — 2.0 — Rodeo: reads — composed as T · R · S into a matrix, when no `matrix` is given; the quaternion is taken as unit
- [ ] 🟡 **nodes: mesh (index)** — 2.0 — Rodeo: reads — each primitive placed through the node's world matrix; a mirroring placement (negative determinant) turns each face's corners round (checked)
- [ ] 🟡 **nodes: name** — 2.0 — Rodeo: reads — a part's name is the node's name, else the mesh's name
- [ ] 🟡 **nodes: extras** — 2.0 — Rodeo: reads — kept on each part as `extras` (the Revit reader's element index is held there); other extras are not read
- [ ] 🟡 **nodes: camera** — 2.0 — Rodeo: reads — each camera node becomes a view (`views.named`, in millimetres, z up: looks down its -z, up is +y); checked on a synthetic perspective camera and on Cameras and Duck. A glTF opened into an empty drawing keeps them as named views (meshImport.ts calls `placeLayouts` when the drawing is empty; that app path is read, not run here); into a drawing with content they are not saved (see Open questions)
- [ ] 🟡 **nodes: skin, weights (morph default)** — 2.0 — Rodeo: reads — the node's `weights` (else its mesh's) scale each morph target's POSITION displacement (see the primitives' targets line). The skin is ignored: a skinned mesh is drawn at its POSITION values, which the spec defines as the bind pose (checked on the Khronos SimpleSkin: all 8 triangles at POSITION). Joints and weights are not read
- [ ] 🟡 **nodes: extensions, EXT_mesh_gpu_instancing** — 2.0 — Rodeo: reads — the node's mesh is placed once per instance (TRANSLATION, ROTATION, SCALE, each optional), as copies in the same parts; symbols are not made (see Next). Checked on a synthetic file (with and without a turn) and on SimpleInstancing
- [ ] ⬜ **nodes: extensions, other** — 2.0 — Rodeo: — — not read (the extensions the file lists are on the extension lines below)

### Meshes and primitives

Code: `web/src/import/mesh.ts` (`parseGltf`, `place`)

- [ ] 🟡 **meshes[].primitives: mode 4 (TRIANGLES, the default), 5 (TRIANGLE_STRIP), 6 (TRIANGLE_FAN)** — 2.0 — Rodeo: reads — triangles from the index list (or the vertices in order when there is none); strips alternate winding as the spec gives; a triangle with a repeated corner or an index past the vertices is dropped
- [ ] 🟠 **primitives: mode 0 (POINTS), 1 (LINES), 2 (LINE_LOOP), 3 (LINE_STRIP)** — 2.0 — Rodeo: — — located and counted in `skipped` as "point primitive" or "line primitive"; not drawn, as `MeshPart` has no line or point (MeshPrimitiveModes sample: 1 point and 3 line primitives left out). The INDICES view of a line primitive decodes to its indices (gltfpack 1.3's file, against the plain file's indices)
- [ ] 🟡 **attributes.POSITION (VEC3, any component type)** — 2.0 — Rodeo: reads — read raw (an integer position is the node's scale's business, as KHR_mesh_quantization says); a POSITION that is not VEC3 counts "unreadable primitive"
- [ ] 🟡 **indices (accessor, any unsigned type)** — 2.0 — Rodeo: reads — three to a triangle; the accessor's type is not checked (a SCALAR is expected)
- [ ] 🟡 **primitive material → pbrMetallicRoughness.baseColorFactor (RGB)** — 2.0 — Rodeo: reads — converted from linear light to sRGB; primitives with the same colour, texture and opacity in one mesh are one part
- [ ] 🟡 **primitive material → baseColorFactor alpha, with alphaMode** — 2.0 — Rodeo: reads — BLEND takes the alpha as the part's `opacity` when it is under 1; OPAQUE ignores it; MASK is cut out whole where the factor's alpha is under its cutoff, and kept MASK fragments are opaque (see Materials)
- [ ] ⬜ **attributes.NORMAL** — 2.0 — Rodeo: — — not read; shading normals are dropped. `MeshPart` has no field for them, and the import makes its own normals (see Open questions)
- [ ] ⬜ **attributes.TANGENT** — 2.0 — Rodeo: — — not read
- [ ] 🟡 **attributes.TEXCOORD_n** — 2.0 — Rodeo: reads — the set the base colour texture names (its `texCoord`, or the transform's) is read as the part's `uvs`, with v counted up from the lower left (checked, flipped). Other sets are not read. A meshopt-compressed TEXCOORD is read the same way (gltfpack's fallback copies match)
- [ ] ⬜ **attributes.COLOR_n (vertex colours)** — 2.0 — Rodeo: — — not read; a vertex-coloured mesh comes in with its material colour or none (BoxVertexColors and VertexColorTest: no colour)
- [ ] ⬜ **attributes.JOINTS_n, WEIGHTS_n (skinning)** — 2.0 — Rodeo: — — not read
- [ ] 🟡 **primitives.targets (morph targets) and mesh.weights** — 2.0 — Rodeo: reads — each target's POSITION displacement is added to the base POSITION, scaled by its weight (the node's `weights` when it has them, else the mesh's; a zero weight adds nothing). Checked: a built mesh at weight 0.5 and the node override, and the Khronos MorphPrimitivesTest's first triangle (base plus 0.5 of each displacement, through its index buffer). NORMAL, TANGENT and COLOR targets are not read (no field for them; see Normals)
- [ ] 🟡 **primitives: extras and extensions (KHR_draco_mesh_compression)** — 2.0 — Rodeo: reads — a Draco primitive is refused when the file requires the extension; when optional, a primitive whose accessors have no bytes of their own is left out, counted "compressed primitive (KHR_draco_mesh_compression)" (checked on Box-glTF-Draco with the extension optional, synthetic). Decoding is not done
- [ ] 🟠 **meshes: name, extras** — 2.0 — Rodeo: — — name read as the fallback part name; extras located and not read

### Materials, textures, images and samplers

Code: `web/src/import/mesh.ts` (`parseGltf`, `textureOf`, `place`)

- [ ] 🟡 **materials[].pbrMetallicRoughness.baseColorFactor** — 2.0 — Rodeo: reads — see the primitive lines above
- [ ] 🟡 **materials: baseColorTexture (index, texCoord) with its image** — 2.0 — Rodeo: reads — its image (a buffer view or a data: URI; PNG, JPEG, WebP, GIF or BMP) becomes a `MeshTexture` of 1 m across, and each part showing it gets `texture` and per-face `uvs`. An image in a separate file is not read, and a warning says so (checked: buffer view, data: URI, and on the Khronos textured samples)
- [ ] 🟡 **materials: KHR_texture_transform (offset, rotation, scale, texCoord)** — 2.0 — Rodeo: reads — on the base colour texture only: scale, then turn, then move, on the uvs (checked, synthetic)
- [ ] 🟡 **materials: alphaMode (OPAQUE, MASK, BLEND)** — 2.0 — Rodeo: reads — BLEND: the factor's alpha is the part's opacity (checked, synthetic). MASK: a factor alpha under the cutoff cuts the primitive out (skipped "primitive cut out by its alpha cutoff"); a kept MASK is opaque. OPAQUE ignores the alpha. The texture's own alpha cuts a MASK or BLEND part out (next lines)
- [x] ✅ **materials: alphaCutoff (default 0.5)** — 2.0 — Rodeo: reads — with the factor's alpha: a factor under the cutoff is cut out whole (checked, synthetic: a 0.25 factor is cut out at the default and kept at a 0.2 cutoff). With a texture, the cutoff over the factor's alpha is baked into the texture's mask (white at or above it, black below), so each texel is cut where the file says; a texture shown by MASK materials of different cutoffs is one copy per cutoff. Checked: AlphaBlendModeTest's Cutoff 0.25, Default and 0.75 panels give copies at 0.25, 0.5 and 0.75 (gltf.check) and cut at three heights in the app's 3D view (2026-12-07)
- [ ] 🟡 **materials: texture alpha (PNG RGBA, for MASK and BLEND)** — 2.0 — Rodeo: reads — a MASK or BLEND material's base colour texture is marked `cutout` (a texture an OPAQUE material also shows is copied, so that one stays solid); the importer makes a mask of the picture's alpha (for MASK, cut at its cutoff: white kept, black cut; for BLEND, the alpha itself as grey) and the texture gets a Vectorworks Image Mask transparency shader holding it, which the 3D view cuts at half. A picture opaque throughout gets no mask. BLEND's partial alpha is cut, not blended. Checked: AlphaBlendModeTest gives one cut-out and one plain copy of its picture (gltf.check), and in the app MatBlend takes an Image Mask, MatOpaque none, the panels cut out in 3D (2026-12-07). The glbPng.ts decoder is not used for this: the browser decodes the picture
- [ ] ⬜ **materials: metallicRoughnessTexture, normalTexture, occlusionTexture, emissiveTexture (with texCoord)** — 2.0 — Rodeo: — — not read
- [ ] ⬜ **materials: metallicFactor, roughnessFactor, emissiveFactor, doubleSided, name** — 2.0 — Rodeo: — — not read (the name is used as a texture's name)
- [ ] 🟡 **textures (source, EXT_texture_webp source)** — 2.0 — Rodeo: reads — the source image; a WebP source named by EXT_texture_webp is taken first (on the Khronos sample set, BoxTextured and AlphaBlendModeTest read as textures; none named EXT_texture_webp)
- [ ] 🟡 **images (mimeType or the data: URI's type, bufferView, uri)** — 2.0 — Rodeo: reads — bytes carried as they are (not decoded); a type other than PNG, JPEG, WebP, GIF or BMP is not read, with a warning (KTX2 or basisu is not read); an image `uri` naming a file is read from the files given with the `.gltf` (as buffers are), its type from its bytes when the file gives no `mimeType`; one not given is warned with its path
- [ ] ⬜ **samplers (filters, wrap)** — 2.0 — Rodeo: — — not read; a texture is taken as repeating or clamped as the renderer does

### Cameras, lights, skins and animation

Code: `web/src/import/mesh.ts` (`viewOf`)

- [ ] 🟡 **cameras (perspective, orthographic)** — 2.0 — Rodeo: reads — into `views.named`: a perspective camera's frustum is yfov and znear (aspectRatio defaults to 1), an orthographic one's xmag, ymag and znear; zfar is not read. The camera's place is its node's world matrix, composed through the parents (checked: a camera under a turned, moved parent). Checked on a synthetic perspective camera, on the Khronos Cameras sample (both views: (500, -3000, 500) mm, looking along +y, frustums from yfov and xmag), and on Duck Each view takes its node's name, else its camera's, else "Camera", and a repeated name is numbered ("Camera 2"), since saved views need names of their own; checked on the Cameras sample, which opens in the app with both views (2026-12-06)
- [ ] ⬜ **skins (joints, skeleton, inverseBindMatrices)** — 2.0 — Rodeo: — — not read; the skinned mesh is drawn at bind pose (see nodes)
- [ ] ⬜ **animations (channels, samplers: LINEAR, STEP, CUBICSPLINE)** — 2.0 — Rodeo: — — not read; the scene is taken at its rest pose

### Extensions Rodeo meets

Code: `web/src/import/mesh.ts` (the `ACCEPTED_REQUIRED` and `COMPRESSION` lists, and the extension tests in `parseGltf`)

- [ ] 🟡 **KHR_materials_unlit** — 2.0 — Rodeo: — — accepted in `extensionsRequired` and not used; the material's base colour comes in as lit (its unlit flag is not read)
- [ ] 🟡 **KHR_texture_transform** — 2.0 — Rodeo: reads — on the base colour texture (see Materials)
- [ ] 🟡 **KHR_draco_mesh_compression** — 2.0 — Rodeo: — — refused when required ("it needs KHR_draco_mesh_compression…", checked on Box-glTF-Draco); when optional, a Draco primitive with no bytes of its own is left out. Decoding is not done
- [ ] 🟡 **EXT_meshopt_compression, KHR_meshopt_compression** — 2.0 — Rodeo: reads — accepted when required; the vertex (ATTRIBUTES), triangle (TRIANGLES) and sequence (INDICES) codecs and the EXPONENTIAL filter are decoded (see bufferViews). OCTAHEDRAL and QUATERNION filters are decoded (see bufferViews). MeshoptCubeTest's external .bin is still refused (its buffer is a separate file)
- [ ] 🟡 **KHR_mesh_quantization** — 2.0 — Rodeo: reads — accepted when required; integer POSITION, TEXCOORD and normalised accessors are read as above (checked, synthetic; and the Khronos Duck-glTF-Quantized, with its external Duck.bin inlined by the walk, has the same 4212 faces and bounds as Duck-glTF-Binary.glb)
- [ ] 🟡 **EXT_texture_webp** — 2.0 — Rodeo: reads — its source image is taken as the texture's, with the WebP bytes as they are (see Images)
- [ ] ⬜ **KHR_texture_basisu** — 2.0 — Rodeo: — — textures not read
- [ ] 🟡 **EXT_mesh_gpu_instancing** — 2.0 — Rodeo: reads — instances placed as copies (see Scene graph)
- [ ] 🟡 **KHR_lights_punctual (point, spot, directional)** — 2.0 — Rodeo: reads — each node that names a light (`extensions.KHR_lights_punctual.light`) becomes a light in `lights`, placed by the node's composed world matrix, as its parts are (metres, y up). Position: the node's origin. Spot and directional lights shine along the node's -z, turned by its rotation and not its scale; a point light's direction is none. Spot cone: `spread` = 2 × outerConeAngle, `beam` = 2 × innerConeAngle (radians; the spec's defaults 0 and π/4). Colour: the linear `color` shown in sRGB, as base colours are (the spec says linear). Brightness: the intensity when it is 0 to 10, else 1; candela and lux are not converted (Open questions). A light takes its node's name, else the light's own. Counted: a light of no known type (`light of unknown type`), and a node naming a light that is not in the file (`missing light`). Checked: a built file with a spot under a node turned 90 degrees about x and moved, a point (intensity 5), a directional under no turn, and an unknown type (counted). Real file: `LightsPunctualLamp.glb` (Khronos, CC-BY 4.0): five points at the lamp's nodes (`glb/2.0/`, listed in version-samples/SOURCES.tsv), the same five as the file's node translations; no spot or directional light is in the local sample set (not searched beyond it). Instanced nodes (EXT_mesh_gpu_instancing) place their light once, not per copy
- [ ] ⬜ **KHR_materials_emissive_strength, clearcoat, transmission, volume, sheen, specular, ior, anisotropy, iridescence, dispersion, variants** — 2.0 — Rodeo: — — not read (the survey lists the material set; the specs are in the Khronos extension repository)
- [ ] ⬜ **KHR_materials_pbrSpecularGlossiness** — 2.0 — Rodeo: — — not read (deprecated by Khronos)

### Writer (export/model3d.ts)

Code: `web/src/export/model3d.ts` (`exportGlb`)

- [ ] 🟡 **GLB container and JSON, written by three.js's GLTFExporter (binary)** — 2.0 — Rodeo: writes — one binary file; metres, y up; one node per layer and a mesh per object; checked as a colour round trip and an opacity round trip (a 40% fill reads back as opacity 0.4, gltfGlass.check.ts)
- [ ] 🟡 **Positions and computed normals (float, non-indexed)** — 2.0 — Rodeo: writes — one POSITION and one NORMAL per corner, from the drawing's triangles, without an index buffer
- [ ] 🟡 **Materials: pbrMetallicRoughness base colour (linear light), one per colour and opacity** — 2.0 — Rodeo: writes — roughness 0.8, double sided; a see-through material with opacity below 1 is transparent, and the reader takes that opacity back as BLEND (checked: gltfGlass.check.ts)
- [ ] ⬜ **Textures, UVs, indices, skins, morph targets, cameras, lights, animations, extensions** — 2.0 — Rodeo: — — none written
- [ ] ⬜ **.gltf (JSON with separate .bin) form** — 2.0 — Rodeo: — — only `.glb` is written

## Open questions

- **Compression.** Meshopt is decoded now (glbMeshopt.ts, a port of the scalar decoders of meshoptimizer, MIT, with the extension's README): vertex versions 0 and 1, triangle and sequence index codecs at versions 0 and 1, the EXPONENTIAL, OCTAHEDRAL and QUATERNION filters. Byte-equal to the reference decoder on every ATTRIBUTES and TRIANGLES view of four real files. Draco is not decoded: refused when required, left out when optional (Box-glTF-Draco). Whether a Draco decoder can ship is open.
- **Meshopt sources, version 0.** No file from a Khronos set, from gltfpack 1.3 (npm, which writes version 1 only) or from the other public meshopt files has a version 0 index stream. The one proof is the Khronos Duck re-encoded at index version 0 by the meshoptimizer 0.16 wasm encoder, with its version line changed in a scratch copy (`derived-v0/`, not a public file). The npm builds tried (0.16.0, 0.18.1, 0.20.0, 0.23.0, 1.0.0, 1.3.0) write index version 1 by default, and 0.16's JS wrapper sets version 1 at start-up with no call to change it. Version 0 vertex streams are read on gltfpack 0.16 files (the Cesium fallback files) and on the synthetic streams.
- **Filters on the fallback copy.** In gltfpack 0.16's `meshopt-fallback.gltf` the fallback copy of the OCTAHEDRAL normal view holds the codec's output before the filter (for a normal (-1, 0, 0) it holds (-127, 0, 127), the octahedral form), not the normal. A reader that ignores the extension would read the encoded pairs as normals. The spec's fallback rule (an uncompressed copy) does not say which form it takes; decoded with the filter, the view gives the unit normal. The walk checks it that way; no other file was found to say which form a fallback takes.
- **Quantised Khronos sample.** Duck glTF-Quantized is one .gltf with an external Duck.bin, so the reader refuses it as it stands. The walk inlines Duck.bin and it reads to the same faces and bounds as the Duck .glb. No self-contained quantised file was found in the Khronos set, so that proof uses the inlined one.
- **Normals and tangents.** NORMAL and TANGENT (on the primitive and on morph targets) are not read because `MeshPart` has no field for them; the import computes its own. Whether a file's smoothing should come in was not decided. The octahedral filter is now decoded, so only the field is missing.
- **Alpha.** A MASK or BLEND texture's alpha now cuts the part out through an Image Mask shader (2026-12-07). The MASK cutoff is honoured per texel (baked into the mask). Still open: BLEND's partial alpha is cut at half rather than blended, as the 3D view cuts a grey mask at half. Whether Vectorworks itself cuts at half, or blends a grey mask, is not known (not opened in Vectorworks).
- **Texture coordinate sets.** Only the set the base colour texture names is read as `uvs`. The Khronos MultiUVTest's other sets (TEXCOORD_1 for its other maps) have no field in `MeshPart`.
- **Texture size.** glTF has no physical size, so each texture is 1 m across (`MeshTexture.size` 1, in metres). A texture's real scale in the model depends on that choice, and was not checked in the 3D view.
- **glTF views in the importer.** `parseGltf` returns the cameras as `views.named`. `meshImport.ts` places named views (through `placeLayouts`) only when the drawing is empty (its `alone` case), so a glTF imported into an empty drawing keeps its cameras as saved views and one imported into a drawing with content does not. The reader's camera maths is checked (the Cameras sample, a camera under a turned parent). `placeNamedViews` and `cameraOf` in rhinoLayouts.ts were read: the fov is 2 · atan(tan(yfov / 2)) in degrees, the aspect is the frustum's width over its height, and the orthographic half-height is ymag; the app path was not run.
- **Instances.** Expanded into copies, one part per colour and texture across the instances. Making them symbols (the COLLADA `instance_node` way) would be lighter for a big instanced file; not done.
- **Colour space.** The reader converts `baseColorFactor` from linear light to sRGB (added with commit e4ec3785, 2026-11-30), and `glbColour.check.ts` tests that the writer's colour comes back. Whether a file from another exporter holds colour already in sRGB was not checked.
- **Skins.** A skinned character comes in at its POSITION values, which the spec defines as the bind pose (SimpleSkin is checked on that); whether that is what a user wants was not decided. Joints and weights are not read.
- **Morph targets.** Only POSITION displacements are applied, at the weights the node or mesh gives. The Khronos AnimatedMorphCube has weights of 0, so it comes in at rest, as the file does.
- **Depth.** Nesting deeper than 64 nodes is cut off with no count.
- **Light intensity.** The brightness is the intensity when it is 0 to 10 and 1 otherwise, the rule the DXF and Rhino readers use for their lights. It is not a conversion: candela and lux stay as the file gives them. The Lamp sample shows the cost: its 1.5 cd light comes in at 1.5 and its 15, 80 and 180 cd lights at 1, so the 1.5 cd light comes in brighter than the 180 cd one (1). A real scale from candela or lux to Rodeo's brightness is not decided.
- **Light colour.** `color` is taken as linear and shown in sRGB, as `baseColorFactor` is. The spec says linear; no file was checked against a rendering.
- **Units and axes.** glTF is metres and y up by definition, so the import does not ask (meshImport.ts says so); a file that uses its own scale in a root node gets it applied through the node matrix. The camera views are converted to millimetres and z up on that basis.
- **Warnings.** Textures the reader cannot take (an image in a separate file not given with the `.gltf`, KTX2) and textured primitives with no TEXCOORD are reported as `warnings`; the importer does not show them yet.

## Next

1. Blend a BLEND texture's partial alpha: find whether Vectorworks blends a grey Image Mask (or needs an Image transparency), and let the 3D view blend it rather than cut at half.
2. Read `NORMAL` (and the NORMAL and TANGENT morph targets) once `MeshPart` gets a field for it: the octahedral filter is decoded, so a normal view of DragonAttenuation or BrainStem can be checked against unit length as it is read. Shared-type change, diff in the report.
3. A second texture coordinate set (MultiUVTest, TEXCOORD_1 on the other maps): needs a `MeshPart` field per set. Shared-type change, diff in the report.
4. Make instances symbols (the COLLADA `instance_node` way), as the tree path already does for SketchUp components. Needs `meshImport.ts` and the tree types: diff in the report.
5. Decide whether a glTF imported into a drawing with content should bring its cameras in as views too (opening one as a drawing of its own brings both of the Cameras sample's views, checked in the app 2026-12-06).
6. Lines and points (MeshPrimitiveModes): a line or point type on `MeshPart` would draw them; the INDICES view that carries them already decodes. Shared-type change.
7. Find a version 0 index stream from any real exporter (not the derived Duck), or record that none exists.
8. Decode `KHR_draco_mesh_compression` only if a decoder can ship with Rodeo (not done; Box-glTF-Draco stays refused when required).
9. A real light scale: candela and lux to Rodeo's brightness (the 0-to-10 rule is a stopgap, Open questions). Needs a decision, not a reader change.
10. A public Khronos or other sample with a spot or directional light (none found in the set so far), to check the -z rule and the cone against a rendering.
