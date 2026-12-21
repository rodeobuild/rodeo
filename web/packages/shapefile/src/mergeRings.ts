// Which of a group's rings are outlines and which are holes: the editor's mergedPolygons (File > Export > Export Shapefile)
// gives each outline its holes. Its ring maths runs in shapefile.wasm (rust/src/merge.rs) once the program hands the module
// over: every ring is tested against every other, so a big group is quadratic in its rings, which is where the module pays.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";

/** The point-in-ring test of geom's pointInPolygonTs (the even-odd crossing test). */
function insideTs(p: Pt, pts: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** A ring's area: the shoelace formula, halved and made positive. */
function areaOf(r: readonly Pt[]): number {
  return Math.abs(r.reduce((a, p, i) => a + p.x * r[(i + 1) % r.length].y - r[(i + 1) % r.length].x * p.y, 0)) / 2;
}

/**
 * The rings of a group's polygons as polygons: each entry is the index of an outline ring, then the indexes of the rings
 * that are its holes (in ring order). A ring holds another when it is larger and most of the other's corners lie inside
 * it; a ring held an odd number of times is a hole of the smallest outline holding it.
 */
export function mergeRingsTs(rings: readonly (readonly Pt[])[]): number[][] {
  const areas = rings.map(areaOf);
  // a larger ring holds a smaller one when most of the smaller one's corners lie inside it
  const holds = (a: number, b: number): boolean => areas[a] > areas[b] && rings[b].filter((p) => insideTs(p, rings[a])).length * 2 > rings[b].length;
  const holders = rings.map((_, i) => rings.map((_, j) => j).filter((j) => j !== i && holds(j, i)));
  const polygons = rings.map((_, i) => i).filter((i) => holders[i].length % 2 === 0);
  const holes: number[][] = polygons.map(() => []);
  rings.forEach((_, i) => {
    if (holders[i].length % 2 === 0) return;
    const owners = polygons.filter((p) => holders[i].includes(p));
    const owner = owners.sort((a, b) => areas[a] - areas[b])[0];
    if (owner !== undefined) holes[polygons.indexOf(owner)].push(i);
  });
  return polygons.map((p, k) => [p, ...holes[k]]);
}

/** mergeRingsTs, in shapefile.wasm when the program has handed it over (operation 12). */
export function mergeRings(rings: readonly (readonly Pt[])[]): number[][] {
  let count = 0;
  for (const r of rings) count += r.length;
  const xy = new Float64Array(2 * count);
  const counts = new Uint32Array(rings.length);
  let k = 0;
  rings.forEach((r, i) => {
    counts[i] = r.length;
    for (const p of r) {
      xy[k++] = p.x;
      xy[k++] = p.y;
    }
  });
  const out = wasm.call(12, [xy, counts]);
  return out === NO_WASM ? mergeRingsTs(rings) : (out as number[][]);
}
