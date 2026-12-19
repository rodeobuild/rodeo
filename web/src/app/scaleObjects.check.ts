// Checks Modify > Scale Objects' arithmetic and its edit under Node. Run from web/:
//   npx tsx src/app/scaleObjects.check.ts
// The factor by distance (New over Current, refused unless both are more than 0), the factor
// refused at 0 or below, the matrix about a centre, and scaling a blank drawing's objects as one
// undo step: a rectangle, a text with Scale Text off (it moves, keeps its size) and on (its size
// scales by the X factor), and a text in a group. Nothing is drawn.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { BBox, Pt } from "@rodeo.build/vwx/types";
import { shapeBBox } from "@rodeo.build/geom/appShapes";
import { distanceFactor, isFactor, scaleAbout, scaleObjectsIn } from "./scaleObjectsMath.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const apply = (m: { a: number; b: number; c: number; d: number; e: number; f: number }, p: Pt): Pt => ({
  x: m.a * p.x + m.c * p.y + m.e,
  y: m.b * p.x + m.d * p.y + m.f,
});

// ---- the factor by distance -------------------------------------------------------------------
check(distanceFactor(100, 250) === 2.5, "New 250 over Current 100 is a factor of 2.5");
check(distanceFactor(200, 100) === 0.5, "New 100 over Current 200 is a factor of 0.5");
check(distanceFactor(1000, 1000) === 1, "equal distances are a factor of 1");
check(distanceFactor(0, 5) === null, "a Current Distance of 0 gives no factor");
check(distanceFactor(-4, 5) === null, "a negative Current Distance gives no factor");
check(distanceFactor(5, 0) === null, "a New Distance of 0 gives no factor");
check(distanceFactor(5, -3) === null, "a negative New Distance gives no factor");
check(distanceFactor(5, NaN) === null, "a New Distance that is not a number gives no factor");

// ---- a factor must be a positive, finite number -------------------------------------------------
check(isFactor(1) && isFactor(0.001) && isFactor(3), "1, 0.001 and 3 are factors");
check(!isFactor(0) && !isFactor(-2) && !isFactor(NaN) && !isFactor(Infinity), "0, a negative, NaN and Infinity are not factors");

// ---- the matrix about a centre: the centre stays, other points move from it -----------------------
const centre: Pt = { x: 10, y: 20 };
const m = scaleAbout(2, 3, centre);
const c1 = apply(m, centre);
check(near(c1.x, 10) && near(c1.y, 20), `the centre stays put (${c1.x}, ${c1.y})`);
const o1 = apply(m, { x: 0, y: 0 });
check(near(o1.x, -10) && near(o1.y, -40), `the origin goes to (${o1.x}, ${o1.y}): 2 and 3 times its distance from the centre`);
const u = scaleAbout(1, 1, centre);
check(near(u.a, 1) && near(u.d, 1) && near(u.e, 0) && near(u.f, 0), "a factor of 1 is the identity");

// ---- a blank drawing: the scale as one edit step ------------------------------------------------
const s = openVwx(blankDrawing("mm"), "scale-objects.vwx");
const design = s.doc.layers().find((l) => l.kind === "design")!;
const cls = s.doc.classes().find((c) => c.name === "None")!.index;
const boxOf = (id: string): BBox | null => {
  const shape = s.doc.object(id)?.shape;
  return shape ? shapeBBox(shape) : null;
};
const sizeOf = (id: string): number => s.doc.object(id)?.shape?.textSize ?? NaN;

// a rectangle 0..1000 by 0..500: about (500, 250), scaled 2 across and half up
const rect = s.addObject(design.id, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 }, cls, {});
const before = s.recordedSteps;
scaleObjectsIn(s, [rect], { fx: 2, fy: 0.5, centre: { x: 500, y: 250 }, text: false });
const r = boxOf(rect);
check(!!r && near(r.x0, -500) && near(r.x1, 1500), `the rectangle's X runs -500..1500 (${r?.x0}..${r?.x1})`);
check(!!r && near(r.y0, 125) && near(r.y1, 375), `and its Y runs 125..375 (${r?.y0}..${r?.y1})`);
check(s.recordedSteps - before >= 1, `the scale is recorded as steps (${s.recordedSteps - before})`);

