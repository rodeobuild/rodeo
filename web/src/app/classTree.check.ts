// Node check of the class hierarchy (classTree.ts) and the row picks (rowSelection.ts).
// Run from web/: npx tsx src/app/classTree.check.ts

import assert from "node:assert/strict";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { classMenuItems, classRows, freeClassName, rollupVisibility, splitClassName } from "./classTree.ts";
import { clickPicks, contextPicks, rowsActedOn, samePicks } from "./rowSelection.ts";

// names split on hyphens, up to four levels; a fifth hyphen stays in the last level
assert.deepEqual(splitClassName("Architecture-Walls-Exterior"), ["Architecture", "Walls", "Exterior"]);
assert.deepEqual(splitClassName("A-B-C-D"), ["A", "B", "C", "D"]);
assert.deepEqual(splitClassName("A-B-C-D-E-F"), ["A", "B", "C", "D-E-F"]);
assert.deepEqual(splitClassName("Walls"), ["Walls"]);
assert.deepEqual(splitClassName("None"), ["None"]);
assert.deepEqual(splitClassName("Site - Plants"), ["Site", "Plants"]);
// an empty part is no level: the name stays whole
assert.deepEqual(splitClassName("A--B"), ["A--B"]);
assert.deepEqual(splitClassName("A-"), ["A-"]);
assert.deepEqual(splitClassName("-A"), ["-A"]);

const list = [
  { index: 1, name: "Architecture-Walls-Exterior" },
  { index: 2, name: "Architecture-Walls-Interior" },
  { index: 3, name: "Architecture-Doors" },
  { index: 4, name: "Site-Plants" },
  { index: 5, name: "None" },
  { index: 6, name: "Architecture-Walls" },
];

// flat: each class a row of its whole name, in the order given
{
  const rows = classRows(list, { tree: false, collapsed: new Set() });
  assert.deepEqual(rows.map((r) => r.label), list.map((c) => c.name));
  assert.ok(rows.every((r) => r.depth === 0 && !r.hasChildren));
}

// tree: folders in the order their first class appears; a class's own row under its folders
{
  const rows = classRows(list, { tree: true, collapsed: new Set() });
  assert.deepEqual(
    rows.map((r) => `${r.depth}:${r.label}:${r.index ?? "-"}`),
    [
      "0:Architecture:-",
      "1:Walls:6",
      "2:Exterior:1",
      "2:Interior:2",
      "1:Doors:3",
      "0:Site:-",
      "1:Plants:4",
      "0:None:5",
    ],
  );
  const arch = rows[0];
  assert.deepEqual([...arch.below].sort(), [1, 2, 3, 6]);
  assert.equal(arch.hasChildren, true);
  assert.equal(rows[1].hasChildren, true, "a class with levels under it has a disclosure");
  assert.equal(rows[2].hasChildren, false);
}

// collapsing a folder hides what is under it, and keeps the folder's own row
{
  const rows = classRows(list, { tree: true, collapsed: new Set(rowKey(list, "Architecture")) });
  assert.deepEqual(rows.map((r) => r.label), ["Architecture", "Site", "Plants", "None"]);
  assert.equal(rows[0].expanded, false);
}

// a class that sits under a parent class keeps its own row and the children below it
{
  const rows = classRows([{ index: 9, name: "Walls" }, { index: 10, name: "Walls-Glass" }], { tree: true, collapsed: new Set() });
  assert.deepEqual(rows.map((r) => `${r.depth}:${r.label}:${r.index}`), ["0:Walls:9", "1:Glass:10"]);
  assert.deepEqual(rows[0].below, [9, 10]);
}

// two names that differ only in spacing keep a row each
{
  const rows = classRows([{ index: 1, name: "A-B" }, { index: 2, name: "A - B" }], { tree: true, collapsed: new Set() });
  assert.deepEqual(rows.map((r) => `${r.depth}:${r.label}:${r.index}`), ["0:A:null", "1:B:1", "1:B:2"]);
}

// every class in the list is in some row (none lost to a folder)
{
  const rows = classRows(list, { tree: true, collapsed: new Set() });
  const shown = rows.flatMap((r) => (r.index === null ? [] : [r.index])).sort((a, b) => a - b);
  assert.deepEqual(shown, [1, 2, 3, 4, 5, 6]);
}

// folder and parent visibility: the common state, or null (mixed)
assert.equal(rollupVisibility(["visible", "visible"]), "visible");
assert.equal(rollupVisibility(["hidden", "hidden", "hidden"]), "hidden");
assert.equal(rollupVisibility(["visible", "grayed"]), null);
assert.equal(rollupVisibility([]), "visible");

