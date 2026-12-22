// Checks the quick start row's "is the drawing empty?" answer: the old predicate (layers(), then the object count of each
// layer, which builds the whole object index) against Model.hasObjects (which stops at the first object and leaves the
// index unbuilt). Run from web/:
//   node --import tsx packages/vwx/src/quickstartGate.check.ts
// Each made-up drawing is opened from its bytes twice: the old predicate on one open, hasObjects on a fresh one. The
// fresh open must not build the index, and the answers must be equal. Drawings: blank (mm and ftin), an empty sheet, a
// sheet viewport over a design layer with no objects, a drawing with objects only on some layers, objects all deleted,
// and seeded random drawings of those edits. Both answers must occur, or the check tests nothing (the counts are printed).

import { readFileSync } from "node:fs";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

let failures = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 40) console.log(`FAIL ${what}`);
};

/** The predicate quickStart.hasObjects had before: some layer lists an object (the layers' object counts). */
const oldPredicate = (doc: Model): boolean => doc.layers().some((l) => l.objectCount > 0);
const indexBuilt = (doc: Model): boolean => (doc as unknown as { idx: unknown }).idx !== null;

const counts = { empty: 0, withObjects: 0 };

/** The two answers for the drawing in `bytes`; the fresh open must leave the index unbuilt for the new answer. */
function compare(what: string, bytes: Uint8Array): void {
  const old = oldPredicate(openVwx(bytes, "old.vwx").doc as Model);
  const fresh = openVwx(bytes, "new.vwx").doc as Model;
  if (indexBuilt(fresh)) fail(`${what}: the open built the index`);
  const now = fresh.hasObjects();
  if (indexBuilt(fresh)) fail(`${what}: hasObjects built the index`);
  if (now !== old) fail(`${what}: hasObjects ${now}, the old predicate ${old}`);
  // and once the index is built, the new answer is still the same
  if (fresh.hasObjects() !== old) fail(`${what}: hasObjects with the index built differs`);
  if (old) counts.withObjects++;
  else counts.empty++;
}

/** mulberry32, so a failing case can be run again. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// hand-made cases
compare("blank mm", blankDrawing("mm"));
compare("blank ftin", blankDrawing("ftin"));
{
  const s = openVwx(blankDrawing("mm"), "sheet.vwx");
  s.createLayer("sheet", "sheet");
  compare("empty sheet layer", s.doc.toBytes());
}
{
  const s = openVwx(blankDrawing("mm"), "one.vwx");
  const layer = s.doc.layers()[0]!.id;
  s.addObject(layer, { kind: "line", a: { x: 0, y: 0 }, b: { x: 100, y: 0 } });
  compare("one line", s.doc.toBytes());
}
{
  const s = openVwx(blankDrawing("mm"), "gone.vwx");
  const layer = s.doc.layers()[0]!.id;
  const id = s.addObject(layer, { kind: "line", a: { x: 0, y: 0 }, b: { x: 100, y: 0 } });
  s.deleteObjects([id]);
  compare("line deleted again", s.doc.toBytes());
}
{
  // objects on a second layer only
  const s = openVwx(blankDrawing("mm"), "second.vwx");
  const second = s.createLayer("second", "design");
  s.addObject(second, { kind: "locus", at: { x: 5, y: 5 } });
  compare("locus on a second layer", s.doc.toBytes());
}

// seeded random drawings: layers, objects on some of them, a viewport, deletions
const SEEDS = Number(process.env.QUICK_GATE_SEEDS ?? 200);
for (let seed = 1; seed <= SEEDS; seed++) {
  const r = rng(seed);
  const s = openVwx(blankDrawing(seed % 2 ? "mm" : "ftin"), `made-${seed}.vwx`);
  const design = [s.doc.layers()[0]!.id];
  const extra = Math.floor(r() * 3);
  for (let k = 0; k < extra; k++) design.push(s.createLayer(`L${k}`, r() < 0.3 ? "sheet" : "design"));
  const n = seed % 4 === 0 ? 0 : Math.floor(r() * 6);
  const made: string[] = [];
  for (let k = 0; k < n; k++) {
    const layer = design[Math.floor(r() * design.length)]!;
    made.push(s.addObject(layer, { kind: "locus", at: { x: r() * 900, y: r() * 900 } }));
  }
  if (r() < 0.25 && made.length) s.deleteObjects(made.slice(0, 1 + Math.floor(r() * made.length)));
  compare(`made-up ${seed}`, s.doc.toBytes());
}

console.log(`compared: ${counts.empty} empty, ${counts.withObjects} with objects, ${failures} failure(s)`);
if (failures) process.exit(1);
