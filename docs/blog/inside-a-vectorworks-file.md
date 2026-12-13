---
title: Inside a Vectorworks file
date: 2026-12-13
description: How a .vwx drawing is laid out, from its header and settings block to the records that make up the drawing, and how Rodeo's reader was checked against files and against Vectorworks' own saves.
draft: true
---

Vectorworks does not publish its drawing format. A `.vwx` is not a ZIP or a database that ordinary tools can look inside: it is a short header, a settings block, and one long compressed run of records. Everything Rodeo knows about it comes from the bytes of real files and from files Vectorworks wrote itself. This is what was measured, and where the reader still guesses.
<!-- src: vwx.md, top ("The format is closed ... measured against files and against Vectorworks' own exports, not against a spec"); FORMAT.md section 1 (header, settings block, Snappy body) -->

## The outside of the file

The header is big-endian. The settings block after it is little-endian, and the drawing after that is compressed in chunks.
<!-- src: web/packages/vwx/src/container.ts header (the 0x0000 and 0x0008 fields are u32be; the settings block is little-endian) -->

The first four bytes give the length of the settings block, and the four bytes at 0x08 give its offset, which is 0x94 in the reference file. Bytes 0x0c onwards hold a length and then the two versions as text, for example `VW23.0.2 VW27.0.3`, for the version that created the file and the one that saved it. The word `VectorWorks` sits at 0x3a, the build number at 0x50, and the total file size at 0x54. Rodeo rewrites that size on every save, because a file that disagrees with its own size is refused.
<!-- src: FORMAT.md, section 1 container table (0x00, 0x08, 0x0c, 0x3a, 0x50, 0x54 rows) -->

Two words at 0x58 and 0x5c are not understood. The reader keeps them as they are when it writes a file, and the ledger lists them as open.
<!-- src: FORMAT.md, section 1 container table (0x58, 0x5c row: "unknown; preserved as-is"); docs/formats/vwx.md, Preamble and settings block (0x58 and 0x5c line) -->

![The outer layout of a .vwx file, from the header down to the records](figures/vwx-file-layout.svg)

The text `BUILD:` and the build number sit at 0x62, zero-padded to 0x8e. The same offset holds in every save the ledger has from 2008 to 2027, and this is why the older notes that put it at 0x60 were corrected.
<!-- src: docs/formats/vwx.md, Preamble and settings block (0x62 line: "At 0x62 in every save seen, from 2008 (VW13) to 2027 (VW32)") -->

## The settings block

The settings block holds the document's units. The length unit is an f64 at 0x1ac, counted in inches: 25.4 for millimetres, and 1 for feet and inches. The area and volume units sit beside it, and the units' names are stored as UTF-16 in fixed slots. Rodeo reads the length unit from the file, and writes the whole set when a drawing's units change.
<!-- src: FORMAT.md, section 1 container table (0x1ac, 0x1b4, 0x1bc and 0x1c6 rows) and the paragraph after it on Document Settings > Units -->

The block's length differs by year: 0x880 bytes in 2013, 0x8a8 in 2016, 0x8b8 in 2017, and 0x9e0 from 2018 on.
<!-- src: docs/formats/vwx.md, Preamble and settings block (the "Settings block length by layout" line) -->

## The body is Snappy chunks

From 2021 on, the body after the settings block is a run of chunks. Each chunk is a four-byte little-endian size followed by a raw Snappy block. Each block decompresses to 1 MiB, except the last one, which is shorter. Joined together, the chunks are the record stream. A chunk boundary does not line up with a record boundary, so the reader has to join the chunks before it can read any record.
<!-- src: FORMAT.md, section 1 "Body" paragraph; docs/formats/vwx.md, Snappy body and chunks (the chunk framing line: each block decodes to at most 1 MiB, and the size must end where the block does) -->

