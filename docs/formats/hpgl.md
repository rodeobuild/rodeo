# HPGL and HP-GL/2 (.plt, .hpgl)

HP-GL is the plotter language Hewlett-Packard introduced with its HP-9872 plotter in 1977: a text stream of two-letter commands that move a pen, select pens and draw lines, arcs, circles and text. HP-GL/2 (from the 1980s) keeps those commands and adds fills, scaling, rotation, and a switch from PCL (HP's printer language) into its vector mode. CAD programs write plot files in this language for pen plotters and for many large-format printers' drivers, which is why `.plt` files are common. The language is documented in HP's own PCL and HP-GL/2 implementor's guides, free to read. Rodeo has no HP-GL or HP-GL/2 reader or writer.

| | |
|---|---|
| Kind | page |
| Extensions | `.plt`, `.hpgl` (and `.hp2` in some drivers) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#hpgl-plot-file-plt-hpgl) has two rows, HP-GL and HP-GL/2, with no years |
| Byte notes | none yet. HP's PCL 5 and HP-GL/2 implementor's guides (vector graphics section) are the source |
| Rodeo code | none yet. Rodeo's plot output (the print and plot dialogs) is not HP-GL |
| Checks | none yet |
| References | HP PCL Implementors Guide, vector graphics section (HP, free). Open source from the survey: mozman/ezdxf (MIT, Python; the only open HP-GL/2 reader the survey found, converting to DXF, SVG and PDF). The plotter driver repositories the survey found (VK2BEA, makerslocal, bitblit) write the language and are not readers |
| Test files | none checked yet. Plot files from a CAD program's plot driver are the real test; ezdxf's test data can check the reader's output |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

An HP-GL file has no header: it starts with setup commands, usually `IN;`. HP-GL/2 files often start with a PCL escape sequence that switches the printer into HP-GL/2 mode. The survey dates HP-GL to the HP-9872 in 1977.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| HP-GL (HP-9872, 1977 on) | no header; starts with setup commands (`IN;`) | the pen commands: `IN`, `SP`, `PU`, `PD`, `PA`, `PR`, `CI`, `AA`, `AR`, `LT`, `PW`, `LB`, `DI`, `DR`, `SI`, `SR`, `PE` | ⬜ not read. VERSIONS.md row exists, no year |
| HP-GL/2 (1980s on) | a PCL escape sequence that enters HP-GL/2 mode (the PCL guide names it) | adds the fills (`FT`, `RF`, `WG`), polygon mode (`PM`), edge primitives, scaling and rotation (`SC`, `RO`), input windows (`IP`, `IW`), paper size (`PS`), and raster inside PCL | ⬜ not read. VERSIONS.md row exists, no year |

## Ledger

The parts are the commands and the units. Command meanings are from HP's guides as recalled; the default values must be checked against the guide before a reader depends on them.

### Units, coordinates and encoding

Code: none yet

- [ ] ⬜ **Plotter units (1/40 mm by default)** — HP-GL — Rodeo: — — coordinates are whole plotter units; one unit is 0.025 mm at the default scale; `SC` changes the scale
- [ ] ⬜ **Plot origin and orientation** — HP-GL — Rodeo: — — the origin is set by the plotter and the paper orientation; the default is from memory, check the guide
- [ ] ⬜ **Command terminator (`;`) and separators (`,` or space)** — HP-GL — Rodeo: — — each command is two letters, its parameters follow, and `;` ends the command; a parameter list may use a comma, a space or a line break as separator
- [ ] ⬜ **Lower and upper case** — HP-GL — Rodeo: — — commands are two letters, usually upper case; a reader should accept either
- [ ] ⬜ **`PE` encoded polyline** — HP-GL — Rodeo: — — a polyline in a compact ASCII encoding (characters from `?` to `^` for the last value of a number, and from `_` to `~` for the bytes before it), with the pen up or down in the encoding; the encoding rules are in the guide, not read here
- [ ] ⬜ **Label terminator (ETX, byte 3)** — HP-GL — Rodeo: — — `LB` text ends with an ETX character, not a `;`

### Pen and state commands

Code: none yet

- [ ] ⬜ **`IN` (initialise)** — HP-GL — Rodeo: — — resets the plotter to its default state: pen up, default scale, default line type
- [ ] ⬜ **`SP` (select pen)** — HP-GL — Rodeo: — — chooses a pen by number (0 parks the pen); a pen number is the colour in the plot driver's table
- [ ] ⬜ **`PW` (pen width)** — HP-GL and HP-GL/2 — Rodeo: — — the width of the pen in millimetres, with an optional pen number in HP-GL/2 (the guide gives the forms)
- [ ] ⬜ **`LT` (line type)** — HP-GL — Rodeo: — — a dash pattern by number, with a pattern length; `LT` with no arguments is solid
- [ ] ⬜ **`SI` and `SR` (character size, absolute and relative)** — HP-GL — Rodeo: — — the width and height of the characters `LB` draws, in centimetres (absolute) or a fraction of the default (relative)
- [ ] ⬜ **`DI` and `DR` (direction, absolute and relative)** — HP-GL — Rodeo: — — the direction the characters are drawn in, as the run and rise
- [ ] ⬜ **`SL` (character slant)** — HP-GL — Rodeo: — — the slant of the characters; not read

### Pen movement and drawing

Code: none yet

- [ ] ⬜ **`PU` (pen up, with coordinates)** — HP-GL — Rodeo: — — lifts the pen and moves to each coordinate pair, without drawing
- [ ] ⬜ **`PD` (pen down, with coordinates)** — HP-GL — Rodeo: — — lowers the pen and draws a line to each coordinate pair
- [ ] ⬜ **`PA` (plot absolute)** — HP-GL — Rodeo: — — sets absolute coordinates for the following moves; `PU` and `PD` take them
- [ ] ⬜ **`PR` (plot relative)** — HP-GL — Rodeo: — — sets relative moves: each pair is added to the current pen position
- [ ] ⬜ **`CI` (circle, radius and optional chord angle)** — HP-GL — Rodeo: — — a circle about the current point, with its radius in plotter units
- [ ] ⬜ **`AA` (arc absolute, centre, sweep angle, optional chord angle)** — HP-GL — Rodeo: — — an arc about a centre, from the current point through the given sweep in degrees
- [ ] ⬜ **`AR` (arc relative)** — HP-GL — Rodeo: — — the same arc, with the centre given relative to the current point
- [ ] ⬜ **`LB` (label)** — HP-GL — Rodeo: — — draws text with the current character size, direction and slant, ended by ETX
- [ ] ⬜ **`PE` (encoded polyline, HP-GL and HP-GL/2)** — HP-GL — Rodeo: — — a compact polyline (line for the encoding above)

### HP-GL/2 commands

Code: none yet

- [ ] ⬜ **`IP` and `IW` (input P1 and P2, input window)** — HP-GL/2 — Rodeo: — — the two points that set the scale and the window the plot maps onto the paper
- [ ] ⬜ **`SC` (scale)** — HP-GL/2 — Rodeo: — — user units: the minimum and maximum x and y and the scale of the plot's coordinate system
- [ ] ⬜ **`RO` (rotate)** — HP-GL/2 — Rodeo: — — rotates the plot by 0, 90, 180 or 270 degrees
- [ ] ⬜ **`PS` (paper size) and `PG` (advance page)** — HP-GL/2 — Rodeo: — — the paper's length and width, and the page feed
- [ ] ⬜ **`FT` (fill type) and `RF` (rectangle fill)** — HP-GL/2 — Rodeo: — — the hatch or solid fill for the following shapes, and a rectangle filled with it
- [ ] ⬜ **`WG` (wedge)** — HP-GL/2 — Rodeo: — — a filled pie wedge; not read
- [ ] ⬜ **`PM` (polygon mode)** — HP-GL/2 — Rodeo: — — begins and ends a polygon, so its outline can be filled; `PM0`, `PM1`, `PM2` mark the start, the end and the closed polygon
- [ ] ⬜ **`EP`, `EA`, `ER`, `EW` (edge primitives)** — HP-GL/2 — Rodeo: — — a rectangle or wedge drawn with edges, and a rectangle or wedge in the current fill; not read
- [ ] ⬜ **`SM` (symbol mode)** — HP-GL/2 — Rodeo: — — a symbol drawn at each point of a move, in place of the line; not read
- [ ] ⬜ **`CT` (chord tolerance) and `CA` (alternate character set)** — HP-GL/2 — Rodeo: — — how finely arcs are drawn, and the character set; not read

### PCL and raster

Code: none yet

- [ ] ⬜ **PCL escape sequence that enters HP-GL/2 mode** — HP-GL/2 — Rodeo: — — a PCL escape sequence switches the printer into HP-GL/2; the sequence is in the PCL guide, not read here
- [ ] ⬜ **Raster inside PCL mode (HP-GL/2 with PCL raster images)** — HP-GL/2 — Rodeo: — — images carried in PCL mode, not in HP-GL/2 commands; the survey's ezdxf reader does not cover them
- [ ] ⬜ **RTL (HP raster transfer language)** — raster — Rodeo: — — a separate HP raster language that some HP plotters take; not an HP-GL command; not checked against any file

## Open questions

- Default states after `IN` (pen, line type, character size, origin and orientation) are from memory of the guides; each must be checked before a reader uses it.
- The `PE` encoding characters are from memory. The exact ranges need the guide.
- The survey found no open HP-GL-only parser with a version table, so the HP-GL/2 command set beyond ezdxf's coverage is unchecked.
- Whether a plot driver writes HP-GL, HP-GL/2 or both for the same drawing, and which commands each driver uses, is not known.

## Next

1. Read the HP-GL core commands (lines `Command terminator`, `IN`, `SP`, `PU`, `PD`, `PA`, `PR`) into polylines of pen-down runs per pen, with plotter units converted to millimetres (line `Plotter units`).
2. Read `PE` encoded polylines (line `PE encoded polyline`), since CAD drivers use it often.
3. Read `CI`, `AA` and `AR` as arcs (lines `CI`, `AA`, `AR`), then `LB` with `SI`, `DI` (line `LB`), so the plot's text comes through.
4. Read `SP` and `PW` (pen colour and pen width) as layers, the way the plot dialog maps pens.
5. Read HP-GL/2 `IN`, `IP`, `IW` and `SC` so the plot's scale is right (lines `IP and IW`, `SC`).
6. Read the fill commands `FT`, `RF`, `PM` (lines `FT and RF`, `PM`), then the PCL switch (line `PCL escape sequence`).
