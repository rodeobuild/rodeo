// Checks the Curved Wall kind's facts with numbers under Node. Run from web/:
//   npx tsx src/features/building/kinds/curvedWall.check.ts
// Builds the kind with given settings and tests its solids (radii, heights, volumes, closed parts,
// openings), its plan's items, the arc's length and angle, the popups, the follow rule and problem().

import type { RecordValue } from "../../../core/index.ts";
import { contextOf, renderBuilding } from "../engine.ts";
import { valuesOf, type BuildingKind } from "../kind.ts";
import { volume, type Built, type Face, type SolidPart } from "../kit.ts";
import { WALL_BUILD_UPS } from "../wallBuildUps.ts";
import { curvedWall } from "./curvedWall.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

const ctx = contextOf(50, "Millimeters");
const kind: BuildingKind = curvedWall;
type Given = Record<string, RecordValue>;
const build = (given: Given = {}): Built => renderBuilding(kind, given, ctx);
const problemOf = (given: Given): string | null => kind.problem?.(valuesOf(kind, given)) ?? null;

const HALF = JSON.stringify([{ x: 0, y: 0 }, { x: 2000, y: 2000 }, { x: 4000, y: 0 }]);
const MIRRORED = JSON.stringify([{ x: 0, y: 0 }, { x: 2000, y: -2000 }, { x: 4000, y: 0 }]);
const QUARTER = JSON.stringify([{ x: 0, y: 0 }, { x: 585.8, y: 1414.2 }, { x: 2000, y: 2000 }]);
const THREE_QUARTER = JSON.stringify([{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 1000, y: -1000 }]);
const SHALLOW = JSON.stringify([{ x: 0, y: 0 }, { x: 3000, y: 400 }, { x: 6000, y: 0 }]);
const BRICK = "Brick | Brick Red | 102 | 0 | -150; Insulated Cavity | Mineral Wool | 100; Blockwork | Blockwork | 100; Plaster | Plaster | 13";

const part = (b: Built, role: string): SolidPart => {
  const p = b.solids.find((s) => s.role === role);
  if (!p) throw new Error(`no part ${role}`);
  return p;
};
const cornersOf = (faces: readonly Face[]): number[][] => faces.flatMap((f) => Array.from({ length: f.length / 3 }, (_, i) => [f[i * 3], f[i * 3 + 1], f[i * 3 + 2]]));
const allFaces = (b: Built): Face[] => b.solids.flatMap((p) => p.faces);
const radialOf = (c: number[], cx: number, cy: number): number => Math.hypot(c[0] - cx, c[1] - cy);
const ringOf = (b: Built, cx: number, cy: number): { min: number; max: number } => {
  const rs = cornersOf(allFaces(b)).map((c) => radialOf(c, cx, cy));
  return { min: Math.min(...rs), max: Math.max(...rs) };
};
const zRange = (faces: readonly Face[]): { min: number; max: number } => {
  const zs = cornersOf(faces).map((c) => c[2]);
  return { min: Math.min(...zs), max: Math.max(...zs) };
};
const allClosed = (b: Built): boolean => b.solids.every((p) => volume(p.faces) > 0);

