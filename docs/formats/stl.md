# STL (.stl)

STL (stereolithography, 1987, from 3D Systems) is a list of triangles and nothing else: each triangle's normal and three corners. It has two forms, a binary one (an 80-byte header, a count and 50 bytes a triangle) and a text one (`solid`, `facet`, `outer loop`, `vertex`, `endloop`, `endfacet`, `endsolid`). It has no units, no colours, no names, no up axis, no layers. The 1987 description is informal and was never revised; 3D printing software reads it everywhere. Colour was added by others, in the 80-byte header or in the attribute bytes, under conventions that differ by tool.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.stl` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#stl-stl) has the import/export tick for both forms |
| Byte notes | none; the layout below is the byte map (binary: 84 + 50 × count bytes; text: the keywords) |
| Rodeo code | read: `web/src/import/mesh.ts` (`parseStl`), dispatched from `web/src/app/meshImport.ts` with the file's base name; write: `web/src/export/stl.ts` (`exportStlBinary`, `exportStlAscii`, `exportStlAsciiParts`, `stlMeshes`), with the dialog in `web/src/app/stlExport.ts` |
| Checks | `web/src/export/parts.check.ts` (the ASCII export in pieces joins to the text `exportStlAscii` gives). No check of `parseStl`, and no round-trip check of the binary form, exists in the repo; VERSIONS.md records a Blender import of both forms made outside the repo |
| References | 3D Systems, stereolithography interface description (1987, informal, widely copied); Kaitai Struct's binary STL grammar and ImHex's STL patterns (in the open-source survey); [amandaghassaei/stl-parser](https://github.com/amandaghassaei/stl-parser) (TypeScript, binary and ASCII in one module; MIT, per the survey); [assimp](https://github.com/assimp/assimp) `code/AssetLib/STL` (BSD-3-Clause, per the survey); the VisCAM/SolidView and Materialise colour notes (informal, not read here) |
| Test files | assimp's test models for STL (public, listed in [VERSIONS.md](../VERSIONS.md#where-to-find-test-files)); files written by `exportStlBinary` and `exportStlAscii` |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each form is told apart and what changed. The format has one version; the two forms are the two rows VERSIONS.md lists.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| STL text (ASCII) | first word `solid` (case-insensitive); keywords `facet`, `endsolid` within the first 4 KB | the base 1987 text form, the same triangles as the binary form written out | ✅ read and written (import ✅, export ✅ in VERSIONS.md; the writer's ASCII was read by Blender outside the repo) |
| STL binary | none; an 80-byte header, then a uint32 count; the file is 84 + 50 × count bytes | the 1987 binary form; the header is free text, and colour conventions (VisCAM/SolidView in the attribute bytes, Materialise in the header) are added by tools, not by the format | ✅ facets read and written; 🟡 header and attribute bytes (colour conventions not read) |

## Ledger

Every part of the file, from the outside in. One line per part.

### Form: how a file is read as binary or text

Code: `web/src/import/mesh.ts` (`parseStl`)

- [ ] 🟡 **Binary or text choice** — both — Rodeo: reads — binary when the count fits the length exactly (84 + 50 × count equals the length), else text when the first 512 bytes start with `solid` and the first 4 KB hold `facet` or `endsolid`, else binary when the count fits within the length; otherwise refused ("it isn't an STL file")
- [ ] 🟡 **Text file starting with `solid` but with a count that fits** — both — Rodeo: reads — read as binary (a binary writer that begins its header with `solid` is common); not tested on a file whose text happens to fit the count

### Binary: header and count

Code: `web/src/import/mesh.ts` (`parseStl`)

- [ ] 🟡 **Header (80 bytes, free text)** — binary — Rodeo: — — not read; the writer fills it with "Rodeo STL export, millimetres, z up" padded with spaces. Any colour or unit text a tool puts here is not read
- [ ] 🟡 **Triangle count (uint32 little endian at byte 80)** — binary — Rodeo: reads — drives the walk; bytes after the last counted facet are ignored; a count past the end of a file that is not text is refused

### Binary: facets

Code: `web/src/import/mesh.ts` (`parseStl`), `web/src/export/stl.ts` (`exportStlBinary`)

- [ ] 🟡 **Facet normal (3 × float32 at +0)** — binary — Rodeo: — — read past, not used: the three corners give the face and its winding. The writer stores the normal computed from the corners; a file whose stored normal disagrees with its winding is not noticed
- [x] ✅ **Corners (3 × 3 float32 little endian, at +12, +24, +36)** — binary — Rodeo: reads — nine values per facet; a facet with a value that is not a number, or two corners at the same point, is a bad face and counted in `skipped`; the rest are kept as they are
- [ ] 🟡 **Attribute byte count (uint16 at +48)** — binary — Rodeo: — — read past; its colour conventions are the next two lines
- [ ] ⬜ **Colour in the attribute bytes (VisCAM and SolidView convention)** — binary — Rodeo: — — not read. The usual description: bit 15 set means the colour is valid, bits 0 to 4 red, 5 to 9 green, 10 to 14 blue (5 bits each). Not checked against a file
- [ ] ⬜ **Colour and material in the header (Materialise convention: `COLOR=` and `MATERIAL=` lines)** — binary — Rodeo: — — not read; the header is ignored. The value scale of `COLOR=` was not checked

