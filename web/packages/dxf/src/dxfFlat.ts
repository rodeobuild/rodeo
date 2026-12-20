// The entities dxf.wasm sends as flat arrays (rust/src/flat.rs, operation 7), made back into the DxfEntity objects read.ts makes:
// the same keys in the same order, the same values to the bit. Each entity the flat form does not give (its shape code is
// EXTRA) comes whole from `extras`, in order. Reading the arrays costs far less than the module's Value tree did, and the
// objects are the same ones.

import type { DxfEntity, DxfShape, DxfStyle } from "./read.ts";
import type { Pt } from "@rodeo.build/vwx/types";

/** The shape code flat.rs gives an entity sent whole in `extras`. */
const EXTRA = 255;

/** The entities as dxf.wasm gives them (see flat.rs for each field). */
export interface FlatEntities {
  count: number;
  types: string[];
  typeIdx: Uint32Array;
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
  fonts: string[];
  handles: string[];
  extras: DxfEntity[];
  /** the entity indexes that have a gradient (ascending), and the gradients in that order */
  gradientAt: Uint32Array;
  gradients: DxfStyle["gradient"][];
}

/** flat.rs's F_* bits. */
const F_INDEX = 1;
const F_OPACITY = 2;
const F_HANDLE = 4;
const F_CLOSED = 8;
const F_WEIGHT = 16;
const F_FONT = 32;
const F_WIDTH = 64;
const F_OBLIQUE = 128;

/** The style of one entity, with the keys walk.rs gives in its order: color, weight, lineType, index, opacity. */
function styleOf(fl: number, color: number, index: number, weight: number, opacity: number): DxfStyle {
  const w = fl & F_WEIGHT ? weight : null;
  if (fl & F_INDEX) {
    return fl & F_OPACITY ? { color, weight: w, lineType: null, index, opacity } : { color, weight: w, lineType: null, index };
  }
  return fl & F_OPACITY ? { color, weight: w, lineType: null, opacity } : { color, weight: w, lineType: null };
}

/** The point at index `at` of xy (its x at 2 * at). */
function pointOf(xy: Float64Array, at: number): Pt {
  return { x: xy[2 * at]!, y: xy[2 * at + 1]! };
}

/** n points from xy, from the point at `from` (its x at 2 * from). */
function pointsOf(xy: Float64Array, from: number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let k = 0; k < n; k++) out.push({ x: xy[2 * (from + k)]!, y: xy[2 * (from + k) + 1]! });
  return out;
}

/** The DxfEntity list of a drawing's flat entities, in order. */
export function entitiesOf(f: FlatEntities): DxfEntity[] {
  const out: DxfEntity[] = [];
  let pt = 0;
  let ring = 0;
  let num = 0;
  let text = 0;
  let font = 0;
  let handle = 0;
  let extra = 0;
  let gradient = 0;
  for (let i = 0; i < f.count; i++) {
    const fl = f.flags[i]!;
    const code = f.shapes[i]!;
    if (code === EXTRA) {
      out.push(f.extras[extra++]!);
      continue;
    }
    const style = styleOf(fl, f.color[i]!, f.index[i]!, f.weight[i]!, f.opacity[i]!);
    if (gradient < f.gradientAt.length && f.gradientAt[gradient] === i) {
      // a gradient is the last key of the style, as walk.rs puts it
      (style as { gradient?: unknown }).gradient = f.gradients[gradient++];
    }
    const n = f.counts[i]!;
    const type = f.types[f.typeIdx[i]!]!;
    const layer = f.layers[f.layerIdx[i]!]!;
    let shape: DxfShape;
    switch (code) {
      case 0:
        shape = { kind: "point", at: { x: f.nums[num]!, y: f.nums[num + 1]! } };
        num += 2;
        break;
      case 1:
        shape = { kind: "line", a: { x: f.nums[num]!, y: f.nums[num + 1]! }, b: { x: f.nums[num + 2]!, y: f.nums[num + 3]! } };
        num += 4;
        break;
      case 2:
        shape = { kind: "polyline", points: pointsOf(f.xy, pt, n), closed: (fl & F_CLOSED) !== 0 };
        pt += n;
        break;
      case 3:
        shape = {
          kind: "arc",
          center: { x: f.nums[num]!, y: f.nums[num + 1]! },
          radius: f.nums[num + 2]!,
          startAngle: f.nums[num + 3]!,
          sweepAngle: f.nums[num + 4]!,
        };
        num += 5;
        break;
      case 4: {
        // the keys in walk.rs's order: the six, then font, widthFactor and oblique when they are set
        const t: { kind: "text"; at: Pt; text: string; height: number; rotation: number; hAlign: number; vAlign: number; font?: string; widthFactor?: number; oblique?: number } = {
          kind: "text",
          at: { x: f.nums[num]!, y: f.nums[num + 1]! },
          text: f.texts[text++]!,
          height: f.nums[num + 2]!,
          rotation: f.nums[num + 3]!,
          hAlign: f.nums[num + 4]!,
          vAlign: f.nums[num + 5]!,
        };
        num += 6;
        if (fl & F_FONT) t.font = f.fonts[font++]!;
        if (fl & F_WIDTH) t.widthFactor = f.nums[num++]!;
        if (fl & F_OBLIQUE) t.oblique = f.nums[num++]!;
        shape = t;
        break;
      }
      case 6: {
        const segments: [Pt, Pt][] = [];
        for (let k = 0; k < n; k++) {
          segments.push([pointOf(f.xy, pt), pointOf(f.xy, pt + 1)]);
          pt += 2;
        }
        shape = { kind: "strokes", segments };
        break;
      }
      default: {
        const rings: Pt[][] = [];
        for (let r = 0; r < n; r++) {
          const m = f.ringSizes[ring++]!;
          rings.push(pointsOf(f.xy, pt, m));
          pt += m;
        }
        shape = { kind: "fill", rings };
      }
    }
    if (fl & F_HANDLE) {
      out.push({ type, layer, shape, style, handle: f.handles[handle++]! });
    } else {
      out.push({ type, layer, shape, style });
    }
  }
  return out;
}
