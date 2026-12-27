// The sums for a massing model: a building shell from its outline, its walls, floors and roof as solids and what its
// roof looks like in plan.

import { faceAt } from "./kit.ts";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { offsetPolyline } from "@rodeo.build/geom/geom";
import { buildRoof, roofOutline, type EaveProfile } from "./roofShapes.ts";
import { prism, type Solid } from "@rodeo.build/geom/solids3d";
import { wasm } from "./wasm.ts";

/** the most floors a massing is drawn with; more are refused, as too many to draw one solid each (the module refuses the same) */
/**
 * The roof pitch (degrees) a massing model is drawn with: the typed number, kept to the 1 to 80 the model can take (a
 * typed 0 is 1, its minimum, not the default), and `missing` when there is no number at all.
 */
export function slopeOf(value: unknown, missing = 30): number {
  if (value === undefined || value === null || value === "") return missing;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(80, n)) : missing;
}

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

/** A massing's faces from the module's answer: a count of each, their lengths and their coordinates, in order. */
function facesFromWire(w: { lens: ArrayLike<number>; coords: ArrayLike<number> }): Solid {
  const coords = Float64Array.from(w.coords);
  const lens = Float64Array.from(w.lens);
  const faces: Solid = [];
  let at = 0;
  for (let k = 0; k < lens.length; k++) {
    faces.push(faceAt(coords, at, lens[k]));
    at += lens[k];
  }
  return faces;
}

const flatXy = (pts: readonly Pt[]): Float64Array => Float64Array.from(pts.flatMap((p) => [p.x, p.y]));

/** The module's massing, whole: its answer as a Massing, or null. */
interface WireMassing {
  readonly walls: { lens: ArrayLike<number>; coords: ArrayLike<number> };
  readonly floors: { lens: ArrayLike<number>; coords: ArrayLike<number> };
  readonly roof: { lens: ArrayLike<number>; coords: ArrayLike<number> };
  readonly eaves: ArrayLike<number>;
  readonly lines: ArrayLike<number>;
  readonly fellBack: number;
}

/**
 * The massing of a spec, routed: building.wasm's massing op 2202 gives the whole massing in one call (its walls, floors and
 * roof, the roof built by the same buildRoof composition). massingTs is the TypeScript, which runs without the module.
 */
export function massing(s: MassingSpec): Massing | null {
  if (wasm.inUse()) {
    const out = wasm.call(2202, [
      [s.eave, 0, s.roofThickness, 0],
      Float64Array.of(s.base, s.height, s.floors, s.pitched ? 1 : 0, s.slope, s.overhang, s.roofThickness, s.drawFloors ? 1 : 0, s.slabThickness, s.wallThickness),
      flatXy(s.outline),
    ]);
    if (out !== NO_WASM) {
      if (out === null) return null;
      const w = out as WireMassing;
      const eavesFlat = Float64Array.from(w.eaves);
      const eaves: Pt[] = [];
      for (let k = 0; k < eavesFlat.length; k += 2) eaves.push({ x: eavesFlat[k], y: eavesFlat[k + 1] });
      const lineFlat = Float64Array.from(w.lines);
      const lines: [Pt, Pt][] = [];
      for (let k = 0; k < lineFlat.length; k += 4) lines.push([{ x: lineFlat[k], y: lineFlat[k + 1] }, { x: lineFlat[k + 2], y: lineFlat[k + 3] }]);
      return { walls: facesFromWire(w.walls), floors: facesFromWire(w.floors), roof: facesFromWire(w.roof), eaves, lines, fellBack: w.fellBack === 1 };
    }
  }
  return massingTs(s);
}

/** massing's TypeScript body: the fallback where the module is not in use, and what its check compares with. */
export function massingTs(s: MassingSpec): Massing | null {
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
  const out = wasm.call(2203, [flatXy(ring), Float64Array.of(reach)]);
  if (out === NO_WASM) return limitsRingTs(ring, reach);
  const f = Float64Array.from(out as ArrayLike<number>);
  const pts: Pt[] = [];
  for (let k = 0; k < f.length; k += 2) pts.push({ x: f[k], y: f[k + 1] });
  return pts;
}

/** limitsRing's TypeScript body. */
export function limitsRingTs(ring: readonly Pt[], reach: number): Pt[] {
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
