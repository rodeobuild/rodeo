// Checks that Scene.setDocument drops the held copies of a layer's cull index and pick bounds (geom.wasm module 50, ops
// 5004 to 5007), so the module's held count goes back to where it was. The layers are empty: holding is lazy, and an
// empty layer's copy is held all the same. Run from web/:
//   npx tsx src/app/sceneHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { pickMask, touchMask } from "@rodeo.build/geom/boundsIndex";
import { wasm } from "@rodeo.build/geom/wasm";

// the scene builds a Path2D per shape, which Node lacks; bounds don't need one
(globalThis as { Path2D?: unknown }).Path2D ??= class {
  ellipse(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
  rect(): void {}
  addPath(): void {}
};
const { Scene } = await import("./scene.ts");

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../../packages/geom/geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");

const a = openVwx(blankDrawing("mm"), "held-a.vwx");
const layerA = a.doc.layers().find((l) => l.kind === "design")!.id;
const b = openVwx(blankDrawing("mm"), "held-b.vwx");
const layerB = b.doc.layers().find((l) => l.kind === "design")!.id;

const scene = new Scene();
scene.setDocument(a.doc);
const base = wasm.held();
check(base === 0, `nothing held before the first ask (${base})`);

const window = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };
const cull = scene.cullIndex(layerA);
touchMask(cull.boxes, window, cull.key);
const pick = scene.pickBounds(layerA);
pickMask(pick.boxes, pick.flags, 0, 0, 1, 2, pick.key);
check(wasm.held() === base + 2, `the cull and the pick bounds are held once asked (${wasm.held()})`);

scene.setDocument(b.doc);
check(wasm.held() === base, `setDocument to another document drops both copies (${wasm.held()}, base ${base})`);

// the same again for a layer of the new document, then setDocument(null)
const cullB = scene.cullIndex(layerB);
touchMask(cullB.boxes, window, cullB.key);
const pickB = scene.pickBounds(layerB);
pickMask(pickB.boxes, pickB.flags, 0, 0, 1, 2, pickB.key);
check(wasm.held() === base + 2, `the new document's layer is held (${wasm.held()})`);
scene.setDocument(null);
check(wasm.held() === base, `setDocument(null) drops them too (${wasm.held()}, base ${base})`);

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
