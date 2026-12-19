// The sums for a massing model: a building shell from its outline, its walls, floors and roof as solids and what its
// roof looks like in plan.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { offsetPolyline } from "@rodeo.build/geom/geom";
import { buildRoof, roofOutline, type EaveProfile } from "./roofShapes.ts";
import { prism, type Solid } from "@rodeo.build/geom/solids3d";
import { wasm } from "./wasm.ts";

/** the most floors a massing is drawn with; more are refused, as too many to draw one solid each (the module refuses the same) */
export const MOST_FLOORS = 1000;

export interface MassingSpec {
  readonly outline: readonly Pt[];
  /** where it stands, as the solids want it */
  readonly base: number;
  /** to the eaves */
  readonly height: number;
  readonly floors: number;
  readonly pitched: boolean;
  readonly eave: EaveProfile;
  /** degrees */
  readonly slope: number;
  readonly overhang: number;
  readonly roofThickness: number;
  readonly drawFloors: boolean;
  readonly slabThickness: number;
  readonly wallThickness: number;
}

export interface Massing {
  readonly walls: Solid;
  readonly floors: Solid;
  readonly roof: Solid;
  /** the roof's edge in plan */
  readonly eaves: readonly Pt[];
  /** hips, valleys and ridges in plan */
  readonly lines: readonly (readonly [Pt, Pt])[];
  /** a pitched roof that couldn't be worked out for this outline, drawn flat */
  readonly fellBack: boolean;
}

export const outlineArea = (ring: readonly Pt[]): number =>
  Math.abs(ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length];
    return sum + p.x * q.y - q.x * p.y;
  }, 0)) / 2;

export const grossArea = (ring: readonly Pt[], floors: number): number => outlineArea(ring) * Math.max(1, floors);

/**
 * Each floor's slab as [level, top], bottom up: the floors' count is the floor count rounded down and at least one, and
 * the levels are spaced evenly up the height. Null when there are more than MOST_FLOORS floors.
 */
export function floorLevels(base: number, height: number, floors: number, slab: number): [number, number][] | null {
  const out = wasm.call(2201, [Float64Array.of(base, height, floors, slab)]);
  if (out === NO_WASM) return floorLevelsTs(base, height, floors, slab);
  const f = out as ArrayLike<number>;
  if (f[0] !== 1) return null;
  const levels: [number, number][] = [];
  for (let i = 1; i + 1 < f.length; i += 2) levels.push([f[i]!, f[i + 1]!]);
  return levels;
}

/** floorLevels' TypeScript body: the fallback where the module is not in use, and what its check compares with. */
export function floorLevelsTs(base: number, height: number, floors: number, slab: number): [number, number][] | null {
  const count = Math.max(1, Math.floor(floors));
  if (count > MOST_FLOORS) return null;
  const levels: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const z = base + (i * height) / count;
    levels.push([z, z + slab]);
  }
  return levels;
}

export function massing(s: MassingSpec): Massing | null {
  const outline = roofOutline(s.outline);
  if (outline.length < 3 || !(s.height > 0)) return null;
  const top = s.base + s.height;
  const inner = s.wallThickness > 0 ? offsetPolyline(outline, true, s.wallThickness) : null;
  const walls = prism(inner && inner.length === outline.length ? [outline, inner] : [outline], s.base, top);
  const floors: number[][] = [];
  if (s.drawFloors && s.slabThickness > 0) {
    const levels = floorLevels(s.base, s.height, s.floors, s.slabThickness);
    if (!levels) return null;
    for (const [z, top] of levels) floors.push(...prism([inner ?? outline], z, top));
  }
  const pitched = s.pitched
    ? buildRoof({
        outline,
        gables: new Set<number>(),
        pitch: (s.slope * Math.PI) / 180,
        bearingHeight: top,
        overhang: s.overhang,
        gableWall: 0,
        eave: s.eave,
        vertical: 0,
        thickness: s.roofThickness,
        bearingInset: 0,
      })
    : null;
  if (pitched) return { walls, floors, roof: pitched.solid, eaves: pitched.eaves, lines: pitched.lines, fellBack: false };
  const eaves = (s.overhang > 0 ? offsetPolyline(outline, true, -s.overhang) : outline) ?? outline;
  return { walls, floors, roof: prism([eaves], top, top + s.roofThickness), eaves, lines: [], fellBack: s.pitched };
}

/** Grade limits this far outside an outline, whichever way round its corners run. */
export function limitsRing(ring: readonly Pt[], reach: number): Pt[] {
  const outline = roofOutline(ring);
  return offsetPolyline(outline, true, -reach) ?? outline;
}

/** The shadow an outline casts along a vector on the ground: the outline moved, and what each side sweeps. */
export function shadowRings(ring: readonly Pt[], dx: number, dy: number): Pt[][] {
  const moved = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
  return [...ring.map((p, i) => {
    const q = ring[(i + 1) % ring.length];
    return [p, q, moved(q), moved(p)];
  }), ring.map(moved)];
}

/** Floor usage kept as Vectorworks' FloorUsageData reports it, one for each floor. */
export function floorUsages(text: string, floors: number): string[] {
  const had = text ? text.split(";") : [];
  return Array.from({ length: Math.max(1, Math.floor(floors)) }, (_, i) => had[i]?.trim() || "Unspecified");
}