// ---- the half circle with the starting build-up ----
{
  const b = build({ Path: HALF });
  check(b.data?.Length === ctx.len(Math.PI * 2000), `a half circle of radius 2000 has length pi x 2000 (${b.data?.Length})`);
  check(b.data?.Angle === "180.0°", `a half circle's Angle is 180.0 degrees (${b.data?.Angle})`);
  check(b.data?.Radius === ctx.len(2000), `a half circle's Radius is 2000 (${b.data?.Radius})`);
  check(b.data?.Thickness === ctx.len(315), `the starting build-up is 315 thick (${b.data?.Thickness})`);
  check(b.solids.map((p) => p.role).join(",") === "Brick,Insulated Cavity,Blockwork,Plaster", `one part per layer, outside first (${b.solids.map((p) => p.role).join(", ")})`);
  check(allClosed(b), "every part of the half circle is closed, faces out");
  const rr = ringOf(b, 2000, 0);
  check(near(rr.max, 2157.5, 1) && near(rr.min, 1842.5, 1), `the outermost radius is 2157.5 and the innermost 1842.5 (${rr.max.toFixed(2)}, ${rr.min.toFixed(2)})`);
  const brick = zRange(part(b, "Brick").faces);
  check(near(brick.min, -150, 1e-6) && near(brick.max, 2700, 1e-6), `the brick stands from Bottom - 150 to the top (${brick.min} to ${brick.max})`);
  for (const role of ["Insulated Cavity", "Blockwork", "Plaster"]) {
    const z = zRange(part(b, role).faces);
    check(near(z.min, 0, 1e-6) && near(z.max, 2700, 1e-6), `${role} stands from Bottom to the top (${z.min} to ${z.max})`);
  }
  // each layer's volume against the sector of its radii times its height
  const layers: [string, number, number, number][] = [["Brick", 2157.5, 2055.5, 2850], ["Insulated Cavity", 2055.5, 1955.5, 2700], ["Blockwork", 1955.5, 1855.5, 2700], ["Plaster", 1855.5, 1842.5, 2700]];
  for (const [role, ro, ri, h] of layers) {
    const want = (Math.PI / 2) * (ro * ro - ri * ri) * h;
    const got = volume(part(b, role).faces);
    check(near(got, want, 0.01 * want), `${role}'s volume is within 1% of (pi/2)(ro² - ri²) x height (${(got / 1e9).toFixed(4)} m³ vs ${(want / 1e9).toFixed(4)})`);
  }
  check(b.plan.length === 4, `the plan is one band per layer with no openings (${b.plan.length} items)`);
  const area = ctx.area(6283.1853 * 2700);
  check(b.data?.Area === area, `the elevation's Area is length x height with no openings (${b.data?.Area})`);
}

// ---- the mirrored arc turns the other way; the first layer stays on the left of travel ----
{
  const b = build({ Path: MIRRORED });
  check(b.data?.Angle === "180.0°", `the mirrored arc sweeps 180.0 degrees (${b.data?.Angle})`);
  const brick = ringOf({ solids: [part(b, "Brick")], plan: [] }, 2000, 0);
  check(near(brick.max, 1944.5, 1) && near(brick.min, 1842.5, 1), `the mirrored arc: the brick is on the centre side (${brick.min.toFixed(2)} to ${brick.max.toFixed(2)})`);
  // travel at the arc's bottom point runs in +x, so its left is +y, the centre side
  const brickAtMiddle = cornersOf(part(b, "Brick").faces).filter((c) => Math.abs(c[0] - 2000) < 1);
  check(brickAtMiddle.length > 0 && brickAtMiddle.every((c) => c[1] > -2000 + 1), "the brick is on the left of travel at the middle of the mirrored arc");
  check(allClosed(b), "every part of the mirrored arc is closed");
}
{
  const b = build({ Path: HALF });
  const brickAtMiddle = cornersOf(part(b, "Brick").faces).filter((c) => Math.abs(c[0] - 2000) < 1);
  check(brickAtMiddle.length > 0 && brickAtMiddle.every((c) => c[1] > 2000 - 1), "the brick is on the left of travel (outside, clockwise) at the top of the half circle");
}

// ---- FlipSides puts the first layer on the right: the brick is the innermost ----
{
  const b = build({ Path: HALF, FlipSides: true });
  const rr = ringOf(b, 2000, 0);
  const brick = ringOf({ solids: [part(b, "Brick")], plan: [] }, 2000, 0);
  check(near(brick.min, 1842.5, 1) && near(brick.max, 1944.5, 1), `FlipSides: the brick is the innermost layer (${brick.min.toFixed(2)} to ${brick.max.toFixed(2)})`);
  check(near(rr.max, 2157.5, 1) && near(rr.min, 1842.5, 1), `FlipSides keeps the same overall radii (${rr.min.toFixed(2)} to ${rr.max.toFixed(2)})`);
  check(allClosed(b), "every part with FlipSides is closed");
}

// ---- Bottom lifts everything ----
{
  const b = build({ Path: HALF, Bottom: 3000 });
  const all = zRange(allFaces(b));
  check(near(all.min, 2850, 1e-6) && near(all.max, 5700, 1e-6), `Bottom 3000 lifts everything by 3000 (${all.min} to ${all.max})`);
}

