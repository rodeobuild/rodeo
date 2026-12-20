// FROZEN REFERENCE, for kinds/curvedWallRoute.check.ts only: main's kinds/curvedWall.ts at 8a81afc33, copied as it was (not
// registered, not used by the app). The routed kind must build the same to the bit for the same values.

// Curved Wall: a wall that runs along the arc through three points: its start (the origin), a point it
// passes through, and its end. Its layers are bands between two radii, stood from the same build-ups as
// a straight wall, and its openings are cut through every layer. The first layer is on the left of the
// way the wall runs (outside, when it is drawn clockwise round a building); FlipSides puts it on the right.

import type { Pt, RecordValue } from "@rodeo.build/vwx";
import { paler } from "@rodeo.build/vwx/wallLayers";
import { bool, choice, hidden, info, length, text, type BuildContext, type BuildingKind, type Values } from "../kind.ts";
import { dist, planLine, planPoly, planText, prism, pt, volume, type Built, type Face, type PlanItem, type SolidPart } from "../kit.ts";
import { layersThickness, parseLayers, type Layer } from "../layers.ts";
import { materialOf } from "../materials.ts";
import { WALL_BUILD_UPS } from "../wallBuildUps.ts";

const CUSTOM = "Custom";
const TAU = 2 * Math.PI;
const mod = (x: number): number => ((x % TAU) + TAU) % TAU;

/**
 * An opening: its middle along the centre line, its width and height, its sill above the wall's foot (mm). `door` is
 * the id of the door or window set in it (curvedDoors.ts keeps the two in step), when a row names one.
 */
export interface Opening {
  readonly at: number;
  readonly width: number;
  readonly height: number;
  readonly sill: number;
  readonly door?: string;
}

/** The centre line's arc: its centre and radius, the angle it starts at, and the angle it sweeps (negative: clockwise seen from above). */
interface Arc {
  readonly c: Pt;
  readonly r: number;
  readonly a0: number;
  readonly sweep: number;
}

/** A piece of the centre line between two marks, from `sa` to `sb` along it (mm), and the opening it is in, if any. */
interface Interval {
  readonly sa: number;
  readonly sb: number;
  readonly cut: Opening | null;
}

/**
 * A cut across an end of the wall (set by curvedJoins.ts): the line through `p` along the unit direction `d`. The wall
 * is kept on the left of `d` (where cross(d, point - p) is 0 or more); what lies on the other side is taken away.
 */
export interface Cut {
  readonly p: Pt;
  readonly d: Pt;
}

/**
 * The cuts across the ends, worked out: each line (null when there is none, or when it does not reach the wall), where
 * it crosses the centre line, and how far the arc runs past its radial end to reach it (mm, at most 3 thicknesses).
 */
export interface WallCuts {
  readonly start: Cut | null;
  readonly end: Cut | null;
  /** mm along the centre line from the start to the start cut, and to the end cut (0 and the length when there is none) */
  readonly startS: number;
  readonly endS: number;
  /** how far the arc runs past its radial start and end, mm */
  readonly extStart: number;
  readonly extEnd: number;
}

/** A wall's settings worked out for drawing. */
export interface Ready {
  readonly arc: Arc;
  /** the centre line's length, mm */
  readonly len: number;
  readonly layers: readonly Layer[];
  readonly thickness: number;
  readonly openings: readonly Opening[];
  readonly height: number;
  readonly bottom: number;
  /** +1 when the first layer is on the outside of the arc, -1 when it is on the inside */
  readonly side: number;
  readonly intervals: readonly Interval[];
  readonly cuts: WallCuts;
}

/** The three points that make the arc: the first, the middle and the last of the Path (the middle of a longer one is its middle point). */
function threePoints(v: Values): Pt[] {
  const raw = v.json<unknown[]>("Path", []);
  const all = (Array.isArray(raw) ? raw : []).filter(
    (p): p is Pt => typeof p === "object" && p !== null && Number.isFinite((p as Pt).x) && Number.isFinite((p as Pt).y),
  );
  if (all.length < 3) return all;
  return [all[0], all[Math.floor(all.length / 2)], all[all.length - 1]];
}

