// Where a floor runs out in a wall's face. Archicad stores both whole and lets their building materials' intersection
// priorities say which is drawn where they share a place: each of a floor's skins stops at the wall's skins that are
// stronger than it, so nothing of it shows in the wall's face. Here a floor's edges that lie in a wall's face are found, and
// the strips of the floor that the wall takes there given, height by height (docs/formats/pln.md, Slab; slabEdges.check.ts).
//
// The Rust twin is rust/src/slab_edges.rs: change both together (web/packages/RUST.md).

import type { Pt } from "@rodeo.build/vwx/types";
import type { WallEnds } from "@rodeo.build/vwx/wallEnds";
import { area2 } from "./bodies.ts";

/** A straight upright wall, mm, as the floors round it meet it. */
export interface EdgeWall {
  /** its centre line in plan */
  start: Pt;
  end: Pt;
  thickness: number;
  bottom: number;
  top: number;
  ends?: WallEnds;
  /** its layer's intersection group: nothing of another group, or of group 0, gives way to it */
  group: number;
  /** its skins from its left face (left of start to end) to its right */
  skins: readonly { priority: number; thickness: number }[];
  /** its doors, windows and holes: from and to along its line, and their heights */
  gaps: readonly { from: number; to: number; bottom: number; top: number }[];
}

/** A floor over some of its height, mm: its outline and holes, those heights, and the priority of its skin there. */
export interface EdgeSlab {
  outline: readonly Pt[];
  holes: readonly (readonly Pt[])[];
  bottom: number;
  top: number;
  group: number;
  priority: number;
}

/** an edge this near a wall's face lies in it */
const IN_FACE = 0.6;
/** heights this near each other are one */
const LEVEL = 0.5;
/** a strip reaches this far out of the wall's face, so that no sliver of the floor is left in it */
const OUT = 1;
/** a run of an edge shorter than this is left */
const SHORT = 1;
/** a strip runs this far past each end of its run, so that rounding leaves nothing between it and the floor's corner */
const HAIR = 0.01;

const round = (v: number): number => Math.round(v * 1000) / 1000;

type Run = [number, number];

/** heights this near each other make no band of their own */
const THIN = 1;

/** A floor's height band: its skin there, and the strips the walls take. */
export interface FloorBand {
  bottom: number;
  top: number;
  strips: Pt[][];
}

/**
 * The floor `s` cut into bands, top down, at each of its `skins`' boundaries (top down, their thickness and priority) and at
 * each height a wall or a door in one begins or ends, with what the walls take of each (wallStrips).
 */
export function floorBands(s: Omit<EdgeSlab, "priority">, skins: readonly { priority: number; thickness: number }[], walls: readonly EdgeWall[]): FloorBand[] {
  const under: number[] = [];
  let at = s.top;
  for (const skin of skins) under.push((at -= skin.thickness));
  const heights = [...under.slice(0, -1), ...walls.flatMap((w) => (w.group === s.group ? [w.bottom, w.top, ...w.gaps.flatMap((g) => [g.bottom, g.top])] : []))];
  const breaks = [s.top];
  for (const z of heights.filter((z) => z > s.bottom + THIN && z < s.top - THIN).sort((a, b) => b - a)) if (breaks[breaks.length - 1]! - z > THIN) breaks.push(z);
  breaks.push(s.bottom);
  return breaks.slice(1).map((bottom, i) => {
    const top = breaks[i]!;
    const skin = under.findIndex((z) => z < (top + bottom) / 2);
    const priority = skins[skin < 0 ? skins.length - 1 : skin]?.priority ?? 0;
    return { bottom, top, strips: wallStrips({ ...s, bottom, top, priority }, walls) };
  });
}

/** How far into a wall, from its left face (`side` 1) or its right (-1), its skins are stronger than `priority`. */
function strongFrom(w: EdgeWall, side: 1 | -1, priority: number): number {
  let deep = 0;
  for (let i = 0; i < w.skins.length; i++) {
    const skin = w.skins[side > 0 ? i : w.skins.length - 1 - i]!;
    if (!(skin.priority > priority)) break;
    deep += skin.thickness;
  }
  return Math.min(deep, w.thickness);
}

/** Where a wall's skins are stronger than `priority`, across it: from its right face (-thickness / 2) to its left. */
function strongAcross(w: EdgeWall, priority: number): Run[] {
  const out: Run[] = [];
  let at = w.thickness / 2;
  for (const skin of w.skins) {
    const next = at - skin.thickness;
    if (skin.priority > priority) {
      const last = out[out.length - 1];
      if (last && last[0] === at) last[0] = next;
      else out.push([next, at]);
    }
    at = next;
  }
  return out;
}

