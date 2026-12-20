// The AVEVA RVM reader: the binary plant model that PDMS, E3D and AVEVA Review export (Equinor's Huldra platform is one),
// with its .att attribute file beside it. A file is a run of chunks. Each opens with a 16-byte id, four letters each
// stored after three zero bytes, then the offset of the chunk after it and a value (1 in every file read), then its body.
// Numbers are big-endian. HEAD (the file's version, info, note, date and user, and an encoding string from version 2 on)
// and MODL (the model's project and name) come first. Then comes the tree: groups, CNTB ... CNTE, nested, each with a
// name, a reference point (not used: the primitives' matrices are in the model's own frame), a material number and,
// from version 3 on, a transparency. Each group holds its primitives, PRIM, or OBST and INSU (which add a transparency
// byte): box, pyramid, rectangular and circular torus, elliptical and spherical dish, snout, cylinder, sphere, line and
// facet group. A primitive has a version, its kind, a 3 by 4 matrix (the image of x, y and z, then the origin), a local
// bounding box and its shape's numbers. COLR (a colour table entry) can sit at the top; END: closes the file.
//
// Each chunk's offset is checked: the chunk that follows must start exactly where the chunk says it does, so a damaged
// file is refused rather than read wrong. A primitive's numbers are millimetres, and its matrix carries the file's world:
// every primitive of the samples scales by 0.001 (their world is metres: Huldra's platform spans about 140 metres), so
// the reader keeps the world as the matrix gives it and says so in the frame (1000 millimetres a unit). A matrix of scale 1
// is read as millimetres. Z is up.
//
// The colour of a group is its material number's colour in AVEVA's standard table (the names, 1 to 64 and 206 to 255, and
// the colour of each name are the table the rvmparser's Colorizer carries). A group with material 0, or one not in the
// table, takes its parent's colour; the file's top takes grey.
//
// The .att file is text: a header line, then "NEW name", "KEY := value" lines (several separated by "&end&"), and "END".
// Each group is given the attributes of the .att group of its name, so Object Info can show them. The header group is not.
//
// Sources, read as facts and no code taken: cdyk/rvmparser (MIT: src/ParserRVM.cpp for the chunks and their layouts,
// src/TriangulationFactory.cpp for each primitive's shape and its parameters, src/ParserAtt.cpp for the attribute grammar,
// src/Colorizer.cpp for the colour table). Checked against Equinor's Huldra model WD1-PSUP.RVM (version 2 HEAD, MODL 1,
// CNTB and CNTE 2, PRIM 1; boxes, cylinders, lines, facet groups, pyramids and rectangular tori) and HE-STRU.RVM (circular
// tori, spherical dishes and facet groups in quantity). See docs/formats/rvm.md.

import earcut from "earcut";
import type { PropertySets } from "@rodeo.build/vwx/building";
import type { MeshFile, MeshTreeGroup, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshLine } from "@rodeo.build/format";
import { triangulate, type MeshPartDraft, flatPart } from "@rodeo.build/format";

/** A tree group read from an RVM file, with the attributes its .att group gives (its name's). */
export interface RvmGroup extends MeshTreeGroup {
  attributes?: Record<string, string>;
}

type V3 = [number, number, number];
type Tri = [V3, V3, V3];

/** AVEVA's colour of each material number, by name (rvmparser's Colorizer table: 1 to 64, then 206 to 255). */
const COLOUR_NAME_BY_MATERIAL: Readonly<Record<number, string>> = {
  1: "Black", 2: "Red", 3: "Orange", 4: "Yellow",
  5: "Green", 6: "Cyan", 7: "Blue", 8: "Magenta",
  9: "Brown", 10: "White", 11: "Salmon", 12: "LightGrey",
  13: "Grey", 14: "Plum", 15: "WhiteSmoke", 16: "Maroon",
  17: "SpringGreen", 18: "Wheat", 19: "Gold", 20: "RoyalBlue",
  21: "LightGold", 22: "DeepPink", 23: "ForestGreen", 24: "BrightOrange",
  25: "Ivory", 26: "Chocolate", 27: "SteelBlue", 28: "White",
  29: "Midnight", 30: "NavyBlue", 31: "Pink", 32: "CoralRed",
  33: "Black", 34: "Red", 35: "Orange", 36: "Yellow",
  37: "Green", 38: "Cyan", 39: "Blue", 40: "Magenta",
  41: "Brown", 42: "White", 43: "Salmon", 44: "LightGrey",
  45: "Grey", 46: "Plum", 47: "WhiteSmoke", 48: "Maroon",
  49: "SpringGreen", 50: "Wheat", 51: "Gold", 52: "RoyalBlue",
  53: "LightGold", 54: "DeepPink", 55: "ForestGreen", 56: "BrightOrange",
  57: "Ivory", 58: "Chocolate", 59: "SteelBlue", 60: "White",
  61: "Midnight", 62: "NavyBlue", 63: "Pink", 64: "CoralRed",
  206: "Black", 207: "White", 208: "WhiteSmoke", 209: "Ivory",
  210: "Grey", 211: "LightGrey", 212: "DarkGrey", 213: "DarkSlate",
  214: "Red", 215: "BrightRed", 216: "CoralRed", 217: "Tomato",
  218: "Plum", 219: "DeepPink", 220: "Pink", 221: "Salmon",
  222: "Orange", 223: "BrightOrange", 224: "OrangeRed", 225: "Maroon",
  226: "Yellow", 227: "Gold", 228: "LightYellow", 229: "LightGold",
  230: "YellowGreen", 231: "SpringGreen", 232: "Green", 233: "ForestGreen",
  234: "DarkGreen", 235: "Cyan", 236: "Turquoise", 237: "Aquamarine",
  238: "Blue", 239: "RoyalBlue", 240: "NavyBlue", 241: "PowderBlue",
  242: "Midnight", 243: "SteelBlue", 244: "Indigo", 245: "Mauve",
  246: "Violet", 247: "Magenta", 248: "Beige", 249: "Wheat",
  250: "Tan", 251: "SandyBrown", 252: "Brown", 253: "Khaki",
  254: "Chocolate", 255: "DarkBrown",
};

