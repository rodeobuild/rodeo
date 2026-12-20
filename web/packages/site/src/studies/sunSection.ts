// The sun section's beams, moved from kinds/sunSection.ts: a room in section, the sunlit patch through its window at a profile
// angle, the share the overhang shades, and where a blocked ray stops on the building. sunFrame is one module call a frame for
// the days' angles (site.wasm module 39, op 3901, ../../rust/src/sun_section.rs); sunFrameTs is the body it answers to the bit.
// The sun's own angles (sunSky), the profile angle, the layout, the labels and the words stay in the editor's kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "../draw.ts";
import { wasm } from "../wasm.ts";

const RAD = Math.PI / 180;
/** the window wall's thickness and the overhang's thickness, metres */
export const WALL = 0.3;
const SHADE_THICK = 0.15;

/** A room in section, metres: its depth from the wall's inner face, its ceiling, and the window's sill, head and overhang. */
export interface Section {
  readonly depth: number;
  readonly height: number;
  readonly sill: number;
  readonly head: number;
  readonly overhang: number;
}

/** A room as the drawing keeps it: the sill under the ceiling, and the head at least 0.2 m above the sill and under the ceiling. */
export function sectionOf(raw: { readonly depth: number; readonly height: number; readonly sill: number; readonly head: number; readonly overhang: number }): Section {
  const sill = Math.min(Math.max(0, raw.sill), raw.height - 0.2);
  const head = Math.min(Math.max(raw.head, sill + 0.2), raw.height);
  return { depth: raw.depth, height: raw.height, sill, head, overhang: Math.max(0, raw.overhang) };
}

/** The sunlit patch through the window at a profile angle, in metres, with how far it reaches. */
export interface Beam {
  /** the patch inside the room: its corners in order */
  readonly polygon: readonly Pt[];
  /** the upper limiting ray: its limiting point (the outer lower edge of the overhang, or the window head) and where it lands */
  readonly limit: Pt;
  readonly landing: Pt;
  /** the floor patch's two ends, or null when none of the floor is lit */
  readonly floor: readonly [number, number] | null;
  /** the back wall patch's two heights, or null when the sun does not reach the back wall */
  readonly wall: readonly [number, number] | null;
  /** how far from the wall's inner face the sun reaches on the floor, at most the room's depth */
  readonly penetration: number;
  /** the share of the window the overhang shades, 0 to 1 */
  readonly shaded: number;
}

/** The share of the window the overhang shades at profile angle `p`, 0 to 1 (0 with no overhang); defined even when the sun is blocked. */
export function shadeOf(s: Section, p: number): number {
  if (!(s.overhang > 0) || !(s.head > s.sill)) return 0;
  const shaded = Math.min(s.head - s.sill, s.overhang * Math.tan(p * RAD));
  return Math.max(0, shaded) / (s.head - s.sill);
}

/** The beam through the window at profile angle `p`, or null when no direct sun gets in. */
export function beamOf(s: Section, p: number): Beam | null {
  const t = Math.tan(p * RAD);
  if (!(t > 1e-9) || !Number.isFinite(t)) return null;
  const xb = WALL + s.depth;
  // the upper ray grazes the overhang's outer lower edge (or the head), the lower one the sill's inner top edge
  const upper = (x: number): number => s.head - (x + s.overhang) * t;
  const lower = (x: number): number => s.sill - (x - WALL) * t;
  if (upper(WALL) <= s.sill) return null;
  const xU = -s.overhang + s.head / t;
  const xL = WALL + s.sill / t;
  // where each ray lands: the floor, or the back wall when it gets there first
  const eU = xU <= xb ? pt(xU, 0) : pt(xb, upper(xb));
  const eL = xL <= xb ? pt(xL, 0) : pt(xb, lower(xb));
  const corner = eU.x === xb && eL.x < xb ? [pt(xb, 0)] : [];
  return {
    polygon: [pt(WALL, upper(WALL)), eU, ...corner, eL, pt(WALL, s.sill)],
    limit: pt(-s.overhang, s.head),
    landing: eU,
    floor: xL < xb ? [xL, Math.min(xU, xb)] : null,
    wall: xU > xb ? [Math.max(0, lower(xb)), upper(xb)] : null,
    penetration: Math.min(s.depth, xU - WALL),
    shaded: shadeOf(s, p),
  };
}

