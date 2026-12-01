// node check: npx tsx src/app/raster/typeMaskLayout.check.ts
import assert from "node:assert/strict";
import { alphaMask, charCentre, columnTop, fontCss, horizontalLines, lineLeft, lineStep, pixelsOfPoints, verticalColumns } from "./typeMaskLayout.ts";

// 1.14 x size is Rodeo's line height: 72 pt is 82.08 pixels a line
assert.ok(Math.abs(lineStep(72) - 82.08) < 1e-9);

// 72 pt on a 72 ppi picture is 72 pixels; on 300 ppi it is 300
assert.equal(pixelsOfPoints(72, 72), 72);
assert.equal(pixelsOfPoints(72, 300), 300);
assert.equal(pixelsOfPoints(12, 144), 24);

// faces: bold and italic go in the font string, the regular face has neither
assert.equal(fontCss("Arial", "regular", 40), '40px "Arial", Arial, sans-serif');
assert.equal(fontCss("Georgia", "boldItalic", 20), 'italic bold 20px "Georgia", Arial, sans-serif');
assert.equal(fontCss("Verdana", "bold", 10), 'bold 10px "Verdana", Arial, sans-serif');

// horizontal alignment: the anchor is the left, middle or right of the line
assert.equal(lineLeft(100, "left"), 0);
assert.equal(lineLeft(100, "centre"), -50);
assert.equal(lineLeft(100, "right"), -100);

// horizontal lines: the first baseline is the anchor, each next line one step lower (down)
const hl = horizontalLines([30, 50], 10, "centre");
assert.equal(hl[0].x, -15);
assert.equal(hl[0].baseline, 0);
assert.equal(hl[1].x, -25);
assert.ok(Math.abs(hl[1].baseline - 11.4) < 1e-9, "the second line is one step lower");

// columns: the first is on the anchor, the next a step to the left; top, centre and bottom alignment
const step = lineStep(10);
assert.equal(columnTop(3 * step, "top"), 0);
assert.ok(Math.abs(columnTop(3 * step, "centre") + 1.5 * step) < 1e-9);
assert.ok(Math.abs(columnTop(3 * step, "bottom") + 3 * step) < 1e-9);
const vc = verticalColumns([3, 2], 10, "top");
assert.equal(vc[0].x, 0);
assert.ok(Math.abs(vc[1].x + step) < 1e-9, "the second column is one line step to the left");
assert.equal(vc[1].top, 0);
// characters in a column: the first centre is half a step below the top
assert.ok(Math.abs(charCentre(0, 0, 10) - step / 2) < 1e-9);
assert.ok(Math.abs(charCentre(0, 2, 10) - 2.5 * step) < 1e-9);

// the mask: soft keeps the alpha, None makes it hard at half alpha
const rgba = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 100, 0, 0, 0, 128, 0, 0, 0, 255]);
const soft = alphaMask(rgba, 2, 2, "smooth");
assert.deepEqual([...soft.data], [0, 100, 128, 255]);
const hard = alphaMask(rgba, 2, 2, "none");
assert.deepEqual([...hard.data], [0, 0, 255, 255]);
console.log("ok typeMaskLayout");