The reader accepts any valid Snappy encoding. When Rodeo writes a file it uses its own compressor, so the compressed bytes differ from Vectorworks' ones, but the decompressed stream comes back the same, byte for byte.
<!-- src: FORMAT.md, section 1 "Body" paragraph (any valid Snappy encoding is accepted; the stream round-trips byte-for-byte); docs/formats/vwx.md, Snappy body and chunks (compressed bytes need not match Vectorworks') -->

Before 2018 the body was different. The 2013 format has no chunks at all: the body is the record stream itself, uncompressed.
<!-- src: web/packages/vwx/src/legacy.ts header ("the record stream itself, uncompressed, as Vectorworks wrote it before 2018") -->

## The records

The record stream is a flat run of records, one after another, with no gaps. In the 2022 reference file it holds 56,923 records. Every record starts with a 0x50-byte header, and the fields Rodeo reads from it are these.
<!-- src: FORMAT.md, section 2 (the record stream paragraph and its header table, with the 56,923 sample count) -->

| Offset | Size | Field |
|---|---|---|
| +0x00 | u64 | record size, header included |
| +0x08 | u64 | next-sibling mark: 0 for the last item of a list, otherwise 0x05792ca4 |
| +0x10 | u64 | aux-list pointer, non-zero when the record has attached records |
| +0x19 | u8 | object type |
| +0x1a | u16 | name index into the name table, 0 for unnamed |
| +0x20 | u32 | class index |
| +0x24 | u16 | by-class flags: which attributes come from the class |
| +0x26 | u64 | owner pointer: the parent's address at save time |
| +0x38 | 16 bytes | object GUID |
| +0x50 | rest | the type-specific body |
<!-- src: FORMAT.md, section 2 header table; web/packages/vwx/src/records.ts header (the 0x50-byte common header and the +0x00, +0x08, +0x19, +0x1a, +0x20, +0x26 and +0x38 fields) -->

The table is the 2018 and later header. The 2016 header is 0x38 bytes long and has no GUID, and the 2017 header is 0x48 bytes long, so a reader for an older file widens its records to this layout before anything else reads them.
<!-- src: docs/formats/vwx.md, Versions table (2016 and 2017 rows: "0x38-byte header" and "0x48-byte headers"); legacyMid.ts and legacyLate.ts headers -->

A record does not store its own address. Each child stores its parent's address at +0x26, so the children of one parent share an owner value. The reader rebuilds the tree in one pass, reading the records in order. A parent is followed by its aux records, then its children, then a type 0 terminator that closes the list. The rebuilt tree reproduces the sample's 56,923 records without a gap.
<!-- src: FORMAT.md, section 2 "Rebuilding the tree" (the pre-order order and the 56,923-record check) -->

The top level of a drawing is two lists in a row. The first holds the document's own data: the name table, the class list and the colour palette. The second holds the layers, in stacking order, each followed by everything it contains. Each layer is one contiguous run of records, so reordering layers means moving runs of records about.
<!-- src: FORMAT.md, section 2 "Top level" -->

## Names and classes

Records refer to names by index, not by text. The name table is record type 55. It starts with a count at +0x58, then holds entries of a u32 index, a u32 byte length and the name as UTF-16LE. Classes, symbols, record formats and line types all have their names there.
<!-- src: web/packages/vwx/src/names.ts header; FORMAT.md, section 3 (the name table layout and the list of what it holds) -->

A new name takes an index above the highest one used anywhere in the file, not just the highest in the table. In the sample the table's largest index is 1811, while the file's highest is 2092, because layer names share the same index space. Layers have indices that are missing from the table, since their names are stored inline in the layer record.
<!-- src: FORMAT.md, section 3 (the 2092 and 1811 figures; "Layer names are not in the table; they are stored inline") -->

A class is a record of type 94. It holds the attributes that objects can take from their class: fill and pen colours, the line style, and the line weight. An object's by-class flags say which of those attributes it takes from its class rather than keeping its own.
<!-- src: docs/formats/vwx.md, Classes (94) section (the +0x52 to +0x5e colour, style and weight lines); FORMAT.md, section 2 (+0x24 by-class flags) -->

## Layers

A layer is record type 31. Its visibility is an i16 at +0xd8, where 0 is visible and -1 is hidden, and its scale denominator is an f64 at +0xf8. Design layers use scales such as 48, 100, 50 and 200. Sheet layers use 1. The kind byte at +0x23c says which: 1 for a design layer, 2 for a sheet.
<!-- src: docs/formats/vwx.md, Layers (31) and the layer list section (the +0xd8, +0xf8 and +0x23c lines, with the values seen) -->

## The layout changes by year

The body is not the same in every year, so the reader needs to know which layout it has. The format number at 0x36 and the version text at 0x0c say it. The layouts that the ledger has measured are these.
<!-- src: docs/formats/vwx.md, Versions table (the format and marker columns); FORMAT.md, section 1 container table (0x36 and 0x0c rows) -->

| Saved by | Body | Record header |
|---|---|---|
| 2013 | uncompressed record stream | 0x28 bytes, no GUID |
| 2016 | uncompressed, u64 sizes and pointers | 0x38 bytes, no GUID |
| 2017 | uncompressed, u64 sizes | 0x48 bytes |
| 2018 and 2019 | uncompressed, UTF-16 names | 0x48 bytes |
| 2021 on | Snappy chunks | 0x50 bytes with a GUID |
<!-- src: web/packages/vwx/src/legacy.ts header (the narrow, mid and late layouts); web/packages/vwx/src/legacyEarly.ts header (2018 and 2019); docs/formats/vwx.md, Versions table (2013 to 2021 rows) -->

No file from 2020 has been seen, so its layout is assumed to be the 2021 one, and that is not yet confirmed.
<!-- src: docs/formats/vwx.md, Versions table (the 2020 row: "no file seen") and Open questions ("2020 has no file, and its format number is unseen") -->

Rodeo also writes files for older years. Exports for 2023 to 2026 change a few record types back to the layout of the year asked for. Each step has a rule for the record types that changed that year, and every other record passes through unchanged. Those exports match Vectorworks' own exports record for record on the public corpus. They have not been opened in Vectorworks itself.
<!-- src: web/packages/vwx/src/yearExport.ts header; docs/formats/vwx.md, Saving for an older year (the years-written line: 2023, 2024, 2025 and 2026) -->

The format number is the part that caused a real failure. Until 2026-12-06 new drawings wrote 0 at 0x36. Vectorworks 2026 refused them, first as an older file and then as possibly a newer version. A Vectorworks 2026 user reported this. New drawings now start from a blank that Vectorworks 2027 saved, stepped back to the 2026 layout, and that blank has not yet been opened in Vectorworks 2026.
<!-- src: docs/formats/vwx.md, Versions table (2026 row) and the 0x36 line in Preamble and settings block ("before 2026-12-06 they wrote 0, which Vectorworks 2026 refuses"); Next item 1 ("A Vectorworks 2026 user found Rodeo's old blank drawings refused"); web/packages/vwx/src/blank.ts header (the 2027 blank stepped to 2026, not yet opened in Vectorworks 2026) -->

## Checking the reader

The first reference was one file, saved by Vectorworks 2022 SP3. A fact is marked as confirmed in the notes only when it was checked against the whole file, meaning every record parses and the geometry renders correctly. Facts marked likely fit the data but could not be checked in Vectorworks itself.
<!-- src: FORMAT.md, header paragraph (the reference file and the confirmed and likely marks) -->

A second check is a round trip. The command `verify` reads a drawing, writes it back and compares the result, so a file that comes back different shows where.
<!-- src: README.md, the Python command list ("verify drawing.vwx  # lossless re-encode check") -->

The third check pairs files. A public corpus holds 2027 source files, each with Vectorworks' own saves of the same drawing for 2022 to 2026. The export rules are checked against those pairs, record by record. For 2018, the record data of the Ladybug Tools install drawings, which are public under GPL-3.0, was paired with their 2022 saves by GUID. Of the 56 records paired, the 55 that are converted read with every value equal to the 2022 save; the one left out sits under a style record that is not yet converted.
<!-- src: web/packages/vwx/src/yearExport.ts header (the record-for-record comparison against the public corpus); docs/formats/vwx.md, References (vwx-rosetta) and Record data (2018 and 2019) section ("56 records, every value read equal (55 converted; the one left out sits under a 107 style, which stays left out)") -->

Two limits are stated plainly in the sources. Rodeo's files re-read cleanly in both of its own readers, and they are compared with Vectorworks' saves, but they have not yet been opened in Vectorworks itself. Sample files that are not public stay out of the repository.
<!-- src: README.md, the check note on saved Vectorworks files ("have not yet been opened in Vectorworks itself"); README.md, the samples rule ("Never commit or publish a drawing you don't own") -->

## What is still unknown

The record header has bytes whose meaning is not known. The flags at +0x1f take several values inside one object type, and the 8 bytes at +0x48 look like a saved memory address rather than a state of the object. Nothing in the public files pairs a locked or hidden object with a changed flag, so those bytes stay open.
<!-- src: FORMAT.md, section 2 header table (+0x1f and +0x48 rows); docs/formats/vwx.md, Open questions ("Record header bytes") -->

Some versions have no test file at all. There is no 2014, 2015 or 2020 file, and the 2008 file seen has a header that matches the later ones, but its body has not been read.
<!-- src: docs/formats/vwx.md, Open questions ("2013 and 2016 coverage", "A 2008 save exists", "2020 has no file") and Next item 9 -->

The next steps in the ledger are to open a file Rodeo wrote in Vectorworks 2026 or 2027, or in the free Vectorworks Viewer, and to find a 2018 save and a 2020 save.
<!-- src: docs/formats/vwx.md, Next (items 1 and 3) -->

If a `.vwx` file does not open, or you find a mistake in this article, send it to the repository at github.com/rodeobuild/rodeo.
<!-- src: server/src/seo.ts GITHUB constant (https://github.com/rodeobuild/rodeo) -->
