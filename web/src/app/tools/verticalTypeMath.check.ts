// node check: npx tsx src/app/tools/verticalTypeMath.check.ts
import assert from "node:assert/strict";
import { columnsOf, columnX, fieldsOf, nameOf, specOf, textOfColumn, vAlignCode, worldOfPoints, type VerticalTypeSpec } from "./verticalTypeMath.ts";
import { lineStep } from "../raster/typeMaskLayout.ts";

// "ROD" Enter "EO": two columns, the second typed after the first
assert.deepEqual(columnsOf("ROD\nEO"), [["R", "O", "D"], ["E", "O"]]);
// a Windows line end and an empty line (an empty column, which keeps its place)
assert.deepEqual(columnsOf("A\r\n\nB"), [["A"], [], ["B"]]);
assert.deepEqual(columnsOf(""), [[]]);

// one character a line
assert.equal(textOfColumn(["R", "O", "D"]), "R\nO\nD");

// columns run to the left, a line step apart
const spec: VerticalTypeSpec = { text: "ROD\nEO", x: 100, y: 50, size: 12, font: "Georgia", align: "centre", colour: "#ff0000" };
assert.equal(columnX(spec, 0, 12), 100);
assert.ok(Math.abs(columnX(spec, 1, 12) - (100 - lineStep(12))) < 1e-9);

// Top, Centre and Bottom are Rodeo's vertical alignments 1, 3 and 5
assert.equal(vAlignCode("top"), 1);
assert.equal(vAlignCode("centre"), 3);
assert.equal(vAlignCode("bottom"), 5);

// the record keeps the typed text and the place and settings, and reads back to the same spec
const back = specOf(Object.entries(fieldsOf(spec)).map(([name, value]) => ({ name, value })));
assert.deepEqual(back, spec);
// a record that isn't ours, or with the wrong kinds, reads as nothing
assert.equal(specOf([{ name: "Text", value: 3 }]), null);
// unknown settings fall back to the defaults
const plain = specOf([
  { name: "Text", value: "A" },
  { name: "X", value: 0 },
  { name: "Y", value: 0 },
  { name: "Size", value: 9 },
  { name: "Align", value: "weird" },
  { name: "Color", value: "red" },
  { name: "Font", value: "" },
]);
assert.deepEqual(plain, { text: "A", x: 0, y: 0, size: 9, font: "Arial", align: "top", colour: "#000000" });
// points on paper become drawing units at the layer's scale: 72 pt is 25.4 mm, at 1:48 that is 1219.2
assert.ok(Math.abs(worldOfPoints(72, 1) - 25.4) < 1e-9);
assert.ok(Math.abs(worldOfPoints(72, 48) - 1219.2) < 1e-9);
assert.ok(Math.abs(worldOfPoints(12, 0) - worldOfPoints(12, 1)) < 1e-12, "no scale means 1");
// the group's name: the lines joined with a space, empty lines left out, cut to 30 characters
assert.equal(nameOf("ROD\nEO"), "ROD EO");
assert.equal(nameOf("  A  \n\n B \r\n"), "A B");
assert.equal(nameOf("abcdefghijklmnopqrstuvwxyz0123456789"), "abcdefghijklmnopqrstuvwxyz0123");
assert.equal(nameOf("x".repeat(29) + "  y").length <= 30, true);
console.log("ok verticalTypeMath");
