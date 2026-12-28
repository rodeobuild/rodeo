# PTX, PTS and XYZ point clouds (.ptx, .pts, .xyz, .asc)

Three text forms of a laser scan's points. PTX is Leica Cyclone's: a run of scans, each with its columns and rows, its scanner's position and axes, a 4 × 4 pose matrix, then one line a point (`x y z intensity [r g b]`), a point with no return being `0 0 0`. PTS is a count, then the same kind of line for each point. XYZ is one point a line, with an intensity or a colour as more columns. None is signed or versioned in the file; Leica's description of PTX is the reference (paulbourke.net's PTX page, a copy of Leica's note).

| | |
|---|---|
| Kind | geo |
| Extensions | `.ptx`, `.pts`, `.xyz`, `.asc` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md) has the PTX, PTS and XYZ rows (read only) |
| Byte notes | none in FORMAT.md. The layout below is from PDAL's reader and its four sample files (BSD) |
| Rodeo code | the package `@rodeo.build/ptx` ([web/packages/ptx](../../web/packages/ptx)), whose `src/info.ts` holds the rows and `detect`; read: `web/packages/ptx/src/read.ts` (`parsePtx`, `parsePts`, `parseXyz`); routed by `web/src/app/meshImport.ts` and `web/src/app/meshReaders.ts` (File › Import, Open and drops) and `web/src/convert/read.ts` (the converter). Metres, points as a point-cloud object (the cloud's classes as LAS does). Write: none |
| Checks | `web/packages/ptx/src/ptx.check.ts` (the PDAL samples' values, a cut file, a generated file of 200,000 points with CRLF, detect rules, the PTS and XYZ columns) |
| References | paulbourke.net/dataformats/ptx (Leica's PTX note); PDAL's `io/PtxReader.cpp` and `test/data/ptx/` (BSD); Open3D's `io/file_format/FilePTS.cpp` and `FileXYZ.cpp` (MIT) |
| Test files | PDAL's four PTX samples (`no-color`, `multiple-and-transform`, `complex-transform`, `1.2-with-color`) read by the check, the last one as the converter's sample. PDAL's PTS samples (`autzen`, `test`, `site_56_8`, `bunny_8`) and `data.xyz` read whole (2026-12-28, by hand); the check itself uses files written in the check |
| Last swept | 2026-12-28 against this branch |

## Versions

| Version | Marker in the file | What the reader meets | Ledger |
|---|---|---|---|
| PTX (Leica Cyclone) | none: a scan's columns and rows, then the position, axes and matrix | the PDAL samples; 1 or 2 scans; colour; points with no return; a file cut inside a scan | 🟡 read: scans through their matrices, intensity, colour |
| PTS | none: a count on the first line | a 3, 4 or 7 column line | 🟡 read: points, intensity stretched to 16 bits, colour |
| XYZ / ASC | none | 3 columns or more, split by spaces, commas or semicolons | 🟡 read: points, intensity, colour |

## Ledger

### File layout (PTX)

- [x] ✅ **Columns and rows** — PTX — Rodeo: reads — the first two lines, each one whole number; a file cut inside a later scan's header keeps the scans before it
- [x] ✅ **Scanner position and 3 axes** — PTX — Rodeo: reads, checked as three numbers and three lines of three; not used for the points (the matrix carries the pose)
- [x] ✅ **4 × 4 matrix (translation in the last line)** — PTX — Rodeo: reads — a point's row vector `(x, y, z, 1)` times the matrix; checked against PDAL's transformed point (-3.034408, -3.173781, -1.823750)
- [x] ✅ **Points, `x y z intensity [r g b]`, columns × rows of them** — PTX — Rodeo: reads — intensity 0 to 1 becomes 16 bits (`round(v × 65535)`; PDAL uses 0 to 4096, the same number at another scale); colour 0 to 255
- [x] ✅ **Point with no return (`0 0 0`)** — PTX — Rodeo: left out and named in the warning (as PDAL's `discard_missing_points`)
- [ ] 🟡 **Scans with fewer points than columns × rows** — PTX — Rodeo: keeps the points there are and warns; a file that stops inside a scan's points keeps the points before it

### File layout (PTS and XYZ)

- [x] ✅ **PTS count line, then `x y z [intensity] [r g b]` a line** — PTS — Rodeo: reads; the first point's column count is kept, other widths are left out and counted
- [ ] 🟡 **XYZ, one point a line** — XYZ — Rodeo: reads — x y z, then an intensity (4 columns), a colour (three columns of whole numbers from 0 to 255) or both in either order, told by the first 200 points; normals and other columns are left out; a line of another width is left out and counted; no signature, so XYZ is told apart by its extension only. An Esri height grid (`ncols` first) shares `.asc` and is refused by name
- [ ] 🟠 **PTS and XYZ intensity range** — PTS, XYZ — Rodeo: the file's own minimum and maximum are stretched to 16 bits; the files do not say their range, so the picture of the intensity is relative
- [ ] 🟠 **Units of PTS and XYZ** — PTS, XYZ — Rodeo: metres assumed; no file here says so
- [ ] ⬜ **`.txt` clouds** — — — not read: the extension is too common to take on its own

## Next

1. Speed: about 1.6 µs a point (2,000,000 points in 3.3 s on this Mac, `ptx-time` in the scratchpad). A gigabyte file is about 25 million points; a Rust reader would be the lever (`packages/ptx/rust`), not done.
2. Write PTX or PTS (none written).

## Open questions

- PTS and XYZ intensity range and units are guesses, named in the warnings and on this page.
- The `.asc` extension is read as XYZ; ASCII grids of other programs with other column orders would be read wrongly. Not seen in a public sample.
- No Leica file with a scan's rows and columns not matching its point count was read; the check covers a cut file only.
