// Checks that a new text's frame is as wide as Arial draws it. Run from web/:
//   npx tsx packages/vwx/src/textFrame.check.ts
// The frame is what selection outlines, so one narrower than the writing hides its last letter under the
// outline: a riser sheet's tag read "Cable Count:" with its number covered.
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";

const session = openVwx(blankDrawing("mm"), "text.vwx");
const layer = session.doc.layers()[0].id;
const id = session.addObject(layer, { kind: "text", at: { x: 0, y: 0 }, text: "Cable Count: 1", height: 200, hAlign: 1, vAlign: 3, angle: 0 } as never, session.doc.classes()[0].index, {});
const o = session.doc.object(id);
const box = o?.shape?.bbox;
// Arial: C a b l e _ C o u n t : _ 1 = .72 .56 .56 .22 .56 .28 .72 .56 .56 .56 .28 .28 .28 .56 = 6.7 em
const width = box ? box.x1 - box.x0 : 0;
if (!(width >= 6.6 * 200)) {
  console.log(`FAIL frame ${width} mm wide, Arial writes "Cable Count: 1" about ${6.7 * 200} wide`);
  process.exit(1);
}
console.log("textFrame ok");
