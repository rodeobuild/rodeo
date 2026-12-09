# AMF (.amf)

AMF (Additive Manufacturing File Format) is the XML format for 3D-printing models, a successor to STL that carries units, colour, materials, textures, several objects and how they are placed. Its specification is ISO/ASTM 52915 (paid); the 2013 version 1.1 that VERSIONS.md lists was, from memory, issued under an ASTM designation of its own (F2915). A file is XML, often zipped with its textures beside it. Little software writes AMF in practice, and 3MF has largely taken its place. Rodeo reads AMF's meshes, units, colours and constellations through `parseAmf`; textures are not read.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.amf` (a zipped AMF is also `.amf`, a ZIP with the XML inside) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#amf-amf) has one row, AMF 1.1 (2013) |
| Byte notes | none yet. The specification is ISO/ASTM 52915 (paid); the survey could not reach its text. The element names below are checked on the public files, not on the standard |
| Rodeo code | `web/packages/amf/src/read.ts` (`parseAmf`), imported by File › Import › Import AMF… and a drop (`web/src/app/meshImport.ts`, format `amf`) and converted (`web/src/convert/read.ts`). It reads a zip through `web/packages/codecs/src/unzip.ts` and the XML through `xml.ts`; the 3MF reader `web/packages/3mf/src/read.ts` is the model for the mesh part; the package `@rodeo.build/amf` ([web/packages/amf](../../web/packages/amf)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); also in Rust (`web/packages/amf/rust`, step for step, built to `amf.wasm`, 2026-12-09), which the editor and the converter fetch the first time an AMF file is read |
| Checks | `web/packages/amf/src/amf.check.ts`: 24 checks on files built in code (two volumes with a material and names, inch and micron units, colour precedence per source, a constellation with a move and a quarter turn, a constellation nested in a constellation, a zipped AMF, a curved triangle counted, a bad index, and the refusals). With `AMF_SAMPLES=<folder>` it prints one row per file; `web/packages/amf/src/amfWasm.check.ts` (2026-12-09): `amf.wasm` against read.ts, the same model or error to the bit, on the check's files, 12,000 made-up files plain and zipped, whole, cut and changed, the public samples and a 35.5 MB file of 320,000 triangles (read.ts 1,433 ms, amf.wasm 864 ms) |
| References | ISO/ASTM 52915 (paid), the only spec source. No other reference was checked in this survey, so none is listed |
| Test files | 14 public files read: 11 AMF test files from assimp (`test1` to `test9`, `test5a`, `test_with_mat`, licence NOASSERTION on GitHub) and Slic3r's FaceColors (AGPL-3.0), plus 2 empty stubs from mmalecot/file-format (Apache-2.0, refused as having no meshes). In `version-samples/amf/`, listed in SOURCES.tsv. No file from a real printing tool is in the set |
| Last swept | 2026-12-06 against `87928725` |

## Versions

The root is `<amf>` with a `unit` attribute. The version marker on the root is not checked against a file here, and the survey found no AMF reader with a version table.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| AMF 1.1 (2013) | `<amf unit="...">` root; version marker not verified | the version VERSIONS.md lists | 🟡 read: 12 of 14 public files give meshes (the 2 stubs are empty). Objects, volumes, colours at every level and constellations are proven on the assimp and Slic3r files; the curved-triangle form and textures are not |
| ISO/ASTM 52915 (AMF 1.2, 2016) | the later standard document, from memory; the file marker not checked | the later revision of the same format; the changes from 1.1 are not read here | ⬜ not read. No VERSIONS.md row yet; no 1.2 file in the set |

## Ledger

The parts follow the AMF structure as its specification names them. Element names are from the standard as recalled and are checked on the public files; the spec is paid, so each must be checked against it before it is built on.

### Container and root

Code: `web/packages/amf/src/read.ts` (`parseAmf`)

