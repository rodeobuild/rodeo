// node check: npx tsx src/app/looks/toolbarLayoutMath.check.ts
import assert from "node:assert/strict";
import {
  buttonsByLabel, clearLayout, defaultLayout, extrasOf, footShown, groupsOf, moveLayout, parseLayout, resolveLayout, sameLayout,
  type Layout,
} from "./toolbarLayoutMath.ts";
import type { LookButton, ToolboxGroup } from "./types.ts";

// A small toolbox shaped like Photoshop's: each slot is its face tool first, then its flyout.
const noop = { run: () => {} };
const button = (label: string): LookButton => ({ label, do: noop });
function group(slots: string[][]): ToolboxGroup {
  return {
    buttons: slots.map(([face, ...rest]) => ({ ...button(face), ...(rest.length ? { more: rest.map(button) } : {}) })),
  };
}
const groups: ToolboxGroup[] = [
  group([["Move Tool"], ["Rectangular Marquee Tool", "Elliptical Marquee Tool"], ["Lasso Tool", "Polygonal Lasso Tool"]]),
  group([["Crop Tool", "Slice Tool"]]),
  group([["Eyedropper Tool"]]),
  group([["Spot Healing Brush Tool", "Patch Tool"], ["Brush Tool", "Pencil Tool"], ["Eraser Tool", "Background Eraser Tool"]]),
  group([["Hand Tool", "Rotate View Tool"]]),
];
const buttons = buttonsByLabel(groups);
const known = new Set(buttons.keys());
const defaults = defaultLayout(groups);
const labelsOfGroups = (gs: readonly ToolboxGroup[]): string[][][] =>
  gs.map((g) => g.buttons.map((b) => [b.label, ...(b.more ?? []).map((m) => m.label)]));

// 1. defaults round-trip: saved as JSON and read back, the same layout; the toolbox shows the look's own groups
assert.deepEqual(defaults.sections[3], [["Spot Healing Brush Tool", "Patch Tool"], ["Brush Tool", "Pencil Tool"], ["Eraser Tool", "Background Eraser Tool"]]);
const again = resolveLayout(defaults, parseLayout(JSON.parse(JSON.stringify(defaults))), known);
assert.deepEqual(again, defaults);
assert.deepEqual(labelsOfGroups(groupsOf(defaults, buttons)), labelsOfGroups(groups));
const shown = groupsOf(defaults, buttons);
assert.equal(shown[0].buttons[0].more, undefined, "a slot of one tool has no flyout");
assert.deepEqual(shown[0].buttons[1].more?.map((m) => m.label), ["Elliptical Marquee Tool"]);
// the look's own buttons are never changed by building the toolbox
assert.equal(groups[0].buttons[1].more?.length, 1);
assert.equal(groups[0].buttons[1].label, "Rectangular Marquee Tool");

// 2. a tool moved into another slot joins that slot's flyout, at its end
const joined = moveLayout(defaults, { kind: "tool", label: "Pencil Tool" }, { kind: "join", box: "Eraser Tool" });
assert.deepEqual(joined.sections[3], [
  ["Spot Healing Brush Tool", "Patch Tool"],
  ["Brush Tool"],
  ["Eraser Tool", "Background Eraser Tool", "Pencil Tool"],
]);
assert.equal(defaults.sections[3][1].length, 2, "the moved layout does not change the defaults");

// 3. a tool dropped between slots becomes a slot of its own
const alone = moveLayout(defaults, { kind: "tool", label: "Pencil Tool" }, { kind: "after", box: "Brush Tool" });
assert.deepEqual(alone.sections[3], [
  ["Spot Healing Brush Tool", "Patch Tool"],
  ["Brush Tool"],
  ["Pencil Tool"],
  ["Eraser Tool", "Background Eraser Tool"],
]);
assert.equal(groupsOf(alone, buttons)[3].buttons[2].more, undefined, "its own slot has no flyout");

// 4. a tool taken off a flyout to Extra Tools is listed under the "…" and leaves its slot
const patchOut = moveLayout(defaults, { kind: "tool", label: "Patch Tool" }, { kind: "end", list: "extras" });
assert.deepEqual(patchOut.extras, [["Patch Tool"]]);
assert.deepEqual(patchOut.sections[3][0], ["Spot Healing Brush Tool"]);
assert.deepEqual(extrasOf(patchOut, buttons).map((b) => b.label), ["Patch Tool"]);

// 5. a whole slot dragged by its top goes to Extra Tools with all its tools, and the section keeps its others
const slotOut = moveLayout(defaults, { kind: "box", first: "Eraser Tool" }, { kind: "end", list: "extras" });
assert.deepEqual(slotOut.extras, [["Eraser Tool", "Background Eraser Tool"]]);
assert.equal(slotOut.sections[3].length, 2);
assert.deepEqual(extrasOf(slotOut, buttons).map((b) => b.label), ["Eraser Tool", "Background Eraser Tool"]);

// a tool dragged back from Extra Tools onto a slot joins it
const back = moveLayout(slotOut, { kind: "tool", label: "Background Eraser Tool" }, { kind: "join", box: "Brush Tool" });
assert.deepEqual(back.extras, [["Eraser Tool"]]);
assert.deepEqual(back.sections[3][1], ["Brush Tool", "Pencil Tool", "Background Eraser Tool"]);