/** The colour of each name, 0xRRGGBB, with the grey a file's top and an unknown name take. */
const RGB_BY_COLOUR_NAME: Readonly<Record<string, number>> = {
  Aquamarine: 0x75edc6, Beige: 0xf4f4db, Black: 0x000000, Blue: 0x0000cc,
  BlueGrey: 0x687c93, BrightOrange: 0xffa500, BrightRed: 0xff0000, Brown: 0xcc2b2b,
  Chocolate: 0xed7521, CoralRed: 0xcc5b44, Cyan: 0x00eded, DarkBrown: 0x8c4414,
  DarkGreen: 0x2d4f2d, DarkGrey: 0x518c8c, DarkSlate: 0x2d4f4f, DeepPink: 0xed1189,
  ForestGreen: 0x238e23, Gold: 0xedc933, Green: 0x00cc00, Grey: 0xa8a8a8,
  Indigo: 0x330066, Ivory: 0xedede0, Khaki: 0x9e9e5e, LightGold: 0xede8aa,
  LightGrey: 0xbfbfbf, LightYellow: 0xededd1, Magenta: 0xdd00dd, Maroon: 0x8e236b,
  Mauve: 0x660099, Midnight: 0x2d2d4f, NavyBlue: 0x00007f, Orange: 0xed9900,
  OrangeRed: 0xff7f00, Pink: 0xcc919e, Plum: 0x8c668c, PowderBlue: 0xafe0e5,
  Red: 0xcc0000, RoyalBlue: 0x4775ff, Salmon: 0xf97f70, SandyBrown: 0xf4a55e,
  SpringGreen: 0x00ff7f, SteelBlue: 0x4782b5, Tan: 0xdb9370, Tomato: 0xff6347,
  Turquoise: 0x00bfcc, Violet: 0xed82ed, Wheat: 0xf4ddb2, White: 0xffffff,
  WhiteSmoke: 0xf4f4f4, Yellow: 0xcccc00, YellowGreen: 0x99cc33,
  Default: 0x787878,
};

const DEFAULT_COLOUR = 0x787878;
/** The greatest distance, in millimetres, that a curved primitive's flat facets may sit from its true surface. */
const SAG_MM = 0.5;
const MIN_SAMPLES = 3;
const MAX_SAMPLES = 720;
/**
 * The most rings a sphere-based shape may have, as many as a ring's samples: a sphere has at most MAX_SAMPLES / 2 (360,
 * one over about 30 m across), a dish more only when it is over twice as tall as wide; a corrupt scale can ask for millions.
 */
const MAX_RINGS = MAX_SAMPLES;
const MAX_DEPTH = 256;
const TWO_PI = 2 * Math.PI;
const PI = Math.PI;

/** How many of each primitive's numbers follow its matrix and bounding box, by kind (1 to 10). */
const PARAMS_BY_KIND: Readonly<Record<number, number>> = { 1: 7, 2: 3, 3: 4, 4: 3, 5: 2, 6: 2, 7: 9, 8: 2, 9: 1, 10: 2 };
const KIND_NAME: Readonly<Record<number, string>> = {
  1: "pyramid", 2: "box", 3: "rectangular torus", 4: "circular torus", 5: "elliptical dish", 6: "spherical dish",
  7: "snout", 8: "cylinder", 9: "sphere", 10: "line", 11: "facet group",
};

/** A group while it is read: its colour and transparency as they inherit, its parts by colour, its lines and its groups. */
interface Build {
  name: string;
  colour: number;
  transparency: number;
  parts: Map<string, MeshPartDraft>;
  lines: MeshLine[];
  groups: Build[];
}

/** A chunk's id, the offset of the chunk after it, and where its body starts. */
interface Header {
  id: string;
  next: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): number => Math.hypot(a[0], a[1], a[2]);

/** A point through a primitive's matrix: the 3 by 4 matrix's columns, the first three numbers the x axis's image, then y, z and the origin. */
function xf(m: readonly number[], p: V3): V3 {
  return [
    m[0]! * p[0] + m[3]! * p[1] + m[6]! * p[2] + m[9]!,
    m[1]! * p[0] + m[4]! * p[1] + m[7]! * p[2] + m[10]!,
    m[2]! * p[0] + m[5]! * p[1] + m[8]! * p[2] + m[11]!,
  ];
}

