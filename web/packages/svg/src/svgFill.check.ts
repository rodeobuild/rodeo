// Checks that Export SVG (and so Export Image File, which draws the SVG) paints fills and gives each line the
// thickness its weight says: a solid rectangle and circle, with different fill foreground and background
// colours, a thick line and a hairline, a shape with no pen, and a polygon with 50% fill opacity. A solid fill
// is the fill background colour, as the canvas and Export PDF paint it. Run from web/:
//   npx tsx packages/svg/src/svgFill.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportSvg } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "svg-fill.vwx");
const layer = s.doc.layers()[0].id;
const scale = s.doc.layers()[0].scale;
const RED = 3;
const BLUE = 5;
const solid = { fillPattern: 1, fillFore: BLUE, fillBack: RED, fillOpacity: 100, penFore: 257, lineStyle: 2, lineWeight: 20, penOpacity: 100 };
s.addObjects(
  layer,
  [
    { kind: "rect", x0: 0, y0: 0, x1: 100, y1: 50 },
    { kind: "arc", center: { x: 300, y: 0 }, radius: 40, startAngle: 0, sweepAngle: 360 },
    { kind: "line", a: { x: 0, y: 200 }, b: { x: 100, y: 200 } },
    { kind: "line", a: { x: 0, y: 300 }, b: { x: 100, y: 300 } },
    { kind: "rect", x0: 400, y0: 0, x1: 500, y1: 50 },
    { kind: "rect", x0: 600, y0: 0, x1: 700, y1: 50 },
  ],
  undefined,
  [
    solid,
    solid,
    { ...solid, fillPattern: 0, lineWeight: 100 },
    { ...solid, fillPattern: 0, lineWeight: 1 },
    { ...solid, lineStyle: 0 },
    { ...solid, fillOpacity: 50 },
  ],
);
const doc = s.doc;
const svg = exportSvg(doc, [layer]);
const red = doc.color(RED);
const blue = doc.color(BLUE);
const elements = svg.split("\n").flatMap((l) => l.match(/<(?:path|ellipse|circle|rect)\b[^>]*>/g) ?? []);
const filled = elements.filter((e) => /\bfill="#/.test(e));

check(red !== blue, `the two fill colours differ (${red}, ${blue})`);
check(filled.length === 4, `four shapes are filled: the rectangle, the circle, the pen-less one and the half-opaque one (${filled.length})`);
check(filled.every((e) => e.includes(`fill="${red}"`)) && !svg.includes(`fill="${blue}"`), "a solid fill is the fill background colour, not the foreground");
check(elements.some((e) => e.startsWith("<ellipse") && e.includes(`fill="${red}"`)), "the circle is filled");
check(filled.some((e) => e.includes('fill-opacity="0.5"')), "a 50% fill opacity is kept");
check(!svg.includes("non-scaling-stroke"), "no line is left at one screen pixel");
const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
const widthOf = (e: string): number => Number(/stroke-width="([\d.]+)"/.exec(e)?.[1]);
const strokeWidths = elements.map(widthOf).filter((w) => !Number.isNaN(w));
// a weight is in mils: 20 mils = 0.508 mm on paper, `scale` times that in the drawing
check(strokeWidths.some((w) => near(w, 0.508 * scale)), `a 20 mil line is 0.508 mm on paper (${0.508 * scale} in the drawing)`);
check(strokeWidths.some((w) => near(w, 2.54 * scale)), "a 100 mil line is 2.54 mm on paper");
check(strokeWidths.some((w) => near(w, 0.0353 * scale)), "a 1 mil line is drawn as a hairline");
// the shape with no pen paints its fill and no outline: its rectangle has no stroke
check(elements.filter((e) => e.includes('d="M400 ')).every((e) => !e.includes("stroke-width")), "a shape without a pen is a fill only");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
