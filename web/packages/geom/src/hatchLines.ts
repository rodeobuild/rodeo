// The hatch and tile generation of the 2D redraw (app/renderer.ts drawHatch and drawTile) and the hatch lines the
// Hatch tool cuts to an outline (app/hatchCommand.ts hatchSegments). Pure numbers: no canvas, Path2D, colour or pixel,
// which the editor keeps. The families of a hatch are packed flat (FAMILY_STRIDE numbers each) so the same bodies can
// run in geom.wasm's module 80 (../rust/src/hatch_lines.rs) and in TypeScript, with the same values to the bit.

/** Most hatch segments drawn for one object in one frame. Applied at the same point in both bodies. */
export const MAX_HATCH_SEGMENTS = 20000;
/** Most tile repeats drawn for one object in one frame. Applied at the same point in both bodies. */
export const MAX_TILE_CELLS = 4000;

/** Numbers per packed family: base.x, base.y, offset.x, offset.y, period.x, period.y, dash. */
export const FAMILY_STRIDE = 7;

/** A point, as the hatch maths reads it. */
export interface Xy {
  readonly x: number;
  readonly y: number;
}

/** One family of a hatch, in its own units: the fields the maths reads (HatchLine has them with colour and weight). */
export interface HatchFamilyGeom {
  readonly base: Xy;
  readonly offset: Xy;
  readonly period: Xy;
  readonly dash: number;
}

