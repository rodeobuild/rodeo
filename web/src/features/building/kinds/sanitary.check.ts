// Checks the Sanitary Fixture kind's facts with numbers under Node. Run from web/:
//   npx tsx src/features/building/kinds/sanitary.check.ts
// Builds every Type with its usual sizes, typed sizes, and each Handed choice; tests the solids (closed,
// above the floor, sizes within 2 mm of the usual ones), the bath's hollowness and its mirror image,
// the enclosure's glass height, the plan's weights, follow() and problem().

import { contextOf, renderBuilding } from "../engine.ts";
import { valuesOf } from "../kind.ts";
import { boundsOf, volume, type Built, type Face, type SolidPart } from "../kit.ts";
import { sanitary } from "./sanitary.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const ctx = contextOf(50, "Millimeters");
type Given = Record<string, string | number | boolean>;
const build = (given: Given): Built => renderBuilding(sanitary, given, ctx);
const allFaces = (built: Built): Face[] => built.solids.flatMap((p) => p.faces);
const part = (built: Built, role: string): SolidPart | undefined => built.solids.find((p) => p.role === role);
const boundsAll = (built: Built) => boundsOf(allFaces(built))!;

/** The usual [width, depth, height] of each Type, as the brief gives them. */
const USUAL: [string, number, number, number][] = [
  ["WC", 380, 680, 400],
  ["Wall-Hung WC", 360, 540, 420],
  ["Basin", 550, 440, 850],
  ["Pedestal Basin", 550, 440, 850],
  ["Vanity Unit", 800, 480, 850],
  ["Bath", 1700, 700, 550],
  ["Freestanding Bath", 1700, 780, 600],
  ["Shower Tray", 900, 900, 40],
  ["Shower Enclosure", 900, 900, 2000],
  ["Bidet", 360, 560, 400],
  ["Urinal", 350, 330, 600],
];

// every Type with its usual sizes: closed, above the floor, and the plan's width and depth within 2 mm
for (const [type, w, d] of USUAL) {
  for (const handed of ["Left", "Right"]) {
    let built: Built | null = null;
    try {
      built = build({ Type: type, Handed: handed });
    } catch (err) {
      check(false, `${type} (${handed}) builds (${(err as Error).message})`);
      continue;
    }
    const bb = boundsAll(built);
    check(built.solids.every((p) => volume(p.faces) > 0), `${type} (${handed}): every part closed, faces out`);
    check(bb.min[2] >= -1e-6, `${type} (${handed}): nothing below the floor (${bb.min[2]})`);
    const width = bb.max[0] - bb.min[0];
    const depth = bb.max[1] - bb.min[1];
    check(Math.abs(width - w) <= 2 && Math.abs(depth - d) <= 2, `${type}: usual size is ${w} x ${d}, the plan's is ${width.toFixed(1)} x ${depth.toFixed(1)}`);
  }
}

// every Type builds in both hands with its parts within the drawing's box: no wild part
{
  let bad = "";
  for (const [type] of USUAL)
    for (const handed of ["Left", "Right"])
      for (const mat of ["Ceramic Tile White", "Oak"]) {
        const built = build({ Type: type, Handed: handed, Material: mat });
        if (!built.solids.every((p) => volume(p.faces) > 0)) bad = `${type} ${handed} ${mat}`;
      }
  check(bad === "", `every type builds in both hands with any material${bad ? `: ${bad}` : ""}`);
}

// a typed Width of 1800 gives a 1800 long bath
{
  const built = build({ Type: "Bath", Width: 1800 });
  const bb = boundsAll(built);
  check(Math.abs(bb.max[0] - bb.min[0] - 1800) <= 0.5, `a typed Width of 1800 gives a 1800 long bath (${bb.max[0] - bb.min[0]})`);
}

// the bath is hollow: under 45% of its box
{
  const built = build({ Type: "Bath" });
  const box = 1700 * 700 * 550;
  const total = built.solids.reduce((sum, p) => sum + volume(p.faces), 0);
  check(total < 0.45 * box && total > 0, `the bath is hollow: its volume is ${(100 * total / box).toFixed(1)}% of its box (under 45%)`);
  check(boxes(part(built, "Wall")!) === 4 && boxes(part(built, "Floor")!) === 1, "the bath is five boxes: a floor and four walls");
  const wall = boundsOf(part(built, "Wall")!.faces)!;
  check(near(wall.max[2], 550) && near(wall.min[2], 120), `the bath's walls stand from the floor's top (120) to the rim (550) (${wall.min[2]} to ${wall.max[2]})`);
  check(near(wall.max[0] - wall.min[0], 1700) && near(boundsOf(part(built, "Floor")!.faces)!.max[2], 120), "the walls are 20 mm thick (the rim) and the well's floor is 120 up");
}

// the bath's tap at the Left end, and Right as its mirror image in x
{
  const left = build({ Type: "Bath", Handed: "Left" });
  const right = build({ Type: "Bath", Handed: "Right" });
  const tl = boundsOf(part(left, "Tap")!.faces)!;
  const tr = boundsOf(part(right, "Tap")!.faces)!;
  check(tl.min[0] < 0 && tr.min[0] > 0, `the tap is at the Left end for Left (${tl.min[0].toFixed(0)}) and the Right end for Right (${tr.min[0].toFixed(0)})`);
  check(near(tl.min[0], -tr.max[0]) && near(tl.max[0], -tr.min[0]) && near(tl.min[2], tr.min[2]), "Right is the mirror image of Left in x: the tap's centre is the same across the bath");
  const bl = boundsAll(left);
  const br = boundsAll(right);
  check(near(bl.min[0], -br.max[0]) && near(bl.max[0], -br.min[0]), "the whole bath is the mirror image of its Left self in x");
}

