// Node check of raster/transform.ts: Free Transform's maths on synthetic rasters. Run from web/ with
// `npx tsx src/app/raster/transform.check.ts`; prints ok or FAIL per check and exits 1 on a failure.

import { coverRect, transformRaster, type CanvasRect, type TransformSpec } from "./transform.ts";
import { newRaster, type Raster } from "./types.ts";

let failures = 0;

function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function expectThrow(fn: () => unknown, pattern: RegExp): void {
  try {
    fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    assert(pattern.test(msg), `threw "${msg}", not ${pattern}`);
    return;
  }
  throw new Error("did not throw");
}

/** A raster w × h whose pixel (x, y) is f(x, y) as [r, g, b, a]. */
function make(w: number, h: number, f: (x: number, y: number) => number[]): Raster {
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) r.data.set(f(x, y), (y * w + x) * 4);
  }
  return r;
}

/** Pixel (x, y) of r as [r, g, b, a]. */
function px(r: Raster, x: number, y: number): number[] {
  const i = (y * r.width + x) * 4;
  return [r.data[i], r.data[i + 1], r.data[i + 2], r.data[i + 3]];
}

/** An opaque 40×20 pattern with an asymmetric colour ramp. */
function ramp(w: number, h: number): Raster {
  return make(w, h, (x, y) => [(x * 6) % 256, (y * 10) % 256, 90, 255]);
}

/** Layer rectangle at (x0, y0) of size w × h. */
function at(x0: number, y0: number, w: number, h: number): CanvasRect {
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

function near(a: number, b: number, tol: number, what: string): void {
  assert(Math.abs(a - b) <= tol, `${what} is ${a}, expected ${b} (±${tol})`);
}

check("identity keeps every pixel and the box", () => {
  const src = ramp(60, 40);
  const out = transformRaster(src, at(30, 20, 60, 40), { move: { x: 0, y: 0 } });
  assert(out.x === 30 && out.y === 20 && out.raster.width === 60 && out.raster.height === 40, `box ${out.x},${out.y} ${out.raster.width}×${out.raster.height}`);
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 60; x++) {
      const a = px(src, x, y);
      const b = px(out.raster, x, y);
      for (let k = 0; k < 4; k++) near(b[k], a[k], 2, `pixel (${x}, ${y}) channel ${k}`);
    }
  }
});

check("identity on a layer with clear margins keeps the box of its content", () => {
  const src = make(60, 40, (x, y) => (x < 5 || y < 4 ? [0, 0, 0, 0] : [200, 100, 50, 255]));
  const out = transformRaster(src, at(30, 20, 60, 40), {});
  assert(out.x === 35 && out.y === 24 && out.raster.width === 55 && out.raster.height === 36, `box ${out.x},${out.y} ${out.raster.width}×${out.raster.height}`);
  assert(out.content !== null && out.content.x0 === 35 && out.content.y0 === 24 && out.content.x1 === 90 && out.content.y1 === 60, "content bounds are not 35,24 to 90,60");
});

check("scale 50% about the content centre halves its bounds and keeps its centre", () => {
  const src = make(200, 200, (x, y) => (x >= 20 && x < 180 && y >= 20 && y < 180 ? [200, 100, 50, 255] : [0, 0, 0, 0]));
  const out = transformRaster(src, at(0, 0, 200, 200), { scale: [0.5, 0.5] });
  const c = out.content;
  assert(c !== null, "no content");
  near(c.x0, 60, 1, "left");
  near(c.x1, 140, 1, "right");
  near(c.y0, 60, 1, "top");
  near(c.y1, 140, 1, "bottom");
  near((c.x0 + c.x1) / 2, 100, 1, "centre x");
  near((c.y0 + c.y1) / 2, 100, 1, "centre y");
});

