// Checks an agent's edit batch (editBatch.ts): a refused step doesn't stop the others, the message names each refusal
// (ten at most, then "and N more"), and one refusal keeps its own message. A fake setLayerScale refuses the scales below
// zero. Run with: node_modules/.bin/tsx src/features/agents/editBatch.check.ts

import { runEdits } from "./editBatch.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

const applied: number[] = [];
const setLayerScale = (step: unknown[]): number => {
  const scale = Number(step[2]);
  if (scale < 0) throw new Error(`scale ${scale} is negative`);
  applied.push(scale);
  return scale;
};

const steps = (scales: number[]): unknown[][] => scales.map((s) => ["setLayerScale", "L", s]);
const messageOf = (f: () => unknown): string => {
  try {
    f();
    return "";
  } catch (err) {
    return (err as Error).message;
  }
};

// every step fine: each result in order
check(runEdits(steps([1, 2, 3]), setLayerScale).join(",") === "1,2,3", "a batch with no refusal returns each step's result");

// one refusal: its own message, as before
const one = messageOf(() => runEdits(steps([1, -4, 3]), setLayerScale));
check(one === "scale -4 is negative", `one refusal keeps its own message (got "${one}")`);

// three refusals out of twenty: all three named, the good ones still run
const twenty = Array.from({ length: 20 }, (_, i) => (i === 3 || i === 8 || i === 14 ? -1 : i + 1));
applied.length = 0;
const three = messageOf(() => runEdits(steps(twenty), setLayerScale));
check(three.startsWith("3 of 20 edits refused"), "three refusals are counted out of twenty");
check(three.includes("step 4 (setLayerScale)") && three.includes("step 9 (setLayerScale)") && three.includes("step 15 (setLayerScale)"), "each refused step is named by its number");
check(!three.includes("more"), "no 'and N more' when there are ten or fewer");
check(applied.length === 17, `the other seventeen still ran before the throw (ran ${applied.length})`);

// twelve refusals: ten named, then the count of the rest
const twelve = Array.from({ length: 12 }, () => -2);
const many = messageOf(() => runEdits(steps(twelve), setLayerScale));
check(many.split("\n").filter((l) => l.startsWith("step ")).length === 10, "ten refusals are named");
check(many.endsWith("and 2 more"), `the rest are counted (got tail "${many.slice(-20)}")`);

if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all ok");
