// Checks what the undo and redo steps keep of their records (undoSteps.ts, recordDelta.ts). First the differences: random
// records of many lengths and places, changed a little, much, wholly and not at all, each side made from the other to the byte.
// Then edits: a drawing of meshes with large vertex lists (made up) and public drawings go through moves, turns, deletes,
// duplicates, joined steps, remote changes and unit changes, the steps tidied in between (as they are, cut to their runs, packed
// with no allowance), in slices that stop part way. After every step the drawing's records are digested; undo to the start and redo
// to the end, partly and wholly, must meet the same digests, tell listeners changes that turn a copy of the records
// into the drawing's, and give the same undo names and unsaved mark.
//
// Run: cd web && npx tsx packages/vwx/src/undoSteps.check.ts [file.vwx ...]

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { flatFaces } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx, type SpliceOp } from "./index.ts";
import { DELTA_FROM, deltaOf, withDelta } from "./recordDelta.ts";
import { stepRecords, type StepRecords, stepsOver, tidySteps } from "./undoSteps.ts";

let failures = 0;
let checks = 0;
function expect(what: string, ok: boolean): void {
  checks++;
  if (ok) return;
  failures++;
  if (failures < 20) console.log(`FAIL ${what}`);
}

let seed = 7;
const rnd = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return ((seed >>> 8) & 0xffffff) / 0x1000000;
};
const int = (n: number): number => Math.floor(rnd() * n);
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && Buffer.compare(a, b) === 0;

let made = 0;
for (let i = 0; i < 4000; i++) {
  const size = i % 50 === 0 ? int(DELTA_FROM) : DELTA_FROM + int(i % 7 === 0 ? 200_000 : 5000);
  const pa = int(9);
  const a = new Uint8Array(size + 16).subarray(pa, pa + size);
  for (let k = 0; k < size; k++) a[k] = int(256);
  const pb = int(9);
  const b = new Uint8Array(size + 16).subarray(pb, pb + size);
  b.set(a);
  const how = i % 5;
  if (how === 1) for (let n = int(20); n >= 0; n--) b[int(size)] = int(256);
  if (how === 2) for (let k = int(8); k < size; k += 8) b[k] = int(256);
  if (how === 3) for (let k = 0; k < size; k++) if (rnd() < 0.4) b[k] = int(256);
  if (how === 4) for (let k = 0; k < size; k++) b[k] = int(256);
  if (i % 11 === 0) b[size - 1]! ^= 255;
  const was = Uint8Array.from(a);
  const d = deltaOf(a, b);
  if (!d) {
    expect(`difference ${i}: none for a small change`, how >= 3 || size < DELTA_FROM);
    continue;
  }
  made++;
  expect(`difference ${i}: b from a`, same(withDelta(a, d), b));
  expect(`difference ${i}: a from b`, same(withDelta(b, d), a));
  expect(`difference ${i}: a left as it was`, same(a, was));
  expect(`difference ${i}: smaller`, d.length <= size * 0.75);
}
expect("records of two lengths have none", deltaOf(new Uint8Array(4000), new Uint8Array(4001)) === null);

const digest = (records: readonly Uint8Array[]): string => {
  const h = createHash("sha1");
  for (const r of records) h.update(String(r.length)).update(r);
  return h.digest("hex");
};

interface Insides {
  undoStack: StepRecords[];
  redoStack: StepRecords[];
}

