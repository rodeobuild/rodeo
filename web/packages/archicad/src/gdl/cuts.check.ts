// Checks the cut and group commands (./cuts.ts) on hand cases, each written as GDL and run through the
// real parser and interpreter, with volumes from the faces (signedVolume, positive when outward):
// a unit cube cut at z 0.5 has volume 0.5 and stays closed; a side of the cut keeps the other part;
// a CUTPOLYA square hole through a slab leaves the slab minus the hole; CUTEND restores the cube, and
// nested cuts keep the part both leave (7/48 of the cube for x + y + z <= 1 and z <= 0.5); GROUP
// placed twice with ADDX between gives two bodies; SUBGROUP, ADDGROUP and ISECTGROUP give the volumes
// of the boolean results; a group that does not exist is counted, not thrown. The Office Chair's leg,
// cut by one to five of its slots, must keep its faces within the bound and its volume within 2% of a
// Monte Carlo estimate of the leg minus the slots (the Monte Carlo is a 32-bit LCG over the leg's box).
//   npx tsx packages/archicad/src/gdl/cuts.check.ts        (from web/)

import { parse } from "./parser.ts";
import { run } from "./interp.ts";
import { signedVolume } from "./prisms.ts";
import { defaultState, Model3, Plan2, Space, type Body, type Value } from "./runtime.ts";
import { stats } from "./cuts.ts";
import type { Face } from "./runtime.ts";
import "./commands.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

/** Parses and runs a GDL script as a 3D part; returns the model and the counted warnings. */
function runGdl(src: string): { model: Model3; warnings: Map<string, number> } {
  const program = parse(src);
  const space = new Space();
  const model = new Model3(space);
  const warnings = new Map<string, number>();
  const vars = new Map<string, Value>();
  run(program, {
    script: "3d",
    vars,
    globals: new Map(),
    space,
    model,
    plan: new Plan2(space),
    state: defaultState(),
    buffer: [],
    budget: { left: 10_000_000 },
    warnings,
  });
  return { model, warnings };
}

const volumeOf = (b: Body | undefined): number => (b ? signedVolume(b.faces.map((f) => ({ pts: f.pts }))) : NaN);
const total = (bodies: Body[]): number => bodies.reduce((s, b) => s + volumeOf(b), 0);
const finiteAll = (bodies: Body[]): boolean => bodies.every((b) => b.faces.every((f) => f.pts.every((p) => p.every((x) => Number.isFinite(x)))));
const warnCount = (w: Map<string, number>): number => [...w.values()].reduce((a, b) => a + b, 0);

/** A unit cube from z 0 to 1, as PRISM_ draws it. */
const CUBE = "PRISM_ 5, 1, 0,0,15, 1,0,15, 1,1,15, 0,1,15, 0,0,-1";

// ---- planes -------------------------------------------------------------------------------------

