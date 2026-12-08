# Cinema 4D (.c4d)

Maxon's Cinema 4D scene. A `.c4d` starts with the signature `QC4DC4D6` and a release number, then Maxon's HyperFile value stream: typed values in chunks (START and STOP), with objects, tags and parameters stored as plug-in ids. Objects are often parametric (a cube or sphere stored as its size and segments, not as a mesh), so most scenes hold generators rather than polygons. There is no public spec for the modern layout. The layout below is worked out from the public sample scenes and the public SDK description headers, not from a spec.

| | |
|---|---|
| Kind | program |
| Extensions | `.c4d` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#cinema-4d-c4d) has the import/export tick for every version |
| Byte notes | the header, the value tags, the chunk walk, the array element sizes, polygon objects, the parametric primitives, materials and texture tags below |
| Rodeo code | the package `@rodeo.build/c4d` ([web/packages/c4d](../../web/packages/c4d)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). `web/packages/c4d/src/read.ts` (`c4dHeader`, `c4dPolygonObjects`, `readC4d`), `web/packages/c4d/src/c4dWalk.ts` (the HyperFile walker and `C4D_ELEMENT_SIZES`), `web/packages/c4d/src/c4dPrimitives.ts` (parameter containers, primitive shapes, placement), `web/packages/c4d/src/c4dMaterials.ts` (materials and the texture tags that link them). `readC4d` returns parts for polygon objects and primitives, in centimetres, y up, with z negated and each triangle's corners reversed (Cinema 4D's axes are left-handed), so right stays right after the import's y-up turn; a part takes its material's colour when its object's texture tag links to one. It refuses a file it cannot walk or that holds neither, naming the release. In the app: **File › Import › Import Cinema 4D…**, File › Open, a drop and the converter. Left-out objects are named by their ids from Maxon's public `coffeesymbols.h` (Cinebench R15); Nulls and work planes aren't counted |
| Checks | `web/packages/c4d/src/c4d.check.ts`. Without `C4D_SAMPLES`, on bytes built in the check: the header and refusal; one array of every type in `C4D_ELEMENT_SIZES`, walked to its end; a cube with a material and a texture tag (the cube takes the material's colour, a tag with no matching material leaves the default). With `C4D_SAMPLES=<folder>` it prints one row per file: release, walk (to the end, or the byte it stops at and why), polygon objects read, primitives read, materials read, and the reader's result. `C4D_OUT` writes each read file as an OBJ |
| References | [Maxon HyperFile manual](https://developers.maxon.net/docs/cpp/2025_3_0/page_manual_hyperfile.html) (names the value types, no numbers). The HYPERFILEVALUE numbers come from the Maxon C++ SDK enum listing, with the sample bytes agreeing. Primitive parameter ids: the Maxon SDK description headers `ocube.h`, `osphere.h`, `ocylinder.h`, `ocone.h`, `otorus.h`, `oplane.h`, as copied in [AiMiDi/C4D_MMD_Tool](https://github.com/AiMiDi/C4D_MMD_Tool) (`sdk_r25/.../description/`; only the numeric constants are used, as facts). Material ids: `mmaterial.h` (MATERIAL_COLOR_COLOR 2100) and texture tag ids `ttexture.h` (TEXTURETAG_MATERIAL 1010), from the same repository's `sdk_r25` tree; plug-in ids 5703 (Mmaterial) and 5616 (Ttexture) from `ge_prepass.h`. [testdisk file_c4d.c](https://github.com/cgsecurity/testdisk/blob/master/src/file_c4d.c) (GPL-2.0: the signature only). [mimetype-detector](https://github.com/Asuan/mimetype-detector) (the same signature list). [Paul Bourke, Cinema 4D 4.x](https://paulbourke.net/dataformats/cinema4d/) (1997, a different format). [assimp/assimp](https://github.com/assimp/assimp) `code/AssetLib/C4D` (BSD-3-Clause; reads through the closed Cineware SDK, facts only). Cineware SDK and Melange (Maxon, closed). |
| Test files | 36 scenes in `version-samples/c4d/`, rows in its `SOURCES.tsv`. 28 are the original set: 15 Maxon Python SDK examples (CC-BY-ND-4.0; local test use only, not committed), 9 Maxon DevKitchen 2018 and 3 Coburg 2021 scenes (Apache-2.0), and `stairs.c4d` from the Maxon C++ examples (Apache-2.0, a variant header). 8 are in `version-samples/c4d/extra/`, from GitHub repos with no licence file (GitHub reports none): `MadLittleMods/C4D-Py-Utils`, `lasselauch/c4d-scripts`, `mikeerla/Effex-for-C4D`, `80prozent/FaceShiftC4D`. They are local test use only, never copied into the repo. No sample has a render or an FBX/OBJ twin. The preview JPEGs inside the R20 and later scenes were used for the visual check only |
| Last swept | 2026-12-07 against 181e6683 |

## Versions

The release is the number at bytes 8 to 11, read as release × 1000 + build (for example 20059 = R20.059); from 2026 it is year × 1000 + build (2026400 = 2026.400). The level byte is at offset 30. These readings come from the samples, not a spec.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| R12 (R12.003, R12.036) | `QC4DC4D6`, level byte `01` | First of the two level bytes | 🟡 walk and primitives read for R12.036; R12.003 `py_tag_cs_buildon` stops at byte 57306 |
| R13 (R13.016, R13.051, R13.058) | level byte `02` | Level byte becomes `02` | 🟡 walk and primitives read; R13.058 `macaw` now reads its 0x72 and 0x05 arrays and stops at byte 14576469 (a 0x04 array, descriptor DD 02, unresolved) |
| R14 (R14.034, R14.042) | level `02` | none seen in the header | 🟡 `mainView_FS_Standart` stops at 254263; R14.042 `generate-point-cloud` now stops at 252977 (array type 0x02) |
| R15 (R15.057) | level `02` | none seen in the header | 🟡 walk and primitives read |
| R16 (R16.051) | level `02` | none seen in the header | 🟡 walk and primitives read |
| R20 (R20.029, R20.044, R20.059) | level `02`; a JPEG preview (with an ICC profile) inside the file | none seen in the header | 🟡 `1_volumes_4` walks to the end and reads two polygon objects; `2_fields_4` now walks to the end (its 0x01 arrays are 8-byte doubles) and its sphere reads in its material's colour; preview located; the vertexmap and 1_volumes_4 previews match their parts by eye |
| R23 (R23.110) | level `02` | none seen in the header | 🟡 the two coburg scenes walk to the end and read one polygon object each; `local_thickness_softbodies` now stops at 2130025 (unknown tag 0x00, just after a `0x12` array) |
| 2025 (2025.000) | release 2025000, level `02` | year-based numbers from 2026 on | 🟡 walk and primitives read |
| 2026 (2026.201, 2026.400) | release 2026201 or 2026400, level `02` | year and build, not release and build | 🟡 walk and polygon objects read (2026.201 bridge); 2026.400 walks to the end |
| Variant (`stairs.c4d`, Maxon C++ examples) | magic begins `6C4DC4D6`; bytes 8 to 11 `0100 01AD`; level byte `0C` | The header differs from every release above; its release is not known | ⬜ not read; the refusal says "not a Cinema 4D file" |

## Ledger

Each line is one part of the file, from the outside in. Status: ✅ done, 🟡 read for the samples and checked, 🟠 seen but not decoded, ⬜ not started.

### File header

Code: `web/packages/c4d/src/read.ts` (`c4dHeader`).

- [ ] 🟡 **Magic `QC4DC4D6`** — R12 to 2026 — bytes 0 to 7 in every sample except `stairs.c4d`, which starts `6C4DC4D6`
- [ ] 🟡 **Release number** — R12 to 2026 — big-endian 32-bit at bytes 8 to 11 (release × 1000 + build; year × 1000 + build from 2026)
- [ ] 🟠 **Constant block, bytes 12 to 29** — R12 to 2026 — `00 01 00 01 AD EB 00 00 00 00 01 00 01 AD C8 00 00 00` in every sample except `stairs.c4d`; meaning not known. The walk starts at byte 13
- [ ] 🟡 **Level byte at offset 30** — `01` in R12, `02` from R13 on
- [ ] 🟠 **Repeat of the release at offset 32** — the same 32-bit value after an INT32 tag `0F` at 31; meaning not known
- [ ] ⬜ **`stairs.c4d` variant header** — unknown release — begins `6C4DC4D6`, then `01 00 01 AD EB`; not traced

### Chunks and values (the HyperFile stream)

Code: `web/packages/c4d/src/c4dWalk.ts` (`walkC4d`). Tag numbers from the Maxon SDK enum listing (START 1, STOP 2, CSTOP 3, CHAR 11, UCHAR 12, INT32 15, FLOAT 19, BOOL 21, TIME 22, VECTOR 23, MATRIX 25, MEMORY 128, STRING 130, ARRAY 140). The samples agree with each of these.

- [ ] 🟡 **Chunk start and stop** — `01` + chunk id (u32 BE) + level (u32 BE) opens a chunk; `02` (STOP) and `03` (CSTOP) close it. No size field. The walk reaches EOF at depth 0 in 29 of the 36 scenes (25 before this sweep)
- [ ] 🟡 **Fixed values** — `0B`, `0C`, `15` 1 byte; `0F`, `10` 4 bytes; `13` a double (8); `16` TIME (16); `17` VECTOR (three doubles, 24); `19` and `1A` MATRIX (96 bytes, twelve doubles)
- [ ] 🟡 **Strings and blobs** — `82` STRING: u32 length + UTF-16BE text. `80`, `81`, `83`, `86`: u32 length + bytes
- [ ] 🟡 **Arrays** — `8C` + a 6-byte header (`8C 00 00 TT A B` in most; `8C 00 01 45 E1 03` and `8C 00 03 20 01 03` show the middle byte is not always 0). The count is the INT32 just before it. An array with no count before it shares the count of the array before it (the x, y and z of a point list; the a, b, c and d of a polygon list). The element size comes from the type byte `TT` (`C4D_ELEMENT_SIZES`, below): 0x0C 8 bytes (double), 0x06 4 bytes (INT32), 0x30 32 bytes. Other types, sized from the samples, are listed under "Array element types" below
- [ ] 🟡 **Array element types, sized** — 4 bytes: `0x26`, `0x66` float32 (`0x26` in the coburg scenes: 2487 floats; `0x66` in the vertexmap scene: 6561 floats). `0x00`, `0x04`, `0x0A`, `0x12`, `0x64` INT32 (`0x64` is the identity index list 0, 1, 2 … 6399 of the vertexmap scene; `0x00` in `2_fields_4`: 46 values, and the next array starts exactly 184 bytes later). `0x28` (coburg, walks on to the end of the file). 8 bytes: `0x08` (1_volumes_4: 266 doubles, the walk then reaches the end), `0x14` (1_volumes_4), `0x25` (`local_thickness_softbodies`: 1202 doubles; the float run covers 9616 bytes exactly), `0x4D` (coburg: 2487 doubles, the walk reaches the end), `0xCD` (vertexmap: 6561 doubles, the walk reaches the end), `0xE6` with descriptor `31 06` (`mainView_FS_Standart`: 58928 bytes of doubles, 7366 × 8 exactly, the walk then runs on; firmed from weakest this sweep). `0x01` with descriptor `91 06` (`2_fields_4`: doubles, a run of 400 = 50 × 8, walks to the end). `0x14` with descriptor `41 06` (a volume-tools scene: 5184 bytes of doubles, 648 × 8 exactly; firmed). `0x25` with descriptor `81 06` is 24 bytes (9600-byte run = 400 × 24), while `91 06` is 8. `0x00` with descriptor `C9 06` is 8 bytes (point cloud, 25 doubles, a 200-byte run). `0x12` with descriptor `C1 03` stays 4 bytes: its 1202-element array in `local_thickness_softbodies` (byte 2125164) reads as pairs of INT32 (0, 11; 22, 33 …), but taken as 8 bytes the walk breaks earlier, at byte 369083, on another array with the same header, so the header alone does not give the size (Open questions). `0x72` is 4 bytes (INT32, macaw). `0x05` with descriptor `65 03` is 12 bytes (macaw: 115 triples of INT32 (k, v, v), k = 0, 2, 3 …; the next array follows exactly at 14572940, and the walk carries on). 32 bytes (eight float32 or four doubles, as 0x30): `0x03` (point cloud, 28 elements), `0x05` (`2_fields_4`, 46), `0x20` (vertexmap, 6400 elements of four UV-like pairs: a float run of exactly 204800 bytes), `0x24` (1_volumes_4, 288), `0x2E` (`py_tag_cs_buildon`, 369), `0x32` (`local_thickness_softbodies`, 400; the walk then runs 1.66 MB), `0x45` (coburg, 2607), `0x51` (1_volumes_4, 648, the float run ends exactly at 20736 bytes past the data start), `0x96` (`local_thickness_softbodies`, 1200; the float run ends exactly at 38400 bytes). Each size is proved by the walk that continues past the array (and by the file-end walk where the note says so); the check builds one array of each. The meaning of most of these types is not known
- [ ] 🟠 **Array header bytes after the type** — the two bytes after the type (`01 03`, `11 06`, `DD 05`, `C1 03`, `21 03`, `31 06`, `85 05`, `81 03`, `E1 03`, `71 03`, `0D 03`, `B9 03`, `51 06`, `41 06`, `CD 09 06`) look like a per-type descriptor. Not decoded; the walker ignores them
- [ ] 🟠 **Array element types still unknown** — `0x02` (point cloud, byte 252977), `0x04` with descriptor `DD 02` (macaw, byte 14573975, 622 elements: the bytes are not a clean 4-byte float run and no size ends on the next tag; the walk stops at 14576469), `0x0B` (`py_tag_cs_buildon`, byte 54504, group count only, the walk stops at 57306) and the stops listed under Open questions
- [ ] 🟠 **Other value tags** — `15`, `0B`, `84`, `FF` and others occur (`15 00 02 01 00 01 AD E2` in `py_tag_cube_sin`); not decoded

### Scene objects

Code: `web/packages/c4d/src/read.ts`, `web/packages/c4d/src/c4dPrimitives.ts`.

Each object sits in a wrapper node (id 5154). The wrapper holds the object record (id 110064: type INT32, then a name STRING), a transform block (id 110052: position vector, scale vector, rotation vector in radians H, P, B, then a MATRIX), and for a generator a parameter container (node 132, under 110050). A wrapper's tags sit in its 110108 child, so a tag belongs to the object record in the same wrapper.

- [ ] 🟡 **Polygon objects (points and polygons)** — object type 5100, read in five scenes: `modeling_command_bridge` (2026.201, 2 objects, 384 quads each), the two coburg scenes (R23.110, one object each, 4970 triangles, the walk to the end), `1_volumes_4` (R20.029, two objects, 1824 triangles), and `py_field_modifier_vertexmap` (R20.059, one flat 400 cm square of 6400 quads, 12800 triangles; its preview shows a flat square on the floor, which matches the bounds). Points: Tpoint 5600 holds three back-to-back double arrays (x, y, z). Polygons: Tpolygon 5604 holds four INT32 arrays (a, b, c, d). Quad i is (a[i], b[i], c[i], d[i]), read as triangles (a, b, c) and (a, c, d), or (a, b, c) alone when c equals d. The bridge has two objects, each 386 points and 384 quads (768 triangles); indices 0 to 385. Points are placed as stored (see the matrix line)
- [ ] 🟡 **Primitive cube (5159)** — `Cube`: exact box, side length from parameter 1100 (vector), subdivisions 1102 to 1104. Fillet (1107) not built and counted in `skipped`
- [ ] 🟡 **Primitive sphere (5160)** — `Sphere`: radius 1110, subdivision 1111 (rings; 2 × that segments around). The outline is exact; the vertices are not Cinema 4D's tessellation
- [ ] 🟡 **Primitive cylinder (5170)** — radius 5000, height 5005, height segments 5006, rotational segments 5008, caps 5001. Side and caps; the vertex layout is not Cinema 4D's
- [ ] 🟡 **Primitive cone (5162)** — top radius 1130, bottom radius 1131, height 1132, height segments 1133, rotational segments 1135, caps 1144. Side and caps
- [ ] 🟡 **Primitive torus (5163)** — outer radius 1150, inner radius 1151, cross-section segments 1152, rotational segments 1153. Lies in the XZ plane (the samples show it flat)
- [ ] 🟡 **Primitive plane (5168)** — width 1230, height 1231, segments 1232 and 1233. Built in the XY plane. Its orientation parameter is not read, so the XY start is an assumption; `py_tag_light_intensity` (rotation P 90°) comes out flat, which is consistent with it
- [ ] 🟡 **Placement (position, scale, rotation)** — each primitive's points are scaled, then rotated by heading (Y), pitch (X) and bank (Z), then moved to its position. A Null (5140) that is a parent passes its own frame to its children; a cloner, effector or deformer does not. Parent nesting is not checked against a scene with a Null parent
- [ ] 🟠 **Object matrix (MATRIX, twelve doubles)** — the order is offset first, then the three axes (the axes are the identity in every sample, which fixes it). Not applied. It equals the position for some primitives (for example the Effex `liquid` sphere at y 375, with matrix offset 375) but not others: `py_tag_cube_sin` has position y 304.3 and matrix 0; the light plane has z 237.7 and matrix 0; the mengersponge cube has a position and matrix 0. The bridge's two polygon objects have position 0 and matrix offsets (31.15, 30.17, −87.5) and (269.77, 30.17, −87.5). The bridge preview puts the second box near x 300 with its points as stored, so the points are taken as already placed; this is a visual estimate, not a proof
- [ ] 🟠 **Other generators and objects** — counted in `skipped` by object type: null (5140), spline (5101 and others), mograph cloner, effector and field objects, volumes, Python generators and tags, Effex and other plug-in ids. Parameters not decoded. The Python generator `1001414` in `py_tag_sa4_python` carries the texture tag of that scene (its wrapper holds a 110108 tag list), so its colour is not on the sphere beside it
- [ ] ⬜ **Base document (scene settings, units, frame rate)** — not decoded
- [ ] ⬜ **Cameras and lights** — not decoded
- [ ] ⬜ **Animation (tracks and keyframes)** — not decoded

### Tags and materials

Code: `web/packages/c4d/src/c4dMaterials.ts` (`c4dMaterials`, `c4dWrapperColours`).

- [ ] 🟡 **Standard material (Mmaterial, 5703): name and colour** — the name is the first STRING in its 110012 child (`Background`, `Color`, `Mat`, `Black`, `White` in the samples). The colour is the vector under key 2100 (MATERIAL_COLOR_COLOR, `mmaterial.h`) in a parameter container (132) under its 110050 child; 0 to 1 channels, taken as stored. Read in nine scenes (1 to 4 materials each; 0.80 grey is the default). Not read: brightness (2101), texture strength (2102), the other channels, and any texture path
- [ ] 🟡 **Texture tag (Ttexture, 5616): the link to a material** — the tag's parameter container (132 under 110050) holds key 1010 (TEXTURETAG_MATERIAL, `ttexture.h`) with type 133 and a 14-byte blob: the text `alias2`, then an 8-byte identity. The identity is written as raw bytes inside the material it names (its 132 under 110050 holds it), so the link is matched by searching the material's bytes. A tag with no match leaves the default colour. Proved by a built cube with a red material, a blue material and a tag that names the red one (the cube is red; a tag with no match gives no colour). No sample has a tag on a read object: the tags in the samples sit on objects the reader does not read (the Python generator `1001414` in `py_tag_sa4_python`, and wrappers in the effector scenes), so the real-file colour was first shown on `2_fields_4_distance_layer` (R20.029), now that it walks to its end: its Sphere's tag names a material whose colour is Cinema 4D's default 80% grey (0.8, 0.8, 0.8), and the sphere comes in with it (checked in the browser)
- [ ] 🟠 **Other texture tag keys** — 1000 to 1005 (projection and offsets), 1007 to 1009, 1012 (a vector 100 100 100), 1017 (a second link, the same blob form), 1018, 1020, 1200 to 1202, 1204; not decoded
- [ ] 🟠 **Materials and their other channels** — specular, transparency, luminance, bump and reflectance keys are in the same 132 containers (keys 2000 to 2064 and 2100 to 2103 in `mmaterial.h`); not read
- [ ] ⬜ **Selection and UV tags** — not decoded

### Preview and embedded data

- [ ] 🟠 **Embedded JPEG preview with ICC profile** — R20 and later — a JPEG (`FF D8 FF`, an `ICC_PROFILE` block) at offset 45 in R20 files (39,834 bytes in the bridge, 61,576 bytes in `1_volumes_1`, 62,178 bytes in `1_volumes_4`, 74,710 bytes in `vertexmap`, 49,130 bytes in the coburg scene). Used only as a visual check; the `vertexmap` and `1_volumes_4` previews match the parts' bounds by eye (a flat square; a torus with a sphere). Whether it is the only preview or also textures is not known

## Open questions

- Handedness: z is negated on the strength of Cinema 4D's documented left-handed axes (x right, y up, z away from the viewer in the front view). No sample scene is asymmetric enough to prove it against its preview yet.
- The array element types that still stop the walk (the stops are where the walk breaks, and each line says what was seen there):
  - `FaceShiftC4D__macaw` (R13.058): stops at byte 14576469, an unknown tag `0x00`, after a `0x04` array at 14573975 (`8C 00 00 04 DD 02`, count 622 from `0F 00 00 02 6E`). Its bytes are not a clean float32 run (the first values are noise) and the zeros at its end do not sit on a 4-byte boundary before the next tag `0F` at 14576483. Not resolved; the 0x05 array at 14571524 is now 12 bytes;
  - `2_fields_4_distance_layer` (R20.029): walks to the end with `0x01` at 8 bytes (resolved this sweep);
  - `local_thickness_softbodies` (R23.110): stops at byte 2130025, an unknown tag `0x00`, just after the `0x12` array (descriptor `C1 03`, 1202 elements) at 2125164, read at 4 bytes. Its values look like INT32 pairs, so 8 bytes would fit it, but an earlier `0x12` / `C1 03` array then breaks the walk at 369083: something other than the header decides the size;
  - `C4D-Py-Utils__generate-point-cloud` (R14.042): stops at byte 252977, where an ARRAY of element type `0x02` is not known (its `0x00` array is now 8 bytes);
  - `FaceShiftC4D__mainView_FS_Standart` (R14.034): stops at byte 254263, an unknown tag `0x00`, just after the one-element array of type `0x00` at 254253 (`8C 00 00 00 0D 03`). The size is not known: 6, 12, 16 and 28 bytes give partial progress only;
  - `py_tag_cs_buildon` (R12.003): stops at byte 57306, an unknown tag `0x00`, after an array of type `0x0B` (`8C 00 00 0B 51 06`) whose count comes from the group before it (-2147483648, so the count is not read).
- The sizes of the types that were only sized by the walk (`0xE6`, `0x14`, `0x28`, and `0x00`, which is INT32 in `2_fields_4`) would be firmer with a float or int run in a scene that has no other array of that type.
- The two bytes after the type (see the array header line): what they say. `01 03` appears with 4-byte, 8-byte and 32-byte types alike, so they do not give the size.
- The object matrix: which of position or MATRIX places a top-level object, and whether a Null parent's frame applies to its children. Settled by a scene with a moved polygon object or a moved primitive that the preview shows (not found in the samples so far).
- Which parameter ids are the plane's orientation and the cube's fillet shape (not read).
- The `stairs.c4d` variant header: an older variant, another tool's file, or damaged.
- Whether the embedded JPEGs in R20 and later are only previews or also textures.
- Which key of a container holds the position or scale of a non-primitive (not known; primitives use their transform block).
- The texture tag link on a real object with a colour other than the default: the one real scene that shows it (`2_fields_4`) uses Cinema 4D's default 80% grey, so a scene with a coloured material on a read object would firm it.

## How it was worked out

- The value tags come from the Maxon SDK enum listing (names and order), checked against the sample bytes: a double at `13`, a vector at `17`, a STRING at `82`, an ARRAY at `8C`, a START at `01`.
- Polygon data was found by anchors: the point arrays (386 doubles in three runs of x, y, z) and the index arrays (INT32, indices 0 to 385) of the bridge scene. The first reading treated the polygon indices as interleaved quads, which was wrong; the a, b, c, d arrays are separate, which gives valid quads (median edge 25 cm).
- The walk reaches the end of a file (depth 0) for 30 of 36 scenes, which checks the value sizes and the chunk nesting on those files.
- Array element sizes: for each unknown type, the bytes after its count were read as floats (a run of plausible float32 values, or doubles, that the count covers exactly: the run length divided by the count gave 4, 8 or 32 bytes for every array sized so far); then the walk was tried with each candidate size, and the size that carried the walk furthest on, or to the end of the file with the chunks balanced, was kept. Where a candidate only walked a few hundred bytes, the array's data was checked by eye (a UV grid of 1/36 steps; INT32 indices 0, 1, 2 … for `0x64`; -100000.0 and zeros for `0x45`). A size is not counted as proved by the walk alone: the note on each line says which evidence it has.
- Primitives were found by object type (5159 and the others), then their parameters by the SDK ids. The cube's size, the sphere's radius and the torus's radii match the scene values (for example the cube 200 cm in `py_tag_cube_sin`, the sphere radius 100 in `1_volumes_1`).
- Materials: the Mmaterial chunks (5703) were found by their 110050 colour containers (key 2100 with a vector); names from the 110012 records. The texture tag's link is `alias2` plus an identity; the identity bytes were found in one material's bytes in `py_generator_mengersponge` (in the material named `Background`), and the second tag's identity in the other material (`Color`), which fixed the rule.

## Next

1. Resolve the `0x04` / `DD 02` array in the macaw (byte 14573975) and the unknown-tag stops: `local_thickness_softbodies` (2130025, the `0x12` / `C1 03` array before it), `mainView_FS_Standart` (254263, the `0x00` one-element array) and `py_tag_cs_buildon` (57306, the `0x0B` group-count array), plus the point cloud's `0x02` array (252977).
2. Find a walkable scene whose texture tag names a material of a colour other than the default 80% grey, on a Cube, Sphere, Torus or polygon object (`2_fields_4` shows the link on real data, at the default colour).
3. Find a scene with a moved polygon object or a moved primitive whose placement the preview can settle, to choose between position and MATRIX.
4. Read the plane's orientation and the cube's fillet parameters (not started this sweep).
