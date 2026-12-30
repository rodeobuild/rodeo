// Checks how walls that meet cut each other (wallJoints.ts), under Node. Run from web/:
//   npx tsx packages/archicad/src/wallJoints.check.ts
// Made-up walls: a corner (mitred, also between walls of two thicknesses), a wall ending on another's run, walls on layers that
// don't join, walls of two heights, three and four walls at a point (the thicker and then the older join first), walls laid
// along both sides of a corner, a straight run, a needle of a corner, a wall that ends on a leaning one. Then the walls stage
// of the building model (archicadWalls), in TypeScript and in archicad.wasm: what a plain wall's `ends` say, and where the
// corners of a complex-profile wall's body are.
// With PLN_SAMPLES set to a folder of .pln/.pla files, each file's walls against the joined corners its own sections and
// elevations keep (the hotspots of each wall's drawing, docs/formats/pln.md): at least four in five of the corner pairs must
// agree within 1 mm; and the heights of each joint the file records (its NWalls) must lie within the walls it names. Nothing
// from those files is printed but counts.
//   PLN_SAMPLES=~/samples npx tsx packages/archicad/src/wallJoints.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { differ, facesOf, NO_WASM } from "@rodeo.build/format";
import type { BuildingObject } from "@rodeo.build/vwx/building";
import { ATTRIBUTE_CLASSES, readAttributes } from "./attributes.ts";
import { archicadSetup, archicadWalls, jointWalls } from "./building.ts";
import { CONSTRUCTION_CLASSES, readConstruction, type Wall } from "./construction.ts";
import { GEOMETRY_CLASSES, readGeometry } from "./geometry.ts";
import { JUNCTION_CLASSES, readJunctions } from "./junctions.ts";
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
{
  // two low footings under the corner, one 0.1 higher than the other, and the walls on them: thinner, older and newer
  const side = { left: 0 };
  const four = joints(
    wall([-4, 0], [0, 0], { ...side, right: -0.5, top: 0.6 }),
    wall([0, 0], [0, 4], { ...side, right: -0.5, top: 0.7 }),
    wall([-4, 0], [0, 0], { ...side, right: -0.4, bottom: 0.2, serial: 0 }),
    wall([0, 0], [0, 4], { ...side, right: -0.4, bottom: 0.2 }),
  );
  is(four, [["square", "0 0.6 0 -0.5"], ["0 0.6 0 -0.5 | 0.6 0.7 0 0", "square"], ["square", "0.2 3 0 -0.4"], ["0.2 3 0 -0.4", "square"]], "and stay so where only one of the walls under them still stands");
  // three as thick, of which the newest is higher than the one it is laid along
  is(
    joints(wall([-4, 0], [0, 0], { ...side, right: -0.5 }), wall([0, 0], [0, 4], { ...side, right: -0.5, top: 1 }), wall([0, 0], [0, 4], { ...side, right: -0.5 })),
    [["square", "0 3 0 -0.5"], ["0 1 0 -0.5", "square"], ["0 1 0 0 | 1 3 0 -0.5", "square"]],
    "a wall laid along one side only makes the corner over it",
  );
}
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
{
  // a footing whose profile hangs 0.6 below the wall's foot, stops 0.7 over it and is 0.4 thick, whatever the wall says it is
  const part = { contours: [{ points: [{ x: 0, y: -0.6 }, { x: -0.4, y: -0.6 }, { x: -0.4, y: 0.7 }, { x: 0, y: 0.7 }], arcs: [] }], buildingMaterial: 1 };
  const { walls, objects } = stage("a footing with a complex profile", [read([-4, 0], [0, 0], { structure: "profile", profileParts: [part] }), read([0, 0], [0, 4], { bottomOffset: -0.2 })]);
  is(walls[0]!.ends?.[0] ?? null, [{ bottom: 0, top: 900, left: 150, right: -250 }, { bottom: 900, top: 3000, left: 0, right: 0 }], "the wall it meets is cut as high as its profile goes and at its profile's side, not as the wall says");
  const xs = facesOf(objects[0]!.bodies[0]!).flatMap((f) => f.filter((_, i) => i % 3 === 0).map((x, i) => [Math.round(x), Math.round(f[3 * i + 1]!)] as XY)).filter(([x]) => x > -2000);
  is([...new Set(xs.map((p) => p.join(" ")))].sort(), ["-150 150", "150 -250"], "and its own corner is mitred from side to side of its profile");
}

