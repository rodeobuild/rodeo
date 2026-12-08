// Checks the files kept with a drawing (drawingSources.ts): ids, order, the extras, that a source's edited flag
// turns on at the drawing's first edit step only, a restore keeping ids and flags, a replaced blob, and which source
// is the unchanged original of a format. A fake session with onStep stands in for the EditSession; no DOM.
// Run from web/: npx tsx src/app/drawingSources.check.ts

import assert from "node:assert/strict";
import type { EditSession } from "@rodeo.build/vwx";
import { keepSource, replaceSourceBlob, restoreSources, sourcesOf, unchangedSource, watchEdits } from "./drawingSources.ts";

let checks = 0;
function check(label: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve(fn()).then(() => {
    checks++;
    void label;
  });
}

/** A session that only has onStep, and a way to make an edit step. */
function fakeSession(): { session: EditSession; step: () => void; subscribers: () => number } {
  const listeners = new Set<() => void>();
  const session = {
    onStep(cb: () => void): () => void {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  } as unknown as EditSession;
  return { session, step: () => [...listeners].forEach((cb) => cb()), subscribers: () => listeners.size };
}

await check("keepSource: ids s1, s2 per drawing, in order, unchanged and not edited", () => {
  const { session } = fakeSession();
  const a = keepSource(session, { name: "house.3dm", format: "3dm", role: "opened", blob: new Blob(["3dm bytes"]), extras: { "rhino-prints": { objects: [1] } } });
  const b = keepSource(session, { name: "plan.dxf", format: "dxf", role: "imported", blob: new Blob(["dxf"]) });
  assert.equal(a.id, "s1");
  assert.equal(b.id, "s2");
  assert.deepEqual(sourcesOf(session).map((s) => s.name), ["house.3dm", "plan.dxf"]);
  assert.equal(a.edited, false);
  assert.deepEqual(a.extras, { "rhino-prints": { objects: [1] } });
  assert.equal(b.role, "imported");
  assert.match(a.at, /^\d{4}-\d{2}-\d{2}T/, "at is ISO 8601");
  // another drawing has its own ids
  const other = fakeSession();
  assert.equal(keepSource(other.session, { name: "x.skp", format: "skp", role: "opened", blob: new Blob([""]) }).id, "s1");
});

await check("sourcesOf: empty for a drawing with none", () => {
  assert.deepEqual(sourcesOf(fakeSession().session), []);
});

await check("watchEdits: the first edit step marks every source edited, and only that step", () => {
  const { session, step, subscribers } = fakeSession();
  const a = keepSource(session, { name: "a.skp", format: "skp", role: "opened", blob: new Blob(["a"]) });
  watchEdits(session);
  watchEdits(session);
  assert.equal(subscribers(), 1, "watching twice subscribes once");
  assert.equal(a.edited, false, "nothing edited before a step");
  step();
  assert.equal(a.edited, true, "the first step marks it");
  assert.equal(subscribers(), 0, "and stops listening");
  const late = keepSource(session, { name: "b.skp", format: "skp", role: "imported", blob: new Blob(["b"]) });
  step();
  assert.equal(late.edited, false, "a later step doesn't mark what came in after");
});

await check("restoreSources: keeps ids, edited flags and extras; the next keep takes the next id", () => {
  const { session } = fakeSession();
  restoreSources(session, [
    { id: "s1", name: "house.3dm", format: "3dm", role: "opened", at: "2026-12-05T17:40:12.000Z", edited: true, blob: new Blob(["x"]), extras: { "rhino-prints": { objects: [] } } },
    { id: "s4", name: "b.dwg", format: "", role: "imported", at: "2026-12-05T17:41:00.000Z", edited: false, blob: new Blob(["y"]), extras: {} },
  ]);
  const got = sourcesOf(session);
  assert.deepEqual(got.map((s) => s.id), ["s1", "s4"]);
  assert.equal(got[0].edited, true);
  assert.deepEqual(got[0].extras, { "rhino-prints": { objects: [] } });
  assert.equal(keepSource(session, { name: "c.ifc", format: "ifc", role: "imported", blob: new Blob(["c"]) }).id, "s5");
});

await check("replaceSourceBlob: the source reads the new blob, others are left", async () => {
  const { session } = fakeSession();
  const a = keepSource(session, { name: "a.3dm", format: "3dm", role: "opened", blob: new Blob(["old"]) });
  const b = keepSource(session, { name: "b.3dm", format: "3dm", role: "imported", blob: new Blob(["keep"]) });
  replaceSourceBlob(session, a.id, new Blob(["new"]));
  assert.equal(await new Response(a.blob).text(), "new");
  assert.equal(await new Response(b.blob).text(), "keep");
});

await check("unchangedSource: opened, not edited, same format; none once edited, or for an imported file", () => {
  const { session, step } = fakeSession();
  keepSource(session, { name: "house.3dm", format: "3dm", role: "opened", blob: new Blob(["3dm"]) });
  keepSource(session, { name: "plan.dwg", format: "dwg", role: "imported", blob: new Blob(["dwg"]) });
  watchEdits(session);
  assert.equal(unchangedSource(session, "3dm")?.name, "house.3dm");
  assert.equal(unchangedSource(session, "dwg"), undefined, "imported files are never written back as they are");
  assert.equal(unchangedSource(session, "skp"), undefined);
  step();
  assert.equal(unchangedSource(session, "3dm"), undefined, "edited: the format writer writes it");
});

console.log(`drawingSources.check: ${checks} checks passed`);
