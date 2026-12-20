// A symbol's meshes show in Top/Plan as a mesh on a layer does (its rims and folds from above), placed through each
// instance's 3D matrix: upright, turned about z, stood up by a tilt, and through a nested instance; a symbol with a
// 2D drawing of its own shows only that. Run from web/:
//   npx tsx packages/vwx/src/symbolMeshPlan.check.ts

import { flatFaces } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { placedPlanLines } from "./planLines.ts";
import type { BBox } from "./types.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const session = openVwx(blankDrawing("mm"), "symbol-mesh-plan.vwx");
const layer = session.doc.layers()[0];
// a flat 10 mm plate, one face, in its own frame
const plate = [[0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]];
const at = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, z];
const quarter = (x: number, y: number): number[] => [0, 1, 0, -1, 0, 0, 0, 0, 1, x, y, 0];
// turned a quarter about x: y goes up, z goes to -y, so the plate stands up along x
const stood = (x: number, y: number): number[] => [1, 0, 0, 0, 0, 1, 0, -1, 0, x, y, 0];
session.addMeshModel(layer.id, {
  symbols: [
    { name: "Plate", content: { parts: [flatFaces(plate)] } },
    { name: "Labelled plate", content: { parts: [flatFaces(plate)], shapes: [{ shape: { kind: "rect", x0: 0, y0: 0, x1: 4, y1: 4 } }] } },
    { name: "Holder", content: { instances: [{ symbol: 0, matrix: at(0, 50, 0) }] } },
  ],
  top: {
    instances: [
      { symbol: 0, matrix: at(100, 0, 0) },
      { symbol: 0, matrix: quarter(200, 0) },
      { symbol: 0, matrix: stood(300, 0) },
      { symbol: 2, matrix: quarter(400, 0) },
      { symbol: 1, matrix: at(500, 0, 0) },
    ],
  },
});

const objects = session.doc.objects(layer.id);
const plans = objects.filter((o) => o.planLines && o.parentId);
const placed = new Map(plans.map((o) => [o, placedPlanLines(o)!]));
const boxOf = (lines: Float64Array): BBox => {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let i = 0; i < lines.length; i += 2) {
    b.x0 = Math.min(b.x0, lines[i]);
    b.x1 = Math.max(b.x1, lines[i]);
    b.y0 = Math.min(b.y0, lines[i + 1]);
    b.y1 = Math.max(b.y1, lines[i + 1]);
  }
  return b;
};
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const has = (x0: number, y0: number, x1: number, y1: number): boolean =>
  plans.some((o) => {
    const b = boxOf(placed.get(o)!);
    return near(b.x0, x0) && near(b.y0, y0) && near(b.x1, x1) && near(b.y1, y1);
  });
const said = plans.map((o) => JSON.stringify(boxOf(placed.get(o)!))).join(" ");

check(plans.length === 4, `four placed plates show from above, the labelled one not (${plans.length}: ${said})`);
check(has(100, 0, 110, 10) && plans.some((o) => o.planLines!.length === 16), "an upright plate shows its four edges where it is placed");
const upright = plans.filter((o) => o.planPlace);
check(upright.length === 3 && upright.every((o) => o.planLines === upright[0].planLines), `the upright placements share one array of the plate's own lines, each with its placement (${upright.length})`);
check(plans.filter((o) => !o.planPlace).length === 1, "the tilted one has its lines seen from above, placed, with no placement of its own");
check(has(190, 0, 200, 10), "one turned a quarter about z shows turned");
check(has(300, 0, 310, 0), "one stood up by a tilt about x shows as its edge, a line along x");
check(has(340, 0, 350, 10), "one placed through a nested instance shows through both placements");
check(!plans.some((o) => boxOf(placed.get(o)!).x0 >= 500), "a symbol with a 2D drawing of its own shows only that, not its mesh");
check(plans.every((o) => o.bounds !== undefined && near(o.bounds.x0, boxOf(placed.get(o)!).x0) && near(o.bounds.y1, boxOf(placed.get(o)!).y1)), "each one's bounds are its plan lines' box");
const label = objects.find((o) => o.parentId && o.shape?.kind === "rect");
check(!!label && near(label.shape!.bbox!.x0, 500) && near(label.shape!.bbox!.x1, 504), "the labelled plate's own 2D drawing shows");

console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures > 0) process.exit(1);