let packed = 0;
let cut = 0;
let unseen = 0;
function run(name: string, bytes: Uint8Array, rounds: number): void {
  const s = openVwx(bytes, name);
  const inside = s as unknown as Insides;
  let copy = [...s.records()];
  s.onStep((op: SpliceOp) => {
    copy.splice(op.start, op.del);
    copy = [...copy.slice(0, op.start), ...op.add, ...copy.slice(op.start)];
  });
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  if (name === "made up") {
    // faces of corners each its own, so the vertex list is long
    for (let m = 0; m < 6; m++) s.addMeshes(layer, [flatFaces(Array.from({ length: 300 }, () => Array.from({ length: 9 }, () => rnd() * 5000)))]);
    s.markSaved();
  }
  const objects = (): string[] => s.doc.objects(layer).filter((o) => !o.id.includes("/")).map((o) => o.id);
  const some = (n: number): string[] => {
    const all = objects();
    return Array.from({ length: Math.min(n, all.length) }, () => all[int(all.length)]!).filter((x, k, l) => l.indexOf(x) === k);
  };
  const tidy = (): void => {
    const how = process.env.NO_TIDY ? 0 : int(4);
    if (how === 0) return;
    // in slices of a few records, as the timer's slices stop part way
    for (let k = 0; k < 10_000; k++) {
      let left = 1 + int(6);
      if (tidySteps([inside.undoStack, inside.redoStack], () => left-- <= 0, how === 1 ? undefined : 0)) break;
      if (k > 3 && how === 3) break;
    }
    for (const st of [...inside.undoStack, ...inside.redoStack]) {
      if (st.packed) packed++;
      else if (st.runs) cut++;
    }
  };
  /** the drawing and what its session says, at each undo depth */
  let states = [...Array.from({ length: s.undoDepth }, () => ({ d: "", names: "", dirty: false })), { d: digest(s.records()), names: JSON.stringify(s.stepNames().undo), dirty: s.dirty }];
  const at = (what: string): void => {
    const now = states[s.undoDepth]!;
    expect(`${name}: ${what}: the listeners' copy`, digest(copy) === digest(s.records()));
    // (a command that made two steps: the state between them was not seen)
    if (now.d === "") {
      unseen++;
      return;
    }
    expect(`${name}: ${what}: records at depth ${s.undoDepth}`, digest(s.records()) === now.d);
    expect(`${name}: ${what}: unsaved mark`, s.dirty === now.dirty);
    expect(`${name}: ${what}: step names`, JSON.stringify(s.stepNames().undo) === now.names);
  };
  for (let i = 0; i < rounds; i++) {
    const ids = some(1 + int(5));
    if (!ids.length) break;
    const depth = s.undoDepth;
    const how = int(12);
    try {
      if (how < 5) s.moveObjects(ids, [1, 0.37, -12.5, 0][int(4)]!, [0, 0, 3.3][int(3)]!);
      else if (how === 5) s.batch(() => {
        s.moveObjects(ids, 2, 2);
        s.moveObjects(some(2), 1, 0);
      });
      else if (how === 6) s.followOn(() => s.moveObjects(ids, 5, 1));
      else if (how === 7 && objects().length > 3) s.deleteObjects(ids.slice(0, 1));
      else if (how === 8) s.setUnits(i % 2 ? "Millimeters" : "Meters");
      else if (how === 9) {
        s.moveObjects(ids, 3, 0);
        s.moveObjects(ids, 0, 3);
        s.joinSince(depth);
      } else s.duplicateObjects?.(ids, 10, 10);
    } catch {
      // an object the edit doesn't take: nothing changed
    }
    if (s.undoDepth !== depth || digest(s.records()) !== states[depth]!.d) {
      states = states.slice(0, Math.min(depth, s.undoDepth) + (s.undoDepth > depth ? 1 : 0));
      while (states.length <= s.undoDepth) states.push({ d: "", names: "", dirty: false });
      states[s.undoDepth] = { d: digest(s.records()), names: JSON.stringify(s.stepNames().undo), dirty: s.dirty };
    }
    tidy();
    if (i % 4 === 3) {
      const back = 1 + int(Math.min(6, Math.max(1, s.undoDepth)));
      for (let k = 0; k < back && s.canUndo(); k++) {
        s.undo();
        at("undo");
        if (k % 2) tidy();
      }
      const again = int(back + 1);
      for (let k = 0; k < again && s.canRedo(); k++) {
        s.redo();
        at("redo");
        if (k % 2) tidy();
      }
    }
  }
  const top = s.undoDepth;
  while (s.canRedo()) s.redo();
  tidy();
  while (s.canUndo()) {
    s.undo();
    at("all the way back");
    if (int(3) === 0) tidy();
  }
  while (s.undoDepth < top) {
    s.redo();
    at("forward again");
    if (int(3) === 0) tidy();
  }
}

// the oldest steps go past the most that is kept, never the newest
{
  const steps = [5, 9, 1, 4, 3].map((bytes) => ({ ...stepRecords(0, [], []), bytes }));
  const over = (most: number): number => stepsOver(steps, most);
  expect("steps let go of", over(22) === 0 && over(21) === 1 && over(8) === 2 && over(7) === 3 && over(4) === 4 && over(1) === 4 && stepsOver([], 0) === 0);
}

for (let n = 0; n < 3; n++) run("made up", blankDrawing("mm"), 60);
for (const f of process.argv.slice(2)) run(basename(f), new Uint8Array(readFileSync(f)), 40);
expect("some steps were packed, and some only cut to their runs", packed > 0 && cut > 0);
console.log(`${checks} checks (${made} differences made; steps seen packed ${packed}, cut ${cut}; ${unseen} states not seen), ${failures} failed`);
process.exit(failures ? 1 : 0);
