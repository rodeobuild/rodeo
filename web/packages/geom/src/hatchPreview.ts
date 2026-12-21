// The Hatch editor's preview lines (paintHatch in web/src/app/hatchEditor.ts), in geom.wasm (module 44, op 4401,
// rust/src/hatch_preview.rs) once the program hands the module over, and in TypeScript (segmentsTs) until then. The
// editor draws the segments on its canvas; the numbers are here. The families are packed as hatchLines.ts packs them
// (packHatchFamilies). The answer, as Float64Array: the preview tile's span, or -1 when no family is usable; then per
// family, its segment count and the segments' four numbers each (x0, y0, x1, y1).

import { NO_WASM } from "@rodeo.build/format";
import { FAMILY_STRIDE } from "./hatchLines.ts";
import { wasm } from "./wasm.ts";

const SEGMENTS_OP = 4401;
/** Below this gap (world units) a family is not drawn. */
const MIN_SPACING = 1e-4;
/** Most segments drawn across the whole preview. */
const MAX_SEGMENTS = 40000;

/** The preview's lines for the packed families (see the header). */
export function hatchPreviewSegments(fams: Float64Array): Float64Array {
  const out = wasm.call(SEGMENTS_OP, fams);
  return out !== NO_WASM ? (out as Float64Array) : segmentsTs(fams);
}

export function segmentsTs(fams: Float64Array): Float64Array {
  const nf = Math.floor(fams.length / FAMILY_STRIDE);
  const gaps: number[] = [];
  for (let i = 0; i < nf; i++) {
    const o = i * FAMILY_STRIDE;
    const len = Math.hypot(fams[o + 4], fams[o + 5]);
    gaps.push(len > 0 ? Math.abs((fams[o + 3] * fams[o + 4] - fams[o + 2] * fams[o + 5]) / len) : 0);
  }
  const usable = gaps.filter((g) => g > MIN_SPACING);
  if (!usable.length) return Float64Array.of(-1);
  const least = Math.min(...usable);
  const span = Math.min(40 * least, Math.max(8 * least, Math.max(...usable)));
  const corners = [0, 0, span, 0, span, span, 0, span];
  const out: number[] = [span];
  let segs = 0;
  for (let i = 0; i < nf; i++) {
    const o = i * FAMILY_STRIDE;
    const bx = fams[o];
    const by = fams[o + 1];
    const ox = fams[o + 2];
    const oy = fams[o + 3];
    const px = fams[o + 4];
    const py = fams[o + 5];
    const dash = fams[o + 6];
    const len = Math.hypot(px, py);
    const gap = gaps[i];
    if (!(len > 0) || gap <= MIN_SPACING || segs >= MAX_SEGMENTS) {
      out.push(0);
      continue;
    }
    const ux = px / len;
    const uy = py / len;
    const signed = oy * ux - ox * uy;
    let lo = Infinity;
    let hi = -Infinity;
    for (let c = 0; c < 8; c += 2) {
      const v = ((corners[c + 1] - by) * ux - (corners[c] - bx) * uy) / signed;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const on = dash * len;
    const coords: number[] = [];
    for (let j = Math.ceil(lo); j <= hi && segs < MAX_SEGMENTS; j++) {
      const x = bx + j * ox;
      const y = by + j * oy;
      let t0 = Infinity;
      let t1 = -Infinity;
      for (let c = 0; c < 8; c += 2) {
        const t = (corners[c] - x) * ux + (corners[c + 1] - y) * uy;
        t0 = Math.min(t0, t);
        t1 = Math.max(t1, t);
      }
      if (dash >= 1) {
        coords.push(x + t0 * ux, y + t0 * uy, x + t1 * ux, y + t1 * uy);
        segs++;
        continue;
      }
      if (on <= 0) continue;
      for (let n = Math.floor(t0 / len); n * len <= t1 && segs < MAX_SEGMENTS; n++) {
        const a = Math.max(t0, n * len);
        const e = Math.min(t1, n * len + on);
        if (e <= a) continue;
        coords.push(x + a * ux, y + a * uy, x + e * ux, y + e * uy);
        segs++;
      }
    }
    out.push(coords.length / 4);
    for (const v of coords) out.push(v);
  }
  return Float64Array.from(out);
}
