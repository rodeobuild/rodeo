// Checks EditSession.addObjectGroups (edit.ts) under Node. Run from web/:
//   npx tsx packages/vwx/src/addObjectGroups.check.ts
// With GUIDs and addresses made the same each run, groups added in one change give the drawing, byte for byte,
// and the ids that addObjects gives called once per group: on two layers, the same layer twice
// apart, per-shape classes and attributes, empty groups, inside a batch and out. One undo takes
// them all back. A group that can't be made (an unknown layer, class or kind of shape) throws with
// nothing made, even after groups that could, and nothing made means no undo step.

import { blankDrawing } from "./blank.ts";
import { setQuickPlacing } from "./edit.ts";
import { openVwx } from "./index.ts";
import type { EditSession, NewShape, ObjectGroup } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// GUIDs and new addresses from seeds: two sessions made the same way get the same ones
let seed = 1;
let spread = 7;
Math.random = () => (spread = (Math.imul(spread, 1103515245) + 12345) >>> 0) / 2 ** 32;
const realCrypto = globalThis.crypto;
Object.defineProperty(globalThis, "crypto", {
  value: {
    ...realCrypto,
    subtle: realCrypto.subtle,
    getRandomValues: <T extends ArrayBufferView | null>(a: T): T => {
      const b = a as unknown as Uint8Array;
      for (let i = 0; i < b.length; i++) b[i] = (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24;
      return a;
    },
    randomUUID: realCrypto.randomUUID.bind(realCrypto),
  },
  configurable: true,
});

const shapes = (dx: number, n: number): NewShape[] =>
  Array.from({ length: n }, (_, i): NewShape => {
    const x = dx + 40 * i;
    switch (i % 4) {
      case 0:
        return { kind: "rect", x0: x, y0: 0, x1: x + 30, y1: 20 };
      case 1:
        return { kind: "line", a: { x, y: 0 }, b: { x: x + 30, y: 25 } };
      case 2:
        return { kind: "polygon", points: [{ x, y: 0 }, { x: x + 30, y: 0 }, { x: x + 15, y: 30 }], closed: true };
      default:
        return { kind: "arc", center: { x: x + 15, y: 15 }, radius: 10, startAngle: 0, sweepAngle: 360 };
    }
  });

/** A drawing with two layers and two classes of its own, from the same seed each time. */
function fresh(): { s: EditSession; a: string; b: string; walls: number; doors: number } {
  seed = 1;
  spread = 7;
  // new GUIDs come from a pool of random bytes drawn 64 KB at a time (edit.ts guidPool): empty it, or this drawing takes
  // the last one's leftover bytes rather than the reseeded source's
  setQuickPlacing(true);
  const s = openVwx(blankDrawing("mm"), "groups-check.vwx");
  const a = s.doc.layers()[0].id;
  const b = s.createLayer("Second", "design", 50);
  const walls = s.createClass("Walls");
  const doors = s.createClass("Doors");
  return { s, a, b, walls, doors };
}

/** The groups the checks add, on fresh()'s layers and classes. */
function groupsOf(a: string, b: string, walls: number, doors: number): ObjectGroup[] {
  return [
    { layerId: a, shapes: shapes(0, 5), classIndex: [walls, undefined, doors, walls, doors], attrs: [{ fillPattern: 0 }, undefined, { lineWeight: 35 }, undefined, { fillPattern: 1, fillBack: 3, fillFore: 3 }] },
    { layerId: b, shapes: shapes(300, 3), classIndex: doors, attrs: { lineWeight: 18 } },
    { layerId: a, shapes: [], classIndex: walls },
    { layerId: a, shapes: shapes(600, 4) },
    { layerId: b, shapes: shapes(900, 2), classIndex: [undefined, walls] },
  ];
}

const same = (x: Uint8Array, y: Uint8Array): boolean => x.length === y.length && x.every((v, i) => v === y[i]);

for (const batched of [false, true]) {
  const how = batched ? "inside a batch" : "on their own";
  const one = fresh();
  const callIds = (() => {
    const run = () => groupsOf(one.a, one.b, one.walls, one.doors).map((g) => one.s.addObjects(g.layerId, g.shapes, g.classIndex, g.attrs));
    return batched ? one.s.batch(run) : run();
  })();
  const two = fresh();
  const before = two.s.doc.toBytes();
  const groupIds = (() => {
    const run = () => two.s.addObjectGroups(groupsOf(two.a, two.b, two.walls, two.doors));
    return batched ? two.s.batch(run) : run();
  })();
  check(same(one.s.doc.toBytes(), two.s.doc.toBytes()), `${how}: the drawing is byte for byte the one a call per group makes`);
  check(JSON.stringify(callIds) === JSON.stringify(groupIds), `${how}: each group's ids are the ones its call returns`);
  check(groupIds[2].length === 0 && groupIds.flat().length === 14, `${how}: an empty group gives no ids, the others one an object`);
  const listed = (s: EditSession, layer: string) => s.doc.objects(layer).map((o) => o.id).join();
  check(listed(one.s, one.a) === listed(two.s, two.a) && listed(one.s, one.b) === listed(two.s, two.b), `${how}: each layer lists its objects in the same order`);
  two.s.undo();
  check(same(two.s.doc.toBytes(), before), `${how}: one undo takes every group back`);
}

// a group that can't be made: nothing is made, by the groups before it either, and no undo step
for (const [what, bad] of [
  ["an unknown layer", { layerId: "no-such-layer", shapes: shapes(0, 1) }],
  ["an unknown class", { layerId: "", shapes: shapes(0, 2), classIndex: 9999 }],
  ["a kind of shape there is none of", { layerId: "", shapes: [...shapes(0, 2), { kind: "blob" } as unknown as NewShape] }],
  ["more classes than shapes", { layerId: "", shapes: shapes(0, 2), classIndex: [undefined, undefined, undefined] }],
] as const) {
  const { s, a, b, walls, doors } = fresh();
  const before = s.doc.toBytes();
  const undoable = s.canUndo();
  let threw = false;
  try {
    s.addObjectGroups([...groupsOf(a, b, walls, doors), { ...bad, layerId: bad.layerId || b }]);
  } catch {
    threw = true;
  }
  check(threw && same(s.doc.toBytes(), before) && s.canUndo() === undoable, `${what} throws with nothing made and no undo step`);
}

// nothing to make: no change
{
  const { s, a } = fresh();
  const before = s.doc.toBytes();
  const steps = s.canUndo();
  const out = s.addObjectGroups([{ layerId: a, shapes: [] }]);
  check(out.length === 1 && out[0].length === 0 && same(s.doc.toBytes(), before) && s.canUndo() === steps, "groups with no shapes change nothing");
  check(s.addObjectGroups([]).length === 0 && same(s.doc.toBytes(), before), "no groups change nothing");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
