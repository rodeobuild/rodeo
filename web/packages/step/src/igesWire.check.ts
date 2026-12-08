// Checks the wireframe reader (igesWire.ts) on IGES text built in this file, so it runs with no environment variables:
//   npx tsx packages/step/src/igesWire.check.ts
// Built in: lines, arcs, a linear path, a point, a note, a cubic spline, a 124 placement, a 102 composite, a 308
// subfigure placed by a 408 instance, and the exclusions (a surface's boundary, a physically dependent entity).
// With IGES_SAMPLES set to the openvwx-scratch version-samples iges folder, every public file is read and one row
// printed per file (lines, points, texts, what was drawn and what was left out), and the files the checks name
// are asserted against their own coordinates.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { levelNamesOf, readIgesText, type IgesFile } from "./igesRead.ts";
import { wireOf, textShapesOf, type IgesWire } from "./igesWire.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

type Scalar = number | string;
interface Ent {
  type: number;
  params: Scalar[];
  level?: number;
  transform?: number;
  status?: string;
  form?: number;
}

/** A Hollerith string as the file writes it: its count, an H, and its text. */
const hol = (s: string): string => `${s.length}H${s}`;

/**
 * An IGES file of the entities given, as the directory and parameter sections write them. Entity i has the directory
 * pointer 2i + 1, as the entity's first directory line, so the parameters can refer to each other by pointer. The
 * Global section names millimetres (flag 2) and version 5.3.
 */
function igesText(ents: Ent[]): string {
  const cols = (fields: string[]): string => fields.map((f) => f.padStart(8)).join("");
  const seqLine = (text: string, letter: string, n: number): string => `${text.padEnd(72)}${letter}${String(n).padStart(7)}`;
  const global = `1H,,1H;,${hol("TEST")},${hol("TEST")},${hol("TEST")},${hol("TEST")},32,38,6,308,15,${hol("TEST")},1.,2,${hol("MM")},1,0.01,15H19970101.000000,0.0001,1000.,${hol("A")},${hol("O")},11,0,15H19970101.000000;`;
  const gLines: string[] = [];
  for (let i = 0; i < global.length; i += 72) gLines.push(global.slice(i, i + 72));
  // parameter records, each entity's text, chopped to 64 columns
  const pLines: string[] = [];
  const firstP: number[] = [];
  const pCount: number[] = [];
  ents.forEach((e, i) => {
    const body = [String(e.type), ...e.params.map((p) => (typeof p === "string" ? hol(p) : String(p)))].join(",") + ";";
    const chunks: string[] = [];
    for (let k = 0; k < body.length; k += 64) chunks.push(body.slice(k, k + 64));
    firstP[i] = pLines.length + 1;
    pCount[i] = chunks.length;
    for (const c of chunks) pLines.push(c);
  });
  const dLines: string[] = [];
  ents.forEach((e, i) => {
    const status = e.status ?? "00000000";
    dLines.push(cols([String(e.type), String(firstP[i]), "0", "0", String(e.level ?? 0), "0", String(e.transform ?? 0), "0", "0"]).slice(0, 64) + status);
    dLines.push(cols([String(e.type), "0", "0", String(pCount[i]), String(e.form ?? 0), "0", "0", "", ""]).slice(0, 72));
  });
  const out: string[] = [];
  out.push(seqLine("", "S", 1));
  gLines.forEach((l, i) => out.push(seqLine(l, "G", i + 1)));
  dLines.forEach((l, i) => out.push(seqLine(l, "D", i + 1)));
  pLines.forEach((l, i) => {
    // the parameter line's directory pointer is the entity's first directory line, which the loop above knows
    const owner = firstP.findIndex((first, k) => i + 1 >= first && i + 1 < first + pCount[k]!);
    out.push(`${l.padEnd(64)}${String(2 * owner + 1).padStart(8)}P${String(i + 1).padStart(7)}`);
  });
  out.push(`S${String(1).padStart(7)}G${String(gLines.length).padStart(7)}D${String(dLines.length).padStart(7)}P${String(pLines.length).padStart(7)}`.padEnd(72) + `T${String(1).padStart(7)}`);
  return out.join("\n") + "\n";
}

/** The wire of a built file: its lines, points and texts in millimetres. */
function wireOfText(text: string, names?: Map<number, string>): IgesWire {
  return wireOf(readIgesText(text), names);
}