// ---- a shallow arc and a quarter circle ----
{
  const b = build({ Path: SHALLOW });
  const R = Math.hypot(3000, 11050);
  const want = (2 * Math.asin(3000 / R) * 180) / Math.PI;
  const got = parseFloat(String(b.data?.Angle));
  check(near(got, want, 0.05), `a shallow arc's Angle is ${want.toFixed(2)} degrees (${b.data?.Angle})`);
  check(allClosed(b), "every part of the shallow arc is closed");
}
{
  const b = build({ Path: QUARTER });
  check(b.data?.Angle === "90.0°", `a quarter circle's Angle is 90.0 degrees (${b.data?.Angle})`);
  const rr = ringOf(b, 2000, 0);
  check(near(rr.max, 2157.5, 1) && near(rr.min, 1842.5, 1), `the quarter circle's radii are 2000 +- 157.5 (${rr.min.toFixed(2)} to ${rr.max.toFixed(2)})`);
}

// ---- a tight three-quarter circle ----
{
  const b = build({ Path: THREE_QUARTER });
  check(b.data?.Angle === "270.0°", `a three-quarter circle's Angle is 270.0 degrees (${b.data?.Angle})`);
  check(b.data?.Length === ctx.len(1.5 * Math.PI * 1000), `a three-quarter circle of radius 1000 has length 1.5 pi x 1000 (${b.data?.Length})`);
  check(allClosed(b), "every part of the three-quarter circle is closed");
}

// ---- Openings ----
const OPEN_DOOR = "3141.6 | 1000 | 2100 | 0";
const OPEN_WINDOW = "3141.6 | 1000 | 1200 | 900";
{
  const solid = build({ Path: HALF });
  const cut = build({ Path: HALF, Openings: OPEN_DOOR });
  const drop = volume(allFaces(solid)) - volume(allFaces(cut));
  const want = 1000 * 315 * 2100;
  check(near(drop, want, 0.03 * want), `a door 1000 wide and 2100 high drops the volume by about 1000 x 315 x 2100 (${(drop / 1e9).toFixed(4)} m³ of ${(want / 1e9).toFixed(4)})`);
  check(allClosed(cut), "every part with a door is closed");
  // no face's centre lies inside the opening: angle of the opening's middle is pi/2 (the top), 1000 mm wide on the centre line
  const inside = cornersOf(allFaces(cut)).length;
  let bad = 0;
  for (const f of allFaces(cut)) {
    const n = f.length / 3;
    const c = [0, 0, 0];
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) c[k] += f[i * 3 + k] / n;
    const theta = Math.atan2(c[1], c[0] - 2000);
    const s = (Math.PI - theta) * 2000;
    if (s > 2641.6 + 1 && s < 3641.6 - 1 && c[2] > 0 + 1 && c[2] < 2100 - 1) bad++;
  }
  check(bad === 0 && inside > 0, `no face's centre lies inside the door opening (${bad} inside)`);
  // above the head the brick stands again, and below the sill it still stands
  const brickAbove = cornersOf(part(cut, "Brick").faces).some((c) => Math.abs(c[0] - 2000) < 1 && c[2] > 2100 + 1 && c[1] > 1900);
  check(brickAbove, "the brick stands above the door's head");
  check(cut.plan.length === 8, `a door breaks each of the four layers' bands in plan (${cut.plan.length} items)`);
}
{
  const win = build({ Path: HALF, Openings: OPEN_WINDOW });
  check(win.plan.length === 7, `a window draws its bands whole, with two sides and a glass line (${win.plan.length} items)`);
  check(allClosed(win), "every part with a window is closed");
  const solid = build({ Path: HALF });
  const drop = volume(allFaces(solid)) - volume(allFaces(win));
  const want = 1000 * 315 * (2100 - 900);
  check(near(drop, want, 0.03 * want), `a window 1000 wide and 1200 high drops the volume by about 1000 x 315 x 1200 (${(drop / 1e9).toFixed(4)} m³)`);
}