/** The largest length of the matrix's three axes: the scale that sizes a curved primitive's facets. */
function matrixScale(m: readonly number[]): number {
  return Math.max(Math.hypot(m[0]!, m[1]!, m[2]!), Math.hypot(m[3]!, m[4]!, m[5]!), Math.hypot(m[6]!, m[7]!, m[8]!));
}

/** The number of facets for an arc of `arc` radians on a circle of `radius`, so that no facet sits further than SAG_MM from its arc. */
function arcSegments(arc: number, radius: number, scale: number): number {
  const r = Math.abs(radius) * scale;
  let n = MIN_SAMPLES;
  if (r > SAG_MM) {
    // a chord that subtends `step` sits sagitta r (1 - cos(step / 2)) from the arc
    const step = 2 * Math.acos(1 - SAG_MM / r);
    n = Math.ceil(Math.abs(arc) / step);
  }
  return Math.min(MAX_SAMPLES, Math.max(MIN_SAMPLES, Number.isFinite(n) ? n : MIN_SAMPLES));
}

/** A triangle turned, if need be, so that its normal points the way `want` does. */
function orientTo(t: Tri, want: V3): Tri {
  const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
  return dot(n, want) < 0 ? [t[0], t[2], t[1]] : t;
}

/** A convex ring's cap: a fan from its first point, each triangle facing `want`. */
function capFan(ring: readonly V3[], want: V3): Tri[] {
  const out: Tri[] = [];
  for (let i = 1; i + 1 < ring.length; i++) out.push(orientTo([ring[0]!, ring[i]!, ring[i + 1]!], want));
  return out;
}

/** Two triangles for the quad a, b, c, d (in order around it). */
function quad(a: V3, b: V3, c: V3, d: V3): Tri[] {
  return [
    [a, b, c],
    [c, d, a],
  ];
}

/** The rings of a sphere-based shape, zipped into triangles: each point of one ring with the nearest point of the next. */
function zip(a: readonly V3[], b: readonly V3[], out: Tri[]): void {
  const na = a.length;
  const nb = b.length;
  // a ring with no points (a corrupt radius gives one) makes no triangles: with no point to take, zipping would read nothing
  if (na === 0 || nb === 0) return;
  let i = 0;
  let j = 0;
  while (i < na || j < nb) {
    if (j >= nb || (i < na && (i + 1) / na <= (j + 1) / nb)) {
      out.push([a[i]!, a[(i + 1) % na]!, b[j % nb]!]);
      i++;
    } else {
      out.push([a[i % na]!, b[(j + 1) % nb]!, b[j % nb]!]);
      j++;
    }
  }
}

/** Box: six faces, each a quad, from its lengths along x, y and z (centred on the origin). */
function boxShape(lx: number, ly: number, lz: number): Tri[] {
  const xp = lx / 2;
  const yp = ly / 2;
  const zp = lz / 2;
  const xm = -xp;
  const ym = -yp;
  const zm = -zp;
  const faces: V3[][] = [
    [[xm, ym, zp], [xm, yp, zp], [xm, yp, zm], [xm, ym, zm]],
    [[xp, ym, zm], [xp, yp, zm], [xp, yp, zp], [xp, ym, zp]],
    [[xp, ym, zm], [xp, ym, zp], [xm, ym, zp], [xm, ym, zm]],
    [[xm, yp, zm], [xm, yp, zp], [xp, yp, zp], [xp, yp, zm]],
    [[xm, yp, zm], [xp, yp, zm], [xp, ym, zm], [xm, ym, zm]],
    [[xm, ym, zp], [xp, ym, zp], [xp, yp, zp], [xm, yp, zp]],
  ];
  return faces.flatMap((f) => quad(f[0]!, f[1]!, f[2]!, f[3]!));
}

/** Pyramid: a frustum of a rectangle on a rectangle, its bottom and top centres moved by the offset, with its caps. */
function pyramidShape(bottom: readonly number[], top: readonly number[], offset: readonly number[], height: number): Tri[] {
  const bx = bottom[0]! / 2;
  const by = bottom[1]! / 2;
  const tx = top[0]! / 2;
  const ty = top[1]! / 2;
  const ox = offset[0]! / 2;
  const oy = offset[1]! / 2;
  const h2 = height / 2;
  const q0: V3[] = [[-bx - ox, -by - oy, -h2], [bx - ox, -by - oy, -h2], [bx - ox, by - oy, -h2], [-bx - ox, by - oy, -h2]];
  const q1: V3[] = [[-tx + ox, -ty + oy, h2], [tx + ox, -ty + oy, h2], [tx + ox, ty + oy, h2], [-tx + ox, ty + oy, h2]];
  const out: Tri[] = [];
  for (let i = 0; i < 4; i++) {
    const ii = (i + 1) & 3;
    out.push(...quad(q0[i]!, q0[ii]!, q1[ii]!, q1[i]!));
  }
  out.push(...quad(q0[3]!, q0[2]!, q0[1]!, q0[0]!));
  out.push(...quad(q1[0]!, q1[1]!, q1[2]!, q1[3]!));
  return out;
}

