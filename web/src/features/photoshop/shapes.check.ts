// Checks for the shape and fill geometry (shapes.ts): a region's holes, the coverage of a box, a fill's
// pixels and a gradient's ramp. Pure: no app, no file. Run with: npx tsx src/features/photoshop/shapes.check.ts

import assert from "node:assert/strict";
import { canvasRing, coverageOf, paintRgba, type Px } from "@rodeo.build/psd/shapes";
import type { PsdGradient, PsdPaint } from "@rodeo.build/psd/paint";

const square = (x0: number, y0: number, x1: number, y1: number): Px[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

// a 4 × 4 square with a 2 × 2 hole in its middle: 12 of its 16 pixels are covered
{
  const cov = coverageOf([[square(0, 0, 4, 4), square(1, 1, 3, 3)]], 0, 0, 4, 4);
  assert.equal(cov.reduce((a, b) => a + b, 0), 12);
  assert.equal(cov[1 * 4 + 1], 0, "the hole's middle pixel is clear");
  assert.equal(cov[0], 1, "the outline's corner pixel is covered");
}

// a region placed at (left, top): a box beyond it is clear
{
  const cov = coverageOf([[square(10, 10, 12, 12)]], 8, 8, 6, 6);
  assert.equal(cov.reduce((a, b) => a + b, 0), 4);
}

// the canvas ring covers every pixel
{
  const cov = coverageOf([[canvasRing(5, 3)]], 0, 0, 5, 3);
  assert.equal(cov.reduce((a, b) => a + b, 0), 15);
}

// a solid fill's pixels: its colour, alpha from the mask
{
  const paint: PsdPaint = { kind: "solid", rgb: [10, 20, 30] };
  const alpha = new Uint8ClampedArray([255, 0]);
  const px = paintRgba(paint, 2, 1, alpha);
  assert.deepEqual([...px.slice(0, 4)], [10, 20, 30, 255]);
  assert.equal(px[7], 0, "a masked-off pixel is clear");
}

// a horizontal linear gradient from black to white runs dark on the left, light on the right
{
  const g: PsdGradient = {
    name: "test",
    radial: false,
    angle: 0,
    scale: 100,
    offset: { x: 0, y: 0 },
    reverse: false,
    stops: [
      { at: 0, rgb: [0, 0, 0], opacity: 1, midpoint: 0.5 },
      { at: 1, rgb: [255, 255, 255], opacity: 1, midpoint: 0.5 },
    ],
  };
  const px = paintRgba({ kind: "gradient", gradient: g }, 10, 1);
  let last = -1;
  for (let x = 0; x < 10; x++) {
    const v = px[x * 4];
    assert.ok(v >= last, "the ramp never darkens going right");
    last = v;
  }
  assert.ok(px[0] < 40 && px[9 * 4] > 215, `ends near black and white (${px[0]}, ${px[36]})`);
}

console.log("shapes.check: ok");
