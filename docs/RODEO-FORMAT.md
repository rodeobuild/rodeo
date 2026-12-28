# The Rodeo file (.rodeo)

A `.rodeo` file is Rodeo's own drawing file. File › New makes one, and Save writes one for any drawing that hasn't got a file of a format Rodeo writes. It holds the drawing Rodeo edits **and every file the drawing came from, byte for byte**, so nothing about an opened or imported SketchUp, Archicad, Rhino, Revit, IFC, DWG or any other file is lost by saving it as a `.rodeo`, and a file opened and not changed can always be written back out exactly as it was.

Vectorworks (`.vwx`) is one of the formats Rodeo reads and writes, like DXF, Rhino or SketchUp; it is no longer the default.

This page is the specification. The code is `web/packages/vwx/src/rodeoFile.ts`; its check is `web/packages/vwx/src/rodeoFile.check.ts`.

## Container

A `.rodeo` file is a ZIP archive, so any unzip tool can list and extract what is in it.

- Every entry is **stored** (method 0, no compression): the drawing is compressed inside its own encoding, and the files kept are usually compressed already. A stored entry is one run of bytes in the file, so Rodeo reads any part of it by range without reading the rest (a multi-gigabyte drawing opens a slice at a time).
- Names are UTF-8 (general-purpose flag bit 11).
- Every entry but `mimetype` carries ZIP64 sizes (extra field `0x0001` in its local header with both sizes, and in its central directory entry with both sizes and its local header's offset; the 32-bit fields hold `0xFFFFFFFF`), and the archive ends with a ZIP64 end of central directory record and locator before the classic end record. So there's one layout at every size, past 4 GB too.
- No data descriptors: a local header is written first with its sizes and CRC as zero and patched once its entry is written.
- CRC-32s are correct for every entry, so `unzip -t` and Python's `zipfile` test the archive clean.
- A reader checks each entry it reads against its CRC-32 and refuses a damaged one by its path. Rodeo checks the model and each kept file up to 256 MB when it opens the file, and every entry it reads into memory.

## Entries

In this order (readers find entries through the central directory, never by position, except `mimetype`):

| Path | What |
|---|---|
| `mimetype` | `application/vnd.rodeo.drawing`, ASCII, no newline. First, with no extra field, so a file sniffer sees `PK\x03\x04`, `mimetype` at offset 30 and this text at offset 38 (as ODF and EPUB do). |
| `model/drawing` | The drawing Rodeo edits: its layers, objects, classes, sheets, viewports, records, symbols, textures and worksheets. |
| `model/settings.json` | What goes with the drawing outside its records, below. |
| `sources/<id>/<file name>` | Each file the drawing came from, byte for byte, under its own name. |
| `extras/<id>/<key>.json` | What an exporter needs, beyond the file itself, to write that file back (for a Rhino file, its objects' prints as they came in). |
| `rodeo.json` | The manifest (below). Last, as only then are every entry's size and CRC known. |

A reader ignores entries it doesn't know. Rodeo writes only the entries it has, so an entry another program added is not kept when Rodeo saves the file again.

## The manifest (`rodeo.json`)

UTF-8 JSON:

```json
{
  "format": "rodeo",
  "version": 1,
  "app": "Rodeo main-CE1Fe6Ck",
  "saved": "2026-12-05T18:00:00.000Z",
  "model": { "path": "model/drawing", "encoding": "vwx-records", "size": 18234 },
  "sources": [
    {
      "id": "s1",
      "name": "house.3dm",
      "format": "3dm",
      "role": "opened",
      "at": "2026-12-05T17:40:12.000Z",
      "edited": false,
      "path": "sources/s1/house.3dm",
      "size": 1048576,
      "crc32": 305419896,
      "extras": { "rhino-prints": "extras/s1/rhino-prints.json" }
    }
  ]
}
```

- `version` is this specification's version. A reader refuses a file whose version is newer than it knows, saying so.
- `model.encoding` names how `model/drawing` is written. Version 1 has one encoding, `vwx-records`: the record store Rodeo's drawing engine edits, written in the Vectorworks 2026 record layout (the layout `FORMAT.md` describes). It is an encoding of the model, not the file's format: a future encoding can replace it without changing the container, and readers go by this name.
- `sources[].format` is the converter's id for the file's format (`convert/formats.ts`: "3dm", "pln", "rvt", "skp", "dwg"…), or "" when Rodeo doesn't know it. These ids are fixed: a format Rodeo renames keeps its id, so a file saved before still reads as that format.
- `role` is `opened` (the drawing was made by opening this file) or `imported` (it came into a drawing that was already open, File › Import).
- `edited` is whether the drawing has changed since this file came in (any edit, undone or not; only meaningful for `opened`). While it is false, saving the drawing in that file's own format writes the kept file as it is.
- `at` is when it came in. `size` and `crc32` are the kept file's.
- `extras` maps a key to the path of an entry under `extras/<id>/`.

## Settings (`model/settings.json`)

A JSON object with what Rodeo keeps beside the drawing, each under its name and only when there is one:

| Name | What |
|---|---|
| `views` | The saved views, in order: centre and scale, active layer and class, layer and class options and visibility, and the 3D camera of a view saved in 3D |
| `workingPlanes` | The saved working planes |
| `georef` | The drawing's place on the Earth |
| `render` | The render settings |

While a drawing is open these are in the browser, under its file name (`web/src/app/fileSettings.ts`). Saving writes them here. Opening takes them from here, unless only the browser's have changed since the last save. A file with no such entry (saved before 28 December 2026) opens with what the browser has.

## What is kept, and what isn't

- A file opened in any format but Vectorworks is kept as a source (`opened`); a file imported into an open drawing is kept too (`imported`). A Vectorworks file is not kept as a source: the drawing *is* that file's records, every one, kept and written back as they were read.
- Pictures dropped in, spreadsheets, libraries and plug-ins brought in are part of the drawing, not sources.
- A source stays in the file across saves until the drawing is closed and saved as another format. Saving as `.rodeo` keeps them; saving in another format writes only that format.

## Writing back

- Save As (or Export) in the format of a source that was `opened`, with `edited` false: Rodeo writes that kept file as it is.
- A Rhino source, edited: Rodeo writes the drawing back over the kept file (web/packages/rhino/src/rhinoTrip.ts) so what wasn't changed stays as Rhino saved it, after the drawing was saved and reopened too.
- Otherwise the format's writer writes the drawing.
- File › Export › Original Files… writes each kept source out as it was.

## Point clouds

A scan (LAS, LAZ, E57, PLY of vertices alone, a Rhino point cloud, a Houdini file of points, 3D Tiles points, glTF
point primitives) comes into the drawing as point-cloud objects: one a classification, or one a cloud the file names.
Each is a Vectorworks plug-in object (record type 86) of the plug-in "Rodeo Point Cloud", so it lives in `model/drawing`
like any object: it is in a layer and a class, has a name, is placed by its matrix, and copies, undoes and saves as one
object. Vectorworks, which has no such plug-in, keeps it as an unknown plug-in object.

- **Matrix** (the plug-in object's, at +0xf0: 12 × f64, the x, y and z axes' images, then the origin): the origin is
  the middle of the points' box when they came in, so the 32-bit floats below keep their precision; its z includes the
  layer's elevation. Moving or turning the object changes only this.
- **Parameters** (its parameter record, the plug-in's format): `Points` (a real: the count), `Colour` (a pop-up:
  `Scan`, `Intensity`, `Height` or `Class`), `Point Size` (a real: pixels, 1 to 64), `Source` (text: the file it came
  from). Object Info shows them; `Points` and `Source` can't be edited.
- **Points**: one aux record of its own (record type 76) among the object's children, after the parameter record. Its
  first 0x50 bytes are the aux header; then, from the record's start:

| Offset | Size | Field |
|---|---|---|
| 0x50 | 4 | the tag `CPDR` (it reads "RDPC" backwards, as Vectorworks stores tags) |
| 0x54 | u32 | layout version: 1 |
| 0x58 | u32 | flags: 1 colour, 2 intensity, 4 classification |
| 0x5c | u32 | 0 |
| 0x60 | f64 | the point count, n |
| 0x68 | 6 × f64 | the points' box in the object's frame: x0, y0, z0, x1, y1, z1 (mm) |
| 0x98 | 2 × i32 | how far the import moved the scan to bring it near the origin: whole metres of x and y; 0, 0 when it wasn't. A LAS export adds it back, so a survey keeps its coordinates |
| 0xa0 | n × 3 × f32 | x, y, z of each point (mm, from the object's origin, in its frame) |
| then | n × 3 × u8 | red, green, blue, when flag 1 |
| then | 0 or 1, n × u16 | a byte to an even offset, then each point's intensity, when flag 2 |
| then | n × u8 | each point's classification (LAS codes), when flag 4 |

All numbers are little-endian. A record is never changed in place: an edit that changes points writes a new record, so
undo, copies and saves share one buffer. The code is `web/packages/vwx/src/cloudObject.ts` (`cloudBody`, `readCloud`),
placed by `addPointCloud` and `addMeshModel` (`web/packages/vwx/src/edit.ts`). A file keeps at most 40,000,000 points
from one scan (`CLOUD_POINTS_MAX`); past it the readers keep 1 in n and say so.

## Reading

1. Read the last 65,535 + 22 + 20 bytes (the longest comment, the end of central directory record, and the ZIP64 locator before it). Search back from 22 bytes before the end for the end record's signature `PK\x05\x06`. If the 20 bytes before it are a ZIP64 locator (`PK\x06\x07`), read the ZIP64 end record where the locator points and take the entry count, directory size and directory offset from it.
2. Read the central directory; for each entry, its local header's offset; read each local header (30 bytes, then its name and extra lengths) to find where its data starts. Refuse a file with a compressed entry, or with a path listed twice.
3. Read `rodeo.json`; check its CRC-32, then `format` and `version`.
4. Check each entry's CRC-32 when reading it, and refuse a damaged one by its path.
5. The model is the byte range of `model/drawing`; sources are the byte ranges of their paths.

## Versions

| Version | Rodeo | What changed |
|---|---|---|
| 1 | December 2026 | First version |
