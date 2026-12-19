// Checks the document revision (VwxDocument.revision, model.ts) under Node. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/revisionCounter.check.ts
// The revision goes up on every change that can alter what objects() or an object's fields read, and reads never
// change it. A made-up drawing (blank, no file) gets objects on two layers, a class, a sheet with a viewport, and a
// symbol; each kind of edit must move the revision, and each kind of read must leave it where it was.

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { NewShape, VwxDocument } from "./types.ts";

let count = 0;
let failures = 0;
function check(ok: boolean, what: string): void {
  count++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const shapes = (dx: number, n: number): NewShape[] =>
  Array.from({ length: n }, (_, i): NewShape => {
    const x = dx + 40 * i;
    return { kind: "rect", x0: x, y0: 0, x1: x + 30, y1: 20 };
  });

const s = openVwx(blankDrawing("mm"), "revision-check.vwx");
const doc: VwxDocument = s.doc;
check(typeof doc.revision() === "number" && doc.revision() >= 0, "revision is a number");

/** Runs an edit: the revision must go up. */
function edit(what: string, fn: () => void): void {
  const before = doc.revision();
  fn();
  const after = doc.revision();
  check(after > before, `${what}: revision goes up (${before} -> ${after})`);
}

/** Runs a read of everything a search calls: the revision must stay where it was. */
function read(what: string, fn: () => void): void {
  const before = doc.revision();
  fn();
  check(doc.revision() === before, `${what}: revision stays (${before})`);
}

function readAll(): void {
  for (const l of doc.layers()) {
    doc.objects(l.id);
    for (const o of doc.objects(l.id)) doc.object(o.id);
  }
  doc.layers();
  doc.classes();
  doc.layerIds?.();
  doc.classRefs?.();
  doc.symbolDefs();
  doc.lineTypes();
  doc.colors();
  doc.fonts();
}

// the starting drawing: two layers, a class
const a = doc.layers()[0].id;
const b = s.createLayer("Second", "design", 50);
const cls = s.createClass("Revision check");
readAll();
let first: string[] = [];
edit("add objects (the first six)", () => {
  first = s.addObjects(a, shapes(0, 6));
});
edit("add objects on the second layer", () => {
  s.addObjects(b, shapes(0, 3));
});
readAll();

// reads leave it alone
read("reads of objects, object, layers, classes and symbols", readAll);
read("object lookups by id", () => {
  for (const id of first) doc.object(id);
  doc.object("no-such-object");
});
read("a search over the names", () => {
  doc.objects(a).filter((o) => o.name === "nothing here");
});

// edits
edit("add objects", () => {
  s.addObjects(a, shapes(400, 2));
});
edit("move an object", () => s.moveObjects([first[0]], 10, 10));
edit("change a field (the class)", () => s.setObjectClass([first[1]], cls));
edit("rename an object (a new name)", () => s.setObjectName(first[2], "Renamed check"));
check(doc.object(first[2])?.name === "Renamed check", "the renamed object reads its new name");
edit("rename again (an object that has a name)", () => s.setObjectName(first[2], "Renamed again"));
check(doc.object(first[2])?.name === "Renamed again", "the renamed object reads its second name");
edit("delete an object", () => s.deleteObjects([first[3]]));
check(doc.object(first[3]) === null, "the deleted object no longer reads");
readAll();

// undo and redo
const beforeUndo = doc.revision();
s.undo();
check(doc.revision() > beforeUndo, `undo: revision goes up (${beforeUndo} -> ${doc.revision()})`);
check(doc.object(first[3]) !== null, "undo brings the deleted object back");
const beforeRedo = doc.revision();
s.redo();
check(doc.revision() > beforeRedo, `redo: revision goes up (${beforeRedo} -> ${doc.revision()})`);
check(doc.object(first[3]) === null, "redo deletes it again");
read("reads after undo and redo", readAll);

// layer and class changes
edit("hide a layer", () => s.setLayerVisibility(b, "hidden"));
edit("rename a layer", () => s.renameLayer(b, "Second renamed"));
edit("hide a class", () => s.setClassVisibility(cls, "hidden"));
edit("rename a class", () => s.renameClass(cls, "Revision check renamed"));
readAll();

// a symbol opened and closed for editing
const sym = s.createSymbol([first[4], first[5]], "Revision symbol", { x: 0, y: 0 });
check(typeof sym === "string", "a symbol is made");
const def = doc.symbolDefs().find((d) => d.name === "Revision symbol");
check(def !== undefined, "the symbol is listed");
if (def) {
  read("a symbol's shapes read without opening it", () => doc.symbolShapes(def.index));
  edit("open a symbol for editing", () => {
    const id = doc.openSymbol(def.index);
    check(id !== null, "the open symbol has an id");
  });
  read("reads while a symbol is open", readAll);
  edit("close the symbol", () => {
    doc.openSymbol(null);
  });
  read("a close that changes nothing", () => {
    doc.openSymbol(null);
  });
}

// viewport annotations opened and closed
const sheet = s.createLayer("Sheet", "sheet");
const vp = s.createViewport(sheet, {
  scale: 48,
  box: { x0: 0, y0: 0, x1: 200, y1: 150 },
  at: { x: 0, y: 0 },
  layers: [{ id: a, visibility: "visible" }],
  classes: [],
});
readAll();
edit("open viewport annotations", () => {
  const id = doc.openAnnotations(vp);
  check(id !== null, "the open annotations have an id");
});
read("reads while annotations are open", readAll);
edit("close the annotations", () => {
  doc.openAnnotations(null);
});

// the drawing's layers and objects the way a search reads them, at the end
read("final reads", readAll);

console.log(failures === 0 ? `all ${count} checks pass` : `${failures} of ${count} checks FAILED`);
process.exit(failures === 0 ? 0 : 1);
