// The entities dwf.wasm sends as flat arrays (rust/src/flat.rs), made back into the DxfEntity objects read.ts makes: the same
// keys in the same order, the same values to the bit. Reading the arrays costs far less than the module's Value tree did,
// and the objects are the same ones, so this is the only place they are made on the module's path.

import type { DxfEntity, DxfShape, DxfStyle } from "@rodeo.build/dxf/read";
import type { Pt } from "@rodeo.build/vwx/types";

/** A page's entities as dwf.wasm gives them (see flat.rs for each field). */
export interface FlatEntities {
  count: number;
  types: string[];
  typeIdx: Uint8Array;
  shapes: Uint8Array;
  layers: string[];
  layerIdx: Uint32Array;
  flags: Uint8Array;
  color: Float64Array;
  index: Float64Array;
  weight: Float64Array;
  opacity: Float64Array;
  counts: Uint32Array;
  ringSizes: Uint32Array;
  xy: Float64Array;
  nums: Float64Array;
  texts: string[];
}

/** The style of one entity: bit 0 index present, bit 1 weight present (else null), bit 2 opacity present; key order as read.ts. */
function styleOf(fl: number, color: number, index: number, weight: number, opacity: number): DxfStyle {
  const w = fl & 2 ? weight : null;
  if (fl & 1) {
    return fl & 4
      ? { color, index, weight: w, lineType: null, opacity }
      : { color, index, weight: w, lineType: null };
  }
  return fl & 4 ? { color, weight: w, lineType: null, opacity } : { color, weight: w, lineType: null };
}

/** n points from xy, from the point at `from` (its x at 2 * from). */
function pointsOf(xy: Float64Array, from: number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let k = 0; k < n; k++) out.push({ x: xy[2 * (from + k)]!, y: xy[2 * (from + k) + 1]! });
  return out;
}

/** The DxfEntity list of a page's flat entities, in order. */
export function entitiesOf(f: FlatEntities): DxfEntity[] {
  const out: DxfEntity[] = [];
  let pt = 0;
  let ring = 0;
  let num = 0;
  let text = 0;
  for (let i = 0; i < f.count; i++) {
    const fl = f.flags[i]!;
    const style = styleOf(fl, f.color[i]!, f.index[i]!, f.weight[i]!, f.opacity[i]!);
    let shape: DxfShape;
    const n = f.counts[i]!;
    switch (f.shapes[i]) {
      case 0:
        shape = { kind: "polyline", points: pointsOf(f.xy, pt, n), closed: (fl & 8) !== 0 };
        pt += n;
        break;
      case 1: {
        const rings: Pt[][] = [];
        for (let r = 0; r < n; r++) {
          const m = f.ringSizes[ring++]!;
          rings.push(pointsOf(f.xy, pt, m));
          pt += m;
        }
        shape = { kind: "fill", rings };
        break;
      }
      case 2:
        shape = {
          kind: "arc",
          center: { x: f.nums[num]!, y: f.nums[num + 1]! },
          radius: f.nums[num + 2]!,
          startAngle: f.nums[num + 3]!,
          sweepAngle: f.nums[num + 4]!,
        };
        num += 5;
        break;
      default:
        shape = {
          kind: "text",
          at: { x: f.nums[num]!, y: f.nums[num + 1]! },
          text: f.texts[text++]!,
          height: f.nums[num + 2]!,
          rotation: f.nums[num + 3]!,
          hAlign: f.nums[num + 4]!,
          vAlign: f.nums[num + 5]!,
        };
        num += 6;
    }
    out.push({ type: f.types[f.typeIdx[i]!]!, layer: f.layers[f.layerIdx[i]!]!, style, shape });
  }
  return out;
}

/** parsePathData's answer as dwf.wasm's operation 3 sends it (xps.rs path_data_flat): an array of these five, in order. */
export type FlatPathData = readonly [counts: Uint32Array, closed: Uint8Array, xy: Float64Array, evenOdd: boolean, unknown: number];

/** The subpaths and flags of parsePathData, made from the flat answer: the same objects, keys in the same order. */
export function pathDataOfFlat(f: FlatPathData): { subpaths: { pts: Pt[]; closed: boolean }[]; evenOdd: boolean; unknown: number } {
  const [counts, closed, xy, evenOdd, unknown] = f;
  const subpaths: { pts: Pt[]; closed: boolean }[] = new Array(counts.length);
  let p = 0;
  for (let s = 0; s < counts.length; s++) {
    const n = counts[s]!;
    const pts: Pt[] = new Array(n);
    for (let i = 0; i < n; i++, p += 2) pts[i] = { x: xy[p]!, y: xy[p + 1]! };
    subpaths[s] = { pts, closed: closed[s] === 1 };
  }
  return { subpaths, evenOdd, unknown };
}
