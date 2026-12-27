// Checks the one-colour test a screenshot must pass before it is sent (pictureCheck.ts): an all-black or a
// blank picture is one colour, a picture with a drawn part is not, and JPEG noise on a flat colour still is.
// DOM-free.
//
// Run: cd web && npx tsx src/features/feedback/pictureCheck.check.ts

import { oneColour } from "./pictureCheck.ts";

let failures = 0;
function check(label: string, ok: boolean): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
}

function picture(w: number, h: number, paint: (x: number, y: number) => [number, number, number, number]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = paint(x, y);
      const i = (y * w + x) * 4;
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = a;
    }
  return out;
}

const W = 160;
const H = 120;
check("all black (the blank WebKit picture) is one colour", oneColour(picture(W, H, () => [0, 0, 0, 255]), W));
check("a transparent picture drawn to black is one colour", oneColour(picture(W, H, () => [0, 0, 0, 0]), W));
check("all white is one colour", oneColour(picture(W, H, () => [255, 255, 255, 255]), W));
check("JPEG noise of 2 levels on a flat grey is one colour", oneColour(picture(W, H, (x, y) => [60 + ((x + y) % 3), 60, 60, 255]), W));
check("a picture with a dark and a light part is not one colour", !oneColour(picture(W, H, (x) => (x < W / 2 ? [0, 0, 0, 255] : [230, 230, 230, 255])), W));
check("a drawn line on a flat background is not one colour", !oneColour(picture(W, H, (_x, y) => (y === 40 ? [20, 90, 200, 255] : [14, 15, 18, 255])), W, 1));
check("an empty picture has nothing to show: one colour", oneColour(new Uint8ClampedArray(0), 0));

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all pictureCheck checks pass");
