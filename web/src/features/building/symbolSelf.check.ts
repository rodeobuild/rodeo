// Checks that a symbol can't be made to hold itself: a symbol can't be placed in itself, pasted into itself,
// or placed in one that already holds it (directly or through another symbol). Run from web/:
//   node_modules/.bin/tsx src/features/building/symbolSelf.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
/** whether fn throws the refusal (not some other error) */
const refuses = (fn: () => unknown): boolean => {
  try {
    fn();
    return false;
  } catch (err) {
    return /inside itself/.test(String(err));
  }
};

/** the symbol definitions by index (the document types do not show them) */
const symbolsOf = (s: ReturnType<typeof openVwx>): Map<number, unknown> => (s.doc as unknown as { symbols: Map<number, unknown> }).symbols;
const s = openVwx(blankDrawing("mm"), "symbols.vwx");
const layer = s.doc.layers()[0].id;
const line = s.addObject(layer, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } });
const instX = s.createSymbol([String(line)], "Xsym");
const keysX = [...symbolsOf(s).keys()];
const xIdx = keysX[0];
const containerX = s.doc.openSymbol(xIdx)!; // the definition being edited, as Edit Symbol opens it

// a symbol placed in its own definition, and pasted into it
check(refuses(() => s.insertSymbol(containerX, xIdx, { x: 0, y: 0 })), "a symbol can't be placed in its own definition");
const copyOfX = s.copyObjects([instX]);
check(refuses(() => s.pasteObjects(containerX, copyOfX, 0, 0)), "a copy of a symbol can't be pasted into its own definition");

// Y holds X (made from an instance of X and a line); then X can't take Y, by placing or by paste
const line2 = s.addObject(layer, { kind: "line", a: { x: 0, y: 500 }, b: { x: 1000, y: 500 } });
const instX2 = s.insertSymbol(layer, xIdx, { x: 5000, y: 0 });
const instY = s.createSymbol([instX2, String(line2)], "Ysym");
const yIdx = [...symbolsOf(s).keys()].find((k) => !keysX.includes(k))!;
check(yIdx !== undefined, "a symbol made from an instance of another is made");
check(refuses(() => s.insertSymbol(containerX, yIdx, { x: 0, y: 0 })), "a symbol that holds X can't be placed in X");
check(refuses(() => s.pasteObjects(containerX, s.copyObjects([instY]), 0, 0)), "a symbol that holds X can't be pasted into X");

console.log(failures ? `${failures} failed` : "all checks passed");
process.exit(failures ? 1 : 0);
