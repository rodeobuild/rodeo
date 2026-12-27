// Checks a HATCH's island detection style (DXF group 75) in read.ts's hatchOf and fillRings.ts's islandRings: 0 Normal
// keeps every loop and nests them into holes; 1 Outer keeps the outermost area (its first islands are holes, and the
// loops inside those islands are not filled); 2 Ignore keeps each outermost loop whole and drops the loops inside it.
// Made-up hatches from the DXF Reference's rule for group 75 (0 odd parity, 1 outermost area only, 2 through the entire
// area), with the loop nesting of ezdxf's hatches_1.dxf (its solid hatch with four nested loops, style 1). Run from web/:
//   node_modules/.bin/tsx packages/dxf/src/dxfHatchIsland.check.ts </dev/null

import type { Pt } from "@rodeo.build/vwx/types";
import { chain, hatchOf, type Entry, type Pair } from "./read.ts";
import { fillShapesTs, islandRings } from "./fillRings.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A closed polyline loop (flags 2) of a square. */
function loop(x: number, y: number, s: number): Pair[] {
  const pts: Pt[] = [
    { x, y },
    { x: x + s, y },
    { x: x + s, y: y + s },
    { x, y: y + s },
  ];
  const out: Pair[] = [
    { code: 92, value: "2" },
    { code: 72, value: "0" },
    { code: 73, value: "1" },
    { code: 93, value: String(pts.length) },
  ];
  for (const p of pts) out.push({ code: 10, value: String(p.x) }, { code: 20, value: String(p.y) });
  return out;
}

/** A solid HATCH of the squares (x, y, s) with its island style; the first is the outermost. */
function hatch(style: number, squares: [number, number, number][]): Entry {
  const pairs: Pair[] = [
    { code: 70, value: "1" },
    { code: 91, value: String(squares.length) },
  ];
  for (const [x, y, s] of squares) pairs.push(...loop(x, y, s));
  // the island style comes after the loops, as the DXF Reference orders the HATCH groups
  pairs.push({ code: 75, value: String(style) }, { code: 76, value: "1" });
  return { type: "HATCH", pairs };
}

// nested: 0 is 0..100, 1 is 10..90 (a hole), 2 is 30..70 (an island in the hole), 3 is 40..60 (a hole in that island)
const nested: [number, number, number][] = [
  [0, 0, 100],
  [10, 10, 80],
  [30, 30, 40],
  [40, 40, 20],
];

const normal = hatchOf(hatch(0, nested)).rings;
check(normal.length === 4, "Normal keeps all four loops");
const normalFills = fillShapesTs(normal.filter((r) => r.length >= 3));
check(normalFills.length === 2, "Normal: the outer fill and the island in the hole are two fills");
check(normalFills.map((f) => f.holes).join() === "true,true", "Normal: each fill has its hole (the island's hole too)");

const outer = hatchOf(hatch(1, nested)).rings;
check(outer.length === 2, "Outer keeps the outermost loop and its first island (2 loops)");
const outerFills = fillShapesTs(outer.filter((r) => r.length >= 3));
check(outerFills.length === 1 && outerFills[0].holes, "Outer: one fill, the first island a hole, nothing filled inside it");

const ignore = hatchOf(hatch(2, nested)).rings;
check(ignore.length === 1, "Ignore keeps only the outermost loop");
const ignoreFills = fillShapesTs(ignore.filter((r) => r.length >= 3));
check(ignoreFills.length === 1 && !ignoreFills[0].holes, "Ignore: one solid fill with no hole");

// two separate outermost loops, one with an island
const two: [number, number, number][] = [
  [0, 0, 10],
  [20, 0, 10],
  [22, 2, 6],
];
check(hatchOf(hatch(1, two)).rings.length === 3, "Outer keeps both separate outermost loops and the island in the second as a hole");
check(hatchOf(hatch(2, two)).rings.length === 2, "Ignore keeps both separate outermost loops and drops the island");

