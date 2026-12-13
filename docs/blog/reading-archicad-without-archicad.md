---
title: Reading Archicad without Archicad
date: 2026-12-13
description: How an Archicad project file is laid out, from its random object file container to the objects that hold walls, slabs and stairs, and how Rodeo's reader was checked against Graphisoft's sample projects.
draft: true
---

An Archicad project keeps its model in a `.pln` file. Graphisoft does not publish how that file is laid out. Everything Rodeo knows about it was measured on Graphisoft's sample projects and on files that Archicad saved, so the notes say which versions were tested and which were not.
<!-- src: docs/formats/pln.md, top paragraph ("Nothing is published by Graphisoft about the layout; every class layout here was measured on Graphisoft's sample projects and on files saved by the program") -->

The reader works from the bytes. It does not use an IFC export, and it does not write Archicad files.
<!-- src: docs/formats/pln.md, top paragraph ("Rodeo reads the model from those objects, not from an IFC export. It does not write `.pln` files"); web/packages/archicad/src/pln.ts header ("Archicad saves it as IFC (File > Save As...), which ifc.ts reads"); web/packages/archicad/src/info.ts header ("Archicad files are read only: no version is written") -->

## Two layers of reading

The package has two layers. The first, in `pln.ts`, reads what the file says about itself: its preview picture, the Archicad version it was last saved with and started in, and the Project Info. The second, in `read.ts`, reads the model. That split is why the first layer can open a file without reading any of its walls.
<!-- src: web/packages/archicad/src/pln.ts header (the three classes read: preview, meta and Project Info); web/packages/archicad/src/read.ts header (the decoders for each kind of element) -->

The reader does not hold the whole file in memory. It reads the file by ranges, and it opens a compressed group only when an object it needs is not found outside the groups. The notes say this was checked on Archicad 23 to 29 files, where the objects the first layer needs sit outside the compressed groups.
<!-- src: web/packages/archicad/src/pln.ts header ("The file is read by ranges, so a project of several hundred megabytes isn't held in memory", and the paragraph on the groups) -->

## The container

Archicad 17 and later save what the notes call a random object file. It starts with the eight bytes `ROF FDB `, then a 32-byte header. The first allocation starts at 0x20. An allocation is a block sized in 16-byte units, and it holds one object of Archicad's object database. Some allocations are not stored as they are: they sit inside compressed groups, which expand into more allocations laid back to back.
<!-- src: docs/formats/pln.md, Container, header and objects (the ROF signature row and the file header row: 32 bytes, 0x00 to 0x1f, the first allocation at 0x20); web/packages/archicad/src/pln.ts header (the 8-byte signature, the 32-byte header, the BL blocks and the QuickLZ groups) -->