{
  // The current x-y plane is the cut's plane: lifted to z 0.5, side 0 removes above it.
  const { model, warnings } = runGdl(`ADDZ 0.5\nCUTPLANE\nDEL 1\n${CUBE}\nCUTEND\n`);
  const b = model.out[0];
  check(model.out.length === 1 && near(volumeOf(b), 0.5, 1e-9), `a unit cube cut at z 0.5 has volume 0.5 (got ${volumeOf(b).toFixed(6)})`);
  check(b !== undefined && b.closed, "the cut cube is still closed");
  check(b !== undefined && finiteAll(model.out), "the cut cube has finite coordinates");
  check(warnCount(warnings) === 0, `the plane cut raises no warnings (got ${warnCount(warnings)})`);
}
{
  // CUTPLANE with three intercepts 1, 1, 1 keeps the corner x + y + z <= 1 (1/6 of the cube), and side 1 keeps the rest (5/6).
  const kept = runGdl(`CUTPLANE 1,1,1\n${CUBE}\nCUTEND\n`).model.out;
  check(kept.length === 1 && near(total(kept), 1 / 6, 1e-9), `intercepts 1,1,1 keep the corner, volume 1/6 (got ${total(kept).toFixed(6)})`);
  const other = runGdl(`CUTPLANE 1,1,1,1\n${CUBE}\nCUTEND\n`).model.out;
  check(other.length === 1 && near(total(other), 5 / 6, 1e-9), `side 1 keeps the part above, volume 5/6 (got ${total(other).toFixed(6)})`);
}
{
  // CUTPLANE{2} takes an angle: 0 is the x-y plane, so this is the cube cut at z 0.5 after ADDZ.
  const { model } = runGdl(`ADDZ 0.5\nCUTPLANE{2} 0\nDEL 1\n${CUBE}\nCUTEND\n`);
  check(model.out.length === 1 && near(total(model.out), 0.5, 1e-9), `CUTPLANE{2} 0 is the x-y plane (got ${total(model.out).toFixed(6)})`);
}
{
  // CUTEND closes the cut: a cube made after it is whole.
  const { model } = runGdl(`ADDZ 0.5\nCUTPLANE\nDEL 1\n${CUBE}\nCUTEND\n${CUBE}\n`);
  check(model.out.length === 2 && near(volumeOf(model.out[0]), 0.5, 1e-9) && near(volumeOf(model.out[1]), 1, 1e-9), `CUTEND restores the cube after the cut (volumes ${model.out.map(volumeOf).map((v) => v.toFixed(3)).join(", ")})`);
}
{
  // Nested cuts: x + y + z <= 1 and z <= 0.5 leave 7/48 of the cube.
  const { model, warnings } = runGdl(`CUTPLANE 1,1,1\nADDZ 0.5\nCUTPLANE\nDEL 1\n${CUBE}\nCUTEND\nCUTEND\n`);
  check(model.out.length === 1 && near(total(model.out), 7 / 48, 1e-9), `nested cuts leave both parts, volume 7/48 (got ${total(model.out).toFixed(6)})`);
  check(warnCount(warnings) === 0, "nested cuts raise no warnings");
}

// ---- solid cuts ---------------------------------------------------------------------------------

{
  // A 1 by 1 square hole through a 4 by 4 slab of height 1: 16 - 1 = 15.
  const slab = "PRISM_ 5, 1, 0,0,15, 4,0,15, 4,4,15, 0,4,15, 0,0,-1";
  const { model, warnings } = runGdl(`CUTPOLYA 4, 1, 0, 1.5,1.5,15, 2.5,1.5,15, 2.5,2.5,15, 1.5,2.5,15\n${slab}\nCUTEND\n`);
  check(model.out.length >= 1 && near(total(model.out), 15, 1e-6), `a CUTPOLYA square hole through a slab leaves 15 (got ${total(model.out).toFixed(6)})`);
  check(model.out.every((b) => b.closed), "the holed slab is closed");
  check(warnCount(warnings) === 0, `the solid cut raises no warnings (got ${[...warnings.keys()].join(", ")})`);
}
{
  // CUTPOLY with the default z direction and the same hole: the same 15.
  const slab = "PRISM_ 5, 1, 0,0,15, 4,0,15, 4,4,15, 0,4,15, 0,0,-1";
  const { model } = runGdl(`CUTPOLY 4, 1.5,1.5, 2.5,1.5, 2.5,2.5, 1.5,2.5\n${slab}\nCUTEND\n`);
  check(model.out.length >= 1 && near(total(model.out), 15, 1e-6), `CUTPOLY gives the same hole (got ${total(model.out).toFixed(6)})`);
}

// ---- groups -------------------------------------------------------------------------------------

