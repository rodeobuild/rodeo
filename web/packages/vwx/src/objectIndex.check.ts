// Checks the object index kept across edits (objectIndex.ts) under Node. Run from web/:
//   npx tsx packages/vwx/src/objectIndex.check.ts
// A blank drawing gets objects on two layers, then a run of edits. After each, every layer's
// objects and every lookup by id read the same as the saved file reopened (indexed whole), and
// an edit to one layer's objects leaves the other layer's list, and its own objects the edit
// did not touch, as the very same objects. Then meshes: a mesh is one object, its faces its data.
// They are not listed or found by id (a big model has several hundred thousand), and they count in
// their classes with the mesh, through every edit as in the file reopened. Last, symbols, made from
// the drawing's own objects: lights added and named one after another leave the definitions between
// them alone and are patched in; a definition that changes among such edits is built whole.

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import { ObjectIndex } from "./objectIndex.ts";
import type { NewShape, ObjectInfo, VwxDocument } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const json = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (ArrayBuffer.isView(x) ? Array.from(x as Uint8Array) : x instanceof Map ? [...x] : x));

/** Every layer's objects, each object looked up by its id, and how many objects each class counts. */
function read(doc: VwxDocument): string {
  const out: string[] = [json(doc.classes().map((c) => [c.index, c.objectCount]))];
  for (const l of doc.layers()) {
    out.push(l.id);
    for (const o of doc.objects(l.id)) out.push(json(o), json(doc.object(o.id)));
  }
  return out.join("\n");
}

const shapes = (dx: number, n: number): NewShape[] =>
  Array.from({ length: n }, (_, i): NewShape => {
    const x = dx + 40 * i;
    switch (i % 4) {
      case 0:
        return { kind: "rect", x0: x, y0: 0, x1: x + 30, y1: 20 };
      case 1:
        return { kind: "line", a: { x, y: 0 }, b: { x: x + 30, y: 25 } };
      case 2:
        return { kind: "polygon", points: [{ x, y: 0 }, { x: x + 30, y: 0 }, { x: x + 15, y: 30 }], closed: true };
      default:
        return { kind: "arc", center: { x: x + 15, y: 15 }, radius: 10, startAngle: 0, sweepAngle: 360 };
    }
  });

const s = openVwx(blankDrawing("mm"), "index-check.vwx");
const a = s.doc.layers()[0].id;
const b = s.createLayer("Second", "design", 50);
const onA = s.addObjects(a, shapes(0, 24));
const onB = s.addObjects(b, shapes(0, 8));
const tops = (layer: string) => s.doc.objects(layer).filter((o) => o.parentId === null);

/**
 * Runs an edit and checks the index against the file reopened. `only`: the one layer the edit
 * changes objects on, whose other objects (all but `changed` top-level ones) stay the same.
 */
function step(what: string, edit: () => void, only?: { layer: string; changed: number }): void {
  const before = new Map(s.doc.layers().map((l) => [l.id, s.doc.objects(l.id)] as const));
  edit();
  check(read(s.doc) === read(openVwx(s.doc.toBytes(), "again.vwx").doc), `${what}: reads as the file reopened`);
  if (!only) return;
  const others = [...before].filter(([id]) => id !== only.layer && s.doc.layers().some((l) => l.id === id));
  check(others.every(([id, list]) => s.doc.objects(id) === list), `${what}: the other layer's objects are the same list`);
  const had = new Set<ObjectInfo>(before.get(only.layer));
  const kept = tops(only.layer).filter((o) => had.has(o)).length;
  check(kept === tops(only.layer).length - only.changed, `${what}: ${kept} of ${tops(only.layer).length} top-level objects kept`);
}

