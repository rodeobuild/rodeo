// npx tsx src/app/suggest.check.ts: what Object Info suggests for a selection.
import assert from "node:assert/strict";
import { MOST, suggestionsFor, type Kind } from "./suggest.ts";

const labels = (...kinds: Kind[]): string[] => suggestionsFor(kinds).map((s) => s.label);
const wall = { type: "wall" };
const box = { type: "extrude" };
const door = { type: "plug-in-object", plugin: "Door" };

assert.deepEqual(suggestionsFor([]), []);
assert.deepEqual(labels(wall).slice(0, 2), ["Add Door", "Add Window"]);
assert.ok(labels(wall, wall).includes("Join Walls"));
assert.deepEqual(labels(box, box).slice(0, 2), ["Add Solids", "Subtract Solids"]);
assert.equal(labels({ type: "rectangle" })[0], "Extrude");
assert.ok(labels({ type: "plug-in-object", plugin: "Rodeo Instrument" }).includes("Focus Lights"));
// a mixed selection gets what suits anything
assert.deepEqual(labels(wall, box, door), ["Align", "Group"]);
for (const kinds of [[wall], [wall, wall], [box], [box, box], [door], [door, door], [{ type: "line" }], [{ type: "line" }, { type: "line" }], [{ type: "group" }], [{ type: "viewport" }], [{ type: "mesh" }]]) {
  const all = suggestionsFor(kinds);
  assert.ok(all.length > 0 && all.length <= MOST, JSON.stringify(kinds));
  assert.equal(new Set(all.map((s) => s.label)).size, all.length);
  for (const s of all) assert.ok((s.run === undefined) !== (s.tool === undefined) && (s.tool || s.icon), s.label);
}
console.log("suggest: ok");
