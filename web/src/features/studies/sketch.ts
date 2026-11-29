// The hand-drawn turn of a study: every ruled line, outline, circle and arc drawn again with a
// slight wobble and ends that overrun, as a pen held by a hand leaves them. It works on the items
// any study builds (draw.ts), so each study has it without knowing. The wobble comes from a seeded
// generator: the same items always wobble the same way, so an edit does not make the rest jump.

import type { Pt } from "../../core/index.ts";
import { arcPoints, type Item } from "./draw.ts";

/** A repeatable stream of numbers from -1 to 1. */
function wobbler(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/** The run from `a` to `b` as a hand draws it: a few points a little off the line, its ends overrunning by `over`. */
function wobbly(a: Pt, b: Pt, amp: number, over: number, rnd: () => number): Pt[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) return [a, b];
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const n = Math.max(2, Math.min(7, Math.round(len / 18) + 2));
  const k = Math.min(amp, len * 0.04);
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = -over / len + (i / n) * (1 + (2 * over) / len);
    const off = i === 0 || i === n ? rnd() * k * 0.4 : rnd() * k;
    out.push({ x: a.x + ux * len * t - uy * off, y: a.y + uy * len * t + ux * off });
  }
  return out;
}

/** A closed or open run of corners with each side wobbling between them (the corners themselves stay nearly put). */
function wobblyPath(points: readonly Pt[], closed: boolean, amp: number, rnd: () => number): Pt[] {
  const out: Pt[] = [];
  const n = points.length;
  const sides = closed ? n : n - 1;
  let length = 0;
  for (let i = 0; i < sides; i++) length += Math.hypot(points[(i + 1) % n].x - points[i].x, points[(i + 1) % n].y - points[i].y);
  if (n > 8 && length / sides < 5) {
    // a curve's samples: a slow drift along it, so the curve wanders as a whole and stays smooth
    const every = Math.max(3, Math.round(14 / (length / sides)));
    const knots = Math.ceil(n / every) + 2;
    const kx = Array.from({ length: knots }, () => rnd() * amp * 0.7);
    const ky = Array.from({ length: knots }, () => rnd() * amp * 0.7);
    if (closed) {
      kx[knots - 2] = kx[0];
      ky[knots - 2] = ky[0];
    }
    return points.map((p, i) => {
      const k = Math.floor(i / every);
      const t = (1 - Math.cos(((i % every) / every) * Math.PI)) / 2;
      return { x: p.x + kx[k] + (kx[k + 1] - kx[k]) * t, y: p.y + ky[k] + (ky[k + 1] - ky[k]) * t };
    });
  }
  for (let i = 0; i < sides; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    out.push({ x: a.x + rnd() * amp * 0.25, y: a.y + rnd() * amp * 0.25 });
    // long sides bow a little; short ones (a curve's samples) only shift
    if (len > 12) {
      const k = Math.min(amp, len * 0.03);
      for (const t of [1 / 3, 2 / 3]) out.push({ x: a.x + (b.x - a.x) * t - ((b.y - a.y) / len) * rnd() * k, y: a.y + (b.y - a.y) * t + ((b.x - a.x) / len) * rnd() * k });
    }
  }
  if (!closed) out.push({ ...points[n - 1] });
  return out;
}

/**
 * `items` as drawn by hand: `amount` is how unsteady the hand is, in mm on paper (about 0.35 reads as
 * a careful sketch). Texts, fills without outlines and solids are left as they are.
 */
export function handDrawn(items: readonly Item[], amount = 0.35): Item[] {
  const out: Item[] = [];
  items.forEach((it, index) => {
    const rnd = wobbler(index * 7919 + 17);
    switch (it.kind) {
      case "line":
        out.push({ kind: "path", points: wobbly(it.a, it.b, amount, it.pen.dash ? 0 : amount * 1.6, rnd), closed: false, smooth: !it.pen.dash, pen: it.pen });
        break;
      case "path":
        if (!it.pen) out.push(it);
        else if (it.smooth) out.push({ ...it, points: it.points.map((p) => ({ x: p.x + rnd() * amount * 0.5, y: p.y + rnd() * amount * 0.5 })) });
        else out.push({ ...it, points: wobblyPath(it.points, it.closed, amount, rnd) });
        break;
      case "circle": {
        const ry = it.radiusY ?? it.radius;
        const n = Math.max(10, Math.min(28, Math.round(it.radius / 2) + 8));
        const turn = rnd() * Math.PI;
        const ring = Array.from({ length: n }, (_, i) => {
          const t = turn + (i / n) * 2 * Math.PI;
          const k = 1 + rnd() * Math.min(0.03, (amount * 0.8) / Math.max(1, it.radius));
          return { x: it.center.x + it.radius * k * Math.cos(t), y: it.center.y + ry * k * Math.sin(t) };
        });
        out.push({ kind: "path", points: ring, closed: true, smooth: true, pen: it.pen, fill: it.fill });
        break;
      }
      case "arc": {
        const pts = arcPoints(it.center, it.radius, it.start, it.sweep, 12).map((p) => ({ x: p.x + rnd() * amount * 0.5, y: p.y + rnd() * amount * 0.5 }));
        out.push({ kind: "path", points: pts, closed: false, smooth: !it.pen.dash, pen: it.pen });
        break;
      }
      default:
        out.push(it);
    }
  });
  return out;
}
