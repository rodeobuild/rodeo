// Checks the ticks of a linear dimension (vwxDimension.ts) under Node. Run from web/:
//   npx tsx src/core/vwxDimension.check.ts
// Built in, with no file: a 848-byte dimension record laid out here at the offsets the page gives (the
// linear dimension of annotation.dimension.linear: points (5.5, 3.25) and (47, 11.75), a 6.5 mm offset,
// horizontal, a 79.375 mm size), with the children a linear dimension stores (three lines, a text, aux
// records). Its two ticks are checked against the POLYLINEs of Vectorworks' DWG export of that case, typed
// here as the DWG has them (mm). A radial dimension (two lines), an angular one (arcs) and a record of
// another size give no ticks.

import { dimensionTicks } from "./vwxDimension.ts";
import type { Pt, Shape } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;

/** A type-63 record of 848 bytes with its fixed fields set (points (y, x), offset, direction (y, x), size). */
function dimensionRecord(p1: Pt, p2: Pt, offset: number, dir: Pt, size: number): Uint8Array {
  const d = new Uint8Array(848);
  const dv = new DataView(d.buffer);
  dv.setFloat64(0x9e, p1.y, true);
  dv.setFloat64(0xa6, p1.x, true);
  dv.setFloat64(0xae, p2.y, true);
  dv.setFloat64(0xb6, p2.x, true);
  dv.setFloat64(0xbe, offset, true);
  dv.setFloat64(0xc6, dir.y, true);
  dv.setFloat64(0xce, dir.x, true);
  dv.setFloat64(0xe6, size, true);
  return d;
}

const LINEAR_CHILDREN = [2, 2, 2, 11, 0, 76];

/** The ticks as the DWG has them: the first at the first measured point, the second at the second. */
const DWG_TICKS: [Pt, Pt][] = [
  [
    { x: 61.62660075668221, y: 65.87660075668221 },
    { x: -50.62660075668221, y: -46.37660075668221 },
  ],
  [
    { x: -9.126600756682215, y: -46.3766007566822 },
    { x: 103.12660075668222, y: 65.8766007566822 },
  ],
];

/** True when the tick's two ends are the DWG's two, in either order. */
function sameEnds(s: Shape, want: [Pt, Pt]): boolean {
  const [a, b] = s.points;
  const at = (p: Pt, q: Pt): boolean => near(p.x, q.x) && near(p.y, q.y);
  return (at(a, want[0]) && at(b, want[1])) || (at(a, want[1]) && at(b, want[0]));
}

{
  const rec = dimensionRecord({ x: 5.5, y: 3.25 }, { x: 47, y: 11.75 }, 6.5, { x: 1, y: 0 }, 79.375);
  const ticks = dimensionTicks(rec, LINEAR_CHILDREN);
  check(ticks !== null && ticks.length === 2, "a linear dimension gives two ticks");
  if (ticks) {
    check(ticks.every((s) => s.kind === "line" && s.points.length === 2 && !s.closed), "each tick is a two-point line");
    check(sameEnds(ticks[0], DWG_TICKS[0]), "the first tick is the DWG's, to 1e-9 mm, at the dimension line's end (5.5, 9.75)");
    check(sameEnds(ticks[1], DWG_TICKS[1]), "the second tick is the DWG's, to 1e-9 mm, at (47, 9.75)");
    const [a, b] = ticks[0].points;
    check(near(Math.abs(a.x - b.x), Math.abs(a.y - b.y)), "a tick runs at 45 degrees to the dimension line");
    check(ticks[0].bbox !== null && near(ticks[0].bbox.x1, Math.max(a.x, b.x)) && near(ticks[0].bbox.y0, Math.min(a.y, b.y)), "a tick's bounds are its ends'");
  }
}

{
  // a radial dimension: two leader lines and no ticks
  const rec = dimensionRecord({ x: 10, y: 10 }, { x: 20, y: 10 }, 5, { x: 1, y: 0 }, 79.375);
  check(dimensionTicks(rec, [2, 2, 11, 0, 76]) === null, "a dimension with two line children (a radial's leaders) gets no ticks");
}

{
  // an angular dimension: its arcs
  const rec = dimensionRecord({ x: 0, y: 40 }, { x: 40, y: 0 }, 25, { x: 0, y: 1 }, 79.375);
  check(dimensionTicks(rec, [6, 6, 11, 0, 76]) === null, "a dimension with arc children (an angular one) gets no ticks");
}

{
  check(dimensionTicks(new Uint8Array(847), LINEAR_CHILDREN) === null, "a record that is not 848 bytes gets no ticks");
  const rec = dimensionRecord({ x: 5.5, y: 3.25 }, { x: 47, y: 11.75 }, 6.5, { x: 1, y: 0 }, 79.375);
  new DataView(rec.buffer).setFloat64(0xc6, 0.5, true);
  check(dimensionTicks(rec, LINEAR_CHILDREN) === null, "a direction that is not a unit vector gets no ticks");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all vwxDimension checks passed");
