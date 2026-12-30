// Checks writing a building model into a drawing under Node, whatever file it came from. Run from web/:
//   npx tsx src/app/buildingWrite.check.ts
// A hand-made model (two storeys, a wall with a door in it, a floor, a two-colour object, 2D with its
// own pens, a category hidden in its file, properties of each kind) written into a blank drawing,
// saved and opened again: the stories and layers, the wall's heights above its layer and the door's
// opening cut through it, the floor's foot, the object as a group of meshes in its exact colours, a
// single-colour one as a mesh, the 2D's pens, the hidden class and the records, with areas in m².
// A wall a window fills whole stands uncut, with its records, rather than be lost.
// Three chairs of one type, one turned and one mirrored though their file says neither, their faces
// cut into triangles each its own way and one's origin a little out, as one symbol placed three
// times where each stood, with its own records; a lone one of another type as a mesh. Lines drawn with an element's
// bodies in one object with them, telling a left-hand door from a right-hand one of its type.
// Revit's own import is checked by import/rvtBuilding.check.ts.

import { flatFaces, facesOf } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { ModelTreeNode, ModelTreePiece } from "@rodeo.build/vwx/types";
import type { BuildingModel } from "@rodeo.build/vwx/building";
import { setDrawOrder } from "@rodeo.build/vwx/drawOrder";
import { writeBuilding } from "./buildingWrite.ts";
import { allSpaces, F, measured } from "@rodeo.build/vwx/space";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number | undefined, b: number, slack = 0.5): boolean => a !== undefined && Math.abs(a - b) <= slack;

