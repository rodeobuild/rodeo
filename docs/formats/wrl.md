# VRML and X3D (.wrl, .x3d, .x3dv, .x3db)

VRML (Virtual Reality Modeling Language) and its successor X3D are scene-graph formats for 3D on the web and in engineering: a tree of nodes for shapes, transforms, materials, textures, lights, sensors and animation, linked by routes. VRML 1.0 (1994) is a text format with separators; VRML97 (ISO/IEC 14772) is a text format with fields, prototypes and routes; X3D (ISO/IEC 19775, with the encodings in ISO/IEC 19776) is the later standard, in three encodings: XML (`.x3d`), a classic VRML-like text (`.x3dv`) and binary (`.x3db`). The Web3D Consortium maintains the specifications, free to read. Rodeo reads the mesh side of all three text forms (VRML 1.0, VRML97 and X3D classic and XML), gzipped or not, through `parseVrml`; the scene's animation, sensors and scripts are passed over, and X3D binary is refused.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.wrl` (VRML 1.0 and 97), `.x3d` (X3D XML), `.x3dv` (X3D classic text), `.x3db` (X3D binary, refused); `.wrl.gz`, `.x3dz` and `.x3d.gz` are common, the spec itself has no compression |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#vrml-and-x3d-wrl-x3d) has the four rows (VRML 1.0, VRML 97, X3D 3.x, X3D 4.0) |
| Byte notes | the text grammar is read from the files (tokens, fields, DEF and USE); the specifications at web3d.org are the reference, and X3D binary has no reader here |
| Rodeo code | `web/src/import/vrml.ts` (the reader: `parseVrml`, which takes VRML 1.0, VRML97 and X3D text, X3D XML and gzip); imported by File › Import › Import VRML or X3D… and a drop (`web/src/app/meshImport.ts`, format `wrl`), and converted (`web/src/convert/read.ts`) |
| Checks | `web/src/import/vrml.check.ts`: 34 checks on scenes built in code (a Transform, a DEF'd shape under USE, a rotation, colour per face and per vertex, Box, Sphere, Cylinder and Cone volumes, an Extrusion with caps, X3D XML equal to classic text, a UNIT, VRML 1.0 Separator, gzip, PixelTexture and a URL texture, PROTO, Switch, Inline, and the refusals). With `WRL_SAMPLES=<folder>` it prints one row per file |
| References | Web3D Consortium specifications for VRML97 (ISO/IEC 14772-1), X3D (ISO/IEC 19775) and its encodings (ISO/IEC 19776). Open source from the survey: create3000/x_ite (MIT, JavaScript, a browser reader for VRML97 and X3D, the most useful to learn from), x3dom/x3dom (licence NOASSERTION: facts only), bartmcleod/VrmlParser (no licence: a PEG grammar, facts only), kerrambit/vrmlx (GPL-3.0: facts only), usnistgov/STP2X3D (licence NOASSERTION; STEP to X3D) |
| Test files | 36 public files read: 13 VRML 1.0 scenes from the Coin 3D project (BSD-3-Clause), 3 VRML97 and 5 X3D from assimp's test models (licence NOASSERTION on GitHub), 15 X3D scenes from castle-engine's demo models (licence not confirmed), 3 empty stubs from mmalecot/file-format. All are in `/Users/cal/Desktop/openvwx-scratch/version-samples/wrl/`, listed in SOURCES.tsv. Blender's X3D importer is not in the Blender install here, so there is no second reader to compare with |
| Last swept | 2026-12-06 against `87928725` |

## Versions

Each file names its version in the first line (VRML) or the root element (X3D). VRML 1.0 is `#VRML V1.0 ascii`; VRML97 is `#VRML V2.0 utf8`. X3D's XML root is `<X3D profile="..." version="...">`, and classic X3D text starts `#X3D V3.x utf8`. The `version` value is read from the root, not checked against the specification.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| VRML 1.0 (1994) | `#VRML V1.0 ascii` | Separator-based scene graph, Coordinate3, Texture2, Material binding; no routes, no prototypes | 🟡 read: 9 of 13 Coin scenes give faces (the 4 others hold only text, lines, points or an Inline and are refused as having no meshes). Separator state, Transform and face sets are proven; FaceSet, MatrixTransform and the Texture2Transform are not checked on a file |
| VRML97 (2.0, ISO/IEC 14772, 1997) | `#VRML V2.0 utf8` | a new graph with fields, events, ROUTE, PROTO and EXTERNPROTO, sensors and interpolators; nodes like IndexedFaceSet take `coord` and `normal` fields | 🟡 read: 3 of 3 assimp scenes (a Blender export, a 3ds Max export of 33,993 lines, an X3D-to-VRML97 translation). PROTO bodies are passed over, ROUTE dropped |
| X3D 3.x (2004 on) | `<X3D version="3.x">` or `#X3D V3.x utf8` | the X3D components and profiles on the VRML97 base; XML encoding added | 🟡 read: 20 of 25 X3D files give faces (XML and classic). X3D 3.0 to 3.3 scenes in castle-engine's set: Extrusion, ElevationGrid with colour, DEF and USE in both encodings, PROTO instances counted. X3D binary refused |
| X3D 4.0 (2023) | `<X3D version="4.0">` | the later X3D standard: the same encodings and components, with later additions | ⬜ not read: no 4.0 file in the set. The `UNIT` statement (length, factor to metres) is read as the specification has it, from memory |

## Ledger

The parts are VRML and X3D's node kinds and file structure as the standards name them. Node names are from the specifications as recalled, checked where a file shows them.

### File structure and encoding

Code: `web/src/import/vrml.ts` (the tokenizer, `ClassicReader`, `nodeFromXml`, `parseVrml`)

- [x] ✅ **Comments (`#` to end of line)** — all — Rodeo: reads — skipped by the tokenizer; every sample's header comments read
- [x] ✅ **gzip compression** — all — Rodeo: reads — the header's optional fields (name, comment, extra, header CRC) are skipped and the deflate body inflated behind a zlib wrapper; `.x3dz` and `.x3d.gz` of castle-engine read, and a gzip built in the check reads like its plain file. The trailer's CRC and length are not checked
- [ ] 🟡 **Header line** — all — Rodeo: reads — `#VRML V1.0 ascii`, `#VRML V2.0 utf8` and `#X3D` classic are detected by their first line; the XML root `<X3D>` by its tag. An `X3DB` magic or a NUL in the first 64 bytes is refused as binary. Not confirmed against an X3D 4.0 file
- [ ] 🟡 **X3D XML encoding (`.x3d`)** — X3D 3.x and 4.0 — Rodeo: reads — attributes become fields (numbers, booleans, quoted strings), child elements the field named by `containerField` or by the element's place (Shape's geometry and appearance, Appearance's material and texture, a geometry's coord, color and texCoord), `DEF` and `USE` as attributes. The DOCTYPE is skipped. The `head` and `unit` elements are read; `ProtoDeclare` is skipped
- [ ] 🟡 **X3D classic encoding (`.x3dv`)** — X3D 3.x and 4.0 — Rodeo: reads — the VRML97 grammar with X3D's `PROFILE`, `COMPONENT`, `META`, `UNIT` and `EXPORT`/`IMPORT` statements read or passed over
- [ ] ⬜ **X3D binary encoding (`.x3db`)** — X3D 3.x and 4.0 — Rodeo: — — refused with a message saying so; no open reader in the survey, and no sample here
- [ ] 🟡 **`DEF` and `USE` node names** — all — Rodeo: reads — a USE returns the same node, so each use is placed again under its own transform (checked: one Box used three times, 36 triangles). DEF names are one table for the whole file, the last definition of a name winning; the spec's scoping per PROTO body is not kept (castle-engine's tricky_def_use files test it)
- [ ] 🟡 **Field types (`SFBool`, `SFColor`, `MFVec3f`, `SFNode`, `MFNode`, `SFRotation`, and the rest)** — VRML97 — Rodeo: reads — the reader does not use the declared types: a run of numbers is the field's value (one number, or three for a vector, by the length of the run), a run of strings its strings, a node or a list of nodes its nodes. This works because a field never follows a number directly; the types are not checked

