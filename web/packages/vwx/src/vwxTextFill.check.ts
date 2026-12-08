// Checks the box a filled text is painted over (vwxTextFill.ts) under Node. Run from web/:
//   npx tsx packages/vwx/src/vwxTextFill.check.ts
// Built in, with no file: the two-line text of annotation.text.asym (its anchor, 12.5 degree baseline,
// size and cached bounds as the record reads them), whose frame's corners are checked against the
// WIPEOUT Vectorworks' own DWG export draws under it (its corners are written here as the DWG has them).
// The other cases are a text with no anchor or size, which has no box, and a layer text's fill flag.

import type { Shape } from "./types.ts";
import { textFillCorners, textIsFilled } from "./vwxTextFill.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;

{
  // annotation.text.asym: the record's frame, as readTextFrame gives it, and the DWG WIPEOUT's ring
  const text: Shape = {
    kind: "text",
    points: [],
    closed: false,
    bbox: { x0: 17.25, y0: -508.18719520875993, x1: 2193.913294004172, y1: 497.03832065073914 },
    text: "Rosetta Ä1 — 測試\nline two",
    lines: ["Rosetta Ä1 — 測試", "line two"],
    anchor: { x: 17.25, y: 41.5 },
    textSize: 246.94444444444446,
    textAngle: 12.5,
    hAlign: 1,
    vAlign: 1,
  };
  const dwgRing = [
    { x: 139.11271730094978, y: -508.18719520875993 },
    { x: 2193.913294004172, y: -52.64887455802091 },
    { x: 2072.050576703222, y: 497.038320650739 },
    { x: 17.24999999999976, y: 41.5 },
  ];
  const corners = textFillCorners(text);
  check(corners !== null && corners.length === 4, "a two-line text's frame is four corners");
  check(!!corners && corners.every((p, i) => near(p.x, dwgRing[i].x, 1e-6) && near(p.y, dwgRing[i].y, 1e-6)), "its corners are the DWG WIPEOUT's, to 1e-6 mm (the DWG stores them to 1e-12)");
  // the frame is a rectangle: opposite sides are equal and meet square
  if (corners) {
    const e1 = { x: corners[1].x - corners[0].x, y: corners[1].y - corners[0].y };
    const e2 = { x: corners[2].x - corners[1].x, y: corners[2].y - corners[1].y };
    check(near(e1.x * e2.x + e1.y * e2.y, 0, 1e-6), "the corners make a right-angled box");
  }
}

{
  // no anchor, no size, or no bounds: no box to paint
  const base: Shape = { kind: "text", points: [], closed: false, bbox: { x0: 0, y0: 0, x1: 10, y1: 5 }, text: "a", anchor: { x: 0, y: 0 }, textSize: 2, textAngle: 0 };
  check(textFillCorners({ ...base, anchor: undefined }) === null, "a text with no anchor has no fill box");
  check(textFillCorners({ ...base, textSize: 0 }) === null, "a text of size 0 has no fill box");
  check(textFillCorners({ ...base, bbox: null }) === null, "a text with no bounds has no fill box");
  check(textFillCorners({ ...base, kind: "rect" }) === null, "a shape that is not a text has no fill box");
}

{
  // an unturned, left-aligned one-line text: its box runs from the anchor, up by the line height
  const s: Shape = { kind: "text", points: [], closed: false, bbox: { x0: 5, y0: 2, x1: 45, y1: 2 + 1.14 * 4 }, text: "abc", anchor: { x: 5, y: 2 }, textSize: 4, textAngle: 0, hAlign: 1, vAlign: 1 };
  const c = textFillCorners(s);
  check(!!c && near(c[0].x, 5) && near(c[0].y, 2 - 1.14 * 4) && near(c[2].x, 45) && near(c[2].y, 2), "an unturned text's box is its width by 1.14 x size, from the anchor (vertical top: the box lies below the anchor)");
}

{
  check(textIsFilled(1, false) && textIsFilled(2, false), "a layer text with a fill pattern is filled");
  check(!textIsFilled(0, false), "a layer text with no fill pattern is not");
  check(!textIsFilled(1, true), "a text nested in a dimension, symbol or plug-in is not filled (the DWG draws none)");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all vwxTextFill checks passed");
