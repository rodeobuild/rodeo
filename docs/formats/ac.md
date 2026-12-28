# AC3D (.ac, .acc)

AC3D is the text scene format of Andy Woodhouse's AC3D modeller. A file is lines: `AC3Db` (the version letter b), MATERIAL lines, then a tree of OBJECT sections, each with keywords (name, loc, rot, texture, texrep, numvert with its vertex lines, numsurf with its SURF sections) and a `kids` count with the objects under it. It is published (the AC3D file format page, inivis.com). Some files are saved in UTF-8 with a byte order mark or in UTF-16, which the reader takes from the bytes. The `.acc` extension is the same format (the samples in assimp's folder carry the same `AC3Db` header).

| | |
|---|---|
| Kind | mesh |
| Extensions | `.ac`, `.acc` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md): AC3Db read, AC3Dc and later refused; see the Versions table |
| Byte notes | none needed (text); the keywords are in the Ledger below |
| Rodeo code | read: `web/packages/ac3d/src/read.ts` (`readAc3d`), wired as File › Import › Import AC3D…, File › Open, a drop and the converter (`web/src/app/meshImport.ts`, `web/src/convert/read.ts`); the import asks the unit and whether y is up (metres, y up first); pictures picked or dropped with the file are its textures; write: none; the package `@rodeo.build/ac3d` ([web/packages/ac3d](../../web/packages/ac3d)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); also in Rust (`web/packages/ac3d/rust`, step for step, built to `ac3d.wasm`, 2026-12-09), which the editor and the converter fetch the first time an AC3D file is read |
| Checks | `web/packages/ac3d/src/ac3d.check.ts`: a poly cube with its material; a group with loc and rot under a world (the rot is identity-tested only as a placement); a closed line beside a polygon, and a light counted; `web/packages/ac3d/src/ac3dLines.check.ts` (2026-12-28): closed and open lines as tree lines at their object's place, vertices alone as a point cloud, TypeScript and ac3d.wasm; a texture found by base name; uv times texrep; SURF 0x14 read as a polygon; the errors; then every `.ac` and `.acc` in the samples folder; `web/packages/ac3d/src/ac3dWasm.check.ts` (2026-12-09): `ac3d.wasm` against read.ts, the same model or error to the bit, on the check's files, thousands of made-up files whole, cut and changed, the public samples and a 14.1 MB file of 159,176 triangles (read.ts 440 ms, ac3d.wasm 288 ms); a file nested deeper than the stack holds is a RangeError in read.ts and a trap in the module, which falls back to read.ts |
| References | the AC3D file format page (inivis.com/ac3d, "AC3D file format"), read for the keyword syntax and the SURF flag bits. No code is taken from another reader |
| Test files | assimp's `test/models/AC/` (BSD-3-Clause): `SphereWithLight.ac`, `SphereWithLight.acc`, its UTF-16LE, UTF-8 BOM and UV-scaled variants, `Wuson.ac`, `closedLine.ac`, `openLine.ac`, `doubleSidedFace.ac`, `sample_subdiv.ac`, `emptyLineBeforePolygon.ac`, `nosurfaces.ac`, and the `earthSpherical.jpg` texture they name. Folder and `SOURCES.tsv` in `version-samples/ac`, outside the repo |
| Last swept | 2026-12-07 against `4f79650f` |

## Versions

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| AC3Db | `AC3Db` | the version this format's page describes: the layout above | ✅ read. Samples: the assimp `.ac` and `.acc` files downloaded |
| AC3Dc, AC3Dd and later | `AC3Dc`, `AC3Dd` | not in any sample; the page does not describe them | ⬜ refused with the reason |

## Ledger

Every keyword of the file, from the outside in.

### Header and materials

Code: `web/packages/ac3d/src/read.ts` (`readAc3d`, `parseObject`)

- [x] ✅ **Header** — AC3Db — Rodeo: reads — the first line starts `AC3D` and its version letter is `b`; any other version is refused
- [x] ✅ **MATERIAL rgb** — AC3Db — Rodeo: reads — the material's colour, used as the part colour
- [ ] 🟡 **MATERIAL trans** — AC3Db — Rodeo: reads — opacity is 1 - trans when trans is above 0. The direction is the page's wording, and every sample has trans 0, so it is unchecked
- [ ] 🟠 **MATERIAL amb, emis, spec, shi** — AC3Db — Rodeo: — — read past; not used
- [x] ✅ **Material index** — AC3Db — Rodeo: reads — each surface's `mat` picks its material by line order (0 when the index is out of range, which is not drawn with a colour)

### Objects and transforms

Code: `web/packages/ac3d/src/read.ts` (`compose`, `apply`, `walk`)

- [x] ✅ **OBJECT world, group, poly, light** — AC3Db — Rodeo: reads — the type word; world and group carry no faces of their own; poly carries faces; light is counted in `skipped.light` and not drawn
- [x] ✅ **name** — AC3Db — Rodeo: reads — the part takes its object's name
- [x] ✅ **kids** — AC3Db — Rodeo: reads — the count of the objects under this one, which follow it; the tree is walked depth first
- [x] ✅ **loc x y z** — AC3Db — Rodeo: reads — the object's offset in its parent (its parent's transform is applied after it)
- [ ] 🟡 **rot (nine numbers)** — AC3Db — Rodeo: reads — read row by row, world = parent * (rot, loc). No sample has a rot other than the identity, so the row order is the page's reading, not a checked one
- [ ] 🟠 **data n** — AC3Db — Rodeo: reads past — the following line is taken as the data block; a block longer than one line is not handled
- [ ] 🟠 **url, subdiv, crease and other keywords** — AC3Db — Rodeo: — — read past; not used

