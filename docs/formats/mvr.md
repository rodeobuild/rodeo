# My Virtual Rig (.mvr)

My Virtual Rig is the scene file that lighting design and visualisation software trades: a rig's layers, trusses, fixtures and other objects, with their positions, unit numbers and DMX addresses, and the GDTF fixture files and meshes they use. It is a zip archive whose main member is `GeneralSceneDescription.xml`; the other members (GDTF files, 3DS or glTF meshes) are what that XML points at. The format is published: MVR development's specification is DIN SPEC 15801:2023-12 (MVR 1.6), whose text is `mvr-spec.md` and whose XSD is `mvr.xsd` in mvrdevelopment/spec and mvrdevelopment/tools. Rodeo reads and writes the fixture part of the XML from Stage > Lighting Paperwork (Export MVR, Import MVR). It writes no other members. It reads the GDTF files an archive holds (see [gdtf.md](gdtf.md)), and each placed instrument takes its mode's footprint, its power and weight, and its first beam's angles and flux from the GDTF it names.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.mvr` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#my-virtual-rig-mvr) has the import/export tick for every version: 1.5 🟡 both ways (Rodeo's own reader only), 1.4 and 1.6 ❔ on import. This page's Versions table has what the public files show |
| Byte notes | none in FORMAT.md; the layout is `mvr-spec.md` (MVR 1.6 text) and `mvr.xsd` (the 1.6 XSD, whose comments say which rules are 1.5 or 1.6 only), read in full on 2026-12-06 |
| Rodeo code | read: `web/src/features/theatre/patch/mvr.ts` (`parseMvr`, `instrumentTypeOf`, `gdtfsOf`, `gdtfOf`, `modeOf`, `mvrWarnings`), `web/src/features/theatre/patch/exchange.ts` (`xmlOf`, `placeMvr`, `importMvr`); write: `web/src/features/theatre/patch/mvr.ts` (`mvrXml`, `fixtureXml`, `colourOf`, `uuidOf`), `web/src/features/theatre/patch/exchange.ts` (`exportMvr`) |
| Checks | `web/src/features/theatre/patch/mvr.check.ts`: a round trip of Rodeo's own XML; a file from another program with a fixture nested in a child list; a rotation and Address breaks; a GDTF in an archive (its mode, a missing mode, a break the file lacks, a broken member); with `MVR_SAMPLES=<folder>`, a walk of public files, one row each |
| References | the open-source survey (`stage-interiors.json`, MVR entry): [mvrdevelopment/spec](https://github.com/mvrdevelopment/spec) (the spec; no licence file in the repo), [open-stage/python-mvr](https://github.com/open-stage/python-mvr) (pymvr, MIT, reads and writes MVR 1.6; its test files used here), [mvrdevelopment/libMVRgdtf](https://github.com/mvrdevelopment/libMVRgdtf) (the reference reader, licence NOASSERTION, facts only), [mvrdevelopment/tools](https://github.com/mvrdevelopment/tools) (`mvr.xsd`, the MVR 1.6 XSD, and `gdtf.xsd`), [open-stage/blender-dmx](https://github.com/open-stage/blender-dmx) (GPL-3.0, facts only), [PeramatoG/Perastage](https://github.com/PeramatoG/Perastage) (GPL-3.0-or-later) |
| Test files | `version-samples/mvr/1.4/` (2: py_capture_demo_show.mvr, spec_basic_gdtf.mvr) and `version-samples/mvr/1.5/` (2: py_basic_fixture.mvr, py_scene_objects.mvr); each row is in `version-samples/SOURCES.tsv`. No 1.6 file was found |
| Last swept | 2026-12-06 against `df971186` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md. Every version is marked on the root element `GeneralSceneDescription` by its `verMajor` and `verMinor` attributes; Rodeo's reader does not look at them. The `mvr.xsd` comments say which rules are version-specific: `Provider` and `ProviderVersion` must be present from 1.6, `FixtureTypeId` belongs to 1.5, and a Fixture has a ChildList from 1.6.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| MVR 1.4 | root `verMajor="1" verMinor="4"` (2 files: py_capture_demo_show.mvr, 76 fixtures, 5 GDTFs embedded; spec_basic_gdtf.mvr, 4 fixtures, 1 GDTF embedded) | not listed: the revision text of 1.4 is not in the spec read, and no 1.4 changes were checked | 🟡 read: 80 instruments read with their rotation, GDTFSpec and GDTFMode; no warnings from the GDTFs they name. Not written by Rodeo |
| MVR 1.5 | `verMajor="1" verMinor="5"` (2 files: py_basic_fixture.mvr, 1 fixture; py_scene_objects.mvr, 72 fixtures, 2 GDTFs embedded). Rodeo's own export writes this header | `FixtureTypeId` is a 1.5 element (per the XSD comment) | 🟡 read: 73 instruments read. Written by Rodeo, checked only against Rodeo's own reader and now against these two public files, not against an XSD or pymvr |
| MVR 1.6 | `verMinor="6"` in the spec's examples; no file found | the `mvr.xsd` comments say Provider and ProviderVersion are mandatory and a Fixture has a ChildList from 1.6; the rest of the changes from 1.5 are not listed in the text read | ❔ no file to read. Rodeo reads any version the same way, so a 1.6 file would be read as the rest of this page says |

## Ledger

Every part of the scene file, from the outside in. Rodeo's reader walks every element of the XML, so an element it doesn't name is still searched for `Fixture` children; that is the reason some lines below are 🟠 and not ⬜. Element names are checked against `mvr.xsd`.

### Container and root

Code: `web/src/features/theatre/patch/mvr.ts` (`mvrXml`, `parseMvr`, `gdtfsOf`), `web/src/features/theatre/patch/exchange.ts` (`exportMvr`, `sceneOf`)

- [ ] 🟡 **Zip container** — 1.4, 1.5 — Rodeo: reads, writes — written as one deflated member `GeneralSceneDescription.xml` at the archive root (`zipFiles`); read by `unzip` (stored and deflated members; any other method is refused), and the scene is the first member whose path ends in `GeneralSceneDescription.xml`, in any case, at any depth. The `.gdtf` members are read by `gdtfsOf`, by their file name in lower case. ZIP64, encryption and data descriptors are not checked
- [ ] ⬜ **Other archive members (meshes, textures)** — 1.4, 1.5 — Rodeo: — py_scene_objects.mvr holds about 100 `.glb` meshes (the Geometry3D parts of its scene) and PNG textures beside its scene file; not read or written. The reader ignores every member but the XML and the `.gdtf` files
- [ ] 🟡 **Root element and version** — 1.4, 1.5 — Rodeo: writes — `GeneralSceneDescription verMajor="1" verMinor="5" provider="Rodeo" providerVersion="1"`, always written. The reader does not read the version: the 1.4 and 1.5 files read alike
- [ ] 🟡 **UserData, Rodeo's block** — 1.5 — Rodeo: writes — `<UserData><Data provider="Rodeo" ver="1"><Drawing name="…"/></Data></UserData>` carries the drawing's name; `<UserData/>` when the name is blank. Not read
- [ ] ⬜ **UserData from other providers** — 1.4, 1.5 — Rodeo: — a file from another program keeps its own UserData blocks; the reader skips them, and Rodeo writes none. Not read in the public files
- [ ] 🟠 **Scene and AUXData** — 1.4, 1.5 — Rodeo: writes — `<Scene><AUXData/><Layers>…`: AUXData is written empty. The reader walks into AUXData, so a `Fixture` found there would be placed as an instrument. None of the four public files has a Fixture inside AUXData (checked), so the walk's reach into it is untested on a file that needs it
- [ ] ⬜ **Symdef (in AUXData)** — 1.4, 1.5 — Rodeo: — reusable symbol definitions (6 in py_capture_demo_show.mvr, 8 in spec_basic_gdtf.mvr, 0 in the 1.5 files). The reader walks through them and reads no geometry. None of them holds a Fixture in the public files
- [ ] ⬜ **Position (in AUXData)** — 1.4, 1.5 — Rodeo: — named positions that Layers and objects can refer to; Rodeo uses its own layer name instead. Not read
- [ ] ⬜ **MappingDefinition and Class (in AUXData)** — 1.4, 1.5 — Rodeo: — the spec's mapping definitions for fixture and object textures, and object classes (`mvr.xsd`). Not read or written

### Layers and objects

Code: `web/src/features/theatre/patch/mvr.ts` (`mvrXml`, `parseMvr`)

- [ ] 🟡 **Layer** — 1.4, 1.5 — Rodeo: reads, writes — written as one Layer per instrument position, its name escaped and its uuid hashed from `layer:<name>` (`uuidOf`); read: the layer's name becomes the instrument's position. The Layer's Matrix (`mvr.xsd`) is not read
- [ ] 🟡 **ChildList** — 1.4, 1.5 — Rodeo: reads, writes — written under each Layer, holding the Fixture elements; read at any depth, since the walk goes into every element
- [ ] ⬜ **SceneObject (the common base of objects)** — 1.4, 1.5 — Rodeo: — the name, uuid and Matrix every object shares; only a Fixture's are read
- [ ] 🟠 **GroupObject** — 1.4, 1.5 — Rodeo: — its child objects are reached by the walk, so Fixtures inside a group are read; the group's own name, uuid and matrix are not read, and Rodeo never writes a group. No group is in the public files, so this is untested
- [ ] ⬜ **FocusPoint** — 1.4, 1.5 — Rodeo: — a focus target an instrument can aim at (the Fixture's Focus element links to it, `mvr.xsd`). Rodeo keeps focus in its own model and writes no FocusPoint
- [ ] 🟠 **Truss** — 1.4 (13 Truss elements in py_capture_demo_show.mvr) — Rodeo: — the walk would reach a Fixture on a truss, so it would be read with the truss's layer; the truss's own name, matrix and geometry are not read; Rodeo leaves trusses out on export (`mvr.ts` header). No public file puts a Fixture inside a Truss, so the reach is untested
- [ ] ⬜ **Support** — 1.4, 1.5 — Rodeo: — a structure the rig hangs from (a stand, a barrel, a column); not read or written
- [ ] ⬜ **VideoScreen** — 1.4, 1.5 — Rodeo: — a LED or video screen object; not read or written
- [ ] ⬜ **Projector** — 1.4, 1.5 — Rodeo: — a projector object; not read or written

### Fixture

Code: `web/src/features/theatre/patch/mvr.ts` (`fixtureXml`, `fixtureOf`, `colourOf`, `instrumentTypeOf`, `modeOf`, `mvrWarnings`), `web/src/features/theatre/patch/exchange.ts` (`editOf`, `gdtfEdit`, `firstBeam`)

- [ ] 🟡 **Fixture name and uuid** — 1.4, 1.5 — Rodeo: reads, writes — the `name` attribute is the instrument's label (or "Instrument"), escaped, and read back; the `uuid` is written as a version-4 UUID hashed from the instrument's id, and not read
- [x] ✅ **Matrix origin** — 1.4, 1.5 — Rodeo: reads, writes — the last `{}` group of Matrix is the origin, read as x, y and z in millimetres; written as the drawing's x and y and the lens height, to three decimals. Units and axes are the spec's (Matrix: right-handed, Z up, 1 distance unit = 1 mm). Evidence: the origins of all 80 instruments in the 1.4 files and 73 in the 1.5 files read, and the round trip in mvr.check
- [ ] 🟡 **Matrix rotation** — 1.4, 1.5 — Rodeo: reads — the first three `{}` groups are read as the rotation (nine numbers, as the file writes them) into `rotation`, and written as the identity. Evidence: all 76 and 72 rotations in the two scene files are orthonormal, and the 4 and 1 identities in the other two. Not used: the aim is not mapped to Rodeo's `aimDeg`, and whether the groups are rows or columns is open (see Open questions)
- [ ] 🟡 **GDTFSpec** — 1.4, 1.5 — Rodeo: reads, writes — written as the label plus `.gdtf` (a name only; no GDTF goes into the archive); read as the name, and `instrumentTypeOf` picks a catalogue type from its first keyword. `gdtfOf` finds the GDTF in the archive by that file name in any case, with the `.gdtf` extension or without it (py_scene_objects.mvr writes it without). All 153 instruments in the four public files (76, 4, 1 and 72) find the GDTF they name; the GDTF itself is read by `parseGdtf` (see [gdtf.md](gdtf.md))
- [ ] 🟡 **GDTFMode** — 1.4, 1.5 — Rodeo: reads, writes — read as text (empty when the file gives none); `modeOf` finds the named mode in the GDTF (the first mode when none is named), and `mvrWarnings` says when the GDTF has no such mode. Evidence: 76 modes in py_capture_demo_show.mvr and 72 in py_scene_objects.mvr all found, with no warnings. Written as the constant `Default`; the exporter never chooses a mode
- [ ] 🟡 **FixtureID** — 1.4, 1.5 — Rodeo: reads, writes — the unit text both ways (trimmed); on read, FixtureID wins over UnitNumber
- [ ] 🟡 **UnitNumber** — 1.4, 1.5 — Rodeo: reads, writes — written as the unit when it is a whole number, else 0; read as the unit only when FixtureID is empty
- [ ] 🟡 **FixtureTypeId and CustomId** — 1.4, 1.5 — Rodeo: writes — always 0; not read. `mvr.xsd` says FixtureTypeId belongs to 1.5 only
- [ ] 🟡 **Color (CIE xyY)** — 1.4, 1.5 — Rodeo: writes — the gel colour as `{x,y,Y}`: chromaticity x and y, and Y in percent, from linear sRGB through D65 (`colourOf`); white `{0.3127,0.329,100}` when there is no gel. Not read, so a file's colour doesn't reach the gel
- [ ] 🟡 **Addresses, the break-0 Address** — 1.4, 1.5 — Rodeo: reads, writes — written as one `<Address break="0">` with the absolute DMX address (universe 1 address 1 is 1, universe 2 address 10 is 522) when the instrument is patched, and no Addresses element when it isn't; read: the Address with break 0 (or the first one), as a number. The spec also allows a String Address, "universe-address" (`mvr-spec.md` Table 51); the XSD types Address as an integer, and a String reads as 0 here (see Open questions)
- [ ] 🟡 **Address breaks 1 and up** — 1.4, 1.5 — Rodeo: reads — the Address elements with break 1 and up are read into `breaks` (break and absolute address); not used by the patch, and not written. spec_basic_gdtf.mvr and py_basic_fixture.mvr write breaks 1 to 3 on every instrument, all zero. Their mapping to a GDTF's DMX breaks is an assumption (see Open questions)
- [ ] ⬜ **CIDs** — 1.4, 1.5 — Rodeo: — colour identifiers inside Fixture; not read or written
- [ ] ⬜ **Gobo** — 1.4, 1.5 — Rodeo: — gobo selections inside Fixture (the Gobo type, `mvr.xsd`); not read or written. Rodeo keeps gobos in its own model
- [ ] ⬜ **CustomCommands** — 1.4, 1.5 — Rodeo: — a fixture's custom commands; not read or written
- [ ] ⬜ **Mappings** — 1.4, 1.5 — Rodeo: — the fixture's mapping children; not read or written
- [ ] ⬜ **Fixture elements the XSD names and Rodeo doesn't read** — 1.4, 1.5 — Rodeo: — Classing, Focus, CastShadow, DMXInvertPan and DMXInvertTilt, Function, FixtureIDNumeric, ChildPosition, Protocols, Alignments, Overwrites, Connections, CustomIdType and the multipatch attribute; any other child is skipped, and the walk still descends into it to find nested Fixtures

### Geometry and the rest of the scene

Code: `web/src/features/theatre/patch/mvr.ts` (the walk in `parseMvr`)

- [ ] ⬜ **Geometries** — 1.4, 1.5 — Rodeo: — the scene's geometry list: the Geometry3D and Symbol elements, which place 3DS or glTF meshes and Symdef instances; not read or written. Rodeo draws its own instruments in 3D and gets no mesh from the file
- [ ] ⬜ **Geometry3D** — 1.5 (py_scene_objects.mvr) — Rodeo: — a mesh placed in the scene, with a file reference and a matrix; not read or written
- [ ] ⬜ **Symbol** — 1.4, 1.5 — Rodeo: — an instance of a Symdef; not read or written
- [ ] 🟡 **Embedded GDTF members** — 1.4, 1.5 — Rodeo: reads — `gdtfsOf` parses every `.gdtf` member with `parseGdtf`; a member that won't read is warned about and left out. Import MVR (`exchange.ts` `placeMvr`) uses them: each instrument's footprint is its mode's, its watts and weight are the GDTF's, and its beam and field angles and lumens are those of the first Beam geometry; the GDTF warnings (`mvrWarnings`, an unreadable member) are added to the import's toast. Evidence: 5 GDTFs (1.0) in py_capture_demo_show.mvr, 1 (1.1) in spec_basic_gdtf.mvr, 1 (1.2) in py_basic_fixture.mvr and 2 (1.2, identical bytes) in py_scene_objects.mvr. In the browser, py_capture_demo_show.mvr placed 76 instruments, every one with a footprint (32 for the spots, whose addresses in the file step by 32), 700 W, 24 kg, an 18° beam and 25° field. The fixture's own 3D look is not placed: Rodeo draws its catalogue type

## Open questions

- **Rotation: rows or columns.** `mvr-spec.md` gives the Matrix as three groups and a translation, with no statement of whether the groups are rows or columns. The GDTF spec stores matrices row-major with column-major maths, and the public rotations are orthonormal either way, so the files cannot tell which reading is meant. A Rodeo instrument with a known aim, read in pymvr or libMVRgdtf, would decide it.
- **Address break is an identifier.** `mvr-spec.md` (Table 50) calls the Address `break` "the break ident for this address", unique for one fixture; it is not stated as a GDTF DMX break. The reader takes MVR break n as GDTF DMX break n + 1 in `mvrWarnings`. The public files write breaks 0 to 3 on every fixture (zero when unused), so a mode that uses a break the file lacks is not shown by any of them.
- **String addresses.** The spec's Address child may be "universe-address" text, for example "1-5" (Table 51). `mvr.xsd` types Address as an integer. Rodeo reads a string Address as 0 without a warning. No public file has one.
- **AUXData and Symdefs.** The walk goes into AUXData and Symdefs, so a Fixture inside a Symdef would be placed as an instrument. None of the four public files has one, so the reader's behaviour there is not tested.
- **The 1.6 schema against a 1.5 writer.** `mvr.xsd` is the 1.6 schema. Rodeo writes 1.5, which the 1.6 schema's own comments say differs in places (Provider is required from 1.6; a Fixture needs a ChildList from 1.6). Validating a 1.5 writer against 1.6 needs that allowance.
- **GDTFSpec without its extension.** py_scene_objects.mvr writes "Custom@Light Instr Light Source Pendant 44deg" with no `.gdtf`, while its archive holds "…44deg.gdtf". `gdtfOf` accepts both; the spec text read does not say which one is right.

## Next

1. Check Rodeo's 1.5 export against `mvr.xsd` (the 1.6 schema, with its 1.5 comments in mind) and read it with pymvr (`open-stage/python-mvr`) in the venv; moves Zip container, Root element and version, Layer, ChildList and Fixture name to ✅ and gives the 1.5 row in docs/VERSIONS.md its evidence.
2. Write a Rodeo instrument with a known aim, read it in pymvr and libMVRgdtf, and settle rows or columns; then map Matrix rotation to `aimDeg` on import and export; moves Matrix rotation to ✅.
3. Find or make a file where a GDTF mode uses DMX break 2 or more, and check the break mapping in `mvrWarnings`; moves Address breaks 1 and up to ✅ or back to 🟠.
4. Read the String form of Address ("universe-address") on import, and decide what a String Address means in the patch; moves Addresses from 🟡 to ✅.
5. Find a file with a Fixture inside a Truss, Support, VideoScreen or Projector, and read those objects' own name and Matrix (Truss first, from 🟠); then skip AUXData in the walk, or test a Fixture nested in a Symdef.
6. Embed the GDTF on export (exchange.ts, not this file), so GDTFSpec names a file in the archive; moves GDTFSpec to ✅ and Embedded GDTF members to ✅.
7. Read UserData from other providers and the Geometries list, so a file's own mesh references are kept for the round trip.