step("move one", () => s.moveObjects([onA[5]], 3, 4), { layer: a, changed: 1 });
step("move one on the other layer", () => s.moveObjects([onB[2]], -2, 1), { layer: b, changed: 1 });
let group = "";
step("group three", () => (group = s.groupObjects(onA.slice(8, 11))), { layer: a, changed: 1 });
step("move the group", () => s.moveObjects([group], 5, 5), { layer: a, changed: 1 });
step("delete one", () => s.deleteObjects([onA[0]]), { layer: a, changed: 0 });
let copies: string[] = [];
step("duplicate one", () => (copies = s.duplicateObjects([onA[3]], 10, 10)), { layer: a, changed: 1 });
step("move the copy", () => s.moveObjects(copies, 1, 1), { layer: a, changed: 1 });
step("pen colour", () => s.setAttributes([onA[12], onA[13]], { penFore: 3 }), { layer: a, changed: 2 });
const walls = s.createClass("Walls");
step("class", () => s.setObjectClass([onA[14]], walls), { layer: a, changed: 1 });
step("send to back", () => s.arrangeObjects([onA[20]], "back"));
step("drop shadow", () => s.setDropShadow([onA[15]], { offset: 0.1, angle: 315, blur: 0.05, opacity: 50, color: 0 }), {
  layer: a,
  changed: 1,
});
step("undo twice", () => {
  s.undo();
  s.undo();
});
step("redo", () => s.redo());
step("move on both layers", () => s.moveObjects([onA[16], onB[4]], 2, -2));
step("add to the other layer", () => s.addObjects(b, shapes(400, 3)), { layer: b, changed: 3 });
step("ungroup", () => s.ungroupObjects([group]));
step("delete two apart", () => s.deleteObjects([onA[17], onA[22]]));
step("layer scale", () => s.setLayerScale(a, 20));
step("rename layer", () => s.renameLayer(b, "Other"));
step("move after the layer changes", () => s.moveObjects([onA[21]], -4, 0), { layer: a, changed: 1 });
step("delete the other layer's objects", () => s.deleteObjects(tops(b).map((o) => o.id)), { layer: b, changed: 0 });
step("add to the emptied layer", () => s.addObjects(b, shapes(0, 2)));

// meshes: three faces and two
const face = (x: number, z: number): number[] => [x, 0, z, x + 500, 0, z, x + 500, 400, z, x, 400, z];
const count = (cls: number): number => s.doc.classes().find((c) => c.index === cls)?.objectCount ?? 0;
const before = count(walls);
let meshes: string[] = [];
step("add two meshes", () => (meshes = s.addMeshes(a, [[face(0, 0), face(0, 100), face(0, 200)], [face(900, 0), face(900, 100)]], walls)), { layer: a, changed: 2 });
check(s.doc.objects(a).every((o) => o.type !== 41 && !meshes.includes(o.parentId ?? "")), "a mesh's faces are not listed as objects");
check(count(walls) === before + 2 + 5, `the meshes and their faces count in their class (${count(walls) - before} more)`);
step("move a mesh", () => s.moveObjects([meshes[0]], 10, 10), { layer: a, changed: 1 });
step("a mesh into another class", () => s.setObjectClass([meshes[0]], s.createClass("Meshes")));
check(count(walls) === before + 1 + 2, `its faces left the class with it (${count(walls) - before} left)`);
step("duplicate a mesh", () => s.duplicateObjects([meshes[1]], 50, 50), { layer: a, changed: 1 });
step("delete a mesh", () => s.deleteObjects([meshes[1]]), { layer: a, changed: 0 });
step("undo the delete", () => s.undo());
check(count(walls) === before + 2 * (1 + 2), `after the copy and the undo, two meshes of two faces in the class (${count(walls) - before})`);

