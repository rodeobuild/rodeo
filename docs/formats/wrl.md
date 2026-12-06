# VRML and X3D (.wrl, .x3d, .x3dv, .x3db)

VRML (Virtual Reality Modeling Language) and its successor X3D are scene-graph formats for 3D on the web and in engineering: a tree of nodes for shapes, transforms, materials, textures, lights, sensors and animation, linked by routes. VRML 1.0 (1994) is a text format with separators; VRML97 (ISO/IEC 14772) is a text format with fields, prototypes and routes; X3D (ISO/IEC 19775, with the encodings in ISO/IEC 19776) is the later standard, in three encodings: XML (`.x3d`), a classic VRML-like text (`.x3dv`) and binary (`.x3db`). The Web3D Consortium maintains the specifications, free to read. Rodeo has no VRML or X3D reader or writer.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.wrl` (VRML 1.0 and 97), `.x3d` (X3D XML), `.x3dv` (X3D classic text), `.x3db` (X3D binary); `.wrl.gz` and gzipped X3D are common, the spec itself has no compression |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#vrml-and-x3d-wrl-x3d) has the four rows (VRML 1.0, VRML 97, X3D 3.x, X3D 4.0) |
| Byte notes | none yet. The specifications at web3d.org are the source |
| Rodeo code | none yet. `web/src/import/mesh.ts` reads OBJ, glTF, 3DS and STL, and says so in its header; VRML and X3D are not among them |
| Checks | none yet |
| References | Web3D Consortium specifications for VRML97 (ISO/IEC 14772-1), X3D (ISO/IEC 19775) and its encodings (ISO/IEC 19776). Open source from the survey: create3000/x_ite (MIT, JavaScript, a browser reader for VRML97 and X3D, the most useful to learn from), x3dom/x3dom (licence NOASSERTION: facts only), bartmcleod/VrmlParser (no licence: a PEG grammar, facts only), kerrambit/vrmlx (GPL-3.0: facts only), usnistgov/STP2X3D (licence NOASSERTION; STEP to X3D) |
| Test files | none checked yet. The x_ite and x3dom projects ship example scenes; check each licence before use |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

Each file names its version in the first line (VRML) or the root element (X3D). VRML 1.0 is `#VRML V1.0 ascii`; VRML97 is `#VRML V2.0 utf8`. X3D's XML root is `<X3D profile="..." version="...">`, and classic X3D text starts `#X3D V3.x utf8`, from memory; check the specification.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| VRML 1.0 (1994) | `#VRML V1.0 ascii` | Separator-based scene graph, Coordinate3, Texture2, Material binding; no routes, no prototypes | ⬜ not read |
| VRML97 (2.0, ISO/IEC 14772, 1997) | `#VRML V2.0 utf8` | a new graph with fields, events, ROUTE, PROTO and EXTERNPROTO, sensors and interpolators; nodes like IndexedFaceSet take `coord` and `normal` fields | ⬜ not read |
| X3D 3.x (2004 on) | `<X3D version="3.x">` or `#X3D V3.x utf8` | the X3D components and profiles on the VRML97 base; XML encoding added | ⬜ not read |
| X3D 4.0 (2023) | `<X3D version="4.0">` | the later X3D standard: the same encodings and components, with later additions | ⬜ not read |

## Ledger

The parts are VRML and X3D's node kinds and file structure as the standards name them. Node names are from the specifications as recalled, not re-read here.

### File structure and encoding

Code: none yet

- [ ] ⬜ **Header line** — all — Rodeo: — — `#VRML V1.0 ascii`, `#VRML V2.0 utf8`, or `#X3D V3.x utf8` in classic text; the XML root for `.x3d`
- [ ] ⬜ **Comments (`#` to end of line)** — VRML97 — Rodeo: — — ignored by the grammar
- [ ] ⬜ **gzip compression** — all — Rodeo: — — `.wrl.gz` and `.x3d.gz` are common; the spec has no compression, so a reader unzips first
- [ ] ⬜ **X3D XML encoding (`.x3d`)** — X3D 3.x and 4.0 — Rodeo: — — the scene as XML elements, with attributes for fields and `DEF`/`USE` ids; a DOM reader does it
- [ ] ⬜ **X3D classic encoding (`.x3dv`)** — X3D 3.x and 4.0 — Rodeo: — — VRML97-like text with X3D's component names
- [ ] ⬜ **X3D binary encoding (`.x3db`)** — X3D 3.x and 4.0 — Rodeo: — — the scene in a binary form (ISO/IEC 19776 binary encoding); no open reader in the survey
- [ ] ⬜ **`DEF` and `USE` node names** — all — Rodeo: — — a named node, and a reference that reuses it (instancing)
- [ ] ⬜ **Field types (`SFBool`, `SFColor`, `MFVec3f`, `SFNode`, `MFNode`, `SFRotation`, and the rest)** — VRML97 — Rodeo: — — typed values; `SF` is a single value, `MF` a list

