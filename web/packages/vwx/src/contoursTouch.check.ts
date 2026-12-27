// Checks what a plane exactly on a face, an edge or a corner of a body cuts (contours.ts's contourAtTs, the cut of
// Create Contours and Cut 2D Section). Touching is not cutting: when no corner of the body lies strictly past the plane,
// no contour is made, whichever side the body lies on. A body the plane runs through, and a plane through the middle of
// stacked halves whose shared edges lie on it (the cut at a level both halves meet), still gives one contour. Plain
// TypeScript; the module is held to the same values by contoursWasm.check.ts. Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/vwx/src/contoursTouch.check.ts

import { contourAtTs, type Axis } from "./contours.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** the 12 triangles of the box [x0,x1] x [y0,y1] x [z0,z1] */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (x: number, y: number, z: number) => [x, y, z];
  const quad = (a: number[], b: number[], d: number[], e: number[]) => [...a, ...b, ...d, ...a, ...d, ...e];
  return [
    ...quad(c(x0, y0, z0), c(x1, y0, z0), c(x1, y1, z0), c(x0, y1, z0)),
    ...quad(c(x0, y0, z1), c(x1, y0, z1), c(x1, y1, z1), c(x0, y1, z1)),
    ...quad(c(x0, y0, z0), c(x1, y0, z0), c(x1, y0, z1), c(x0, y0, z1)),
    ...quad(c(x0, y1, z0), c(x1, y1, z0), c(x1, y1, z1), c(x0, y1, z1)),
    ...quad(c(x0, y0, z0), c(x0, y1, z0), c(x0, y1, z1), c(x0, y0, z1)),
    ...quad(c(x1, y0, z0), c(x1, y1, z0), c(x1, y1, z1), c(x1, y0, z1)),
  ];
}
const cutsOf = (tris: number[], axis: Axis, at: number): number => contourAtTs(tris, axis, at).length;

// the wall: x 0..1000, y -100..100, z 0..2700
const WALL = box(0, -100, 0, 1000, 100, 2700);
check(cutsOf(WALL, 1, -100) === 0, "a plane on the wall's left face (y = -100) cuts nothing");
check(cutsOf(WALL, 1, 100) === 0, "a plane on the wall's right face (y = 100) cuts nothing");
check(cutsOf(WALL, 1, -101) === 0 && cutsOf(WALL, 1, 101) === 0, "a plane just off either face cuts nothing");
check(cutsOf(WALL, 1, 0) === 1, "a plane through the middle still cuts one closed outline");
check(cutsOf(WALL, 2, 0) === 0, "a plane on the bottom face (z = 0) cuts nothing");
check(cutsOf(WALL, 2, 2700) === 0, "a plane on the top face (z = 2700) cuts nothing");
check(cutsOf(WALL, 2, 1000) === 1, "a plane through the wall's height still cuts one outline");
check(cutsOf(WALL, 0, 0) === 0, "a plane on the left end (x = 0) cuts nothing");
check(cutsOf(WALL, 0, 1000) === 0, "a plane on the right end (x = 1000) cuts nothing");
check(cutsOf(WALL, 0, 500) === 1, "a plane through the wall's length still cuts one outline");

// a box: a plane through its edge, its side and its far face
const CUBE = box(0, 0, 0, 1000, 1000, 1000);
check(cutsOf(CUBE, 1, 0) === 0, "a plane through the box's edge (y = 0) cuts nothing");
check(cutsOf(CUBE, 0, 0) === 0, "a plane on the box's side face (x = 0) cuts nothing");
check(cutsOf(CUBE, 1, 1000) === 0, "a plane on the far face (y = 1000) cuts nothing");
check(cutsOf(CUBE, 1, 500) === 1, "a plane through the box cuts one outline");

// the coordinator's two cases: stacked halves cut at the level they meet, and sloping ground with points at that height
const HALVES = [...box(0, 0, 0, 1000, 1000, 1000), ...box(0, 0, 1000, 1000, 1000, 2000)];
check(cutsOf(HALVES, 2, 1000) === 1, "a column of two stacked halves cut at their shared level gives one contour");
const c = (x: number, y: number, z: number) => [x, y, z];
const GROUND = [
  ...c(0, 0, 0), ...c(1000, 0, 1000), ...c(0, 1000, 0),
  ...c(1000, 0, 1000), ...c(1000, 1000, 1000), ...c(0, 1000, 0),
  ...c(1000, 0, 1000), ...c(2000, 0, 2000), ...c(2000, 1000, 2000),
  ...c(1000, 0, 1000), ...c(2000, 1000, 2000), ...c(1000, 1000, 1000),
];
check(cutsOf(GROUND, 0, 500) === 1, "sloping ground cut across its length gives one chain");
const GROUND_AT = contourAtTs(GROUND, 2, 1000);
check(GROUND_AT.length === 1 && !GROUND_AT[0]!.closed, "sloping ground with points at the cut height gives one open chain");

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