![The layout of an Archicad project file, from the signature down to an object's class data](figures/pln-layout.svg)

The allocation header holds the size in 16-byte units as a u32 at +2, and a class tag as a u16 at +6. The byte at +10 says how the payload is stored. The value 0x84 means as it is, 0x85 means a zero-byte mask, and 0x86 means QuickLZ chunks. For a plain payload the bytes start at +27.
<!-- src: docs/formats/pln.md, Container, header and objects (the allocation header row: size at +2, class tag at +6, form byte at +9, stored-mode byte at +10 with 0x84, 0x85 and 0x86, payload at +27 for plain) -->

The compressed groups are marked by a 16-byte magic value at their start, and the expanded size is read from the group itself. The reader handles QuickLZ level 1 only. A file that uses another level makes the reader stop with an error that says so.
<!-- src: docs/formats/pln.md, Container, header and objects (the compressed group row, with the magic bytes; the QuickLZ level 1 row: other levels throw "isn't read") -->

## The objects

Each object's payload starts with the GUID of its class: 16 bytes that are the same in every version. A 23-byte header follows. It holds the bytes 02 00 00, a u32 sequence number, four zero bytes, a u32 stamp, four zero bytes and a u32. The class's own data comes after that. The reader skips the header, and the sequence number and the stamp are not used.
<!-- src: web/packages/archicad/src/objects.ts header (the class GUID and the 23-byte header); docs/formats/pln.md, Container, header and objects (the object header row: "The sequence number and stamp are not used") -->

| Bytes after the payload's start | Field |
|---|---|
| 0 to 15 | class GUID, the same in every version |
| 16 to 38 | object header, 23 bytes: 02 00 00, u32 sequence number, 4 zero bytes, u32 stamp, 4 zero bytes, u32 |
| 39 on | class data, which starts with the class versions and the versions of the classes it is built on |
<!-- src: web/packages/archicad/src/objects.ts header; docs/formats/pln.md, Container, header and objects (the object header row) -->

The class data is where the versions differ. Its first part gives the version of the class and of the classes it is built on, and those versions move from one Archicad release to the next. The reader tells the layouts apart by that chain.
<!-- src: web/packages/archicad/src/objects.ts header ("the class's own data, which starts with the versions of the class and the classes it is built on and so moves from version to version (see chainLayout...)") -->

The reader gathers the objects of every class it decodes in one walk of the file, then each decoder reads its own. Walls, slabs, roofs, meshes and morphs come from one decoder, beams, columns, curtain walls, stairs and railings from another, and doors, windows, objects and lamps are read with their GDL parameters.
<!-- src: web/packages/archicad/src/read.ts header (the single walk and the list of decoders) -->

Library parts are not drawn from the file's own data alone. Their packed GDL scripts run in the GDL interpreter, so a door, or the parts of a stair, is drawn by the script its library part carries.
<!-- src: web/packages/archicad/src/read.ts header ("the library parts' packed GDL files are gathered too, so doors, windows, objects and the parts of stairs and railings are drawn by their own scripts"); web/packages/archicad/src/index.ts header (the GDL interpreter in gdl/) -->

## Versions

The reader covers Archicad 17 and later. Files from Archicad 8 to 16 do not have the ROF signature, so the reader refuses them, and its message says which version the file was saved with. Those versions are not read at all. The version is found from the header, which starts with `WW` or `mm`, then a u16, then the version times 1000 as a little-endian u32.
<!-- src: docs/formats/pln.md, Versions table (the row for 8 to 16: the WW or mm header, the version times 1000, and "the file is refused and the message names the version") -->

In Archicad 21 the attribute blocks have no length word, and a story keeps its name at +5 of its object data, where Archicad 25 has it at +8. The reader has a separate layout for each of these versions, and its stories and layers are read from the 21 file's own offsets.
<!-- src: docs/formats/pln.md, Versions table (the row for 21: "Attribute blocks have no `05 02` length word"; "A story keeps its name at OBJECT_DATA+5 (25: +8)"; stories and layers read at those offsets) -->

Archicad 25, 27, 28 and 29 share one object database. The class GUIDs are the same from 24 to 29, and what differs is the chain of base-class versions in front of each class's data.
<!-- src: docs/formats/pln.md, Versions intro paragraph (the shared object database and the base-class chain) -->

Some version changes are concrete. In Archicad 28, one base class has version 3 where the earlier versions have 2, and the data of every element built on that class opens with a block: a u32 length m, then m bytes. In the samples those m bytes are 98 bytes that are all zero. In Archicad 29 the element data begins with 16 bytes, then the same u32 and block.
<!-- src: docs/formats/pln.md, Versions table (the rows for 28 and 29) -->

## Checking the reader

The layouts were measured on Graphisoft's public sample projects and on files saved by the program. The ledger lists the sample projects by name and records which of them open whole.
<!-- src: docs/formats/pln.md, Test files row (Graphisoft's public sample projects, with their versions) -->

In the sweep of 2026-12-08, the element-level checks for openings cut in flat roofs and straight walls passed: 93 of 93. In the Archicad 28 sample, every wall, slab, roof, mesh, morph, beam, column, stair, railing and zone was read.
<!-- src: docs/formats/pln.md, Last swept row (the 93 of 93 element checks) and Versions table (the 28 row: walls 1281 of 1281, slabs 374 of 374) -->

A test file saved by Archicad 25 reads whole, and all 76 of its walls match the 28 twin of the same drawing. Two test files saved by 25 and 26 each hold 71 walls with a 41-byte block whose meaning is not known, and the reader skips that block.
<!-- src: docs/formats/pln.md, Versions table (the row for 25: "all 76 walls match their 28 twin") and Open questions ("The 41-byte block in Archicad 25 and 26 walls") -->

The checks sit beside the code. Some build their test objects inside the check itself: one builds an Archicad 21 curtain wall with its segment, four frames and panel, and another builds an Archicad 26 wall with its 41-byte block.
<!-- src: docs/formats/pln.md, Checks row (structure.check.ts builds the Archicad 21 curtain wall in the check; construction.check.ts the 26 wall; properties.check.ts with PLN_SAMPLES counts the Packt files) -->

The reader also counts what it cannot read. Objects of a class that no decoder names are gathered and counted, and a decoder that fails on an object reports it as a record that could not be read.
<!-- src: docs/formats/pln.md, Container, header and objects (the undecoded classes row: "counted as 'records that couldn't be read' when a decoder fails on one") -->

## What is still unknown

The 41-byte block in Archicad 25 and 26 walls starts with the bytes 01 05 00 01 00, then 35 zero bytes and a 01. The reader reads past it. Its contents are not understood, and the next step in the ledger is a picture of a wall with and without it.
<!-- src: docs/formats/pln.md, Open questions (the 41-byte block line) and Next item 18 -->

Archicad 30 walls are a gap. In the Austrian 30 demo project 183 of 256 walls store no footprint, and in the German one none of the 356 walls do. The reader draws those walls from their reference lines by a join rule, which the samples support.
<!-- src: docs/formats/pln.md, Open questions ("Archicad 30 walls with no footprint": 183 of the Austrian 256 walls and all 356 German walls store no footprint; the rule is drawn from the reference lines) -->

Mitred corners are open as well. No stored outline in the six files with footprints ends in a mitre, so the outer corner of an L-shaped join is a notch in the stored outline. Whether Archicad's plan display fills that corner is not shown by any file the ledger has.
<!-- src: docs/formats/pln.md, Open questions ("Mitred corners") -->

Openings in sloped roofs are not cut yet. The ledger has no public file with one, so the frame of such an opening, and which plane its coordinates lie in, is still to be found.
<!-- src: docs/formats/pln.md, Next item 17 ("a sloped roof's opening frame (find a public file with an opening in a sloped roof...)") -->

If an Archicad file does not open, or you find a mistake in this article, send it to the repository at github.com/rodeobuild/rodeo.
<!-- src: server/src/seo.ts GITHUB constant (https://github.com/rodeobuild/rodeo) -->
