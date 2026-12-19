// The ground block's grass blades, moved from kinds/groundBlock.ts: up to 240 short strokes on the block's top, each a
// base and a tip on paper. grassBlades routes to site.wasm (module 27, op 2705, ../rust/src/ground_study.rs), one call
// a block; grassBladesTs is its TypeScript body, which the module answers to the bit. The strokes are drawn in the editor.

import { NO_WASM } from "@rodeo.build/format";
import { unit } from "./soilBoundaries.ts";
import { wasm } from "./wasm.ts";

/** cos 30 degrees, the isometric sheet's x factor (the block's isoOf). */
export const COS30 = Math.cos(Math.PI / 6);

/** The blades of a block's top, width by breadth metres at scale s: four numbers a blade (base x, base y, tip x, tip y), on paper. */
export function grassBlades(width: number, breadth: number, s: number): Float64Array {
  const out = wasm.call(2705, [width, breadth, s, COS30]);
  if (out === NO_WASM) return grassBladesTs(width, breadth, s);
  return out as Float64Array;
}

/** grassBlades in TypeScript: the block's point on paper for two made-up positions a blade, and its lean and height. */
export function grassBladesTs(width: number, breadth: number, s: number): Float64Array {
  const n = Math.min(240, Math.max(30, Math.round(width * breadth * 10)));
  const len = s * 0.18;
  const shift = COS30 * ((width - breadth) / 2) * s;
  const out = new Float64Array(4 * n);
  for (let i = 0; i < n; i++) {
    // the block's isoOf (x across, y back, z 0) scaled by s, shifted to centre the block
    const x = unit(i, 11) * width;
    const y = unit(i, 12) * breadth;
    const baseX = (x - y) * COS30 * s - shift;
    const baseY = ((x + y) / 2 + 0) * s;
    const lean = (unit(i, 13) - 0.5) * len * 0.6;
    const h = len * (0.7 + 0.6 * unit(i, 14));
    out.set([baseX, baseY, baseX + lean, baseY + h], 4 * i);
  }
  return out;
}
