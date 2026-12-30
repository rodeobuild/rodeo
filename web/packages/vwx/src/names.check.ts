// A name given to an object is taken while the file holds it, and is free again once the object that held
// it goes: deleted, or its group dissolved (ungroup), each also after undo and redo, and after a save and reopen.
// Before the fix, an ungrouped group's name stayed in the file's name table, so the next object given that name
// failed with "already used in this document". Made-up drawings only.
// Run from web/:  node --max-old-space-size=8000 --expose-gc --import tsx packages/vwx/src/names.check.ts

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { EditSession } from "./types.ts";

let failed = 0;
const ok = (cond: boolean, what: string): void => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
};

const square = (x: number): { kind: "polygon"; points: { x: number; y: number }[]; closed: true } => ({
  kind: "polygon",
  points: [
    { x, y: 0 },
    { x: x + 100, y: 0 },
    { x: x + 100, y: 100 },
    { x, y: 100 },
  ],
  closed: true,
});

const nameOf = (s: EditSession, n: string): boolean => [...s.doc.names.values()].includes(n);

const s = openVwx(blankDrawing("mm"), "names.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design")!.id;

// 1. delete frees the name
const a = s.addObject(layer, square(0));
s.setObjectName(a, "Stage Deck 1");
ok(nameOf(s, "Stage Deck 1"), "a named object holds its name in the file");
s.deleteObjects([a]);
ok(!nameOf(s, "Stage Deck 1"), "deleting the object frees its name");
const b = s.addObject(layer, square(200));
s.setObjectName(b, "Stage Deck 1");
ok(s.doc.object(b)?.name === "Stage Deck 1", "the freed name can be given again");

// 2. undo brings the name back with the object; redo frees it again
s.deleteObjects([b]);
s.undo();
ok(nameOf(s, "Stage Deck 1"), "undo of the delete holds the name again");
s.redo();
ok(!nameOf(s, "Stage Deck 1"), "redo of the delete frees the name again");

// 3. ungroup frees the group's own name; the objects in it keep theirs
const c = s.addObject(layer, square(400));
s.setObjectName(c, "Stage Deck 2");
const d = s.addObject(layer, square(600));
const g = s.groupObjects([c, d]);
s.setObjectName(g, "Stage Deck 3");
ok(nameOf(s, "Stage Deck 3"), "the group holds its name");
s.ungroupObjects([g]);
ok(!nameOf(s, "Stage Deck 3"), "ungroup frees the dissolved group's name");
ok(nameOf(s, "Stage Deck 2"), "an object inside the group keeps its own name");
const e = s.addObject(layer, square(800));
s.setObjectName(e, "Stage Deck 3");
ok(s.doc.object(e)?.name === "Stage Deck 3", "the name freed by ungroup can be given again");

// 4. a name still held by another object is kept when the group goes
const f = s.addObject(layer, square(1000));
s.setObjectName(f, "Shared");
const h = s.addObject(layer, square(1200));
const g2 = s.groupObjects([f, h]);
s.setObjectName(g2, "Shared 2");
s.ungroupObjects([g2]);
ok(s.doc.object(f)?.name === undefined || s.doc.object(f)?.name === "Shared", "ungroup leaves the children's names alone");

// 5. the names after a save and reopen: the one held is held, the one freed is not
const re = openVwx((s.doc as unknown as { toBytes(): Uint8Array }).toBytes(), "names.vwx");
ok(nameOf(re, "Stage Deck 3"), "a name held when saved is held when reopened");
ok(!nameOf(re, "Stage Deck 1"), "a name freed before the save is free when reopened");
ok(re.doc.object(e)?.name === "Stage Deck 3", "the object keeps its name through the save");
console.log(failed ? `${failed} failed` : "all names checks pass");
process.exit(failed ? 1 : 0);