/** The arc through three points, or why there isn't one. */
function arcThrough(p0: Pt, p1: Pt, p2: Pt): Arc | string {
  const chord = dist(p0, p2);
  if (chord < 1) return "A curved wall's end must be apart from its start.";
  const off = ((p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x)) / chord;
  if (Math.abs(off) < 1) return "A curved wall's middle point must be off the line between its ends.";
  const [s0, s1, s2] = [p0.x * p0.x + p0.y * p0.y, p1.x * p1.x + p1.y * p1.y, p2.x * p2.x + p2.y * p2.y];
  const d = 2 * (p0.x * (p1.y - p2.y) + p1.x * (p2.y - p0.y) + p2.x * (p0.y - p1.y));
  const c = pt(
    (s0 * (p1.y - p2.y) + s1 * (p2.y - p0.y) + s2 * (p0.y - p1.y)) / d,
    (s0 * (p2.x - p1.x) + s1 * (p0.x - p2.x) + s2 * (p1.x - p0.x)) / d,
  );
  const r = dist(c, p0);
  const ang = (p: Pt): number => Math.atan2(p.y - c.y, p.x - c.x);
  const a0 = ang(p0);
  const ccw = mod(ang(p2) - a0);
  // the middle point lies on the counter-clockwise run from start to end, or else the run goes clockwise
  const sweep = mod(ang(p1) - a0) < ccw ? ccw : ccw - TAU;
  return { c, r, a0, sweep };
}

/**
 * Openings as "at | width | height | sill | door" rows, or the reason they can't be read. The door is the id of the door
 * or window set in the opening, and may be left out (a plain opening, typed by hand).
 */
export function openingsOf(source: string): Opening[] | string {
  const out: Opening[] = [];
  const bad = "An opening is a row of at | width | height | sill, in millimetres.";
  for (const row of source.split(/[;\n]/)) {
    const cells = row.split("|").map((c) => c.trim());
    if (cells.every((c) => c === "")) continue;
    if (cells.length < 3) return bad;
    const nums = cells.map((c) => (c === "" ? NaN : Number(c)));
    if (!Number.isFinite(nums[0]) || !Number.isFinite(nums[1]) || !Number.isFinite(nums[2])) return bad;
    const sill = cells.length > 3 && cells[3] !== "" ? nums[3] : 0;
    if (!Number.isFinite(sill)) return bad;
    if (nums[1] <= 0 || nums[2] <= 0) return "An opening's width and height are more than 0.";
    if (sill < 0) return "An opening's sill is not below the wall's foot.";
    const door = cells.length > 4 && cells[4] !== "" ? cells[4] : undefined;
    out.push(door === undefined ? { at: nums[0], width: nums[1], height: nums[2], sill } : { at: nums[0], width: nums[1], height: nums[2], sill, door });
  }
  return out;
}

/** The rows of openings as they are typed, each with its door's id when it has one. */
export function formatOpenings(ops: readonly Opening[]): string {
  const n = (v: number): string => String(Math.round(v * 1000) / 1000);
  return ops.map((o) => [n(o.at), n(o.width), n(o.height), n(o.sill), ...(o.door ? [o.door] : [])].join(" | ")).join("; ");
}

/** A cut as "px,py,dx,dy" in wall coordinates, or null when it is empty or can't be read. */
export function parseCut(source: string): Cut | null {
  if (source.trim() === "") return null;
  const n = source.split(",").map((c) => Number(c.trim()));
  if (n.length !== 4 || !n.every(Number.isFinite)) return null;
  const len = Math.hypot(n[2], n[3]);
  if (len < 1e-9) return null;
  return { p: pt(n[0], n[1]), d: pt(n[2] / len, n[3] / len) };
}

/** A cut as "px,py,dx,dy", the form parseCut reads: the values in full, so a cut written back is the same line. */
export function formatCut(c: Cut): string {
  return [c.p.x, c.p.y, c.d.x, c.d.y].map(String).join(",");
}

/** How far `q` lies on the wall's side of a cut's line: 0 on it, more on the kept side. */
const sideOf = (c: Cut, q: Pt): number => c.d.x * (q.y - c.p.y) - c.d.y * (q.x - c.p.x);

/** Within this many mm of a line a point counts as on it: float noise, not a side. */
const ON_LINE = 1e-9;

