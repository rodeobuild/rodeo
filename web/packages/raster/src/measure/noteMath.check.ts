// Checks of noteMath.ts: the hit test at a zoom, the panel's next and previous with wrap, which note
// is shown after a delete, and the record's text in and out.
// Run with: cd web && npx tsx src/app/raster/measure/noteMath.check.ts

import assert from "node:assert/strict";
import { colorOrDefault, cssPerPixel, DEFAULT_NOTE_COLOR, indexOfNote, insidePicture, iconSidePixels, neighbourAfterDelete, nextIndex, noteAt, parseNotes, previousIndex, serializeNotes, type Note } from "./noteMath.ts";

let failures = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name}\n     ${(e as Error).message}`);
  }
}

function note(id: string, x: number, y: number, extra: Partial<Note> = {}): Note {
  return { id, x, y, author: "Cal", color: "#ffd400", text: "", time: 1000, ...extra };
}

check("the icon is 16 screen pixels whatever the zoom", () => {
  // at 1 CSS px per canvas pixel the icon is 16 canvas pixels; zoomed in 4x it is 4
  assert.equal(iconSidePixels(1), 16);
  assert.equal(iconSidePixels(4), 4);
  assert.equal(iconSidePixels(0.5), 32);
});

check("cssPerPixel: view scale times the drawing width per picture pixel", () => {
  // a 2100 px picture drawn 300 units wide at 2 CSS px per unit: 2 * 300 / 2100
  assert.ok(Math.abs(cssPerPixel(2, 300, 2100) - 2 / 7) < 1e-9);
});

check("hit test: a point inside the icon's square hits it, one outside misses", () => {
  const notes = [note("a", 10, 10)];
  assert.equal(noteAt(notes, { x: 20, y: 20 }, 1), 0, "inside at 1:1");
  assert.equal(noteAt(notes, { x: 26, y: 10 }, 1), 0, "right edge at 1:1 (16 px wide)");
  assert.equal(noteAt(notes, { x: 27, y: 20 }, 1), -1, "past the right edge");
  assert.equal(noteAt(notes, { x: 9, y: 20 }, 1), -1, "left of the corner");
});

check("hit test keeps the icon the same size on screen at other zooms", () => {
  const notes = [note("a", 10, 10)];
  // zoomed in 4x (4 CSS px per canvas pixel): the icon is 4 canvas pixels
  assert.equal(noteAt(notes, { x: 13, y: 13 }, 4), 0);
  assert.equal(noteAt(notes, { x: 15, y: 13 }, 4), -1);
  // zoomed out 1:4 (0.25 CSS px per canvas pixel): the icon is 64 canvas pixels
  assert.equal(noteAt(notes, { x: 70, y: 70 }, 0.25), 0);
  assert.equal(noteAt(notes, { x: 75, y: 70 }, 0.25), -1);
});

check("hit test: where notes overlap, the one made last is hit", () => {
  const notes = [note("first", 10, 10), note("second", 14, 14)];
  assert.equal(noteAt(notes, { x: 15, y: 15 }, 1), 1);
  assert.equal(noteAt(notes, { x: 11, y: 11 }, 1), 0);
});

check("next wraps from the last note to the first", () => {
  assert.equal(nextIndex(3, 0), 1);
  assert.equal(nextIndex(3, 1), 2);
  assert.equal(nextIndex(3, 2), 0);
  assert.equal(nextIndex(3, -1), 0);
  assert.equal(nextIndex(0, 0), -1);
});

check("previous wraps from the first note to the last", () => {
  assert.equal(previousIndex(3, 2), 1);
  assert.equal(previousIndex(3, 1), 0);
  assert.equal(previousIndex(3, 0), 2);
  assert.equal(previousIndex(3, -1), 2);
  assert.equal(previousIndex(0, 0), -1);
});

check("after a delete the note before it is shown, else the first, else none", () => {
  // 3 notes, the middle one (index 1) goes: 2 are left and index 0 is shown
  assert.equal(neighbourAfterDelete(1, 2), 0);
  // the first goes: the new first shows
  assert.equal(neighbourAfterDelete(0, 2), 0);
  // the last of 3 goes: the one before it, now the last
  assert.equal(neighbourAfterDelete(2, 2), 1);
  // the only note goes
  assert.equal(neighbourAfterDelete(0, 0), -1);
});

check("indexOfNote finds a note by its id, or -1", () => {
  const notes = [note("a", 0, 0), note("b", 0, 0)];
  assert.equal(indexOfNote(notes, "b"), 1);
  assert.equal(indexOfNote(notes, "zz"), -1);
  assert.equal(indexOfNote(notes, null), -1);
});

check("a point is on the picture only inside its pixel size", () => {
  assert.equal(insidePicture({ x: 0, y: 0 }, 2100, 1500), true);
  assert.equal(insidePicture({ x: 2099.5, y: 1499.5 }, 2100, 1500), true);
  assert.equal(insidePicture({ x: 2100, y: 10 }, 2100, 1500), false);
  assert.equal(insidePicture({ x: -1, y: 10 }, 2100, 1500), false);
});

check("the record text reads back the notes it was written from", () => {
  const notes = [note("n1", 12.5, 40, { text: "Check the header\nwith Peter", author: "Cal Bass", color: "#ff0000", time: 1764600000000 }), note("n2", 0, 0)];
  const back = parseNotes(serializeNotes(notes));
  assert.deepEqual(back, notes);
});

check("parse keeps the good notes and leaves out what is not a note", () => {
  const raw = JSON.stringify([{ id: "ok", x: 1, y: 2 }, { x: 1, y: 2 }, { id: "nopos", x: "a", y: 2 }, null, "text"]);
  const list = parseNotes(raw);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "ok");
  assert.equal(list[0].text, "");
  assert.equal(list[0].author, "");
  assert.equal(list[0].color, DEFAULT_NOTE_COLOR);
});

check("parse gives nothing for a missing, broken or non-array record", () => {
  assert.deepEqual(parseNotes(undefined), []);
  assert.deepEqual(parseNotes("{not json"), []);
  assert.deepEqual(parseNotes('{"id":"x"}'), []);
  assert.deepEqual(parseNotes("[]"), []);
});

check("a colour that is not #rrggbb is the default yellow", () => {
  assert.equal(colorOrDefault("#FF0000"), "#ff0000");
  assert.equal(colorOrDefault("red"), DEFAULT_NOTE_COLOR);
  assert.equal(colorOrDefault("#fff"), DEFAULT_NOTE_COLOR);
  assert.equal(colorOrDefault(7), DEFAULT_NOTE_COLOR);
});

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all note checks passed");
