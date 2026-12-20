// Dormers on a Rodeo Roof, as pure geometry: the dormers' faces, plan lines and the cut roof, the text of the Dormers field, and a
// row's place on the roof. building.wasm's module 32 (rust/src/dormer.rs) builds all of it: op 3201 buildDormers (every dormer of a
// roof in one call), op 3202 parseDormers, op 3203 siteOf. The TypeScript bodies (...Ts) run when the module is not in use or hands
// the work over. The editor's dormers.ts re-exports these; its roof.ts reads the roof's levels and faces.
//
// The dormer's own description follows.
//
// Dormers on a Rodeo Roof. A dormer sits on one slope of the roof: its front wall stands back from the
// eave line, two cheeks rise from the roof's top surface to its eaves, and its roof runs back into the
// main slope. A Gable dormer has a ridge running back up the slope with a valley either side, each
// valley where its side plane meets the main slope; a Shed dormer has one plane, shallower than the
// slope, that meets the main slope along a horizontal line higher up.
//
// The dormer's walls are closed solids of their own: a front wall of its Wall thickness with the window
// cut through it (a bottom piece, two piers and a head piece), and a cheek each side. Its roof is a plate
// of 60 mm (measured straight down) with its top and underside, and an overhang past the front wall and the
// cheeks. Under it the main roof is cut open: the opening is the inside of the walls, from the front wall's
// inner face back to where the dormer's underside meets the main roof's underside, cut through the top and
// the underside of the slope with its walls closed. If the cut could not be closed, the roof stays whole.
//
// Levels: the roof's top at the eave is top0 and a slope at pitch p stands at top0 + d tan p at plan
// distance d in from its eave line. The dormer's Height is measured from the roof surface at its front
// wall's foot, and its Setback is the front wall's plan distance in from the eave line.

import type { Pt } from "@rodeo.build/vwx";
import { pointInPolygon } from "@rodeo.build/geom/geom";
import earcut from "earcut";
import { NO_WASM } from "@rodeo.build/format";
import { planLine, volume, type Face, type PlanItem } from "./kit.ts";
import { wasm } from "./wasm.ts";

export type DormerForm = "Gable" | "Shed";

export interface DormerRow {
  /** the Path edge the dormer's slope belongs to, 1 from the first corner */
  edge: number;
  /** mm from that Path edge's first corner, along it, to the dormer's centre */
  at: number;
  width: number;
  /** mm, from the roof surface at the front wall's foot up to the wall's top */
  height: number;
  form: DormerForm;
  /** mm, in plan, from the eave line to the front wall */
  setback: number;
  /** degrees, or null for the slope's pitch (Gable) or 10 (Shed) */
  pitch: number | null;
  window: boolean;
  /** mm, how far the dormer's roof runs out past its front wall and its cheeks */
  overhang: number;
  /** mm, the thickness of the front wall and the cheeks */
  wall: number;
}

/** The roof a dormer stands on, from roof.ts. */
export interface DormerRoof {
  /** the outline, anticlockwise: ring edge e runs from ring[e] to ring[e + 1] */
  readonly ring: readonly Pt[];
  /** the eave edges: the outline moved out by the overhang, the same edge numbering */
  readonly eaves: readonly Pt[];
  readonly overhang: number;
  readonly gables: ReadonlySet<number>;
  /** the roof's top at its eave line, mm */
  readonly top0: number;
  /** the tangent of each ring edge's pitch */
  readonly tanOf: (e: number) => number;
  /** the roof's solid, without its gable walls */
  readonly solid: readonly Face[];
  /** mm, the roof's underside is this far straight down under its top (its plumb thickness) */
  readonly plumb: number;
  /** the highest point of the roof, mm */
  readonly ridge: number;
}

/** Where a dormer's centre is on the roof: ring edge e, s mm along it from ring[e]. */
export interface DormerSite {
  readonly e: number;
  readonly s: number;
}

export interface DormerBuild {
  /** null when every dormer fits; else one line saying why one doesn't */
  readonly problem: string | null;
  readonly plan: PlanItem[];
  /** the faces by role: "Dormer Roof", "Dormer Wall", "Dormer Window", "Dormer Glass" */
  readonly parts: Record<string, Face[]>;
  /** the top faces of the dormer roofs, for the covering area */
  readonly roofTop: Face[];
  /** the main roof with each dormer's opening cut through it, or null when none is cut (a dormer with no opening, or a cut that can't be closed) */
  readonly roofSolid: Face[] | null;
  /** mm2, the area of the main roof's top the openings take */
  readonly removedArea: number;
}

const DEFAULT_SETBACK = 600;
const DEFAULT_OVERHANG = 150;
/** the dormer's walls' thickness, mm */
const DEFAULT_WALL = 150;
/** the dormer roof's thickness, measured straight down */
const ROOF_THICK = 60;
const SHED_PITCH = 10;
/** the window's width as a share of the dormer's width, centred */
const WINDOW_SHARE = 0.6;
/** the window's sill and head, as shares of the front wall's height above its foot */
const SILL = 0.3;
const HEAD = 0.8;
/** the window's frame, mm across its sash, and how far it sits back in the wall */
const FRAME = 50;
const GLASS = 6;

const HINT =
  'Dormers takes rows of edge | centre | width | height | form, such as "2 | 2000 | 1800 | 900 | Gable", separated by ";".';