/**
 * The ring cut along a line, keeping the side the wall is on (Sutherland-Hodgman, one half-plane). A point on the line
 * is kept as itself and a crossing is added only where a corner lies clearly on each side, so no point is written twice.
 */
function clipRing(ring: readonly Pt[], c: Cut): Pt[] {
  const out: Pt[] = [];
  const push = (q: Pt): void => {
    const last = out[out.length - 1];
    if (!last || Math.abs(last.x - q.x) > ON_LINE || Math.abs(last.y - q.y) > ON_LINE) out.push(q);
  };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const fa = sideOf(c, a);
    const fb = sideOf(c, b);
    if (fa >= -ON_LINE) push(a);
    if ((fa > ON_LINE && fb < -ON_LINE) || (fa < -ON_LINE && fb > ON_LINE)) {
      const t = fa / (fa - fb);
      push(pt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
    }
  }
  return out;
}

/** A ring with the wall's end cuts applied; an empty array when nothing of it is left. Without cuts, the ring itself. */
function clipped(ring: Pt[], cuts: WallCuts): Pt[] {
  let out = ring;
  for (const c of [cuts.start, cuts.end]) {
    if (c && out.length >= 3) out = clipRing(out, c);
  }
  return out.length >= 3 ? out : [];
}

/**
 * Where a cut's line crosses the arc at radius r, as mm along the centre line from the start. It is searched from the
 * inside of the wall (0 for the end, the length for the start) out past the end, and it is null when the wall is on
 * the far side at the inside already, or the line is not crossed within `cap` mm beyond the end.
 */
function crossing(arc: Arc, len: number, c: Cut, r: number, dir: 1 | -1, cap: number): number | null {
  const from = dir > 0 ? 0 : len;
  const reach = dir > 0 ? len + cap : -cap;
  const f = (s: number): number => sideOf(c, arcPoint(arc, len, r, s));
  if (f(from) < 0) return null;
  const steps = 400;
  let prev = from;
  for (let k = 1; k <= steps; k++) {
    const s = from + (reach - from) * (k / steps);
    if (f(s) < 0) {
      let a = prev;
      let b = s;
      for (let i = 0; i < 60; i++) {
        const m = (a + b) / 2;
        if (f(m) >= 0) a = m;
        else b = m;
      }
      return (a + b) / 2;
    }
    prev = s;
  }
  return null;
}

/**
 * Where a cut meets a radius of the arc, as crossing() gives it; and when the edge at that radius runs out on the kept side
 * (the end lies inside the cut's span), the edge's end stands in for the crossing: the clip of the ring trims the rest.
 * Null when the edge starts on the far side of the cut.
 */
function meetOrEnd(arc: Arc, len: number, c: Cut, r: number, dir: 1 | -1, cap: number): number | null {
  const x = crossing(arc, len, c, r, dir, cap);
  if (x !== null) return x;
  const from = dir > 0 ? 0 : len;
  if (sideOf(c, arcPoint(arc, len, r, from)) < 0) return null;
  return dir > 0 ? len : 0;
}

/**
 * The cuts across the ends, worked out. A cut that does not reach the wall at all (or leaves none of it) is ignored
 * (null), and the end is then radial, as it was before the join.
 */
function cutsOf(arc: Arc, len: number, thickness: number, side: number, startSrc: string, endSrc: string): WallCuts {
  const cap = 3 * thickness;
  const radii = [arc.r, arc.r + side * (thickness / 2), arc.r - side * (thickness / 2)];
  let out: WallCuts = { start: null, end: null, startS: 0, endS: len, extStart: 0, extEnd: 0 };
  const endCut = parseCut(endSrc);
  if (endCut) {
    const at = radii.map((r) => meetOrEnd(arc, len, endCut, r, 1, cap));
    if (at.every((c) => c !== null)) {
      const [c0, c1, c2] = at as number[];
      out = { ...out, end: endCut, endS: c0, extEnd: Math.max(0, c1 - len, c2 - len) };
    }
  }
  const startCut = parseCut(startSrc);
  if (startCut) {
    const at = radii.map((r) => meetOrEnd(arc, len, startCut, r, -1, cap));
    if (at.every((c) => c !== null)) {
      const [c0, c1, c2] = at as number[];
      out = { ...out, start: startCut, startS: c0, extStart: Math.max(0, -c1, -c2) };
    }
  }
  return out;
}

