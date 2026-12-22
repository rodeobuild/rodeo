// Checks what the model keeps across edits (recChange.ts) under Node. Run from web/:
//   npx tsx packages/vwx/src/recChange.check.ts [drawing.vwx]
// A run of edits, each made after every kept read has been asked for. After each, the symbols,
// stories, record formats, resources, line types, lights, cameras, layers, the 3D model and each
// layer's viewports read the same as the saved file reopened (read whole), and an edit to one layer's objects keeps the
// resource list itself, the other layers' lights and the meshes of the objects it left be (so a
// move in a big model builds one object again, not all of them). A blank drawing (the default) has no symbol, camera,
// light, lighting device, record format, line type or story list to copy settings from, so a
// drawing that has them checks those too; an edit the drawing refuses is skipped.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { Model } from "./model.ts";
import { setTurnSteps } from "./model3d.ts";
import { RecChange } from "./recChange.ts";
import type { NewShape, VwxDocument } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// bytes (a texture's image) by their hash: a drawing's images can be too long for one string
const json = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    ArrayBuffer.isView(x) ? createHash("sha1").update(x as Uint8Array).digest("hex") : x instanceof Map ? [...x] : x,
  );

/** The reads the model keeps across an edit. */
function read(doc: VwxDocument): string {
  return [
    json(doc.symbolDefs()),
    json(doc.stories()),
    json(doc.recordFormats()),
    json(doc.resources()),
    json(doc.lineTypes()),
    json(doc.lights3d()),
    json(doc.cameras()),
    json(doc.layers()),
    json(doc.model3d()),
    json(doc.layers().map((l) => doc.viewports(l.id))),
  ].join("\n");
}

const file = process.argv[2];
const s = openVwx(file ? new Uint8Array(readFileSync(file)) : blankDrawing("mm"), "kept-check.vwx");
const doc = s.doc;
const tops = (layer: string) => doc.objects(layer).filter((o) => o.parentId === null);
const rects = (n: number): NewShape[] => Array.from({ length: n }, (_, i): NewShape => ({ kind: "rect", x0: 40 * i, y0: 0, x1: 40 * i + 30, y1: 20 }));
const design = doc.layers().filter((l) => l.kind === "design");
const a = design.reduce((x, y) => (tops(y.id).length > tops(x.id).length ? y : x)).id;
const b = design.find((l) => l.id !== a)?.id ?? s.createLayer("Second", "design", 50);
s.addObjects(a, rects(6));
s.addObjects(b, rects(4));
// something to show in 3D on both layers: meshes, and a group of two (its members are parts), few
// enough of the drawing's records that moving it is not most of the drawing changing
const slab = (x: number, z: number): number[][] => [
  [x, 0, z, x + 500, 0, z, x + 500, 400, z, x, 400, z],
  [x, 0, z + 100, x + 500, 0, z + 100, x + 500, 400, z + 100, x, 400, z + 100],
  [x, 0, z, x + 500, 0, z, x + 500, 0, z + 100, x, 0, z + 100],
];
const solids = s.addMeshes(a, Array.from({ length: 16 }, (_, i) => slab(800 * i, 0)));
s.groupObjects(solids.slice(-2));
s.addMeshes(b, [slab(0, 500), slab(800, 500)]);
const some = (layer: string, i: number) => {
  const t = tops(layer);
  return t[Math.min(i, t.length - 1)].id;
};

/**
 * Runs an edit with every kept read warm, and checks them against the file reopened; an edit
 * the drawing refuses is skipped. `layer`: the layer whose objects alone the edit changes.
 * `ids`: the objects on it the edit changes, when it leaves the layer's others be.
 */
function step(what: string, edit: () => void, layer?: string, ids?: readonly string[]): void {
  read(doc);
  const resources = doc.resources();
  const lights = doc.lights3d();
  const meshes = doc.model3d();
  try {
    edit();
  } catch {
    console.log(`skip ${what}: the drawing refuses it`);
    return;
  }
  check(read(doc) === read(openVwx(doc.toBytes(), "again.vwx").doc), `${what}: reads as the file reopened`);
  if (layer) {
    check(doc.resources() === resources, `${what}: the resource list is kept`);
    const now = new Set(doc.lights3d());
    const others = lights.filter((l) => l.layerId !== layer);
    if (others.length) check(others.every((l) => now.has(l)), `${what}: the other layers' lights are kept`);
    // the meshes themselves, not copies: the objects the edit left be were not built again
    const built = new Set(doc.model3d());
    const left = meshes.filter((m) => m.layerId !== layer || (ids && !ids.includes(m.objectId)));
    if (left.length) check(left.every((m) => built.has(m)), `${what}: the meshes of the objects it left be are kept`);
  }
}

