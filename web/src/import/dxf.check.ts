// Checks the DXF reader under Node. Run from web/:
//   npx tsx src/import/dxf.check.ts
// With DXF_SAMPLES set to a folder of public DXF files (any depth), each file is also read and printed as a
// row: its $ACADVER, its $DWGCODEPAGE, the entities read and skipped, and the 3D things seen (meshes, solids,
// entities with a height). A file that does not read says why. Run it on the samples in openvwx-scratch:
//   DXF_SAMPLES=/Users/cal/Desktop/openvwx-scratch/version-samples/dxf npx tsx src/import/dxf.check.ts
// The built-in checks need no files: they build their DXF text here, and what they prove is in each name.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { dxfCodePage, dxfPlacements, parseDxf, type DxfDrawing, type DxfShape } from "./dxf.ts";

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
  check(dxfCodePage(Buffer.from(dxf(header("AC1015", "ANSI_1361")), "latin1")) === null, "a code page TextDecoder does not know (ANSI_1361) names none");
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

// ---- MTEXT colour (63 index, 421 true colour) is the text's colour --------------------------------------

{
  const d = parseDxf(drawingOf([
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "0"], [40, "2.5"], [63, "5"], [1, "blue"],
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "10"], [40, "2.5"], [421, "255"], [1, "dark"],
    [0, "MTEXT"], [8, "0"], [10, "0"], [20, "20"], [40, "2.5"], [1, "plain"],
  ]));
  const [index, true_, plain] = d.entities.map((e) => e.style);
  check(index.color === 0x0000ff && index.index === 5, "an MTEXT index colour (63 5) is the text's colour");
  check(true_.color === 0x0000ff && true_.index === undefined, "an MTEXT true colour (421) is the text's colour");
  check(plain.color === 0x000000, "an MTEXT with no colour keeps its style's");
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

  // WIPEOUT: a filled area in the paper's colour, its outline from the clip boundary in pixels along the vectors
  const wipe = parseDxf(drawingOf([
    [0, "WIPEOUT"], [8, "0"], [10, "0"], [20, "0"], [11, "2"], [21, "0"], [12, "0"], [22, "2"], [13, "10"], [23, "10"],
    [280, "1"], [91, "4"], [14, "0"], [24, "0"], [14, "10"], [24, "0"], [14, "10"], [24, "10"], [14, "0"], [24, "10"],
  ]));
  const fill = wipe.entities[0];
  check(fill?.shape.kind === "fill" && fill.style.color === 0xffffff && fill.shape.kind === "fill" && fill.shape.rings[0].length === 4 && fill.shape.rings[0][2].x === 20,
    "a WIPEOUT is a white fill over its boundary, the boundary scaled by its pixel vectors");
}

// ---- DXF_SAMPLES: every file read and printed, one row each ------------------------------------------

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
  console.log(`\n${"file".padEnd(48)} ${"ACADVER".padEnd(8)} ${"codepage".padEnd(12)} ${"read".padStart(6)} ${"skip".padStart(5)}  3D seen`);
  let refused = 0;
  for (const path of files) {
    const bytes = new Uint8Array(readFileSync(path));
    const name = relative(samples, path).slice(0, 47);
    let text: string;
    let codepage = "-";
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      codepage = dxfCodePage(bytes.subarray(0, 64 * 1024)) ?? "windows-1252";
      text = new TextDecoder(codepage).decode(bytes);
    }
    const marker = /\$ACADVER\r?\n\s*1\r?\n\s*(\S+)/.exec(text.slice(0, 200000));
    const cp = /\$DWGCODEPAGE\r?\n\s*3\r?\n\s*(\S+)/.exec(text.slice(0, 200000));
    if (cp && codepage === "-") codepage = `${cp[1]}*`;
    try {
      const d = parseDxf(text);
      const skipped = Object.values(d.skipped).reduce((a, b) => a + b, 0);
      const heights = d.entities.filter((e) => zOf(e.shape) !== undefined).length;
      const threeD = d.meshes.length + d.solids.length + heights;
      console.log(`${name.padEnd(48)} ${(marker?.[1] ?? "-").padEnd(8)} ${codepage.padEnd(12)} ${String(d.entities.length).padStart(6)} ${String(skipped).padStart(5)}  ${threeD} (${d.meshes.length} meshes, ${d.solids.length} solids, ${heights} with heights)`);
    } catch (e) {
      refused++;
      console.log(`${name.padEnd(48)} ${(marker?.[1] ?? "-").padEnd(8)} ${codepage.padEnd(12)} refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.log(`${files.length} files, ${refused} refused`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
