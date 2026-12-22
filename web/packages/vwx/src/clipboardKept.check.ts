// Checks that a copy made in this window reads back the same without its base64 decoded again (edit.ts's copiedBytes,
// recordBytes): readClipboard and mayHold on the copy as clipboardOf made it, against the same copy read as the system
// clipboard gives it (JSON, so no kept bytes). Made-up drawings: lines, a wall, a group of lines, a symbol-free text, and
// a copy of all of them; each record's bytes, parent, class and names compared hex for hex. Run from web/:
//   npx tsx packages/vwx/src/clipboardKept.check.ts

import { createHash } from "node:crypto";
import { flatFaces } from "@rodeo.build/format";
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

// a copy too big to copy twice holds the drawing's own records: pasting it, into its drawing and another, moved, mirrored and
// recoloured after, a layer duplicated and an undo leave them as they were, and each paste is what the text of it pastes
{
  const from = openVwx(blankDrawing("mm"));
  const at = from.doc.layers()[0]!.id;
  const pts = Array.from({ length: 9 * 100_000 }, (_, i) => (i * 7919) % 10_007);
  const made = from.addMeshes(at, [flatFaces(Array.from({ length: 100_000 }, (_, i) => pts.slice(9 * i, 9 * i + 9)))]);
  from.addObject(at, { kind: "rect", x0: 0, y0: 0, x1: 900, y1: 400 });
  const digest = (d: readonly Uint8Array[]): string => {
    const h = createHash("sha1");
    for (const x of d) h.update(x);
    return h.digest("hex");
  };
  const was = [...from.records()];
  const before = digest(was);
  const copy = from.copyObjects(from.doc.objects(at).filter((o) => o.parentId === null).map((o) => o.id));
  const shared = new Set(was);
  check(made.length > 0 && readClipboard(copy, copy.drawing ?? "").filter((x) => shared.has(x.data)).length > 100_000, `a big copy holds the drawing's ${copy.records.length} records themselves`);
  // what a paste makes, but for its ids and addresses
  const madeBy = (data: ClipboardData, own: boolean): string => {
    const into = own ? from : openVwx(blankDrawing("mm"));
    const ids = into.pasteObjects(into.doc.layers()[0]!.id, data, 30, 40);
    const text = ids.map((id) => JSON.stringify(into.doc.object(id)?.bounds)).join() + digest([...into.records()].slice(-120_000).map((d) => d.subarray(0x50)));
    into.moveObjects(ids, 5, 5);
    into.setAttributes(ids, { penFore: 7 });
    into.transformObjects(ids, { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 });
    if (own) while (into.canUndo() && digest([...into.records()]) !== before) into.undo();
    return text;
  };
  const text = JSON.parse(JSON.stringify(copy)) as ClipboardData;
  check(madeBy(copy, false) === madeBy(text, false), "pasted into another drawing, it is what its text pastes");
  madeBy(copy, true);
  from.duplicateLayer(at, "Copy");
  const layers = from.doc.layers().filter((l) => l.kind === "design");
  const inside = (id: string): number => from.doc.objects(id).length;
  check(inside(layers[0]!.id) === inside(layers.find((l) => l.name === "Copy")!.id), "a layer of over 16 MB is duplicated");
  from.undo();
  check(digest(was) === before, "the drawing's records are as they were");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
