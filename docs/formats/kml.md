# KML (.kml, .kmz)

KML is Google's XML format for places on the earth: placemarks, folders, styles and geometry with coordinates given as longitude, latitude and altitude. KMZ is a zip of a KML file, with any models or images it links beside it. The format is the OGC KML 2.2 standard (2008), free to read, and KML 2.3 (2015) is the later revision. Rodeo writes KML: the Export KML command (its dialog asks for the origin's latitude and longitude) turns a drawing's 3D faces into polygons placed on the ground. It reads KMZ only partly: a KMZ's COLLADA model is opened as a 3D model, and a plain KML file is not opened.

| | |
|---|---|
| Kind | geo |
| Extensions | `.kml`; `.kmz` (read only as a COLLADA model inside, see below) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#kml-kml-kmz) has the KML 2.2 and 2.3 rows |
| Byte notes | none in FORMAT.md. The spec is the OGC KML 2.2 standard; KML 2.3 is the later revision, both free to read |
| Rodeo code | write: `web/src/export/kml.ts` (`kmlDocument`, `kmlColour`); `web/src/app/kmlExport.ts` (the dialog, the origin's latitude and longitude, `MAX_TRIANGLES`); read: `web/src/import/collada.ts` (`parseKmz` reads the `doc.kml` Model link's `href` and the COLLADA model it names) |
| Checks | `web/src/export/kml.check.ts` (the KML the writer produces) |
| References | OGC KML 2.2 standard (free); the open-source survey lists google/libkml (archived 2016, C++), FastKML.jl (MIT), KML-KMZ-Parser (no licence stated) and OSGeo/gdal; no open KML 2.3 reader is in the survey |
| Test files | `docs/learn/files/site-model.kml` (Rodeo's own export, for the tutorials). No KML or KMZ from Google Earth or another program is in the repo |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

A KML file names its version by its namespace: `http://www.opengis.net/kml/2.2` is the root's `xmlns`. Rodeo writes 2.2. The rows are the ones in [docs/VERSIONS.md](../VERSIONS.md#kml-kml-kmz).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| KML 2.2 (OGC, 2008) | `xmlns="http://www.opengis.net/kml/2.2"` on `kml` | the element set Rodeo writes: `Document`, `Folder`, `Placemark`, `Style`, `Polygon`, `MultiGeometry`, `altitudeMode` | 🟡 written (VERSIONS.md ticks export); not read as KML; the KMZ COLLADA link is read |
| KML 2.3 (OGC, 2015) | the same namespace, with the 2.3 additions (`gx:` extensions and `ExtendedData` rules) | the additions KML 2.3 makes to 2.2; Rodeo uses none | ⬜ not read; not written |

## Ledger

Every part of the KML Rodeo writes, and the KMZ parts it reads.

### Document and folders

Code: `web/src/export/kml.ts` (`kmlDocument`, the `Document` and `Folder` lines)

- [ ] 🟡 **`kml` root with its namespace** (`xmlns="http://www.opengis.net/kml/2.2"`) — KML 2.2 — Rodeo: writes — one root per file, with the XML declaration in UTF-8
- [ ] 🟡 **`Document` with `name`** — KML 2.2 — Rodeo: writes — the export's name, XML-escaped
- [ ] 🟡 **`Folder` with `name` per layer** — KML 2.2 — Rodeo: writes — one folder for each layer exported, named by the layer
- [ ] ⬜ **`description`, `Snippet`, `open`, `visibility`, `LookAt`, `Camera`** — KML 2.2 — Rodeo: — — not written
- [ ] ⬜ **`NetworkLink`, `Region`, `Lod`** — KML 2.2 — Rodeo: — — not written

### Placemarks

Code: `web/src/export/kml.ts` (`kmlDocument`, the `Placemark` lines)

- [ ] 🟡 **`Placemark` per object with `name`** — KML 2.2 — Rodeo: writes — one placemark for each drawing object, named by the object's name
- [ ] 🟡 **`styleUrl`** — KML 2.2 — Rodeo: writes — the placemark's colour and opacity style, by id
- [ ] 🟡 **`MultiGeometry`** — KML 2.2 — Rodeo: writes — the object's faces as one multi-geometry
- [ ] ⬜ **`Point`, `LineString`, `LinearRing`, `Model`, `gx:Track` as placemark geometry** — KML 2.2 — Rodeo: — — only polygons are written; points and lines of the drawing are not
- [ ] ⬜ **`Model` with a COLLADA file** — KML 2.2 — Rodeo: — — not written; a model inside a KMZ is read (see the KMZ line below) but not written
- [ ] ⬜ **`GroundOverlay` and `ScreenOverlay`** — KML 2.2 — Rodeo: — — not written; a sheet image is not placed on the ground

### Polygons and coordinates

Code: `web/src/export/kml.ts` (`kmlDocument`, the `Polygon` line); `web/src/app/kmlExport.ts` (`MAX_TRIANGLES`, the origin)

- [ ] 🟡 **`Polygon` with `altitudeMode` `relativeToGround`** — KML 2.2 — Rodeo: writes — one polygon per triangle of the drawing's faces, with its altitude relative to the ground
- [ ] 🟡 **`outerBoundaryIs` with `LinearRing` and `coordinates`** — KML 2.2 — Rodeo: writes — the triangle's three corners and the first again, as longitude, latitude, altitude
- [ ] ⬜ **`innerBoundaryIs` (holes)** — KML 2.2 — Rodeo: — — not written; faces are triangles, so a hole is never written
- [ ] 🟡 **Origin and georeference** (the export dialog's latitude and longitude, with the north angle) — KML 2.2 (coordinates) — Rodeo: writes — the drawing's internal origin is placed at the given latitude and longitude; the dialog refuses latitudes outside ±90 and longitudes outside ±180
- [ ] 🟡 **Triangle limit** (`MAX_TRIANGLES = 250000`) — Rodeo's own — Rodeo: — — a larger drawing is refused with a message before writing; the number is the most Google Earth shows
- [ ] ⬜ **`altitudeMode` other than `relativeToGround`** (`absolute`, `clampToGround`) — KML 2.2 — Rodeo: — — not written

### Styles

Code: `web/src/export/kml.ts` (`kmlDocument`, the `Style` line, `kmlColour`)

- [ ] 🟡 **`Style` with `PolyStyle` `color` and `outline`** — KML 2.2 — Rodeo: writes — colour as `aabbggrr` (alpha, blue, green, red), with the outline off
- [ ] 🟡 **`LineStyle` `width` 0** — KML 2.2 — Rodeo: writes — the lines are zero width, since the polygons carry no outline
- [ ] ⬜ **`IconStyle`, `LabelStyle`, `BalloonStyle`, `ListStyle`** — KML 2.2 — Rodeo: — — not written
- [ ] ⬜ **`StyleMap` (normal and highlight)** — KML 2.2 — Rodeo: — — not written

### KMZ

Code: `web/src/import/collada.ts` (`parseKmz`)

- [ ] 🟡 **KMZ zip containing `doc.kml` with a `Model` `Link` `href`** — KML 2.2 (KMZ) — Rodeo: reads — the zip's `doc.kml` is read for the model's link; the COLLADA file it names is opened as a 3D model
- [ ] ⬜ **KMZ `Icon` and `ground overlay` images in the zip** — KML 2.2 (KMZ) — Rodeo: — — not read
- [ ] ⬜ **KMZ written by Rodeo** — KML 2.2 (KMZ) — Rodeo: — — not written; Export KML writes the plain `.kml` text, not a zip

### Reading plain KML

Code: `web/src/app/app.ts` (`openFile`)

- [ ] ⬜ **Plain KML placemarks and geometry** — KML 2.2 — Rodeo: — — not read; a .kml file is not opened as a drawing

## Open questions

- **Triangles as polygons.** Each drawing face is written as a polygon, so a curved surface becomes many small polygons. Whether Google Earth shows them as intended at the 250,000 limit has not been checked in Earth.
- **Ground position from the dialog only.** The origin's latitude and longitude and north angle come from the dialog, not from a georeferenced drawing. A drawing that already has a site location is not used for this.
- **No `.kmz` file is written** even though the export is a 3D geometry file, so a model in Google Earth needs the plain `.kml`. Whether users expect a zip is not recorded.
- **KML 2.3 additions are not checked** against a 2.3 reader; Rodeo writes 2.2 only.

## Next

1. Read plain KML placemarks, `Polygon`, `LineString` and `Point` geometry back into drawing objects, so Rodeo can open its own export and other KML. Moves the plain reading line from ⬜ to 🟡.
2. Write `innerBoundaryIs` for faces with holes, instead of splitting them into triangles. Moves the holes line from ⬜ to 🟡.
3. Write `Point` and `LineString` placemarks for the drawing's points and lines, not only faces. Moves the point and line geometry line from ⬜ to 🟡.
4. Write a KMZ (zip of the `.kml` and its models) so models and images travel with the file. Moves the KMZ written line from ⬜ to 🟡.
5. Write `Model` placemarks linking a COLLADA file, so Google Earth shows the 3D objects instead of triangles. Moves the Model line from ⬜ to 🟡.
6. Write `GroundOverlay` for a sheet image placed at its georeference. Moves the overlay line from ⬜ to 🟡.
7. Check the output in Google Earth, or with a KML 2.2 validator, so the ✅ lines can be ticked. Moves the Polygon and Placemark lines from 🟡 to ✅ once checked.
8. Read KML 2.3 additions (the `gx:` extensions) if a file uses them. Moves the KML 2.3 row from ⬜ to 🟡.
