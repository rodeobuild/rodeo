// Tekla profile strings (the section a member is given, such as "HP310X79", "W250X73", "L102X102X9.5",
// "PL20*300", "SHS100*100*5", "CHS219.1*6.3", "D20"), read into 2D outlines in the section's own axes: y across the
// member's ydir and z along its zdir, each centred on its bounding box, in millimetres. Hollow sections come as an
// outer loop and an inner loop with the same count, so their caps are the rings between them.
//
// Sizes are only as exact as the table here: the four shapes named in EXACT (IPE200, HEA200, HEB200, UPN200) are the
// standard dimensions; every other I, channel and angle family, and the tubes and bars, is built from the numbers in
// its name with the proportions noted at each rule, and is marked `approx`. The standard section tables are not in
// this file (Rodeo has no licensed copy), so a W, HP or UB member is drawn at its depth with an approximate width.

export interface TeklaSection {
  /** a solid's outline, or a hollow's outer loop (counter-clockwise in y, z) */
  outer: Array<[number, number]>;
  /** a hollow's inner loop, same count as `outer` */
  inner?: Array<[number, number]>;
  /** the family, for the report (I, C, L, PL, TUBE, ROUND, BOX) */
  family: string;
  /** true when the outline is built from the name's numbers and the family's proportions, not a standard table */
  approx: boolean;
  /** the bounding box size, y across and z along, in millimetres */
  width: number;
  depth: number;
}

/** Standard sections whose dimensions are known exactly: depth, flange width, web and flange thickness (mm). */
const EXACT: Record<string, [number, number, number, number, string]> = {
  IPE200: [200, 100, 5.6, 8.5, "I"],
  HEA200: [190, 200, 6.5, 10, "I"],
  HEB200: [200, 200, 9, 15, "I"],
  UPN200: [200, 75, 8.5, 11.5, "C"],
};

/** The outline of a centred rectangle, counter-clockwise, its y across and z up. */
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

/** A profile string's section, or null when this reader has no rule for it (the caller counts it as skipped). */
export function teklaSection(profile: string): TeklaSection | null {
  const name = profile.trim().toUpperCase().replace(/\s+/g, "");
  if (!name) return null;
  const solid = (family: string, outer: Array<[number, number]>, approx: boolean): TeklaSection => ({
    outer, family, approx, ...bounds(outer),
  });
  const hollow = (family: string, outer: Array<[number, number]>, inner: Array<[number, number]>, approx: boolean): TeklaSection => ({
    outer, inner, family, approx, ...bounds(outer),
  });

  const exact = EXACT[name];
  if (exact) {
    const [h, b, tw, tf, kind] = exact;
    return solid(kind === "C" ? "C" : "I", kind === "C" ? channel(h, b, tw, tf) : iShape(h, b, tw, tf), false);
  }

  // I sections: W and HP (depth is the name's first number; bearing piles and W shapes are close to square, so the
  // width is taken as the depth), HEA/HEB/HEM/UC (width as the depth), IPE and UB (width half the depth).
  let m = name.match(/^(W|HP)(\d+(?:\.\d+)?)[X*]/);
  if (m) {
    const h = Number(m[2]);
    return solid("I", iShape(h, h, h * 0.035, h * 0.055), true);
  }
  m = name.match(/^(HEA|HEB|HEM|UC)(\d+(?:\.\d+)?)$/);
  if (m) {
    const h = Number(m[2]);
    return solid("I", iShape(h, h, h * 0.04, h * 0.07), true);
  }
  m = name.match(/^(IPE|IPN|UB)(\d+(?:\.\d+)?)$/);
  if (m) {
    const h = Number(m[2]);
    return solid("I", iShape(h, h * 0.5, h * 0.04, h * 0.07), true);
  }
  // channels: UPN, PFC and C (a lipped C of four numbers takes its depth, flange, lip and thickness; the lip is left out)
  m = name.match(/^(UPN|PFC|C)(\d+(?:\.\d+)?)(?:X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?))?$/);
  if (m) {
    const h = Number(m[2]);
    if (m[3] !== undefined) {
      const b = Number(m[3]), t = Number(m[5]);
      return solid("C", channel(h, b, t, t), true);
    }
    return solid("C", channel(h, h * 0.4, h * 0.06, h * 0.1), true);
  }
  // angles: L with two legs and a thickness (a single leg is equal-legged)
  m = name.match(/^L(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)(?:[X*](\d+(?:\.\d+)?))?$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const t = m[3] !== undefined ? Number(m[3]) : b * 0.1;
    return solid("L", angle(a, b, t), false);
  }
  // flat plates: PL, PLT, FL, BL as thickness * width (the plate lies across y and z with its thickness along z)
  m = name.match(/^(?:PLT|PL|FL|BL)(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)$/);
  if (m) {
    const t = Number(m[1]), w = Number(m[2]);
    return solid("PL", rect(w, t), false);
  }
  // hollow rectangular: RHS, SHS, HSS (a square SHS gives one size) as b * h * t, or SHS a * t as a square
  m = name.match(/^(RHS|SHS|HSS|BOX)(\d+(?:\.\d+)?)\*(\d+(?:\.\d+)?)(?:\*(\d+(?:\.\d+)?))?$/);
  if (m) {
    const first = Number(m[2]), second = Number(m[3]);
    // with three numbers they are width, depth and thickness; with two, a square of the first and thickness the second
    const [b, h, t] = m[4] !== undefined ? [first, second, Number(m[4])] : [first, first, second];
    if (b <= 2 * t || h <= 2 * t) return null;
    return hollow("BOX", rect(b, h), rect(b - 2 * t, h - 2 * t), false);
  }
  // round hollow: CHS and PD as outer diameter * wall thickness, TUBE likewise
  m = name.match(/^(CHS|PD|TUBE|RO)(\d+(?:\.\d+)?)\*(\d+(?:\.\d+)?)$/);
  if (m) {
    const d = Number(m[2]), t = Number(m[3]);
    if (d <= 2 * t) return null;
    return hollow("TUBE", circle(d / 2), circle(d / 2 - t), false);
  }
  // round bars: D, RD and ROD as a diameter
  m = name.match(/^(?:ROD|RD|D)(\d+(?:\.\d+)?)$/);
  if (m) return solid("ROUND", circle(Number(m[1]) / 2), false);
  return null;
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
