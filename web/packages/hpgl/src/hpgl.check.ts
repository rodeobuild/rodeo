// Checks the HP-GL and HP-GL/2 reader under Node. Run from web/:
//   npx tsx packages/hpgl/src/hpgl.check.ts
// Optionally, with HPGL_SAMPLES set to a folder, it also walks the plot files in it (one folder per
// flavour, with the files inside) and prints one row per file: pens, entities by kind, and what was
// skipped. The samples walk needs files and prints, it does not fail. Every check below builds its
// plot text in code, with the PE bytes worked by hand (see the comments there), so it needs no files.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { hpglCommands, parseHpgl } from "./read.ts";
import type { DxfDrawing, DxfEntity, DxfShape } from "@rodeo.build/dxf/read";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

/** Bytes from text and raw byte values, so PE payloads can be written as numbers (latin-1, one byte each). */
function raw(...parts: (string | number)[]): Uint8Array {
  const out: number[] = [];
  for (const p of parts) {
    if (typeof p === "number") out.push(p);
    else for (let k = 0; k < p.length; k++) out.push(p.charCodeAt(k) & 0xff);
  }
  return Uint8Array.from(out);
}

const read = (text: string | Uint8Array): DxfDrawing => parseHpgl(typeof text === "string" ? raw(text) : text);

function polylines(d: DxfDrawing): number[][][] {
  return d.entities
    .filter((e) => e.shape.kind === "polyline")
    .map((e) => (e.shape as Extract<DxfShape, { kind: "polyline" }>).points.map((p) => [p.x, p.y]));
}

/** Whether the points are the expected list, each within a tolerance. */
function samePoints(got: readonly (readonly number[])[], want: readonly (readonly number[])[], tol = 1e-6): boolean {
  return got.length === want.length && want.every((w, k) => near(got[k][0], w[0], tol) && near(got[k][1], w[1], tol));
}

const first = (d: DxfDrawing): DxfEntity => {
  if (!d.entities.length) throw new Error("no entities");
  return d.entities[0];
};

// ---- the commands -----------------------------------------------------------------------------

// the command splitter: two letters, parameters to `;`, the next letter, or ESC
{
  const names = hpglCommands(raw("in;sp2;pu 10 20 ;pd30,20 ;")).map((c) => c.name);
  check(JSON.stringify(names) === '["IN","SP","PU","PD"]', `commands split and upper-cased: ${JSON.stringify(names)}`);
}

// a basic plot: pen 1, one pen-down run of three points, plotter units
{
  const d = read("IN;SP1;PU100,200;PD300,200,300,400;PU;");
  check(d.entities.length === 1, "IN;SP1;PU;PD draws one run");
  check(near(d.mmPerUnit, 0.025), "plotter units are 0.025 mm");
  check(samePoints(polylines(d)[0], [[100, 200], [300, 200], [300, 400]]), "the run is (100,200) (300,200) (300,400)");
  check(first(d).layer === "Pen 1" && first(d).type === "PD", "the run is on layer Pen 1 and is typed PD");
  check(first(d).style.color === 0x000000 && first(d).style.weight === null, "pen 1 is black with the drawing's own weight");
}

// lower case, spaces as separators, a space before the ';'
{
  const d = read("in;sp2;pu 10 20 ;pd30,20 ;");
  check(d.entities.length === 1 && first(d).layer === "Pen 2", "lower-case commands and space separators");
  check(samePoints(polylines(d)[0], [[10, 20], [30, 20]]), "space-separated coordinates read as pairs");
}

// a sign starts a new number, with no comma
{
  const d = read("IN;SP1;PU10-20;PD10,+5;");
  check(samePoints(polylines(d)[0], [[10, -20], [10, 5]]), "a sign separates numbers (10-20 is 10 and -20)");
}

// relative moves: PR, then PA takes absolute again
{
  const d = read("IN;SP1;PU0,0;PR;PD10,0,0,10;PA;PU;");
  check(samePoints(polylines(d)[0], [[0, 0], [10, 0], [10, 10]]), "PR moves each pair from the pen position");
}

