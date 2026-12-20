// Check-only: main's redraw code (siteModel.ts before the site model parts moved to siteModelParts.ts), transcribed into
// the same flat lists, so that the parts and the module can be checked against what main drew. Nothing imports this
// file but siteModelPartsWasm.check.ts. The logic is main's, line for line, except that each shape it added is written
// as an item (the same layout siteModelParts.ts returns) instead of an EditSession call.

import type { Pt } from "@rodeo.build/vwx";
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
  type Surface,
} from "./siteModelShapes.ts";
import type { PlanBandsInput, PlanItems, PlanLabel, PlanLevel, SolidInput, SolidParts } from "./siteModelParts.ts";
import { SOLID_STYLE } from "./siteModelParts.ts";

const MAX_STRIPES = 600;
const MAX_GRID_CELLS = 40000;
const CUT_FILL_TOLERANCE = 1;

/** main's automaticStations(m, line, major, width): labels is "Major and minor contours" (auto 1) or "Major contours" (2). */
function automaticStations(line: ContourLine, major: boolean, width: number, auto: number, minDistance: number, maxLabels: number): number[] {
  if (!(auto === 1 || (auto === 2 && major))) return [];
  const length = lineLength(line);
  if (length < width * 3) return [];
  const most = Math.max(1, Math.floor(maxLabels));
  return labelStations(line, Math.max(1, Math.min(most, minDistance > 0 ? Math.floor(length / minDistance) : most)));
}

/** main's planParts contour branch, for one surface: a contours(surface, at, faint, labelled) call. */
export function mainContourPlan(
  surface: Surface,
  levels: readonly PlanLevel[],
  smooth: boolean,
  mode: 0 | 1 | 2,
  auto: number,
  minDistance: number,
  maxLabels: number,
  placed: readonly PlanLabel[],
  tolerance: number,
  faint: boolean,
): PlanItems {
  const at = heightLookup(surface);
  const meta: number[] = [];
  const pts: number[] = [];
  levels.forEach((level, index) => {
    const linesAt = (z: number): ContourLine[] => {
      const lines = contourLines(surface, z);
      return smooth ? lines.map(smoothed) : lines;
    };
    const byHand = mode === 1 ? placedStations(linesAt(level.z), placed.filter((l) => Math.abs(l.z - level.z) < tolerance)) : null;
    linesAt(level.z).forEach((line, i) => {
      const stations = byHand ? byHand[i] : mode === 2 ? [] : automaticStations(line, level.major, level.width, auto, minDistance, maxLabels);
      for (const piece of gappedLine(line, stations, level.width)) {
        meta.push(0, (faint ? 2 : 0) + (level.major ? 1 : 0), index, piece.points.length, piece.closed ? 1 : 0, 0);
        for (const p of piece.points) pts.push(p.x, p.y);
      }
      for (const a of stations) {
        const place = labelPlace(line, a, at);
        meta.push(1, 0, index, 1, 0, place.angle);
        pts.push(place.at.x, place.at.y);
      }
    });
  });
  return { meta: Float64Array.from(meta), pts: Float64Array.from(pts) };
}

/** main's planParts analysis bands and triangles, in its order. */
export function mainPlanBands(existing: Surface, proposed: Surface, input: PlanBandsInput): PlanItems {
  const main = input.mainIsExisting ? existing : proposed;
  const meta: number[] = [];
  const pts: number[] = [];
  const add = (kind: number, band: number, ring: readonly (readonly [number, number])[]): void => {
    meta.push(kind, band, ring.length);
    for (const [x, y] of ring) pts.push(x, y);
  };
  if (input.elevation) {
    const levels = Array.from({ length: ELEVATION_BANDS - 1 }, (_, i) => input.rangeMin + ((input.rangeMax - input.rangeMin) * (i + 1)) / ELEVATION_BANDS);
    for (const piece of bandPieces(main, levels)) add(0, piece.band, piece.ring.map((q): [number, number] => [q[0], q[1]]));
  }
  if (input.slope) {
    for (const [band, faces] of facesByBand(main, slopeBand)) {
      for (const f of faces) add(1, band, [[f[0], f[1]], [f[3], f[4]], [f[6], f[7]]]);
    }
  }
  if (input.cutFill) {
    const diff = differenceSurface(existing, proposed, heightLookup(existing), heightLookup(proposed), input.border);
    if (diff) {
      for (const piece of bandPieces(diff, [-CUT_FILL_TOLERANCE, CUT_FILL_TOLERANCE])) {
        if (piece.band !== 1) add(2, piece.band, piece.ring.map((q): [number, number] => [q[0], q[1]]));
      }
    }
  }
  if (input.triangles) {
    for (const surface of input.both ? [existing, proposed] : [main]) {
      const faint = input.both && surface === existing ? 1 : 0;
      for (const f of facesByBand(surface, () => 0).get(0) ?? []) add(3, faint, [[f[0], f[1]], [f[3], f[4]], [f[6], f[7]]]);
    }
  }
  return { meta: Float64Array.from(meta), pts: Float64Array.from(pts) };
}

