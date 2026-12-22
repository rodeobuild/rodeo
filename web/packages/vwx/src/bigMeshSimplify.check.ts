// Simplify Mesh on a mesh of more faces than a function call can take arguments (it threw "Maximum call stack size
// exceeded" from about 120,000 faces, 2026-12-22), and undone again.
//   npx tsx packages/vwx/src/bigMeshSimplify.check.ts

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";

const N = 400;
const session = openVwx(blankDrawing("mm"), "big.vwx");
const layer = session.doc.layers()[0]!.id;
/** A wavy sheet of N × N squares, two triangles each. */
const faces: number[][] = [];
const at = (i: number, j: number): number[] => [i * 10, j * 10, 50 * Math.sin(i / 9) * Math.cos(j / 7)];
for (let i = 0; i < N; i++)
  for (let j = 0; j < N; j++) {
    faces.push([...at(i, j), ...at(i + 1, j), ...at(i + 1, j + 1)]);
    faces.push([...at(i, j), ...at(i + 1, j + 1), ...at(i, j + 1)]);
  }
const id = session.addMeshes(layer, [faces])[0]!;
const r = session.simplifyMeshes([id], 0.8);
const left = session.simplifyMeshes([id], 1, true).before;
if (r.simplified !== 1 || r.before !== faces.length || !(r.after > 130_000 && r.after < r.before) || left !== r.after) throw new Error(`simplified wrongly: ${JSON.stringify(r)}, ${left} left`);
session.undo();
const back = session.simplifyMeshes([id], 1, true).before;
if (back !== faces.length) throw new Error(`undo left ${back} faces of ${faces.length}`);
console.log(`ok   ${faces.length} faces simplified to ${r.after}, and undone`);
