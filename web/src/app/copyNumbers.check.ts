// Checks that a pasted Space and a pasted wall's doors take fresh numbers (copyNumbers.ts), not the
// copied ones'. Run from web/:
//   npx tsx src/app/copyNumbers.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { renumberCopies } from "./copyNumbers.ts";
import { buildFrom, DOOR, getterOf, withMark } from "./doorWindowDraw.ts";
import { DOOR_FIELDS } from "@rodeo.build/building/doorWindowFields";
import { addSpace } from "./space/make.ts";
import { allSpaces, F } from "@rodeo.build/vwx/space";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"));
const layer = s.createLayer("Plan", "design", 50);
const tpl = s.wallTemplates().find((t) => t.id === "plain-wall:200:2700");
if (!tpl) throw new Error("no 200 mm plain wall");
const wall = s.addWall(layer, { x: 0, y: 0 }, { x: 4000, y: 0 }, tpl.id);
const door = (x: number): string =>
  s.batch(() => {
    const values = withMark(s.doc, DOOR, {});
    const opening = buildFrom(DOOR, getterOf(DOOR, values), 200).drawn.opening;
    return s.addWallInsert(wall, DOOR, DOOR_FIELDS, values, { x, y: 0 }, opening, {});
  });
door(1000);
door(2500);
const ring = [{ x: 0, y: 1000 }, { x: 2000, y: 1000 }, { x: 2000, y: 3000 }, { x: 0, y: 3000 }];
const sp = s.batch(() => addSpace(s, { ring, layerId: layer, values: { [F.number]: "1" } }));

const marks = (): string[] =>
  s.doc.objects(layer).flatMap((o) => {
    const f = s.doc.records(o.id).find((r) => r.parametric && r.name === "Door")?.fields.find((x) => x.name === "IDLabel");
    return f ? [String(f.value)] : [];
  });
check(marks().join() === "1,2", `two new doors are marked 1 and 2 (${marks()})`);

const copies = s.batch(() => {
  const ids = s.pasteObjects(layer, s.copyObjects([wall, sp]), 0, 5000);
  renumberCopies(s, ids);
  return ids;
});
check(copies.length > 0, "the copy was made");
check(new Set(marks()).size === 4, `the copied wall's doors take new marks (${marks()})`);
const numbers = allSpaces(s.doc).map((x) => x.text(F.number));
check(numbers.length === 2 && new Set(numbers).size === 2, `the copied Space takes a new number (${numbers})`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
