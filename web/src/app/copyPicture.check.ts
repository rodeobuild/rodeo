// Checks the picture Edit > Paste as Bitmap makes of copied objects (copyPicture.ts): it is drawn with
// its fills and line weights, and its box and centre are the copied objects' own, so the picture
// can be placed exactly over them. Run from web/:
//   npx tsx src/app/copyPicture.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { copiedBounds, copiedCentre, drawObjects } from "./copyPicture.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

const s = openVwx(blankDrawing("mm"), "copy-picture.vwx");
const layer = s.doc.layers()[0];
const solid = { fillPattern: 1, fillFore: 5, fillBack: 3, fillOpacity: 100, penFore: 257, lineStyle: 2, lineWeight: 7, penOpacity: 100 };
const [rect, other] = s.addObjects(
  layer.id,
  [
    { kind: "rect", x0: 2000, y0: 1000, x1: 3000, y1: 1600 },
    { kind: "rect", x0: -9000, y0: 5000, x1: -8000, y1: 6000 },
  ],
  undefined,
  [solid, solid],
);
void other;
const picture = { svg: drawObjects(s.doc, layer.id, [rect]), scale: layer.scale };
check(picture.svg.includes(`fill="${s.doc.color(3)}"`), "the picture of a solid rectangle has its fill");
check(!picture.svg.includes("non-scaling-stroke"), "its lines are as thick as their weights say");
const box = copiedBounds(picture);
// the margin is a quarter of a millimetre on paper round the objects
const m = 0.25 * layer.scale;
check(near(box.x0, 2000 - m, 1e-2) && near(box.x1, 3000 + m, 1e-2) && near(box.y0, 1000 - m, 1e-2) && near(box.y1, 1600 + m, 1e-2), `its box is the rectangle's, a margin out (${box.x0}, ${box.y0}) to (${box.x1}, ${box.y1})`);
const c = copiedCentre(picture);
check(near(c.x, 2500, 1e-2) && near(c.y, 1300, 1e-2), `its centre is the rectangle's centre (${c.x}, ${c.y})`);

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
