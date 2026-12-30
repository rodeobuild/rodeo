// Checks for slabEdges.ts and building.ts's archicadSlabEdges: a floor that runs out in a wall's face stops at the wall where
// all of its skins are weaker than the wall's, so that nothing of it shows there, and stays as it is where it is as strong.
// Made-up floors and walls first (corners, doors, composites, free ends), then the stage in TypeScript and in the module. With
// PLN_SAMPLES set to a folder of .pln and .pla files, every file's floors, both ways, and that none is left in a stronger
// wall's face. Files are named by number.
//
//   node --expose-gc --import tsx packages/archicad/src/slabEdges.check.ts
//   PLN_SAMPLES=<folder> node --max-old-space-size=8000 --expose-gc --import tsx packages/archicad/src/slabEdges.check.ts

import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { Opening, Slab, Wall } from "@rodeo.build/vwx/building";
import { archicadSetup, archicadSlabEdges, archicadSlabs, archicadWalls } from "./building.ts";
import { readArchicad, type ArchicadRead } from "./read.ts";
import { wallStrips, type EdgeSlab, type EdgeWall } from "./slabEdges.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const is = (got: unknown, want: unknown, what: string): void => {
  const same = JSON.stringify(got) === JSON.stringify(want);
  check(same, `${what}${same ? "" : ` (${JSON.stringify(got)}, not ${JSON.stringify(want)})`}`);
};

type XY = [number, number];
const pts = (...ring: XY[]): { x: number; y: number }[] => ring.map(([x, y]) => ({ x, y }));

// ---- the strips a wall takes (mm) -------------------------------------------------------------------------------------
/** a wall 300 thick from `a` to `b`, 0 to 3000 up, of priority 500 */
const wall = (a: XY, b: XY, over: Partial<EdgeWall> = {}): EdgeWall => ({ start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, thickness: 300, bottom: 0, top: 3000, group: 1, skins: [{ priority: 500, thickness: 300 }], gaps: [], ...over });
/** a floor 4000 by 3000 from the origin, 100 to 200 up, of priority 400 */
const floor = (over: Partial<EdgeSlab> = {}): EdgeSlab => ({ outline: pts([0, 0], [4000, 0], [4000, 3000], [0, 3000]), holes: [], bottom: 100, top: 200, group: 1, priority: 400, ...over });
/** the strips as "x from..to y from..to", rounded */
const strips = (s: EdgeSlab, ...walls: EdgeWall[]): string[] =>
  wallStrips(s, walls).map((ring) => {
    const [xs, ys] = [ring.map((p) => Math.round(p.x)), ring.map((p) => Math.round(p.y))];
    return `x ${Math.min(...xs)}..${Math.max(...xs)} y ${Math.min(...ys)}..${Math.max(...ys)}`;
  });