### Geometry nodes

Code: `web/src/import/vrml.ts` (`meshGeometry`, `boxGeo`, `sphereGeo`, `cylinderGeo`, `coneGeo`, `elevationGeo`, `extrusionGeo`)

- [ ] 🟡 **`IndexedFaceSet`** — all — Rodeo: reads — faces from `coord`, `coordIndex` (`-1` ends a face), `ccw` (a clockwise face is reversed), `colorPerVertex` with `colorIndex`, `texCoord` with `texCoordIndex`. Checked: a face under a translation, colour per face (two parts, red and green) and per vertex (averaged). Not read: `normal`, `normalIndex`, `creaseAngle`, `convex`, `solid`; per-vertex colour becomes a face's mean colour, not an interpolated one
- [ ] 🟠 **`IndexedLineSet` and `PointSet`** — all — Rodeo: — — found and counted under `skipped` (`IndexedLineSet`, `PointSet`); no lines or points are drawn. The file's tree could carry them as `MeshTree` lines and points, not done
- [ ] 🟡 **`Coordinate`, `Normal` (VRML97), `TextureCoordinate` (VRML97), `Coordinate3`, `TextureCoordinate2`, `Normal` (VRML 1.0)** — all — Rodeo: reads — the point lists the face nodes index into, and the texture coordinates; the normal lists are not read (the faces are flat)
- [ ] 🟡 **Primitives: `Box`, `Sphere`, `Cylinder`, `Cone`** — all — Rodeo: reads — tessellated: a Box as twelve triangles (`size`), a Sphere of 24 segments and 12 rings, Cylinder and Cone of 24 segments (`side`, `top`, `bottom`, and the VRML 1.0 `parts`). Checked: Box volume 8, Sphere 4.07 (against 4.19), Cylinder 6.21, Cone 2.07. The tessellation is ours, not the specification's surface
- [ ] 🟡 **`Extrusion`** — VRML97 — Rodeo: reads — `crossSection`, `spine`, `scale`, `orientation`, `beginCap`, `endCap`; sides and caps as triangles, the cap fan assumes a convex section. Checked: default square volume 4, scale 2 2 volume 16. Not read: `ccw` (winding is worked out from the sides), `convex`, `creaseAngle`; the spine's turn at a bend is the average of its two segments, not the specification's frame
- [ ] 🟡 **`ElevationGrid`** — all — Rodeo: reads — `xDimension`, `zDimension`, `xSpacing`, `zSpacing`, `height` (x varies fastest), `color` per vertex or per cell, `ccw`. Read on castle-engine's elevation-grid scene (8,192 triangles in 162 parts after grouping shades to 1/32)
- [ ] 🟠 **`Text` and `FontStyle` (VRML 1.0 `AsciiText`)** — all — Rodeo: — — found and counted under `skipped` (`Text`, `AsciiText`); no glyphs are drawn
- [ ] 🟡 **X3D geometry: `IndexedTriangleSet`, `TriangleSet`, `IndexedQuadSet`, `QuadSet`, `TriangleStripSet`, `TriangleFanSet`, `IndexedTriangleStripSet`, `IndexedTriangleFanSet`** — X3D 3.x on — Rodeo: reads — strips alternate their winding and fans start at the first point; the counts of TriangleStripSet and TriangleFanSet cut the points in order. Read on castle-engine's sets; strips and fans not checked against a reference. Colour and texture indexes beside an indexed triangle set are not read (its points' own index is used)
- [ ] 🟡 **X3D `Shape` with `geometry` and `appearance`** — all — Rodeo: reads — the geometry is the first geometry child; a Shape with no geometry is left out silently

