# Sweet Home 3D (.sh3d, .sh3f, .sh3p, .sh3t)

Sweet Home 3D is eTeks' free home planner. A home file (`.sh3d`) is a ZIP archive: since version 5.3 its `Home.xml` entry holds the whole home as XML (levels, walls, rooms, furniture, doors and windows, lights, groups, labels and dimensions, in centimetres with y growing down the plan), and its `Home` entry holds the same home as a Java serialized object (magic `AC ED 00 05`). The models and textures sit beside them as numbered entries or folders (an OBJ with its `.mtl` and images, sometimes 3DS, Collada or a zip of one), and the catalogue icons are numbered PNG or JPEG entries. The XML is described by `SweetHome3D.dtd`, published by the program under the GPL. The libraries are ZIP-style archives too: `.sh3f` a furniture library, `.sh3t` a texture library and `.sh3p` a plugin (a stored ZIP of Java classes, properties and licence files). Only the home is read here.

| | |
|---|---|
| Kind | program |
| Extensions | `.sh3d` (read); `.sh3f`, `.sh3t`, `.sh3p` (refused with a message) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#sweet-home-3d): before 5.3 (refused), 5300 and 7400 (read in part) |
| Byte notes | the DTD: `SweetHome3D.dtd` (published, GPL); the serialized `Home` is not decoded (see Ledger) |
| Rodeo code | read: `web/src/import/sh3d.ts` (`readSh3d`), as **File › Import › Import Sweet Home 3D…**, File › Open, a drop and the converter (`.sh3f`, `.sh3t` and `.sh3p` drops are refused with their message). write: none |
| Checks | `web/src/import/sh3d.check.ts` (in-code homes, a zip writer, a plan PNG; `SH3D_SAMPLES` walks the public samples, `SH3D_PLAN_PNG` and `SH3D_PLAN_FILE` write a plan; the material checks (two OBJ materials in one model, colour wins over a child, an undeclared material, a texture child with its uvs), and the stair cut checks (a stair footprint of 0.95 m² in a 400 by 300 cm room gives a floor of 11.05 m², and a low stair cuts nothing); the built SketchUp-style Collada model (edge lines, inches, z up, a picture in a subfolder) gives 12 faces and one texture, where the HEAD reader gave 0 faces and 0 textures, and the subfolder case alone fails on HEAD too; the wall cut checks (built homes, each checked by the wall's volume after the cut and by where the jambs sit: a door, a window with wall parts, a pocket, both sides, two doors, a sloping wall, a cut-out shape, an arch outline, an SVG cut-out shape, a hidden level, a door 0.2 and 10 degrees off, a curved wall with a tangent door (volume against its footprint's sampled area, and a ray through the hole), a door off a curved wall) |
| References | `SweetHome3D.dtd` (Sweet Home 3D 2024, GPL-2.0 or later, eTeks): element and attribute names, copied from it by name only. Sweet Home 3D's source (GPL): `HomePieceOfFurniture3D` and `Room3D` read for the material and staircase rules, nothing copied. Collada and OBJ readers: `web/src/import/collada.ts`, `web/src/import/mesh.ts` |
| Test files | `openvwx-scratch/version-samples/sh3d/` (outside the repo): six example homes from sweethome3d.com/examples (`SweetHome3DExample2` to `7`, version 5300) and six community homes from sweethome3d.com/gallery (`AlpsHotel`, `Loft_Apartment`, `Modern_Flat`, `Modern_Office`, `Small-flat-35mq`, `bedroom`, version 7400), 125 MB in all. `pictures/Alps-Hotel-3.png` (a gallery plan) and `reference/SweetHome3D.dtd`. Each has a row in `openvwx-scratch/version-samples/SOURCES.tsv`. The material children and stair cut-outs are counted on these same twelve homes; the checks build their own homes |
| Last swept | 2026-12-08 against `cf9a069d` |

## Versions

The `version` attribute on the `home` element of `Home.xml` is the marker. Both versions read here write `Home.xml`. Pre-5.3 homes have none.

