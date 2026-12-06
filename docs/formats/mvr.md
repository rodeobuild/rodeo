# My Virtual Rig (.mvr)

My Virtual Rig is the scene file that lighting design and visualisation software trades: a rig's layers, trusses, fixtures and other objects, with their positions, unit numbers and DMX addresses, and the GDTF fixture files and meshes they use. It is a zip archive whose main member is `GeneralSceneDescription.xml`; the other members (GDTF files, 3DS or glTF meshes) are what that XML points at. The format is published: MVR development's specification is DIN SPEC 15801:2023-12 (MVR 1.6), which sits beside DIN SPEC 15800 for GDTF. Rodeo reads and writes the fixture part of the XML from Stage > Lighting Paperwork (Export MVR, Import MVR); it writes no other members and reads none.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.mvr` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#my-virtual-rig-mvr) has the import/export tick for every version (all three still ⬜, see Open questions) |
| Byte notes | none in FORMAT.md; the layout is the DIN SPEC 15801 text in mvrdevelopment/spec `mvr-spec.md` (not archived in this repo) |
| Rodeo code | read: `web/src/features/theatre/patch/mvr.ts` (`parseMvr`, `instrumentTypeOf`), `web/src/features/theatre/patch/exchange.ts` (`xmlOf`, `placeMvr`, `importMvr`); write: `web/src/features/theatre/patch/mvr.ts` (`mvrXml`, `fixtureXml`, `colourOf`, `uuidOf`), `web/src/features/theatre/patch/exchange.ts` (`exportMvr`) |
| Checks | `web/src/features/theatre/patch/mvr.check.ts` (round trip of Rodeo's own XML, and a hand-written file from another program with a fixture nested in a child list) |
| References | the open-source survey (`stage-interiors.json`, MVR entry): [mvrdevelopment/spec](https://github.com/mvrdevelopment/spec) (the spec; licence not stated in the survey), [open-stage/python-mvr](https://github.com/open-stage/python-mvr) (pymvr, reads and writes MVR 1.6), [mvrdevelopment/libMVRgdtf](https://github.com/mvrdevelopment/libMVRgdtf) (reference reader, licence NOASSERTION, read for facts only), [mvrdevelopment/tools](https://github.com/mvrdevelopment/tools) (the MVR 1.6 XSD, the GDTF 1.1 Schematron rules), [open-stage/blender-dmx](https://github.com/open-stage/blender-dmx) (GPL-3.0, facts only), [PeramatoG/Perastage](https://github.com/PeramatoG/Perastage) (GPL-3.0-or-later) |
| Test files | none in the repo; `mvr.check.ts` writes its XML by hand. The survey's `mvrdevelopment/spec` `examples/` folder would be the first public set to read |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows. Every version here is marked on the root element `GeneralSceneDescription` by its `verMajor` and `verMinor` attributes; Rodeo's reader does not look at them.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| MVR 1.4 | root `GeneralSceneDescription` with `verMajor="1" verMinor="4"` (inferred from the other versions' markers; no 1.4 file was seen) | unknown: no file and no source here gives 1.4's layout | ⬜ no 1.4 file tried. The reader ignores the version, so it may open one; not checked |
| MVR 1.5 | `verMajor="1" verMinor="5"`, which Rodeo's own export writes (`mvrXml`) | unknown: the survey has no 1.5 text | 🟡 Rodeo writes this header and layout. Checked only against Rodeo's own reader (`mvr.check.ts`), never against another 1.5 reader |
| MVR 1.6 | `verMajor="1" verMinor="6"` (DIN SPEC 15801:2023-12, Table 2 as the survey reads it) | the changes from 1.5 are in the spec repo's proposal folder, not read here | ⬜ no 1.6 file seen. Rodeo doesn't write 1.6; it reads the parts marked below in any version |

## Ledger

Every part of the scene file, from the outside in. Rodeo's reader walks every element of the XML, so an element it doesn't name is still searched for `Fixture` children; that is the reason some lines below are 🟠 and not ⬜.

### Container and root

Code: `web/src/features/theatre/patch/mvr.ts` (`mvrXml`, `parseMvr`), `web/src/features/theatre/patch/exchange.ts` (`exportMvr`, `xmlOf`)

- [ ] 🟡 **Zip container** — all — Rodeo: reads, writes — written as one deflated member `GeneralSceneDescription.xml` at the archive root (`zipFiles`); read by `unzip`, which takes stored and deflated members (any other method is refused) and uses the first member whose path ends in `GeneralSceneDescription.xml`, in any case, at any depth. ZIP64, encryption and data descriptors are not checked
- [ ] ⬜ **Other archive members** — all — Rodeo: — — the GDTF files and the 3DS, glTF or other mesh files the scene refers to (survey: "linked GDTF files", "referenced GDTF and mesh files"). Rodeo writes none; the reader ignores every member but the XML
- [ ] 🟡 **Root element and version** — all — Rodeo: writes — `GeneralSceneDescription` with `verMajor="1" verMinor="5" provider="Rodeo" providerVersion="1"`, always written; the version is not read
- [ ] 🟡 **UserData, Rodeo's block** — all — Rodeo: writes — `<UserData><Data provider="Rodeo" ver="1"><Drawing name="…"/></Data></UserData>` carries the drawing's name; `<UserData/>` when the name is blank. Not read
- [ ] ⬜ **UserData from other providers** — all — Rodeo: — — a file from another program keeps its own UserData blocks; the reader skips them, and Rodeo writes none
- [ ] 🟠 **Scene and AUXData** — all — Rodeo: writes — `<Scene><AUXData/><Layers>…`: AUXData is written empty. Read: the walk goes through AUXData, so a `Fixture` found there is read as an instrument (see Open questions)
- [ ] ⬜ **Symdef** (in AUXData) — all — Rodeo: — — reusable symbol definitions that Geometry and group children refer to; not read or written
- [ ] ⬜ **Position** (in AUXData) — all — Rodeo: — — named positions that Layers and objects can refer to; Rodeo uses its own layer name instead
- [ ] ⬜ **MappingDefinition** (in AUXData) — all — Rodeo: — — the spec's mapping definitions for fixture and object textures or media; not read or written
- [ ] ⬜ **Class** (in AUXData) — all — Rodeo: — — object classes, not read or written

### Layers and objects

Code: `web/src/features/theatre/patch/mvr.ts` (`mvrXml`, `parseMvr`)

- [ ] 🟡 **Layer** — all — Rodeo: reads, writes — written as one Layer per instrument position, its name escaped and its uuid hashed from `layer:<name>` (`uuidOf`); read: the layer's name becomes the instrument's position (`editOf`). A Layer's other attributes and children beyond ChildList are not read
- [ ] 🟡 **ChildList** — all — Rodeo: reads, writes — written under each Layer, holding the Fixture elements; read at any depth, since the walk goes into every element
- [ ] ⬜ **SceneObject** — all — Rodeo: — — the common base of objects (name, uuid, matrix, the other shared fields); not decoded by name
- [ ] 🟠 **GroupObject** — all — Rodeo: — — its child objects are reached by the walk, so Fixtures inside a group are read; the group's own name, uuid and matrix are not read, and Rodeo never writes a group
- [ ] ⬜ **FocusPoint** — all — Rodeo: — — a focus target an instrument can aim at. Rodeo keeps focus in its own model and writes no FocusPoint
- [ ] 🟠 **Truss** — all — Rodeo: — — the walk reaches a Truss's child Fixtures, so instruments hung on a truss are read with the truss's layer; the truss's own name, matrix, and geometry are not read; Rodeo leaves trusses out on export (`mvr.ts` header)
- [ ] ⬜ **Support** — all — Rodeo: — — a structure the rig hangs from (a stand, a barrel, a column); not read or written
- [ ] ⬜ **VideoScreen** — all — Rodeo: — — a LED or video screen object; not read or written
- [ ] ⬜ **Projector** — all — Rodeo: — — a projector object; not read or written

### Fixture

Code: `web/src/features/theatre/patch/mvr.ts` (`fixtureXml`, `fixtureOf`, `colourOf`, `instrumentTypeOf`), `web/src/features/theatre/patch/exchange.ts` (`editOf`)

- [ ] 🟡 **Fixture name and uuid** — all — Rodeo: reads, writes — the `name` attribute is the instrument's label (or "Instrument"), escaped, and read back; the `uuid` is written as a version-4 UUID hashed from the instrument's id, and not read
- [ ] 🟡 **Matrix origin** — all — Rodeo: reads, writes — written as `{1,0,0}{0,1,0}{0,0,1}{x,y,z}`, with x and y the drawing's stage coordinates and z the lens height, all in millimetres as the code has them, to three decimals; read: the last `{}` group of Matrix, as the origin
- [ ] ⬜ **Matrix rotation** — all — Rodeo: — — the first three `{}` groups (the rotation) are written as the identity and ignored on read, so an instrument's aim does not reach the file and does not come back on import
- [ ] 🟡 **GDTFSpec** — all — Rodeo: reads, writes — written as the label plus `.gdtf` (a name only; no GDTF file goes into the archive); read as the name, and `instrumentTypeOf` picks a catalogue type from its first keyword (spot, moving, wash, beam, par, fresnel, profile, else the default profile). The GDTF file it names is never read
- [ ] 🟡 **GDTFMode** — all — Rodeo: writes — always the constant `Default`; not read, so the DMX mode of a file's fixture is not chosen or checked
- [ ] 🟡 **FixtureID** — all — Rodeo: reads, writes — the unit text both ways (trimmed); on read, FixtureID wins over UnitNumber
- [ ] 🟡 **UnitNumber** — all — Rodeo: reads, writes — written as the unit when it is a whole number, else 0; read as the unit only when FixtureID is empty
- [ ] 🟡 **FixtureTypeId and CustomId** — all — Rodeo: writes — always 0; not read
- [ ] 🟡 **Color (CIE xyY)** — all — Rodeo: writes — the gel colour as `{x,y,Y}`: chromaticity x and y, and Y in percent, from linear sRGB through D65 (`colourOf`); white `{0.3127,0.329,100}` when there is no gel. Not read, so a file's colour doesn't reach the gel
- [ ] 🟡 **Addresses, the break-0 Address** — all — Rodeo: reads, writes — written as one `<Address break="0">` with the absolute DMX address (universe 1 address 1 is 1, universe 2 address 10 is 522) when the instrument is patched, and no Addresses element when it isn't; read: the Address with break 0 (or the first one), as a number. Addresses with break 1 and up are not read
- [ ] ⬜ **Address breaks 1 and up** — all — Rodeo: — — the further channels of a multi-channel parameter (a 16-bit pan, say) are not read or written; a fixture that uses them loses those channels
- [ ] ⬜ **CIDs** — all — Rodeo: — — colour identifiers (colour-system references) inside Fixture; not read or written
- [ ] ⬜ **Gobo** — all — Rodeo: — — gobo selections inside Fixture; not read or written (Rodeo keeps gobos in its own model)
- [ ] ⬜ **CustomCommands** — all — Rodeo: — — a fixture's custom commands; not read or written
- [ ] ⬜ **Mappings** — all — Rodeo: — — the fixture's mapping children; not read or written; the spec text is not archived in this repo
- [ ] ⬜ **Fixture children not named above** — all — Rodeo: — — any other child element of Fixture is skipped; the walk still descends into it to find nested Fixtures

### Geometry and the rest of the scene

Code: `web/src/features/theatre/patch/mvr.ts` (the walk in `parseMvr`)

- [ ] ⬜ **Geometries** — all — Rodeo: — — the scene's geometry list: the Geometry3D and Symbol elements, which place 3DS or glTF meshes and Symdef instances; not read or written. Rodeo draws its own instruments in 3D and gets no mesh from the file
- [ ] ⬜ **Geometry3D** — all — Rodeo: — — a mesh placed in the scene, with a file reference and a matrix; not read or written
- [ ] ⬜ **Symbol** — all — Rodeo: — — an instance of a Symdef; not read or written
- [ ] ⬜ **Embedded GDTF members** — all — Rodeo: — — a fixture's GDTF file inside the archive (its description.xml and media); see the [GDTF page](gdtf.md)

## Open questions

Things seen in the code or the survey that nobody has explained yet.

- docs/VERSIONS.md has MVR 1.4, 1.5 and 1.6 at ⬜ for import and export, while `web/src/features/theatre/patch/mvr.ts` reads and writes an MVR scene (Stage > Lighting Paperwork > Export MVR and Import MVR). The table needs a decision: tick 1.5 for export on the strength of Rodeo's own reader, or leave it until another reader opens a Rodeo file.
- The writer declares 1.5. The survey has no 1.5 text, so whether a Rodeo file is a valid 1.5 file, or only a 1.6 file whose consumers ignore the version, is not checked.
- GDTFSpec names a `.gdtf` that the archive doesn't contain. Whether a visualiser needs that GDTF to draw the instrument is not checked. The survey's MVR entry says it refers to "linked GDTF files", so a file without them may not show.
- The rotation is dropped both ways: `mvrXml` writes the identity and `parseMvr` ignores the first three triples, so an instrument's aim (Rodeo's `aimDeg`) is lost in the file. The header of `mvr.ts` lists what is left out but doesn't mention aim.
- `parseMvr` walks every element, including AUXData, so a `Fixture` inside a Symdef would be placed as an instrument. No such file was seen; the walk is not tested against one.
- The units are taken as millimetres from the code's comments. The spec's own unit statement was not read here.
- Only the break-0 Address is read. Whether consumers expect the other breaks to be written when a fixture uses them is not checked.
- The UUIDs are hashed from names and ids, so an export of the same drawing gives the same UUIDs. Whether a consumer that merges two files needs them unique across files is not checked.

## Next

1. Tick the MVR versions in docs/VERSIONS.md by testing Rodeo's 1.5 export in pymvr (`open-stage/python-mvr`) and in libMVRgdtf, and by validating it against the MVR XSD in `mvrdevelopment/tools`; moves Zip container, Root element and version, Layer, ChildList, Matrix origin and Fixture name to ✅.
2. Read a GDTF file (see [gdtf.md](gdtf.md)) so GDTFSpec can name a real file, then embed the GDTF on export; moves GDTFSpec to ✅ and Embedded GDTF members from ⬜ to 🟡.
3. Read the Matrix rotation on import and write the aim on export; moves Matrix rotation from ⬜ to 🟡.
4. Read Color back to the gel on import and check the round trip; moves Color to ✅.
5. Read the GDTFMode and check the chosen DMX mode's channel count against the Addresses on import; moves GDTFMode to 🟡 and Address breaks 1 and up to 🟡.
6. Read Truss, Support, VideoScreen and Projector as objects, not only their child Fixtures; moves Truss from 🟠 to 🟡 and the other three from ⬜.
7. Skip AUXData in the walk, or read Symdef and Geometries, and test a Fixture nested in a Symdef; moves Symdef and Geometries from ⬜.
