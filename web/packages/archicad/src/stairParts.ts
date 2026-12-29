// Stair parts drawn from the stair's own data when their scripts can't draw them. Archicad's Tread,
// Riser and stringer parts call macros (basicStairTread_m, basicStairRiser_m…) from Archicad's own
// library, which a project doesn't carry, so the parts' scripts run but draw nothing. What they would
// draw is mostly what componentGlobals.ts reads for them: a tread is its outline (STAIR_TREAD_GEOMETRY,
// front edge on the part's x axis, going along +y) of TREAD_THICKNESS below its top; a riser stands on
// its step line under the tread above (its top at the part's origin, RISER_HEIGHT down); a stringer is
// its section (ac_stairStructureWidth wide, ac_stairStructureThickness deep) under its path
// (STAIR_STRUCTURE_GEOMETRY's x, y, z). Checked against Hillside House's stairs: each riser's top lies
// at the underside of the tread above it and its foot at the underside of the one below.

import type { Body as GdlBody, GdlArray, Value } from "./gdl/runtime.ts";
import { triangulate } from "./gdl/polygon.ts";
import { componentAngle, componentGlobals, stringerBand } from "./componentGlobals.ts";
import { SUBTYPE, type PlacedObject } from "./libparts.ts";
import type { ArchicadRead } from "./read.ts";

type V3 = [number, number, number];

/** A closed body of faces (counter-clockwise from outside) in metres in the part's frame, in one surface (0: the part's own). */
const solid = (faces: V3[][], material: number | undefined): GdlBody[] => (faces.length ? [{ faces: faces.map((pts) => ({ pts, material: material ?? 0 })), closed: true }] : []);

