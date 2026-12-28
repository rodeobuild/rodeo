// Checks what goes with a drawing in its .rodeo file besides its records (fileSettings.ts): saved views, working planes,
// georeferencing and render settings go out in the file, come back in a browser that has none, and at an open the file's
// copy replaces the browser's unless only the browser's has changed since the last save. The converter passes them on.
// Run from web/: npx tsx src/app/fileSettings.check.ts

import assert from "node:assert/strict";
import { blobSource, openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { readRodeoIndex, readSettings, rodeoInMemory } from "@rodeo.build/vwx/rodeoFile";
import { readAny } from "../convert/read.ts";
import { writeAs } from "../convert/write.ts";
import { settingsOf, settingsWritten, takeSettings } from "./fileSettings.ts";
import { readRodeoFile, rodeoBlob } from "./rodeoOut.ts";

/** a browser's storage */
function browser(entries: Record<string, unknown> = {}): Storage {
  const map = new Map(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]));
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) } as unknown as Storage;
}

const NAME = "house.rodeo";
const FULL = {
  "openvwx.views.house.rodeo": [{ name: "Front door", cx: 1, cy: 2 }],
  "openvwx.workingPlanes.house.rodeo": [{ name: "Roof" }],
  "openvwx.georef.house.rodeo": { system: "utm", lat: 51.5, lon: -0.1, north: 0 },
  "openvwx.render.v1:house.rodeo": { sun: { on: true } },
};

// out in one browser, back in another
const one = browser({ ...FULL, "openvwx.views.other.rodeo": [{ name: "Not this" }] });
(globalThis as { localStorage?: Storage }).localStorage = one;
const session = openVwx(blankDrawing("mm"), NAME);
const file = new File([await rodeoBlob(session, NAME)], NAME);
const opened = await readRodeoFile(file, null);
assert.deepEqual(opened.settings, { views: FULL["openvwx.views.house.rodeo"], workingPlanes: FULL["openvwx.workingPlanes.house.rodeo"], georef: FULL["openvwx.georef.house.rodeo"], render: FULL["openvwx.render.v1:house.rodeo"] });
const two = browser();
takeSettings(NAME, opened.settings, two);
assert.deepEqual(settingsOf(NAME, two), opened.settings, "another browser has them all");

// opened under a new name, they come under it
takeSettings("copy.rodeo", opened.settings, two);
assert.deepEqual(settingsOf("copy.rodeo", two), opened.settings);

// a view added here and not saved to the file: it stays at the next open
two.setItem("openvwx.views.house.rodeo", JSON.stringify([{ name: "Front door" }, { name: "Mine" }]));
takeSettings(NAME, opened.settings, two);
assert.equal((settingsOf(NAME, two).views as unknown[]).length, 2, "an unsaved view stays");

// the file changed on another computer: its copy comes in
const newer = { ...opened.settings, views: [{ name: "Theirs" }] };
settingsWritten(NAME, settingsOf(NAME, two), two);
takeSettings(NAME, newer, two);
assert.deepEqual(settingsOf(NAME, two).views, newer.views, "the file's newer views come in");

// another drawing of the same name, with none of its own, doesn't take the last one's
takeSettings(NAME, {}, two);
assert.deepEqual(settingsOf(NAME, two), {}, "an empty set clears what a drawing of the same name left");

// a file from before, with no entry: what is here stays
takeSettings(NAME, null, one);
assert.equal((settingsOf(NAME, one).views as unknown[]).length, 1, "an older file changes nothing");
const old = await rodeoInMemory({ app: "Rodeo", model: (s) => session.doc.write(s) });
const oldSrc = blobSource(new File([old.sink.blob()], NAME));
assert.equal(await readSettings(oldSrc, await readRodeoIndex(oldSrc)), null, "no entry reads as none");

// the converter and the agents' file tools read a Rodeo file and write one: they go through
const read = await readAny(new Uint8Array(await file.arrayBuffer()), NAME);
const wrote = await writeAs(read, "rodeo");
const back = await readRodeoFile(new File([wrote.bytes as BlobPart], NAME), null);
assert.deepEqual(back.settings, opened.settings, "converted, they are still in it");

console.log("fileSettings.check: all checks passed");
