// Node check of the editable title block (titleBlockLayout.ts). Run from web/: npx tsx src/app/titleBlockLayout.check.ts

import assert from "node:assert/strict";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession, type NewShape, type Pt } from "@rodeo.build/vwx";
import { LAYOUT, layoutIndex, linkDrawnBlock, makeLayout, nameLinks, placeTitleBlock, rebuildTitleBlocks, titleBlockOf, TAG } from "./titleBlockLayout.ts";
import { linkOf, relinkTexts, setTextLink, titleBlockLinks } from "./textFields.ts";
import { setProjectData } from "./titleBlockData.ts";

const texts = (s: EditSession, layerId: string) => s.doc.objects(layerId).filter((o) => o.shape?.kind === "text").map((o) => o.shape!.text ?? "");

/** The block's parts drawn at paper size on `layer`: a caption and its value under it, and a frame. Returns the ids and texts (as sheetBorder gives them). */
function drawBlock(s: EditSession, layer: string, values: Record<string, string>) {
  const at = (x: number, y: number): Pt => ({ x, y });
  const drawn: { text: string; at: Pt }[] = [
    { text: "PROJECT", at: at(2, 40) },
    { text: values["Project Data.Project Name"] || " ", at: at(2, 36) },
    { text: "SHEET TITLE", at: at(2, 30) },
    { text: values["Sheet Data.Sheet Title"] || " ", at: at(2, 26) },
    { text: "SHEET", at: at(40, 30) },
    { text: values["Sheet Data.Sheet Number"] || " ", at: at(40, 26) },
  ];
  const ids: string[] = [];
  ids.push(s.addObject(layer, { kind: "polygon", points: [at(0, 0), at(60, 0), at(60, 45), at(0, 45)], closed: true } as NewShape, s.doc.classes()[0].index));
  for (const t of drawn) ids.push(s.addObject(layer, { kind: "text", at: t.at, text: t.text, height: 3 }, s.doc.classes()[0].index));
  return { ids, drawn };
}

// two sheets, each with a title block made from one layout
const s = openVwx(blankDrawing("mm"));
s.batch(() => setProjectData(s, { "Project Name": "Test House", "Project ID": "P-7" }));
const sheetA = s.createLayer("A-101", "sheet");
s.renameLayer(sheetA, "A-101", "Ground Floor");
const sheetB = s.createLayer("A-102", "sheet");
s.renameLayer(sheetB, "A-102", "First Floor");

const made = s.batch(() => {
  const d = drawBlock(s, sheetA, { "Project Data.Project Name": "Test House", "Sheet Data.Sheet Title": "Ground Floor", "Sheet Data.Sheet Number": "A-101" });
  const linked = linkDrawnBlock(s, sheetA, d.ids, d.drawn, { "Project Data.Project Name": "Test House", "Sheet Data.Sheet Title": "Ground Floor", "Sheet Data.Sheet Number": "A-101" });
  assert.equal(linked, 3, "the three value texts link");
  const index = makeLayout(s, d.ids);
  const groupA = placeTitleBlock(s, sheetA, index, { x: 100, y: 100 }, 1);
  const groupB = placeTitleBlock(s, sheetB, index, { x: 300, y: 100 }, 1);
  return { index, groupA, groupB };
});
assert.equal(s.doc.symbolDefs().find((d) => d.index === made.index)?.name, LAYOUT, "the layout is a definition named Title Block Layout");
assert.equal(layoutIndex(s.doc), made.index);
assert.equal(s.doc.objects(sheetA).filter((o) => o.parentId === null && o.kind === "group").length, 1, "the layout's instance was taken out");
assert.equal(titleBlockOf(s.doc, made.groupA), made.groupA, "a placed block is tagged");
assert.ok(s.doc.records(made.groupB).some((r) => r.name === TAG), "tagged with the record");

// each sheet's copy shows its own sheet's title and number
assert.ok(texts(s, sheetA).includes("Ground Floor"), "sheet A shows its title");
assert.ok(texts(s, sheetB).includes("First Floor"), "sheet B shows its title");
assert.ok(texts(s, sheetB).includes("A-102"), "sheet B shows its number");
assert.ok(texts(s, sheetA).includes("Test House"));
assert.deepEqual(relinkTexts(s), 0, "nothing to relink");

// a link carried in the layout reaches the texts nested in the groups (relinkEdits sees them)
s.batch(() => s.renameLayer(sheetB, "A-102", "Second Floor"));
assert.equal(relinkTexts(s), 1, "the sheet's title inside its group follows the change (the number is the same)");
assert.ok(texts(s, sheetB).includes("Second Floor"));