// default palette and PC
{
  const d = read("IN;SP2;PU0,0;PD10,0;SP3;PU0,0;PD0,10;SP9;PU5,0;PD5,5;PU;");
  const cols = d.entities.map((e) => e.style.color);
  check(JSON.stringify(cols) === JSON.stringify([0xff0000, 0x00ff00, 0x000000]), "default palette: pen 2 red, 3 green, 9 black (pens repeat after 8)");
  check(d.entities.map((e) => e.layer).join() === "Pen 2,Pen 3,Pen 9", "one layer per pen");
}
{
  const d = read("IN;PC2,100,0,0;SP2;PU0,0;PD10,0;PC3,0,235,235;SP3;PU0,0;PD5,0;");
  const cols = d.entities.map((e) => e.style.color);
  check(cols[0] === 0xff0000, "PC in percentages (100,0,0) is red");
  check(cols[1] === 0x00ebeb, "PC with values past 100 is read as 0 to 255 (0,235,235)");
}

// PW: one pen, then every pen after IN
{
  const d = read("IN;PW0.3,2;SP1;PU0,0;PD10,0;SP2;PU0,0;PD0,10;");
  const w = d.entities.map((e) => e.style.weight);
  check(w[0] === null && w[1] === 0.3, "PW with a pen sets that pen's width in mm, and only it");
  const e = read("IN;PW0.5;SP1;PU0,0;PD10,0;");
  check(e.entities[0].style.weight === 0.5, "PW with no pen sets every pen's width");
}

// CI, AA, AR: arcs and circles
{
  const d = read("IN;SP1;PU1000,1000;CI500;PD0,0;");
  const arc = d.entities.find((e) => e.shape.kind === "arc");
  check(!!arc && arc.shape.kind === "arc" && near(arc.shape.radius, 500) && near(arc.shape.sweepAngle, 360), "CI draws a full circle about the pen");
  check(samePoints(polylines(d)[0], [[1000, 1000], [0, 0]]), "CI leaves the pen at its centre");
}
{
  const d = read("IN;SP1;PU100,0;PD;AA0,0,90;PD0,0;");
  const arc = d.entities.find((e) => e.shape.kind === "arc")?.shape;
  check(!!arc && arc.kind === "arc" && near(arc.center.x, 0) && near(arc.radius, 100) && near(arc.sweepAngle, 90) && near(arc.startAngle, 0), "AA is an arc about (0,0), radius 100, from 0 through 90");
  check(samePoints(polylines(d)[0], [[0, 100], [0, 0]]), "the pen ends at the arc's end, (0,100)");
}
{
  const d = read("IN;SP1;PU200,200;PD;AR-100,0,180;");
  const arc = d.entities.find((e) => e.shape.kind === "arc")?.shape;
  check(!!arc && arc.kind === "arc" && near(arc.center.x, 100) && near(arc.center.y, 200) && near(arc.radius, 100), "AR's centre is relative to the pen: (200,200) + (-100,0)");
}

// LB, DI, SI and the terminator
{
  const d = read(raw("IN;SP1;PU100,100;DI0,1;SI0.2,0.3;LBHELLO", 3, ";PA0,0;"));
  const t = d.entities[0];
  check(!!t && t.shape.kind === "text" && t.shape.text === "HELLO", "LB draws its text up to ETX");
  if (t && t.shape.kind === "text") {
    check(near(t.shape.rotation, 90) && near(t.shape.height, 120), "DI 0,1 turns it 90 degrees; SI 0.3 cm is 120 units high");
    check(t.shape.at.x === 100 && t.shape.at.y === 100, "the text starts at the pen position");
  }
}
{
  // SR sizes are per cent of P2 - P1: 1.8 % of the default 7650 units up is 137.7 units, not 1.8 % of SI's default
  const d = read(raw("IN;SP1;PU0,0;SR0.84,1.8;LBA", 3, ";IP0,0,1000,2000;SR;LBB", 3, ";"));
  const [a, b] = d.entities;
  check(!!a && a.shape.kind === "text" && near(a.shape.height, 137.7), "SR 0.84,1.8 is 1.8 % of the plotting area's height");
  check(!!b && b.shape.kind === "text" && near(b.shape.height, 30), "SR with no values is 1.5 % of P2 - P1 up (2000 units: 30)");
}
{
  const d = read("IN;SP1;DT@;PU0,0;LBHI@;");
  check(d.entities.length === 1 && d.entities[0].shape.kind === "text" && d.entities[0].shape.text === "HI", "DT@ makes @ the label terminator");
}