### Geometry nodes

Code: none yet

- [ ] ⬜ **`IndexedFaceSet`** — all — Rodeo: — — faces from `coord` (points), `coordIndex` (corner indexes, `-1` ends a face), `normal`, `texCoord`, `normalIndex`, `texCoordIndex`, `creaseAngle`, `ccw`, `convex`, `solid`; the main mesh node
- [ ] ⬜ **`IndexedLineSet` and `PointSet`** — all — Rodeo: — — polylines and points from `coord` and `coordIndex`; no faces
- [ ] ⬜ **`Coordinate`, `Normal`, `TextureCoordinate` (VRML97), `Coordinate3`, `Normal` (VRML 1.0)** — all — Rodeo: — — the point, normal and texture lists the face nodes index into
- [ ] ⬜ **Primitives: `Box`, `Sphere`, `Cylinder`, `Cone`** — all — Rodeo: — — parametric shapes by size and radius, no points in the file
- [ ] ⬜ **`Extrusion`** — VRML97 — Rodeo: — — a 2D cross-section swept along a spine, with scale and orientation per point
- [ ] ⬜ **`ElevationGrid`** — all — Rodeo: — — a height field: `xDimension`, `zDimension`, `xSpacing`, `zSpacing` and `height` values
- [ ] ⬜ **`Text` and `FontStyle` (VRML 1.0 `AsciiText`)** — all — Rodeo: — — text strings and their font; not drawn
- [ ] ⬜ **X3D geometry: `IndexedTriangleSet`, `TriangleSet`, `IndexedQuadSet`, `QuadSet`, `TriangleStripSet`, `TriangleFanSet`** — X3D 3.x on — Rodeo: — — the triangle and quad forms X3D adds, which read as faces without an index of `-1` ends
- [ ] ⬜ **X3D `Shape` with `geometry` and `appearance`** — all — Rodeo: — — a Shape holds one geometry and one appearance

### Appearance

Code: none yet

- [ ] ⬜ **`Appearance` with `material` and `texture`** — VRML97 — Rodeo: — — the surface look a `Shape` takes
- [ ] ⬜ **`Material` (`diffuseColor`, `specularColor`, `emissiveColor`, `ambientIntensity`, `shininess`, `transparency`)** — all — Rodeo: — — the colour and shine; VRML 1.0 has `Material` with `diffuseColor` as lists per face, bound by `MaterialBinding`
- [ ] ⬜ **`MaterialBinding` (VRML 1.0) and `NormalBinding`** — VRML 1.0 — Rodeo: — — whether the material and normals are per face, per vertex or the whole shape
- [ ] ⬜ **`ImageTexture` (`url`, `repeatS`, `repeatT`)** — all — Rodeo: — — an image file on a surface, with the `TexCoordinate` list of the geometry; VRML 1.0 uses `Texture2`
- [ ] ⬜ **`TextureTransform` (VRML97) and `Texture2Transform` (VRML 1.0)** — all — Rodeo: — — scale, rotation and translation of the texture's coordinates
- [ ] ⬜ **`MovieTexture`, `PixelTexture`** — VRML97 — Rodeo: — — a video or a raw image as a texture; not read
- [ ] ⬜ **X3D `PhysicalMaterial`, `UnlitMaterial`, `MultiTexture`** — X3D 3.x on — Rodeo: — — the newer material and texture nodes of X3D; not read

### Transforms, grouping and VRML 1.0 state

Code: none yet