/** main's solidParts (siteModel.ts), with the style given as its code and the parts as groups. */
export function mainSolidParts(existing: Surface, proposed: Surface, border: readonly Pt[] | null, input: SolidInput): SolidParts {
  const groups: number[] = [];
  const sizes: number[] = [];
  const faces: number[] = [];
  const lines: number[] = [];
  const linePts: number[] = [];
  const none = (): SolidParts => ({ none: 1, raised: 0, groups: Float64Array.of(), sizes: Float64Array.of(), faces: Float64Array.of(), lines: Float64Array.of(), linePts: Float64Array.of() });
  const part = (list: readonly number[][], slot: number): void => {
    if (!list.length) return;
    groups.push(slot, list.length);
    for (const f of list) {
      sizes.push(f.length);
      for (const v of f) faces.push(v);
    }
  };
  const byBand = (entries: readonly { band: number; face: number[] }[], slot: number): void => {
    const m = new Map<number, number[][]>();
    for (const e of entries) {
      const l = m.get(e.band);
      if (l) l.push(e.face);
      else m.set(e.band, [e.face]);
    }
    for (const [band, l] of m) part(l, slot + band);
  };
  const base = Math.min(input.min, input.rangeMin);
  let surface: Surface;
  if (input.display === 0) surface = existing;
  else if (input.display === 1) surface = proposed;
  else {
    const diff = differenceSurface(existing, proposed, heightLookup(existing), heightLookup(proposed), border);
    if (!diff) return none();
    surface = { points: diff.points.map((p): [number, number, number] => [p[0], p[1], p[2] + base]), triangles: diff.triangles };
  }
  const lift = input.lift;
  const heights = heightRange(surface);
  const levels = Array.from({ length: ELEVATION_BANDS - 1 }, (_, i) => heights.min + ((heights.max - heights.min) * (i + 1)) / ELEVATION_BANDS);
  const bandFor = (z: number): number => levels.filter((l) => l <= z).length;
  const s = input.style;
  if (s === SOLID_STYLE.mesh) part(facesByBand(surface, () => 0, lift).get(0) ?? [], 300);
  else if (s === SOLID_STYLE.meshElevation) byBand(bandPieces(surface, levels).map((p) => ({ band: p.band, face: p.ring.flatMap((q) => [q[0], q[1], q[2] + lift]) })), 100);
  else if (s === SOLID_STYLE.meshSlope) {
    for (const [band, list] of facesByBand(surface, slopeBand, lift)) part(list, 200 + band);
  } else if (s >= SOLID_STYLE.grid && s <= SOLID_STYLE.columns) {
    const box = boxOf(surface);
    const spacing = Math.max(input.gridSpacing, Math.sqrt(((box.x1 - box.x0) * (box.y1 - box.y0)) / MAX_GRID_CELLS));
    const cells = gridCells(heightLookup(surface), box, spacing);
    if (s === SOLID_STYLE.grid) part(cells.map((c) => cellFace(c, lift)), 300);
    else if (s === SOLID_STYLE.gridElevation) byBand(cells.map((c) => ({ band: bandFor(cellHeight(c)), face: cellFace(c, lift) })), 100);
    else if (s === SOLID_STYLE.gridSlope) byBand(cells.map((c) => ({ band: slopeBand(c.corners[0], c.corners[1], c.corners[2]), face: cellFace(c, lift) })), 200);
    else part(cells.flatMap((c) => columnFaces(c, base, lift)), 300);
  } else if (s === SOLID_STYLE.extruded || s === SOLID_STYLE.extrudedColoured) {
    const cont = contourLevels(heights.min, heights.max, input.interval, 0, input.offset).map((l) => l.z);
    const tf = terracedFaces(surface, cont, base, lift);
    if (s === SOLID_STYLE.extrudedColoured) byBand(tf.map((f) => ({ band: Math.min(ELEVATION_BANDS - 1, Math.floor((f.band / (cont.length + 1)) * ELEVATION_BANDS)), face: f.face })), 100);
    else part(tf.map((f) => f.face), 300);
  }
  if (input.mesh && input.display !== 2 && input.skirt) part(skirtFaces(surface, base, lift), 301);
  const raised = lift + Math.max((heights.max - heights.min) / 300, 5);
  if (input.contours) {
    for (const level of contourLevels(heights.min, heights.max, input.interval, 0, input.offset)) {
      for (const line of contourLines(surface, level.z)) {
        lines.push(line.closed ? 1 : 0, line.points.length);
        for (const p of line.points) linePts.push(p.x, p.y, level.z + lift);
      }
    }
  }
  return { none: 0, raised, groups: Float64Array.from(groups), sizes: Float64Array.from(sizes), faces: Float64Array.from(faces), lines: Float64Array.from(lines), linePts: Float64Array.from(linePts) };
}

/** main's stripes(s, m, surface, ...): the rings and their red stripes. */
export function mainStripes(surface: Surface, stripe: number): PlanItems {
  const meta: number[] = [];
  const pts: number[] = [];
  for (const ring of borderRings(surface)) {
    meta.push(0, ring.length);
    for (const p of ring) pts.push(p.x, p.y);
    const line = { points: ring, closed: true };
    const length = lineLength(line);
    const st = Math.max(stripe, length / MAX_STRIPES);
    const count = Math.max(2, Math.floor(length / st / 2));
    for (const piece of gappedLine(line, labelStations(line, count), length / count / 2)) {
      meta.push(1, piece.points.length);
      for (const p of piece.points) pts.push(p.x, p.y);
    }
  }
  return { meta: Float64Array.from(meta), pts: Float64Array.from(pts) };
}

/** main's figures(s, m, t) numbers. */
export function mainFigures(existing: Surface, proposed: Surface, modified: boolean, datum: number): Float64Array {
  const was = surfaceFigures(existing);
  const now = modified ? surfaceFigures(proposed) : was;
  const before = volumeAbove(existing, datum);
  const after = modified ? volumeAbove(proposed, datum) : before;
  const { cut, fill } = modified ? cutAndFill(heightLookup(existing), heightLookup(proposed), boxOf(existing)) : { cut: 0, fill: 0 };
  return Float64Array.of(was.projected, was.area, now.area, before, after, cut, fill);
}

/** main's contourCurves per level: each line of contourLines at each level. */
export function mainContourLevelLines(surface: Surface, zs: readonly number[]): PlanItems {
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
