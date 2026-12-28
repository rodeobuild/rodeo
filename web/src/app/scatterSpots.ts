// Where Duplicate Array's Scatter puts its copies: random spots inside an outline, none nearer to another than the spacing.
// No editor state, so the Node check can load it.

import type { Pt } from "@rodeo.build/vwx";
import { pointInPolygonTs } from "@rodeo.build/geom/geom";

/** Misses in a row (outside the outline, or too near another spot) after which the outline counts as full. */
const FULL = 4000;

/** Up to `count` spots inside `ring`, each at least `spacing` from the others; fewer when no more fit. `random` gives numbers from 0 up to 1. */
export function scatterSpots(ring: readonly Pt[], count: number, spacing: number, random: () => number = Math.random): Pt[] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of ring) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
  const spots: Pt[] = [];
  if (!(x1 > x0) || !(y1 > y0)) return spots;
  // squares as wide as the spacing: a spot too near is in the same square or one beside it
  const cell = spacing > 0 ? spacing : 0;
  const near = new Map<string, Pt[]>();
  const square = (p: Pt): [number, number] => [Math.floor((p.x - x0) / cell), Math.floor((p.y - y0) / cell)];
  const taken = (p: Pt): boolean => {
    const [i, j] = square(p);
    for (let a = i - 1; a <= i + 1; a++) {
      for (let b = j - 1; b <= j + 1; b++) {
        if (near.get(`${a},${b}`)?.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < spacing)) return true;
      }
    }
    return false;
  };
  for (let misses = 0; spots.length < count && misses < FULL; misses++) {
    const p = { x: x0 + random() * (x1 - x0), y: y0 + random() * (y1 - y0) };
    if (!pointInPolygonTs(p, ring) || (cell && taken(p))) continue;
    spots.push(p);
    misses = -1;
    if (!cell) continue;
    const key = square(p).join(",");
    const there = near.get(key);
    if (there) there.push(p);
    else near.set(key, [p]);
  }
  return spots;
}
