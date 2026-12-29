// Checks how walls that meet cut each other (wallJoints.ts), under Node. Run from web/:
//   npx tsx packages/archicad/src/wallJoints.check.ts
// Made-up walls: a corner (mitred, also between walls of two thicknesses), a wall ending on another's run, walls on layers that
// don't join, walls of two heights, three and four walls at a point (the thicker and then the older join first), walls laid
// along both sides of a corner, a straight run, a needle of a corner, a wall that ends on a leaning one. Then the walls stage
// of the building model (archicadWalls), in TypeScript and in archicad.wasm: what a plain wall's `ends` say, and where the
// corners of a complex-profile wall's body are.
// With PLN_SAMPLES set to a folder of .pln/.pla files, each file's walls against the joined corners its own sections and
// elevations keep (the hotspots of each wall's drawing, docs/formats/pln.md): at least four in five of the corner pairs must
// agree within 1 mm. Nothing from those files is printed but counts.
//   PLN_SAMPLES=~/samples npx tsx packages/archicad/src/wallJoints.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { differ, facesOf, NO_WASM } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { ATTRIBUTE_CLASSES, readAttributes } from "./attributes.ts";
import { archicadSetup, archicadWalls, jointWalls } from "./building.ts";
import { CONSTRUCTION_CLASSES, readConstruction, type Wall } from "./construction.ts";
import { GEOMETRY_CLASSES, readGeometry } from "./geometry.ts";
import { objectsInFile } from "./objects.ts";
import type { ArchicadRead } from "./read.ts";
import { wallJoints, type JointCut, type JointWall } from "./wallJoints.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- made-up joints --------------------------------------------------------------------------------------------------
type XY = [number, number];
let made = 0;
/** A wall 3 high and 0.3 thick, its reference line down its middle, on group 1; each newer than the last. */
const wall = (begin: XY, end: XY, over: Partial<JointWall> & { t?: number } = {}): JointWall => {
  const { t = 0.3, ...rest } = over;
  return { begin: { x: begin[0], y: begin[1] }, end: { x: end[0], y: end[1] }, left: t / 2, right: -t / 2, bottom: 0, top: 3, group: 1, serial: ++made, leans: false, ...rest };
};
const say = (list: readonly JointCut[]): string => list.map((c) => [c.bottom, c.top, c.left, c.right].map((v) => +v.toFixed(4) + 0).join(" ")).join(" | ") || "square";
/** Each wall's begin and end as `bottom top left right`, a part for each height. */
const joints = (...walls: JointWall[]): string[][] => wallJoints(walls).map((j) => [say(j[0]), say(j[1])]);
const is = (got: unknown, want: unknown, what: string): void => check(JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) === JSON.stringify(want) ? what : `${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);

// two walls round a corner at the origin: one comes in along x, one leaves up y
is(joints(wall([-4, 0], [0, 0]), wall([0, 0], [0, 4])), [["square", "0 3 0.15 -0.15"], ["0 3 0.15 -0.15", "square"]], "two walls that end on each other are mitred, whatever way they run");
is(joints(wall([-4, 0], [0, 0], { t: 0.2 }), wall([0, 0], [0, 4], { t: 0.4 })), [["square", "0 3 0.2 -0.2"], ["0 3 0.1 -0.1", "square"]], "walls of two thicknesses too, face to face");
is(joints(wall([-4, 0], [0, 0], { left: 0, right: -0.3 }), wall([0, 0], [0, 4], { left: 0, right: -0.3 })), [["square", "0 3 0 -0.3"], ["0 3 0 -0.3", "square"]], "and walls whose reference line is a face of theirs");
is(joints(wall([-4, 0], [4, 0], { t: 0.4 }), wall([1, 0], [1, 3])), [["square", "square"], ["0 3 0.2 0.2", "square"]], "a wall that ends on another's run stops at its near face, and the other runs on");
is(joints(wall([-4, 0], [0, 0]), wall([0.004, 0], [0, 4]))[1]![0] !== "square", true, "ends 4 mm apart meet");
is(joints(wall([-4, 0], [0, 0]), wall([0.006, 0], [0, 4])), [["square", "square"], ["square", "square"]], "ends 6 mm apart don't");
is(joints(wall([-4, 0], [0, 0]), wall([0, 0], [0, 4], { group: 2 })), [["square", "square"], ["square", "square"]], "nor do walls of two intersection groups");
is(joints(wall([-4, 0], [0, 0], { group: 0 }), wall([0, 0], [0, 4], { group: 0 })), [["square", "square"], ["square", "square"]], "nor any of group 0");
is(joints(wall([-4, 0], [0, 0]), wall([0, 0], [0, 4], { bottom: 3, top: 6 })), [["square", "square"], ["square", "square"]], "nor walls one above the other");
is(joints(wall([-4, 0], [0, 0]), wall([0, 0], [0, 4], { bottom: 1, top: 2 })), [["square", "0 1 0 0 | 1 2 0.15 -0.15 | 2 3 0 0"], ["1 2 0.15 -0.15", "square"]], "a wall beside a lower one is cut only as high as that stands");
is(joints(wall([-4, 0], [0, 0]), wall([0, 0], [4, 0])), [["square", "square"], ["square", "square"]], "two walls along one line stay square");
// three walls at a point
is(joints(wall([0, 0], [0, 4]), wall([-4, 0], [0, 0], { t: 0.4 }), wall([0, 0], [4, 0], { t: 0.4 })), [["0 3 0.2 0.2", "square"], ["square", "square"], ["square", "square"]], "of three, the two thicker run straight on and the thin one stops at them");
is(joints(wall([0, 0], [4, 0], { serial: 9 }), wall([-4, 0], [0, 0], { serial: 5 }), wall([0, 0], [0, 4], { serial: 7 })), [["0 3 0.15 0.15", "square"], ["square", "0 3 0.15 -0.15"], ["0 3 0.15 -0.15", "square"]], "of three as thick, the two older make the corner and the newest stops at it");
is(joints(wall([0, 0], [4, 0], { serial: 5 }), wall([-4, 0], [0, 0], { serial: 7 }), wall([0, 0], [0, 4], { serial: 9 })), [["square", "square"], ["square", "square"], ["0 3 0.15 0.15", "square"]], "and with the first two in line, the newest stops at their run");
// a corner with a thinner wall laid along each side of it
is(
  joints(wall([-4, 0], [0, 0], { left: 0, right: -0.3 }), wall([0, 0], [0, 4], { left: 0, right: -0.3 }), wall([-4, 0], [0, 0], { left: 0.1, right: 0 }), wall([0, 0], [0, 4], { left: 0.1, right: 0 })),
  [["square", "0 3 0 -0.3"], ["0 3 0 -0.3", "square"], ["square", "0 3 0.1 0"], ["0 3 0.1 0", "square"]],
  "walls laid along both sides of a corner are mitred with each other",
);
is(joints(wall([-4, 0], [0, 0]), wall([0, 0], [-4, 0.1])), [["square", "square"], ["square", "square"]], "a needle of a corner is left square");
// one that leans over the other's side, from 0.15 to 0.55 at its top
is(joints(wall([-4, 0], [4, 0], { left: 0.55, right: -0.15, leans: true }), wall([1, 0], [1, 3])), [["square", "square"], ["0 3 0.55 0.55", "square"]], "a wall that ends on a leaning one is cut upright, where that reaches furthest");
is(joints(wall([-4, 0], [0, 0], { leans: true }), wall([0, 0], [0, 4])), [["square", "square"], ["square", "square"]], "one that meets a leaning one's end is left square");
{
  // the walls in any order give each the same cuts
  const four = [wall([0, 0], [4, 0]), wall([-4, 0], [0, 0], { t: 0.2 }), wall([0, 0], [0, 4], { t: 0.2, top: 2 }), wall([0, -4], [0, 0], { bottom: 1 })];
  const one = joints(...four);
  is([[3, 1, 0, 2], [2, 3, 1, 0]].every((order) => JSON.stringify(joints(...order.map((i) => four[i]!))) === JSON.stringify(order.map((i) => one[i]))), true, "the order the file keeps its walls in changes nothing");
}

// ---- the walls stage, in TypeScript and in the module -----------------------------------------------------------------
const attributes = {
  stories: [{ guid: "ground", index: 0, name: "Ground", level: 0, height: 3 }],
  modules: [],
  layers: [
    { guid: "l1", index: 1, name: "Walls", hidden: false, locked: false, wireframe: false, intersectionGroup: 1 },
    { guid: "l2", index: 2, name: "Alone", hidden: false, locked: false, wireframe: false, intersectionGroup: 0 },
  ],
  ...{ surfaces: [], fills: [], buildingMaterials: [], composites: [], profiles: [], lineTypes: [], layerCombinations: [], zoneCategories: [] },
  ...{ pens: { modelPens: [], tables: [] }, geoLocation: null, problems: {} },
};
const read = (begin: XY, end: XY, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...{ guid: `w${++made}`, id: `W-${made}`, floor: "ground", story: 0, layer: 1, version: 27, serial: made },
  ...{ begin: { x: begin[0], y: begin[1] }, end: { x: end[0], y: end[1] }, arcAngle: 0, centre: null, thickness: 0.3, endThickness: 0.3 },
  ...{ bottomOffset: 0, height: 3, topOffset: 0, topFloor: null, referenceLocation: 0, referenceOffset: 0, flipped: false },
  ...{ faces: { outside: 0.15, insideBegin: -0.15, insideEnd: -0.15 }, profileType: 0, slantAlpha: Math.PI / 2, slantBeta: Math.PI / 2 },
  ...{ structure: "basic", buildingMaterial: 1, composite: 0, profileObject: null, profileParts: null, surfaces: [0, 1, 2].map(() => ({ index: 0, overridden: false })), footprint: null, box: null, openings: [], gables: [], crops: [], polygon: null },
  ...over,
});
await wasm.use(readFileSync(new URL("../archicad.wasm", import.meta.url)));
function stage(what: string, walls: Record<string, unknown>[]): { walls: ReturnType<typeof archicadWalls>["walls"]; objects: BuildingObject[] } {
  const r = { attributes, construction: { walls }, classifications: null, properties: null } as unknown as ArchicadRead;
  const objects: BuildingObject[] = [];
  const ts = archicadWalls(r, archicadSetup(r, () => 0), objects);
  const rs = wasm.call(461, { attributes, penColours: [], penIndexes: [], classifications: null, properties: null, walls }) as { walls: unknown; objects: unknown } | typeof NO_WASM;
  const d = rs === NO_WASM ? "handed over" : differ(rs.walls, ts.walls) || differ(rs.objects, objects);
  check(!d, `${what}: the module builds the same${d ? ` (${d})` : ""}`);
  return { walls: ts.walls, objects };
}
{
  const { walls } = stage("a corner on the walls' own layers", [read([-4, 0], [0, 0]), read([0, 0], [0, 4]), read([2, 0], [2, 4], { layer: 2 }), read([0, 4], [2, 4], { layer: 2 })]);
  is(walls.map((w) => w.ends ?? null), [[[], [{ bottom: 0, top: 3000, left: 150, right: -150 }]], [[{ bottom: 0, top: 3000, left: 150, right: -150 }], []], null, null], "a wall's cuts are in millimetres up from its foot, and one that joins nothing has none");
}
{
  const { walls } = stage("a wall shorter than the ones it stands between", [read([0, 0], [0.2, 0]), read([0, -3], [0, 3]), read([0.2, -3], [0.2, 3])]);
  is(walls[0]!.ends ?? null, null, "a wall its neighbours would leave nothing of stays as it is");
}
{
  // 3 high at 100 degrees, it leans 529 mm toward its inside face, its right
  const { walls } = stage("walls against a leaning one", [read([-4, 0], [4, 0], { profileType: 1, slantAlpha: (100 * Math.PI) / 180 }), read([1, 0], [1, 3]), read([-1, 0], [-1, -3])]);
  is(walls.map((w) => w.ends?.[0].map((c) => c.left) ?? null), [[150], [678.981]], "one stops at its foot, one on the side it leans over at its top");
}
{
  const part = { contours: [{ points: [{ x: 0, y: 0 }, { x: -0.3, y: 0 }, { x: -0.3, y: 3 }, { x: 0, y: 3 }], arcs: [] }], buildingMaterial: 1 };
  const { objects } = stage("a complex-profile wall round a corner", [read([-4, 0], [0, 0], { structure: "profile", profileParts: [part] }), read([0, 0], [0, 4])]);
  const xs = facesOf(objects[0]!.bodies[0]!).flatMap((f) => f.filter((_, i) => i % 3 === 0).map((x, i) => [Math.round(x), Math.round(f[3 * i + 1]!)] as XY)).filter(([x]) => x > -2000);
  is([...new Set(xs.map((p) => p.join(" ")))].sort(), ["-150 150", "150 -150"], "its body is mitred too");
}

// ---- against the files' own drawings ----------------------------------------------------------------------------------
interface Hot { u: number; z: number; v: number }
/** The corners a view's drawing of a wall keeps: the wall's own two reference ends first when they are on neither face. */
const hots = (h: ArrayLike<number>): Hot[] => Array.from({ length: h.length / 3 }, (_, k) => ({ u: h[3 * k]!, z: h[3 * k + 1]!, v: h[3 * k + 2]! }));
const lead = (h: readonly Hot[]): number => (h.length % 4 === 2 ? 2 : 0);

function sample(name: string, file: Uint8Array): void {
  const objects = objectsInFile(file, new Set([...CONSTRUCTION_CLASSES, ...ATTRIBUTE_CLASSES, ...GEOMETRY_CLASSES]));
  const a = readAttributes(objects), walls: readonly Wall[] = readConstruction(objects).walls, drawn = readGeometry(objects).byElement;
  const levels = new Map([...a.stories, ...a.modules.flatMap((m) => m.stories)].map((s) => [s.guid, s.level]));
  const own = new Set(a.stories.map((s) => s.guid));
  const seen = jointWalls(walls, a.layers, (f) => levels.get(f), (w) => (w.floor && own.has(w.floor) ? levels.get(w.floor)! + w.bottomOffset : null));
  const cuts = wallJoints(seen);
  // a view is the plan turned by some angle: u along it, v toward its viewer; the angle most of its walls agree on
  const views = new Map<string, { i: number; h: Hot[] }[]>();
  walls.forEach((w, i) => {
    if (!seen[i]!.group || seen[i]!.leans) return;
    for (const d of drawn.get(w.guid) ?? []) {
      if (d.viewKind !== "section" && d.viewKind !== "elevation") continue;
      const h = hots(d.hotspots);
      if (d.view !== null && h.length >= 12 && h.some((p) => Math.abs(p.v) > 1e-9)) (views.get(d.view) ?? views.set(d.view, []).get(d.view)!).push({ i, h });
    }
  });
  const middle = (w: JointWall): XY => {
    const l = Math.hypot(w.end.x - w.begin.x, w.end.y - w.begin.y), q = (w.left + w.right) / 2;
    return [(w.begin.x + w.end.x) / 2 - ((w.end.y - w.begin.y) / l) * q, (w.begin.y + w.end.y) / 2 + ((w.end.x - w.begin.x) / l) * q];
  };
  const pairs = new Map<string, { hit: boolean; square: boolean }>();
  for (const list of views.values()) {
    const angles: number[] = [];
    for (const { i, h } of list) {
      const own4 = h.slice(lead(h), lead(h) + 4), [x, y] = middle(seen[i]!), u = own4.reduce((s, p) => s + p.u, 0) / 4, v = -own4.reduce((s, p) => s + p.v, 0) / 4;
      if (Math.abs(Math.hypot(x, y) - Math.hypot(u, v)) < 1e-5) angles.push((Math.atan2(v, u) - Math.atan2(y, x) + 4 * Math.PI) % (2 * Math.PI));
    }
    const same = (p: number, q: number): boolean => Math.abs(((p - q + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) < 1e-4;
    const turn = angles.map((t) => angles.filter((s) => same(s, t))).sort((p, q) => q.length - p.length)[0];
    if (!turn) continue;
    const t = turn[turn.length >> 1]!, cos = Math.cos(t), sin = Math.sin(t);
    for (const { i, h } of list) {
      const w = seen[i]!, l = Math.hypot(w.end.x - w.begin.x, w.end.y - w.begin.y), ux = (w.end.x - w.begin.x) / l, uy = (w.end.y - w.begin.y) / l;
      // along the wall from its begin, and across to its left
      const at = h.map((p) => {
        const x = cos * p.u - sin * p.v - w.begin.x, y = -sin * p.u - cos * p.v - w.begin.y;
        return { along: x * ux + y * uy, across: y * ux - x * uy, z: p.z };
      });
      const from = lead(h), near = (p: number, q: number): boolean => Math.abs(p - q) < 1e-3;
      // a view drawn before the wall was last changed
      if (![0, l].every((s) => [w.left, w.right].every((q) => at.slice(from, from + 8).some((p) => near(p.along, s) && near(p.across, q))))) continue;
      const joined = at.slice(from + 8);
      if (joined.length !== 4 && joined.length !== 8) continue;
      for (let k = 0; k < joined.length; k += 2) {
        const [p, q] = [joined[k]!, joined[k + 1]!];
        const left = near(p.across, w.left) ? p : near(q.across, w.left) ? q : null, right = near(p.across, w.right) ? p : near(q.across, w.right) ? q : null;
        if (!left || !right || left === right || !near(p.z, q.z)) continue;
        const e = left.along + right.along > l ? 1 : 0, into = (v: number): number => (e ? l - v : v);
        const here = cuts[i]![e].filter((c) => c.bottom < p.z + 1e-3 && c.top > p.z - 1e-3), square = near(into(left.along), 0) && near(into(right.along), 0);
        pairs.set([i, e, k % 4, p.z.toFixed(3), left.along.toFixed(3), right.along.toFixed(3)].join(), { hit: here.length ? here.some((c) => near(c.left, into(left.along)) && near(c.right, into(right.along))) : square, square });
      }
    }
  }
  const all = [...pairs.values()], hit = all.filter((p) => p.hit).length;
  check(hit >= 0.8 * all.length, `${name}: ${hit} of ${all.length} joined corner pairs are where the file's sections have them (square ends: ${all.filter((p) => p.square).length}); ${cuts.filter((c) => c[0].length || c[1].length).length} of ${walls.length} walls cut`);
}
const folder = process.env.PLN_SAMPLES;
if (folder) readdirSync(folder).filter((f) => /\.pl[na]$/i.test(f)).sort().forEach((f, i) => sample(`file ${i + 1}`, new Uint8Array(readFileSync(join(folder, f)))));
else console.log("     (PLN_SAMPLES not set: no files compared)");

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