{
  // One group of a cube, placed twice with ADDX 2 between: two bodies, the second 2 metres along.
  const { model, warnings } = runGdl(`GROUP "g"\n${CUBE}\nENDGROUP\nPLACEGROUP "g"\nADDX 2\nPLACEGROUP "g"\n`);
  check(model.out.length === 2, `a group placed twice gives two bodies (got ${model.out.length})`);
  const xs = model.out.map((b) => Math.min(...b.faces.flatMap((f) => f.pts.map((p) => p[0]))));
  check(xs.length === 2 && near(xs[0], 0, 1e-9) && near(xs[1], 2, 1e-9), `the second placement is moved by ADDX (min x ${xs.map((x) => x.toFixed(3)).join(", ")})`);
  check(warnCount(warnings) === 0, "placing a group raises no warnings");
}
{
  // A line in 3D (LIN_) keeps to the cuts as a body does: above z 0.5 cut away, the middle of one through a square hole gone.
  const runs = (src: string): string => JSON.stringify(runGdl(src).model.wires.map((w) => w.pts));
  const plane = runs("ADDZ 0.5\nCUTPLANE\nDEL 1\nLIN_ 0,0,0, 0,0,2\nLIN_ 0,0,1, 1,0,1\nLIN_ 0,3,0.5, 1,3,0.5\nCUTEND\nLIN_ 9,0,0, 9,0,2\n");
  check(plane === "[[[0,0,0],[0,0,0.5]],[[0,3,0.5],[1,3,0.5]],[[9,0,0],[9,0,2]]]", `a plane keeps its side of a line, one on it, and after CUTEND the whole (${plane})`);
  const hole = runs("CUTPOLYA 4, 1, 0, 1,1,15, 3,1,15, 3,3,15, 1,3,15\nLIN_ 0,2,0, 4,2,0\nLIN_ 0,0,0, 4,0,0\nCUTEND\n");
  check(hole === "[[[0,2,0],[1,2,0]],[[3,2,0],[4,2,0]],[[0,0,0],[4,0,0]]]", `a hole takes the middle of a line through it, and leaves one beside it (${hole})`);
  const joined = runGdl("LIN_ 0,0,0, 1,0,0\nLIN_ 1,0,0, 1,1,0\nPEN 5\nLIN_ 1,1,0, 2,2,0\nMULX -1\nLIN_ 1,0,0, 2,0,0\nDEL 1\n").model.wires;
  check(JSON.stringify(joined) === '[{"pts":[[0,0,0],[1,0,0],[1,1,0]],"pen":1},{"pts":[[1,1,0],[2,2,0]],"pen":5},{"pts":[[-1,0,0],[-2,0,0]],"pen":5}]', `lines that go on from each other are one, each pen its own, moved by the coordinate stack (${JSON.stringify(joined)})`);
  const { model, warnings } = runGdl(`GROUP "g"\nLIN_ 0,0,0, 1,0,0\n${CUBE}\nENDGROUP\nPLACEGROUP "g"\n`);
  check(model.wires.length === 0 && model.out.length === 1 && warnCount(warnings) === 0, "a group is its bodies: a line in one is left out");
}
{
  // A definition that leaves its transformations on the stack (no DEL before ENDGROUP, as Urinal_macro's
  // cutting cylinder does) doesn't move what the script draws or places after it: ADDZ 1 before the group
  // stays, the group's ADDX 5 and ROTY 90 go at ENDGROUP.
  const { model } = runGdl(`ADDZ 1\nGROUP "g"\n${CUBE}\nENDGROUP\nGROUP "h"\nADDX 5\nROTY 90\n${CUBE}\nENDGROUP\nPLACEGROUP "g"\n${CUBE}\n`);
  const lo = model.out.map((b) => [0, 2].map((k) => Math.min(...b.faces.flatMap((f) => f.pts.map((p) => p[k])))));
  check(lo.length === 2 && lo.every(([x, z]) => near(x, 0, 1e-9) && near(z, 1, 1e-9)), `a group's own transformations end at its ENDGROUP (min x, z ${lo.map((v) => v.map((x) => x.toFixed(3)).join("/")).join(", ")})`);
}
{
  // SUBGROUP(big, small): a 2-metre cube less a 1-metre cube inside it: 8 - 1 = 7.
  const big = "PRISM_ 5, 2, 0,0,15, 2,0,15, 2,2,15, 0,2,15, 0,0,-1";
  const { model, warnings } = runGdl(`GROUP "big"\n${big}\nENDGROUP\nGROUP "small"\nADDX 0.5\nADDY 0.5\nADDZ 0.5\n${CUBE}\nENDGROUP\ns = SUBGROUP("big","small")\nPLACEGROUP s\n`);
  check(model.out.length >= 1 && near(total(model.out), 7, 1e-6), `SUBGROUP takes the small cube out of the big one (got ${total(model.out).toFixed(6)})`);
  check(warnCount(warnings) === 0, `the boolean raises no warnings (got ${[...warnings.keys()].join(", ")})`);
}
{
  // A window's frame: four members that touch at its corners, less the rebate a sash sits in (a 1 x 2 frame, 0.1 wide and
  // 0.1 deep, the rebate 0.05 deep and 0.05 wide): 0.056 - (0.9 * 1.9 - 0.8 * 1.8) * 0.05 = 0.0425, and nothing across the light.
  const bar = (x: number, y: number, w: number, h: number): string => `ADD ${x}, ${y}, 0\nBLOCK ${w}, ${h}, 0.1\nDEL 1\n`;
  const frame = `GROUP "frame"\n${bar(0, 0.1, 0.1, 1.8)}${bar(0.9, 0.1, 0.1, 1.8)}${bar(0, 0, 1, 0.1)}${bar(0, 1.9, 1, 0.1)}ENDGROUP\n`;
  const { model } = runGdl(`${frame}GROUP "rebate"\nADD 0.05, 0.05, 0.05\nBLOCK 0.9, 1.9, 0.1\nENDGROUP\nPLACEGROUP SUBGROUP("frame", "rebate")\n`);
  const inLight = model.out.flatMap((b) => b.faces).some((f) => [0, 1].every((k) => f.pts.some((p) => p[k] < [0.5, 1][k]) && f.pts.some((p) => p[k] > [0.5, 1][k])) && f.pts.every((p) => near(p[2], 0.05, 1e-6)));
  check(near(total(model.out), 0.0425, 1e-6) && !inLight, `SUBGROUP rebates a frame of four touching members, its light left open (got ${total(model.out).toFixed(6)}${inLight ? ", a sheet across it" : ""})`);
}
{
  // ADDGROUP of two 2-metre cubes shifted 1 along x: the union is 8 + 8 - 4 = 12.
  const big = "PRISM_ 5, 2, 0,0,15, 2,0,15, 2,2,15, 0,2,15, 0,0,-1";
  const { model } = runGdl(`GROUP "a"\n${big}\nENDGROUP\nGROUP "b"\nADDX 1\n${big}\nENDGROUP\nu = ADDGROUP("a","b")\nPLACEGROUP u\n`);
  check(model.out.length >= 1 && near(total(model.out), 12, 1e-6), `ADDGROUP unites overlapping cubes (got ${total(model.out).toFixed(6)})`);
}
{
  // ISECTGROUP of the same two: the overlap, 1 by 2 by 2 = 4.
  const big = "PRISM_ 5, 2, 0,0,15, 2,0,15, 2,2,15, 0,2,15, 0,0,-1";
  const { model } = runGdl(`GROUP "a"\n${big}\nENDGROUP\nGROUP "b"\nADDX 1\n${big}\nENDGROUP\ni = ISECTGROUP("a","b")\nPLACEGROUP i\n`);
  check(model.out.length >= 1 && near(total(model.out), 4, 1e-6), `ISECTGROUP keeps the overlap (got ${total(model.out).toFixed(6)})`);
}
{
  // A group within a group, as a macro called between GROUP and ENDGROUP defines: each keeps its own bodies, and the outer one
  // goes on where it was, in its own coordinates.
  const { model, warnings } = runGdl(`GROUP "outer"\nADDX 5\nGROUP "inner"\nADDX 100\n${CUBE}\nENDGROUP\nPLACEGROUP "inner"\n${CUBE}\nENDGROUP\n${CUBE}\nPLACEGROUP "outer"\n`);
  const boxes = model.out.map((b) => { const xs = b.faces.flatMap((f) => f.pts.map((p) => p[0])); return `${Math.min(...xs)}..${Math.max(...xs)}`; }).join(" ");
  check(boxes === "0..1 105..106 5..6" && warnCount(warnings) === 0, `a group defined within a group is its own (x ${boxes}; ${[...warnings.keys()].join(", ")})`);
}
{
  // A cut opened in a group's definition cuts its bodies, wherever the group began; one open around the definition doesn't, and
  // cuts the group where it is placed. Half of the cube is left, then a quarter: x up to 0.5, z up to 0.5.
  const half = "ADDZ 0.5\nCUTPLANE\nDEL 1\n";
  const volume = (src: string): string => {
    const { model, warnings } = runGdl(src);
    return `${total(model.out).toFixed(4)}${warnCount(warnings) ? " warned" : ""}`;
  };
  const inside = volume(`ADD 3, 4, 5\nROTZ 30\nGROUP "g"\n${half}${CUBE}\nCUTEND\nENDGROUP\nDEL 2\nPLACEGROUP "g"\n`);
  const around = volume(`${half}GROUP "g"\n${CUBE}\nENDGROUP\nCUTEND\nPLACEGROUP "g"\n`);
  const both = volume(`GROUP "g"\n${half}${CUBE}\nCUTEND\nENDGROUP\nADDX 0.5\nROTY 90\nCUTPLANE\nDEL 2\nPLACEGROUP "g"\nCUTEND\n`);
  check(inside === "0.5000" && around === "1.0000" && both === "0.2500", `a cut within a group cuts its bodies (inside it ${inside}, around it ${around}, there and at its placing ${both})`);
}
{
  // Corners given and left over in one group aren't the next one's: each group's VERTs count from 1.
  const sheet = "VERT 0,0,0\nVERT 1,0,0\nVERT 0,1,0\nEDGE 1,2,-1,-1,0\nEDGE 2,3,-1,-1,0\nEDGE 3,1,-1,-1,0\nPGON 3,0,0,1,2,3\nBODY 1\n";
  const { model } = runGdl(`GROUP "one"\n${sheet}VERT 70,0,0\nVERT 80,0,0\nENDGROUP\nGROUP "two"\n${sheet}ENDGROUP\nPLACEGROUP "two"\n`);
  const far = Math.max(...model.out.flatMap((b) => b.faces.flatMap((f) => f.pts.map((p) => Math.abs(p[0])))));
  check(model.out.length === 1 && far === 1, `a group's corners are numbered from 1 again (${model.out.length} body, x to ${far})`);
}
{
  // CREATEGROUPWITHMATERIAL(group, 2, pen, material) is the group's bodies in one material; with 0 or 1 they keep their own.
  const mats = (what: number): string => {
    const { model, warnings } = runGdl(`MATERIAL 4\nGROUP "g"\n${CUBE}\nENDGROUP\nn = CREATEGROUPWITHMATERIAL("g", ${what}, 7, 9)\nPLACEGROUP n\nPLACEGROUP "g"\n`);
    return `${model.out.map((b) => [...new Set(b.faces.map((f) => f.material))].join("/")).join(",")}${warnCount(warnings) ? " warned" : ""}`;
  };
  const got = [0, 1, 2, 3].map(mats).join("; ");
  check(got === "4,4; 4,4; 9,4; 9,4", `CREATEGROUPWITHMATERIAL gives the new group its material (${got})`);
}
{
  // An open sheet cut by a group's solid keeps the part of its surface outside it and stays a sheet, as a roof covering drawn
  // simply does; ISECTGROUP keeps the part inside.
  const sheet = `GROUP "sheet"\nPLANE 4, 0,0,0, 4,0,0, 4,4,0, 0,4,0\nENDGROUP\nGROUP "box"\nADD 1, 1, -1\nMUL 2, 2, 2\n${CUBE}\nENDGROUP\n`;
  const areaOf = (f: Body["faces"][number]): number => {
    const n = [0, 0, 0];
    f.pts.forEach((p, i) => {
      const q = f.pts[(i + 1) % f.pts.length]!;
      n[0] += p[1] * q[2] - p[2] * q[1];
      n[1] += p[2] * q[0] - p[0] * q[2];
      n[2] += p[0] * q[1] - p[1] * q[0];
    });
    return Math.hypot(...n) / 2;
  };
  const cut = (name: string): string => {
    const { model, warnings } = runGdl(`${sheet}PLACEGROUP ${name}("sheet", "box")\n`);
    return `${model.out.map((b) => (b.closed ? "closed" : "open")).join()} ${model.out.flatMap((b) => b.faces).reduce((s, f) => s + areaOf(f), 0).toFixed(3)}${warnCount(warnings) ? " warned" : ""}`;
  };
  check(cut("SUBGROUP") === "open 12.000" && cut("ISECTGROUP") === "open 4.000", `a sheet is cut by a group's solid (less it ${cut("SUBGROUP")}; within it ${cut("ISECTGROUP")})`);
}
{
  // A missing group is counted and gives nothing, not an exception.
  const { model, warnings } = runGdl(`i = ISECTGROUP("nope","nada")\nPLACEGROUP i\n`);
  check(model.out.length === 0 && warnCount(warnings) > 0, "a missing group is counted, not thrown");
}


