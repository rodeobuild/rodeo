// Checks what an object keeps when an edit gives it a new shape (replaceObjects: Trim, Split, Fillet, Offset, Reshape's vertex
// types, Add Surface): the first shape is the same object, so it has its id, name, data records, drop shadow and line markers;
// the other pieces have its class and attributes only. Run from web/:
//   node_modules/.bin/tsx packages/vwx/src/replaceKeeps.check.ts

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { NewShape } from "./types.ts";

let failures = 0;
function same(got: unknown, want: unknown, what: string): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "check.vwx");
const layer = s.doc.layers()[0]!.id;
const format = s.createRecordFormat("Plot", [{ name: "Owner", kind: "text", value: "" }]);
const line = (a: number, b: number): NewShape => ({ kind: "line", a: { x: a, y: 0 }, b: { x: b, y: 0 } });
const path = (kind: "corner" | "arc"): NewShape => ({
  kind: "polyline",
  points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
  closed: false,
  vertices: ["corner", kind, "corner"],
  radii: [0, kind === "arc" ? 10 : 0, 0],
});

function make(shape: NewShape, name: string): string {
  const id = s.addObject(layer, shape);
  s.setObjectName(id, name);
  s.attachRecord([id], format);
  s.setRecordField(id, format, "Owner", name);
  s.setDropShadow([id], { offset: 0.1, angle: -45, blur: 0.05, color: 0, opacity: 50 });
  return id;
}
function has(id: string): unknown[] {
  const o = s.doc.object(id);
  return [o?.name ?? "", s.doc.records(id).flatMap((r) => r.fields.map((f) => f.value)), o?.shadow !== undefined];
}

const one = make(path("corner"), "Path");
same(has(one), ["Path", ["Path"], true], "a polyline with a name, a record and a shadow");
same(s.replaceObjects([one], [path("arc")]), [one], "reshaped, it is the same object");
same(has(one), ["Path", ["Path"], true], "with its name, its record's value and its shadow");
s.undo();
same(has(one), ["Path", ["Path"], true], "and undone, it has them still");

const two = make(line(0, 100), "Line");
const pieces = s.replaceObjects([two], [line(0, 40), line(60, 100)]);
same(pieces[0], two, "split, the first piece is the same object");
same(has(two), ["Line", ["Line"], true], "with what it had");
same(has(pieces[1]!), ["", [], false], "and the second has none of it");

const a = make(line(0, 10), "A");
const b = make(line(10, 20), "B");
same(s.replaceObjects([a, b], [line(0, 20)]), [a], "two made one are the first of them");
same(has(a), ["A", ["A"], true], "with its data");

const again = openVwx(s.doc.toBytes(), "check.vwx");
same(again.doc.object(a)?.name, "A", "a saved drawing opens with the name");
same(again.doc.records(a).length, 1, "and the record");

console.log(failures ? `${failures} failed` : "all pass");
process.exit(failures ? 1 : 0);
