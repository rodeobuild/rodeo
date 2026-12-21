// What a study diagram is drawn as: a list of items (lines, paths, circles, arcs, texts and 3D
// solids) in millimetres ON PAPER, y up, about the study's own origin. A study builds this list
// from its settings and nothing else (kind.ts); write.ts turns it into the drawing's objects at the
// layer's scale, and preview.ts paints the same list on a canvas, so what the gallery shows is what
// the drawing gets.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { fastKept, wasm } from "./wasm.ts";

/** A stroke: a CSS hex colour, a width in mm on paper, dashes (mm on, mm off, ...) and an opacity 0 to 1. */
export interface Pen {
  readonly color: string;
  readonly width: number;
  readonly dash?: readonly number[];
  readonly opacity?: number;
}

/** A solid fill: a CSS hex colour and an opacity 0 to 1. */
export interface Fill {
  readonly color: string;
  readonly opacity?: number;
}

export type Align = "left" | "centre" | "right";
export type VAlign = "top" | "middle" | "bottom";

export type Item =
  | { readonly kind: "line"; readonly a: Pt; readonly b: Pt; readonly pen: Pen }
  /** many separate straight strokes in one pen, written as one object: for hatching, stipple and other patterns of marks */
  | { readonly kind: "strokes"; readonly segments: readonly (readonly [Pt, Pt])[]; readonly pen: Pen }
  /** straight segments through `points`, or a smooth curve through them when `smooth` */
  | { readonly kind: "path"; readonly points: readonly Pt[]; readonly closed: boolean; readonly smooth?: boolean; readonly pen?: Pen; readonly fill?: Fill }
  /** a circle, or an ellipse when `radiusY` is given (`radius` is then its x radius) */
  | { readonly kind: "circle"; readonly center: Pt; readonly radius: number; readonly radiusY?: number; readonly pen?: Pen; readonly fill?: Fill }
  /** part of a circle from `start` degrees (counter-clockwise from +x) through `sweep` degrees (counter-clockwise when positive) */
  | { readonly kind: "arc"; readonly center: Pt; readonly radius: number; readonly start: number; readonly sweep: number; readonly pen: Pen }
  /** text of cap size `size` mm placed by `align` and `valign` about `at`, turned `angle` degrees counter-clockwise */
  | { readonly kind: "text"; readonly at: Pt; readonly text: string; readonly size: number; readonly color: string; readonly align?: Align; readonly valign?: VAlign; readonly angle?: number; readonly bold?: boolean }
  /** a 3D solid: closed faces, each a ring of [x, y, z] corners counter-clockwise seen from outside, in paper mm (z up from the layer) */
  | { readonly kind: "solid"; readonly faces: readonly (readonly (readonly [number, number, number])[])[]; readonly color: string };

/** A stroke of `width` mm in `color`. */
export function pen(color: string, width: number, extra: { dash?: readonly number[]; opacity?: number } = {}): Pen {
  return { color, width, ...extra };
}

export function fill(color: string, opacity?: number): Fill {
  return opacity === undefined ? { color } : { color, opacity };
}

export const pt = (x: number, y: number): Pt => ({ x, y });

/** The point `r` from `c` at `deg` degrees counter-clockwise from +x. */
export function polar(c: Pt, r: number, deg: number): Pt {
  const t = (deg * Math.PI) / 180;
  return { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) };
}

/** The point `r` from `c` on a compass bearing: `bearing` degrees clockwise from up (north), with north turned `north` degrees counter-clockwise from up. */
export function compass(c: Pt, r: number, bearing: number, north = 0): Pt {
  return polar(c, r, 90 - bearing + north);
}

export function line(a: Pt, b: Pt, p: Pen): Item {
  return { kind: "line", a, b, pen: p };
}

/** Many separate strokes in one pen (hatch lines, stipple, pattern marks): one object in the drawing however many there are. */
export function strokes(segments: readonly (readonly [Pt, Pt])[], p: Pen): Item {
  return { kind: "strokes", segments, pen: p };
}

/** An open run of straight segments. */
export function polyline(points: readonly Pt[], p: Pen, smooth = false): Item {
  return { kind: "path", points, closed: false, smooth: smooth || undefined, pen: p };
}

/** A closed outline, filled, stroked or both. */
export function polygon(points: readonly Pt[], style: { pen?: Pen; fill?: Fill; smooth?: boolean }): Item {
  return { kind: "path", points, closed: true, smooth: style.smooth || undefined, pen: style.pen, fill: style.fill };
}

export function rect(x0: number, y0: number, x1: number, y1: number, style: { pen?: Pen; fill?: Fill }): Item {
  return polygon([pt(x0, y0), pt(x1, y0), pt(x1, y1), pt(x0, y1)], style);
}

export function circle(center: Pt, radius: number, style: { pen?: Pen; fill?: Fill }): Item {
  return { kind: "circle", center, radius, pen: style.pen, fill: style.fill };
}

