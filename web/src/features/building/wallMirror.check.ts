// Checks that a wall holding a door and a window keeps them when it is mirrored or turned, and that one undo
// puts the wall back. Run from web/: node_modules/.bin/tsx src/features/building/wallMirror.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { STARTING_TYPES, templateOf } from "./wallTypes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "mirror.vwx");
const layer = s.doc.layers()[0].id;
const stud = STARTING_TYPES.find((t) => t.name === "Stud Partition")!;
const wall = s.addWall(layer, { x: 0, y: 0 }, { x: 6000, y: 0 }, templateOf(stud.layers, 2400)!);
const door = s.addWallInsert(wall, "Door", [{ name: "DoorWidth", type: 7, value: 900 }], {}, { x: 2000, y: 0 }, { x0: -450, x1: 450, z0: 0, z1: 2100 });
const win = s.addWallInsert(wall, "Window", [{ name: "Width", type: 7, value: 1200 }], {}, { x: 4200, y: 0 }, { x0: -600, x1: 600, z0: 900, z1: 2100 });
const alongOf = (id: string): number | undefined => s.wallInsertPlace(id)?.along;
const before = { door: alongOf(door), win: alongOf(win), wallLen: s.doc.wall(wall)?.thickness };
check(before.door !== undefined && before.win !== undefined, `a wall with a door and a window (${before.door}, ${before.win})`);

// mirror about the line x = 3000: x becomes 6000 - x
s.transformObjects([wall], { a: -1, b: 0, c: 0, d: 1, e: 6000, f: 0 });
const spotD = s.wallSpot(wall, { x: 4000, y: 0 }).along;
const spotW = s.wallSpot(wall, { x: 1800, y: 0 }).along;
check(Math.abs((alongOf(door) ?? NaN) - spotD) < 1, `the door moves to the mirrored side (along ${alongOf(door)}, want ${spotD})`);
check(Math.abs((alongOf(win) ?? NaN) - spotW) < 1, `the window moves to the mirrored side (along ${alongOf(win)}, want ${spotW})`);
check(s.wallInsertPlace(door)?.wall === wall && s.wallInsertPlace(win)?.wall === wall, "both stay in the same wall");
check(s.wallInsertPlace(door)?.hole?.z1 === 2100 && s.wallInsertPlace(win)?.hole?.z0 === 900, "their heights are kept");

// one undo puts the wall and both openings back where they were
s.undo();
check(alongOf(door) === before.door && alongOf(win) === before.win && s.doc.wall(wall)?.thickness === before.wallLen, "one undo restores the wall, the door and the window");

// a quarter turn about the wall's start
s.transformObjects([wall], { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 });
check(s.wallInsertPlace(door)?.wall === wall && s.wallInsertPlace(win)?.wall === wall, "a turned wall keeps its door and window");
check(Math.abs((alongOf(door) ?? NaN) - before.door!) < 1 && Math.abs((alongOf(win) ?? NaN) - before.win!) < 1, "a turned wall keeps their places along it");
s.undo();
check(alongOf(door) === before.door, "undo after the turn restores the door");

// a copy, pasted 3 m up: the copy holds its own door and window, where the wall's stand along it
const pasted = s.pasteObjects(layer, s.copyObjects([wall]), 0, 3000);
const copyWall = pasted.find((id) => s.doc.wall(id));
const copyInserts = s.doc.objects(layer).map((o) => o.id).filter((id) => s.wallInsertPlace(id)?.wall === copyWall);
check(copyWall !== undefined && copyInserts.length === 2, `a pasted copy has its door and window (${copyInserts.length})`);
check(copyInserts.map((id) => Math.round(s.wallInsertPlace(id)!.along)).sort().join() === [before.door!, before.win!].map(Math.round).sort().join(), "the copy's openings are where the wall's are");
check(s.wallInsertPlace(door)?.wall === wall && s.wallInsertPlace(win)?.wall === wall, "the original keeps its own door and window after a copy");

console.log(failures ? `${failures} failed` : "all checks passed");
process.exit(failures ? 1 : 0);