/** The layers' top and bottom offsets, the sides of the openings and the pieces of the arc, worked out, or why the settings can't be drawn. */
export function readyOf(v: Values): Ready | string {
  const pts = threePoints(v);
  if (pts.length < 3) return "A curved wall takes three points: its start, a point it passes, and its end.";
  const solved = arcThrough(pts[0], pts[1], pts[2]);
  if (typeof solved === "string") return solved;
  const arc = solved;
  const height = v.num("Height");
  if (height < 100) return "A curved wall is at least 100 mm high.";
  const ops = openingsOf(v.text("Openings"));
  if (typeof ops === "string") return ops;
  // a door or window set in the wall stands on the drawing's floor: its wall stands from the floor too
  if (v.num("Bottom") !== 0 && ops.some((o) => o.door !== undefined)) return "A curved wall with doors or windows in it keeps its Bottom at 0.";
  const layers = parseLayers(v.text("Layers"));
  if (!layers.length) return 'A curved wall needs a layer, such as "Brick | Brick Red | 102".';
  if (layers.some((l) => height - l.topOffset - l.bottomOffset < 1)) return "A layer's top and bottom offsets leave it no height.";
  const len = Math.abs(arc.sweep) * arc.r;
  const thickness = layersThickness(layers);
  const side = v.bool("FlipSides") ? Math.sign(arc.sweep) : -Math.sign(arc.sweep);
  const cuts = cutsOf(arc, len, thickness, side, v.text("StartCut"), v.text("EndCut"));
  const sorted = [...ops].sort((a, b) => a.at - b.at);
  for (let i = 0; i < sorted.length; i++) {
    const o = sorted[i];
    if (o.at - o.width / 2 < cuts.startS - 1e-6 || o.at + o.width / 2 > cuts.endS + 1e-6) return "An opening reaches past an end of the wall.";
    // an opening keeps its width and 100 mm more from a cut end, as a door keeps its jamb from a corner
    if (cuts.end && cuts.endS - o.at < o.width + 100) return "An opening is too close to a cut end of the wall.";
    if (cuts.start && o.at - cuts.startS < o.width + 100) return "An opening is too close to a cut end of the wall.";
    if (i && o.at - o.width / 2 < sorted[i - 1].at + sorted[i - 1].width / 2 - 1e-6) return "Two openings overlap.";
  }
  // marks along the centre line: evenly spaced pieces no longer than Smooth (8 to 128 of them), and the sides of every opening
  // the arc runs past a radial end to reach a cut: the pieces run from its start to its end, past both
  const lo = cuts.extStart > 0 ? -cuts.extStart : 0;
  const hi = len + cuts.extEnd;
  const smooth = Math.max(1, v.num("Smooth"));
  const n = Math.min(128, Math.max(8, Math.ceil(len / smooth)));
  const raw = [lo, hi];
  for (let i = 1; i < n; i++) raw.push(lo + ((hi - lo) * i) / n);
  for (const o of ops) raw.push(o.at - o.width / 2, o.at + o.width / 2);
  const clampd = raw.map((s) => Math.min(hi, Math.max(lo, s))).sort((a, b) => a - b);
  const marks: number[] = [];
  for (const s of clampd) if (!marks.length || s - marks[marks.length - 1] > 0.01) marks.push(s);
  if (marks[marks.length - 1] < hi) marks.push(hi);
  const intervals: Interval[] = [];
  for (let i = 0; i + 1 < marks.length; i++) {
    const [sa, sb] = [marks[i], marks[i + 1]];
    const mid = (sa + sb) / 2;
    const cut = ops.find((o) => mid > o.at - o.width / 2 && mid < o.at + o.width / 2) ?? null;
    intervals.push({ sa, sb, cut });
  }
  return { arc, len, layers, thickness, openings: ops, height, bottom: v.num("Bottom"), side, intervals, cuts };
}

/** The radius `u` mm across the wall from the first layer's face (u = 0); the centre line is at half the thickness. */
const radiusAt = (w: Ready, u: number): number => w.arc.r + w.side * (w.thickness / 2 - u);