check("flip horizontal mirrors an asymmetric pattern, flip vertical too", () => {
  const src = ramp(40, 20);
  for (const axis of ["horizontal", "vertical"] as const) {
    const out = transformRaster(src, at(100, 100, 40, 20), { flip: axis });
    assert(out.raster.width === 40 && out.raster.height === 20, `${axis}: size ${out.raster.width}×${out.raster.height}`);
    for (let v = 0; v < 20; v++) {
      for (let u = 0; u < 40; u++) {
        const sx = axis === "horizontal" ? 39 - u : u;
        const sy = axis === "vertical" ? 19 - v : v;
        const a = px(src, sx, sy);
        const b = px(out.raster, u, v);
        for (let k = 0; k < 3; k++) near(b[k], a[k], 2, `${axis}: pixel (${u}, ${v}) channel ${k}`);
      }
    }
  }
});

check("rotate 90 clockwise sends the top-left pixel to the top-right", () => {
  // a 40 × 20 blue layer with one red pixel at its top-left, at canvas (100, 100)
  const src = make(40, 20, (x, y) => (x === 0 && y === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
  const out = transformRaster(src, at(100, 100, 40, 20), { rotate: 90 });
  assert(out.raster.width === 20 && out.raster.height === 40, `size ${out.raster.width}×${out.raster.height}`);
  assert(out.x === 110 && out.y === 90, `top-left at ${out.x}, ${out.y}`);
  const top = px(out.raster, 19, 0);
  assert(top[0] > 200 && top[2] < 60 && top[3] === 255, `top-right pixel is ${top}, not red`);
  const topLeft = px(out.raster, 0, 0);
  assert(topLeft[2] > 200 && topLeft[0] < 60, `top-left pixel is ${topLeft}, not blue`);
});

check("fit into a rect: contain touches the limiting side and is centred on the other", () => {
  // content 40 × 60 (x 10..50, y 5..65 of a 100 × 100 layer) fitted into 120 × 200: scale 3 (width limits)
  const src = make(100, 100, (x, y) => (x >= 10 && x < 50 && y >= 5 && y < 65 ? [0, 160, 0, 255] : [0, 0, 0, 0]));
  const out = transformRaster(src, at(0, 0, 100, 100), { fit: { x0: 200, y0: 100, x1: 320, y1: 300 } });
  const c = out.content;
  assert(c !== null, "no content");
  assert(c.x0 >= 199 && c.x1 <= 321 && c.y0 >= 99 && c.y1 <= 301, `content ${JSON.stringify(c)} is outside the rect`);
  near(c.x0, 200, 1, "left touches");
  near(c.x1, 320, 1, "right touches");
  near((c.y0 + c.y1) / 2, 200, 1, "vertical centre");
  near(c.y1 - c.y0, 180, 2, "height");
});

check("fit_from fits a part of the content into the rect and the rest follows", () => {
  // a 60 × 60 square (x 0..60, y 0..60) whose "face" is the red 20 × 20 at x 20..40, y 30..50
  const src = make(60, 60, (x, y) => (x >= 20 && x < 40 && y >= 30 && y < 50 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
  const out = transformRaster(src, at(0, 0, 60, 60), { fit: { x0: 300, y0: 300, x1: 400, y1: 400 }, fitFrom: { x0: 20, y0: 30, x1: 40, y1: 50 } });
  const c = out.content;
  assert(c !== null, "no content");
  // scale 5: the face lands on 300..400, so the whole square spans 200..500 by 150..450
  near(c.x0, 200, 1, "left");
  near(c.x1, 500, 1, "right");
  near(c.y0, 150, 1, "top");
  near(c.y1, 450, 1, "bottom");
  const red = px(out.raster, 350 - out.x, 350 - out.y);
  assert(red[0] > 200 && red[2] < 50, `the fit box's middle is ${red}, not the red face`);
  const blue = px(out.raster, 250 - out.x, 200 - out.y);
  assert(blue[2] > 200 && blue[0] < 50, `outside the face is ${blue}, not blue`);
  expectThrow(() => transformRaster(src, at(0, 0, 60, 60), { fitFrom: { x0: 0, y0: 0, x1: 10, y1: 10 } }), /fit_from goes with fit/);
});

check("fit with stretch fills the rect exactly", () => {
  const src = make(100, 100, (x, y) => (x >= 10 && x < 50 && y >= 5 && y < 65 ? [0, 160, 0, 255] : [0, 0, 0, 0]));
  const out = transformRaster(src, at(0, 0, 100, 100), { fit: { x0: 200, y0: 100, x1: 320, y1: 300 }, stretch: true });
  const c = out.content;
  assert(c !== null, "no content");
  near(c.x0, 200, 1, "left");
  near(c.x1, 320, 1, "right");
  near(c.y0, 100, 1, "top");
  near(c.y1, 300, 1, "bottom");
});

check("fit after a rotate uses the turned bounds", () => {
  // the 40 × 60 content turned 90 is 60 × 40; fitted into 0..120 × 0..200 it scales by 2 and centres at y 100
  const src = make(100, 100, (x, y) => (x >= 10 && x < 50 && y >= 5 && y < 65 ? [0, 160, 0, 255] : [0, 0, 0, 0]));
  const out = transformRaster(src, at(0, 0, 100, 100), { rotate: 90, fit: { x0: 0, y0: 0, x1: 120, y1: 200 } });
  const c = out.content;
  assert(c !== null, "no content");
  near(c.x0, 0, 1, "left");
  near(c.x1, 120, 1, "right");
  near((c.y0 + c.y1) / 2, 100, 1, "vertical centre");
  near(c.y1 - c.y0, 80, 2, "height");
});

check("a semi-transparent red pixel beside clear ones keeps r=255 after scaling (no dark fringe)", () => {
  const src = make(5, 1, (x) => (x === 2 ? [255, 0, 0, 128] : [0, 0, 0, 0]));
  for (const method of ["bicubic", "bilinear"] as const) {
    const out = transformRaster(src, at(0, 0, 5, 1), { scale: [2, 1], method });
    let seen = 0;
    for (let x = 0; x < out.raster.width; x++) {
      const p = px(out.raster, x, 0);
      if (p[3] === 0) continue;
      seen++;
      assert(p[0] >= 250 && p[1] <= 5 && p[2] <= 5, `${method}: pixel ${x} is ${p}, a dark or wrong fringe`);
    }
    assert(seen > 0, `${method}: nothing was drawn`);
  }
});

check("a layer at 2 px per canvas px ends at canvas density", () => {
  // 200 × 200 layer px over canvas (0,0)-(100,100): the red block at layer 40..120 is canvas 20..60
  const src = make(200, 200, (x, y) => (x >= 40 && x < 120 && y >= 40 && y < 120 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const out = transformRaster(src, at(0, 0, 100, 100), { move: { x: 0, y: 0 } });
  assert(out.raster.width === 40 && out.raster.height === 40, `size ${out.raster.width}×${out.raster.height}, not 40 × 40`);
  assert(out.x === 20 && out.y === 20, `top-left ${out.x}, ${out.y}, not 20, 20`);
  const mid = px(out.raster, 20, 20);
  assert(mid[0] === 255 && mid[3] === 255, `centre is ${mid}, not red`);
});

check("refuses a result over 10000 px a side or 50 million px", () => {
  const src = make(10, 10, () => [9, 9, 9, 255]);
  expectThrow(() => transformRaster(src, at(0, 0, 10, 10), { scale: [1500, 1] }), /10000 px a side/);
  expectThrow(() => transformRaster(src, at(0, 0, 10, 10), { scale: [1000, 1000] }), /50 million px/);
});

check("refuses a fully clear layer and impossible specs", () => {
  const clear = newRaster(10, 10);
  expectThrow(() => transformRaster(clear, at(0, 0, 10, 10), { rotate: 10 }), /fully clear/);
  const src = ramp(10, 10);
  const spec: TransformSpec = { fit: { x0: 0, y0: 0, x1: 50, y1: 50 }, scale: [2, 2] };
  expectThrow(() => transformRaster(src, at(0, 0, 10, 10), spec), /fit replaces/);
  expectThrow(() => transformRaster(src, at(0, 0, 10, 10), { scale: [0, 1] }), /above 0/);
});

check("coverRect rounds outward to whole canvas px", () => {
  const r = coverRect({ x0: 10.0000001, y0: 4.5, x1: 20.9, y1: 9.0000001 });
  assert(r.x0 === 10 && r.y0 === 4 && r.x1 === 21 && r.y1 === 9, `got ${JSON.stringify(r)}`);
});

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all transform checks passed");