step("move one", () => s.moveObjects([some(a, 2)], 3, 4), a, [some(a, 2)]);
step("move on the other layer", () => s.moveObjects([some(b, 1)], -2, 1), b, [some(b, 1)]);
// a mesh, and the group of meshes: each alone is built again
for (const o of tops(a).filter((t) => doc.model3d().some((m) => m.objectId === t.id)).slice(-3)) step(`move ${o.typeName} in 3D`, () => s.moveObjects([o.id], 10, 5), a, [o.id]);
step("group two", () => s.groupObjects([some(a, 0), some(a, 1)]), a);
// a big group keeps its members' meshes apart (walkGroup): an edit of one builds that one alone, the first edit too
{
  const kinds = s.addMeshes(a, Array.from({ length: 24 }, (_, i) => slab(800 * i, 2000)));
  const nested = s.groupObjects(kinds.slice(0, 18));
  const small = s.groupObjects(kinds.slice(18, 20));
  const walls = s.extrudeObjects(s.addObjects(a, rects(4)), 300);
  const [big] = [s.groupObjects([...[nested].flat(), ...[small].flat(), ...kinds.slice(20), ...walls])].flat() as string[];
  const inside = (id: string): string[] => doc.objects(a).filter((o) => o.parentId === id).map((o) => o.id);
  const members = inside(big!);
  check(members.length >= 6, "a big group with groups in it");
  const deep = members.flatMap(inside);
  const partOf = (m: { objectId: string; partId?: string }): string | undefined => (m.objectId === big ? m.partId : undefined);
  for (const [what, id] of [["a mesh deep in a big group", deep[2]!], ["another", deep[3]!], ["an extrusion in it", inside(big!).at(-1)!]] as const) {
    step(`warm ${what}`, () => s.moveObjects([some(b, 1)], 1, 1), b, [some(b, 1)]);
    const before = doc.model3d().filter((m) => partOf(m) && partOf(m) !== id);
    step(`move ${what}`, () => s.moveObjects([id], 7, 3), a, [big!]);
    const now = new Set(doc.model3d());
    const kept = before.filter((m) => now.has(m)).length;
    check(kept > before.length / 2 && kept >= 16, `move ${what}: the other members' meshes are kept (${kept} of ${before.length})`);
  }
  step("a member's class", () => s.setObjectClass([deep[4]!], doc.classes().at(-1)!.index), a, [big!]);
  step("the big group's texture class", () => s.setObjectClass([big!], doc.classes().at(-1)!.index), a, [big!]);
  step("delete a member", () => s.deleteObjects([deep[5]!]), a, [big!]);
  step("undo it", () => s.undo(), a, [big!]);
  step("move the group", () => s.moveObjects([big!], 5, 5), a, [big!]);
  step("move a member after it", () => s.moveObjects([deep[6]!], 5, 5), a, [big!]);
  step("take it apart", () => s.ungroupObjects([big!]));
}
step("move on both layers", () => s.moveObjects([some(a, 3), some(b, 2)], 1, 1));

const camera = doc.cameras()[0];
if (camera) {
  step("move a camera", () => s.moveObjects([camera.id], 100, 50), camera.layerId);
  step("aim it", () => s.setCameraView(camera.id, [camera.eye[0] + 500, camera.eye[1], camera.eye[2]], camera.target), camera.layerId);
}
let added = "";
// a first camera in a drawing with none also makes the camera's parameter format, which changes the resource list
step("add a camera", () => (added = s.addCamera(a, [0, -5000, 1600], [0, 0, 1600])), doc.cameras().length ? a : undefined);
if (added) step("delete it", () => s.deleteObjects([added]), a);