// ---- the Office Chair's slots (Hillside House, 07) -------------------------------------------------
// The chair's leg is a REVOLVE cut by slots turned 72 degrees apart, each a polygon of 11 sides with
// a rounded notch at its base. Its revolve profile and slot rows are the chair's own. Each cut is
// checked against the leg's face bound and against a Monte Carlo estimate of the volume left.
const SLOT_ROWS: [number, number][] = [
  [0.4000, 0.2691],
  [0.0649, 0.0160],
  [0.0612, 0.0123],
  [0.0585, 0.0077],
  [0.0572, 0.0026],
  [0.0570, 0.0000],
  [0.0572, -0.0026],
  [0.0585, -0.0077],
  [0.0612, -0.0123],
  [0.0649, -0.0160],
  [0.4000, -0.2691],
];
const LEG_PROFILE: [number, number][] = [
  [0.071276, 0.0],
  [0.071276, 0.06],
  [0.069263, 0.12],
  [0.066243, 0.18],
  [0.061545, 0.24],
  [0.059867, 0.26],
  [0.057854, 0.28],
  [0.0548, 0.3],
  [0.053887, 0.302521],
  [0.052839, 0.303824],
  [0.051537, 0.304694],
  [0.05, 0.305],
  [0.05, 0.345],
  [0.05, 0.345],
  [0.057, 0.344662],
  [0.063975, 0.3425],
  [0.068129, 0.34],
  [0.073004, 0.335],
  [0.076079, 0.33],
  [0.081781, 0.315],
  [0.085835, 0.3],
  [0.089206, 0.28],
  [0.092397, 0.26],
  [0.095435, 0.24],
  [0.098968, 0.21],
  [0.102817, 0.18],
  [0.10785, 0.12],
  [0.109863, 0.09],
  [0.112212, 0.06],
  [0.11389, 0.03],
  [0.114561, 0.0],
];
const SLOT_TURN = 72;

