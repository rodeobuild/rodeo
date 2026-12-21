// Timing of four edit flows that go through Model.splicedRecs (model.ts) on a blank drawing: one object added (200
// commits), 10,000 objects added in one commit (an import), 1,000 objects deleted, 1,000 objects moved. Each flow runs on
// a fresh session whose object index is built first; best of three. Run from web/ with the node profiler to see
// splicedRecs' own time:
//   npx tsx packages/vwx/src/recordSplice.speed.ts </dev/null
// (a timing script, not a check: nothing here is compared to a reference)

import { readFileSync } from "node:fs";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { wasm } from "./wasm.ts";
import type { EditSession } from "./types.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const N = Number(process.env.SPLICE_SPEED_OBJECTS ?? 10_000);
const rect = (i: number) => {
  const x = (i % 100) * 1000;
  const y = Math.floor(i / 100) * 1000;
  return { kind: "rect" as const, x0: x, y0: y, x1: x + 800, y1: y + 800 };
};

/** A blank drawing with a layer and N rectangles in it; saved, so each flow opens the same copy. */
function base(): { bytes: Uint8Array; layer: string; ids: string[] } {
  const s = openVwx(blankDrawing("mm"), "splice.vwx");
  const layer = s.createLayer("Splice", "design", 1);
  const ids = s.addObjects(layer, Array.from({ length: N }, (_, i) => rect(i)));
  return { bytes: s.doc.toBytes(), layer, ids };
}

const b = base();
const open = (): EditSession => {
  const s = openVwx(b.bytes, "splice.vwx");
  (s.doc as unknown as { rec(id: string): unknown }).rec(b.ids[0]);
  return s;
};

const flows: { name: string; run: (s: EditSession) => void }[] = [
  {
    name: "add 1 object, 200 times",
    run: (s) => {
      for (let i = 0; i < 200; i++) s.addObject(b.layer, rect(N + i));
    },
  },
  {
    name: `add ${N} objects in one commit`,
    run: (s) => {
      s.addObjects(b.layer, Array.from({ length: N }, (_, i) => rect(N + i)));
    },
  },
  {
    name: "delete 1,000 objects",
    run: (s) => s.deleteObjects(b.ids.slice(0, 1000)),
  },
  {
    name: "move 1,000 objects",
    run: (s) => s.moveObjects(b.ids.slice(0, 1000), 100, 100),
  },
];

for (const f of flows) {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const s = open();
    const t = performance.now();
    f.run(s);
    best = Math.min(best, performance.now() - t);
  }
  console.log(`${f.name.padEnd(34)} ${best.toFixed(1)} ms (best of 3)`);
}
