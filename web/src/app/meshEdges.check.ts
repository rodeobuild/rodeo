// The lines the 3D view draws a mesh with in its line modes (meshEdges.ts).
//   npx tsx src/app/meshEdges.check.ts
import { dropMeshEdgesRoom, meshEdges } from "./meshEdges.ts";

let failed = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
type P = [number, number, number];
const quad = (a: P, b: P, c: P, d: P): number[] => [...a, ...b, ...c, ...a, ...c, ...d];
const box = (x: number, y: number, z: number, w: number): number[] => {
  const p = (i: number): P => [x + (i & 1 ? w : 0), y + (i & 2 ? w : 0), z + (i & 4 ? w : 0)];
  return [quad(p(0), p(2), p(3), p(1)), quad(p(4), p(5), p(7), p(6)), quad(p(0), p(1), p(5), p(4)), quad(p(2), p(6), p(7), p(3)), quad(p(0), p(4), p(6), p(2)), quad(p(1), p(3), p(7), p(5))].flat();
};
/** each line as its two ends' text, least first */
const linesOf = (t: number[], pairs: Uint32Array): string[] =>
  Array.from({ length: pairs.length / 2 }, (_, i) => [pairs[2 * i]!, pairs[2 * i + 1]!].map((c) => t.slice(3 * c, 3 * c + 3).join()).sort().join(" ")).sort();

const cube = box(0, 0, 0, 10);
const c = meshEdges(cube);
check(c.creases.length / 2 === 12 && c.facets.length === 0, `a cube has its 12 edges and no line across a face (${c.creases.length / 2}, ${c.facets.length / 2})`);
check(new Set(linesOf(cube, c.creases)).size === 12, "each once");

// one face wound the other way: the same lines
const turned = cube.slice();
for (let i = 0; i < 3; i++) [turned[3 + i], turned[6 + i]] = [turned[6 + i]!, turned[3 + i]!];
const t = meshEdges(turned);
check(linesOf(turned, t.creases).join() === linesOf(cube, c.creases).join() && t.facets.length === 0, "a triangle wound against its neighbours changes nothing");

const sheet = quad([0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]);
check(meshEdges(sheet).creases.length / 2 === 4, "a flat sheet has its rim");

// a tube open at both ends, 36 sides (10 degrees each) and one 12 sides (30 degrees each)
const tube = (n: number): number[] =>
  Array.from({ length: n }, (_, i) => {
    const at = (k: number, z: number): P => [Math.cos((2 * Math.PI * (k % n)) / n) * 100, Math.sin((2 * Math.PI * (k % n)) / n) * 100, z];
    return quad(at(i, 0), at(i + 1, 0), at(i + 1, 50), at(i, 50));
  }).flat();
const round = meshEdges(tube(36));
check(round.creases.length / 2 === 72 && round.facets.length / 2 === 36, `a smooth tube has its rims, and its sides' folds as facets (${round.creases.length / 2}, ${round.facets.length / 2})`);
const faceted = meshEdges(tube(12));
check(faceted.creases.length / 2 === 36 && faceted.facets.length === 0, `a tube of 12 sides has its folds as edges (${faceted.creases.length / 2}, ${faceted.facets.length / 2})`);

// a ball closes on itself with no fold sharp enough: its facets are what there is to draw
const ball: number[] = [];
const on = (i: number, j: number): P => {
  if (j === 0) return [0, 0, -100];
  if (j === 18) return [0, 0, 100];
  const [a, b] = [(2 * Math.PI * (i % 36)) / 36, (Math.PI * j) / 18 - Math.PI / 2];
  return [Math.cos(a) * Math.cos(b) * 100, Math.sin(a) * Math.cos(b) * 100, Math.sin(b) * 100];
};
for (let j = 0; j < 18; j++) for (let i = 0; i < 36; i++) ball.push(...(j === 0 ? [...on(i, 0), ...on(i + 1, 1), ...on(i, 1)] : j === 17 ? [...on(i, 17), ...on(i + 1, 17), ...on(i, 18)] : quad(on(i, j), on(i + 1, j), on(i + 1, j + 1), on(i, j + 1))));
const b = meshEdges(ball);
check(b.creases.length > 0 && b.facets.length === 0, `a ball, with no crease, is drawn by its facets (${b.creases.length / 2})`);

// 0 and -0 are one place; a sliver with no area and an empty mesh have nothing
const zero = meshEdges([...quad([0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]), ...quad([-0, 0, -0], [0, 10, 0], [0, 10, 10], [0, 0, 10])]);
check(zero.creases.length / 2 === 7, `two sheets that meet on a side share it (${zero.creases.length / 2})`);
check(meshEdges([0, 0, 0, 1, 1, 1, 2, 2, 2]).creases.length === 0 && meshEdges([]).creases.length === 0, "a sliver and an empty mesh have none");
dropMeshEdgesRoom();
check(meshEdges(box(5, 5, 5, 1)).creases.length / 2 === 12, "and the finder starts afresh after its room is let go");

console.log(failed ? `${failed} failed` : "all passed");
if (failed) process.exitCode = 1;
