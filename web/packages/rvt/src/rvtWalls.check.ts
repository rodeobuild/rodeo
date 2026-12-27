// Checks the walls rvt-rs gives as bodies being read back as plain walls (rvtWalls.ts), on made-up walls: one of three
// layers that end apart at a corner, with a window; one whose layers' tops slope as a gable, given as a mesh, along y; one
// lower than its box; one whose layers stop short of its line's end; one with a pier standing free; and the ones that stay bodies: a wall with a reveal
// along its face, one mitred across under a roof, one with a sweep standing out of it, a curved one. Then the building step:
// the walls, their cut-outs, and the read itself left as it was. Run from web/:
//   npx tsx packages/rvt/src/rvtWalls.check.ts

import { revitBuildingTs } from "./rvtBuilding.ts";
import type { RvtEntity, RvtRead } from "./rvtModel.ts";
import { plainWall, plainWalls, wallBox, withPlainWalls } from "./rvtWalls.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type P2 = [number, number];
type P3 = [number, number, number];
const text = (name: string, value: string | number) => ({ name, value: { kind: typeof value === "number" ? "LengthFeet" : "Text", value } });
/** a wall `width` by `depth` in plan, `height` high, drawn as `shape` */
const wall = (width: number, depth: number, height: number, shape: unknown, source = "partition_wall_centreline_layer_joins"): RvtEntity =>
  ({
    kind: "BuildingElement",
    ifc_type: "IFCWALL",
    name: "Basic Wall:Made up:1",
    type_guid: "1",
    property_set: { name: "Geometry", properties: [text("BodySource", source), text("Thickness", Math.min(width, depth))] },
    location_feet: [10, 20, 1],
    rotation_radians: 0,
    extrusion: { width_feet: width, depth_feet: depth, height_feet: height },
    solid_shape: shape,
  }) as RvtEntity;
/** an elevation (along, up) pushed through from `from` to `to` across a wall along x */
const across = (points: P2[], from: number, to: number, voids?: P2[][]) => ({
  PlacedExtrusion: { profile: voids ? { ArbitraryWithVoids: { points, voids } } : { ArbitraryClosed: { points } }, origin_feet: [0, to, 0], axis: [0, -1, 0], ref_direction: [1, 0, 0], depth_feet: to - from },
});
const rect = (x0: number, y0: number, x1: number, y1: number): P2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
/** a prism's mesh: `outline` (along, up) at both faces, `lean` raising the far face's corners above `from` */
const mesh = (outline: P2[], half: number, alongX: boolean, raise = 0) => {
  const at = (p: P2, d: number, up = 0): P3 => (alongX ? [p[0], d, p[1] + up] : [d, p[0], p[1] + up]);
  const n = outline.length;
  const vertices_feet = [...outline.map((p) => at(p, -half)), ...outline.map((p) => at(p, half, p[1] > 0 ? raise : 0))];
  const triangles: number[][] = [];
  for (let i = 1; i + 1 < n; i++) triangles.push([0, i, i + 1], [n, n + i + 1, n + i]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    triangles.push([i, n + i, n + j], [i, n + j, j]);
  }
  return { FacetedBrep: { vertices_feet, triangles } };
};
const plain = (e: RvtEntity) => plainWall(e.solid_shape, wallBox(e)!);
const sorted = (o: readonly (readonly number[])[]): string => JSON.stringify(o.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]));

const window = rect(-2, 3, 2, 7);
const layers = {
  Compound: [across(rect(-10, 0, 10.2, 9), -0.5, -0.4, [window]), across(rect(-10, 0, 9.9, 9), -0.4, 0.3, [window]), across(rect(-10, 0, 9.3, 9), 0.3, 0.5, [window])],
};
const layered = wall(20, 1, 9, layers);
const a = plain(layered);
check(a?.height === 9 && a.cutOuts.length === 1 && sorted(a.cutOuts[0]) === sorted(window), `a wall of three layers that end apart is a plain wall with its window (${JSON.stringify(a)})`);

const gable: P2[] = [
  [-8, 0],
  [8, 0],
  [8, 6],
  [0, 10],
  [-8, 6],
];
const b = plain(wall(0.7, 16, 10, mesh(gable, 0.35, false), "saved_graphics_mesh"));
check(b?.height === 10 && b.cutOuts.length === 2 && b.cutOuts.every((c) => c.length === 3) && sorted(b.cutOuts.flat()).includes("[0,10]"), `a gable along y keeps its slopes (${JSON.stringify(b?.cutOuts)})`);

const c = plain(wall(20, 1, 12, { Compound: [across(rect(-10, 0, 10, 9), -0.5, 0.5)] }));
check(c?.height === 9 && c.cutOuts.length === 0, `a wall lower than its box is as high as its body (${JSON.stringify(c)})`);

