// Checks how elements trimmed to roofs, and walls cut by solid operations, come out (building.ts's archicadSolidOperations),
// under Node, on walls and roofs made up here. Run from web/:
//   npx tsx packages/archicad/src/roofTrims.check.ts
// A wall that goes up into its roof by its own priority, and barely stands out of it, is cut where it stops in the roof, and the
// roof is cut round it, so no face of one lies in a face of the other. A wall whose end runs past its roof's edge under the next
// roof is cut there; one that runs out past every roof is left whole. A wall that a hidden operator cuts by half a litre
// is cut, and by a few cubic centimetres is left. A sloping I-beam swept up through a wall takes away all that is over it. A wall cropped to roofs (WallCrop) is cut to their planes, each over its stretch.

import { facesOf, flatFaces } from "@rodeo.build/format";
import type { Body, BuildingObject, Wall } from "@rodeo.build/vwx/building";
import { archicadSolidOperations, type ArchicadSetup } from "./building.ts";
import type { WallCrop } from "./construction.ts";
import type { ArchicadRead } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, slack = 0.5): boolean => Math.abs(a - b) <= slack;

type P = [number, number, number];
/** A solid over an outline (anticlockwise, mm), its underside's and its top's height given at each corner. */
function solid(outline: readonly [number, number][], under: (x: number) => number, top: (x: number) => number): Body {
  const low = outline.map(([x, y]): P => [x, y, under(x)]);
  const high = outline.map(([x, y]): P => [x, y, top(x)]);
  const n = outline.length;
  const faces = [[...low].reverse(), high, ...low.map((_, i) => [low[i]!, low[(i + 1) % n]!, high[(i + 1) % n]!, high[i]!])];
  return { ...flatFaces(faces.map((f) => f.flat())) };
}
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

/** The volume of an object's bodies (mm³), its highest point and that point's y. */
function measure(o: BuildingObject): { volume: number; top: number; ridge: number } {
  let volume = 0;
  let top = -Infinity;
  let ridge = 0;
  for (const b of o.bodies)
    for (const f of facesOf(b)) {
      for (let i = 2; i < f.length; i += 3) if (f[i]! > top) [top, ridge] = [f[i]!, f[i - 1]!];
      for (let i = 3; i + 5 < f.length; i += 3)
        volume += (f[0]! * (f[i + 1]! * f[i + 5]! - f[i + 2]! * f[i + 4]!) + f[1]! * (f[i + 2]! * f[i + 3]! - f[i]! * f[i + 5]!) + f[2]! * (f[i]! * f[i + 4]! - f[i + 1]! * f[i + 3]!)) / 6;
    }
  return { volume, top, ridge };
}

interface MadeRoof {
  guid: string;
  body: Body;
  thickness: number;
  slope: number;
  hidden?: boolean;
}
/** Runs the stage on one wall and these roofs: `trims` names the roofs the wall is trimmed to, `cutters` the ones that cut it as solid operations. */
function run(wall: Wall, roofs: readonly MadeRoof[], trims: readonly string[], cutters: readonly string[] = [], wallPriority = 900, crops: readonly WallCrop[] = [], sweep = 0, joins: readonly [string, string][] = []) {
  const objects: BuildingObject[] = roofs.map((r) => ({ storey: 0, category: r.hidden ? 1 : 0, name: r.guid, type: "", properties: {}, bodies: [r.body] }));
  const walls = [wall];
  const setup = {
    approx: () => {},
    elevation: () => 0,
    categories: [{ name: "Shown" }, { name: "Hidden", hidden: true }],
    made: new Map(roofs.map((r, i) => [r.guid, [i]])),
    materials: [],
    buildingMaterials: new Map([
      [1, { priority: wallPriority }],
      [2, { priority: 500 }],
    ]),
    composites: new Map(),
  } as unknown as ArchicadSetup;
  const read = {
    construction: {
      walls: [
        {
          ...{ guid: "wall", structure: "basic", buildingMaterial: 1, thickness: wall.thickness / 1000, bottomOffset: wall.bottom / 1000, crops },
          ...{ begin: { x: wall.start.x / 1000, y: wall.start.y / 1000 }, end: { x: wall.end.x / 1000, y: wall.end.y / 1000 }, faces: { outside: wall.thickness / 2000 } },
        },
      ],
      roofs: roofs.map((r) => ({ guid: r.guid, structure: "basic", buildingMaterial: 2, thickness: r.thickness / 1000, slope: r.slope })),
    },
    solidOperations: {
      operations: cutters.map((c) => ({ guid: `o-${c}`, target: "wall", operator: c, kind: "subtract", sweep })),
      trims: trims.map((roof) => ({ guid: `t-${roof}`, target: "wall", roof, keep: "under" })),
      joins,
      problems: 0,
    },
  } as unknown as ArchicadRead;
  archicadSolidOperations(read, setup, { walls, slabs: [], objects, openings: [] }, new Map([["wall", { storey: 0, wall: 0 }]]), new Map());
  return { whole: walls.length === 1, wall: objects.length > roofs.length ? measure(objects.at(-1)!) : null, roofs: objects.slice(0, roofs.length).map(measure) };
}
const wallOf = (x0: number, x1: number, thickness: number, height: number): Wall => ({ storey: 0, category: 0, name: "WAL", start: { x: x0, y: 0 }, end: { x: x1, y: 0 }, thickness, bottom: 0, height }) as unknown as Wall;