// edits on both layers between two reads: the index is patched layer by layer, and reads as the file reopened
{
  const topA = tops(a);
  const topB = tops(b);
  s.addObjects(a, shapes(900, 3));
  s.moveObjects([topB[1].id], 7, 2);
  s.addObjects(b, shapes(950, 2));
  s.moveObjects([topA[3].id], 1, 1);
  s.deleteObjects([topB[0].id]);
  check(read(s.doc) === read(openVwx(s.doc.toBytes(), "across.vwx").doc), "edits on both layers with no read between: reads as the file reopened");
  const kept = tops(a).filter((o) => topA.some((t) => t.id === o.id)).length;
  check(kept >= topA.length - 1, `edits on both layers with no read between: ${kept} of ${topA.length} top-level objects on the first layer kept`);
}

// records outside the layers (the class names an object's className comes from) changed: alone, and with edits on both
// layers between two reads; the objects read their class's new name, as in the file reopened
{
  const meshClass = s.doc.classes().find((c) => c.name === "Meshes")!.index;
  step("a class renamed", () => s.renameClass(meshClass, "Meshes renamed"));
  check(s.doc.object(meshes[0])?.className === "Meshes renamed", "a class renamed: its object reads the new name");
  const topA = tops(a);
  const topB = tops(b);
  s.moveObjects([topA[2].id], 2, 2);
  s.renameClass(meshClass, "Meshes again");
  s.moveObjects([topB[1].id], 3, 1);
  check(read(s.doc) === read(openVwx(s.doc.toBytes(), "across-names.vwx").doc), "a class renamed between edits on both layers, no read between: reads as the file reopened");
  check(s.doc.object(meshes[0])?.className === "Meshes again", "a class renamed between edits on both layers: its object reads the new name");
}

// an object renamed (Session.setObjectName) again: only the name table changed, so each object's name is patched in place
// and the index is not built whole; it reads as the file reopened. (The first name of an unnamed object is built whole: its
// name is a new key of the object, which the patch does not add.)
{
  const proto = ObjectIndex.prototype as unknown as Record<string, Function>;
  const counts = { whole: 0, patched: 0 };
  const whole = proto.whole;
  const patch = proto.patch;
  proto.whole = function (...args: unknown[]) {
    counts.whole++;
    return whole.apply(this, args);
  };
  proto.patch = function (...args: unknown[]) {
    const out = patch.apply(this, args);
    if (out) counts.patched++;
    return out;
  };
  try {
    const t = openVwx(blankDrawing("mm"), "rename.vwx");
    const layer = t.doc.layers()[0].id;
    t.addObjects(layer, shapes(0, 12));
    const top = t.doc.objects(layer).filter((o) => o.parentId === null);
    t.setObjectName(top[2].id, "First name");
    t.setObjectName(top[5].id, "Other first");
    t.doc.objects(layer);
    counts.whole = 0;
    counts.patched = 0;
    t.setObjectName(top[2].id, "Second name");
    t.setObjectName(top[5].id, "Other name");
    t.setObjectName(top[8].id, "First of an unnamed object");
    const got = t.doc.object(top[2].id)?.name;
    const { whole: wholes, patched } = counts;
    check(got === "Second name" && t.doc.object(top[5].id)?.name === "Other name" && t.doc.object(top[8].id)?.name === "First of an unnamed object", "an object renamed twice, and one named for the first time: each reads its new name");
    check(read(t.doc) === read(openVwx(t.doc.toBytes(), "rename-again.vwx").doc), "an object renamed twice, and one named for the first time: reads as the file reopened");
    const reopened = openVwx(t.doc.toBytes(), "rename-keys.vwx").doc.object(top[8].id) as unknown as Record<string, unknown>;
    const now = t.doc.object(top[8].id) as unknown as Record<string, unknown>;
    check(json(Object.keys(now)) === json(Object.keys(reopened)), "a first name: the object's keys come in the order the file reopened gives");
    check(wholes === 0 && patched >= 1, `an object renamed twice, and one named for the first time: the index patched (${patched}), not built whole (${wholes})`);
  } finally {
    proto.whole = whole;
    proto.patch = patch;
  }
}