// PE: the polyline encoding, with the bytes worked by hand.
// Base 64: a value v is 2v (or 2|v|+1 for a negative), split into 6-bit groups, the last one as 191+group
// and the others as 63+group. So 5 is 10, one group 191+10 = 0xC9. -3 is 2*3+1 = 7, so 191+7 = 0xC6.
// 100 is 200 = 8 + 3*64: 63+8 = 0x47 ('G') then 191+3 = 0xC2.
{
  const d = read(raw("IN;SP1;PU0,0;PE", 0xc9, 0xc6, ";"));
  check(samePoints(polylines(d)[0], [[0, 0], [5, -3]]), "PE base 64: 0xC9 0xC6 is the point (5,-3), relative");
}
{
  const d = read(raw("IN;SP1;PU0,0;PE", 0x47, 0xc2, 0xc9, ";"));
  check(samePoints(polylines(d)[0], [[0, 0], [100, 5]]), "PE: 0x47 0xC2 is 100 (two groups), 0xC9 is 5");
}
{
  const d = read(raw("IN;SP1;PU20,20;PE=", 0xc9, 0xc6, ";"));
  check(samePoints(polylines(d)[0], [[20, 20], [5, -3]]), "PE '=' makes the first point absolute");
}
{
  // '>' 0xC3: 2 fraction bits. 0xE7 is 40 = 2*20, so 20/4 = 5; 0xCC is 13, odd, so -6, so -6/4 = -1.5
  const d = read(raw("IN;SP1;PU0,0;PE>", 0xc3, 0xe7, 0xcc, ";"));
  check(samePoints(polylines(d)[0], [[0, 0], [5, -1.5]]), "PE '>' gives fraction bits: (5,-1.5)");
}
{
  // base 32 after '7': 'i' is 95+10 (x = 5), 'f' is 95+7 (y = -3)
  const d = read("IN;SP1;PU0,0;PE7if;");
  check(samePoints(polylines(d)[0], [[0, 0], [5, -3]]), "PE '7' switches to base 32: 'i' 'f' is (5,-3)");
}
{
  const d = read(raw("IN;PE:", 0xc3, 0xc9, 0xc6, ";"));
  check(d.entities.length === 1 && first(d).layer === "Pen 2", "PE ':' selects a pen (0xC3 is 2)");
}
{
  // '<' lifts the pen for its first point only: (5,-3) is a move, then (+5,-3) draws to (10,-6)
  const d = read(raw("IN;SP1;PE<", 0xc9, 0xc6, 0xc9, 0xc6, ";"));
  check(samePoints(polylines(d)[0], [[5, -3], [10, -6]]), "PE '<' moves to its first point, then draws");
}

// the polygon buffer: PM, FP (fill) and EP (outline)
{
  const d = read("IN;SP1;PU0,0;PM0;PD100,0;PD100,100;PD0,100;PM2;FP;");
  const f = d.entities[0]?.shape;
  check(d.entities.length === 1 && f?.kind === "fill", "PM0 ... PM2 then FP is one fill");
  if (f?.kind === "fill") check(f.rings.length === 1 && f.rings[0].length === 4 && near(f.rings[0][2].x, 100) && near(f.rings[0][2].y, 100), "the fill's ring is the four corners");
}
{
  const d = read("IN;SP1;PM0;PU0,0;PD100,0;PD100,100;PU200,200;PD300,200;PD300,300;PM2;EP;");
  const outlines = d.entities.filter((e) => e.type === "EP");
  check(outlines.length === 2 && outlines.every((e) => e.shape.kind === "polyline" && e.shape.closed), "PM1 is implicit by a pen up: EP outlines two closed subpaths");
}

