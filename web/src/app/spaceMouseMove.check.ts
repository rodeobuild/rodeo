// A 3D mouse's reports read, and the move they make. Run: npx tsx src/app/spaceMouseMove.check.ts
import { strict as assert } from "node:assert";
import { AT_REST, capAfter, moveOf, type CapState } from "./spaceMouseMove.ts";

const report = (...values: number[]): DataView => {
  const view = new DataView(new ArrayBuffer(values.length * 2));
  values.forEach((v, i) => view.setInt16(i * 2, v, true));
  return view;
};
const bytes = (...values: number[]): DataView => new DataView(Uint8Array.from(values).buffer);

// the older models send the push and the turn apart, the newer ones both in one report
let cap = capAfter(AT_REST, 1, report(350, -20, 7));
assert.deepEqual(cap.push, [350, -20, 7]);
cap = capAfter(cap, 2, report(-350, 0, 12));
assert.deepEqual([cap.push, cap.turn], [[350, -20, 7], [-350, 0, 12]]);
cap = capAfter(cap, 1, report(1, 2, 3, 4, 5, 6));
assert.deepEqual([cap.push, cap.turn], [[1, 2, 3], [4, 5, 6]]);
assert.equal(capAfter(cap, 3, bytes(0b10, 0b1)).buttons, 0x102);
assert.equal(capAfter(cap, 3, bytes(0, 0, 0, 0x80)).buttons, 0x80000000, "the last button isn't a minus sign");
// a report too short, or of another kind, changes nothing
assert.equal(capAfter(cap, 1, bytes(1, 2)), cap);
assert.equal(capAfter(cap, 23, bytes(80)), cap);

const held = (push: [number, number, number], turn: [number, number, number] = [0, 0, 0]): CapState => ({ push, turn, buttons: 0 });
const in3d = { plan: false, speed: 1, reversed: false };
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

// at rest, or with a hand lying on the cap, nothing moves
assert.equal(moveOf(AT_REST, 0.016, in3d), null);
assert.equal(moveOf(held([15, -15, 10], [20, 0, -20]), 0.016, in3d), null);

// the model held in the hand: pushed right it goes right, pressed it goes down, pulled near it comes nearer
assert.ok(near(moveOf(held([350, 0, 0]), 1, in3d)!.right, 1));
assert.ok(moveOf(held([0, 0, 350]), 1, in3d)!.up < 0);
assert.ok(moveOf(held([0, 350, 0]), 1, in3d)!.zoom > 1);
// its top tilted toward you turns the model the same way; twisted clockwise from above, so does the model
assert.ok(moveOf(held([0, 0, 0], [350, 0, 0]), 1, in3d)!.aboutX > 0);
assert.ok(moveOf(held([0, 0, 0], [0, 0, 350]), 1, in3d)!.aboutZ < 0);
// leaning it sideways does nothing: the model stays upright
assert.equal(moveOf(held([0, 0, 0], [0, 350, 0]), 1, in3d), null);

// on the plan, away is up the sheet and lifted is nearer; turning does nothing
const plan = { ...in3d, plan: true };
assert.ok(moveOf(held([0, -350, 0]), 1, plan)!.up > 0);
assert.ok(moveOf(held([0, 0, -350]), 1, plan)!.zoom > 1);
assert.equal(moveOf(held([0, 0, 0], [350, 350, 350]), 1, plan), null);

// a half push is well under half the speed; past the end is the end; the speed and Reverse
const half = moveOf(held([175, 0, 0]), 1, in3d)!.right;
assert.ok(half > 0.1 && half < 0.3, String(half));
assert.ok(near(moveOf(held([900, 0, 0]), 1, in3d)!.right, 1));
assert.ok(near(moveOf(held([350, 0, 0]), 1, { ...in3d, speed: 2 })!.right, 2));
const back = moveOf(held([350, 350, 0]), 1, { ...in3d, reversed: true })!;
assert.ok(back.right < 0 && back.zoom < 1);
// two short pictures make the same zoom as one long one
const z = (t: number): number => moveOf(held([0, 200, 0]), t, in3d)!.zoom;
assert.ok(near(z(0.02) * z(0.03), z(0.05)));

console.log("all passed");