// a big plan batch (thousands of objects in one batch, on a layer that is already there) then one object moved: the index is
// patched, not built whole, and every object reads the same field by field as the file reopened
{
  const proto = ObjectIndex.prototype as unknown as Record<string, Function>;
  const counts = { whole: 0, patched: 0 };
  const whole = proto.whole;
  const patch = proto.patch;
  proto.whole = function (...args: unknown[]) {
    counts.whole++;
    return whole.apply(this, args);
  };
  proto.patch = function (...args: unknown[]) {
    const out = patch.apply(this, args);
    if (out) counts.patched++;
    return out;
  };
  try {
    const t = openVwx(blankDrawing("mm"), "plan.vwx");
    const layer = t.doc.layers()[0].id;
    t.addObjects(layer, shapes(0, 24));
    t.doc.objects(layer);
    counts.whole = 0;
    counts.patched = 0;
    t.batch(() => t.addObjects(layer, shapes(2000, 3000)));
    t.moveObjects([t.doc.objects(layer).filter((o) => o.parentId === null)[7].id], 3, 4);
    const got = t.doc.objects(layer);
    // the reads of the index as the edits left it (the file reopened is built whole, and counted below as not this drawing's)
    const { whole: wholes, patched } = counts;
    const reopened = openVwx(t.doc.toBytes(), "plan-again.vwx").doc.objects(layer);
    check(got.length === reopened.length, `a big batch and one move: ${got.length} objects, as many as the file reopened`);
    const fields = got.every((o, i) => Object.keys(reopened[i]).every((k) => json((o as unknown as Record<string, unknown>)[k]) === json((reopened[i] as unknown as Record<string, unknown>)[k])));
    check(fields && Object.keys(got[0] ?? {}).length === Object.keys(reopened[0] ?? {}).length, "a big batch and one move: every object's fields read as the file reopened");
    check(read(t.doc) === read(openVwx(t.doc.toBytes(), "plan-read.vwx").doc), "a big batch and one move: reads as the file reopened");
    check(wholes === 0 && patched >= 1, `a big batch and one move: the index patched (${patched}), not built whole (${wholes})`);
  } finally {
    proto.whole = whole;
    proto.patch = patch;
  }
}

