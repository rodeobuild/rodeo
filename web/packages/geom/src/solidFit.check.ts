// Node check of how far an edge cut (Fillet Edge, Chamfer Edge) can go before it runs past the faces it is cut from
// (cutLimit), and that it holds back nothing that fits: solids whose faces have sharp corners, a stair, a rounded box and a
// half pipe. Run from web/: npx tsx --expose-gc packages/geom/src/solidFit.check.ts </dev/null

import assert from "node:assert/strict";
import { subtractMeshes } from "@rodeo.build/vwx/csg";
import { cutLimit, edgeCuts, isClosedMesh, meshVolume, type SolidEdge, solidEdges } from "./solidOps.ts";

type P2 = readonly [number, number];

/** A convex outline drawn anticlockwise in plan, stood up from 0 to h. */
function prism(outline: readonly P2[], h: number): number[] {
  const t: number[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    t.push(...a, 0, ...b, 0, ...b, h, ...a, 0, ...b, h, ...a, h);
    if (i > 0 && i < outline.length - 1) t.push(...outline[0], h, ...a, h, ...b, h, ...outline[0], 0, ...b, 0, ...a, 0);
  });
  return t;
}
const regular = (n: number, r: number): P2[] => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);
const near = (got: number, want: number, what: string): void => assert.ok(Math.abs(got - want) < 0.05, `${what}: ${got}, not ${want}`);
const topOf = (edges: readonly SolidEdge[], h: number): number[] => edges.flatMap((e, i) => (Math.abs(e.a[2] - h) < 1e-3 && Math.abs(e.b[2] - h) < 1e-3 ? [i] : []));

const cube = prism([[-500, -500], [500, -500], [500, 500], [-500, 500]], 1000);
const edges = solidEdges(cube);
const top = topOf(edges, 1000);
assert.equal(top.length, 4);
// two opposite edges meet in the middle of a 1000 top; one alone goes right across it and down its side
near(cutLimit(cube, edges, top, "fillet"), 500, "four top edges, fillet");
near(cutLimit(cube, edges, top, "chamfer"), 500, "four top edges, chamfer");
near(cutLimit(cube, edges, [top[0]], "fillet"), 1000, "one top edge");
assert.equal(cutLimit(cube, edges, [], "fillet"), Infinity);
const rounded = subtractMeshes(cube, edgeCuts(cube, edges, top, "fillet", 400))!.triangles;
assert.ok(isClosedMesh(rounded));
assert.ok(Math.abs(meshVolume(rounded) - 886.3e6) < 1e6, `volume ${meshVolume(rounded)}`);

// a board: its thin side is the limit
const board = prism([[0, 0], [2000, 0], [2000, 300], [0, 300]], 18);
const boardEdges = solidEdges(board);
near(cutLimit(board, boardEdges, topOf(boardEdges, 18), "fillet"), 18, "a board's top edges");

// a face whose corners are sharper than a right angle still takes a cut, up to its height in front of the edge
const three = prism(regular(3, 500), 1000);
const threeEdges = solidEdges(three);
const threeTop = topOf(threeEdges, 1000);
near(cutLimit(three, threeEdges, [threeTop[0]], "fillet"), 750, "a triangle's top edge");
for (const size of [20, 200]) {
  const cut = subtractMeshes(three, edgeCuts(three, threeEdges, threeTop, "fillet", size))!.triangles;
  assert.ok(size <= cutLimit(three, threeEdges, threeTop, "fillet") && isClosedMesh(cut) && meshVolume(cut) < meshVolume(three), `a ${size} round on a triangle's top`);
}
// its upright edges are 60 degrees, so a round of 100 runs 173 along each face
near(cutLimit(three, threeEdges, [threeEdges.findIndex((e) => Math.abs(e.a[2] - e.b[2]) > 999)], "fillet"), (500 * Math.sqrt(3)) * Math.tan(Math.PI / 6), "a triangle's upright edge");

// a cylinder's rim goes to about its radius
const drum = prism(regular(48, 500), 1000);
const drumEdges = solidEdges(drum);
assert.ok(cutLimit(drum, drumEdges, topOf(drumEdges, 1000), "fillet") > 495, "a cylinder's rim");

// an edge beside a rounded corner is not held back to the round's first strip
const strip = Array.from({ length: 13 }, (_, i): P2 => [400 + 100 * Math.cos((Math.PI * i) / 24), 400 + 100 * Math.sin((Math.PI * i) / 24)]);
const soft = prism([[-500, -500], [500, -500], ...strip, [-500, 500]], 1000);
const softEdges = solidEdges(soft);
const beside = softEdges.findIndex((e) => [e.a, e.b].every((p) => Math.abs(p[2] - 1000) < 1e-3 && Math.abs(p[0] - 500) < 1e-3));
assert.ok(beside >= 0 && cutLimit(soft, softEdges, [beside], "fillet") > 400, "the edge beside a rounded corner");

// two edges that face each other on different levels don't share a face: the lower step's and the upper one's
const steps = [...prism([[0, 0], [600, 0], [600, 1000], [0, 1000]], 200), ...prism([[250, 0], [600, 0], [600, 1000], [250, 1000]], 400).map((v, i) => (i % 3 === 2 && v === 0 ? 200 : v))];
const lower: SolidEdge = { ...solidEdges(prism([[0, 0], [600, 0], [600, 1000], [0, 1000]], 200)).find((e) => [e.a, e.b].every((p) => p[2] === 200 && p[0] === 0))! };
const upper: SolidEdge = { ...solidEdges(prism([[250, 0], [600, 0], [600, 1000], [250, 1000]], 400)).find((e) => [e.a, e.b].every((p) => p[2] === 400 && p[0] === 600))! };
near(cutLimit(steps, [lower, upper], [0, 1], "chamfer"), Math.min(cutLimit(steps, [lower], [0], "chamfer"), cutLimit(steps, [upper], [0], "chamfer")), "steps at two heights");

console.log("solidFit.check ok");
