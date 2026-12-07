# Cinema 4D (.c4d)

Maxon's Cinema 4D scene. A `.c4d` starts with the signature `QC4DC4D6` and a release number, then Maxon's HyperFile value stream: typed values in chunks (START and STOP), with objects, tags and parameters stored as plug-in ids. Objects are often parametric (a cube or sphere stored as its size and segments, not as a mesh), so most scenes hold generators rather than polygons. There is no public spec for the modern layout. The layout below is worked out from the public sample scenes and the public SDK description headers, not from a spec.

| | |
|---|---|
| Kind | program |
| Extensions | `.c4d` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#cinema-4d-c4d) has the import/export tick for every version |
| Byte notes | the header, the value tags, the chunk walk, polygon objects and the parametric primitives below |
| Rodeo code | `web/src/import/c4d.ts` (`c4dHeader`, `c4dPolygonObjects`, `readC4d`), `web/src/import/c4dWalk.ts` (the HyperFile walker), `web/src/import/c4dPrimitives.ts` (parameter containers, primitive shapes, placement). `readC4d` returns parts for polygon objects and primitives, in centimetres, y up, with z negated and each triangle's corners reversed (Cinema 4D's axes are left-handed), so right stays right after the import's y-up turn; it refuses a file it cannot walk or that holds neither, naming the release. In the app: **File › Import › Import Cinema 4D…**, File › Open, a drop and the converter. Left-out objects are named by their ids from Maxon's public `coffeesymbols.h` (Cinebench R15); Nulls and work planes aren't counted |
| Checks | `web/src/import/c4d.check.ts` (`C4D_SAMPLES=<folder>` prints one row per file: release, level, size, walk, reader; asserts the bridge and primitive counts and bounds) |
| References | [Maxon HyperFile manual](https://developers.maxon.net/docs/cpp/2025_3_0/page_manual_hyperfile.html) (names the value types, no numbers). The HYPERFILEVALUE numbers come from the Maxon C++ SDK enum listing, with the sample bytes agreeing. Primitive parameter ids: the Maxon SDK description headers `ocube.h`, `osphere.h`, `ocylinder.h`, `ocone.h`, `otorus.h`, `oplane.h`, as copied in [AiMiDi/C4D_MMD_Tool](https://github.com/AiMiDi/C4D_MMD_Tool) (`sdk_r25/.../description/`; only the numeric constants are used, as facts). [testdisk file_c4d.c](https://github.com/cgsecurity/testdisk/blob/master/src/file_c4d.c) (GPL-2.0: the signature only). [mimetype-detector](https://github.com/Asuan/mimetype-detector) (the same signature list). [Paul Bourke, Cinema 4D 4.x](https://paulbourke.net/dataformats/cinema4d/) (1997, a different format). [assimp/assimp](https://github.com/assimp/assimp) `code/AssetLib/C4D` (BSD-3-Clause; reads through the closed Cineware SDK, facts only). Cineware SDK and Melange (Maxon, closed). |
| Test files | 36 scenes in `/Users/cal/Desktop/openvwx-scratch/version-samples/c4d/`, rows in its `SOURCES.tsv`. 28 are the original set: 15 Maxon Python SDK examples (CC-BY-ND-4.0; local test use only, not committed), 9 Maxon DevKitchen 2018 and 3 Coburg 2021 scenes (Apache-2.0), and `stairs.c4d` from the Maxon C++ examples (Apache-2.0, a variant header). 8 are in `version-samples/c4d/extra/`, from GitHub repos with no licence file (GitHub reports none): `MadLittleMods/C4D-Py-Utils`, `lasselauch/c4d-scripts`, `mikeerla/Effex-for-C4D`, `80prozent/FaceShiftC4D`. They are local test use only, never copied into the repo. No sample has a render or an FBX/OBJ twin. |
| Last swept | 2026-12-07 |

## Versions

The release is the number at bytes 8 to 11, read as release × 1000 + build (for example 20059 = R20.059); from 2026 it is year × 1000 + build (2026400 = 2026.400). The level byte is at offset 30. These readings come from the samples, not a spec.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| R12 (R12.003, R12.036) | `QC4DC4D6`, level byte `01` | First of the two level bytes | 🟡 walk and primitives read |
| R13 (R13.016, R13.051, R13.058) | level byte `02` | Level byte becomes `02` | 🟡 walk and primitives read; a R13.058 array type unknown |
| R14 (R14.034, R14.042) | level `02` | none seen in the header | 🟡 walk stops on unknown array types (see Open questions) |
| R15 (R15.057) | level `02` | none seen in the header | 🟡 walk and primitives read |
| R16 (R16.051) | level `02` | none seen in the header | 🟡 walk and primitives read |
| R20 (R20.029, R20.044, R20.059) | level `02`; a JPEG preview (with an ICC profile) inside the file | none seen in the header | 🟡 walk and primitives read; preview located only |
| R23 (R23.110) | level `02` | none seen in the header | 🟡 header read; walk stops on an unknown array type |
| 2025 (2025.000) | release 2025000, level `02` | year-based numbers from 2026 on | 🟡 walk and primitives read |
| 2026 (2026.201, 2026.400) | release 2026201 or 2026400, level `02` | year and build, not release and build | 🟡 walk and polygon objects read (2026.201) |
| Variant (`stairs.c4d`, Maxon C++ examples) | magic begins `6C4DC4D6`; bytes 8 to 11 `0100 01AD`; level byte `0C` | The header differs from every release above; its release is not known | ⬜ not read; the refusal says "not a Cinema 4D file" |

## Ledger

Each line is one part of the file, from the outside in. Status: ✅ done, 🟡 read for the samples and checked, 🟠 seen but not decoded, ⬜ not started.

### File header

Code: `web/src/import/c4d.ts` (`c4dHeader`).

- [ ] 🟡 **Magic `QC4DC4D6`** — R12 to 2026 — bytes 0 to 7 in every sample except `stairs.c4d`, which starts `6C4DC4D6`
- [ ] 🟡 **Release number** — R12 to 2026 — big-endian 32-bit at bytes 8 to 11 (release × 1000 + build; year × 1000 + build from 2026)
- [ ] 🟠 **Constant block, bytes 12 to 29** — R12 to 2026 — `00 01 00 01 AD EB 00 00 00 00 01 00 01 AD C8 00 00 00` in every sample except `stairs.c4d`; meaning not known. The walk starts at byte 13
- [ ] 🟡 **Level byte at offset 30** — `01` in R12, `02` from R13 on
- [ ] 🟠 **Repeat of the release at offset 32** — the same 32-bit value after an INT32 tag `0F` at 31; meaning not known
- [ ] ⬜ **`stairs.c4d` variant header** — unknown release — begins `6C4DC4D6`, then `01 00 01 AD EB`; not traced

### Chunks and values (the HyperFile stream)

Code: `web/src/import/c4dWalk.ts` (`walkC4d`). Tag numbers from the Maxon SDK enum listing (START 1, STOP 2, CSTOP 3, CHAR 11, UCHAR 12, INT32 15, FLOAT 19, BOOL 21, TIME 22, VECTOR 23, MATRIX 25, MEMORY 128, STRING 130, ARRAY 140). The samples agree with each of these.

- [ ] 🟡 **Chunk start and stop** — `01` + chunk id (u32 BE) + level (u32 BE) opens a chunk; `02` (STOP) and `03` (CSTOP) close it. No size field. The walk reaches EOF at depth 0 in 25 of the 36 scenes
- [ ] 🟡 **Fixed values** — `0B`, `0C`, `15` 1 byte; `0F`, `10` 4 bytes; `13` a double (8); `16` TIME (16); `17` VECTOR (three doubles, 24); `19` and `1A` MATRIX (96 bytes, twelve doubles)
- [ ] 🟡 **Strings and blobs** — `82` STRING: u32 length + UTF-16BE text. `80`, `81`, `83`, `86`: u32 length + bytes
- [ ] 🟡 **Arrays** — `8C` + a 6-byte header. The count is the INT32 just before it. An array with no count before it shares the count of the array before it (the x, y and z of a point list; the a, b, c and d of a polygon list). Element size from the type byte: `0C` 8 bytes (double), `06` 4 bytes (INT32), `30` 32 bytes. Other type bytes are not decoded (Open questions)
- [ ] 🟡 **Containers (BaseContainer entries)** — key (INT32, `0F`), type (INT32: 15 long, 19 real, 23 vector), value (tagged by type). Read for the primitives' parameters (`web/src/import/c4dPrimitives.ts`, `primitiveParams`). Which keys mean what is known only for the primitives below
- [ ] 🟠 **Other value tags** — `15`, `0B`, `84`, `FF` and others occur (`15 00 02 01 00 01 AD E2` in `py_tag_cube_sin`); not decoded

### Scene objects

Code: `web/src/import/c4d.ts`, `web/src/import/c4dPrimitives.ts`.

Each object sits in a wrapper node (id 5154). The wrapper holds the object record (id 110064: type INT32, then a name STRING), a transform block (id 110052: position vector, scale vector, rotation vector in radians H, P, B, then a MATRIX), and for a generator a parameter container (node 132, under 110050).

- [ ] 🟡 **Polygon objects (points and polygons)** — object type 5100, one scene read (`modeling_command_bridge`, 2026.201). Points: Tpoint 5600 holds three back-to-back double arrays (x, y, z). Polygons: Tpolygon 5604 holds four INT32 arrays (a, b, c, d). Quad i is (a[i], b[i], c[i], d[i]), read as triangles (a, b, c) and (a, c, d), or (a, b, c) alone when c equals d. The bridge has two objects, each 386 points and 384 quads (768 triangles); indices 0 to 385. Points are placed as stored (see the matrix line)
- [ ] 🟡 **Primitive cube (5159)** — `Cube`: exact box, side length from parameter 1100 (vector), subdivisions 1102 to 1104. Fillet (1107) not built and counted in `skipped`
- [ ] 🟡 **Primitive sphere (5160)** — `Sphere`: radius 1110, subdivision 1111 (rings; 2 × that segments around). The outline is exact; the vertices are not Cinema 4D's tessellation
- [ ] 🟡 **Primitive cylinder (5170)** — radius 5000, height 5005, height segments 5006, rotational segments 5008, caps 5001. Side and caps; the vertex layout is not Cinema 4D's
- [ ] 🟡 **Primitive cone (5162)** — top radius 1130, bottom radius 1131, height 1132, height segments 1133, rotational segments 1135, caps 1144. Side and caps
- [ ] 🟡 **Primitive torus (5163)** — outer radius 1150, inner radius 1151, cross-section segments 1152, rotational segments 1153. Lies in the XZ plane (the samples show it flat)
- [ ] 🟡 **Primitive plane (5168)** — width 1230, height 1231, segments 1232 and 1233. Built in the XY plane. Its orientation parameter is not read, so the XY start is an assumption; `py_tag_light_intensity` (rotation P 90°) comes out flat, which is consistent with it
- [ ] 🟡 **Placement (position, scale, rotation)** — each primitive's points are scaled, then rotated by heading (Y), pitch (X) and bank (Z), then moved to its position. A Null (5140) that is a parent passes its own frame to its children; a cloner, effector or deformer does not. Parent nesting is not checked against a scene with a Null parent
- [ ] 🟠 **Object matrix (MATRIX, twelve doubles)** — the order is offset first, then the three axes (the axes are the identity in every sample, which fixes it). Not applied. It equals the position for some primitives (for example the Effex `liquid` sphere at y 375, with matrix offset 375) but not others: `py_tag_cube_sin` has position y 304.3 and matrix 0; the light plane has z 237.7 and matrix 0; the mengersponge cube has a position and matrix 0. The bridge's two polygon objects have position 0 and matrix offsets (31.15, 30.17, −87.5) and (269.77, 30.17, −87.5). The bridge preview puts the second box near x 300 with its points as stored, so the points are taken as already placed; this is a visual estimate, not a proof
- [ ] 🟠 **Other generators and objects** — counted in `skipped` by object type: null (5140), spline (5101 and others), mograph cloner, effector and field objects, volumes, Python generators and tags, Effex and other plug-in ids. Parameters not decoded
- [ ] ⬜ **Base document (scene settings, units, frame rate)** — not decoded
- [ ] ⬜ **Cameras and lights** — not decoded
- [ ] ⬜ **Animation (tracks and keyframes)** — not decoded

### Tags and materials

Code: none.

- [ ] ⬜ **Tags on objects (texture, phong, protection, Python)** — present (`py_tag_*`); not decoded
- [ ] ⬜ **Materials and their channels, texture paths** — not decoded
- [ ] ⬜ **Selection and UV tags** — not decoded

### Preview and embedded data

- [ ] 🟠 **Embedded JPEG preview with ICC profile** — R20 and later — a JPEG (`FF D8 FF`, an `ICC_PROFILE` block) at offset 45 in R20 files (39,834 bytes in the bridge, 61,576 bytes in `1_volumes_1`). Used only as a visual check; whether it is the only preview or also textures is not known

## Open questions

- Handedness: z is negated on the strength of Cinema 4D's documented left-handed axes (x right, y up, z away from the viewer in the front view). No sample scene is asymmetric enough to prove it against its preview yet.
- The array element types that stop the walk, with the bytes at the header (`8C 00 00 TT ...`), and the file:
  - `0x26` (`26 DD 05`): `coburg_raycasting_compact` (byte 64694) and `coburg_raycasting_narrative` (byte 64638);
  - `0x96` (`96 01 03`): `local_thickness_softbodies` (byte 320877);
  - `0x51` (`51 01 03`): `1_volumes_4_volume_tools` (byte 70383);
  - `0x05` (`05 C1 03`): `2_fields_4_distance_layer` (byte 114919);
  - `0x20` (`8C 00 03 20 01 03`): `py_field_modifier_vertexmap` (byte 89602);
  - `0x2E` (`2E 21 03`): `py_tag_cs_buildon` (byte 33494);
  - `0x00` (`00 39 06`): `C4D-Py-Utils__generate-point-cloud` (byte 232880);
  - `0xE6` (`E6 31 06`): `FaceShiftC4D__mainView_FS_Standart` (byte 76376);
  - `0x72` (`72 51 03`): `FaceShiftC4D__macaw` (offset not recorded).

  The element size is not a function of the type byte or the last header byte alone: the header `04 01 03` scored best at sizes 61, 29, 4, 48 and 46 in different places. A lookahead test (walking the bytes after each candidate size) did not settle it, and the walk runs into other unknown tags within a few hundred bytes. The layout of these arrays is not known.
- The object matrix: which of position or MATRIX places a top-level object, and whether a Null parent's frame applies to its children. Settled by a scene with a moved polygon object or a moved primitive that the preview shows (not found in the samples so far).
- Which parameter ids are the plane's orientation and the cube's fillet shape (not read).
- The `stairs.c4d` variant header: an older variant, another tool's file, or damaged.
- Whether the embedded JPEGs in R20 and later are only previews or also textures.
- Which key of a container holds the position or scale of a non-primitive (not known; primitives use their transform block).

## How it was worked out

- The value tags come from the Maxon SDK enum listing (names and order), checked against the sample bytes: a double at `13`, a vector at `17`, a STRING at `82`, an ARRAY at `8C`, a START at `01`.
- Polygon data was found by anchors: the point arrays (386 doubles in three runs of x, y, z) and the index arrays (INT32, indices 0 to 385) of the bridge scene. The first reading treated the polygon indices as interleaved quads, which was wrong; the a, b, c, d arrays are separate, which gives valid quads (median edge 25 cm).
- The walk reaches the end of a file (depth 0) for 25 of 36 scenes, which checks the value sizes and the chunk nesting on those files.
- Primitives were found by object type (5159 and the others), then their parameters by the SDK ids. The cube's size, the sphere's radius and the torus's radii match the scene values (for example the cube 200 cm in `py_tag_cube_sin`, the sphere radius 100 in `1_volumes_1`).

## Next

1. Decode the array element types that stop 9 files (Open questions), starting with `0x26` in the two coburg scenes and `0x51` in `1_volumes_4`.
2. Find a scene with a moved polygon object or a moved primitive whose placement the preview can settle, to choose between position and MATRIX.
3. Read the plane's orientation and the cube's fillet parameters.
4. Wire `readC4d` into `meshImport.ts` (the planner's step; not done here).