// a flat roof 300 thick, its underside at 3000, over a wall whose priority takes it up through the roof to 20 under its top; the wall
// stands 10 above the roof: a sliver next to the part of it that stays in the roof
{
  const roof: MadeRoof = { guid: "roof", body: solid(rect(-500, -1000, 5500, 1000), () => 3000, () => 3300), thickness: 300, slope: 0 };
  const r = run(wallOf(0, 5000, 300, 3310), [roof], ["roof"]);
  check(!r.whole && r.wall !== null && near(r.wall.top, 3280), `a wall up into its roof, just out of it, is cut where it stops in the roof (top ${r.wall?.top})`);
  check(near(r.roofs[0]!.volume / 1e9, (6000 * 2000 * 300 - 5000 * 300 * 280) / 1e9, 1e-6), `and the roof gives way to it (${(r.roofs[0]!.volume / 1e9).toFixed(4)} m³)`);
}

// two roofs falling from a ridge at x 4000, 200 thick; the wall trimmed to the first runs 69 past the ridge, under the second
{
  const rise = Math.tan(Math.PI / 6);
  const thick = 200 / Math.cos(Math.PI / 6);
  const up = (x: number): number => 2000 + x * rise;
  const down = (x: number): number => 2000 + (8000 - x) * rise;
  const first: MadeRoof = { guid: "first", body: solid(rect(-500, -1000, 4000, 1000), up, (x) => up(x) + thick), thickness: 200, slope: Math.PI / 6 };
  const second: MadeRoof = { guid: "second", body: solid(rect(4000, -1000, 8500, 1000), down, (x) => down(x) + thick), thickness: 200, slope: Math.PI / 6 };
  const wall = wallOf(1000, 4069, 200, 5000);
  const r = run(wall, [first, second], ["first"], [], 100);
  check(!r.whole && r.wall !== null && r.wall.top < up(4069) + 1, `a wall whose end is under the next roof is cut under the first's plane (top ${r.wall?.top.toFixed(0)}, the ridge's underside at ${up(4000).toFixed(0)})`);
  check(run(wall, [first], ["first"], [], 100).whole, "with no roof there it runs out past the edge, and is left whole");
  check(run(wall, [first, { ...second, hidden: true }], ["first"], [], 100).whole, "nor does a hidden roof count");
}

// a gable: two roofs joined at a ridge over x 4000, and a wall across both, trimmed to the first only and as high as the ridge
{
  const rise = Math.tan(Math.PI / 6);
  const thick = 200 / Math.cos(Math.PI / 6);
  const up = (x: number): number => 2000 + x * rise;
  const down = (x: number): number => 2000 + (8000 - x) * rise;
  const first: MadeRoof = { guid: "first", body: solid(rect(-500, -1000, 4000, 1000), up, (x) => up(x) + thick), thickness: 200, slope: Math.PI / 6 };
  const second: MadeRoof = { guid: "second", body: solid(rect(4000, -1000, 8500, 1000), down, (x) => down(x) + thick), thickness: 200, slope: Math.PI / 6 };
  const wall = wallOf(1000, 7000, 200, 6000);
  const joined = run(wall, [first, second], ["first"], [], 100, [], 0, [["second", "first"]]);
  // under each roof from the wall's end up to the ridge
  const area = (z: number): number => (z + up(4000)) / 2;
  const gable = 3000 * area(up(1000)) + 3000 * area(down(7000));
  check(!joined.whole && joined.wall !== null && near(joined.wall.volume / 1e9, (gable * 200) / 1e9, 1e-4), `a wall trimmed to one of two joined roofs is cut by both (${joined.wall && (joined.wall.volume / 1e9).toFixed(4)} m³, ${((gable * 200) / 1e9).toFixed(4)} wanted)`);
  check(run(wall, [first, second], ["first"], [], 100).whole, "and not by a roof that is only next to it");
  // a wall all under the named roof is not touched by the joined one
  const short = run(wallOf(1000, 3000, 200, 6000), [first, second], ["first"], [], 100, [], 0, [["first", "second"]]);
  check(near(short.wall?.top ?? 0, up(3000), 1), `a wall under the named roof alone is cut by it (top ${short.wall?.top.toFixed(0)})`);
}