// along the floor's front edge, its outer face in the edge's plane
const front = (over: Partial<EdgeWall> = {}): EdgeWall => wall([-1000, 150], [5000, 150], over);
is(strips(floor(), front()), ["x 0..4000 y -1..300"], "a floor that runs out in a stronger wall's face gives up what is in the wall");
is(strips(floor(), wall([5000, 150], [-1000, 150])), ["x 0..4000 y -1..300"], "whichever way the wall runs");
is(strips(floor({ outline: [...floor().outline].reverse() }), front()), ["x 0..4000 y -1..300"], "and whichever way the floor's outline does");
is(strips(floor({ priority: 500 }), front()), [], "one as strong as the wall keeps its edge");
is(strips(floor({ priority: 600 }), front()), [], "and so does a stronger one");
is([strips(floor({ group: 2 }), front()), strips(floor({ group: 0 }), front({ group: 0 }))], [[], []], "a wall of another intersection group takes nothing, and none does in group 0");
is([strips(floor({ bottom: -50 }), front()), strips(floor(), front({ top: 150 }))], [[], []], "nor does one that stands over a part of the floor's thickness");
is(strips(floor(), wall([-1000, -150], [5000, -150])), [], "a floor that stops at the wall's near face is left");
is(strips(floor(), wall([-1000, 100], [5000, 100])), [], "and so is one that stops inside the wall");
is(strips(floor(), wall([1000, 150], [3000, 150])), ["x 1000..3000 y -1..300"], "no further along than the wall goes");
{
  const gaps = [{ from: 2000, to: 3000, bottom: 100, top: 2100 }, { from: 4000, to: 4500, bottom: 1000, top: 2000 }];
  is(strips(floor(), front({ gaps })), ["x 0..1000 y -1..300", "x 2000..4000 y -1..300"], "a door leaves the floor in it, a window over the floor changes nothing");
}
{
  const skins = [{ priority: 300, thickness: 50 }, { priority: 500, thickness: 200 }, { priority: 450, thickness: 50 }];
  is(strips(floor(), front({ skins })), ["x 0..4000 y -1..250"], "as deep as the skins from that face are stronger (its right face, the last skin)");
  is(strips(floor(), wall([5000, 150], [-1000, 150], { skins })), [], "none where the skin in the face is weaker");
}
{
  // the front wall mitred with one along the floor's right side; and one stopping square at the other
  const cut = (left: number, right: number) => [{ bottom: 0, top: 3000, left, right }];
  is(strips(floor(), wall([-1000, 150], [3850, 150], { ends: [[], cut(150, -150)] }), wall([3850, 150], [3850, 5000], { ends: [cut(150, -150), []] })), ["x 0..4000 y -1..300", "x 3700..4001 y 0..3000"], "round a corner to the walls' own corner");
  is(strips(floor(), wall([0, 150], [3850, 150], { ends: [[], cut(150, 150)] }))[0], "x 0..3700 y -1..300", "and only as far as the wall is cut");
  const low = [{ bottom: 0, top: 150, left: 0, right: 0 }, { bottom: 150, top: 3000, left: 150, right: 150 }];
  is(strips(floor(), wall([0, 150], [4000, 150], { ends: [[], low] }))[0], "x 0..4000 y -1..300", "an end cut over a part of the floor's heights counts where it is not");
}
is(strips(floor(), wall([2000, 0], [2000, -3000]), wall([1000, 0], [1000, 2500])), ["x 850..1150 y -1..300"], "a wall's free end in the floor's edge takes the floor as far as it is thick, where the wall is on the floor's side");
is(strips(floor({ holes: [pts([1000, 1000], [2000, 1000], [2000, 2000], [1000, 2000])] }), wall([500, 850], [2500, 850])), ["x 1000..2000 y 700..1001"], "a hole's edge in a wall's face is one too");

// ---- the stage, in TypeScript and in the module -----------------------------------------------------------------------
const material = (index: number, priority: number, surface: number) => ({ guid: `m${index}`, index, name: `Material ${index}`, priority, surface, cutFill: 0, cutFillPen: 0, cutFillBackgroundPen: 0 });
const surface = (index: number) => ({ guid: `s${index}`, index, name: `Surface ${index}`, color: { r: index / 10, g: 0, b: 0 }, transparency: 0, texture: null });
const attributes = {
  stories: [{ guid: "ground", index: 0, name: "Ground", level: 0, height: 3 }],
  modules: [],
  layers: [
    { guid: "l1", index: 1, name: "Walls", hidden: false, locked: false, wireframe: false, intersectionGroup: 1 },
    { guid: "l2", index: 2, name: "Off", hidden: true, locked: false, wireframe: false, intersectionGroup: 1 },
  ],
  ...{ surfaces: [1, 2, 3, 4].map(surface), fills: [], buildingMaterials: [material(1, 500, 1), material(2, 400, 2), material(3, 600, 3)] },
  composites: [{ guid: "c1", index: 1, name: "Floor", skins: [{ buildingMaterial: 2, thickness: 0.02, kind: "finish", framePen: 0 }, { buildingMaterial: 3, thickness: 0.08, kind: "core", framePen: 0 }], lines: [] }],
  ...{ profiles: [], lineTypes: [], layerCombinations: [], zoneCategories: [], pens: { modelPens: [], tables: [] }, geoLocation: null, problems: {} },
};
let made = 0;
const readWall = (begin: XY, end: XY, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...{ guid: `w${++made}`, id: `W-${made}`, floor: "ground", story: 0, layer: 1, version: 27, serial: made },
  ...{ begin: { x: begin[0], y: begin[1] }, end: { x: end[0], y: end[1] }, arcAngle: 0, centre: null, thickness: 0.3, endThickness: 0.3 },
  ...{ bottomOffset: 0, height: 3, topOffset: 0, topFloor: null, referenceLocation: 0, referenceOffset: 0, flipped: false },
  ...{ faces: { outside: 0.15, insideBegin: -0.15, insideEnd: -0.15 }, profileType: 0, slantAlpha: Math.PI / 2, slantBeta: Math.PI / 2 },
  ...{ structure: "basic", buildingMaterial: 1, composite: 0, profileObject: null, profileParts: null, surfaces: [0, 1, 2].map(() => ({ index: 1, overridden: false })), footprint: null, box: null, openings: [], gables: [], crops: [], polygon: null },
  ...over,
});
const own = { index: 1, overridden: false };
const readSlab = (ring: XY[], over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...{ guid: `f${++made}`, id: `F-${made}`, floor: "ground", story: 0, layer: 1, top: 0.2, thickness: 0.1, structure: "basic", buildingMaterial: 2, composite: 0 },
  ...{ outline: { contours: [ring.map(([x, y]) => ({ x, y }))], arcs: [[]], vertexIds: [ring.map((_, i) => i + 1)] }, surfaces: { top: own, bottom: own, side: own }, edges: [] },
  ...over,
});
await wasm.use(readFileSync(new URL("../archicad.wasm", import.meta.url)));

