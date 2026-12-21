# Rodeo file (.rodeo)

The Rodeo file is Rodeo's own drawing file, and the only format here whose spec Rodeo defines. It is a ZIP archive of stored (uncompressed) entries with ZIP64 sizes: `mimetype` first, the drawing Rodeo edits as `model/drawing`, every file the drawing came from byte for byte under `sources/`, what an exporter needs to write one back under `extras/`, and the manifest `rodeo.json` last. Any unzip tool lists it. The drawing inside is the record store Rodeo's engine edits, in the Vectorworks 2026 record layout ([FORMAT.md](../../FORMAT.md)), so the container is Rodeo's and the model's bytes are the Vectorworks layout's. Rodeo writes it by default (File › New makes one) and reads it by byte range.

| | |
|---|---|
| Kind | program |
| Extensions | `.rodeo` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#rodeo-file-rodeo-rodeo) has the import/export tick for version 1 |
| Byte notes | [docs/RODEO-FORMAT.md](../RODEO-FORMAT.md) is the specification; the model's records are in [FORMAT.md](../../FORMAT.md) |
| Rodeo code | read and write: `web/packages/vwx/src/rodeoFile.ts` (`writeRodeo`, `readRodeoIndex`, `readEntry`, `checkEntry`, `readExtras`); the app opens one in `web/src/app/rodeoOut.ts` (`readRodeoFile`); the model's own writer is `writeVwx` in `web/packages/vwx/src/container.ts`; the write-back rule for kept sources is `web/packages/rhino/src/rhinoTrip.ts` (Rhino) and the export paths; in Rust (2026-12-12, slice 17g of the vwx port, branch tail-vwx-bytes): `web/packages/vwx/rust/src/rodeo_file.rs` in vwx.wasm holds the container's byte pieces to the bit, ops 1170 to 1176: `crc32Combine`, `entryName`, `looksLikeRodeo`, `rodeoLocalHeader`, `rodeoDirectory` (the directory and the three end records as one run), `rodeoEnd` and `rodeoListing` (the end record and the directory as `readRodeoIndex` reads them; the TypeScript was split into these exported pieces, the same bytes and the same errors in the same order). Probe-only: a .rodeo Save spends about 5 ms of 140 outside the drawing's own write (the bedlam floor plan or a made-up 200,000 objects, with a 7.7 MB file kept), most of it the kept file's CRC-32, which codecs.wasm already does; and the listing loses in the module (7,488 entries 0.9 ms against 2.7, its paths crossing back as strings) |
| Checks | `web/packages/vwx/src/rodeoFile.check.ts` (container, manifest, sources, extras, refusals, damaged entries, a real blank drawing; Python's `zipfile` and `unzip -t` when present); `web/packages/vwx/src/vwxRodeoFileWasm.check.ts` (slice 17g): ops 1170 to 1176 against the TypeScript on seeded CRC splits, names, headers and directories (sizes past 4 GB and odd numbers), and on 6 .rodeo files written in memory, the 312 ZIPs among the public samples and their damaged copies: 23,910 comparisons, 0 differences, 704 handed over (unpaired surrogates, reads past a directory's end, which throw in the TypeScript) |
| References | [docs/RODEO-FORMAT.md](../RODEO-FORMAT.md); PKWARE's APPNOTE.TXT for the ZIP and ZIP64 records (the spec's field layout); the `mimetype` convention of ODF and EPUB, which the spec follows |
| Test files | Rodeo's own files, written by the check; a blank drawing from the core's own blank template |
| Last swept | 2026-12-07 against `d419bfbb` |

## Versions

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Rodeo file 1 (December 2026) | `mimetype` is `application/vnd.rodeo.drawing`; `rodeo.json` has `"format": "rodeo"` and `"version": 1` | the first version: the drawing and every file it came from, kept as they were | ✅ container, manifest and kept files; 🟡 the model's record store and the extras, which are described but whose contents are another format's or each exporter's |

## Ledger

Every part of the file, from the outside in. Rodeo defines this container, so most of it is ✅ as written; the lines marked 🟡 are the parts whose content lies outside it.

### Container (ZIP)

