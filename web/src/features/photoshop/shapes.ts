// The geometry of Photoshop's shape and fill layers, in canvas pixels (y down, as the PSD has it): the
// outlines of a layer's vector mask with each curve flattened to points, the rings a fill covers (a
// canvas rectangle when the mask is inverted, the closed outlines with it), and a gradient's map. Pure:
// no DOM, so the checks run it under Node. open.ts turns these into drawing millimetres.

import polygonClipping, { type MultiPolygon, type Pair } from "polygon-clipping";
import type { PsdGradient, PsdPaint, Rgb } from "./psd/paint.ts";
import type { PsdSubpath, PsdVectorMask } from "./psd/vector.ts";

/** A point in canvas pixels. */
export interface Px {
  readonly x: number;
  readonly y: number;
}

/** One outline: its points in canvas pixels, and whether it closes back to its first point. */
export interface Outline {
  readonly points: readonly Px[];
  readonly closed: boolean;
}

/** Points per cubic curve: enough that a curve reads as one on the canvas. */
const STEPS = 16;

/** A cubic Bezier at `t`, from `a` through the controls `c1` and `c2` to `b`. */
function bezier(a: Px, c1: Px, c2: Px, b: Px, t: number): Px {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return { x: w0 * a.x + w1 * c1.x + w2 * c2.x + w3 * b.x, y: w0 * a.y + w1 * c1.y + w2 * c2.y + w3 * b.y };
}

/**
 * A subpath as an outline: each segment from one knot's anchor to the next is a cubic from the
 * leaving control point to the next knot's preceding one, sampled; a straight segment is its end
 * only. A closed subpath's last segment goes back to the first knot.
 */
export function outlineOf(sp: PsdSubpath): Outline {
  const knots = sp.knots;
  const n = knots.length;
  const pts: Px[] = [];
  if (n === 0) return { points: pts, closed: sp.closed };
  const pt = (p: readonly [number, number]): Px => ({ x: p[0], y: p[1] });
  pts.push(pt(knots[0].anchor));
  const segments = sp.closed ? n : n - 1;
  for (let j = 0; j < segments; j++) {
    const k = knots[j];
    const next = knots[(j + 1) % n];
    const a = pt(k.anchor);
    const b = pt(next.anchor);
    const c1 = pt(k.leaving);
    const c2 = pt(next.preceding);
    const straight = c1.x === a.x && c1.y === a.y && c2.x === b.x && c2.y === b.y;
    if (straight) {
      pts.push(b);
      continue;
    }
    for (let s = 1; s <= STEPS; s++) pts.push(bezier(a, c1, c2, b, s / STEPS));
  }
  // a closed outline's last point is its first again: drop the repeat
  if (sp.closed && pts.length > 1) {
    const a = pts[0];
    const z = pts[pts.length - 1];
    if (Math.abs(a.x - z.x) < 1e-9 && Math.abs(a.y - z.y) < 1e-9) pts.pop();
  }
  return { points: pts, closed: sp.closed };
}

/** The canvas as a ring (its four corners, clockwise on screen). */
export function canvasRing(w: number, h: number): Px[] {
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
}

/**
 * The area a vector mask covers, as polygons (each its outer ring, then the holes inside it, in canvas
 * pixels). The subpaths combine in their order, each by its path operation (union, subtraction,
 * intersection or exclusive or, as psd-tools names them), each subpath filled as closed; an inverted
 * mask covers what the paths leave out of the canvas. Empty when there is no area.
 */
export function regionOf(vm: PsdVectorMask, w: number, h: number): Px[][][] {
  let acc: MultiPolygon | undefined;
  for (const sp of vm.subpaths) {
    const ring: Pair[] = outlineOf({ closed: true, knots: sp.knots, operation: sp.operation }).points.map((p) => [p.x, p.y]);
    if (ring.length < 3) continue;
    const part: MultiPolygon = [[ring]];
    if (!acc) {
      acc = part;
      continue;
    }
    // the operation numbers as Photoshop stores them: 1 union, 2 subtract, 3 intersect, 0 exclusive or
    if (sp.operation === 2) acc = polygonClipping.difference(acc, part);
    else if (sp.operation === 3) acc = polygonClipping.intersection(acc, part);
    else if (sp.operation === 0) acc = polygonClipping.xor(acc, part);
    else acc = polygonClipping.union(acc, part);
  }
  if (!acc) return [];
  if (vm.inverted) acc = polygonClipping.difference([[canvasRing(w, h).map((p): Pair => [p.x, p.y])]], acc);
  return acc.map((poly) => poly.map((r) => r.map(([x, y]): Px => ({ x, y }))));
}

/**
 * The coverage (0 or 1) of each pixel of a `w` × `h` box at (`left`, `top`) inside the regions, read at
 * each pixel's centre: even-odd over every ring, so a region's holes are clear. Row by row, the edges a
 * row crosses are sorted and each pair fills the pixels between them.
 */
export function coverageOf(regions: readonly (readonly (readonly Px[])[])[], left: number, top: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const edges: [Px, Px][] = [];
  for (const poly of regions)
    for (const ring of poly)
      for (let i = 0; i < ring.length; i++) edges.push([ring[i], ring[(i + 1) % ring.length]]);
  for (let y = 0; y < h; y++) {
    const yc = top + y + 0.5;
    const xs: number[] = [];
    for (const [a, b] of edges) if (a.y <= yc !== b.y <= yc) xs.push(a.x + ((yc - a.y) * (b.x - a.x)) / (b.y - a.y));
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, Math.ceil(xs[i] - left - 0.5));
      const to = Math.min(w - 1, Math.ceil(xs[i + 1] - left - 0.5) - 1);
      for (let x = from; x <= to; x++) out[y * w + x] = 1;
    }
  }
  return out;
}