/** a box's faces, mm */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[][] {
  const q = (...p: number[][]): number[] => p.flat();
  return [
    q([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]),
    q([x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1]),
    q([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]),
    q([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]),
    q([x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [x0, y1, z0]),
    q([x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]),
  ];
}

/** a chair (seat, back, an arm on its left) standing at `at`, turned and maybe mirrored, its quads cut into triangles one way or the other */
function chair(at: { x: number; y: number; z: number }, turn: number, mirror: boolean, diagonal: boolean): number[][] {
  const [c, n, m] = [Math.cos(turn), Math.sin(turn), mirror ? -1 : 1];
  const quads = [...box(0, 0, 0, 500, 500, 450), ...box(0, 450, 450, 500, 500, 900), ...box(0, 0, 450, 50, 450, 650)];
  return quads.flatMap((q) => {
    const p = [0, 1, 2, 3].map((i) => {
      const [x, y, z] = [m * q[3 * i], q[3 * i + 1], q[3 * i + 2]];
      return [at.x + x * c - y * n, at.y + x * n + y * c, at.z + z];
    });
    const tris = diagonal ? [[p[0], p[1], p[3]], [p[1], p[2], p[3]]] : [[p[0], p[1], p[2]], [p[0], p[2], p[3]]];
    return tris.map((t) => (mirror ? t.reverse() : t).flat());
  });
}

const base = { name: "", type: "", properties: {} };
const mark = (value: string) => ({ Identity: [{ name: "Mark", kind: "text" as const, value }] });
const oak = { r: 0.6, g: 0.4, b: 0.2 };
const model: BuildingModel = {
  name: "Check",
  units: "mm",
  storeys: [
    { name: "Ground", elevation: 0 },
    { name: "First", elevation: 3000 },
  ],
  categories: [{ name: "Walls" }, { name: "Slabs", color: { r: 0.8, g: 0.8, b: 0.8 } }, { name: "Furniture" }, { name: "Annotation", hidden: true }],
  materials: [],
  walls: [
    {
      ...base,
      storey: 1,
      category: 0,
      start: { x: 0, y: 0 },
      end: { x: 5000, y: 0 },
      thickness: 200,
      bottom: 3100,
      height: 2700,
      properties: {
        Wall: [
          { name: "Mark", kind: "text", value: "W1" },
          { name: "Area", kind: "area", value: 13.5e6 },
          { name: "External", kind: "boolean", value: true },
        ],
      },
    },
    // a wall that only holds a window wider than itself
    { ...base, storey: 0, category: 0, start: { x: 0, y: 6000 }, end: { x: 2000, y: 6000 }, thickness: 100, bottom: 0, height: 2500, properties: { Wall: [{ name: "Mark", kind: "text", value: "W2" }] } },
  ],
  slabs: [
    {
      ...base,
      storey: 0,
      category: 1,
      outline: [
        { x: 0, y: 0 },
        { x: 5000, y: 0 },
        { x: 5000, y: 4000 },
        { x: 0, y: 4000 },
      ],
      bottom: -250,
      thickness: 250,
    },
  ],
  openings: [
    { ...base, storey: 1, category: 0, kind: "door", wall: 0, at: { x: 2500, y: 0 }, width: 1000, height: 2100, sill: 3100, bodies: [{ ...flatFaces(box(2000, -40, 3100, 3000, 40, 5200))}] },
    { ...base, storey: 0, category: 0, kind: "window", wall: 1, at: { x: 1000, y: 6000 }, width: 2400, height: 2500, sill: 0, bodies: [{ ...flatFaces(box(-200, 5950, 0, 2200, 6050, 2500)), box: true }] },
  ],
  objects: [
    { ...base, storey: 0, category: 2, bodies: [{ ...flatFaces(box(1000, 1000, 0, 2000, 1500, 750)), color: { r: 0.5, g: 0.3, b: 0.1 } }, { ...flatFaces(box(1000, 1000, 750, 2000, 1500, 780)), color: { r: 0.9, g: 0.9, b: 0.9 } }] },
    { ...base, storey: 1, category: 2, bodies: [{ ...flatFaces(box(3000, 1000, 3000, 3500, 1500, 3450)), box: true }] },
    // the reader knows where each stands, roughly, but not how it is turned or flipped
    { ...base, storey: 0, category: 2, properties: mark("C1"), typeKey: "Chair: Plain", placement: { at: { x: 1000, y: 2500, z: 0 }, turn: 0 }, bodies: [{ ...flatFaces(chair({ x: 1000, y: 2500, z: 0 }, 0, false, false)), color: oak }] },
    { ...base, storey: 0, category: 2, properties: mark("C2"), typeKey: "Chair: Plain", placement: { at: { x: 3030, y: 2480, z: 0 }, turn: 0 }, bodies: [{ ...flatFaces(chair({ x: 3000, y: 2500, z: 0 }, Math.PI / 2, false, true)), color: oak }] },
    { ...base, storey: 1, category: 2, properties: mark("C3"), typeKey: "Chair: Plain", placement: { at: { x: 4000, y: 3500, z: 3000 }, turn: 0 }, bodies: [{ ...flatFaces(chair({ x: 4000, y: 3500, z: 3000 }, 0, true, false)), color: oak }] },
    { ...base, storey: 0, category: 2, typeKey: "Chair: Tall", placement: { at: { x: 1000, y: 3500, z: 0 }, turn: 0 }, bodies: [{ ...flatFaces(chair({ x: 1000, y: 3500, z: 0 }, 0, false, false)), color: oak }] },
  ],
  drawing: [
    { storey: 0, category: 3, shape: { kind: "line", a: { x: 0, y: -500 }, b: { x: 5000, y: -500 } }, attrs: { lineWeight: 35 } },
    { storey: 0, category: 3, shape: { kind: "text", at: { x: 2500, y: -800 }, text: "Ground", height: 250 } },
    // a shape that can't be made costs only itself
    { storey: 0, category: 3, shape: { kind: "polygon", points: [], closed: true } },
    // a gradient fill, blue to clear, run from its left edge to its right
    {
      storey: 0,
      category: 3,
      shape: { kind: "polygon", points: [{ x: 0, y: -2000 }, { x: 1000, y: -2000 }, { x: 1000, y: -1500 }, { x: 0, y: -1500 }], closed: true },
      attrs: { fillPattern: 1 },
      gradient: { name: "Fade", stops: [{ at: 0, color: "#0000ff", opacity: 1, midpoint: 0.5 }, { at: 1, color: "#0000ff", opacity: 0, midpoint: 0.5 }], map: { origin: { x: 0, y: -1750 }, u: { x: 1000, y: -1750 }, v: { x: 0, y: -1500 }, shape: 1 } },
    },
  ],
  skipped: {},
  notes: [],
};

const s = openVwx(blankDrawing("mm"));
const written = writeBuilding(s, model);
check(written.walls === 2 && written.slabs === 1 && written.objects === 6 && written.symbols === 1 && written.drawing === 3, `everything is made (${JSON.stringify({ ...written, layers: written.layers.length })})`);
check(JSON.stringify(written.failed) === '{"2D objects":1}', "but the shape that can't be, alone");

const doc = openVwx(s.doc.toBytes()).doc;
{
  const fade = doc.resources().find((r) => r.kind === "gradient" && r.name === "Fade");
  const filled = doc.layers().flatMap((l) => doc.objects(l.id)).find((o) => fade && o.attrs?.fillPattern === -fade.index);
  check(
    !!fade && fade.gradient?.length === 2 && fade.gradient[0].color === "#0000ff" && near(fade.gradient[1].opacity, 0, 0.01),
    "a gradient fill makes its gradient, with its stops",
  );
  const all = doc.layers().flatMap((l) => doc.objects(l.id));
  check(!!filled && all.filter((o) => o.shape?.kind === "polygon" && near(o.shape.points[0]?.y, -2000)).length === 1, "its shape is filled with it, once (a blank drawing can't lay it, so it lies across the shape)");
}
const stories = doc.stories();
check(stories.length === 2 && near(stories.find((st) => st.name === "First")?.elevation, 3000), "a story per storey");
const layers = doc.layers().filter((l) => l.kind === "design");
check(layers.length === 2 && layers.every((l) => l.story !== null), `a layer per storey, on its story (${layers.map((l) => `${l.name} ${l.elevation}`).join(", ")})`);
const ground = layers.find((l) => near(l.elevation, 0));
const first = layers.find((l) => near(l.elevation, 3000));
const tops = (id?: string) => (id ? doc.objects(id).filter((o) => !o.parentId) : []);

const wall = tops(first?.id).find((o) => o.typeName === "wall");
check(!!wall, "the wall is a wall on the first storey's layer");
const fields = Object.fromEntries((wall ? doc.records(wall.id) : []).flatMap((r) => r.fields.map((f) => [f.name, f.value])));
// faces: two sides less the door, top, bottom less the door, ends, and the opening's jambs and head
const wallArea = 2 * (5000 * 2700 - 1000 * 2100) + 4000 * 200 + 5000 * 200 + 2 * 2700 * 200 + (2 * 2100 + 1000) * 200;
let faces = 0;
for (const m of doc.model3d().filter((m) => m.objectId === wall?.id))
  for (let i = 0; i + 8 < m.triangles.length; i += 9) {
    const t = Array.from(m.triangles.subarray(i, i + 9));
    const [ux, uy, uz, vx, vy, vz] = [t[3] - t[0], t[4] - t[1], t[5] - t[2], t[6] - t[0], t[7] - t[1], t[8] - t[2]];
    faces += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
check(near(faces, wallArea, wallArea * 1e-6), `the door's opening is cut through its wall (${(faces / 1e6).toFixed(3)} m², want ${(wallArea / 1e6).toFixed(3)})`);
// the door: the mesh whose 3D spans the opening's middle
const spans = (id: string): boolean =>
  doc.model3d().some((m) => {
    if (m.objectId !== id) return false;
    const xs = m.triangles.filter((_, i) => i % 3 === 0);
    return Math.min(...xs) < 2500 && Math.max(...xs) > 2500;
  });
const door = tops(first?.id).find((o) => o.typeName === "mesh" && spans(o.id));
check(written.openings === 2 && !!door, `the door stands in it (${written.openings})`);
const filled = tops(ground?.id).find((o) => o.typeName === "wall");
const filledMark = filled ? doc.records(filled.id).flatMap((r) => r.fields).find((f) => f.name === "Mark")?.value : undefined;
let filledArea = 0;
for (const m of doc.model3d().filter((m) => m.objectId === filled?.id))
  for (let i = 0; i + 8 < m.triangles.length; i += 9) {
    const t = Array.from(m.triangles.subarray(i, i + 9));
    const [ux, uy, uz, vx, vy, vz] = [t[3] - t[0], t[4] - t[1], t[5] - t[2], t[6] - t[0], t[7] - t[1], t[8] - t[2]];
    filledArea += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
const uncut = 2 * 2000 * 2500 + 2 * 2000 * 100 + 2 * 2500 * 100;
check(filledMark === "W2" && near(filledArea, uncut, uncut * 1e-6), `a wall its window fills whole stands uncut, with its records (${filledMark}, ${(filledArea / 1e6).toFixed(3)} m², want ${(uncut / 1e6).toFixed(3)})`);
check(fields.Mark === "W1" && near(fields["Area (m²)"] as number, 13.5, 0.001) && fields.External === true, `its properties are records, the area in m² (${JSON.stringify(fields)})`);

const groundKinds = tops(ground?.id).map((o) => o.typeName);
check(groundKinds.includes("extrude"), `the floor is an extrude (${groundKinds.join(", ")})`);
const table = tops(ground?.id).find((o) => o.typeName === "group");
check(!!table && doc.objects(ground!.id).filter((o) => o.parentId === table.id && o.typeName === "mesh").length === 2, "a two-colour object is a group of two meshes");
const legs = table ? doc.objects(ground!.id).find((o) => o.parentId === table.id && o.typeName === "mesh") : undefined;
const legColour = legs?.attrs ? doc.color(legs.attrs.fillBack) : "";
check(legColour.toLowerCase().startsWith("#804d1a"), `a body's colour is exact, added to the drawing's colours where it has none so (${legColour})`);
const stool = tops(first?.id).find((o) => o.typeName === "mesh" && o !== door);
check(!!stool && stool.attrs?.fillOpacity === 35, `a body that is only a box is a mesh, see-through (${stool?.attrs?.fillOpacity})`);

// the chairs: one symbol, an instance where each stood, with its records
const chairs = model.objects.filter((o) => o.typeKey === "Chair: Plain");
const defs = doc.symbolDefs().filter((d) => d.name.startsWith("Chair"));
check(defs.length === 1 && defs[0].name === "Chair: Plain", `the three chairs are one symbol, the lone one none (${defs.map((d) => d.name).join(", ")})`);
const instances = [ground, first].flatMap((l) => tops(l?.id).filter((o) => o.typeName === "symbol"));
/** the box round faces, or round an object's 3D */
const boxOf = (points: Iterable<number>): number[] => {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let i = 0;
  for (const v of points) {
    b[i % 3] = Math.min(b[i % 3], v);
    b[3 + (i % 3)] = Math.max(b[3 + (i % 3)], v);
    i++;
  }
  return b;
};
const shown = (id: string) => boxOf(doc.model3d().flatMap((m) => (m.objectId === id ? Array.from(m.triangles) : [])));
const marks = chairs.map((c) => {
  const want = boxOf(facesOf(c.bodies[0]).flat());
  const at = instances.find((o) => shown(o.id).every((v, i) => near(v, want[i], 1)));
  return at ? (doc.records(at.id).flatMap((r) => r.fields).find((f) => f.name === "Mark")?.value ?? "no mark") : "missing";
});
check(instances.length === 3 && marks.join() === "C1,C2,C3", `placed where each stood, turned, flipped and up a storey, each with its own records (${instances.length}: ${marks.join(", ")})`);
const chairArea = (faces: number[][]) => faces.reduce((sum, t) => sum + Math.hypot(...[0, 1, 2].map((i) => { const [u, v] = [[t[3] - t[0], t[4] - t[1], t[5] - t[2]], [t[6] - t[0], t[7] - t[1], t[8] - t[2]]]; return u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]; })) / 2, 0);
const tri = (id: string) => doc.model3d().filter((m) => m.objectId === id).flatMap((m) => { const t = Array.from(m.triangles); return Array.from({ length: t.length / 9 }, (_, k) => t.slice(9 * k, 9 * k + 9)); });
check(instances.every((o) => near(chairArea(tri(o.id)), chairArea(facesOf(chairs[0].bodies[0])), 1)), "each whole");
const lone = tops(ground?.id).find((o) => o.typeName === "mesh" && shown(o.id).every((v, i) => near(v, boxOf(facesOf(model.objects[5].bodies[0]).flat())[i], 1)));
check(!!lone, "the lone one a mesh where it stood");

// lines drawn with an element's bodies (a glazing bar, the triangle that says which way a door opens): in one object with them.
// Doors of one type whose leaf looks the same either way round: the lines tell a left one from a right one
{
  /** a leaf 900 wide standing at `at`, turned, and the two lines from its hinge side's corners to the middle of its other side */
  const swing = (at: { x: number; y: number; z: number }, turn: number, hingeRight: boolean) => {
    const place = (p: number[]): number[] => p.flatMap((_, k) => (k % 3 ? [] : [at.x + p[k] * Math.cos(turn) - p[k + 1] * Math.sin(turn), at.y + p[k] * Math.sin(turn) + p[k + 1] * Math.cos(turn), at.z + p[k + 2]]));
    const [hinge, latch] = hingeRight ? [450, -450] : [-450, 450];
    return { bodies: [{ ...flatFaces(box(-450, -20, 0, 450, 20, 2100).map(place)), color: oak }], lines: [{ points: place([hinge, 0, 0, latch, 0, 1050, hinge, 0, 2100]), closed: false, attrs: { penFore: 3, fillPattern: 0 } }] };
  };
  const stands: [{ x: number; y: number; z: number }, number, boolean][] = [[{ x: 0, y: 0, z: 0 }, 0, false], [{ x: 3000, y: 0, z: 0 }, Math.PI / 2, false], [{ x: 6000, y: 0, z: 3000 }, 0, true], [{ x: 9000, y: 0, z: 0 }, 0, false]];
  const leaves = stands.map(([at, turn, right]): BuildingModel["openings"][number] => ({ ...base, storey: at.z ? 1 : 0, category: 0, kind: "door", at, width: 900, height: 2100, sill: at.z, typeKey: "Leaf", placement: { at, turn }, ...swing(at, turn, right) }));
  const pane: BuildingModel["openings"][number] = { ...base, storey: 1, category: 0, kind: "window", at: { x: 0, y: 5000 }, width: 1000, height: 1000, sill: 3000, bodies: [{ ...flatFaces(box(0, 5000, 3000, 1000, 5010, 4000)), opacity: 30 }], lines: [{ points: [500, 5005, 3000, 500, 5005, 4000], closed: false }] };
  const bars: BuildingModel["objects"][number] = { ...base, storey: 1, category: 2, bodies: [], lines: [{ points: [0, 7000, 3500, 1000, 7000, 3500], closed: false }, { points: [0, 7000, 3600, 1000, 7000, 3600], closed: false }] };
  const only: BuildingModel["openings"][number] = { ...base, storey: 0, category: 0, kind: "window", at: { x: 0, y: 9000 }, width: 1000, height: 1000, sill: 0, bodies: [], lines: [{ points: [0, 9000, 0, 1000, 9000, 1000], closed: false }] };
  const ls = openVwx(blankDrawing("mm"));
  const made = writeBuilding(ls, { ...model, walls: [], slabs: [], drawing: [], openings: [...leaves, pane, only], objects: [bars] });
  const ldoc = openVwx(ls.doc.toBytes()).doc;
  check(made.openings === 6 && made.objects === 1 && made.symbols === 1 && !Object.keys(made.failed).length, `elements with lines are made, four doors one symbol (${made.openings}, ${made.objects}, ${made.symbols}, ${JSON.stringify(made.failed)})`);
  /** every 3D line's ends, as text, by the top-level object that draws it */
  const drawn = new Map<string, Set<string>>();
  for (const m of ldoc.model3d()) for (let k = 0; !m.triangles.length && k < m.edges.length; k += 3) (drawn.get(m.objectId) ?? drawn.set(m.objectId, new Set()).get(m.objectId)!).add([...m.edges.slice(k, k + 3)].map((v) => Math.round(v)).join());
  const holds = (l: { points: number[] }): string | undefined => {
    const want = l.points.flatMap((_, k) => (k % 3 ? [] : [l.points.slice(k, k + 3).map((v) => Math.round(v)).join()]));
    return [...drawn].find(([, ends]) => ends.size && want.every((p) => ends.has(p)))?.[0];
  };
  const at = leaves.map((o) => holds(o.lines![0]));
  check(at.every((id) => id) && new Set(at).size === 4, `each door's lines are where its own leaf opens, the right-hand one's mirrored (${at.map((id) => (id ? "drawn" : "missing")).join(", ")})`);
  const all = ldoc.layers().flatMap((l) => ldoc.objects(l.id));
  check(at.every((id) => all.find((o) => o.id === id)?.typeName === "symbol"), "in the same object as the leaf");
  const paneId = holds(pane.lines![0]);
  check(!!paneId && all.find((o) => o.id === paneId)?.typeName === "group" && all.filter((o) => o.parentId === paneId).length === 2, `a pane and its bar are one group (${all.filter((o) => o.parentId === paneId).map((o) => o.typeName).join(", ")})`);
  check(!!holds(bars.lines![0]) && holds(bars.lines![0]) === holds(bars.lines![1]), "an element of lines alone is one object, up on its storey");
  check(!!holds(only.lines![0]), "an opening of lines alone is drawn");
}

const line = tops(ground?.id).find((o) => o.typeName === "line");
check(!!line && line.attrs?.lineWeight === 35 && line.className === "Annotation", `2D keeps its own pen in its class (${line?.attrs?.lineWeight}, ${line?.className})`);
const annotation = doc.classes().find((c) => c.name === "Annotation");
check(annotation?.visibility === "hidden", `a category hidden in its file is a hidden class (${annotation?.visibility})`);
check(doc.classes().find((c) => c.name === "Walls")?.visibility === "visible", "the others stay visible");

// floors of one storey made together: each extrude keeps its own thickness, foot and records
{
  const slab = (x: number, bottom: number, thickness: number, mark: string) => ({
    ...base,
    storey: 1,
    category: 1,
    outline: [
      { x, y: 0 },
      { x: x + 1000, y: 0 },
      { x: x + 1000, y: 1000 },
      { x, y: 1000 },
    ],
    bottom,
    thickness,
    properties: { Floor: [{ name: "Mark", kind: "text" as const, value: mark }] },
  });
  const floors: BuildingModel = { ...model, walls: [], objects: [], drawing: [], slabs: [slab(0, 2800, 200, "F1"), slab(2000, 3000, 300, "F2"), slab(4000, 2800, 300, "F3")] };
  const t = openVwx(blankDrawing("mm"));
  const made = writeBuilding(t, floors);
  check(made.slabs === 3 && !Object.keys(made.failed).length, `three floors on a storey are made together (${made.slabs}, ${JSON.stringify(made.failed)})`);
  const again = openVwx(t.doc.toBytes());
  const firstLayer = again.doc.layers().find((l) => l.kind === "design" && near(l.elevation, 3000));
  const extrudes = firstLayer ? again.doc.objects(firstLayer.id).filter((o) => !o.parentId && o.typeName === "extrude") : [];
  const seen = extrudes.map((o) => {
    const ms = again.doc.model3d().filter((m) => m.objectId === o.id);
    const zs = ms.flatMap((m) => [...m.triangles].filter((_, i) => i % 3 === 2));
    const xs = ms.flatMap((m) => [...m.triangles].filter((_, i) => i % 3 === 0));
    const mark = again.doc.records(o.id).flatMap((r) => r.fields).find((f) => f.name === "Mark")?.value;
    return { x: Math.min(...xs), lo: Math.min(...zs), hi: Math.max(...zs), mark };
  });
  const at = (x: number) => seen.find((e) => near(e.x, x));
  check(
    seen.length === 3 && near(at(0)?.lo, 2800) && near(at(0)?.hi, 3000) && near(at(2000)?.lo, 3000) && near(at(2000)?.hi, 3300) && near(at(4000)?.lo, 2800) && near(at(4000)?.hi, 3100),
    `each floor stands at its foot and thickness (${JSON.stringify(seen.map(({ x, lo, hi }) => [x, lo, hi]))})`,
  );
  check(at(0)?.mark === "F1" && at(2000)?.mark === "F2" && at(4000)?.mark === "F3", `each floor carries its own records (${seen.map((e) => e.mark).join(", ")})`);
}

// a floor that can't be made in a storey's group costs only itself
{
  const good = model.slabs[0];
  const floors: BuildingModel = { ...model, walls: [], objects: [], drawing: [], slabs: [good, { ...good, outline: [] }, { ...good, outline: good.outline.map((p) => ({ x: p.x + 6000, y: p.y })) }] };
  const t = openVwx(blankDrawing("mm"));
  const made = writeBuilding(t, floors);
  const extrudes = t.doc.layers().flatMap((l) => t.doc.objects(l.id)).filter((o) => !o.parentId && o.typeName === "extrude");
  check(made.slabs === 2 && made.failed.floors === 1 && extrudes.length === 2, `a bad floor in a group costs only itself (${made.slabs} made, ${JSON.stringify(made.failed)}, ${extrudes.length} extrudes)`);
}

// a floor with holes (a shaft, a stair opening) is open through each: its outline and holes are one ring joined by
// bridges walked both ways, and the extrude has no side and no edge along a bridge; in a storey's group and alone
{
  const rect = (x: number, y: number, w: number, h: number) => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  const holed = { ...model.slabs[0], outline: rect(0, 0, 4000, 3000), holes: [rect(500, 500, 1000, 1000), rect(2500, 1200, 800, 600)], bottom: 2800, thickness: 200 };
  const plain = { ...model.slabs[0], outline: rect(6000, 0, 1000, 1000), bottom: 2800, thickness: 200 };
  for (const [label, slabs] of [["in a group", [holed, plain]], ["alone", [holed]]] as const) {
    const floors: BuildingModel = { ...model, walls: [], objects: [], drawing: [], slabs: [...slabs] };
    const t = openVwx(blankDrawing("mm"));
    const made = writeBuilding(t, floors);
    const again = openVwx(t.doc.toBytes());
    // the holed floor's extrude: the one whose mesh runs from x 0 to 4000
    const meshesOf = (id: string) => again.doc.model3d().filter((m) => m.objectId === id);
    const xsOf = (id: string): number[] => meshesOf(id).flatMap((m) => [...m.triangles].filter((_, i) => i % 3 === 0));
    const extrude = again.doc.layers().flatMap((l) => again.doc.objects(l.id)).find((o) => !o.parentId && o.typeName === "extrude" && near(Math.min(...xsOf(o.id)), 0) && near(Math.max(...xsOf(o.id)), 4000));
    const ms = extrude ? meshesOf(extrude.id) : [];
    const tris = ms.flatMap((m) => [...m.triangles]);
    const edges = ms.flatMap((m) => [...m.edges]);
    const top = Math.max(...tris.filter((_, i) => i % 3 === 2));
    // the top cap's area, the sides' area and the edges, each from the mesh
    let capArea = 0;
    let sideArea = 0;
    for (let i = 0; i + 8 < tris.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = tris.slice(i, i + 9);
      const [ux, uy, uz, vx, vy, vz] = [bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az];
      const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      if (Math.abs(az - top) < 0.01 && Math.abs(bz - top) < 0.01 && Math.abs(cz - top) < 0.01) capArea += area;
      else if (!(Math.abs(az - bz) < 0.01 && Math.abs(bz - cz) < 0.01)) sideArea += area;
    }
    const rings = [holed.outline, ...holed.holes];
    const onRing = (x0: number, y0: number, x1: number, y1: number): boolean =>
      rings.some((r) => r.some((p, k) => {
        const q = r[(k + 1) % r.length];
        const on = (x: number, y: number): boolean => Math.abs((q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x)) < 1 && x >= Math.min(p.x, q.x) - 0.01 && x <= Math.max(p.x, q.x) + 0.01 && y >= Math.min(p.y, q.y) - 0.01 && y <= Math.max(p.y, q.y) + 0.01;
        return on(x0, y0) && on(x1, y1);
      }));
    let flatEdges = 0;
    let offRing = 0;
    for (let i = 0; i + 5 < edges.length; i += 6) {
      const [x0, y0, z0, x1, y1, z1] = edges.slice(i, i + 6);
      if (Math.abs(z0 - z1) > 0.01) continue;
      flatEdges++;
      if (!onRing(x0, y0, x1, y1)) offRing++;
    }
    const perimeter = 2 * (4000 + 3000) + 2 * (1000 + 1000) + 2 * (800 + 600);
    check(made.slabs === slabs.length && !Object.keys(made.failed).length && !!extrude, `a floor with two holes is made ${label} (${made.slabs}, ${JSON.stringify(made.failed)})`);
    check(Math.abs(capArea - (12e6 - 1e6 - 0.48e6)) < 10, `${label}: its top is the outline less its holes, 10.52 m² (${(capArea / 1e6).toFixed(3)} m²)`);
    check(Math.abs(sideArea - perimeter * 200) < 10, `${label}: its sides run round the outline and each hole, none along a bridge (${(sideArea / 1e6).toFixed(3)} m², expected ${((perimeter * 200) / 1e6).toFixed(3)})`);
    check(flatEdges === 2 * 12 && offRing === 0, `${label}: its top and bottom edges are the outline's 4 and the holes' 8, none along a bridge (${flatEdges} edges, ${offRing} off the rings)`);
  }
}

// rooms: a Space object each, on its storey's layer, its outline its boundary, its name, number, height
// and finishes, its label drawn, no volume shown, its properties kept as records
{
  const rect = (x: number, y: number, w: number, h: number) => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  const rooms: BuildingModel = {
    ...model,
    categories: [...model.categories, { name: "Rooms" }],
    walls: [],
    slabs: [],
    openings: [],
    objects: [],
    drawing: [],
    rooms: [
      {
        storey: 0,
        category: 4,
        outline: rect(0, 0, 4000, 3000),
        name: "Kitchen",
        number: "101",
        height: 2400,
        properties: {
          Revit: [
            { name: "Department", kind: "text", value: "Estates" },
            { name: "Floor Finish", kind: "text", value: "Oak" },
            { name: "Wall Finish", kind: "text", value: "Paint" },
            { name: "Area", kind: "area", value: 12e6 },
          ],
        },
      },
      { storey: 1, category: 4, outline: rect(0, 0, 2000, 2000), name: "Hall", number: "", height: 0, properties: {} },
    ],
  };
  const rs = openVwx(blankDrawing("mm"));
  const rw = writeBuilding(rs, rooms);
  check(rw.rooms === 2 && Object.keys(rw.failed).length === 0, `two rooms are made as Space objects (${rw.rooms}, ${JSON.stringify(rw.failed)})`);
  const rdoc = openVwx(rs.doc.toBytes()).doc;
  const spaces = allSpaces(rdoc);
  const kitchen = spaces.find((x) => x.text(F.name) === "Kitchen");
  const hall = spaces.find((x) => x.text(F.name) === "Hall");
  check(spaces.length === 2 && !!kitchen && !!hall, `both are Space objects once saved and opened (${spaces.length})`);
  check(kitchen?.text(F.number) === "101" && near(kitchen?.num(F.height), 2400), `the kitchen's number and height (${kitchen?.text(F.number)}, ${kitchen?.num(F.height)})`);
  check(!!kitchen && near(measured(kitchen, F.area, "Millimeters"), 12e6) && near(measured(hall!, F.area, "Millimeters"), 4e6), "areas of 12 m² and 4 m² from their outlines");
  const floorOf = (id: string) => rdoc.layers().find((l) => l.id === rdoc.object(id)?.layerId)?.elevation;
  check(!!kitchen && near(floorOf(kitchen.id), 0) && !!hall && near(floorOf(hall.id), 3000), "each on its storey's layer");
  const labels = (id: string) => rdoc.objects(rdoc.object(id)!.layerId).filter((o) => o.parentId === id && o.shape?.kind === "text").map((o) => (o.shape?.kind === "text" ? o.shape.text : ""));
  check(!!kitchen && labels(kitchen.id).includes("Kitchen") && labels(kitchen.id).includes("101"), `the label is drawn (${kitchen ? labels(kitchen.id).join(", ") : ""})`);
  check(!!kitchen && rdoc.heightsOf(kitchen.id) === null && !!hall && rdoc.heightsOf(hall.id) === null, "no volume shown in 3D");
  check(kitchen?.flag(F.showLabel) === true && kitchen?.flag(F.autoBoundary) === false, "its label is on and it isn't kept to walls");
  check(kitchen?.text(F.department) === "Estates" && kitchen?.text(F.floorFinish) === "Oak" && [F.northFinish, F.eastFinish, F.southFinish, F.westFinish].every((f) => kitchen?.text(f) === "Paint"), "its department and finishes from Revit's parameters");
  const recs = kitchen ? rdoc.records(kitchen.id).flatMap((r) => r.fields) : [];
  check(recs.some((f) => f.name === "Department" && f.value === "Estates") && recs.some((f) => f.name === "Area (m²)" && near(f.value as number, 12)), "its room data kept as records, the area in m²");
}

{
  // a material showing a picture (a surface's texture): the wall and floor in it take it on the whole
  // object, the object's body in it carries its (u, v) at each corner, from the plane each face faces
  // most, divided by the picture's size; the picture is made a texture once, named for the material
  const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const brick = { r: 0.7, g: 0.3, b: 0.2 };
  const textured: BuildingModel = {
    name: "Textures",
    units: "mm",
    storeys: [{ name: "Ground", elevation: 0 }],
    categories: [{ name: "Model" }],
    materials: [{ name: "Brick", color: brick, texture: { image: 0, width: 400, height: 200, rotation: 0 } }, { name: "Paint", color: oak }],
    textures: [{ image: png, mime: "image/png", width: 4, height: 2, color: [180, 80, 50], previews: { large: png, small: png } }],
    walls: [{ ...base, storey: 0, category: 0, start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, thickness: 200, bottom: 0, height: 2500, material: 0 }],
    slabs: [{ ...base, storey: 0, category: 0, outline: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }], bottom: -200, thickness: 200, components: [{ material: 0, thickness: 200 }] }],
    openings: [],
    objects: [
      {
        ...base,
        storey: 0,
        category: 0,
        bodies: [
          { ...flatFaces(box(1000, 1000, 0, 1800, 1400, 600)), color: brick, material: 0 },
          { ...flatFaces(box(2000, 1000, 0, 2400, 1400, 600)), color: oak, material: 1 },
        ],
      },
    ],
    drawing: [],
    skipped: {},
    notes: [],
  };
  const ts = openVwx(blankDrawing("mm"));
  const tw = writeBuilding(ts, textured);
  check(tw.walls === 1 && tw.slabs === 1 && tw.objects === 1 && Object.keys(tw.failed).length === 0, `the textured wall, floor and object are made (${JSON.stringify(tw)})`);
  const tdoc = openVwx(ts.doc.toBytes()).doc;
  const brickTexture = tdoc.resources().filter((r) => r.kind === "texture").filter((t) => t.name === "Brick");
  check(brickTexture.length === 1 && tdoc.resources().filter((r) => r.kind === "texture").length === 1, `one texture, named for its material (${tdoc.resources().filter((r) => r.kind === "texture").map((t) => t.name).join(", ")})`);
  const index = brickTexture[0]?.index;
  const all = tdoc.layers().flatMap((l) => tdoc.objects(l.id)).filter((o) => !o.parentId);
  const overall = (id: string) => tdoc.objectTextures(id)?.find((p) => p.part === 3)?.texture;
  const wall = all.find((o) => o.type === 68);
  const solids = all.filter((o) => o.type !== 68 && tdoc.objectTextures(o.id));
  check(!!wall && overall(wall.id) === index, `the wall shows it on the whole wall (${wall ? overall(wall.id) : "no wall"} of ${index})`);
  check(solids.some((o) => overall(o.id) === index), `the floor shows it (${solids.map((o) => `${o.type}:${overall(o.id)}`).join(", ")})`);
  const tree = tdoc.model3dTree();
  const pieces = tree.objects.flatMap(function flat(n: ModelTreeNode): ModelTreePiece[] {
    return [...n.pieces, ...n.groups.flatMap(flat)];
  });
  const wallPieces = tree.objects.filter((o) => o.id === wall?.id).flatMap((o) => o.pieces);
  check(wallPieces.length > 0 && wallPieces.every((p) => p.texture === index), `the wall's 3D faces show it (${wallPieces.map((p) => p.texture).join(", ")})`);
  const shown = pieces.filter((p) => p.texture === index && p.faces?.some((f) => f.uvs));
  const corners = shown.flatMap((p) => p.faces!.flatMap((f) => (f.uvs ? f.corners.map((_, k, c) => (k % 3 === 0 ? [c[k], c[k + 1], c[k + 2], f.uvs![(2 * k) / 3], f.uvs![(2 * k) / 3 + 1]] : null)).filter((x) => x !== null) : [])));
  // a corner on a level face reads (x, y) / size; one on an upright face across y reads (±x, z) / size
  const onTop = corners.filter((c) => near(c![2], 600, 1));
  check(shown.length >= 1 && onTop.some((c) => near(c![3], 1800 / 400, 1e-6) && near(c![4], 1400 / 200, 1e-6)), `the brick body's top corners at (x, y) over the picture's size (${JSON.stringify(onTop.slice(0, 2))})`);
  check(corners.every((c) => Number.isFinite(c![3]) && Number.isFinite(c![4])) && corners.some((c) => near(c![2], 0, 1) && near(c![4], 0, 1e-6)), "its upright faces start at its foot");
  check(!pieces.some((p) => p.texture === index && p.faces?.some((f) => f.corners.some((_, k, c) => k % 3 === 0 && c[k] > 1999))), "the painted body shows no picture");
}