/** Rectangular torus: a rectangle (radius from inner to outer, height) swept through the angle, with its two ends capped when open. */
function rectangularTorusShape(inner: number, outer: number, height: number, angle: number, scale: number): Tri[] {
  const seg = arcSegments(angle, outer, scale);
  const h2 = height / 2;
  const section: [number, number][] = [[outer, -h2], [inner, -h2], [inner, h2], [outer, h2]];
  const at = (i: number): V3[] => {
    const th = (angle * i) / seg;
    const c = Math.cos(th);
    const s = Math.sin(th);
    return section.map(([r, z]) => [r * c, r * s, z] as V3);
  };
  const out: Tri[] = [];
  for (let i = 0; i < seg; i++) {
    const a = at(i);
    const b = at(i + 1);
    for (let k = 0; k < 4; k++) {
      const kk = (k + 1) & 3;
      out.push(...quad(a[k]!, a[kk]!, b[kk]!, b[k]!));
    }
  }
  if (angle < TWO_PI - 1e-9) {
    const first = at(0);
    const last = at(seg);
    const e = angle;
    out.push(orientTo([first[0]!, first[2]!, first[1]!], [0, -1, 0]), orientTo([first[2]!, first[0]!, first[3]!], [0, -1, 0]));
    out.push(orientTo([last[0]!, last[1]!, last[2]!], [-Math.sin(e), Math.cos(e), 0]), orientTo([last[2]!, last[3]!, last[0]!], [-Math.sin(e), Math.cos(e), 0]));
  }
  return out;
}

/** Circular torus: a circle of radius `radius` at `offset` from the axis, swept through the angle; a full turn has no caps. */
function circularTorusShape(offset: number, radius: number, angle: number, scale: number): Tri[] {
  const segL = arcSegments(angle, offset + radius, scale);
  const segS = arcSegments(TWO_PI, radius, scale);
  const point = (u: number, v: number): V3 => {
    const th = (angle * u) / segL;
    const ph = (TWO_PI * v) / segS;
    const ring = radius * Math.cos(ph) + offset;
    return [ring * Math.cos(th), ring * Math.sin(th), radius * Math.sin(ph)];
  };
  const out: Tri[] = [];
  for (let u = 0; u < segL; u++) {
    for (let v = 0; v < segS; v++) {
      out.push(...quad(point(u, v), point(u + 1, v), point(u + 1, (v + 1) % segS), point((u), (v + 1) % segS)));
    }
  }
  if (angle < TWO_PI - 1e-9) {
    const ring0 = Array.from({ length: segS }, (_, v) => point(0, v));
    const ringN = Array.from({ length: segS }, (_, v) => point(segL, v));
    out.push(...capFan(ring0, [0, -1, 0]));
    out.push(...capFan(ringN, [-Math.sin(angle), Math.cos(angle), 0]));
  }
  return out;
}

/**
 * A surface of revolution about z from a sphere: `radius` the sphere's, `arc` the angle from its top pole, `shift` where its
 * centre lies, `scaleZ` how it is stretched up (an ellipsoid's height over its base radius). Used for an elliptical dish, a
 * spherical dish and a sphere; a dish's rim is left open, as rvmparser leaves it.
 */
function sphereShape(radius: number, arcIn: number, shift: number, scaleZIn: number, scale: number): Tri[] {
  const scaleZ = Number.isFinite(scaleZIn) ? scaleZIn : 0;
  const S = arcSegments(TWO_PI, radius, scale);
  const isSphere = arcIn >= PI - 1e-3;
  const arc = isSphere ? PI : arcIn;
  const count = Math.floor((scaleZ * S * arc) / TWO_PI);
  const rings = Math.min(MAX_RINGS, Math.max(3, Number.isFinite(count) ? count : 0));
  const ringPts: V3[][] = [];
  for (let r = 0; r < rings; r++) {
    const th = (arc * r) / (rings - 1);
    const w = Math.sin(th);
    const z = radius * scaleZ * Math.cos(th) + shift;
    let n = Math.max(3, Math.floor(w * S));
    if (r === 0 || (isSphere && r === rings - 1)) n = 1;
    const ring: V3[] = [];
    for (let i = 0; i < n; i++) {
      const ph = (TWO_PI * i) / n;
      ring.push([radius * w * Math.cos(ph), radius * w * Math.sin(ph), z]);
    }
    ringPts.push(ring);
  }
  const tris: Tri[] = [];
  for (let r = 0; r + 1 < rings; r++) zip(ringPts[r]!, ringPts[r + 1]!, tris);
  // the facets face out of the centre: the majority of them decide the winding for the whole shape
  const centre: V3 = [0, 0, shift];
  let votes = 0;
  for (const t of tris) {
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    const c: V3 = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3];
    votes += Math.sign(dot(n, sub(c, centre)));
  }
  return votes < 0 ? tris.map((t): Tri => [t[0], t[2], t[1]]) : tris;
}

