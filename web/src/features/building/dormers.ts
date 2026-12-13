// Dormers on a Rodeo Roof. A dormer sits on one slope of the roof: its front wall stands back from the
// eave line, two cheeks rise from the roof's top surface to its eaves, and its roof runs back into the
// main slope. A Gable dormer has a ridge running back up the slope with a valley either side, each
// valley where its side plane meets the main slope; a Shed dormer has one plane, shallower than the
// slope, that meets the main slope along a horizontal line higher up. The dormer is one solid whose
// floor lies on the roof's top surface, so the roof is not opened under it: the roof is not opened
// under a dormer yet.
//
// Levels: the roof's top at the eave is top0 and a slope at pitch p stands at top0 + d tan p at plan
// distance d in from its eave line. The dormer's Height is measured from the roof surface at its front
// wall's foot, and its Setback is the front wall's plan distance in from the eave line.

import type { Pt } from "@rodeo.build/vwx";
import { pointInPolygon } from "../../app/geom.ts";
import { planLine, type Face, type PlanItem } from "./kit.ts";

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
}

const DEFAULT_SETBACK = 600;
const SHED_PITCH = 10;
/** the window's width as a share of the dormer's width, centred */
const WINDOW_SHARE = 0.6;
/** the window's sill and head, as shares of the front wall's height above its foot */
const SILL = 0.3;
const HEAD = 0.8;
/** the window's frame, mm across its sash, and how far it sits back in the wall */
const FRAME = 50;
const POCKET = 100;
const GLASS = 6;

const HINT =
  'Dormers takes rows such as "2 | 2000 | 1800 | 900 | Gable": the edge, its centre along the edge, the width, the height (mm), and the form, Gable or Shed; then optionally the setback, the pitch in degrees and the window (yes or no), one row per dormer, rows separated by ";".';