// a drawing with symbols: their definitions lie between the name table and the layers, so naming an object and then adding
// another (as an import places its lights) changes records on both sides of them. The definitions are the same records, so
// the index is patched; a definition that did change among such edits is built whole, and its instances read as reopened
{
  const proto = ObjectIndex.prototype as unknown as Record<string, Function>;
  let wholes = 0;
  const whole = proto.whole;
  proto.whole = function (...args: unknown[]) {
    wholes++;
    return whole.apply(this, args);
  };
  /** How many whole builds the edits and a read after each take. */
  const builds = (edits: readonly (() => unknown)[], doc: VwxDocument, layer: string): number => {
    doc.objects(layer);
    wholes = 0;
    for (const edit of edits) {
      edit();
      doc.objects(layer);
    }
    return wholes;
  };
  try {
    const t = openVwx(blankDrawing("mm"), "symbols.vwx");
    const layer = t.doc.layers()[0].id;
    const other = t.createLayer("Second", "design", 50);
    const ids = t.addObjects(layer, shapes(0, 24));
    t.addObjects(other, shapes(0, 6));
    const inst = t.createSymbol(ids.slice(0, 3), "Chair");
    t.createSymbol(ids.slice(4, 6), "Table");
    const { recs } = t.doc as unknown as Model;
    const defs = recs.filter((r) => r.type === 16);
    const names = recs.findIndex((r) => r.type === 55);
    const first = Math.min(...recs.filter((r) => r.type === 31).map((r) => r.index));
    check(defs.length >= 2 && defs.some((r) => r.index > names && r.index < first), `symbols: ${defs.length} definitions, between the name table and the layers`);
    // a light added, set and named, then the next, on one layer and the other
    let id = "";
    const place = (on: string, k: number): (() => void)[] => [
      () => {
        if (id) t.setObjectName(id, `Lamp ${k}`);
        id = t.addObject(on, { kind: "light", at: { x: 100 * k, y: 50 }, z: 2000, light: "point" });
        t.setLight(id, { brightness: 40 + k });
      },
    ];
    const took = builds([1, 2, 3, 4, 5, 6].flatMap((k) => place(k % 2 ? layer : other, k)), t.doc, layer);
    check(took === 0, `symbols: six lights added and named one after another, the index patched, not built whole (${took})`);
    check(read(t.doc) === read(openVwx(t.doc.toBytes(), "symbols-again.vwx").doc), "symbols: six lights added and named one after another: reads as the file reopened");
    // the definition changes too, with a name and an object, no read between
    const symbol = t.doc.symbolDefs().find((x) => x.name === "Chair")!;
    const table = t.doc.symbolDefs().find((x) => x.name === "Table")!;
    const renamed = builds([() => {
      t.setObjectName(id, "Last lamp");
      t.renameResource(symbol.index, "Armchair");
      id = t.addObject(layer, { kind: "locus", at: { x: 5, y: 5 } });
    }], t.doc, layer);
    check(renamed >= 1, `symbols: a definition renamed among the edits: the index built whole (${renamed})`);
    check(read(t.doc) === read(openVwx(t.doc.toBytes(), "symbols-renamed.vwx").doc), "symbols: a definition renamed among the edits: reads as the file reopened");
    check(t.doc.object(inst) !== null, "symbols: the instance is still found");
    // the definition's own geometry replaced, with a name and an object, no read between
    const redefined = builds([() => {
      t.setObjectName(id, "Mark");
      t.redefineSymbol(symbol.index, t.copySymbol(table.index));
      id = t.addObject(other, { kind: "locus", at: { x: 9, y: 9 } });
    }], t.doc, layer);
    check(redefined >= 1, `symbols: a definition redrawn among the edits: the index built whole (${redefined})`);
    check(read(t.doc) === read(openVwx(t.doc.toBytes(), "symbols-redrawn.vwx").doc), "symbols: a definition redrawn among the edits: reads as the file reopened");
    // worksheets: with none placed no object reads one, so making one or typing in it is patched, on its own and with an object
    const again = (what: string): void => check(read(t.doc) === read(openVwx(t.doc.toBytes(), "sheets.vwx").doc), `${what}: reads as the file reopened`);
    const sheetOf = (name: string) => t.createWorksheet({ name, widths: [72], rowHeight: 14, rows: [[{ value: "a" }]] });
    let sheet = 0;
    const made = builds([
      () => (sheet = sheetOf("Sheet one")),
      () => t.setWorksheetCell(sheet, 0, 0, "longer than it was"),
      () => {
        sheetOf("Sheet two");
        id = t.addObject(layer, { kind: "locus", at: { x: 7, y: 7 } });
        t.addObject(other, { kind: "locus", at: { x: 8, y: 7 } });
      },
    ], t.doc, layer);
    check(made === 0, `worksheets: two made and one typed in, none placed: the index patched, not built whole (${made})`);
    again("worksheets: two made and one typed in");
    t.undo();
    again("worksheets: undone");
    // once placed, its image draws from it
    let image = "";
    const placed = builds([() => (image = t.placeWorksheet(sheet, layer, { x: 0, y: 0 }))], t.doc, layer);
    again(`worksheets: one placed (${placed} built whole)`);
    const typed = builds([() => t.setWorksheetCell(sheet, 0, 0, "typed once placed")], t.doc, layer);
    check(typed >= 1, `worksheets: a placed one typed in: the index built whole (${typed})`);
    again("worksheets: a placed one typed in");
    const gone = builds([() => t.deleteObjects([image])], t.doc, layer);
    again(`worksheets: its image deleted (${gone} built whole)`);
  } finally {
    proto.whole = whole;
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