### Appearance

Code: `web/src/import/vrml.ts` (`lookOf`, `look1`, `Build.texture`, `encodePng`)

- [ ] 🟡 **`Appearance` with `material` and `texture`** — VRML97 — Rodeo: reads — the material's colour and transparency and the texture of the Shape it belongs to; VRML 1.0 state (the current material and texture of a Separator) is carried through the walk
- [ ] 🟡 **`Material` (`diffuseColor`, `specularColor`, `emissiveColor`, `ambientIntensity`, `shininess`, `transparency`)** — all — Rodeo: reads — `diffuseColor` (default 0.8 grey) and `transparency` (opacity 1 minus it); the other fields are not read
- [ ] 🟡 **`MaterialBinding` (VRML 1.0) and `NormalBinding`** — VRML 1.0 — Rodeo: reads — `OVERALL` and `DEFAULT` give the first colour to the shape, `PER_PART`, `PER_FACE` (and their indexed forms) a colour per face through `materialIndex`, `PER_VERTEX` the mean of the corners' colours. `NormalBinding` is passed over
- [ ] 🟡 **`ImageTexture` (`url`, `repeatS`, `repeatT`)** — all — Rodeo: reads — only an image inside the file (a `data:image/png` or `data:image/jpeg` URL, base64) is read, and its faces take their `texCoord`. A URL to a file beside the scene is not read: the faces are left plain and a warning names it. `repeatS` and `repeatT` are not read. VRML 1.0 `Texture2`'s `filename` takes the same path
- [ ] 🟡 **`TextureTransform` (VRML97) and `Texture2Transform` (VRML 1.0)** — all — Rodeo: reads — centre, scale, rotation and translation applied to each (u, v) as the specification composes them (from memory, not checked against a picture)
- [ ] ⬜ **`MovieTexture`** — VRML97 — Rodeo: — — not read; a Shape with one is drawn plain with a warning
- [ ] 🟡 **`PixelTexture`** — VRML97 — Rodeo: reads — `image` (width, height, components 1 to 4, packed pixel values) written as an 8-bit PNG texture. Checked: a 2 by 1 RGB image gives a PNG with its (u, v) per corner
- [ ] ⬜ **X3D `PhysicalMaterial`, `UnlitMaterial`, `MultiTexture`** — X3D 3.x on — Rodeo: — — not read: a Shape with a PhysicalMaterial or UnlitMaterial is drawn with the default colour

