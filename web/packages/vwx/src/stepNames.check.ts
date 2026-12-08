// Checks the names of undo steps (nameSteps, stepNames), which the History palette lists. Run from web/:
//   npx tsx packages/vwx/src/stepNames.check.ts
// Steps made after a mark take a name, steps before it keep theirs, undo and redo move names between
// the lists, a joined step keeps the first one's name, and a step no command named reads null.

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"));
const layer = s.createLayer("Pictures", "design", 1);
const box = (x: number) => ({ kind: "polygon" as const, points: [{ x, y: 0 }, { x: x + 10, y: 0 }, { x: x + 10, y: 10 }], closed: true });

const base = s.stepNames().undo.length;
let mark = s.recordedSteps;
const a = s.addObject(layer, box(0));
s.nameSteps(mark, "Rectangle");
mark = s.recordedSteps;
s.addObject(layer, box(20));
s.setObjectName(a, "First");
s.nameSteps(mark, "Paste");
s.addObject(layer, box(40));
let names = s.stepNames();
check(JSON.stringify(names.undo.slice(base)) === JSON.stringify(["Rectangle", "Paste", "Paste", null]), `named in order (${JSON.stringify(names.undo.slice(base))})`);
check(names.redo.length === 0, "nothing to redo");

s.undo();
s.undo();
names = s.stepNames();
check(JSON.stringify(names.undo.slice(base)) === JSON.stringify(["Rectangle", "Paste"]), "undo takes the newest off");
check(JSON.stringify(names.redo) === JSON.stringify(["Paste", null]), `redo lists the next first (${JSON.stringify(names.redo)})`);

// naming after an undo names nothing: no step was made
mark = s.recordedSteps;
s.nameSteps(mark, "Undo");
s.redo();
s.nameSteps(mark, "Redo");
names = s.stepNames();
check(names.undo.at(-1) === "Paste", "redo keeps the step's own name");

// a follow-on joins the last step and keeps its name
s.redo();
mark = s.recordedSteps;
s.addObject(layer, box(60));
s.nameSteps(mark, "Brush Tool");
const depth = s.undoDepth;
s.followOn(() => s.addObject(layer, box(80)));
names = s.stepNames();
check(s.undoDepth === depth && names.undo.at(-1) === "Brush Tool", "a follow-on keeps the first step's name");

// joined steps take the first name among them
mark = s.recordedSteps;
const from = s.undoDepth;
s.addObject(layer, box(100));
s.addObject(layer, box(120));
s.nameSteps(s.recordedSteps - 1, "Levels");
s.joinSince(from);
names = s.stepNames();
check(s.undoDepth === from + 1 && names.undo.at(-1) === "Levels", "joined steps keep a name");

console.log(failures ? `${failures} failed` : "all ok");
if (failures) process.exit(1);
