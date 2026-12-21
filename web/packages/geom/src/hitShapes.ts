// The shape hits of a click (hittest.ts's hitsShape for each candidate object), in geom.wasm (module 69, op 6900,
// rust/src/hit_shapes.rs) once the program hands the module over, and in TypeScript (hitsTs) until then. The editor packs
// every candidate's points once per click (the header in the Rust file) and reads one 1 or 0 per candidate back.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { distToPolylineTs, pointInPolygonTs } from "./geom.ts";
import { wasm } from "./wasm.ts";

const HITS_OP = 6900;

/** The candidates' hits for a click at (px, py) within tol: the packed records (see the header), then one 1 or 0 each. */
export function hitShapes(records: Float64Array): Float64Array {
  const out = wasm.call(HITS_OP, records);
  return out !== NO_WASM ? (out as Float64Array) : hitsTs(records);
}

/** The TypeScript body of hitShapes, on the same records. */
export function hitsTs(v: Float64Array): Float64Array {
  const p: Pt = { x: v[0], y: v[1] };
  const tol = v[2];
  const out: number[] = [];
  let i = 3;
  while (i < v.length) {
    const flags = v[i];
    const n = v[i + 1];
    const pts: Pt[] = [];
    for (let j = 0; j < n; j++) pts.push({ x: v[i + 2 + 2 * j], y: v[i + 3 + 2 * j] });
    i += 2 + 2 * n;
    const closed = (flags & 1) === 1;
    const filled = (flags & 2) === 2;
    const hit = distToPolylineTs(p, pts, closed) <= tol || (closed && filled && pts.length > 2 && pointInPolygonTs(p, pts));
    out.push(hit ? 1 : 0);
  }
  return Float64Array.from(out);
}
