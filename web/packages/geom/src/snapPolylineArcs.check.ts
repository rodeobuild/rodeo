// Checks that a polyline's arc segments offer their centre and the quadrant points on their sweep as snap points
// (snapGrid.ts flatShape: the arcs come from vwx's polylineArcs, for fillet and through vertices). Three cases: a fillet
// of radius 2 at a right-angle corner (centre (8, 2)), a through vertex on a semicircle (centre (5, 0), quadrants at
// 0, 90 and 180 degrees, not 270), and a closed polyline. Then the module's snap points (op 6000, wasm.strict) must
// match snapsOfFlatTs element for element. Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/geom/src/snapPolylineArcs.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt, Shape, VertexKind } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatShape, packFlats, snapsOfFlat, snapsOfFlatTs, type PointCand } from "./snapGrid.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}
const close = (a: Pt, b: Pt): boolean => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;
const has = (pts: readonly PointCand[], kind: string, at: Pt): boolean =>
  pts.some((p) => p.kind === kind && close(p, at));

function poly(points: Pt[], kinds: VertexKind[], radii: number[], closed: boolean): Shape {
  const vertices = points.map((p, i) => ({ p, kind: kinds[i]!, radius: radii[i] ?? 0 }));
  return { kind: "polyline", points, closed, bbox: null, vertices } as Shape;
}

await wasm.use(readFileSync(new URL("../geom.wasm", import.meta.url)));

// a fillet of radius 2 at the corner (10, 0): centre (8, 2), arc from (8, 0) to (10, 2)
const fillet = poly([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], ["corner", "arc", "corner"], [0, 2, 0], false);
const fp = snapsOfFlatTs([flatShape(fillet, "f")]).points;
check(has(fp, "center", { x: 8, y: 2 }), "fillet arc offers its centre");
check(has(fp, "quadrant", { x: 10, y: 2 }), "fillet arc offers the quadrant at 0 degrees, on its sweep");
check(has(fp, "quadrant", { x: 8, y: 0 }), "fillet arc offers the quadrant at 270 degrees, its start");

// a through vertex at (5, 5) between (0, 0) and (10, 0): the circle of centre (5, 0) and radius 5, a semicircle
const through = poly([{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }], ["corner", "through", "corner"], [0, 0, 0], false);
const tp = snapsOfFlatTs([flatShape(through, "t")]).points;
check(has(tp, "center", { x: 5, y: 0 }), "through arc offers its centre");
check(has(tp, "quadrant", { x: 5, y: 5 }) && has(tp, "quadrant", { x: 10, y: 0 }) && has(tp, "quadrant", { x: 0, y: 0 }), "through arc offers quadrants 0, 90, 180 degrees");
check(!has(tp, "quadrant", { x: 5, y: -5 }), "no quadrant off the sweep (270 degrees)");

// a polyline with no arc vertex gets no extra points
const plain = poly([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }], ["corner", "corner", "corner"], [0, 0, 0], false);
check(snapsOfFlatTs([flatShape(plain, "p")]).points.every((p) => p.kind !== "center"), "a plain polyline has no centre");

// the module's answer matches the TypeScript body, element for element
const flats = [flatShape(fillet, "f"), flatShape(through, "t"), flatShape(plain, "p")];
const ts = snapsOfFlatTs(flats);
const mod = snapsOfFlat(flats);
const same = ts.points.length === mod.points.length && ts.points.every((p, i) => {
  const q = mod.points[i]!;
  return p.x === q.x && p.y === q.y && p.kind === q.kind && p.owner === q.owner;
});
check(same, "module snap points match the TypeScript body");
check(packFlats(flats).length === 7, "packFlats carries the extra points");

console.log(failures ? `${failures} failures` : "all checks passed");
process.exit(failures ? 1 : 0);