/**
 * Where a blocked ray stops: the ray that would graze the sill's inner top edge, followed back
 * outside until it first meets the overhang (its underside, outer face or top) or the wall above the
 * head. Null when direct sun gets in (or there is no sun in front of the wall), so nothing is blocked.
 */
export function blockedStop(s: Section, p: number): Pt | null {
  if (beamOf(s, p) !== null) return null;
  const r = pt(-Math.cos(p * RAD), Math.sin(p * RAD));
  const o = pt(WALL, s.sill);
  const H = s.head;
  const T = SHADE_THICK;
  const segments: [Pt, Pt][] = [
    [pt(0, H), pt(0, s.height)],
    [pt(0, H), pt(WALL, H)],
  ];
  if (s.overhang > 0) {
    const ov = -s.overhang;
    segments.push([pt(ov, H), pt(0, H)], [pt(ov, H), pt(ov, H + T)], [pt(ov, H + T), pt(0, H + T)]);
  }
  // o + k·r = a + u·q, with k > 0 and 0 <= u <= 1
  const cross = (a: Pt, b: Pt): number => a.x * b.y - a.y * b.x;
  let best: Pt | null = null;
  let bestK = Infinity;
  for (const [a, b] of segments) {
    const q = pt(b.x - a.x, b.y - a.y);
    const w = pt(a.x - o.x, a.y - o.y);
    const den = cross(r, q);
    if (Math.abs(den) < 1e-12) continue;
    const k = cross(w, q) / den;
    const u = cross(w, r) / den;
    if (k > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 && k < bestK) {
      bestK = k;
      best = pt(o.x + k * r.x, o.y + k * r.y);
    }
  }
  return best;
}


/** One day's sun on the section: its beam (null when no direct sun gets in) and the point its blocked ray stops at. */
export interface SunDay {
  readonly beam: Beam | null;
  readonly stop: Pt | null;
}

/** The sun section's beams in TypeScript: the same values as the module's answer, for each profile angle (null for no sun). */
export function sunFrameTs(sec: Section, angles: readonly (number | null)[]): SunDay[] {
  return angles.map((p) => (p === null ? { beam: null, stop: null } : { beam: beamOf(sec, p), stop: blockedStop(sec, p) }));
}

/** The beams and stops of the days: site.wasm's answer (module 39, op 3901), or sunFrameTs when the module is not in. */
export function sunFrame(sec: Section, angles: readonly (number | null)[]): SunDay[] {
  const flat = new Float64Array(6 + 2 * angles.length);
  flat.set([sec.depth, sec.height, sec.sill, sec.head, sec.overhang, angles.length], 0);
  angles.forEach((p, i) => {
    flat[6 + 2 * i] = p === null ? 0 : 1;
    flat[7 + 2 * i] = p ?? 0;
  });
  const out = wasm.call(3901, [flat]);
  if (out === NO_WASM) return sunFrameTs(sec, angles);
  return decodeSun(out as Float64Array, angles.length);
}

/** The module's answer, decoded (see sun_section.rs for the layout). */
export function decodeSun(f: Float64Array, n: number): SunDay[] {
  let at = 0;
  const next = (): number => f[at++]!;
  const point = (): Pt => {
    const x = next();
    return pt(x, next());
  };
  const days: SunDay[] = [];
  for (let i = 0; i < n; i++) {
    if (next() === 1) {
      const count = next();
      const polygon: Pt[] = [];
      for (let j = 0; j < count; j++) polygon.push(point());
      const limit = point();
      const landing = point();
      const floor = next() === 1 ? ([next(), next()] as [number, number]) : null;
      if (floor === null) at += 2;
      const wallOn = next() === 1;
      const wallA = next();
      const wallB = next();
      const wall = wallOn ? ([wallA, wallB] as [number, number]) : null;
      const penetration = next();
      const shaded = next();
      const stopFlag = next();
      if (stopFlag !== 0) at += 2;
      days.push({ beam: { polygon, limit, landing, floor, wall, penetration, shaded }, stop: null });
    } else {
      const stopFlag = next();
      days.push({ beam: null, stop: stopFlag === 1 ? point() : null });
    }
  }
  return days;
}