/** The dormers the text names, in order; a string with the reason when it can't be read. */
export function parseDormersTs(typed: string, count: number): DormerRow[] | string {
  const rows: DormerRow[] = [];
  for (const line of typed.split(/[;\n]+/)) {
    if (line.trim() === "") continue;
    const c = line.split("|").map((x) => x.trim());
    if (c.length < 5 || c.length > 10) return HINT;
    const num = (x: string | undefined): number | null => (x !== undefined && /^\d+(\.\d+)?$/.test(x) ? Number(x) : null);
    const edge = num(c[0]);
    const at = num(c[1]);
    const width = num(c[2]);
    const height = num(c[3]);
    const form = c[4].toLowerCase() === "gable" ? "Gable" : c[4].toLowerCase() === "shed" ? "Shed" : null;
    const setback = c[5] === undefined || c[5] === "" ? DEFAULT_SETBACK : num(c[5]);
    const pitch = c[6] === undefined || c[6] === "" ? null : num(c[6]);
    const win = c[7] === undefined || c[7] === "" ? "yes" : c[7].toLowerCase();
    if (edge === null || !Number.isInteger(edge) || edge < 1 || edge > count) return `Dormers names edge ${c[0]}, but the outline has edges 1 to ${count}. ${HINT}`;
    if (at === null || !width || !height || !form || setback === null) return HINT;
    if (pitch !== null && (pitch < 5 || pitch > 75)) return "A dormer's pitch is from 5 to 75 degrees.";
    if (win !== "yes" && win !== "no") return HINT;
    const overhang = c[8] === undefined || c[8] === "" ? DEFAULT_OVERHANG : num(c[8]);
    if (overhang === null) return HINT;
    const wall = c[9] === undefined || c[9] === "" ? DEFAULT_WALL : num(c[9]);
    if (wall === null || wall < 50) return HINT;
    rows.push({ edge, at, width, height, form, setback, pitch, window: win === "yes", overhang, wall });
  }
  return rows;
}

type V = [number, number, number];

const sub2 = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot2 = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;

/** Distance from p to the segment ab. */
function segDist(p: Pt, a: Pt, b: Pt): number {
  const ab = sub2(b, a);
  const l2 = dot2(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot2(sub2(p, a), ab) / l2)) : 0;
  return Math.hypot(p.x - a.x - ab.x * t, p.y - a.y - ab.y * t);
}

/** Inside the plan polygon, or within half a millimetre of its edge. */
function inPlan(p: Pt, poly: readonly Pt[]): boolean {
  if (pointInPolygon(p, poly)) return true;
  return poly.some((a, i) => segDist(p, a, poly[(i + 1) % poly.length]) < 0.5);
}

/** A face with its normal on the side away from `ref` (sign 1), or toward it (sign -1). */
function faceFrom(points: readonly V[], ref: V, sign: 1 | -1): number[] {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    nx += (p[1] - q[1]) * (p[2] + q[2]);
    ny += (p[2] - q[2]) * (p[0] + q[0]);
    nz += (p[0] - q[0]) * (p[1] + q[1]);
  });
  const c = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length);
  const side = sign * (nx * (c[0] - ref[0]) + ny * (c[1] - ref[1]) + nz * (c[2] - ref[2]));
  return (side < 0 ? [...points].reverse() : points).flatMap((p) => [p[0], p[1], p[2]]);
}

/** A face whose normal points up (up) or down, from the order of its corners seen from above. */
function facing(points: readonly V[], up: boolean): number[] {
  let nz = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    nz += p[0] * q[1] - q[0] * p[1];
  });
  return ((nz > 0) === up ? points : [...points].reverse()).flatMap((p) => [p[0], p[1], p[2]]);
}

/** A box of the given corners' ranges, its faces out. */
function boxFaces(u0: number, u1: number, d0: number, d1: number, z0: number, z1: number, at: (u: number, d: number, z: number) => V): number[][] {
  const c = (u: number, d: number, z: number): V => at(u, d, z);
  const inside = c((u0 + u1) / 2, (d0 + d1) / 2, (z0 + z1) / 2);
  const quads: V[][] = [
    [c(u0, d0, z0), c(u1, d0, z0), c(u1, d0, z1), c(u0, d0, z1)],
    [c(u0, d1, z0), c(u0, d1, z1), c(u1, d1, z1), c(u1, d1, z0)],
    [c(u0, d0, z0), c(u0, d0, z1), c(u0, d1, z1), c(u0, d1, z0)],
    [c(u1, d0, z0), c(u1, d1, z0), c(u1, d1, z1), c(u1, d0, z1)],
    [c(u0, d0, z0), c(u0, d1, z0), c(u1, d1, z0), c(u1, d0, z0)],
    [c(u0, d0, z1), c(u1, d0, z1), c(u1, d1, z1), c(u0, d1, z1)],
  ];
  return quads.map((q) => faceFrom(q, inside, 1));
}

/** The dormer's frame at one edge: the origin on the eave line at the centre, its along and in directions. */
function frameAt(roof: DormerRoof, site: DormerSite): { o: Pt; along: Pt; inward: Pt } {
  const n = roof.ring.length;
  const a = roof.ring[site.e];
  const b = roof.ring[(site.e + 1) % n];
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  const along = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  const inward = { x: -along.y, y: along.x };
  const ring = { x: a.x + along.x * site.s, y: a.y + along.y * site.s };
  return { o: { x: ring.x - inward.x * roof.overhang, y: ring.y - inward.y * roof.overhang }, along, inward };
}

