// Checks, from web/: `npx tsx packages/vwx/src/cutSolidPlan.check.ts`
// A solid cut with others keeps what cut it, often far bigger than what is left. Plan shows a cut's edges where they are
// on the solid and nothing past it: a notch stops at the solid's side, a hole inside it stays whole, and a block that
// only took the top off isn't drawn. On the layer and in a symbol, as TypeScript reads it and as vwx.wasm does.

import { readFileSync } from "node:fs";
import { openVwx } from "./index.ts";
import { blankDrawing } from "./blank.ts";
import { wasm } from "./wasm.ts";
import type { ObjectInfo } from "./types.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

type Box = [number, number, number, number];
/** the outlines an object draws in plan, as "x0,y0,x1,y1", in order */
const drawn = (objects: readonly ObjectInfo[], id: string): string[] => {
  const of = new Set([id]);
  const out: string[] = [];
  for (const o of objects) {
    if (o.id !== id && !of.has(o.parentId ?? "") && !o.id.startsWith(`${id}/`)) continue;
    of.add(o.id);
    const b = o.shape?.bbox;
    if (b && o.kind !== "symbol") out.push([b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v * 1000) / 1000).join(","));
  }
  return out;
};

const BODY: Box = [0, 0, 600, 600];
const CASES: readonly { name: string; cut: Box; subtract?: boolean; want: string[] }[] = [
  { name: "a notch stops at the solid's side", cut: [400, 400, 900, 900], want: ["0,0,600,600", "400,400,600,600"] },
  { name: "a hole inside stays whole", cut: [200, 200, 300, 350], want: ["0,0,600,600", "200,200,300,350"] },
  { name: "a block over all of it isn't drawn", cut: [-500, -300, 1400, 900], want: ["0,0,600,600"] },
  { name: "a slot across it stops at both sides", cut: [250, -300, 350, 900], want: ["0,0,600,600", "250,0,350,600"] },
  { name: "solids added together stay whole", cut: [400, 400, 900, 900], subtract: false, want: ["0,0,600,600", "400,400,900,900"] },
];

function cases(by: string): void {
  for (const { name, cut, subtract = true, want } of CASES) {
    const s = openVwx(blankDrawing("mm"));
    const layer = s.doc.layers()[0].id;
    const solid = (box: Box, height: number): string => {
      const [id] = s.addObjects(layer, [{ kind: "rect", x0: box[0], y0: box[1], x1: box[2], y1: box[3] }]);
      return s.extrudeObjects([id], height)[0];
    };
    const body = solid(BODY, 900);
    // the block over all of it is lower than the solid, or nothing would be left
    const id = s.combineSolids([body, solid(cut, name.startsWith("a block") ? 400 : 900)], subtract);
    const read = openVwx(s.doc.toBytes());
    const got = drawn(read.doc.objects(layer), id);
    check(got.join(" ") === want.join(" "), `${name}${by}${got.join(" ") === want.join(" ") ? "" : `: ${got.join(" ")}`}`);
    const made = s.createSymbol([id], "Cut", { x: 0, y: 0 }) as unknown;
    const again = openVwx(s.doc.toBytes());
    const inst = again.doc.objects(layer).find((o) => o.kind === "symbol");
    const parts = inst ? drawn(again.doc.objects(layer), inst.id) : [];
    check(made !== null && parts.join(" ") === want.join(" "), `${name}, in a symbol${by}${parts.join(" ") === want.join(" ") ? "" : `: ${parts.join(" ")}`}`);
  }
}

cases("");
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
cases(" (vwx.wasm)");

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