// the rule for styles 0 and other values: every loop is kept
check(islandRings([[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]], 0, [0]).length === 1, "islandRings keeps the only loop at style 0");
check(islandRings(normal, 9, [0, 0, 0, 0]).length === 4, "islandRings keeps every loop for an unknown style");
check(islandRings([], 1, []).length === 0, "islandRings of no loops is empty");

// a loop marked as an area's outer edge (92: 1) or as a first island (16) was picked too, however deep it is
check(islandRings(normal, 1, [1, 16, 1, 16]).length === 4, "Outer keeps a marked area inside another's island, with its island");
check(islandRings(normal, 1, [7, 22, 6, 6]).length === 2, "Outer leaves out the loops marked neither");
check(islandRings(normal, 2, [1, 16, 1, 16]).length === 2, "Ignore keeps the two marked areas and drops both islands");
// more loops than are nested stay as they are
const many = Array.from({ length: 201 }, (_, i): Pt[] => [{ x: 0, y: 0 }, { x: 1000 - i, y: 0 }, { x: 0, y: 1000 - i }]);
check(islandRings(many, 2, many.map(() => 0)).length === 201, "more than 200 loops are all kept");

// an edge loop (flags 0) whose line edges are listed out of order, each the wrong way round: joined end to end it is
// the square again, not a bow tie (an associative hatch lists its edges in their source objects' order)
function lineLoop(edges: [number, number, number, number][]): Pair[] {
  const out: Pair[] = [{ code: 92, value: "0" }, { code: 93, value: String(edges.length) }];
  for (const [x0, y0, x1, y1] of edges) {
    out.push({ code: 72, value: "1" }, { code: 10, value: String(x0) }, { code: 20, value: String(y0) });
    out.push({ code: 11, value: String(x1) }, { code: 21, value: String(y1) });
  }
  return out;
}
const walked: [number, number, number, number][] = [
  [0, 0, 10, 0],
  [10, 0, 10, 10],
  [10, 10, 0, 10],
  [0, 10, 0, 0],
];
const shuffled: [number, number, number, number][] = [walked[1], walked[3], walked[0], [0, 10, 10, 10]];
const area = (r: Pt[]): number => Math.abs(r.reduce((s, p, i) => s + (r[(i + 1) % r.length].x - p.x) * (r[(i + 1) % r.length].y + p.y), 0)) / 2;
const edgeLoop = (edges: [number, number, number, number][]): Entry => ({
  type: "HATCH",
  pairs: [{ code: 70, value: "1" }, { code: 91, value: "1" }, ...lineLoop(edges), { code: 76, value: "1" }],
});
const w = hatchOf(edgeLoop(walked)).rings;
check(w.length === 1 && w[0].length === 4 && area(w[0]) === 100, "a walked edge loop is the 10 by 10 square");
const s = hatchOf(edgeLoop(shuffled)).rings;
check(s.length === 1 && s[0].length === 4 && area(s[0]) === 100, "edges listed out of order and turned round join to the same square");

// edges that meet in the file's order stay in it, though another edge starts nearer: a figure that touches itself at (5,5)
const eight = chain([[{ x: 0, y: 0 }, { x: 5, y: 5 }], [{ x: 5, y: 5 }, { x: 10, y: 0 }], [{ x: 10, y: 0 }, { x: 10, y: 10 }], [{ x: 10, y: 10 }, { x: 5, y: 5 }], [{ x: 5, y: 5 }, { x: 0, y: 10 }], [{ x: 0, y: 10 }, { x: 0, y: 0 }]]);
check(eight.map((p) => `${p.x},${p.y}`).join(" ") === "0,0 5,5 10,0 10,10 5,5 0,10", "edges that meet keep the file's order");

console.log(failures === 0 ? "all pass" : `${failures} failed`);
if (failures) process.exit(1);
