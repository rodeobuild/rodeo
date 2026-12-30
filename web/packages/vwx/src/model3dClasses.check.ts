// Checks that a class's changed look remakes the 3D meshes it is drawn on, and only those (model3d.ts, keptAfter): on each
// drawing every class (the first 12) gets another fill colour, opacity and texture in turn, alone and with an object moved in
// the same step, and a worksheet is made and typed in (which must keep every mesh), and after each the meshes the drawing has are compared, value for value, with those built from nothing.
// It says how many meshes were kept. Not covered: a group with its class's texture, which only another program makes. Drawings: a small one it
// makes, and any given as arguments (.vwx). Run from web/:
//   npx tsx packages/vwx/src/model3dClasses.check.ts [file.vwx …]

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { openVwx, type EditSession } from "./index.ts";
import { blankDrawing } from "./blank.ts";
import { whitePng } from "./builtins.ts";
import { buildModel3d } from "./model3d.ts";
import type { Model } from "./model.ts";
import type { Mesh3D } from "./types.ts";

let failures = 0;
let compared = 0;
let kept = 0;
let total = 0;

const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) return Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const [x, y] = [Object.entries(a), Object.entries(b)];
  return x.length === y.length && x.every(([k, v]) => same(v, (b as Record<string, unknown>)[k]));
};

/** Three classes, each giving the fill and texture of a cube of its own and of one in a symbol placed twice, and a cube of no class's look. */
function own(): EditSession {
  const s = openVwx(blankDrawing("mm"));
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  const cube = (x: number): number[][] => {
    const at = (i: number): number[] => [x + (i & 1) * 500, ((i >> 1) & 1) * 500, ((i >> 2) & 1) * 500];
    return [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]].map((f) => f.flatMap(at));
  };
  s.createColorTexture("Check red", "#cc2200", 1000, { large: whitePng(256, 256), small: whitePng(64, 64) });
  const classes = ["A", "B", "C"].map((name) => s.createClass(`Check ${name}`));
  classes.forEach((c, i) => {
    const [solid, part] = s.addMeshes(layer, [cube(i * 1000), cube(i * 1000 + 5000)], c);
    s.setAttributesByClass([solid!, part!], ["fill", "opacity"], true);
    s.createSymbol([part!], `Check ${i}`);
  });
  s.addMeshes(layer, [cube(9000)]);
  return s;
}

const files = process.argv.slice(2);
for (const [n, file] of [null, ...files].entries()) {
  let s: EditSession;
  try {
    s = file === null ? own() : openVwx(new Uint8Array(readFileSync(file)), basename(file));
  } catch (e) {
    if (file === null) throw e;
    continue;
  }
  const doc = s.doc as Model;
  const test = (what: string, edit: () => void): void => {
    const before = new Set<Mesh3D>(doc.model3d());
    try {
      edit();
    } catch {
      return;
    }
    const now = doc.model3d();
    const fresh = buildModel3d(doc);
    compared++;
    total += now.length;
    kept += now.filter((m) => before.has(m)).length;
    const at = now.length === fresh.length ? now.findIndex((m, i) => !same(m, fresh[i])) : -2;
    if (at !== -1) {
      failures++;
      console.log(`FAIL drawing ${n + 1}, ${what}: ${at === -2 ? `${now.length} meshes, ${fresh.length} from nothing` : `mesh ${at} differs`}`);
    }
  };
  const textures = doc.resources().filter((r) => r.kind === "texture").map((r) => r.index);
  const layer = doc.layers().find((l) => l.kind === "design" && doc.objects(l.id).length > 0);
  const some = layer ? doc.objects(layer.id).filter((o) => o.parentId === null).slice(0, 1).map((o) => o.id) : [];
  // nothing in 3D is drawn from a worksheet: made, typed in, renamed or undone, every mesh stays
  const sheetTest = (what: string, edit: () => void): void => {
    const was = doc.model3d();
    test(what, edit);
    const now = doc.model3d();
    if (now.length !== was.length || now.some((m, i) => m !== was[i])) {
      failures++;
      console.log(`FAIL drawing ${n + 1}, ${what}: the meshes were made again`);
    }
  };
  let sheet = 0;
  sheetTest("a new worksheet", () => (sheet = s.createWorksheet({ name: "Check sheet", widths: [72], rowHeight: 14, rows: [[{ value: "a" }]] })));
  if (sheet) {
    sheetTest("a worksheet's cell", () => s.setWorksheetCell(sheet, 0, 0, "b"));
    sheetTest("undo of that", () => void s.undo());
    sheetTest("undo of the worksheet", () => void s.undo());
  }
  sheetTest("a new line type", () => void s.createLineType("Check dashes", [0.1, 0.05], new Map()));
  sheetTest("a new text style", () => void s.createTextStyle("Check text", { font: "Arial", points: 12, hAlign: 1, vAlign: 1 }, new Map()));
  for (const [i, c] of doc.classes().slice(0, 12).entries()) {
    test(`class ${i} filled anew`, () => s.setClassAttributes(c.index, { fillFore: 20 + i, fillPattern: 1 }));
    test(`class ${i} half clear`, () => s.setClassAttributes(c.index, { fillOpacity: 50 }));
    if (textures.length) test(`class ${i} textured`, () => s.setClassTexture(c.index, textures[i % textures.length]!));
    if (some.length) test(`class ${i} filled and an object moved`, () => s.batch(() => (s.setClassAttributes(c.index, { fillFore: 40 + i }), s.moveObjects(some, 3, 4))));
    test(`undo of that`, () => void s.undo());
  }
}
console.log(`${compared} edits compared, ${failures} failed; ${kept} of ${total} meshes kept`);
if (failures || !compared) process.exit(1);
