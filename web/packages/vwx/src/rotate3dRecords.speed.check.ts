// Timing of Rotate 3D (edit.ts rotateObjects3D) on made-up drawings: N extruded boxes (solids, one 3D record each) rotated 30 degrees about a tilted axis, each on a fresh copy of the drawing built
// here, best of three; the copy is opened and its object index built before the timing starts.
//   npx tsx packages/vwx/src/rotate3dRecords.speed.ts </dev/null   (from web/)
// Timing only (the turned values are checked by turn3dWasm.check.ts and vwxEditWasm.check.ts).

import { readFileSync } from "node:fs";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { wasm } from "./wasm.ts";
import type { EditSession } from "./types.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const N = Number(process.env.ROTATE_SPEED_OBJECTS ?? 1000);

function base(): { bytes: Uint8Array; boxes: string[] } {
  const s = openVwx(blankDrawing("mm"), "rotate.vwx");
  const layer = s.createLayer("Turn", "design", 1);
  const rects = Array.from({ length: N }, (_, i) => {
    const x = (i % 50) * 2000;
    const y = Math.floor(i / 50) * 2000;
    return { kind: "rect" as const, x0: x, y0: y, x1: x + 1000, y1: y + 1000 };
  });
  const flat = s.addObjects(layer, rects);
  const boxes = s.extrudeObjects(flat, 800);
  return { bytes: s.doc.toBytes(), boxes };
}

const b = base();
const open = (): EditSession => {
  const s = openVwx(b.bytes, "rotate.vwx");
  (s.doc as unknown as { rec(id: string): unknown }).rec(b.boxes[0]);
  return s;
};

const axis: [number, number, number] = [1, 1, 0];
const centre: [number, number, number] = [0, 0, 0];

for (const [name, ids] of [[`${N} extruded boxes`, b.boxes]] as const) {
  let best = Infinity;
  let turned = 0;
  for (let k = 0; k < 3; k++) {
    const s = open();
    const t = performance.now();
    const r = s.rotateObjects3D([...ids], axis, 30, centre);
    best = Math.min(best, performance.now() - t);
    turned = r.turned.length;
  }
  console.log(`rotate 3D, ${name}: turned ${turned}, ${best.toFixed(1)} ms (best of 3)`);
}
