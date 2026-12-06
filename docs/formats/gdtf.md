# GDTF (.gdtf)

GDTF, the General Device Type Format, describes one lighting fixture type: its DMX modes and the channels and channel functions of each, its geometry (beams, axes, lasers, wiring), its physical data (emitters, filters, colour space, CRIs), its 3D models and wheel pictures, and its revisions. A `.gdtf` file is a zip archive with `description.xml` at its root and the media files that XML names beside it. It is published: MVR development's specification is DIN SPEC 15800:2022-02 (GDTF 1.2), whose text is `gdtf-spec.md` in mvrdevelopment/spec, with the XSD `gdtf.xsd` in mvrdevelopment/tools. Rodeo reads a `.gdtf` now, through `web/src/import/gdtf.ts` (`parseGdtf`): the description, the modes' footprints and breaks, the emitters, wheels and weight, and the fixture's 3D look as a mesh. Nothing writes GDTF. File › Import › Import GDTF… (and File › Open, a drop, and the converter) brings a fixture in as its 3D look, each model scaled to the size the description gives. Rodeo's MVR import opens the `.gdtf` files an MVR archive holds and takes each instrument's mode footprint, power, weight and first beam from them (see [mvr.md](mvr.md)).

| | |
|---|---|
| Kind | exchange |
| Extensions | `.gdtf` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#gdtf-gdtf) has the import/export tick for every version. This page's Versions table says what the reader does with each DataVersion |
| Byte notes | none in FORMAT.md; the layout is `gdtf-spec.md` and `gdtf.xsd` (mvrdevelopment/spec and mvrdevelopment/tools), read in full for the names and the revision history on 2026-12-06 |
| Rodeo code | read: `web/src/import/gdtf.ts` (`parseGdtf`, `parseXml`, `unescapeXml`; the description, modes, geometry tree and mesh); MVR's use of the files: `web/src/features/theatre/patch/mvr.ts` (`gdtfsOf`, `gdtfOf`, `modeOf`, `mvrWarnings`). write: none |
| Checks | `web/src/import/gdtf.check.ts`: builds a GDTF in code (description, glTF model, primitives, references, a loop, bad Position, refusals) and, with `GDTF_SAMPLES=<folder>`, walks public files, one row each |
| References | the open-source survey (`stage-interiors.json`, GDTF entry): [open-stage/python-gdtf](https://github.com/open-stage/python-gdtf) (pygdtf, MIT; its test folder gave the 1.2 and 1.0 files used here), [jackdpage/python-gdtf](https://github.com/jackdpage/python-gdtf) (MIT, stale since 2023), [cpdt/gdtf-rs](https://github.com/cpdt/gdtf-rs) (MIT per GitHub; a 1.1 file used), [bwees/SwiftGDTF](https://github.com/bwees/SwiftGDTF) (MIT), [ClayPakyOfficial/gdtf-importer](https://github.com/ClayPakyOfficial/gdtf-importer) (MIT, a manufacturer's importer, with real-file quirks), [matthewwachter/td-gdtf](https://github.com/matthewwachter/td-gdtf) (MIT, the 1.1 files used here), [emileduprez-ops/fixture-formats](https://github.com/emileduprez-ops/fixture-formats) (MIT), [mvrdevelopment/libMVRgdtf](https://github.com/mvrdevelopment/libMVRgdtf) (the reference reader; licence NOASSERTION; its unit-test files used here, facts only), [mvrdevelopment/tools](https://github.com/mvrdevelopment/tools) (`gdtf.xsd`, `gdtf.sch`, `mvr.xsd`), [mvrdevelopment/spec](https://github.com/mvrdevelopment/spec) (`gdtf-spec.md`; no licence file in the repo) |
| Test files | `version-samples/gdtf/` by DataVersion: 0.87 (1), 0.88 (1), 1.0 (3), 1.1 (8), 1.2 (2); each row is in `version-samples/SOURCES.tsv`. Five more 1.0 files sit inside `version-samples/mvr/1.4/py_capture_demo_show.mvr`, and one 1.2 file inside `version-samples/mvr/1.5/py_basic_fixture.mvr`; none is copied out |
| Last swept | 2026-12-06 against `df971186` |

## Versions

How each version is told apart and what changed in its layout, from the revision history of `gdtf-spec.md` (read in full on 2026-12-06) and the files read. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before (spec revision history) | Ledger |
|---|---|---|---|
| GDTF 0.85 to 0.9 | not seen | pre-DIN drafts; no file of these was found | ⬜ no file; the spec's history lists the changes only |
| GDTF 0.87 | `<GDTF DataVersion="0.87">` (1 file: lib_XMLBroken.gdtf, a deliberately broken test file) | the Matrix and Rotation types change format (the 0.87 file's Position is 4 rows of 4 with the translation in column 4, as in 1.x); DMX channel `Uber`; the pigtail is a primitive model, not a position; a `.gdtf` extension required | 🟡 read with warnings: the description reads, the file is damaged on purpose |
| GDTF 0.88 | `DataVersion="0.88"` (1 file: lib_BugInDmxWithHex.gdtf, 3DS models) | ChannelSet defaults removed; Relation's `Slave` renamed `Follower`, DMXFrom/DMXTo and the Mode type removed; ChannelFunction `ModeMaster`, `ModeFrom`, `ModeTo`; CIE_X, CIE_Y, CIE_Brightness | 🟡 read (3DS models read; sizes differ, see the Models line) |
| GDTF 1.0 | `DataVersion="1.0"` (3 read, 1 refused: lib_allWorking, lib_WrongDmxValue, lib_CrashWhileOpen, the last stored with bzip2) | Axis loses From, To and Speed; GeometryReference gains `Model`; Revisions optional, each carries a UserID; geometry `Model` attribute is a Name | 🟡 read; the bzip2 file is refused by the zip reader (`web/src/import/zip.ts`, not this page's) |
| GDTF 1.1 | `DataVersion="1.1"` (8 read: virtual_channel, rs_generic_rgbw8, spec_Robin_MegaPointe, td_ayrton_ghibli, td_blizzard_tornado, td_elation_platinum5r, td_monoprice_mini_spot, td_sharpy_plus). The spec says 1.1 is not backwards compatible with 1.0 | Connectors added to PhysicalDescriptions; media server geometry kinds and Display; `CanHaveChildren`; LegHeight in Properties; InitialFunction on DMXChannel and Default moved from DMXChannel to ChannelFunction; Emitter, Filter and Slot Color changed; Beam LuminousFlux updated; default meshes for Base, Conventional and Scanner now have the mounting plate as origin | 🟡 read |
| GDTF 1.2 | `<GDTF DataVersion="1.2">` (2 read: py_blenderdmx_par64, py_scene_pendant_44deg) | the current spec (DIN SPEC 15800:2022-02). The revision history read ends at 1.1, so the 1.2 changes are not listed here; the 1.2 XSD (`gdtf.xsd`) is the schema used for the names | 🟡 read; only two files, both from pygdtf's and python-mvr's test folders |

## Ledger

Every part of a GDTF file, from the outside in. Element and attribute names are checked against `gdtf.xsd` (the 1.2 XSD) and the spec's text; the public files show the rest.

### Container and root

Code: `web/src/import/gdtf.ts` (`parseGdtf`, `descriptionOf`), `web/src/import/zip.ts` (`unzip`, shared)

- [ ] 🟡 **Zip container** — 0.87 to 1.2 — Rodeo: reads — `unzip` reads stored and deflated members; a member stored with bzip2 (method 12) is refused with an Error (lib_CrashWhileOpen.gdtf, 1.0). The description is `description.xml` at the root, or, failing that, any folder's `description.xml`. Untested: the nested case, ZIP64, encryption
- [ ] 🟡 **Root element and DataVersion** — 0.87 to 1.2 — Rodeo: reads — `<GDTF>` is required (a document with another root is refused); `DataVersion` is read into `dataVersion` ("" with a warning when absent). The spec's meaning (the minimum compatible version, Major.Minor, `gdtf.xsd`'s `dataversion` pattern) is not checked; no mismatch of version against content was tested
- [ ] 🟠 **Thumbnail picture** — 1.0 to 1.2 — Rodeo: — the FixtureType `Thumbnail` attribute is read as a name; the `thumbnail.png` beside the description (td-gdtf, BlenderDMX, Ghibli) is not read. `ThumbnailOffsetX` and `ThumbnailOffsetY` are not read
- [ ] ⬜ **description.checksum.txt** — 0.87 — Rodeo: — the 0.87 sample (lib_XMLBroken.gdtf) holds a 64-hex-digit `description.checksum.txt` beside `description.xml`. Not read or checked; the spec text read does not name it

### FixtureType

Code: `web/src/import/gdtf.ts` (`parseGdtf`)

- [ ] 🟡 **FixtureType attributes** — 0.87 to 1.2 — Rodeo: reads — Name, ShortName, LongName, Manufacturer, Description, FixtureTypeID, RefFT and Thumbnail are read into the fixture. Not read: `CanHaveChildren` (1.1) and the thumbnail offsets
- [ ] ⬜ **AttributeDefinitions** — 1.0 to 1.2 — Rodeo: — the ActivationGroups, FeatureGroups and Attributes tables (Attribute with Feature, PhysicalUnit, Pretty; 41 Attribute elements in lib_allWorking.gdtf). Not read; the DMX channel functions name their attribute as text only
- [ ] 🟡 **Wheels** — 0.88 to 1.2 — Rodeo: reads — each Wheel's Name, and each Slot's Name, Color (xyY) and MediaFileName. Not read: the Facet children of a Slot (one or more, `gdtf.xsd`) and AnimationSystem, and the picture files the MediaFileName names (wheels/ folders in lib_allWorking and lib_BugInDmxWithHex)
- [ ] 🟡 **Models: File or primitive** — 0.88 to 1.2 — Rodeo: reads — Name, File, PrimitiveType, Length, Width and Height. A model with a File is read from `models/3ds/<File>.3ds` or `models/gltf/<File>.glb` (or `.gltf`, `models/glb/`) and placed by its geometry; a model with none is a box, or a cylinder for PrimitiveType Cylinder (the other primitives, such as Yoke or Head, are boxes of their dimensions). Not read: the SVG attributes, the `*_low` and `*_high` LOD folders (the default mesh is used), and Undefined models with no file (counted as skipped). Each model's mesh is scaled to the Length, Width and Height the description gives (`fitSize`, `fitParts`): the spec says the mesh is explicitly scaled to these dimensions, so a 3DS or glTF in millimetres, centimetres or metres comes out the same size. An axis the description gives as 0 takes the mean of the others' scales
- [ ] ⬜ **Models: SVG (2D) models** — 1.0 to 1.2 — Rodeo: — a model with an SVG File is counted as skipped (`2D (SVG) model`); no SVG model was in the public files, so the count is the only check
- [ ] 🟡 **PhysicalDescriptions: Emitters** — 0.88 to 1.2 — Rodeo: reads — Emitter Name and Color (xyY, Y in per cent). Not read: the Measurement points, DiodePart and DominantWaveLength
- [ ] ⬜ **PhysicalDescriptions: Filters** — 1.0 to 1.2 — Rodeo: — Filter elements (Color, Measurement) and their FilterMeasurement points; present but empty in the samples that have the element
- [ ] 🟡 **PhysicalDescriptions: ColorSpace** — 0.88 to 1.2 — Rodeo: reads — the Mode attribute (sRGB in the 1.2 sample). Not read: Name, AdditionalColorSpaces and Gamuts (a Gamut's points and the colour space's primaries)
- [ ] ⬜ **PhysicalDescriptions: CRIs** — 1.0 to 1.2 — Rodeo: — CRIGroup and CRI elements (colour rendering indices); present in several samples, not read
- [ ] ⬜ **PhysicalDescriptions: DMXProfiles** — 1.0 to 1.2 — Rodeo: — DMXProfile and its Point elements; present in several samples, not read
- [ ] 🟡 **PhysicalDescriptions: Properties (Weight, PowerConsumption)** — 1.0 to 1.2 — Rodeo: reads — Weight (kilograms) into `weightKg`; PowerConsumption into `powerW` from the first Properties/PowerConsumption `Value` when one is given, else from the beams' PowerConsumption attribute (216 W BlenderDMX PAR, 1000 W in most 1.1 files). Not read: OperatingTemperature and LegHeight, and the connector, voltage and frequency attributes of PowerConsumption (see Open questions). No sample has a Properties/PowerConsumption element
- [ ] ⬜ **PhysicalDescriptions: Connectors** — 1.1 to 1.2 — Rodeo: — Connector elements with Name, Type, DMXBreak, Gender and Length; the spec added the collect in 1.1 and it is present in several samples. Not read
- [ ] ⬜ **Revisions** — 1.0 to 1.2 — Rodeo: — Revision elements (Text, Date, UserID since 1.0); present in most samples. Not read
- [ ] ⬜ **FTPresets, FTMacros and Relations** — 1.0 to 1.2 — Rodeo: — FTPreset, FTMacro (with MacroDMX steps) and Relation (Follower since 0.88; 30 Relation elements in lib_CrashWhileOpen.gdtf). Not read
- [ ] ⬜ **Protocols** — 1.0 to 1.2 — Rodeo: — Protocol elements (Art-Net, sACN, RDM and the like, `gdtf.xsd`). Not read; present in most samples

### Geometries

Code: `web/src/import/gdtf.ts` (`geometryOf`, `buildMesh`, `matrixOf`)

- [ ] 🟡 **Geometry tree** — 0.88 to 1.2 — Rodeo: reads — the Geometries children by kind (Geometry, Axis, Beam, FilterBeam, FilterColor, FilterGobo, FilterShaper, Inventory, Laser, WiringObject, Support, Structure, Magnet, Display, GeometryReference and the MediaServer kinds), each with Name, Model, its children nested. Other child elements (Break) are counted in `skipped`. Checks: the check's tree (a Geometry holding a Yoke that holds a Beam), BlenderDMX's Body, Yoke and Beam extents
- [ ] 🟡 **Position (matrix)** — 0.88 to 1.2 — Rodeo: reads — four groups of four, row-major, the translation in the fourth column of the first three rows, metres, as `gdtf-spec.md` gives it (the spec's Matrix type); composed down the tree. A Position that isn't four rows of four is the identity with a warning. Evidence: BlenderDMX's Body, Yoke and Beam placed by their Position match the declared Length, Width and Height to the millimetre on the x, y and z axes after the y-up to z-up turn of its glTF models
- [ ] 🟡 **Beam** — 0.88 to 1.2 — Rodeo: reads — LampType, BeamType, BeamAngle, FieldAngle, BeamRadius, LuminousFlux, ColorTemperature, ColorRenderingIndex and PowerConsumption into the geometry's `beam`; the beam's mesh is tagged "Beam" in the 3D look. Not read: ThrowRatio and RectangleRatio. Rodeo's own beam angles come from its catalogue; the file's are not used. The spec says the beam emits along negative Z
- [ ] 🟠 **Axis** — 0.88 to 1.2 — Rodeo: — an Axis is placed by its Model and Position in the 3D look; its own attributes (the channels it moves, its home position, its limits) are not read. 1.0 removed its From, To and Speed
- [ ] 🟡 **GeometryReference** — 1.0 to 1.2 — Rodeo: reads — the Geometry it names is found by name or by dotted path ("Parent.Child", lib_XMLBroken.gdtf) and placed under the reference's Position, composed with the referenced geometry's own Position (the composition is assumed, see Open questions). A reference loop is left out with a warning (the gdtf.check case). Evidence: lib_virtual_channel.gdtf (2 references), lib_XMLBroken.gdtf (3)
- [ ] 🟠 **Break (under GeometryReference)** — 1.0 to 1.2 — Rodeo: — a Break element (DMXBreak, default 1, and DMXOffset, default 1) inside a GeometryReference is counted in `skipped` ("geometry Break"); not read. Seen in lib_virtual_channel.gdtf and lib_XMLBroken.gdtf
- [ ] 🟠 **Other geometry kinds** — 0.88 to 1.2 — Rodeo: — FilterBeam, FilterColor, FilterGobo, FilterShaper, Inventory, Laser, WiringObject, Support, Structure, Magnet, Display and the MediaServer kinds are kept in the tree and placed by their Model; their attributes are not read. None of these kinds is in the public files that were read

### DMX modes

Code: `web/src/import/gdtf.ts` (`modeOf`)

- [ ] 🟡 **DMXMode** — 0.88 to 1.2 — Rodeo: reads — Name and Geometry; `footprint` (the highest DMX offset on break 1), `addresses` (how many distinct offsets break 1 uses), `breaks` (the breaks used, in order) and the channels. Not read: Description. Evidence: ELATION Platinum 5R (footprint 10, 9 addresses: offset 9 is skipped), Monoprice mini spot (11), Robin 100 LEDBeam (6 modes, footprint 19), Robin MegaPointe (2 modes, footprint 39)
- [ ] 🟡 **DMXChannel: Offset, DMXBreak, Geometry and InitialFunction** — 0.88 to 1.2 — Rodeo: reads — Offset as a list ("1,2" is two bytes; "None" or an empty Offset takes no address, lib_virtual_channel.gdtf), DMXBreak (default 1), Geometry and InitialFunction. Not read: Highlight, the Default (moved to ChannelFunction in 1.1), and the 0.87 attributes Coarse, Fine, Ultra and Uber
- [ ] 🟡 **LogicalChannel: Attribute** — 0.88 to 1.2 — Rodeo: reads — the Attribute of a channel's first LogicalChannel, as the channel's attribute. Not read: Snap, Master, MibFade and DMXChangeTimeLimit
- [ ] ⬜ **ChannelFunction** — 0.88 to 1.2 — Rodeo: — Name, Attribute, DMXFrom, Default, Min and Max, PhysicalFrom and PhysicalTo, RealFade and RealAcceleration, and the ModeMaster, ModeFrom and ModeTo attributes of 0.88 and up (61 ChannelFunction elements in lib_CrashWhileOpen.gdtf). Not read; the next item in the Next list
- [ ] ⬜ **ChannelSet** — 0.88 to 1.2 — Rodeo: — the menu names and their DMX ranges (Name, DMXFrom, WheelSlotIndex; 555 in lib_WrongDmxValue.gdtf). Not read
- [ ] ⬜ **SubChannelSet** — 1.2 (`gdtf.xsd`) — Rodeo: — the sub-ranges of a ChannelSet. Not seen in the public files; not read
- [ ] ⬜ **PinPatch** — 1.2 (`gdtf.xsd`) — Rodeo: — the pin patch inside a WiringObject (`gdtf.xsd`). Not seen in the public files; not read

### Survey and version notes

Code: none

- [ ] 🟠 **0.87 Matrix format** — 0.87 — Rodeo: — the spec's revision history says the Matrix and Rotation formats changed in 0.87. The only 0.87 file's Position (lib_XMLBroken.gdtf) reads the same way as 1.x (translation in the fourth column of the first three rows), but a pre-0.87 Position is not seen, so only 0.87 and up are read
- [ ] 🟠 **Rotation type** — 0.87 to 1.2 — Rodeo: — the GDTF `Rotation` value type (3 by 3, row-major storage with column-major maths, `gdtf-spec.md`). No GDTF element in the samples uses it as read here; not read

## Open questions

- **Power.** `gdtf-spec.md` and `gdtf.xsd` put PowerConsumption under Properties, one per connector, with a required `Connector` attribute and optional voltage and frequency ranges. No public file has one; the samples give the power on the Beam (`PowerConsumption` attribute: 216 W, 1000 W, 50 W). The reader takes the first Properties/PowerConsumption when one exists and never reads a second connector. Which connector's power a planner should show is not decided.
- **3DS units (settled).** The 3DS files carry no unit: models are about 1000 times the declared size in lib_WrongDmxValue.gdtf and the pendant (1.2) file, about 100 times in td_sharpy_plus.gdtf, and about 3.5 times in lib_BugInDmxWithHex.gdtf. The spec's Model section says the mesh is explicitly scaled to Length, Width and Height, so the reader now scales every model to them and no longer warns. Open: whether a non-uniform scale (a mesh whose proportions differ from the declared box) is what other readers do; pygdtf's BlenderDMX scales each axis on its own, as Rodeo does.
- **Composition of a GeometryReference.** A reference's Position is composed with the referenced geometry's own Position (`reference · target`). The spec text read does not say, and no public file puts a non-identity Position on both sides and shows the result. The public references are either an identity Position (lib_virtual_channel.gdtf) or point at a target whose own Position was not compared (lib_XMLBroken.gdtf).
- **glTF axes.** Models in `.glb` files are read as y up and turned to z up as `(x, y, z)` to `(x, -z, y)`. The evidence is the BlenderDMX fit (its extents match Length, Width and Height to the millimetre), not a spec sentence: the spec text read does not state the axes of its glTF files.
- **Bzip2 in zip.** lib_CrashWhileOpen.gdtf stores its description with bzip2. That is a zip-reader limit (`web/src/import/zip.ts` reads methods 0 and 8), not a GDTF one; another team owns that file.
- **Second breaks.** `gdtf-spec.md` gives a DMXBreak default of 1 and the DMXOffset of a Break in GeometryReference. How a second break's offsets are placed on the DMX map is not read; the mode's `footprint` counts break 1 only.

## Next

1. Read Connectors and Properties/PowerConsumption per connector (voltage, frequency and the connector name), so a fixture's power can be shown for each supply; moves both lines to 🟡 and the Connectors line from ⬜.
2. Read ChannelFunction (Name, Attribute, DMXFrom, Default, PhysicalFrom and PhysicalTo) and ChannelSet (Name, DMXFrom), so a mode's channels have names the patch can show; moves ChannelFunction and ChannelSet to 🟡.
3. Read AttributeDefinitions (the Attribute table, with Pretty names and PhysicalUnit) and the LogicalChannel's other attributes, so a channel's attribute gets its pretty name.
4. Read the wheel pictures named by Slot MediaFileName (the gobo files in `wheels/`) and the thumbnail, for a gobo picker; moves Wheels and Thumbnail picture to ✅ or 🟡.
5. Read Break and its DMXOffset under GeometryReference, and the second break's offsets, for a 16-bit or 24-bit fixture that spans breaks; moves Break from 🟠.
6. Read the Position composition question with a file that puts a non-identity Position on both the reference and its target, and record which order the file's own render shows.
7. Read Emitter Measurement points and the ColorSpace Name, Gamuts and AdditionalColorSpaces, so colour is read from the file and not from the catalogue.