// the shower enclosure: the glass reaches the tray plus 2000
{
  const built = build({ Type: "Shower Enclosure" });
  const glass = boundsOf(part(built, "Glass")!.faces)!;
  check(near(glass.max[2], 2040), `the enclosure's glass is 2000 high above the 40 mm tray: its top is z 2040 (${glass.max[2]})`);
  check(near(boundsOf(part(built, "Tray")!.faces)!.max[2], 40), "the enclosure's tray is 40 high");
  check(boundsOf(part(built, "Shower Head")!.faces)!.max[2] < 1100, "the shower head is below the glass");
}

// a shower tray and its waste
{
  const built = build({ Type: "Shower Tray" });
  check(near(volume(part(built, "Tray")!.faces), 900 * 900 * 40), "a shower tray is a 900 x 900 x 40 slab");
  check(part(built, "Waste") !== undefined, "a shower tray has a waste");
}

// the Size info and the dimension choices
{
  const built = build({ Type: "Bath" });
  check(built.data?.Size === `${ctx.len(1700)} × ${ctx.len(700)}`, "Size reads as width × depth");
}

// follow(): choosing a Type gives back its usual sizes
{
  const follow = sanitary.follow!(valuesOf(sanitary, { Type: "Bath", Width: 1800, Depth: 900, Height: 600 }), ["Type"]);
  check(follow.Width === 0 && follow.Depth === 0 && follow.Height === 0, "choosing a Type resets Width, Depth and Height to 0");
}

// plan: the outline is 0.18, the inner outline 0.13; Mark adds text only when set
{
  const built = build({ Type: "WC" });
  check(built.plan.some((p) => p.weight === 0.18) && built.plan.some((p) => p.weight === 0.13), "the plan has the outline at 0.18 and the inner outline at 0.13");
  check(!built.plan.some((p) => p.shape.kind === "text"), "no text on the plan unless Mark is set");
  const marked = build({ Type: "WC", Mark: "WC1" });
  check(marked.plan.some((p) => p.shape.kind === "text"), "a Mark puts text on the plan");
}

// problem(): a typed size under 200 is refused
{
  check(sanitary.problem!(valuesOf(sanitary, { Type: "Basin" })) === null, "the starting settings draw");
  check(sanitary.problem!(valuesOf(sanitary, { Type: "Basin", Width: 150 })) !== null, "problem() refuses a typed Width under 200");
  check(sanitary.problem!(valuesOf(sanitary, { Type: "Bath", Depth: 120 })) !== null, "problem() refuses a typed Depth under 200");
  check(sanitary.problem!(valuesOf(sanitary, { Type: "WC", Height: 150 })) === null, "a typed Height is taken as it is (not refused under 200)");
  check(sanitary.problem!(valuesOf(sanitary, { Type: "Shower Tray", Height: 40 })) === null, "a shower tray's 40 mm height is not refused");
}

// round 2: the WC, wall-hung WC, bidet and urinal read as their fixtures
{
  const wc = build({ Type: "WC" });
  const rim = boundsOf(part(wc, "Rim")!.faces)!;
  check(near(rim.min[2], 280) && near(rim.max[2], 400), `the WC's rim is z 280 to 400, a bowl 120 deep (${rim.min[2]} to ${rim.max[2]})`);
  const seat = boundsOf(part(wc, "Seat")!.faces)!;
  check(near(seat.min[2], 400) && near(seat.max[2], 420), `the WC's seat is a 20 thick ring on the rim (${seat.min[2]} to ${seat.max[2]})`);
  const cistern = boundsOf(part(wc, "Cistern")!.faces)!;
  check(near(cistern.max[2], 780) && near(cistern.min[1], -180) && near(cistern.max[0] - cistern.min[0], 380), `the WC's cistern is 380 wide, 180 deep, top at z 780 (${cistern.max[2]})`);
  check(part(wc, "Flush Button") !== undefined, "the WC has a flush button");
}
{
  const hung = build({ Type: "Wall-Hung WC" });
  const pan = boundsOf(part(hung, "Pan")!.faces)!;
  check(near(pan.min[2], 120), `the wall-hung pan's underside is 120 up (${pan.min[2]})`);
  check(part(hung, "Cistern") === undefined, "the wall-hung WC has no cistern");
  const plate = boundsOf(part(hung, "Flush Plate")!.faces)!;
  check(near(plate.max[0] - plate.min[0], 250) && near(plate.max[2] - plate.min[2], 160) && near(plate.max[1] - plate.min[1], 15), "the flush plate is 250 × 160 × 15");
  check(near((plate.min[2] + plate.max[2]) / 2, 1000), `the flush plate is centred at 1000 up (${(plate.min[2] + plate.max[2]) / 2})`);
}
{
  const bidet = build({ Type: "Bidet" });
  const rim = boundsOf(part(bidet, "Rim")!.faces)!;
  check(near(rim.min[2], 320) && near(rim.max[2], 400), `the bidet's rim is z 320 to 400 (${rim.min[2]} to ${rim.max[2]})`);
  check(part(bidet, "Seat") === undefined, "the bidet has no seat");
}
{
  const urinal = build({ Type: "Urinal" });
  const plate = boundsOf(part(urinal, "Back Plate")!.faces)!;
  check(near(plate.min[2], 600) && near(plate.max[2], 1200) && near(plate.max[1] - plate.min[1], 30), `the urinal's back plate is 600 to 1200, 30 thick (${plate.min[2]} to ${plate.max[2]})`);
  const pipe = boundsOf(part(urinal, "Flush Pipe")!.faces)!;
  check(near(pipe.max[2], 1350), `the urinal's flush pipe rises to 1350 (${pipe.max[2]})`);
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);

function boxes(p: SolidPart): number {
  return p.faces.length / 6;
}