// ---- against the files' own drawings ----------------------------------------------------------------------------------
interface Hot { u: number; z: number; v: number }
/** A corner pair a drawing keeps: at which end of which wall, the foot or the top of its joint, and whether a cut is there. */
interface Kept { wall: number; end: 0 | 1; foot: boolean; z: number; key: string; is: (left: number, right: number, faces?: readonly [number, number]) => boolean }
const near = (p: number, q: number, by = 1e-3): boolean => Math.abs(p - q) < by;

/**
 * The joined corner pairs of a view's drawings. A drawing's corners: the wall's reference line's ends when they are on neither
 * face, its square corners (8; 16 in a flat drawing, whose depth v is 0), then a pair at the foot and one at the top of the joint
 * of each joined end. The view is the plan turned: u along it and v toward its viewer, by the angle most of its walls agree on.
 */
function keptIn(list: readonly { i: number; h: Hot[] }[], flat: boolean, seen: readonly JointWall[]): Kept[] {
  const from = (h: readonly Hot[]): number => (h.length % 4 === 2 ? 2 : 0), square = (h: readonly Hot[]): Hot[] => h.slice(from(h), from(h) + (flat && h.length - from(h) > 16 ? 16 : 8));
  const along = (w: JointWall): [number, number, number] => {
    const l = Math.hypot(w.end.x - w.begin.x, w.end.y - w.begin.y);
    return [l, (w.end.x - w.begin.x) / l, (w.end.y - w.begin.y) / l];
  };
  const angles: number[] = [];
  for (const { i, h } of list) {
    const w = seen[i]!, [, ux, uy] = along(w), q = (w.left + w.right) / 2, x = (w.begin.x + w.end.x) / 2 - uy * q, y = (w.begin.y + w.end.y) / 2 + ux * q;
    const us = square(h).map((p) => p.u), u = (Math.min(...us) + Math.max(...us)) / 2, far = Math.hypot(x, y);
    if (Math.abs(u) <= far) angles.push(...[1, -1].map((s) => (s * Math.acos(u / far) - Math.atan2(y, x) + 4 * Math.PI) % (2 * Math.PI)));
  }
  const same = (p: number, q: number): boolean => near(((p - q + 3 * Math.PI) % (2 * Math.PI)) - Math.PI, 0, 2e-4);
  const turn = angles.map((t) => angles.filter((s) => same(s, t))).sort((p, q) => q.length - p.length)[0];
  if (!turn || turn.length < list.length / 2) return [];
  const t = turn[turn.length >> 1]!, cos = Math.cos(t), sin = Math.sin(t), out: Kept[] = [];
  for (const { i, h } of list) {
    const w = seen[i]!, [l, ux, uy] = along(w), slope = cos * ux - sin * uy;
    // a wall seen end on says nothing of its ends
    if (Math.abs(slope) < 0.3) continue;
    const at = (a: number, q: number): Hot => {
      const x = w.begin.x + ux * a - uy * q, y = w.begin.y + uy * a + ux * q;
      return { u: cos * x - sin * y, v: flat ? 0 : -sin * x - cos * y, z: 0 };
    };
    const on = (p: Hot, q: Hot): boolean => near(p.u, q.u) && near(p.v, q.v);
    const own = square(h);
    // and one drawn before the wall was moved up or down: it reaches past the wall's foot or top as they are now
    if (h.some((p) => p.z < w.bottom - 1e-3 || p.z > w.top + 1e-3)) continue;
    // a view drawn before the wall was last changed
    if (![0, l].every((a) => [w.left, w.right].every((q) => own.some((p) => on(p, at(a, q)))))) continue;
    const joined = h.slice(from(h) + own.length);
    if (joined.length !== 4 && joined.length !== 8) continue;
    for (let k = 0; k < joined.length; k += 2) {
      const [p, q] = [joined[k]!, joined[k + 1]!], other = joined[k ^ 2]!;
      // (a few drawings keep them in another order: each pair must be level, and the other pair of its joint at another height)
      if (!near(p.z, q.z) || near(p.z, other.z)) continue;
      const middle = ((p.u + q.u) / 2 - at(0, (w.left + w.right) / 2).u) / slope, end = middle > l / 2 ? 1 : 0;
      const is = (left: number, right: number, faces: readonly [number, number] = [w.left, w.right]): boolean => {
        const a = at(end ? l - left : left, faces[0]), b = at(end ? l - right : right, faces[1]);
        return (on(a, p) && on(b, q)) || (on(a, q) && on(b, p));
      };
      out.push({ wall: i, end, foot: p.z < other.z, z: p.z, key: [i, end, p.z < other.z, p.z.toFixed(3), middle.toFixed(3), Math.abs((p.u - q.u) / slope).toFixed(3), flat].join(), is });
    }
  }
  return out;
}