/** Both ways through the stage: what TypeScript leaves, after a check that the module leaves the same. */
function stage(what: string, r: ArchicadRead, openings: Opening[] = []): { before: Slab[]; after: Slab[]; walls: Wall[] } {
  const setup = archicadSetup(r, () => 0);
  const { walls, hosts } = archicadWalls(r, setup, []);
  const { slabs, slabAt } = archicadSlabs(r, setup);
  const before = slabs.slice();
  const input = { attributes: r.attributes, penColours: [], penIndexes: [], classifications: null, properties: null, wallsRead: r.construction.walls, slabsRead: r.construction.slabs };
  const oneSolid = [...(r.solidOperations?.operations ?? []).flatMap((o) => [o.target, o.operator]), ...(r.solidOperations?.trims ?? []).map((t) => t.target)];
  const rs = wasm.call(466, { ...input, oneSolid, walls, hosts: [...hosts].map(([guid, h]) => [guid, { wall: h.wall }]), slabs: before, slabAt: [...slabAt], openings });
  archicadSlabEdges(r, setup, walls, hosts, slabs, slabAt, openings);
  const d = (rs as unknown) === NO_WASM ? "handed over" : differ(rs, slabs);
  check(!d, `${what}: the module builds the same${d ? ` (${d})` : ""}`);
  return { before, after: slabs, walls };
}
const readOf = (walls: unknown[], slabs: unknown[]): ArchicadRead => ({ attributes, construction: { walls, slabs }, classifications: null, properties: null }) as unknown as ArchicadRead;
const box = (s: Slab): string => {
  const [xs, ys] = [s.outline.map((p) => p.x), s.outline.map((p) => p.y)];
  return `${Math.min(...xs)}..${Math.max(...xs)} ${Math.min(...ys)}..${Math.max(...ys)}`;
};
const room: XY[] = [[0, 0], [4, 0], [4, 3], [0, 3]];
{
  const { after } = stage("a weak floor in a corner", readOf([readWall([0, 0.15], [3.85, 0.15]), readWall([3.85, 0.15], [3.85, 3])], [readSlab(room), readSlab(room, { buildingMaterial: 1 })]));
  is(after.map(box), ["0..3700 300..3000", "0..4000 0..3000"], "it stops at both walls; one of the walls' own material doesn't");
}
const heights = (s: Slab): string => `${Math.round(s.bottom)}..${Math.round(s.bottom + s.thickness)} ${box(s)}`;
{
  // 20 of a finish weaker than the wall on 80 of a core stronger than it
  const { after } = stage("a floor of two skins", readOf([readWall([0, 0.15], [4, 0.15])], [readSlab(room, { structure: "composite", composite: 1 })]));
  is(after.map(heights), ["180..200 0..4000 300..3000", "100..180 0..4000 0..3000"], "each skin by its own priority: the finish stops at the wall, the core runs on");
  is(after.map((s) => s.components?.map((c) => Math.round(c.thickness))), [[20], [80]], "each part keeps the skin that is there");
}
{
  // the wall stands from 150, half way up the floor
  const { after } = stage("a wall over part of a floor", readOf([readWall([0, 0.15], [4, 0.15], { bottomOffset: 0.15 })], [readSlab(room)]));
  is(after.map(heights), ["150..200 0..4000 300..3000", "100..150 0..4000 0..3000"], "it is cut over the heights the wall covers");
}
{
  const { after } = stage("a wall on a hidden layer", readOf([readWall([0, 0.15], [4, 0.15], { layer: 2 })], [readSlab(room)]));
  is(after.map(box), ["0..4000 0..3000"], "takes nothing");
}
{
  const door = { storey: 0, category: 0, kind: "door", wall: 0, at: { x: 2000, y: 150 }, width: 1000, height: 2100, sill: 0, bodies: [] } as unknown as Opening;
  const { after } = stage("a door in the wall", readOf([readWall([0, 0.15], [4, 0.15])], [readSlab(room)]), [door]);
  is([box(after[0]!), after[0]!.outline.filter((p) => p.y === 0).map((p) => Math.round(p.x)).sort((a, b) => a - b)], ["0..4000 0..3000", [1500, 2500]], "the floor still comes out in it");
}
{
  const { after } = stage("a sill", readOf([readWall([0, 0.15], [4, 0.15])], [readSlab([[1, 0], [2, 0], [2, 0.3], [1, 0.3]])]));
  is(after.map(box), ["1000..2000 0..300"], "a floor the wall would leave nothing of stays");
}
{
  const over = (index: number) => ({ index, overridden: true });
  const surfaces = [readSlab(room), readSlab(room, { surfaces: { top: over(4), bottom: own, side: over(3) } }), readSlab(room, { surfaces: { top: over(4), bottom: over(4), side: over(4) } }), readSlab(room, { structure: "composite", composite: 1 }), readSlab(room, { structure: "composite", composite: 1, surfaces: { top: own, bottom: own, side: null } })];
  const { after } = stage("floors in several surfaces", readOf([], surfaces));
  const seen = (s: Slab): (number | undefined)[] => [s.material ?? s.components?.[0]?.material, s.sides, s.underside];
  is(after.map(seen), [[1, undefined, undefined], [3, 2, 1], [3, undefined, undefined], [1, 2, 2], [1, 2, 2]].map((x) => x.map((v) => v ?? null)), "each side in its own: the surface that overrides, the building material's, a composite's thickest and lowest skins'");
}

