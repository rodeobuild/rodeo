// Checks the Fillet tool's polyline corner (polylineCorner.ts) and that the corner it makes is the fillet the polyline
// draws: the arc vertex of the radius, tangent to both sides. Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/geom/src/polylineCorner.check.ts

import { filletArcs } from "@rodeo.build/vwx/geometry";
import { roundedCorner, segmentAt, sharedVertex } from "./polylineCorner.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// an open L: (0,0) to (100,0) to (100,100) to (100,200)
const L = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 100, y: 200 },
];
check(segmentAt(L, false, { x: 50, y: 3 }) === 0, "a point near the first side picks segment 0");
check(segmentAt(L, false, { x: 97, y: 150 }) === 2, "a point near the last side picks segment 2");

// a closed square: its last side runs from the last point back to the first
const S = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];
check(segmentAt(S, true, { x: 2, y: 60 }) === 3, "a closed polyline's last side (back to the first point) is picked");

check(sharedVertex(4, false, 0, 1) === 1, "two sides next to each other meet at their common point");
check(sharedVertex(4, false, 1, 0) === 1, "the order of the two sides doesn't matter");
check(sharedVertex(4, false, 0, 2) === -1, "sides that don't touch share no point");
check(sharedVertex(4, false, 1, 2) === 2, "the last two sides of an open polyline meet at its last point");
check(sharedVertex(4, false, 2, 3) === -1, "an open polyline of four points has three sides: no side 3");
check(sharedVertex(4, false, 3, 0) === -1, "an open polyline's first and last sides don't meet");
check(sharedVertex(4, true, 3, 0) === 0, "a closed polyline's last and first sides meet at the first point");
check(sharedVertex(4, false, 1, 1) === -1, "a side with itself is not a corner");

const kinds = roundedCorner(["corner", "corner", "corner"], undefined, 3, 1, 10);
check(kinds.vertices.join(",") === "corner,arc,corner", "the corner becomes an arc vertex, the others stay corners");
check(kinds.radii.join(",") === "0,10,0", "its radius is set, the others are 0");
const kept = roundedCorner(["corner", "through", "corner"], [0, 0, 0], 3, 0, 5);
check(kept.vertices.join(",") === "arc,through,corner" && kept.radii.join(",") === "5,0,0", "other vertices keep their kinds and radii");

// the polyline draws the fillet the tool asked for: a right angle with sides of 100 mm and a radius of 10 mm
const corner = roundedCorner(["corner", "corner", "corner", "corner"], undefined, 4, 1, 10);
const arcs = filletArcs(
  L.map((p, i) => ({ p, kind: corner.vertices[i]!, radius: corner.radii[i] })),
  false,
);
const arc = arcs[1];
check(arc !== null && arc !== undefined && Math.abs(arc.r - 10) < 1e-9, "the arc vertex draws a fillet of the radius, on the corner's two sides");
check(arc !== null && arc !== undefined && Math.abs(arc.sweep - Math.PI / 2) < 1e-6, "a right-angle fillet sweeps a quarter turn");
const ends = arc ? [arc.from, arc.to] : [];
check(ends.some((p) => Math.abs(p.x - 90) < 1e-6 && Math.abs(p.y) < 1e-6) && ends.some((p) => Math.abs(p.x - 100) < 1e-6 && Math.abs(p.y - 10) < 1e-6), "the fillet meets the first side 10 mm short of the corner and the second 10 mm up it");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("polylineCorner.check.ts: all checks passed");
