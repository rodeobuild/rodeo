// Checks that objects pasted from one open drawing into another keep their class: the classes the
// target lacks are made, in the same undo step, and the objects land where they were pasted.
// Run from web/: npx tsx packages/vwx/src/pasteClasses.check.ts
// Two blank drawings stand for the two tabs; nothing is drawn.

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { EditSession } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const open = (name: string): EditSession => openVwx(blankDrawing("mm"), name);
const designLayer = (s: EditSession): string => s.doc.layers().find((l) => l.kind === "design")!.id;
const classNames = (s: EditSession): string[] => s.doc.classes().map((c) => c.name);
const hasClass = (s: EditSession, name: string): boolean => classNames(s).includes(name);
const rect = (x: number) => ({ kind: "rect" as const, x0: x, y0: 0, x1: x + 1000, y1: 500 });

// 1. an object in a class the target lacks
{
  const a = open("A.vwx");
  const b = open("B.vwx");
  const la = designLayer(a);
  const lb = designLayer(b);
  const walls = a.createClass("Walls-Exterior");
  const id = a.addObject(la, rect(0), walls);
  const before = classNames(b).length;
  const pasted = b.pasteObjects(lb, a.copyObjects([id]));
  const got = b.doc.object(pasted[0]);
  check(pasted.length === 1, "1: one object pasted");
  check(hasClass(b, "Walls-Exterior"), "1: the class is made in the target");
  check(got?.className === "Walls-Exterior", `1: the copy is in it (${got?.className})`);
  check(got?.layerId === lb, "1: the copy is on the layer it was pasted on");
  check(b.doc.objects(lb).length === 1, "1: the layer holds just the copy");
  b.undo();
  check(classNames(b).length === before && !hasClass(b, "Walls-Exterior") && b.doc.objects(lb).length === 0, "1: one undo takes away the copy and the class");
  b.redo();
  check(hasClass(b, "Walls-Exterior") && b.doc.objects(lb).length === 1, "1: redo brings both back");
  // the file saved and read again
  const again = openVwx(b.doc.toBytes(), "B-saved.vwx");
  const objs = again.doc.objects(lb);
  check(objs.length === 1 && again.doc.object(objs[0].id)?.className === "Walls-Exterior", "1: saved and reopened, the copy is still in its class");
}

// 2. a group whose parts are in classes the target lacks, pasted on the second of two layers
{
  const a = open("A.vwx");
  const b = open("B.vwx");
  const la = designLayer(a);
  const chairs = a.createClass("Furniture-Chairs");
  const tables = a.createClass("Furniture-Tables");
  const g = a.groupObjects([a.addObject(la, rect(0), chairs), a.addObject(la, rect(2000), tables)]);
  const first = designLayer(b);
  const second = b.createLayer("Furniture", "design");
  const pasted = b.pasteObjects(second, a.copyObjects([g]), 100, 0);
  const parts = b.doc.objects(second).filter((o) => o.parentId === pasted[0]);
  check(hasClass(b, "Furniture-Chairs") && hasClass(b, "Furniture-Tables"), "2: both parts' classes are made");
  check(parts.map((o) => b.doc.object(o.id)?.className).sort().join() === "Furniture-Chairs,Furniture-Tables", "2: each part is in its class");
  check(b.doc.object(pasted[0])?.layerId === second && b.doc.objects(first).length === 0, "2: the group lands on the layer it was pasted on, the other layer is untouched");
}

// 3. a class name the target gives a layer: the paste goes through, the object goes in None
{
  const a = open("A.vwx");
  const b = open("B.vwx");
  const clash = a.createClass("Clash");
  const id = a.addObject(designLayer(a), rect(0), clash);
  b.createLayer("Clash", "design");
  let pasted: string[] = [];
  let error = "";
  try {
    pasted = b.pasteObjects(designLayer(b), a.copyObjects([id]));
  } catch (err) {
    error = String(err);
  }
  check(!error && pasted.length === 1, `3: the paste goes through (${error || "no error"})`);
  check(b.doc.object(pasted[0])?.className === "None", `3: the object is in None (${b.doc.object(pasted[0])?.className})`);
}

// 4. a paste within one drawing makes no classes
{
  const a = open("A.vwx");
  const la = designLayer(a);
  const id = a.addObject(la, rect(0), a.createClass("Mine"));
  const before = classNames(a).length;
  const pasted = a.pasteObjects(la, a.copyObjects([id]), 0, 1000);
  check(classNames(a).length === before && a.doc.object(pasted[0])?.className === "Mine", "4: within a drawing, no class is made and the copy keeps its class");
}

// 5. a symbol brought over whose parts are in a class the target lacks
{
  const a = open("A.vwx");
  const b = open("B.vwx");
  const id = a.addObject(designLayer(a), rect(0), a.createClass("Symbol Parts"));
  a.createSymbol([id], "Box");
  const index = a.doc.symbolDefs().find((x) => x.name === "Box")!.index;
  const made = b.importSymbol("Box", a.copySymbol(index));
  check(hasClass(b, "Symbol Parts"), "5: importing the symbol makes its parts' class");
  check(b.doc.symbolDefs().some((x) => x.index === made && x.name === "Box"), "5: the symbol is there");
  b.undo();
  check(!hasClass(b, "Symbol Parts") && !b.doc.symbolDefs().some((x) => x.name === "Box"), "5: one undo takes away the symbol and the class");
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