- [ ] ⬜ **`Transform` (`translation`, `rotation`, `scale`, `scaleOrientation`, `center`)** — VRML97 — Rodeo: — — places its children; the matrix is the composition of the fields in the spec's order
- [ ] ⬜ **`Group`, `Collision`, `Anchor`, `Billboard`, `LOD`, `Switch`** — all — Rodeo: — — grouping and choice nodes; `LOD` and `Switch` pick one child to draw
- [ ] ⬜ **VRML 1.0 `Separator`, `Translation`, `Rotation`, `Scale`, `Transform`** — VRML 1.0 — Rodeo: — — state push and pop with `Separator`; each transform as its own node
- [ ] ⬜ **`Inline` (`url`, `load`) and VRML 1.0 `WWWInline`** — all — Rodeo: — — an external file placed into the scene; the URL is resolved against the file's place
- [ ] ⬜ **`Shape` with `appearance` and `geometry`** — all — Rodeo: — — the link of geometry and look (listed above)
- [ ] ⬜ **`ShapeHints` (VRML 1.0)** — VRML 1.0 — Rodeo: — — `vertexOrdering`, `shapeType`, `creaseAngle` for the shapes that follow

### Lights, cameras and environment

Code: none yet

- [ ] ⬜ **`DirectionalLight`, `PointLight`, `SpotLight`** — all — Rodeo: — — lights with colour, intensity and position or direction; not drawn
- [ ] ⬜ **`Viewpoint`, `OrthographicCamera`, `PerspectiveCamera`** — all — Rodeo: — — the view the scene opens on (`Viewpoint`) and the camera nodes of VRML 1.0
- [ ] ⬜ **`NavigationInfo`, `Background`, `Fog`, `WorldInfo`** — all — Rodeo: — — navigation, sky, fog and the file's title and information; not read

### Animation, interaction and programming

Code: none yet

- [ ] ⬜ **`TimeSensor` and the interpolators (`PositionInterpolator`, `OrientationInterpolator`, `ScalarInterpolator`, `ColorInterpolator`, `CoordinateInterpolator`, `NormalInterpolator`)** — VRML97 — Rodeo: — — the animation: a clock and the keyed values it drives; not read
- [ ] ⬜ **Sensors (`TouchSensor`, `PlaneSensor`, `SphereSensor`, `CylinderSensor`, `ProximitySensor`, `VisibilitySensor`)** — VRML97 — Rodeo: — — input and trigger nodes; not read
- [ ] ⬜ **`ROUTE` (`ROUTE a.out TO b.in`)** — VRML97 — Rodeo: — — connects one node's output field to another's input
- [ ] ⬜ **`PROTO` and `EXTERNPROTO` (interface block and URL list)** — VRML97 — Rodeo: — — a user-defined node; the body is a scene that is instanced with its fields; `EXTERNPROTO` names the file it comes from
- [ ] ⬜ **`IS` connections inside a PROTO** — VRML97 — Rodeo: — — a PROTO's field wired to a node's field inside its body
- [ ] ⬜ **`Script` (URL or inline code)** — VRML97 — Rodeo: — — a script node with its language (ECMAScript or Java) and fields; never run by Rodeo
- [ ] ⬜ **`AudioClip`, `Sound`, `MovieTexture` timing** — VRML97 — Rodeo: — — sound and video timing; not read

## Open questions

- The VRML97 and X3D node tables above are from the specifications as recalled. The survey's readers are not checked node by node for coverage.
- `x3db` has no open reader in the survey; its binary layout is not confirmed here.
- VRML 1.0 has no open reader in the survey. The 1.0 node set is listed from memory.
- The `Extrusion` and `ElevationGrid` element sets were not checked against any file.

## Next

1. Read VRML97 `Shape` with `IndexedFaceSet`, `Coordinate`, `Transform` and `DEF`/`USE`, with the text parser's values, into `MeshPart` faces (lines `IndexedFaceSet`, `Coordinate`, `Transform`). This is the common case; the survey's x_ite (MIT) shows how a browser reads it.
2. Read `Material` and `ImageTexture` on those shapes so colour and texture come through (lines `Material`, `ImageTexture`).
3. Read `.x3d` XML with a DOM-free walker (lines `X3D XML encoding`, `IndexedTriangleSet`), since its node names match VRML97's.
4. Handle gzip (line `gzip compression`) before the text parse.
5. Read `Inline` and `Transform` chains as nested placements (lines `Inline`, `Transform`), and `ROUTE` and `PROTO` last (lines `ROUTE`, `PROTO and EXTERNPROTO`), since animation is not needed for a static model.
6. VRML 1.0 and `.x3db` come after the rest, with their own samples.
