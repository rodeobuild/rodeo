# HPGL and HP-GL/2 (.plt, .hpgl)

HP-GL is the plotter language Hewlett-Packard introduced with its HP-9872 plotter in 1977: a text stream of two-letter commands that move a pen, select pens and draw lines, arcs, circles and text. HP-GL/2 (from the 1980s) keeps those commands and adds fills, scaling, rotation, and a switch from PCL (HP's printer language) into its vector mode. CAD programs write plot files in this language for pen plotters and for many large-format printers' drivers, which is why `.plt` files are common. The language is documented in HP's own PCL and HP-GL/2 implementor's guides, free to read.

Rodeo reads HP-GL and HP-GL/2 plot files as drawings (`parseHpgl` in `web/packages/hpgl/src/read.ts`): File › Import › Import HPGL…, File › Open, drops, and the converter, each pen a class. It does not write them: Rodeo's plot output (the print and plot dialogs) is not HP-GL.

| | |
|---|---|
| Kind | page |
| Extensions | `.plt`, `.hpgl`, `.hpg`, `.hgl` open; `.prn` and `.hp2` (some drivers) are not taken by name, since other printer files share them |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#hpgl-plot-file-plt-hpgl) has two rows, HP-GL and HP-GL/2, with no years |
| Byte notes | the PE byte ranges are in the Units, coordinates and encoding part below; HP's PCL 5 and HP-GL/2 implementor's guides (vector graphics section) are the source for the rest |
| Rodeo code | the package `@rodeo.build/hpgl` ([web/packages/hpgl](../../web/packages/hpgl)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). Files: `web/packages/hpgl/src/read.ts`: `parseHpgl(bytes): DxfDrawing`, and `hpglCommands` for the tokenizer. Placed by `web/src/app/dxfImport.ts` (`readBinary`, `isHpglName`, `importDgnFile` with kind `"HPGL"`); picked by `web/src/app/fileio.ts` (`pickHpgl`); routed by `web/src/app/app.ts` (Open and drops) and `web/src/app/menubar.ts` (Import HPGL…); read by the converter in `web/src/convert/read.ts` (`cad`, id `hpgl`); the reader is also in Rust (`web/packages/hpgl/rust`, `hpglCommands` and `parseHpgl` step for step, built to `hpgl.wasm`, 2026-12-09), which the editor's import and the converter fetch the first time a plot file is read |
| Checks | `web/packages/hpgl/src/hpgl.check.ts` (run with `npx tsx packages/hpgl/src/hpgl.check.ts`): built-in cases for the tokenizer, PE decoding, scaling, pens, fills and refusal, all from bytes written in the check. With `HPGL_SAMPLES=<folder>` it also walks the public files and prints one row each (pens, entities, skipped commands); `web/packages/hpgl/src/hpglWasm.check.ts` (2026-12-09): `hpgl.wasm` against read.ts, the same commands, drawing or message to the bit, on 8,449 comparisons (made-up HP-GL and HP-GL/2 of every command, PCL around it, PE-encoded runs, whole, cut and changed, and the 34 public samples) and a 4.4 MB plot of 10,368 entities (read.ts 445 ms, hpgl.wasm 129 ms) |
| References | HP PCL Implementors Guide, vector graphics section (HP, free). Open source from the survey: mozman/ezdxf (MIT, Python; the only open HP-GL/2 reader the survey found, converting to DXF, SVG and PDF; used here as a cross-check, see Test files). The plotter driver repositories the survey found (VK2BEA, makerslocal, bitblit) write the language and are not readers |
| Test files | 34 public files in `version-samples/hpgl/` (listed in `SOURCES.tsv` there): `hp-gl/` 23 (HP-GL), `hp-gl2/` 3 (HP-GL/2), `pe-encoded/` 4 (ezdxf's test data: BF_ISO, GB01_Stahlbau, HSG_ISO, PLOTFILE), `escape-wrapped/` 1 (a file with a PCL escape), `plot-drivers/` 3. All 34 read without an error. Against ezdxf's drawn polylines (its `hpgl2` addon, run with `python -I`, polylines only, fills excluded): 24 files match segment for segment and in length (BF_ISO and HSG_ISO among them); 4 differ by a few segments, within 6% of length (geoffd test -0.3%, HP8595E-FM -2.4%, GB01 -0.2%, PLOTFILE -5.7%); 5 are about 8 times ezdxf's length because of the default page size and the two-value `IP` (see Open questions); `escape-wrapped/` COLUMBIA draws 2130 segments here and none in ezdxf, so it is unverified. No `ESC %1B`-wrapped file from a real driver was found |
| Last swept | 2026-12-06 against `b4c06923` |

## Versions

An HP-GL file has no header: it starts with setup commands, usually `IN;`. HP-GL/2 files often start with a PCL escape sequence that switches the printer into HP-GL/2 mode. The survey dates HP-GL to the HP-9872 in 1977.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| HP-GL (HP-9872, 1977 on) | no header; starts with setup commands (`IN;`) | the pen commands: `IN`, `SP`, `PU`, `PD`, `PA`, `PR`, `CI`, `AA`, `AR`, `LT`, `PW`, `LB`, `DI`, `DR`, `SI`, `SR`, `PE` | 🟡 read: 23 public files of this kind read; the pen, move, arc, label and PE parts are read, the defaults are not checked. VERSIONS.md row exists, no year |
| HP-GL/2 (1980s on) | a PCL escape sequence that enters HP-GL/2 mode (the PCL guide names it), or a file that starts `IN;` with HP-GL/2 commands in it | adds the fills (`FT`, `RF`, `WG`), polygon mode (`PM`), edge primitives, scaling and rotation (`SC`, `RO`), input windows (`IP`, `IW`), paper size (`PS`), and raster inside PCL | 🟡 read: 4 public files (3 HP-GL/2 files without a PCL wrapper, 1 with a PCL escape that is skipped). Fills are drawn solid, PCL raster is not read. VERSIONS.md row exists, no year |

## Ledger

The parts are the commands and the units. Command meanings are from HP's guides as recalled; the default values are listed under Open questions and must be checked against the guide before a reader depends on them.

### Units, coordinates and encoding

Code: `web/packages/hpgl/src/read.ts` (`Plotter`, `peDecode`, `hpglCommands`)

- [ ] 🟡 **Plotter units (1/40 mm by default)** — HP-GL — Rodeo: `hpgl.ts` `MM_PER_PLU` — coordinates are whole plotter units, 0.025 mm each; `DrawingPt`s come out in millimetres. Checked by the check file and on all 34 files
- [ ] 🟡 **Plot origin and orientation** — HP-GL and HP-GL/2 — Rodeo: `hpgl.ts` `turns` — `RO` with 0, 90, 180 or 270 turns is read and rotates about the origin (0,0); other values are counted. The default origin and orientation are from memory: check the guide
- [ ] 🟡 **Command terminator (`;`) and separators (`,` or space)** — HP-GL — Rodeo: `hpgl.ts` `hpglCommands` — each command is two letters, its parameters follow, and `;` ends the command; a parameter list may use a comma, a space or a line break as separator. Commands with no `;` before the next command are split by their letters
- [ ] ⬜ **Lower and upper case** — HP-GL — Rodeo: — — the tokenizer is written for upper-case commands; lower case is not tested in any public file
- [ ] 🟡 **`PE` encoded polyline** — HP-GL and HP-GL/2 — Rodeo: `hpgl.ts` `peDecode` — base 64 values: continuation bytes 63 to 126 (`?` to `~`), the final byte of a value 191 to 254; after a `7` in the same command the encoding is base 32: continuation 63 to 94, final 95 to 126. Bit 5 of the first byte of a point gives the sign (zigzag); `>` introduces fractional bits, `:` selects a pen, `<` lifts the first point, `=` gives an absolute first point. Hand-worked bytes are in the check file, and 4 ezdxf test files exercise it (BF_ISO and HSG_ISO match exactly). Pen 0 inside `PE` draws (see Open questions)
- [ ] 🟡 **Label terminator (ETX, byte 3)** — HP-GL — Rodeo: `hpgl.ts` `label` — `LB` text is read to its ETX. `DT` (the label terminator choice) is accepted and has no effect on drawing, since labels end at ETX here

### Pen and state commands

Code: `web/packages/hpgl/src/read.ts` (`exec`, `reset`, `selectPen`, `lineTypeOf`, `width`)

- [ ] 🟡 **`IN` (initialise)** — HP-GL — Rodeo: `hpgl.ts` `reset` — resets pen up, absolute mode, line type, character size, label origin, chord tolerance, the pen colour and width (`PC`, `PW`). Scaling (`IP`, `SC`) is reset as well. The exact list of what `IN` resets is from memory
- [ ] 🟡 **`SP` (select pen)** — HP-GL — Rodeo: `hpgl.ts` `selectPen` — chooses a pen. `SP0` parks the pen (nothing is drawn until the next pen). The colour of pen n comes from the 8-colour palette (`black, red, green, yellow, blue, magenta, cyan, black`) unless `PC` sets it. Pen 0 inside `PE` draws (see Open questions)
- [ ] 🟡 **`PW` (pen width)** — HP-GL and HP-GL/2 — Rodeo: `hpgl.ts` `width` — the width in millimetres; under `WU0` the width is a fraction of the diagonal of the plotting area. The optional pen number is read. Checked on the files that set `PW`; the default width is from memory
- [ ] 🟡 **`LT` (line type)** — HP-GL — Rodeo: `hpgl.ts` `lineTypeOf` — the line type number and the pattern length in millimetres (default 4 mm). Every pattern becomes a dash and gap of that length: the pattern shapes of types 1 to 6 are not read. `LT` in the middle of a run starts a new run
- [ ] 🟡 **`SI` and `SR` (character size, absolute and relative)** — HP-GL — Rodeo: `hpgl.ts` `SI`, `SR` cases — the width and height of the characters `LB` draws, in centimetres (`SI`) or as per cent of P2 − P1 across and up (`SR`; 0.75 and 1.5 when given no values, checked in `hpgl.check.ts`). Until 2026-12-06 `SR` was taken as per cent of `SI`'s default, which drew `vk2bea__R+S-analyzer.hpgl`'s labels (`SR0.84,1.8`) 70 times too small; seen in the dev server. The default `SI` size is 0.1875 cm by 0.27 cm from memory
- [ ] 🟡 **`DI` and `DR` (direction, absolute and relative)** — HP-GL — Rodeo: `hpgl.ts` `DI`, `DR` cases — the run and rise of the character direction. `DR` is treated the same as `DI` (the relative form is not applied relative to the current direction). Check the guide
- [ ] ⬜ **`SL` (character slant)** — HP-GL — Rodeo: — — the slant of the characters; counted as skipped, not drawn

### Pen movement and drawing

Code: `web/packages/hpgl/src/read.ts` (`move`, `emit`, `flushRun`, `circle`, `arc`, `label`)

- [ ] 🟡 **`PU` (pen up, with coordinates)** — HP-GL — Rodeo: `hpgl.ts` `move` — lifts the pen and moves to each coordinate pair, without drawing. Read in absolute and relative mode
- [ ] 🟡 **`PD` (pen down, with coordinates)** — HP-GL — Rodeo: `hpgl.ts` `move` — lowers the pen and draws a line to each coordinate pair. Each pen-down run becomes one polyline. Matches ezdxf segment for segment on 24 of the 34 files (the whole-file comparison, see Test files)
- [ ] 🟡 **`PA` (plot absolute)** — HP-GL — Rodeo: `hpgl.ts` `exec` (`PA`) — sets absolute coordinates for the following moves
- [ ] 🟡 **`PR` (plot relative)** — HP-GL — Rodeo: `hpgl.ts` `exec` (`PR`) — sets relative moves: each pair is added to the current pen position
- [ ] 🟡 **`CI` (circle, radius and optional chord angle)** — HP-GL — Rodeo: `hpgl.ts` `circle` — a circle about the current point with its radius in plotter units, drawn as a circle shape. The optional chord angle is read for the number of sides (the chord tolerance is not used)
- [ ] 🟡 **`AA` (arc absolute, centre, sweep angle, optional chord angle)** — HP-GL — Rodeo: `hpgl.ts` `arc` — an arc about a centre, from the current point through the sweep in degrees, drawn as a polyline sampled along the arc. The chord angle sets the sampling step
- [ ] 🟡 **`AR` (arc relative)** — HP-GL — Rodeo: `hpgl.ts` `arc` — the same arc, with the centre given relative to the current point
- [ ] 🟡 **`LB` (label)** — HP-GL — Rodeo: `hpgl.ts` `label` — draws text with the current character size and direction, ended by ETX. Slant is not applied (`SL` is not read)
- [ ] 🟡 **`PE` (encoded polyline, HP-GL and HP-GL/2)** — HP-GL — Rodeo: `hpgl.ts` `polyline`, `peDecode` — the compact polyline described above. 286 `PE` commands in one public file (PLOTFILE) decode; see Open questions for its length gap

### HP-GL/2 commands

Code: `web/packages/hpgl/src/read.ts` (`exec`, `setScale`, `setWindow`, `polygonMode`, `rectangle`, `wedge`, `emitPolygonOutlines`)

- [ ] 🟡 **`IP` and `IW` (input P1 and P2, input window)** — HP-GL/2 — Rodeo: `hpgl.ts` `IP`, `IR`, `IW` cases — `IP` with four values sets P1 and P2; `IR` takes them as percentages of the default page; `IW` clips to a window (Liang-Barsky). `IP` with two values moves P1 and keeps the span (a reading, not checked against the guide: see Open questions)
- [ ] 🟡 **`SC` (scale)** — HP-GL/2 — Rodeo: `hpgl.ts` `setScale` — the user window maps onto the plotting area P1 to P2, anisotropic (`SC` with four values) or isotropic (with the fifth value 1). The default P2 is (10400, 7650) plotter units from memory; the check file covers both mappings
- [ ] 🟡 **`RO` (rotate)** — HP-GL/2 — Rodeo: `hpgl.ts` `RO` case — rotates the plot by 0, 90, 180 or 270 degrees about (0,0); other angles are counted, not drawn rotated
- [ ] 🟡 **`PS` (paper size) and `PG` (advance page)** — HP-GL/2 — Rodeo: `hpgl.ts` `PG`, `RP` cases — `PG` and `RP` start the next page (entities are tagged with it); `PS` is accepted and ignored, so the plotting area stays the default
- [ ] 🟡 **`FT` (fill type) and `RA`, `RR`, `ER`, `EA` (fill and edge rectangles)** — HP-GL/2 — Rodeo: `hpgl.ts` `FT`, `rectangle` — every fill is drawn solid in the pen colour, whatever the fill type (hatch and crosshatch are not drawn as patterns). Rectangles come out as filled rings (`RA`, `RR`) or outlines (`ER`, `EA`)
- [ ] 🟡 **`WG` (wedge) and `EW` (edge wedge)** — HP-GL/2 — Rodeo: `hpgl.ts` `wedge` — a pie wedge, drawn as a filled ring (`WG`) or as an outline (`EW`), sampled along the arc
- [ ] 🟡 **`PM` (polygon mode)** — HP-GL/2 — Rodeo: `hpgl.ts` `polygonMode`, `emitPolygonOutlines` — `PM0` starts a polygon buffer, `PM2` closes it, `PM1` ends a subpath. Polygon outlines are drawn by `EP` and the buffer is filled by `FP`. The outline of a filled polygon with no `EP` is not drawn
- [ ] 🟡 **`EP` (edge polygon) and `FP` (fill polygon)** — HP-GL/2 — Rodeo: `hpgl.ts` `EP`, `FP` cases — `FP` makes the polygon buffer a filled ring; `EP` draws its outlines as polylines
- [ ] ⬜ **`SM` (symbol mode)** — HP-GL/2 — Rodeo: — — a symbol drawn at each point of a move, in place of the line; counted as skipped
- [ ] 🟡 **`CT` (chord tolerance)** — HP-GL/2 — Rodeo: `hpgl.ts` `CT` case — accepted, no effect: arcs are sampled by the chord angle, not by `CT`
- [ ] ⬜ **`CA` (alternate character set)** — HP-GL/2 — Rodeo: — — counted as skipped; labels use the default set

### PCL and raster

Code: `web/packages/hpgl/src/read.ts` (`hpglCommands`: PCL escape and PJL skipping)

- [ ] 🟡 **PCL escape sequence that enters HP-GL/2 mode** — HP-GL/2 — Rodeo: `hpgl.ts` `hpglCommands` — PCL escape sequences (`ESC %…`, `ESC E`, `ESC .`) and `@PJL` lines are skipped and the HP-GL/2 commands after them are read. One public file with a PCL escape (`escape-wrapped/plotr__space-COLUMBIA.hpgl`) reads 2130 polyline segments and skips 1 `VS`. Not checked against ezdxf, which does not draw it. No `ESC %1B` file from a real driver was found
- [ ] ⬜ **Raster inside PCL mode (HP-GL/2 with PCL raster images)** — HP-GL/2 — Rodeo: — — images carried in PCL mode, not in HP-GL/2 commands; the survey's ezdxf reader does not cover them
- [ ] ⬜ **RTL (HP raster transfer language)** — raster — Rodeo: — — a separate HP raster language that some HP plotters take; not an HP-GL command; not checked against any file

### Commands counted as skipped

A command with no case in `Plotter.exec` is counted in `skipped` under its two-letter name and not drawn. Among them are `TR`, `MC`, `PP`, `CS`, `VS`, `LA`, `RF`, `SM`, `CA`, `SL`, `O`, `AT`, `RT`, `BZ`, `BR` and `CP` (the ones that occur in the public files show up in the walk output). `NP`, `PS`, `ES` and `CT` have cases and are read as no-ops. `DT` is read by the tokenizer (`hpglCommands`), which ends labels at the character it sets. `BP` (the plot job's name and copies), `EC` (the cutter), `NR` (off line), `CO` (comments) and the output commands (`OA` … `OW`) draw nothing and are not counted, so a plot's import message does not list them as left out.

## Open questions

- Reader fixes (2026-12-09, with the Rust port; the 34 public samples read the same before and after): an arc, circle or wedge whose sweep needs more than 2^20 segments is left out and counted ("AA (sweep too long)") rather than sampled for ever; a pen or label origin that is not a finite number takes the first palette colour or the default origin; a long PE run's points are pushed one by one, not spread into a call, which threw past about 125,000.
- Default states after `IN` (pen, line type, character size, origin and orientation) are from memory of the guides. The default P2 (10400, 7650 plotter units) is from memory too. ezdxf uses 1189 by 841 instead, which reads like millimetres taken as plotter units; ezdxf also reports an error for `IP` with two values and keeps the old P1, where this reader moves P1 and keeps the span. On `hp-gl/vk2bea__hp.hpgl` (`IP400,4500; SC0,9000,0,6363`), `hp-gl/vk2bea__tektronix.hpgl` (`IP2400,400; SC...`), `hp-gl/vk2bea__R+S-analyzer.hpgl`, `hp-gl/vk2bea__space-shuttle.hpgl` and `hp-gl2/fpp__tds420a_color_plot.hpgl` (`SC0,960,0,640`, no `IP`), this reader's drawn length is about 8 to 9 times ezdxf's. The difference is the page default, not the commands. The guide decides which default is right.
- Pen 0 inside `PE`: the reader draws it (layer "Pen 0"), while `SP0` parks the pen. This follows the GB01 and PLOTFILE files, where ezdxf draws the extra segments. Not confirmed in the guide.
- `PLOTFILE` (ezdxf test data): 180 polyline segments of ezdxf's are missing here (length -5.7%). They are chords inside `PE` runs, and the file uses polygon mode (`PM0` ... `PM2`, with `FT` and `FP`) for many of them. The suspicion is that some polygon-mode points are not drawn as outlines here. Not yet traced.
- `GB01_Stahlbau` (ezdxf test data): 435 segments missing here (length -0.2%), also `PE` chords. Not yet traced.
- `hp-gl/geoffd__test.hpgl`: 216 chords missing (length -0.3%), curve sampling in the same region. `hp-gl/vk2bea__HP8595E-FM.hpgl`: 2 segments missing (-2.4%). Not traced.
- `LT` patterns: types 1 to 6 are drawn as one dash and gap of the same length. The pattern shapes are not read.
- `DR` is treated as `DI`. The relative character direction is not applied.
- The `PE` encoding ranges are from the PCL guide as recalled and checked only against hand-worked bytes and the four ezdxf files. Base 32 (after `7`) is exercised only by the files that use it.
- Whether a plot driver writes HP-GL, HP-GL/2 or both for the same drawing, and which commands each driver uses, is not known beyond the 34 files.
- `escape-wrapped/plotr__space-COLUMBIA.hpgl` starts with `ESC`-sequences and carriage returns and reads 2130 segments; ezdxf draws none of it. Whether the drawing is right is unverified.

## Next

1. Trace the missing segments in `ezdxf__PLOTFILE.plt` (180) and `ezdxf__GB01_Stahlbau.plt` (435): the `PE` runs between `PM0` and `PM2` and the pen-0 `PE` runs (line `Pen 0 inside PE`). Proof: the segment counts and length match ezdxf in the walk. Then decide pen 0 from the guide.
2. Check the defaults against the HP-GL/2 guide: P2 (line `Default states after IN`), `IP` with two values, the `SI` and `PW` defaults. Proof: the page values in the guide, and the 5 files above coming within 2.5% of ezdxf.
3. Fill patterns: read `FT` hatch and crosshatch types into lines, not solid (line `FT and RF`). Proof: an HP-GL/2 file with a hatch fill, from a public driver file or ezdxf's test data.
4. `LT` pattern shapes 1 to 6 (line `LT`). Proof: a file that sets them, compared with the guide's pattern table.
5. `RF`, `SM`, `SL`, `CA` (lines `SM`, `SL`, `CA`, `FT and RF`): read them, or confirm they are not in any public file. Proof: the walk's skipped counts.
6. Find an `ESC %1B` HP-GL/2 file from a real driver (line `PCL escape sequence`), to check the PCL wrapper against ezdxf. Proof: the file in `escape-wrapped/` (or a new one) matched segment for segment.
7. Lower-case commands (line `Lower and upper case`) and the `DR` relative direction (line `DI and DR`).
