// Checks the save formats (saveFormats.ts): a name's format, the format Save As starts on, the name in
// another format, the order a save dialog offers, and that every format Rodeo writes has a writer
// (WRITERS, which App.writeDrawingAs switches on). No DOM, so it runs under Node.
// Run from web/: npx tsx src/app/saveFormats.check.ts

import assert from "node:assert/strict";
import { baseOf, defaultSaveFormat, nameIn, RODEO_FORMAT, SAVE_FORMATS, saveFormatOf, saveFormatsFrom, TEMPLATE_FORMAT, WRITERS } from "./saveFormats.ts";

let checks = 0;
function check(label: string, fn: () => void): void {
  fn();
  checks++;
  void label;
}

const id = (f: { id: string } | null): string | null => (f ? f.id : null);

check("saveFormatOf: a drawing's own format by its extension", () => {
  assert.equal(id(saveFormatOf("house.vwx")), "vwx");
  assert.equal(saveFormatOf("house.vwx"), SAVE_FORMATS.find((f) => f.id === "vwx"));
  assert.equal(saveFormatOf("house.rodeo"), RODEO_FORMAT);
  assert.equal(id(saveFormatOf("UNTITLED 2.RODEO")), "rodeo");
  assert.equal(id(saveFormatOf("house.3dm")), "3dm");
  assert.equal(id(saveFormatOf("HOUSE.3DM")), "3dm");
  assert.equal(id(saveFormatOf("plan.step")), "step");
  assert.equal(id(saveFormatOf("plan.stp")), "step");
});

check("a page or a picture of the drawing is a copy; every other format can be the drawing's own", () => {
  assert.deepEqual(SAVE_FORMATS.filter((f) => f.page).map((f) => f.id).sort(), ["emf", "eps", "pdf", "svg"]);
  assert.equal(TEMPLATE_FORMAT.page, false);
});

check("saveFormatOf: a template is .sta, a vwx format", () => {
  assert.equal(saveFormatOf("house.sta"), TEMPLATE_FORMAT);
  assert.equal(TEMPLATE_FORMAT.id, "vwx");
});

check("saveFormatOf: null for a name Rodeo doesn't write", () => {
  assert.equal(saveFormatOf("notes.txt"), null);
  assert.equal(saveFormatOf("plan.dwg"), null);
  assert.equal(saveFormatOf("house"), null);
  assert.equal(saveFormatOf(".vwx"), null);
});

check("defaultSaveFormat: own format, else Rodeo's file (never Vectorworks)", () => {
  assert.equal(defaultSaveFormat("house.3dm").id, "3dm");
  assert.equal(defaultSaveFormat("plan.dwg").id, "rodeo");
  assert.equal(defaultSaveFormat("notes.txt").id, "rodeo");
  assert.equal(defaultSaveFormat("house").id, "rodeo");
  assert.equal(defaultSaveFormat("Untitled 1.rodeo").id, "rodeo");
});

check("nameIn: the extension is replaced, or added to a name with another one", () => {
  const dxf = SAVE_FORMATS.find((f) => f.id === "dxf")!;
  const step = SAVE_FORMATS.find((f) => f.id === "step")!;
  const vwx = SAVE_FORMATS.find((f) => f.id === "vwx")!;
  assert.equal(nameIn("house.3dm", dxf), "house.dxf");
  assert.equal(nameIn("x.step", step), "x.step");
  assert.equal(nameIn("my.house", dxf), "my.house.dxf");
  assert.equal(nameIn("", vwx), "Drawing.vwx");
  assert.equal(nameIn("house.vwx", TEMPLATE_FORMAT), "house.sta");
});

check("baseOf: strips an extension Rodeo reads or writes only", () => {
  assert.equal(baseOf("house.3dm"), "house");
  assert.equal(baseOf("Untitled 1.rodeo"), "Untitled 1");
  assert.equal(baseOf("house.vwx"), "house");
  assert.equal(baseOf("my.house"), "my.house");
  assert.equal(baseOf("Untitled"), "Untitled");
});

check("saveFormatsFrom: the drawing's own first, then Rodeo, then table order, template last", () => {
  const dxf = SAVE_FORMATS.find((f) => f.id === "dxf")!;
  const list = saveFormatsFrom(dxf);
  assert.equal(list[0], dxf);
  assert.equal(list[1], RODEO_FORMAT);
  assert.equal(list[list.length - 1], TEMPLATE_FORMAT);
  assert.equal(list.length, SAVE_FORMATS.length + 1);
  assert.equal(new Set(list).size, list.length, "no format offered twice");
  assert.deepEqual(
    list.slice(2, -1).map((f) => f.id),
    SAVE_FORMATS.filter((f) => f !== dxf && f !== RODEO_FORMAT).map((f) => f.id),
  );
});

check("saveFormatsFrom(Rodeo): Rodeo once, first", () => {
  const list = saveFormatsFrom(RODEO_FORMAT);
  assert.equal(list[0], RODEO_FORMAT);
  assert.equal(list.filter((f) => f === RODEO_FORMAT).length, 1);
  assert.equal(list[list.length - 1], TEMPLATE_FORMAT);
  assert.equal(list.length, SAVE_FORMATS.length + 1);
});

check("saveFormatsFrom(template): the template first, Rodeo second, no second template", () => {
  const list = saveFormatsFrom(TEMPLATE_FORMAT);
  assert.equal(list[0], TEMPLATE_FORMAT);
  assert.equal(list[1], RODEO_FORMAT);
  assert.equal(list.length, SAVE_FORMATS.length + 1);
  assert.equal(list.filter((f) => f === TEMPLATE_FORMAT).length, 1);
});

check("every format Rodeo writes has a writer, and no writer is for nothing", () => {
  const formats = SAVE_FORMATS.map((f) => f.id).sort();
  assert.deepEqual([...WRITERS].sort(), formats);
  assert.equal(new Set(WRITERS).size, WRITERS.length, "no id listed twice");
});

console.log(`saveFormats.check: ${checks} checks passed`);