- [ ] 🟡 **ZIP container** — all — Rodeo: reads — a zip is opened with `zip.ts` and its first `.amf` entry read (a zip with none is refused). Checked on a stored (uncompressed) zip built in the check; a deflated zip goes through `zip.ts`'s inflate, not checked on an AMF. A plain XML file is also read
- [ ] 🟡 **`amf` root with `unit`** — all — Rodeo: reads — `millimeter` (the default), `inch`, `feet` (and `foot`), `meter`, `micron` and `centimeter` give millimetres per unit as the frame; an unknown unit is read as millimetres with a warning. Checked: inch gives 25.4 (on test_with_mat.amf, read as inch); micron 0.001. The coordinates are kept in the file's unit, not scaled. `centimeter` is from memory of the standard
- [ ] ⬜ **`amf` root `version` and `xmlns` marker** — 1.1 on — Rodeo: — — not read; no sample checks the marker

### Metadata

Code: `web/packages/amf/src/read.ts` (`nameOf`)

- [ ] 🟡 **`metadata` with `type` and value** — all — Rodeo: reads — only `type="name"` is read (as a part's name); `author`, `description`, `date`, `version`, `copyright`, `license` and the others are not kept (no field holds them in the reader's result)
- [ ] 🟡 **`metadata` on an object or volume** — all — Rodeo: reads — a `name` on an object names its parts (or a volume's name names the volume's); the group of an object's parts is its name when the file holds more than one object

### Material and colour

Code: `web/packages/amf/src/read.ts` (`colourOf`, `meanOf`, the precedence in `emitObject`)

