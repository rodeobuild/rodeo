// The DIMENSION object of an AutoCAD 2000 DWG (types 20 to 26): the common dimension data, then the points of its own
// type, as the reader (import/dwg.ts, dimensionEntity) lays them out and as ODA's layout gives them. The writer
// (dwgWrite.ts) takes the points from the DXF DIMENSION's groups: a DXF with group 70's kind and its points is written
// as the DWG type the kind names, and the DWG's own points are put in the order that type reads them.

import { BitWriter, type Vec3 } from "./dwgBits.ts";

const DEG = Math.PI / 180;

/** The DWG object type of each DXF dimension kind (group 70's low bits): 0 linear, 1 aligned, 2 two-line angular, 3 diameter, 4 radius, 5 three-point angular, 6 ordinate. */
const TYPE_OF_KIND: Readonly<Record<number, number>> = { 0: 21, 1: 22, 2: 24, 3: 26, 4: 25, 5: 23, 6: 20 };

/** The DWG object type of a DXF dimension kind, or undefined for a kind the writer does not encode. */
export function dimensionTypeOf(kind: number): number | undefined {
  return TYPE_OF_KIND[kind];
}

/** The groups a DIMENSION gives, read by the writer: a point as 3D (group code is the X), a number with its default. */
export interface DimGroups {
  readonly point: (code: number) => Vec3;
  readonly number: (code: number, dflt?: number) => number;
}

/** The common dimension data every DIMENSION type writes before its own points (the R2000 path of the reader). */
export interface DimCommon {
  /** the extrusion (3BD), normally up */
  readonly normal: Vec3;
  /** the text middle point (2RD), group 11 */
  readonly mid: { readonly x: number; readonly y: number };
  /** the elevation: the z of the text middle point */
  readonly elevation: number;
  /** the flags byte: bit 0 set when the text is where the dimension puts it, bit 1 when the block is the dimension's own, bit 3 as AutoCAD sets it */
  readonly flags: number;
  /** the typed override text (group 1), empty when the measurement is shown */
  readonly text: string;
  /** the text rotation in radians (group 53 in degrees) */
  readonly textRotation: number;
  /** the horizontal direction in radians (group 51 in degrees) */
  readonly horizontal: number;
  /** the actual measurement (group 42, or the length the dimension measures) */
  readonly measurement: number;
}

/** One element of a DIMENSION's own points, written in order: a 3BD, a 2RD, a BD or a raw byte. */
export type DimPart = { readonly bd3: Vec3 } | { readonly rd2: { readonly x: number; readonly y: number } } | { readonly bd: number } | { readonly rc: number };

/**
 * The DIMENSION's own points for its type, in the order the reader reads them (dwg.ts dimensionPointPairs): ordinate (20)
 * the datum 10, the feature 13 and the leader end 14, then a flags byte with bit 0 the X type (group 70's 64); linear (21)
 * and aligned (22) the feature point 13, the second point 14 and the datum 10, the extension line rotation, and for linear
 * the dimension rotation; three-point angular (23) 10, 13, 14 and the vertex 15; two-line angular (24) the arc point 16 (2D),
 * 13, 14, the vertex 15 and 10; radius (25) 10 then 15 with the leader length 40; diameter (26) 15 then 10 with the leader.
 * Angles come in degrees (groups 50 and 52) and are stored in radians.
 */
export function dimensionParts(type: number, g: DimGroups): DimPart[] {
  const at = (code: number): DimPart => ({ bd3: g.point(code) });
  switch (type) {
    case 20:
      return [at(10), at(13), at(14), { rc: (g.number(70) & 64) !== 0 ? 1 : 0 }];
    case 21:
      return [at(13), at(14), at(10), { bd: g.number(52) * DEG }, { bd: g.number(50) * DEG }];
    case 22:
      return [at(13), at(14), at(10), { bd: g.number(52) * DEG }];
    case 23:
      return [at(10), at(13), at(14), at(15)];
    case 24: {
      const arc = g.point(16);
      return [{ rd2: { x: arc.x, y: arc.y } }, at(13), at(14), at(15), at(10)];
    }
    case 25:
      return [at(10), at(15), { bd: g.number(40) }];
    case 26:
      return [at(15), at(10), { bd: g.number(40) }];
    default:
      throw new Error(`a DIMENSION of type ${type} is not encoded`);
  }
}

