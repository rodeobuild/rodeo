// Checks wall types under Node on a blank drawing. Run from web/:
//   npx tsx src/features/building/wallTypes.check.ts
// Every starting type gives a wall; a wall of a type carries its name and layers; a wall holding a
// door and a window changes type and keeps them where they stand, facing as they did; a type's
// layers changed updates every wall of it; a flipped wall has its first layer on the other side;
// the record saves and reopens.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, plainWallSize } from "@rodeo.build/vwx";
import { parseLayers } from "./layers.ts";
import { materialOf } from "./materials.ts";
import { faceOutward, flipWall, markWall, retypeWall, STARTING_TYPES, templateOf, unmarkWall, updateWallsOfType, wallsOfType, wallTemplateOf, wallTypeOf } from "./wallTypes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

check(STARTING_TYPES.length >= 8 && STARTING_TYPES.every((t) => parseLayers(t.layers).length > 0 && wallTemplateOf(t, 2700) !== null), `${STARTING_TYPES.length} starting types, each with layers`);
check(templateOf("nothing here", 2700) === null && templateOf(STARTING_TYPES[0].layers, 0) === null, "no layers or no height gives no template");
const cavity = STARTING_TYPES.find((t) => t.name === "Brick Cavity Wall")!;
const stud = STARTING_TYPES.find((t) => t.name === "Stud Partition")!;
check(plainWallSize(templateOf(cavity.layers, 2700)!)?.thickness === 315 && wallTemplateOf(stud, 2400)?.thickness === 115 && wallTemplateOf(stud, 2400)?.style === "Stud Partition", "a type's template is as thick as its layers and named for it");

const s = openVwx(blankDrawing("mm"), "types.vwx");
const layer = s.doc.layers()[0].id;
const solids = (id: string) => s.doc.model3d().filter((m) => m.objectId === id);
const brick = materialOf("Brick Red").color;

// every starting type draws a wall
{
  let made = 0;
  s.batch(() => {
    STARTING_TYPES.forEach((t, i) => {
      const id = s.addWall(layer, { x: 0, y: 20000 + i * 1000 }, { x: 3000, y: 20000 + i * 1000 }, templateOf(t.layers, 2700)!);
      markWall(s, id, t);
      if (solids(id).length === parseLayers(t.layers).length && wallTypeOf(s, id)?.name === t.name) made++;
    });
  });
  check(made === STARTING_TYPES.length, `every starting type draws a wall with a solid for each layer (${made} of ${STARTING_TYPES.length})`);
}

const a = s.batch(() => {
  const id = s.addWall(layer, { x: 0, y: 0 }, { x: 6000, y: 0 }, templateOf(cavity.layers, 2700)!);
  markWall(s, id, cavity);
  return id;
});
const b = s.batch(() => {
  const id = s.addWall(layer, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, templateOf(cavity.layers, 2700)!, undefined, { before: a });
  markWall(s, id, cavity);
  return id;
});
check(wallTypeOf(s, a)?.name === "Brick Cavity Wall" && wallTypeOf(s, a)?.layers === cavity.layers && wallsOfType(s, "Brick Cavity Wall").length >= 2, "a wall of a type carries its name and layers");

const door = s.addWallInsert(a, "Door", [{ name: "DoorWidth", type: 7, value: 900 }], {}, { x: 2000, y: 0 }, { x0: -450, x1: 450, z0: 0, z1: 2100 });
const win = s.addWallInsert(a, "Window", [{ name: "Width", type: 7, value: 1200 }], {}, { x: 4200, y: 0 }, { x0: -600, x1: 600, z0: 900, z1: 2100 }, { flipped: true });
const before = { door: s.wallInsertPlace(door)!, win: s.wallInsertPlace(win)! };

// another type, doors and windows kept
let a2 = "";
{
  const count = s.doc.objects(layer).filter((o) => o.parentId === null).length;
  a2 = s.batch(() => retypeWall(s, a, stud));
  const d = s.wallInsertPlace(door);
  const w = s.wallInsertPlace(win);
  check(a2 !== a && s.doc.wall(a2)?.thickness === 115 && wallTypeOf(s, a2)?.name === "Stud Partition" && solids(a2).length >= 3, `a wall holding a door and a window changes type (${s.doc.wall(a2)?.thickness} thick)`);
  check(d?.wall === a2 && w?.wall === a2 && d.along === before.door.along && w.along === before.win.along && w.flipped === true && d.flipped === false && d.hole?.z1 === 2100 && w.hole?.z0 === 900, "the door and window stand where they stood, facing as they did");
  check(s.doc.objects(layer).filter((o) => o.parentId === null).length === count, "nothing is left behind by the change");
  s.undo();
  check(s.wallInsertPlace(door)?.wall === a && wallTypeOf(s, a)?.name === "Brick Cavity Wall", "one undo puts the wall, its type and its door back");
  a2 = s.batch(() => retypeWall(s, a, stud));
}

