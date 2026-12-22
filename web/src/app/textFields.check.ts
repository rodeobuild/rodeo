// Node check of linked text (textFields.ts). Run from web/: npx tsx src/app/textFields.check.ts

import assert from "node:assert/strict";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { editMade } from "./ext.ts";
import { DRAWING_STAMP, PARAMETERS, keepLinkedTexts, linkName, linkOf, relinkEdits, relinkTexts, resolve, setTextLink, titleBlockLinks } from "./textFields.ts";
import "./textFollow.ts";
import { projectData, setProjectData } from "./titleBlockData.ts";

/** A text on `layer` reading `text`, made in a batch with the session's first class. */
function text(s: EditSession, layer: string, value: string): string {
  return s.batch(() => s.addObject(layer, { kind: "text", at: { x: 10, y: 10 }, text: value, height: 5 }, s.doc.classes()[0].index));
}
const str = (s: EditSession, id: string): string => s.doc.object(id)?.shape?.text ?? "";

// the list: Vectorworks' names, each once
{
  assert.equal(new Set(PARAMETERS.map((p) => p.key)).size, PARAMETERS.length, "keys are unique");
  for (const k of ["Project Data.Project Name", "Project Data.Project Address", "Sheet Data.Sheet Title", "Sheet Data.Sheet Number", "Sheet Data.Scale A1", "Revision Data.Publish Date", "Issue Data.Current Revision", "Title Block Border.Sheet Size Name"])
    assert.ok(PARAMETERS.some((p) => p.key === k), `${k} is listed`);
  assert.equal(PARAMETERS.length, 7 + 10 + 7 + 6 + 2, "every parameter the users named");
}

// a drawing with no project data and no link: nothing to relink, and a text links to nothing
{
  const s = openVwx(blankDrawing("mm"));
  const sheet = s.createLayer("A-101", "sheet");
  s.renameLayer(sheet, "A-101", "Ground Floor Plan");
  const t = text(s, sheet, "Title:");
  assert.equal(linkOf(s.doc, t), null);
  assert.deepEqual(relinkEdits(s.doc), []);
  assert.equal(resolve("Project Data.Project Name", s.doc, sheet), "", "no project data: empty");
}

// project data and the sheet's own number and title: a linked text follows each change
{
  const s = openVwx(blankDrawing("mm"));
  s.batch(() => setProjectData(s, { "Project Name": "Test House", "Client Name": "Client A" }));
  const sheet = s.createLayer("A-101", "sheet");
  s.renameLayer(sheet, "A-101", "Ground Floor Plan");
  const name = text(s, sheet, "name");
  const title = text(s, sheet, "title");
  const sheetNo = text(s, sheet, "no");
  s.batch(() => setTextLink(s, name, "Project Data.Project Name"));
  s.batch(() => setTextLink(s, title, "Sheet Data.Sheet Title"));
  s.batch(() => setTextLink(s, sheetNo, "Sheet Data.Sheet Number"));
  assert.equal(linkOf(s.doc, name), "Project Data.Project Name");
  assert.equal(str(s, name), "Test House", "the string holds the value at once");
  assert.equal(str(s, title), "Ground Floor Plan", "the sheet's title is its title, the name the number");
  assert.equal(str(s, sheetNo), "A-101");

  // the sheet's title changes: the text follows
  s.batch(() => s.renameLayer(sheet, "A-102", "Level 1 Plan"));
  assert.equal(relinkTexts(s), 2, "the title and the number changed; the project name didn't");
  assert.equal(str(s, title), "Level 1 Plan");
  assert.equal(str(s, sheetNo), "A-102");
  assert.deepEqual(relinkEdits(s.doc), [], "nothing left to relink");

  // project data changes: the text follows
  s.batch(() => setProjectData(s, { "Project Name": "Test Villa" }));
  relinkTexts(s);
  assert.equal(str(s, name), "Test Villa");
  assert.equal(projectData(s.doc)["Client Name"], "Client A", "other fields kept");

  // unlinking keeps the text as it reads
  s.batch(() => setTextLink(s, name, null));
  assert.equal(linkOf(s.doc, name), null);
  s.batch(() => setProjectData(s, { "Project Name": "Other" }));
  relinkTexts(s);
  assert.equal(str(s, name), "Test Villa", "an unlinked text is not changed");

  // saved and opened again: the links and the values are there
  const again = openVwx(s.doc.toBytes(), "again.vwx");
  const back = again.doc.layers().find((l) => l.kind === "sheet")!;
  const linked = again.doc.objects(back.id).find((o) => linkOf(again.doc, o.id) === "Sheet Data.Sheet Title");
  assert.ok(linked, "link kept when saved");
  assert.equal(linked.shape?.text, "Level 1 Plan");
  assert.deepEqual(relinkEdits(again.doc), [], "saved values are already resolved");
}

// after an edit made straight on the session (a dialog, a script), the texts follow in its undo step, and only when a value changed
{
  const s = openVwx(blankDrawing("mm"));
  const sheet = s.createLayer("A-101", "sheet");
  s.renameLayer(sheet, "A-101", "Ground Floor Plan");
  const title = text(s, sheet, "title");
  s.batch(() => setTextLink(s, title, "Sheet Data.Sheet Title"));
  const off = s.onChange((e) => editMade(s, e, () => true));
  const settled = (): Promise<void> => new Promise((r) => setTimeout(r));
  const depth = s.undoDepth;
  s.batch(() => {
    s.renameLayer(sheet, "A-101", "Level 1 Plan");
    s.setLayerVisibility(sheet, "grayed");
  });
  await settled();
  assert.equal(str(s, title), "Level 1 Plan", "the text follows with no command around the edit");
  assert.equal(s.undoDepth, depth + 1, "in the edit's own step");
  s.undo();
  await settled();
  assert.equal(str(s, title), "Ground Floor Plan", "one undo turns both back");
  assert.equal(s.doc.layers().find((l) => l.id === sheet)?.title, "Ground Floor Plan");
  assert.ok(s.canRedo(), "and leaves the redo there");
  s.redo();
  await settled();
  assert.equal(str(s, title), "Level 1 Plan");
  off();

  const steps = s.recordedSteps;
  keepLinkedTexts(s);
  assert.equal(s.recordedSteps, steps, "nothing changed: no step");
}

