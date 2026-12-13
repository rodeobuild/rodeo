// Node check for which texts are a plug-in object's own drawing (tools/textPart.ts): `npx tsx src/app/tools/textPart.check.ts`.

import assert from "node:assert/strict";
import { isPluginPartText } from "./textPart.ts";

// a door's tag: inside the door (a plug-in), picked as the door
assert.equal(isPluginPartText("tag", "door", true), true);
// a plain text on the layer is its own unit: never a part
assert.equal(isPluginPartText("text", "text", false), false);
// a text inside an ordinary group (not a plug-in): unchanged, still edited in place
assert.equal(isPluginPartText("text", "group", false), false);
// a text with no picked unit (nothing picked): not a part
assert.equal(isPluginPartText("text", null, true), false);
// a plug-in object's own text, picked as itself, is still not a part (the unit is the text)
assert.equal(isPluginPartText("tag", "tag", true), false);

console.log("ok  textPart: a plug-in object's text is its part, a layer or plain-group text is not");