// 1. the census of the built-in file: one of each kind, with their coordinates in millimetres
{
  // the pointers: entity i is 2i + 1, so the boundary line is 11, the composite's parts 21 and 23, the subfigure's line 29
  const ents: Ent[] = [
    { type: 110, params: [0, 0, 0, 1000, 0, 0], level: 1 }, // 1: a line on level 1 (named Wall)
    { type: 116, params: [5, 6, 7], level: 2 }, // 3: a point on level 2 (no name: Level 2)
    { type: 212, params: [1, 6, 2.5, 0.5, 1, 0, 0, 0, 0, 3, 5.5, 0, "Normal"], level: 2 }, // 5: a note
    { type: 106, params: [1, 3, 0, 0, 0, 10, 0, 10, 10], form: 11, level: 1 }, // 7: a 2D linear path
    { type: 100, params: [0, 0, 0, 100, 0, 0, 100], level: 1 }, // 9: arc from (100,0) to (0,100), 100 mm, anticlockwise
    { type: 110, params: [0, 0, 0, 50, 0, 0] }, // 11: a line that bounds a surface (13 refers to it): left out
    { type: 142, params: [0, 0, 11, 0, 2] }, // 13: a curve on a surface, its boundary is 11
    { type: 110, params: [0, 5, 0, 50, 5, 0], status: "00010000" }, // 15: physically dependent (status 01), left out
    { type: 110, params: [0, 0, 0, 10, 0, 0], transform: 19 }, // 17: a line placed by the 124 at 19
    { type: 124, params: [1, 0, 0, 100, 0, 1, 0, 200, 0, 0, 1, 0] }, // 19: translation (100, 200, 0)
    { type: 110, params: [0, 0, 0, 1, 0, 0], level: 3 }, // 21: a composite's first part
    { type: 110, params: [1, 0, 0, 2, 0, 0], level: 3 }, // 23: a composite's second part, chained after 21
    { type: 102, params: [2, 21, 23], level: 3 }, // 25: the composite of 21 and 23
    { type: 308, params: [0, "SUB", 1, 29] }, // 27: a subfigure definition of the line 29
    { type: 110, params: [0, 0, 0, 1, 0, 0] }, // 29: the subfigure's line: drawn only through its instance
    { type: 408, params: [27, 10, 20, 0, 2] }, // 31: an instance of 27 at (10, 20, 0), scale 2
  ];
  const names = new Map([[1, "Wall"]]);
  const text = igesText(ents);
  const f = readIgesText(text);
  check(f.entities.size === ents.length, `IGES wire: the built file reads back with its ${ents.length} entities`);
  const w = wireOf(f, names);
  const lineAt = (x0: number, y0: number, x1: number, y1: number): IgesWire["lines"][number] | undefined =>
    w.lines.find((l) => l.points.length >= 6 && near(l.points[0] as number, x0) && near(l.points[1] as number, y0) && near(l.points[l.points.length - 3] as number, x1) && near(l.points[l.points.length - 2] as number, y1));

  const wall = lineAt(0, 0, 1000, 0);
  check(wall !== undefined && wall.tag === "Wall", "IGES wire: a 110 line on a named level comes in as a line of its name's class");
  const pt = w.points.find((p) => near(p.at[0], 5) && near(p.at[1], 6) && near(p.at[2], 7));
  check(pt !== undefined && pt.tag === "Level 2", "IGES wire: a 116 point is a point, its level without a name is Level 2");
  const note = w.texts.find((t) => t.text === "Normal");
  check(note !== undefined && near(note.at[0], 3) && near(note.at[1], 5.5) && near(note.height, 0.5) && near(note.width, 2.5) && near(note.rotation, 0) && note.tag === "Level 2", "IGES wire: a 212 note is a text at its origin, its height, width and rotation (0), on its level");
  check(!w.lines.some((l) => l.points.length === 6 && near(l.points[1] as number, 5)), "IGES wire: a physically dependent line (status 01) is left out");
  check(!w.lines.some((l) => l.points.length === 6 && near(l.points[1] as number, 0) && near(l.points[3] as number, 50)), "IGES wire: a line on a surface's boundary (142 names it) is left out");
  const placed = lineAt(100, 200, 110, 200);
  check(placed !== undefined, "IGES wire: a 110 placed by a 124 translation is drawn at the translated place (100, 200) to (110, 200)");
  const composite = w.lines.find((l) => l.points.length === 12 && near(l.points[0] as number, 0) && near(l.points[9] as number, 2));
  check(composite !== undefined && composite.tag === "Level 3", "IGES wire: a 102 composite is one line of its parts' points (4 points), on their level, and its parts are not drawn again");
  const arc = w.lines.find((l) => l.points.length === 65 * 3);
  check(arc !== undefined && near(arc.points[0] as number, 100) && near(arc.points[1] as number, 0) && near(arc.points[arc.points.length - 3] as number, 0, 1e-6) && near(arc.points[arc.points.length - 2] as number, 100, 1e-6), "IGES wire: a 100 arc of radius 100 is sampled from its start to its end (65 points)");
  const inst = lineAt(10, 20, 12, 20);
  check(inst !== undefined, "IGES wire: a 408 instance draws its 308 definition's line scaled by 2 and moved to its origin (10, 20) to (12, 20)");
  check(w.drawn["110"] === 3 && w.drawn["106/11"] === 1 && w.drawn["100"] === 1 && w.drawn["102"] === 1 && w.drawn["408"] === 1, `IGES wire: the drawn counts (${JSON.stringify(w.drawn)})`);
  check(textShapesOf(w).some((s) => s.shape.kind === "text" && s.shape.text === "Normal"), "IGES wire: the notes come out as MeshFile text shapes");
  check(w.unitMm === 1, "IGES wire: the millimetre flag (2) gives a factor of 1");
}