/** The point at radius `r` on the arc `s` mm along the centre line from the start (past either end when s runs outside it). */
function arcPoint(arc: Arc, len: number, r: number, s: number): Pt {
  const a = arc.a0 + (arc.sweep * s) / len;
  return pt(arc.c.x + r * Math.cos(a), arc.c.y + r * Math.sin(a));
}

export function pointAt(w: Ready, r: number, s: number): Pt {
  return arcPoint(w.arc, w.len, r, s);
}

/** The unit direction the centre line runs in at `s` mm along it (the way the wall is drawn, from its start). */
export function tangentAt(w: Ready, s: number): Pt {
  const a = w.arc.a0 + (w.arc.sweep * s) / w.len;
  const k = Math.sign(w.arc.sweep);
  return pt(-k * Math.sin(a), k * Math.cos(a));
}

/** How far `at` lies along the centre line from the start, mm: the nearest point of the arc to it, the arc's ends included. */
export function along(w: Ready, at: Pt): number {
  const a = Math.atan2(at.y - w.arc.c.y, at.x - w.arc.c.x);
  const k = Math.sign(w.arc.sweep);
  const t = mod(k * (a - w.arc.a0));
  const sweep = Math.abs(w.arc.sweep);
  if (t <= sweep) return (t * w.arc.r);
  // past an end: the nearer end by angle
  return t - sweep < TAU - t ? sweep * w.arc.r : 0;
}

/** Each layer's band between its two radii, from the outside (ro) to the inside (ri). */
function bandOf(w: Ready, layerIndex: number): { ro: number; ri: number } {
  let u = 0;
  for (let i = 0; i < layerIndex; i++) u += w.layers[i].thickness;
  const a = radiusAt(w, u);
  const b = radiusAt(w, u + w.layers[layerIndex].thickness);
  return { ro: Math.max(a, b), ri: Math.min(a, b) };
}

/** The solids: one part per layer, its pieces between the openings and above and below them. */
function solidsOf(w: Ready): SolidPart[] {
  return w.layers.map((layer, li) => {
    const zb = w.bottom + layer.bottomOffset;
    const zt = w.bottom + w.height - layer.topOffset;
    const { ro, ri } = bandOf(w, li);
    const faces: Face[] = [];
    for (const iv of w.intervals) {
      const ring = clipped([pointAt(w, ro, iv.sa), pointAt(w, ro, iv.sb), pointAt(w, ri, iv.sb), pointAt(w, ri, iv.sa)], w.cuts);
      if (ring.length < 3) continue;
      if (!iv.cut) {
        faces.push(...prism(ring, zb, zt));
        continue;
      }
      // the layer is left out from the sill to the head of the opening: what is below and above it stays
      const sill = w.bottom + iv.cut.sill;
      const head = sill + iv.cut.height;
      const lowTop = Math.min(zt, sill);
      if (lowTop > zb) faces.push(...prism(ring, zb, lowTop));
      const highBottom = Math.max(zb, head);
      if (zt > highBottom) faces.push(...prism(ring, highBottom, zt));
    }
    return { role: layer.name, material: layer.material, faces };
  });
}

/** The plan: each layer's band with an outline and a paler fill, broken at doorways; windows drawn whole, with their sides and glass. */
function planOf(w: Ready, mark: string, ctx: BuildContext): PlanItem[] {
  const plan: PlanItem[] = [];
  w.layers.forEach((layer, li) => {
    const { ro, ri } = bandOf(w, li);
    const ink = { weight: 0.25, fill: paler(materialOf(layer.material).color) };
    const runs: number[][] = [];
    let run: number[] | null = null;
    for (const iv of w.intervals) {
      if (iv.cut && iv.cut.sill === 0) {
        if (run) runs.push(run);
        run = null;
        continue;
      }
      if (!run) run = [iv.sa];
      run.push(iv.sb);
    }
    if (run) runs.push(run);
    for (const marks of runs) {
      const ring = clipped([...marks.map((s) => pointAt(w, ro, s)), ...[...marks].reverse().map((s) => pointAt(w, ri, s))], w.cuts);
      if (ring.length >= 3) plan.push(planPoly(ring, true, ink));
    }
  });
  const wallOuter = Math.max(radiusAt(w, 0), radiusAt(w, w.thickness));
  const wallInner = Math.min(radiusAt(w, 0), radiusAt(w, w.thickness));
  for (const o of w.openings) {
    if (o.sill === 0) continue;
    const [s1, s2] = [o.at - o.width / 2, o.at + o.width / 2];
    plan.push(planLine(pointAt(w, wallInner, s1), pointAt(w, wallOuter, s1), { weight: 0.13 }));
    plan.push(planLine(pointAt(w, wallInner, s2), pointAt(w, wallOuter, s2), { weight: 0.13 }));
    const glass = [...new Set(w.intervals.flatMap((iv) => [iv.sa, iv.sb]))].filter((s) => s >= s1 - 1e-6 && s <= s2 + 1e-6).sort((a, b) => a - b);
    plan.push(planPoly(glass.map((s) => pointAt(w, w.arc.r, s)), false, { weight: 0.13 }));
  }
  if (mark) plan.push(planText(pointAt(w, wallOuter + 5 * ctx.scale, w.len / 2), mark, 2.5 * ctx.scale));
  return plan;
}