// in the title block layout, and in a viewport's annotations on a sheet
{
  const s = openVwx(blankDrawing("mm"));
  const sheet = s.createLayer("A-101", "sheet");
  s.renameLayer(sheet, "A-101", "Ground Floor Plan");
  const t = text(s, sheet, "x");
  s.batch(() => setTextLink(s, t, "Sheet Data.Sheet Title", "definition"));
  assert.equal(str(s, t), "<Sheet Title>", "a definition is on no sheet: the parameter's name");
  assert.equal(linkName(DRAWING_STAMP), "<Drawing Stamp>");
  s.batch(() => setTextLink(s, t, "Sheet Data.Sheet Number", { sheet }));
  assert.equal(str(s, t), "A-101");
}

// Page Number, Total Num Sheets, a design-layer text (no sheet) and a title block field (empty with none)
{
  const s = openVwx(blankDrawing("mm"));
  const a = s.createLayer("A-1", "sheet");
  const b = s.createLayer("A-2", "sheet");
  const design = s.doc.layers().find((l) => l.kind === "design")!.id;
  assert.equal(resolve("Sheet Data.Page Number", s.doc, b), "2");
  assert.equal(resolve("Sheet Data.Page Number", s.doc, a), "1");
  assert.equal(resolve("Project Data.Total Num Sheets", s.doc, a), "2");
  assert.equal(resolve("Sheet Data.Sheet Title", s.doc, null), "", "no sheet: empty");
  const t = text(s, design, "on design");
  setTextLink(s, t, "Sheet Data.Sheet Number");
  assert.equal(str(s, t).trim(), "", "a design-layer text has no sheet");
  assert.deepEqual(relinkEdits(s.doc), [], "a blank value is one space, and that is kept");
  assert.equal(resolve("Sheet Data.Date", s.doc, a), "", "no title block: empty");
  assert.equal(resolve("Title Block Border.Sheet Size Name", s.doc, a), "ISO A3", "a new sheet's page");
  assert.equal(resolve("Title Block Border.Sheet Size Name", s.doc, null), "", "no sheet: empty");
  assert.equal(resolve("Revision Data.Number", s.doc, a), "", "revisions resolve to empty");
  assert.equal(resolve("Not.AParameter", s.doc, a), "", "unknown key: empty");
}

// one undo step takes back the link and its value together
{
  const s = openVwx(blankDrawing("mm"));
  s.batch(() => setProjectData(s, { "Project Name": "Before" }));
  const sheet = s.createLayer("A-1", "sheet");
  const t = text(s, sheet, "start");
  const steps = s.undoDepth;
  s.batch(() => setTextLink(s, t, "Project Data.Project Name"));
  assert.equal(str(s, t), "Before");
  assert.ok(s.undoDepth > steps, "a step was made");
  s.undo();
  assert.equal(linkOf(s.doc, t), null, "undo takes the link back");
  assert.equal(str(s, t), "start", "and the text it had");
}

// a drawn title block: its value texts under PROJECT, SHEET TITLE and SHEET link; a grid label of the same text doesn't
{
  const at = (x: number, y: number) => ({ x, y });
  const drawn = [
    { text: "A", at: at(0, 0) },
    { text: "PROJECT", at: at(1, 1) },
    { text: "Test House", at: at(1, 2) },
    { text: "SHEET TITLE", at: at(1, 3) },
    { text: "Ground Floor Plan", at: at(1, 4) },
    { text: "DATE", at: at(5, 1) },
    { text: "2026-12-20", at: at(5, 2) },
    { text: "SHEET", at: at(5, 3) },
    { text: "A-101", at: at(5, 4) },
    { text: "A-101", at: at(9, 9) },
  ];
  const links = titleBlockLinks(drawn, {
    "Project Data.Project Name": "Test House",
    "Sheet Data.Sheet Title": "Ground Floor Plan",
    "Sheet Data.Sheet Number": "A-101",
  });
  assert.deepEqual(
    links.map((l) => [l.key, l.at.x, l.at.y]),
    [
      ["Project Data.Project Name", 1, 2],
      ["Sheet Data.Sheet Title", 1, 4],
      ["Sheet Data.Sheet Number", 5, 4],
    ],
    "the three value cells link, the grid label doesn't",
  );
  // an empty value wasn't drawn, so nothing links to it
  assert.deepEqual(titleBlockLinks([{ text: "PROJECT", at: at(0, 0) }, { text: "A", at: at(0, 1) }], { "Project Data.Project Name": "" }), []);
}

// Drawing Stamp: the file's name and today's date, as a link
{
  const s = openVwx(blankDrawing("mm"));
  const sheet = s.createLayer("A-1", "sheet");
  const t = s.addObject(sheet, { kind: "text", at: { x: 1, y: 1 }, text: "stamp", height: 3 }, s.doc.classes()[0].index);
  s.batch(() => setTextLink(s, t, DRAWING_STAMP));
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(linkOf(s.doc, t), DRAWING_STAMP);
  assert.equal(str(s, t).endsWith(` ${today}`), true, "the stamp ends with today's date");
  assert.equal(linkOf(s.doc, t), DRAWING_STAMP, "a stamp is a link");
}

console.log(`textFields: checks passed (${PARAMETERS.length} parameters)`);