/** Snout: a truncated cone whose two ends are offset and sheared, with its caps when they are closed. */
function snoutShape(rb: number, rt: number, height: number, offset: readonly number[], bshear: readonly number[], tshear: readonly number[], scale: number): Tri[] {
  const S = arcSegments(TWO_PI, Math.max(rb, rt), scale);
  const h2 = height / 2;
  const ox = offset[0]! / 2;
  const oy = offset[1]! / 2;
  const mb = [Math.tan(bshear[0]!), Math.tan(bshear[1]!)];
  const mt = [Math.tan(tshear[0]!), Math.tan(tshear[1]!)];
  const bot = (i: number): V3 => {
    const ph = (TWO_PI * i) / S;
    const x = rb * Math.cos(ph);
    const y = rb * Math.sin(ph);
    return [x - ox, y - oy, -h2 + mb[0]! * x + mb[1]! * y];
  };
  const top = (i: number): V3 => {
    const ph = (TWO_PI * i) / S;
    const x = rt * Math.cos(ph);
    const y = rt * Math.sin(ph);
    return [x + ox, y + oy, h2 + mt[0]! * x + mt[1]! * y];
  };
  const out: Tri[] = [];
  for (let i = 0; i < S; i++) {
    const ii = (i + 1) % S;
    out.push(...quad(bot(i), bot(ii), top(ii), top(i)));
  }
  const n0: V3 = [Math.sin(bshear[0]!) * Math.cos(bshear[1]!), Math.sin(bshear[1]!), -Math.cos(bshear[0]!) * Math.cos(bshear[1]!)];
  const n1: V3 = [-Math.sin(tshear[0]!) * Math.cos(tshear[1]!), -Math.sin(tshear[1]!), Math.cos(tshear[0]!) * Math.cos(tshear[1]!)];
  out.push(...capFan(Array.from({ length: S }, (_, i) => bot(i)), n0));
  out.push(...capFan(Array.from({ length: S }, (_, i) => top(i)), n1));
  return out;
}

/** Cylinder: a closed side and two caps, of radius and height, centred on the origin. */
function cylinderShape(radius: number, height: number, scale: number): Tri[] {
  const S = arcSegments(TWO_PI, radius, scale);
  const h2 = height / 2;
  const at = (i: number, z: number): V3 => {
    const ph = (TWO_PI * i) / S;
    return [radius * Math.cos(ph), radius * Math.sin(ph), z];
  };
  const out: Tri[] = [];
  for (let i = 0; i < S; i++) {
    const ii = (i + 1) % S;
    out.push(...quad(at(i, -h2), at(ii, -h2), at(ii, h2), at(i, h2)));
  }
  out.push(...capFan(Array.from({ length: S }, (_, i) => at(i, -h2)), [0, 0, -1]));
  out.push(...capFan(Array.from({ length: S }, (_, i) => at(i, h2)), [0, 0, 1]));
  return out;
}

/** The triangles of one facet-group polygon, its contours in order (the first is the outer one): a fan or earcut, with holes by earcut. */
function polygonTris(contours: V3[][]): Tri[] {
  const valid = contours.filter((c) => c.length >= 3);
  if (!valid.length) return [];
  // Newell's normal of the outer contour: the polygon's own winding, which the triangles are turned to
  const outer = valid[0]!;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i]!;
    const b = outer[(i + 1) % outer.length]!;
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const want: V3 = [nx, ny, nz];
  const out: Tri[] = [];
  if (valid.length === 1) {
    for (const [i, j, k] of triangulate(outer)) out.push(orientTo([outer[i]!, outer[j]!, outer[k]!], want));
    return out;
  }
  // a polygon with holes: project onto the plane that loses the normal's largest axis, then earcut with the holes
  const drop = Math.abs(nx) >= Math.abs(ny) && Math.abs(nx) >= Math.abs(nz) ? 0 : Math.abs(ny) >= Math.abs(nz) ? 1 : 2;
  const keep = [0, 1, 2].filter((a) => a !== drop);
  const flat: number[] = [];
  const holes: number[] = [];
  const all: V3[] = [];
  valid.forEach((c, ci) => {
    if (ci > 0) holes.push(all.length);
    for (const p of c) {
      flat.push(p[keep[0]!]!, p[keep[1]!]!);
      all.push(p);
    }
  });
  const idx = earcut(flat, holes, 2);
  for (let t = 0; t + 2 < idx.length; t += 3) {
    out.push(orientTo([all[idx[t]!]!, all[idx[t + 1]!]!, all[idx[t + 2]!]!], want));
  }
  return out;
}

/** The attribute groups of an .att file's text, by group name: the attributes each NEW ... END group gives, repeated groups merged. */
export function parseRvmAtt(text: string): Map<string, Record<string, string>> {
  const groups = new Map<string, Record<string, string>>();
  const stack: (Record<string, string> | null)[] = [];
  // the first line is the file's own header, not a group
  for (const raw of text.split(/\r\n|\r|\n/).slice(1)) {
    const line = raw.trimStart();
    if (line === "") continue;
    if (/^NEW[ \t]/.test(line)) {
      const name = line.slice(4).trim();
      if (name === "Header Information") {
        stack.push(null);
      } else {
        let attrs = groups.get(name);
        if (!attrs) {
          attrs = {};
          groups.set(name, attrs);
        }
        stack.push(attrs);
      }
      continue;
    }
    if (line.startsWith("END")) {
      stack.pop();
      continue;
    }
    const top = stack.length ? stack[stack.length - 1] : null;
    for (const seg of line.trimEnd().split("&end&")) {
      const at = seg.indexOf(":=");
      if (at < 0) continue;
      const key = seg.slice(0, at).trim();
      let value = seg.slice(at + 2).trim();
      if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
      // a plain assignment to __proto__ would set the prototype (a string does nothing), so the key is defined as an own one
      if (top && key) {
        if (key === "__proto__") Object.defineProperty(top, key, { value, enumerable: true, writable: true, configurable: true });
        else top[key] = value;
      }
    }
  }
  return groups;
}

