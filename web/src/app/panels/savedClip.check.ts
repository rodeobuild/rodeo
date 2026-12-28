// Checks a saved view's clip cube under Node. Run from web/:
//   node_modules/.bin/tsx src/app/panels/savedClip.check.ts
// A clip that was saved (on or off, with its box) reads back the same; a view saved before clips, or with a damaged clip,
// reads as having none, so the cube is left as it is when it opens; and a copy does not share the store's arrays.

import { clipOf, parseSavedClip } from "./savedClip.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

const on = parseSavedClip({ on: true, x: [0.1, 0.9], y: [0, 1], z: [0.25, 0.5] });
check(!!on && on.on === true && on.x[0] === 0.1 && on.z[1] === 0.5, "a cube that is on reads back with its box");
const off = parseSavedClip({ on: false, x: [0, 1], y: [0, 1], z: [0, 1] });
check(!!off && off.on === false, "a cube saved off reads back as off, so opening the view turns it off");
check(parseSavedClip(undefined) === undefined && parseSavedClip(null) === undefined && parseSavedClip("on") === undefined, "no clip, or a value that is not one, reads as none");
check(parseSavedClip({ on: true, x: [0, 1], y: [0, 1] }) === undefined, "a clip with no z box reads as none");
check(parseSavedClip({ on: "yes", x: [0, 1], y: [0, 1], z: [0, 1] }) === undefined, "a clip whose on is not a yes or no reads as none");
check(parseSavedClip({ on: true, x: [0, Infinity], y: [0, 1], z: [0, 1] }) === undefined, "a box with an infinite end reads as none");
check(parseSavedClip({ on: true, x: [0, 1, 2], y: [0, 1], z: [0, 1] }) === undefined, "a box with three numbers reads as none");

const store = { on: true, x: [0.2, 0.8] as const, y: [0, 1] as const, z: [0.1, 0.6] as const };
const copy = clipOf(store);
check(copy.on === true && copy.x[0] === 0.2 && copy.z[1] === 0.6, "a copy has the cube's state");
check(copy.x !== store.x && copy.z !== store.z, "and its boxes are arrays of its own");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
