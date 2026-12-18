// node check: npx tsx src/app/raster/frameMath.check.ts
import assert from "node:assert/strict";
import { clipToShape, coverMatrix, pointInFrame, shapeCoverage } from "./frameMath.ts";
import { matApply } from "./perspectiveMath.ts";
import { newRaster } from "@rodeo.build/raster/types";

const box = { x0: 0, x1: 100, y0: 0, y1: 50 };
// a rectangle takes any point of its box, an ellipse only the points inside its outline
assert.equal(pointInFrame("rect", box, { x: 99, y: 49 }), true);
assert.equal(pointInFrame("rect", box, { x: 101, y: 10 }), false);
assert.equal(pointInFrame("ellipse", box, { x: 50, y: 25 }), true);
assert.equal(pointInFrame("ellipse", box, { x: 2, y: 2 }), false, "a corner is outside the ellipse");
assert.equal(pointInFrame("ellipse", box, { x: 10, y: 5 }), false, "near a corner of the box is outside the curve");

// cover: a 200 × 100 picture in a 100 × 100 frame scales to 200 × 100 and is cut at the sides
// (tall picture in a wide frame: 100 × 200 in 200 × 100 scales to 200 × 400, cut top and bottom)
const wide = coverMatrix(200, 100, 100, 100);
// the frame's left-top pixel is the picture's pixel (50, 0) and its centre is the picture's centre
const tl = matApply(wide, 0, 0);
assert.equal(Math.round(tl.x * 1000) / 1000, 50);
assert.equal(Math.round(tl.y * 1000) / 1000, 0);
const c = matApply(wide, 50, 50);
assert.ok(Math.abs(c.x - 100) < 1e-9 && Math.abs(c.y - 50) < 1e-9, "the frame centre is the picture centre");
const tall = coverMatrix(100, 200, 200, 100);
// the picture is scaled to 200 × 400 and centred: the frame's top-left shows the picture's (0, 75)
const tt = matApply(tall, 0, 0);
assert.ok(Math.abs(tt.x) < 1e-9 && Math.abs(tt.y - 75) < 1e-9, `tall picture cut top and bottom: ${tt.x}, ${tt.y}`);

// clipping: a rectangle keeps every pixel, an ellipse keeps the middle and clears the corners
const solid = newRaster(40, 40);
solid.data.fill(200);
const rect = clipToShape(solid, "rect");
assert.equal(rect.data[3], 200, "the rectangle keeps its alpha");
const ell = clipToShape(solid, "ellipse");
const alphaAt = (x: number, y: number): number => ell.data[(y * 40 + x) * 4 + 3];
assert.equal(alphaAt(20, 20), 200, "the centre of an ellipse is kept");
assert.equal(alphaAt(0, 0), 0, "a corner of an ellipse is cleared");
assert.ok(alphaAt(0, 20) < 200 && alphaAt(0, 20) >= 0, "the edge is softened");
assert.equal(shapeCoverage("ellipse", 40, 40, 20, 20), 1);
assert.equal(shapeCoverage("ellipse", 40, 40, 0, 0), 0);

console.log("frameMath.check.ts: all checks pass");
