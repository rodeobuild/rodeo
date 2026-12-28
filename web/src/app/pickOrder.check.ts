// Checks where a door or window in its gap goes in a click's pick-through list (pickOrder.ts withOpening), with no
// scene. Run from web/:
//   node_modules/.bin/tsx --expose-gc src/app/pickOrder.check.ts

import { withOpening } from "./pickOrder.ts";

let failed = 0;
const ok = (cond: boolean, what: string): void => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
};
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const ground = (o: string): boolean => o === "slab" || o === "wall";

// the door in the gap goes above the slab and the wall it stands on, below what is over them
ok(same(withOpening(["furniture", "slab", "wall"], "door", ground), ["furniture", "door", "slab", "wall"]), "a door goes above the floor it stands on, below what's over it");
// nothing that is ground: the door goes on the end of the list
ok(same(withOpening(["chair", "table"], "door", ground), ["chair", "table", "door"]), "no ground under the click: the door is last");
// the door is in the list already: nothing added, nothing moved
ok(same(withOpening(["slab", "door", "wall"], "door", ground), ["slab", "door", "wall"]), "a door already in the list stays where it is");
// no opening under the click: the list as it was
ok(same(withOpening(["slab", "wall"], null, ground), ["slab", "wall"]), "no opening: the list is unchanged");
// an empty list: the door alone
ok(same(withOpening([], "door", ground), ["door"]), "an empty list gives the door alone");
// the input is not changed
const input = ["slab", "wall"];
withOpening(input, "door", ground);
ok(same(input, ["slab", "wall"]), "the list passed in is not changed");

console.log(failed === 0 ? "all checks passed" : `${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