// ---- Smooth sets the pieces: 42 for the half circle at 150, and 8 to 128 in all ----
{
  const at150 = build({ Path: HALF });
  check(part(at150, "Brick").faces.length === 6 * 42, `at 150 mm a half circle is 42 pieces (${part(at150, "Brick").faces.length / 6})`);
  const coarse = build({ Path: HALF, Smooth: 1000 });
  check(part(coarse, "Brick").faces.length === 6 * 8, `at 1000 mm the arc is never fewer than 8 pieces (${part(coarse, "Brick").faces.length / 6})`);
  const fine = build({ Path: HALF, Smooth: 10 });
  check(part(fine, "Brick").faces.length === 6 * 128, `the arc is never more than 128 pieces (${part(fine, "Brick").faces.length / 6})`);
}

// ---- Bottom and height and layers ----
{
  const b = build({ Path: HALF, Height: 3000, Bottom: 0 });
  check(near(zRange(allFaces(b)).max, 3000, 1e-6), "Height 3000 stands the walls 3000 high");
}

// ---- problem() ----
{
  check(problemOf({ Path: HALF }) === null, "the starting settings are not a problem");
  check(/off the line/.test(problemOf({ Path: JSON.stringify([{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 4000, y: 0 }]) }) ?? ""), "three points on one line are a problem");
  check(problemOf({ Path: JSON.stringify([{ x: 0, y: 0 }, { x: 4000, y: 0 }]) }) !== null, "two points are a problem");
  check(problemOf({ Path: HALF, Height: 50 }) !== null, "a height under 100 is a problem");
  check(problemOf({ Path: HALF, Layers: "" }) !== null, "a wall with no layers is a problem");
  check(problemOf({ Path: HALF, Openings: "6000 | 1000 | 2100 | 0" }) !== null, "an opening past an end is a problem");
  check(problemOf({ Path: HALF, Openings: "3000 | 1000 | 2100 | 0; 3400 | 800 | 2100 | 0" }) !== null, "two overlapping openings are a problem");
  check(problemOf({ Path: HALF, Openings: "3000 | 0 | 2100 | 0" }) !== null, "an opening with no width is a problem");
  check(problemOf({ Path: HALF, Openings: "3000 | 1000" }) !== null, "an opening with no height is a problem");
  check(problemOf({ Path: HALF, Openings: "3141.6 | 1000 | 2100 | 0" }) === null, "a door in the middle is not a problem");
  check(problemOf({ Path: HALF, Layers: "Brick | Brick Red | 102 | 3000 | 0" }) !== null, "a layer whose offsets leave it no height is a problem");
}

// ---- the follow rule and the popup choices ----
{
  const changedBuildUp = curvedWall.follow!(valuesOf(kind, { BuildUp: "Solid Brick" }), ["BuildUp"]);
  check(changedBuildUp.Layers === WALL_BUILD_UPS.find((b) => b.label === "Solid Brick")!.layers, "choosing a build-up writes its layers");
  const typed = curvedWall.follow!(valuesOf(kind, { Layers: WALL_BUILD_UPS[2].layers }), ["Layers"]);
  check(typed.BuildUp === WALL_BUILD_UPS[2].label, "typing a build-up's own layers sets its popup");
  const own = curvedWall.follow!(valuesOf(kind, { Layers: "Skin | Render White | 20" }), ["Layers"]);
  check(own.BuildUp === "Custom", "typing layers of one's own sets the popup to Custom");
  for (const up of WALL_BUILD_UPS) {
    const given: Given = { Path: HALF, BuildUp: up.label, Layers: up.layers };
    const b = build(given);
    check(allClosed(b) && b.solids.length === up.layers.split(";").length, `build-up "${up.label}" builds with ${up.layers.split(";").length} closed layers`);
  }
  const custom = build({ Path: HALF, BuildUp: "Custom", Layers: BRICK });
  check(allClosed(custom), "the Custom popup builds from its own layers");
}

// ---- a mark is text outside the wall, and the Angle with a longer Path uses first, middle and last ----
{
  const b = build({ Path: HALF, Mark: "W1" });
  check(b.plan.some((p) => p.shape.kind === "text" && p.shape.text === "W1"), "a mark is text in the plan");
  const more = JSON.stringify([{ x: 0, y: 0 }, { x: 500, y: 300 }, { x: 2000, y: 2000 }, { x: 3500, y: 300 }, { x: 4000, y: 0 }]);
  const five = build({ Path: more });
  check(five.data?.Angle === "180.0°", `a longer Path uses its first, middle and last points (${five.data?.Angle})`);
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures) process.exit(1);