// rectangles and wedges
{
  const d = read("IN;SP1;PU50,50;EA150,100;ER5,5;RA10,10;");
  const kinds = d.entities.map((e) => `${e.type}:${e.shape.kind}`);
  check(kinds.join() === "EA:polyline,ER:polyline,RA:fill", `EA, ER (edges) and RA (filled): ${kinds.join()}`);
  const ea = d.entities[0].shape;
  if (ea.kind === "polyline") check(ea.closed && ea.points.length === 4 && near(ea.points[2].x, 150) && near(ea.points[2].y, 100), "EA is a closed rectangle from the pen to (150,100)");
}
{
  const d = read("IN;SP1;PU100,100;WG50,0,90;");
  const f = d.entities[0]?.shape;
  if (f?.kind === "fill") {
    const ring = f.rings[0];
    check(d.entities[0].type === "WG" && near(ring[1].x, 150) && near(ring[1].y, 100) && near(ring[ring.length - 1].x, 100) && near(ring[ring.length - 1].y, 150), "WG is a filled wedge from the pen, 0 to 90 degrees");
  } else check(false, "WG is a fill");
}

// scaling: SC through the IP points, anisotropic and isotropic
{
  const d = read("IN;IP0,0,10400,7650;SC0,1000,0,500;SP1;PU0,0;PD1000,500;");
  check(samePoints(polylines(d)[0], [[0, 0], [10400, 7650]]), "SC maps the user window onto P1 to P2 (anisotropic)");
}
{
  const d = read("IN;SC0,1000,0,500,1;SP1;PU0,0;PD1000,500;");
  // isotropic: the smaller scale 10.4 on both axes, and the content centred vertically: y' = 10.4y + 1225
  check(samePoints(polylines(d)[0], [[0, 1225], [10400, 6425]]), "SC type 1 keeps the aspect and centres the content");
}
{
  const d = read("IN;SC0,100,0,50;SP1;PU100,0;PD;AA0,0,90;");
  const arc = d.entities.find((e) => e.type === "AA");
  const pts = arc?.shape.kind === "polyline" ? arc.shape.points : [];
  check(pts.length > 2 && near(pts[0].x, 10400) && near(pts[pts.length - 1].y, 15300), "an arc under an anisotropic SC is sampled as a polyline");
}

// RO: the plot turns a quarter turn about the origin
{
  const d = read("IN;RO90;SP1;PU100,0;PD200,0;");
  check(samePoints(polylines(d)[0].map((p) => [p[0] + 0, p[1]]), [[0, 100], [0, 200]]), "RO90 turns (x,y) to (-y,x)");
}

// IW: the window clips lines, and counts the arcs and text outside it
{
  const d = read("IN;SP1;IW0,0,100,100;PU0,0;PD200,0;");
  check(samePoints(polylines(d)[0], [[0, 0], [100, 0]]), "IW clips a line to the window");
}
{
  const d = read("IN;SP1;IW0,0,100,100;PU1000,1000;CI5;");
  check(d.entities.length === 0 && d.skipped["CI outside IW"] === 1, "a circle outside IW is counted, not drawn");
}

// line types
{
  const d = read("IN;SP1;LT2,1;PU0,0;PD10,0;LT;PU0,5;PD10,5;");
  check(d.entities[0].style.lineType?.dashes.length === 2 && d.entities[1].style.lineType === null, "LT n,length is a dashed line type (1 mm); LT alone is solid");
}

