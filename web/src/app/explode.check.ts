// Checks View › Exploded View's parts under Node. Run from web/:
//   npx tsx src/app/explode.check.ts
// Assemblies come apart as they would by hand: a board and a lid leave an open housing upward, the
// lid past the board and its screws past the lid; a table's legs go down; a pin leaves its hole along
// it; a cabinet's sides, shelves and back all clear each other. A group on its own comes apart into
// what it holds, a building spreads from its middle, and the meshes given are never written to.

import type { Mesh3D } from "@rodeo.build/vwx/types";
import { explodedMeshes, explodeOffsets, setExploded } from "./explode.ts";
import { store } from "./state.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type Box = [number, number, number, number, number, number];

function boxFaces([x0, y0, z0, x1, y1, z1]: Box): number[] {
  const q = (...p: number[][]): number[] => [...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]];
  return [
    ...q([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]),
    ...q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    ...q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
    ...q([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]),
    ...q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]),
    ...q([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
  ];
}

const part = (objectId: string, boxes: Box[], more: Partial<Mesh3D> = {}): Mesh3D => ({
  objectId,
  layerId: "layer",
  classIndex: 0,
  triangles: Float32Array.from(boxes.flatMap(boxFaces)),
  edges: Float32Array.from([boxes[0][0], boxes[0][1], boxes[0][2], boxes[0][3], boxes[0][4], boxes[0][5]]),
  color: "#888888",
  opacity: 1,
  texture: -1,
  ...more,
});

/** the pairs of parts whose boxes still overlap or touch once each has gone its way */
function touching(meshes: Mesh3D[], key: (m: Mesh3D) => string = (m) => m.objectId): string[] {
  const offsets = explodeOffsets(meshes);
  const boxes = meshes.map((m) => {
    const by = offsets.get(key(m)) ?? [0, 0, 0];
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    m.triangles.forEach((v, i) => {
      lo[i % 3] = Math.min(lo[i % 3], v + by[i % 3]);
      hi[i % 3] = Math.max(hi[i % 3], v + by[i % 3]);
    });
    return { id: key(m), lo, hi };
  });
  const out: string[] = [];
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => [0, 1, 2].every((k) => Math.min(a.hi[k], b.hi[k]) > Math.max(a.lo[k], b.lo[k]) - 0.5) && out.push(`${a.id}–${b.id}`)));
  return out;
}

{
  // an open housing of five panels, a board near its floor, a lid on it, four screws through the lid
  const housing = part("housing", [[0, 0, 0, 100, 60, 3], [0, 0, 3, 3, 60, 40], [97, 0, 3, 100, 60, 40], [3, 0, 3, 97, 3, 40], [3, 57, 3, 97, 60, 40]]);
  const board = part("board", [[8, 8, 6, 92, 52, 8]]);
  const lid = part("lid", [[0, 0, 40, 100, 60, 43]]);
  const screws = [[5, 5], [93, 5], [5, 53], [93, 53]].map(([x, y], i) => part(`screw${i}`, [[x, y, 25, x + 2, y + 2, 45]]));
  const all = [lid, ...screws, board, housing];
  const o = explodeOffsets(all);
  const z = (id: string): number => o.get(id)?.[2] ?? 0;
  check(!o.has("housing"), "the largest part stays");
  check(["board", "lid", "screw0"].every((id) => o.get(id)![0] === 0 && o.get(id)![1] === 0 && z(id) > 0), "the board, lid and screws go straight up");
  check(6 + z("board") > 40 && 40 + z("lid") > 8 + z("board") && 25 + z("screw0") > 43 + z("lid"), "the board clears the housing, the lid the board, the screws the lid");
  check(new Set(screws.map((s) => z(s.objectId))).size === 1, "the four screws go together");
  check(!touching(all).length, `nothing touches (${touching(all).join(", ")})`);
}
{
  const legs = [[0, 0], [112, 0], [0, 62], [112, 62]].map(([x, y], i) => part(`leg${i}`, [[x, y, 0, x + 8, y + 8, 70]]));
  const table = [part("top", [[0, 0, 70, 120, 70, 75]]), ...legs];
  const o = explodeOffsets(table);
  check(legs.every((l) => o.get(l.objectId)![2] < 0), `a table's legs go down (${JSON.stringify([...o])})`);
  check(!touching(table).length, "and clear its top");
}
{
  // a plate with a square hole, and a pin through it a little low
  const plate = part("plate", [[0, 0, 0, 40, 15, 10], [0, 25, 0, 40, 40, 10], [0, 15, 0, 15, 25, 10], [25, 15, 0, 40, 25, 10]]);
  const pin = part("pin", [[16, 16, -5, 24, 24, 14]]);
  const by = explodeOffsets([pin, plate]).get("pin");
  check(!!by && by[0] === 0 && by[1] === 0 && by[2] > 0, `a pin leaves its hole along it (${by})`);
}
{
  const cabinet = [
    part("back", [[0, 38, 0, 80, 40, 180]]),
    part("left", [[0, 0, 0, 2, 38, 180]]),
    part("right", [[78, 0, 0, 80, 38, 180]]),
    ...[0, 60, 120, 178].map((z, i) => part(`shelf${i}`, [[2, 0, z, 78, 38, z + 2]])),
  ];
  check(!touching(cabinet).length, `a cabinet's panels all part (${touching(cabinet).join(", ")})`);
}
{
  const group = ["a", "b", "c"].map((id, i) => part("group", [[0, 0, i * 10, 40, 40, i * 10 + 10]], { partId: id }));
  check(explodeOffsets(group).size === 2 && !touching(group, (m) => m.partId!).length, "a group on its own comes apart into what it holds");
}
{
  const many = Array.from({ length: 100 }, (_, i) => part(`o${i}`, [[(i % 10) * 10, Math.floor(i / 10) * 10, 0, (i % 10) * 10 + 9, Math.floor(i / 10) * 10 + 9, 30]]));
  const o = explodeOffsets(many);
  check(o.get("o0")![0] < -40 && o.get("o99")![0] > 40 && Math.abs(o.get("o55")![0]) < 6, "many parts spread from the middle");
}
check(explodeOffsets([]).size === 0 && explodeOffsets([part("one", [[0, 0, 0, 1, 1, 1]])]).size === 0, "nothing, or one part, stays as it is");
{
  const meshes = [part("a", [[0, 0, 0, 40, 40, 10]]), part("b", [[0, 0, 10, 40, 40, 12]]), part("other", [[0, 0, 10, 40, 40, 12]], { layerId: "hidden" })];
  const before = meshes.map((m) => [...m.triangles]);
  check(explodedMeshes(meshes, new Set(["layer"])) === meshes, "the view gets the model itself until it is exploded");
  (store as { session: unknown }).session = {};
  setExploded(0.5);
  const half = explodedMeshes(meshes, new Set(["layer"]));
  const full = explodeOffsets(meshes.slice(0, 2)).get("b")![2];
  check(Math.abs(half[1].triangles[2] - (10 + full / 2)) < 1e-3 && Math.abs(half[1].edges[2] - (10 + full / 2)) < 1e-3, "half way, faces and edges have gone half as far");
  check(half[2] === meshes[2], "what is on a layer the view doesn't show stays");
  check(meshes.every((m, i) => m.triangles.every((v, k) => v === before[i][k])), "the drawing's own faces aren't written to");
  setExploded(0);
  check(explodedMeshes(meshes, new Set(["layer"])) === meshes, "and put back it is the model itself");
}

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
