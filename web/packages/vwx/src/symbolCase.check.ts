// Checks that a name given to a symbol isn't another's in other letters, as AutoCAD has it for blocks: "chair" next to
// "Chair" is refused on New Symbol, Duplicate and Rename. A symbol copied in from another drawing keeps its name.
// Run from web/:
//   npx tsx packages/vwx/src/symbolCase.check.ts
// Nothing is drawn; the session is the blank drawing.

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** true when `f` throws (the session refuses the name) */
function refused(f: () => unknown): boolean {
  try {
    f();
    return false;
  } catch {
    return true;
  }
}

const s = openVwx(blankDrawing("mm"), "symbol-case.vwx");
const layer = s.createLayer("Symbol case check", "design", 50);
const rect = (x: number) => s.addObject(layer, { kind: "rect", x0: x, y0: 0, x1: x + 1000, y1: 1000 });
const indexOf = (name: string): number => s.doc.symbolDefs().find((d) => d.name === name)!.index;

s.createSymbol([rect(0)], "Chair");
s.createSymbol([rect(2000)], "Table");
check(refused(() => s.createSymbol([rect(4000)], "chair")), "New Symbol: 'chair' refused while 'Chair' exists");
check(refused(() => s.createSymbol([rect(6000)], "CHAIR")), "New Symbol: 'CHAIR' refused while 'Chair' exists");
check(refused(() => s.duplicateSymbol(indexOf("Chair"), "chair")), "Duplicate: 'chair' refused as a copy of 'Chair'");
check(!refused(() => s.duplicateSymbol(indexOf("Chair"), "Chair2")), "Duplicate: 'Chair2' allowed");
check(refused(() => s.renameResource(indexOf("Table"), "chair")), "Rename: 'Table' to 'chair' refused while 'Chair' exists");
check(!refused(() => s.renameResource(indexOf("Table"), "Dining")), "Rename: 'Table' to 'Dining' allowed");
check(!refused(() => s.renameResource(indexOf("Chair"), "CHAIR")), "Rename: 'Chair' to 'CHAIR', its own name, allowed");
const symNames = s.doc.symbolDefs().map((d) => d.name.toLowerCase());
check(new Set(symNames).size === symNames.length, `symbol names are unique by case (${symNames.join(", ")})`);

check(!refused(() => s.importSymbol("dining", s.copySymbol(indexOf("Dining")))), "a symbol 'dining' copied in from another drawing comes in beside 'Dining'");

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
