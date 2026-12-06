# GDTF (.gdtf)

GDTF, the General Device Type Format, describes one lighting fixture type: its DMX modes and the channels and channel functions of each, its geometry (beams, axes, lasers, wiring), its physical data (emitters, filters, colour space, CRIs), its 3D models and wheel pictures, and its revisions. A `.gdtf` file is a zip archive with `description.xml` at its root and the media files that XML names beside it. It is published: MVR development's specification is DIN SPEC 15800:2022-02 (GDTF 1.2), and the open-source survey lists the spec's text as gdtf-spec.md in mvrdevelopment/spec. Rodeo does not read or write GDTF. The only trace in the code is the name of a `.gdtf` file that the MVR export writes beside each instrument (see [mvr.md](mvr.md)), and the MVR import reads that name back and never opens the file.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.gdtf` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#gdtf-gdtf) has the import/export tick for every version (all three still ⬜) |
| Byte notes | none in FORMAT.md; the layout is the DIN SPEC 15800 text (mvrdevelopment/spec `gdtf-spec.md`, not archived in this repo) and its XSD (`gdtf.xsd` in mvrdevelopment/tools) |
| Rodeo code | read: none; write: none. `web/src/features/theatre/patch/mvr.ts` writes the name `<label>.gdtf` into GDTFSpec and reads that name back, nothing more |
| Checks | none for GDTF; `web/src/features/theatre/patch/mvr.check.ts` checks the name's keyword only |
| References | the open-source survey (`stage-interiors.json`, GDTF entry): [open-stage/python-gdtf](https://github.com/open-stage/python-gdtf) (pygdtf, reads and writes GDTF 1.2, and tolerates 1.0 and 1.1; licence not stated in the survey), [jackdpage/python-gdtf](https://github.com/jackdpage/python-gdtf) (MIT, stale since 2023), [cpdt/gdtf-rs](https://github.com/cpdt/gdtf-rs) (Rust crate, licence not stated), [bwees/SwiftGDTF](https://github.com/bwees/SwiftGDTF) (MIT, reads the mode packages and geometry files), [ClayPakyOfficial/gdtf-importer](https://github.com/ClayPakyOfficial/gdtf-importer) (MIT, a manufacturer's importer, with real-file quirks), [matthewwachter/td-gdtf](https://github.com/matthewwachter/td-gdtf) (MIT), [emileduprez-ops/fixture-formats](https://github.com/emileduprez-ops/fixture-formats) (MIT, GDTF beside QXF and JSON), [mvrdevelopment/libMVRgdtf](https://github.com/mvrdevelopment/libMVRgdtf) (the reference reader for GDTF 1.2, licence NOASSERTION, facts only), [mvrdevelopment/tools](https://github.com/mvrdevelopment/tools) (the GDTF 1.2 XSD and the GDTF 1.1 Schematron rules) |
| Test files | none in the repo. The survey's `mvrdevelopment/spec` `examples/` folder and the Open Fixture Library (MIT, `.qxf` and `.json`, with some `.gdtf` in the survey's notes) are the public sets to read |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows. Nothing here is read, so every row is ⬜.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| GDTF 1.0 | not verified (the survey has no 1.0 sample; python-gdtf's changelog for 1.3.0 says 1.0 features were removed from the spec and are still parsed) | unknown: the survey's sources name removed visual macros but give no layout | ⬜ no 1.0 file seen, nothing read |
| GDTF 1.1 | `DataVersion="1.1"` expected on the root (not verified from a sample); the spec's Schematron rules for 1.1 are in mvrdevelopment/tools | unknown in detail; the 1.1 rules are additions the XSD does not carry | ⬜ no 1.1 file seen, nothing read |
| GDTF 1.2 | first XML node `<GDTF DataVersion="1.2">`; description.xml at the root (DIN SPEC 15800:2022-02, gdtf-spec.md line 213 as the survey quotes it) | the current spec; python-gdtf 1.4.0 added full 1.2 read and an initial writer | ⬜ no 1.2 file read. Rodeo never opens a `.gdtf`, and the MVR export names one without writing it |
| GDTF 0.87 and earlier | not known | pre-DIN; no source here gives a layout | ⬜ not seen; no source read |

## Ledger

Every part of a GDTF file, from the outside in. The element names are the spec's as this page's author recalls them: the spec text (gdtf-spec.md) is not in this repo, so each name below needs checking against it before the line is ticked.

### Container and root

Code: none (Rodeo reads and writes no GDTF)

- [ ] ⬜ **Zip container** — 1.0 to 1.2 — Rodeo: — — a zip with description.xml at its root and the media files the XML names beside it (survey: "zip archive with description.xml at its root"). Not opened; compression methods and layout not checked
- [ ] ⬜ **description.xml root (GDTF element and DataVersion)** — 1.2 — Rodeo: — — `<GDTF DataVersion="1.2">` is the first node, and the attribute is the minimum compatible version (Major.Minor). Not read; the 1.0 and 1.1 markers are not verified
- [ ] ⬜ **Thumbnail image** — 1.0 to 1.2 — Rodeo: — — a picture of the fixture that the zip may hold, with the thumbnail offsets in FixtureType. Not read or written; the file name is not checked against the spec

### FixtureType

Code: none

- [ ] ⬜ **FixtureType attributes** — 1.2 — Rodeo: — — name, long name, description, manufacturer, model, FixtureTypeID (a GUID), RefFT (the type it derives from), thumbnail offsets, CanHaveChildren. Not read; the MVR export writes the instrument's label as its GDTF name, not the FixtureType's fields
- [ ] ⬜ **AttributeDefinitions** — 1.2 — Rodeo: — — the attribute table the DMX channel functions refer to: ActivationGroups (ActivationGroup), FeatureGroups (FeatureGroup with Feature children) and Attributes (Attribute with Pretty name, Feature, Order, PhysicalUnit). Not read; Rodeo's own channel model has no attribute table
- [ ] ⬜ **Wheels** — 1.2 — Rodeo: — — colour, gobo, prism, animation and frost wheels, each a Wheel with Slot children; a Slot names a colour, a gobo or media file, or a facet/prism. Not read
- [ ] ⬜ **Models** — 1.2 — Rodeo: — — the 3D models: Model elements with dimensions and either a primitive type (cube, cylinder, sphere, and the like) or a File that names a 3DS, glTF or SVG member. Not read; Rodeo's 3D view draws its own instruments
- [ ] ⬜ **PhysicalDescriptions: Emitters** — 1.2 — Rodeo: — — the light sources (Emitter with a colour and, for LED fixtures, diode parameters). Not read; Rodeo's photometry (lumens, watts) comes from its own catalogue
- [ ] ⬜ **PhysicalDescriptions: Filters** — 1.2 — Rodeo: — — the colour filters (Filter with a colour or a wavelength table). Not read
- [ ] ⬜ **PhysicalDescriptions: ColorSpace** — 1.2 — Rodeo: — — the colour space the fixture's colours are given in (primaries, white point); Rodeo's xyY conversion in `mvr.ts` assumes sRGB and D65 and does not read this. Not read
- [ ] ⬜ **PhysicalDescriptions: CRIs** — 1.2 — Rodeo: — — colour rendering indices (CRI, with the rendering index for each colour sample). Not read
- [ ] ⬜ **PhysicalDescriptions: DMXProfiles** — 1.2 — Rodeo: — — DMX profiles, the reusable sets of DMX attributes a DMX channel can name. Not read
- [ ] ⬜ **PhysicalDescriptions: Properties** — 1.2 — Rodeo: — — operating temperature, weight, legs and connectors. Not read; Rodeo keeps weight in its own record and does not take it from the file
- [ ] ⬜ **Revisions** — 1.2 — Rodeo: — — the revision list (Revision with text and date). Not read or written
- [ ] ⬜ **FTPresets** — 1.2 — Rodeo: — — the spec's preset list for the fixture's functions. Named here from the brief, not checked against gdtf-spec.md; not read
- [ ] ⬜ **Protocols** — 1.2 — Rodeo: — — the control protocols the fixture supports (DMX, Art-Net, sACN and the like) as the spec names them. Not read; Rodeo's patch covers DMX only

### Geometries

Code: none

- [ ] ⬜ **Geometries: Geometry** — 1.2 — Rodeo: — — the geometry tree: a Geometry names a model, and child geometries hang from it with a matrix. The mode's DMX channels refer to geometries by name. Not read
- [ ] ⬜ **Geometries: Beam** — 1.2 — Rodeo: — — a light beam with its lamp type, beam and field angles, beam radius, beam type, colour rendering index, luminous flux, colour temperature and lamp power. Not read; Rodeo's beam angles come from its own catalogue, not the file
- [ ] ⬜ **Geometries: Axis** — 1.2 — Rodeo: — — a moving axis (pan or tilt) with its channel and its home position. Not read
- [ ] ⬜ **Geometries: Laser** — 1.2 — Rodeo: — — a laser source. Not read
- [ ] ⬜ **Geometries: WiringObject** — 1.2 — Rodeo: — — the connections between geometries (a head's wiring to its base or its child heads). Not read

### DMX modes

Code: none

- [ ] ⬜ **DMXModes: DMXMode** — 1.2 — Rodeo: — — a named mode (Name, the root Geometry it applies to). The MVR export writes the constant `Default` as GDTFMode and never chooses a mode. Not read
- [ ] ⬜ **DMXChannels** — 1.2 — Rodeo: — — each DMX channel of a mode: Offset (one or two DMX addresses, or "None" for a channel with no address), Break (for 16-bit channels), Geometry, Default and Highlight, and its InitialFunction. Not read. Rodeo's patch counts channels from the instrument's footprint, not from the mode
- [ ] ⬜ **LogicalChannels** — 1.2 — Rodeo: — — the logical channels of a mode (LogicalChannel with its Attribute, Snap, Master, MibFade and DMXChangeTimeLimit). Not read
- [ ] ⬜ **ChannelFunctions** — 1.2 — Rodeo: — — the functions inside a logical channel (ChannelFunction with its attribute, DMX range from and to, default, physical range and fades). Not read
- [ ] ⬜ **ChannelSets** — 1.2 — Rodeo: — — named DMX ranges inside a channel function (ChannelSet with a name and a DMX value). Not read; they are the menu names a console shows

### Survey, versions and other sources

Code: none

- [ ] ⬜ **Version-specific parts (1.0 and 1.1 tolerance)** — 1.0, 1.1 — Rodeo: — — python-gdtf's changelog (1.3.0) says 1.0 and 1.1 visual macros were removed from the spec and are still parsed; which parts of a 1.0 or 1.1 file differ, and how, is not checked

## Open questions

- Rodeo reads and writes no GDTF, so the GDTF spec's element names above come from the author's recall of the spec, and the spec text (gdtf-spec.md in mvrdevelopment/spec) was not read. Every name needs checking against it before a line is ticked.
- The MVR export names `<label>.gdtf` but does not write that file (see [mvr.md](mvr.md)). Whether an MVR consumer can show an instrument from its name alone is not checked.
- The version markers for 1.0 and 1.1 are not verified. The survey gives 1.2's marker from the spec and the 1.0 and 1.1 markers as unverified.
- Whether a `.gdtf` file from a manufacturer breaks the spec's rules in ways a reader must tolerate: the survey's note on ClayPakyOfficial's gdtf-importer says many GDTF files are badly formed (rotation matrices, beam types, laser support), but no such file was seen.
- The licences of the survey's GDTF readers are mostly stated as MIT, but the reference reader libMVRgdtf is NOASSERTION, and the open-stage fork of python-gdtf has no licence line in the survey. Only MIT code could be ported; the others are for facts.

## Next

1. Get gdtf-spec.md (mvrdevelopment/spec) and check every element name in this page against it, then tick the Container and root lines; moves them from ⬜ to 🟡 when a parser exists. Nothing moves until a reader does.
2. Read `description.xml` of one public GDTF file (the Open Fixture Library's `.gdtf` files, or the spec's `examples/`): root, FixtureType attributes and the DMX mode list; moves FixtureType attributes, DMXMode and DMXChannels to 🟡.
3. Read the mode's DMXChannels and LogicalChannels into the patch, so a fixture's footprint comes from its mode and not from a typed number; moves DMXChannels and ChannelFunctions to 🟡 and feeds the MVR GDTFMode line.
4. Read the Geometries Beam and Axis for beam angles and pan/tilt limits; moves Beam and Axis to 🟡.
5. Read the Wheels and their Slots for gobo and colour names; moves Wheels to 🟡.
6. Write a GDTF from a Rodeo instrument for the MVR export, so GDTFSpec points at a file that exists; moves the MVR GDTFSpec line to ✅ together with the file's root line.
7. Validate a written GDTF against `gdtf.xsd` (mvrdevelopment/tools) and the 1.1 Schematron rules where they apply.