// a wall 1 m long and 100 thick with its top cut by a hidden solid: 5 deep is half a litre, 0.05 deep 5 cm³
{
  const cutter = (depth: number): MadeRoof => ({ guid: "cut", body: solid(rect(-100, -200, 1100, 200), () => 2500 - depth, () => 2700), thickness: 200, slope: 0, hidden: true });
  const r = run(wallOf(0, 1000, 100, 2500), [cutter(5)], [], ["cut"]);
  check(!r.whole && r.wall !== null && near(r.wall.top, 2495, 0.01), `half a litre cut off a wall shows (top ${r.wall?.top})`);
  check(run(wallOf(0, 1000, 100, 2500), [cutter(0.05)], [], ["cut"]).whole, "5 cm³ cut off it doesn't: it stays a wall");
}

// a hidden I-beam (200 wide and high, flanges and web 10 thick) rising 1 in 10 over 2 m along a wall 100 thick, whose foot stands
// between its flanges: swept up, it takes away all of the wall over its underside. Its sloping end joins the undersides of both
// its flanges, so what is swept lies over itself
{
  const section: [number, number][] = [[-100, -100], [100, -100], [100, -90], [5, -90], [5, 90], [100, 90], [100, 100], [-100, 100], [-100, 90], [-5, 90], [-5, -90], [-100, -90]];
  const cos = 1 / Math.sqrt(1.01);
  const sin = cos / 10;
  const at = ([y, z]: [number, number], x: number): P => [x - sin * z, y, x / 10 + cos * z];
  const low = section.map((p) => at(p, 0));
  const high = section.map((p) => at(p, 2000));
  const faces = [[...low].reverse(), high, ...section.map((_, i) => [low[i]!, low[(i + 1) % 12]!, high[(i + 1) % 12]!, high[i]!])];
  const beam: MadeRoof = { guid: "beam", body: { ...flatFaces(faces.map((f) => f.flat())) }, thickness: 200, slope: 0, hidden: true };
  const over = { ...wallOf(0, 3000, 100, 2000), bottom: 50 } as Wall;
  const r = run(over, [beam], [], ["beam"], 900, [], 1);
  // the sweep reaches as far as the high end's lowest corner, at 2000 + 100 sin; its underside comes up past the wall's foot 100 sin +
  // 10 (50 + 100 cos) along, and leaves a wedge of the wall under it from there on
  const end = 2000 + 100 * sin;
  const wedge = end - (100 * sin + 10 * (50 + 100 * cos));
  const left = ((3000 - end) * 2000 + (wedge * wedge) / 20) * 100;
  check(!r.whole && r.wall !== null && near(r.wall.volume / 1e6, left / 1e6, 0.1), `a sloping I-beam swept up takes away the wall over it (${r.wall && (r.wall.volume / 1e6).toFixed(2)} of 600 l left, ${(left / 1e6).toFixed(2)} wanted)`);
}

// a wall 10 m long and 200 thick cropped to two roofs that meet over x 4000, at 45 degrees: its gable, 5 high at the ridge
{
  const s = Math.SQRT1_2;
  const gable: WallCrop[] = [
    { normal: { x: -s, y: 0, z: s }, distance: 1 * s, along: { from: -1, to: 4.05 } },
    { normal: { x: s, y: 0, z: s }, distance: 9 * s, along: { from: 3.95, to: 12 } },
  ];
  const wall = wallOf(0, 10000, 200, 5000);
  const r = run(wall, [], [], [], 900, gable);
  // under the first plane 1 to 5 over 4 m, under the second 5 down to nothing at x 9000
  check(!r.whole && r.wall !== null && near(r.wall.top, 5000, 0.01) && near(r.wall.volume / 1e9, (4 * 3 + (5 * 5) / 2) * 0.2, 1e-6), `a wall cropped to two roofs is its gable (${r.wall && (r.wall.volume / 1e9).toFixed(4)} m³)`);
  check(run(wall, [], []).whole, "and whole with no crops");
  // over a stretch only: the rest of the wall stays as high as it is
  const part = run(wall, [], [], [], 900, [{ normal: { x: 0, y: 0, z: 1 }, distance: 2, along: { from: 6, to: 12 } }]);
  check(part.wall !== null && near(part.wall.volume / 1e9, (6 * 5 + 4 * 2) * 0.2, 1e-6), "a crop over a stretch of a wall leaves the rest as high as it was");
  // across the wall: y is to the left of the line, so a wall drawn the other way falls the other way
  const across: WallCrop[] = [{ normal: { x: 0, y: -s, z: s }, distance: 3 * s, along: null }];
  const ways = [wallOf(0, 4000, 200, 5000), wallOf(4000, 0, 200, 5000)].map((w) => run(w, [], [], [], 900, across).wall?.ridge ?? 0);
  check(near(ways[0]!, 100) && near(ways[1]!, -100), `a crop across the wall rises to the left of its line (the top at y ${ways.join(" and ")})`);
}

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
if (failures) process.exit(1);