| Version | Marker in the file | What the reader meets | Ledger |
|---|---|---|---|
| 5.3 (Sweet Home 3D 5.3 to 6.x) | `<home version='5300'>` | 6 example homes (`SweetHome3DExample2` to `7`), with 0 to 6 levels each, OBJ models with `.mtl` and images, and the level `visible` attribute (Example6) | 🟡 read: the home's walls, rooms, levels, pieces, doors, lights and groups |
| 7.4 (Sweet Home 3D 7.x) | `<home version='7400'>` | 6 gallery homes: `pitch` on pieces (85 in AlpsHotel, Modern_Office, bedroom), `roll` (14), per-piece `color` and `material` children, `baseboard` elements (298 in AlpsHotel), a level `visible` attribute (AlpsHotel) and 22 Collada models in `bedroom`, read since this sweep (see Ledger) | 🟡 read: as 5.3, plus pitch, roll and piece colour. Collada models: 🟡 see Ledger |
| pre-5.3 (only the serialized `Home`) | no `Home.xml` entry | none in the samples | ⬜ no sample. Refused with the 5.3 message |

## Ledger

Counts are occurrences across the 12 homes in the samples, unless a file is named.

### Container and header

Code: `web/src/import/sh3d.ts` (`readSh3d`, `unzip` from `zip.ts`)

- [x] ✅ **ZIP container** — 5.3, 7.4 — Rodeo: reads — `unzip` (`zip.ts`) reads the central directory; the 12 homes are deflated, the `.sh3p` plugin stored
- [ ] 🟡 **`home` element attributes** — 5.3, 7.4 — Rodeo: reads `version` (marker only) and `wallHeight` (the default height of a wall with none) — `name`, `camera`, `selectedLevel`, `furnitureSortedProperty`, `furnitureDescendingSorted`, `basePlanLocked` are UI state, not read
- [ ] 🟡 **Text encoding** — 5.3, 7.4 — Rodeo: reads as UTF-8 — all 12 `Home.xml` files are UTF-8 with an XML declaration and no encoding name; no UTF-16 seen
- [ ] 🟠 **`Home`: the serialized Java object** — 5.3, 7.4 — Rodeo: — — begins `AC ED 00 05` (the Java serialization magic) in the two checked (Example2, Modern_Office; the other ten not looked at). Class names seen in both: `com.eteks.sweethome3d.model.Home`, `HomeDoorOrWindow`, `HomePieceOfFurniture`, `HomeFurnitureGroup`, `HomeLight`, `HomeMaterial`, `HomeEnvironment`, `HomeTexture`, `Room`, `Label`, `Sash`, `Camera`, `ObserverCamera`, `Compass`, `DimensionLine`, `DefaultPatternTexture`, and the home's own property keys (`com.eteks.sweethome3d.SweetHome3D.FrameX` and the like). Example2's is 13 KB, Modern_Office's 80 KB. Not decoded; a later round can read it for pre-5.3 homes
- [ ] ⬜ **Pre-5.3 home (`Home` only)** — before 5.3 — Rodeo: refuses — the message says it was saved by a Sweet Home 3D older than 5.3, and to open, save and import it again in a current one. Tested with a synthetic zip; no public pre-5.3 sample found yet

### Levels

Code: `web/src/import/sh3d.ts` (`levels`, `levelOf`, `ceilingOf`)

- [ ] 🟡 **`level`: id, name, elevation, floorThickness, height** — 5.3, 7.4 — Rodeo: reads — items sit at their level's elevation; a level's height defaults to the home's `wallHeight`; a room's ceiling sits under the level above's floor (its elevation less its floor thickness), else at the level's own height. `elevationIndex` is not read (levels are ordered by elevation)
- [ ] 🟡 **`level`: viewable, visible** — 5.3 (`visible` in Example6), 7.4 (`visible` in AlpsHotel) — Rodeo: reads — a level with either false is not drawn in 3D; Example6 hides 3 of its 6 levels, AlpsHotel 2 of 4. `viewable` is absent from every sample. The DTD gives both defaults true

### Walls

Code: `web/src/import/sh3d.ts` (wall loop)