- [ ] 🟡 **`material` with `id`** — all — Rodeo: reads — a material's colour, through a volume's `materialid`; its name metadata is not used; a `composite` material is not read
- [ ] 🟡 **`color` with `r`, `g`, `b`, `a` (0 to 1)** — all — Rodeo: reads — the child elements `r`, `g`, `b` and `a` (alpha 1 when absent; below 1 it is the part's opacity). Read at four levels, the most specific wins: a triangle's `color` child, the mean of the vertex colours of its corners, a volume's `color`, its material's colour, the object's `color`. Checked: each level in turn (yellow, mean 1/3, 0.4, 0.2, 0.9). Vertex colours are averaged per triangle, not interpolated across it
- [ ] ⬜ **`texture` with `id`, `width`, `height`, `depth`, `type`, `tiled`** — all — Rodeo: — — not read; a file that has them is read as coloured, with a warning only where a `texmap` is given
- [ ] 🟠 **Texture coordinates on triangles (`texmap` per triangle)** — all — Rodeo: — — found and counted: the file's triangles with a `texmap` are named in a warning ("textures are not read"); the triangles keep their colour
- [ ] ⬜ **`composite` material (a mix of two materials)** — all — Rodeo: — — not read

### Object and mesh

Code: `web/packages/amf/src/read.ts` (`readObject`, `readVolume`)

- [ ] 🟡 **`object` with `id`** — all — Rodeo: reads — every object is read; an object that a constellation places is not printed on its own (the placement rule is from the assimp test files' counts; see Open questions)
- [ ] 🟡 **`mesh` with `vertices` and `volume`** — all — Rodeo: reads — the vertex list and each volume's triangles; a volume's triangles are read in their order, and the mesh's volumes are its parts
- [ ] 🟡 **`vertices` with `vertex` and `coordinates` (`x`, `y`, `z`)** — all — Rodeo: reads — the coordinates as child elements (the standard's form; checked on every sample). Attribute forms are not read; a vertex with a missing coordinate is NaN and its triangles are skipped
- [ ] 🟡 **`volume` with `materialid` and optional `color`** — all — Rodeo: reads — the material and colour as described above; a volume's `metadata` name names its part
- [ ] 🟡 **`triangle` with `v1`, `v2`, `v3`** — all — Rodeo: reads — three vertex indices, bad ones (out of range, not a number) skipped and counted as `bad face`. The corners are kept in the file's order, as the standard's counter-clockwise outward winding (not checked here against a printed model)
- [ ] 🟠 **Triangle normals (`normal` per triangle)** — all — Rodeo: — — not read; the faces are flat and their normals come from their corners
- [ ] 🟠 **Curved triangles (edge normals, `edge` children)** — 1.1 on — Rodeo: — — a triangle with `edge` children is read as a flat triangle and counted: the warning says how many are read flat. The curve between the vertices is not drawn
- [ ] 🟡 **`object` placed by a `constellation` instead of its own `mesh`** — all — Rodeo: reads — a constellation's instances are placed copies of an object (or of a constellation); the object is not also printed alone when a constellation places it

### Constellation

Code: `web/packages/amf/src/read.ts` (`placement`, `emitRef`)

- [ ] 🟡 **`constellation` with `id` and `instance`** — all — Rodeo: reads — the constellation's instances, each placed copy of its object. Checked on assimp's test8 (two instances, 16 triangles) and test9 (a constellation of constellations: 2 × 6 × 8 = 96 triangles, which matches the file)
- [ ] 🟡 **`instance` with `objectid`, `deltax`, `deltay`, `deltaz`, `rx`, `ry`, `rz`, `scale`** — all — Rodeo: reads — `objectid` as an attribute; the move and rotations in degrees, the rotation about x first, then y, then z (from memory, checked on a quarter turn about x). `scale` is not read
- [ ] 🟡 **`constellation` nesting** — all — Rodeo: reads — a constellation may place another constellation; the placements compose (test9); a depth limit of 16 counts a deeper nest as skipped

### Texture files and archive

Code: `web/packages/amf/src/read.ts` (`parseAmf`)

- [ ] ⬜ **Texture image files in the zip (PNG, JPEG)** — all — Rodeo: — — not read: the zip's other entries are ignored
- [ ] 🟡 **Units frame** — all — Rodeo: reads — the root's `unit` is the frame's millimetres per unit and z is up (`yUp` false), as the import expects; a file with no unit is millimetres

## Open questions

- Reader fixes (2026-12-09, with the Rust port): a unit is looked up among the units' own keys (`Object.hasOwn`), so a unit named `constructor` is the unknown-unit warning, not Object's constructor; a constellation that places itself again, directly or through others, is skipped as `constellation loops` instead of being copied 16 levels deep. A constellation graph that shares instances without looping can still multiply its copies: it is cut only by depth.
- The ISO/ASTM 52915 text was not reached (paid), so element names, the unit list (in particular `centimeter`), the rotation order of `rx`, `ry`, `rz`, and the curved triangle format are from memory of the AMF standard, and each is checked on the public files only where a line above says so.
- The placement rule (an object a constellation places is not printed on its own) is read from assimp's test8 and test9 counts: test8 gives 16 triangles (two copies of an 8-triangle object) and no 24, so the original is not printed. The standard's wording is not read here.
- Whether 1.1 (ASTM F2915, 2013) and ISO/ASTM 52915 (AMF 1.2, 2016) differ in the mesh is not confirmed here; VERSIONS.md lists only 1.1.
- Vertex colours: the reader averages a triangle's vertex colours. The standard may interpolate them across the triangle; the averaged colour is an approximation.
- Textures: the `texture` element's form (an inline image, or a path to a file in the zip) and the `texmap` triangle form are not confirmed, since no sample has them.
- No AMF file from a printing program is in the set, so a real slicer's output has not been read.

## Next

1. Get the ISO/ASTM 52915 text (paid, or a copy the user has) and check the element names, the unit list and the rotation order above before anything else is built on them (lines `amf root with unit`, `instance`).
2. Read `texture` and `texmap` once a sample that has them is in the set; the textured parts' uv goes to the same `MeshPart.uvs` the VRML reader uses (line `Texture coordinates on triangles`).
3. Read the curved triangles' edge normals and draw the curve (line `Curved triangles`), with a sample that has them.
4. Check a deflated zipped AMF (made with a real archiver) through `zip.ts` (line `ZIP container`).
5. Read the instance `scale` if the standard has it (line `instance`).
