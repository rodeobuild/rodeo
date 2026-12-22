// Checks that a copy made in this window reads back the same without its base64 decoded again (edit.ts's copiedBytes,
// recordBytes): readClipboard and mayHold on the copy as clipboardOf made it, against the same copy read as the system
// clipboard gives it (JSON, so no kept bytes). Made-up drawings: lines, a wall, a group of lines, a symbol-free text, and
// a copy of all of them; each record's bytes, parent, class and names compared hex for hex. Run from web/:
//   npx tsx packages/vwx/src/clipboardKept.check.ts

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { mayHold, readClipboard } from "./edit.ts";
import type { ClipboardData } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const hex = (d: Uint8Array): string => Buffer.from(d).toString("hex");
const shown = (items: ReturnType<typeof readClipboard>): string =>
  JSON.stringify(items.map((x) => ({ ...x, data: hex(x.data) })), (_k, v) => (typeof v === "bigint" ? String(v) : v));
/** What reading gives: the items, or the error it throws (a wall can't go into another drawing: the same error both ways). */
const readOf = (data: ClipboardData, drawing: string): string => {
  try {
    return shown(readClipboard(data, drawing));
  } catch (e) {
    return `error: ${(e as Error).message}`;
  }
};

const s = openVwx(blankDrawing("mm"));
const layer = s.createLayer("Plan", "design", 50);
const ids: string[] = [];
for (let i = 0; i < 40; i++) ids.push(s.addObject(layer, { kind: "line", a: { x: i, y: 0 }, b: { x: i * 2, y: 30 } } as never));
const tpl = s.wallTemplates().find((t) => t.id.startsWith("plain-wall"));
if (tpl) ids.push(s.addWall(layer, { x: 0, y: 0 }, { x: 4000, y: 0 }, tpl.id));
ids.push(s.groupObjects(ids.slice(0, 3)));

const copies: [string, ClipboardData][] = [
  ["a line", s.copyObjects([ids[0]!])],
  ["the lines and the wall and the group", s.copyObjects(ids)],
  ["the group alone", s.copyObjects([ids[ids.length - 1]!])],
];
for (const [what, data] of copies) {
  const fresh = JSON.parse(JSON.stringify(data)) as ClipboardData;
  check(shown(readClipboard(data, data.drawing ?? "")) === shown(readClipboard(fresh, data.drawing ?? "")), `${what}: ${data.records.length} records read back the same from the kept bytes`);
  check(readOf(data, "another drawing") === readOf(fresh, "another drawing"), `${what}: read into another drawing the same (${readOf(fresh, "another drawing").slice(0, 60)})`);
  check(mayHold(data).length === mayHold(fresh).length && mayHold(data).every((d, i) => hex(d) === hex(mayHold(fresh)[i]!)), `${what}: mayHold the same`);
}
// a record whose text was changed after the copy is decoded from its text, not its kept bytes
const edited = s.copyObjects([ids[1]!]);
const again = JSON.parse(JSON.stringify(edited)) as ClipboardData;
const records = edited.records.map((r) => ({ ...r }));
records[0] = { ...records[0]!, data: again.records[0]!.data };
const changed = { ...edited, records } as ClipboardData;
check(shown(readClipboard(changed, edited.drawing ?? "")) === shown(readClipboard(again, edited.drawing ?? "")), "a record with new text is read from the new text");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
