# 3MF (.3mf)

3MF (3D Manufacturing Format, 2015, from the 3MF Consortium, started by Microsoft) is the package that slicers and printers exchange. A `.3mf` is an OPC zip: `[Content_Types].xml`, `_rels/.rels` pointing at the root model part `3D/3dmodel.model` (XML), and any other parts the file adds (textures, thumbnails, metadata, secure content). The core specification names the objects (meshes of vertices and triangles, or components of other objects), the build (the objects placed on the plate, with transforms and units), and the file's unit and colours. Extensions (materials, beam lattice, slices, production, secure content, displacement) add their own elements and namespaces. The specification is published and free (BSD-2-Clause, per the open-source survey).

| | |
|---|---|
| Kind | mesh |
| Extensions | `.3mf` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#3mf-3mf) has the import/export tick for the core version |
| Byte notes | the 3MF core specification (published) is the byte map for the XML; the zip is read as the ZIP format describes it |
| Rodeo code | read: `web/src/import/threemf.ts` (`parse3mf`, `packageOf`, `readModel`), with `web/src/import/zip.ts` (the package) and `web/src/import/xml.ts` (the XML), dispatched from `web/src/app/meshImport.ts`; write: none |
| Checks | `web/src/import/threemf.check.ts` (units, an unknown unit said, a build transform with a quarter turn, a mirrored placement, components placed twice, the production extension's `p:path`, base materials and colour groups, multi-property and composite colours, a texture group with its PNG (and a mirrored one, and a missing image), beams and balls counted, a slice-stacked object counted, a beam-only file refused, the required extensions said or refused, a support object left out, bad faces and a cycle, and the packages that must fail; each package built in memory as a stored zip). `THREEMF_SAMPLES=<folder>` walks the public files: 21 of 23 read, 2 beam-lattice-only files refused with that reason |
| References | [3MF Core specification](https://github.com/3MFConsortium/spec_core) (BSD-2-Clause, per the survey); [3MF samples and conformance files](https://github.com/3MFConsortium/3mf-samples) (BSD-2-Clause, per the survey); [lib3mf](https://github.com/3MFConsortium/lib3mf) (the consortium's reference implementation; licence not checked here); [hannobraun/3mf-rs](https://github.com/hannobraun/3mf-rs) (Rust reader and writer; the survey finds no licence it can name, so read for facts only); the three.js 3MF loader (MIT, per the survey) |
| Test files | 3MF Consortium's `3mf-samples` (core, material with a textured file `multipletextures.3mf` and `sphere_logo.3mf`, production, slices, beam lattice), listed in `version-samples/SOURCES.tsv`; the packages `threemf.check.ts` builds in memory |
| Last swept | 2026-12-06 against `8d40e6b4` |

## Versions

How each version is told apart and what changed. Rodeo reads the core as one version and matches element names by local name, so it does not check the namespace. The extension namespaces tell the extensions apart in the model part.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 3MF core 1.x (2015) | model namespace `http://schemas.microsoft.com/3dmanufacturing/core/2015/02` on the root `model` element of `3D/3dmodel.model` (from the survey; Rodeo does not check it) | the base here: resources, build, unit, metadata, objects and components | 🟡 read: 21 of the 23 public files in `3mf-samples` (core, material, production, slices) come in; the 2 beam-lattice-only files are refused; not written (export ⬜) |
| Materials extension (1.x) | its own namespace on `basematerials`, `colorgroup`, `texture2d`, `texture2dgroup`, `compositematerials`, `multiproperties` | adds colour and texture resources to the core's base materials | 🟡 base materials, colour groups, textures (PNG and JPEG, `tex2coord`) read; composite and multi-property materials read as their first colour (a mix is said); `p2`, `p3` and the tile styles not read |
| Production extension | its namespace on `p:path`, `p:UUID` and the build item and component attributes | model parts other than the root, named by a path, and UUIDs on each element | 🟡 `p:path` read (the other part is read with its own ids); UUIDs not read |
| Beam lattice, slice, secure content, displacement | their own namespaces and elements | beams and balls; slice stacks; encrypted model parts; displacement maps | 🟡 beams drawn as six-sided struts and balls as octahedra (all 3 public lattice files read); slice stacks drawn from their own mesh (said); secure content refused with the reason; displacement said, not applied |

## Ledger

Every part of the file, from the outside in. One line per part. The XML elements are as the core specification names them; `p:` marks the production extension's attributes.

### Package (OPC zip)

Code: `web/src/import/zip.ts` (`unzip`), `web/src/import/threemf.ts` (`packageOf`)

- [ ] 🟡 **Zip central directory and entries (stored and deflated)** — all — Rodeo: reads — found from the end of the file; entries listed by name; entries compressed with any method other than stored or deflate refused; zip64 not checked. Names matched lower case, with forward slashes and no leading slash (`normal`)
- [ ] ⬜ **`[Content_Types].xml`** — all — Rodeo: — — not read; the model part is found through the relationships instead
- [ ] 🟡 **`_rels/.rels` relationship of type `…/3dmodel`** — all — Rodeo: reads — its Target is the root model part; without one, `3D/3dmodel.model` is used, then any `.model` entry; a package with none is refused ("no 3D model part in the package")
- [ ] ⬜ **Other relationships (thumbnail, texture, metadata, custom)** — all — Rodeo: — — not read
- [ ] 🟡 **Texture images (`texture2d` `path`, the package's `/3D/Textures/…`)** — materials 1.x — Rodeo: reads — a PNG or JPEG in the package is a texture; a missing or other type is said and its faces drawn plain. Relationships to textures are not read (the path is used directly)
- [ ] ⬜ **Thumbnails and other parts (`Metadata/`, `Auxiliary/`)** — all — Rodeo: — — not read
- [ ] 🟡 **Secure content (encrypted model parts, keystore, consumers)** — all — Rodeo: reads — a file whose `requiredextensions` names `sc` is refused with "secure content (encrypted parts), which isn't read"; the encrypted parts themselves are not read. No public secure-content file was found, so the refusal is checked on a built package only

### Model part: root element, units and metadata

Code: `web/src/import/threemf.ts` (`parse3mf`, `UNIT_MM`, `readModel`)

- [x] ✅ **`model` element `unit` (micron, millimeter, centimeter, inch, foot, meter)** — all — Rodeo: reads — millimetres per unit from a table, millimetres when no unit is given; a unit name outside the table counts as millimetres and is said in the import's warnings
- [ ] 🟡 **`model` element `requiredextensions`** — all — Rodeo: reads — by prefix: `sc` is refused; `b` (beam lattice), `s` (slices) and `d` (displacement) are read in part, and the import says which. `recommendedextensions` not read
- [ ] ⬜ **`metadata` and `metadatagroup` (name, preserve, type)** — all — Rodeo: — — not read
- [ ] ⬜ **`model` element `xml:lang`** — all — Rodeo: — — not read

### Resources: objects and their types

Code: `web/src/import/threemf.ts` (`readObject`, `PRINTED`, `emit`)

- [ ] 🟡 **`object` (id, type, name, pid, pindex)** — all — Rodeo: reads — its name is the part name (a build item's `partnumber` is the group); pid and pindex give its default colour; the `partnumber` attribute on an object is not read
- [ ] 🟡 **object type `model` and `surface`** — all — Rodeo: reads — their triangles come in
- [ ] 🟡 **object types `support`, `solidsupport` and `other`** — all — Rodeo: reads — left out, counted in `skipped` by their type name ("support" in the check)
- [ ] 🟡 **`mesh` `vertices` and `vertex` (x, y, z)** — all — Rodeo: reads — each coordinate with `Number`; a value that is not a number makes each triangle using that vertex a bad face
- [ ] 🟡 **`mesh` `triangles` and `triangle` (v1, v2, v3)** — all — Rodeo: reads — three corners; a triangle with two equal corners, an index out of range or a bad coordinate is a bad face, counted in `skipped`
- [ ] 🟡 **Triangle colour (`pid`, `p1`, else the object's `pid` and `pindex`, else the inherited colour)** — all — Rodeo: reads — the colour resource's entry at `p1`; a triangle with no colour is drawn without one
- [ ] ⬜ **Triangle `p2`, `p3` (per-vertex property indices, multi-properties)** — all — Rodeo: — — not read; only `p1` is used (a triangle's first corner colour, or a multi-property's first colour)
- [ ] 🟡 **`mesh` `beamlattice` (balls, beams, beamsets, lattice)** — all — Rodeo: reads — each beam (`v1`, `v2`, `r1`, `r2`, the lattice's `radius` by default, its `pid` and `p1`) is a six-sided strut closed flat at both ends, added to the object's triangles in its colour (`latticeTriangles`); each ball (`vindex`, `r`, the lattice's `ballradius`) an octahedron; the import says how many. Checked in `threemf.check.ts` (triangle counts, sides facing out) and on `variable_voronoi.3mf` (1,291 beams of varying radius, seen in the dev server), `pyramid_beamlattice.3mf` (391) and `spinal_implant.3mf` (11,821 beams beside its shell, 242,092 triangles). Not read: `cap1`/`cap2` and the lattice `cap` (sphere and hemisphere ends are drawn flat), `p2`, beamsets, `ballmode`, `minlength`, `precision`, and the `clippingmesh` and `representationmesh` the lattice may name (the representation mesh is drawn as any other object only if the build places it)
- [ ] 🟡 **`mesh` `slicestack` and `slice` (slice extension)** — all — Rodeo: reads — an object given only as a slice stack (no mesh) is counted as `slice stack`; one with its low-resolution mesh is drawn from that mesh and the import says so. The slices (`/2D/…` parts and their polygons) are not read

### Components and build

Code: `web/src/import/threemf.ts` (`readObject` for components, `parse3mf` for the build, `emit`, `MAX_DEPTH`)

- [ ] 🟡 **`components` and `component` (objectid, transform, path)** — all — Rodeo: reads — each placement of another object, its triangles taken through the component's transform; nesting past 16 levels, or a component that places an object already being placed (a cycle), is counted as "component" and left out
- [ ] 🟡 **`build` and `item` (objectid, transform, partnumber, path)** — all — Rodeo: reads — each item is drawn through its transform, and the item's `partnumber` (else the object's name) names its group; with two or more items the parts are grouped by item, with one they are not
- [ ] 🟡 **Build with no items** — all — Rodeo: reads — every object that no component places is drawn at the identity transform
- [ ] 🟡 **`transform` (12 numbers: the images of x, y and z, then the origin)** — all — Rodeo: reads — read as a row-major 4 × 4; a value that is not one of 12 finite numbers is taken as the identity, silently; a mirroring transform turns its triangles' corners round
- [ ] 🟡 **Production `p:path` on `component` and `item`** — all — Rodeo: reads — names another model part of the package (normalised); that part's objects and colour resources are read with its own ids, cached per part
- [ ] ⬜ **Production UUIDs (`p:UUID` on `model`, `object`, `build`, `item`, `component`)** — all — Rodeo: — — not read; the file's own identifiers are not kept

### Colours and materials

Code: `web/src/import/threemf.ts` (`readModel`, `hexColour`, `colourOf`)

- [ ] 🟡 **`basematerials` and `base` (displaycolor)** — materials 1.x — Rodeo: reads — each base's `displaycolor` as a colour, indexed by `p1` and the object's `pindex`; a colour that does not read is no colour
- [ ] 🟡 **`colorgroup` and `color` (color)** — materials 1.x — Rodeo: reads — as base materials, indexed the same way
- [ ] 🟡 **Alpha in colours (`#RRGGBBAA`)** — materials 1.x — Rodeo: reads — alpha below full becomes the part's opacity
- [ ] 🟡 **Parts split by colour** — all — Rodeo: reads — each object's triangles are one part per colour and name; an object split into several colours names its parts "name 1", "name 2"
- [ ] 🟡 **`texture2d` and `texture2dgroup` (with `tex2coord`)** — materials 1.x — Rodeo: reads — a triangle's three corners take their (u, v) from the group's `tex2coord` (`p1`, `p2`, `p3`), with the origin lower left, u right and v up, as the materials spec's section 3.1 says; the part takes the image as a texture, without a colour. Tile styles (`tilestyleu`, `tilestylev`) and the texture's filter are not read: 71 triangles of `multipletextures.3mf` go past the image's edge and are said
- [ ] 🟡 **`compositematerials` and `multiproperties` (mixed materials)** — materials 1.x — Rodeo: reads — a multi-property triangle takes the first colour of its pids, a composite the colour with the largest share; a triangle that mixes colours is said in the warnings and drawn in its first. Gradients between corners are not drawn (`p2`, `p3` not read)
- [ ] ⬜ **Displacement: `displacement2d`, `normvectorgroup`, `disp2dgroup`** — displacement — Rodeo: — — not read; a file that needs displacement says so (`d` in `requiredextensions`), and the maps are not applied

### Writer

Code: none

- [ ] ⬜ **3MF package and model part (core 1.x)** — all — Rodeo: — — not written; the export does not offer 3MF

## Open questions

- **History.** The reader came in with commit 87132a98 (2026-11-20). No writer exists.
- **Texture origin.** Taken as the spec says (lower left, v up), and the public textured files come in with their pictures. Whether the picture lands the right way up in the drawing was not compared by eye against the 3MF Consortium's render (`multipletextures.png` exists in the samples and is the next check).
- **Slice stacks** in the 3 public slice files (`box_sliced`, `sphere_sliced`, `torus_sliced`) each have a 12-face low-resolution mesh that is drawn; the slices they name are not read, so the drawing is the coarse shape, not the sliced one.
- **Secure content** was not tested on a file: no public secure-content sample was found. The refusal is checked on a built package only.
- **`p2` and `p3`** (the per-vertex property indices of the materials extension) are not read, so a triangle whose three corners have different colours takes the colour at `p1` only.
- **Empty objects** that hold only components are drawn as nothing and are not counted.
- **Unit default.** A model with no `unit` attribute is millimetres, the core's default.

## Next

1. Draw sphere and hemisphere beam ends (`cap`), apply the `clippingmesh` and prefer the `representationmesh` when the lattice names one. Moves the beam lattice line to ✅.
2. Read `p2` and `p3` (per-vertex colour gradients and the multi-property indices), so a gradient triangle comes in as the file gives it. Moves the `p2`/`p3` line to 🟡.
3. Read the slices (`/2D/…` parts) and draw a sliced object from them, not from its low-resolution mesh. Moves the slice stack line to ✅.
4. Read the tile styles (`tilestyleu`, `tilestylev`: wrap, mirror, clamp) on textures, so tiled triangles come in as tiled. Moves the texture line to ✅ once one tiled file is checked against its render.
5. Compare one textured public file's picture with the 3MF Consortium's render (`multipletextures.png`), to settle the texture origin in Open questions.
6. Read the production UUIDs, so a file made by a slicer keeps its object identities on the way back out. Moves the UUID line to 🟡.
7. Write a 3MF exporter for the core (build items with transforms, base materials for colours, the unit in millimetres). Moves the writer line from ⬜ and VERSIONS' export tick for 3MF core 1.x.
