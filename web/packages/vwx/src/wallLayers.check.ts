// Checks walls made of layers on a blank drawing. Run from web/:
//   npx tsx packages/vwx/src/wallLayers.check.ts
// A template id carries its layers and reads back; a wall drawn with one has a band in plan and a
// solid in 3D for each layer, in its colour, at its offsets; two such walls mitre at a corner; a
// door set in one cuts every layer; its height changes; another build-up takes its place; undo and
// a save and reopen keep it.

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { paler, plainWallSize, plainWallTemplate, type PlainWallLayer } from "./wallLayers.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 0.5): boolean => Math.abs(a - b) <= tol;

const cavity: PlainWallLayer[] = [
  { color: "#a4553f", thickness: 102, bottomOffset: -150 },
  { color: "#f0d98a", thickness: 100 },
  { color: "#a9a6a0", thickness: 100, topOffset: 225 },
  { color: "#efece4", thickness: 13, topOffset: 225 },
];
const id = plainWallTemplate(2700, cavity);
const size = plainWallSize(id);
check(size?.thickness === 315 && size.height === 2700 && size.layers?.length === 4 && size.layers[0].bottomOffset === -150 && size.layers[2].topOffset === 225, "a template id carries its layers and reads back");
check(plainWallSize("plain-wall:200:2700")?.layers === null && plainWallSize("plain-wall:200:2700:nonsense")?.thickness === 200 && plainWallSize("wall-7") === null, "a plain size has no layers, bad layers are a plain size, another id is no plain wall");
check(paler("#000000", 0.5) === "#808080" && paler("#ffffff") === "#ffffff", "a paler colour is part way to white");

const s = openVwx(blankDrawing("mm"), "walls.vwx");
const layer = s.doc.layers()[0].id;
const css = (index: number): string => s.doc.colors().find((c) => c.index === index)?.css.toLowerCase() ?? "";

const a = s.addWall(layer, { x: 0, y: 0 }, { x: 5000, y: 0 }, id);
{
  const w = s.doc.wall(a)!;
  check(near(w.thickness, 315) && near(w.top - w.bottom, 2700), `the wall is the layers' thickness and the height asked (${w.thickness} thick, ${w.top - w.bottom} high)`);
  const meshes = s.doc.model3d().filter((m) => m.objectId === a);
  check(meshes.length === 4, `it has a solid for each layer (${meshes.length})`);
  const colours = meshes.map((m) => m.color.toLowerCase());
  check(cavity.every((l) => colours.includes(l.color)), `each solid is its layer's colour (${colours.join(", ")})`);
  const span = (m: (typeof meshes)[number], k: number): [number, number] => {
    let [lo, hi] = [Infinity, -Infinity];
    for (let i = k; i < m.triangles.length; i += 3) {
      lo = Math.min(lo, m.triangles[i]);
      hi = Math.max(hi, m.triangles[i]);
    }
    return [lo, hi];
  };
  const brick = meshes.find((m) => m.color.toLowerCase() === "#a4553f")!;
  const block = meshes.find((m) => m.color.toLowerCase() === "#a9a6a0")!;
  check(near(span(brick, 2)[0], -150) && near(span(brick, 2)[1], 2700), `the outer leaf runs 150 below the foot to the top (${span(brick, 2).map(Math.round).join(" to ")})`);
  check(near(span(block, 2)[0], 0) && near(span(block, 2)[1], 2475), `the inner leaf stops 225 below the top (${span(block, 2).map(Math.round).join(" to ")})`);
  // drawn along +x, the first layer is on the left: +y
  check(near(span(brick, 1)[1], 157.5) && near(span(brick, 1)[0], 55.5), `the first layer is on the wall's left (${span(brick, 1).map((v) => v.toFixed(1)).join(" to ")})`);
  check(near(span(brick, 0)[0], 0) && near(span(brick, 0)[1], 5000), "each solid runs the wall's length");
  const plans = s.doc.objects(layer).filter((o) => o.parentId === a && o.shape?.kind === "polygon");
  check(plans.length === 4, `it has a band in plan for each layer (${plans.length})`);
  const fills = plans.map((p) => css(p.attrs?.fillBack ?? -1));
  check(cavity.every((l) => fills.includes(paler(l.color))), `each band is filled its layer's paler colour (${fills.join(", ")})`);
}