class Reader {
  private pos = 0;
  /** millimetres per unit of the file's world: 1000 when its matrices scale by 0.001 (metres), else 1 */
  mmPerUnit = 1;
  private unitsKnown = false;
  private readonly view: DataView;
  readonly root: Build = { name: "", colour: DEFAULT_COLOUR, transparency: 0, parts: new Map(), lines: [], groups: [] };
  readonly warnings: string[] = [];
  readonly skipped: Record<string, number> = {};
  private readonly unknownMaterials = new Set<number>();
  private colourEntries = 0;

  constructor(private readonly bytes: Uint8Array, private readonly name: string) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private need(n: number, what: string): void {
    if (this.pos + n > this.bytes.length) throw new Error(`${this.name} ends inside ${what}: it is not a whole RVM file`);
  }

  private u32(what: string): number {
    this.need(4, what);
    const v = this.view.getUint32(this.pos, false);
    this.pos += 4;
    return v;
  }

  private f32(what: string): number {
    this.need(4, what);
    const v = this.view.getFloat32(this.pos, false);
    this.pos += 4;
    return v;
  }

  private u8(what: string): number {
    this.need(1, what);
    return this.bytes[this.pos++]!;
  }

  private skip(n: number, what: string): void {
    this.need(n, what);
    this.pos += n;
  }

  /** A string: its length in 4-byte words, then the text (UTF-8, as HEAD's encoding says), which ends at its first NUL. */
  private str(what: string): string {
    const words = this.u32(what);
    const n = words * 4;
    this.need(n, what);
    let end = 0;
    while (end < n && this.bytes[this.pos + end] !== 0) end++;
    const text = new TextDecoder("utf-8").decode(this.bytes.subarray(this.pos, this.pos + end));
    this.pos += n;
    return text;
  }

  /** A chunk's header: its id (four letters, each after three zero bytes), the offset of the chunk after it, and a value. */
  private header(): Header {
    this.need(24, "a chunk header");
    const start = this.pos;
    let id = "";
    for (let i = 0; i < 4; i++) {
      const at = start + 4 * i;
      if (this.bytes[at] !== 0 || this.bytes[at + 1] !== 0 || this.bytes[at + 2] !== 0) {
        throw new Error(`${this.name} is not an RVM file: a chunk id at byte ${start} is not four letters`);
      }
      id += String.fromCharCode(this.bytes[at + 3]!);
    }
    this.pos = start + 16;
    const next = this.u32("a chunk header");
    this.u32("a chunk header");
    return { id, next };
  }

  /** The chunk's body must end exactly where its header says the next chunk starts. */
  private verify(h: Header): void {
    if (this.pos !== h.next) {
      throw new Error(`${this.name}: after chunk ${h.id} the file is at byte ${this.pos}, but the chunk says the next is at ${h.next}`);
    }
  }

  private readHead(h: Header): void {
    const version = this.u32("HEAD");
    this.str("HEAD");
    this.str("HEAD");
    this.str("HEAD");
    this.str("HEAD");
    if (version >= 2) this.str("HEAD");
    this.verify(h);
  }

  private readModl(h: Header): void {
    this.u32("MODL");
    this.str("MODL");
    this.str("MODL");
    this.verify(h);
  }

  private readColr(h: Header): void {
    this.u32("COLR");
    this.u32("COLR");
    this.skip(4, "COLR");
    this.colourEntries++;
    this.verify(h);
  }

  /** The colour of a group whose material is `material`, or the parent's when it is 0 or not in the table. */
  private colourOf(material: number, parent: Build): number {
    if (material === 0) return parent.colour;
    const name = COLOUR_NAME_BY_MATERIAL[material];
    const rgb = name === undefined ? undefined : RGB_BY_COLOUR_NAME[name];
    if (rgb === undefined) {
      if (!this.unknownMaterials.has(material)) {
        this.unknownMaterials.add(material);
        this.warnings.push(`material ${material} is not in AVEVA's colour table: its groups take their parent's colour`);
      }
      return parent.colour;
    }
    return rgb;
  }

  private readGroup(h: Header, parent: Build, depth: number): void {
    if (depth > MAX_DEPTH) throw new Error(`${this.name}: groups are nested deeper than ${MAX_DEPTH} levels`);
    const version = this.u32("CNTB");
    const name = this.str("CNTB");
    this.skip(12, "CNTB");
    const material = this.u32("CNTB");
    let transparency = parent.transparency;
    if (version > 2) {
      transparency = Math.min(100, this.u8("CNTB"));
      this.skip(3, "CNTB");
    }
    this.verify(h);
    const node: Build = {
      name: name.trim() || "group",
      colour: this.colourOf(material, parent),
      transparency,
      parts: new Map(),
      lines: [],
      groups: [],
    };
    parent.groups.push(node);
    let child = this.header();
    while (child.id !== "CNTE") {
      switch (child.id) {
        case "CNTB":
          this.readGroup(child, node, depth + 1);
          break;
        case "PRIM":
        case "OBST":
        case "INSU":
          this.readPrim(child, node);
          break;
        default:
          throw new Error(`${this.name}: in group ${node.name}, chunk ${child.id} is not one the RVM reader knows`);
      }
      child = this.header();
    }
    this.u32("CNTE");
    this.verify(child);
  }

