// Checks that mirroring a text object puts its writing at the mirror image of where it was, with the text still
// readable. Run from web/:
//   nice node_modules/.bin/tsx --expose-gc packages/vwx/src/mirrorText.check.ts </dev/null
// A text's origin goes through the mirror, so its anchor must follow: left-justified text mirrored across a vertical
// line used to land on the far side of its own origin (the box was not the mirror of the old box).
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";

type Box = { x0: number; y0: number; x1: number; y1: number };

const failures: string[] = [];
function check(ok: boolean, label: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures.push(label);
}

/** The text's box as the editor draws it, after a mirror of the given kind: one case per anchor and mirror. */
function run(hAlign: number, vAlign: number, mirror: "vertical" | "horizontal"): { before: Box; after: Box } {
  const session = openVwx(blankDrawing("mm"), "mirror-text.vwx");
  const layer = session.doc.layers()[0].id;
  const id = session.addObject(
    layer,
    { kind: "text", at: { x: 1000, y: 500 }, text: "Ab", height: 200, hAlign, vAlign, angle: 0 } as never,
    session.doc.classes()[0].index,
    {},
  );
  const before = session.doc.object(id)?.shape?.bbox as Box;
  // a mirror across x = 1000 (vertical) or across y = 500 (horizontal)
  const m =
    mirror === "vertical"
      ? { a: -1, b: 0, c: 0, d: 1, e: 2000, f: 0 }
      : { a: 1, b: 0, c: 0, d: -1, e: 0, f: 1000 };
  session.transformObjects([id], m);
  const after = session.doc.object(id)?.shape?.bbox as Box;
  return { before, after: after ?? ({} as Box) };
}

/** The box the mirror of `b` is, as the box of the same text after the mirror should be. */
function mirrored(b: Box, mirror: "vertical" | "horizontal"): Box {
  return mirror === "vertical"
    ? { x0: 2000 - b.x1, y0: b.y0, x1: 2000 - b.x0, y1: b.y1 }
    : { x0: b.x0, y0: 1000 - b.y1, x1: b.x1, y1: 1000 - b.y0 };
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 2;
const sameBox = (a: Box, b: Box): boolean => near(a.x0, b.x0) && near(a.y0, b.y0) && near(a.x1, b.x1) && near(a.y1, b.y1);

// left-justified text, mirrored across a vertical line: reads right to left, so its box must move to the far side
{
  const { before, after } = run(1, 1, "vertical");
  check(before.x0 < before.x1, "left text has a box before the mirror");
  check(sameBox(after, mirrored(before, "vertical")), `left text mirrored across a vertical line lands on the mirror of its box (was ${JSON.stringify(before)}, now ${JSON.stringify(after)})`);
}

// right-justified text, mirrored across a vertical line: the same rule the other way (right becomes left)
{
  const { before, after } = run(3, 1, "vertical");
  check(sameBox(after, mirrored(before, "vertical")), "right text mirrored across a vertical line lands on the mirror of its box");
}

// centred text does not move its box to a new side
{
  const { before, after } = run(2, 1, "vertical");
  check(sameBox(after, mirrored(before, "vertical")), "centred text mirrored across a vertical line lands on the mirror of its box");
}

// top-anchored text, mirrored across a horizontal line: its reading direction is kept, so top becomes bottom
{
  const { before, after } = run(1, 1, "horizontal");
  check(sameBox(after, mirrored(before, "horizontal")), `top text mirrored across a horizontal line lands on the mirror of its box (was ${JSON.stringify(before)}, now ${JSON.stringify(after)})`);
}

// bottom-anchored text, mirrored across a horizontal line
{
  const { before, after } = run(1, 5, "horizontal");
  check(sameBox(after, mirrored(before, "horizontal")), "bottom text mirrored across a horizontal line lands on the mirror of its box");
}

if (failures.length > 0) {
  console.log(`${failures.length} failed`);
  process.exit(1);
}
console.log("all checks pass");