// class menus: folders as disabled, indented entries in tree order
{
  const items = classMenuItems(list, true);
  assert.deepEqual(items.map((i) => i.disabled), [true, false, false, false, false, true, false, false]);
  assert.ok(items[2].label.startsWith(" ".repeat(6)), "a level-two class is indented two levels");
  assert.equal(items[2].value, "1");
  assert.equal(items.find((i) => i.value === "5")?.own, false, "None is not the drawing's own name");
  assert.equal(items[0].value.startsWith("folder:"), true);
  const flat = classMenuItems(list, false);
  assert.deepEqual(flat.map((i) => i.label), list.map((c) => c.name));
}

// new class names: a space, not a hyphen, so they do not nest
assert.equal(freeClassName("Class", new Set()), "Class 1");
assert.equal(freeClassName("Class", new Set(["Class 1"])), "Class 2");

// picks: plain click picks one, Cmd/Ctrl toggles, Shift selects the range from the anchor
{
  const order = ["a", "b", "c", "d", "e"];
  const none = { picked: new Set<string>(), anchor: null };
  let p = clickPicks(order, none, "b", { toggle: false, range: false });
  assert.deepEqual([...p.picked], ["b"]);
  p = clickPicks(order, p, "d", { toggle: true, range: false });
  assert.deepEqual([...p.picked].sort(), ["b", "d"]);
  assert.equal(p.anchor, "d");
  p = clickPicks(order, p, "d", { toggle: true, range: false });
  assert.deepEqual([...p.picked], ["b"], "toggling a picked row takes it off");
  // the anchor is the row last clicked (d, toggled off just now): the range runs from it
  p = clickPicks(order, p, "e", { toggle: false, range: true });
  assert.deepEqual([...p.picked], ["d", "e"]);
  assert.equal(p.anchor, "d", "a range keeps the anchor");
  p = clickPicks(order, p, "a", { toggle: false, range: true });
  assert.deepEqual([...p.picked], ["a", "b", "c", "d"]);
  // a shift click with no anchor picks the row alone
  p = clickPicks(order, none, "c", { toggle: false, range: true });
  assert.deepEqual([...p.picked], ["c"]);
}

// a right-click keeps a picked row's picks, and picks any other row alone
{
  const state = { picked: new Set(["a", "b"]), anchor: "a" };
  assert.deepEqual([...contextPicks(state, "b").picked].sort(), ["a", "b"]);
  assert.deepEqual([...contextPicks(state, "c").picked], ["c"]);
}

// a row's own control (its eye) acts on every picked row when the row is one of several picked, else on it alone
{
  assert.deepEqual(rowsActedOn({ picked: new Set(["a", "c"]) }, "c"), ["a", "c"]);
  assert.deepEqual(rowsActedOn({ picked: new Set(["a", "c"]) }, "b"), ["b"], "a row outside the picks acts alone");
  assert.deepEqual(rowsActedOn({ picked: new Set(["a"]) }, "a"), ["a"]);
  assert.deepEqual(rowsActedOn({ picked: new Set<string>() }, "a"), ["a"]);
}

// a double-click's second click changes no picks, so the lists leave the row it lands on in place
{
  const order = ["a", "b", "c"];
  const once = clickPicks(order, { picked: new Set(["a", "b"]), anchor: "a" }, "b", { toggle: false, range: false });
  assert.ok(!samePicks({ picked: new Set(["a", "b"]), anchor: "a" }, once));
  assert.ok(samePicks(once, clickPicks(order, once, "b", { toggle: false, range: false })));
  assert.ok(!samePicks(once, clickPicks(order, once, "b", { toggle: true, range: false })), "toggling the row off is a change");
}

// the same names in a drawing: a class's index is what the lists pick by
{
  const s = openVwx(blankDrawing("mm"));
  const made = ["Architecture-Walls-Exterior", "Architecture-Walls-Interior", "Architecture-Doors", "Site-Plants"].map((n) => s.createClass(n));
  const classes = s.doc.classes();
  const rows = classRows(classes, { tree: true, collapsed: new Set() });
  const leaves = rows.filter((r) => r.index !== null && made.includes(r.index)).map((r) => r.label);
  assert.deepEqual(leaves, ["Exterior", "Interior", "Doors", "Plants"]);
}

console.log("classTree.check: all checks passed");

/** The collapse key of the top folder named `label` in `list`. */
function rowKey(classes: readonly { index: number; name: string }[], label: string): string[] {
  const row = classRows(classes, { tree: true, collapsed: new Set() }).find((r) => r.label === label && r.depth === 0);
  assert.ok(row, `no folder ${label}`);
  return [row.key];
}