/** The outlines a stroke runs along: every subpath, open or closed. */
export function strokeOutlines(vm: PsdVectorMask): Outline[] {
  return vm.subpaths.map(outlineOf).filter((o) => o.points.length >= 2);
}

/** A box in canvas pixels: its corners. */
export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** The box round a set of outlines' points; undefined when there are none. */
export function outlinesBox(outlines: readonly Outline[]): Box | undefined {
  let box: Box | undefined;
  for (const o of outlines)
    for (const p of o.points) box = box ? { x0: Math.min(box.x0, p.x), y0: Math.min(box.y0, p.y), x1: Math.max(box.x1, p.x), y1: Math.max(box.y1, p.y) } : { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  return box;
}

/**
 * A gradient's map in canvas pixels over `box` (the canvas for a fill layer, a shape's own bounds for a
 * shape): a linear one runs from `origin` to `u` (its colours from the start to the end), a radial one is
 * centred on `origin` and reaches `u` (the stops run out from the centre). The ramp's length is
 * Photoshop's: the scale times a size that blends the box's width and height by the angle (the width at
 * 0 and 90 degrees), as psd-tools lays its gradients. The centre is the box's centre moved by the offset;
 * the angle is Photoshop's (0 runs left to right, 90 bottom to top). Checked against the raw gradient
 * fills of the public files (gradient-fill, adjustment-fillers, masks3 and vector-mask2).
 */
export function gradientMapPx(g: PsdGradient, box: Box): { origin: Px; u: Px; shape: 1 | 2 } {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const cx = box.x0 + w / 2 + (g.offset.x * w) / 100;
  const cy = box.y0 + h / 2 + (g.offset.y * h) / 100;
  const ratio = ((g.angle % 90) + 90) % 90;
  const length = (g.scale / 100) * (((90 - ratio) / 90) * w + (ratio / 90) * h);
  if (g.radial) {
    // the stops run out to half the length from the centre
    return { origin: { x: cx, y: cy }, u: { x: cx + length / 2, y: cy }, shape: 2 };
  }
  const rad = (g.angle * Math.PI) / 180;
  // on screen y runs down, so Photoshop's counter-clockwise angle has its y flipped
  const dx = Math.cos(rad);
  const dy = -Math.sin(rad);
  return {
    origin: { x: cx - (dx * length) / 2, y: cy - (dy * length) / 2 },
    u: { x: cx + (dx * length) / 2, y: cy + (dy * length) / 2 },
    shape: 1,
  };
}

/** Stop colour and opacity at `t` (0 to 1) along a gradient: the blend between the stops either side, bent by the midpoint. */
function stopAt(stops: PsdGradient["stops"], t: number): { rgb: Rgb; opacity: number } {
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (t <= first.at) return { rgb: first.rgb, opacity: first.opacity };
  if (t >= last.at) return { rgb: last.rgb, opacity: last.opacity };
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t < a.at || t > b.at) continue;
    const gap = b.at - a.at;
    const f0 = gap > 0 ? (t - a.at) / gap : 0;
    const m = a.midpoint;
    // the midpoint is where the blend is half way: each side runs from 0 to 0.5, then 0.5 to 1
    const f = f0 <= m ? (m > 0 ? (0.5 * f0) / m : 1) : m < 1 ? 0.5 + (0.5 * (f0 - m)) / (1 - m) : 1;
    const mix = (x: number, y: number): number => x + (y - x) * f;
    return { rgb: [mix(a.rgb[0], b.rgb[0]), mix(a.rgb[1], b.rgb[1]), mix(a.rgb[2], b.rgb[2])], opacity: mix(a.opacity, b.opacity) };
  }
  return { rgb: last.rgb, opacity: last.opacity };
}

/**
 * A fill as pixels over a `w` × `h` canvas: its solid colour or gradient (the gradient laid by gradientMapPx
 * over the canvas), each pixel's alpha its colour's opacity times `alpha` (0 to 255 per pixel, when the fill
 * has a pixel mask). A pattern fill is clear.
 */
export function paintRgba(paint: PsdPaint, w: number, h: number, alpha?: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  if (paint.kind === "pattern") return out;
  const g = paint.kind === "gradient" ? paint.gradient : undefined;
  const map = g ? gradientMapPx(g, { x0: 0, y0: 0, x1: w, y1: h }) : undefined;
  const dx = map ? map.u.x - map.origin.x : 0;
  const dy = map ? map.u.y - map.origin.y : 0;
  const len2 = dx * dx + dy * dy || 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let rgb: Rgb;
      let opacity = 1;
      if (paint.kind === "solid") rgb = paint.rgb;
      else {
        const px = x + 0.5 - map!.origin.x;
        const py = y + 0.5 - map!.origin.y;
        let t = map!.shape === 2 ? Math.sqrt(px * px + py * py) / Math.sqrt(len2) : (px * dx + py * dy) / len2;
        t = Math.min(1, Math.max(0, t));
        if (g!.reverse) t = 1 - t;
        const c = stopAt(g!.stops, t);
        rgb = c.rgb;
        opacity = c.opacity;
      }
      const o = i * 4;
      out[o] = rgb[0];
      out[o + 1] = rgb[1];
      out[o + 2] = rgb[2];
      out[o + 3] = Math.round(255 * opacity * (alpha ? alpha[i] / 255 : 1));
    }
  }
  return out;
}
