// The error a run_script call returns when its script throws part way (scriptFailure.ts): the edits made before it stay, and
// each is an undo step. Run with: npx tsx src/features/agents/scriptFailure.check.ts

import { scriptFailure } from "./scriptFailure.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

const err = "TypeError (line 4): x is not a function";
check(scriptFailure(err, 0) === err, "with no edit made, the error is as it was");
const one = scriptFailure(err, 1);
check(one.startsWith(err) && /1 change before it stayed/.test(one), `one edit before the error says it stayed (${one})`);
const three = scriptFailure(err, 3);
check(/3 changes before it stayed/.test(three), "several edits are counted");
check(/Undo/.test(three) && /one at a time/.test(three), "it says that Undo takes them back, one step at a time");

if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("scriptFailure.check.ts: all checks passed");
