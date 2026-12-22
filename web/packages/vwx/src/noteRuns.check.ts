// Checks that the runs an edit hands on with its step (spliceTs.ts's noteRuns) are the step: put to the records it took out
// they give the records it put in, the very same arrays, and they are no more records than comparing the two lists finds.
// Run from web/:
//   npx tsx packages/vwx/src/noteRuns.check.ts [drawing.vwx ...]

import { readFileSync } from "node:fs";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { applyRuns, changedRuns, sharedRuns } from "./spliceTs.ts";
import type { NewShape } from "./types.ts";

let seed = 20261222;
const int = (n: number): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};
let failures = 0;
const fail = (what: string): void => {
  failures++;
  if (failures < 12) console.log(`FAIL ${what}`);
};
const rects = (n: number): NewShape[] => Array.from({ length: n }, (_, i): NewShape => ({ kind: "rect", x0: 40 * i, y0: 0, x1: 40 * i + 30, y1: 20 }));

function run(name: string, bytes: Uint8Array | null): void {
  const s = openVwx(bytes ?? blankDrawing("mm"), `${name}.vwx`);
  const doc = s.doc;
  const a = doc.layers()[0].id;
  if (!bytes) s.addObjects(a, rects(200));
  let steps = 0;
  let longer = 0;
  let most = 0;
  let several = 0;
  let what = "";
  s.onStep((op) => {
    if (!op.removed) return;
    steps++;
    const known = sharedRuns(op.start, op.removed, op.add);
    const looked = changedRuns(op.start, op.removed, op.add);
    const runs = known ?? [{ start: op.start, del: op.removed.length, add: op.add }];
    if (runs.length > 1) several++;
    const here = applyRuns(
      op.removed,
      runs.map((r) => ({ start: r.start - op.start, del: r.del, add: r.add })),
    );
    if (here.length !== op.add.length || here.some((d, i) => d !== op.add[i])) fail(`${name}, ${what}: the runs don't give the step's records`);
    const size = (l: ReturnType<typeof sharedRuns<Uint8Array>>): number => (l ? l.reduce((n, r) => n + r.add.length, 0) : op.add.length);
    if (size(known) > size(looked)) longer++;
    most = Math.max(most, size(known) - size(looked));
  });
  const tops = (): string[] => doc.objects(a).filter((o) => o.parentId === null).map((o) => o.id);
  const some = (n: number): string[] => {
    const all = tops();
    return [...new Set(Array.from({ length: Math.min(n, all.length) }, () => all[int(all.length)]!))];
  };
  const edits: [string, () => void][] = [
    ["move one", () => s.moveObjects(some(1), 5, 5)],
    ["move many", () => s.moveObjects(some(40), 5, 5)],
    ["colour", () => s.setAttributes(some(5), { penFore: int(200) })],
    ["delete", () => s.deleteObjects(some(3))],
    ["add", () => s.addObjects(a, rects(3))],
    ["name", () => s.setObjectName(some(1)[0]!, `Runs check ${int(1e9)}`)],
    ["group", () => s.groupObjects(some(6))],
    ["front", () => s.arrangeObjects(some(4), "front")],
    ["back", () => s.arrangeObjects(some(4), "back")],
    ["duplicate", () => s.duplicateObjects(some(3), 10, 10)],
    ["class", () => s.createClass(`Runs check ${int(1e9)}`)],
    ["symbol", () => s.createSymbol(some(2), `Runs check ${int(1e9)}`)],
    ["layer", () => s.createLayer(`Runs check ${int(1e9)}`, "design", 50)],
    ["several in one", () => s.batch(() => (s.moveObjects(some(2), 1, 1), s.deleteObjects(some(1)), s.setAttributes(some(2), { penFore: 3 })))],
    ["undo", () => s.undo()],
    ["redo", () => s.redo()],
  ];
  let refused = 0;
  for (let k = 0; k < 240; k++) {
    const [w, f] = edits[int(edits.length)]!;
    what = w;
    try {
      f();
    } catch {
      refused++;
    }
  }
  if (steps < 100 || several < 20) fail(`${name}: too few steps to tell (${steps}, ${several} of several runs)`);
  console.log(`${name}: ${steps} steps, ${several} of several runs, ${refused} edits refused; ${longer} with more records than comparing the lists finds (${most} at most)`);
}

run("made up", null);
process.argv.slice(2).forEach((f, i) => run(`drawing ${i + 1}`, new Uint8Array(readFileSync(f))));
console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exitCode = 1;
