// Trim on a path that crosses itself: the crossing is a place to cut, so a click on one side of it removes only the stretch
// up to the crossing (trimPlanTs and trimPlan agree; a straight polyline and a closed square keep their old answers).
// Run from web/:  node_modules/.bin/tsx packages/geom/src/trimSelfCrossing.check.ts </dev/null

import { keepOutside, selfCrossings, type CutPath } from "./cutting.ts";
import { trimPlan, trimPlanTs } from "./trimPlan.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

// (0,0) (1000,1000) (1000,0) (0,1000): the two diagonals cross at (500,500), at parameter 0.5 of the first segment and 2.5 overall
const bow = { kind: "chain", source: "polyline", pts: [{ x: 0, y: 0 }, { x: 1000, y: 1000 }, { x: 1000, y: 0 }, { x: 0, y: 1000 }], closed: false } as CutPath;
const at = { x: 250, y: 250 };

const own = selfCrossings(bow);
check(own.length === 2 && near(own[0]!, 0.5) && near(own[1]!, 2.5), `selfCrossings of the crossing polyline: ${own}`);
const r1 = trimPlanTs(bow, at, []);
check(r1 !== null && near(r1.t0, 0) && near(r1.t1, 0.5), `trimPlanTs cuts up to the crossing: ${JSON.stringify(r1)}`);
const r2 = trimPlan(bow, at, []);
check(JSON.stringify(r2) === JSON.stringify(r1), `trimPlan agrees with trimPlanTs: ${JSON.stringify(r2)}`);
const kept = r1 ? keepOutside(bow, r1.t0, r1.t1) : [];
const pts = kept.length === 1 && "points" in kept[0]! ? (kept[0] as { points: { x: number; y: number }[] }).points : [];
check(pts.length === 4 && near(pts[0]!.x, 500) && near(pts[0]!.y, 500) && near(pts[3]!.x, 0), `what stays runs from the crossing to the end: ${JSON.stringify(kept)}`);

// a straight polyline and a closed square cross nothing of their own
const straight = { kind: "chain", source: "polyline", pts: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 2000, y: 0 }], closed: false } as CutPath;
check(selfCrossings(straight).length === 0, "a straight polyline has no self crossings");
const square = { kind: "chain", source: "polyline", pts: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }], closed: true } as CutPath;
check(selfCrossings(square).length === 0, "a closed square has no self crossings");

console.log(`${cases - failures}/${cases} passed`);
process.exit(failures ? 1 : 0);
