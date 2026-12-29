// Checks the DXF reader under Node. Run from web/:
//   npx tsx src/import/dxf.check.ts
// With DXF_SAMPLES set to a folder of public DXF files (any depth), each file is also read and printed as a
// row: its $ACADVER, its $DWGCODEPAGE, the entities read and skipped, and the 3D things seen (meshes, solids,
// entities with a height). A file that does not read says why. Run it on the samples in openvwx-scratch:
//   DXF_SAMPLES=~/Desktop/openvwx-scratch/version-samples/dxf npx tsx src/import/dxf.check.ts
// The built-in checks need no files: they build their DXF text here, and what they prove is in each name.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { Pt } from "@rodeo.build/vwx/types";
import { aciColor, dxfCodePage, dxfFontFamily, dxfHeaderVariables, dxfPlacements, dxfTextDecoder, isBinaryDxf, parseDxf, type DxfDrawing, type DxfEntity, type DxfShape, type XDataPair } from "@rodeo.build/dxf/read";
import { parseDwg } from "@rodeo.build/dwg/read";
import { earClip } from "@rodeo.build/dxf/dxfThick";
import { keepAttributes } from "../app/dxfExtras.ts";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { isNarrowFont, openVwx } from "@rodeo.build/vwx";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A DXF text from group code and value pairs, one pair per two lines, as a file holds them. */
function dxf(pairs: readonly (readonly [number, string])[]): string {
  return pairs.map(([c, v]) => `${c}\n${v}\n`).join("");
}

/** The HEADER, TABLES and BLOCKS a test drawing needs (inches off, so $INSUNITS is millimetres). */
function header(version = "AC1015", codePage?: string): (readonly [number, string])[] {
  return [
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, version],
    ...(codePage ? [[9, "$DWGCODEPAGE"], [3, codePage]] as (readonly [number, string])[] : []),
    [9, "$INSUNITS"], [70, "4"], [0, "ENDSEC"],
  ];
}

/** A drawing's ENTITIES section from its entity pairs, closed with EOF. */
function drawingOf(entities: (readonly [number, string])[], blocks: (readonly [number, string])[] = [], version = "AC1015", codePage?: string): string {
  return dxf([
    ...header(version, codePage),
    [0, "SECTION"], [2, "TABLES"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"], ...blocks, [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"], ...entities, [0, "ENDSEC"],
    [0, "EOF"],
  ]);
}

/** The shapes of a drawing's entities, by type. */
function shapesOf(d: DxfDrawing, type: string): DxfShape[] {
  return d.entities.filter((e) => e.type === type).map((e) => e.shape);
}

/** The z of a shape: its heights, or undefined for a flat one. */
function zOf(s: DxfShape): unknown {
  return "z" in s ? s.z : undefined;
}

// ---- heights: LINE, POINT and a 3D polyline keep their z; an insert lifts its block's z ------------------

{
  const d = parseDxf(drawingOf([
    [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [30, "5"], [11, "100"], [21, "0"], [31, "7"],
    [0, "LINE"], [8, "0"], [10, "0"], [20, "10"], [11, "100"], [21, "10"],
    [0, "POINT"], [8, "0"], [10, "3"], [20, "4"], [30, "2.5"],
    [0, "POLYLINE"], [8, "0"], [66, "1"], [70, "8"], [10, "0"], [20, "0"], [30, "0"],
    [0, "VERTEX"], [8, "0"], [10, "0"], [20, "0"], [30, "0"], [70, "32"],
    [0, "VERTEX"], [8, "0"], [10, "50"], [20, "0"], [30, "9"], [70, "32"],
    [0, "VERTEX"], [8, "0"], [10, "100"], [20, "0"], [30, "-4"], [70, "32"],
    [0, "SEQEND"], [8, "0"],
    [0, "POLYLINE"], [8, "0"], [66, "1"], [70, "0"], [10, "0"], [20, "0"], [30, "0"],
    [0, "VERTEX"], [8, "0"], [10, "0"], [20, "0"], [30, "7"], [70, "0"],
    [0, "VERTEX"], [8, "0"], [10, "10"], [20, "0"], [30, "7"], [70, "0"],
    [0, "SEQEND"], [8, "0"],
  ]));
  const [lift, flat] = shapesOf(d, "LINE");
  check(JSON.stringify(zOf(lift)) === "[5,7]" && lift.kind === "line" && lift.a.x === 0 && lift.b.x === 100,
    `a LINE keeps its ends' heights (${JSON.stringify(zOf(lift))})`);
  check(zOf(flat) === undefined, "a flat LINE keeps no heights");
  check(JSON.stringify(zOf(shapesOf(d, "POINT")[0])) === "2.5", "a POINT keeps its height (30)");
  const [threeD, flatPoly] = shapesOf(d, "POLYLINE");
  check(JSON.stringify(zOf(threeD)) === "[0,9,-4]" && threeD.kind === "polyline" && threeD.points.length === 3,
    `a 3D polyline keeps each vertex's height (${JSON.stringify(zOf(threeD))})`);
  check(zOf(flatPoly) === undefined, "a 2D polyline whose vertices have heights is plan only (its vertices are in its plane)");
  // the plan is what Rodeo draws: a 3D line goes to a NewShape with no height in it
  const placed = dxfPlacements(d, 1).find((p) => p.type === "LINE");
  check(placed !== undefined && placed.shape.kind === "line" && !("z" in placed.shape), "the placed line is plan only: NewShape has no height");
}

{
  // an insert at a height lifts what its block draws by the insert's height (its z), and a block's own z by the block
  const d = parseDxf(drawingOf(
    [[0, "INSERT"], [8, "0"], [2, "BOX"], [10, "10"], [20, "0"], [30, "100"]],
    [[0, "BLOCK"], [8, "0"], [2, "BOX"], [70, "0"], [10, "0"], [20, "0"], [30, "0"],
     [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [30, "0"], [11, "5"], [21, "0"], [31, "0"],
     [0, "ENDBLK"], [8, "0"]],
  ));
  check(d.entities.length === 1 && JSON.stringify(zOf(d.entities[0].shape)) === "[100,100]",
    "a block line at height 0 inside an insert at height 100 is at height 100 (the insert's z lifts it)");
  check(d.entities.length === 1 && d.entities[0].shape.kind === "line" && d.entities[0].shape.a.x === 10,
    "the insert moves its block's line to (10, 0)");
}

// ---- colours and weights read ------------------------------------------------------------------------

{
  const d = parseDxf(drawingOf([
    [0, "LINE"], [8, "0"], [62, "1"], [10, "0"], [20, "0"], [11, "10"], [21, "0"], [370, "35"],
    [0, "LINE"], [8, "0"], [420, "8388736"], [10, "0"], [20, "5"], [11, "10"], [21, "5"], [370, "-1"],
    [0, "LINE"], [8, "0"], [62, "0"], [10, "0"], [20, "9"], [11, "10"], [21, "9"],
  ]));
  const [red, purple, byBlock] = d.entities.map((e) => e.style);
  check(red.color === 0xff0000 && red.index === 1 && red.weight === 0.35, "62 1 is red, and 370 35 is 0.35 mm");
  check(purple.color === 0x800080 && purple.index === undefined && purple.weight === null, "420 is the true colour, and 370 -1 takes the layer's weight");
  check(byBlock.color === 0x000000 && byBlock.index === undefined, "62 0 with no insert takes black (no insert to take it from)");
}

// ---- code pages: $DWGCODEPAGE names a decoder; the text is read in it -----------------------------------

{
  // "日本" in Shift-JIS is 93 FA 96 7B: not UTF-8, so the file is read in the code page its header names
  const sjis = (text: string): string => text;
  const body = dxf([
    ...header("AC1015", "ANSI_932"),
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "TEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2.5"], [1, sjis("\u0093ú\u0096{")],
    [0, "TEXT"], [8, "0"], [10, "0"], [20, "10"], [40, "2.5"], [1, "\\U+00E9t\\U+00E9"],
    [0, "ENDSEC"], [0, "EOF"],
  ]);
  const bytes = Buffer.from(body, "latin1");
  const utf8Valid = (() => { try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return true; } catch { return false; } })();
  const label = dxfCodePage(bytes);
  check(!utf8Valid && label === "shift_jis", `a Shift-JIS file (ANSI_932) is not UTF-8 and its code page is ${label}`);
  const text = new TextDecoder(label ?? "windows-1252").decode(bytes);
  const d = parseDxf(text);
  const texts = d.entities.filter((e) => e.shape.kind === "text").map((e) => (e.shape.kind === "text" ? e.shape.text : ""));
  check(texts[0] === "日本", `the TEXT reads as 日本 in its code page (${JSON.stringify(texts[0])})`);
  check(texts[1] === "été", `\\U+ escapes still read in the same file (${JSON.stringify(texts[1])})`);
  check(dxfCodePage(Buffer.from(dxf(header("AC1009")), "latin1")) === null, "a file with no $DWGCODEPAGE names no code page");
  check(dxfCodePage(Buffer.from(dxf(header("AC1015", "ANSI_1361")), "latin1")) === "johab", "ANSI_1361 is Johab, which dxfJohab reads (not a TextDecoder label)");
  check(dxfCodePage(Buffer.from(dxf(header("AC1015", "ANSI_1251")), "latin1")) === "windows-1251", "ANSI_1251 is windows-1251");
  check(dxfCodePage(Buffer.from(dxf(header("AC1015", "ANSI_936")), "latin1")) === "gbk", "ANSI_936 is GBK");
}

// ---- \M+ and \U+ escapes: a MIF escape is a double-byte character of its code page ----------------------

{
  const d = parseDxf(drawingOf([
    [0, "TEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2.5"], [1, "\\M+193FA\\M+1967B|\\M+5D6D0\\M+5CEC4|\\M+3C7D1|\\M+D6D0\\M+CEC4"],
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "10"], [40, "2.5"], [3, "a\\U+005Cb\\P\\M+193FA"], [1, "c"],
  ], [], "AC1015", "ANSI_936"));
  const [mif, mtext] = d.entities.map((e) => (e.shape.kind === "text" ? e.shape.text : ""));
  check(mif === "日本|中文|한|\\M+D6D0\\M+CEC4", `\\M+ escapes read as their characters, and one with no code page digit stays as typed (${JSON.stringify(mif)})`);
  check(mtext === "a\\b\n日c", `MTEXT: \\U+005C is a backslash, not a code, and \\P starts a line (${JSON.stringify(mtext)})`);
}

// ---- an MTEXT's 63 and 421 are the colour of the mask behind it, not the text's ------------------------

{
  const d = parseDxf(drawingOf([
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2.5"], [63, "5"], [1, "blue"],
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "10"], [40, "2.5"], [421, "255"], [1, "dark"],
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "20"], [40, "2.5"], [1, "plain"],
  ]));
  const [index, true_, plain] = d.entities.map((e) => e.style);
  check(index.color === plain.color && index.index === plain.index, "an MTEXT keeps its own colour beside a mask's index colour (63 5)");
  check(true_.color === plain.color && true_.index === plain.index, "an MTEXT keeps its own colour beside a mask's true colour (421)");
  check(plain.color === 0x000000, "an MTEXT with no colour keeps its style's");
}

// ---- MTEXT colour and height runs (\C, \c, \H): each run a text object of its own colour and height ----

{
  // line 1: a red run in a group (the colour ends with the group); line 2: a 5-high run, then a true blue (\c255) run
  const d = parseDxf(drawingOf([
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2.5"], [1, "{\\C1;RED} x\\P\\H5;BIG\\c255;BLUE"],
  ]));
  const runs = d.entities.filter((e) => e.shape.kind === "text").map((e) => ({ text: (e.shape as { text: string }).text, height: (e.shape as { height: number }).height, style: e.style }));
  check(runs.length === 4, `MTEXT runs: one text object each, four here (${runs.map((r) => JSON.stringify(r.text)).join(", ")})`);
  const [red, space, big, blue] = runs;
  check(red?.text === "RED" && red.style.color === 0xff0000 && red.style.index === 1, "a \\C1 run is red (index 1), and its group's colour ends with the group");
  check(red?.height === 2.5, "a run with no \\H keeps the MTEXT's height");
  check(big?.text === "BIG" && near(big.height, 5) && big.style.color === 0x000000, "a \\H5 run is 5 high and keeps the MTEXT's colour");
  check(blue?.text === "BLUE" && blue.style.color === 0x0000ff && blue.style.index === undefined, "a \\c255 run is a true blue, not an index colour");
  check(space?.text === " x" && near(space.height, 2.5), "text after the group's end is in the MTEXT's own format");
  // one format over the whole text is one object, in that format
  const one = parseDxf(drawingOf([[0, "MTEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2.5"], [1, "\\C2;\\H4;all same"]]));
  const [whole] = one.entities;
  check(one.entities.length === 1 && near((whole.shape as { height: number }).height, 4) && whole.style.color === 0xffff00, "an MTEXT whose runs all match is one text object of that height and colour");
}

// ---- %%nnn: a character by its number, 127 to 129 the SHX fonts' degree, plus-minus and diameter signs ----------

{
  // AutoCAD writes these in pre-R13 dimension texts (dim.dwg's angular "90%%127" and diameter "%%1292.0000"); exactly three
  // digits are read, so the 2 after %%129 stays a digit; %%065 is A, %%233 Latin-1 e-acute, %%007 (a control) is dropped
  const d = parseDxf(drawingOf([
    [0, "TEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2.5"], [1, "90%%127|%%1292.0000|%%128x|%%065|%%233|a%%007b|%%c%%d%%p"],
  ]));
  const [t] = d.entities.map((e) => (e.shape.kind === "text" ? e.shape.text : ""));
  check(t === "90°|Ø2.0000|±x|A|é|ab|Ø°±", `%%nnn is character nnn, 127 to 129 the degree, plus-minus and diameter signs (${JSON.stringify(t)})`);
}

// ---- MTEXT and \U+ escapes: five-digit code points, a Johab Hangul syllable (\M+4) ----------------------

{
  // \U+1F600 and \U+0001F600 are one code point above FFFF; \U+0041F is A and F (its value is not above FFFF)
  const d = parseDxf(drawingOf([
    [0, "TEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2.5"], [1, "\\U+1F600|\\U+0001F600|\\U+0041F|\\M+4D065\\M+4D065"],
  ]));
  const [t] = d.entities.map((e) => (e.shape.kind === "text" ? e.shape.text : ""));
  check(t === "\u{1F600}|\u{1F600}|AF|한한", `\\U+ with five or eight digits is a code point above FFFF, and \\M+4 reads a Johab Hangul syllable (${JSON.stringify(t)})`);
}

// ---- closed splines and curve-fit polylines are drawn as their curves -----------------------------------

{
  // a closed control-point spline: the outline is a closed polygon, not an open curve
  const square = [[0, 0], [100, 0], [100, 100], [0, 100]] as const;
  const knots = [0, 0, 0, 0, 1, 1, 1, 1];
  const spline = (flags: number): (readonly [number, string])[] => [
    [0, "SPLINE"], [8, "0"], [70, String(flags)], [71, "3"], [72, "8"], [73, "4"], [74, "0"],
    ...knots.map((k): [number, string] => [40, String(k)]),
    ...square.map(([x, y]): [number, string][] => [[10, String(x)], [20, String(y)], [30, "0"]]).flat(),
  ];
  const closedD = parseDxf(drawingOf(spline(1)));
  const openD = parseDxf(drawingOf(spline(0)));
  const cs = closedD.entities[0]?.shape;
  check(cs !== undefined && cs.kind === "polyline" && cs.closed, "a closed control-point spline is drawn closed");
  const os = openD.entities[0]?.shape;
  check(os !== undefined && os.kind === "polyline" && !os.closed, "an open control-point spline is drawn open");

  // a curve-fit polyline (flag 2) with no fitted vertices of its own is a smooth curve through its vertices
  const fitVerts: (readonly [number, string])[] = [[0, "VERTEX"], [8, "0"], [10, "0"], [20, "0"], [70, "0"],
    [0, "VERTEX"], [8, "0"], [10, "10"], [20, "10"], [70, "0"],
    [0, "VERTEX"], [8, "0"], [10, "20"], [20, "0"], [70, "0"],
    [0, "VERTEX"], [8, "0"], [10, "30"], [20, "10"], [70, "0"]];
  const curve = parseDxf(drawingOf([[0, "POLYLINE"], [8, "0"], [66, "1"], [70, "2"], ...fitVerts, [0, "SEQEND"], [8, "0"]]));
  const cv = curve.entities[0]?.shape;
  // four vertices, eight steps between each pair of neighbours, and the first point: 25 points
  check(cv !== undefined && cv.kind === "polyline" && cv.points.length === 25 && !cv.closed, `a curve-fit polyline is drawn as its smooth curve through its vertices (${cv?.kind === "polyline" ? cv.points.length : 0} points)`);

  // a spline-fit polyline with only its frame's control points is a cubic B-spline through them
  const frame: (readonly [number, string])[] = [[0, "VERTEX"], [8, "0"], [10, "0"], [20, "0"], [70, "16"],
    [0, "VERTEX"], [8, "0"], [10, "10"], [20, "30"], [70, "16"],
    [0, "VERTEX"], [8, "0"], [10, "30"], [20, "30"], [70, "16"],
    [0, "VERTEX"], [8, "0"], [10, "40"], [20, "0"], [70, "16"]];
  const fit = parseDxf(drawingOf([[0, "POLYLINE"], [8, "0"], [66, "1"], [70, "4"], ...frame, [0, "SEQEND"], [8, "0"]]));
  const fs = fit.entities[0]?.shape;
  check(fs !== undefined && fs.kind === "polyline" && fs.points.length > 8 && Math.abs(fs.points[0].x) < 1e-6 && Math.abs(fs.points[fs.points.length - 1].x - 40) < 1e-6,
    `a spline-fit polyline with only frame points is the B-spline through them (${fs?.kind === "polyline" ? fs.points.length : 0} points, ends at the frame's ends)`);
}

// ---- hatch pattern scale (41) is not applied to the stored lines ----------------------------------------

{
  // AutoCAD and ezdxf store a pattern's lines already scaled (ezdxf writes them scaled; its reader takes them as
  // stored), so a stored offset of 10 is the spacing whatever the scale (41) says: 10 lines across 100 units
  const square = dxf([
    ...header(),
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "HATCH"], [8, "0"], [2, "USER"], [70, "0"], [71, "0"], [91, "1"],
    [92, "7"], [72, "0"], [73, "1"], [93, "4"], [10, "0"], [20, "0"], [10, "100"], [20, "0"], [10, "100"], [20, "100"], [10, "0"], [20, "100"],
    [75, "0"], [76, "1"], [52, "0"], [41, "2"], [77, "0"], [78, "1"], [53, "0"], [43, "0"], [44, "0"], [45, "0"], [46, "10"], [79, "2"], [49, "5"], [49, "-5"],
    [0, "ENDSEC"], [0, "EOF"],
  ]);
  const d = parseDxf(square);
  const strokes = d.entities.find((e) => e.shape.kind === "strokes")?.shape;
  // the lines' heights, each line once: 10 apart from 0 to 100 is about eleven lines, twenty apart (scale 2) about six
  const rows = strokes?.kind === "strokes" ? new Set(strokes.segments.map(([a]) => Math.round(a.y))).size : 0;
  check(rows >= 9, `a pattern with scale 41 = 2 keeps its stored spacing of 10: ${rows} lines across 100 (scaled would be about 6)`);
}

// ---- 2.10 REPEAT arrays, 3DLINE and WIPEOUT ---------------------------------------------------------------

