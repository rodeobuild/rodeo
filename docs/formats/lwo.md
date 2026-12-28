# LightWave 3D object (.lwo)

LightWave 3D, by NewTek, keeps its models as `.lwo` object files, and a scene (`.lws`) places them. An object is an IFF file, big-endian: a `FORM` of type `LWOB` (LightWave 5), `LWO2` (LightWave 6 to 2015) or `LWO3` (2015 on), then chunks of a 4-character id, a length and data. LWO2 holds layers (each with its own points and polygons), tags (surface and part names), UV and vertex maps, polygons of several kinds and surfaces with their texture blocks. LWOB is the older flat form: its points, a surface list and its polygons, each polygon naming its surface by number. The format is published by NewTek (the "LightWave 3D object file format" description, mirrored at paulbourke.net and in the LightWave SDK). A `.lws` scene is text: an `LWSC` header, then keyword lines that load objects and give their motion.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.lwo` (read); `.lws` (not read, see the last ledger lines) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#lightwave-3d): LWOB and LWO2 read in part, LWO3 untested |
| Byte notes | this page: the chunk layouts in the ledger, checked against the bytes of the public samples below |
| Rodeo code | read: `web/packages/lwo/src/read.ts` (`readLwo`), as **File › Import › Import LightWave…** (pictures picked or dropped with the object are found by name), File › Open, a drop and the converter; write: none; the package `@rodeo.build/lwo` ([web/packages/lwo](../../web/packages/lwo)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); also in Rust (`web/packages/lwo/rust`, step for step, built to `lwo.wasm`, 2026-12-09), which the editor and the converter fetch the first time a LightWave file is read |
| Checks | `web/packages/lwo/src/lwo.check.ts`: a cube in LWO2 and LWOB (1 m, 1000 mm after the import's turn, outward), the 4-byte VX index, a concave face, two surfaces on one layer, an LWOB detail polygon, the handedness tetrahedron, the layer pivot, a textured surface with a VMAD override, a missing image; then every sample in the samples folder; `web/packages/lwo/src/lwoWasm.check.ts` (2026-12-09): `lwo.wasm` against read.ts, the same model or error to the bit, on the check's 17 files, 2,000 made-up files whole and cut, the public samples and a textured LWO2 grid of 40,000 quads (read.ts 70 ms, lwo.wasm 49 ms) |
| References | NewTek, "LightWave 3D object file format" (LWO2 and LWOB, public; mirrors at paulbourke.net); three.js's `examples/jsm/loaders/lwo/LWO3Parser.js` (MIT) read for the LWO3 chunk names only; no code copied from assimp or three.js |
| Test files | public samples only, named by their source: assimp's `test/models/LWO/` (BSD-3-Clause: LWO2 and LWOB files, with the `boxuv.png`, `uvtest.png`, `white.bmp` and earth JPEG pictures they name), and `test/models/LWS/simple_cube.lwo` (BSD-3-Clause). Downloaded to a folder outside the repo |
| Last swept | 2026-12-07 against `59c1a76b` |

## Versions

How each form is told apart and what changed. The form id is the FORM's type, the first four bytes after its length.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| LWOB (LightWave 5) | `FORM … LWOB` | flat: `SRFS` (surface names), `PNTS`, `POLS` with no type and a surface number per polygon, `SURF` with 2-byte sub-chunks and an 8-bit colour | 🟡 read: faces, surface colour and opacity; textures seen but not placed. Samples: `LWOB/ConcavePolygon.lwo`, `LWOB/sphere_with_mat_gloss_10pc.lwo`, `…_50pc.lwo`, `LWOB/MappingModes/bluewithcylindrictexz.lwo`, `LWOB/invalid/IndexUnderflow.lwo` |
| LWO2 (LightWave 6 to 2015) | `FORM … LWO2` | layers (`LAYR`), `TAGS` with `PTAG` surface tags, typed polygons (`FACE`, `PTCH`, `CURV`, `BONE`, `MBAL`), `VMAP`/`VMAD` maps, `CLIP` images, `SURF` with `BLOK` texture blocks; the 1/2/4-byte VX index | 🟡 read: layers, faces, surfaces, colour, opacity, UV images (PROJ 5). Samples: 21 under `LWO/LWO2/` (one of them `invalid/`, and `MappingModes/` and `shader_test/` folders) and `LWS/simple_cube.lwo` |
| LWO3 (2015 on) | `FORM … LWO3` | not seen in any sample. three.js's LWO3 parser lists the same IFF layout with extra node and motion chunks (`NSRV`, `NLOC`, `NMOD`, `CGMD`, `ENUM`, `TAG `) | ⬜ read with the LWO2 rules and warned; no sample read, so its new chunks are unchecked |

Not objects: `FORM … LXOB` is Modo's own format (`LXOB/CrazyEngine.lxo`, `LXOB/sphereWithVertMap.lxo` in the same assimp folder). It is refused, with the message naming the form.

## Ledger

Every part of the file, from the outside in. The `LWO2` lines are the common case; `LWOB` lines are marked where they differ.

### Container and top-level chunks

Code: `web/packages/lwo/src/read.ts` (`chunksOf`, `readLwo2Chunk`, `readLwobChunk`)

- [x] ✅ **FORM header (`FORM`, length, type)** — LWOB, LWO2 — Rodeo: reads — the type picks the rules; a non-LightWave FORM is refused naming its type; a length longer than the file is clipped
- [ ] 🟡 **Chunk header and padding** — LWOB, LWO2 — Rodeo: reads — top level: id, 4-byte length, data padded to an even length; a chunk cut short is read as far as it goes and warned
- [x] ✅ **Sub-chunk header (2-byte length)** — LWO2, LWOB — Rodeo: reads — inside `SURF`, `BLOK`, `CLIP`, `IMAP`, `TMAP`, and LWOB `SURF` the sub-chunks have a 2-byte length (checked on the bytes: `COLR` 14, `STIL` 10, `IMAG` 2)
- [x] ✅ **TAGS** — LWO2 — Rodeo: reads — null-ended names, each padded to even; index 0 is the first. Read as the surface names a polygon's `PTAG SURF` gives (`TAGS` entries that name no surface fall to "Tag n")
- [x] ✅ **SRFS** — LWOB — Rodeo: reads — the surface names; a polygon's surface number counts from 1 into this list
- [ ] 🟡 **LAYR** — LWO2 — Rodeo: reads (name, number) — its name or number is each part's `group`; the pivot is read and not applied (see Open questions); flags (`0` in every sample) not decoded; the parent number (an `I2` after the name, present when there is a parent) is read past. Checked on `hierarchy.lwo`: parents 4, 4, 3, none
- [x] ✅ **PNTS** — LWO2, LWOB — Rodeo: reads — float32 big-endian x, y, z in metres per point; a layer's points are its own (numbering starts at 0 in each layer)
- [x] ✅ **BBOX** — LWO2 — Rodeo: — — two points, the minimum and maximum corners as float32; equal to the points' bounds in every sample (`boxuv`, `hierarchy`, `box_2uv_1unused`, `UglyVertexColors`). Read past
- [ ] 🟠 **VMPA** — LWO2 — Rodeo: — — 8 bytes; `00000000 00000006` in every sample. Meaning unknown (it comes before the `VMAP`s it belongs to)
- [ ] 🟠 **ENVL** — LWO2 — Rodeo: — — a keyframe envelope (`NAME "Alpha"`, `TYPE`, `KEY`, `SPAN`, `PRE `, `POST`, `TCB `, `SPAN`), in `UglyVertexColors`, `sphere_with_gradient`, `transparency`. Animation, not read
- [ ] ⬜ **VERS** — LWO2 — Rodeo: — — a 4-byte value: `960` (`0x3c0`) in `earth_*`, `930` (`0x3a2`) in `CellShader`. The mapping to LightWave versions is not known
- [ ] ⬜ **NODS (surface node tree)** — LWO2 — Rodeo: — — the node graph of a surface's shaders (`NRLT`, `NLOC`, `NZOM`, `NSRV` in the file; `SHDR` and `FUNC` inside a `BLOK`). Seen in `shader_test/CellShader.lwo` and `MappingModes/earth_*`. Counted in the warnings, not read
- [ ] ⬜ **ICON (thumbnail)** — LWO2, LWO3 — Rodeo: — — not seen in any sample. The three.js parser lists it, as LWO3's thumbnail

### Polygons

Code: `web/packages/lwo/src/read.ts` (`readLwo2Chunk` `POLS`, `readLwobChunk` `POLS`; `triangulate`)

- [x] ✅ **POLS type `FACE`** — LWO2 — Rodeo: reads — `u16` with the vertex count in the low 10 bits (the top 6 are flags, read as 0 in every sample) then that many VX indices; convex polygons fanned, others earcut in the plane of their Newell normal; each triangle kept in the polygon's order, reflected (see the handedness note)
- [x] ✅ **POLS (LWOB) polygon: `u16` count, `u16` indices, `i16` surface** — LWOB — Rodeo: reads — a positive surface is its number in `SRFS` (from 1); a degenerate polygon (under 3 corners) counted; a point number past the points counted
- [ ] 🟡 **POLS type `PTCH` (subpatch)** — LWO2 — Rodeo: reads — a layer's patches are subdivided by Catmull-Clark two levels (`@rodeo.build/geom/subdivide`), with their UVs, corners of an open border kept; past 300,000 smoothed faces in the file they stay their cage ("smooth mesh kept as its cage"). `Subdivision.lwo`'s 24 quads make 768 triangles. LightWave's own subpatch rule differs a little from Catmull-Clark, and its level is in the scene (.lws), not the object
- [ ] 🟠 **POLS type `SUBD` (subdivision)** — LWO2 — Rodeo: reads — smoothed as `PTCH` is; checked on a made-up box only (no sample)
- [ ] ⬜ **POLS type `CURV`** — LWO2 — Rodeo: counted in `skipped` (curve) — no sample
- [ ] ⬜ **POLS type `MBAL` (metaball)** — LWO2 — Rodeo: counted in `skipped` (metaball) — no sample
- [ ] ⬜ **POLS type `BONE`** — LWO2 — Rodeo: counted in `skipped` (bone) — no sample
- [ ] 🟡 **Polygon flags (top 6 bits of the count)** — LWO2 — Rodeo: — — read as 0 in all samples; not decoded
- [ ] 🟡 **VX index: 2 bytes below `0xFF00`, 4 from it** — LWO2 — Rodeo: reads — `0xFF` first byte gives a 4-byte index, the low 24 bits. Only tested on a built file (point 65281): no sample has 65,280 points in one layer
- [ ] 🟠 **LWOB detail polygon (negative surface number)** — LWOB — Rodeo: counted in `skipped` (detail polygon), not drawn — the spec's description is not confirmed; the code's only check is a built file
- [ ] ⬜ **LWOB curve (`CRVS`) and subpatch (`PCHS`) chunks** — LWOB — Rodeo: counted in `skipped` — no sample

### Tags, maps and images

Code: `web/packages/lwo/src/read.ts` (`readLwo2Chunk` `PTAG`, `VMAP`, `VMAD`, `CLIP`; `placeImage`, `textureFor`)

- [x] ✅ **PTAG `SURF`** — LWO2 — Rodeo: reads — pairs of (polygon VX, `u16` index into `TAGS`), one surface per polygon; a polygon with no tag takes "Default"
- [ ] 🟠 **PTAG `COLR`** — LWO2 — Rodeo: — — a polygon's index into `TAGS` (`DkBlu` in the earth files; `DkBlu` and `Default2` in `UglyVertexColors`). The colour the name stands for is not found in the file; not read
- [ ] ⬜ **PTAG `PART`** — LWO2 — Rodeo: — — no sample seen; the part names are not used
- [ ] ⬜ **PTAG `SMGP` (smoothing group)** — LWO2 — Rodeo: — — no sample seen; Rodeo shades by its own face normals
- [ ] 🟡 **VMAP `TXUV` (UV coordinates)** — LWO2 — Rodeo: reads — records of a VX vertex and two float32 values, named; used for a surface's image whose block is UV-projected (PROJ 5). Samples: `boxuv`, `uvtest`, `earth_uv_cylindrical_y`, `box_2vc_1unused`. The direction of v (origin at the lower left, as the reader takes it) is not checked against a rendered picture
- [ ] 🟡 **VMAD `TXUV` (per-polygon UV override)** — LWO2 — Rodeo: reads — records of a VX vertex, a VX polygon and two floats, overriding that vertex in that polygon. Samples: `box_2uv_1unused` (testUV0, testUV1), `concave_polygon`, `earth_uv_cylindrical_y`; the override is tested on a built file
- [ ] ⬜ **VMAP `RGB`, `RGBA` (vertex colour)** — LWO2 — Rodeo: — — `UglyVertexColors` ("RGB", `MyVColor`), `box_2vc_1unused` ("RGBA", `Vertex Color_Unused`). Not read
- [ ] ⬜ **VMAP / VMAD `NORM` (vertex normal)** — LWO2 — Rodeo: — — `ModoExport_vertNormals`, `concave_polygon` (`concave_polygon_normal`). Not read: a part has no normals in Rodeo
- [ ] ⬜ **VMAD `APSL` (subpatch level)** — LWO2 — Rodeo: — — `Subdivision.lwo` ("APS.Level", one value per patch corner). Not read
- [ ] ⬜ **VMAP `WGHT` (weights), `MORF`, `SPOT`, `PICK`** — LWO2 — Rodeo: — — no sample seen; not read
- [ ] 🟡 **CLIP index and `STIL` (image path)** — LWO2 — Rodeo: reads — the index is `u32`, the path a null-ended string (`Q:ASSIMP/…/earthSpherical.jpg`, `boxuv.png`); found by its base name, lower case, in the files the caller passes (not by the full path); a `.tga` is decoded to a PNG (`pictureOf` in `mesh.ts`). Checked: `boxuv`, `uvtest`, `box_2vc` (`white.bmp`), `earth_uv_cylindrical_y`
- [ ] 🟠 **CLIP `FLAG` (4 bytes)** — LWO2 — Rodeo: — — `08000080` in the earth files. Not decoded
- [ ] ⬜ **CLIP image sequence (`ISEQ`), `XREF`, `ANIM`** — LWO2 — Rodeo: — — no sample seen; a clip's sub-chunks other than `STIL` are ignored

### Surfaces

Code: `web/packages/lwo/src/read.ts` (`readLwo2Chunk` `SURF`, `readBlock`; `readLwobChunk` `SURF`)

- [x] ✅ **SURF name and source name** — LWO2, LWOB — Rodeo: reads (name) — two null-ended strings, each padded to even. The source name (the surface it inherits, `test` in `concave_polygon`) is read past
- [x] ✅ **SURF `COLR` (LWO2)** — LWO2 — Rodeo: reads — three float32 (r, g, b, 0 to 1) and a VX envelope (not read). Part colour. Samples: all LWO2 files with a `COLR`
- [x] ✅ **SURF `COLR` (LWOB)** — LWOB — Rodeo: reads — four bytes: red, green, blue as 0 to 255 and a pad byte (`242f6900` is 36, 47, 105), divided by 255
- [ ] 🟡 **SURF `TRAN` (LWO2 float; LWOB `i16`)** — LWO2, LWOB — Rodeo: reads — opacity is 1 minus it when above 0. The LWOB scale (`i16` over 256, as `DIFF`) is assumed; every sample's `TRAN` is 0, so neither is seen with a see-through surface
- [ ] 🟠 **SURF `DIFF`, `SPEC`, `REFL`, `GLOS`, `LUMI`, `SMAN`, `FLAG`, `RFLT`, `RIND`, `ALPH`, `VLUM`, `VDIF`, `VSPC`, `VRFL`, `VTRN`, `TRAN` envelopes** — LWO2, LWOB — Rodeo: — — located (their ids and sizes appear in the samples); their values are not read. Rodeo's part has no material model
- [ ] 🟡 **BLOK (texture block) — `IMAP` with `CHAN`** — LWO2 — Rodeo: reads — the channel (`COLR` in every sample); other channels (bump, specular) ignored
- [ ] 🟠 **IMAP ordinal (`80 00` in every sample)** — LWO2 — Rodeo: — — a null-ended string whose first byte is `0x80`; meaning not known
- [ ] 🟡 **BLOK `PROJ` (projection)** — LWO2 — Rodeo: reads — `5` (UV) is placed; `0` (planar), `1`, `2`, `3`, `4` are seen (`earth_planar_z`, `earth_spherical_x`, `earth_cylindrical_y`) and the surface's picture is not placed, counted in `skipped` (texture) and warned
- [ ] ⬜ **BLOK `TMAP` (projection size, centre, rotation, `CNTR`, `SIZE`, `ROTA`, `OREF`, `FALL`, `CSYS`)** — LWO2 — Rodeo: — — present in the earth files and `uvtest`; needed to place the planar, cylindrical and spherical projections. Not read
- [ ] 🟡 **BLOK `IMAG` (clip index), `VMAP` (UV map name)** — LWO2 — Rodeo: reads — the clip the picture comes from, and the UV map it uses under PROJ 5. `AXIS`, `WRAP`, `WRPW`, `WRPH`, `AAST`, `PIXB` are not read
- [ ] ⬜ **NODS** — see the container section

### LWOB surface chunks

Code: `web/packages/lwo/src/read.ts` (`readLwobChunk` `SURF`)

- [ ] 🟡 **TIMG (texture image path, a Windows path in the sample)** — LWOB — Rodeo: — — read to say that the texture is not placed; its projection (`TFLG`, `TSIZ`, `TCTR`, `TFAL`, `TVEL`, `TAMP`, `TCLR`, `TALP`, `TAAS`, `TOPC`, `CTEX`) is not read. `bluewithcylindrictexz.lwo`, cylindrical
- [ ] 🟠 **LWOB `CTEX`, `TFLG`, `TSIZ`, `TCTR`, `TFAL`, `TVEL`, `TREF`, `TCLR`, `TAMP`, `TALP`, `TAAS`, `TOPC`** — LWOB — Rodeo: — — located in `bluewithcylindrictexz.lwo`; their values are not decoded
- [ ] 🟠 **LWOB `ALPH`, `VLUM`, `VDIF`, `VSPC`, `VRFL`, `VTRN`, `RIND`, `GLOS`, `RFLT`** — LWOB — Rodeo: — — located in `ConcavePolygon.lwo`, `bluewithcylindrictexz.lwo`; not decoded

### Scene file (.lws, not read)

Code: none

- [ ] ⬜ **`.lws` scene (text)** — LightWave scene — Rodeo: — — an `LWSC` header, then keyword lines: `RenderRangeType`, `FirstFrame`, `LastFrame`, `FramesPerSecond`, `LoadObjectLayer <layer> <n> <file.lwo>` (which object is loaded where), `ShowObject`, `Group`, and `ObjectMotion` with `NumChannels`, `Channel` blocks of `Envelope` and `Key` lines (position, rotation, scale over frames). `test/models/LWS/move_x.lws` (assimp, BSD) has 472 lines and one `simple_cube.lwo`. Scenes place objects; reading them is a later round

### Layers, pivots and the axes

Code: `web/packages/lwo/src/read.ts` (`readLwo2Chunk` `LAYR`; the reflection in the parts loop); `web/src/app/meshImport.ts` (`turnUp`, the import's z-up turn for `frame.yUp`)

- [ ] 🟡 **Points are absolute (the layer pivot is not added)** — LWO2 — Rodeo: — — `hierarchy.lwo` and `hierarchy_smoothed.lwo` have identical points (the same `ChildOfRoot0` box centred at the origin, the same `RootOfHierarchy` sphere) under different pivots (`(0,0,0)` against `(1.6, -2.15, -2.35)`, `(-3.05, 0, -1.5)` and so on). Adding the pivot would move the geometry between the two files; this reader does not add it. The LightWave-side reading is not confirmed in a LightWave render
- [ ] 🟡 **Axes and winding** — LWO2, LWOB — Rodeo: reads — LightWave is left-handed, y up, z forward, in metres. Each point is written with z negated and each triangle's corners reversed (its face keeps pointing out); `frame { mm: 1000, yUp: true }` then has the import turn y up to z up. Proof: a closed object's raw points have positive volume (`sphere`, `cube`, `simple_cube`, `hierarchy`, `earth_*`); after the turn every sample's volume is positive (`boxuv` 1.000 m³, `sphere` 46.9 m³ before and after). See "Handedness" below

## Handedness

The reader writes each point as `(x, y, -z)` and reverses each triangle's corners. The import then turns `(x, y, z)` to `(x, -z, y)` (as it does for every y-up file, `meshImport.ts` `turnUp`). Together the total is `(x, z, y)`: LightWave's right (x) stays right, its up (y) becomes z up, and its forward (z, away from the viewer) becomes +y, so the front is at -y, the same convention the glTF reader's `(x, -z, y)` turn gives.

The check that the axes land where LightWave's are, on a built tetrahedron whose corners sit on the LightWave axes, is in `lwo.check.ts`: `+x → +x`, `+y → +z`, `+z → +y`, all outward, volume 1/6 m³. The sample set has no asymmetric model with a known picture, so the chirality rests on that axis convention and on the spec's stated axes, not on a render. The samples prove the outward winding: every closed sample has positive volume after the turn.

## Open questions

Things seen in files that nobody has explained yet, with where they were seen (a public sample, or a built file in the check).

- **Chirality against a real picture.** No public LWO sample is both asymmetric and paired with a known render. The handedness rests on LightWave's stated axes. Fix: a textured asymmetric model (a letter or a map) rendered in LightWave or Blender, read here and compared.
- **v direction of UVs.** The reader takes TXUV's v as up from the lower-left corner (the MeshPart convention). LightWave's own origin is not confirmed on a sample. `boxuv.lwo` and `uvtest.lwo` show a picture on the faces, which would settle it when compared with `boxuv.png` in a render.
- **Layer pivots.** Points are not offset by a pivot in the public samples (`hierarchy`, `hierarchy_smoothed`). The parent chain (`ChildOfRoot0` is the child of `RootOfHierarchy`) is not applied either: no sample is animated or posed, so the difference would not show here.
- **Subpatch weights and levels.** `Subdivision.lwo` has an `APSL` map (APS.Level) and LightWave has `WGHT` subpatch weight maps (creases); neither is read.
- **`COLR` polygon tag.** `PTAG` with type `COLR` names a `TAGS` entry (`DkBlu`) on every polygon of the earth files and `UglyVertexColors`. The colour behind the name is not in the file's `SURF` chunks.
- **`VMPA` (8 bytes, `0` and `6`).** Before the maps in every sample; meaning not known.
- **`IMAP` ordinal `80 00`.** The first byte of the ordinal string is `0x80` in every texture block; not explained.
- **`VERS` mapping.** `930` and `960` seen; the LightWave version each stands for is not known.
- **`TRAN` scale in LWOB.** Assumed `i16 / 256`, as `DIFF`; no sample has a non-zero `TRAN`.
- **LWOB detail polygons.** A negative surface number: the drawn set and the detail polygons' meaning are not confirmed. The code counts them and draws none.
- **4-byte VX.** No sample has 65,280 or more points in one layer. Checked only on a built file.
- **LWO3.** No sample. The three.js parser shows an LWO3 form with the same IFF layout and extra node chunks; the reader is run on it with the LWO2 rules and a warning says so.
- **Modo's `LXOB`.** Two `.lxo` files sit in the assimp folder; they are Modo's form, refused here, and belong to the Modo row of the backlog.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. **Planar, cylindrical and spherical projections (BLOK `TMAP`, `PROJ` 0 to 4).** Read `CNTR`, `SIZE`, `ROTA` and place the image from them. Unlocks `earth_planar_z`, `earth_spherical_x`, `earth_cylindrical_y` and `bluewithcylindrictexz.lwo` (LWOB, `TFLG`/`TSIZ`). Moves the BLOK `PROJ` and `TMAP` lines.
2. **Vertex colours (VMAP `RGB`, `RGBA`).** `UglyVertexColors.lwo` and `box_2vc_1unused.lwo`. Moves the two ⬜ lines and `VMAD` colour.
3. **A real asymmetric textured model**, to settle the UV v direction and the chirality (Open questions 1 and 2).
4. **`COLR` polygon tags.** Find what `DkBlu` stands for in `earth_*` and `UglyVertexColors`.
5. **LWOB textures** (`TIMG`, `TFLG`, `TSIZ`, `TCTR`): the same projections as Next 1, for LWOB files.
6. **A `.lws` reader** for the scene's object placements (`LoadObjectLayer`, `ObjectMotion`), in a later round; `test/models/LWS/move_x.lws` is the public file.
7. **LWO3**, once a sample turns up.