// an empty value is one space, and it still links: Project Info fills it in later
s.batch(() => setProjectData(s, { "Project Name": "" }));
relinkTexts(s);
const blank = s.doc.objects(sheetA).find((o) => o.shape?.kind === "text" && linkOf(s.doc, o.id) === "Project Data.Project Name");
assert.ok(blank, "the empty value's text is there and linked");
assert.equal(blank.shape?.text, " ");
s.batch(() => setProjectData(s, { "Project Name": "Test House" }));
relinkTexts(s);
assert.ok(texts(s, sheetA).includes("Test House"), "and it follows the value once given");

// edit the layout: move a text, and link another to a project value; then return: every block is drawn again
const editLayer = s.doc.openSymbol(made.index);
assert.ok(editLayer, "the layout opens for editing");
const inLayout = s.doc.objects(editLayer!);
assert.deepEqual(
  inLayout.flatMap((o) => (linkOf(s.doc, o.id) ? [o.shape?.text] : [])).sort(),
  ["<Project Name>", "<Sheet Number>", "<Sheet Title>"],
  "the layout's linked texts read as what they show",
);
const caption = inLayout.find((o) => o.shape?.text === "SHEET TITLE");
const linkedName = inLayout.find((o) => linkOf(s.doc, o.id) === "Project Data.Project Name");
assert.ok(caption && linkedName, "the layout's texts are there, the project name linked");
s.batch(() => s.moveObjects([caption!.id], 0, -10));
// a new text in the layout, linked to the project ID
const added = s.batch(() => s.addObject(editLayer!, { kind: "text", at: { x: 2, y: 20 }, text: "x", height: 3 }, s.doc.classes()[0].index));
s.batch(() => setTextLink(s, added, "Project Data.Project ID", "definition"));
s.doc.openSymbol(null);

// the rebuild and the relink are one undo step
const depth = s.undoDepth;
const rebuilt = s.batch(() => {
  const n = rebuildTitleBlocks(s, made.index);
  relinkTexts(s);
  return n;
});
assert.equal(rebuilt, 2, "both placed blocks are drawn again");
assert.equal(s.undoDepth > depth, true, "a step was made");
const groups = s.doc.objects(sheetA).filter((o) => o.parentId === null && o.kind === "group");
assert.equal(groups.length, 1, "the group is still one, not two");
assert.ok(texts(s, sheetA).includes("P-7"), "the new link shows the project ID on sheet A");
assert.ok(texts(s, sheetB).includes("P-7"), "and on sheet B");
assert.ok(texts(s, sheetB).includes("Second Floor"), "sheet B still shows its own title");
assert.ok(texts(s, sheetA).includes("Ground Floor"), "sheet A still shows its own title");
assert.ok(!texts(s, sheetA).includes("First Floor"));

s.undo();
assert.ok(!texts(s, sheetA).includes("P-7"), "one undo takes the whole rebuild back");
assert.ok(texts(s, sheetB).includes("Second Floor"));

// saved and opened again: the blocks, their tags and the layout are there, and a rebuild still works
const again = openVwx(s.doc.toBytes(), "layout.vwx");
assert.notEqual(layoutIndex(again.doc), null, "the layout is kept");
const reopenedA = again.doc.layers().find((l) => l.name === "A-101")!;
assert.ok(again.doc.objects(reopenedA.id).some((o) => o.parentId === null && o.kind === "group"), "the block is kept");
assert.ok(texts(again, reopenedA.id).includes("Ground Floor"), "its linked title is kept");
// the saved drawing is the one before the rebuild (the undo); a rebuild from the reopened layout still runs
const reopenedIndex = layoutIndex(again.doc)!;
const redo = again.batch(() => rebuildTitleBlocks(again, reopenedIndex));
assert.equal(redo, 2, "the reopened layout draws both blocks again");

// a layout from before, its linked texts blank: naming them shows them again, once
{
  const editing = again.doc.openSymbol(reopenedIndex)!;
  const title = again.doc.objects(editing).find((o) => linkOf(again.doc, o.id) === "Sheet Data.Sheet Title")!;
  again.setText(title.id, " ");
  again.doc.openSymbol(null);
  assert.equal(again.batch(() => nameLinks(again, reopenedIndex)), 1);
  assert.equal(again.batch(() => nameLinks(again, reopenedIndex)), 0);
}

// no such layout: nothing is drawn again
const plain = openVwx(blankDrawing("mm"));
assert.equal(plain.batch(() => rebuildTitleBlocks(plain, 999)), 0, "no such definition: nothing");

// the layout's values as the blocks show them: titleBlockLinks agrees with what linkDrawnBlock did
const check = titleBlockLinks(
  [
    { text: "SHEET", at: { x: 1, y: 1 } },
    { text: "A-101", at: { x: 1, y: 2 } },
  ],
  { "Sheet Data.Sheet Number": "A-101" },
);
assert.equal(check.length, 1);

console.log("titleBlockLayout: checks passed");
