// Checks the perpendicular snap to a circle or arc: the line from the drawing point meets it on the radius through
// that point, on either side of the centre, where the arc has it. Run from web/:
//   node_modules/.bin/tsx packages/geom/src/snapPerpendicular.check.ts

import { edgeSnapTs, packEdgeHead, packEdges, perpendicularPoints, snapHitOf, type ArcSpan } from "./snapCore.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const at = (ps: { x: number; y: number }[]): string => ps.map((q) => `${q.x.toFixed(3)},${q.y.toFixed(3)}`).join(" ");

const circle: ArcSpan = { cx: 1, cy: 2, rx: 5, ry: 5, a0: 0, sweep: 2 * Math.PI };
check(at(perpendicularPoints({ x: 11, y: 2 }, circle)) === "6.000,2.000 -4.000,2.000", "a circle has one on each side of its centre");
check(perpendicularPoints({ x: 1, y: 2 }, circle).length === 0, "none from the centre, where every radius is normal");
check(at(perpendicularPoints({ x: 11, y: 2 }, { ...circle, sweep: Math.PI / 2 })) === "6.000,2.000", "an arc has only the one on its sweep");
check(perpendicularPoints({ x: 11, y: 2 }, { ...circle, ry: 3 }).length === 0, "an ellipse has none here");

// the whole query: near that point it snaps there, elsewhere on the circle it does not
const geo = packEdges([{ ax: 0, ay: 0, bx: 0, by: 0, arc: circle }], () => false);
const from = { x: 11, y: 2 };
const hit = snapHitOf(edgeSnapTs(packEdgeHead({ x: 6.2, y: 2.1 }, 0.5, 1, from, false, true, true), geo), 0);
check(hit?.kind === "perpendicular" && Math.abs(hit.x - 6) < 1e-9 && Math.abs(hit.y - 2) < 1e-9, "the cursor near it snaps to it");
check(snapHitOf(edgeSnapTs(packEdgeHead({ x: 1, y: 7.1 }, 0.5, 1, from, false, true, true), geo), 0) === null, "the cursor on another part of the circle does not");

process.exit(failures === 0 ? 0 : 1);