// a second wall from the first's end, mitred at the corner
const b = s.addWall(layer, { x: 5000, y: 0 }, { x: 5000, y: 4000 }, id, undefined, { before: a });
{
  const mine = s.doc.model3d().filter((m) => m.objectId === a);
  let far = -Infinity;
  for (const m of mine) for (let i = 0; i < m.triangles.length; i += 3) far = Math.max(far, m.triangles[i]);
  check(far > 5100 && far < 5160, `the first wall's outer face runs on to the mitre (to x = ${far.toFixed(1)})`);
  check(s.doc.model3d().filter((m) => m.objectId === b).length === 4, "the second wall has its four layers");
}

// a door in the first wall cuts every layer
{
  const before = s.doc.model3d().filter((m) => m.objectId === a).reduce((sum, m) => sum + m.triangles.length, 0);
  let door = "";
  let failed = "";
  try {
    door = s.addWallInsert(a, "Door", [{ name: "DoorWidth", type: 7, value: 900 }], {}, { x: 2500, y: 0 }, { x0: -450, x1: 450, z0: 0, z1: 2100 });
  } catch (err) {
    failed = (err as Error).message;
  }
  check(door !== "" && s.wallInsertPlace(door) !== null, `a door goes into a layered wall${failed ? ` (${failed})` : ""}`);
  if (door) {
    const note = s.takeWallNote();
    const after = s.doc.model3d().filter((m) => m.objectId === a).reduce((sum, m) => sum + m.triangles.length, 0);
    check(after > before && note === null, `every layer is cut round it (${before / 9} triangles, then ${after / 9}${note ? `; ${note.left} of ${note.of} left whole` : ""})`);
    // nothing of the wall is left inside the opening, a little above the floor
    let inside = 0;
    for (const m of s.doc.model3d().filter((x) => x.objectId === a && cavity.some((l) => l.color === x.color.toLowerCase()))) {
      for (let i = 0; i < m.triangles.length; i += 9) {
        const cx = (m.triangles[i] + m.triangles[i + 3] + m.triangles[i + 6]) / 3;
        const cz = (m.triangles[i + 2] + m.triangles[i + 5] + m.triangles[i + 8]) / 3;
        const cy = (m.triangles[i + 1] + m.triangles[i + 4] + m.triangles[i + 7]) / 3;
        // a face lying across the opening on a wall face (not the jambs, head or floor it gains)
        if (cx > 2150 && cx < 2850 && cz > 300 && cz < 1800 && (Math.abs(Math.abs(cy) - 157.5) < 1 || Math.abs(cy - 55.5) < 1)) inside++;
      }
    }
    check(inside === 0, `no face of the wall is left across the opening (${inside})`);
    s.undo();
    check(s.doc.model3d().filter((m) => m.objectId === a).reduce((sum, m) => sum + m.triangles.length, 0) === before, "undo closes it again");
  }
}

// taller
{
  s.setWallHeights(b, 0, 3000);
  const w = s.doc.wall(b)!;
  check(near(w.top, 3000), "its height changes");
  s.undo();
}

// another build-up in its place
{
  const stud = plainWallTemplate(2700, [
    { color: "#e9e6df", thickness: 13 },
    { color: "#e2c794", thickness: 89 },
    { color: "#e9e6df", thickness: 13 },
  ]);
  const c = s.addWall(layer, { x: 0, y: 6000 }, { x: 3000, y: 6000 }, id);
  const next = s.setWallStyle(c, stud);
  const w = s.doc.wall(next)!;
  check(near(w.thickness, 115) && s.doc.model3d().filter((m) => m.objectId === next).length === 3 && s.doc.object(c) === null, `a wall takes another build-up in its place (${w.thickness} thick)`);
}

{
  const again = openVwx(s.doc.toBytes(), "walls.vwx");
  const walls = again.doc.objects(layer).filter((o) => o.parentId === null && again.doc.wall(o.id));
  check(walls.length === 3 && again.doc.model3d().filter((m) => m.objectId === a).length === 4, `saved and reopened, the walls and their layers are there (${walls.length} walls)`);
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
