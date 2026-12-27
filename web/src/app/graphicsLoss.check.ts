// Checks what happens when the browser loses the graphics card (graphicsLoss.ts): the drawings are copied at once
// and the person is told in one line, each time it happens. Under Node: npx tsx src/app/graphicsLoss.check.ts
import { graphicsLost } from "./graphicsLoss.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (ok) console.log(`ok   ${what}`);
  else {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const view = { closest: (selector: string): unknown => (selector === ".view3d-canvas" ? {} : null) };
let copies = 0;
const said: string[] = [];
const recovery = { copyPending: async (): Promise<void> => void copies++ };
const say = (message: string): void => void said.push(message);

graphicsLost(view, recovery, say);
check(copies === 1, "a lost graphics card copies every pending drawing at once");
check(said.length === 1 && said[0]!.length > 0 && !said[0]!.includes("\n"), "the person is told in one line");
graphicsLost(view, recovery, say);
check(copies === 2 && said.length === 2, "each loss is copied and said again");
graphicsLost(view, null, say);
check(said.length === 3, "with no autosave running the person is still told");

graphicsLost({ closest: () => null }, recovery, say);
graphicsLost(null, recovery, say);
check(said.length === 3 && copies === 2, "a render's canvas letting its context go says nothing");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all graphicsLoss checks passed");