{
  // materials with no picture: a wall and a floor in one show its colour, as a texture of that colour, and a floor's edges
  // and underside their own materials where it names them; in a category with a colour they keep that
  const white = { r: 1, g: 1, b: 1 };
  const outline = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }];
  const plain = (color?: typeof white): BuildingModel => ({
    name: "Colours",
    units: "mm",
    storeys: [{ name: "Ground", elevation: 0 }],
    categories: [{ name: "Model", ...(color ? { color } : {}) }],
    materials: [{ name: "White", color: white }, { name: "Oak", color: oak }, { name: "Grey", color: { r: 0.5, g: 0.5, b: 0.5 } }, { name: "Nothing" }],
    walls: [0, 3].map((material) => ({ ...base, storey: 0, category: 0, start: { x: 0, y: 1000 * material }, end: { x: 4000, y: 1000 * material }, thickness: 200, bottom: 0, height: 2500, material })),
    slabs: [
      { ...base, storey: 0, category: 0, outline, bottom: -200, thickness: 200, material: 1, sides: 0, underside: 2 },
      { ...base, storey: 0, category: 0, outline, bottom: 2500, thickness: 200, material: 1, sides: 1 },
      { ...base, storey: 0, category: 0, outline, bottom: 5000, thickness: 200, material: 1, sides: 0 },
    ],
    openings: [],
    objects: [],
    drawing: [],
    skipped: {},
    notes: [],
  });
  const written = (m: BuildingModel) => {
    const s = openVwx(blankDrawing("mm"));
    const w = writeBuilding(s, m);
    check(w.walls === 2 && w.slabs === 3 && !Object.keys(w.failed).length, `the walls and floors are made (${JSON.stringify(w)})`);
    const doc = openVwx(s.doc.toBytes()).doc;
    const textures = doc.resources().filter((r) => r.kind === "texture");
    const nameOf = (index: number | undefined): string => textures.find((t) => t.index === index)?.name ?? "none";
    const all = doc.layers().flatMap((l) => doc.objects(l.id)).filter((o) => !o.parentId);
    const parts = (id: string): string => (doc.objectTextures(id) ?? []).map((p) => `${p.part} ${nameOf(p.texture)}`).join(", ") || "none";
    return { doc, textures: textures.map((t) => t.name).sort().join(", "), walls: all.filter((o) => o.type === 68).map((o) => parts(o.id)), floors: all.filter((o) => o.type !== 68).map((o) => parts(o.id)), nameOf, wall: all.find((o) => o.type === 68)! };
  };
  const own = written(plain());
  check(own.textures === "Grey, Oak, White", `one texture for each colour shown (${own.textures})`);
  check(own.walls.join(" | ") === "3 White, 7 White, 8 White | none", `a wall shows its material's colour, one whose material has none nothing (${own.walls.join(" | ")})`);
  check(own.floors.join(" | ") === "3 Oak, 5 Grey, 6 White | 3 Oak | 3 Oak, 6 White", `a floor shows its top's, and its underside and edges their own where they aren't its top's (${own.floors.join(" | ")})`);
  const drawn = own.doc.model3dTree().objects.filter((o) => o.id === own.wall.id).flatMap((o) => o.pieces.map((p) => p.color));
  check(drawn.length > 0 && drawn.every((c) => c === "#ffffff"), `3D draws the wall in the colour itself (${[...new Set(drawn)].join(", ")})`);
  const coloured = written(plain(oak));
  check(coloured.textures === "" && [...coloured.walls, ...coloured.floors].every((p) => p === "none" || p === "3 none"), `in a category with a colour they keep it (${[...coloured.walls, ...coloured.floors].join(" | ")})`);
}

