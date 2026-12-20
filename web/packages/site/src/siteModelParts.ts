// The site model's redraw assembly as pure lists: what it draws in plan (contours, label stations, analysis bands,
// slope faces, the cut and fill area, the triangles), in 3D (the mesh, grid, layer cake and skirt, with the lift and
// the base), the striped border, and the figures' numbers. siteModel.ts turns each list into shapes and looks with its
// EditSession, so these functions know nothing of the drawing. Each runs in site.wasm (rust/src/site_model_parts.rs,
// module 50, ops 5001 to 5006) once the program hands the module over, and in its TypeScript body until then or if the
// module ever traps; the lists are the same to the bit.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  bandPieces,
  borderRings,
  boxOf,
  cellFace,
  cellHeight,
  columnFaces,
  contourLevels,
  contourLines,
  cutAndFill,
  differenceSurface,
  ELEVATION_BANDS,
  facesByBand,
  flatPts2,
  flatPts3,
  gappedLine,
  gridCells,
  heightLookup,
  heightRange,
  labelPlace,
  labelStations,
  lineLength,
  placedStations,
  skirtFaces,
  slopeBand,
  smoothed,
  surfaceFigures,
  terracedFaces,
  volumeAbove,
  type ContourLine,
  type HeightAt,
  type Pt3,
  type Surface,
} from "./siteModelShapes.ts";

/** the colours of the elevation analysis (ELEVATION_BANDS - 1 levels between the range's ends) */
const elevationLevels = (min: number, max: number): number[] => Array.from({ length: ELEVATION_BANDS - 1 }, (_, i) => min + ((max - min) * (i + 1)) / ELEVATION_BANDS);

/** a 2D cut and fill area shows where heights differ by more than this, mm */
export const CUT_FILL_TOLERANCE = 1;
/** the most stripes a site border's edge takes */
export const MAX_STRIPES = 600;
/** the most cells a 3D grid draws: past this they're wider than asked */
export const MAX_GRID_CELLS = 40000;

// Output slots of the 3D parts: an elevation band b is 100 + b, a slope band b 200 + b, the terrain 300, the skirt 301.
export const SLOT_ELEVATION = 100;
export const SLOT_SLOPE = 200;
export const SLOT_TERRAIN = 300;
export const SLOT_SKIRT = 301;

/** The 3D style, as a code: 0 none, 1 to 3 the mesh's (plain, elevation, slope), 4 to 7 the grid's, 8 and 9 extruded. */
export const SOLID_STYLE = { none: 0, mesh: 1, meshElevation: 2, meshSlope: 3, grid: 4, gridElevation: 5, gridSlope: 6, columns: 7, extruded: 8, extrudedColoured: 9 } as const;

/** One contour level as the plan draws it: its height, whether it is a major one, and the width its label takes, mm. */
export interface PlanLevel {
  readonly z: number;
  readonly major: boolean;
  readonly width: number;
}