// 2. a cubic spline: one segment from (0, 0) to (1, 0), with its end group (the end point is its last group's start)
{
  const spline: Ent = { type: 112, params: [3, 1, 3, 1, 0, 1, /* x */ 0, 1, 0, 0, /* y */ 0, 0, 0, 0, /* z */ 0, 0, 0, 0, /* end group */ 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const w = wireOfText(igesText([spline]));
  const l = w.lines[0];
  check(l !== undefined && l.points.length === 3 * 9 && near(l.points[0] as number, 0) && near(l.points[l.points.length - 3] as number, 1) && near(l.points[l.points.length - 2] as number, 0), "IGES wire: a cubic spline (112, CTYPE 3) is sampled per segment, from its start to its end (1, 0)");
}

// 3. a wire-only file (no surface, no solid): its lines still come in, which the reader used to refuse
{
  const w = wireOfText(igesText([{ type: 110, params: [0, 0, 0, 10, 0, 0] }, { type: 110, params: [10, 0, 0, 10, 10, 0] }]));
  check(w.lines.length === 2, "IGES wire: a file of two lines and nothing else gives its two lines");
}

// 4. the public files, when a folder is given: one row each, and the named files asserted against their own coordinates
const samples = process.env.IGES_SAMPLES;
if (samples && existsSync(samples)) {
  const dir = samples.endsWith("IGES-5.x-forIGES") ? samples : join(samples, "IGES-5.x-forIGES");
  const rows: string[] = [];
  for (const name of readdirSync(dir).filter((n) => /\.igs$|\.iges$/i.test(n)).sort()) {
    let f: IgesFile;
    try {
      f = readIgesText(readFileSync(join(dir, name), "latin1"));
    } catch (e) {
      rows.push(`${name}: not read (${String(e)})`);
      continue;
    }
    const w = wireOf(f, levelNamesOf(f));
    const points = w.lines.reduce((n, l) => n + l.points.length / 3, 0);
    rows.push(`${name.padEnd(16)} lines ${String(w.lines.length).padStart(5)} (${Math.round(points)} points) points ${String(w.points.length).padStart(3)} texts ${String(w.texts.length).padStart(3)} drawn ${JSON.stringify(w.drawn)} left out ${JSON.stringify(w.skipped)}`);
  }
  console.log(rows.join("\n"));
  const read = (n: string): IgesWire => wireOf(readIgesText(readFileSync(join(dir, n), "latin1")), new Map());
  const s112 = read("112-000.igs");
  const first = s112.lines[0]?.points ?? [];
  // the file is in inches (flag 1): its spline starts at (3, 8) and ends at (4, 8), so in millimetres (76.2, 203.2) and (101.6, 203.2)
  check(near(first[0] as number, 3 * 25.4, 1e-3) && near(first[1] as number, 8 * 25.4, 1e-3) && near(first[first.length - 3] as number, 4 * 25.4, 1e-3), "IGES wire: forIGES 112-000's spline starts at (3, 8) in and ends at x 4 in (inches to millimetres)");
  const s408 = read("408-000.igs");
  // its first definition line is (-0.13, 0) to (0, 0.25) in inches, placed at (1.5, 1.5) in: from (1.37, 1.5) in
  const first408 = s408.lines[0]?.points ?? [];
  check(near(first408[0] as number, 1.37 * 25.4, 1e-3) && near(first408[1] as number, 1.5 * 25.4, 1e-3), "IGES wire: forIGES 408-000's first instance line starts at (1.37, 1.5) in: the definition's line placed at the instance origin (1.5, 1.5)");
  const surf2d = read("surf2d.igs");
  check(surf2d.lines.length === 88, `IGES wire: surf2d.igs gives its 88 linear paths (${surf2d.lines.length})`);
  const star = read("startrek.igs");
  check(star.lines.length === 1219 && star.drawn["100"] === 152 && star.drawn["110"] === 1067, `IGES wire: startrek.igs, a wire-only file, gives its 152 arcs and 1067 lines (${star.lines.length})`);
}

console.log(failures === 0 ? "all igesWire checks passed" : `${failures} igesWire check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