export function ellipse(center: Pt, rx: number, ry: number, style: { pen?: Pen; fill?: Fill }): Item {
  return { kind: "circle", center, radius: rx, radiusY: ry, pen: style.pen, fill: style.fill };
}

export function arc(center: Pt, radius: number, start: number, sweep: number, p: Pen): Item {
  return { kind: "arc", center, radius, start, sweep, pen: p };
}

export function text(at: Pt, str: string, size: number, color: string, extra: { align?: Align; valign?: VAlign; angle?: number; bold?: boolean } = {}): Item {
  return { kind: "text", at, text: str, size, color, ...extra };
}

/** A box with faces for `solid`: from (x0, y0, z0) to (x1, y1, z1). */
export function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: string): Item {
  const v = (x: number, y: number, z: number): readonly [number, number, number] => [x, y, z];
  return {
    kind: "solid",
    color,
    faces: [
      [v(x0, y0, z0), v(x0, y1, z0), v(x1, y1, z0), v(x1, y0, z0)],
      [v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1)],
      [v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1)],
      [v(x1, y0, z0), v(x1, y1, z0), v(x1, y1, z1), v(x1, y0, z1)],
      [v(x1, y1, z0), v(x0, y1, z0), v(x0, y1, z1), v(x1, y1, z1)],
      [v(x0, y1, z0), v(x0, y0, z0), v(x0, y0, z1), v(x0, y1, z1)],
    ],
  };
}

/**
 * Points along an arc of a circle, for a path that follows one: about one every `step` degrees. One call into site.wasm
 * (module 30, op 3001, draw_kit.rs); arcPointsTs is the TypeScript it answers to the bit.
 */
const ARC_IN = new Float64Array(6);

export function arcPoints(center: Pt, radius: number, start: number, sweep: number, step = 4): Pt[] {
  ARC_IN[0] = center.x;
  ARC_IN[1] = center.y;
  ARC_IN[2] = radius;
  ARC_IN[3] = start;
  ARC_IN[4] = sweep;
  ARC_IN[5] = step;
  const out = fastKept(3001, ARC_IN);
  if (out === NO_WASM) return arcPointsTs(center, radius, start, sweep, step);
  return pairsOf(out);
}

export function arcPointsTs(center: Pt, radius: number, start: number, sweep: number, step = 4): Pt[] {
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / step) + 1);
  return Array.from({ length: n }, (_, i) => polar(center, radius, start + (sweep * i) / (n - 1)));
}

/** A flat list of x, y pairs as points. */
function pairsOf(f: Float64Array): Pt[] {
  return Array.from({ length: f.length / 2 }, (_, i) => ({ x: f[2 * i]!, y: f[2 * i + 1]! }));
}

