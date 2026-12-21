// The preview's triangles (previewMesh.ts): a model that fits is drawn as it is, and a bigger one is drawn simplified
// with every object still in it, never cut short at the end of the list. Made-up meshes, then a SketchUp-style Collada
// file (walls, then a chair component placed 40 times, as SketchUp writes furniture) read by the converter. Run from
// web/:
//   npx tsx src/convert/page/previewMesh.check.ts

import "../node.ts";
import { exportLas } from "@rodeo.build/las";
import { readAny } from "../index.ts";
import { PREVIEW_TRIANGLES, previewMesh, previewOfMeshes } from "./previewMesh.ts";
import type { PreviewMesh } from "./preview3d.ts";

let failed = 0;
let passed = 0;
function check(ok: boolean, what: string): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
}

/** A UV sphere's triangles, `rings` bands from pole to pole, flat x, y, z (the pole bands hold one degenerate corner pair each). */
function sphere(cx: number, cy: number, cz: number, r: number, rings: number): number[] {
  const at = (i: number, j: number): number[] => {
    const th = (Math.PI * i) / rings;
    const ph = (Math.PI * j) / rings;
    return [cx + r * Math.sin(th) * Math.cos(ph), cy + r * Math.sin(th) * Math.sin(ph), cz + r * Math.cos(th)];
  };
  const out: number[] = [];
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < 2 * rings; j++) {
      const a = at(i, j);
      const b = at(i, j + 1);
      const c = at(i + 1, j);
      const d = at(i + 1, j + 1);
      out.push(...a, ...c, ...b, ...b, ...c, ...d);
    }
  }
  return out;
}

/** A box's twelve triangles. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return f.flatMap((t) => t.flatMap((k) => v[k]));
}

/** How many of the preview's triangles have a corner within `r` of (x, y) across the plan. */
function near(p: PreviewMesh, x: number, y: number, r: number): number {
  let n = 0;
  for (let i = 0; i < p.positions.length; i += 9) {
    for (let k = i; k < i + 9; k += 3) {
      if (Math.hypot(p.positions[k] - x, p.positions[k + 1] - y) <= r) {
        n++;
        break;
      }
    }
  }
  return n;
}

// ---- made-up meshes ----------------------------------------------------------------------------

const wall = { triangles: new Float32Array(box(0, 0, 0, 10000, 200, 3000)), color: "#d9ccb8" };
const spots = Array.from({ length: 40 }, (_, k) => [500 + (k % 8) * 1200, 1500 + Math.floor(k / 8) * 1500] as const);
const balls = spots.map(([x, y]) => ({ triangles: new Float32Array(sphere(x, y, 600, 300, 40)), color: "#99502a" }));
const perBall = balls[0].triangles.length / 9;
const total = 12 + balls.length * perBall;

{
  const p = previewOfMeshes([wall, ...balls], total)!;
  check(!p.simplified && p.triangles === total, "a model that fits is drawn whole");
  check(p.positions.subarray(0, 108).every((v, i) => v === wall.triangles[i]), "a model that fits keeps its corners as they are");
  check(p.colors[0] === Math.fround(0xd9 / 255) && p.colors[108] === Math.fround(0x99 / 255), "each mesh keeps its colour");
}

{
  const limit = Math.floor(total / 3);
  const p = previewOfMeshes([wall, ...balls], limit)!;
  check(p.simplified, "a model past the limit is drawn simplified");
  check(p.triangles <= limit && p.triangles > limit / 4, `the simplified model fits the limit and keeps much of it (${p.triangles} of ${limit})`);
  check(p.positions.length === p.triangles * 9 && p.colors.length === p.triangles * 9, "positions and colours are nine floats a triangle");
  check(spots.every(([x, y]) => near(p, x, y, 320) > 0), "every ball is still in the picture");
  check(near(p, 5000, 100, 6000) > 0 && near(p, 0, 0, 30) > 0 && near(p, 10000, 200, 30) > 0, "the wall is still in the picture, its corners where they were (within a grid cell)");
  check([...p.positions].every(Number.isFinite), "every corner is a number");
  // the old preview: the first `limit` triangles, which leave the last balls out altogether
  let left = 0;
  let room = limit - 12;
  for (let k = 0; k < balls.length; k++, room -= perBall) if (room <= 0) left++;
  check(left > 0, `cutting the list short would leave ${left} balls out (the bug this replaces)`);
}

{
  check(previewOfMeshes([]) === null && previewOfMeshes([{ triangles: new Float32Array(6), color: "#fff" }]) === null, "nothing to draw is no preview");
  // every triangle on one spot: no grid keeps one, so the first ones are drawn as they are
  const dot = { triangles: new Float32Array(9 * 50), color: "#ffffff" };
  const p = previewOfMeshes([dot], 10)!;
  check(p.triangles === 10 && p.simplified, "a model with no size is cut to the limit");
}

// ---- a SketchUp-style Collada file: walls, then a chair component placed 40 times -----------------

/** A geometry element of flat triangles (x, y, z each), one material symbol. */
function geometry(id: string, flat: number[], symbol: string): string {
  const pos = flat.map((v) => +v.toFixed(4)).join(" ");
  const p = Array.from({ length: flat.length / 3 }, (_, i) => i).join(" ");
  return (
    `<geometry id="${id}"><mesh><source id="${id}-pos"><float_array id="${id}-pos-a" count="${flat.length}">${pos}</float_array>` +
    `<technique_common><accessor source="#${id}-pos-a" count="${flat.length / 3}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>` +
    `<vertices id="${id}-v"><input semantic="POSITION" source="#${id}-pos"/></vertices>` +
    `<triangles count="${flat.length / 9}" material="${symbol}"><input semantic="VERTEX" source="#${id}-v" offset="0"/><p>${p}</p></triangles></mesh></geometry>`
  );
}
const bound = (url: string, symbol: string, material: string): string =>
  `<instance_geometry url="#${url}"><bind_material><technique_common><instance_material symbol="${symbol}" target="#${material}"/></technique_common></bind_material></instance_geometry>`;

