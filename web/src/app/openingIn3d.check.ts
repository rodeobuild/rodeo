// Checks the pick maths for a click on a door or window drawn in its wall in 3D (openingIn3d.ts inOpeningGap) and the
// heights a door or window's parameters give (doorWindowDraw.ts openingHeights), with no session. Run from web/:
//   node_modules/.bin/tsx --expose-gc src/app/openingIn3d.check.ts

import { inOpeningGap, openingHeights } from "./doorWindowDraw.ts";

let failed = 0;
const ok = (cond: boolean, what: string): void => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
};

// a wall along x from 0 to 4000, 200 thick, on a layer at 0 elevation; a door gap from x 1000 to 1900 (plan), a window from 2800 to 3600
const wall = { start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, thickness: 200 };
const doorBox = { x0: 1000, y0: -100, x1: 1900, y1: 100 };
const door = openingHeights({ DoorHeight: 2100 }, "Door");
const winHead = openingHeights({ Height: 1200, Elevation: 900, ElevationSetAt: "Sill of Window" }, "Window");
const winHeadSet = openingHeights({ Height: 1200, Elevation: 2100, ElevationSetAt: "Head of Window" }, "Window");

ok(door?.sill === 0 && door?.head === 2100, "a door's heights: floor to its height");
ok(winHead?.sill === 900 && winHead?.head === 2100, "a window set by sill: sill and sill plus height");
ok(winHeadSet?.sill === 900 && winHeadSet?.head === 2100, "a window set by head: head less height to head");
ok(openingHeights({}, "Door") === null && openingHeights({ Height: 1 }, "Window") === null, "missing parameters give no heights");

// the leaf: inside the gap, under the head
ok(inOpeningGap({ x: 1400, y: 0, z: 1000 }, wall, doorBox, door, 0), "a point in the door's gap, under the head, is in the opening");
// the same plan point above the door's head is the wall over it
ok(!inOpeningGap({ x: 1400, y: 0, z: 2300 }, wall, doorBox, door, 0), "above the door's head is not the door");
// the wall beside the door, at the same height
ok(!inOpeningGap({ x: 800, y: 0, z: 1000 }, wall, doorBox, door, 0), "the wall beside the door is not the door");
// the wall's face (its thickness) at the door's plan extent: still in the band
ok(inOpeningGap({ x: 1400, y: 90, z: 1000 }, wall, doorBox, door, 0), "the face of the wall across the gap, inside its thickness, is in it");
ok(!inOpeningGap({ x: 1400, y: 150, z: 1000 }, wall, doorBox, door, 0), "a point off the wall's face is not in it");
// a layer elevation lifts the opening, and the heights with it
ok(inOpeningGap({ x: 1400, y: 0, z: 3500 }, wall, doorBox, door, 3000), "a layer at 3000 lifts the door: 3500 is under its head");
ok(!inOpeningGap({ x: 1400, y: 0, z: 1000 }, wall, doorBox, door, 3000), "a layer at 3000: 1000 is below the door");
// a window: between the sill and the head only
const winBox = { x0: 2800, y0: -100, x1: 3600, y1: 100 };
ok(inOpeningGap({ x: 3200, y: 0, z: 1500 }, wall, winBox, winHead, 0), "a point between the window's sill and head is in it");
ok(!inOpeningGap({ x: 3200, y: 0, z: 500 }, wall, winBox, winHead, 0), "below the window's sill is the wall under it");
ok(!inOpeningGap({ x: 3200, y: 0, z: 2500 }, wall, winBox, winHead, 0), "above the window's head is the wall over it");
// no heights (a plug-in door from another program): plan extent only, as 2D does
ok(inOpeningGap({ x: 1400, y: 0, z: 2900 }, wall, doorBox, null, 0), "no heights: the plan extent alone counts");

console.log(failed === 0 ? "all checks passed" : `${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