/** The dormers the text names, in order; a string with the reason when it can't be read. */
export function parseDormers(typed: string, count: number): DormerRow[] | string {
  const rows: DormerRow[] = [];
  for (const line of typed.split(/[;\n]+/)) {
    if (line.trim() === "") continue;
    const c = line.split("|").map((x) => x.trim());
    if (c.length < 5 || c.length > 8) return HINT;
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
    rows.push({ edge, at, width, height, form, setback, pitch, window: win === "yes" });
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
  readonly plan: PlanItem[];
  readonly footprint: Pt[];
  readonly top: number;
  readonly u0: number;
  readonly u1: number;
  readonly e: number;
  readonly problem: string | null;
}

function dormerOf(row: DormerRow, index: number, site: DormerSite, roof: DormerRoof): Dormer {
  const n = `Dormer ${index + 1}`;
  const fail = (why: string): Dormer => ({ parts: {}, plan: [], footprint: [], top: -Infinity, u0: 0, u1: 0, e: site.e, problem: `${n}: ${why}` });
  if (roof.gables.has(site.e)) return fail(`edge ${row.edge} is a gable, so it has no slope to stand on.`);
  const tE = roof.tanOf(site.e);
  const h = row.width / 2;
  const F = row.setback;
  const f = frameAt(roof, site);
  const at = worldOf(f);
  const TF = roof.top0 + tE * F;
  const zF = TF + row.height;
  let tD: number;
  let dc = 0;
  let dr = 0;
  let zA = zF;
  let dh = 0;
  let zH = zF;
  if (row.form === "Gable") {
    tD = Math.tan(((row.pitch ?? Math.atan(tE) * 180 / Math.PI) * Math.PI) / 180);
    zA = zF + tD * h;
    dc = (zF - roof.top0) / tE;
    dr = (zA - roof.top0) / tE;
  } else {
    tD = Math.tan(((row.pitch ?? SHED_PITCH) * Math.PI) / 180);
    if (tD >= tE) return fail("a shed dormer's pitch must be shallower than the slope it stands on.");
    dh = F + row.height / (tE - tD);
    zH = roof.top0 + tE * dh;
  }
  const top = row.form === "Gable" ? zA : zH;
  if (top > roof.ridge + 1e-6) return fail("it rises above the roof's ridge.");

  // the footprint in plan, which must lie on this slope: no hip, ridge or valley of the roof crossed
  const footprint: Pt[] =
    row.form === "Gable"
      ? [at(-h, F, 0), at(h, F, 0), at(h, dc, 0), at(0, dr, 0), at(-h, dc, 0)].map((v) => ({ x: v[0], y: v[1] }))
      : [at(-h, F, 0), at(h, F, 0), at(h, dh, 0), at(-h, dh, 0)].map((v) => ({ x: v[0], y: v[1] }));
  const plans = slopePlans(roof, site.e);
  const samples: Pt[] = [];
  footprint.forEach((p, i) => {
    const q = footprint[(i + 1) % footprint.length];
    samples.push(p, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  });
  if (!samples.every((p) => plans.some((poly) => inPlan(p, poly)))) return fail("it runs past this slope's edges or over a hip, ridge or valley of the roof.");

  const sh = row.window ? WINDOW_SHARE / 2 * row.width : 0;
  const sill = TF + SILL * row.height;
  const head = TF + HEAD * row.height;
  if (row.window && head - sill < 2 * FRAME + 50) return fail("it is too low for its window: make it taller, or set the window to no.");

  const floor: V[] = row.form === "Gable" ? [at(-h, F, TF), at(h, F, TF), at(h, dc, zF), at(0, dr, zA), at(-h, dc, zF)] : [at(-h, F, TF), at(h, F, TF), at(h, dh, zH), at(-h, dh, zH)];
  const frontTopW: V[] = row.form === "Gable" ? [at(-h, F, zF), at(h, F, zF), at(0, F, zA)] : [at(-h, F, zF), at(h, F, zF)];
  const bodyPts: V[] = [...floor, ...frontTopW];
  const inside: V = [0, 1, 2].map((k) => bodyPts.reduce((s, p) => s + p[k], 0) / bodyPts.length) as V;

  const roofFaces: number[][] = [];
  const wallFaces: number[][] = [];
  const windowFaces: number[][] = [];
  const glassFaces: number[][] = [];

  // the front wall: a rectangle with a gable above it for a Gable, and a window cut through it
  const zt = (u: number): number => (row.form === "Gable" ? zF + tD * (h - Math.abs(u)) : zF);
  const frontTop: V[] = row.form === "Gable" ? [at(h, F, zF), at(0, F, zA), at(-h, F, zF)] : [at(h, F, zF), at(-h, F, zF)];
  // a window puts corners on the front top edge, which the roof planes and the cheeks share
  if (!row.window) {
    wallFaces.push(faceFrom([at(-h, F, TF), at(h, F, TF), ...frontTop], inside, 1));
  } else {
    // the bottom under the sill, two sides beside the opening, and the top above its head
    wallFaces.push(faceFrom([at(-h, F, TF), at(h, F, TF), at(h, F, sill), at(sh, F, sill), at(-sh, F, sill), at(-h, F, sill)], inside, 1));
    for (const s of [-1, 1]) {
      const edgeU = s * h;
      const innerU = s * sh;
      wallFaces.push(faceFrom([at(innerU, F, sill), at(edgeU, F, sill), at(edgeU, F, zt(edgeU)), at(innerU, F, zt(innerU)), at(innerU, F, head)], inside, 1));
    }
    const topPts: V[] = [at(-sh, F, head), at(sh, F, head), at(sh, F, zt(sh)), ...(row.form === "Gable" ? [at(0, F, zA)] : []), at(-sh, F, zt(sh))];
    wallFaces.push(faceFrom(topPts, inside, 1));
    // the opening: its reveals and the back of the pocket the glass sits in
    const void0: V = at(0, F + POCKET / 2, (sill + head) / 2);
    const reveal = (a: V, b: V, c: V, d: V): void => {
      wallFaces.push(faceFrom([a, b, c, d], void0, -1));
    };
    reveal(at(-sh, F, sill), at(sh, F, sill), at(sh, F + POCKET, sill), at(-sh, F + POCKET, sill));
    reveal(at(-sh, F, head), at(-sh, F + POCKET, head), at(sh, F + POCKET, head), at(sh, F, head));
    reveal(at(-sh, F, sill), at(-sh, F + POCKET, sill), at(-sh, F + POCKET, head), at(-sh, F, head));
    reveal(at(sh, F, sill), at(sh, F, head), at(sh, F + POCKET, head), at(sh, F + POCKET, sill));
    wallFaces.push(faceFrom([at(-sh, F + POCKET, sill), at(sh, F + POCKET, sill), at(sh, F + POCKET, head), at(-sh, F + POCKET, head)], void0, -1));
    // the frame, flush with the wall, and the glass behind it
    const inner = sh - FRAME;
    const innerSill = sill + FRAME;
    const innerHead = head - FRAME;
    windowFaces.push(...boxFaces(-sh, -inner, F, F + POCKET, sill, head, at));
    windowFaces.push(...boxFaces(inner, sh, F, F + POCKET, sill, head, at));
    windowFaces.push(...boxFaces(-inner, inner, F, F + POCKET, sill, innerSill, at));
    windowFaces.push(...boxFaces(-inner, inner, F, F + POCKET, innerHead, head, at));
    glassFaces.push(...boxFaces(-inner, inner, F + POCKET - GLASS, F + POCKET, innerSill, innerHead, at));
  }

  // the cheeks, one each side, from the roof surface up to the eaves
  for (const s of [-1, 1]) {
    // the sill corner, where the window meets the cheek's front edge, is a corner of the cheek too
    const sillCorner: V[] = row.window ? [at(s * h, F, sill)] : [];
    const back: V = row.form === "Gable" ? at(s * h, dc, zF) : at(s * h, dh, zH);
    const tri: V[] = [at(s * h, F, TF), ...sillCorner, at(s * h, F, zF), back];
    wallFaces.push(faceFrom(tri, inside, 1));
  }
  // the roof: the two side planes of a Gable, or the one plane of a Shed, out of the main slope's top
  if (row.form === "Gable") {
    for (const s of [-1, 1]) {
      // the front edge takes the corner the window puts on it, where its top meets the gable
      const frontEdge: V[] = s < 0 ? [at(-h, F, zF), ...(row.window ? [at(-sh, F, zt(-sh))] : []), at(0, F, zA)] : [at(0, F, zA), ...(row.window ? [at(sh, F, zt(sh))] : []), at(h, F, zF)];
      const backEdge: V[] = s < 0 ? [at(0, dr, zA), at(-h, dc, zF)] : [at(h, dc, zF), at(0, dr, zA)];
      roofFaces.push(faceFrom([...frontEdge, ...backEdge], inside, 1));
    }
  } else {
    const frontEdge: V[] = row.window ? [at(-h, F, zF), at(-sh, F, zF), at(sh, F, zF), at(h, F, zF)] : [at(-h, F, zF), at(h, F, zF)];
    roofFaces.push(faceFrom([...frontEdge, at(h, dh, zH), at(-h, dh, zH)], inside, 1));
  }
  // the floor, on the roof's top surface, closing the dormer's underside
  wallFaces.push(faceFrom(floor, inside, 1));

  const P = (v: V): Pt => ({ x: v[0], y: v[1] });
  const plan: PlanItem[] = [];
  const line = (a: V, b: V): void => {
    plan.push(planLine(P(a), P(b), { weight: 0.18 }));
  };
  line(at(-h, F, 0), at(h, F, 0));
  if (row.form === "Gable") {
    line(at(-h, F, 0), at(-h, dc, 0));
    line(at(h, F, 0), at(h, dc, 0));
    line(at(-h, dc, 0), at(0, dr, 0));
    line(at(h, dc, 0), at(0, dr, 0));
    line(at(0, F, 0), at(0, dr, 0));
  } else {
    line(at(-h, F, 0), at(-h, dh, 0));
    line(at(h, F, 0), at(h, dh, 0));
    line(at(-h, dh, 0), at(h, dh, 0));
  }

  return {
    parts: { "Dormer Roof": roofFaces, "Dormer Wall": wallFaces, "Dormer Window": windowFaces, "Dormer Glass": glassFaces },
    plan,
    footprint,
    top,
    u0: site.s - h,
    u1: site.s + h,
    e: site.e,
    problem: null,
  };
}

/**
 * The dormers' solids and plan lines, or the first reason one of them can't be made. Each row says its
 * Path edge and centre; `sites` is the same list, each dormer's place on the roof.
 */
export function buildDormers(rows: readonly DormerRow[], sites: readonly DormerSite[], roof: DormerRoof): DormerBuild {
  const built = rows.map((row, i) => dormerOf(row, i, sites[i], roof));
  for (const d of built) if (d.problem) return { problem: d.problem, plan: [], parts: {} };
  for (let i = 0; i < built.length; i++) {
    for (let j = i + 1; j < built.length; j++) {
      const a = built[i];
      const b = built[j];
      if (a.e === b.e && a.u0 < b.u1 && b.u0 < a.u1) return { problem: `Dormers ${i + 1} and ${j + 1} overlap on edge ${rows[i].edge}.`, plan: [], parts: {} };
    }
  }
  const parts: Record<string, Face[]> = {};
  const plan: PlanItem[] = [];
  for (const d of built) {
    for (const [role, faces] of Object.entries(d.parts)) parts[role] = [...(parts[role] ?? []), ...faces];
    plan.push(...d.plan);
  }
  return { problem: null, plan, parts };
}

/** The dormer's centre on the roof: its Path edge's ring edge, and how far along it. */
export function siteOf(row: DormerRow, ringEdge: number, rawPath: readonly Pt[], ring: readonly Pt[]): DormerSite | string {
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