### Text: solids, facets and loops

Code: `web/src/import/mesh.ts` (`parseStl`, the text branch)

- [ ] 🟡 **`solid name` line** — text — Rodeo: reads — starts a part named after the rest of the line, else the file's base name; facets before any `solid` line go to a part named after the file
- [ ] 🟡 **`facet normal nx ny nz` line** — text — Rodeo: — — the keyword is read as the line's first word; the normal's values are not used
- [ ] 🟡 **`outer loop` and `endloop`** — text — Rodeo: reads — a loop with three corners is a triangle; a loop with more corners is one face with all its corners (not triangulated); a loop with fewer than three corners, or whose corners sit on one point, is a bad face
- [ ] 🟡 **`vertex x y z` (one per corner)** — text — Rodeo: reads — the first three numbers after the word; a line that does not give three numbers, or a number that is not finite, makes its face a bad face
- [ ] 🟡 **`endfacet`** — text — Rodeo: — — ignored; a facet ends at its `endloop`
- [ ] 🟡 **`endsolid name` line** — text — Rodeo: reads — closes the part; a facet after it starts a new part named after the file
- [ ] ⬜ **`inner loop` (not in the 1987 form)** — text — Rodeo: — — not recognised; after the outer loop's `endloop` its vertex lines are ignored without a count, so any hole it stood for is lost. Not in any file seen
- [ ] 🟡 **Other lines and stray words** — text — Rodeo: — — ignored
- [ ] 🟡 **Line ends (LF, CRLF, CR)** — text — Rodeo: reads — split on any of the three

### Writer (export/stl.ts)

Code: `web/src/export/stl.ts` (`exportStlBinary`, `exportStlAsciiParts`, `facets`, `stlMeshes`)

- [x] ✅ **Binary: 80-byte header, uint32 count, 50-byte facets (normal, three corners in millimetres, attribute 0)** — binary — writes — the header text is padded with spaces; a triangle with no area (its normal has no length) is left out of the count; checked by a Blender import outside the repo (VERSIONS.md)
- [x] ✅ **Binary: facet normal** — binary — writes — the unit normal of the corners (cross product, normalised), as float32
- [x] ✅ **ASCII: `solid name`, `facet normal`, `outer loop`, three `vertex` lines, `endloop`, `endfacet`, `endsolid name`** — text — writes — numbers to a ten-thousandth of a millimetre (0 for values under 5 × 10⁻¹⁰); the solid name has its spaces turned to underscores and is `Rodeo` when empty
- [ ] 🟡 **Name in the `solid` line** — text — writes — the drawing's name, with any non-ASCII characters left as they are; the text form is meant to be ASCII (not checked for non-ASCII names)
- [ ] ⬜ **Colour (either convention), units in the header, names of objects or layers** — both — writes — none written; the 3D view's colours are not in an STL file the writer makes

## Open questions

- **History.** The text and binary forms became a choice on export in ca50a962 (2026-11-29); the reader is unchanged since the first public release (791a4a14).
- **Units are not in the format.** Rodeo writes millimetres (its header says so) and the import asks for units, defaulting to millimetres and z up (`last.stl` in meshImport.ts). A file in inches or metres comes in at the wrong size unless the user changes the setting.
- **Colour conventions are unseen.** No VisCAM, SolidView or Materialise file was read, so the attribute-bit and header rules above are written from the descriptions, not from files. Their value scales are unchecked.
- **Stored normals are not used.** A file whose normals point against its winding would draw inside out only where a renderer uses the normal; Rodeo uses the winding. Not checked against a file.
- **Collinear facets** (corners on one line but not the same point) are kept on import and left out on export. The export test is the normal's length, the import test is the corners' equality.
- **Binary count rule.** A binary file with a count larger than its data, or extra bytes that make the length match no count, is read as text if it has the words, else refused. Not tested with damaged files.
- **Text with a stray `inner loop`** is not in the 1987 form; not seen in a file.

## Next

1. Add a check for `parseStl`: round trip through `exportStlBinary` and `exportStlAscii`, a binary file whose header starts `solid`, a bad facet, the CRLF line ends and the count rule. Moves the binary and text reader lines from 🟡 to ✅ where they hold.
2. Read the VisCAM/SolidView attribute colour (bit 15, 5-5-5 RGB) on import, after a file from one of those programs is checked. Moves the attribute colour line to 🟡.
3. Read the Materialise `COLOR=` header line, after its value scale is checked on a file. Moves the header colour line to 🟡.
4. Count facets whose stored normal disagrees with the winding in `skipped`, so a file with inside-out normals shows in the import summary.
5. Keep the text form to ASCII in the writer's solid name (turn non-ASCII to `_`), and test a name with spaces and one with non-ASCII letters.
6. Show the bounding box size in the STL import dialog next to the units, so a user can see that a file is in inches before it comes in (no change to the reading).
