// Check-only: main's revision cloud outline (cloudOutline and its bulge), frozen from web/src/app/tools/cloud.ts at HEAD (before
// the move to geom). The check compares geom.wasm and cloudOutline.ts with these. Never imported by the app.

import type { Pt } from "@rodeo.build/vwx";
import { dist, signedAreaTs } from "./geom.ts";

const signedArea = signedAreaTs;

/** arcs along each edge at the least, so a small cloud still reads as one */
const MIN_ARCS = 2;
/** how far each arc bulges, as a share of its chord */
const BULGE = 0.3;
/** points along each arc */
const ARC_STEPS = 6;

/**
 * A closed outline of arcs along `outline`: each edge is cut into chords of about
 * `arc` (MIN_ARCS at the least), and each chord bulges outwards by BULGE of its
 * length. Null when the outline has no area.
 */
export function cloudOutline(outline: readonly Pt[], arc: number): Pt[] | null {
  const area = signedArea(outline);
  if (!(Math.abs(area) > 0) || !(arc > 0)) return null;
  // counter-clockwise, so outwards is to the right of each edge
  const ring = area > 0 ? outline : [...outline].reverse();
  const out: Pt[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const len = dist(a, b);
    if (len === 0) continue;
    const n = Math.max(MIN_ARCS, Math.round(len / arc));
    for (let k = 0; k < n; k++) {
      const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
      const q = { x: a.x + ((b.x - a.x) * (k + 1)) / n, y: a.y + ((b.y - a.y) * (k + 1)) / n };
      out.push(...bulge(p, q));
    }
  }
  return out.length >= 3 ? out : null;
}

/** Points along an arc from `p` towards `q` (q itself is left for the next arc), bulging to the right of p→q. */
function bulge(p: Pt, q: Pt): Pt[] {
  const c = dist(p, q);
  const u = { x: (q.x - p.x) / c, y: (q.y - p.y) / c };
  // the right-hand normal: outwards on a counter-clockwise outline
  const n = { x: u.y, y: -u.x };
  const s = BULGE * c;
  const r = (c * c) / 4 / (2 * s) + s / 2;
  const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  const centre = { x: mid.x - n.x * (r - s), y: mid.y - n.y * (r - s) };
  const half = Math.asin(Math.min(1, c / 2 / r));
  const pts: Pt[] = [];
  for (let i = 0; i < ARC_STEPS; i++) {
    const phi = -half + (2 * half * i) / ARC_STEPS;
    pts.push({
      x: centre.x + r * (Math.cos(phi) * n.x + Math.sin(phi) * u.x),
      y: centre.y + r * (Math.cos(phi) * n.y + Math.sin(phi) * u.y),
    });
  }
  return pts;
}