function sample(name: string, file: Uint8Array): void {
  const objects = objectsInFile(file, new Set([...CONSTRUCTION_CLASSES, ...ATTRIBUTE_CLASSES, ...GEOMETRY_CLASSES, ...Object.values(JUNCTION_CLASSES)]));
  const a = readAttributes(objects), walls: readonly Wall[] = readConstruction(objects).walls, drawn = readGeometry(objects).byElement;
  const levels = new Map([...a.stories, ...a.modules.flatMap((m) => m.stories)].map((s) => [s.guid, s.level]));
  const own = new Set(a.stories.map((s) => s.guid));
  const seen = jointWalls(walls, a.layers, (f) => levels.get(f), (w) => (w.floor && own.has(w.floor) ? levels.get(w.floor)! + w.bottomOffset : null));
  const cuts = wallJoints(seen);
  // Some of a composite's drawings keep the joint between the walls without their finishes: its own corners where the
  // finishes start, and a wall that stops at it run on through its finish to what is under it.
  const bare = seen.map((s, i): JointWall => {
    const w = walls[i]!, skins = w.structure === "composite" ? a.composites.find((c) => c.index === w.composite)?.skins : undefined;
    if (!skins?.some((k) => k.kind !== "finish")) return s;
    const from = skins.findIndex((k) => k.kind !== "finish"), to = skins.map((k) => k.kind !== "finish").lastIndexOf(true) + 1, inward = Math.sign(w.faces.insideBegin - w.faces.outside);
    const at = (n: number): number => w.faces.outside + inward * skins.slice(0, n).reduce((sum, k) => sum + k.thickness, 0);
    return { ...s, left: Math.max(at(from), at(to)), right: Math.min(at(from), at(to)) };
  });
  const bareCuts = wallJoints(bare);
  const views = new Map<string, { i: number; h: Hot[] }[]>();
  walls.forEach((w, i) => {
    if (!seen[i]!.group || seen[i]!.leans) return;
    for (const d of drawn.get(w.guid) ?? []) {
      if ((d.viewKind !== "section" && d.viewKind !== "elevation") || d.view === null || d.hotspots.length < 36) continue;
      const h = Array.from({ length: d.hotspots.length / 3 }, (_, k) => ({ u: d.hotspots[3 * k]!, z: d.hotspots[3 * k + 1]!, v: d.hotspots[3 * k + 2]! }));
      const view = `${d.view} ${h.every((p) => near(p.v, 0, 1e-9)) ? "flat" : ""}`;
      (views.get(view) ?? views.set(view, []).get(view)!).push({ i, h });
    }
  });
  const kept = [...new Map([...views].flatMap(([view, list]) => keptIn(list, view.endsWith("flat"), seen)).map((k) => [k.key, k])).values()];
  // every cut that starts at the joint's foot, or stops at its top
  const has = (k: Kept, of: typeof cuts, faces: readonly JointWall[]): boolean => {
    const here = of[k.wall]![k.end].filter((c) => (k.foot ? c.bottom < k.z + 1e-3 && c.top > k.z + 2e-3 : c.top > k.z - 1e-3 && c.bottom < k.z - 2e-3));
    const at: [number, number] = [faces[k.wall]!.left, faces[k.wall]!.right];
    return here.length ? here.every((c) => k.is(c.left, c.right, at)) : k.is(0, 0, at);
  };
  const hit = kept.filter((k) => has(k, cuts, seen) || has(k, bareCuts, bare)).length;
  check(hit >= 0.8 * kept.length, `${name}: ${hit} of ${kept.length} joined corner pairs are where the file's sections and elevations have them (square ends: ${kept.filter((k) => k.is(0, 0)).length}); ${cuts.filter((c) => c[0].length || c[1].length).length} of ${walls.length} walls cut`);
  // the walls as high as the file's own joints have them
  const byGuid = new Map(walls.map((w, i) => [w.guid, i]));
  let named = 0, within = 0;
  for (const n of readJunctions(objects).junctions) {
    if (!n.joinLevels) continue;
    for (const e of n.elements) {
      const w = seen[byGuid.get(e.guid) ?? -1];
      if (!w?.group) continue;
      named++;
      if (n.joinLevels.bottom > w.bottom - 1e-3 && n.joinLevels.top < w.top + 1e-3) within++;
    }
  }
  check(within === named, `${name}: ${within} of ${named} walls named in its joints stand at the heights those give`);
}
const folder = process.env.PLN_SAMPLES;
if (folder) readdirSync(folder).filter((f) => /\.pl[na]$/i.test(f)).sort().forEach((f, i) => sample(`file ${i + 1}`, new Uint8Array(readFileSync(join(folder, f)))));
else console.log("     (PLN_SAMPLES not set: no files compared)");

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