{
  // REPEAT, one POINT, ENDREP with 3 columns, 2 rows and spacing 10 across and 5 up: six points, in a grid
  const d = parseDxf(drawingOf([
    [0, "REPEAT"], [8, "0"], [0, "POINT"], [8, "0"], [10, "1"], [20, "7"],
    [0, "ENDREP"], [8, "0"], [70, "3"], [71, "2"], [40, "10"], [41, "5"],
    [0, "3DLINE"], [8, "0"], [10, "5"], [20, "9"], [30, "1"], [11, "6"], [21, "10"], [31, "3"],
  ]));
  const points = shapesOf(d, "POINT").map((s) => (s.kind === "point" ? [s.at.x, s.at.y] : [NaN, NaN]));
  check(points.length === 6 && points.some(([x, y]) => x === 21 && y === 12), `a 3 by 2 REPEAT array of one point (${JSON.stringify(points)})`);
  check(d.skipped.REPEAT === undefined && d.skipped.ENDREP === undefined, "REPEAT and ENDREP are not counted as skipped");
  const line3 = d.entities.find((e) => e.type === "3DLINE");
  check(line3?.shape.kind === "line" && JSON.stringify(zOf(line3.shape)) === "[1,3]", "a 3DLINE is a line, and it keeps its heights");

  // WIPEOUT: a filled area in the paper's colour, its outline from the clip boundary in pixels along the vectors.
  // The boundary counts from the top-left pixel's centre, y down: (-0.5, -0.5) is the top-left corner (GDAL, ezdxf)
  const wipe = parseDxf(drawingOf([
    [0, "WIPEOUT"], [8, "0"], [10, "0"], [20, "0"], [11, "2"], [21, "0"], [12, "0"], [22, "2"], [13, "10"], [23, "10"],
    [280, "1"], [91, "4"], [14, "-0.5"], [24, "-0.5"], [14, "9.5"], [24, "-0.5"], [14, "9.5"], [24, "9.5"], [14, "-0.5"], [24, "9.5"],
  ]));
  const fill = wipe.entities[0];
  const ring = fill?.shape.kind === "fill" ? fill.shape.rings[0] : [];
  check(fill?.shape.kind === "fill" && fill.style.color === 0xffffff && ring.length === 4 && near(ring[0].x, 0) && near(ring[0].y, 20) && near(ring[2].x, 20) && near(ring[2].y, 0),
    `a WIPEOUT is a white fill over its boundary, top-left first, the boundary scaled by its pixel vectors (${JSON.stringify(ring)})`);
  // GDAL's wipeout.dxf: a 1 by 1 wipeout at -0.075 with 0.15 vectors and a boundary of ±0.5 covers -0.075 to 0.075
  const gdal = parseDxf(drawingOf([
    [0, "WIPEOUT"], [8, "0"], [10, "-0.075"], [20, "-0.075"], [11, "0.15"], [21, "0"], [12, "0"], [22, "0.15"], [13, "1"], [23, "1"],
    [280, "1"], [71, "2"], [91, "5"], [14, "0.5"], [24, "-0.5"], [14, "-0.5"], [24, "-0.5"], [14, "-0.5"], [24, "0.5"], [14, "0.5"], [24, "0.5"], [14, "0.5"], [24, "-0.5"],
  ]));
  const gring = gdal.entities[0]?.shape.kind === "fill" ? gdal.entities[0].shape.rings[0] : [];
  check(gring.length === 5 && Math.min(...gring.map((p) => p.x)) === -0.075 && near(Math.max(...gring.map((p) => p.x)), 0.075) && near(Math.max(...gring.map((p) => p.y)), 0.075),
    `a WIPEOUT's boundary of ±0.5 pixels covers its rectangle from the insertion point, as GDAL reads its wipeout.dxf (${JSON.stringify(gring)})`);
  // a rectangular boundary (71 = 1) is two opposite corners
  const rect = parseDxf(drawingOf([
    [0, "WIPEOUT"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "0"], [12, "0"], [22, "1"], [13, "4"], [23, "4"],
    [280, "1"], [71, "1"], [91, "2"], [14, "-0.5"], [24, "-0.5"], [14, "1.5"], [24, "1.5"],
  ]));
  const rring = rect.entities[0]?.shape.kind === "fill" ? rect.entities[0].shape.rings[0] : [];
  check(rring.length === 4 && near(Math.min(...rring.map((p) => p.x)), 0) && near(Math.max(...rring.map((p) => p.x)), 2) && near(Math.min(...rring.map((p) => p.y)), 2) && near(Math.max(...rring.map((p) => p.y)), 4),
    `a two-point boundary is a rectangle: the top-left 2 by 2 pixels of a 4 by 4 picture (${JSON.stringify(rring)})`);
}

// ---- SORTENTSTABLE: the draw order AutoCAD keeps (DRAWORDER) -----------------------------------------------

