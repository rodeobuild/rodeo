// The revision cloud's outline (the Revision Cloud tool in src/app/tools/cloud.ts, and the notes, site boundary and path cloud
// that draw one): a closed outline of arcs bulging outwards along an outline. cloudOutline runs in geom.wasm (module 35, op
// 3501, rust/src/cloud.rs) once the module is handed over, and in TypeScript (cloudOutlineTs) until then; both give the same
// values to the bit. No DOM, no words.

import type { Pt } from "@rodeo.build/vwx";
import { dist, signedAreaTs } from "./geom.ts";
import { wasm } from "./wasm.ts";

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
// The fast lane, in three steps (2026-12-21). The module's sines, cosines and arc sines are imports into JavaScript, a call
// across the boundary each (about 3,000 for a cloud of 250 chords), so the trig runs here inline instead, on the same
// angles with Math's own functions, and the module does the chords and the points: 3502 gives each chord's eight numbers
// (its arc's centre, radius, unit direction and normal, and the arc sine's argument); this loop takes the arc sine and the
// six angles' cosines and sines; 3503 gives the points. Each array is kept from call to call and grows only for more.
let CLOUD_IN = new Float64Array(0);
let CHORD_OUT = new Float64Array(128);
let POINT_IN = new Float64Array(0);
let POINT_OUT = new Float64Array(256);
export function cloudOutline(outline: readonly Pt[], arc: number): Pt[] | null {
  const n = outline.length * 2 + 1;
  if (CLOUD_IN.length !== n) CLOUD_IN = new Float64Array(n);
  for (let i = 0; i < outline.length; i++) {
    CLOUD_IN[2 * i] = outline[i]!.x;
    CLOUD_IN[2 * i + 1] = outline[i]!.y;
  }
  CLOUD_IN[n - 1] = arc;
  let k = wasm.fastInto(3502, CLOUD_IN, CHORD_OUT);
  if (k > CHORD_OUT.length) {
    CHORD_OUT = new Float64Array(k);
    k = wasm.fastInto(3502, CLOUD_IN, CHORD_OUT);
  }
  if (k < 0) return cloudOutlineTs(outline, arc);
  const chords = k / 8;
  const m = chords * 19;
  if (POINT_IN.length !== m) POINT_IN = new Float64Array(m);
  for (let j = 0; j < chords; j++) {
    const o = 8 * j;
    const at = 19 * j;
    for (let e = 0; e < 7; e++) POINT_IN[at + e] = CHORD_OUT[o + e]!;
    const half = Math.asin(CHORD_OUT[o + 7]!);
    for (let i = 0; i < ARC_STEPS; i++) {
      const phi = -half + (2 * half * i) / ARC_STEPS;
      POINT_IN[at + 7 + i] = Math.cos(phi);
      POINT_IN[at + 13 + i] = Math.sin(phi);
    }
  }
  let p = wasm.fastInto(3503, POINT_IN, POINT_OUT);
  if (p > POINT_OUT.length) {
    POINT_OUT = new Float64Array(p);
    p = wasm.fastInto(3503, POINT_IN, POINT_OUT);
  }
  if (p < 0) return cloudOutlineTs(outline, arc);
  const pts: Pt[] = [];
  for (let i = 0; i < p; i += 2) pts.push({ x: POINT_OUT[i]!, y: POINT_OUT[i + 1]! });
  return pts;
}

export function cloudOutlineTs(outline: readonly Pt[], arc: number): Pt[] | null {
  const area = signedAreaTs(outline);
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