// pages: the first is read, the rest counted
{
  const d = read("IN;SP1;PU0,0;PD10,0;PG;PD0,0;PD0,10;");
  check(d.entities.length === 1 && d.skipped["PD (page 2)"] === 1, "PG starts page 2: its run is counted, not drawn");
}

// things read and counted
{
  const d = read("IN;BP;NR;TR;MC;PP;QQ;SP1;PU0,0;PD1,1;");
  check(d.entities.length === 1 && d.skipped.TR === 1 && d.skipped.MC === 1 && d.skipped.PP === 1 && d.skipped.QQ === 1, "TR, MC, PP and an unknown QQ are counted in skipped");
  check(d.skipped.BP === undefined && d.skipped.NR === undefined, "BP and NR draw nothing and are not counted as left out");
}

// PCL around HP-GL/2: the PJL line and the text before the enter sequence are not drawn
{
  const d = read(raw("\x1b%-12345X@PJL ENTER LANGUAGE=HPGL2\r\n\x1b%1BIN;SP1;PU0,0;PD10,10;\x1b%0A\x1bE"));
  check(d.entities.length === 1 && samePoints(polylines(d)[0], [[0, 0], [10, 10]]), "PCL and PJL around HP-GL/2 are skipped");
}

// refusal: a file that is not HP-GL
{
  let msg = "";
  try {
    read("hello world, this is not a plot file at all");
  } catch (err) {
    msg = err instanceof Error ? err.message : String(err);
  }
  check(msg.includes("it isn't an HP-GL plot file"), "a text file is refused with a clear message");
}
{
  let seed = 12345;
  const noise = new Uint8Array(4000);
  for (let k = 0; k < noise.length; k++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    noise[k] = seed >> 16 & 0xff;
  }
  let refused = false;
  try {
    parseHpgl(noise);
  } catch {
    refused = true;
  }
  check(refused, "random bytes are refused");
}
{
  let refused = false;
  try {
    parseHpgl(new Uint8Array(0));
  } catch {
    refused = true;
  }
  check(refused, "an empty file is refused");
}

// DF: back to the defaults, pen up and absolute
{
  // PU5,5 then PR (relative) then DF: the PD10,0 that follows is absolute, so the run is (5,5) to (10,0)
  const d = read("IN;SP1;PU5,5;PR;DF;PD10,0;");
  check(samePoints(polylines(d)[0], [[5, 5], [10, 0]]), "DF restores absolute moves (PR is undone)");
}

// the reader never crashes on a bad file
{
  const junk = read("IN;SP1;PU1,2,3;PD;AA;CI;LB\x03PE;EP;FP;SC1,2;IP;ES1,2,3;FT;WG;XX99;PM9;");
  check(Object.keys(junk.skipped).length >= 1, "odd and short commands do not crash the reader and are counted");
}

// ---- the sample walk (optional) ----------------------------------------------------------------

const samples = process.env.HPGL_SAMPLES;
if (samples) {
  const files: string[] = [];
  const walk = (dir: string, depth: number): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (depth < 2) walk(p, depth + 1);
      } else if (!name.startsWith(".") && name !== "SOURCES.tsv") files.push(p);
    }
  };
  walk(samples, 0);
  for (const f of files) {
    const rel = f.slice(samples.length + 1);
    try {
      const d = parseHpgl(readFileSync(f));
      const pens = [...new Set(d.entities.map((e) => e.layer))].sort().join(" ");
      const kinds: Record<string, number> = {};
      for (const e of d.entities) kinds[`${e.type}/${e.shape.kind}`] = (kinds[`${e.type}/${e.shape.kind}`] ?? 0) + 1;
      console.log(`row  ${rel}\tpens: ${pens}\tentities: ${JSON.stringify(kinds)}\tskipped: ${JSON.stringify(d.skipped)}`);
    } catch (err) {
      console.log(`row  ${rel}\trefused: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall hpgl checks passed");
process.exit(failures ? 1 : 0);