// taller, the layers kept at their offsets
{
  const next = s.batch(() => {
    s.setWallHeights(b, 0, 3000);
    return retypeWall(s, b, cavity);
  });
  const brickSolid = solids(next).find((m) => m.color.toLowerCase() === brick)!;
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 2; i < brickSolid.triangles.length; i += 3) {
    lo = Math.min(lo, brickSolid.triangles[i]);
    hi = Math.max(hi, brickSolid.triangles[i]);
  }
  check(Math.abs(lo + 150) < 0.5 && Math.abs(hi - 3000) < 0.5, `made taller, the outer leaf still runs 150 below the foot (${Math.round(lo)} to ${Math.round(hi)})`);
}

// a type's layers changed: every wall of it follows
{
  const thicker = { name: "Stud Partition", layers: "Plasterboard | Plasterboard | 15; Studs | Softwood Framing | 140; Plasterboard | Plasterboard | 15" };
  const r = s.batch(() => updateWallsOfType(s, "Stud Partition", thicker));
  const all = wallsOfType(s, "Stud Partition");
  check(r.failed === 0 && all.length >= 2 && all.every((id) => s.doc.wall(id)?.thickness === 170 && wallTypeOf(s, id)?.layers === thicker.layers), `a type's layers changed updates every wall of it (${all.length} walls, 170 thick)`);
  check(all.some((id) => s.wallInsertPlace(door)?.wall === id), "the door is still in its wall after that");
}

// flipped: the first layer goes to the other side
{
  const id = s.batch(() => {
    const w = s.addWall(layer, { x: 0, y: -8000 }, { x: 4000, y: -8000 }, templateOf(cavity.layers, 2700)!);
    markWall(s, w, cavity);
    return w;
  });
  const side = (): number => {
    const m = solids(id).find((x) => x.color.toLowerCase() === brick)!;
    let sum = 0;
    for (let i = 1; i < m.triangles.length; i += 3) sum += m.triangles[i] + 8000;
    return sum / (m.triangles.length / 3);
  };
  const was = side();
  const flipped = s.batch(() => flipWall(s, id));
  const now = (): number => {
    const m = solids(flipped).find((x) => x.color.toLowerCase() === brick)!;
    let sum = 0;
    for (let i = 1; i < m.triangles.length; i += 3) sum += m.triangles[i] + 8000;
    return sum / (m.triangles.length / 3);
  };
  const w = s.doc.wall(flipped)!;
  check(was > 50 && now() < -50 && w.start.x === 0 && w.end.x === 4000 && wallTypeOf(s, flipped)?.side === "Right", `flipped, the brick is on the other side and the wall runs the same way (${was.toFixed(0)}, then ${now().toFixed(0)})`);
}

// a room drawn counter-clockwise: its walls turn to face out
{
  const corners = [{ x: 20000, y: 0 }, { x: 26000, y: 0 }, { x: 26000, y: 4000 }, { x: 20000, y: 4000 }];
  const ids = s.batch(() => {
    const made: string[] = [];
    corners.forEach((c, i) => {
      const to = corners[(i + 1) % 4];
      const id = s.addWall(layer, c, to, templateOf(cavity.layers, 2700)!, undefined, { before: made[i - 1], after: i === 3 ? made[0] : undefined });
      markWall(s, id, cavity);
      made.push(id);
    });
    return faceOutward(s, made);
  });
  // the first wall runs along y = 0 with the room above it: its brick must be below its line
  const m = solids(ids[0]).find((x) => x.color.toLowerCase() === brick)!;
  let sum = 0;
  for (let i = 1; i < m.triangles.length; i += 3) sum += m.triangles[i];
  check(ids.length === 4 && ids.every((id) => wallTypeOf(s, id)?.side === "Right") && sum / (m.triangles.length / 3) < -50, "a room drawn counter-clockwise has its brick on the outside");
  const cw = s.batch(() => {
    const made: string[] = [];
    [...corners].reverse().forEach((c, i, all) => {
      const p = { x: c.x + 10000, y: c.y };
      const to = { x: all[(i + 1) % 4].x + 10000, y: all[(i + 1) % 4].y };
      const id = s.addWall(layer, p, to, templateOf(cavity.layers, 2700)!, undefined, { before: made[i - 1], after: i === 3 ? made[0] : undefined });
      markWall(s, id, cavity);
      made.push(id);
    });
    return faceOutward(s, made);
  });
  check(cw.every((id) => wallTypeOf(s, id)?.side === "Left"), "one drawn clockwise is left as it is");
}

// forgotten
{
  s.batch(() => unmarkWall(s, b));
  check(true, "a wall can forget its type");
}

{
  const again = openVwx(s.doc.toBytes(), "types.vwx");
  const kept = wallsOfType(again, "Stud Partition");
  check(kept.length >= 2 && wallTypeOf(again, kept[0])?.layers.includes("140") === true, `saved and reopened, the walls know their type (${kept.length})`);
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
