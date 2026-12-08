// Checks the sweep commands (./sweeps.ts) on small scripts written here: an extrusion, revolutions
// (whole and part turns), a ruled box, a straight sweep, a tube round a straight path and a patch.
// Each body's volume is compared with its exact value (Pappus for the revolutions, to within 1%
// for the polygon's own chords), and the bodies' faces must be finite. Nothing is thrown; a bad
// script is counted in the warnings the run reports.
//   npx tsx packages/archicad/src/gdl/sweeps.check.ts

import { parse } from "./parser.ts";
import { run } from "./interp.ts";
import { defaultState, Model3, Plan2, Space, type Body } from "./runtime.ts";
import { signedVolume } from "./prisms.ts";
import "./sweeps.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** Runs a 3D script and returns the bodies it made and the warnings it counted. */
function bodiesOf(src: string): { out: Body[]; warnings: Map<string, number> } {
  const space = new Space();
  const model = new Model3(space);
  const warnings = new Map<string, number>();
  run(parse(src), {
    script: "3d",
    vars: new Map(),
    globals: new Map(),
    space,
    model,
    plan: new Plan2(space),
    state: defaultState(),
    buffer: [],
    warnings,
  });
  return { out: model.out, warnings };
}

const faces = (out: Body[]) => out.flatMap((b) => b.faces);
const volume = (out: Body[]): number => out.reduce((s, b) => s + signedVolume(b.faces), 0);
const finiteAll = (out: Body[]): boolean => faces(out).every((f) => f.pts.every((p) => p.every((c) => Number.isFinite(c))));
const near = (a: number, b: number, rel: number): boolean => Math.abs(a - b) <= rel * Math.abs(b);

// EXTRUDE: the unit square up one metre is a cube of volume 1.
{
  const r = bodiesOf("EXTRUDE 4, 0, 0, 1, 1+2+4, 0,0,15, 1,0,15, 1,1,15, 0,1,15");
  check(r.out.length === 1 && r.out[0].closed && near(volume(r.out), 1, 1e-9), `EXTRUDE of a unit square by 1 is a closed cube of volume 1 (got ${volume(r.out).toFixed(6)})`);
  check(r.out.length === 1 && finiteAll(r.out), "EXTRUDE faces are finite");
}

// EXTRUDE with the caps left out: an open body with its sides only.
{
  const r = bodiesOf("EXTRUDE 4, 0, 0, 1, 4, 0,0,15, 1,0,15, 1,1,15, 0,1,15");
  check(r.out.length === 1 && !r.out[0].closed && r.out[0].faces.length === 4, "EXTRUDE with mask 4 is an open body of its four sides");
}

// Mask 4 is only the side that closes the profile (last point back to the first): the other sides are
// always there, as a desk lamp's shade (SWEEP 16 + 32) and a bathtub's ruled bowl (RULED 0) show.
{
  const e = bodiesOf("EXTRUDE 4, 0, 0, 1, 16+32, 0,0,15, 1,0,15, 1,1,15, 0,1,15");
  check(e.out.length === 1 && !e.out[0].closed && e.out[0].faces.length === 3, `EXTRUDE without 4 draws its sides but the closing one (got ${faces(e.out).length} faces)`);
  const c = bodiesOf("EXTRUDE 4, 0, 0, 1, 1+2, 0,0,15, 1,0,15, 1,1,15, 0,1,15");
  check(c.out.length === 1 && !c.out[0].closed && c.out[0].faces.filter((f) => f.pts.some((q) => q[2] === 0) && f.pts.some((q) => q[2] === 1)).length === 3, "EXTRUDE 1+2: both caps and three sides, still open");
  const s = bodiesOf("SWEEP 4, 2, 0, 1, 16+32, 0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,0, 0,0,1");
  check(s.out.length === 1 && s.out[0].faces.length === 3, `SWEEP 16+32 draws three sides of the square (got ${faces(s.out).length})`);
  const r = bodiesOf("RULED 4, 0, 0,0,15, 1,0,15, 1,1,15, 0,1,15, 0,0,1, 1,0,1, 1,1,1, 0,1,1");
  check(r.out.length === 1 && r.out[0].faces.length === 3, `RULED 0 draws the ruled surface between its curves, open at the closing side (got ${faces(r.out).length})`);
}

// REVOLVE of the rectangle x in [0, 1], y in [1, 2] about the x axis: a ring of volume 2·pi·1.5·1 = 3·pi.
{
  const r = bodiesOf("REVOLVE 4, 360, 1+2+4+8, 0,1,15, 1,1,15, 1,2,15, 0,2,15");
  check(r.out.length === 1 && r.out[0].closed && near(volume(r.out), 3 * Math.PI, 0.01), `REVOLVE 360 of the rectangle is the ring of volume 3*pi (got ${volume(r.out).toFixed(5)}, want ${(3 * Math.PI).toFixed(5)})`);
}

// The same rectangle through a quarter turn, capped at both ends: a quarter of the ring, 3*pi/4.
{
  const r = bodiesOf("REVOLVE 4, 90, 1+2+4+8, 0,1,15, 1,1,15, 1,2,15, 0,2,15");
  check(r.out.length === 1 && r.out[0].closed && near(volume(r.out), (3 * Math.PI) / 4, 0.01), `REVOLVE 90 capped is a quarter ring of volume 3*pi/4 (got ${volume(r.out).toFixed(5)})`);
}

// REVOLVE{2} with a negative turn reads the same profile and gives the same quarter ring.
{
  const r = bodiesOf("REVOLVE{2} 4, 0, -90, 4+8, 1, 0,1,15,1, 1,1,15,1, 1,2,15,1, 0,2,15,1");
  check(r.out.length === 1 && near(volume(r.out), (3 * Math.PI) / 4, 0.01), `REVOLVE{2} of -90 capped is the quarter ring (got ${volume(r.out).toFixed(5)})`);
}

