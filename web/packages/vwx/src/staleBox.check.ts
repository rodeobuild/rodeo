// Checks, from web/: `npx tsx packages/vwx/src/staleBox.check.ts`
// Vectorworks keeps an object's 2D bounds as the view it was last drawn in shows them, so a layer left in a
// perspective leaves rectangles, ovals and circles with a box that is another size and somewhere else, or with none.
// Plan must draw them where their own frame (centre and ends) says. And an extrude laid on its side is seen from
// above along its whole length, not as its profile squashed flat. Made-up drawings only; the records are patched to
// what such a save holds.

import { readFileSync } from "node:fs";
import { openVwx } from "./index.ts";
import { blankDrawing } from "./blank.ts";
import { setF64 } from "./bytes.ts";
import { rectFrameIn } from "./geometry.ts";
import type { Rec } from "./records.ts";
import { wasm } from "./wasm.ts";
import type { EditSession, ObjectInfo } from "./types.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

type Box = [number, number, number, number];
const boxIs = (o: ObjectInfo | undefined | null, want: Box): boolean => {
  const b = o?.shape?.bbox;
  return !!b && [b.x0, b.y0, b.x1, b.y1].every((v, i) => Math.abs(v - want[i]) < 1e-6);
};
const boxOf = (o: ObjectInfo | undefined | null): string => JSON.stringify(o?.shape?.bbox);

/** the drawing saved and read again with its records patched by `patch` */
function patched(s: EditSession, patch: (s: EditSession) => void): EditSession {
  patch(s);
  return openVwx(s.doc.toBytes());
}
const recordOf = (s: EditSession, id: string): { data: Uint8Array; parent: { data: Uint8Array } } => (s.doc as unknown as { rec(id: string): never }).rec(id);
/** the cached 2D box, stored top, left, bottom, right */
const setBox = (d: Uint8Array, [x0, y0, x1, y1]: Box): void => [y1, x0, y0, x1].forEach((v, i) => setF64(d, 0x68 + 8 * i, v));
const VIEW: Box = [-913.4, 617.2, -611.9, 655.5];
const EMPTY = [-Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE];

function cases(by: string): void {
  for (const where of [`on the layer${by}`, `in an extrude${by}`]) {
    let s = openVwx(blankDrawing("mm"));
    const layer = s.doc.layers()[0].id;
    const ids = s.addObjects(layer, [
      { kind: "rect", x0: 100, y0: 200, x1: 3300, y1: 340 },
      { kind: "rect", x0: 100, y0: 500, x1: 700, y1: 1100 },
      { kind: "roundrect", x0: 100, y0: 1200, x1: 900, y1: 1600, rx: 50, ry: 50 },
      { kind: "arc", center: { x: 5000, y: 5000 }, radius: 80, startAngle: 0, sweepAngle: 360 },
    ]);
    if (where.startsWith("in")) s.extrudeObjects(ids, 40);
    s = patched(s, (d) => {
      setBox(recordOf(d, ids[0]).data, VIEW);
      EMPTY.forEach((v, i) => setF64(recordOf(d, ids[1]).data, 0x68 + 8 * i, v));
      setBox(recordOf(d, ids[2]).data, VIEW);
      setBox(recordOf(d, ids[3]).data, VIEW);
    });
    const want: [string, Box][] = [
      ["a rectangle with a 3D view's box", [100, 200, 3300, 340]],
      ["a rectangle with an empty box", [100, 500, 700, 1100]],
      ["a rounded rectangle with a 3D view's box", [100, 1200, 900, 1600]],
      ["a circle with a 3D view's box", [4920, 4920, 5080, 5080]],
    ];
    want.forEach(([what, box], i) => {
      const o = s.doc.object(ids[i]);
      check(boxIs(o, box), `${what} ${where} is drawn by its own frame (${boxOf(o)})`);
    });
  }

  // an extrude 6000 long on its side: its z axis along x, its profile's x up
  {
    let s = openVwx(blankDrawing("mm"));
    const layer = s.doc.layers()[0].id;
    const [profile] = s.addObjects(layer, [{ kind: "rect", x0: 0, y0: 0, x1: 160, y1: 80 }]);
    s.extrudeObjects([profile], 6000);
    s = patched(s, (d) => {
      const extrude = recordOf(d, profile).parent.data;
      // the frame's rows are the images of its x, y and z axes, then where its origin goes
      [0, 0, -1, 0, 1, 0, 1, 0, 0, 1000, 2000, 500].forEach((v, i) => setF64(extrude, 0xcc + 8 * i, v));
    });
    const o = s.doc.object(profile);
    check(boxIs(o, [1000, 2000, 7000, 2080]), `an extrude on its side shows its length in plan${by} (${boxOf(o)})`);
  }
}

// a rectangle's record cut off after its box, in an extrude: no frame to read, and no failure
{
  const data = new Uint8Array(0x90);
  [1100, 100, 500, 700].forEach((v, i) => setF64(data, 0x68 + 8 * i, v));
  const rec = { type: 3, data, parent: { type: 24, data: new Uint8Array(0x400) } } as unknown as Rec;
  let frame: unknown;
  try {
    frame = rectFrameIn(rec);
  } catch (e) {
    frame = e;
  }
  check(frame === null, "a rectangle's record cut short in an extrude has no frame");
}

// as TypeScript reads it, then as vwx.wasm builds the object index
cases("");
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
cases(" (vwx.wasm)");

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