/** A box by its two corners. */
export interface Box4 {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** An affine frame as the canvas holds it: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export interface Frame6 {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

/** The visible hatch of one object: segment ends (x0, y0, x1, y1 per segment, in the family's frame) and, per family, its segment count (-1 when the family is left out). */
export interface VisibleHatch {
  readonly ends: Float64Array;
  readonly counts: Float64Array;
}

/** The hatch lines cut to an outline: segment ends (4 per segment), and the family each segment came from. */
export interface ClippedHatch {
  readonly ends: Float64Array;
  readonly family: Float64Array;
}

/** The families packed flat, FAMILY_STRIDE numbers each. */
export function packHatchFamilies(lines: readonly HatchFamilyGeom[]): Float64Array {
  const out = new Float64Array(lines.length * FAMILY_STRIDE);
  lines.forEach((h, f) => {
    const o = f * FAMILY_STRIDE;
    out[o] = h.base.x;
    out[o + 1] = h.base.y;
    out[o + 2] = h.offset.x;
    out[o + 3] = h.offset.y;
    out[o + 4] = h.period.x;
    out[o + 5] = h.period.y;
    out[o + 6] = h.dash;
  });
  return out;
}

/**
 * A hatch's lines inside the visible box, as drawHatch lays them: a family is left out when its period is empty or its
 * lines pack closer than `minGapPx` CSS px (at `s` CSS px per hatch unit); its lines whose across-coordinate falls in
 * the box are cut to the box along the line, then to their dashes. Segments stop at `maxSegs` across the whole hatch.
 */
export function visibleHatchLinesTs(box: Box4, fams: Float64Array, s: number, minGapPx: number, maxSegs: number): VisibleHatch {
  const corners = [box.x0, box.y0, box.x1, box.y0, box.x1, box.y1, box.x0, box.y1];
  const n = fams.length / FAMILY_STRIDE;
  const ends: number[] = [];
  const counts = new Float64Array(n);
  let segs = 0;
  for (let f = 0; f < n; f++) {
    const o = f * FAMILY_STRIDE;
    const bx = fams[o];
    const by = fams[o + 1];
    const ox = fams[o + 2];
    const oy = fams[o + 3];
    const dash = fams[o + 6];
    const len = Math.hypot(fams[o + 4], fams[o + 5]);
    if (!(len > 0)) {
      counts[f] = -1;
      continue;
    }
    const ux = fams[o + 4] / len;
    const uy = fams[o + 5] / len;
    // spacing between neighbouring lines, across them
    const gap = oy * ux - ox * uy;
    if (Math.abs(gap) * s < minGapPx) {
      counts[f] = -1;
      continue;
    }
    // lines j whose across-coordinate falls inside the visible box
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 8; i += 2) {
      const v = ((corners[i + 1] - by) * ux - (corners[i] - bx) * uy) / gap;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const on = dash * len;
    let count = 0;
    for (let j = Math.ceil(lo); j <= hi && segs < maxSegs; j++) {
      const qx = bx + j * ox;
      const qy = by + j * oy;
      let t0 = Infinity;
      let t1 = -Infinity;
      for (let i = 0; i < 8; i += 2) {
        const t = (corners[i] - qx) * ux + (corners[i + 1] - qy) * uy;
        t0 = Math.min(t0, t);
        t1 = Math.max(t1, t);
      }
      if (dash >= 1) {
        ends.push(qx + t0 * ux, qy + t0 * uy, qx + t1 * ux, qy + t1 * uy);
        segs++;
        count++;
        continue;
      }
      if (on <= 0) continue;
      for (let m = Math.floor(t0 / len); m * len <= t1 && segs < maxSegs; m++) {
        const a = Math.max(t0, m * len);
        const e = Math.min(t1, m * len + on);
        if (e <= a) continue;
        ends.push(qx + a * ux, qy + a * uy, qx + e * ux, qy + e * uy);
        segs++;
        count++;
      }
    }
    counts[f] = count;
  }
  return { ends: Float64Array.from(ends), counts };
}

/**
 * The cell origins of a tile over the visible box, as drawTile lays them: the cell indices of the box's corners (solved
 * against u and v), one cell more each way, row by row (i outer, j inner), at most MAX_TILE_CELLS. Each origin is the
 * (e, f) of the repeat's frame: frame.e + frame.a·sx + frame.c·sy, frame.f + frame.b·sx + frame.d·sy, with
 * sx = i·u.x + j·v.x and sy = i·u.y + j·v.y.
 */
export function tileCellOriginsTs(box: Box4, u: Xy, v: Xy, frame: Frame6): Float64Array {
  const det = u.x * v.y - v.x * u.y;
  const corners = [box.x0, box.y0, box.x1, box.y0, box.x1, box.y1, box.x0, box.y1];
  let i0 = Infinity;
  let i1 = -Infinity;
  let j0 = Infinity;
  let j1 = -Infinity;
  for (let n = 0; n < 8; n += 2) {
    const i = (v.y * corners[n] - v.x * corners[n + 1]) / det;
    const j = (u.x * corners[n + 1] - u.y * corners[n]) / det;
    i0 = Math.min(i0, i);
    i1 = Math.max(i1, i);
    j0 = Math.min(j0, j);
    j1 = Math.max(j1, j);
  }
  const out: number[] = [];
  let cells = 0;
  for (let i = Math.floor(i0) - 1; i <= Math.ceil(i1) + 1 && cells < MAX_TILE_CELLS; i++) {
    for (let j = Math.floor(j0) - 1; j <= Math.ceil(j1) + 1 && cells < MAX_TILE_CELLS; j++) {
      cells++;
      const sx = i * u.x + j * v.x;
      const sy = i * u.y + j * v.y;
      out.push(frame.e + frame.a * sx + frame.c * sy, frame.f + frame.b * sx + frame.d * sy);
    }
  }
  return Float64Array.from(out);
}

/**
 * The Hatch tool's cut: each family's lines through an outline (even-odd: each line is cut where it crosses an edge,
 * then to its dashes). The families are turned by `angle` degrees and scaled by `scale` (mm to drawing units), and
 * the lines start at `origin`. Null when there would be more than `max` pieces, or when the line count does not fit.
 * `family` gives each piece's family index.
 */
export function clippedHatchLinesTs(outline: Float64Array, fams: Float64Array, origin: Xy, angle: number, scale: number, max: number): ClippedHatch | null {
  const t = (angle * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const turn = (x: number, y: number): Xy => ({ x: (x * cos - y * sin) * scale, y: (x * sin + y * cos) * scale });
  const m = outline.length / 2;
  const ends: number[] = [];
  const family: number[] = [];
  const n = fams.length / FAMILY_STRIDE;
  for (let f = 0; f < n; f++) {
    const o = f * FAMILY_STRIDE;
    const dash = fams[o + 6];
    const along = turn(fams[o + 4], fams[o + 5]);
    const period = Math.hypot(along.x, along.y);
    if (!(period > 0) || !(dash > 0)) continue;
    const u = { x: along.x / period, y: along.y / period };
    const nn = { x: -u.y, y: u.x };
    const off = turn(fams[o + 2], fams[o + 3]);
    // how far apart the lines lie, across them
    const step = off.x * nn.x + off.y * nn.y;
    if (!(Math.abs(step) > 1e-9)) continue;
    const base = turn(fams[o], fams[o + 1]);
    const p0 = { x: origin.x + base.x, y: origin.y + base.y };
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < m; i++) {
      const k = ((outline[2 * i] - p0.x) * nn.x + (outline[2 * i + 1] - p0.y) * nn.y) / step;
      lo = Math.min(lo, k);
      hi = Math.max(hi, k);
    }
    if (Math.floor(hi) - Math.ceil(lo) > max) return null;
    const pieceLen = Math.min(1, dash) * period;
    for (let k = Math.ceil(lo); k <= Math.floor(hi); k++) {
      // line k runs through q along u; its dashes start at q
      const q = { x: p0.x + k * off.x, y: p0.y + k * off.y };
      const at: number[] = [];
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        const sa = (outline[2 * i] - q.x) * nn.x + (outline[2 * i + 1] - q.y) * nn.y;
        const sb = (outline[2 * j] - q.x) * nn.x + (outline[2 * j + 1] - q.y) * nn.y;
        // an edge crosses when its ends lie on different sides (a point on the line counts as below it)
        if (sa > 0 === sb > 0) continue;
        const r = sa / (sa - sb);
        at.push((outline[2 * i] + (outline[2 * j] - outline[2 * i]) * r - q.x) * u.x + (outline[2 * i + 1] + (outline[2 * j + 1] - outline[2 * i + 1]) * r - q.y) * u.y);
      }
      at.sort((x, y) => x - y);
      const piece = (s0: number, s1: number): boolean => {
        if (!(s1 - s0 > 1e-9)) return true;
        if (family.length >= max) return false;
        ends.push(q.x + u.x * s0, q.y + u.y * s0, q.x + u.x * s1, q.y + u.y * s1);
        family.push(f);
        return true;
      };
      for (let p = 0; p + 1 < at.length; p += 2) {
        const s0 = at[p];
        const s1 = at[p + 1];
        if (dash >= 1) {
          if (!piece(s0, s1)) return null;
          continue;
        }
        for (let c = Math.floor(s0 / period); c * period < s1; c++) {
          if (!piece(Math.max(s0, c * period), Math.min(s1, c * period + pieceLen))) return null;
        }
      }
    }
  }
  return { ends: Float64Array.from(ends), family: Float64Array.from(family) };
}