### Vertices and surfaces

Code: `web/packages/ac3d/src/read.ts` (`parseObject`, `walk`)

- [x] ✅ **numvert and the vertex lines** — AC3Db — Rodeo: reads — x y z per line, in the object's own space
- [x] ✅ **numsurf and SURF** — AC3Db — Rodeo: reads — one section per surface, with its flags
- [x] ✅ **SURF type (low two bits)** — AC3Db — Rodeo: reads — 1 is a closed line and 2 an open line, each a tree line of its points in the object's place (2026-12-28; before, both were counted in `skipped.line` and a file of only lines was refused as "no polygon faces"); a line with fewer than two references is counted in `skipped.line`; the rest (0 and anything else) is a polygon. The `.acc` samples write 0x14 on every polygon, so the bits above 0x3 do not decide the type
- [ ] 🟠 **SURF bit 0x4 (in 0x14)** — AC3Db (`.acc`) — Rodeo: — — the `.acc` samples set it on all their polygons; its meaning is not known
- [ ] 🟠 **SURF bits 0x10 (shaded) and 0x20 (two-sided)** — AC3Db — Rodeo: — — not used; a two-sided surface is drawn once, on its front
- [x] ✅ **mat** — AC3Db — Rodeo: reads — the surface's material index
- [x] ✅ **refs n, then vertex index** — AC3Db — Rodeo: reads — each reference is a vertex index into the object's vertex list (out of range is refused, naming the object)
- [ ] 🟡 **refs u v** — AC3Db — Rodeo: reads — the texture coordinates, times texrep, placed on the part's texture. The v origin (lower left, as the other readers take it) is not checked against an image
- [x] ✅ **Polygon triangulation** — AC3Db — Rodeo: reads — convex faces as a fan, concave as earcut (the same rule as the OFF reader); surfaces with fewer than three refs are counted in `skipped.face`

### Textures

Code: `web/packages/ac3d/src/read.ts` (`loadTexture`)

- [x] ✅ **texture "empty_texture_no_mapping"** — AC3Db (`.acc`) — Rodeo: ignores — the file's own "no texture" name, not a file
- [ ] 🟡 **texture "path"** — AC3Db — Rodeo: reads — found in the picked files by base name (case-insensitive); a PNG, JPEG, WebP, GIF or BMP is placed, a TGA decoded to a PNG (`pictureOf` in `mesh.ts`); a missing or other image is a warning and the part is drawn plain
- [ ] 🟡 **texrep a b** — AC3Db — Rodeo: reads — multiplies the uv. The page does not give the rule in words; the sample uv scale (`SphereWithLightUvScaling4X.ac`) is not used to check it
- [ ] 🟠 **texture options after the name (base, tiled, skids, shad)** — AC3Db (`.acc`) — Rodeo: — — read past; the `.acc` texture lines are not drawn differently

## Handedness

The reader keeps AC3D's coordinates. AC3D is y up, and `frame` is left unset because the format has no units: File › Import asks the unit and the up axis (metres, y up first), and the converter takes metres, y up. `Wuson.ac` stands on its tail under y up (its raw up is -z), and on its head under z up: the sample was saved turned, as the rotation to `Wuson.off` says; no setting stands it on its feet. The check against the other Wuson files is in `ms3d.md`: `Wuson.ac` is `Wuson.off` turned by a rotation (no mirror), so AC3D and OFF agree in chirality on the sample.

## Open questions

- The rot row order is unchecked: no sample has a rot other than the identity. A file with a rotated child is needed.
- The uv origin and the texrep rule are unchecked against an image.
- The `.acc` flag bit 0x4 on every polygon is unexplained (`SphereWithLight.acc`).
- AC3Dc and later are not in any sample.
- A `data` block longer than one line is not handled.
- A file of vertices alone (no SURF at all, `assimp/test/models/AC/nosurfaces.ac`) is one point cloud of its points, each at its object's place (2026-12-28; the rule matches the OBJ and PLY readers). assimp reads the same 7 points.
- The `loc` of an object: assimp reads `closedLine.ac` with x −1..1, where the object's loc (1 0.5 0) would shift it to 0..2. Rodeo places it at 0..2 (the loc applied, as for polygons). Not settled which one is right; the compare step has the bounds.
- Textures saved as SGI `.rgb` (AC3D's own default) are not read: PNG, JPEG, GIF, WebP and BMP pictures are, and TGA decoded to a PNG (`pictureOf` in `mesh.ts`). No public AC3D sample with an `.rgb` texture is at hand.

## Next

1. Find an AC3D file with a rotated child object and check the rot row order against its picture.
2. Confirm the texture origin with `SphereWithLight.ac` and `earthSpherical.jpg` (a picture of the Earth shows which way is up).
3. Look for an AC3Dc sample and decide whether it is read or refused.
