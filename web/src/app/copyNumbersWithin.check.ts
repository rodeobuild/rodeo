// Checks that withinOf (copyNumbers.ts), which walks each layer once per growth of the copied set, gives the same ids in
// the same order as the walk it replaced: that walk scanned the layer again for every id. Made-up drawings: 400 lines on
// one layer in groups of three (some groups inside groups), groups on a second layer, ids in several orders, and a
// child whose parent sits on the other layer. Run from web/:
//   npx tsx src/app/copyNumbersWithin.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { EditSession } from "@rodeo.build/vwx";
import { withinOf } from "./copyNumbers.ts";

/** The walk withinOf was before: each id's layer scanned to its end, again and again while it grows. */
function withinOfWas(s: EditSession, ids: readonly string[]): string[] {
  const out = new Set(ids);
  for (const id of ids) {
    const layerId = s.doc.object(id)?.layerId;
    if (!layerId) continue;
    const all = s.doc.objects(layerId);
    for (let grew = true; grew; ) {
      grew = false;
      for (const o of all) if (o.parentId && out.has(o.parentId) && !out.has(o.id)) (out.add(o.id), (grew = true));
    }
  }
  return [...out];
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"));
const a = s.createLayer("A", "design", 50);
const b = s.createLayer("B", "design", 50);
const lines: string[] = [];
for (let i = 0; i < 400; i++) lines.push(s.addObject(a, { kind: "line", a: { x: i, y: 0 }, b: { x: i, y: 10 } } as never));
const groups: string[] = [];
for (let i = 0; i + 2 < lines.length; i += 3) groups.push(s.groupObjects(lines.slice(i, i + 3)));
// groups of groups
for (let i = 0; i + 2 < groups.length; i += 3) s.groupObjects(groups.slice(i, i + 3));
const other: string[] = [];
for (let i = 0; i < 30; i++) other.push(s.addObject(b, { kind: "line", a: { x: i, y: 0 }, b: { x: i, y: 5 } } as never));
const otherGroup = s.groupObjects(other.slice(0, 3));

const all = (layer: string): string[] => s.doc.objects(layer).map((o) => o.id);
const orders: [string, string[]][] = [
  ["the first layer's objects in order", all(a)],
  ["the first layer's objects reversed", [...all(a)].reverse()],
  ["one line of each group", lines.filter((_, i) => i % 3 === 0)],
  ["the top groups only", groups.filter((_, i) => i % 3 === 0)],
  ["both layers, interleaved", all(a).flatMap((id, i) => (i < all(b).length ? [id, all(b)[i]!] : [id]))],
  ["a group on the second layer and a line of the first", [otherGroup, lines[5]!]],
  ["a line alone, then its group", [lines[7]!, groups[2]!]],
];
for (const [what, ids] of orders) {
  const got = withinOf(s, ids);
  const was = withinOfWas(s, ids);
  check(got.length === was.length && got.every((id, i) => id === was[i]), `${what}: ${got.length} ids, the same ids in the same order as before`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