/** The parts of `runs` outside `from` to `to`. */
const without = (runs: readonly Run[], from: number, to: number): Run[] =>
  runs.flatMap(([c, d]): Run[] => [
    [c, Math.min(d, from)],
    [Math.max(c, to), d],
  ]).filter(([c, d]) => d > c);

/**
 * The strips of floor `s` that the walls take: along each of its edges that lies in a wall's face with the floor on the
 * wall's side of it, as far into the wall as its skins are stronger than all of the floor's; in the face of a wall's
 * free end, as far as the wall is thick. Only a wall that stands over the floor's whole thickness takes any, and none
 * where a door, window or hole leaves the wall open.
 */
export function wallStrips(s: EdgeSlab, walls: readonly EdgeWall[]): Pt[][] {
  const out: Pt[][] = [];
  if (!s.group) return out;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of s.outline) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
  /** The strips taken at one face: `runs` along it (by the unit direction a) from the point o, and `deep` into the wall (by i). */
  const take = (ox: number, oy: number, ax: number, ay: number, ix: number, iy: number, runs: readonly Run[], deep: number): void => {
    [s.outline, ...s.holes].forEach((ring, k) => {
      // the floor is on the left of its outline run counter-clockwise, and of a hole run clockwise
      const left = area2(ring as Pt[]) > 0 === (k === 0) ? 1 : -1;
      for (let i = 0; i < ring.length; i++) {
        const [p, q] = [ring[i]!, ring[(i + 1) % ring.length]!];
        if (Math.abs((p.x - ox) * ix + (p.y - oy) * iy) > IN_FACE || Math.abs((q.x - ox) * ix + (q.y - oy) * iy) > IN_FACE) continue;
        // the floor on the wall's side of the face
        if (!(((q.x - p.x) * iy - (q.y - p.y) * ix) * left > 0)) continue;
        const [a, b] = [(p.x - ox) * ax + (p.y - oy) * ay, (q.x - ox) * ax + (q.y - oy) * ay];
        for (const [from, to] of runs) {
          const [c, d] = [Math.max(from, Math.min(a, b)), Math.min(to, Math.max(a, b))];
          if (!(d - c > SHORT)) continue;
          const at = (along: number, into: number): Pt => ({ x: round(ox + ax * along + ix * into), y: round(oy + ay * along + iy * into) });
          out.push([at(c - HAIR, -OUT), at(d + HAIR, -OUT), at(d + HAIR, deep), at(c - HAIR, deep)]);
        }
      }
    });
  };
  for (const w of walls) {
    if (w.group !== s.group || w.bottom > s.bottom + LEVEL || w.top < s.top - LEVEL) continue;
    const t = w.thickness;
    if (Math.min(w.start.x, w.end.x) - t > x1 || Math.max(w.start.x, w.end.x) + t < x0 || Math.min(w.start.y, w.end.y) - t > y1 || Math.max(w.start.y, w.end.y) + t < y0) continue;
    const [dx, dy] = [w.end.x - w.start.x, w.end.y - w.start.y];
    const len = Math.hypot(dx, dy);
    if (!(len > 0)) continue;
    const [ux, uy] = [dx / len, dy / len];
    const gaps = w.gaps.filter((g) => g.bottom < s.top - LEVEL && g.top > s.bottom + LEVEL);
    // the cuts of its two ends over the floor's heights
    const cuts = ([0, 1] as const).map((end) => (w.ends?.[end] ?? []).filter((c) => w.bottom + c.top > s.bottom + LEVEL && w.bottom + c.bottom < s.top - LEVEL));
    for (const side of [1, -1] as const) {
      const deep = strongFrom(w, side, s.priority);
      if (!(deep > 0)) continue;
      const h = (side * t) / 2;
      // (where an end is cut over some of the floor's heights only, the wall it is cut for stands there in its place)
      const [from, to] = cuts.map((list) => list.reduce((least, c) => Math.min(least, side > 0 ? c.left : c.right), list.length ? Infinity : 0));
      let runs: Run[] = [[from!, len - to!]];
      for (const g of gaps) runs = without(runs, g.from, g.to);
      take(w.start.x - uy * h, w.start.y + ux * h, ux, uy, uy * side, -ux * side, runs, deep);
    }
    // its ends, where no other wall meets them
    const across = strongAcross(w, s.priority);
    for (const end of [0, 1] as const) {
      if (!across.length || cuts[end]!.some((c) => c.left !== 0 || c.right !== 0)) continue;
      const deep = Math.min(t, len);
      if (gaps.some((g) => (end ? g.to > len - deep : g.from < deep))) continue;
      const [o, into] = end ? [w.end, -1] : [w.start, 1];
      take(o.x, o.y, -uy, ux, ux * into, uy * into, across, deep);
    }
  }
  return out;
}