export const curvedWall: BuildingKind = {
  name: "Rodeo Curved Wall",
  label: "Curved Wall",
  blurb: "A wall along an arc through three points, in layers",
  place: "path",
  closed: false,
  minPoints: 3,
  maxPoints: 3,
  pathField: "Path",
  layerOffsets: true,
  fields: [
    text("Mark", "Mark"),
    choice("BuildUp", "Build-Up", WALL_BUILD_UPS[0].label, [...WALL_BUILD_UPS.map((b) => b.label), CUSTOM]),
    text("Layers", "Layers", WALL_BUILD_UPS[0].layers),
    length("Height", "Height", 2700),
    length("Bottom", "Bottom", 0, { min: -100000 }),
    bool("FlipSides", "Flip Sides", false),
    text("Openings", "Openings", ""),
    length("Smooth", "Piece Length", 150, { min: 1 }),
    info("Length", "Length", { group: "Sizes" }),
    info("Radius", "Radius", { group: "Sizes" }),
    info("Angle", "Angle", { group: "Sizes" }),
    info("Thickness", "Thickness", { group: "Sizes" }),
    info("Area", "Area", { group: "Sizes" }),
    info("Volume", "Volume", { group: "Sizes" }),
    hidden("Path", "[]"),
    // where the doors and windows in the wall were last kept in step with it (curvedDoors.ts): its frame and path then
    hidden("Synced", ""),
    // the cuts across the ends where the wall is joined to another (curvedJoins.ts): "px,py,dx,dy" each, or empty
    hidden("StartCut", ""),
    hidden("EndCut", ""),
  ],
  follow(v, changed): Record<string, RecordValue> {
    // choosing a build-up writes its layers; typing layers of one's own makes it Custom
    if (changed.includes("BuildUp")) {
      const preset = WALL_BUILD_UPS.find((b) => b.label === v.text("BuildUp"));
      return preset ? { Layers: preset.layers } : {};
    }
    if (changed.includes("Layers")) return { BuildUp: WALL_BUILD_UPS.find((b) => b.layers === v.text("Layers"))?.label ?? CUSTOM };
    return {};
  },
  problem(v) {
    const ready = readyOf(v);
    return typeof ready === "string" ? ready : null;
  },
  build(v, ctx): Built {
    const ready = readyOf(v);
    if (typeof ready === "string") throw new Error(ready);
    const solids = solidsOf(ready);
    const plan = planOf(ready, v.text("Mark").trim(), ctx);
    const openingArea = ready.openings.reduce((sum, o) => sum + o.width * Math.max(0, Math.min(o.sill + o.height, ready.height) - o.sill), 0);
    const total = solids.reduce((sum, p) => sum + volume(p.faces), 0);
    return {
      plan,
      solids,
      data: {
        Length: ctx.len(ready.len),
        Radius: ctx.len(ready.arc.r),
        Angle: `${((Math.abs(ready.arc.sweep) * 180) / Math.PI).toFixed(1)}°`,
        Thickness: ctx.len(ready.thickness),
        Area: ctx.area(ready.len * ready.height - openingArea),
        Volume: ctx.volume(total),
      },
    };
  },
};

