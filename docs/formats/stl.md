# STL (.stl)

STL (stereolithography, 1987, from 3D Systems) is a list of triangles and nothing else: each triangle's normal and three corners. It has two forms, a binary one (an 80-byte header, a count and 50 bytes a triangle) and a text one (`solid`, `facet`, `outer loop`, `vertex`, `endloop`, `endfacet`, `endsolid`). It has no units, no colours, no names, no up axis, no layers. The 1987 description is informal and was never revised; 3D printing software reads it everywhere. Colour was added by others, in the 80-byte header or in the attribute bytes, under conventions that differ by tool.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.stl` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#stl-stl) has the import/export tick for both forms |
| Byte notes | none; the layout below is the byte map (binary: 84 + 50 × count bytes; text: the keywords) |
| Rodeo code | read: the package `@rodeo.build/stl` ([web/packages/stl](../../web/packages/stl)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`): `web/packages/stl/src/read.ts` (`parseStl`), dispatched from `web/src/app/meshImport.ts` with the file's base name; write: `web/packages/stl/src/write.ts` (`exportStlBinary`, `exportStlAscii`, `exportStlAsciiParts`, `stlMeshes`, from the drawing: the package's `stl.write` gives every layer, binary or `version: "ascii"`; its version rows say `yes`, `src/info.ts`), with the dialog in `web/src/app/stlExport.ts`; also in Rust (`web/packages/stl/rust`, step for step, built to `stl.wasm`, 2026-12-09), which the editor and the converter fetch the first time an STL file is read: ASCII files and binary ones whose count doesn't fit their length go through it, while a binary file that fits exactly stays TypeScript, which reads its facets faster than the module's faces are handed across; the writer too (2026-12-09, write.rs: exportStlBinary op 1 and exportStlAsciiParts op 2, both routed: a million triangles binary in 110 ms against 271, ASCII 737 against 2,360), which the editor's Export STL, the agents' export and the converter hand over (a NaN coordinate is written as the canonical quiet NaN, 7fc00000, in both) |
| Checks | `web/packages/stl/src/stl.check.ts` (the writers' binary and ASCII output read back to the same cube; a binary whose header starts `solid` read by its size; ASCII with several solids and CRLF, one empty; the VisCAM/SolidView bit-15 colour in five-bit steps; Materialise's `COLOR=` header colour and a facet's own colour over it; a degenerate and a NaN facet counted, in binary and ASCII; a stored normal against the winding said and the winding kept; a text that is refused). `STL_SAMPLES=<folder>` walks the public files: 8 of 8 read. `web/src/export/parts.check.ts` (the ASCII export in pieces joins to the text `exportStlAscii` gives); `web/packages/stl/src/stlWasm.check.ts` (2026-12-09): `stl.wasm` against read.ts, the same model or error to the bit, on the check's files, thousands of made-up binary and ASCII files whole, cut and changed, the public samples, a binary file of 80,000 facets (read.ts 10 to 16 ms, stl.wasm 17 ms) and an ASCII one of 12.8 MB (read.ts 178 to 224 ms, stl.wasm 137 to 143 ms); `web/packages/stl/src/stlWriteWasm.check.ts` (2026-12-09) compares the writers' bytes and text with the TypeScript to the bit on seeded made-up meshes, the public samples read back and a million-triangle grid (1,521 comparisons) |
| References | 3D Systems, stereolithography interface description (1987, informal, widely copied); Kaitai Struct's binary STL grammar and ImHex's STL patterns (in the open-source survey); [amandaghassaei/stl-parser](https://github.com/amandaghassaei/stl-parser) (TypeScript, binary and ASCII in one module; MIT, per the survey); [assimp](https://github.com/assimp/assimp) `code/AssetLib/STL` (BSD-3-Clause, per the survey); the VisCAM/SolidView and Materialise colour notes (informal, not read here) |
| Test files | assimp's test models for STL in `version-samples/stl/` (`ascii/`, `binary/`, `extra/`: Spider, sphereWithHole, Wuson, 3DSMaxExport, the two-solid and empty-solid files), listed in `version-samples/SOURCES.tsv`; files written by `exportStlBinary` and `exportStlAscii` in the check |
| Last swept | 2026-12-06 against `3c0b0d20` |

## Versions

How each form is told apart and what changed. The format has one version; the two forms are the two rows VERSIONS.md lists.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| STL text (ASCII) | first word `solid` (case-insensitive); keywords `facet`, `endsolid` within the first 4 KB | the base 1987 text form, the same triangles as the binary form written out | ✅ read and written (import ✅, export ✅ in VERSIONS.md; the writer's ASCII was read by Blender outside the repo) |
| STL binary | none; an 80-byte header, then a uint32 count; the file is 84 + 50 × count bytes | the 1987 binary form; the header is free text, and colour conventions (VisCAM/SolidView in the attribute bytes, Materialise in the header) are added by tools, not by the format | ✅ facets read and written; 🟡 the attribute colour (VisCAM/SolidView) and Materialise's `COLOR=` header read, checked on built files only; `MATERIAL=` not read |

## Ledger

Every part of the file, from the outside in. One line per part.

### Form: how a file is read as binary or text

Code: `web/packages/stl/src/read.ts` (`parseStl`)

- [ ] 🟡 **Binary or text choice** — both — Rodeo: reads — binary when the count fits the length exactly (84 + 50 × count equals the length), else text when the first 512 bytes start with `solid` and the first 4 KB hold `facet` or `endsolid`, else binary when the count fits within the length; otherwise refused ("it isn't an STL file")
- [ ] 🟡 **Text file starting with `solid` but with a count that fits** — both — Rodeo: reads — read as binary (a binary writer that begins its header with `solid` is common); not tested on a file whose text happens to fit the count

### Binary: header and count

Code: `web/packages/stl/src/read.ts` (`parseStl`)

- [ ] 🟡 **Header (80 bytes, free text)** — binary — Rodeo: reads — only Materialise's `COLOR=` (its four bytes after it give red, green, blue and alpha, the first three read as 0..255); the rest of the text, including any units the tool puts there, is not read. The writer fills it with "Rodeo STL export, millimetres, z up" padded with spaces
- [ ] 🟡 **Triangle count (uint32 little endian at byte 80)** — binary — Rodeo: reads — drives the walk; bytes after the last counted facet are ignored; a count past the end of a file that is not text is refused

### Binary: facets

Code: `web/packages/stl/src/read.ts` (`parseStl`), `web/packages/stl/src/write.ts` (`exportStlBinary`)

- [ ] 🟡 **Facet normal (3 × float32 at +0)** — binary — Rodeo: reads — compared with the corners' winding, not used for the drawing: a normal against the winding is counted in the import's warnings and the winding is kept. The public Spider files (`Spider_binary.stl`, `Spider_ascii.stl`) have all 1,312 normals against it, and their winding is outward (positive signed volume of a closed mesh), so the stored normals are the reversed ones; a NaN or zero normal says nothing
- [x] ✅ **Corners (3 × 3 float32 little endian, at +12, +24, +36)** — binary — Rodeo: reads — nine values per facet; a facet with a value that is not a number is counted as `NaN facet`, and one with two corners at the same point as `degenerate facet`, both left out in `skipped`; the rest are kept as they are
- [ ] 🟡 **Attribute byte count (uint16 at +48)** — binary — Rodeo: reads — bit 15 set makes the facet's colour (next line); the other bits are not read
- [ ] 🟡 **Colour in the attribute bytes (VisCAM and SolidView convention)** — binary — Rodeo: reads — bit 15 set makes the colour from bits 0 to 4 (red), 5 to 9 (green) and 10 to 14 (blue), each over 31. A facet without bit 15 takes the header's colour, else none. Checked on built files only: no public file with these colours was found, so the five-bit scale is not checked against a program's output
- [ ] 🟡 **Colour in the header (Materialise convention: `COLOR=` line)** — binary — Rodeo: reads — the header starts `COLOR=`, and the bytes after it are red, green, blue and alpha (0..255); the colour is the one of every facet without its own. Alpha is not used. The `MATERIAL=` line (ambient, diffuse, specular) is not read. Checked on built files only

### Text: solids, facets and loops

Code: `web/packages/stl/src/read.ts` (`parseStl`, the text branch)

- [ ] 🟡 **`solid name` line** — text — Rodeo: reads — starts a part named after the rest of the line, else the file's base name; facets before any `solid` line go to a part named after the file
- [ ] 🟡 **`facet normal nx ny nz` line** — text — Rodeo: reads — the normal is compared with the winding, as in binary (counted in the warnings, winding kept)
- [ ] 🟡 **`outer loop` and `endloop`** — text — Rodeo: reads — a loop with three corners is a triangle; a loop with more corners is one face with all its corners (not triangulated); a loop with fewer than three corners, or whose corners meet, is a degenerate facet
- [ ] 🟡 **`vertex x y z` (one per corner)** — text — Rodeo: reads — the first three numbers after the word; a line that does not give three numbers makes its loop a degenerate facet, and a number that is not finite a NaN facet
- [ ] 🟡 **`endfacet`** — text — Rodeo: — — ignored; a facet ends at its `endloop`
- [ ] 🟡 **`endsolid name` line** — text — Rodeo: reads — closes the part; a facet after it starts a new part named after the file
- [ ] ⬜ **`inner loop` (not in the 1987 form)** — text — Rodeo: — — not recognised; after the outer loop's `endloop` its vertex lines are ignored without a count, so any hole it stood for is lost. Not in any file seen
- [ ] 🟡 **Other lines and stray words** — text — Rodeo: — — ignored
- [ ] 🟡 **Line ends (LF, CRLF, CR)** — text — Rodeo: reads — split on any of the three

### Writer (write.ts)

Code: `web/packages/stl/src/write.ts` (`exportStlBinary`, `exportStlAsciiParts`, `facets`, `stlMeshes`)

- [x] ✅ **Binary: 80-byte header, uint32 count, 50-byte facets (normal, three corners in millimetres, attribute 0)** — binary — writes — the header text is padded with spaces; a triangle with no area (its normal has no length) is left out of the count; checked by a Blender import outside the repo (VERSIONS.md)
- [x] ✅ **Binary: facet normal** — binary — writes — the unit normal of the corners (cross product, normalised), as float32
- [x] ✅ **ASCII: `solid name`, `facet normal`, `outer loop`, three `vertex` lines, `endloop`, `endfacet`, `endsolid name`** — text — writes — numbers to a ten-thousandth of a millimetre (0 for values under 5 × 10⁻¹⁰); the solid name has its spaces turned to underscores and is `Rodeo` when empty
- [x] ✅ **Name in the `solid` line** — text — writes — the drawing's name as one ASCII word: accents are dropped (Café → Cafe), and spaces and letters outside printable ASCII become `_` (checked in `stl.check.ts`), so the text form stays ASCII; `endsolid` repeats it
- [ ] ⬜ **Colour (either convention), units in the header, names of objects or layers** — both — writes — none written; the 3D view's colours are not in an STL file the writer makes

## Open questions

- Reader fixes (2026-12-09, with the Rust port): the header is read with format's `decodeLatin1`, which gives the same text in Node and browsers; a face's corners past 16 are told apart through a set of their numbers, where every pair was compared and a facet of a few hundred thousand corners took minutes.
- **History.** The text and binary forms became a choice on export in ca50a962 (2026-11-29). The reader was unchanged from the first public release (791a4a14) until 2026-12-06, when the colour conventions, the NaN and degenerate counts and the normal check were added.
- **Units are not in the format.** Rodeo writes millimetres (its header says so) and the import asks for units, defaulting to millimetres and z up (`last.stl` in meshImport.ts). A file in inches or metres comes in at the wrong size unless the user changes the setting.
- **Colour conventions are unseen in files.** No VisCAM, SolidView or Materialise file was found on the web to read, so the attribute-bit and `COLOR=` rules are written from the descriptions and checked on built files only. Their value scales (31 for five bits, 0..255 for the header) are unchecked against a program's output.
- **Stored normals against the winding.** The Spider files have every normal reversed and a winding that is outward, so the winding is what Rodeo keeps; a file whose winding is the reversed one would come in inside out, and nothing tells the two apart except a closed-volume check (not done).
- **Collinear facets** (corners on one line but not the same point) are kept on import and left out on export. The export test is the normal's length, the import test is the corners' equality.
- **Binary count rule.** A binary file with a count larger than its data, or extra bytes that make the length match no count, is read as text if it has the words, else refused. Not tested with damaged files.
- **Text with a stray `inner loop`** is not in the 1987 form; not seen in a file.
- **Facet count in Rust (2026-12-14).** `stlTriangleCount` (the count `exportStlBinary` writes in its header) is op 3 of stl.wasm. It decides each facet from the squared normal length and asks Math.hypot only for a length within a millionth of 1e-9, so it never crosses into JavaScript per triangle. Routed from 45,000 corner numbers (about 5,000 triangles), where the first call wins; a million triangles counts in 15 ms against 60 in TypeScript (`stlCountRoute.check.ts`). The count is the same on made-up lists with normals either side of 1e-9 and NaN or infinite corners (`stlWriteWasm.check.ts`).

## Next

1. Find a public STL written by VisCAM, SolidView or Materialise (with colours), and check the bit-15 five-bit scale and the `COLOR=` bytes against it. Moves the attribute colour and header colour lines to ✅ when they hold.
2. Read Materialise's `MATERIAL=` line (ambient, diffuse, specular) into a colour, once a file shows which of its four colours the viewer uses. Moves the header line to ✅.
3. Decide whether a file whose stored normals all disagree with its winding should be flipped; the Spider files say no (their winding is outward), so the rule would need a closed-volume test. Moves the normal line to ✅ with the decision written here.
4. Show the bounding box size in the STL import dialog next to the units, so a user can see that a file is in inches before it comes in (no change to the reading). In `meshImport.ts`.