const isArr = (v: Value | undefined): v is GdlArray => typeof v === "object" && v !== null && (v as GdlArray).kind === "array";
const numOf = (v: Value | undefined, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** A row of a 2-dimensional GDL array (1-based row r), as numbers. */
function row(a: GdlArray, r: number): number[] {
  const cols = a.cols || 1;
  return a.data.slice((r - 1) * cols, r * cols).map((x) => (typeof x === "number" ? x : Number(x) || 0));
}

/** The closed prism of a plan outline (counter-clockwise or not) from z0 to z1. */
function prism(outline: readonly [number, number][], z0: number, z1: number): V3[][] {
  let ring = outline.filter((p, i) => i === 0 || Math.hypot(p[0] - outline[i - 1][0], p[1] - outline[i - 1][1]) > 1e-9);
  if (ring.length > 1 && Math.hypot(ring[0][0] - ring.at(-1)![0], ring[0][1] - ring.at(-1)![1]) <= 1e-9) ring = ring.slice(0, -1);
  if (ring.length < 3 || !(z1 > z0)) return [];
  let area = 0;
  for (let i = 0; i < ring.length; i++) area += ring[i][0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * ring[i][1];
  if (Math.abs(area) < 1e-12) return [];
  if (area < 0) ring = [...ring].reverse();
  const faces: V3[][] = [];
  for (const [a, b, c] of triangulate([ring.map(([x, y]) => [x, y] as [number, number])])) {
    faces.push([[...ring[a], z1], [...ring[b], z1], [...ring[c], z1]]);
    faces.push([[...ring[c], z0], [...ring[b], z0], [...ring[a], z0]]);
  }
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    faces.push([[p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]]);
  }
  return faces;
}

/** A closed box between eight corners: bottom ring a b c d, top ring e f g h above them, a b c d counter-clockwise seen from above. */
function hexa(a: V3, b: V3, c: V3, d: V3, e: V3, f: V3, g: V3, h: V3): V3[][] {
  return [
    [d, c, b, a],
    [e, f, g, h],
    [a, b, f, e],
    [b, c, g, f],
    [c, d, h, g],
    [d, a, e, h],
  ];
}

/** The surface a building material is drawn in, or undefined. */
function surfaceOfBuildingMaterial(read: ArchicadRead, index: number): number | undefined {
  return read.attributes.buildingMaterials.find((b) => b.index === index)?.surface;
}

/** A placed part's parameter by name, case-insensitive. */
function param(part: PlacedObject, name: string): Value | undefined {
  const p = part.params.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return p ? (p.value as Value) : undefined;
}

/** The surface of a stringer or beam: its own, else its building material's. */
function beamSurface(read: ArchicadRead, part: PlacedObject): number | undefined {
  const surface = numOf(param(part, "matBeamLeft"), NaN);
  const bm = numOf(param(part, "bmatBeam"), NaN);
  return Number.isFinite(surface) && surface > 0 ? surface : Number.isFinite(bm) ? surfaceOfBuildingMaterial(read, bm) : undefined;
}

/**
 * The body of a straight flight's stringer, from its own records (stringerBand), in its frame (see stairPartAngle);
 * none for any other part. Its script builds it from the outline of every step with how each edge of it meets the flight
 * (STAIR_STRUCTURE_GEOMETRY), which no record read so far gives, and drew only the first step's bracket without it.
 */
export function flightStringerBodies(read: ArchicadRead, part: PlacedObject): GdlBody[] {
  const band = stringerBand(read, part);
  if (!band) return [];
  const turn = stairPartAngle(read, part);
  const c = Math.cos(turn);
  const sn = Math.sin(turn);
  const into = (x: number, y: number): [number, number] => [c * x + sn * y, -sn * x + c * y];
  const [ax, ay] = into(band.at.x, band.at.y);
  const [dx, dy] = into(band.dir.x, band.dir.y);
  // the outline stands in the plane along the flight and up; the prism's third axis is to the flight's right
  const [w0, w1] = band.side > 0 ? [-band.width, 0] : [0, band.width];
  const faces = prism(band.outline, w0, w1).map((f) => f.map(([s, z, w]): V3 => [ax + dx * s + dy * w, ay + dy * s - dx * w, z]));
  return solid(faces, beamSurface(read, part));
}

/** The bodies of a tread, riser or stringer, in its frame (see componentAngle for its turn); none when the part is none of these or its stair gives it nothing. */
export function stairPartBodies(read: ArchicadRead, part: PlacedObject): GdlBody[] {
  const g = componentGlobals(read, part);
  if (!g) return [];
  // which part it is by its subtype (a library in Italian names a riser Alzata), else by its English name
  const name = (part.libPart?.fileName ?? "").toLowerCase();
  const subtype = part.libPart?.subtype?.toUpperCase();
  const isTread = subtype === SUBTYPE.stairTread || /tread/.test(name);
  const isRiser = subtype === SUBTYPE.stairRiser || /riser/.test(name);
  const isStructure = subtype === SUBTYPE.stairStructure || subtype === SUBTYPE.stairBeam || /stringer|structure|support|cantilever|beam/.test(name);
  const bmat = numOf(param(part, "structureBMat"), NaN);
  const material = Number.isFinite(bmat) ? surfaceOfBuildingMaterial(read, bmat) : undefined;

  const tread = g.get("STAIR_TREAD_GEOMETRY");
  if (isTread && isArr(tread)) {
    const outline: [number, number][] = [];
    for (let r = 1; r <= tread.rows; r++) {
      const [x, y] = row(tread, r);
      outline.push([x, y]);
    }
    return solid(prism(outline, -numOf(g.get("TREAD_THICKNESS"), 0.04), 0), material);
  }

  const riser = g.get("STAIR_RISER_GEOMETRY");
  if (isRiser && isArr(riser) && riser.rows >= 2) {
    const h = numOf(g.get("RISER_HEIGHT"), 0);
    const t = numOf(g.get("RISER_THICKNESS"), 0.02);
    if (!(h > 0)) return [];
    const [x0, y0] = row(riser, 1);
    const [x1, y1] = row(riser, riser.rows);
    // the riser's face on its step line, its thickness back under the tread above (along +y)
    const outline: [number, number][] = [
      [x0, y0],
      [x1, y1],
      [x1, y1 + t],
      [x0, y0 + t],
    ];
    return solid(prism(outline, -h, 0), material);
  }

  const path = g.get("STAIR_STRUCTURE_GEOMETRY");
  if (isStructure && isArr(path) && path.rows >= 2) {
    // a stringer's width, or a beam's (its top flange's)
    const w = Math.max(numOf(param(part, "ac_stairStructureWidth"), numOf(param(part, "wBeamTop"), 0.05)), 0.001);
    const depth = Math.max(numOf(param(part, "ac_stairStructureThickness"), 0.2), 0.001);
    const mat = beamSurface(read, part);
    const pts: V3[] = [];
    for (let r = 1; r <= path.rows; r++) {
      const [x, y, z] = row(path, r);
      if ([x, y, z].every(Number.isFinite) && (!pts.length || Math.hypot(x - pts.at(-1)![0], y - pts.at(-1)![1], z - pts.at(-1)![2]) > 1e-6)) pts.push([x, y, z]);
    }
    const faces: V3[][] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const [p, q] = [pts[i], pts[i + 1]];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1e-9) continue;
      // across the path in plan, half the width each side; the top at the path, the depth below it
      const nx = (-(q[1] - p[1]) / len) * (w / 2);
      const ny = ((q[0] - p[0]) / len) * (w / 2);
      const at = (o: V3, s: number, dz: number): V3 => [o[0] + s * nx, o[1] + s * ny, o[2] + dz];
      faces.push(...hexa(at(p, -1, -depth), at(q, -1, -depth), at(q, 1, -depth), at(p, 1, -depth), at(p, -1, 0), at(q, -1, 0), at(q, 1, 0), at(p, 1, 0)));
    }
    return solid(faces, mat);
  }
  return [];
}

/** The turn a stair part is drawn at: its stair's, when its stair gives one. */
export function stairPartAngle(read: ArchicadRead, part: PlacedObject): number {
  return componentAngle(read, part) ?? part.angle;
}