{
  // The file lists a WIPEOUT (handle 10) before a LINE (handle 20). Without a sort table the file order is the
  // draw order, so the WIPEOUT is drawn first. A SORTENTSTABLE gives the LINE sort handle 1 and the WIPEOUT 50:
  // AutoCAD draws the ascending sort handles, so the LINE goes first and the WIPEOUT is drawn over it.
  const entities: (readonly [number, string])[] = [
    [0, "WIPEOUT"], [5, "10"], [8, "0"], [10, "0"], [20, "0"], [11, "2"], [21, "0"], [12, "0"], [22, "2"], [13, "10"], [23, "10"],
    [280, "1"], [91, "4"], [14, "-0.5"], [24, "-0.5"], [14, "9.5"], [24, "-0.5"], [14, "9.5"], [24, "9.5"], [14, "-0.5"], [24, "9.5"],
    [0, "LINE"], [5, "20"], [8, "0"], [10, "0"], [20, "0"], [11, "5"], [21, "5"],
  ];
  const tables = (sorts: readonly (readonly [number, string])[]): string => dxf([
    ...header(),
    [0, "SECTION"], [2, "TABLES"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"], ...entities, [0, "ENDSEC"],
    ...(sorts.length > 0 ? [[0, "SECTION"], [2, "OBJECTS"], ...sorts, [0, "ENDSEC"]] as (readonly [number, string])[] : []),
    [0, "EOF"],
  ]);
  const order = (text: string): string[] => parseDxf(text).entities.map((e) => e.type);
  const plain = order(tables([]));
  check(JSON.stringify(plain) === '["WIPEOUT","LINE"]', `with no sort table the file order is the draw order (${JSON.stringify(plain)})`);
  const sorted = order(tables([
    [0, "SORTENTSTABLE"], [5, "30"], [330, "1F"], [331, "20"], [5, "1"], [331, "10"], [5, "50"],
  ]));
  check(JSON.stringify(sorted) === '["LINE","WIPEOUT"]', `a SORTENTSTABLE draws the entities in ascending sort handle order (${JSON.stringify(sorted)})`);
  // an entity with no pair keeps its own handle as its sort handle: the WIPEOUT (10) now comes before a LINE (20)
  // that the table moves to sort handle 0x100
  const own = order(tables([
    [0, "SORTENTSTABLE"], [5, "30"], [330, "1F"], [331, "20"], [5, "100"],
  ]));
  check(JSON.stringify(own) === '["WIPEOUT","LINE"]', `an entity with no pair sorts by its own handle (${JSON.stringify(own)})`);
}

// WIPEOUT's flags: the show bit (70 bit 1) decides whether it is drawn, and clipping off (280 0) covers the whole picture
{
  const unclipped = parseDxf(drawingOf([
    [0, "WIPEOUT"], [8, "0"], [10, "1"], [20, "1"], [11, "1"], [21, "0"], [12, "0"], [22, "1"], [13, "4"], [23, "4"],
    [70, "7"], [280, "0"], [71, "2"], [91, "3"], [14, "0"], [24, "0"], [14, "1"], [24, "0"], [14, "1"], [24, "1"],
  ]));
  const ring = unclipped.entities[0]?.shape.kind === "fill" ? unclipped.entities[0].shape.rings[0] : [];
  check(ring.length === 4 && near(Math.min(...ring.map((p) => p.x)), 1) && near(Math.max(...ring.map((p) => p.x)), 5) && near(Math.max(...ring.map((p) => p.y)), 5),
    `a WIPEOUT with clipping off covers its whole 4 by 4 picture, not its boundary (${JSON.stringify(ring)})`);
  const hidden = parseDxf(drawingOf([
    [0, "WIPEOUT"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "0"], [12, "0"], [22, "1"], [13, "4"], [23, "4"],
    [70, "6"], [280, "0"],
  ]));
  check(hidden.entities.every((e) => e.shape === null), "a WIPEOUT with its show bit clear (70 6) is not drawn (no shape)");
}

function near(a: number, b: number, tol = 1e-9): boolean {
  return Math.abs(a - b) <= tol;
}

// ---- ATTDEF: a model space definition is drawn as its tag; a block's is a template; SHAPE is left out ----
// An ATTDEF in model space shows its tag (AutoCAD, BricsCAD and ezdxf do so), at its place. An invisible one (70 bit 1)
// is not drawn. One inside a block is not drawn by its INSERT. One with no tag (a multi-line definition, whose tag is in
// its MTEXT) is counted as left out. A SHAPE draws from a SHX file, which is not read, so it is counted as left out.
{
  const d = parseDxf(drawingOf([
    [0, "ATTDEF"], [8, "0"], [10, "5"], [20, "6"], [30, "0"], [40, "2"], [1, "dflt"], [3, "Enter"], [2, "TAGX"], [70, "0"], [73, "0"], [74, "0"],
    [0, "ATTDEF"], [8, "0"], [10, "9"], [20, "9"], [40, "2"], [1, "x"], [2, "HID"], [3, "p"], [70, "1"],
    [0, "ATTDEF"], [8, "0"], [10, "1"], [20, "1"], [40, "2"], [1, "multi"], [3, "p"], [70, "0"],
    [0, "INSERT"], [8, "0"], [2, "BK"], [10, "50"], [20, "0"],
    [0, "SHAPE"], [8, "0"], [10, "1"], [20, "1"], [40, "1"], [2, "SHP"],
  ], [
    [0, "BLOCK"], [8, "0"], [2, "BK"], [10, "0"], [20, "0"], [70, "0"],
    [0, "ATTDEF"], [8, "0"], [10, "0"], [20, "0"], [40, "1"], [1, "b"], [3, "p"], [2, "BLK"], [70, "0"],
    [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "0"],
    [0, "ENDBLK"],
  ]));
  const defs = d.entities.filter((e) => e.type === "ATTDEF");
  const tag = defs[0];
  check(defs.length === 1 && tag?.shape.kind === "text" && tag.shape.text === "TAGX" && near(tag.shape.at.x, 5) && near(tag.shape.at.y, 6) && near(tag.shape.height, 2), `a model space ATTDEF is drawn once, as its tag TAGX at 5,6 (${defs.length} drawn)`);
  check(d.skipped.ATTDEF === 1, `the ATTDEF with no tag is counted as left out, and the invisible one is not drawn or counted (${JSON.stringify(d.skipped)})`);
  check(d.entities.filter((e) => e.type === "LINE").length === 1, "the insert draws its block's line, not the block's ATTDEF");
  check(d.skipped.SHAPE === 1 && d.entities.every((e) => e.type !== "SHAPE"), "a SHAPE is counted as left out and drawn as nothing");
}

// ---- attributes: an ATTRIB keeps its tag, block, flags and field length; a definition its prompt and default too ----
// The text is drawn as before (an ATTRIB its value, an ATTDEF its tag). The facts the text does not show are kept on the
// entity (DxfAttribute): an invisible attribute is not drawn and keeps nothing, a definition inside a block is a template
// that is not drawn, and an ATTRIB standing alone has no block. Then the records: each drawn attribute's text gets one.
{
  const d = parseDxf(drawingOf([
    [0, "INSERT"], [8, "0"], [2, "TBLOCK"], [10, "100"], [20, "50"], [66, "1"],
    [0, "ATTRIB"], [8, "0"], [10, "100"], [20, "52"], [40, "3"], [1, "A-101"], [2, "DRAWING_NO"], [73, "12"], [70, "0"],
    [0, "ATTRIB"], [8, "0"], [10, "100"], [20, "48"], [40, "3"], [1, "D1"], [2, "MARK"], [70, "4"],
    [0, "ATTRIB"], [8, "0"], [10, "100"], [20, "44"], [40, "3"], [1, "secret"], [2, "HIDDEN"], [70, "1"],
    [0, "SEQEND"],
    [0, "ATTDEF"], [8, "0"], [10, "5"], [20, "5"], [40, "2"], [1, "Untitled"], [3, "Enter title"], [2, "TITLE"], [70, "2"], [73, "20"], [74, "0"],
    [0, "ATTDEF"], [8, "0"], [10, "9"], [20, "9"], [40, "2"], [1, "x"], [2, "HID"], [3, "p"], [70, "1"],
    [0, "ATTRIB"], [8, "0"], [10, "70"], [20, "5"], [40, "2"], [1, "lone"], [2, "LONE"], [70, "0"], [73, "0"],
  ], [
    [0, "BLOCK"], [8, "0"], [2, "TBLOCK"], [10, "0"], [20, "0"], [70, "0"],
    [0, "ATTDEF"], [8, "0"], [10, "0"], [20, "0"], [40, "1"], [1, "b"], [3, "bp"], [2, "BLKTAG"], [70, "0"], [73, "4"],
    [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "0"],
    [0, "ENDBLK"],
  ]));
  const withAttribute = d.entities.filter((e) => e.attribute);
  const attOf = (tag: string): DxfEntity | undefined => d.entities.find((e) => e.attribute?.tag === tag);
  const drawingNo = attOf("DRAWING_NO");
  check(drawingNo?.attribute?.kind === "ATTRIB" && drawingNo.attribute.block === "TBLOCK" && drawingNo.attribute.fieldLength === 12 && drawingNo.attribute.flags === 0 && drawingNo.shape.kind === "text" && drawingNo.shape.text === "A-101", `an INSERT's ATTRIB is drawn as its value and keeps its tag, its INSERT's block, field length 12 and flags 0 (${JSON.stringify(drawingNo?.attribute)})`);
  const mark = attOf("MARK");
  check(mark?.attribute?.flags === 4 && mark.attribute.fieldLength === 0 && mark.attribute.block === "TBLOCK" && mark.shape.kind === "text" && mark.shape.text === "D1", "an attribute with flag 4 (verify) keeps the flag and is drawn as its value");
  check(!attOf("HIDDEN") && !d.entities.some((e) => e.shape.kind === "text" && e.shape.text === "secret"), "an invisible attribute is not drawn and keeps nothing");
  const lone = attOf("LONE");
  check(lone?.attribute?.kind === "ATTRIB" && lone.attribute.block === "" && lone.shape.kind === "text" && lone.shape.text === "lone", "an ATTRIB that stands alone keeps an empty block");
  const title = attOf("TITLE");
  check(title?.attribute?.kind === "ATTDEF" && title.attribute.prompt === "Enter title" && title.attribute.defaultValue === "Untitled" && title.attribute.flags === 2 && title.attribute.fieldLength === 20 && title.attribute.block === "" && title.shape.kind === "text" && title.shape.text === "TITLE", "a model space ATTDEF is drawn as its tag and keeps its prompt, default value, flags and field length");
  check(!attOf("BLKTAG") && !attOf("HID"), "a block's ATTDEF is a template (not drawn, not kept) and an invisible definition keeps nothing");
  const line = d.entities.find((e) => e.type === "LINE");
  check(withAttribute.length === 4 && d.entities.length === 5 && line !== undefined && !("attribute" in line) && d.skipped.ATTRIB === undefined, `four texts keep attributes, the block's LINE keeps none, and no ATTRIB is counted as left out (${withAttribute.length} of ${d.entities.length} entities, skipped ${JSON.stringify(d.skipped)})`);

  // the records: each drawn attribute's text is an object of its own on the drawing's first layer
  const s = openVwx(blankDrawing("mm"));
  const layer = s.doc.layers()[0].id;
  const idOf = new Map<number, string>();
  d.entities.forEach((e, i) => {
    if (e.attribute && e.shape.kind === "text") idOf.set(i, s.addObject(layer, { kind: "text", at: e.shape.at, text: e.shape.text, height: e.shape.height }));
  });
  const made = keepAttributes(s, d, (i) => (idOf.has(i) ? [idOf.get(i)!] : []));
  const recordsOf = (tag: string): { format: number; fields: Record<string, string> }[] => {
    const id = [...idOf].find(([i]) => d.entities[i].attribute?.tag === tag)?.[1];
    return id ? s.doc.records(id).map((r) => ({ format: r.format, fields: Object.fromEntries(r.fields.map((f) => [f.name, String(f.value)])) })) : [];
  };
  const [dr] = recordsOf("DRAWING_NO");
  const [tr] = recordsOf("TITLE");
  const [lr] = recordsOf("LONE");
  check(made === 4 && dr?.fields.Tag === "DRAWING_NO" && dr.fields.Block === "TBLOCK" && lr?.fields.Block === "" && recordsOf("HIDDEN").length === 0, `each drawn attribute's text carries one record: an ATTRIB's Tag and Block (${made} records made)`);
  check(tr?.fields.Tag === "TITLE" && tr.fields.Prompt === "Enter title" && tr.fields.Default === "Untitled" && dr !== undefined && tr.format !== dr.format, "a definition's text carries its own record format with Tag, Prompt and Default");
}

// ---- a multi-line attribute (AutoCAD 2018) and an attribute's own handle and XDATA ----
// The attribute's text is its embedded MTEXT, after a 101 marker at the end of the attribute, and it is drawn as an MTEXT is: at
// the MTEXT's insertion point, with its height and attachment. An ATTRIB after its INSERT takes its own handle and XDATA (groups
// 5 and 1001), not the INSERT's. A multi-line definition is drawn as its tag at the MTEXT's place, and its default value is the
// MTEXT's text. The attribute's own field length is its 73 before the marker: the 73 after it is the MTEXT's line spacing style.
{
  const d = parseDxf(drawingOf([
    [0, "INSERT"], [5, "1A"], [8, "0"], [2, "MBLOCK"], [10, "100"], [20, "50"], [66, "1"],
    [1001, "APPX"], [1000, "insert data"],
    [0, "ATTRIB"], [5, "2B"], [8, "0"], [100, "AcDbText"], [10, "100"], [20, "50"], [40, "1.5"], [1, ""], [11, "100"], [21, "52"],
    [100, "AcDbAttribute"], [280, "0"], [2, "MULTI"], [70, "0"], [74, "3"], [280, "1"], [71, "2"], [72, "0"], [11, "100"], [21, "52"],
    [101, "Embedded Object"], [10, "100"], [20, "52"], [40, "1.5"], [41, "0"], [46, "0"], [71, "1"], [72, "5"], [3, "multi "], [1, "line"], [73, "1"], [44, "1.0"],
    [1001, "APPX"], [1000, "attrib own"],
    [0, "ATTRIB"], [5, "2C"], [8, "0"], [100, "AcDbText"], [10, "100"], [20, "60"], [40, "1"], [1, "plain"],
    [100, "AcDbAttribute"], [280, "0"], [2, "PLAIN"], [70, "0"], [74, "0"], [280, "1"], [71, "0"], [72, "0"], [11, "100"], [21, "60"],
    [0, "SEQEND"],
    [0, "ATTDEF"], [5, "3C"], [8, "0"], [100, "AcDbText"], [10, "300"], [20, "300"], [40, "2"], [1, ""],
    [100, "AcDbAttributeDefinition"], [280, "0"], [3, "prompt"], [2, "MDEF"], [70, "0"], [74, "0"], [280, "1"], [71, "1"], [72, "0"], [11, "300"], [21, "300"],
    [101, "Embedded Object"], [10, "300"], [20, "300"], [40, "2.5"], [41, "0"], [46, "0"], [71, "7"], [72, "1"], [1, "default"], [73, "1"], [44, "1.0"],
  ], [
    [0, "BLOCK"], [8, "0"], [2, "MBLOCK"], [10, "0"], [20, "0"], [70, "0"],
    [0, "ENDBLK"],
  ]));
  const att = (tag: string): DxfEntity | undefined => d.entities.find((e) => e.attribute?.tag === tag);
  const multi = att("MULTI");
  check(multi?.shape.kind === "text" && multi.shape.text === "multi line" && near(multi.shape.at.x, 100) && near(multi.shape.at.y, 52) && near(multi.shape.height, 1.5) && multi.shape.hAlign === 1 && multi.shape.vAlign === 1, `a multi-line ATTRIB is drawn as its embedded MTEXT's text at the MTEXT's insertion point, height and attachment (${JSON.stringify(multi?.shape)})`);
  check(multi?.attribute?.kind === "ATTRIB" && multi.attribute.block === "MBLOCK" && multi.attribute.fieldLength === 0 && multi.attribute.flags === 0, `its attribute facts are its own: field length 0 (the 73 after the MTEXT marker is its line spacing), block MBLOCK (${JSON.stringify(multi?.attribute)})`);
  check(multi?.handle === "2B" && JSON.stringify(multi?.xdata) === JSON.stringify({ APPX: [{ code: 1000, value: "attrib own" }] }), `the text keeps the attribute's own handle 2B and XDATA, and not its INSERT's (handle ${multi?.handle}, XDATA ${JSON.stringify(multi?.xdata)})`);
  const plain = att("PLAIN");
  check(plain?.handle === "2C" && plain.xdata === undefined && plain.shape.kind === "text" && plain.shape.text === "plain", "an attribute with no XDATA of its own gets none from its INSERT, which has XDATA of its own");
  const mdef = att("MDEF");
  check(mdef?.attribute?.kind === "ATTDEF" && mdef.attribute.defaultValue === "default" && mdef.attribute.prompt === "prompt" && mdef.attribute.fieldLength === 0 && mdef.shape.kind === "text" && mdef.shape.text === "MDEF" && near(mdef.shape.at.x, 300) && mdef.shape.vAlign === 5 && near(mdef.shape.height, 2.5), `a model space multi-line ATTDEF is drawn as its tag at the MTEXT's place (bottom left, height 2.5), and its default is the MTEXT's text (${JSON.stringify(mdef?.shape)})`);
  check(d.skipped.ATTRIB === undefined && d.skipped.ATTDEF === undefined && d.entities.length === 3, `no multi-line attribute is counted as left out (${JSON.stringify(d.skipped)}, ${d.entities.length} entities)`);
}

// ---- text styles: a STYLE table's width factor, oblique angle, font and fixed height reach its TEXT ----

{
  const d = parseDxf(dxf([
    [0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "STYLE"],
    [0, "STYLE"], [2, "Wide"], [70, "0"], [40, "0"], [41, "0.75"], [50, "30"], [71, "0"], [42, "2.5"], [3, "txt"], [4, ""],
    [0, "STYLE"], [2, "Fixed"], [70, "0"], [40, "3"], [41, "1"], [50, "0"], [71, "0"], [42, "2.5"], [3, "arial.ttf"], [4, ""],
    [0, "ENDTAB"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "TEXT"], [8, "0"], [7, "Wide"], [10, "0"], [20, "0"], [40, "2"], [1, "Wide DXF"],
    [0, "TEXT"], [8, "0"], [7, "Fixed"], [10, "0"], [20, "5"], [40, "2"], [1, "Fixed DXF"],
    [0, "TEXT"], [8, "0"], [7, "Missing"], [10, "0"], [20, "10"], [40, "2"], [1, "Missing style"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const shape = (value: string): DxfShape | undefined => d.entities.find((e) => e.shape.kind === "text" && e.shape.text === value)?.shape;
  const wide = shape("Wide DXF");
  check(wide?.kind === "text" && near(wide.widthFactor ?? NaN, 0.75) && near(wide.oblique ?? NaN, 30) && wide.font === "txt" && near(wide.height, 2), "a TEXT in a STYLE of width 0.75 and oblique 30 degrees takes both and its font");
  const fixed = shape("Fixed DXF");
  check(fixed?.kind === "text" && near(fixed.height, 2) && fixed.font === "arial.ttf", "a TEXT is drawn at its own height (2), though its STYLE has a fixed height");
  const missing = shape("Missing style");
  check(missing?.kind === "text" && missing.widthFactor === 1 && missing.oblique === 0 && missing.font === undefined && near(missing.height, 2), "a TEXT whose style is not in the table is drawn at normal width, upright, with no font named");
}

// ---- transparency: an entity's 440, its layer's AcCmTransparency, and by block through an insert ----------

{
  const d = parseDxf(dxf([
    [0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "LAYER"],
    [0, "LAYER"], [2, "Glass"], [70, "0"], [62, "5"], [6, "CONTINUOUS"], [1001, "AcCmTransparency"], [1071, String(0x02000000 | 64)],
    [0, "LAYER"], [2, "Solid"], [70, "0"], [62, "1"], [6, "CONTINUOUS"],
    [0, "ENDTAB"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"],
    [0, "BLOCK"], [8, "0"], [2, "B"], [70, "0"], [10, "0"], [20, "0"],
    [0, "LINE"], [8, "0"], [440, String(0x01000000)], [10, "0"], [20, "0"], [11, "1"], [21, "0"],
    [0, "ENDBLK"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [8, "Solid"], [440, String(0x02000000 | 127)], [10, "0"], [20, "0"], [11, "1"], [21, "0"],
    [0, "LINE"], [8, "Glass"], [10, "0"], [20, "1"], [11, "1"], [21, "1"],
    [0, "LINE"], [8, "Solid"], [10, "0"], [20, "2"], [11, "1"], [21, "2"],
    [0, "INSERT"], [8, "Solid"], [2, "B"], [440, String(0x02000000 | 51)], [10, "0"], [20, "3"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const [own, byLayer, opaque, byBlock] = d.entities;
  check(near(own?.style.opacity ?? 1, 127 / 255), `an entity's transparency 440 (alpha 127) is its opacity (${own?.style.opacity})`);
  check(near(byLayer?.style.opacity ?? 1, 64 / 255), `an entity on a layer with AcCmTransparency alpha 64 takes the layer's opacity (${byLayer?.style.opacity})`);
  check(opaque?.style.opacity === undefined, "an entity with no transparency on an opaque layer has no opacity");
  check(near(byBlock?.style.opacity ?? 1, 51 / 255), `a block's entity by block takes its insert's opacity (${byBlock?.style.opacity})`);
}

// ---- MATERIAL objects: a 3D surface is filled in its material's diffuse colour and takes its opacity, its pen keeps its own colour; a map, a 2D object and ByLayer's, ByBlock's and Global's rules ----
// Layer Plain (green) has no material; layer Steel (cyan) names Brass by its 347. Brass overrides with 0xB08040 at 50% opacity; Mapped
// names a diffuse map, so it keeps the pen colour; Dull does not override its colour; Indexed is ACI 5 (blue); Global takes none.
// The block's surface is ByBlock, so it takes its insert's material (Indexed); a surface at the top level that is ByBlock takes none.
{
  const d = parseDxf(dxf([
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1027"], [9, "$INSUNITS"], [70, "4"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "LAYER"],
    [0, "LAYER"], [2, "Plain"], [70, "0"], [62, "3"], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "Steel"], [70, "0"], [62, "4"], [6, "CONTINUOUS"], [347, "20"],
    [0, "ENDTAB"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"],
    [0, "BLOCK"], [8, "0"], [2, "B"], [70, "0"], [10, "0"], [20, "0"],
    [0, "3DFACE"], [8, "0"], [347, "10"], [10, "0"], [20, "0"], [30, "0"], [11, "1"], [21, "0"], [31, "0"], [12, "0"], [22, "1"], [32, "0"], [13, "0"], [23, "1"], [33, "0"],
    [0, "ENDBLK"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "3DFACE"], [8, "Steel"], [10, "0"], [20, "0"], [30, "0"], [11, "1"], [21, "0"], [31, "0"], [12, "0"], [22, "1"], [32, "0"], [13, "0"], [23, "1"], [33, "0"],
    [0, "LINE"], [8, "Plain"], [10, "0"], [20, "5"], [11, "1"], [21, "5"],
    [0, "3DFACE"], [8, "Plain"], [347, "21"], [10, "0"], [20, "10"], [30, "0"], [11, "1"], [21, "10"], [31, "0"], [12, "0"], [22, "11"], [32, "0"], [13, "0"], [23, "11"], [33, "0"],
    [0, "LINE"], [8, "Plain"], [10, "0"], [20, "15"], [11, "1"], [21, "15"],
    [0, "3DFACE"], [8, "Plain"], [347, "22"], [10, "0"], [20, "20"], [30, "0"], [11, "1"], [21, "20"], [31, "0"], [12, "0"], [22, "21"], [32, "0"], [13, "0"], [23, "21"], [33, "0"],
    [0, "LINE"], [8, "Plain"], [10, "0"], [20, "25"], [11, "1"], [21, "25"],
    [0, "3DFACE"], [8, "Steel"], [347, "12"], [10, "0"], [20, "30"], [30, "0"], [11, "1"], [21, "30"], [31, "0"], [12, "0"], [22, "31"], [32, "0"], [13, "0"], [23, "31"], [33, "0"],
    [0, "LINE"], [8, "Plain"], [10, "0"], [20, "35"], [11, "1"], [21, "35"],
    [0, "LWPOLYLINE"], [8, "Steel"], [90, "2"], [70, "0"], [10, "0"], [20, "40"], [10, "1"], [20, "41"],
    [0, "LINE"], [8, "Plain"], [10, "0"], [20, "45"], [11, "1"], [21, "45"],
    [0, "INSERT"], [8, "Plain"], [347, "23"], [2, "B"], [10, "0"], [20, "50"],
    [0, "LINE"], [8, "Plain"], [10, "0"], [20, "55"], [11, "1"], [21, "55"],
    [0, "3DFACE"], [8, "Plain"], [347, "10"], [10, "0"], [20, "60"], [30, "0"], [11, "1"], [21, "60"], [31, "0"], [12, "0"], [22, "61"], [32, "0"], [13, "0"], [23, "61"], [33, "0"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"],
    [0, "MATERIAL"], [5, "10"], [330, "1"], [100, "AcDbMaterial"], [1, "ByBlock"],
    [0, "MATERIAL"], [5, "11"], [330, "1"], [100, "AcDbMaterial"], [1, "ByLayer"],
    [0, "MATERIAL"], [5, "12"], [330, "1"], [100, "AcDbMaterial"], [1, "Global"],
    [0, "MATERIAL"], [5, "20"], [330, "1"], [100, "AcDbMaterial"], [1, "Brass"], [70, "1"], [71, "1"], [91, String(0xc2b08040)], [140, "0.5"],
    [0, "MATERIAL"], [5, "21"], [330, "1"], [100, "AcDbMaterial"], [1, "Mapped"], [70, "1"], [71, "1"], [91, String(0xc2ff0000)], [3, "tile.png"], [72, "1"],
    [0, "MATERIAL"], [5, "22"], [330, "1"], [100, "AcDbMaterial"], [1, "Dull"], [70, "1"], [71, "0"], [91, String(0xc2ff0000)],
    [0, "MATERIAL"], [5, "23"], [330, "1"], [100, "AcDbMaterial"], [1, "Indexed"], [70, "1"], [71, "1"], [91, String(0xc3000005)],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const m = d.meshes;
  check(m.length === 6, `six 3D surfaces read (${m.length})`);
  const [brass, mapped, dull, global, indexed, topBlock] = m;
  check(brass?.fill === 0xb08040 && brass.style.color === 0x00ffff && near(brass.style.opacity ?? 1, 0.5) && brass.style.material?.name === "Brass", `a surface by layer takes its layer's material: filled in its colour at 50% opacity, its pen the layer's cyan (${brass?.fill?.toString(16)}, ${brass?.style.color?.toString(16)}, ${brass?.style.opacity})`);
  check(mapped?.style.color === 0x00ff00 && mapped.fill === undefined && mapped.style.opacity === undefined && mapped.style.material?.map === "tile.png", "a material with a diffuse map keeps the surface's own colour and names the map");
  check(dull?.style.color === 0x00ff00 && dull.style.material?.name === "Dull" && dull.style.material?.color === undefined, "a material that does not override the colour keeps the pen colour");
  check(global?.style.color === 0x00ffff && global.style.material === undefined, "Global takes no material: the layer's colour stays");
  check(indexed?.fill === 0x0000ff && indexed.style.material?.name === "Indexed", `a ByBlock surface in an insert takes the insert's material, filled in an index colour (ACI 5) (${indexed?.fill?.toString(16)})`);
  check(topBlock?.style.color === 0x00ff00 && topBlock.style.material === undefined, "a ByBlock surface at the top level takes no material");
  const line = d.entities.find((e) => e.type === "LWPOLYLINE");
  check(line?.style.color === 0x00ffff && line.style.material?.name === "Brass", "a 2D object keeps its pen colour and still names its material");
}

// ---- table records' extended data: LAYER, STYLE, VPORT, BLOCK_RECORD and DIMSTYLE records keep their XDATA (tableRecords) ----

{
  const d = parseDxf(dxf([
    [0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "STYLE"],
    [0, "STYLE"], [2, "Plain"], [70, "0"], [40, "0"], [41, "1"], [50, "0"], [71, "0"], [42, "0"], [3, "txt"], [4, ""],
    [1001, "RODEO_APP"], [1000, "hi  "], [1070, "5"], [1040, "2.5"],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "VPORT"],
    [0, "VPORT"], [2, "*ACTIVE"], [70, "0"], [1001, "ACAD_NAV_VCDISPLAY"], [1070, "3"],
    [0, "VPORT"], [2, "*ACTIVE"], [70, "0"],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "BLOCK_RECORD"],
    [0, "BLOCK_RECORD"], [2, "*Model_Space"], [1001, "AcadAnnotative"], [1002, "{"], [1070, "1"], [1002, "}"],
    [0, "BLOCK_RECORD"], [2, "Plain2"],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "DIMSTYLE"],
    [0, "DIMSTYLE"], [2, "Annotative"], [1001, "ACAD_DSTYLE_DIMJAG"], [1070, "388"], [1040, "1.5"],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "LAYER"],
    [0, "LAYER"], [2, "Glass"], [70, "0"], [62, "7"], [6, "CONTINUOUS"], [1001, "AcCmTransparency"], [1071, String(0x02000000 | 128)],
    [0, "LAYER"], [2, "Plain"], [70, "0"], [62, "7"], [6, "CONTINUOUS"],
    [0, "ENDTAB"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [8, "Glass"], [10, "0"], [20, "0"], [11, "1"], [21, "0"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const records = d.tableRecords ?? [];
  const find = (table: string, name: string) => records.find((r) => r.table === table && r.name === name);
  check(JSON.stringify(find("STYLE", "Plain")?.xdata) === JSON.stringify({ RODEO_APP: [{ code: 1000, value: "hi  " }, { code: 1070, value: "5" }, { code: 1040, value: "2.5" }] }),
    `a STYLE's XDATA is kept with its strings' spaces and its numbers (${JSON.stringify(find("STYLE", "Plain")?.xdata)})`);
  check(JSON.stringify(find("LAYER", "Glass")?.xdata) === JSON.stringify({ AcCmTransparency: [{ code: 1071, value: String(0x02000000 | 128) }] }),
    "a LAYER's XDATA (its AcCmTransparency) is kept as a table record");
  check(JSON.stringify(find("BLOCK_RECORD", "*Model_Space")?.xdata) === JSON.stringify({ AcadAnnotative: [{ code: 1002, value: "{" }, { code: 1070, value: "1" }, { code: 1002, value: "}" }] }),
    "a BLOCK_RECORD's braces (1002) are kept as groups in their order");
  check(JSON.stringify(find("DIMSTYLE", "Annotative")?.xdata) === JSON.stringify({ ACAD_DSTYLE_DIMJAG: [{ code: 1070, value: "388" }, { code: 1040, value: "1.5" }] }),
    "a DIMSTYLE's XDATA is kept (the dimension style has no place of its own in the reader's result)");
  const vports = records.filter((r) => r.table === "VPORT");
  check(vports.length === 1 && vports[0].name === "*ACTIVE" && vports[0].xdata.ACAD_NAV_VCDISPLAY?.[0]?.value === "3",
    "a repeated VPORT name keeps only the record that has XDATA");
  check(find("LAYER", "Plain") === undefined && find("BLOCK_RECORD", "Plain2") === undefined, "a table record with no XDATA is not listed");
  check(near(d.entities[0]?.style.opacity ?? 1, 128 / 255), `a line on a layer with the table record's transparency takes its opacity (${d.entities[0]?.style.opacity})`);
  check(parseDxf(dxf([[0, "SECTION"], [2, "TABLES"], [0, "TABLE"], [2, "LAYER"], [0, "LAYER"], [2, "Plain"], [70, "0"], [62, "7"], [0, "ENDTAB"], [0, "ENDSEC"], [0, "EOF"]])).tableRecords === undefined,
    "a drawing whose tables carry no XDATA has no tableRecords");
}

// ---- rays, construction lines, multilines and feature control frames -------------------------------

{
  // The drawn things span x 0 to 20 and y 0 to 5, so the extents are x -2 to 22 and y -2 to 7 (a tenth
  // of the larger side on each side). The TOLERANCE sits inside them so it does not move the bounds.
  const d = parseDxf(dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "20"], [21, "0"],
    [0, "LINE"], [8, "0"], [10, "0"], [20, "5"], [11, "20"], [21, "5"],
    [0, "RAY"], [8, "Rays"], [10, "5"], [20, "0"], [30, "0"], [11, "0"], [21, "1"], [31, "0"],
    [0, "XLINE"], [8, "Rays"], [10, "5"], [20, "2"], [30, "0"], [11, "1"], [21, "0"], [31, "0"],
    [0, "RAY"], [8, "Rays"], [10, "30"], [20, "0"], [30, "0"], [11, "1"], [21, "0"], [31, "0"],
    [0, "MLINE"], [8, "Walls"], [2, "STANDARD"], [40, "1"], [70, "0"], [71, "0"], [72, "2"], [73, "2"],
    [11, "0"], [21, "0"], [31, "0"], [12, "1"], [22, "0"], [32, "0"], [13, "0"], [23, "1"], [33, "0"],
    [74, "2"], [41, "0"], [41, "0"], [75, "0"], [74, "2"], [41, "2"], [41, "0"], [75, "0"],
    [11, "10"], [21, "0"], [31, "0"], [12, "1"], [22, "0"], [32, "0"], [13, "0"], [23, "1"], [33, "0"],
    [74, "2"], [41, "0"], [41, "0"], [75, "0"], [74, "2"], [41, "2"], [41, "0"], [75, "0"],
    [0, "TOLERANCE"], [8, "Notes"], [1, "AB"], [10, "8"], [20, "1"], [30, "0"], [11, "1"], [21, "0"], [31, "0"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const ends = (s: DxfShape): [Pt, Pt] | null => (s.kind === "line" ? [s.a, s.b] : null);
  const within = (p: Pt, x: number, y: number): boolean => near(p.x, x) && near(p.y, y);
  const rays = d.entities.filter((e) => e.type === "RAY" || e.type === "XLINE");
  const ray = d.entities.find((e) => e.type === "RAY" && e.shape.kind === "line" && near(e.shape.a.x, 5));
  const up = ray ? ends(ray.shape) : null;
  check(up !== null && within(up[0], 5, 0) && within(up[1], 5, 7), "a RAY runs from its start up to the top of the extents (y 7)");
  const xl = rays.find((e) => e.type === "XLINE");
  const xs = xl && xl.shape.kind === "line" ? [xl.shape.a, xl.shape.b] : [];
  check(xs.length === 2 && xs.some((p) => within(p, -2, 2)) && xs.some((p) => within(p, 22, 2)), "an XLINE runs both ways to the extents: x -2 to 22, at its own y 2");
  check(rays.length === 2 && d.skipped.RAY === 1, `a RAY that starts past the extents and points away is left out and counted (${JSON.stringify(d.skipped)})`);
  const walls = d.entities.filter((e) => e.type === "MLINE");
  const elementAt = (y: number): DxfShape | undefined => walls.map((e) => e.shape).find((s) => s.kind === "polyline" && s.points.every((p) => near(p.y, y)));
  check(walls.length === 2 && elementAt(0) !== undefined && elementAt(2) !== undefined, "a two-element multiline is two polylines, at its element offsets 0 and 2 from its path");
  const zero = elementAt(0);
  check(zero?.kind === "polyline" && zero.points.length === 2 && near(zero.points[1].x, 10) && !zero.closed, "the zero-offset element runs (0,0) to (10,0), open");
  const frame = d.entities.filter((e) => e.type === "TOLERANCE");
  const text = frame.map((e) => e.shape).find((s) => s.kind === "text");
  check(text?.kind === "text" && text.text === "AB", "a TOLERANCE draws its text");
  check(frame.some((e) => e.shape.kind === "polyline" && e.shape.closed), "a TOLERANCE draws a closed box about its text");
}

// ---- multiline styles: fill, caps, joints and element colours (a built style: no public file has a fill or caps) ----

{
  // An MLINE along x at 0, 10 and 20, four elements at offsets 3, 1, -1 and -3 (the file's order). Its style's flags
  // are 1075: fill (1), joints (2), a square cap at the start (16), inner arcs at the start (32), a round cap at the end (1024).
  type Row = (string | number)[];
  // rows of [group code, value] text as dxf() takes them
  const dxfRows = (rows: Row[]): string => dxf(rows.map(([code, value]) => [Number(code), String(value)] as const));
  const element = (off: number): Row[] => [[74, 2], [41, off], [41, 0], [75, 0]];
  const vertex = (x: number): Row[] => [[11, x], [21, 0], [31, 0], [12, 1], [22, 0], [32, 0], [13, 0], [23, 1], [33, 0], ...[3, 1, -1, -3].flatMap(element)];
  const mline = (flags: number, verts: number[]): Row[] => [
    [0, "MLINE"], [8, "Walls"], [62, 3], [340, "1A"], [2, "ARCS"], [40, 1], [70, 0], [71, flags], [72, verts.length], [73, 4],
    ...verts.flatMap(vertex),
  ];
  const style: Row[] = [
    [0, "SECTION"], [2, "OBJECTS"],
    [0, "MLINESTYLE"], [5, "1A"], [330, "0"], [100, "AcDbMlineStyle"], [2, "ARCS"], [70, 1075], [3, ""], [62, 4], [51, 90], [52, 90], [71, 4],
    [49, 3], [62, 1], [6, "BYLAYER"],
    [49, 1], [62, 256], [6, "BYLAYER"],
    [49, -1], [62, 256], [6, "BYLAYER"],
    [49, -3], [62, 5], [6, "BYLAYER"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
  ];
  const d = parseDxf(dxfRows([...style, ...mline(0, [0, 10, 20]), [0, "ENDSEC"], [0, "EOF"]]));
  const parts = d.entities.filter((e) => e.type === "MLINE");
  const shapes = parts.map((e) => e.shape);
  const elements = parts.filter((e) => e.shape.kind === "polyline" && e.shape.points.length === 3);
  check(elements.length === 4, `a multiline draws its four elements as polylines through its three vertices (${elements.length})`);
  const colourOf = (off: number): number | undefined => elements.find((e) => e.shape.kind === "polyline" && e.shape.points.every((p) => near(p.y, off)))?.style.color;
  check(colourOf(3) === aciColor(1) && colourOf(-3) === aciColor(5), "an element with its own index colour (1 and 5) draws in it");
  check(colourOf(1) === aciColor(3) && colourOf(-1) === aciColor(3), "an element by layer (256) draws in the multiline's own colour (3)");
  const fills = parts.filter((e) => e.shape.kind === "fill");
  check(fills.length === 1 && fills[0].style.color === aciColor(4), "the fill is one area in the style's fill colour (4)");
  const ring = fills[0]?.shape.kind === "fill" ? fills[0].shape.rings[0] : [];
  check(ring.length === 6 && ring.some((p) => near(p.x, 0) && near(p.y, -3)) && ring.some((p) => near(p.x, 20) && near(p.y, 3)), "the fill runs between the outermost elements, out along one and back along the other");
  // the two-point polylines at the vertex x: the joints and the square cap
  const at = (x: number): (readonly Pt[])[] => shapes.flatMap((s) => (s.kind === "polyline" && s.points.length === 2 && s.points.every((p) => near(p.x, x)) ? [s.points] : []));
  check(at(10).length === 1 && near(at(10)[0][0].y, -3) && near(at(10)[0][1].y, 3), "a joint at the middle vertex is a line between the outermost elements");
  check(at(0).length === 1, "a square cap at the start is one line across the outermost elements, and no joint at the end");
  const arcs = shapes.filter((s) => s.kind === "polyline" && s.points.length > 3);
  const minX = Math.min(...arcs.flatMap((s) => (s.kind === "polyline" ? s.points.map((p) => p.x) : [])));
  const maxX = Math.max(...arcs.flatMap((s) => (s.kind === "polyline" ? s.points.map((p) => p.x) : [])));
  check(near(minX, -1, 1e-6) && near(maxX, 23, 1e-6), `the inner arc at the start bulges out to x -1 and the round end cap to x 23 (${minX.toFixed(3)}, ${maxX.toFixed(3)})`);
  check(parts.length === 9 && parts.every((e) => e.type === "MLINE"), `the parts are four elements, the fill, a joint, the square, the inner arc and the round cap (${parts.length})`);

  // a closed multiline has no caps: a joint at every vertex, and a fill of two loops
  const closed = parseDxf(dxfRows([...style, ...mline(2, [0, 10, 20]), [0, "ENDSEC"], [0, "EOF"]]));
  const cparts = closed.entities.filter((e) => e.type === "MLINE");
  check(cparts.length === 4 + 1 + 3 && cparts.some((e) => e.shape.kind === "fill" && e.shape.rings.length === 2), `a closed multiline has its four elements, its fill of two loops and a joint at each of its three vertices (${cparts.length})`);
  check(cparts.filter((e) => e.shape.kind === "polyline" && e.shape.points.length === 2).length === 3, "a closed multiline draws no cap: its only two-point lines are the three joints");

  // six elements with inner arcs at the start (flag 32 alone): the arcs nest, joining the second and fifth elements and
  // the third and fourth (AutoCAD's help), so two half-circles of radius 3 and 1, not three of radius 1 side by side
  const six = [5, 3, 1, -1, -3, -5];
  const sixVertex = (x: number): Row[] => [[11, x], [21, 0], [31, 0], [12, 1], [22, 0], [32, 0], [13, 0], [23, 1], [33, 0], ...six.flatMap(element)];
  const sixStyle: Row[] = [
    [0, "SECTION"], [2, "OBJECTS"],
    [0, "MLINESTYLE"], [5, "1B"], [330, "0"], [100, "AcDbMlineStyle"], [2, "SIX"], [70, 32], [3, ""], [62, 256], [51, 90], [52, 90], [71, 6],
    ...six.flatMap((o): Row[] => [[49, o], [62, 256], [6, "BYLAYER"]]),
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "MLINE"], [8, "Walls"], [340, "1B"], [2, "SIX"], [40, 1], [70, 0], [71, 0], [72, 2], [73, 6], ...[0, 10].flatMap(sixVertex),
    [0, "ENDSEC"], [0, "EOF"],
  ];
  const sixArcs = parseDxf(dxfRows(sixStyle)).entities.filter((e) => e.type === "MLINE" && e.shape.kind === "polyline" && e.shape.points.length > 3);
  const spans = sixArcs.map((e) => (e.shape.kind === "polyline" ? Math.max(...e.shape.points.map((p) => p.y)) - Math.min(...e.shape.points.map((p) => p.y)) : 0)).sort((a, b) => a - b);
  check(sixArcs.length === 2 && near(spans[0], 2) && near(spans[1], 6), `six elements: two nested inner arcs at the start, 2 and 6 across (${spans.map((v) => v.toFixed(3)).join(", ")})`);
}

// ---- polyline widths: a constant width is the pen weight, per-vertex widths are read and not drawn -----

{
  const lw = parseDxf(dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LWPOLYLINE"], [8, "0"], [90, "2"], [70, "0"], [43, "0.5"], [40, "0.2"], [41, "0.4"], [10, "0"], [20, "0"], [10, "5"], [20, "0"],
    [0, "LWPOLYLINE"], [8, "0"], [90, "2"], [70, "0"], [43, "0.5"], [370, "25"], [10, "0"], [20, "0"], [10, "5"], [20, "0"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const [plain, own] = lw.entities.filter((e) => e.type === "LWPOLYLINE");
  // 0.5 is wider than the 0.25 mm pen threshold, so the constant width is a band 0.5 wide either side of the line's 5 units
  const band = plain?.shape.kind === "fill" ? plain.shape.rings[0] : [];
  check(band.length === 4 && Math.min(...band.map((p) => p.y)) === -0.25 && Math.max(...band.map((p) => p.y)) === 0.25 && Math.max(...band.map((p) => p.x)) === 5,
    `a constant width of 0.5 (wider than a 0.25 mm pen) is a band 0.5 wide along the polyline (${JSON.stringify(band)})`);
  check(own?.style.weight === 0.25 && own.shape.kind === "polyline", "a polyline's own weight (370, 25) beats its constant width: it stays a line at that weight");
  // a constant width at or below 0.25 mm stays a pen weight
  const thin = parseDxf(dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LWPOLYLINE"], [8, "0"], [90, "2"], [70, "0"], [43, "0.2"], [10, "0"], [20, "0"], [10, "5"], [20, "0"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  check(thin.entities[0]?.shape.kind === "polyline" && thin.entities[0].style.weight === 0.2, "a constant width of 0.2 (at most 0.25 mm) stays a pen weight of 0.2");
  // a mitred corner: an L of two 10 unit segments, 2 wide, joins at the outer and inner corners' mitre points (9,1) and (11,-1)
  const el = parseDxf(dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LWPOLYLINE"], [8, "0"], [90, "3"], [70, "0"], [43, "2"], [10, "0"], [20, "0"], [10, "10"], [20, "0"], [10, "10"], [20, "10"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const elRing = el.entities[0]?.shape.kind === "fill" ? el.entities[0].shape.rings[0] : [];
  check(elRing.length === 6 && elRing.some((p) => near(p.x, 9) && near(p.y, 1)) && elRing.some((p) => near(p.x, 11) && near(p.y, -1)),
    `a band's corners are mitred: the L of two segments joins at (9, 1) inside and (11, -1) outside (${JSON.stringify(elRing)})`);
  // a closed square 2 wide is two rings: the outer edge (12 square) and the inner one (8 square) that the fill leaves open
  const sq = parseDxf(dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LWPOLYLINE"], [8, "0"], [90, "4"], [70, "1"], [43, "2"], [10, "0"], [20, "0"], [10, "10"], [20, "0"], [10, "10"], [20, "10"], [10, "0"], [20, "10"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const rings = sq.entities[0]?.shape.kind === "fill" ? sq.entities[0].shape.rings : [];
  const span = (r: readonly Pt[]): number => Math.max(...r.map((p) => p.x)) - Math.min(...r.map((p) => p.x));
  check(rings.length === 2 && rings.map(span).sort((a, b) => a - b).join() === "8,12", `a closed band is an outer and an inner ring, 12 and 8 across (${rings.map(span).join(", ")})`);
}

// ---- tapered polylines: a segment with a vertex width (40, 41) is a filled outline, the rest stay lines ----

{
  // one tapered segment: start width 2 at (0,0), end width 0.5 at (10,0): edges 1 and 0.25 either side of the line
  const d = parseDxf(drawingOf([
    [0, "LWPOLYLINE"], [8, "0"], [90, "2"], [70, "0"], [10, "0"], [20, "0"], [40, "2"], [41, "0.5"], [10, "10"], [20, "0"],
  ]));
  const [fill] = d.entities.map((e) => e.shape);
  const ring = fill?.kind === "fill" ? fill.rings[0] : [];
  const ends = (p: Pt, x: number, y: number): boolean => near(p.x, x) && near(p.y, y);
  check(d.entities.length === 1 && fill?.kind === "fill" && ring.length === 4, `a tapered LWPOLYLINE segment is one filled outline of four corners (${d.entities.length} entity)`);
  check(ring.length === 4 && ends(ring[0], 0, 1) && ends(ring[1], 10, 0.25) && ends(ring[2], 10, -0.25) && ends(ring[3], 0, -1), `its edges are half the start and end widths either side of the line (${JSON.stringify(ring)})`);
  // a mixed polyline: the tapered first segment is an outline, the plain second one is a line of the pen weight
  const mixed = parseDxf(drawingOf([
    [0, "LWPOLYLINE"], [8, "0"], [90, "3"], [70, "0"], [43, "0.5"], [10, "0"], [20, "0"], [40, "1"], [41, "1"], [10, "10"], [20, "0"], [10, "10"], [20, "10"],
  ]));
  const kinds = mixed.entities.map((e) => e.shape.kind);
  check(kinds.length === 2 && kinds[0] === "fill" && kinds[1] === "polyline", `a mixed polyline is an outline and a line (${kinds.join(", ")})`);
  check(mixed.entities[1]?.style.weight === 0.5, "the plain part keeps the constant width as its pen weight, where the file's vertices give widths of their own");
  // a 2D POLYLINE takes its vertices' widths, and its header's default when a vertex has none
  const poly = parseDxf(drawingOf([
    [0, "POLYLINE"], [8, "0"], [66, "1"], [70, "0"], [40, "0.6"], [41, "0.6"],
    [0, "VERTEX"], [8, "0"], [10, "0"], [20, "0"], [0, "VERTEX"], [8, "0"], [10, "4"], [20, "0"], [41, "0"], [0, "SEQEND"],
  ]));
  const polyKinds = poly.entities.map((e) => e.shape.kind);
  // its one segment is 0.6 wide at both ends (the header's default), the same all along: a polyline at that pen weight, as group 43's
  check(polyKinds.length === 1 && polyKinds[0] === "fill", `a 2D POLYLINE with the header's 0.6 width all along (wider than 0.25 mm) is a band (${polyKinds.join(", ")})`);
  const polyTaper = parseDxf(drawingOf([
    [0, "POLYLINE"], [8, "0"], [66, "1"], [70, "0"], [40, "0.6"], [41, "0.6"],
    [0, "VERTEX"], [8, "0"], [10, "0"], [20, "0"], [41, "0.2"], [0, "VERTEX"], [8, "0"], [10, "4"], [20, "0"], [0, "SEQEND"],
  ]));
  check(polyTaper.entities.map((e) => e.shape.kind).join(",") === "fill", "a 2D POLYLINE vertex's own end width (0.2) over the header's 0.6 tapers it: an outline");
  // an arc segment's outline follows the arc: more than the two end points on each edge
  const arc = parseDxf(drawingOf([
    [0, "LWPOLYLINE"], [8, "0"], [90, "2"], [70, "0"], [10, "0"], [20, "0"], [40, "1"], [41, "0.5"], [42, "1"], [10, "10"], [20, "0"],
  ]));
  const arcFill = arc.entities[0]?.shape;
  check(arcFill?.kind === "fill" && arcFill.rings[0].length > 40, "a tapered arc segment's outline follows the arc (many points on its edges)");
}

// ---- IMAGE: its picture when the file is given beside the drawing, its outline and the file name when not

{
  const image = (clip: [number, number][] = []): [number, string][] => [
    [0, "IMAGE"], [8, "0"], [340, "A1"], [10, "0"], [20, "0"], [11, "1"], [21, "0"], [12, "0"], [22, "1"],
    [13, "4"], [23, "2"], [70, "1"],
    ...(clip.length ? clip.flatMap(([x, y]): [number, string][] => [[14, String(x)], [24, String(y)]]) : []),
  ];
  const doc = (...entities: [number, string][]): string => dxf([
    [0, "SECTION"], [2, "ENTITIES"], ...entities, [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"], [0, "IMAGEDEF"], [5, "A1"], [1, "photo.png"], [0, "ENDSEC"], [0, "EOF"],
  ].map(([c, v]) => [c, v] as [number, string]));
  const bytes = Uint8Array.from([137, 80, 78, 71]);

  // no picture file given: the outline (its four corners, 4 by 2 pixels at a unit each) and the name, counted
  const bare = parseDxf(doc(...image()));
  const outline = bare.entities.find((e) => e.type === "IMAGE")?.shape;
  check(outline?.kind === "polyline" && outline.closed && outline.points.length === 4 && near(outline.points[2].x, 4) && near(outline.points[2].y, 2), "an IMAGE with no picture file is drawn as its outline, 4 by 2 pixels");
  check(bare.skipped.IMAGE === 1 && bare.missingImages?.length === 1 && bare.missingImages[0] === "photo.png", "the IMAGE is counted as skipped and its file name, photo.png, is listed as missing");

  // the file given beside the drawing, found by its base name whatever folder the drawing names
  const given = parseDxf(doc(...image()), new Map(), new Map([["PHOTO.PNG", bytes]]));
  const pic = given.entities.find((e) => e.type === "IMAGE")?.shape;
  check(pic?.kind === "picture" && pic.file === "photo.png" && pic.bytes === bytes && pic.corners.length === 4 && near(pic.corners[1].x, 4), "an IMAGE whose file is given comes in as a picture on its rectangle");
  check(given.skipped.IMAGE === undefined && (given.missingImages?.length ?? 0) === 0, "a given picture is not counted as skipped or missing");

  // a clip boundary (a triangle in pixels) comes with the picture, for the import to cut it
  const clipped = parseDxf(doc(...image([[0, 0], [4, 0], [0, 2]])), new Map(), new Map([["PHOTO.PNG", bytes]]));
  const cut = clipped.entities.find((e) => e.type === "IMAGE")?.shape;
  check(cut?.kind === "picture" && cut.clip !== null && cut.clip.length === 3, "a picture's clip boundary comes with it, three points");
  // a boundary in pixels from the top-left pixel's centre: (-0.5, -0.5) to (1.5, 0.5) is the top-left 2 by 1 pixels
  const corner = parseDxf(doc(...image([[-0.5, -0.5], [1.5, 0.5]])), new Map(), new Map([["PHOTO.PNG", bytes]]));
  const cc = corner.entities.find((e) => e.type === "IMAGE")?.shape;
  const ccClip = cc?.kind === "picture" ? cc.clip : null;
  check(!!ccClip && ccClip.length === 4 && near(Math.min(...ccClip.map((p) => p.x)), 0) && near(Math.max(...ccClip.map((p) => p.x)), 2) && near(Math.min(...ccClip.map((p) => p.y)), 1) && near(Math.max(...ccClip.map((p) => p.y)), 2),
    `a two-point clip is the picture's top-left 2 by 1 pixels (${JSON.stringify(ccClip)})`);
  // the boundary AutoCAD writes for an unclipped picture, the whole of it, is no clip; clipping off (280 0) is none either
  const full = parseDxf(doc(...image([[-0.5, -0.5], [3.5, 1.5]])), new Map(), new Map([["PHOTO.PNG", bytes]]));
  const off = parseDxf(doc(...image([[0, 0], [4, 0], [0, 2]]), [280, "0"]), new Map(), new Map([["PHOTO.PNG", bytes]]));
  const fullPic = full.entities.find((e) => e.type === "IMAGE")?.shape;
  const offPic = off.entities.find((e) => e.type === "IMAGE")?.shape;
  check(fullPic?.kind === "picture" && fullPic.clip === null && offPic?.kind === "picture" && offPic.clip === null, "a boundary round the whole picture, or clipping off, is no clip");

  // the display fields: brightness (281), contrast (282), fade (283), clip mode 290 and the transparency bit (70 bit 8).
  // The inverted clip (290 = 1) keeps its boundary; brightness, contrast and transparency are read onto the shape.
  const shown = (clip: [number, number][], extra: [number, string][], flags: string): DxfShape | undefined =>
    parseDxf(doc(...image(clip).map(([c, v]): [number, string] => (c === 70 ? [70, flags] : [c, v])), ...extra), new Map(), new Map([["PHOTO.PNG", bytes]])).entities.find((e) => e.type === "IMAGE")?.shape;
  const tri: [number, number][] = [[0, 0], [4, 0], [0, 2]];
  const inv = shown(tri, [[290, "1"], [281, "75"], [282, "30"], [283, "40"]], "9");
  check(inv?.kind === "picture" && inv.inverted === true && inv.fade === 40 && inv.brightness === 75 && inv.contrast === 30 && inv.transparent === true && inv.clip?.length === 3,
    `an IMAGE with 290 1, 281 75, 282 30, 283 40 and 70 bit 8 reads inverted, fade 40, brightness 75, contrast 30, transparent (${inv?.kind === "picture" ? JSON.stringify([inv.inverted, inv.fade, inv.brightness, inv.contrast, inv.transparent]) : "no picture"})`);
  const plain = shown(tri, [], "1");
  check(plain?.kind === "picture" && plain.inverted === false && plain.fade === 0 && plain.brightness === 50 && plain.contrast === 50 && plain.transparent === false,
    "an IMAGE with none of the display groups reads the defaults: not inverted, fade 0, brightness and contrast 50, not transparent");
  const wholeInv = shown([[-0.5, -0.5], [3.5, 1.5]], [[290, "1"]], "1");
  check(wholeInv?.kind === "picture" && wholeInv.inverted === true && wholeInv.clip?.length === 4, "an inverted clip round the whole picture is kept, so it hides all of it");
}

// ---- PDF underlays: the clip outline drawn, its file name kept, the page not drawn; live sections as lines ----

{
  const underlay = (clipping: string, rotation = "90"): [number, string][] => [
    [0, "PDFUNDERLAY"], [8, "0"], [340, "275"], [10, "10"], [20, "20"], [30, "0"], [41, "2"], [42, "3"], [43, "1"],
    [50, rotation], [280, clipping], [281, "50"], [282, "0"],
    [11, "0"], [21, "0"], [11, "4"], [21, "0"], [11, "4"], [21, "1"], [11, "0"], [21, "1"],
  ];
  const pdfDoc = (...entities: [number, string][]): string => dxf([
    [0, "SECTION"], [2, "ENTITIES"], ...entities, [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"], [0, "PDFDEFINITION"], [5, "275"], [1, "plan.pdf"], [2, "1"], [0, "ENDSEC"], [0, "EOF"],
  ].map(([c, v]) => [c, v] as [number, string]));

  // clipping on (280 bit 1): the clip boundary, scaled 2 by 3 and turned a quarter about (10, 20): (10, 20), (10, 28), (7, 28), (7, 20)
  const on = parseDxf(pdfDoc(...underlay("1")));
  const outline = on.entities.find((e) => e.type === "PDFUNDERLAY")?.shape;
  check(outline?.kind === "polyline" && outline.closed && outline.points.length === 4
    && near(outline.points[1].x, 10) && near(outline.points[1].y, 28) && near(outline.points[2].x, 7) && near(outline.points[2].y, 28),
  "a PDF underlay with clipping on is drawn as its clip outline, scaled and turned about its insertion point");
  check(on.skipped.PDFUNDERLAY === 1 && on.underlays?.length === 1 && on.underlays[0] === "plan.pdf",
    "the PDF underlay is counted as skipped and its file name, plan.pdf, is kept");

  // clipping off (280 bit 1 clear): the page's size is not in the file, so no outline; the name is still kept
  const off = parseDxf(pdfDoc(...underlay("0")));
  check(!off.entities.some((e) => e.type === "PDFUNDERLAY") && off.skipped.PDFUNDERLAY === 1 && off.underlays?.[0] === "plan.pdf",
    "a PDF underlay with clipping off draws nothing and keeps its file name");

  // a DWF and a DGN underlay are read the same way: the clip outline of the one with clipping on, and both files kept
  // from their definitions' groups 1 (the file); the DGN one has clipping off, so it draws nothing
  const sheets = parseDxf(dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "DWFUNDERLAY"], [8, "0"], [340, "276"], [10, "0"], [20, "0"], [30, "0"], [41, "1"], [42, "1"], [43, "1"], [50, "0"], [280, "1"], [281, "50"], [282, "0"],
    [11, "0"], [21, "0"], [11, "2"], [21, "0"], [11, "2"], [21, "2"],
    [0, "DGNUNDERLAY"], [8, "0"], [340, "277"], [10, "0"], [20, "0"], [30, "0"], [41, "1"], [42, "1"], [43, "1"], [50, "0"], [280, "0"], [281, "50"], [282, "0"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"], [0, "DWFDEFINITION"], [5, "276"], [1, "plan.dwf"], [2, "Sheet 2"], [0, "DGNDEFINITION"], [5, "277"], [1, "model.dgn"], [2, "Default"], [0, "ENDSEC"], [0, "EOF"],
  ].map(([c, v]) => [c, v] as [number, string])));
  const sheetOutline = sheets.entities.find((e) => e.type === "DWFUNDERLAY")?.shape;
  check(sheetOutline?.kind === "polyline" && sheetOutline.closed && sheetOutline.points.length === 3
    && sheets.skipped.DWFUNDERLAY === 1 && sheets.skipped.DGNUNDERLAY === 1 && !sheets.entities.some((e) => e.type === "DGNUNDERLAY"),
  "a DWF underlay with clipping on is drawn as its clip outline; a DGN one with clipping off draws nothing; both are counted as skipped");
  check(sheets.underlays?.length === 2 && sheets.underlays.includes("plan.dwf") && sheets.underlays.includes("model.dgn"),
  "a DWF and a DGN underlay keep their definitions' file names, plan.dwf and model.dgn");

  // a SECTIONOBJECT: its two boundary points as a line on a class named Section
  const section = parseDxf(dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "SECTIONOBJECT"], [8, "0"], [62, "9"], [11, "0"], [21, "0"], [31, "0"], [11, "10"], [21, "5"], [31, "0"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const cut = section.entities.find((e) => e.type === "SECTIONOBJECT");
  check(cut?.layer === "Section" && cut.shape.kind === "polyline" && cut.shape.points.length === 2 && cut.shape.closed === false,
    "a SECTIONOBJECT's boundary comes in as a line on the Section class");
  check(section.skipped.SECTIONOBJECT === undefined, "a SECTIONOBJECT with its boundary is not counted as skipped");
}

// ---- binary DXF: the same drawing as bytes (one-byte or two-byte group codes) reads as its ASCII twin ---

/**
 * A binary DXF file from pairs, typed by group code as AutoCAD types them: 16-bit, 32-bit and 64-bit
 * integers, 8-byte doubles, a flag byte, a length byte and chunk for 310 to 319, and otherwise a string
 * ending in a zero byte. Release 12 (`r12`) writes one-byte group codes, with 255 then two bytes for a code
 * past 254; later releases write two bytes. Written here from the reference's type table, which is the
 * one the reader follows, so the twin check below proves the two agree on the same drawing.
 */
function binaryDxf(pairs: readonly (readonly [number, string])[], r12: boolean, encoding: BufferEncoding = "utf8"): Uint8Array {
  const parts: Buffer[] = [Buffer.from("AutoCAD Binary DXF\r\n\x1a\0", "latin1")];
  for (const [code, value] of pairs) {
    const head = r12 && code < 255 ? Buffer.from([code]) : r12 ? Buffer.from([255, code & 0xff, code >> 8]) : Buffer.from([code & 0xff, code >> 8]);
    parts.push(head);
    if ((code >= 310 && code <= 319) || code === 1004) {
      const bytes = Buffer.from(value, "hex");
      parts.push(Buffer.from([bytes.length]), bytes);
    } else if ((code >= 60 && code < 80) || (code >= 170 && code < 180) || (code >= 270 && code < 290) || (code >= 370 && code < 390) || (code >= 400 && code < 410) || (code >= 1060 && code < 1071)) {
      const b = Buffer.alloc(2);
      b.writeInt16LE(Number(value));
      parts.push(b);
    } else if ((code >= 90 && code < 100) || (code >= 420 && code < 460) || code === 1071) {
      const b = Buffer.alloc(4);
      b.writeInt32LE(Number(value));
      parts.push(b);
    } else if (code >= 160 && code < 170) {
      const b = Buffer.alloc(8);
      b.writeBigInt64LE(BigInt(value));
      parts.push(b);
    } else if ((code >= 10 && code < 60) || (code >= 110 && code < 150) || (code >= 210 && code < 240) || (code >= 460 && code < 470) || (code >= 1010 && code < 1060)) {
      const b = Buffer.alloc(8);
      b.writeDoubleLE(Number(value));
      parts.push(b);
    } else if (code >= 290 && code < 300) {
      parts.push(Buffer.from([Number(value)]));
    } else {
      parts.push(Buffer.from(value, encoding), Buffer.from([0]));
    }
  }
  return new Uint8Array(Buffer.concat(parts));
}

/** A drawing's pairs: a header with its version, the entities of the test drawing, and EOF. */
function drawingPairs(version: string, entities: (readonly [number, string])[]): (readonly [number, string])[] {
  return [
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, version], [9, "$INSUNITS"], [70, "4"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "TABLES"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"], [0, "BLOCK"], [8, "0"], [2, "DOT"], [10, "0"], [20, "0"], [30, "0"], [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "2"], [21, "0"], [0, "ENDBLK"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"], ...entities, [0, "ENDSEC"],
    [0, "EOF"],
  ];
}

/** Entities that use the codes each release's binary types differently: doubles, integers, flags, strings, an app code past 254. */
const TWIN_ENTITIES: (readonly [number, string])[] = [
  [0, "LINE"], [8, "0"], [62, "1"], [10, "0.1"], [20, "0.30000000000000004"], [30, "0"], [11, "100.5"], [21, "-7.25"], [31, "0"],
  [0, "CIRCLE"], [8, "Walls"], [62, "3"], [10, "10"], [20, "20"], [30, "0"], [40, "5"],
  [0, "TEXT"], [8, "Walls"], [10, "1"], [20, "2"], [40, "2.5"], [1, "caf\u00e9 %%c5"], [50, "0"], [72, "1"], [11, "1"], [21, "2"],
  [0, "LWPOLYLINE"], [8, "0"], [90, "3"], [70, "1"], [10, "0"], [20, "0"], [10, "4"], [20, "0"], [42, "0.5"], [10, "4"], [20, "3"],
  [0, "INSERT"], [8, "0"], [2, "DOT"], [10, "50"], [20, "50"], [41, "2"], [42, "2"], [43, "1"], [50, "30"], [70, "2"], [71, "2"], [44, "10"], [45, "10"],
  [0, "POINT"], [8, "0"], [10, "3"], [20, "4"], [30, "2.5"],
  [0, "LINE"], [8, "0"], [10, "1"], [20, "1"], [11, "1"], [21, "1"], [1001, "APPNAME"],
];

/** The same drawing read from its ASCII text, and from its binary bytes in each release's form. */
function twinCheck(version: string, r12: boolean, encoding: BufferEncoding, what: string): void {
  const pairs = drawingPairs(version, TWIN_ENTITIES);
  const ascii = parseDxf(dxf(pairs));
  const bytes = binaryDxf(pairs, r12, encoding);
  check(isBinaryDxf(bytes), `${what}: the bytes start with the binary sentinel`);
  const binary = parseDxf(bytes);
  check(binary.entities.length === ascii.entities.length && binary.entities.length > 0, `${what}: ${binary.entities.length} entities read, as the ASCII twin has ${ascii.entities.length}`);
  check(JSON.stringify(binary.entities) === JSON.stringify(ascii.entities), `${what}: entities, colours, heights and text the same as the ASCII twin`);
  check(JSON.stringify(binary.skipped) === JSON.stringify(ascii.skipped), `${what}: the same entities skipped`);
  const line = binary.entities.find((e) => e.type === "LINE");
  check(line?.shape.kind === "line" && line.shape.b.x === 100.5 && line.shape.a.y === 0.30000000000000004, `${what}: a double comes back exact (0.30000000000000004)`);
  const text = binary.entities.find((e) => e.type === "TEXT");
  check(text?.shape.kind === "text" && text.shape.text.startsWith("café"), `${what}: a string's non-ASCII text is decoded (${text?.shape.kind === "text" ? JSON.stringify(text.shape.text) : "no text"})`);
}

twinCheck("AC1009", true, "latin1", "binary R12 (one-byte codes, 255 escape, Windows-1252 text) reads as its ASCII twin");
twinCheck("AC1015", false, "latin1", "binary R2000 (two-byte codes, Windows-1252 text, as before AC1021) reads as its ASCII twin");
twinCheck("AC1032", false, "utf8", "binary R2018 (two-byte codes, UTF-8 text) reads as its ASCII twin");

// the same binary bytes given as Windows-1252 pieces (the app's way when a file is not UTF-8) read as the bytes do
{
  const bytes = binaryDxf(drawingPairs("AC1032", TWIN_ENTITIES), false);
  const pieces: string[] = [];
  for (let i = 0; i < bytes.length; i += 97) pieces.push(new TextDecoder("windows-1252").decode(bytes.subarray(i, i + 97)));
  check(JSON.stringify(parseDxf(pieces).entities) === JSON.stringify(parseDxf(bytes).entities), "binary bytes given as Windows-1252 pieces, cut anywhere, read the same as the bytes");
}

// a binary file stops at its EOF, and a file cut in the middle of a value is refused, not read past its end
{
  const bytes = binaryDxf(drawingPairs("AC1032", TWIN_ENTITIES), false);
  const withJunk = new Uint8Array([...bytes, 0x00, 0x05, 0x01, 0x02]);
  check(parseDxf(withJunk).entities.length === parseDxf(bytes).entities.length, "bytes after the binary file's EOF are not read");
  let refused = "";
  try {
    parseDxf(bytes.subarray(0, bytes.length - 3));
  } catch (e) {
    refused = e instanceof Error ? e.message : String(e);
  }
  check(refused.includes("damaged") || refused.includes("ends"), `a binary file cut in the middle of a value is refused (${refused.slice(0, 70)})`);
}

// the data after the sentinel is needed: a bare sentinel is not a drawing
{
  let msg = "";
  try {
    parseDxf(new Uint8Array(Buffer.from("AutoCAD Binary DXF\r\n\x1a\0", "latin1")));
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }
  check(msg.includes("no SECTION"), "a binary file with no SECTION is refused as not a DXF drawing");
}

// ---- gradient HATCH (450 = 1): its colours, its name and its map, laid as a Rodeo gradient --------------------

{
  // a 100 by 100 square with a gradient group after its loop: 453 colours, 463 0 then 1 with each colour as 421 (true
  // colours: red 0xff0000, blue 0x0000ff); the loop's box is 0 0 to 100 100 in the drawing's units (here mm)
  const square: [number, string][] = [
    [0, "HATCH"], [8, "0"], [2, "SOLID"], [70, "0"], [71, "0"], [91, "1"],
    [92, "7"], [72, "0"], [73, "1"], [93, "4"], [10, "0"], [20, "0"], [10, "100"], [20, "0"], [10, "100"], [20, "100"], [10, "0"], [20, "100"],
  ];
  const grad = (name: string, twoColours = true, angle = "0"): [number, string][] => [
    ...square, [450, "1"], [451, "0"], [460, angle], [461, "0"], [452, "0"], [462, "0"], [453, twoColours ? "2" : "1"],
    [463, "0"], [421, "16711680"], ...(twoColours ? ([[463, "1"], [421, "255"]] as [number, string][]) : []), [470, name],
  ];
  const hatchOf = (pairs: [number, string][]): DxfEntity | undefined => parseDxf(drawingOf(pairs)).entities.find((e) => e.type === "HATCH");

  const lin = hatchOf(grad("LINEAR"));
  const g = lin?.style.gradient;
  check(lin?.shape.kind === "fill" && lin.style.color === 0xff0000 && g?.map.shape === 1 && g.stops[0].color === "#ff0000" && g.stops[1].color === "#0000ff", `a LINEAR gradient hatch is a fill, its first colour the fallback, stops red then blue (${g ? JSON.stringify(g.stops.map((st) => st.color)) : "none"})`);
  check(g !== undefined && near(g.map.origin.x, 0) && near(g.map.origin.y, 0) && near(g.map.u.x, 100) && near(g.map.u.y, 0), `angle 0 runs across the loops from (0,0) to (100,0) (${g ? JSON.stringify(g.map.u) : "none"})`);
  const up = hatchOf(grad("LINEAR", true, String(Math.PI / 2)))?.style.gradient;
  check(up !== undefined && near(up.map.u.x, 0, 1e-6) && near(up.map.u.y, 100, 1e-6), `angle 460 = pi/2 runs up the loops, (0,0) to (0,100) (${up ? JSON.stringify(up.map.u) : "none"})`);
  const sph = hatchOf(grad("SPHERICAL"))?.style.gradient;
  check(sph !== undefined && sph.map.shape === 2 && near(sph.map.origin.x, 50) && near(sph.map.origin.y, 50) && near(sph.map.u.x, 50 + Math.hypot(50, 50)), `SPHERICAL is radial from the middle of the loops out to the farthest corner (${sph ? JSON.stringify(sph.map) : "none"})`);
  check(sph?.stops[0].color === "#0000ff" && sph.stops[1].color === "#ff0000", "SPHERICAL has colour 2 (the highlight) at the middle and colour 1 at the edge");
  const inv = hatchOf(grad("INVSPHERICAL"))?.style.gradient;
  check(inv?.stops[0].color === "#ff0000" && inv.stops[1].color === "#0000ff", "INVSPHERICAL swaps the two colours");
  const cyl = hatchOf(grad("CYLINDER"))?.style.gradient;
  check(cyl?.map.shape === 1 && cyl.stops.map((st) => `${st.color}@${st.at}`).join() === "#ff0000@0,#0000ff@0.5,#ff0000@1", `CYLINDER is a line gradient of three stops, colour 1 at both edges and colour 2 down the middle (${cyl ? JSON.stringify(cyl.stops.map((st) => st.color)) : "none"})`);
  const invCyl = hatchOf(grad("INVCYLINDER"))?.style.gradient;
  check(invCyl?.stops.map((st) => st.color).join() === "#0000ff,#ff0000,#0000ff", "INVCYLINDER has colour 1 down the middle");
  const one = hatchOf(grad("LINEAR", false));
  check(one?.style.gradient?.stops.every((st) => st.color === "#ff0000") === true, "a gradient with no second colour block runs from its first colour to itself (a solid one)");
  const tinted = hatchOf(grad("LINEAR", false).map(([c, v]) => (c === 452 ? [452, "1"] : c === 462 ? [462, "0.5"] : [c, v]) as [number, string]))?.style.gradient;
  check(tinted?.stops[1].color === "#ff8080", `a one-colour gradient (452 = 1) runs from its colour to it tinted toward white by 462 (${tinted?.stops[1].color ?? "none"})`);
  const curved = hatchOf(grad("CURVED"));
  check(curved?.style.gradient === undefined && curved?.style.color === 0xff0000, "CURVED is not laid: the first colour stands");
  const solid = hatchOf(square.map(([c, v]) => (c === 70 ? [70, "1"] : [c, v]) as [number, string]).concat(grad("LINEAR").slice(square.length)).map(([c, v]) => (c === 450 ? [450, "0"] : [c, v]) as [number, string]));
  check(solid?.shape.kind === "fill" && solid.style.gradient === undefined, "a solid HATCH (450 = 0) with a gradient group left in it is not a gradient");
  const scaled = dxfPlacements(parseDxf(drawingOf(grad("LINEAR"))), 2).find((p) => p.type === "HATCH");
  check(scaled?.style.gradient?.map.u.x === 200 && scaled.style.gradient.map.origin.x === 0, "dxfPlacements takes the map to millimetres with the geometry (file units x 2)");
}

// ---- layouts: paper spaces as sheets, with the paper's entities and viewports on the model ------------

{
  // a drawing in metres (INSUNITS 6) with a model LINE, two layouts and an empty one, a Model layout (not a sheet),
  // an orphan paper entity whose owner no layout has, and a viewport on each sheet
  const text = dxf([
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1027"], [9, "$INSUNITS"], [70, "6"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "LAYER"], [0, "LAYER"], [5, "10"], [2, "FROZEN"], [70, "0"], [62, "3"], [6, "CONTINUOUS"], [0, "ENDTAB"],
    [0, "TABLE"], [2, "BLOCK_RECORD"], [0, "BLOCK_RECORD"], [5, "1F"], [2, "*Model_Space"], [0, "BLOCK_RECORD"], [5, "1B"], [2, "*Paper_Space"], [0, "ENDTAB"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [5, "30"], [8, "WALLS"], [10, "0"], [20, "0"], [11, "10"], [21, "0"],
    [0, "LINE"], [5, "31"], [67, "1"], [330, "1B"], [8, "0"], [10, "10"], [20, "10"], [11, "287"], [21, "10"],
    [0, "TEXT"], [5, "32"], [67, "1"], [330, "1B"], [8, "0"], [10, "12"], [20, "190"], [40, "8"], [1, "TITLE"],
    [0, "VIEWPORT"], [5, "33"], [67, "1"], [330, "1B"], [8, "0"], [10, "148.5"], [20, "105"], [40, "287"], [41, "210"], [68, "1"], [69, "1"], [12, "0"], [22, "0"], [45, "210"],
    [0, "VIEWPORT"], [5, "34"], [67, "1"], [330, "1B"], [8, "0"], [10, "50"], [20, "60"], [40, "100"], [41, "50"], [68, "2"], [69, "2"], [12, "5"], [22, "3"], [45, "500"], [51, "0.5"], [331, "10"],
    [0, "LINE"], [5, "35"], [67, "1"], [330, "FF"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "1"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"],
    [0, "LAYOUT"], [5, "20"], [330, "1A"], [100, "AcDbPlotSettings"], [1, ""], [44, "297"], [45, "210"], [72, "1"], [73, "0"], [100, "AcDbLayout"], [1, "Model"], [71, "0"], [330, "1F"],
    [0, "LAYOUT"], [5, "21"], [330, "1A"], [100, "AcDbPlotSettings"], [1, ""], [44, "297"], [45, "210"], [72, "1"], [73, "0"], [100, "AcDbLayout"], [1, "Sheet A"], [71, "1"], [330, "1B"], [331, "33"],
    [0, "LAYOUT"], [5, "22"], [330, "1A"], [100, "AcDbPlotSettings"], [1, ""], [44, "297"], [45, "210"], [72, "1"], [73, "1"], [100, "AcDbLayout"], [1, "Sheet B"], [71, "2"], [330, "3E"],
    [0, "LAYOUT"], [5, "23"], [330, "1A"], [100, "AcDbPlotSettings"], [1, ""], [44, "297"], [45, "210"], [72, "1"], [73, "0"], [100, "AcDbLayout"], [1, "Sheet C"], [71, "3"], [330, "AB"],
    [0, "ENDSEC"],
    [0, "EOF"],
  ]);
  // Sheet B's block (3E) is not in the BLOCK_RECORD table above, so its name is not known: its viewports are on Sheet C's
  // block instead. The test below is about Sheet A's paper; Sheet B's and C's layouts are checked in the next block.
  const d = parseDxf(text);
  const ls = d.layouts ?? [];
  check(ls.length === 1 && ls[0].name === "Sheet A", `Model is no sheet and the empty layout is left out: sheets ${ls.map((l) => l.name).join(", ") || "none"}`);
  check(d.skipped["LAYOUT (empty)"] === 2, `two empty layouts are counted (Sheet B and C, neither owning a block: ${d.skipped["LAYOUT (empty)"]})`);
  check(d.skipped["PAPER SPACE"] === 1, "a paper entity no layout owns is counted as PAPER SPACE");
  check(d.entities.length === 1 && d.entities[0].type === "LINE" && d.skipped.VIEWPORT === undefined, "the model keeps only its own entities; paper viewports and entities are not model objects");
  const a = ls[0];
  check(a !== undefined && a.width === 297 && a.height === 210, "the sheet is 297 by 210 millimetres from 44 and 45");
  check(a.paper.entities.length === 2, `the sheet's paper holds its LINE and TEXT (${a.paper.entities.length})`);
  const line = a.paper.entities[0];
  const ln = line?.shape.kind === "line" ? line.shape : null;
  check(ln !== null && ln.a.x === 10 - 148.5 && ln.a.y === 10 - 105 && ln.b.x === 287 - 148.5, "the paper's entities are centred on the sheet (10, 10 is -138.5, -95)");
  check(a.viewports.length === 1, `one viewport on Sheet A (the paper's own id 1 is left out): ${a.viewports.length}`);
  const v = a.viewports[0];
  check(v.centre.x === 50 - 148.5 && v.centre.y === 60 - 105 && v.width === 100 && v.height === 50, "its centre and size are on the sheet, in millimetres from the centre");
  // the view centre 5, 3 is on axes turned back by the twist, half a degree
  const half = (0.5 * Math.PI) / 180;
  const looks = { x: 5000 * Math.cos(half) + 3000 * Math.sin(half), y: -5000 * Math.sin(half) + 3000 * Math.cos(half) };
  check(v.scale === 10000 && Math.abs(v.at.x - looks.x) < 1e-6 && Math.abs(v.at.y - looks.y) < 1e-6, `its scale is view height over sheet height in mm (500 m on 50 mm: 1:${v.scale}) and it looks at its model point in mm`);
  check(v.frozen.length === 1 && v.frozen[0] === "FROZEN", "the layer frozen in it (331 handle 10) is named by its layer");
  check(v.rotation === 0.5 && !v.tilted && !v.clipped && v.clip === undefined, "its drawing is turned by its twist (51), and it is neither a 3D view nor clipped");
}

{
  // a sheet's size: a layout turned a quarter (73 odd) swaps its width and height; a plot in inches (72 is 0) puts its
  // coordinates in inches while 44 and 45 stay millimetres; a non-rectangular clip (340) is flagged
  const text = dxf([
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1027"], [9, "$INSUNITS"], [70, "1"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "TABLES"], [0, "TABLE"], [2, "BLOCK_RECORD"], [0, "BLOCK_RECORD"], [5, "1B"], [2, "*Paper_Space"], [0, "ENDTAB"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [5, "31"], [67, "1"], [330, "1B"], [8, "0"], [10, "0"], [20, "0"], [11, "11"], [21, "0"],
    [0, "VIEWPORT"], [5, "34"], [67, "1"], [330, "1B"], [8, "0"], [10, "5.5"], [20, "4.25"], [40, "10"], [41, "6"], [68, "2"], [69, "2"], [12, "2"], [22, "2"], [45, "4"], [340, "3A"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"],
    [0, "LAYOUT"], [5, "21"], [330, "1A"], [100, "AcDbPlotSettings"], [1, ""], [44, "215.9"], [45, "279.4"], [72, "0"], [73, "1"], [100, "AcDbLayout"], [1, "Inches"], [71, "1"], [330, "1B"],
    [0, "ENDSEC"],
    [0, "EOF"],
  ]);
  const d = parseDxf(text);
  const sheet = d.layouts?.[0];
  check(sheet !== undefined && sheet.width === 279.4 && sheet.height === 215.9, `a plot turned a quarter lies across the paper: ${sheet?.width} by ${sheet?.height} mm`);
  const ln = sheet?.paper.entities[0]?.shape;
  // the entities stay in paper units (inches here), so the sheet's centre is 5.5 in across and the drawing scales them by 25.4 mm an inch
  check(sheet?.paper.mmPerUnit === 25.4 && ln?.kind === "line" && Math.abs(ln.b.x - 5.5) < 1e-9, `paper coordinates in inches are read in inches, 25.4 mm each (mmPerUnit ${sheet?.paper.mmPerUnit}, end ${ln?.kind === "line" ? ln.b.x : "-"})`);
  check(sheet?.viewports[0]?.clipped === true && sheet?.viewports[0]?.centre.x !== undefined && Math.abs(sheet.viewports[0].centre.x - (5.5 - 279.4 / 25.4 / 2) * 25.4) < 1e-9,
    "a non-rectangular clip is flagged, and the centre is in inches from the sheet's centre");
}

{
  // a layout that gives its limits (10, 11 after AcDbLayout): paper space's 0, 0 is the printable corner, a quarter inch in
  // from the paper's edges here, so the sheet's centre is the middle of the limits (5.25, 4 in), not half the paper
  const text = dxf([
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1027"], [9, "$INSUNITS"], [70, "1"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "TABLES"], [0, "TABLE"], [2, "BLOCK_RECORD"], [0, "BLOCK_RECORD"], [5, "1B"], [2, "*Paper_Space"], [0, "ENDTAB"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [5, "31"], [67, "1"], [330, "1B"], [8, "0"], [10, "-0.25"], [20, "-0.25"], [11, "10.75"], [21, "8.25"],
    [0, "VIEWPORT"], [5, "34"], [67, "1"], [330, "1B"], [8, "0"], [10, "5.25"], [20, "4"], [40, "10"], [41, "6"], [68, "2"], [69, "2"], [12, "2"], [22, "2"], [45, "4"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"],
    [0, "LAYOUT"], [5, "21"], [330, "1A"], [100, "AcDbPlotSettings"], [1, ""], [44, "215.9"], [45, "279.4"], [72, "0"], [73, "1"],
    [100, "AcDbLayout"], [1, "Limits"], [71, "1"], [10, "-0.25"], [20, "-0.25"], [11, "10.75"], [21, "8.25"], [330, "1B"],
    [0, "ENDSEC"],
    [0, "EOF"],
  ]);
  const sheet = parseDxf(text).layouts?.[0];
  const ln = sheet?.paper.entities[0]?.shape;
  check(ln?.kind === "line" && Math.abs(ln.a.x + 5.5) < 1e-9 && Math.abs(ln.a.y + 4.25) < 1e-9 && Math.abs(ln.b.x - 5.5) < 1e-9 && Math.abs(ln.b.y - 4.25) < 1e-9,
    `a line along the limits' corners runs corner to corner of the sheet (${ln?.kind === "line" ? `${ln.a.x}, ${ln.a.y} to ${ln.b.x}, ${ln.b.y}` : "-"})`);
  const vp = sheet?.viewports[0];
  check(vp !== undefined && Math.abs(vp.centre.x) < 1e-9 && Math.abs(vp.centre.y) < 1e-9, `a viewport at the limits' middle is at the sheet's centre (${vp?.centre.x}, ${vp?.centre.y})`);
}

{
  // a layout whose paper size is 0 by 0 (44 and 45, as cadkit writes a DGN's sheets): the sheet takes its limits' size
  const text = dxf([
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1027"], [9, "$INSUNITS"], [70, "4"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "TABLES"], [0, "TABLE"], [2, "BLOCK_RECORD"], [0, "BLOCK_RECORD"], [5, "1B"], [2, "*Paper_Space"], [0, "ENDTAB"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [5, "31"], [67, "1"], [330, "1B"], [8, "0"], [10, "0"], [20, "0"], [11, "420"], [21, "297"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"],
    [0, "LAYOUT"], [5, "21"], [330, "1A"], [100, "AcDbPlotSettings"], [1, ""], [44, "0.0"], [45, "0.0"], [72, "1"], [73, "1"],
    [100, "AcDbLayout"], [1, "Sheet"], [71, "1"], [10, "0"], [20, "0"], [11, "420"], [21, "297"], [330, "1B"],
    [0, "ENDSEC"],
    [0, "EOF"],
  ]);
  const sheet = parseDxf(text).layouts?.[0];
  check(sheet !== undefined && sheet.width === 420 && sheet.height === 297, `a layout with a 0 by 0 paper takes its limits' size, not turned: ${sheet?.width} by ${sheet?.height} mm`);
}

{
  // a layout never set up: a 0 by 0 paper in "inches", limits left where nothing is drawn. The sheet is the size of what
  // is drawn on it, in millimetres (60 units or more across is no inch sheet), with the drawing on the page
  const layout = (w: string, h: string, limits: [number, string][]): [number, string][] => [
    [0, "LAYOUT"], [5, "21"], [330, "1A"], [100, "AcDbPlotSettings"], [1, ""], [44, w], [45, h], [72, "0"], [73, "0"],
    [100, "AcDbLayout"], [1, "Sheet"], [71, "1"], ...limits, [330, "1B"],
  ];
  const file = (objects: [number, string][]) => parseDxf(dxf([
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1027"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "TABLES"], [0, "TABLE"], [2, "BLOCK_RECORD"], [0, "BLOCK_RECORD"], [5, "1B"], [2, "*Paper_Space"], [0, "ENDTAB"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [5, "31"], [67, "1"], [330, "1B"], [8, "0"], [10, "100"], [20, "-300"], [11, "500"], [21, "-100"],
    [0, "LWPOLYLINE"], [5, "32"], [67, "1"], [330, "1B"], [8, "0"], [90, "2"], [70, "0"], [10, "100"], [20, "-300"], [10, "500"], [20, "-100"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"], ...objects, [0, "ENDSEC"],
    [0, "EOF"],
  ]));
  const away = file(layout("0.0", "0.0", [[10, "500"], [20, "0"], [11, "920"], [21, "297"]])).layouts?.[0];
  const ln = away?.paper.entities[0]?.shape;
  check(away?.width === 400 && away.height === 200 && away.paper.mmPerUnit === 1 && ln?.kind === "line" && ln.a.x === -200 && ln.a.y === -100,
    `a layout with no paper set up takes the size of what is on it, in millimetres, centred (${away?.width} by ${away?.height}, ${away?.paper.mmPerUnit} mm a unit)`);
  const huge = file(layout("900000", "900000", [])).layouts?.[0];
  check(huge?.width === 400 && huge.height === 200, `a paper no sheet can be takes the size of what is on it too (${huge?.width} by ${huge?.height})`);
}

{
  // entities with nothing to draw are left out without being counted as skipped: a line of no length, a polyline whose
  // vertices are all one point, a text with no words and a pattern hatch none of whose lines cross its loop
  const d = parseDxf(dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [8, "0"], [10, "3"], [20, "4"], [11, "3"], [21, "4"],
    [0, "LWPOLYLINE"], [8, "0"], [90, "2"], [70, "0"], [10, "5"], [20, "5"], [10, "5"], [20, "5"],
    [0, "TEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2"], [1, ""],
    [0, "HATCH"], [8, "0"], [10, "0"], [20, "0"], [2, "USER"], [70, "0"], [91, "1"], [92, "3"], [72, "0"], [73, "1"], [93, "4"],
    [10, "0"], [20, "1"], [10, "5"], [20, "1"], [10, "5"], [20, "2"], [10, "0"], [20, "2"], [97, "0"],
    [75, "0"], [76, "1"], [52, "0"], [41, "1"], [78, "1"], [53, "0"], [43, "0"], [44, "0"], [45, "0"], [46, "10"], [79, "0"],
    [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "0"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  check(d.entities.length === 1 && Object.keys(d.skipped).length === 0, `nothing to draw is not counted as skipped (${d.entities.length} entities, ${JSON.stringify(d.skipped)})`);
}

{
  // an upright circle (extrusion along x) seen from above is the line it covers, and a hatch edge that goes a full turn give
  // or take rounding is a whole circle
  const d = parseDxf(dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "CIRCLE"], [8, "0"], [10, "1"], [20, "2"], [30, "0"], [40, "3"], [210, "1"], [220, "0"], [230, "0"],
    [0, "HATCH"], [8, "0"], [10, "0"], [20, "0"], [2, "SOLID"], [70, "1"], [91, "1"], [92, "1"], [93, "1"],
    [72, "2"], [10, "50"], [20, "60"], [40, "10"], [50, "-1.8145064457749362e-12"], [51, "359.99999999999824"], [73, "1"], [97, "0"], [75, "1"], [76, "1"],
    [0, "ENDSEC"], [0, "EOF"],
  ]));
  const [circle, disc] = d.entities;
  const l = circle?.shape.kind === "line" ? circle.shape : null;
  check(l !== null && Math.abs(Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) - 6) < 1e-9, `a circle seen edge-on is a line as long as it is wide (${circle?.shape.kind})`);
  check(disc?.shape.kind === "fill" && d.skipped.HATCH === undefined && d.skipped.CIRCLE === undefined, `a hatch edge a full turn give or take rounding is a circle (${disc?.shape.kind}, skipped ${JSON.stringify(d.skipped)})`);
}

{
  // blocks nested twelve deep are all expanded, and a block placed inside itself is left there, once
  const blocks: [number, string][] = [];
  for (let k = 0; k < 12; k++) blocks.push([0, "BLOCK"], [2, `N${k}`], [10, "0"], [20, "0"],
    ...(k < 11 ? ([[0, "INSERT"], [8, "0"], [2, `N${k + 1}`], [10, "1"], [20, "0"]] as [number, string][]) : ([[0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "0"]] as [number, string][])),
    [0, "ENDBLK"]);
  blocks.push([0, "BLOCK"], [2, "SELF"], [10, "0"], [20, "0"], [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "0"], [21, "1"],
    [0, "INSERT"], [8, "0"], [2, "SELF"], [10, "1"], [20, "0"], [0, "INSERT"], [8, "0"], [2, "SELF"], [10, "2"], [20, "0"], [0, "ENDBLK"]);
  const d = parseDxf(dxf([
    [0, "SECTION"], [2, "BLOCKS"], ...blocks, [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"], [0, "INSERT"], [8, "0"], [2, "N0"], [10, "0"], [20, "0"], [0, "INSERT"], [8, "0"], [2, "SELF"], [10, "0"], [20, "0"], [0, "ENDSEC"], [0, "EOF"],
  ]));
  const deep = d.entities[0]?.shape;
  check(d.entities.length === 2 && deep?.kind === "line" && deep.a.x === 11 && d.skipped.INSERT === 2, `twelve blocks deep are all expanded, a block inside itself once (${d.entities.length} lines, ${JSON.stringify(d.skipped)})`);
}

{
  // no LAYOUT objects (R12): the paper space is one sheet, "Paper space", sized by $PLIMMAX less $PLIMMIN
  const text = dxf([
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1009"], [9, "$PLIMMIN"], [10, "0"], [20, "0"], [9, "$PLIMMAX"], [10, "420"], [20, "297"], [9, "$INSUNITS"], [70, "4"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "5"], [21, "0"],
    [0, "LINE"], [8, "0"], [67, "1"], [10, "10"], [20, "10"], [11, "100"], [21, "10"],
    [0, "VIEWPORT"], [8, "0"], [67, "1"], [10, "50"], [20, "50"], [40, "80"], [41, "60"], [69, "2"], [68, "2"], [12, "0"], [22, "0"], [45, "120"],
    [0, "ENDSEC"],
    [0, "EOF"],
  ]);
  const d = parseDxf(text);
  const sheets = d.layouts ?? [];
  check(sheets.length === 1 && sheets[0].name === "Paper space" && sheets[0].width === 420 && sheets[0].height === 297,
    `without LAYOUT objects the paper space is one sheet, "Paper space", 420 by 297 from $PLIMMAX (${sheets.map((l) => `${l.name} ${l.width}x${l.height}`).join(", ")})`);
  check(sheets[0]?.paper.entities.length === 1 && sheets[0]?.viewports.length === 1, "the R12 paper space holds its LINE and its viewport, and the model keeps its own LINE");
  check(d.entities.length === 1 && d.skipped["PAPER SPACE"] === undefined, "the R12 model is the one LINE with no paper count");
}

// ---- DXF_SAMPLES: every file read and printed, one row each ------------------------------------------

// ---- HEADER variables: every $NAME read with its values (dxfHeaderVariables) ----------------------------

{
  // a built HEADER: a point (10, 20, 30), a real, an integer, text, a missing z, a name with no value, and a name
  // given twice (the first one stands)
  const text = dxf([
    [0, "SECTION"], [2, "HEADER"],
    [9, "$ACADVER"], [1, "AC1027"],
    [9, "$EXTMIN"], [10, "1.5"], [20, "-2"], [30, "3"],
    [9, "$LTSCALE"], [40, "2.5"],
    [9, "$INSUNITS"], [70, "4"],
    [9, "$TEXTSTYLE"], [7, "Standard"],
    [9, "$PLINEGEN"], [70, "0"],
    [9, "$LIMMAX"], [10, "420"], [20, "297"],
    [9, "$CLAYER"], [8, "0"],
    [9, "$DIMPOST"], [1, ""],
    [9, "$MEASUREMENT"], [70, "1"],
    [9, "$INSUNITS"], [70, "6"],
    [0, "ENDSEC"], [0, "EOF"],
  ]);
  const vars = dxfHeaderVariables(text);
  check(vars.get("ACADVER") === "AC1027", "the DXF HEADER gives $ACADVER as text, without the $");
  check(JSON.stringify(vars.get("EXTMIN")) === JSON.stringify({ x: 1.5, y: -2, z: 3 }), "a point variable is read from groups 10, 20 and 30");
  check(JSON.stringify(vars.get("LIMMAX")) === JSON.stringify({ x: 420, y: 297, z: 0 }), "a 2D point is read with z = 0");
  check(vars.get("LTSCALE") === 2.5 && vars.get("INSUNITS") === 4, "reals and integers come out as numbers, and a name given twice keeps its first value");
  check(vars.get("TEXTSTYLE") === "Standard" && vars.get("CLAYER") === "0", "a name of text (group 7 or 8) comes out as its text");
  check(vars.get("DIMPOST") === "" && vars.get("PLINEGEN") === 0 && vars.get("MEASUREMENT") === 1, "an empty text and a zero are kept");
  check(dxfHeaderVariables("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n").size === 0, "a file with no HEADER has no variables");
}

const samples = process.env.DXF_SAMPLES;
if (samples) {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir).sort()) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.dxf$/i.test(n)) files.push(p);
    }
  };
  walk(samples);
  console.log(`\n${"file".padEnd(48)} ${"ACADVER".padEnd(8)} ${"codepage".padEnd(12)} ${"read".padStart(6)} ${"skip".padStart(5)}  3D seen  sheets (viewports)`);
  let refused = 0;
  for (const path of files) {
    const bytes = new Uint8Array(readFileSync(path));
    const name = relative(samples, path).slice(0, 47);
    let text: string;
    let codepage = "-";
    // a binary file is read from its bytes; an ASCII one as text, in UTF-8 when valid, else its code page
    if (isBinaryDxf(bytes)) {
      text = "";
      codepage = "binary";
    } else {
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        codepage = dxfCodePage(bytes.subarray(0, 64 * 1024)) ?? "windows-1252";
        text = dxfTextDecoder(codepage).decode(bytes);
      }
    }
    const marker = /\$ACADVER\r?\n\s*1\r?\n\s*(\S+)/.exec(text.slice(0, 200000));
    const cp = /\$DWGCODEPAGE\r?\n\s*3\r?\n\s*(\S+)/.exec(text.slice(0, 200000));
    if (cp && codepage === "-") codepage = `${cp[1]}*`;
    try {
      const d = parseDxf(codepage === "binary" ? bytes : text);
      const skipped = Object.values(d.skipped).reduce((a, b) => a + b, 0);
      const heights = d.entities.filter((e) => zOf(e.shape) !== undefined).length;
      const threeD = d.meshes.length + d.solids.length + heights;
      const sheets = d.layouts ?? [];
      const vps = sheets.reduce((n, l) => n + l.viewports.length, 0);
      console.log(`${name.padEnd(48)} ${(marker?.[1] ?? "-").padEnd(8)} ${codepage.padEnd(12)} ${String(d.entities.length).padStart(6)} ${String(skipped).padStart(5)}  ${threeD} (${d.meshes.length} meshes, ${d.solids.length} solids, ${heights} with heights)  ${sheets.length} (${vps})`);
    } catch (e) {
      refused++;
      console.log(`${name.padEnd(48)} ${(marker?.[1] ?? "-").padEnd(8)} ${codepage.padEnd(12)} refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.log(`${files.length} files, ${refused} refused`);
}

// ---- an object system's elevation moves a tilted entity in plan ----
{
  // extrusion (0, 0.6, 0.8): Ax = (-1, 0, 0) and Ay = (0, -0.8, 0.6) by the arbitrary axis rule, so the OCS point
  // (5, 2, 3) is 5·Ax + 2·Ay + 3·N = (-5, 0.2, 3.6) in the world, (-5, 0.2) in plan; without the elevation it was (-5, -1.6)
  const tilted = parseDxf(dxf([[0, "SECTION"], [2, "ENTITIES"],
    [0, "CIRCLE"], [8, "0"], [10, "5"], [20, "2"], [30, "3"], [40, "1"], [210, "0"], [220, "0.6"], [230, "0.8"],
    [0, "LWPOLYLINE"], [8, "0"], [90, "2"], [70, "0"], [38, "3"], [10, "5"], [20, "2"], [10, "6"], [20, "2"], [210, "0"], [220, "0.6"], [230, "0.8"],
    [0, "CIRCLE"], [8, "0"], [10, "5"], [20, "2"], [30, "3"], [40, "1"], [210, "0"], [220, "0"], [230, "-1"],
    [0, "ENDSEC"], [0, "EOF"]]));
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;
  const [circle, poly, mirrored] = tilted.entities.map((e) => e.shape);
  check(circle?.kind === "arc" && near(circle.center.x, -5) && near(circle.center.y, 0.2), `a tilted circle's centre takes its elevation along the extrusion: (-5, 0.2) in plan (got ${circle?.kind === "arc" ? JSON.stringify(circle.center) : circle?.kind})`);
  check(poly?.kind === "polyline" && near(poly.points[0].x, -5) && near(poly.points[0].y, 0.2), "a tilted LWPOLYLINE takes its elevation (38) the same way");
  check(mirrored?.kind === "arc" && near(mirrored.center.x, -5) && near(mirrored.center.y, 2), "a mirrored circle (extrusion straight down) is only turned: its elevation doesn't move it in plan");
}

// ---- a text style's font file as the family the text is drawn in ----
check(dxfFontFamily("arial.ttf") === "Arial" && dxfFontFamily("TIMES.TTF") === "Times New Roman" && dxfFontFamily("C:\\Windows\\Fonts\\cour.ttf") === "Courier New", "TrueType files name their families (arial.ttf is Arial, TIMES.TTF Times New Roman, a path's cour.ttf Courier New)");
check(dxfFontFamily("swissc.ttf") === "Swis721 Cn BT" && isNarrowFont(dxfFontFamily("swisscb.ttf")) && !isNarrowFont("Noto Sans CN"), "AutoCAD's condensed Swiss is a narrow font, so it is set narrow where it isn't installed (Noto Sans CN is not)");
check(dxfFontFamily("txt") === undefined && dxfFontFamily("romans.shx") === undefined && dxfFontFamily("") === undefined && dxfFontFamily(undefined) === undefined, "SHX fonts (txt, romans.shx) and none leave the drawing's default");
check(dxfFontFamily("Arial Unicode MS") === "Arial Unicode MS" && dxfFontFamily("bahnschrift.ttf") === "Bahnschrift", "a family written out stays as it is; an unknown file is its name in title case");

// ---- ACAD_PROXY_ENTITY: its 310 graphic drawn as DWG proxies draw it ------------------------------------------

{
  // a proxy graphic as DWG and DXF hold it: an 8-byte header (its total size, then its record count), then the records,
  // each a size (counting its own 8 header bytes), a command and its doubles (the layout dwg.check.ts builds)
  const doubles = (...values: number[]): Uint8Array => {
    const out = new Uint8Array(values.length * 8);
    const view = new DataView(out.buffer);
    values.forEach((x, i) => view.setFloat64(i * 8, x, true));
    return out;
  };
  const record = (command: number, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(8 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, out.length, true);
    view.setUint32(4, command, true);
    out.set(data, 8);
    return out;
  };
  const graphic = (...records: Uint8Array[]): Uint8Array => {
    const body = Uint8Array.from(records.flatMap((r) => [...r]));
    const out = new Uint8Array(8 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, out.length, true);
    view.setUint32(4, records.length, true);
    out.set(body, 8);
    return out;
  };
  const hexOf = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, "0").toUpperCase()).join("");
  // the proxy entity: its layer, then its graphic as 310 lines of 254 hex digits (after the size 160), then its object data (after 161)
  const proxyOf = (layer: string, bytes: Uint8Array, objectData = "0000"): (readonly [number, string])[] => {
    const hex = hexOf(bytes);
    const lines: (readonly [number, string])[] = [];
    for (let i = 0; i < hex.length; i += 254) lines.push([310, hex.slice(i, i + 254)]);
    return [[0, "ACAD_PROXY_ENTITY"], [8, layer], [90, "498"], [160, String(bytes.length)], ...lines, [161, "2"], [310, objectData]];
  };

  // a circle (2: centre, radius, normal) and a polyline (6) with its three vertices, on the proxy's layer 7
  const drawn = parseDxf(drawingOf(proxyOf("7", graphic(
    record(2, doubles(1, 2, 0, 3, 0, 0, 1)),
    record(6, Uint8Array.from([3, 0, 0, 0, ...doubles(0, 0, 0, 10, 0, 0, 10, 5, 0)])), // a polyline: its count (3), then three vertices
  ))));
  const arcs = drawn.entities.flatMap((e) => (e.type === "CIRCLE" && e.shape.kind === "arc" ? [{ arc: e.shape, layer: e.layer }] : []));
  const circle = arcs[0];
  check(arcs.length === 1 && near(circle.arc.center.x, 1) && near(circle.arc.center.y, 2) && near(circle.arc.radius, 3) && circle.layer === "7",
    "a proxy entity's circle record comes in as a circle, on the proxy's layer 7");
  check(drawn.entities.some((e) => e.type === "LWPOLYLINE" && e.shape.kind === "polyline" && e.shape.points.length === 3), "a proxy entity's polyline record comes in with its three vertices");
  check(drawn.skipped.ACAD_PROXY_ENTITY === undefined, "a proxy entity whose shapes are read is not counted as skipped");

  // a marker (19), a fill flag (20) and a material (34) set the state of what follows, not an outline: read past, the circle still comes in
  const attrs = parseDxf(drawingOf(proxyOf("7", graphic(
    record(19, Uint8Array.from([0x99, 0x3a, 0, 0])),
    record(20, Uint8Array.from([1, 0, 0, 0])),
    record(34, Uint8Array.from([0x96, 0, 0, 0, 0, 0, 0, 0])),
    record(2, doubles(1, 2, 0, 3, 0, 0, 1)),
  ))));
  check(attrs.entities.length === 1 && attrs.entities[0].type === "CIRCLE" && attrs.skipped.ACAD_PROXY_ENTITY === undefined,
    "a proxy's marker, fill and material records are read past and its circle still comes in");

  // the object data after 161 is not drawing: a circle record in it is not drawn
  const objectOnly = parseDxf(drawingOf(proxyOf("0", graphic(), hexOf(record(2, doubles(1, 2, 0, 3, 0, 0, 1))))));
  check(objectOnly.entities.length === 0, "a proxy entity's object data (after 161) is not read as its drawing");

  // a matrix (29) moves what follows, so the graphic is refused whole and the proxy is counted as skipped
  const moved = parseDxf(drawingOf(proxyOf("0", graphic(record(2, doubles(1, 2, 0, 3, 0, 0, 1)), record(29, doubles(0, 0, 0, 0, 0, 0, 0, 0))))));
  check(moved.entities.length === 0 && moved.skipped.ACAD_PROXY_ENTITY === 1, "a proxy entity whose graphic moves its shapes with a matrix is refused and counted as skipped");
}


// ---- VIEW table: named views as saved views (in millimetres, z up) -----------------------------------------------

{
  // three views in $INSUNITS millimetres: a plan view, the same turned 90 degrees, and a perspective with a 50 mm lens
  const text = dxf([
    ...header(),
    [0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "VIEW"], [70, "3"],
    [0, "VIEW"], [2, "Top"], [40, "10"], [41, "20"], [10, "0"], [20, "0"], [11, "0"], [21, "0"], [31, "1"], [12, "5"], [22, "5"], [32, "0"], [42, "50"], [50, "0"], [71, "0"],
    [0, "VIEW"], [2, "Spin"], [40, "10"], [41, "20"], [10, "0"], [20, "0"], [11, "0"], [21, "0"], [31, "1"], [12, "5"], [22, "5"], [32, "0"], [42, "50"], [50, "90"], [71, "0"],
    [0, "VIEW"], [2, "Persp"], [40, "36"], [41, "20"], [10, "0"], [20, "0"], [11, "0"], [21, "0"], [31, "1"], [12, "0"], [22, "0"], [32, "0"], [42, "50"], [50, "0"], [71, "1"],
    [0, "ENDTAB"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"], [0, "ENDSEC"],
    [0, "EOF"],
  ]);
  const views = parseDxf(text).views ?? [];
  const vecNear = (a: readonly number[], b: readonly number[]): boolean => a.every((x, i) => near(x, b[i], 1e-9));
  check(views.map((v) => v.name).join(",") === "Top,Spin,Persp", `the VIEW table's three views come in by name (${views.map((v) => v.name).join(", ")})`);
  const top = views[0];
  check(top !== undefined && top.projection === "parallel" && vecNear(top.direction, [0, 0, -1]) && vecNear(top.up, [0, 1, 0]) && vecNear(top.right, [1, 0, 0]),
    "a plan view looks down -z with its up on +y and its right on +x");
  check(top !== undefined && near(top.frustum.left, -10) && near(top.frustum.right, 10) && near(top.frustum.bottom, -5) && near(top.frustum.top, 5) && vecNear(top.target ?? [], [5, 5, 0]),
    "a parallel view's edges are its width and height around its centre, and its target is its target point");
  const spin = views[1];
  check(spin !== undefined && vecNear(spin.up, [-1, 0, 0]), `a view twisted 90 degrees has its up turned to -x (${JSON.stringify(spin?.up)})`);
  const persp = views[2];
  // a 36 mm film with a 50 mm lens: a 36 unit view height is seen from 50 units off, as (36 / 2) / tan(atan(18 / 50))
  check(persp !== undefined && persp.projection === "perspective" && vecNear(persp.location, [0, 0, 50]) && near(persp.frustum.near, 5),
    `a perspective view is seen from its lens distance (${JSON.stringify(persp?.location)})`);
}

// ---- thickness (39): walls and caps of thickened entities, as meshes; the flat shape in plan is kept ----------

{
  // the box of every corner of a drawing's meshes: [minX, minY, minZ, maxX, maxY, maxZ]
  const boxOf = (faces: readonly (readonly number[])[]): number[] => {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const f of faces) for (let i = 0; i + 2 < f.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        b[k] = Math.min(b[k], f[i + k]);
        b[k + 3] = Math.max(b[k + 3], f[i + k]);
      }
    }
    return b;
  };
  const boxNear = (b: readonly number[], want: readonly number[], tol: number): boolean => want.every((x, i) => near(b[i], x, tol));

  // a circle of radius 0.4 at (2.4, 0, 0) in the x-z plane (extrusion -y), thickness -1.8: a tube from y 0 to 1.8
  const tube = parseDxf(drawingOf([
    [0, "CIRCLE"], [8, "W"], [10, "2.4"], [20, "0"], [30, "0"], [40, "0.4"], [39, "-1.8"], [210, "0"], [220, "-1"], [230, "0"],
  ]));
  const tubeMesh = tube.meshes[0];
  check(tube.meshes.length === 1 && tubeMesh.type === "CIRCLE" && tubeMesh.layer === "W",
    `a thickened circle is one mesh, of its type and layer (${tube.meshes.length} meshes)`);
  check(tubeMesh !== undefined && boxNear(boxOf(tubeMesh.faces), [2.0, 0, -0.4, 2.8, 1.8, 0.4], 0.01),
    `a thickened circle's walls fill its box along the extrusion: x 2.0 to 2.8, y 0 to 1.8, z ±0.4 (${tubeMesh ? boxOf(tubeMesh.faces).map((x) => x.toFixed(3)).join(" ") : "none"})`);
  // a circle lying flat (+z) keeps its plan shape, and its thickness goes up z from its own height
  const plan = parseDxf(drawingOf([[0, "CIRCLE"], [8, "W"], [10, "2.4"], [20, "0"], [30, "1"], [40, "0.4"], [39, "2"]]));
  check(plan.entities.length === 1 && plan.entities[0].shape.kind === "arc" && plan.meshes.length === 1 && boxNear(boxOf(plan.meshes[0].faces), [2.0, -0.4, 1, 2.8, 0.4, 3], 0.01),
    "a flat thickened circle keeps its plan arc and its walls and caps rise from its height 1 to 3");

  // a square of 10 by 10 at elevation 2, thickness 5 up the z axis: four walls and no top or bottom, as AutoCAD's
  // hidden-line view caps only circles, solids, traces and wide segments (a closed plain polyline is an open tube)
  const slab = parseDxf(drawingOf([
    [0, "LWPOLYLINE"], [8, "S"], [90, "4"], [70, "1"], [38, "2"], [39, "5"],
    [10, "0"], [20, "0"], [10, "10"], [20, "0"], [10, "10"], [20, "10"], [10, "0"], [20, "10"],
  ]));
  const slabMesh = slab.meshes[0];
  check(slab.meshes.length === 1 && slabMesh.faces.length === 4,
    `a closed square thickened 5 is four walls and no caps (${slab.meshes.length} meshes, ${slabMesh?.faces.length} faces)`);
  check(slabMesh !== undefined && boxNear(boxOf(slabMesh.faces), [0, 0, 2, 10, 10, 7], 1e-9),
    "a thickened square sits from its elevation 2 up to 7, over its own footprint");

  // a line along x, 4 long, thickness 3 up z: one wall of four corners
  const wall = parseDxf(drawingOf([[0, "LINE"], [8, "L"], [10, "0"], [20, "0"], [30, "0"], [11, "4"], [21, "0"], [31, "0"], [39, "3"]]));
  check(wall.meshes.length === 1 && wall.meshes[0].faces.length === 1 && wall.meshes[0].faces[0].length === 12
    && boxNear(boxOf(wall.meshes[0].faces), [0, 0, 0, 4, 0, 3], 1e-9),
    "a thickened line is one wall from its ends up its thickness");

  // no thickness, no mesh: the same circle without 39 makes none
  const flat = parseDxf(drawingOf([[0, "CIRCLE"], [8, "W"], [10, "0"], [20, "0"], [40, "1"]]));
  check(flat.meshes.length === 0, "an entity with no thickness makes no mesh");

  // ear clipping: an L-shaped outline of six corners gives four triangles covering its area of 3
  const L: Pt[] = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 0, y: 2 }];
  const tris = earClip(L);
  const area = tris.reduce((s, [i, j, k]) => s + Math.abs((L[j].x - L[i].x) * (L[k].y - L[i].y) - (L[k].x - L[i].x) * (L[j].y - L[i].y)) / 2, 0);
  check(tris.length === 4 && near(area, 3, 1e-9), `an L-shaped outline is ear-clipped into four triangles of its area 3 (${tris.length}, ${area})`);
}

// ---- GROUP objects, LIGHT entities and the SUN object, and XDATA on each entity ---------------------------------

{
  // a drawing with two lines (handles 20 and 21) and a third (handle 22) that no group holds; the OBJECTS section has
  // the root dictionary naming ACAD_GROUP, which names two GROUP objects: "*A1" holds 20 and 22, "*A2" holds 21 and a
  // handle no entity has
  const text = dxf([
    ...header(),
    [0, "SECTION"], [2, "TABLES"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [5, "20"], [8, "0"], [10, "0"], [20, "0"], [11, "5"], [21, "0"],
    [0, "LINE"], [5, "21"], [8, "0"], [10, "0"], [20, "1"], [11, "5"], [21, "1"],
    [0, "LINE"], [5, "22"], [8, "0"], [10, "0"], [20, "2"], [11, "5"], [21, "2"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"],
    [0, "DICTIONARY"], [5, "C"], [100, "AcDbDictionary"], [3, "ACAD_GROUP"], [350, "D"],
    [0, "DICTIONARY"], [5, "D"], [100, "AcDbDictionary"], [3, "*A1"], [350, "E"], [3, "*A2"], [350, "F"],
    [0, "GROUP"], [5, "E"], [100, "AcDbGroup"], [300, "first"], [70, "0"], [71, "1"], [340, "20"], [340, "22"],
    [0, "GROUP"], [5, "F"], [100, "AcDbGroup"], [300, "second"], [70, "0"], [71, "1"], [340, "21"], [340, "99"],
    [0, "ENDSEC"],
    [0, "EOF"],
  ]);
  const g = parseDxf(text);
  const groups = g.groups ?? [];
  check(groups.map((x) => x.name).join(",") === "*A1,*A2", `the ACAD_GROUP dictionary's groups come in by name (${groups.map((x) => x.name).join(", ")})`);
  const handleAt = (i: number): string | undefined => g.entities[i]?.handle;
  check(groups[0]?.entities.length === 2 && groups[0].entities.map(handleAt).join(",") === "20,22",
    `a group's members are the entities whose handles it names, in its order (${groups[0]?.entities.map(handleAt).join(",")})`);
  check(groups[1]?.entities.length === 1 && handleAt(groups[1].entities[0]) === "21", "a member handle no entity has is left out, and the rest of the group is kept");
  check(g.entities.length === 3 && g.entities.every((e) => e.handle !== undefined), "every entity keeps its handle (group 5)");
}

{
  // a LIGHT: a spot (70 = 3) at (1,2,3) pointing at (4,5,6), 63 colour 5, intensity 2; a point light in a block inserted at
  // (10,0,0); and a SUN object in OBJECTS with its date and time
  const text = dxf([
    ...header(),
    [0, "SECTION"], [2, "TABLES"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"],
    [0, "BLOCK"], [8, "0"], [2, "B"], [10, "0"], [20, "0"], [30, "0"], [70, "0"],
    [0, "LIGHT"], [8, "0"], [1, "Lamp"], [70, "2"], [290, "1"], [63, "5"], [40, "3"], [10, "1"], [20, "0"], [30, "0"],
    [0, "ENDBLK"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LIGHT"], [8, "0"], [1, "Spot"], [70, "3"], [290, "0"], [63, "5"], [40, "2"], [10, "1"], [20, "2"], [30, "3"], [11, "4"], [21, "5"], [31, "6"],
    [0, "INSERT"], [8, "0"], [2, "B"], [10, "10"], [20, "0"], [30, "0"],
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"],
    [0, "SUN"], [5, "761"], [100, "AcDbSun"], [90, "1"], [290, "1"], [63, "7"], [421, "16777215"], [40, "1.5"], [91, "2458383"], [92, "54000000"],
    [0, "ENDSEC"],
    [0, "EOF"],
  ]);
  const l = parseDxf(text).lights ?? [];
  const spot = l.find((x) => x.name === "Spot");
  check(spot !== undefined && spot.kind === "spot" && spot.on === false && spot.intensity === 2 && spot.index === 5 && spot.color === 0x0000ff
    && spot.at?.x === 1 && spot.at?.y === 2 && spot.at?.z === 3 && spot.target?.x === 4 && spot.target?.y === 5 && spot.target?.z === 6,
    "a spot light comes in with its type, status, intensity, index colour, position and target");
  const lamp = l.find((x) => x.name === "Lamp");
  check(lamp !== undefined && lamp.kind === "point" && lamp.target === undefined && lamp.at?.x === 11 && lamp.at?.y === 0,
    "a point light in an insert is moved by the insert (x 1 plus 10) and has no target");
  const sun = l.find((x) => x.kind === "sun");
  check(sun !== undefined && sun.julianDay === 2458383 && sun.millisOfDay === 54000000 && sun.color === 0xffffff && sun.intensity === 1.5,
    "the SUN object comes in with its date, time of day, true colour and intensity");
  check(parseDxf(text).skipped.LIGHT === undefined, "LIGHT entities are read, not counted as skipped");
}

{
  // XDATA: two applications on one line, the second with a string, a point and a real; the first's name repeats
  const text = dxf([
    ...header(),
    [0, "SECTION"], [2, "TABLES"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "0"],
    [1001, "APP_A"], [1000, "hello"], [1070, "7"],
    [1001, "APP_B"], [1000, "x"], [1010, "1.5"], [1020, "2"], [1030, "3"], [1040, "0.25"],
    [1001, "APP_A"], [1040, "9"],
    [0, "ENDSEC"],
    [0, "EOF"],
  ]);
  const x = parseDxf(text).entities[0]?.xdata;
  check(x !== undefined && Object.keys(x).join(",") === "APP_A,APP_B", "an entity's XDATA is keyed by its application names");
  check(x?.APP_A.map((p) => `${p.code}=${p.value}`).join(" ") === "1000=hello 1070=7 1040=9", `an application's groups are kept in order, repeated names joined (${x?.APP_A.map((p) => `${p.code}=${p.value}`).join(" ")})`);
  check(x?.APP_B.length === 5 && x.APP_B[1].code === 1010 && x.APP_B[1].value === "1.5", "a point (1010) and a real (1040) are kept as their code and value");
  check(parseDxf(drawingOf([[0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "0"]])).entities[0].xdata === undefined,
    "an entity with no XDATA has no xdata field");
}

{
  // nested XDATA as a DWG keeps it: a list in braces (1002, with a nested list inside), a layer (1003), a handle (1005),
  // binary data (1004), a long (1071) and a point, in the order the file gives them. A string keeps its spaces, a number
  // is trimmed, and the application's name (1001) is given again after its first record, which joins it.
  const x = parseDxf(drawingOf([
    [0, "LINE"], [8, "0"], [10, "0"], [20, "0"], [11, "1"], [21, "0"],
    [1001, "NEST"], [1000, "  spaced  "], [1002, "{"], [1002, "{"], [1070, " 7 "], [1040, "2.5"], [1002, "}"], [1003, "Walls"],
    [1005, "2F"], [1002, "}"], [1004, "0A1B"], [1010, "1"], [1020, "2"], [1030, "3"], [1071, "-7"],
    [1001, "NEST"], [1000, "second"],
  ])).entities[0]?.xdata;
  const codes = x?.NEST?.map((p) => p.code).join(" ");
  check(codes === "1000 1002 1002 1070 1040 1002 1003 1005 1002 1004 1010 1020 1030 1071 1000", `nested XDATA keeps its codes in order (${codes})`);
  const values = x?.NEST?.map((p) => p.value).join("|");
  check(values === "  spaced  |{|{|7|2.5|}|Walls|2F|}|0A1B|1|2|3|-7|second", `a string keeps its spaces, a number is trimmed, and the repeated name joins (${JSON.stringify(values)})`);
}

// ---- Johab (ANSI_1361): a whole file in Johab, and \M+4 escapes ------------------------------------------

{
  // the bytes of Johab text are typed as hex, and the file is built as latin1 text, one character a byte, as the
  // reader gets a file's bytes: TEXT 한국어 and MTEXT 漢字 (raw Johab), a TEXT with \M+4 escapes, and a jamo, euro and hanja
  const johab = (hex: string): string => Buffer.from(hex, "hex").toString("latin1");
  const body = dxf([
    ...header("AC1015", "ANSI_1361"),
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "TEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2.5"], [1, johab("d0658a82b4e1")],
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "10"], [40, "2.5"], [1, johab("f7d3f1ae") + "\\P" + johab("88418461d041")],
    [0, "TEXT"], [8, "0"], [10, "0"], [20, "20"], [40, "2.5"], [1, "\\M+4D065\\M+4E0F0 \\M+4D9E6\\M+4DAA1"],
    [0, "ENDSEC"], [0, "EOF"],
  ]);
  const bytes = Buffer.from(body, "latin1");
  const label = dxfCodePage(bytes);
  check(label === "johab", `an ANSI_1361 file names Johab (${label})`);
  const text = dxfTextDecoder(label ?? "windows-1252").decode(bytes);
  const texts = parseDxf(text).entities.map((e) => (e.shape.kind === "text" ? e.shape.text : ""));
  check(texts[0] === "한국어", `a Johab TEXT reads through the code page (${JSON.stringify(texts[0])})`);
  check(texts[1] === "漢字\nㄱㅏㅎ", `a Johab MTEXT reads with its \\P line, hanja and jamo (${JSON.stringify(texts[1])})`);
  check(texts[2] === "한\u6106 €\\M+4DAA1", `\\M+4 reads Johab syllables, hanja and symbols, and a jamo row stays as typed (${JSON.stringify(texts[2])})`);
}

// ---- MTEXT line pitch: group 44 (line spacing factor) and 73 (1 at least, 2 exact) -----------------------------

{
  // a split MTEXT (its first line in colour 1, so it is split into runs) of two lines, cap height 2.5. The pitch between the
  // two lines' baselines is 5/3 of the cap height times the factor (ezdxf's leading()): 4.1667 at factor 1, 2.0833 at 0.5.
  // The old 1.14-em pitch would have been 3.9583 here.
  const pitchOf = (factor: string, style: string): number => {
    const d = parseDxf(drawingOf([
      [0, "MTEXT"], [8, "0"], [10, "0"], [20, "10"], [40, "2.5"], [44, factor], [73, style], [1, "{\\C1;A}\\PB"],
    ]));
    const at = d.entities.filter((e) => e.shape.kind === "text").map((e) => (e.shape.kind === "text" ? e.shape.at.y : 0));
    return at.length === 2 ? at[0] - at[1] : NaN;
  };
  check(near(pitchOf("1", "1"), (5 / 3) * 2.5), `an MTEXT's line pitch is 5/3 of its cap height at factor 1 (${pitchOf("1", "1").toFixed(4)})`);
  check(near(pitchOf("0.5", "1"), (5 / 3) * 2.5 * 0.5), `group 44 scales the pitch: factor 0.5 gives half (${pitchOf("0.5", "1").toFixed(4)})`);
  check(near(pitchOf("2", "2"), (5 / 3) * 2.5 * 2), `exact spacing (73 = 2) at factor 2 gives twice the pitch (${pitchOf("2", "2").toFixed(4)})`);
  // at least (73 = 1): a line with a taller run (\H5, cap height 5) opens its pitch to 5/3 of 5
  const taller = parseDxf(drawingOf([
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "10"], [40, "2.5"], [73, "1"], [1, "{\\C1;\\H5;A}\\PB"],
  ])).entities.filter((e) => e.shape.kind === "text").map((e) => (e.shape.kind === "text" ? e.shape.at.y : 0));
  // each run's baseline sits a font ascent (0.92 em, em = cap / 0.72) below its line's top, so the difference between the two
  // runs' baselines is the pitch (5/3 of the taller line's cap, 5) less the ascent gained by the shorter second line
  const expected = (5 / 3) * 5 + (0.92 * (2.5 - 5)) / 0.72;
  check(taller.length === 2 && near(taller[0] - taller[1], expected), `at least (73 = 1): a taller run on a line opens its pitch (${(taller[0] - taller[1]).toFixed(4)}, ${expected.toFixed(4)})`);
}

// ---- DWG_SAMPLES and DXF_SAMPLES: each DWG's XDATA against its DXF twin's, entity by entity ----------------
// Both folders are needed. A DWG is compared with the .dxf of the same release folder and name (the layout of
// version-samples: dwg/AC1015/Line.dwg and dxf/AC1015/Line.dxf). Entities are paired by handle. The DWG may give more
// than the DXF (AutoCAD's own records, such as RTLwPs, that the DXF writer leaves out): each application's DXF groups must
// be the first groups of the DWG's, or the same. A DXF application the DWG lacks fails, unless it is a known gap below.
{
  const dwgRoot = process.env.DWG_SAMPLES;
  const dxfRoot = process.env.DXF_SAMPLES;
  // the DXF has what the DWG does not: AcadStringInfo on TEXT A02 of gh109_1 (the DWG's EED is empty there and its APPID
  // table never registers the application, see dwg.md)
  const knownGaps = new Set(["AC1027/gh109_1.dwg|A02|AcadStringInfo"]);
  if (dwgRoot && dxfRoot) {
    const walk = (dir: string): string[] => readdirSync(dir).sort().flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.dwg$/i.test(n) ? [p] : [];
    });
    // a real (codes 1010 to 1059) is written to the DXF in 16 significant digits, which does not always give back the
    // DWG's double (LiveSection1's ThicknessDepth differs in its last bit), so reals agree within 1e-14 of their size
    const sameValue = (x: XDataPair, y: XDataPair): boolean => {
      if (x.code !== y.code) return false;
      if (x.value === y.value) return true;
      if (x.code < 1010 || x.code > 1059) return false;
      const a = Number(x.value);
      const b = Number(y.value);
      return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-14 * Math.max(1, Math.abs(a), Math.abs(b));
    };
    const same = (a: readonly XDataPair[], b: readonly XDataPair[]): boolean => a.length === b.length && a.every((p, k) => sameValue(p, b[k]));
    let twins = 0;
    let entities = 0;
    let identical = 0;
    let dwgMore = 0;
    let knownGap = 0;
    let dxfOnlyEntity = 0;
    const bad: string[] = [];
    for (const path of walk(dwgRoot)) {
      const rel = relative(dwgRoot, path);
      const twin = join(dxfRoot, dirname(rel), basename(path).replace(/\.dwg$/i, ".dxf"));
      if (!existsSync(twin)) continue;
      twins++;
      const fileStart = { entities, identical, dwgMore, bad: bad.length };
      let dwg: DxfDrawing;
      let dxf: DxfDrawing;
      try {
        dwg = parseDwg(new Uint8Array(readFileSync(path)));
        dxf = parseDxf(readFileSync(twin));
      } catch (err) {
        bad.push(`${rel} does not read: ${String(err).slice(0, 120)}`);
        continue;
      }
      const byHandle = new Map<string, DxfEntity>();
      for (const e of dxf.entities) if (e.handle) byHandle.set(e.handle, e);
      const dwgHandles = new Set(dwg.entities.map((e) => e.handle).filter((h): h is string => h !== undefined));
      for (const t of dxf.entities) {
        if (t.xdata && t.handle && !dwgHandles.has(t.handle)) {
          dxfOnlyEntity++;
          console.log(`note  ${rel}: ${t.type} ${t.handle} has XDATA in the DXF and is not drawn by the DWG reader`);
        }
      }
      for (const e of dwg.entities) {
        const t = e.handle ? byHandle.get(e.handle) : undefined;
        if (!e.xdata && !t?.xdata) continue;
        // a DWG entity the DXF twin leaves out has no DXF side to compare with, so it is not counted
        if (!t) continue;
        entities++;
        const dw = e.xdata ?? {};
        const dx = t.xdata ?? {};
        let ok = true;
        let extra = false;
        for (const app of Object.keys(dx)) {
          const key = `${rel}|${e.handle}|${app}`;
          if (!(app in dw)) {
            if (knownGaps.has(key)) {
              knownGap++;
              console.log(`note  ${rel}: XDATA ${app} on ${e.type} ${e.handle} is in the DXF, not the DWG (known gap, see dwg.md)`);
              continue;
            }
            ok = false;
            bad.push(`${key}: DXF has application ${app}, the DWG does not`);
          } else if (!(same(dw[app], dx[app]) || (dx[app].length < dw[app].length && same(dw[app].slice(0, dx[app].length), dx[app])))) {
            ok = false;
            bad.push(`${key}: values differ`);
          }
        }
        for (const app of Object.keys(dw)) if (!(app in dx) || dw[app].length > dx[app].length) extra = true;
        if (ok && Object.keys(dw).length === Object.keys(dx).length && Object.keys(dx).every((app) => app in dw && same(dw[app], dx[app]))) identical++;
        else if (ok && extra) dwgMore++;
      }
      // one row per file: the entities with XDATA on both sides, and how they agree
      const row = { entities: entities - fileStart.entities, identical: identical - fileStart.identical, dwgMore: dwgMore - fileStart.dwgMore, bad: bad.length - fileStart.bad };
      if (row.entities > 0 || row.bad > 0) console.log(`info  ${rel}: ${row.entities} entities with XDATA on both, ${row.identical} identical, ${row.dwgMore} with more DWG records, ${row.bad} differ`);
    }
    console.log(`info  DWG_SAMPLES x DXF_SAMPLES: ${twins} DWG files with a DXF twin; ${entities} entities with XDATA in both: ${identical} identical, ${dwgMore} where the DWG has more records (RTLwPs and the like), ${knownGap} known gaps, ${dxfOnlyEntity} DXF entities with XDATA the DWG does not draw`);
    check(twins > 0 && bad.length === 0, `DWG_SAMPLES x DXF_SAMPLES: the XDATA of ${entities} entities agrees with ${twins} DXF twins${bad.length ? ` (${bad.slice(0, 4).join("; ")})` : ""}`);
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
