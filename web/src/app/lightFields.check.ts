// npx tsx src/app/lightFields.check.ts — a light's Colour and patch fields, said in words.
import assert from "node:assert/strict";
import { gelMeaning, patchMeaning } from "./lightFields.ts";

assert.deepEqual(gelMeaning("L101"), { colour: "#ffe600", name: "Yellow" });
assert.equal(gelMeaning("lee 101")?.name, "Yellow");
assert.equal(gelMeaning("L101 + L106")?.name, "Yellow + Primary Red");
assert.equal(gelMeaning(""), undefined);
assert.equal(gelMeaning("Open"), undefined);
assert.equal(gelMeaning("L101+nonsense"), undefined, "half a colour is no colour to show");
assert.deepEqual(patchMeaning(0), { none: "Not patched" });
assert.deepEqual(patchMeaning(""), { none: "Not patched" });
assert.equal(patchMeaning("12"), undefined);
console.log("lightFields: ok");