// inches, z up, as SketchUp writes: a 400-inch room, a chair of a dense seat on four legs
const walls = [box(0, 0, 0, 400, 8, 120), box(0, 392, 0, 400, 400, 120), box(0, 0, 0, 8, 400, 120), box(392, 0, 0, 400, 400, 120), box(0, 0, -6, 400, 400, 0)].flat();
const chair = [sphere(0, 0, 30, 12, 30), ...[-1, 1].flatMap((sx) => [-1, 1].map((sy) => box(sx * 8 - 1, sy * 8 - 1, 0, sx * 8 + 1, sy * 8 + 1, 20)))].flat();
const seats = Array.from({ length: 40 }, (_, k) => [40 + (k % 7) * 50, 40 + Math.floor(k / 7) * 55] as const);
const dae = `<?xml version="1.0" encoding="UTF-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit meter="0.0254" name="inch"/><up_axis>Z_UP</up_axis></asset>
<library_effects>
<effect id="wall-fx"><profile_COMMON><technique sid="COMMON"><lambert><diffuse><color>0.85 0.8 0.72 1</color></diffuse></lambert></technique></profile_COMMON></effect>
<effect id="chair-fx"><profile_COMMON><technique sid="COMMON"><lambert><diffuse><color>0.6 0.3 0.1 1</color></diffuse></lambert></technique></profile_COMMON></effect>
</library_effects>
<library_materials><material id="wallm" name="wall"><instance_effect url="#wall-fx"/></material><material id="chairm" name="chair"><instance_effect url="#chair-fx"/></material></library_materials>
<library_geometries>${geometry("wallsg", walls, "m1")}${geometry("chairg", chair, "m2")}</library_geometries>
<library_nodes><node id="chairdef" name="Chair">${bound("chairg", "m2", "chairm")}</node></library_nodes>
<library_visual_scenes><visual_scene id="vs"><node name="SketchUp"><node id="walls" name="Walls">${bound("wallsg", "m1", "wallm")}</node>${seats
  .map(([x, y], k) => `<node id="c${k}" name="chair${k}"><matrix>1 0 0 ${x} 0 1 0 ${y} 0 0 1 0 0 0 0 1</matrix><instance_node url="#chairdef"/></node>`)
  .join("")}</node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#vs"/></scene>
</COLLADA>`;

{
  const drawing = await readAny(new TextEncoder().encode(dae), "room.dae");
  const whole = previewMesh(drawing)!;
  check(!whole.simplified && whole.triangles < PREVIEW_TRIANGLES, "the room fits the real limit and is drawn whole");
  const limit = Math.floor(whole.triangles / 4);
  const p = previewMesh(drawing, limit)!;
  check(p.simplified && p.triangles <= limit, `past a quarter of its triangles it is simplified to fit (${p.triangles} of ${limit})`);
  // millimetres from here: a chair is 24 inches across
  const missing = seats.filter(([x, y]) => near(p, x * 25.4, y * 25.4, 13 * 25.4) === 0);
  check(missing.length === 0, `every chair is in the simplified preview (${missing.length} missing)`);
  // the walls are the only thing taller than a chair: their tops are 120 inches up, at each corner of the room
  const tops = [[0, 0], [400, 0], [0, 400], [400, 400]].filter(([x, y]) => {
    for (let i = 0; i < p.positions.length; i += 3) {
      if (p.positions[i + 2] > 119 * 25.4 && Math.hypot(p.positions[i] - x * 25.4, p.positions[i + 1] - y * 25.4) < 9 * 25.4) return true;
    }
    return false;
  });
  check(tops.length === 4, `the walls are in the simplified preview (tops at ${tops.length} of 4 corners)`);
}

// A scan: its points come as dots where the file has them, in its colours, with no triangles; past the point limit
// every n-th is kept and the preview says it has less detail.
{
  const at = [0, 0, 0, 1000, 0, 0, 0, 2000, 500, 3000, 3000, 0, 1500, 500, 250];
  const rgb = [255, 0, 0, 0, 255, 0, 0, 0, 255, 10, 20, 30, 200, 100, 50];
  const las = exportLas({ layers: [{ id: "L", name: "Scan", elevation: 0, objects: [{ id: "s", name: "Scan", className: "None", pieces: [], points: { origin: [0, 0, 0], xyz: new Float32Array(at), rgb: new Uint8Array(rgb) } }] }] });
  const drawing = await readAny(las, "scan.las");
  const p = previewMesh(drawing)!;
  check(p !== null && p.triangles === 0 && p.points?.length === 15 && !p.simplified, `a scan's preview has its 5 points and no triangles (${p?.points?.length})`);
  const far = at.reduce((worst, v, i) => Math.max(worst, Math.abs(p.points![i] - v)), 0);
  check(far < 0.01, `each dot is where the file puts its point (off by at most ${far} mm)`);
  check(rgb.every((v, i) => p.pointColors![i] === v), "each dot has its point's colour");
  const thin = previewMesh(drawing, undefined, 2)!;
  check(thin.points?.length === 6 && thin.simplified && thin.points[3] === p.points![9], "past the limit every third point is kept, and the preview says it has less detail");
}

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
