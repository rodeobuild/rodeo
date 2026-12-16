// A mesh model too big to spread into one call goes into a drawing: addMeshModel with 200,000 parts in one
// node (a building's STEP file comes in as tens of thousands of parts, Grow's as more). Run from web/:
//   npx tsx packages/vwx/src/meshModelBig.check.ts

import { flatFaces } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";

const PARTS = 200_000;
const session = openVwx(blankDrawing("mm"), "big-mesh.vwx");
const layer = session.doc.layers()[0];
const parts = Array.from({ length: PARTS }, (_, i) => flatFaces([[i * 10, 0, 0, i * 10 + 5, 0, 0, i * 10, 5, 0]]));
let failure = "";
let made = 0;
try {
  made = session.addMeshModel(layer.id, { symbols: [], top: { parts } }).meshes;
} catch (err) {
  failure = String(err);
}
const ok = !failure && made === PARTS;
console.log(`${ok ? "ok  " : "FAIL"} ${PARTS.toLocaleString("en")} parts in one node go in (${made.toLocaleString("en")} meshes${failure ? `; ${failure.slice(0, 120)}` : ""})`);
console.log(ok ? "all passed" : "1 failed");
process.exitCode = ok ? 0 : 1;
