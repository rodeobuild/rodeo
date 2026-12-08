// A tilted symbol placement moved, turned or mirrored in plan keeps its axes square: its third axis, which leans in
// plan once the placement is tilted, takes the plan transform with the other two. Run from web/:
//   npx tsx src/export/symbolTiltMove.check.ts

import { modelOf } from "@rodeo.build/vwx/scene3d";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const s = openVwx(blankDrawing("mm"), "symbol-tilt-move.vwx");
const layer = s.createLayer("Parts", "design", 1);
const [box] = s.extrudeObjects([s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 })], 2000);
s.createSymbol([box], "Post", { x: 0, y: 0 });
const post = s.doc.symbolDefs().find((d) => d.name === "Post");
if (!post) throw new Error("the symbol was not made");
const placed = s.insertSymbol(layer, post.index, { x: 0, y: 0 });

/** the placement's 12 numbers: the images of the x, y and z axes, then where the origin goes */
const matrixOf = (id: string): readonly number[] => {
  const model = modelOf(s.doc, new Set([layer]), true);
  const found = model.layers.flatMap((l) => l.objects).find((o) => o.id === id);
  if (!found?.instance) throw new Error("the placement is not in the model");
  return found.instance.matrix;
};
const axes = (m: readonly number[]): number[][] => [m.slice(0, 3), m.slice(3, 6), m.slice(6, 9)];
const dot = (u: number[], v: number[]): number => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const near = (a: readonly number[], b: readonly number[], tol = 1e-9): boolean => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const square = (m: readonly number[]): boolean => {
  const [x, y, z] = axes(m);
  return Math.abs(dot(x, y)) < 1e-9 && Math.abs(dot(x, z)) < 1e-9 && Math.abs(dot(y, z)) < 1e-9;
};

// tilted 30 degrees about x: y rises, z leans to -y
s.rotateObjects3D([placed], [1, 0, 0], 30, [0, 0, 0]);
const c = Math.cos(Math.PI / 6);
const sn = Math.sin(Math.PI / 6);
const tilted = matrixOf(placed);
check(near(tilted, [1, 0, 0, 0, c, sn, 0, -sn, c, 0, 0, 0]), `the tilt about x (${tilted.map((v) => +v.toFixed(4)).join(" ")})`);

// then turned a quarter in plan about (1000, 0): every axis turns, heights stay
s.transformObjects([placed], { a: 0, b: 1, c: -1, d: 0, e: 1000, f: -1000 });
const turned = matrixOf(placed);
check(square(turned), "turned in plan after the tilt, the axes stay square");
check(near(turned, [0, 1, 0, -c, 0, sn, sn, 0, c, 1000, -1000, 0]), `each axis is the tilted one turned a quarter in plan, the origin at (1000, -1000) (${turned.map((v) => +v.toFixed(4)).join(" ")})`);

// mirrored in plan about x = 0: the axes stay square, and the placement's handedness flips
s.transformObjects([placed], { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 });
const mirrored = matrixOf(placed);
const [x, y, z] = axes(mirrored);
const det = x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
check(square(mirrored) && Math.abs(det + 1) < 1e-9, `mirrored in plan, the axes stay square and the determinant is -1 (${det.toFixed(6)})`);
check(near(mirrored, [0, 1, 0, c, 0, sn, -sn, 0, c, -1000, -1000, 0]), "each axis's x is negated, its y and height kept");

// an upright placement moved in plan is unchanged but for its origin
const upright = s.insertSymbol(layer, post.index, { x: 5000, y: 0 });
s.transformObjects([upright], { a: 1, b: 0, c: 0, d: 1, e: 250, f: 750 });
check(near(matrixOf(upright), [1, 0, 0, 0, 1, 0, 0, 0, 1, 5250, 750, 0]), "an upright placement moved in plan keeps its axes");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
