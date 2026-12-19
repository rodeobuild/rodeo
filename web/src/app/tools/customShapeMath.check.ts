// node check: npx tsx src/app/tools/customShapeMath.check.ts
import assert from "node:assert/strict";
import { SHAPES, SHAPE_GROUPS } from "./customShapes.ts";
import { aspectOf, boundsOf, cubicAt, dragBox, fitPoints, paintOver, parsePath, placedBox, selfCrosses } from "@rodeo.build/geom/customShapeMath";

const EPS = 1e-6;
let count = 0;
function check(ok: boolean, label: string): void {
  assert.ok(ok, label);
  count++;
}

// 24 shapes in five groups, each id and name once
check(SHAPES.length === 24, `24 shapes (${SHAPES.length})`);
check(new Set(SHAPES.map((s) => s.id)).size === 24, "shape ids are unique");
check(new Set(SHAPES.map((s) => `${s.group}|${s.name}`)).size === 24, "group and name pairs are unique");
const perGroup = new Map<string, number>();
for (const s of SHAPES) perGroup.set(s.group, (perGroup.get(s.group) ?? 0) + 1);
check(SHAPE_GROUPS.map((g) => g.id).join() === "arrows,symbols,speech,nature,frames", "five groups in picker order");
check(perGroup.get("arrows") === 4 && perGroup.get("symbols") === 8 && perGroup.get("speech") === 3 && perGroup.get("nature") === 7 && perGroup.get("frames") === 2, "group sizes 4, 8, 3, 7, 2");

// every shape: one closed outline, in the unit box, no duplicated first and last point, no crossing edges
for (const s of SHAPES) {
  const subs = parsePath(s.path);
  check(subs.length === 1, `${s.id}: one outline (${subs.length})`);
  const sub = subs[0];
  check(sub.closed, `${s.id}: closed by Z`);
  check(sub.points.length >= 3, `${s.id}: at least 3 points`);
  const first = sub.points[0];
  const last = sub.points[sub.points.length - 1];
  check(Math.hypot(first.x - last.x, first.y - last.y) > EPS, `${s.id}: first and last points differ`);
  const b = boundsOf(sub.points);
  check(b.x0 >= -EPS && b.y0 >= -EPS && b.x1 <= 100 + EPS && b.y1 <= 100 + EPS, `${s.id}: fits the unit box (${b.x0.toFixed(1)},${b.y0.toFixed(1)} to ${b.x1.toFixed(1)},${b.y1.toFixed(1)})`);
  check(b.x1 - b.x0 > 1 && b.y1 - b.y0 > 1, `${s.id}: has some width and height`);
  check(!selfCrosses(sub.points), `${s.id}: edges do not cross`);
}

// the parser: commands, curves and errors
const line = parsePath("M 0 0 L 10 0 L 10 10 Z")[0];
check(line.points.length === 3 && line.closed, "a square is three points and closed");
const curve = parsePath("M 0 0 C 0 10 10 10 10 0 Z")[0];
check(curve.points.length === 25, `a cubic gives 24 pieces (${curve.points.length})`);
const endAt = curve.points[curve.points.length - 1];
check(Math.abs(endAt.x - 10) < EPS && Math.abs(endAt.y) < EPS, "the curve ends at its end point");
check(Math.abs(cubicAt({ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 }, 0.5).y - 7.5) < EPS, "cubic midpoint height is 7.5");
let threw = false;
try {
  parsePath("M 0 0 m 1 1 Z");
} catch {
  threw = true;
}
check(threw, "a lower-case command is refused");
threw = false;
try {
  parsePath("L 1 1");
} catch {
  threw = true;
}
check(threw, "a line before any move is refused");
threw = false;
try {
  parsePath("M 0 0 L 1");
} catch {
  threw = true;
}
check(threw, "a missing number is refused");

