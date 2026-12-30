// Checks the box test for 3D selection (view3dBox.ts): a window takes what lies wholly inside, a crossing
// what it touches, a corner behind the eye takes nothing, and a box inside a face or across a line counts.
// Run from web/: node --import tsx src/app/view3dBox.check.ts

import { boxTakes, objectsInBox, type ObjectOnScreen, type ScreenBox } from "./view3dBox.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const box: ScreenBox = { x0: 100, y0: 100, x1: 200, y1: 200 };
/** a triangle from three corners */
const tri = (a: [number, number], b: [number, number], c: [number, number]): number[] => [a[0], a[1], b[0], b[1], c[0], c[1]];
const obj = (id: number, tris: number[] = [], segs: number[] = []): ObjectOnScreen => ({ id, tris, segs });

// a window takes what is wholly inside
check(boxTakes(box, false, obj(1, tri([120, 120], [180, 120], [150, 180]))), "a triangle inside is taken by a window");
check(!boxTakes(box, false, obj(2, tri([120, 120], [260, 120], [150, 180]))), "a triangle poking out is not taken by a window");
check(boxTakes(box, true, obj(3, tri([120, 120], [260, 120], [150, 180]))), "the same triangle is taken by a crossing");
check(!boxTakes(box, true, obj(4, tri([0, 0], [50, 0], [0, 50]))), "a triangle wholly outside is taken by neither");
check(!boxTakes(box, false, obj(5, tri([0, 0], [50, 0], [0, 50]))), "a triangle wholly outside is not a window hit");

// a box lying inside a big face (no corner of the face is in the box) is a crossing hit
const big = obj(6, tri([0, 0], [1000, 0], [0, 1000]));
check(boxTakes(box, true, big), "a box inside a big triangle is crossed");
check(!boxTakes(box, false, big), "a box inside a big triangle does not window it");

// an edge crossing the box, with no corner inside it
const cross = obj(7, tri([50, 150], [250, 150], [150, 400]));
check(boxTakes(box, true, cross), "an edge passing through the box is crossed");
check(!boxTakes(box, true, obj(8, tri([0, 0], [90, 0], [0, 90]))), "a triangle next to the box corner is not crossed");

// lines
check(boxTakes(box, false, obj(9, [], [120, 120, 180, 180])), "a line inside is taken by a window");
check(!boxTakes(box, false, obj(10, [], [120, 120, 300, 120])), "a line poking out is not taken by a window");
check(boxTakes(box, true, obj(11, [], [0, 150, 300, 150])), "a line across the box is crossed");
check(!boxTakes(box, true, obj(12, [], [0, 50, 300, 50])), "a line above the box is not crossed");
check(boxTakes(box, true, obj(13, [], [0, 0, 150, 150])), "a line with one end in the box is crossed");
check(boxTakes(box, true, obj(14, [], [0, 200, 200, 0])), "a diagonal line through the corner is crossed");
check(!boxTakes(box, true, obj(15, [], [0, 300, 300, 300])), "a line below the box is not crossed");

// a corner behind the eye (NaN) takes nothing: not a window, and not a crossing through that corner
const nan = NaN;
check(!boxTakes(box, false, obj(16, tri([120, 120], [180, 120], [nan, nan]))), "a corner behind the eye stops a window");
check(!boxTakes(box, true, obj(17, tri([nan, nan], [nan, nan], [nan, nan]))), "a triangle wholly behind the eye is not crossed");
check(!boxTakes(box, true, obj(18, [], [nan, nan, 150, 150])), "a segment with a corner behind the eye is not crossed");

// empty objects are taken by neither
check(!boxTakes(box, false, obj(19)), "an object with no points is not taken by a window");
check(!boxTakes(box, true, obj(20)), "an object with no points is not crossed");

// a list of objects: the ids in order
const list = [obj(30, tri([120, 120], [180, 120], [150, 180])), obj(31, tri([0, 0], [50, 0], [0, 50])), obj(32, [], [120, 120, 180, 120]), obj(33, tri([120, 120], [260, 120], [150, 180]))];
check(objectsInBox(box, false, list).join() === "30,32", `a window takes 30 and 32 (${objectsInBox(box, false, list)})`);
check(objectsInBox(box, true, list).join() === "30,32,33", `a crossing takes 30, 32 and 33 (${objectsInBox(box, true, list)})`);

// many objects: quick and right (a few thousand small objects in a grid, the box round the middle ones)
const grid: ObjectOnScreen[] = [];
for (let i = 0; i < 4000; i++) {
  const x = (i % 80) * 10, y = Math.floor(i / 80) * 10;
  grid.push(obj(i, tri([x, y], [x + 4, y], [x, y + 4])));
}
const t0 = performance.now();
const hits = objectsInBox({ x0: 200, y0: 100, x1: 400, y1: 200 }, false, grid);
const ms = performance.now() - t0;
check(hits.length === 200, `grid window takes the 200 small triangles inside it (${hits.length})`);
check(hits.every((id) => ((id % 80) * 10) >= 200 && ((id % 80) * 10 + 4) <= 400), "every object the grid window takes is inside it");
check(ms < 200, `4000 objects in ${ms.toFixed(1)} ms`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("view3dBox ok");