const lamp = doc.lights3d().find((l) => l.placedBy === "drawing");
if (lamp) {
  step("turn a light off", () => s.setLight(lamp.id, { on: !lamp.on }), lamp.layerId);
  step("move what holds it", () => s.moveObjects([lamp.objectId], 20, 20), lamp.layerId);
}
const held = doc.lights3d().find((l) => l.placedBy === "symbol");
if (held) step("move a symbol with a light", () => s.moveObjects([held.objectId], -5, 5), held.layerId);
// a lighting device's lights come from its parameters, and its lens sits past its body's faces
const device = doc.lights3d().find((l) => l.device);
if (device) {
  step("turn a lighting device off", () => s.setLight(device.id, { on: !device.on }), device.layerId);
  step("dim it", () => s.setLight(device.id, { brightness: 0.4 }), device.layerId);
  step("move it", () => s.moveObjects([device.objectId], 30, 0), device.layerId);
  step("a finer 3D conversion resolution", () => setTurnSteps(96));
  // back to the default
  setTurnSteps(48);
}
const cls = doc.classes().find((c) => c.name !== "None");
if (cls) {
  step("into another class", () => s.setObjectClass([some(a, 3)], cls.index), a);
  step("class attributes", () => s.setClassAttributes(cls.index, { penFore: 3 }));
}

const def = doc.symbolDefs()[0]?.index;
if (def !== undefined) {
  let placed = "";
  step("place a symbol", () => (placed = s.insertSymbol(a, def, { x: 2000, y: 0 })), a);
  if (placed) step("move it", () => s.moveObjects([placed], 50, 50), a);
  step("edit inside the symbol", () => {
    const open = doc.openSymbol(def)!;
    try {
      s.moveObjects([tops(open)[0].id], 500, 300);
    } finally {
      doc.openSymbol(null);
    }
  });
  step("duplicate the symbol", () => s.duplicateSymbol(def, "Kept check copy"));
}
step("make a symbol", () => s.createSymbol([some(a, 4)], "Kept check"));
const made = doc.symbolDefs().find((d) => d.name === "Kept check")?.index;
if (made !== undefined) step("rename it", () => s.renameResource(made, "Kept check renamed"));

let format = 0;
step("record format", () => (format = s.createRecordFormat("Kept check format", [{ name: "Note", kind: "text", value: "a" }])));
if (format) {
  step("attach it", () => s.attachRecord([some(a, 5)], format), a);
  step("set its field", () => s.setRecordField(some(a, 5), format, "Note", "b"), a);
  step("edit the format", () => s.editRecordFormat(format, [{ name: "Note", kind: "text", value: "c" }, { name: "N", kind: "integer", value: 1 }]));
}
let dash = 0;
step("line type", () => (dash = s.createLineType("Kept check dash", [0.1, 0.05], new Map())));
if (dash) step("edit the line type", () => s.editLineType(dash, [0.2, 0.05], new Map()));
const hatch = doc.resources().find((r) => r.kind === "hatch" && r.hatch);
if (hatch?.hatch) step("edit a hatch", () => s.editHatch(hatch.index, { ...hatch.hatch!, background: hatch.hatch!.background === 1 ? 2 : 1 }, new Map()));

let story = 0;
step("story", () => (story = s.createStory("Kept check story", "K", 0)));
if (story) {
  step("layer on the story", () => s.setLayerStory(b, story));
  step("story elevation", () => s.editStory(story, { elevation: 3000 }));
  step("rename the story", () => s.renameStory(story, "Kept check story 2"));
}
step("layer elevation", () => s.setLayerElevation(a, 1200));
step("rename a layer", () => s.renameLayer(b, "Kept check layer"));
step("new class", () => s.createClass("Kept check class"));

step("undo three", () => {
  s.undo();
  s.undo();
  s.undo();
});
step("redo", () => s.redo());
step("undo all", () => {
  while (s.canUndo()) s.undo();
});
step("redo all", () => {
  while (s.canRedo()) s.redo();
});
step("move after redoing", () => s.moveObjects([some(a, 2)], 2, 2), a, [some(a, 2)]);

// another drawing holding the same records (a timelapse replay's) hangs Recs of its own
// (Model.recByData): this drawing's stay where it has them, and what an edit changed is found
const model = doc as Model;
const before = [...model.recs];
const twin = new Model(doc.toBytes(), "twin.vwx");
twin.datas = [model.datas[0], ...model.datas];
twin.rebuild();
check(twin.recs[1] !== model.recs[0] && model.recs.every((r, i) => r.index === i), "a drawing sharing the records hangs its own Recs, not this one's");
const after = before.filter((_, i) => i !== before.length >> 1);
check(new RecChange(before, after).reached()?.size !== undefined, "with the records shared: what changed is found");
// a changed record that isn't where its list has it: what held it can't be read, so everything counts as changed
const gone = before[before.length >> 1];
gone.index++;
check(new RecChange(before, after).reached() === null, "a record hung elsewhere: everything counts as changed");
gone.index--;

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