/** The leg as GDL: a revolve of its profile, drawn at the root of the stack. */
const LEG_GDL =
  `RESOL 5\nROTx 18\nrevolve ${LEG_PROFILE.length}, 360, 63,\n` +
  LEG_PROFILE.map(([r, z], i) => `${r}, ${z}, 1` + (i + 1 < LEG_PROFILE.length ? "," : "")).join("\n") +
  "\n";

/** n slots as the chair cuts them: turned from -90 by 72 each time, then the stack is emptied. */
function slotsGdl(n: number): string {
  if (n === 0) return "";
  const rows = SLOT_ROWS.map(([x, y], i) => `${x}, ${y}, 13` + (i + 1 < SLOT_ROWS.length ? "," : "")).join("\n");
  return `rotz -90\nfor I=1 to ${n}\ncutpolya ${SLOT_ROWS.length},2,0,\n${rows}\nrotz ${SLOT_TURN}\nnext I\nDEL TOP\n`;
}

/** Whether a point lies in a polygon (even-odd rule). */
function inPolygon(x: number, y: number, ring: readonly [number, number][]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
}

/** Whether a world point lies in slot i: the slot's frame is turned by -90 + SLOT_TURN * i about z. */
function inSlot(x: number, y: number, i: number): boolean {
  const a = ((-90 + SLOT_TURN * i) * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  return inPolygon(c * x + s * y, -s * x + c * y, SLOT_ROWS);
}

/** Whether a point is inside a closed mesh: an odd number of hits of a ray from it (Möller–Trumbore). */
function insideMesh(p: readonly number[], faces: readonly Face[]): boolean {
  const d = [0.3712, 0.6841, 0.6297];
  let hits = 0;
  for (const f of faces) {
    for (let k = 1; k + 1 < f.pts.length; k++) {
      const a = f.pts[0], b = f.pts[k], c = f.pts[k + 1];
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
      const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
      if (Math.abs(det) < 1e-12) continue;
      const s = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
      if (u < 0 || u > 1) continue;
      const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
      const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
      if (v < 0 || u + v > 1) continue;
      const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
      if (t > 1e-9) hits++;
    }
  }
  return hits % 2 === 1;
}

{
  const leg = runGdl(LEG_GDL);
  const legFaces = leg.model.out.flatMap((b) => b.faces);
  check(leg.model.out.length === 1 && leg.model.out[0].closed, `the chair's leg is one closed body (${leg.model.out.length} bodies)`);
  const faces0 = legFaces.length;
  const legVol = signedVolume(legFaces.map((f) => ({ pts: f.pts })));
  const coord = (k: number): number[] => legFaces.flatMap((f) => f.pts.map((p) => p[k]));
  const min = [0, 1, 2].map((k) => Math.min(...coord(k)));
  const max = [0, 1, 2].map((k) => Math.max(...coord(k)));
  const boxVol = (max[0] - min[0]) * (max[1] - min[1]) * (max[2] - min[2]);
  // Monte Carlo over the leg's box: which samples are in the leg, and which slots take each one
  const N = 300_000;
  let seed = 12345;
  // a 32-bit generator: products of 31-bit seeds lose their low bits as floats, so Math.imul keeps them exact
  const rnd = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const samples: { inLeg: boolean; mask: number }[] = [];
  for (let s = 0; s < N; s++) {
    const p = [min[0] + rnd() * (max[0] - min[0]), min[1] + rnd() * (max[1] - min[1]), min[2] + rnd() * (max[2] - min[2])];
    const inLeg = insideMesh(p, legFaces);
    let mask = 0;
    if (inLeg) for (let i = 0; i < 5; i++) if (inSlot(p[0], p[1], i)) mask |= 1 << i;
    samples.push({ inLeg, mask });
  }
  const legMC = (samples.filter((q) => q.inLeg).length / N) * boxVol;
  check(Math.abs(legVol - legMC) <= 0.02 * legMC, `the leg's volume matches its Monte Carlo estimate (${legVol.toFixed(6)} vs ${legMC.toFixed(6)})`);
  for (let n = 1; n <= 5; n++) {
    const r = runGdl(slotsGdl(n) + LEG_GDL);
    const faces = r.model.out.reduce((acc, b) => acc + b.faces.length, 0);
    const vol = r.model.out.reduce((acc, b) => acc + signedVolume(b.faces.map((f) => ({ pts: f.pts }))), 0);
    const kept = (samples.filter((q) => q.inLeg && (q.mask & ((1 << n) - 1)) === 0).length / N) * boxVol;
    const bound = faces0 * SLOT_ROWS.length * n;
    console.log(`     ${n} cut${n > 1 ? "s" : ""}: ${r.model.out.length} bodies, ${faces} faces (bound ${bound}), volume ${vol.toFixed(6)} vs Monte Carlo ${kept.toFixed(6)}`);
    const tag = `${n} slot cut${n > 1 ? "s" : ""}`;
    check(r.model.out.length > 0 && faces <= bound, `${tag}: faces stay within the bound (${faces} <= ${bound})`);
    check(Math.abs(vol - kept) <= 0.02 * kept, `${tag}: volume is the leg's minus the slots (within 2% of the Monte Carlo)`);
    check(warnCount(r.warnings) === 0, `${tag}: no warnings`);
  }
}


console.log(`stats: ${JSON.stringify(stats)}`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all passed");
