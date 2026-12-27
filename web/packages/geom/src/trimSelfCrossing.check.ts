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

// a vertex the path holds twice is not a crossing, on an open path or a closed one that ends on its first point
const chain = (pts: [number, number][], closed: boolean): CutPath => ({ kind: "chain", source: "polyline", pts: pts.map(([x, y]) => ({ x, y })), closed }) as CutPath;
check(selfCrossings(chain([[0, 0], [1000, 0], [1000, 0], [2000, 1000]], false)).length === 0, "a doubled vertex is no crossing");
const ring = chain([[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]], true);
check(selfCrossings(ring).length === 0, "a closed ring that ends on its first point has no self crossings");

// a figure of eight and a many-pointed star: the module and the TypeScript cut the same, wherever the click
const star = chain(Array.from({ length: 41 }, (_, i) => [1000 * Math.cos((i * 17 * 2 * Math.PI) / 41), 900 * Math.sin((i * 17 * 2 * Math.PI) / 41)] as [number, number]), true);
check(selfCrossings(star).length > 100, `the star crosses itself: ${selfCrossings(star).length}`);
for (const p of [star, chain([[0, 0], [1000, 1000], [1000, 0], [0, 1000]], true)]) {
  for (let i = 0; i < 40; i++) {
    const click = { x: 700 * Math.cos(i), y: 700 * Math.sin(i) };
    check(JSON.stringify(trimPlan(p, click, [])) === JSON.stringify(trimPlanTs(p, click, [])), `the module and the TypeScript agree at click ${i}`);
  }
}

// a contour of 16,000 points is quick to hover (every pair of pieces took 3 s)
const contour = chain(Array.from({ length: 16000 }, (_, i) => {
  const a = (i / 16000) * 2 * Math.PI;
  const r = 10000 + 800 * Math.sin(9 * a);
  return [r * Math.cos(a), r * Math.sin(a)] as [number, number];
}), true);
const t = performance.now();
check(trimPlan(contour, { x: 10000, y: 0 }, []) === null, "a contour that crosses nothing has nothing to trim");
check(performance.now() - t < 500, `a contour of 16,000 points in ${(performance.now() - t).toFixed(0)} ms`);

console.log(`${cases - failures}/${cases} passed`);
process.exit(failures ? 1 : 0);