const d = plain(wall(20, 1, 9, { ExtrudedArea: { width_feet: 20, depth_feet: 1, height_feet: 9, profile_override: { ArbitraryClosed: { points: [[-9.6, -0.5], [10, -0.5], [10, 0.5], [-9.6, 0.5]] } } } }));
check(d?.cutOuts.length === 0, "a body a little short of the line's end still ends where the line does");

const stop = plain(wall(4, 1, 9, { Compound: [across(rect(-0.3, 0, 2, 9), -0.5, 0.5)] }));
check(stop?.cutOuts.length === 1 && sorted(stop.cutOuts[0]) === sorted(rect(-2, 0, -0.3, 9)), `a short wall cut back a long way is cut, not stretched (${JSON.stringify(stop?.cutOuts)})`);

const pier = plain(wall(20, 1, 9, { Compound: [across(rect(-10, 0, -8, 9), -0.5, 0.5), across(rect(-2, 1, 2, 8), -0.5, 0.5), across(rect(8, 0, 10, 9), -0.5, 0.5)] }));
const lost = pier?.cutOuts.reduce((sum, o) => sum + Math.abs(o.reduce((t, p, i) => t + p[0] * o[(i + 1) % o.length][1] - o[(i + 1) % o.length][0] * p[1], 0) / 2), 0) ?? 0;
check(pier?.cutOuts.length === 2 && Math.abs(lost - (16 * 9 - 4 * 7)) < 1e-6, `a pier standing free between two pieces is left standing (${pier?.cutOuts.length} holes, ${lost} sq ft)`);

check(plain(wall(20, 1, 9, { Compound: [across(rect(-10, 0, 10, 9), -0.5, 0.3), across(rect(-10, 0, 10, 3), 0.3, 0.5), across(rect(-10, 6, 10, 9), 0.3, 0.5)] })) === null, "a wall with a reveal along its face stays a body");
check(plain(wall(20, 1, 9, mesh(rect(-10, 0, 10, 7), 0.5, true, 2))) === null, "a wall mitred under a roof across its thickness stays a body");
check(plain(wall(20, 1, 9, { Compound: [across(rect(-10, 0, 10, 9), -0.5, 0.5), across(rect(-10, 4, 10, 4.5), 0.5, 0.8)] })) === null, "a wall with a sweep standing out of it stays a body");
check(plain(wall(20, 1, 9, { Compound: [{ SweptDisk: {} }] })) === null, "a wall of a solid not read here stays a body");
check(wallBox(wall(20, 1, 9, layers, "partition_arc_wall")) === null, "a curved wall is no straight wall");

const open = mesh(rect(-10, 0, 10, 9), 0.5, true);
open.FacetedBrep.triangles.splice(4, 1);
check(plain(wall(20, 1, 9, open)) === null, "a mesh with a face missing stays a body");

const sweep = wall(20, 1, 9, { Compound: [across(rect(-10, 0, 10, 9), -0.5, 0.5), across(rect(-10, 4, 10, 4.5), 0.5, 0.8)] });
const ents = [{ kind: "Project" } as RvtEntity, layered, sweep];
const out = plainWalls(ents);
check(out.length === 4 && !out[1].solid_shape && out[2] === sweep && out[3].kind === "WallProfileOpening" && out[3].host === 1, "the wall's hole is an opening at the end of the list, and nothing else moves");
check(ents.length === 3 && ents[1].solid_shape === layers, "the read's own entities are left as they were");
check(plainWalls([sweep]).length === 1, "a list with no plain wall in it is given back");

const read = { model: { project_name: "", entities: ents, building_storeys: [{ name: "Level 1", elevation_feet: 0 }], materials: [], material_layer_sets: [] }, diagnostics: {}, glb: emptyGlb() } as unknown as RvtRead;
const model = revitBuildingTs(withPlainWalls(read), "made up.rvt");
const w = model.walls[0];
const cut = w?.cutOuts?.[0].map((p) => [p.x / 304.8, p.y / 304.8]) ?? [];
check(model.walls.length === 1 && Math.abs(w.start.x - 0) < 1e-6 && Math.abs(w.end.x - 20 * 304.8) < 1e-6 && Math.abs(w.start.y - 20 * 304.8) < 1e-6, "the building has it as a wall along its line");
check(sorted(cut) === sorted(rect(8, 3, 12, 7)), `and its window as a cut-out (${JSON.stringify(cut)})`);

/** a glTF of nothing */
function emptyGlb(): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: "2.0" } }).padEnd(32, " "));
  const out = new Uint8Array(20 + json.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, json.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20);
  return out;
}

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
