// Checks, from web/: `npx tsx packages/vwx/src/layerView.check.ts`
// A layer's saved view: a perspective's eye is the stored distance behind the plane the view is drawn on, a layer first
// put in a perspective takes Vectorworks' normal distance for its scale, and what is written reads back.

import { readFileSync } from "node:fs";
import { openVwx } from "./index.ts";
import { blankDrawing } from "./blank.ts";
import { f64, setF64 } from "./bytes.ts";
import { PLAN_VIEW, readLayerView, writeLayerView } from "./layerView.ts";
import type { LayerView, Vec3 } from "./types.ts";
import { wasm } from "./wasm.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}
const near = (a: Vec3, b: Vec3): boolean => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

// looking down to the right at 45 degrees, from the front
const s = Math.SQRT1_2;
const axes = { right: [1, 0, 0], up: [0, s, s], toward: [0, -s, s] } as const;
const eye: Vec3 = [4000, -9000, 6000];

/** a layer's record at 1:`scale`, as Vectorworks leaves one in a perspective: the plane's origin, the distance and the matrix */
function stored(plane: Vec3, distance: number, projection = 1, scale = 50): Uint8Array {
  const d = new Uint8Array(0x2ca);
  const m = [axes.right, axes.up, axes.toward];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) setF64(d, 0x168 + 8 * (3 * i + j), m[j][i]);
  m.forEach((a, k) => setF64(d, 0x1b0 + 8 * k, -(a[0] * plane[0] + a[1] * plane[1] + a[2] * plane[2])));
  d[0x1c8] = projection;
  d[0x1ca] = 11;
  setF64(d, 0xf8, scale);
  setF64(d, 0x1cc, distance);
  setF64(d, 0x1d4, 0.99 * distance);
  return d;
}

const plane: Vec3 = [4000, -9000 + 12395.2 * s, 6000 - 12395.2 * s];
check(near(readLayerView(stored(plane, 12395.2))!.at, eye), "a perspective's eye is its distance behind the plane");
check(near(readLayerView(stored(plane, 12395.2, 0))!.at, plane), "an orthogonal view is centred on the plane's origin, whatever the distance");
check(near(readLayerView(stored(plane, 0))!.at, plane), "a perspective with no distance looks from the origin itself");

const view: LayerView = { projection: "perspective", renderMode: 11, ...axes, at: eye };
{
  const d = writeLayerView(stored(plane, 9000), view);
  check(f64(d, 0x1cc) === 9000 && near(readLayerView(d)!.at, eye), "a layer in perspective keeps its distance, and reads back the eye");
}
{
  const d = writeLayerView(stored([0, 0, 0], 247.904, 0, 100), view);
  check(Math.abs(f64(d, 0x1cc) - 24790.4) < 1e-6 && Math.abs(f64(d, 0x1d4) - 24542.496) < 1e-6, "a layer first put in perspective takes the normal distance for its scale");
  check(near(readLayerView(d)!.at, eye), "and reads back the eye");
}
{
  const from = stored(plane, 12395.2);
  const d = writeLayerView(from, { ...view, projection: "orthogonal" });
  check(f64(d, 0x1cc) === 12395.2 && near(readLayerView(d)!.at, eye), "an orthogonal view leaves the distance alone and reads back its centre");
  check(readLayerView(writeLayerView(from, PLAN_VIEW))!.at.every((v) => v === 0), "Top/Plan reads back at 0");
}

// through a drawing, saved and opened, as TypeScript reads it and then as vwx.wasm does
for (const by of ["", " (vwx.wasm)"]) {
  if (by) await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
  const session = openVwx(blankDrawing("mm"));
  const layer = session.doc.layers()[0];
  session.setLayerView(layer.id, view);
  const back = openVwx(session.doc.toBytes()).doc.layers()[0].view;
  check(back?.projection === "perspective" && near(back.at, eye), `a drawing saved in a perspective opens at the same eye${by}`);
}

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
