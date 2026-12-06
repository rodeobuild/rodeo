# AMF (.amf)

AMF (Additive Manufacturing File Format) is the XML format for 3D-printing models, a successor to STL that carries units, colour, materials, textures, several objects and how they are placed. Its specification is ISO/ASTM 52915 (paid); the 2013 version 1.1 that VERSIONS.md lists was, from memory, issued under an ASTM designation of its own (F2915). A file is XML, often zipped with its textures beside it. Little software writes AMF in practice, and 3MF has largely taken its place. Rodeo has no AMF import or export.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.amf` (a zipped AMF is also `.amf`, a ZIP with the XML inside) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#amf-amf) has one row, AMF 1.1 (2013) |
| Byte notes | none yet. The specification is ISO/ASTM 52915 (paid); the survey could not reach its text |
| Rodeo code | none yet. The ZIP reader `web/src/import/zip.ts` is what 3MF uses to open its package, and an AMF archive would use the same reader; the 3MF reader `web/src/import/threemf.ts` is the closest model for the mesh part |
| Checks | none yet |
| References | ISO/ASTM 52915 (paid). Open source from the survey: CadQuery/cadquery (Apache-2.0, Python; `exporters/amf.py` writes AMF from OpenCASCADE); lua-amf/lua-amf (old, licence NOASSERTION); ohjeongwook/AMFParser (a web-traffic AMF parser, not this format, no licence) |
| Test files | none checked yet. CadQuery's exporter can write a test file from a known model |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

The root is `<amf>` with a `unit` attribute. The version marker on the root is not checked against a file here, and the survey found no AMF reader with a version table.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| AMF 1.1 (2013) | `<amf unit="...">` root; version marker not verified | the version VERSIONS.md lists; the first in the survey's list | ⬜ not read |
| ISO/ASTM 52915 (AMF 1.2, 2016) | the later standard document, from memory; the file marker not checked | the later revision of the same format; the changes from 1.1 are not read here | ⬜ not read. No VERSIONS.md row yet |

## Ledger

The parts follow the AMF structure as its specification names them. Element names are from the standard as recalled; the spec is paid, so each must be checked before it is built on.

### Container and root

Code: none yet

- [ ] ⬜ **ZIP container** — all — Rodeo: — — a zip of the `.amf` XML and any textures beside it; a plain XML file is also allowed; `web/src/import/zip.ts` reads zips in general
- [ ] ⬜ **`amf` root with `unit`** — all — Rodeo: — — `unit` is one of `millimeter` (the default), `inch`, `feet`, `meter` or `micron`, and scales every coordinate in the file
- [ ] ⬜ **`amf` root `version` and `xmlns` marker** — 1.1 on — Rodeo: — — the standard's version, read as text; not checked against any file

### Metadata

Code: none yet

- [ ] ⬜ **`metadata` with `type` and value** — all — Rodeo: — — name-and-value pairs on the file, an object, a material or a volume: `name`, `description`, `author`, `date`, `version`, `copyright`, `license` and others the standard lists
- [ ] ⬜ **`metadata` on an object or volume** — all — Rodeo: — — the same pairs attached to a single part; kept as text

### Material and colour

Code: none yet

- [ ] ⬜ **`material` with `id`** — all — Rodeo: — — a material that volumes name by `materialid`; holds its own colour, metadata and textures
- [ ] ⬜ **`color` with `r`, `g`, `b`, `a` (0 to 1)** — all — Rodeo: — — colour on a material, a volume or an object; `a` is the opacity
- [ ] ⬜ **`texture` with `id`, `width`, `height`, `depth`, `type`, `tiled`** — all — Rodeo: — — an image (PNG or JPEG in the zip) with its size, and whether it tiles; used by `texmap` on triangles
- [ ] ⬜ **Texture coordinates on triangles (`texmap` per triangle)** — all — Rodeo: — — the (u, v) coordinates of each corner, and which texture applies
- [ ] ⬜ **`composite` material (a mix of two materials)** — all — Rodeo: — — a material made of two others by ratio; not read

### Object and mesh

Code: none yet

- [ ] ⬜ **`object` with `id`** — all — Rodeo: — — one printable object; holds a `mesh` (and so the volumes), and metadata
- [ ] ⬜ **`mesh` with `vertices` and `volume`** — all — Rodeo: — — the object's vertex list and its volumes; a mesh is made of volumes, each a closed set of triangles
- [ ] ⬜ **`vertices` with `vertex` and `coordinates` (`x`, `y`, `z`)** — all — Rodeo: — — each vertex's position in the file's unit
- [ ] ⬜ **`volume` with `materialid` and optional `color`** — all — Rodeo: — — a group of triangles of one material; a volume can hold a separate part of a multi-material print
- [ ] ⬜ **`triangle` with `v1`, `v2`, `v3`** — all — Rodeo: — — three vertex indexes in counter-clockwise order (outward normal by the right-hand rule), per the spec
- [ ] ⬜ **Triangle normals (`normal` per triangle)** — all — Rodeo: — — a normal the file may give; the reader can calculate it from the corners instead
- [ ] ⬜ **Curved triangles (edge normals, `curved` triangles)** — 1.1 on — Rodeo: — — a triangle whose edges are curved: each edge has normal vectors at its ends that shape the curve between the three vertices; the surface is smooth, not flat; no reader here handles the curve
- [ ] ⬜ **`object` placed by a `constellation` instead of its own `mesh`** — all — Rodeo: — — an object can be a placed copy of another object's mesh, not hold a mesh of its own

### Constellation

Code: none yet

- [ ] ⬜ **`constellation` with `id` and `instance`** — all — Rodeo: — — a set of placed instances of other objects
- [ ] ⬜ **`instance` with `objectid`, `deltax`, `deltay`, `deltaz`, `rx`, `ry`, `rz`, `scale`** — all — Rodeo: — — one placed copy of an object: a move, a rotation in degrees and a scale
- [ ] ⬜ **`constellation` nesting** — all — Rodeo: — — a constellation may place another constellation; not read

### Texture files and archive

Code: none yet

- [ ] ⬜ **Texture image files in the zip (PNG, JPEG)** — all — Rodeo: — — the image each `texture` names, stored beside the XML in the same zip
- [ ] ⬜ **Units frame** — all — Rodeo: — — the `unit` on the root gives the file's scale, as a 3MF file's units do; `threemf.ts` has this for its own package

## Open questions

- The ISO/ASTM 52915 text was not reached (paid), so element names and the `curved` triangle format are from memory of the AMF standard. Each must be read from the standard before a reader is built on it.
- Whether the 1.1 (ASTM F2915, 2013) and the ISO/ASTM 52915 (AMF 1.2, 2016) differ in the mesh is not confirmed here; VERSIONS.md lists only 1.1.
- No AMF file from any program is in the repo or the survey, so no real file has been checked against this page.
- Curved triangle edge normals: the survey does not say which open tool, if any, reads them.

## Next

1. Get the ISO/ASTM 52915 text (paid, or a copy the user has) and check the element names and `unit` values above before anything is built.
2. Read a plain (unzipped) AMF object's `mesh` with `vertices`, `volume` and `triangle` into `MeshPart` faces with the root `unit` applied (lines `vertices`, `volume`, `triangle`, `unit`), modelled on `web/src/import/threemf.ts`.
3. Read `color` and `material` (volume colour first, then `materialid`), then `texture` with `texmap` (lines `color`, `material`, `texture`).
4. Read the ZIP container through `web/src/import/zip.ts` (line `ZIP container`).
5. Read `constellation` and `instance` placement (lines `constellation`, `instance`).
6. Curved triangles last, once the standard text is in hand (line `Curved triangles`).