// RULED between a unit square at z 0 and the same square at z 1: a box of volume 1.
{
  const r = bodiesOf("RULED 4, 1+2+4, 0,0,15, 1,0,15, 1,1,15, 0,1,15, 0,0,1, 1,0,1, 1,1,1, 0,1,1");
  check(r.out.length === 1 && r.out[0].closed && near(volume(r.out), 1, 1e-9), `RULED of two squares is a box of volume 1 (got ${volume(r.out).toFixed(6)})`);
}

// SWEEP along a straight path is an extrusion: the unit square up one metre, volume 1.
{
  const r = bodiesOf("SWEEP 4, 2, 0, 1, 7, 0,0,15, 1,0,15, 1,1,15, 0,1,15, 0,0,0, 0,0,1");
  check(r.out.length === 1 && r.out[0].closed && near(volume(r.out), 1, 1e-9), `SWEEP along a straight path is the cube (got ${volume(r.out).toFixed(6)})`);
}

// SWEEP's path starts in the profile's plane: one given from z 0.2 to 1.2 is moved down to 0..1 (the reference: it
// "is moved along the z axis to start on the x-y plane"), as an office chair's backrest relies on.
{
  const r = bodiesOf("SWEEP 4, 2, 0, 1, 7, 0,0,15, 1,0,15, 1,1,15, 0,1,15, 0,0,0.2, 0,0,1.2");
  const zs = r.out.flatMap((b) => b.faces.flatMap((f) => f.pts.map((p) => p[2])));
  check(near(Math.min(...zs), 0, 1e-9) && near(Math.max(...zs), 1, 1e-9), `SWEEP's path is moved to start at z 0 (got ${Math.min(...zs)}..${Math.max(...zs)})`);
}

// TUBE of a regular octagon of circumradius 1 round a straight path of 4 nodes: the two inner
// sections at z 1 and z 2 make a tube one metre long, of volume 2*sqrt(2) (the octagon's area).
{
  const oct: string[] = [];
  for (let k = 0; k < 8; k++) oct.push(`${Math.cos((k * Math.PI) / 4).toFixed(9)}, ${Math.sin((k * Math.PI) / 4).toFixed(9)}, 15`);
  const r = bodiesOf(`TUBE 8, 4, 1+2, ${oct.join(", ")}, 0,0,0,0, 0,0,1,0, 0,0,2,0, 0,0,3,0`);
  check(r.out.length === 1 && r.out[0].closed && near(volume(r.out), 2 * Math.SQRT2, 1e-6), `TUBE of an octagon along a straight path is a prism of volume 2*sqrt(2) (got ${volume(r.out).toFixed(6)})`);
}

// TUBE's section stands upright whichever way a level path runs: a profile from w 0 to 0.3 (Recreation Center's
// glass-shoe gutter) stands on the path along +x, -x, +y and -y alike, its x across level.
for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
  const r = bodiesOf(`TUBE 4, 4, 1+2, -0.01,0,15, 0.01,0,15, 0.01,0.3,15, -0.01,0.3,15, ${-dx},${-dy},0,0, 0,0,0,0, ${dx},${dy},0,0, ${2 * dx},${2 * dy},0,0`);
  const zs = r.out.flatMap((b) => b.faces.flatMap((f) => f.pts.map((p) => p[2])));
  check(near(Math.min(...zs), 0, 1e-9) && near(Math.max(...zs), 0.3, 1e-9), `TUBE along ${dx},${dy} stands its profile up from the path (z ${Math.min(...zs).toFixed(3)}..${Math.max(...zs).toFixed(3)})`);
}

// TUBEA of a square round a bent path: an open profile needs no caps, and a bent path still gives a body.
{
  const r = bodiesOf("TUBEA 2, 4, 1+2, 0,0,15, 0.5,0,15, 0,0,0, 0,0,1, 1,0,1, 1,0,2");
  check(r.out.length === 1 && finiteAll(r.out) && faces(r.out).length > 0, "TUBEA of an open profile round a bent path gives finite faces");
}

// COONS of the four edges of a unit square lying flat: a flat patch of area 1, open.
{
  const r = bodiesOf("COONS 3, 3, 4+8+16+32, 0,0,0, 0.5,0,0, 1,0,0, 0,0,0, 0,0.5,0, 0,1,0, 0,0,0, 0.5,0,0, 1,0,0, 0,1,0, 0,0.5,0, 0,1,0, 1,0,0, 1,0.5,0, 1,1,0");
  check(r.out.length === 1 && !r.out[0].closed && finiteAll(r.out), "COONS of a flat square boundary gives an open finite patch");
}

// MESH: a flat 1 × 1 base at height 1 with its sides and base: a closed cube of volume 1.
{
  const r = bodiesOf("MESH 1, 1, 2, 2, 1+4, 1,1,1,1");
  check(r.out.length === 1 && r.out[0].closed && near(volume(r.out), 1, 1e-9), `MESH of a flat unit field with base and sides is a cube of volume 1 (got ${volume(r.out).toFixed(6)})`);
}

// MASS: a square outline at z 0 with the skirt 1 below: a closed block of volume 1.
{
  const r = bodiesOf("MASS 1, 2, 3, 4, 0, 1+4, -1, 0,0,0,15, 1,0,0,15, 1,1,0,15, 0,1,0,15");
  check(r.out.length === 1 && r.out[0].closed && near(volume(r.out), 1, 1e-9), `MASS of a unit square with a skirt of 1 is a block of volume 1 (got ${volume(r.out).toFixed(6)})`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
