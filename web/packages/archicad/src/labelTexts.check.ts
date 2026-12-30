// A label's text keeps no view, story or layer of its own: draftingMarks draws it where its label is, at its point in that
// view's coordinates, and leaves out (counted) one with no point, which would otherwise pile up at the plan's origin.
// archicadDraftingLoopsWasm.check.ts holds the module to the same.
// Run from web/: npx tsx packages/archicad/src/labelTexts.check.ts

import { draftingMarks } from "./building.ts";

let failures = 0;
function is(got: unknown, want: unknown, what: string): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)} is not ${JSON.stringify(want)}`}`);
  if (!ok) failures++;
}

/** A text as the reader gives one: a label's own has no owner, floor or story of its own (the header's there is junk). */
const text = (guid: string, x: number, y: number, more: object = {}) => ({ guid, content: guid, onPaper: true, paragraphs: [], runs: [], point: { x, y }, anchorSide: 0, anchorHeight: 2, angle: 0, width: 10, height: 3, story: -42, layer: 0, order: 0, sequence: 1, owner: null, ownerKind: null, floor: null, group: null, ...more });
const label = (guid: string, word: string, ownerKind: string, owner: string) => ({ guid, text: word, element: null, story: ownerKind === "floorPlan" ? 1 : null, layer: 7, order: 10, sequence: 2, owner, ownerKind, floor: ownerKind === "floorPlan" ? "f1" : null, group: null });

const drawn: [string, string, number][] = [];
const skipped: Record<string, number> = {};
const setup = { approx: () => {}, skip: (kind: string) => void (skipped[kind] = (skipped[kind] ?? 0) + 1), categoryOf: (layer: number) => layer, penOf: () => ({}), colorOfPen: () => 0, gradientOf: () => undefined, lineOf: () => undefined };
const sinkOf = (p: { ownerKind: string | null; owner: string | null; floor: string | null }) => ({ scale: 50, put: (category: number, shape: { text: string }) => void drawn.push([shape.text, p.ownerKind === "floorPlan" ? `plan ${p.floor}` : `${p.ownerKind} ${p.owner}`, category]) });
const empty = { fills: [], dimensions: [], levelDimensions: [], hotspots: [] };
draftingMarks(
  {
    ...empty,
    texts: [text("in-detail", -1.2, -0.3), text("in-plan", 35, 9), text("unplaced", 0, 0), text("orphan", 0, 0), text("own", 0, 0, { owner: "layout1", ownerKind: "layout", story: null })],
    labels: [label("a", "in-detail", "detail", "d1"), label("b", "in-plan", "floorPlan", "plan1"), label("c", "unplaced", "floorPlan", "plan1")],
  } as never,
  setup as never,
  [],
  sinkOf as never,
  { pending: null },
  { fillPattern: 0 } as never,
);
is(drawn, [["in-detail", "detail d1", 7], ["in-plan", "plan f1", 7], ["own", "layout layout1", 0]], "a label's text is drawn in its label's view or storey, on its layer; a text with its own view stays");
is(skipped, { "label texts": 1, texts: 1 }, "a text with no view and no point is left out and counted");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