Code: `web/packages/vwx/src/rodeoFile.ts` (`writeRodeo`, `rodeoLocalHeader`, `rodeoDirectory`, `whole`, `patchLocal`, `readRodeoIndex`, `rodeoEnd`, `rodeoListing`); the same pieces in Rust in `web/packages/vwx/rust/src/rodeo_file.rs` (probe-only)

- [x] ✅ **Local file header (30 bytes, then name and extra field)** — 1 — Rodeo: writes, reads — signature `PK\x03\x04`; version needed 20 (45 with ZIP64); flags 0x0800 (UTF-8 names); method 0; DOS time and date; CRC and both sizes (set to 0xFFFFFFFF when the ZIP64 extra field holds them); name and extra lengths. The reader takes the data start from the name and extra lengths
- [x] ✅ **ZIP64 extra field in a local header** — 1 — Rodeo: writes, reads — tag 0x0001, length 16, uncompressed then compressed size as 64-bit little-endian. Written on every entry but `mimetype`
- [x] ✅ **Stored data** — 1 — Rodeo: writes, reads — method 0 only; an entry whose compressed and uncompressed sizes differ, or with another method, is refused: "compressed in it (was it zipped again by another program?)"
- [x] ✅ **Central directory entry (46 bytes, then name, ZIP64 extra and no comment)** — 1 — Rodeo: writes, reads — signature `PK\x01\x02`; made by Unix (3 in the high byte), version 45 or 20; flags 0x0800; method 0; time and date; CRC; sizes (0xFFFFFFFF when ZIP64); name and extra lengths (extra 28 bytes on ZIP64 entries); comment length 0; disk 0; internal attributes 0; external attributes `0o100644` in the high 16 bits; local header offset. ZIP64 extra in the directory: tag 0x0001, length 24, uncompressed size, compressed size, local offset. Folder entries (names ending `/`) are skipped by the reader and never written. A path listed twice is refused by the reader ("is in it twice"), checked
- [x] ✅ **ZIP64 end of central directory record and locator** — 1 — Rodeo: writes, reads — the 56-byte record (`PK\x06\x06`, size 44, made by and needed 45, disk 0, entries twice, directory size, directory offset) and the 20-byte locator (`PK\x06\x07`, the record's offset, disk count 1) before the classic end; the reader uses them when the locator is there
- [x] ✅ **Classic end of central directory (22 bytes)** — 1 — Rodeo: writes, reads — entries capped at 0xFFFF and the directory size and offset at 0xFFFFFFFF when they don't fit; no comment; the reader finds it by scanning back through the last 22 + 65,535 + 20 bytes
- [x] ✅ **Names (UTF-8, flag bit 11)** — 1 — Rodeo: writes, reads — every path is UTF-8; a source's name is made one safe segment (`entryName`: slashes and control characters become `_`, and `.`, `..` or an empty name become `file`). The name is trimmed with JavaScript's white space (which takes U+FEFF and not U+0085, unlike Unicode's White_Space), and runs of slashes and control characters become one `_`; the Rust keeps both. A path is read back as TextDecoder reads UTF-8: a leading byte-order mark dropped, bad bytes U+FFFD
- [x] ✅ **No data descriptors** — 1 — Rodeo: writes — the model's and the sources' local headers are written with zeros and patched in place once their sizes and CRCs are known (`patchLocal`), so no data descriptor follows any entry
- [x] ✅ **CRC-32 of each entry** — 1 — Rodeo: writes, reads — written correct for every entry (`crc32`, and `crc32Combine` for a model patched after its rest is written). Read: `readEntry` checks the bytes it reads against the directory's CRC-32 and refuses a damaged entry by its path, so the manifest, extras, and the CLI's model and kept files are all checked; `checkEntry` reads an entry through a piece (8 MB) at a time, and the app runs it on the model and each kept file up to 256 MB when it opens a .rodeo file (a bigger one is read when needed, unchecked, so opening stays quick). The check flips one byte in a kept file and in rodeo.json; `zipfile` and `unzip -t` test the writer's CRCs
- [x] ✅ **Entry order** — 1 — Rodeo: writes — `mimetype`, `model/drawing`, then for each source its `sources/<id>/…` entry followed by its `extras/<id>/…` entries, then `rodeo.json`, then the central directory. Readers find entries through the directory, not by position, except `mimetype`
- [x] ✅ **Read by range** — 1 — Rodeo: reads — the tail is read once (the end record, the locator, the ZIP64 record and the directory), each local header is read for its data start, and an entry's bytes are one range (`readEntry`); `sliceSource` gives the model's range as a file of its own
- [x] ✅ **Unknown entries** — 1 — Rodeo: reads — entries not listed in the spec are ignored by the reader; the writer writes only the entries it has, so an entry another program added is not kept on save

### mimetype

- [x] ✅ **mimetype entry** — 1 — Rodeo: writes, reads — the first entry, with no extra field, stored, its data `application/vnd.rodeo.drawing` with no newline; at offset 38 for a file sniffer (`looksLikeRodeo` reads the name length 8 at 26 and the name at 30 and the text at 38)

### rodeo.json (manifest)

Code: `web/packages/vwx/src/rodeoFile.ts` (`RodeoManifest`, `readRodeoIndex`)

- [x] ✅ **rodeo.json entry** — 1 — Rodeo: writes, reads — written last as UTF-8 JSON, two-space indent; the reader parses it, refusing a file without it ("it has no rodeo.json"), one that isn't JSON, or one whose `format` isn't `rodeo`
- [x] ✅ **format** — 1 — Rodeo: writes, reads — the string `rodeo`
- [x] ✅ **version** — 1 — Rodeo: writes, reads — the spec's version (1); a file with no version is refused; a version newer than this Rodeo reads is refused with "saved by a newer Rodeo"
- [x] ✅ **app** — 1 — Rodeo: writes — the writer's name and build (`Rodeo <build>`); not interpreted on read
- [x] ✅ **saved** — 1 — Rodeo: writes — the time the file was written, ISO 8601 with milliseconds, UTC; not interpreted on read
- [x] ✅ **model (path, encoding, size)** — 1 — Rodeo: writes, reads — `path` is `model/drawing`, `size` is the model's byte count, `encoding` is `vwx-records`; a file whose encoding is another name is refused ("which this Rodeo doesn't read: update Rodeo to open it")
- [x] ✅ **sources[] (one per kept file: id, name, format, role, at, edited, path, size, crc32, extras)** — 1 — Rodeo: writes, reads — each source's entry must be in the file ("the kept file … is missing from it" otherwise); the id is letters, digits, `_` or `-`, unique in the file; `role` is `opened` or `imported`; `edited` is a boolean; `size` and `crc32` are the kept file's; `at` is when it came in, ISO 8601
- [ ] 🟡 **sources[].format** — 1 — Rodeo: writes — the converter's id for the file's format (`web/src/convert/formats.ts`), or `""` when Rodeo doesn't know it. The ids are named by that table; the spec says they are fixed (a renamed format keeps its id), but the code has no alias for an old id, so a rename would still need one added
- [x] ✅ **sources[].extras (key to extras path)** — 1 — Rodeo: writes, reads — each key is a name made safe as one path segment; the path is `extras/<id>/<key>.json`; read back by `readExtras` as the JSON values written

### Model

- [ ] 🟡 **model/drawing (the drawing)** — 1 — Rodeo: writes, reads — the byte range of the model as its writer (`writeVwx`) wrote it. The writer may patch its first piece (the header's size) and nothing past it; the patch is folded into the entry's CRC. Read back as the drawing by `openVwx`. The record store's contents are the Vectorworks 2026 record layout in [FORMAT.md](../../FORMAT.md): layers, objects, classes, sheets, viewports, records, symbols, textures, worksheets, views and settings. Their decoding is the Vectorworks pages' business, not this one's
- [ ] 🟡 **Point-cloud objects (plug-in "Rodeo Point Cloud", points in a `CPDR` aux record)** — 1 — Rodeo: writes, reads — since 2026-12-21 a scan is one object a classification inside `model/drawing`, its points packed 18 bytes each in an aux record of type 76 (layout in [RODEO-FORMAT.md](../RODEO-FORMAT.md#point-clouds)): count, box, the import's move to the origin (+0x98), then positions, colours, intensities and classes. Saved and reopened as `.rodeo` and `.vwx` with every point (checked on 10,000,000 points, and by `lasWrite.check.ts` exact to the millimetre). Not yet opened in Vectorworks (expected as an unknown plug-in object)
- [x] ✅ **Model range (the model's offset and size in the file)** — 1 — Rodeo: writes, reads — the directory gives the local header, the data starts after its name and extra field, and the model's size is its byte count, so a model opens as a file of its own (`sliceSource`)

### Kept sources

- [x] ✅ **sources/<id>/<file name> (the kept file, byte for byte)** — 1 — Rodeo: writes, reads — written a piece at a time (8 MB pieces for a blob, one piece for bytes); its size must match the one given (else "changed while it was being kept"); the name is `entryName` of the source's name; read back byte for byte
- [x] ✅ **role (opened or imported)** — 1 — Rodeo: writes — whether the drawing was made by opening the file, or the file came into a drawing already open (File › Import)
- [x] ✅ **edited (whether the drawing changed since it came in)** — 1 — Rodeo: writes — a boolean kept with the source; while false, saving in the file's own format writes the kept file as it is (the write-back rule below)
- [x] ✅ **at (when the source came in)** — 1 — Rodeo: writes — ISO 8601, UTC; recorded, not interpreted

### Extras

- [ ] 🟡 **extras/<id>/<key>.json (exporter data beside a source)** — 1 — Rodeo: writes, reads — each is the JSON of the value its exporter gave (`writeRodeo` writes it with `whole`); the keys are the exporter's own, for example `rhino-prints` (the objects' prints of a Rhino file, the check's case). The spec leaves the contents to each exporter, so only the container is specified here
- [ ] ⬜ **Preview or thumbnail image** — — Rodeo: — — not in version 1: the file has no preview entry, and the spec names none
- [ ] ⬜ **Encryption, password protection and signatures** — — Rodeo: — — none are written or read; the reader refuses compressed entries and doesn't look at the encryption flag

### Save rules (what the container is for)

- [ ] 🟡 **Write-back of an unedited opened source** — 1 — Rodeo: writes — Save As or Export in the source's own format, with `edited` false, writes the kept file as it is (`web/packages/rhino/src/rhinoTrip.ts` for a Rhino source that was edited: the drawing is written back over the kept file, so what wasn't changed stays as Rhino saved it). The rule lives in the export paths, not in `rodeoFile.ts`
- [ ] 🟡 **Original Files export** — 1 — Rodeo: writes — File › Export › Original Files… writes each kept source out as it was; the code path is in the export paths, not checked here

## Open questions

- The app checks the CRC-32 of a model or kept file only up to 256 MB when it opens a .rodeo file; a bigger one that was damaged reads back as damaged bytes. Checking it in the background after the open, and warning then, would cover it without slowing the open.
- Source ids are letters, digits, `_` and `-`, and the spec says they are unique, but nothing stops two sources in the manifest from sharing an id; the app keeps both and the later one wins where they are looked up by id. (A path listed twice in the directory is refused since 2026-12-07.)
- A `format` id is the converter's name for a format (`web/src/convert/formats.ts`). The spec now says ids are fixed (a renamed format keeps its id), but nothing in the code holds a renamed id's old name: a rename would need an alias in `formats.ts`.
- The check covers a real blank drawing as the model; a drawing with a large model (over 4 GB) is covered only by the ZIP64 layout, not by a test of a file that size.
- The model's record store is the Vectorworks 2026 layout, so a Rodeo file opens only in Rodeo or in a reader that knows that layout. How `vwx-records` changes in a later version is for the spec to say.

## Next

1. Add a 4 GB file to the check, written and read by range, so the ZIP64 lines are tested at the size they exist for (the ZIP64 lines are ✅ on their layout alone).
2. Write down the extras keys each exporter uses and their JSON shape in RODEO-FORMAT.md, so the extras lines can move from 🟡 to ✅ per exporter.
3. Make the model's record store cite its own version number and FORMAT.md section, so a later `vwx-records` change can be told apart in the manifest (the model's contents line).
4. Test the write-back rule for every opened source format in the file's own format, with `edited` false (the write-back line).
5. Decide whether a preview entry belongs in version 2, and record the decision here either way (the preview line).
6. Check the CRC-32 of a model or kept file over 256 MB in the background after the open, and say so if it is damaged (the CRC-32 line).