  private readPrim(h: Header, group: Build): void {
    this.u32("a primitive"); // the version: 1 in every sample
    const kind = this.u32("a primitive");
    const m: number[] = [];
    for (let i = 0; i < 12; i++) m.push(this.f32("a primitive matrix"));
    for (let i = 0; i < 6; i++) this.f32("a primitive bounding box");
    let transparency = group.transparency;
    if (h.id === "OBST" || h.id === "INSU") {
      transparency = Math.min(100, this.u8("a primitive"));
      this.skip(3, "a primitive");
    }
    if (!this.unitsKnown) {
      // the first primitive says what the world is in: its matrix's scale (0.001 for metres)
      this.unitsKnown = true;
      this.mmPerUnit = Math.abs(matrixScale(m) - 0.001) < 1e-6 ? 1000 : 1;
    }
    // the scale that sizes facets: the matrix's, in millimetres, so the tolerance SAG_MM is in millimetres
    const scale = matrixScale(m) * this.mmPerUnit;
    let tris: Tri[] = [];
    if (kind === 10) {
      const a = this.f32("a line");
      const b = this.f32("a line");
      this.verify(h);
      const points = [...xf(m, [a, 0, 0]), ...xf(m, [b, 0, 0])];
      group.lines.push({ points, closed: false });
      return;
    }
    if (kind === 11) {
      tris = this.readFacetGroup();
      this.verify(h);
    } else {
      const n = PARAMS_BY_KIND[kind];
      if (n === undefined) {
        throw new Error(`${this.name}: a primitive of kind ${kind} is not in the RVM layout, so the file is refused`);
      }
      const p: number[] = [];
      for (let i = 0; i < n; i++) p.push(this.f32(`a ${KIND_NAME[kind]}`));
      this.verify(h);
      tris = shapeOf(kind, p, scale);
    }
    if (transparency >= 100) {
      const key = `${KIND_NAME[kind] ?? "primitive"} fully transparent`;
      this.skipped[key] = (this.skipped[key] ?? 0) + 1;
      return;
    }
    const opacity = transparency > 0 ? 1 - transparency / 100 : undefined;
    const key = `${group.colour}/${opacity ?? 1}`;
    let part = group.parts.get(key);
    if (!part) {
      part = {
        name: group.name,
        faces: [],
        color: { r: ((group.colour >> 16) & 255) / 255, g: ((group.colour >> 8) & 255) / 255, b: (group.colour & 255) / 255 },
        ...(opacity !== undefined ? { opacity } : {}),
      };
      group.parts.set(key, part);
    }
    let added = 0;
    for (const t of tris) {
      const a = xf(m, t[0]);
      const b = xf(m, t[1]);
      const c = xf(m, t[2]);
      if (norm(cross(sub(b, a), sub(c, a))) < 1e-9) continue;
      part.faces.push([...a, ...b, ...c]);
      added++;
    }
    if (!added) this.skipped[`${KIND_NAME[kind] ?? "primitive"} with no area`] = (this.skipped[`${KIND_NAME[kind] ?? "primitive"} with no area`] ?? 0) + 1;
  }

  /** A facet group: its polygons, each with its contours of vertices and normals, in the primitive's own frame. */
  private readFacetGroup(): Tri[] {
    const polygons = this.u32("a facet group");
    const out: Tri[] = [];
    for (let p = 0; p < polygons; p++) {
      const contours = this.u32("a facet group");
      const cs: V3[][] = [];
      let bad = false;
      for (let c = 0; c < contours; c++) {
        const n = this.u32("a facet group");
        const pts: V3[] = [];
        for (let v = 0; v < n; v++) {
          const x = this.f32("a facet group");
          const y = this.f32("a facet group");
          const z = this.f32("a facet group");
          this.skip(12, "a facet group");
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) bad = true;
          pts.push([x, y, z]);
        }
        cs.push(pts);
      }
      if (bad) {
        this.skipped["facet polygon with a bad vertex"] = (this.skipped["facet polygon with a bad vertex"] ?? 0) + 1;
        continue;
      }
      out.push(...polygonTris(cs));
    }
    return out;
  }

  /** Reads the file from its HEAD to its END: groups and primitives into the root. */
  readFile(): void {
    let h = this.header();
    if (h.id !== "HEAD") throw new Error(`${this.name} is not an RVM file: it opens with ${h.id}, not HEAD`);
    this.readHead(h);
    h = this.header();
    if (h.id !== "MODL") throw new Error(`${this.name}: after HEAD the chunk is ${h.id}, not MODL`);
    this.readModl(h);
    let ended = false;
    while (this.pos < this.bytes.length) {
      h = this.header();
      switch (h.id) {
        case "CNTB":
          this.readGroup(h, this.root, 1);
          break;
        case "PRIM":
        case "OBST":
        case "INSU":
          this.readPrim(h, this.root);
          break;
        case "COLR":
          this.readColr(h);
          break;
        case "CNTE":
          this.u32("CNTE");
          this.verify(h);
          this.warnings.push("a CNTE chunk sits outside any group: it is ignored");
          break;
        case "END:":
          this.u32("END:");
          this.verify(h);
          ended = true;
          break;
        default:
          throw new Error(`${this.name}: unrecognised chunk ${h.id} at the top of the model`);
      }
      if (ended) break;
    }
    if (!ended) this.warnings.push("the file has no END: chunk");
    if (this.colourEntries) {
      this.warnings.push(`${this.colourEntries} colour table entr${this.colourEntries === 1 ? "y" : "ies"} (COLR) read but not applied`);
    }
  }
}

