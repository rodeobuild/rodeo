// Checks the quadrant snap kind (snapGrid.ts): the points at 0, 90, 180 and 270 degrees on an arc, a circle, an
// ellipse or a polyline's arc segment, that lie on its sweep, have their own kind "quadrant" (not "center"), and
// the centre stays "center". The module's answer (op 6000) must match snapsOfFlatTs element for element. Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/geom/src/snapQuadrant.check.ts </dev/null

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
const has = (pts: readonly PointCand[], kind: string, at: Pt): boolean => pts.some((p) => p.kind === kind && close(p, at));

await wasm.use(readFileSync(new URL("../geom.wasm", import.meta.url)));

const circle = { kind: "arc", points: [], closed: true, bbox: null, center: { x: 0, y: 0 }, rx: 10, ry: 10, startAngle: 0, sweepAngle: 360 } as Shape;
const cp = snapsOfFlatTs([flatShape(circle, "c")]).points;
check(has(cp, "center", { x: 0, y: 0 }), "a circle's centre is a center point");
for (const q of [{ x: 10, y: 0 }, { x: 0, y: 10 }, { x: -10, y: 0 }, { x: 0, y: -10 }]) check(has(cp, "quadrant", q), `a circle has the quadrant at (${q.x}, ${q.y})`);
check(cp.filter((p) => p.kind === "quadrant").length === 4, "a full circle has exactly four quadrants");

const quarter = { kind: "arc", points: [], closed: false, bbox: null, center: { x: 0, y: 0 }, rx: 10, ry: 10, startAngle: 0, sweepAngle: 90 } as Shape;
const qp = snapsOfFlatTs([flatShape(quarter, "q")]).points;
check(has(qp, "quadrant", { x: 10, y: 0 }) && has(qp, "quadrant", { x: 0, y: 10 }), "a quarter arc has its two ends as quadrants");
check(!has(qp, "quadrant", { x: -10, y: 0 }), "a quarter arc has no quadrant off its sweep");

const ellipse = { kind: "arc", points: [], closed: true, bbox: null, center: { x: 0, y: 0 }, rx: 10, ry: 5, startAngle: 0, sweepAngle: 360 } as Shape;
const ep = snapsOfFlatTs([flatShape(ellipse, "e")]).points;
check(has(ep, "quadrant", { x: 10, y: 0 }) && has(ep, "quadrant", { x: 0, y: 5 }) && has(ep, "quadrant", { x: 0, y: -5 }), "an ellipse has its quadrants on the axes");

function poly(points: Pt[], kinds: VertexKind[]): Shape {
  return { kind: "polyline", points, closed: false, bbox: null, vertices: points.map((p, i) => ({ p, kind: kinds[i]!, radius: 0 })) } as Shape;
}
const through = poly([{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }], ["corner", "through", "corner"]);
const tp = snapsOfFlatTs([flatShape(through, "t")]).points;
check(has(tp, "center", { x: 5, y: 0 }), "a through arc's centre is a center point");
check(has(tp, "quadrant", { x: 5, y: 5 }) && has(tp, "quadrant", { x: 10, y: 0 }) && has(tp, "quadrant", { x: 0, y: 0 }), "a through arc's quadrants are quadrant points");

// the module answers the same, element for element
const flats = [flatShape(circle, "c"), flatShape(quarter, "q"), flatShape(ellipse, "e"), flatShape(through, "t")];
const ts = snapsOfFlatTs(flats);
const mod = snapsOfFlat(flats);
const same = ts.points.length === mod.points.length && ts.points.every((p, i) => {
  const q = mod.points[i]!;
  return p.x === q.x && p.y === q.y && p.kind === q.kind && p.owner === q.owner;
});
check(same, "module snap points match the TypeScript body, quadrants included");
check(packFlats(flats).length === 7, "packFlats carries seven arrays");

console.log(failures ? `${failures} failures` : "all checks passed");
process.exit(failures ? 1 : 0);
