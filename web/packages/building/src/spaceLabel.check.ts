// Checks where a Space's label sits when its handle is not in the room (spaceFigures.ts's labelPointTs): a room that is
// L or U shaped has its centroid outside it, so the label goes to the most open spot inside instead (the point furthest
// from the walls). A convex room keeps its centroid, and a handle inside the room is kept. Plain TypeScript, no wasm;
// spaceFiguresWasm.check.ts holds the module to the same values. Run from web/:
//   npx tsx packages/building/src/spaceLabel.check.ts

import type { Pt } from "@rodeo.build/vwx";
import { insideRingTs, centroidOfTs } from "@rodeo.build/vwx/space";
import { labelPointTs } from "./spaceFigures.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** the distance from p to the nearest edge of the ring */
function clearance(p: Pt, ring: readonly Pt[]): number {
  let best = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const qx = p.x - (a.x + t * dx);
    const qy = p.y - (a.y + t * dy);
    best = Math.min(best, Math.sqrt(qx * qx + qy * qy));
  });
  return best;
}

// a U 6 m wide and 6 m deep, its middle notch 2 m wide and 4 m deep: the arms are 2 m wide, so the most open spot is their middle
const U: Pt[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 6000 },
  { x: 4000, y: 6000 },
  { x: 4000, y: 2000 },
  { x: 2000, y: 2000 },
  { x: 2000, y: 6000 },
  { x: 0, y: 6000 },
];
// an L: a 6 m by 2 m bar along the bottom with a 2 m by 4 m leg up its left end
const L: Pt[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 2000 },
  { x: 2000, y: 2000 },
  { x: 2000, y: 6000 },
  { x: 0, y: 6000 },
];
const RECT: Pt[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 4000 },
  { x: 0, y: 4000 },
];

for (const [name, ring] of [["U", U], ["L", L]] as const) {
  const p = labelPointTs({ x: 0, y: 0 }, ring);
  check(insideRingTs(p, ring), `the ${name} room's label lies inside it (${p.x.toFixed(0)}, ${p.y.toFixed(0)})`);
  check(clearance(p, ring) >= 900, `the ${name} room's label is in its most open part, ${clearance(p, ring).toFixed(0)} mm from its walls`);
}

{
  const p = labelPointTs({ x: 0, y: 0 }, RECT);
  const c = centroidOfTs(RECT);
  check(p.x === c.x && p.y === c.y, "a convex room keeps its centroid as the label");
  const h = labelPointTs({ x: 1000, y: 1000 }, U);
  check(h.x === 1000 && h.y === 1000, "a handle inside the room is kept");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