### Transforms, grouping and VRML 1.0 state

Code: `web/src/import/vrml.ts` (`composeM`, `walk`, `walk1`)

- [ ] 🟡 **`Transform` (`translation`, `rotation`, `scale`, `scaleOrientation`, `center`)** — VRML97 — Rodeo: reads — composed as T · C · R · SR · S · SR⁻¹ · C⁻¹ with each field's default. Checked: a translation, a quarter turn about z, a DEF'd transform under USE. `center` and `scaleOrientation` are not checked by a case
- [ ] 🟡 **`Group`, `Collision`, `Anchor`, `Billboard`, `LOD`, `Switch`** — all — Rodeo: reads — children walked in order; `Switch` draws its `whichChoice` child (checked: the second of two); `LOD` draws its first level; `Collision`'s `proxy` is not drawn. `Billboard` is walked as a group: it is not turned to face the viewer
- [ ] 🟡 **VRML 1.0 `Separator`, `Translation`, `Rotation`, `Scale`, `Transform`, `MatrixTransform`** — VRML 1.0 — Rodeo: reads — a Separator keeps the state its children change and drops it after (checked: a translation inside a Separator places its face set); `MatrixTransform` takes its sixteen numbers transposed (the row-vector form); the 1.0 transforms applied in order. Not checked on a file for MatrixTransform
- [ ] 🟠 **`Inline` (`url`, `load`) and VRML 1.0 `WWWInline`** — all — Rodeo: — — found and counted under `skipped` (`Inline`), with a warning that names the URL: the other file is not read. The import could read a sibling file
- [ ] 🟡 **`Shape` with `appearance` and `geometry`** — all — Rodeo: reads — the link of geometry and look; a Shape's part is named by its DEF, else the nearest DEF above it
- [ ] 🟠 **`ShapeHints` (VRML 1.0)** — VRML 1.0 — Rodeo: — — passed over silently; `vertexOrdering` and `shapeType` are not applied, so a file that marks its faces clockwise would come in inside out (the reader assumes counter-clockwise)