/** A contour label put by hand. */
export interface PlanLabel {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ContourPlanInput {
  readonly levels: readonly PlanLevel[];
  /** the smoothed style */
  readonly smooth: boolean;
  /** 0 the labels place themselves, 1 by hand (the placed labels), 2 none */
  readonly stations: 0 | 1 | 2;
  /** the labels placed themselves: 0 none, 1 every contour, 2 the major contours only */
  readonly auto: 0 | 1 | 2;
  readonly minDistance: number;
  readonly maxLabels: number;
  readonly placed: readonly PlanLabel[];
  /** how close a placed label's height must be to its level, m (the model's LEVEL_TOLERANCE) */
  readonly tolerance: number;
  /** drawn faint (the other surface of a pair) */
  readonly faint: boolean;
}

/**
 * The plan's items, in drawing order. meta has six numbers an item: its kind (0 a line piece, 1 a label), its look
 * (faint * 2 + major, for a piece), its level's index, its count of points (a piece's; 1 for a label), whether a piece is
 * closed (1) or not, and a label's angle (degrees). pts holds the points, x and y, of each item in turn.
 */
export interface PlanItems {
  readonly meta: Float64Array;
  readonly pts: Float64Array;
}

/** The contour plan of one surface, as items (its lines gapped by labels, and the labels). */
export function contourPlan(surface: Surface, input: ContourPlanInput): PlanItems {
  const flags = Float64Array.of(input.smooth ? 1 : 0, input.stations, input.auto, input.minDistance, input.maxLabels, input.tolerance, input.faint ? 1 : 0);
  const placed = Float64Array.from(input.placed.flatMap((l) => [l.x, l.y, l.z]));
  const out = wasm.call(5001, [
    flatPts3(surface.points),
    surface.triangles,
    Float64Array.from(input.levels.map((l) => l.z)),
    Float64Array.from(input.levels.map((l) => (l.major ? 1 : 0))),
    Float64Array.from(input.levels.map((l) => l.width)),
    flags,
    placed,
  ]);
  return out !== NO_WASM ? (out as PlanItems) : contourPlanTs(surface, input);
}

/**
 * The label stations along a line that place themselves: auto 0 none, 1 every contour, 2 the major contours only (the
 * model's labels); a line shorter than three labels takes none, and minDistance (0 for none) spaces them.
 */
export function automaticStationsOf(line: ContourLine, major: boolean, width: number, auto: 0 | 1 | 2, minDistance: number, maxLabels: number): number[] {
  if (auto === 0 || (auto === 2 && !major)) return [];
  const length = lineLength(line);
  if (length < width * 3) return [];
  const most = Math.max(1, Math.floor(maxLabels));
  return labelStations(line, Math.max(1, Math.min(most, minDistance > 0 ? Math.floor(length / minDistance) : most)));
}

/** A surface's contour lines at a level, smoothed when the style asks. */
const linesOf = (surface: Surface, z: number, smooth: boolean): ContourLine[] => {
  const lines = contourLines(surface, z);
  return smooth ? lines.map(smoothed) : lines;
};

/** contourPlan in TypeScript: the reference for op 5001. */
export function contourPlanTs(surface: Surface, input: ContourPlanInput): PlanItems {
  const heightAt: HeightAt = heightLookup(surface);
  const meta: number[] = [];
  const pts: number[] = [];
  input.levels.forEach((level, index) => {
    const lines = linesOf(surface, level.z, input.smooth);
    const byHand = input.stations === 1 ? placedStations(lines, input.placed.filter((l) => Math.abs(l.z - level.z) < input.tolerance)) : null;
    lines.forEach((line, i) => {
      const stations = byHand ? byHand[i] : input.stations === 2 ? [] : automaticStationsOf(line, level.major, level.width, input.auto, input.minDistance, input.maxLabels);
      for (const piece of gappedLine(line, stations, level.width)) {
        meta.push(0, (input.faint ? 2 : 0) + (level.major ? 1 : 0), index, piece.points.length, piece.closed ? 1 : 0, 0);
        for (const p of piece.points) pts.push(p.x, p.y);
      }
      for (const at of stations) {
        const place = labelPlace(line, at, heightAt);
        meta.push(1, 0, index, 1, 0, place.angle);
        pts.push(place.at.x, place.at.y);
      }
    });
  });
  return { meta: Float64Array.from(meta), pts: Float64Array.from(pts) };
}

export interface PlanBandsInput {
  /** the surface the plan draws: the existing one (true) or the proposed one */
  readonly mainIsExisting: boolean;
  /** the range of heights the elevation analysis spans, m */
  readonly rangeMin: number;
  readonly rangeMax: number;
  readonly elevation: boolean;
  readonly slope: boolean;
  /** the cut and fill area (the model's cut and fill is on, and it has been modified) */
  readonly cutFill: boolean;
  /** the surface's triangles drawn as outlines (the triangle styles) */
  readonly triangles: boolean;
  /** both surfaces drawn (Proposed + Existing, modified): the existing one faint */
  readonly both: boolean;
  /** the site's border, to cut the difference surface by; null when none */
  readonly border: readonly Pt[] | null;
}

/**
 * The analysis polygons of a plan, in drawing order: the elevation bands (kind 0, band 0 to 7), the slope bands (kind 1,
 * band 0 to 4), the cut and fill (kind 2, band 0 cut, 2 fill) and the triangle outlines (kind 3, band 1 faint). meta has
 * three numbers a polygon: kind, band, count of points; pts the points, x and y.
 */
export function planBands(existing: Surface, proposed: Surface, input: PlanBandsInput): PlanItems {
  const flags = Float64Array.of(
    input.mainIsExisting ? 1 : 0,
    input.rangeMin,
    input.rangeMax,
    input.elevation ? 1 : 0,
    input.slope ? 1 : 0,
    input.cutFill ? 1 : 0,
    input.triangles ? 1 : 0,
    input.both ? 1 : 0,
  );
  const out = wasm.call(5002, [
    flatPts3(existing.points),
    existing.triangles,
    flatPts3(proposed.points),
    proposed.triangles,
    flags,
    input.border ? flatPts2(input.border) : Float64Array.of(),
    input.border ? 1 : 0,
  ]);
  return out !== NO_WASM ? (out as PlanItems) : planBandsTs(existing, proposed, input);
}

/** planBands in TypeScript: the reference for op 5002. */
export function planBandsTs(existing: Surface, proposed: Surface, input: PlanBandsInput): PlanItems {
  const main = input.mainIsExisting ? existing : proposed;
  const meta: number[] = [];
  const pts: number[] = [];
  const polygon = (kind: number, band: number, ring: readonly (readonly [number, number])[]): void => {
    meta.push(kind, band, ring.length);
    for (const p of ring) pts.push(p[0], p[1]);
  };
  if (input.elevation) {
    const levels = elevationLevels(input.rangeMin, input.rangeMax);
    for (const piece of bandPieces(main, levels)) polygon(0, piece.band, piece.ring.map((q): [number, number] => [q[0], q[1]]));
  }
  if (input.slope) {
    for (const [band, faces] of facesByBand(main, slopeBand)) {
      for (const f of faces) polygon(1, band, [[f[0], f[1]], [f[3], f[4]], [f[6], f[7]]]);
    }
  }
  if (input.cutFill) {
    const diff = differenceSurface(existing, proposed, heightLookup(existing), heightLookup(proposed), input.border);
    if (diff) {
      for (const piece of bandPieces(diff, [-CUT_FILL_TOLERANCE, CUT_FILL_TOLERANCE])) {
        if (piece.band !== 1) polygon(2, piece.band, piece.ring.map((q): [number, number] => [q[0], q[1]]));
      }
    }
  }
  if (input.triangles) {
    for (const surface of input.both ? [existing, proposed] : [main]) {
      const faint = input.both && surface === existing ? 1 : 0;
      for (const f of facesByBand(surface, () => 0).get(0) ?? []) polygon(3, faint, [[f[0], f[1]], [f[3], f[4]], [f[6], f[7]]]);
    }
  }
  return { meta: Float64Array.from(meta), pts: Float64Array.from(pts) };
}

export interface SolidInput {
  /** what is drawn in 3D: 0 the existing surface, 1 the proposed one, 2 the cut and fill */
  readonly display: 0 | 1 | 2;
  /** a SOLID_STYLE code */
  readonly style: number;
  /** the mesh styles (the skirt, the bed's raise and the 3D contours of a mesh apply) */
  readonly mesh: boolean;
  /** the 3D contour lines are drawn */
  readonly contours: boolean;
  readonly skirt: boolean;
  /** the model's minimum elevation, m, and the range of both surfaces' heights (the base is the lower of the two) */
  readonly min: number;
  readonly rangeMin: number;
  /** the layer's lift, added to every height (negative of its elevation) */
  readonly lift: number;
  readonly interval: number;
  readonly offset: number;
  readonly gridSpacing: number;
}

/**
 * The 3D parts of a model: groups of faces in their order (slot and count of faces each; a face's values are sizes[i]
 * numbers of faces, flat), the 3D contour lines (count of lines each: closed and count of points; then their x, y and z),
 * the mesh's raise over the ground (for the texture beds) and whether nothing is drawn (the cut and fill has no area).
 */
export interface SolidParts {
  readonly none: number;
  readonly raised: number;
  readonly groups: Float64Array;
  readonly sizes: Float64Array;
  readonly faces: Float64Array;
  readonly lines: Float64Array;
  readonly linePts: Float64Array;
}

/** The 3D parts of a site model's surfaces. */
export function solidParts(existing: Surface, proposed: Surface, border: readonly Pt[] | null, input: SolidInput): SolidParts {
  const flags = Float64Array.of(
    input.display,
    input.style,
    input.mesh ? 1 : 0,
    input.contours ? 1 : 0,
    input.skirt ? 1 : 0,
    input.min,
    input.rangeMin,
    input.lift,
    input.interval,
    input.offset,
    input.gridSpacing,
  );
  const out = wasm.call(5003, [
    flatPts3(existing.points),
    existing.triangles,
    flatPts3(proposed.points),
    proposed.triangles,
    flags,
    border ? flatPts2(border) : Float64Array.of(),
    border ? 1 : 0,
  ]);
  return out !== NO_WASM ? (out as SolidParts) : solidPartsTs(existing, proposed, border, input);
}

/** solidParts in TypeScript: the reference for op 5003. */
export function solidPartsTs(existing: Surface, proposed: Surface, border: readonly Pt[] | null, input: SolidInput): SolidParts {
  const groups: number[] = [];
  const sizes: number[] = [];
  const faces: number[] = [];
  const lines: number[] = [];
  const linePts: number[] = [];
  const none = (): SolidParts => ({ none: 1, raised: 0, groups: Float64Array.of(), sizes: Float64Array.of(), faces: Float64Array.of(), lines: Float64Array.of(), linePts: Float64Array.of() });
  const part = (list: readonly number[][], slot: number): void => {
    if (!list.length) return;
    groups.push(slot, list.length);
    for (const face of list) {
      sizes.push(face.length);
      for (const v of face) faces.push(v);
    }
  };
  // faces grouped by a band, in the order the bands first come (a Map's)
  const byBand = (entries: readonly { band: number; face: number[] }[], slot: number): void => {
    const bands = new Map<number, number[][]>();
    for (const e of entries) {
      const list = bands.get(e.band);
      if (list) list.push(e.face);
      else bands.set(e.band, [e.face]);
    }
    for (const [band, list] of bands) part(list, slot + band);
  };
  let surface: Surface = existing;
  const base = Math.min(input.min, input.rangeMin);
  if (input.display === 0) surface = existing;
  else if (input.display === 1) surface = proposed;
  else {
    const diff = differenceSurface(existing, proposed, heightLookup(existing), heightLookup(proposed), border);
    if (!diff) return none();
    surface = { points: diff.points.map((p): Pt3 => [p[0], p[1], p[2] + base]), triangles: diff.triangles };
  }
  // the layer's elevation is added as they're made, and a plug-in object's drawing is lifted by it again when shown
  const lift = input.lift;
  const heights = heightRange(surface);
  const levels = elevationLevels(heights.min, heights.max);
  const bandFor = (z: number): number => levels.filter((l) => l <= z).length;
  switch (input.style) {
    case SOLID_STYLE.mesh:
      part(facesByBand(surface, () => 0, lift).get(0) ?? [], SLOT_TERRAIN);
      break;
    case SOLID_STYLE.meshElevation:
      byBand(
        bandPieces(surface, levels).map((p) => ({ band: p.band, face: p.ring.flatMap((q) => [q[0], q[1], q[2] + lift]) })),
        SLOT_ELEVATION,
      );
      break;
    case SOLID_STYLE.meshSlope:
      byBand(
        [...facesByBand(surface, slopeBand, lift)].flatMap(([band, list]) => list.map((face) => ({ band, face }))),
        SLOT_SLOPE,
      );
      break;
    case SOLID_STYLE.grid:
    case SOLID_STYLE.gridElevation:
    case SOLID_STYLE.gridSlope:
    case SOLID_STYLE.columns: {
      const box = boxOf(surface);
      const spacing = Math.max(input.gridSpacing, Math.sqrt(((box.x1 - box.x0) * (box.y1 - box.y0)) / MAX_GRID_CELLS));
      const cells = gridCells(heightLookup(surface), box, spacing);
      if (input.style === SOLID_STYLE.grid) part(cells.map((c) => cellFace(c, lift)), SLOT_TERRAIN);
      else if (input.style === SOLID_STYLE.gridElevation) byBand(cells.map((c) => ({ band: bandFor(cellHeight(c)), face: cellFace(c, lift) })), SLOT_ELEVATION);
      else if (input.style === SOLID_STYLE.gridSlope) byBand(cells.map((c) => ({ band: slopeBand(c.corners[0], c.corners[1], c.corners[2]), face: cellFace(c, lift) })), SLOT_SLOPE);
      else part(cells.flatMap((c) => columnFaces(c, base, lift)), SLOT_TERRAIN);
      break;
    }
    case SOLID_STYLE.extruded:
    case SOLID_STYLE.extrudedColoured: {
      const contours = contourLevels(heights.min, heights.max, input.interval, 0, input.offset).map((l) => l.z);
      const terraced = terracedFaces(surface, contours, base, lift);
      if (input.style === SOLID_STYLE.extrudedColoured) {
        byBand(
          terraced.map((f) => ({ band: Math.min(ELEVATION_BANDS - 1, Math.floor((f.band / (contours.length + 1)) * ELEVATION_BANDS)), face: f.face })),
          SLOT_ELEVATION,
        );
      } else part(terraced.map((f) => f.face), SLOT_TERRAIN);
      break;
    }
    default:
      break;
  }
  if (input.mesh && input.display !== 2 && input.skirt) part(skirtFaces(surface, base, lift), SLOT_SKIRT);
  const raised = lift + Math.max((heights.max - heights.min) / 300, 5);
  if (input.contours) {
    for (const level of contourLevels(heights.min, heights.max, input.interval, 0, input.offset)) {
      for (const line of contourLines(surface, level.z)) {
        lines.push(line.closed ? 1 : 0, line.points.length);
        for (const p of line.points) linePts.push(p.x, p.y, level.z + lift);
      }
    }
  }
  return {
    none: 0,
    raised,
    groups: Float64Array.from(groups),
    sizes: Float64Array.from(sizes),
    faces: Float64Array.from(faces),
    lines: Float64Array.from(lines),
    linePts: Float64Array.from(linePts),
  };
}

export interface StripeInput {
  /** a stripe's length on paper, mm: STRIPE_MM times the layer's scale */
  readonly stripe: number;
}

/**
 * The striped border of a surface: for each ring of its edge, the ring (kind 0) and then its red stripes, the pieces of
 * the ring between its labels-style stations (kind 1). meta has two numbers an item: its kind and its count of points.
 */
export function stripeParts(surface: Surface, input: StripeInput): PlanItems {
  const out = wasm.call(5004, [flatPts3(surface.points), surface.triangles, Float64Array.of(input.stripe)]);
  return out !== NO_WASM ? (out as PlanItems) : stripePartsTs(surface, input);
}

/** stripeParts in TypeScript: the reference for op 5004. */
export function stripePartsTs(surface: Surface, input: StripeInput): PlanItems {
  const meta: number[] = [];
  const pts: number[] = [];
  for (const ring of borderRings(surface)) {
    meta.push(0, ring.length);
    for (const p of ring) pts.push(p.x, p.y);
    const line = { points: ring, closed: true };
    const length = lineLength(line);
    const stripe = Math.max(input.stripe, length / MAX_STRIPES);
    const count = Math.max(2, Math.floor(length / stripe / 2));
    for (const piece of gappedLine(line, labelStations(line, count), length / count / 2)) {
      meta.push(1, piece.points.length);
      for (const p of piece.points) pts.push(p.x, p.y);
    }
  }
  return { meta: Float64Array.from(meta), pts: Float64Array.from(pts) };
}

/**
 * The figures' numbers: the existing surface's projected area and its area on the slope (mm², mm²), the proposed one's
 * area on the slope, the volume above the datum of each (mm³), and the cut and fill (mm³). Unmodified, the proposed
 * figures are the existing ones and the cut and fill are 0.
 */
export function figureNumbers(existing: Surface, proposed: Surface, modified: boolean, datum: number): Float64Array {
  const out = wasm.call(5005, [flatPts3(existing.points), existing.triangles, flatPts3(proposed.points), proposed.triangles, Float64Array.of(modified ? 1 : 0, datum)]);
  return out !== NO_WASM ? (out as Float64Array) : figureNumbersTs(existing, proposed, modified, datum);
}

/** figureNumbers in TypeScript: the reference for op 5005. */
export function figureNumbersTs(existing: Surface, proposed: Surface, modified: boolean, datum: number): Float64Array {
  const was = surfaceFigures(existing);
  const now = modified ? surfaceFigures(proposed) : was;
  const before = volumeAbove(existing, datum);
  const after = modified ? volumeAbove(proposed, datum) : before;
  const { cut, fill } = modified ? cutAndFill(heightLookup(existing), heightLookup(proposed), boxOf(existing)) : { cut: 0, fill: 0 };
  return Float64Array.of(was.projected, was.area, now.area, before, after, cut, fill);
}

/**
 * A surface's contour lines at each of a set of levels, as the Rhino file's curves draw them: per line, its level's
 * index (meta: closed, count of points, level index) and its points in plan (pts: x and y).
 */
export function contourLevelLines(surface: Surface, zs: readonly number[]): PlanItems {
  const out = wasm.call(5006, [flatPts3(surface.points), surface.triangles, Float64Array.from(zs)]);
  return out !== NO_WASM ? (out as PlanItems) : contourLevelLinesTs(surface, zs);
}

/** contourLevelLines in TypeScript: the reference for op 5006. */
export function contourLevelLinesTs(surface: Surface, zs: readonly number[]): PlanItems {
  const meta: number[] = [];
  const pts: number[] = [];
  zs.forEach((z, index) => {
    for (const line of contourLines(surface, z)) {
      meta.push(line.closed ? 1 : 0, line.points.length, index);
      for (const p of line.points) pts.push(p.x, p.y);
    }
  });
  return { meta: Float64Array.from(meta), pts: Float64Array.from(pts) };
}
