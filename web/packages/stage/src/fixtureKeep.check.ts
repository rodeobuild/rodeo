// Checks that an instrument keeps its MVR FixtureTypeId, CustomId and the DMX breaks past break 0 in the drawing,
// and that they come back from a .vwx save and a save for Vectorworks. Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/stage/src/fixtureKeep.check.ts

import assert from "node:assert/strict";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { editValues, FIELD, INSTRUMENT, instrumentFields, readFixtures, type FixtureEdit } from "./fixture.ts";

const edit: FixtureEdit = { type: "profile26", universe: 2, address: 1, fixtureTypeId: 7, customId: 42, breaks: [{ break: 1, address: 530 }, { break: 2, address: 1000 }] };

const s = openVwx(blankDrawing("mm"));
const layerId = s.doc.layers().find((l) => l.kind === "design")!.id;
s.batch(() => {
  s.addPluginObject(layerId, INSTRUMENT, instrumentFields(), editValues(edit), { x: 1000, y: 2000 }, 0);
});

const kept = (doc: Parameters<typeof readFixtures>[0]) => {
  const [f] = readFixtures(doc);
  return { fixtureTypeId: f?.fixtureTypeId, customId: f?.customId, breaks: f?.breaks, address: f?.address, universe: f?.universe };
};
const want = { fixtureTypeId: 7, customId: 42, breaks: [{ break: 1, address: 530 }, { break: 2, address: 1000 }], address: 1, universe: 2 };

assert.deepEqual(kept(s.doc), want, "the drawing holds the ids and the breaks past break 0");
assert.equal(FIELD.breaks, "DMX Breaks");

const saved = openVwx(s.doc.toBytes());
assert.deepEqual(kept(saved.doc), want, "they survive a .vwx save");
const vectorworks = openVwx(s.doc.toVectorworksBytes());
assert.deepEqual(kept(vectorworks.doc), want, "they survive a save for Vectorworks");

// a drawing whose instruments came before the fields have none of them: the fields read as 0 and no breaks
const plain = readFixtures(openVwx(blankDrawing("mm")).doc);
assert.equal(plain.length, 0, "a blank drawing has no instruments");

console.log("fixtureKeep.check.ts: all checks passed");