### Lights, cameras and environment

Code: none (passed over)

- [ ] 🟠 **`DirectionalLight`, `PointLight`, `SpotLight`** — all — Rodeo: — — found and passed over (no count, the walk knows them); no light is made
- [ ] 🟠 **`Viewpoint`, `OrthographicCamera`, `PerspectiveCamera`** — all — Rodeo: — — found and passed over; the view the file opens on is not read
- [ ] 🟠 **`NavigationInfo`, `Background`, `Fog`, `WorldInfo`** — all — Rodeo: — — found and passed over

### Animation, interaction and programming

Code: `web/src/import/vrml.ts` (`ClassicReader.body`, `skipProto`; the walk's `SILENT` list)

- [ ] 🟠 **`TimeSensor` and the interpolators (`PositionInterpolator`, `OrientationInterpolator`, `ScalarInterpolator`, `ColorInterpolator`, `CoordinateInterpolator`, `NormalInterpolator`)** — VRML97 — Rodeo: — — found and passed over (a suffix test on the name): a static model is drawn in its rest pose
- [ ] 🟠 **Sensors (`TouchSensor`, `PlaneSensor`, `SphereSensor`, `CylinderSensor`, `ProximitySensor`, `VisibilitySensor`)** — VRML97 — Rodeo: — — found and passed over
- [ ] 🟠 **`ROUTE` (`ROUTE a.out TO b.in`)** — VRML97 — Rodeo: — — found and dropped (its line is skipped); no animation runs
- [ ] 🟠 **`PROTO` and `EXTERNPROTO` (interface block and URL list)** — VRML97 — Rodeo: — — a PROTO's definition is skipped and each instance is counted under `skipped` by its name; the body is not expanded, so an instance's geometry is not drawn. An EXTERNPROTO's URL is not fetched
- [ ] 🟠 **`IS` connections inside a PROTO** — VRML97 — Rodeo: — — skipped with its PROTO body
- [ ] 🟠 **`Script` (URL or inline code)** — VRML97 — Rodeo: — — found and passed over; never run
- [ ] 🟠 **`AudioClip`, `Sound`, `MovieTexture` timing** — VRML97 — Rodeo: — — found and passed over

## Open questions

- The VRML97 and X3D node names and field names above are from the specifications as recalled, and most are now shown by files (the assimp, Coin and castle-engine sets). The spec text was not re-read here.
- `x3db` has no open reader in the survey and no sample here; its binary layout is not confirmed.
- No X3D 4.0 file is in the set, so the 4.0 additions (and the `UNIT` statement's category and factor, read as the specification defines a conversion factor to metres) are not confirmed on a file.
- Blender's X3D importer is not in the Blender install here (no `io_scene_x3d` module), so the reader has no second implementation to compare with on the samples.
- The Extrusion's section frame at a bend is the average of the two segments, not the specification's rotation-minimising frame; a file with a sharp bent spine would differ.
- Part grouping: per-vertex colours become a face's mean, so a coloured mesh can have one part per shade (grouped to 1/32).
- The castle-engine demo files' licence is not confirmed on GitHub (the repository field read as Apache-2.0 on one query and as none on another); they are kept outside the repo.

## Next

1. Read an X3D 4.0 file (for example from the Web3D examples), and check the `UNIT` statement and the 4.0 additions (line `X3D 4.0`).
2. Honour `ShapeHints` `vertexOrdering` and `solid`, so a clockwise file is not drawn inside out (line `ShapeHints`).
3. Carry `IndexedLineSet` and `PointSet` as the tree's lines and points, not as skipped counts (line `IndexedLineSet and PointSet`).
4. Read a sibling file for `Inline` and `ImageTexture`: pass the files picked or dropped with the `.wrl` in, as the OBJ import does (`MeshAlso.siblings` in `meshImport.ts`) (lines `Inline`, `ImageTexture`).
5. Expand a PROTO instance's body by its default field values (line `PROTO and EXTERNPROTO`), so the geometry inside a prototype is drawn.
6. Read `.x3db` once a sample and the binary layout are in hand (line `X3D binary encoding`).