/** The plan polygons of the roof's top faces that lie on edge e's slope. */
function slopePlans(roof: DormerRoof, e: number): Pt[][] {
  const t = roof.tanOf(e);
  const a = roof.eaves[e];
  const b = roof.eaves[(e + 1) % roof.eaves.length];
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  const inward = { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
  const out: Pt[][] = [];
  for (const f of roof.solid) {
    const pts: Pt[] = [];
    let onTop = true;
    for (let i = 0; i + 2 < f.length; i += 3) {
      const p = { x: f[i], y: f[i + 1] };
      const d = dot2(sub2(p, a), inward);
      if (Math.abs(f[i + 2] - (roof.top0 + t * d)) > 1e-3) onTop = false;
      pts.push(p);
    }
    if (onTop && pts.length >= 3) out.push(pts);
  }
  return out;
}

/** The local-to-world map of a dormer: u along the edge from its centre, d in from the eave line, z up. */
function worldOf(f: { o: Pt; along: Pt; inward: Pt }): (u: number, d: number, z: number) => V {
  return (u, d, z) => [f.o.x + f.along.x * u + f.inward.x * d, f.o.y + f.along.y * u + f.inward.y * d, z];
}

interface Dormer {
  readonly parts: Record<string, number[][]>;
  readonly roofTop: number[][];
  /** the plan outline of the opening cut through the main roof under the dormer, or empty */
  readonly opening: Pt[];
  readonly plan: PlanItem[];
  readonly footprint: Pt[];
  readonly top: number;
  readonly u0: number;
  readonly u1: number;
  readonly e: number;
  readonly problem: string | null;
}

/** A closed prism of a convex outline: the caps at each depth, and a side quad for each edge. */
function prismOf(front: readonly V[], back: readonly V[]): number[][] {
  const all = [...front, ...back];
  const ref = centroidOf(all);
  const faces: number[][] = [faceFrom(front, ref, 1), faceFrom(back, ref, 1)];
  front.forEach((p, i) => {
    const j = (i + 1) % front.length;
    faces.push(faceFrom([p, front[j], back[j], back[i]], ref, 1));
  });
  return faces;
}

function centroidOf(points: readonly V[]): V {
  return [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length) as V;
}

type WallZ = "bottom" | "sill" | "head" | "top";

function dormerOf(row: DormerRow, index: number, site: DormerSite, roof: DormerRoof): Dormer {
  const n = `Dormer ${index + 1}`;
  const fail = (why: string): Dormer => ({ parts: {}, roofTop: [], opening: [], plan: [], footprint: [], top: -Infinity, u0: 0, u1: 0, e: site.e, problem: `${n}: ${why}` });
  if (roof.gables.has(site.e)) return fail(`edge ${row.edge} is a gable, so it has no slope to stand on.`);
  const tE = roof.tanOf(site.e);
  const h = row.width / 2;
  const F = row.setback;
  const W = row.wall;
  const f = frameAt(roof, site);
  const at = worldOf(f);
  const TF = roof.top0 + tE * F;
  const zF = TF + row.height;
  if (h <= W) return fail(`it is ${row.width} mm wide, too narrow for walls ${W} mm thick.`);
  let tD: number;
  let zA = zF;
  let dh = 0;
  let zH = zF;
  let dr = 0;
  if (row.form === "Gable") {
    tD = Math.tan(((row.pitch ?? Math.atan(tE) * 180 / Math.PI) * Math.PI) / 180);
    zA = zF + tD * h;
    dr = (zA - roof.top0) / tE;
  } else {
    tD = Math.tan(((row.pitch ?? SHED_PITCH) * Math.PI) / 180);
    if (tD >= tE) return fail("a shed dormer's pitch must be shallower than the slope it stands on.");
    dh = F + row.height / (tE - tD);
    zH = roof.top0 + tE * dh;
  }
  const top = row.form === "Gable" ? zA : zH;
  if (top > roof.ridge + 1e-6) return fail("it rises above the roof's ridge.");

  // the roof's underside, the top less ROOF_THICK: the walls stand up to it. bz is the main slope's top.
  const topAt = (u: number, d: number): number => (row.form === "Gable" ? zA - tD * Math.abs(u) : zF + tD * (d - F)) - ROOF_THICK;
  const bz = (d: number): number => roof.top0 + tE * d;
  // where the underside at u meets the main slope: the cheek's back
  const backAt = (u: number): number => (row.form === "Gable" ? (topAt(u, F) - roof.top0) / tE : (zF - ROOF_THICK - roof.top0 - tD * F) / (tE - tD));

  // the roof reaches out past the front wall and the cheeks by the overhang, so its outline is that far out
  const ov = row.overhang;
  const ho = h + ov;
  const Fo = F - ov;
  const zRoof = (u: number): number => zA - tD * Math.abs(u);
  const dcO = (zRoof(ho) - roof.top0) / tE;
  const footprint: Pt[] =
    row.form === "Gable"
      ? [at(-ho, Fo, 0), at(ho, Fo, 0), at(ho, dcO, 0), at(0, dr, 0), at(-ho, dcO, 0)].map((v) => ({ x: v[0], y: v[1] }))
      : [at(-ho, Fo, 0), at(ho, Fo, 0), at(ho, dh, 0), at(-ho, dh, 0)].map((v) => ({ x: v[0], y: v[1] }));
  // the footprint in plan, which must lie on this slope: no hip, ridge or valley of the roof crossed
  const plans = slopePlans(roof, site.e);
  const samples: Pt[] = [];
  footprint.forEach((p, i) => {
    const q = footprint[(i + 1) % footprint.length];
    samples.push(p, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  });
  if (!samples.every((p) => plans.some((poly) => inPlan(p, poly)))) return fail("it runs past this slope's edges or over a hip, ridge or valley.");
  if (backAt(h) <= F + W || backAt(h - W) <= F + W) return fail("it is too low for its walls to stand on the slope: make it taller.");

  // the opening cut through the main roof under the dormer: the inner width, from the front wall's inner face back
  // to where the dormer's ceiling (its roof's underside) meets the main roof's underside
  const hi = h - W;
  const dIn = (u: number): number => (row.form === "Gable" ? (topAt(u, F) - roof.top0 + roof.plumb) / tE : (zF - ROOF_THICK - roof.top0 - tD * F + roof.plumb) / (tE - tD));
  const ringAt = (u: number, d: number): Pt => ({ x: at(u, d, 0)[0], y: at(u, d, 0)[1] });
  const opening: Pt[] =
    dIn(hi) > F + W
      ? row.form === "Gable"
        ? [ringAt(-hi, F + W), ringAt(hi, F + W), ringAt(hi, dIn(hi)), ringAt(0, dIn(0)), ringAt(-hi, dIn(hi))]
        : [ringAt(-hi, F + W), ringAt(hi, F + W), ringAt(hi, dIn(hi)), ringAt(-hi, dIn(hi))]
      : [];

  const sh = row.window ? (WINDOW_SHARE / 2) * row.width : 0;
  const sill = TF + SILL * row.height;
  const head = TF + HEAD * row.height;
  if (row.window && head - sill < 2 * FRAME + 50) return fail("it is too low for its window: make it taller, or set the window to no.");
  if (row.window && (sill <= bz(F + W) + 50 || head + 50 > topAt(sh, F))) return fail("it is too low for its window: make it taller, or set the window to no.");

  // the front wall: a closed solid for each piece, each a prism from the wall's outer face (depth F) to its
  // inner face (F + W). Its bottom is the main slope, its top the roof's underside. A window is a gap through it.
  const zAt = (k: WallZ, u: number, d: number): number => (k === "bottom" ? bz(d) : k === "sill" ? sill : k === "head" ? head : topAt(u, d));
  const slab = (list: readonly [number, WallZ][]): number[][] => {
    const front = list.map(([u, k]) => at(u, F, zAt(k, u, F)));
    const back = list.map(([u, k]) => at(u, F + W, zAt(k, u, F + W)));
    return prismOf(front, back);
  };
  const apex: [number, WallZ][] = row.form === "Gable" ? [[0, "top"]] : [];
  const wallFaces: number[][] = [];
  const windowFaces: number[][] = [];
  const glassFaces: number[][] = [];
  if (!row.window) {
    wallFaces.push(...slab([[-h, "bottom"], [h, "bottom"], [h, "top"], ...apex, [-h, "top"]]));
  } else {
    wallFaces.push(...slab([[-h, "bottom"], [h, "bottom"], [h, "sill"], [-h, "sill"]]));
    wallFaces.push(...slab([[-h, "sill"], [-sh, "sill"], [-sh, "top"], [-h, "top"]]));
    wallFaces.push(...slab([[sh, "sill"], [h, "sill"], [h, "top"], [sh, "top"]]));
    wallFaces.push(...slab([[-sh, "head"], [sh, "head"], [sh, "top"], ...apex, [-sh, "top"]]));
    // the window's frame, flush with both faces of the wall, and the glass pane in its middle
    const inner = sh - FRAME;
    const innerSill = sill + FRAME;
    const innerHead = head - FRAME;
    windowFaces.push(...boxFaces(-sh, -inner, F, F + W, sill, head, at));
    windowFaces.push(...boxFaces(inner, sh, F, F + W, sill, head, at));
    windowFaces.push(...boxFaces(-inner, inner, F, F + W, sill, innerSill, at));
    windowFaces.push(...boxFaces(-inner, inner, F, F + W, innerHead, head, at));
    glassFaces.push(...boxFaces(-inner, inner, F + W / 2 - GLASS / 2, F + W / 2 + GLASS / 2, innerSill, innerHead, at));
  }

  // the cheeks, one each side: a wedge of the wall's thickness, from the front wall's inner face back to the
  // main slope, its top the roof's underside and its bottom the slope
  for (const s of [-1, 1]) {
    const uo = s * h;
    const ui = s * (h - W);
    const dO = backAt(uo);
    const dI = backAt(ui);
    const A = at(uo, F + W, bz(F + W));
    const B = at(uo, F + W, topAt(uo, F + W));
    const C = at(uo, dO, bz(dO));
    const A2 = at(ui, F + W, bz(F + W));
    const B2 = at(ui, F + W, topAt(ui, F + W));
    const C2 = at(ui, dI, bz(dI));
    const ref = centroidOf([A, B, C, A2, B2, C2]);
    wallFaces.push(faceFrom([A, B, B2, A2], ref, 1));
    wallFaces.push(faceFrom([A, B, C], ref, 1));
    wallFaces.push(faceFrom([A2, B2, C2], ref, 1));
    wallFaces.push(faceFrom([B, C, C2, B2], ref, 1));
    wallFaces.push(faceFrom([A, A2, C2, C], ref, 1));
  }

  // the roof: a plate of ROOF_THICK on the side planes of a Gable or the one plane of a Shed, out past the
  // front wall and the cheeks by the overhang. Its top meets the main slope along the valleys.
  const under = (v: V): V => [v[0], v[1], v[2] - ROOF_THICK];
  const tops: V[][] = [];
  const rimEdges: number[][] = [];
  if (row.form === "Gable") {
    const zO = zRoof(ho);
    tops.push([at(-ho, Fo, zO), at(0, Fo, zA), at(0, dr, zA), at(-ho, dcO, zO)]);
    rimEdges.push([0, 2, 3]);
    tops.push([at(0, Fo, zA), at(ho, Fo, zO), at(ho, dcO, zO), at(0, dr, zA)]);
    rimEdges.push([0, 1, 2]);
  } else {
    tops.push([at(-ho, Fo, zF + tD * (Fo - F)), at(ho, Fo, zF + tD * (Fo - F)), at(ho, dh, zH), at(-ho, dh, zH)]);
    rimEdges.push([0, 1, 2, 3]);
  }
  const roofRef = centroidOf(tops.flatMap((t) => t.flatMap((p) => [p, under(p)])));
  const roofFaces: number[][] = [];
  const roofTop: number[][] = [];
  for (const t of tops) {
    roofTop.push(facing(t, true));
    roofFaces.push(facing(t, true));
    roofFaces.push(facing(t.map(under), false));
  }
  tops.forEach((t, i) => {
    for (const e of rimEdges[i]) {
      const a = t[e];
      const b = t[(e + 1) % t.length];
      const quad = [a, b, under(b), under(a)];
      // a rim is steep: away from the plate's middle, judged across the plan only
      roofFaces.push(faceFrom(quad, [roofRef[0], roofRef[1], quad.reduce((z, q) => z + q[2], 0) / 4], 1));
    }
  });

  const plan: PlanItem[] = [];
  footprint.forEach((p, i) => {
    const q = footprint[(i + 1) % footprint.length];
    plan.push(planLine(p, q, { weight: 0.18 }));
  });
  if (row.form === "Gable") plan.push(planLine({ x: at(0, Fo, 0)[0], y: at(0, Fo, 0)[1] }, { x: at(0, dr, 0)[0], y: at(0, dr, 0)[1] }, { weight: 0.18 }));

  return {
    parts: { "Dormer Roof": roofFaces, "Dormer Wall": wallFaces, "Dormer Window": windowFaces, "Dormer Glass": glassFaces },
    roofTop,
    opening,
    plan,
    footprint,
    top,
    u0: site.s - h,
    u1: site.s + h,
    e: site.e,
    problem: null,
  };
}

/** A plane through a face's first corner, its unit normal (n) and the corner (a). */
interface Plane {
  readonly n: readonly number[];
  readonly a: readonly number[];
}

/** The plane of a planar face, from Newell's normal. */
function planeOf(f: Face): Plane {
  const count = f.length / 3;
  const n = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const p = [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
    const j = (i + 1) % count;
    const q = [f[3 * j], f[3 * j + 1], f[3 * j + 2]];
    n[0] += (p[1] - q[1]) * (p[2] + q[2]);
    n[1] += (p[2] - q[2]) * (p[0] + q[0]);
    n[2] += (p[0] - q[0]) * (p[1] + q[1]);
  }
  const l = Math.hypot(n[0], n[1], n[2]);
  return { n: n.map((v) => v / l), a: [f[0], f[1], f[2]] };
}

const zOn = (pl: Plane, p: Pt): number => pl.a[2] - (pl.n[0] * (p.x - pl.a[0]) + pl.n[1] * (p.y - pl.a[1])) / pl.n[2];

/** A face's corners in plan. */
const outlineOf = (f: Face): Pt[] => Array.from({ length: f.length / 3 }, (_, i) => ({ x: f[3 * i], y: f[3 * i + 1] }));

/** The area of a planar face, mm2. */
function areaOf(f: Face): number {
  const count = f.length / 3;
  const n = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const p = [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
    const j = (i + 1) % count;
    const q = [f[3 * j], f[3 * j + 1], f[3 * j + 2]];
    n[0] += (p[1] - q[1]) * (p[2] + q[2]);
    n[1] += (p[2] - q[2]) * (p[0] + q[0]);
    n[2] += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return Math.hypot(n[0], n[1], n[2]) / 2;
}

/** Every directed edge of the solid is matched by its reverse, once each: the solid is closed. */
function closedAll(fs: readonly Face[]): boolean {
  const key = (f: Face, i: number): string => [f[3 * i], f[3 * i + 1], f[3 * i + 2]].map((v) => v.toFixed(3)).join(",");
  const seen = new Map<string, number>();
  for (const f of fs) {
    const n = f.length / 3;
    for (let i = 0; i < n; i++) {
      const k = `${key(f, i)}>${key(f, (i + 1) % n)}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
  }
  return [...seen.keys()].every((k) => {
    const [a, b] = k.split(">");
    return seen.get(k) === 1 && seen.get(`${b}>${a}`) === 1;
  });
}

/** The plan area of a ring, mm2. */
function planArea(ring: readonly Pt[]): number {
  let s = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    s += p.x * q.y - q.x * p.y;
  });
  return Math.abs(s) / 2;
}

/**
 * The main roof with each dormer's opening cut through it. The opening lies inside one top face and its
 * underside, which take it as a hole; the opening's walls close it through the full thickness. The roof
 * is returned with the area the opening takes from its top, or null when the cut can't be made closed,
 * in which case the roof stays whole.
 */
export function openRoof(solid: readonly Face[], openings: readonly Pt[][], roof: DormerRoof): { faces: Face[]; removedArea: number } | null {
  let faces: Face[] = [...solid];
  let removedArea = 0;
  const before = volume(faces);
  let removedVolume = 0;
  for (const ring of openings) {
    if (ring.length < 3) continue;
    const holds = (f: Face): boolean => planeOf(f).n[2] > 0.5 && ring.every((p) => inPlan(p, outlineOf(f)));
    const tops = faces.flatMap((f, i) => (holds(f) ? [i] : []));
    if (tops.length !== 1) return null;
    const ti = tops[0];
    const top = faces[ti];
    const plT = planeOf(top);
    const outline = outlineOf(top);
    const key = (p: Pt): string => `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
    const outlineKey = outline.map(key).sort().join("|");
    const unders = faces.flatMap((g, i) => (planeOf(g).n[2] < -0.5 && outlineOf(g).map(key).sort().join("|") === outlineKey ? [i] : []));
    if (unders.length !== 1) return null;
    const ui = unders[0];
    const plU = planeOf(faces[ui]);
    // the plumb the roof was built with, from its own underside
    if (Math.abs(zOn(plT, outline[0]) - zOn(plU, outline[0]) - roof.plumb) > 1e-3) return null;

    const all = [...outline, ...ring];
    const tri = earcut(all.flatMap((p) => [p.x, p.y]), [outline.length]);
    const T = (p: Pt): V => [p.x, p.y, zOn(plT, p)];
    const Ub = (p: Pt): V => [p.x, p.y, zOn(plU, p)];
    const newTop: number[][] = [];
    const newUnder: number[][] = [];
    let topArea = 0;
    for (let k = 0; k < tri.length; k += 3) {
      const pts = [all[tri[k]], all[tri[k + 1]], all[tri[k + 2]]];
      const turn = (pts[1].x - pts[0].x) * (pts[2].y - pts[0].y) - (pts[1].y - pts[0].y) * (pts[2].x - pts[0].x);
      if (Math.abs(turn) < 1e-9) continue;
      const t3 = pts.map(T);
      newTop.push(facing(t3, true));
      newUnder.push(facing(pts.map(Ub), false));
      topArea += areaOf(facing(t3, true));
    }
    const walls: number[][] = [];
    const cx = ring.reduce((s, p) => s + p.x, 0) / ring.length;
    const cy = ring.reduce((s, p) => s + p.y, 0) / ring.length;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const quad: V[] = [T(a), T(b), Ub(b), Ub(a)];
      const ref: V = [cx, cy, quad.reduce((s, q) => s + q[2], 0) / 4];
      walls.push(faceFrom(quad, ref, -1));
    });
    removedArea += areaOf(top) - topArea;
    removedVolume += planArea(ring) * roof.plumb;
    faces = [...faces.filter((_, k) => k !== ti && k !== ui), ...newTop, ...newUnder, ...walls];
  }
  if (!closedAll(faces)) return null;
  if (Math.abs(before - volume(faces) - removedVolume) > 1e-3 * Math.max(1, removedVolume)) return null;
  return { faces, removedArea };
}

/**
 * The dormers' solids and plan lines, or the first reason one of them can't be made. Each row says its
 * Path edge and centre; `sites` is the same list, each dormer's place on the roof.
 */
export function buildDormersTs(rows: readonly DormerRow[], sites: readonly DormerSite[], roof: DormerRoof): DormerBuild {
  const built = rows.map((row, i) => dormerOf(row, i, sites[i], roof));
  for (const d of built) if (d.problem) return { problem: d.problem, plan: [], parts: {}, roofTop: [], roofSolid: null, removedArea: 0 };
  for (let i = 0; i < built.length; i++) {
    for (let j = i + 1; j < built.length; j++) {
      const a = built[i];
      const b = built[j];
      if (a.e === b.e && a.u0 < b.u1 && b.u0 < a.u1) return { problem: `Dormers ${i + 1} and ${j + 1} overlap on edge ${rows[i].edge}.`, plan: [], parts: {}, roofTop: [], roofSolid: null, removedArea: 0 };
    }
  }
  const parts: Record<string, Face[]> = {};
  const plan: PlanItem[] = [];
  const roofTop: Face[] = [];
  for (const d of built) {
    for (const [role, faces] of Object.entries(d.parts)) parts[role] = [...(parts[role] ?? []), ...faces];
    plan.push(...d.plan);
    roofTop.push(...d.roofTop);
  }
  // the openings through the main roof: all or none, so a cut that fails leaves the whole roof
  const openings = built.map((d) => d.opening).filter((o) => o.length >= 3);
  const cut = openings.length ? openRoof(roof.solid, openings, roof) : null;
  return { problem: null, plan, parts, roofTop, roofSolid: cut ? cut.faces : null, removedArea: cut ? cut.removedArea : 0 };
}

/** The dormer's centre on the roof: its Path edge's ring edge, and how far along it. */
export function siteOfTs(row: DormerRow, ringEdge: number, rawPath: readonly Pt[], ring: readonly Pt[]): DormerSite | string {
  const n = rawPath.length;
  const a = rawPath[row.edge - 1];
  const b = rawPath[row.edge % n];
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(l > 0) || row.at > l) return `Dormer edge ${row.edge} is ${Math.round(l)} mm long, and its centre is past its end.`;
  const dir = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  const c = { x: a.x + dir.x * row.at, y: a.y + dir.y * row.at };
  if (ringEdge < 0) return `Dormer edge ${row.edge} is not part of the outline.`;
  const r0 = ring[ringEdge];
  const r1 = ring[(ringEdge + 1) % ring.length];
  const rl = Math.hypot(r1.x - r0.x, r1.y - r0.y);
  const u = { x: (r1.x - r0.x) / rl, y: (r1.y - r0.y) / rl };
  const off = (c.x - r0.x) * -u.y + (c.y - r0.y) * u.x;
  if (Math.abs(off) > 1) return `Dormer edge ${row.edge} isn't a straight edge of the outline.`;
  return { e: ringEdge, s: (c.x - r0.x) * u.x + (c.y - r0.y) * u.y };
}

// ---- building.wasm (module 32: rust/src/dormer.rs) ----

const PITCH_MESSAGE = "A dormer's pitch is from 5 to 75 degrees.";
const ROLES = ["Dormer Roof", "Dormer Wall", "Dormer Window", "Dormer Glass"] as const;

/** parseDormers' answer from the module: a code (1 the hint, 2 an edge out of the outline, 3 a pitch out of range), else 11 numbers a row. */
interface WireParse {
  readonly code: number;
  readonly edge: string;
  readonly count: number;
  readonly rows: ArrayLike<number>;
}

/** buildDormers' answer from the module: a code and its numbers (8 is an overlap), else the dormers' faces, lines and roof. */
interface WireBuild {
  readonly code: number;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly plan: ArrayLike<number>;
  readonly partCounts: ArrayLike<number>;
  readonly partLens: ArrayLike<number>;
  readonly partCoords: ArrayLike<number>;
  readonly roofTopLens: ArrayLike<number>;
  readonly roofTopCoords: ArrayLike<number>;
  readonly hasSolid: boolean;
  readonly solidLens: ArrayLike<number>;
  readonly solidCoords: ArrayLike<number>;
  readonly removedArea: number;
}

/** siteOf's answer from the module: a code (1 past the end, 2 not on the outline, 3 not straight), else the ring edge and the place. */
interface WireSite {
  readonly code: number;
  readonly a: number;
  readonly b: number;
  readonly e: number;
  readonly s: number;
}

/** The points as a flat x, y list. */
function pointsFlat(points: readonly Pt[]): Float64Array {
  const out = new Float64Array(points.length * 2);
  points.forEach((p, i) => {
    out[2 * i] = p.x;
    out[2 * i + 1] = p.y;
  });
  return out;
}

/** The faces as their lengths and their coordinates, one after another. */
function facesWire(faces: readonly Face[]): { lens: Float64Array; coords: Float64Array } {
  return {
    lens: Float64Array.from(faces.map((f) => f.length)),
    coords: Float64Array.from(faces.flat()),
  };
}

/** The faces back from their lengths and coordinates. */
function facesFrom(lens: ArrayLike<number>, coords: ArrayLike<number>, at: { i: number; c: number }, count: number): Face[] {
  const all = Float64Array.from(coords);
  const out: Face[] = [];
  for (let j = 0; j < count; j++) {
    const len = lens[at.i++];
    out.push(Array.from(all.subarray(at.c, at.c + len)));
    at.c += len;
  }
  return out;
}

/** The Dormers text, parsed (building.wasm's op 3202), or the TypeScript body when the module is not in use. */
export function parseDormers(typed: string, count: number): DormerRow[] | string {
  const out = wasm.call(3202, [typed, count]);
  if (out === NO_WASM) return parseDormersTs(typed, count);
  return parseFromWire(out as WireParse);
}

/** parseDormers from the module alone (for the check): it throws where the module would hand the text to the TypeScript. */
export function parseDormersWasm(typed: string, count: number): DormerRow[] | string {
  return parseFromWire(wasm.strict(3202, [typed, count]) as WireParse);
}

function parseFromWire(w: WireParse): DormerRow[] | string {
  if (w.code === 1) return HINT;
  if (w.code === 2) return `Dormers names edge ${w.edge}, but the outline has edges 1 to ${w.count}. ${HINT}`;
  if (w.code === 3) return PITCH_MESSAGE;
  const rows: DormerRow[] = [];
  const r = w.rows;
  for (let k = 0; k < r.length; k += 11) {
    rows.push({
      edge: r[k],
      at: r[k + 1],
      width: r[k + 2],
      height: r[k + 3],
      form: r[k + 4] === 0 ? "Gable" : "Shed",
      setback: r[k + 5],
      pitch: r[k + 6] === 1 ? r[k + 7] : null,
      window: r[k + 8] === 1,
      overhang: r[k + 9],
      wall: r[k + 10],
    });
  }
  return rows;
}

/** The dormer's place on the roof (building.wasm's op 3203), or the TypeScript body when the module is not in use. */
export function siteOf(row: DormerRow, ringEdge: number, rawPath: readonly Pt[], ring: readonly Pt[]): DormerSite | string {
  const out = wasm.call(3203, [siteWire(row, ringEdge, rawPath, ring)]);
  if (out === NO_WASM) return siteOfTs(row, ringEdge, rawPath, ring);
  return siteFromWire(out as WireSite);
}

/** siteOf from the module alone (for the check). */
export function siteOfWasm(row: DormerRow, ringEdge: number, rawPath: readonly Pt[], ring: readonly Pt[]): DormerSite | string {
  return siteFromWire(wasm.strict(3203, [siteWire(row, ringEdge, rawPath, ring)]) as WireSite);
}

function siteWire(row: DormerRow, ringEdge: number, rawPath: readonly Pt[], ring: readonly Pt[]) {
  return { edge: row.edge, at: row.at, ringEdge, raw: pointsFlat(rawPath), ring: pointsFlat(ring) };
}

function siteFromWire(w: WireSite): DormerSite | string {
  if (w.code === 1) return `Dormer edge ${w.a} is ${Math.round(w.b)} mm long, and its centre is past its end.`;
  if (w.code === 2) return `Dormer edge ${w.a} is not part of the outline.`;
  if (w.code === 3) return `Dormer edge ${w.a} isn't a straight edge of the outline.`;
  return { e: w.e, s: w.s };
}

/** The message a dormer's code stops with, worded as buildDormersTs words it. */
function dormerProblem(w: WireBuild): string {
  const n = `Dormer ${w.c}`;
  switch (w.code) {
    case 1:
      return `${n}: edge ${w.a} is a gable, so it has no slope to stand on.`;
    case 2:
      return `${n}: it is ${w.a} mm wide, too narrow for walls ${w.b} mm thick.`;
    case 3:
      return `${n}: a shed dormer's pitch must be shallower than the slope it stands on.`;
    case 4:
      return `${n}: it rises above the roof's ridge.`;
    case 5:
      return `${n}: it runs past this slope's edges or over a hip, ridge or valley.`;
    case 6:
      return `${n}: it is too low for its walls to stand on the slope: make it taller.`;
    case 7:
      return `${n}: it is too low for its window: make it taller, or set the window to no.`;
    default:
      return `Dormers ${w.a} and ${w.b} overlap on edge ${w.c}.`;
  }
}

/** Every dormer of a roof, its faces, plan lines and cut roof (building.wasm's op 3201), or the TypeScript body when the module is not in use. */
export function buildDormers(rows: readonly DormerRow[], sites: readonly DormerSite[], roof: DormerRoof): DormerBuild {
  const out = wasm.call(3201, [dormerWire(rows, sites, roof)]);
  if (out === NO_WASM) return buildDormersTs(rows, sites, roof);
  return buildFromWire(out as WireBuild, rows);
}

/** buildDormers from the module alone (for the check). */
export function buildDormersWasm(rows: readonly DormerRow[], sites: readonly DormerSite[], roof: DormerRoof): DormerBuild {
  return buildFromWire(wasm.strict(3201, [dormerWire(rows, sites, roof)]) as WireBuild, rows);
}

/** The rows (13 numbers each) and the roof as plain data, the way the module reads them. */
function dormerWire(rows: readonly DormerRow[], sites: readonly DormerSite[], roof: DormerRoof) {
  const flat: number[] = [];
  rows.forEach((r, i) => flat.push(r.edge, r.at, r.width, r.height, r.form === "Gable" ? 0 : 1, r.setback, r.pitch === null ? 0 : 1, r.pitch ?? 0, r.window ? 1 : 0, r.overhang, r.wall, sites[i].e, sites[i].s));
  const wire = {
    rows: Float64Array.from(flat),
    roof: {
      ring: pointsFlat(roof.ring),
      eaves: pointsFlat(roof.eaves),
      overhang: roof.overhang,
      gables: Float64Array.from(roof.ring.map((_, e) => (roof.gables.has(e) ? 1 : 0))),
      top0: roof.top0,
      tans: Float64Array.from(roof.ring.map((_, e) => roof.tanOf(e))),
      solid: facesWire(roof.solid),
      plumb: roof.plumb,
      ridge: roof.ridge,
    },
  };
  return wire;
}

function buildFromWire(w: WireBuild, rows: readonly DormerRow[]): DormerBuild {
  if (w.code !== 0) return { problem: dormerProblem(w), plan: [], parts: {}, roofTop: [], roofSolid: null, removedArea: 0 };
  const plan: PlanItem[] = [];
  for (let k = 0; k < w.plan.length; k += 4) plan.push(planLine({ x: w.plan[k], y: w.plan[k + 1] }, { x: w.plan[k + 2], y: w.plan[k + 3] }, { weight: 0.18 }));
  const parts: Record<string, Face[]> = {};
  if (rows.length) {
    const at = { i: 0, c: 0 };
    ROLES.forEach((role, r) => {
      parts[role] = facesFrom(w.partLens, w.partCoords, at, w.partCounts[r]);
    });
  }
  const roofTop = facesFrom(w.roofTopLens, w.roofTopCoords, { i: 0, c: 0 }, w.roofTopLens.length);
  const roofSolid = w.hasSolid ? facesFrom(w.solidLens, w.solidCoords, { i: 0, c: 0 }, w.solidLens.length) : null;
  return { problem: null, plan, parts, roofTop, roofSolid, removedArea: w.removedArea };
}
