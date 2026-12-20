# KML (.kml, .kmz)

KML is Google's XML format for places on the earth: placemarks, folders, styles and geometry with coordinates given as longitude, latitude and altitude. KMZ is a zip of a KML file, with any models or images it links beside it. The format is the OGC KML 2.2 standard (2008), free to read, and KML 2.3 (2015) is the later revision. Rodeo writes KML: the Export KML command (its dialog asks for the origin's latitude and longitude) turns a drawing's 3D faces into polygons placed on the ground. It reads KML now too, in the GIS import's sets (points, lines and polygons, the placemark's name, folder and ExtendedData as the attribute table), and a KMZ's COLLADA model is opened as a 3D model as before.

| | |
|---|---|
| Kind | geo |
| Extensions | `.kml`; `.kmz` (read as a COLLADA model inside, and as placemarks from its `doc.kml`, see below) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#kml-kml-kmz) has the KML 2.2 and 2.3 rows |
| Byte notes | none in FORMAT.md. The spec is the OGC KML 2.2 standard; KML 2.3 is the later revision, both free to read |
| Rodeo code | the package `@rodeo.build/kml` ([web/packages/kml](../../web/packages/kml)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). write: `web/packages/kml/src/write.ts` (`kmlDocument`, `kmlColour`); `web/src/app/kmlExport.ts` (the dialog, the origin's latitude and longitude, `MAX_TRIANGLES`). read: `web/packages/kml/src/read.ts` (`readKml`, `parseKml`, `readKmz`, `parseKmzPlacemarks`), with the parts shared with GeoJSON in `web/packages/shapefile/src/geo.ts`; `web/packages/collada/src/read.ts` (`parseKmz` reads the `doc.kml` Model link's `href` and the COLLADA model it names). The reader is reached from the shapefile import's picker and from a dropped or opened `.kml`, and a `.kmz` with no `.dae` in it (`web/src/app/app.ts` `kmzHoldsModel`; one with a model is a Collada import); the reader is also in Rust (`web/packages/kml/rust`, `readKml`, `parseKml`, `readKmz` and `parseKmzPlacemarks` step for step on codecs' XML and zip and shapefile's geo helpers, built to `kml.wasm`, 2026-12-09), which the editor's GIS import fetches the first time a KML or KMZ file is read; kmlDocument is in Rust too (2026-12-09, write.rs, op 4), and since 2026-12-12 `kmlDocument` routes to it once the program has handed the module over and the drawing has at least `MODULE_MIN_TRIANGLES` triangles (5,000 since 2026-12-14, was 100: a module nothing has warmed compiles its code on its first call, about 1.5 ms, and in Chromium the first call loses up to 3,000 triangles, though in fresh Node processes it wins from 1,000), or any number once operation 4 has run on the module (`moduleWritesKml`; the editor warms kml.wasm while Export KML asks, `web/src/app/formatWarm.ts`: one triangle then 0.07 ms against the TypeScript's 0.20 in Chromium, 1,000 2.0 against 2.3; kmlExportRoute.check.ts times unwarmed, warmed and reused first calls): the module's corner digits are written without the round trip through a number's text (see Open questions), and the gather is a Float64Array of the exact size. Measured on fresh processes' first calls (2026-12-14, the gate re-measured): the routed writer is about 1.7 times faster at 3,000 triangles and 3 times at 300,000 (311 ms against 949), and about 2.5 times faster on a public sample of 447,728 triangles (first call 360 to 415 ms against 890 to 900). The module wins warm at every size, but its first call costs 1.5 to 2 ms before any work (V8 compiles the functions the call reaches), so below 1,000 triangles the TypeScript's first call is as fast or faster (700 to 800 is level or slower in some runs) (the table is in RUST-COVERAGE.md) |
| Checks | `web/packages/kml/src/kmlWrite.check.ts` (the KML the writer produces); `web/packages/kml/src/kml.check.ts` (hand-written cases, the KMZ built in memory, and the round trip through the writer; `KML_SAMPLES` walks the public files, `GDAL_COUNTS` gives GDAL's counts); `web/packages/kml/src/kmlWasm.check.ts` (2026-12-09): `kml.wasm` against read.ts, the same sets or message to the bit, on 2,548 comparisons (made-up KML and KMZ of every geometry, folders, ExtendedData and styles, whole, cut and changed, folders nested 10,000 deep, and the 28 public samples) and a 16.2 MB file of 100,000 placemarks (read.ts 632 ms, kml.wasm 464 ms); `web/packages/kml/src/kmlWriteWasm.check.ts` (2026-12-09, extended 2026-12-12) compares kmlDocument's text with the TypeScript to the bit on 300 made-up drawings, a big one and 60,026 awkward numbers (ties at the ninth place, values near 1e-6, 15 and 16 significant digits, huge and tiny, signs, NaN); `web/packages/kml/src/kmlExportRoute.check.ts` (2026-12-12) times both writers on every public sample and on made-up drawings from 0 to 300,000 triangles either side of the gate, and fails when the gate routes a drawing the module writes slower (warm, or its first call on a fresh instance) or the text differs; 2026-12-12 kmlExportRoute.check.ts times each first call as the best of three fresh starts from a collected heap (`node --expose-gc`): 2026-12-14: each first call is timed in its own fresh process (the median of three), the module's first call is allowed 5% where its warm win is 20% or more, and the gate is 1,000 triangles (the module wins warm at every size, its first call loses below about 700 and is level or slower to about 800; the module's first call costs about 1.5 ms before any work, V8 compiling its functions); the rewritten write.rs and the table are in RUST-COVERAGE.md |
| References | OGC KML 2.2 standard (free); the open-source survey lists google/libkml (archived 2016, C++), FastKML.jl (MIT), KML-KMZ-Parser (no licence stated) and OSGeo/gdal (MIT, its autotest `ogr/data/kml` is the public file set below); no open KML 2.3 reader is in the survey |
| Test files | GDAL autotest `ogr/data/kml` (27 files, MIT, with GDAL's counts) and Google's `KML_Samples.kml` (licence not seen), in the openvwx-scratch version-samples folder `kml` (not in the repo). `docs/learn/files/site-model.kml` (Rodeo's own export, for the tutorials). No KMZ from Google Earth is in the set |
| Last swept | 2026-12-06 against `e308d46c` |

## Versions

A KML file names its version by its namespace: `http://www.opengis.net/kml/2.2` is the root's `xmlns`. Rodeo writes 2.2. The reader takes any namespace on the root, with or without a prefix, so 2.1 files and 2.2 files read alike. The rows are the ones in [docs/VERSIONS.md](../VERSIONS.md#kml-kml-kmz).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| KML 2.2 (OGC, 2008) | `xmlns="http://www.opengis.net/kml/2.2"` on `kml` | the element set Rodeo writes: `Document`, `Folder`, `Placemark`, `Style`, `Polygon`, `MultiGeometry`, `altitudeMode` | 🟡 written (VERSIONS.md ticks export); read as KML (`readKml`), with the geometry and folders of the ledger below, through the GIS import |
| KML 2.3 (OGC, 2015) | the same namespace, with the 2.3 additions (`gx:` extensions and `ExtendedData` rules) | the additions KML 2.3 makes to 2.2; Rodeo uses none in writing | 🟡 read: `gx:Track`, `gx:MultiTrack` and `gx:coord` (Google's extensions, as KML 2.2 files of Google Earth use them); no 2.3 file checked. Not written |

## Ledger

Every part of the KML Rodeo writes, and the KML parts it reads.

### Document and folders

Code: `web/packages/kml/src/write.ts` (`kmlDocument`, the `Document` and `Folder` lines); `web/packages/kml/src/read.ts` (`readKml`, the walk)

- [ ] 🟡 **`kml` root with its namespace** (`xmlns="http://www.opengis.net/kml/2.2"`) — KML 2.2 — Rodeo: writes, reads — written with the XML declaration in UTF-8; read with any namespace, including a prefix on every element (`kml:Placemark`); a root that is not `kml` is refused
- [ ] 🟡 **`Document` with `name`** — KML 2.2 — Rodeo: writes, reads — written as the export's name, XML-escaped; the reader walks through the Document, and its name is not used as a folder
- [x] ✅ **`Folder` with `name`, nested** — KML 2.2 — Rodeo: writes, reads — written one folder for each layer, named by the layer (checked on a round trip); read as the folder path joined with " / " for each placemark, nested folders included, unnamed folders skipped
- [ ] 🟡 **`description`, `Snippet`, `open`, `visibility`, `LookAt`, `Camera`** — KML 2.2 — Rodeo: writes, reads — `description` is read as the placemark's text, CDATA included; the rest are not written and not read
- [ ] 🟠 **`NetworkLink`, `Region`, `Lod`** — KML 2.2 — Rodeo: — — known to exist; a NetworkLink is not followed, and a region or level of detail is skipped with what it holds

### Placemarks

Code: `web/packages/kml/src/write.ts` (`kmlDocument`, the `Placemark` lines); `web/packages/kml/src/read.ts` (`readKml`, `attributesOf`)

- [x] ✅ **`Placemark` per object with `name`** — KML 2.2 — Rodeo: writes, reads — written one placemark per drawing object, named by the object; read as the `name` attribute (checked on a round trip: one feature per placemark)
- [ ] 🟡 **`styleUrl`** — KML 2.2 — Rodeo: writes, reads — written as the placemark's colour and opacity style, by id; read as the `styleUrl` attribute, but the Style itself is not read, so an imported placemark's colour is not kept
- [x] ✅ **`MultiGeometry`** — KML 2.2 — Rodeo: writes, reads — written as the object's faces in one multi-geometry; read with its members, and split by kind (one record per kind, with the placemark's attributes), with the non-conformant `MultiPoint`, `MultiLineString` and `MultiPolygon` wrappers that Google's own samples use read the same way
- [ ] 🟡 **`Point`, `LineString`, `LinearRing`, `gx:Track`, `gx:MultiTrack`** — KML 2.2 and Google's gx: — Rodeo: reads — read into the points and lines sets (a LinearRing on its own is a line); written: none, since the writer writes only polygons (the drawing's points and lines are not written)
- [ ] 🟡 **`Polygon` placemarks read into the polygons set** — KML 2.2 — Rodeo: reads — its outer ring and holes read; a polygon with no outer ring is dropped and counted
- [ ] 🟠 **`Model` with a COLLADA file** — KML 2.2 — Rodeo: — — a placemark with a model is counted in the notes and left out of the sets (the COLLADA file is not opened from a plain KML; a KMZ's COLLADA is opened as a 3D model, see KMZ)
- [ ] 🟡 **`GroundOverlay`** — KML 2.2 — Rodeo: reads — its `LatLonBox` (or `LatLonQuad`) read as its footprint on the ground, a polygon in the polygons set; a rotation is counted and not used; the image is not read; written: none
- [ ] 🟠 **`ScreenOverlay` and `PhotoOverlay`** — KML 2.2 — Rodeo: — — not on the ground, so not read; skipped

### Polygons and coordinates

Code: `web/packages/kml/src/write.ts` (`kmlDocument`, the `Polygon` line); `web/src/app/kmlExport.ts` (`MAX_TRIANGLES`, the origin); `web/packages/kml/src/read.ts` (`positionsOf`, `coordOf`, `geometryParts`)

- [ ] 🟡 **`Polygon` with `altitudeMode` `relativeToGround`** — KML 2.2 — Rodeo: writes — one polygon per triangle of the drawing's faces, with its altitude relative to the ground; read: the altitude is counted and not used, so `altitudeMode` is not read
- [x] ✅ **`outerBoundaryIs` with `LinearRing` and `coordinates`** — KML 2.2 — Rodeo: writes, reads — written as the triangle's three corners and the first again, as longitude, latitude, altitude; read as the polygon's outer ring, the closing point left off and the winding turned to the shapefile's (checked on a round trip: every triangle comes back with the same corners)
- [ ] 🟡 **`innerBoundaryIs` (holes)** — KML 2.2 — Rodeo: reads — read as the polygon's holes, every `innerBoundaryIs` in turn (checked with a hole); not written, since faces are triangles, so a hole is never written
- [x] ✅ **`coordinates` text** — KML 2.2 — Rodeo: reads — tuples separated by any whitespace (tabs and newlines too), each longitude,latitude[,altitude]; a comma with spaces round it is one separator; a tuple that is not two numbers is counted and skipped
- [ ] 🟡 **Origin and georeference** (the export dialog's latitude and longitude, with the north angle) — KML 2.2 (coordinates) — Rodeo: writes — the drawing's internal origin is placed at the given latitude and longitude; the dialog refuses latitudes outside ±90 and longitudes outside ±180
- [ ] 🟡 **Triangle limit** (`MAX_TRIANGLES = 250000`) — Rodeo's own — Rodeo: — — a larger drawing is refused with a message before writing; the number is the most Google Earth shows
- [ ] 🟡 **`altitudeMode` other than `relativeToGround`** (`absolute`, `clampToGround`) — KML 2.2 — Rodeo: — — not written; read as altitude counted and not used in plan

### Styles

Code: `web/packages/kml/src/write.ts` (`kmlDocument`, the `Style` line, `kmlColour`)

- [ ] 🟡 **`Style` with `PolyStyle` `color` and `outline`** — KML 2.2 — Rodeo: writes — colour as `aabbggrr` (alpha, blue, green, red), with the outline off; not read (Styles are skipped by the reader)
- [ ] 🟡 **`LineStyle` `width` 0** — KML 2.2 — Rodeo: writes — the lines are zero width, since the polygons carry no outline
- [ ] 🟠 **`IconStyle`, `LabelStyle`, `BalloonStyle`, `ListStyle`** — KML 2.2 — Rodeo: — — not written; skipped by the reader with the Style element
- [ ] 🟠 **`StyleMap` (normal and highlight)** — KML 2.2 — Rodeo: — — not written; skipped by the reader

### ExtendedData

Code: `web/packages/kml/src/read.ts` (`attributesOf`)

- [x] ✅ **`ExtendedData` with `Data` (`name`, `value`)** — KML 2.2 — Rodeo: reads — each `Data` named by its `name` attribute is an attribute of the placemark, its `value` child as text (an unnamed Data is skipped)
- [x] ✅ **`ExtendedData` with `SchemaData` and `SimpleData`** — KML 2.2 — Rodeo: reads — each `SimpleData` named by its `name` is an attribute, its text as the value

### KMZ

Code: `web/packages/collada/src/read.ts` (`parseKmz`); `web/packages/kml/src/read.ts` (`readKmz`, `parseKmzPlacemarks`)

- [ ] 🟡 **KMZ zip containing `doc.kml` with a `Model` `Link` `href`** — KML 2.2 (KMZ) — Rodeo: reads — the zip's `doc.kml` (or else its first `.kml`) is read for placemarks; a model link's COLLADA file is opened as a 3D model by `collada.ts` as before (the two readers are separate)
- [ ] 🟠 **KMZ `Icon` and ground overlay images in the zip** — KML 2.2 (KMZ) — Rodeo: — — the images are not read; a ground overlay's footprint is read (see Placemarks)
- [ ] ⬜ **KMZ written by Rodeo** — KML 2.2 (KMZ) — Rodeo: — — not written; Export KML writes the plain `.kml` text, not a zip

### Reading plain KML

Code: `web/packages/kml/src/read.ts` (`readKml`, `parseKml`)

- [ ] 🟡 **Plain KML placemarks and geometry** — KML 2.2 — Rodeo: reads — the reader reads a `.kml` into the GIS import's sets (checked on GDAL's 27 autotest files and Google's sample page: the placemark counts agree with GDAL's except for the empty geometries noted below); not yet reached from the file picker, so a `.kml` is still not opened as a drawing

## Open questions

- Reader fix (2026-12-09, with the Rust port; the 28 public samples read the same before and after): a placemark's attributes start with no prototype, so an ExtendedData field named `__proto__` is kept as a field.
- **Triangles as polygons.** Each drawing face is written as a polygon, so a curved surface becomes many small polygons. Whether Google Earth shows them as intended at the 250,000 limit has not been checked in Earth.
- **Ground position from the dialog only.** The origin's latitude and longitude and north angle come from the dialog, not from a georeferenced drawing. A drawing that already has a site location is not used for this.
- **No `.kmz` file is written** even though the export is a 3D geometry file, so a model in Google Earth needs the plain `.kml`. Whether users expect a zip is not recorded.
- **KML 2.3 additions are not checked** against a 2.3 reader; Rodeo writes 2.2 only, and reads the `gx:` track extensions only.
- **Empty geometry.** GDAL keeps a placemark whose geometry is typed but empty (`<LineString/>`, `<Point><coordinates/></Point>`) as a feature of that kind; Rodeo counts it as "no usable geometry" and leaves it out. The difference is 9 placemarks in GDAL's `geometries.kml` (GDAL null 3, Rodeo 12) and one in `kml_with_space_content_in_coordinates.kml`. Nothing is drawn for either, so this is not decided as a fix.
- **Google's KML_Samples.kml** has a GroundOverlay with a rotation, read unrotated (counted in the notes). GDAL reads 21 features in it and Rodeo 21 too, since the ground overlays are read as their footprints.
- **Writer's number text** (2026-12-12): each corner's longitude, latitude (9 places) and height (3 places) is written as `String(Number(v.toFixed(places)))`. The module writes the toFixed digits directly, with the trailing zeros taken off, when they hold 15 significant digits or fewer and the number is at least 1e-6 (a decimal of up to 15 digits is the one nearest its double, whose shortest text is that decimal again). Any other number takes the Number round trip, so the two agree on every number; kmlWriteWasm.check.ts's awkward block is what holds this.
- **Model placemarks** are counted in the notes, not in the skipped count the import's message shows (that count is for MultiPatch features in shapefiles). Whether the message should name them is not decided.

## Next

1. Write `innerBoundaryIs` for faces with holes, instead of splitting them into triangles. Moves the holes line's "not written" part to ✅ (the read side is done).
2. Write `Point` and `LineString` placemarks for the drawing's points and lines, not only faces. Moves the point and line line from 🟡 to ✅.
3. Write a KMZ (zip of the `.kml` and its models) so models and images travel with the file. Moves the KMZ written line from ⬜ to 🟡.
4. Write `Model` placemarks linking a COLLADA file, so Google Earth shows the 3D objects instead of triangles. Moves the Model line from 🟠 to 🟡.
5. Write `GroundOverlay` for a sheet image placed at its georeference. Moves the overlay line from ⬜ to 🟡.
6. Check the output in Google Earth, or with a KML 2.2 validator, so the ✅ lines can be ticked. Moves the Polygon and Placemark lines from 🟡 to ✅ once checked.
7. Read KML 2.3 additions beyond the `gx:` tracks (for example `gx:Tour`, `gx:Playlist`) if a file uses them. Extends the KML 2.3 row's read side, which stays 🟡 until a 2.3 file is checked.