/** How wide a line of text is, about: the average letter of a sans face is a little over half its size across. */
export function textWidth(str: string, size: number): number {
  return str.length * size * 0.56;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The box around what `items` draw in plan (texts by their rough width); null for none. */
export function bounds(items: readonly Item[]): Box | null {
  // every point the items reach, as a flat list of x, y pairs: the box round its finite ones is boxOf's (one call)
  // the points go straight into the kept typed array the module reads (boxOfKept), with no list made per call
  let xyN = 0;
  const add = (x: number, y: number): void => {
    if (xyN + 2 > boxIn.length) {
      const grown = new Float64Array(boxIn.length * 2);
      grown.set(boxIn);
      boxIn = grown;
    }
    boxIn[xyN++] = x;
    boxIn[xyN++] = y;
  };
  for (const it of items) {
    switch (it.kind) {
      case "line":
        add(it.a.x, it.a.y);
        add(it.b.x, it.b.y);
        break;
      case "path":
        for (const p of it.points) add(p.x, p.y);
        break;
      case "strokes":
        for (const [a, c] of it.segments) {
          add(a.x, a.y);
          add(c.x, c.y);
        }
        break;
      case "circle": {
        const ry = it.radiusY ?? it.radius;
        add(it.center.x - it.radius, it.center.y - ry);
        add(it.center.x + it.radius, it.center.y + ry);
        break;
      }
      case "arc":
        for (const p of arcPoints(it.center, it.radius, it.start, it.sweep, 10)) add(p.x, p.y);
        break;
      case "text": {
        const lines = it.text.split("\n");
        const w = Math.max(...lines.map((l) => textWidth(l, it.size)));
        const hgt = it.size * 1.3 * lines.length;
        const dx = it.align === "centre" ? -w / 2 : it.align === "right" ? -w : 0;
        const dy = it.valign === "top" ? -hgt : it.valign === "middle" ? -hgt / 2 : 0;
        const t = ((it.angle ?? 0) * Math.PI) / 180;
        for (const [x, y] of [[dx, dy], [dx + w, dy], [dx + w, dy + hgt], [dx, dy + hgt]]) add(it.at.x + x * Math.cos(t) - y * Math.sin(t), it.at.y + x * Math.sin(t) + y * Math.cos(t));
        break;
      }
      case "solid":
        for (const f of it.faces) for (const [x, y] of f) add(x, y);
        break;
    }
  }
  return boxOfKept(xyN);
}

/** The numbers of boxOf's call, kept between calls (grown when a list is longer). */
let boxIn = new Float64Array(256);

/** The box round the finite points of a flat list of x, y pairs (a non-finite point is left out); null for none. One call (module 30, op 3003). */
export function boxOf(xy: ArrayLike<number>): Box | null {
  // a Float64Array goes to the module as it is; a list of numbers goes into a kept typed array of exactly its length (the
  // module reads its whole input, and a view made per call costs more than the copy), and the answer into a kept array of
  // five: no array made per call. Converting a list of 120 numbers costs about 75 to 95 ns, so a caller with the numbers
  // in a Float64Array should pass it
  let input: ArrayLike<number> = xy;
  if (!(xy instanceof Float64Array)) {
    if (boxXy.length !== xy.length) boxXy = new Float64Array(xy.length);
    boxXy.set(xy);
    input = boxXy;
  }
  const k = wasm.fastInto(3003, input, boxAns);
  if (k < 0) return boxOfTs(xy);
  return boxAns[0] ? { x0: boxAns[1]!, y0: boxAns[2]!, x1: boxAns[3]!, y1: boxAns[4]! } : null;
}

/** boxOf's own kept input (exactly its list's length) and answer (found, then the box's four numbers). */
let boxXy = new Float64Array(0);
const boxAns = new Float64Array(8);

/** boxOf of the first `n` numbers of the kept array (bounds writes its points there). */
function boxOfKept(n: number): Box | null {
  const out = fastKept(3003, boxIn.subarray(0, n));
  if (out === NO_WASM) return boxOfTs(Array.from(boxIn.subarray(0, n)));
  const [found, x0, y0, x1, y1] = out;
  return found ? { x0: x0!, y0: y0!, x1: x1!, y1: y1! } : null;
}

export function boxOfTs(xy: ArrayLike<number>): Box | null {
  let b: Box | null = null;
  for (let i = 0; i + 1 < xy.length; i += 2) {
    const x = xy[i]!;
    const y = xy[i + 1]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (!b) b = { x0: x, y0: y, x1: x, y1: y };
    else {
      const k: Box = b;
      k.x0 = Math.min(k.x0, x);
      k.y0 = Math.min(k.y0, y);
      k.x1 = Math.max(k.x1, x);
      k.y1 = Math.max(k.y1, y);
    }
  }
  return b;
}

/** Whether every number an item holds is finite and its colours are #rrggbb: what a check asks of a study's drawing. */
export function sound(items: readonly Item[]): string | null {
  const hex = /^#[0-9a-f]{6}$/i;
  const ok = (...n: number[]): boolean => n.every(Number.isFinite);
  for (const [i, it] of items.entries()) {
    const where = `item ${i} (${it.kind})`;
    const p = "pen" in it ? it.pen : undefined;
    const f = "fill" in it ? it.fill : undefined;
    if (p && (!hex.test(p.color) || !(p.width > 0) || (p.dash && (p.dash.length < 2 || p.dash.some((d) => !(d > 0)))))) return `${where}: a bad pen`;
    if (f && !hex.test(f.color)) return `${where}: a bad fill`;
    if (it.kind === "line" && !ok(it.a.x, it.a.y, it.b.x, it.b.y)) return `${where}: not finite`;
    if (it.kind === "strokes" && (it.segments.length === 0 || !it.segments.every(([a, c]) => ok(a.x, a.y, c.x, c.y)))) return `${where}: no strokes, or not finite`;
    if (it.kind === "path") {
      if (it.points.length < 2) return `${where}: fewer than two points`;
      if (!it.pen && !it.fill) return `${where}: neither pen nor fill`;
      if (it.fill && !it.closed) return `${where}: a fill on an open path`;
      if (!it.points.every((q) => ok(q.x, q.y))) return `${where}: not finite`;
    }
    if (it.kind === "circle" && (!ok(it.center.x, it.center.y) || !(it.radius > 0) || (it.radiusY !== undefined && !(it.radiusY > 0)) || (!it.pen && !it.fill))) return `${where}: a bad circle`;
    if (it.kind === "arc" && (!ok(it.center.x, it.center.y, it.start, it.sweep) || !(it.radius > 0) || it.sweep === 0)) return `${where}: a bad arc`;
    if (it.kind === "text" && (!ok(it.at.x, it.at.y) || !(it.size > 0) || !hex.test(it.color) || it.text.trim() === "")) return `${where}: a bad text`;
    if (it.kind === "solid" && (!hex.test(it.color) || it.faces.length < 4 || !it.faces.every((face) => face.length >= 3 && face.every((v) => ok(v[0], v[1], v[2]))))) return `${where}: a bad solid`;
  }
  return null;
}
