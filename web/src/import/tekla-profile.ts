// Tekla profile strings (the section a member is given, such as "HP310X79", "W250X73", "L102X102X9.5",
// "PL20*300", "SHS100*100*5", "CHS219.1*6.3", "D20", "HEA200", "UB305*165*40") read into 2D outlines in the
// section's own axes: y across the member's ydir and z along its zdir, each centred on its bounding box, in
// millimetres. Hollow sections come as an outer loop and an inner loop with the same count, so their caps are the
// rings between them. Fillet and toe radii are left out (sharp corners).
//
// Each outline says where it came from (`source`):
//   "table"  a standard shape, dimensions from tekla-sections.ts (FreeCAD BIM presets for the European I sections,
//            vivid-orange/Taxonomy for the American W, HP, C and L shapes; the texts are in web/public/licences/).
//            American names are matched by depth and mass: Tekla's metric W250X73 is the AISC W10x49, whose mass
//            49 lb/ft is 73 kg/m. The depth tolerance is 12 mm, so HP310X79 (AISC HP12x53) matches.
//   "name"   the numbers in the name are the dimensions (tubes, bars, plates, the angles' legs and thickness when
//            given): exact, not a table.
//   "rule"   no table has the shape: built from the numbers in the name with the proportions noted at each rule.
//            Drawn approximately. Examples: C100X40X17X2 (a cold-formed lipped channel) and UPN.
// Only the table is exact for the I sections and the American shapes; the others say so in `source`.

import { TEKLA_EURO_I, TEKLA_AMERICAN_I, TEKLA_AMERICAN_CHANNEL, TEKLA_AMERICAN_ANGLE } from "./tekla-sections.ts";

export type TeklaSource = "table" | "name" | "rule";

export interface TeklaSection {
  /** a solid's outline, or a hollow's outer loop (counter-clockwise in y, z) */
  outer: Array<[number, number]>;
  /** a hollow's inner loop, same count as `outer` */
  inner?: Array<[number, number]>;
  /** the family, for the report (I, C, L, PL, BOX, TUBE, ROUND) */
  family: string;
  /** where the dimensions came from */
  source: TeklaSource;
  /** the bounding box size, y across and z along, in millimetres */
  width: number;
  depth: number;
}

/** Depth tolerance (mm) when an American metric name is matched to a table shape by depth and mass. */
const DEPTH_TOLERANCE = 12;

function rect(width: number, depth: number): Array<[number, number]> {
  const hw = width / 2, hd = depth / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
}

function iShape(h: number, b: number, tw: number, tf: number): Array<[number, number]> {
  const hb = b / 2, ht = h / 2, hw = tw / 2;
  return [
    [-hb, -ht], [hb, -ht], [hb, -ht + tf], [hw, -ht + tf], [hw, ht - tf], [hb, ht - tf],
    [hb, ht], [-hb, ht], [-hb, ht - tf], [-hw, ht - tf], [-hw, -ht + tf], [-hb, -ht + tf],
  ];
}

function channel(h: number, b: number, tw: number, tf: number): Array<[number, number]> {
  const hb = b / 2, ht = h / 2;
  return [
    [-hb, -ht], [hb, -ht], [hb, -ht + tf], [-hb + tw, -ht + tf],
    [-hb + tw, ht - tf], [hb, ht - tf], [hb, ht], [-hb, ht],
  ];
}

function angle(a: number, b: number, t: number): Array<[number, number]> {
  const cy = a / 2, cz = b / 2;
  const pts: Array<[number, number]> = [[0, 0], [a, 0], [a, t], [t, t], [t, b], [0, b]];
  return pts.map(([y, z]) => [y - cy, z - cz]);
}

function circle(radius: number, n = 24): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return out;
}

function bounds(pts: Array<[number, number]>): { width: number; depth: number } {
  let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [y, z] of pts) {
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  return { width: y1 - y0, depth: z1 - z0 };
}

/** Table shape by key for the European I sections (names as Tekla writes them: HEA200, UB305*165*40). */
function euroI(name: string): [number, number, number, number] | null {
  const key = name.replace(/X/g, "*");
  const row = TEKLA_EURO_I.find((r) => r[0] === key);
  return row ? [row[1], row[2], row[3], row[4]] : null;
}