// a drop onto the box it came from changes nothing
assert.equal(moveLayout(defaults, { kind: "tool", label: "Brush Tool" }, { kind: "join", box: "Brush Tool" }), defaults);
assert.equal(moveLayout(defaults, { kind: "box", first: "Brush Tool" }, { kind: "join", box: "Brush Tool" }), defaults);

// 6. Clear Tools: every slot goes into Extra Tools, the toolbar is empty; a tool can be dropped back on the empty toolbar
const cleared = clearLayout(defaults);
assert.deepEqual(cleared.sections, []);
assert.equal(cleared.extras.length, 9, "one Extra Tools box per slot");
assert.deepEqual(groupsOf(cleared, buttons), []);
const onEmpty = moveLayout(cleared, { kind: "tool", label: "Move Tool" }, { kind: "end", list: "toolbar" });
assert.deepEqual(onEmpty.sections, [[["Move Tool"]]]);

// 7. Restore Defaults: with nothing saved the layout is the defaults, and it is a copy of them
const restored = resolveLayout(defaults, null, known);
assert.deepEqual(restored, defaults);
restored.sections[0].push(["Extra"]);
assert.equal(defaults.sections[0].length, 3, "restoring hands out a copy");
assert.ok(sameLayout(resolveLayout(defaults, null, known), defaults));
assert.ok(!sameLayout(alone, defaults));

// 8. a saved label that no longer exists is dropped; empty boxes and sections go; a label named twice is kept once
const stale = parseLayout({
  sections: [[["Move Tool", "Laser Tool"]], [], [["Crop Tool", "Crop Tool"], []]],
  extras: [["Ghost Tool"], ["Hand Tool"]],
  show: {},
});
assert.ok(stale);
const trimmed = resolveLayout(defaults, stale, known);
// Laser Tool is gone; Move keeps its place as the first slot of its section, and the tools the save did not
// name (Rectangular and Lasso) come back to their default slots
assert.deepEqual(trimmed.sections[0], defaults.sections[0]);
// the empty section is dropped; Crop keeps one copy of its name and gets back the Slice Tool it shares a slot with
assert.deepEqual(trimmed.sections[1][0], ["Crop Tool", "Slice Tool"]);
assert.equal(trimmed.sections.flat().flat().includes("Laser Tool"), false);
assert.equal(trimmed.sections.flat().flat().filter((x) => x === "Crop Tool").length, 1);
assert.deepEqual(trimmed.extras, [["Hand Tool"]]);

// 9. a tool the saved layout does not name goes back where the defaults have it
const saved = JSON.parse(JSON.stringify(defaults)) as Layout;
saved.sections[3] = [["Spot Healing Brush Tool"], ["Brush Tool", "Pencil Tool"], ["Eraser Tool", "Background Eraser Tool"]];
const oldSave = parseLayout(saved);
const patchBack = resolveLayout(defaults, oldSave, known);
assert.deepEqual(patchBack.sections[3][0], ["Spot Healing Brush Tool", "Patch Tool"], "joins its sibling's slot");

// a new tool with no sibling on the toolbar: a new slot after the earlier tool of its section; a new section when none
const noHand = JSON.parse(JSON.stringify(defaults)) as Layout;
noHand.sections[4] = [];
const handBack = resolveLayout(defaults, parseLayout({ ...noHand, sections: noHand.sections.filter((s) => s.length), extras: [] }), known);
assert.deepEqual(handBack.sections.at(-1), [["Hand Tool", "Rotate View Tool"]], "the section comes back at the end, as the default has it");
const onlyMove = parseLayout({ sections: [[["Move Tool"]]], extras: [], show: {} });
const oneToolBack = resolveLayout(defaults, onlyMove, known);
assert.deepEqual(oneToolBack.sections[0][0], ["Move Tool"], "the one tool saved keeps its place");
assert.ok(oneToolBack.sections.some((s) => s.some((b) => b.includes("Crop Tool"))), "a missing tool still lands on the toolbar");
// every tool of the look is on the toolbar or in Extra Tools exactly once
assert.equal(oneToolBack.sections.flat().flat().length + oneToolBack.extras.flat().length, buttons.size);

// 10. Show flags: read back as saved, others on; a missing flag is on; footShown reads them in footButtons order
const hidden = resolveLayout(defaults, parseLayout({ sections: [], extras: [], show: { colours: false, quickMask: false, more: "no" } }), known);
assert.deepEqual(hidden.show, { more: true, colours: false, quickMask: false, screenMode: true });
assert.equal(footShown(hidden.show, 0), false, "Quick Mask is the first foot item");
assert.equal(footShown(hidden.show, 1), true, "Screen Mode the second");

// 11. nothing a saved layout can hold breaks it: not a layout at all is null
assert.equal(parseLayout("Move Tool"), null);
assert.equal(parseLayout({ sections: "no", extras: [] }), null);
assert.equal(parseLayout(null), null);

console.log("toolbarLayoutMath checks passed");