/** The triangles of a shape of a primitive kind (2 to 9; a facet group and a line are read apart), in its own frame. */
function shapeOf(kind: number, p: number[], scale: number): Tri[] {
  switch (kind) {
    case 1:
      return pyramidShape([p[0]!, p[1]!], [p[2]!, p[3]!], [p[4]!, p[5]!], p[6]!);
    case 2:
      return boxShape(p[0]!, p[1]!, p[2]!);
    case 3:
      return rectangularTorusShape(p[0]!, p[1]!, p[2]!, p[3]!, scale);
    case 4:
      return circularTorusShape(p[0]!, p[1]!, p[2]!, scale);
    case 5:
      return sphereShape(p[0]!, PI / 2, 0, p[1]! / p[0]!, scale);
    case 6: {
      const rc = p[0]!;
      const h = p[1]!;
      const rs = (rc * rc + h * h) / (2 * h);
      let arc = Math.asin(Math.min(1, Math.max(-1, rc / rs)));
      if (rc < h) arc = PI - arc;
      return sphereShape(rs, arc, h - rs, 1, scale);
    }
    case 7:
      return snoutShape(p[0]!, p[1]!, p[2]!, [p[3]!, p[4]!], [p[5]!, p[6]!], [p[7]!, p[8]!], scale);
    case 8:
      return cylinderShape(p[0]!, p[1]!, scale);
    case 9:
      return sphereShape(p[0]! / 2, PI, 0, 1, scale);
    default:
      return [];
  }
}

/** The tree from the root: each group with its parts, lines and children, attributes from its .att group, empty groups left out. */
function finish(b: Build, attrs: Map<string, Record<string, string>>, matched: Set<string>): RvmGroup | null {
  const groups = b.groups.map((g) => finish(g, attrs, matched)).filter((g): g is RvmGroup => g !== null);
  const parts = [...b.parts.values()].filter((p) => p.faces.length > 0).map(flatPart);
  if (!parts.length && !b.lines.length && !groups.length) return null;
  const node: RvmGroup = { name: b.name, parts, groups, instances: [] };
  if (b.lines.length) node.lines = b.lines;
  const own = attrs.get(b.name);
  if (own) {
    node.attributes = own;
    matched.add(b.name);
    // the group's own parts carry them, so Object Info shows the element's attributes on its pieces
    const sets: PropertySets = { "AVEVA attributes": Object.entries(own).map(([name, value]) => ({ name, kind: "text", value })) };
    for (const p of parts) p.extras = { sets };
  }
  return node;
}

/**
 * Reads an AVEVA RVM model (PDMS, E3D or Review) into a tree of its groups, in millimetres, z up. `att` is the .att
 * attribute file beside it, text, as a string or its bytes. Refuses a file that is not an RVM, a text RVM (this reads the
 * binary layout), a chunk the offsets do not fit and a primitive kind the layout does not have.
 */
export function readRvm(bytes: Uint8Array, name: string, att?: Uint8Array | string): MeshFile {
  const reader = new Reader(bytes, name);
  if (bytes.length >= 4 && bytes[0] === 0x48 && bytes[1] === 0x45 && bytes[2] === 0x41 && bytes[3] === 0x44) {
    throw new Error(`${name} is a text RVM (it opens with the word HEAD, not a binary chunk): Rodeo reads the binary RVM layout only`);
  }
  reader.readFile();
  const attrs = att === undefined ? new Map<string, Record<string, string>>() : parseRvmAtt(typeof att === "string" ? att : new TextDecoder().decode(att));
  const matched = new Set<string>();
  const top = reader.root;
  const groups = top.groups.map((g) => finish(g, attrs, matched)).filter((g): g is RvmGroup => g !== null);
  const node: MeshTreeNode = { parts: [...top.parts.values()].filter((p) => p.faces.length > 0).map(flatPart), groups, instances: [] };
  if (top.lines.length) node.lines = top.lines;
  const warnings = [...reader.warnings];
  if (att !== undefined) {
    const unmatched = [...attrs.keys()].filter((k) => !matched.has(k)).length;
    if (unmatched) warnings.push(`${unmatched} attribute group${unmatched === 1 ? "" : "s"} in the .att file match no group of the model`);
  }
  const result: MeshFile = { parts: [], skipped: reader.skipped, frame: { mm: reader.mmPerUnit, yUp: false }, tree: { symbols: [], top: node } };
  if (warnings.length) result.warnings = warnings;
  return result;
}
