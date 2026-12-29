// Checks walls whose ends other walls cut (wallEnds.ts, EditSession.addPlainWalls' `ends`). Run from web/:
//   npx tsx packages/vwx/src/wallEnds.check.ts
// Four short walls round a square pillar, mitred: their plan and 3D meet corner to corner with no notch and no
// overlap; a tee stopped at the other wall's face; a wall cut only as high as the lower wall it meets, on one
// face or on both; a door that reaches a cut end and one beside a mitre; ends that would leave nothing, drawn
// square. Each solid is closed (every edge in two faces) and holds what it should, made and opened again.

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { PlainWallSpec, VwxDocument } from "./types.ts";
import { cutFaces, endsFit, openingsAtEnds, type WallEnds } from "./wallEnds.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, slack = 0.5): boolean => Math.abs(a - b) <= slack;
const rect = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const cut = (left: number, right: number, bottom = 0, top = 3000) => ({ bottom, top, left, right });

/** An object's faces: whether they close (each side of a face against another's, laid along each other), the volume in them, their box. */
function solid(doc: VwxDocument, id: string): { closed: boolean; volume: number; box: number[] } {
  const tris: number[][] = [];
  for (const m of doc.model3d().filter((m) => m.objectId === id)) for (let i = 0; i + 8 < m.triangles.length; i += 9) tris.push(Array.from(m.triangles.subarray(i, i + 9)));
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const t of tris) t.forEach((v, i) => ((box[i % 3] = Math.min(box[i % 3], v)), (box[3 + (i % 3)] = Math.max(box[3 + (i % 3)], v))));
  // inside and outside told apart by rays, so it holds whichever way the faces are turned: along z over a fine grid
  let volume = 0;
  let closed = tris.length > 0;
  const step = 5;
  for (let x = box[0] + step / 2 + 0.013; x < box[3]; x += step)
    for (let y = box[1] + step / 2 + 0.017; y < box[4]; y += step) {
      const hits: number[] = [];
      for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of tris) {
        const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (Math.abs(d) < 1e-6) continue;
        const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
        if (u >= 0 && v >= 0 && u + v <= 1) hits.push(u * az + v * bz + (1 - u - v) * cz);
      }
      hits.sort((a, b) => a - b);
      if (hits.length % 2) closed = false;
      for (let i = 0; i + 1 < hits.length; i += 2) volume += (hits[i + 1] - hits[i]) * step * step;
    }
  return { closed, volume, box };
}

// the outline of each face
const square: WallEnds = [[], []];
const corners = (ring: { x: number; y: number }[]): string => ring.map((p) => `${p.x},${p.y}`).sort().join(" ");
const plain = cutFaces([rect(0, 0, 1000, 3000)], 1000, square)[0];
check([plain.left, plain.right].every((r) => corners(r) === corners(rect(0, 0, 1000, 3000))) && plain.over.every((o) => !o), "a wall with square ends keeps its outline on both faces");
const steps = cutFaces([rect(0, 0, 1000, 3000)], 1000, [[cut(200, 200, 0, 1000), cut(-100, 100, 1000, 3000)], []])[0];
check(steps.left.length === 6 && steps.right.length === 6, `a step in an end adds its two corners to both faces (${steps.left.length}, ${steps.right.length})`);
check(!endsFit(300, [[cut(200, 200)], [cut(150, 0)]]) && endsFit(400, [[cut(200, 200)], [cut(150, 0)]]), "ends that leave nothing of a face don't fit");
check(endsFit(300, [[cut(200, 200, 0, 1000)], [cut(0, 0, 0, 1000), cut(200, 200, 1000, 3000)]]) === false, "a cut goes on to the top of the wall from the highest height given");
check(openingsAtEnds(1000, [[cut(100, 200)], []], [rect(150, 0, 600, 2000)])[0].every((p) => p.x >= 200), "a door beside a slanted end starts where the slant has run out");

const s = openVwx(blankDrawing("mm"));
const layer = s.createLayer("Pillar", "design", 100);
const wall = (x0: number, y0: number, x1: number, y1: number, ends?: WallEnds, more: Partial<PlainWallSpec> = {}): PlainWallSpec => ({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: 200, bottom: 0, top: 3000, ends, ...more });
const mitre: WallEnds = [[cut(100, -100)], [cut(100, -100)]];
const ids = s.addPlainWalls(layer, [
  // round a square of 1 m, each turning left at its end
  wall(0, 0, 1000, 0, mitre),
  wall(1000, 0, 1000, 1000, mitre),
  wall(1000, 1000, 0, 1000, mitre),
  wall(0, 1000, 0, 0, mitre),
  // a tee stopped 100 short, below 2 m only
  wall(3000, 0, 4000, 0, [[cut(100, 100, 0, 2000), cut(0, 0, 2000, 3000)], []]),
  // a mitre below, square above: one step on each face, the other way
  wall(5000, 0, 6000, 0, [[], [cut(100, -100, 0, 1500), cut(0, 0, 1500, 3000)]]),
  // a door open at a cut end
  wall(7000, 0, 8000, 0, [[cut(100, 100)], []], { openings: [rect(50, 0, 600, 2000)] }),
  // nothing would be left of it
  wall(9000, 0, 9200, 0, [[cut(150, 150)], [cut(150, 150)]]),
  // its cut leaves the lowest part of one face where it was
  wall(11000, 0, 12000, 0, [[cut(0, 200, 0, 1000), cut(0, 0, 1000, 3000)], []]),
]);
check(ids.every((id) => id !== ""), "every wall is made");
const want = [0.6e9, 0.6e9, 0.6e9, 0.6e9, (0.9 * 2 + 1) * 0.2e9, 0.6e9, (0.9 * 3 - 0.5 * 2) * 0.2e9, 0.2 * 0.6e9, 0.6e9 - 0.5 * 0.2 * 0.2 * 1e9];
for (const [label, doc] of [
  ["made", s.doc],
  ["saved and opened again", openVwx(s.doc.toBytes()).doc],
] as const) {
  const solids = ids.map((id) => solid(doc, id));
  check(solids.every((x) => x.closed), `${label}: every wall is a closed solid (${solids.map((x) => (x.closed ? "closed" : "open")).join(", ")})`);
  solids.forEach((x, i) => check(near(x.volume / 1e6, want[i] / 1e6, 0.02 * (want[i] / 1e6)), `${label}: wall ${i} holds ${(x.volume / 1e9).toFixed(4)} m³ (want ${(want[i] / 1e9).toFixed(4)})`));
  const pillar = solids.slice(0, 4).map((x) => x.box);
  const [x0, y0] = [0, 1].map((k) => Math.min(...pillar.map((b) => b[k])));
  const [x1, y1] = [3, 4].map((k) => Math.max(...pillar.map((b) => b[k])));
  check([x0 + 100, y0 + 100, x1 - 1100, y1 - 1100].every((v) => near(v, 0, 0.01)), `${label}: the pillar's outside corners are square (${[x0, y0, x1, y1].join(", ")})`);
  const plan = doc.objects(layer).filter((o) => o.parentId === ids[0] && o.typeName === "polygon");
  const xs = plan.flatMap((o) => o.shape?.points ?? []).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`);
  check(plan.length === 1 && ["-100,-100", "1100,-100", "900,100", "100,100"].every((p) => xs.includes(p)), `${label}: its plan is mitred too (${xs.join(" ")})`);
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exitCode = 1;
