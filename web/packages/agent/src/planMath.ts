// plan.ts's helpers: the intervals along a line (spans as [a, b] pairs) and the segment and polygon maths. Each export
// runs in agent.wasm (plan's operations 1 to 10, the same values to the bit) and falls back to its *Ts body, which is
// the TypeScript these were before the port, when the module is not in use or hands its input back.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";

export type Span = [number, number];

export const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
export const cross = (a: Pt, b: Pt): number => a.x * b.y - a.y * b.x;
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

// ---- intervals along a line --------------------------------------------------------

/** The spans, sorted and joined where they touch; the empty ones left out. */
export function union(spans: Span[]): Span[] {
  const out = wasm.call(1, [spans]);
  return out !== NO_WASM ? (out as Span[]) : unionTs(spans);
}

export function unionTs(spans: Span[]): Span[] {
  const s = spans.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
  const out: Span[] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** The parts both lists cover. */
export function intersect(p: Span[], q: Span[]): Span[] {
  const out = wasm.call(2, [p, q]);
  return out !== NO_WASM ? (out as Span[]) : intersectTs(p, q);
}

export function intersectTs(p: Span[], q: Span[]): Span[] {
  const out: Span[] = [];
  let i = 0;
  let j = 0;
  while (i < p.length && j < q.length) {
    const a = Math.max(p[i][0], q[j][0]);
    const b = Math.min(p[i][1], q[j][1]);
    if (b > a) out.push([a, b]);
    if (p[i][1] < q[j][1]) i++;
    else j++;
  }
  return out;
}

/** p without q */
export function subtract(p: Span[], q: Span[]): Span[] {
  const out = wasm.call(3, [p, q]);
  return out !== NO_WASM ? (out as Span[]) : subtractTs(p, q);
}

export function subtractTs(p: Span[], q: Span[]): Span[] {
  let out = p.map((s): Span => [s[0], s[1]]);
  for (const [c, d] of q) {
    const next: Span[] = [];
    for (const [a, b] of out) {
      if (d <= a || c >= b) next.push([a, b]);
      else {
        if (c > a) next.push([a, c]);
        if (d < b) next.push([d, b]);
      }
    }
    out = next;
  }
  return out;
}

export function measure(s: readonly Span[]): number {
  const out = wasm.call(4, [s]);
  return out !== NO_WASM ? (out as number) : measureTs(s);
}

export function measureTs(s: readonly Span[]): number {
  return s.reduce((n, [a, b]) => n + b - a, 0);
}

export function covers(s: readonly Span[], x: number): boolean {
  const out = wasm.call(5, [s, x]);
  return out !== NO_WASM ? (out as boolean) : coversTs(s, x);
}

export function coversTs(s: readonly Span[], x: number): boolean {
  return s.some(([a, b]) => a <= x && x <= b);
}

// ---- segments and polygons ---------------------------------------------------------

/** Where lines p + s·r and q + t·w cross: [s, t], or null when they are parallel. */
export function crossAt(p: Pt, r: Pt, q: Pt, w: Pt): [number, number] | null {
  const out = wasm.call(6, [p, r, q, w]);
  return out !== NO_WASM ? (out as [number, number] | null) : crossAtTs(p, r, q, w);
}

export function crossAtTs(p: Pt, r: Pt, q: Pt, w: Pt): [number, number] | null {
  const d = cross(r, w);
  if (Math.abs(d) < 1e-12 * (Math.hypot(r.x, r.y) * Math.hypot(w.x, w.y) || 1)) return null;
  const qp = sub(q, p);
  return [cross(qp, w) / d, cross(qp, r) / d];
}

/** Whether segments ab and cd cross, each strictly inside the other. */
export function crosses(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const out = wasm.call(7, [a, b, c, d]);
  return out !== NO_WASM ? (out as boolean) : crossesTs(a, b, c, d);
}

export function crossesTs(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const hit = crossAtTs(a, sub(b, a), c, sub(d, c));
  return !!hit && hit[0] > 0 && hit[0] < 1 && hit[1] > 0 && hit[1] < 1;
}

/** The nearest point to p on segment ab. */
export function nearestOn(p: Pt, a: Pt, b: Pt): Pt {
  const out = wasm.call(8, [p, a, b]);
  return out !== NO_WASM ? (out as Pt) : nearestOnTs(p, a, b);
}

export function nearestOnTs(p: Pt, a: Pt, b: Pt): Pt {
  const d = sub(b, a);
  const l2 = dot(d, d);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / l2)) : 0;
  return lerp(a, b, t);
}

export function signedArea(pts: readonly Pt[]): number {
  const out = wasm.call(9, [pts]);
  return out !== NO_WASM ? (out as number) : signedAreaTs(pts);
}

export function signedAreaTs(pts: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) s += cross(pts[i], pts[(i + 1) % pts.length]);
  return s / 2;
}

/** Whether p is inside the polygon (even-odd). */
export function inside(p: Pt, poly: readonly Pt[]): boolean {
  const out = wasm.call(10, [p, poly]);
  return out !== NO_WASM ? (out as boolean) : insideTs(p, poly);
}

export function insideTs(p: Pt, poly: readonly Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}
