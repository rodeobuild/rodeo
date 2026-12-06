# glTF (.glb, .gltf)

glTF is the Khronos Group's runtime 3D format. A `.gltf` is one JSON document (the scene graph, meshes, accessors, materials and the rest) whose binary data sits in buffers, either in separate files or as base64 data URIs. A `.glb` packs the same JSON and its first buffer into one binary file with a 12-byte header and up to two chunks. The format is published (the Khronos specification and its extension repositories are public and free). Only glTF 2.0 is in use; 1.0 is retired.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.glb` (binary), `.gltf` (JSON) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#gltf-glb-gltf) has the import/export tick for every version |
| Byte notes | none; the spec's binary container and accessor rules are the byte map |
| Rodeo code | read: `web/src/import/mesh.ts` (`parseGltf` and its helpers), with the meshopt decoder in `web/src/import/glbMeshopt.ts` and the PNG decoder in `web/src/import/glbPng.ts`; dispatched from `web/src/app/meshImport.ts`; write: `web/src/export/model3d.ts` (`exportGlb`, which hands a scene to three.js's `GLTFExporter`, loaded only when a model is exported) |
| Checks | `web/src/import/gltf.check.ts` (builds GLBs in code for each reader item and asserts exact results; with `GLTF_SAMPLES` it also reads the Khronos sample files, one row each, and compares the quantised Duck with the Duck .glb); `web/src/import/gltfMeshopt.check.ts` (an in-code encoder round-trips vertex streams in versions 0 and 1 with every channel, and index sequences; real meshopt streams are checked against their fallback; with `GLTF_MESHOPT_SAMPLES` it walks the meshopt files and compares every view with its fallback); `web/src/import/gltfPng.check.ts` (the inflater against zlib, and PNGs of every colour type and depth with the five filters); `web/src/import/gltfGlass.check.ts` (a 40% fill written with `exportGlb` reads back as opacity 0.4); `web/src/export/glbColour.check.ts` (a colour written with `exportGlb` is read back by `parseGltf`); `web/src/import/rvt.check.ts` and `rvtBuilding.check.ts` (the Revit reader feeds rvt-rs's glTF through `parseGltf`, with its node `extras`) |
| References | Khronos glTF 2.0 specification (`KhronosGroup/glTF`, `specification/2.0`); the Khronos extension repository (`extensions/2.0/Khronos` and vendor folders); [KhronosGroup/glTF-Validator](https://github.com/KhronosGroup/glTF-Validator) (Apache-2.0, per the survey: a validator that could run in tests); the Kaitai Struct `gltf_binary` grammar (container layout); [three.js](https://github.com/mrdoob/three.js) `GLTFExporter` (MIT, used for writing) |
| Test files | the Khronos sample models (`KhronosGroup/glTF-Sample-Assets`, public, in `openvwx-scratch/version-samples/gltf/2.0/`, listed in its `SOURCES.tsv`; also in [VERSIONS.md](../VERSIONS.md#where-to-find-test-files)); the meshopt set in `version-samples/gltf/2.0-meshopt/` (Cesium gltf-pipeline and 3d-tiles-tools, ForgeAX, ponko, shallot, and the Khronos DragonAttenuation and BrainStem models), listed in `version-samples/SOURCES.tsv`; files written by `exportGlb`; the synthetic GLBs and streams in the checks |
| Last swept | 2026-12-06 against `df971186` |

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
- [ ] ⬜ **Second and later JSON or BIN chunks, unknown chunk types** — 2.0 — Rodeo: — — skipped by length, not looked at; a second JSON chunk is never read

### JSON document, buffers and the .gltf form

Code: `web/src/import/mesh.ts` (`parseGltf`, `readJson`, `dataUri`)

- [ ] 🟡 **asset (version; the other fields are not read)** — 2.0 — Rodeo: reads — `asset` must exist and `asset.version`, when given, must start with "2"; `generator`, `copyright`, `minVersion` are not read
- [ ] 🟡 **extensionsRequired** — 2.0 — Rodeo: reads — any name other than `KHR_materials_unlit`, `KHR_texture_transform`, `KHR_mesh_quantization`, `EXT_mesh_gpu_instancing`, `EXT_meshopt_compression` and `KHR_meshopt_compression` is refused ("it needs X (compressed or extended geometry), which isn't read yet"); the six listed are accepted (see the extension lines)
- [ ] 🟠 **extensionsUsed** — 2.0 — Rodeo: — — not read; an optional extension is ignored by name, so its data is read as if it were not there, except where a buffer view or primitive carries a compression extension (see the bufferViews and extension lines)
- [ ] 🟡 **buffers (uri, byteLength)** — 2.0 — Rodeo: reads — a buffer with no `uri` is the GLB's BIN chunk (buffer 0) or, otherwise, an empty placeholder (the meshopt fallback buffer, which a file requiring the extension may leave without bytes: a view that reads it finds none and is refused); a `data:…;base64,` URI is decoded; any other URI is refused ("its geometry is in a separate file; export it as a single .glb"). `byteLength` is not checked against the data
- [ ] 🟡 **buffers: external .bin files** — 2.0 — Rodeo: reads — a `uri` that isn't a data: URI is looked up, percent-decoded, by its lower-case base name among the files picked or dropped with the `.gltf` (File › Import glTF takes several files, and a drop of a `.gltf` with others leads them); one not given is refused naming it ("pick or drop the .gltf together with it"), except a meshopt `fallback` buffer, which is left empty. Folders in the URI are not kept, so two files of one name in different folders would clash. The converter reads one file, so it still refuses these. Checked: a hand-built `.gltf` with `My%20Model.bin` and a picture in `textures/`; Khronos DragonAttenuation (meshopt, `.gltf` with `.bin`, a JPEG and a PNG) imports in the browser with 134,995 faces and its checkerboard texture
- [ ] 🟡 **bufferViews (buffer, byteOffset, byteLength, byteStride)** — 2.0 — Rodeo: reads — buffer, offset and stride are used; `byteLength` and `target` are not read; an accessor running past its buffer is refused ("an accessor runs past its buffer")
- [ ] 🟡 **bufferViews: extensions (EXT_meshopt_compression, KHR_meshopt_compression): buffer, byteOffset, byteLength, byteStride, count, mode** — 2.0 — Rodeo: reads — the compressed bytes are decoded whole (glbMeshopt.ts), then read as the uncompressed view had them. Modes ATTRIBUTES (vertex codec, versions 0 and 1), TRIANGLES (triangle index codec, version 1 checked; version 0 not on any file yet) and INDICES (index sequence codec) are decoded. Checked: every ATTRIBUTES and TRIANGLES view of meshopt-fallback, meshopt-no-fallback, DragonAttenuation and BrainStem is byte-equal to the reference decoder (before filters), and the fallback copies match exactly (vertex) or as the same triangles (index). INDICES: round trip and meshopt.gltf only. A view whose buffer or count is missing is refused with a message
- [x] ✅ **bufferViews: meshopt fallback placeholder (a buffer with no URI, flagged `fallback`, or none)** — 2.0 — Rodeo: reads — the placeholder holds no bytes; its views are read from their compressed copy (meshopt-no-fallback, meshopt.gltf, required-meshopt, all checked)
- [ ] 🟡 **bufferViews: meshopt filter EXPONENTIAL** — 2.0 — Rodeo: reads — 2^e × m per 32-bit value (glbMeshopt.ts `decodeExponential`), applied after decoding; checked on meshopt.gltf (positions match the file's min and max) and byte-equal to the reference before the filter on BrainStem
- [ ] ⬜ **bufferViews: meshopt filters OCTAHEDRAL and QUATERNION** — 2.0 — Rodeo: — — not decoded: a view with one is left out where an accessor reads it ("compressed primitive (…, OCTAHEDRAL filter)"). The views are decoded before the filter and match the reference (DragonAttenuation and BrainStem normals and quaternions); the filters are needed only once NORMAL or animation is read
- [ ] 🟠 **bufferViews: meshopt, a view with no `count` or `byteStride`** — 2.0 — Rodeo: — — refused with "a compressed view (…) has no count or byte stride"; not seen on a real file
- [ ] ⬜ **bufferViews: target (34962 vertex, 34963 index)** — 2.0 — Rodeo: — — not read (gltfpack writes them: meshopt-fallback views carry 34962 and 34963)

### Accessors

Code: `web/src/import/mesh.ts` (`parseGltf`, the `readValues` and `read` helpers, `component`, `COMPONENT_BYTES`)

- [ ] 🟡 **accessors: bufferView, byteOffset, count, type** — 2.0 — Rodeo: reads — values read with the view's stride (or the element size when none is given) and the accessor's offset; a POSITION that is not VEC3, or a TEXCOORD that is not VEC2, leaves the primitive out ("unreadable primitive")
- [ ] 🟡 **accessors: componentType FLOAT (5126)** — 2.0 — Rodeo: reads — 32-bit float
- [ ] 🟡 **accessors: componentType 5121, 5123, 5125 (unsigned byte, short, int)** — 2.0 — Rodeo: reads — as integers, or as 0..1 when `normalized` (checked: synthetic 5121 normalised uvs, 5123 quantised positions); used for indices
- [ ] 🟡 **accessors: componentType 5120, 5122 (signed byte, short)** — 2.0 — Rodeo: reads — as integers, or as -1..1 when `normalized` (the signed scaling is written but no check file uses it)
- [ ] 🟡 **accessors: `normalized` flag** — 2.0 — Rodeo: reads — an unsigned integer is divided by its maximum, a signed one by its maximum and floored at -1 (KHR_mesh_quantization's rule); checked on the synthetic file. The Khronos quantised Duck is one .gltf with an external .bin, so it is refused, not read
- [ ] 🟡 **accessors: sparse (count, indices, values)** — 2.0 — Rodeo: reads — the base elements (or zeros, with no bufferView) are replaced by the sparse values at their indices; an index past `count` is refused. Checked on a synthetic file (both forms) and on SimpleSparseAccessor
- [ ] 🟡 **accessors: no bufferView (zero-filled)** — 2.0 — Rodeo: reads — zero-filled, as the spec gives; except on a Draco primitive, whose accessors without bytes are left out (see the extension lines)
- [ ] ⬜ **accessors: min, max** — 2.0 — Rodeo: — — not read (the reader does not need them)

### Scene graph: scenes, nodes and transforms

Code: `web/src/import/mesh.ts` (`parseGltf`, `place`, `localMatrix`, `multiply`, `viewOf`)

- [ ] 🟡 **scene and scenes[].nodes (the default scene is 0)** — 2.0 — Rodeo: reads — the scene's root nodes; with no scene, every node no other node holds is a root. A file whose meshes no node places draws nothing (ForgeAX's meshopt-triangle has meshes and no nodes; the spec says so, and the reader does the same)
- [ ] 🟡 **nodes: children** — 2.0 — Rodeo: reads — walked depth first; nesting deeper than 64 is cut off silently
- [ ] 🟡 **nodes: matrix (16, column-major)** — 2.0 — Rodeo: reads — used when it has 16 finite numbers
- [ ] 🟡 **nodes: translation, rotation (unit quaternion x, y, z, w), scale** — 2.0 — Rodeo: reads — composed as T · R · S into a matrix, when no `matrix` is given; the quaternion is taken as unit
- [ ] 🟡 **nodes: mesh (index)** — 2.0 — Rodeo: reads — each primitive placed through the node's world matrix; a mirroring placement (negative determinant) turns each face's corners round (checked)
- [ ] 🟡 **nodes: name** — 2.0 — Rodeo: reads — a part's name is the node's name, else the mesh's name
- [ ] 🟡 **nodes: extras** — 2.0 — Rodeo: reads — kept on each part as `extras` (the Revit reader's element index is held there); other extras are not read
- [ ] 🟡 **nodes: camera** — 2.0 — Rodeo: reads — each camera node becomes a view (`views.named`, in millimetres, z up: looks down its -z, up is +y); checked on a synthetic perspective camera and on Cameras and Duck. The importer does not save glTF views yet (only Rhino's are saved; see Next)
- [ ] ⬜ **nodes: skin, weights (morph default)** — 2.0 — Rodeo: — — ignored; a skinned mesh is drawn at its POSITION values (the bind pose)
- [ ] 🟡 **nodes: extensions, EXT_mesh_gpu_instancing** — 2.0 — Rodeo: reads — the node's mesh is placed once per instance (TRANSLATION, ROTATION, SCALE, each optional), as copies in the same parts; symbols are not made (see Next). Checked on a synthetic file (with and without a turn) and on SimpleInstancing
- [ ] ⬜ **nodes: extensions, other** — 2.0 — Rodeo: — — not read (KHR_lights_punctual, see the extension lines)

### Meshes and primitives

Code: `web/src/import/mesh.ts` (`parseGltf`, `place`)

- [ ] 🟡 **meshes[].primitives: mode 4 (TRIANGLES, the default), 5 (TRIANGLE_STRIP), 6 (TRIANGLE_FAN)** — 2.0 — Rodeo: reads — triangles from the index list (or the vertices in order when there is none); strips alternate winding as the spec gives; a triangle with a repeated corner or an index past the vertices is dropped
- [ ] ⬜ **primitives: mode 0 (POINTS), 1 (LINES), 2 (LINE_LOOP), 3 (LINE_STRIP)** — 2.0 — Rodeo: — — counted in `skipped` as "point primitive" or "line primitive"; not drawn (MeshPrimitiveModes sample: 1 point and 3 line primitives left out)
- [ ] 🟡 **attributes.POSITION (VEC3, any component type)** — 2.0 — Rodeo: reads — read raw (an integer position is the node's scale's business, as KHR_mesh_quantization says); a POSITION that is not VEC3 counts "unreadable primitive"
- [ ] 🟡 **indices (accessor, any unsigned type)** — 2.0 — Rodeo: reads — three to a triangle; the accessor's type is not checked (a SCALAR is expected)
- [ ] 🟡 **primitive material → pbrMetallicRoughness.baseColorFactor (RGB)** — 2.0 — Rodeo: reads — converted from linear light to sRGB; primitives with the same colour, texture and opacity in one mesh are one part
- [ ] 🟡 **primitive material → baseColorFactor alpha, with alphaMode** — 2.0 — Rodeo: reads — BLEND takes the alpha as the part's `opacity` when it is under 1; OPAQUE ignores it; MASK is cut out whole where the factor's alpha is under its cutoff, and kept MASK fragments are opaque (see Materials)
- [ ] ⬜ **attributes.NORMAL** — 2.0 — Rodeo: — — not read; shading normals are dropped. `MeshPart` has no field for them, and the import makes its own normals (see Open questions)
- [ ] ⬜ **attributes.TANGENT** — 2.0 — Rodeo: — — not read
- [ ] 🟡 **attributes.TEXCOORD_n** — 2.0 — Rodeo: reads — the set the base colour texture names (its `texCoord`, or the transform's) is read as the part's `uvs`, with v counted up from the lower left (checked, flipped). Other sets are not read. A meshopt-compressed TEXCOORD is read the same way (gltfpack's fallback copies match)
- [ ] ⬜ **attributes.COLOR_n (vertex colours)** — 2.0 — Rodeo: — — not read; a vertex-coloured mesh comes in with its material colour or none (BoxVertexColors and VertexColorTest: no colour)
- [ ] ⬜ **attributes.JOINTS_n, WEIGHTS_n (skinning)** — 2.0 — Rodeo: — — not read
- [ ] ⬜ **primitives.targets (morph targets) and mesh.weights** — 2.0 — Rodeo: — — not read; only the base POSITION comes in
- [ ] 🟡 **primitives: extras and extensions (KHR_draco_mesh_compression)** — 2.0 — Rodeo: reads — a Draco primitive is refused when the file requires the extension; when optional, a primitive whose accessors have no bytes of their own is left out, counted "compressed primitive (KHR_draco_mesh_compression)" (checked on Box-glTF-Draco with the extension optional, synthetic). Decoding is not done
- [ ] ⬜ **meshes: name, extras** — 2.0 — Rodeo: — — name read as the fallback part name; extras not read

### Materials, textures, images and samplers

Code: `web/src/import/mesh.ts` (`parseGltf`, `textureOf`, `place`)

- [ ] 🟡 **materials[].pbrMetallicRoughness.baseColorFactor** — 2.0 — Rodeo: reads — see the primitive lines above
- [ ] 🟡 **materials: baseColorTexture (index, texCoord) with its image** — 2.0 — Rodeo: reads — its image (a buffer view or a data: URI; PNG, JPEG, WebP, GIF or BMP) becomes a `MeshTexture` of 1 m across, and each part showing it gets `texture` and per-face `uvs`. An image in a separate file is not read, and a warning says so (checked: buffer view, data: URI, and on the Khronos textured samples)
- [ ] 🟡 **materials: KHR_texture_transform (offset, rotation, scale, texCoord)** — 2.0 — Rodeo: reads — on the base colour texture only: scale, then turn, then move, on the uvs (checked, synthetic)
- [ ] 🟡 **materials: alphaMode (OPAQUE, MASK, BLEND)** — 2.0 — Rodeo: reads — BLEND: the factor's alpha is the part's opacity (checked, synthetic). MASK: a factor alpha under the cutoff cuts the primitive out (skipped "primitive cut out by its alpha cutoff"); a kept MASK is opaque. OPAQUE ignores the alpha. The texture's own alpha is not applied (see the next lines)
- [ ] 🟡 **materials: alphaCutoff (default 0.5)** — 2.0 — Rodeo: reads — with the factor's alpha only: a factor under the cutoff is cut out whole, since the texture's alpha is at most 1 (checked, synthetic: a 0.25 factor is cut out at the default and kept at a 0.2 cutoff). A texel below the cutoff is not cut out (Next 1)
- [ ] 🟡 **materials: texture alpha (PNG RGBA, for MASK and BLEND)** — 2.0 — Rodeo: — — the PNG decoder is in place (glbPng.ts: inflate, the five filters, colour types 0 to 6 at 1 to 16 bits, tRNS; checked against zlib and PNGs written in code, and byte-equal to Pillow on AlphaBlendModeTest's 1024 × 1024 RGBA image), but the reader does not use it yet: `MeshTexture` has no alpha field and the renderer has no cut-out (the planner's diff is in the report)
- [ ] ⬜ **materials: metallicRoughnessTexture, normalTexture, occlusionTexture, emissiveTexture (with texCoord)** — 2.0 — Rodeo: — — not read
- [ ] ⬜ **materials: metallicFactor, roughnessFactor, emissiveFactor, doubleSided, name** — 2.0 — Rodeo: — — not read (the name is used as a texture's name)
- [ ] 🟡 **textures (source, EXT_texture_webp source)** — 2.0 — Rodeo: reads — the source image; a WebP source named by EXT_texture_webp is taken first (on the Khronos sample set, BoxTextured and AlphaBlendModeTest read as textures; none named EXT_texture_webp)
- [ ] 🟡 **images (mimeType or the data: URI's type, bufferView, uri)** — 2.0 — Rodeo: reads — bytes carried as they are (not decoded); a type other than PNG, JPEG, WebP, GIF or BMP is not read, with a warning (KTX2 or basisu is not read); an image `uri` naming a file is read from the files given with the `.gltf` (as buffers are), its type from its bytes when the file gives no `mimeType`; one not given is warned with its path
- [ ] ⬜ **samplers (filters, wrap)** — 2.0 — Rodeo: — — not read; a texture is taken as repeating or clamped as the renderer does

### Cameras, lights, skins and animation

Code: `web/src/import/mesh.ts` (`viewOf`)

- [ ] 🟡 **cameras (perspective, orthographic)** — 2.0 — Rodeo: reads — into `views.named`: a perspective camera's frustum is yfov and znear (aspectRatio defaults to 1), an orthographic one's xmag, ymag and znear; zfar is not read. Checked on a synthetic perspective camera and on Cameras, Duck
- [ ] ⬜ **skins (joints, skeleton, inverseBindMatrices)** — 2.0 — Rodeo: — — not read
- [ ] ⬜ **animations (channels, samplers: LINEAR, STEP, CUBICSPLINE)** — 2.0 — Rodeo: — — not read; the scene is taken at its rest pose

### Extensions Rodeo meets

Code: `web/src/import/mesh.ts` (the `ACCEPTED_REQUIRED` and `COMPRESSION` lists, and the extension tests in `parseGltf`)

- [ ] 🟡 **KHR_materials_unlit** — 2.0 — Rodeo: — — accepted in `extensionsRequired` and not used; the material's base colour comes in as lit (its unlit flag is not read)
- [ ] 🟡 **KHR_texture_transform** — 2.0 — Rodeo: reads — on the base colour texture (see Materials)
- [ ] 🟡 **KHR_draco_mesh_compression** — 2.0 — Rodeo: — — refused when required ("it needs KHR_draco_mesh_compression…", checked on Box-glTF-Draco); when optional, a Draco primitive with no bytes of its own is left out. Decoding is not done
- [ ] 🟡 **EXT_meshopt_compression, KHR_meshopt_compression** — 2.0 — Rodeo: reads — accepted when required; the vertex (ATTRIBUTES), triangle (TRIANGLES) and sequence (INDICES) codecs and the EXPONENTIAL filter are decoded (see bufferViews). Left out where an accessor reads a view with the OCTAHEDRAL or QUATERNION filter. MeshoptCubeTest's external .bin is still refused (its buffer is a separate file)
- [ ] 🟡 **KHR_mesh_quantization** — 2.0 — Rodeo: reads — accepted when required; integer POSITION, TEXCOORD and normalised accessors are read as above (checked, synthetic; and the Khronos Duck-glTF-Quantized, with its external Duck.bin inlined by the walk, has the same 4212 faces and bounds as Duck-glTF-Binary.glb)
- [ ] 🟡 **EXT_texture_webp** — 2.0 — Rodeo: reads — its source image is taken as the texture's, with the WebP bytes as they are (see Images)
- [ ] ⬜ **KHR_texture_basisu** — 2.0 — Rodeo: — — textures not read
- [ ] 🟡 **EXT_mesh_gpu_instancing** — 2.0 — Rodeo: reads — instances placed as copies (see Scene graph)
- [ ] ⬜ **KHR_lights_punctual** — 2.0 — Rodeo: — — not read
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

- **Compression.** Meshopt is decoded now (glbMeshopt.ts, a port of the scalar decoders of meshoptimizer, MIT, with the extension's README): vertex versions 0 and 1, triangle and sequence index codecs, the EXPONENTIAL filter. Byte-equal to the reference decoder on every ATTRIBUTES and TRIANGLES view of four real files. Draco is not decoded: refused when required, left out when optional (Box-glTF-Draco). Whether a Draco decoder can ship is open.
- **Meshopt sources.** No self-contained file with a meshopt TRIANGLES view in version 0 was found (every real one is version 1), so the version 0 index path is only read by the code, not by a file. The INDICES mode is proven on one 3-index view and a round trip. Khronos MeshoptCubeTest's .bin was not fetched, so that file is still refused.
- **Octahedral and quaternion filters.** Not decoded. Only NORMAL, TANGENT and animation data use them, and the reader reads none of those yet.
- **Quantised Khronos sample.** Duck glTF-Quantized is one .gltf with an external Duck.bin, so the reader refuses it as it stands. The walk inlines Duck.bin and it reads to the same faces and bounds as the Duck .glb. No self-contained quantised file was found in the Khronos set, so that proof uses the inlined one.
- **Normals.** NORMAL is not read because `MeshPart` has no field for it; the import computes its own. Whether a file's smoothing should come in was not decided.
- **Alpha.** A texture's alpha is not applied yet: a cut-out leaf or a glass texture comes in opaque. The PNG decoder that reads it is done (glbPng.ts); what is missing is a field on `MeshTexture` (or a cut-out on `MeshPart`) and the renderer's use of it, outside this file. The factor's alpha and `alphaCutoff` are applied (a MASK under its cutoff is left out). The exporter's see-through round trip is checked.
- **Texture size.** glTF has no physical size, so each texture is 1 m across (`MeshTexture.size` 1, in metres). A texture's real scale in the model depends on that choice, and was not checked in the 3D view.
- **glTF views in the importer.** `parseGltf` returns the cameras as `views.named`. `meshImport.ts` places named views (through `placeLayouts`) only when the drawing is empty (its `alone` case), so a glTF imported into an empty drawing keeps its cameras as saved views and one imported into a drawing with content does not. That path was read, not run in the app: the reader's camera maths is checked, the placing is not.
- **Instances.** Expanded into copies, one part per colour and texture across the instances. Making them symbols (the COLLADA `instance_node` way) would be lighter for a big instanced file; not done.
- **Colour space.** The reader converts `baseColorFactor` from linear light to sRGB (added with commit e4ec3785, 2026-11-30), and `glbColour.check.ts` tests that the writer's colour comes back. Whether a file from another exporter holds colour already in sRGB was not checked.
- **Skins.** A skinned character comes in at its POSITION values, which the spec defines as the bind pose; whether that is what a user wants was not decided.
- **Depth.** Nesting deeper than 64 nodes is cut off with no count.
- **Units and axes.** glTF is metres and y up by definition, so the import does not ask (meshImport.ts says so); a file that uses its own scale in a root node gets it applied through the node matrix. The camera views are converted to millimetres and z up on that basis.
- **Warnings.** Textures the reader cannot take (an image in a separate file not given with the `.gltf`, KTX2) and textured primitives with no TEXCOORD are reported as `warnings`; the importer does not show them yet.

## Next

1. Apply the PNG texture alpha: give `MeshTexture` an alpha field (from `decodePng`'s `rgba[3]`) and let the renderer cut out MASK texels below the cutoff and blend BLEND ones, with the planner's diff in the report. The decoder and its checks are done; the reader's wiring waits on that field.
2. Decode the OCTAHEDRAL and QUATERNION filters (about 80 lines, spec Appendix B) once NORMAL or animation is read; the views they filter already decode to the reference bytes (DragonAttenuation, BrainStem), so a check can compare the filtered output with the spec's formula on those files.
3. Find a version 0 triangle index stream and an INDICES view on a real file (or a version 0 vertex stream from a non-gltfpack exporter), so the version 0 path is proven on a file rather than read from the code.
4. Make instances symbols (the COLLADA `instance_node` way), as the tree path already does for SketchUp components. Needs `meshImport.ts` and the tree types: diff in the report.
5. Read `NORMAL` once `MeshPart` gets a field for it, and the sampler (wrap, filter) once the renderer takes one (both need shared-type changes, diff in the report).
6. Check the saved-views path in the app: a glTF with cameras imported into an empty drawing gives named views with the camera's place and frustum (the reader's maths is checked; `placeLayouts` is not).
7. Decode `KHR_draco_mesh_compression` only if a decoder can ship with Rodeo (not done; Box-glTF-Draco stays refused when required).