// fitting: a plain drag stretches; Shift keeps the box's proportions
const box = dragBox({ x: 10, y: 20 }, { x: 70, y: 50 }, { shift: false, alt: false, aspect: 2 });
check(box.x0 === 10 && box.y0 === 20 && box.x1 === 70 && box.y1 === 50, "a drag makes the box between its corners");
const back = dragBox({ x: 10, y: 20 }, { x: -30, y: 0 }, { shift: false, alt: false, aspect: 2 });
check(back.x0 === -30 && back.x1 === 10 && back.y0 === 0 && back.y1 === 20, "a drag to the upper left turns the box over");
const centred = dragBox({ x: 50, y: 50 }, { x: 60, y: 70 }, { shift: false, alt: true, aspect: 1 });
check(centred.x0 === 40 && centred.x1 === 60 && centred.y0 === 30 && centred.y1 === 70, "Option draws from the centre");

for (const s of SHAPES) {
  const pts = parsePath(s.path)[0].points;
  const sb = boundsOf(pts);
  const aspect = aspectOf(sb);
  for (const drag of [{ x: 80, y: 30 }, { x: 25, y: 90 }, { x: 60, y: 60 }]) {
    const b = dragBox({ x: 10, y: 5 }, drag, { shift: true, alt: false, aspect });
    const fitted = fitPoints(pts, b);
    const fb = boundsOf(fitted);
    const ratio = (fb.x1 - fb.x0) / (fb.y1 - fb.y0);
    check(Math.abs(ratio - aspect) < 1e-9, `${s.id}: Shift keeps its proportions (${ratio.toFixed(4)} vs ${aspect.toFixed(4)})`);
    const plain = fitPoints(pts, dragBox({ x: 10, y: 5 }, drag, { shift: false, alt: false, aspect }));
    const pb = boundsOf(plain);
    check(Math.abs(pb.x0 - (drag.x < 10 ? drag.x : 10)) < EPS && Math.abs(pb.x1 - Math.max(10, drag.x)) < EPS, `${s.id}: without Shift the box is the drag`);
  }
}

// the shapes are written y down: their top (smallest y) lands on the box's top (largest y, as a drawing runs up)
const top = fitPoints([{ x: 0, y: 0 }, { x: 0, y: 100 }], { x0: 0, y0: 0, x1: 10, y1: 20 });
check(Math.abs(top[0].y - 20) < EPS && Math.abs(top[1].y - 0) < EPS, "the shape's top goes to the top of the box");

// a click's dialog: 300 by 200 placed from the corner, or from the centre
const corner = placedBox({ x: 100, y: 100 }, 300, 200, false);
check(corner.x0 === 100 && corner.x1 === 400 && corner.y0 === 100 && corner.y1 === 300, "300 by 200 from the corner");
const mid = placedBox({ x: 100, y: 100 }, 300, 200, true);
check(mid.x0 === -50 && mid.x1 === 250 && mid.y0 === 0 && mid.y1 === 200, "300 by 200 from the centre");

// painting: full coverage takes the colour, none keeps the picture, a mask limits it, half coverage mixes
const white = { width: 2, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255, 255, 255, 255, 255]) };
const red = { r: 255, g: 0, b: 0 };
const full = paintOver(white, new Uint8Array([255, 0]), red, null);
check(full.data[0] === 255 && full.data[1] === 0 && full.data[2] === 0 && full.data[3] === 255, "full coverage paints the colour");
check(full.data[4] === 255 && full.data[5] === 255 && full.data[6] === 255, "no coverage keeps the picture");
const selMask = { width: 2, height: 1, data: new Uint8Array([0, 255]) };
const masked = paintOver(white, new Uint8Array([255, 255]), red, selMask);
check(masked.data[0] === 255 && masked.data[1] === 255 && masked.data[2] === 255, "a pixel outside the selection keeps the picture");
check(masked.data[4] === 255 && masked.data[5] === 0 && masked.data[6] === 0, "a pixel inside the selection takes the colour");
const half = paintOver(white, new Uint8Array([128, 0]), { r: 0, g: 0, b: 0 }, null);
check(Math.abs(half.data[0] - 127) <= 1, `half coverage of black on white is mid grey (${half.data[0]})`);
const clear = { width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 0]) };
const onClear = paintOver(clear, new Uint8Array([255]), { r: 9, g: 8, b: 7 }, null);
check(onClear.data[0] === 9 && onClear.data[1] === 8 && onClear.data[2] === 7 && onClear.data[3] === 255, "full coverage on a clear pixel gives the colour, opaque");

console.log(`customShapeMath.check: ${count} checks passed`);