- [ ] 🟡 **`wall`: xStart, yStart, xEnd, yEnd, thickness, height, heightAtEnd, level** — 5.3, 7.4 (515 walls in the 12 homes) — Rodeo: reads — a prism per wall, its thickness centred on its line, from the level's elevation up to `height`, sloping to `heightAtEnd`; a wall with no length is skipped and counted. Checked: a 500 cm wall gives 0 to 5000 mm by ±100 mm by 0 to 2500 mm; a wall sloping 250 to 100 cm gives tops 2500 and 1000 mm
- [ ] 🟡 **Walls cut by the doors and windows in them** — 5.3, 7.4 (all 214 drawn doors and windows cut a wall; 210 go through its whole thickness; 27 sit on hidden levels and cut nothing) — Rodeo: reads — a straight wall is cut into a grid of cells (its length, thickness and height, with the cut's edges and the points where a sloping top crosses a grid height), and each cell inside a cut is left out; each cell's faces are turned out one by one, and a face two solid cells share is not written, so a wall is one closed surface with no faces inside it (a first version wrote every cell's six faces, back to back inside the wall). The cut is the opening's footprint across the wall (its depth, both sides extended by two wall thicknesses when `wallCutOutOnBothSides`), and along it the opening's extent (the piece's width, `wallWidth` and `wallLeft`, or the cut-out shape's bounds), from the floor to the top of the opening (`wallHeight` and `wallTop`). Source: Sweet Home 3D's `Wall3D.createWallGeometries` (the footprint intersection, both-sides depth) and `createGeometriesSurroundingDoorOrWindow` (the opening's front area, its transform), `ModelManager.getFrontArea` (the cut-out shape's y flip), read in the keich/SweetHome3D mirror (GPL, not copied; written from the method). Checked by volume and by jamb positions in the built cases. Curved walls and cut-out outlines are the next two rows. Not done: openings not parallel to their wall (over half a degree, counted as skewed)
- [ ] 🟡 **`wall`: arcExtent** — 5.3, 7.4 — Rodeo: reads — the arc through the two ends with that sweep, in segments of 5°. Checked on a half circle (a 1000 mm bulge). Sign checked only by the bulge's size, not against a picture
- [ ] 🟡 **`wall`: leftSideColor, rightSideColor, topColor** — 5.3, 7.4 — Rodeo: reads — one colour per wall (left, else right, else top; else light grey). The top colour is not drawn on its own
- [ ] 🟡 **Walls cut by a door or window in a curved wall (`arcExtent`)** — 7.4 (Example7: its two openings in the level 1 curved wall, and the level 2 curved wall above it, which the level 1 door's top reaches; 34 of 34 drawn openings now cut a wall, 32 before) — Rodeo: reads — the arc is built as its 5° segments, closed, and turned outward (csg.ts), then each opening whose footprint meets its band is taken out in one csg.ts subtraction: the footprint is the opening's depth across the wall (both sides extended by two wall thicknesses when `wallCutOutOnBothSides`), its width along the piece, and its height from the floor, placed in the piece's own frame. A footprint that meets the band is found by sampling it. Source: Sweet Home 3D's `Wall3D.updateWallGeometry` intersects each wall's shape with the footprints, read in the keich/SweetHome3D mirror (GPL, not copied; written from the method). Checked: a quarter circle of radius 100 cm with a tangent door 60 by 30 cm removes its footprint's part of the band within 0.1 per cent (255,847 against 256,032 cm³); a ray through the hole's middle crosses no face, and the same ray through the whole wall crosses two; a door 1 m off the wall cuts nothing. Not done: a footprint that only grazes the band is cut by the csg subtraction as it is, not checked on a picture
- [ ] 🟡 **`doorOrWindow`: cutOutShape as an outline** — 5.3, 7.4 (11 doors and windows across the 12 homes: 7 rectangles in AlpsHotel, 1 arch in Modern_Flat (`Round door frame`, `M0,1 v-0.8 a0.5,0.2 0 1,1 1,0 v0.8 z`), 3 Blender grease-pencil SVG documents in Loft, Modern_Office and Modern_Flat) — Rodeo: reads — a rectangle path is its box; any other path is read as a polygon (M, L, H, V, Z and C, S, Q, T, A, absolute or relative; each curve as short segments of 2.5°), scaled to the piece's width and height, placed by its wall parts, and cut through the wall's footprint (csg.ts) in place of the box. An SVG document is not read: its box is cut and it is counted as unread. Checked: the arch in Modern_Flat's wall removes 114,844 cm³ against 114,850 expected (0.005 per cent, the wall's plain box less the arch's area times the wall's thickness); a built arch in a straight wall removes its area times the thickness; a rectangle cut-out gives the same volume as the box (the rectangles in AlpsHotel are unchanged). Logged: the wall with the arch has 1,114 faces where its plain box had 12, from the arc's segments. Not done: the model's own front outline for a piece with no cut-out shape (Open questions)
- [ ] 🟠 **`wall`: wallAtStart, wallAtEnd, pattern, id** — 5.3, 7.4 — Rodeo: — — joined walls overlap at their corners (accepted for now); `pattern` (a hatch) is not used
- [ ] 🟠 **`baseboard` (in walls and rooms)** — 7.4 (298 in AlpsHotel, 4 in Small flat, 5 in bedroom) — Rodeo: — — counted as skipped

### Rooms

Code: `web/src/import/sh3d.ts` (room loop, `earcut`)

- [ ] 🟡 **`room`: point children, floorColor, floorVisible** — 5.3, 7.4 (135 rooms) — Rodeo: reads — the outline is triangulated with earcut (concave rooms fine) at the level's elevation, coloured by floorColor; drawn unless floorVisible is false (the DTD default is true). Checked: a 4 m by 3 m room is 12 m²; an L-shaped room is 4 m²
- [ ] 🟡 **`room`: ceilingVisible, ceilingColor** — 5.3, 7.4 — Rodeo: reads — a ceiling face on each room, drawn unless ceilingVisible is false (the DTD default is true, so it is drawn by default), on the `Ceilings` class, which comes in hidden so the home is seen into from above as in Sweet Home 3D's aerial view. Its height rule is an Open question
- [ ] 🟠 **`room`: name, area fields, nameAngle, floorTexture, ceilingTexture, floorShininess, ceilingFlat** — 5.3, 7.4 — Rodeo: — — labels and textures not used

### Furniture, doors, windows and lights

Code: `web/src/import/sh3d.ts` (`addPiece`, `walk`)

- [ ] 🟡 **`pieceOfFurniture`: x, y, elevation, angle, width, depth, height, name, level** — 5.3, 7.4 (1,972 pieces) — Rodeo: reads — the model is scaled to width by depth by height, turned by angle (clockwise on screen, as Sweet Home 3D turns it), and its bottom sits at the level's elevation plus `elevation`. The sign of the angle is checked on the 160 doors and windows within 15 cm of a wall in the 12 homes: the unsigned angle lines up with the wall in every home at least as often as the negated one, clearly more often in Example4 (12 against 5) and Modern_Office (17 against 8)
- [ ] 🟡 **`pieceOfFurniture`: model, modelRotation, modelMirrored** — 5.3, 7.4 — Rodeo: reads — the 3×3 row-major rotation (default identity) applied first, the model's bounding box fitted after it, a mirror flips the width. Checked: a mirrored wedge's low side moves to the other end of its width
- [ ] 🟡 **`pieceOfFurniture`: pitch, roll** — 7.4 (pitch on 85 pieces, roll on 14: AlpsHotel, Modern_Office, bedroom) — Rodeo: reads — applied after modelRotation, before the fit: roll about the depth axis, then pitch about the width axis (Java3D's rotZ and rotX). A tilted panel's box still fills its width, depth and height (checked). The sign of the tilt and the order of roll and pitch are not checked against a 3D picture (Open questions)
- [ ] 🟡 **`pieceOfFurniture`: color** — 5.3, 7.4 (78 in AlpsHotel, 81 across the six 5.3 homes) — Rodeo: reads — paints every part of its model and drops the model's textures, as the home shows it. Checked in code
- [ ] 🟡 **`pieceOfFurniture`: `material` children** — 7.4 (1,716 `material` elements across the 12 homes: 764 with a colour, 820 with a texture, the rest shininess only) — Rodeo: reads, for OBJ models — a child applies to the model's parts whose material name (OBJ `usemtl`) equals its `name`, the first child of a name wins, and a piece with its own `color` ignores its children (the colour paints the whole piece). The model is read a second time split by group and material, so each part keeps its material and the part count is the plain read's. A colour child sets the part's colour and drops its texture; a texture child sets its picture from the home's entry, with the child's texture angle, scale and offset (the model's own coordinates where the part had a texture, planar ones otherwise). Shininess is counted and not drawn (no field in Rodeo's parts); a name the model does not declare is counted. Not applied: Collada and 3DS models, since `collada.ts` names parts by node and drops the material symbol. Over the public homes only these pieces' colours and textures change, and no furniture part's shape: Example7 101 parts recoloured and 9 retextured, AlpsHotel 476 and 338, Loft 43 and 3, Modern_Flat 12 and 7, Modern_Office 284 and 34, Small-flat 8 and 10, bedroom 294 and 295. Rule source: Sweet Home 3D's `HomePieceOfFurniture3D` (match by name; the piece colour wins), read as a reference, not copied
- [ ] 🟡 **`pieceOfFurniture`: `staircaseCutOutShape`** — 7.4 (5 stair pieces across the homes, in Example6, AlpsHotel and Loft_Apartment) — Rodeo: reads — the shape is an SVG path in the piece's unit box (arcs included), scaled to its width and depth and placed by its position and angle. A room's floor loses the footprint where the stair stands below the room's level and reaches the underside of its floor; a room's ceiling loses it where the stair starts below the ceiling and reaches it; the top level's ceiling and rooms with no level are never cut (Room3D's rule). Over the public homes only the floors and ceilings of rooms over those stairs change. Checked: a 400 by 300 cm room above a stair footprint of 0.95 m² has a floor of 11.05 m²; a stair below the ceiling height cuts nothing. Not checked against Sweet Home 3D's own 3D view
- [ ] 🟠 **`pieceOfFurniture`: catalogId, icon, creator, license, description, information, movable, resizable, deformable, texturable, depthInPlan, widthInPlan, heightInPlan, planIcon, modelFlags, modelSize, dropOnTopElevation, nameXOffset, nameYOffset** — 5.3, 7.4 — Rodeo: — — catalogue and plan metadata
- [ ] 🟠 **`shelfUnit`, `shelf`** — 7.4 (2 and 7) — Rodeo: — — located, not read
- [ ] 🟡 **`doorOrWindow`: x, y, angle, width, depth, height, modelMirrored, model** — 5.3, 7.4 (241 doors and windows: 214 drawn, 27 on hidden levels) — Rodeo: reads — as a piece, tagged "Doors and Windows", and cuts the wall it sits in (see Walls)
- [ ] 🟡 **`doorOrWindow`: wallWidth, wallLeft, wallHeight, wallTop, wallCutOutOnBothSides, cutOutShape** — 5.3, 7.4 (cutOutShape on 11 doors and windows, see the outline row above) — Rodeo: reads — the cut as above. Checked: the rectangle form (`M0.11,0.06 v0.875 h0.78 v-0.875 z`) and the arc refusal in the built cases. The Blender SVG has no path and is read as the default box (not checked against Sweet Home 3D's own view)
- [ ] 🟡 **`doorOrWindow`: wallThickness, wallDistance** — 5.3, 7.4 (wallThickness × depth equals the wall's thickness in every sample: 25.00 against 25, 8.00 against 8, 7.50 against 7.5, 10.00 against 10, and so on; the 3D cut does not use them) — Rodeo: — — the plan's wall part (`PlanComponent.getDoorOrWindowRectangle`) uses them; the 3D cut uses the footprint instead (Wall3D). Logged: the wall part is centred on the door in the samples, so the two readings agree there
- [ ] 🟠 **`doorOrWindow`: boundToWall, widthDepthDeformable** — 5.3, 7.4 — Rodeo: — — not read; PlanController's deformable placement (`depth = wall thickness / wallThickness`) is not needed to read a cut
- [ ] ⬜ **Wall3D's wall parameters only with `modelTransformations`** — 7.4 (none of the samples' doors has `transformation` children, so the question is open) — Rodeo: applies `wallWidth`, `wallLeft`, `wallHeight` and `wallTop` always (the plan's reading). Sweet Home 3D's `Wall3D.createGeometriesSurroundingDoorOrWindow` applies them to the front area only when the piece has `modelTransformations` (line 1028). Logged for a home that has both, which the public set does not have
- [ ] 🟠 **`sash`** — 5.3, 7.4 (221) — Rodeo: — — the opening's sashes are located, not read
- [ ] 🟡 **`light`** — 5.3, 7.4 (285) — Rodeo: reads — as a piece, tagged "Furniture"; `power` and the light's source elements are not read
- [ ] 🟠 **`lightSource`, `lightSourceMaterial`** — 5.3, 7.4 (431 and 45) — Rodeo: — — located, not read
- [ ] 🟡 **`furnitureGroup`** — 5.3, 7.4 (158) — Rodeo: reads — its children, read one by one. The children's x, y, elevation and angle are absolute (checked on 16 groups in eight of the homes), so the group's own placement is not used. A group with `visible` false hides its children
- [ ] 🟡 **`visible` on a piece** — 5.3, 7.4 — Rodeo: reads — an invisible piece is skipped and counted

### Models and archive entries

Code: `web/src/import/sh3d.ts` (`loadModel`, `modelKind`, `siblingsOf`); `web/src/import/mesh.ts` (`parseObj`, `objText`); `web/src/import/collada.ts` (`parseCollada`)

- [ ] 🟡 **OBJ model with `.mtl` and images in its folder** — 5.3, 7.4 (most models) — Rodeo: reads — `parseObj` with the entries of the model's own folder, so its `.mtl` and images are found by base name. A model name written with `%20` for a space is decoded (`15/Ceramic%20hob.obj`)
- [ ] ⬜ **3DS model (`4D 4D` header)** — none in the samples — Rodeo: reads through `parse3ds` (path exists, never run on a sample)
- [x] ✅ **Collada model (`.dae`, XML) and a zip of one (KMZ)** — 7.4 (22 `.dae` in `bedroom`, 28 pieces) — Rodeo: reads through `parseCollada` and `parseKmz`, then `yUpModel` (`sh3d.ts`) makes each one's parts y up. Three causes, each found and fixed in `sh3d.ts`: (1) a SketchUp model's edge `<lines>` make `parseCollada` return a tree with its faces on the tree and `parts` empty, and this reader read only `parts`, so the 22 models gave no faces with no warning (the tree is now unfolded through its instances); (2) the model is z up (SketchUp), and the reader's parts are z up, so each is turned to y up by (x, y, z) to (x, z, −y), a rotation; (3) a picture is named relative to the model's folder, and the pictures in its subfolders (`model/Color_K02.jpg`) were not offered to the reader, so those textures were not read. Now `bedroom` reads 2,017 parts and 367,741 faces (was 1,182 and 178,009), 1,074 furniture parts (was 239), and the 22 models give no "not saved in the file" warnings. Checked: the built case (above); and against Home.xml, a stock piece's model extent equals its home size on all three axes (the Malm dresser, KALLAX, Eket, a plant pot, a knob, the armchair, 1.000 each), which confirms the inch unit and the axes (model X to width, Z to depth, Y to height). Pieces the user resized keep the stored box, which is the piece's size (the model's own extent differs there, as expected)
- [ ] 🟠 **Line-only OBJ placeholder (no faces in the file)** — 5.3, 7.4 (in `bedroom`: 38 pieces, `19/Tar5_v6_konyha_egyenes21.obj` 2,160 lines, 6 pieces; `21/invisibleInwardLightHalfSphere.obj` 256 lines, 6 pieces; `76` 33 lines, 25 pieces; `89` 2 lines, 1 piece) — Rodeo: skips and counts ("model with no faces read"), correctly: the file has only `l` lines, so there are no faces to read. `76` is the 1,310-byte placeholder (21 `v`, 33 `l`), the same file as `lightSource.obj` in the Modern Flat, Loft and Alps homes. What they mark in the plan is not known
- [ ] 🟠 **Catalogue icons (numbered entries, PNG or JPEG)** — 5.3, 7.4 (dozens to over a hundred per home) — Rodeo: — — named by the `icon` attribute; not read
- [ ] 🟡 **Unknown model format** — none in the samples — Rodeo: skips and counts, with a warning naming the model — a model the reader does not recognise (not OBJ, 3DS, Collada or a zip of one) is counted, not drawn

### Plan items not drawn

Code: `web/src/import/sh3d.ts` (end of `readSh3d`)

- [ ] 🟠 **`dimensionLine`, `label`, `polyline`, `compass`** — 5.3, 7.4 (97, 19, 24, 12) — Rodeo: skips and counts — they are plan-only drawing; `text` and `textStyle` (19 and 507) are their text, not drawn
- [ ] ⬜ **`observerCamera`, `camera`, `environment`, `backgroundImage`, `transformation`, `property`, `furnitureVisibleProperty`, `print`** — 5.3, 7.4 (28, 19, 12, 1, 1, 137, 61) — Rodeo: — — view and home settings, not read

### Frame and orientation

Code: `web/src/import/sh3d.ts` (`mm`, the `frame` it returns)

- [ ] 🟡 **Plan frame: x to the right, y down the plan, elevation up** — 5.3, 7.4 — Rodeo: reads — output X = x × 10, Y = −y × 10, Z = elevation × 10, millimetres, `frame: { mm: 1, yUp: false }`. Checked on AlpsHotel: its plan picture (`Alps-Hotel-3.png`, gallery) has a wing on the east side running south from the building's lower part, and the rendered plan has the same wing in the same place; the compass in the picture points north up, as the plan does. One home, one picture
- [ ] 🟡 **Units: centimetres** — all — Rodeo: reads — every length in the XML is centimetres (the DTD's and the samples' values agree)

### Libraries (refused)

Code: `web/src/import/sh3d.ts` (`libraryKind`, refused by name before the archive is read)

- [ ] ⬜ **`.sh3f` furniture library** — not in the samples — Rodeo: refuses — with the message "a Sweet Home 3D furniture library (.sh3f), not a home"
- [ ] ⬜ **`.sh3t` texture library** — not in the samples — Rodeo: refuses — with the message "a Sweet Home 3D texture library (.sh3t), not a home"
- [ ] 🟠 **`.sh3p` plugin** — one sample (`ShapeGenerator-1.2.1.sh3p`, 52 KB): a stored ZIP with `com/eteks/sweethome3d/plugin/...` folders of `.class` files, `ApplicationPlugin*.properties`, `COPYING.TXT`, `LICENSE.TXT` and `README.TXT`, and no manifest. Rodeo: refuses it by name, with the plugin message. Its code is Java, not read

## Open questions

- **Ceilings, by default.** The DTD gives `ceilingVisible` a default of true, so every room gets a ceiling unless the home says `false`; they come in on a hidden `Ceilings` class. The ceiling height is the next level's floor underside (its elevation less its floor thickness), else the level's own height. Not checked against Sweet Home 3D's own 3D view.
- **Pitch and roll.** Applied before the fit (checked for size, not for direction). The sign of pitch and the order of roll and pitch are Java3D's conventions, not checked on a picture. A wall-hung panel in AlpsHotel (pitch 14 degrees, 0.1 cm deep) would show it.
- **Collada reads empty (resolved 2026-12-07).** The 22 `.dae` models in the `bedroom` home gave no faces: each has edge `<lines>`, so `parseCollada` returns a tree with its faces on the tree and `parts` empty. `collada.ts` was right to return the tree; this reader read only `parts`. Fixed here (`yUpModel`). Still open: a Collada model whose lines are its only content (the tree's faces would be empty) is counted, not drawn.
- **Wall cut (resolved 2026-12-07, built).** The cut is Wall3D's footprint cut, not the plan's wall part: `wallThickness` times the depth is the wall's thickness (checked on all 241 openings' walls in the samples: the ratio times depth equals the wall's thickness, as `PlanController` sets it when a door is placed), and `wallDistance` times the depth centres it. In 3D the footprint (the depth, both sides by two wall thicknesses when `wallCutOutOnBothSides`) cuts the wall, and the opening's front area cuts the hole. Semantics and source in the Walls rows. Open: the `modelTransformations` condition above.
- **Hidden levels.** A level with `visible` or `viewable` false is skipped with everything on it. The DTD says both default true, so a hidden level is taken as hidden in 3D. Not checked in the program.
- **Curved walls (resolved 2026-12-07).** The two openings in Example7's curved wall are cut by their footprint (see the Walls rows). Open: the arc's faces are the 5° chords, so a cut's edges on a curved wall lie on the chords, up to about 0.1 cm inside the true arc; a finer arc would need more faces.
- **Front outline (not done).** A piece with no cut-out shape and a non-rectangular front: Sweet Home 3D cuts the outline of the model seen from the front (`ModelManager.getFrontArea`), Rodeo cuts the box. Not read.
- **Level of a cut.** Wall3D takes every visible door or window in the home whose footprint meets the wall and whose top is above the wall's floor, with no test of the level it is on (`getVisibleDoorsAndWindows`). So a level 1 door whose top passes level 2's floor cuts the level 2 wall above it (Example7, level 1 door at elevation 147 cm, height 240 cm, and the level 2 wall at 262 cm). Rodeo does the same, so the level 2 hole is intended.
- **Stairs (resolved 2026-12-08, built).** Stair footprints cut the floors and ceilings above them (Ledger, furniture). Open: the ceiling height test is Room3D's level-height rule and not checked against Sweet Home 3D's own 3D view; the top level's ceiling is not cut.
- **Piece colour versus material children (resolved 2026-12-08 for OBJ).** `color` and texture on the piece still win. For OBJ models a `material` child now colours or textures the parts it names. Open: Collada and 3DS models (the parts lose their material name in `collada.ts`), and shininess (not drawn). A sample Collada home (`bedroom`: 22 colour, 4 shininess and 10 texture children) is the test once the reader keeps the material symbol.
- **Material pictures on untextured parts.** A texture child on a part with no texture of its own gets planar coordinates, since the OBJ reader keeps coordinates only for textured parts. Not checked on a rendered picture.
- **Wall joins.** Walls overlap at their corners, accepted for now. A wall's `wallAtStart` and `wallAtEnd` would trim them.
- **Pre-5.3 homes.** No public pre-5.3 home was found. The refusal was tested on a synthetic zip. The serialized `Home` is not decoded.
- **Wireframe placeholders.** The 1,310-byte line-only OBJ (21 vertices, 33 lines, as `76` in `bedroom` and `lightSource.obj` in other homes) has no faces. What it marks (a placeholder, a plan symbol?) is not known.
- **3DS.** No 3DS model in the samples, so `parse3ds` has not been run on one here.
- **Libraries.** `.sh3f` and `.sh3t` were not downloaded: their layout is unknown. `.sh3p` is a stored ZIP of Java classes (one file read).
- **Textures.** Only the OBJ `.mtl` images are used; `texture` elements of the home (1,960) are not.
- **Piece `angle` sign.** Checked on the doors and windows against their walls across the 12 homes (see Ledger), not on a rendered picture of a piece.

## Next

1. The model's front outline for a piece with no cut-out shape and a non-rectangular front (Open questions), as Wall3D's front area does.
2. Find a public home with `modelTransformations` on a door and wall parameters set, and check the `Wall3D` condition on it (Open questions).
3. Find a public pre-5.3 home (a `Home`-only `.sh3d`) and run the refusal on a real file.
4. Collada material link: keep each part's material symbol in `collada.ts` so the `material` children of the 22 `bedroom` models apply (Ledger, furniture; Open questions).
5. Shininess on pieces: a field for it in the mesh parts.
6. A texture child on a part with no texture of its own gets planar coordinates: check a rendered picture against Sweet Home 3D's.
7. Download a `.sh3f` furniture library and a `.sh3t` texture library, and read their layout; the `.sh3p` already read is a stored ZIP of Java classes.
8. Check pitch and roll on a rendered picture of a panel, and the angle on a piece with a rendered view.
9. Read the Blender grease-pencil SVG cut-out shapes (3 openings): their viewBox is zero, so the path is not read and the box is cut.