// a text 500 mm across the middle of the rectangle's centre: its anchor moves, its size stays
const text = s.addObject(design.id, { kind: "text", at: { x: 500, y: 250 }, text: "Label", height: 200, hAlign: 1, vAlign: 3, angle: 0 } as never, cls, {});
const size0 = sizeOf(text);
check(size0 > 0, `the text has a size (${size0})`);
scaleObjectsIn(s, [text], { fx: 2, fy: 2, centre: { x: 0, y: 0 }, text: false });
check(near(sizeOf(text), size0), `with Scale Text off the text keeps its size (${sizeOf(text)} vs ${size0})`);
const anchor = s.doc.object(text)?.insertion ?? s.doc.object(text)?.shape?.anchor;
check(!!anchor && near(anchor.x, 1000) && near(anchor.y, 500), `and its anchor moves: it was at (500, 250) and is now (${anchor?.x}, ${anchor?.y})`);

// with Scale Text on, the size scales by the X factor: half, then three times, from where it is
scaleObjectsIn(s, [text], { fx: 0.5, fy: 0.5, centre: { x: 0, y: 0 }, text: true });
check(near(sizeOf(text), size0 * 0.5), `with Scale Text on, a factor of 0.5 halves the size (${sizeOf(text)} vs ${size0 * 0.5})`);
scaleObjectsIn(s, [text], { fx: 3, fy: 1, centre: { x: 0, y: 0 }, text: true });
check(near(sizeOf(text), size0 * 1.5), `an asymmetric scale sizes text by the X factor, not the Y (${sizeOf(text)} vs ${size0 * 1.5})`);
scaleObjectsIn(s, [text], { fx: 1 / 1.5, fy: 1, centre: { x: 0, y: 0 }, text: true });

// a text in a group is sized too, once, even with the group listed as well
const inner = s.addObject(design.id, { kind: "text", at: { x: 100, y: 100 }, text: "Inside", height: 200, hAlign: 1, vAlign: 3, angle: 0 } as never, cls, {});
const grp = s.groupObjects([inner]);
const innerSize = sizeOf(inner);
scaleObjectsIn(s, [grp, inner], { fx: 4, fy: 4, centre: { x: 0, y: 0 }, text: true });
check(near(sizeOf(inner), innerSize * 4), `a text in a group is sized, once (${sizeOf(inner)} vs ${innerSize * 4})`);

// zero and negative factors are refused, and nothing changes
const steps = s.recordedSteps;
let refused = 0;
for (const f of [0, -1]) {
  try {
    scaleObjectsIn(s, [rect], { fx: f, fy: 1, centre: { x: 0, y: 0 }, text: false });
  } catch {
    refused++;
  }
}
check(refused === 2 && s.recordedSteps === steps, "a factor of 0 or below is refused, and the drawing is left as it was");

// a factor of 1 on both axes is no change and makes no step
scaleObjectsIn(s, [rect], { fx: 1, fy: 1, centre: { x: 0, y: 0 }, text: true });
check(s.recordedSteps === steps, "a factor of 1 makes no step");

// one undo takes back a whole scale: the move and the text sizes it changed, made in one batch
const pair = s.addObject(design.id, { kind: "text", at: { x: 0, y: 0 }, text: "Pair", height: 200, hAlign: 1, vAlign: 3, angle: 0 } as never, cls, {});
const box0 = boxOf(pair);
const pairSize = sizeOf(pair);
scaleObjectsIn(s, [pair], { fx: 2, fy: 2, centre: { x: 0, y: 0 }, text: true });
check(near(sizeOf(pair), pairSize * 2), "the scale doubles the text's size before the undo");
s.undo();
const back = boxOf(pair);
check(!!box0 && !!back && near(back.x0, box0.x0) && near(back.x1, box0.x1), "one undo puts the text back where it was");
check(near(sizeOf(pair), pairSize), `and its size back too (${sizeOf(pair)} vs ${pairSize})`);

console.log(failures === 0 ? "all scale checks passed" : `${failures} failed`);
if (failures > 0) process.exit(1);
