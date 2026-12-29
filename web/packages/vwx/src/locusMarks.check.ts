// Checks where a 3D locus's cross is in the 3D model (model3d.ts isMark). Run from web/:
//   npx tsx packages/vwx/src/locusMarks.check.ts
// On a layer, or in a symbol of loci alone, it shows. In a symbol that shows faces it is a mark, as Vectorworks' renders
// leave it out, unless the symbol is open for editing; the model tree the 3D exports read keeps it, as a point.

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "locus.vwx");
const doc = s.doc;
const layer = doc.layers()[0].id;
/** the crosses (lines without faces) an object shows in 3D */
const crosses = (id: string): number => doc.model3d().filter((m) => m.objectId === id && !m.triangles.length && m.edges.length === 18).length;

const [free] = s.add3DLoci(layer, [[0, 0, 0]]);
check(crosses(free) === 1, "a locus on a layer shows its cross");

const [box] = s.extrudeObjects([s.addObject(layer, { kind: "rect", x0: 3000, y0: 0, x1: 4000, y1: 1000 })], 2500);
const [mark] = s.add3DLoci(layer, [[3500, 500, 3000]]);
const inst = s.createSymbol([box, mark], "Locus check", { x: 3000, y: 0 });
check(doc.model3d().some((m) => m.objectId === inst && m.triangles.length > 0) && crosses(inst) === 0, "in a symbol with a box, the box shows and the locus doesn't");
const top = Math.max(...doc.model3d().filter((m) => m.objectId === inst).flatMap((m) => [...m.triangles, ...m.edges]).filter((_, i) => i % 3 === 2));
check(top === 2500, `the placed symbol ends at the box's top (${top})`);

const index = doc.symbolDefs().find((d) => d.name === "Locus check")!.index;
const open = doc.openSymbol(index)!;
check(doc.model3d().some((m) => m.layerId === open && !m.triangles.length && m.edges.length === 18), "open for editing, the symbol's locus shows");
doc.openSymbol(null);

const points = s.createSymbol(s.add3DLoci(layer, [[0, 0, 0], [100, 0, 0]]), "Points check", { x: 0, y: 0 });
check(crosses(points) === 2, "a symbol of loci alone shows them");

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
