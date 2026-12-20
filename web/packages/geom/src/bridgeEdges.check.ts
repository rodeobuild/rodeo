// Clip Surface joins a hole to its outline by a bridge walked there and back; the outline's stroke
// must leave the bridge out (shapes.ts bridgeEdges). Run: cd web && npx tsx src/app/bridgeEdges.check.ts

import { bridgeEdges } from "./appShapes.ts";
import type { Pt, Shape } from "@rodeo.build/vwx";

const rect: Pt[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }];
const hole: Pt[] = [{ x: 1200, y: 1500 }, { x: 2000, y: 700 }, { x: 2800, y: 1500 }, { x: 2000, y: 2300 }];
// the ring joinHoles builds: to P (the origin), M (1200,1500), round the hole, back to M, P again
const m = hole[0];
const ring: Pt[] = [rect[0], m, hole[1], hole[2], hole[3], m, rect[0], rect[1], rect[2], rect[3]];
const polygon = (points: Pt[]): Shape => ({ kind: "polygon", points, closed: true }) as Shape;

let failed = 0;
const check = (ok: boolean, what: string): void => {
  if (!ok) {
    failed++;
    console.log("FAIL", what);
  }
};

const bridges = bridgeEdges(polygon(ring));
check(bridges !== null && bridges.length === 2, `a joined ring has two bridge edges, got ${JSON.stringify(bridges)}`);
check(bridges !== null && bridges.join() === "0,5", `they are the edges P to M and M to P, got ${JSON.stringify(bridges)}`);
check(bridgeEdges(polygon([...rect, { x: 4000, y: 4000 }, { x: 0, y: 4000 }, { x: -1000, y: 2000 }, { x: -1000, y: 500 }])) === null, "a plain polygon has none");
check(bridgeEdges({ kind: "polyline", points: ring, closed: true } as Shape) === null, "a polyline is left alone");
if (failed) process.exit(1);
console.log("bridgeEdges ok");
