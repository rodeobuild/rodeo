// Checks of samplerMath.ts: the averages at a picture's edges, the over operator and RGB to CMYK.
// Run with: cd web && npx tsx src/app/raster/measure/samplerMath.check.ts

import { averageAt, over, pixelAt, rgbToCmyk, sideOf, SAMPLE_SIZES } from "./samplerMath.ts";
import type { Raster } from "@rodeo.build/raster/types";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

/** A 4 × 3 picture: column x holds red x*60, green 100, blue 200 - y*50. */
function picture(): Raster {
  const w = 4;
  const h = 3;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = x * 60;
      data[i + 1] = 100;
      data[i + 2] = 200 - y * 50;
      data[i + 3] = 255;
    }
  return { width: w, height: h, data };
}

const pic = picture();

// point sample: the pixel itself
check(averageAt(pic, 2, 1, 1).r === 120 && averageAt(pic, 2, 1, 1).b === 150, "point sample reads the pixel (2,1)");
// 3 by 3 in the middle of a picture: x 1..3 (60,120,180 -> 120), y 0..2 (200,150,100 -> 150)
const mid = averageAt(pic, 2, 1, 3);
check(mid.r === 120 && mid.g === 100 && mid.b === 150, "3 by 3 at the centre averages its nine pixels");
// at the top-left corner the window is cut to the 2 x 2 pixels that exist
const corner = averageAt(pic, 0, 0, 3);
check(corner.r === 30 && corner.g === 100 && corner.b === 175, "3 by 3 at the corner averages only the 4 pixels in the picture");
// at the bottom-right edge: x 2..3 and y 1..2 -> 4 pixels
const edge = averageAt(pic, 3, 2, 3);
check(edge.r === 150 && edge.b === 125, `3 by 3 at the right and bottom edge (got r${edge.r} b${edge.b})`);
// a 101 window over a 4 x 3 picture still averages all 12 pixels once
const whole = averageAt(pic, 1, 1, 101);
check(whole.r === 90 && whole.g === 100 && whole.b === 150, "101 by 101 over the whole picture averages all 12 pixels");
// a centre outside the picture counts nothing
check(averageAt(pic, 9, 9, 3).r === 0, "a centre outside the picture gives black");
// the sizes are Photoshop's and in order
check(SAMPLE_SIZES.map((s) => s.side).join(",") === "1,3,5,11,31,51,101", "sample sizes are 1, 3, 5, 11, 31, 51 and 101");
check(sideOf("avg5") === 5 && sideOf("nope") === 1, "sideOf maps an id, a point when unknown");

// pixelAt bounds
check(pixelAt(pic, 3, 2) !== null && pixelAt(pic, 4, 2) === null && pixelAt(pic, -1, 0) === null, "pixelAt is null outside the picture");

// over: an opaque colour covers, a transparent one leaves the colour below
const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const clear = { r: 0, g: 0, b: 0, a: 0 };
check(over(blue, red).r === 255 && over(blue, red).b === 0, "an opaque colour covers the one below");
check(over(blue, clear).b === 255 && over(blue, clear).a === 255, "a clear colour leaves the one below");
const half = over({ r: 0, g: 0, b: 0, a: 255 }, { r: 255, g: 255, b: 255, a: 128 });
check(half.r >= 127 && half.r <= 128 && half.a === 255, `half white over black is mid grey (got ${half.r})`);

// RGB to CMYK, in whole percents
const cases: [string, { r: number; g: number; b: number }, [number, number, number, number]][] = [
  ["white", { r: 255, g: 255, b: 255 }, [0, 0, 0, 0]],
  ["black", { r: 0, g: 0, b: 0 }, [0, 0, 0, 100]],
  ["red", { r: 255, g: 0, b: 0 }, [0, 100, 100, 0]],
  ["green", { r: 0, g: 255, b: 0 }, [100, 0, 100, 0]],
  ["blue", { r: 0, g: 0, b: 255 }, [100, 100, 0, 0]],
  ["mid grey", { r: 128, g: 128, b: 128 }, [0, 0, 0, 50]],
];
for (const [name, rgb, want] of cases) {
  const k = rgbToCmyk(rgb);
  const got = [k.c, k.m, k.y, k.k];
  check(got.every((v, i) => Math.abs(v - want[i]) <= 1), `${name} -> C M Y K ${got.join(" ")} (want ${want.join(" ")})`);
}

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all samplerMath checks pass");
