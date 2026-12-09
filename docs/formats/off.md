# Object File Format (.off)

OFF is the polygon mesh text file of Princeton (the Shape Benchmark and ModelNet) and of Geomview. A file is text: a header word, a line of vertex, face and edge counts, then one line per vertex (x y z) and one per face (a corner count, the corner indices, and optionally a colour). The variants add letters to the header: C for a colour per face, N for a normal per vertex, ST for texture coordinates per vertex, and 4 for four numbers per vertex (x y z w). OFF has no units and no up axis. It is published (Geomview's manual page and the Princeton notes), and it is not a Rodeo writer format.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.off` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md): OFF and its variants read, nOFF refused; the variants are in the Versions table below |
| Byte notes | none needed (text); the variants are in the Versions table and the Ledger below |
| Rodeo code | read: `web/packages/off/src/read.ts` (`readOff`, `triangulate`), wired as File › Import › Import OFF…, File › Open, a drop and the converter (`web/src/app/meshImport.ts`, `web/src/convert/read.ts`); the import asks the unit and whether y is up (metres, y up first); write: none; the package `@rodeo.build/off` ([web/packages/off](../../web/packages/off)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). The reader is also in Rust, step for step (`web/packages/off/rust`, `read.rs`, built to `off.wasm`): the package reads there once it is handed the module (the editor fetches it the first time an OFF is read), and in `read.ts` until then, to the same model ([packages/RUST.md](../../web/packages/RUST.md)) |
| Checks | `web/packages/off/src/off.check.ts`: a cube, COFF colours (0..1 and 0..255), NOFF, STOFF and 4OFF positions, a concave pentagon, a bad index, a short face, a non-OFF file, an nOFF file; then every `.off` in the samples folder. `web/packages/off/src/offWasm.check.ts`: `off.wasm` against `read.ts`, the same model or error to the bit, on the check's files, 4,000 made-up files (every header letter, counts on either line, comments, three line breaks, BOMs and UTF-16, colours, short, flat and concave faces, bad counts and indices, then cut and scrambled), the samples, and an 80,000-face mesh timed |
| References | Geomview's OFF description (Geomview manual) and the Princeton Shape Benchmark notes on OFF. The pages were not downloaded in this pass: the header letters and field order were worked from the format's known description, and only what the samples show is ticked. No code is taken from another reader |
| Test files | assimp's `test/models/OFF/` (BSD-3-Clause): `Cube.off`, `Wuson.off`, `invalid.off`. The folder and its `SOURCES.tsv` are in `version-samples/off`, outside the repo |
| Last swept | 2026-12-07 against `4f79650f` |

## Versions

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| OFF | `OFF` | positions, faces (corner count and indices), an optional colour after the corners | ✅ read. Samples: `Cube.off`, `Wuson.off` |
| COFF | `COFF` | a colour after each face's corners (RGB 0..1 or 0..255) | 🟡 read; the 0..255 detection is a guess (see the colour line) |
| NOFF | `NOFF` | a normal (three numbers) after each vertex's position | 🟡 positions read past the normals; no sample |
| STOFF | `STOFF` | texture coordinates (two numbers) after each vertex | 🟡 positions read past them; no sample |
| 4OFF | `4OFF` | four numbers per vertex (x y z w), divided by w | 🟡 read; no sample |
| CNOFF, STCOFF and other combinations | letters in any order | the letters above together | 🟡 read by the same header rule; no sample |
| nOFF | `nOFF` (n-dimensional) | a dimension n in the header | ⬜ refused with the reason |

## Ledger

Every part of the file, from the outside in. Text, so the parts are lines.

### Header and counts

Code: `web/packages/off/src/read.ts` (`readOff`, the `HEADER` pattern)

- [x] ✅ **Comments** — all — Rodeo: reads (dropped) — `#` to the end of a line, on any line, is removed
- [x] ✅ **Header word** — all — Rodeo: reads — `OFF` with any of `4`, `ST`, `C`, `N` before it; anything else is refused naming the first line
- [x] ✅ **Counts line** — all — Rodeo: reads — vertex count, face count; the edge count is read and not used. The counts may sit on the header line or the line after it
- [ ] ⬜ **Edge lines** — all — Rodeo: — — no sample has edges; the count is ignored and no edge lines are read (no line is read past)

### Vertices

Code: `web/packages/off/src/read.ts`

- [x] ✅ **Position x y z** — all — Rodeo: reads — the first three numbers of each vertex line
- [x] ✅ **Homogeneous w (4OFF)** — 4OFF — Rodeo: reads — x, y and z are divided by w when w is not 0 or 1 (the Geomview convention, as the spec describes it; no sample, see Open questions)
- [ ] 🟡 **Normal nx ny nz (NOFF)** — NOFF, CNOFF — Rodeo: — — read past; not used
- [ ] 🟡 **Texture coordinates s t (STOFF)** — STOFF — Rodeo: — — read past; not used
- [ ] ⬜ **Vertex colour (COFF, vertex form)** — COFF — Rodeo: — — not seen in any file here; a vertex line with four or more numbers past the position is read past, with no check that its meaning is a colour

### Faces and colours

Code: `web/packages/off/src/read.ts` (`readOff`, `triangulate`)

- [x] ✅ **Corner count and indices** — all — Rodeo: reads — each index is checked against the vertex count (an out-of-range index is refused, naming it); faces of fewer than three corners are counted as `skipped.face`
- [x] ✅ **Triangulation** — all — Rodeo: reads — a convex face is a fan, a concave one is earcut in its own plane; a zero-area face is counted as `skipped["degenerate face"]`
- [ ] 🟡 **Face colour (COFF, or any trailing numbers)** — COFF; many files without C — Rodeo: reads — three numbers after the corners, RGB; when any channel is above 1 the colour is taken as 0..255. A file in 0..255 whose colours are all 1 or less is read as 0..1 (dark-colour files are misread). The fourth number (alpha) is not used
- [ ] 🟡 **One part per colour** — all — Rodeo: reads — faces with the same colour form one part, named by the file's name and a number; faces without a colour are one part of their own
- [ ] 🟠 **Face normals and texture per face** — rare, not in the sample files — Rodeo: — — not seen; the lines would carry more numbers after the colour and are read past

### Errors

- [x] ✅ **Not OFF, a vertex short, a face cut short** — all — Rodeo: refuses — each error names the line or the count that is wrong
- [x] ✅ **Units and up axis** — all — Rodeo: asks — none in the format, so `frame` is left unset; File › Import asks both (metres and y up first, the converter's default too)

## Handedness

OFF has no axis convention. The reader writes the file's numbers as they are and turns nothing. The sample `Wuson.off` is the same model as `Wuson.ms3d` in the same numbers (2078 of 2083 vertices match with no change), and `Wuson.ac` and `Wuson.X` differ from it by a rotation or a mirror (see `ms3d.md` and `x.md`). OFF is therefore the reference for the other readers' checks.

## Open questions

- The Geomview page was not fetched in this pass. The exact order of the optional fields after a vertex's position, and whether a COFF file may carry vertex colours (not only face colours), are unconfirmed. Positions come first in every variant, so the positions are not affected.
- Colour scale: a file whose face colours are all at or below 1 in 0..255 is read as 0..1. No sample shows this.
- `invalid.off` has a face line with a corner count and no corners, so it is refused. It is the only negative sample.
- No public sample has COFF, NOFF, STOFF or 4OFF. Those variants are checked only by the files built in `off.check.ts`.

## Next

1. Find public COFF, NOFF, STOFF and 4OFF files (a Geomview or Princeton release with colours or normals) and tick the variant lines from them.
2. Fetch the Geomview OFF manual page and check the vertex field order and the 4OFF rule against it.
3. Decide the colour scale rule for COFF files with dark colours, with a sample if one turns up.
