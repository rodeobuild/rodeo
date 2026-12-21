// Checks the viewports an Archicad import makes of the drawings placed on layouts (archicadLayouts.ts). Run from web/:
//   npx tsx src/app/archicadLayouts.check.ts
// A made-up plan and elevation go on a sheet: each viewport shows its own layer, at its scale and turn, the point it is given
// at the middle of its frame, cropped to its outline, with the classes its view hides hidden; a placeholder frame is fitted to
// what it shows; and it all comes back from the saved file.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type Affine, type Pt } from "@rodeo.build/vwx";
import type { ArchicadPlacedView, ArchicadView } from "@rodeo.build/archicad/building";
import { framed, placeDrawings } from "./archicadLayouts.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const land = (m: Affine, p: Pt): Pt => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });

const s = openVwx(blankDrawing("mm"), "layouts.vwx");
const none = s.doc.classes().find((c) => c.name === "None")!.index;
const walls = s.createClass("Walls");
const notes = s.createClass("Notes");
const plan = s.createLayer("Ground Floor", "design", 100);
const elevation = s.createLayer("South", "design", 50);
s.addObject(elevation, { kind: "rect", x0: -1000, y0: 0, x1: 5000, y1: 3000 });
const sheet = s.createLayer("A.01", "sheet");

const placed = (over: Partial<ArchicadPlacedView>): ArchicadPlacedView => ({ name: "Ground Floor", category: 0, storey: 0, scale: 100, angle: 0, box: { x0: 10, y0: 20, x1: 110, y1: 80 }, at: { x: 5000, y: 4000 }, ...over });
const outline = [{ x: 10, y: 20 }, { x: 110, y: 20 }, { x: 60, y: 80 }];
const drawings: ArchicadPlacedView[] = [
  placed({ hidden: [1] }),
  placed({ angle: Math.PI / 2, outline }),
  placed({ name: "South", storey: undefined, view: 0, scale: 50, box: { x0: 200, y0: 100, x1: 250.8, y1: 150.8 }, at: { x: 0, y: 0 }, unsized: 5 }),
  placed({ name: "Nowhere", storey: undefined, view: 9 }),
];
const views: ArchicadView[] = [
  { name: "South", sheet: false, items: [] },
  { name: "A.01", sheet: true, items: [], drawings },
];
let counts = { made: 0, failed: 0 };
s.batch(() => {
  counts = placeDrawings(s, { views, viewLayers: [elevation, sheet], storeyLayers: [plan], classes: [walls, notes], none });
});
check(counts.made === 3 && counts.failed === 1, `three drawings made viewports, the one showing nothing counted (${counts.made}, ${counts.failed})`);

const again = openVwx(s.doc.toBytes(), "again.vwx");
const sheetId = again.doc.layers().find((l) => l.name === "A.01")!.id;
const shown = again.doc.viewports(sheetId);
const names = new Map(again.doc.objects(sheetId).map((o) => [o.id, o.name]));
check(shown.length === 3, `they come back from the saved file (${shown.length})`);
const middle = { x: 60, y: 50 };
for (const [i, v] of shown.slice(0, 2).entries()) {
  const at = land(v.m, { x: 5000, y: 4000 });
  check(v.scale === 100 && near(at.x, middle.x) && near(at.y, middle.y), `drawing ${i + 1}: its point stands at the middle of its frame, at 1:100 (${at.x}, ${at.y})`);
}
const east = land(shown[1].m, { x: 6000, y: 4000 });
check(near(east.x, 60) && near(east.y, 60), `a drawing turned a quarter anticlockwise has its x up the sheet (${east.x}, ${east.y})`);
check(shown[0].classes.get(notes) === "hidden" && shown[0].classes.get(walls) === "visible", "the classes its view's layer combination hides are hidden in it, the rest shown");
check(!shown[1].classes.has(notes), "with no combination known, the classes keep their own visibility");
check(names.get(shown[0].id) === "Ground Floor (2)" && names.get(shown[1].id) === "Ground Floor (3)", `each has its drawing's name, numbered past the names in use (${[...names.values()].join(", ")})`);
const b = shown[2].clip;
const box = "x0" in b ? b : null;
check(box !== null && near(box.x0, 225.4 - 60) && near(box.x1, 225.4 + 60) && near(box.y0, 125.4 - 30) && near(box.y1, 125.4 + 30), `a placeholder frame is fitted to its view about its middle (${JSON.stringify(b)})`);

const corner = framed({ box: { x0: 0, y0: 0, x1: 50.8, y1: 50.8 }, at: { x: 0, y: 0 }, scale: 100, angle: 0, unsized: 1 }, { x0: 0, y0: 0, x1: 10000, y1: 5000 });
check(near(corner.box.x0, 0) && near(corner.box.y1, 50.8) && near(corner.box.x1, 100) && near(corner.box.y0, 0.8) && corner.at.x === 5000 && corner.at.y === 2500, "one anchored at its top left keeps that corner");
const kept = { box: { x0: 0, y0: 0, x1: 50.8, y1: 50.8 }, at: { x: 1, y: 2 }, scale: 100, angle: 0 };
check(framed(kept, { x0: 0, y0: 0, x1: 1, y1: 1 }).box === kept.box && framed({ ...kept, unsized: 5 }, null).box === kept.box, "a frame Archicad drew is kept, as is a placeholder of a view with nothing in it");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