/** American W or HP name (W250X73): the table shape with that depth (to 12 mm) and that mass (to the kg/m). */
function americanI(name: string): [number, number, number, number] | null {
  const m = name.match(/^(W|HP)(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const fam = m[1], depth = Number(m[2]), mass = Number(m[3]);
  let best: { err: number; row: (typeof TEKLA_AMERICAN_I)[number] } | null = null;
  for (const row of TEKLA_AMERICAN_I) {
    if (!row[0].startsWith(fam)) continue;
    if (!/^\d/.test(row[0].slice(fam.length))) continue;
    if (Math.round(row[5] * 1.48816) !== Math.round(mass)) continue;
    const err = Math.abs(row[1] - depth);
    if (err > DEPTH_TOLERANCE) continue;
    if (!best || err < best.err) best = { err, row };
  }
  return best ? [best.row[1], best.row[2], best.row[3], best.row[4]] : null;
}

/** American channel name (C10X15.3): not used for Tekla's cold-formed names (C100X40X17X2 has four numbers). */
function americanChannel(name: string): [number, number, number, number] | null {
  const m = name.match(/^C(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const depth = Number(m[1]);
  const row = TEKLA_AMERICAN_CHANNEL.find((r) => r[0] === `C${m[1]}X${m[2]}` || (r[0] === `C${depth}X${m[2]}`));
  return row ? [row[1], row[2], row[3], row[4]] : null;
}

/** Equal or unequal angle by its legs and thickness (Tekla L102X102X9.5), within 2.5 mm a leg and 0.6 mm thick. */
function americanAngle(a: number, b: number, t: number): [number, number, number] | null {
  let best: { err: number; row: (typeof TEKLA_AMERICAN_ANGLE)[number] } | null = null;
  for (const row of TEKLA_AMERICAN_ANGLE) {
    const [, ra, rb, rt] = row;
    const straight = Math.abs(ra - a) <= 2.5 && Math.abs(rb - b) <= 2.5;
    const swapped = Math.abs(ra - b) <= 2.5 && Math.abs(rb - a) <= 2.5;
    if (!(straight || swapped) || Math.abs(rt - t) > 0.6) continue;
    const err = Math.abs(ra - a) + Math.abs(rb - b) + Math.abs(rt - t);
    if (!best || err < best.err) best = { err, row };
  }
  return best ? [best.row[1], best.row[2], best.row[3]] : null;
}

/** A profile string's section, or null when this reader has no rule or table for it (the caller counts it). */
export function teklaSection(profile: string): TeklaSection | null {
  const name = profile.trim().toUpperCase().replace(/\s+/g, "");
  if (!name) return null;
  const solid = (family: string, outer: Array<[number, number]>, source: TeklaSource): TeklaSection => ({
    outer, family, source, ...bounds(outer),
  });
  const hollow = (family: string, outer: Array<[number, number]>, inner: Array<[number, number]>, source: TeklaSource): TeklaSection => ({
    outer, inner, family, source, ...bounds(outer),
  });

  // I sections from the tables
  const eu = euroI(name);
  if (eu) return solid("I", iShape(eu[0], eu[1], eu[2], eu[3]), "table");
  const am = americanI(name);
  if (am) return solid("I", iShape(am[0], am[1], am[2], am[3]), "table");
  const ch = americanChannel(name);
  if (ch) return solid("C", channel(ch[0], ch[1], ch[2], ch[3]), "table");

  // I sections with no table shape: the depth is the name's first number
  let m = name.match(/^(W|HP)(\d+(?:\.\d+)?)[X*]/);
  if (m) {
    const h = Number(m[2]);
    return solid("I", iShape(h, h, h * 0.035, h * 0.055), "rule");
  }
  m = name.match(/^(HEA|HEB|HEM|UC)(\d+(?:\.\d+)?)$/);
  if (m) {
    const h = Number(m[2]);
    return solid("I", iShape(h, h, h * 0.04, h * 0.07), "rule");
  }
  m = name.match(/^(IPE|IPN|UB)(\d+(?:\.\d+)?)$/);
  if (m) {
    const h = Number(m[2]);
    return solid("I", iShape(h, h * 0.5, h * 0.04, h * 0.07), "rule");
  }
  // channels: UPN, PFC and C (a lipped C of four numbers takes its depth, flange, lip and thickness; the lip is left out)
  m = name.match(/^(UPN|PFC|C)(\d+(?:\.\d+)?)(?:X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?))?$/);
  if (m) {
    const h = Number(m[2]);
    if (m[3] !== undefined) {
      const b = Number(m[3]), t = Number(m[5]);
      return solid("C", channel(h, b, t, t), "rule");
    }
    return solid("C", channel(h, h * 0.4, h * 0.06, h * 0.1), "rule");
  }
  // angles: L with two legs and a thickness (a single leg is equal-legged)
  m = name.match(/^L(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)(?:[X*](\d+(?:\.\d+)?))?$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const t = m[3] !== undefined ? Number(m[3]) : b * 0.1;
    const tab = americanAngle(a, b, t);
    if (tab) return solid("L", angle(tab[0], tab[1], tab[2]), "table");
    return solid("L", angle(a, b, t), m[3] !== undefined ? "name" : "rule");
  }
  // flat plates: PL, PLT, FL, BL as thickness * width (the plate lies across y and z with its thickness along z)
  m = name.match(/^(?:PLT|PL|FL|BL)(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)$/);
  if (m) {
    const t = Number(m[1]), w = Number(m[2]);
    return solid("PL", rect(w, t), "name");
  }
  // hollow rectangular: RHS, SHS, HSS (a square SHS gives one size) as b * h * t, or SHS a * t as a square
  m = name.match(/^(RHS|SHS|HSS|BOX)(\d+(?:\.\d+)?)\*(\d+(?:\.\d+)?)(?:\*(\d+(?:\.\d+)?))?$/);
  if (m) {
    const first = Number(m[2]), second = Number(m[3]);
    // with three numbers they are width, depth and thickness; with two, a square of the first and thickness the second
    const [b, h, t] = m[4] !== undefined ? [first, second, Number(m[4])] : [first, first, second];
    if (b <= 2 * t || h <= 2 * t) return null;
    return hollow("BOX", rect(b, h), rect(b - 2 * t, h - 2 * t), "name");
  }
  // round hollow: CHS and PD as outer diameter * wall thickness, TUBE likewise
  m = name.match(/^(CHS|PD|TUBE|RO)(\d+(?:\.\d+)?)\*(\d+(?:\.\d+)?)$/);
  if (m) {
    const d = Number(m[2]), t = Number(m[3]);
    if (d <= 2 * t) return null;
    return hollow("TUBE", circle(d / 2), circle(d / 2 - t), "name");
  }
  // round bars: D, RD and ROD as a diameter
  m = name.match(/^(?:ROD|RD|D)(\d+(?:\.\d+)?)$/);
  if (m) return solid("ROUND", circle(Number(m[1]) / 2), "name");
  return null;
}

/** The plate thickness in a profile string: its first number after a PL, PLT, FL, BL or CH prefix (PL10 and CH10X170 are 10). */
export function plateThickness(profile: string): number | null {
  const m = profile.trim().toUpperCase().replace(/\s+/g, "").match(/^(?:PLT|PL|FL|BL|CH)(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

/** A simple polygon's triangles as index triples, by ear clipping (counter-clockwise input). */
export function earClip(pts: Array<[number, number]>): Array<[number, number, number]> {
  const idx = pts.map((_, i) => i);
  const tris: Array<[number, number, number]> = [];
  const cross = (o: number, a: number, b: number) =>
    (pts[a][0] - pts[o][0]) * (pts[b][1] - pts[o][1]) - (pts[a][1] - pts[o][1]) * (pts[b][0] - pts[o][0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const a = idx[(k + idx.length - 1) % idx.length], b = idx[k], c = idx[(k + 1) % idx.length];
      if (cross(a, b, c) <= 0) continue;
      let inside = false;
      for (const p of idx) {
        if (p === a || p === b || p === c) continue;
        const d1 = cross(a, b, p), d2 = cross(b, c, p), d3 = cross(c, a, p);
        if (d1 >= 0 && d2 >= 0 && d3 >= 0) { inside = true; break; }
      }
      if (inside) continue;
      tris.push([a, b, c]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

function signedArea(pts: Array<[number, number]>): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

/** The convex hull, counter-clockwise (Andrew's monotone chain). */
export function convexHull(points: Array<[number, number]>): Array<[number, number]> {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Array<[number, number]> = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Array<[number, number]> = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * A contour plate's outline from its persisted corner points, counter-clockwise. The file's order is kept when it
 * traces the polygon (its area is the hull's); when the order crosses itself (the corners stored as a bow tie), the
 * convex hull of the points is used instead. Chamfers are not applied.
 */
export function contourOutline(points: Array<[number, number]>): Array<[number, number]> | null {
  const uniq: Array<[number, number]> = [];
  for (const q of points) {
    const last = uniq[uniq.length - 1];
    if (!last || Math.abs(last[0] - q[0]) > 1e-6 || Math.abs(last[1] - q[1]) > 1e-6) uniq.push(q);
  }
  if (uniq.length > 1 && Math.abs(uniq[0][0] - uniq[uniq.length - 1][0]) < 1e-6 && Math.abs(uniq[0][1] - uniq[uniq.length - 1][1]) < 1e-6) uniq.pop();
  if (uniq.length < 3) return null;
  const hull = convexHull(uniq);
  const hullArea = Math.abs(signedArea(hull));
  if (hullArea < 1e-6) return null;
  const given = Math.abs(signedArea(uniq));
  const outline = given > 0.99 * hullArea ? uniq : hull;
  return signedArea(outline) < 0 ? [...outline].reverse() : outline;
}