/** The data stream of a DIMENSION after its common entity fields: the common dimension data, then the type's parts. */
export function dimensionData(c: DimCommon, parts: readonly DimPart[]): BitWriter {
  const d = new BitWriter();
  d.bd3(c.normal);
  d.rd2(c.mid.x, c.mid.y);
  d.bd(c.elevation);
  d.rc(c.flags);
  d.tv(c.text);
  d.bd(c.textRotation);
  d.bd(c.horizontal);
  // the insertion scale and rotation, the attachment, the line spacing style and factor, then the measurement, as
  // sample_2000.dwg's and example_2000.dwg's dimensions hold them: scale 1, rotation 0, middle centre (5), style 1, factor 1
  d.bd3({ x: 1, y: 1, z: 1 });
  d.bd(0);
  d.bs(5);
  d.bs(1);
  d.bd(1);
  d.bd(c.measurement);
  // the clone insertion point (group 12, which the writer leaves at the origin as the DXF gives none)
  d.rd2(0, 0);
  for (const p of parts) {
    if ("bd3" in p) d.bd3(p.bd3);
    else if ("rd2" in p) d.rd2(p.rd2.x, p.rd2.y);
    else if ("bd" in p) d.bd(p.bd);
    else d.rc(p.rc);
  }
  return d;
}

/** The DIMENSION's flags byte from its DXF group 70: bit 0 set unless the text is moved (128), bit 1 for the dimension's own block (32), bit 3 as AutoCAD sets it. */
export function dimensionFlags(flag70: number): number {
  return 8 | ((flag70 & 32) !== 0 ? 2 : 0) | ((flag70 & 128) !== 0 ? 0 : 1);
}

/** The angle of a point about a centre, in [0, 2π). */
function angleAbout(c: Vec3, p: Vec3): number {
  const a = Math.atan2(p.y - c.y, p.x - c.x);
  return a < 0 ? a + 2 * Math.PI : a;
}

/** The counter-clockwise sweep from angle a to angle b, in [0, 2π). */
function sweep(a: number, b: number): number {
  const s = (b - a) % (2 * Math.PI);
  return s < 0 ? s + 2 * Math.PI : s;
}

/**
 * The angle a three-point angular dimension measures: about the vertex (15), from the first point (13) to the second
 * (14), the side the arc point (10) is on, in radians.
 */
export function threePointAngle(arc: Vec3, first: Vec3, second: Vec3, vertex: Vec3): number {
  const a = angleAbout(vertex, first);
  const s = sweep(a, angleAbout(vertex, second));
  return sweep(a, angleAbout(vertex, arc)) <= s ? s : 2 * Math.PI - s;
}

/**
 * The angle a two-line angular dimension measures: between the line 13 to 14 and the line 10 to 15, in the sector
 * between them that holds the arc point (16), in radians; 0 for parallel lines.
 */
export function twoLineAngle(p13: Vec3, p14: Vec3, p10: Vec3, p15: Vec3, arc: Vec3): number {
  const d1 = { x: p14.x - p13.x, y: p14.y - p13.y };
  const d2 = { x: p15.x - p10.x, y: p15.y - p10.y };
  const cross = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(cross) <= 1e-12 * Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y)) return 0;
  const t = ((p10.x - p13.x) * d2.y - (p10.y - p13.y) * d2.x) / cross;
  const v = { x: p13.x + t * d1.x, y: p13.y + t * d1.y, z: 0 };
  // the four rays from the vertex along each line both ways, by angle; the arc point lies in one sector between two of them
  const rays = [Math.atan2(d1.y, d1.x), Math.atan2(-d1.y, -d1.x), Math.atan2(d2.y, d2.x), Math.atan2(-d2.y, -d2.x)]
    .map((a) => (a < 0 ? a + 2 * Math.PI : a))
    .sort((x, y) => x - y);
  const g = angleAbout(v, arc);
  for (let i = 0; i < 4; i++) {
    const from = rays[i];
    const to = rays[(i + 1) % 4];
    const w = sweep(from, to);
    if (sweep(from, g) <= w) return w;
  }
  return 0;
}

/**
 * The measurement the DWG stores for a dimension whose DXF gives none (Rodeo's DXF writer gives no group 42 for an
 * angular or radial one): a radius or diameter is the distance between its two points; a three-point (23) or two-line
 * (24) angular one the angle it measures, in radians, as AutoCAD stores it (example_2000's two-line angular dimension
 * gives 42 = 1.88496, 108°, which twoLineAngle gives from its points); any other 0.
 */
export function measurementOf(type: number, g: DimGroups): number {
  const p = g.point;
  if (type === 25 || type === 26) return Math.hypot(p(15).x - p(10).x, p(15).y - p(10).y);
  if (type === 23) return threePointAngle(p(10), p(13), p(14), p(15));
  if (type === 24) return twoLineAngle(p(13), p(14), p(10), p(15), p(16));
  return 0;
}