{
  // drafting items with a drawing order (an Archicad model's, packages/vwx/src/drawOrder.ts) are written in that order across
  // classes: a fill of one class between two lines of another stays between them, where items with no order are
  // gathered by class (the two lines first, then the fill)
  const line = (y: number): BuildingModel["drawing"][number] => ({ storey: 0, category: 3, shape: { kind: "line", a: { x: 0, y }, b: { x: 1000, y } } });
  const fill = (): BuildingModel["drawing"][number] => ({ storey: 0, category: 4, shape: { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 500 }, { x: 0, y: 500 }], closed: true }, attrs: { fillPattern: 1 } });
  const kinds = (drawing: BuildingModel["drawing"], keyed: boolean): string => {
    if (keyed) drawing.forEach((d, k) => setDrawOrder(d, [5 + k, k + 1]));
    const one: BuildingModel = { ...model, categories: [...model.categories, { name: "Fills" }], walls: [], slabs: [], openings: [], objects: [], drawing };
    const os = openVwx(blankDrawing("mm"));
    writeBuilding(os, one);
    return os.doc
      .layers()
      .filter((l) => l.kind === "design")
      .flatMap((l) => os.doc.objects(l.id))
      .filter((o) => !o.parentId && (o.shape?.kind === "line" || o.shape?.kind === "polygon"))
      .map((o) => o.shape!.kind)
      .join(" ");
  };
  const keyed = kinds([line(-100), fill(), line(600)], true);
  check(keyed === "line polygon line", `with a drawing order the fill stays between the lines (${keyed})`);
  const plain = kinds([line(-100), fill(), line(600)], false);
  check(plain === "line line polygon", `with none, the lines are gathered by class as before (${plain})`);
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exitCode = 1;