// ---- the files --------------------------------------------------------------------------------------------------------
const folder = process.env.PLN_SAMPLES;
if (folder) {
  const files = readdirSync(folder).filter((f) => /\.pl[na]$/i.test(f)).sort();
  for (const [i, name] of files.entries()) {
    const path = join(folder, name);
    const [size, fd] = [statSync(path).size, openSync(path, "r")];
    const r = await readArchicad(async (at, n) => {
      const b = Buffer.alloc(n);
      readSync(fd, b, 0, n, at);
      return new Uint8Array(b.buffer, b.byteOffset, n);
    }, size);
    closeSync(fd);
    const { before, after } = stage(`file ${i + 1}`, r);
    const area = (ring: readonly { x: number; y: number }[]): number => ring.reduce((s, p, k) => s + p.x * ring[(k + 1) % ring.length]!.y - ring[(k + 1) % ring.length]!.x * p.y, 0) / 2;
    const cut = before.map((_, k) => k).filter((k) => after[k] !== before[k]);
    // a zero-width spike or a repeated point would draw a face over nothing
    const bad = [...cut.map((k) => after[k]!), ...after.slice(before.length)].filter((s) => Math.abs(area(s.outline)) <= 100 ||
      [s.outline, ...(s.holes ?? [])].some((ring) => ring.some((p, k) => {
        const [o, q] = [ring[(k + ring.length - 1) % ring.length]!, ring[(k + 1) % ring.length]!];
        const [a, b] = [[p.x - o.x, p.y - o.y], [q.x - p.x, q.y - p.y]] as const;
        return Math.hypot(...a) < 1e-3 || (Math.abs(a[0] * b[1] - a[1] * b[0]) < 1e-3 * Math.hypot(...a) * Math.hypot(...b) && a[0] * b[0] + a[1] * b[1] < 0);
      })),
    );
    check(!bad.length, `file ${i + 1}: ${cut.length} of ${before.length} floors stop at a wall (${after.length - before.length} of them in two), each still a clean outline${bad.length ? ` (${bad.length} not)` : ""}`);
  }
} else console.log("     (PLN_SAMPLES not set: no files compared)");

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
