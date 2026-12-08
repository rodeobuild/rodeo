// Curved Wall: a wall that runs along the arc through three points: its start (the origin), a point it
// passes through, and its end. Its layers are bands between two radii, stood from the same build-ups as
// a straight wall, and its openings are cut through every layer. The first layer is on the left of the
// way the wall runs (outside, when it is drawn clockwise round a building); FlipSides puts it on the right.

import type { Pt, RecordValue } from "../../../core/index.ts";
import { paler } from "../../../core/wallLayers.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, hidden, info, length, text, type BuildContext, type BuildingKind, type Values } from "../kind.ts";
import { dist, planLine, planPoly, planText, prism, pt, volume, type Built, type Face, type PlanItem, type SolidPart } from "../kit.ts";
import { layersThickness, parseLayers, type Layer } from "../layers.ts";
import { materialOf } from "../materials.ts";
import { WALL_BUILD_UPS } from "../wallBuildUps.ts";

const CUSTOM = "Custom";
const TAU = 2 * Math.PI;
const mod = (x: number): number => ((x % TAU) + TAU) % TAU;

/** An opening: its middle along the centre line, its width and height, its sill above the wall's foot (mm). */
interface Opening {
  readonly at: number;
  readonly width: number;
  readonly height: number;
  readonly sill: number;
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

/** A wall's settings worked out for drawing. */
interface Ready {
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

/** Openings as "at | width | height | sill" rows, or the reason they can't be read. */
function openingsOf(source: string): Opening[] | string {
  const out: Opening[] = [];
  const bad = "An opening is a row of at | width | height | sill, in millimetres, such as \"1500 | 900 | 2100 | 0\".";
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
    out.push({ at: nums[0], width: nums[1], height: nums[2], sill });
  }
  return out;
}

/** The layers' top and bottom offsets, the sides of the openings and the pieces of the arc, worked out, or why the settings can't be drawn. */
function readyOf(v: Values): Ready | string {
  const pts = threePoints(v);
  if (pts.length < 3) return "A curved wall takes three points: its start, a point it passes through, and its end.";
  const solved = arcThrough(pts[0], pts[1], pts[2]);
  if (typeof solved === "string") return solved;
  const arc = solved;
  const height = v.num("Height");
  if (height < 100) return "A curved wall is at least 100 mm high.";
  const layers = parseLayers(v.text("Layers"));
  if (!layers.length) return 'A curved wall needs a layer: a name, a material and a thickness, such as "Brick | Brick Red | 102".';
  if (layers.some((l) => height - l.topOffset - l.bottomOffset < 1)) return "A layer's top and bottom offsets leave it no height.";
  const len = Math.abs(arc.sweep) * arc.r;
  const ops = openingsOf(v.text("Openings"));
  if (typeof ops === "string") return ops;
  const sorted = [...ops].sort((a, b) => a.at - b.at);
  for (let i = 0; i < sorted.length; i++) {
    const o = sorted[i];
    if (o.at - o.width / 2 < -1e-6 || o.at + o.width / 2 > len + 1e-6) return "An opening reaches past an end of the wall.";
    if (i && o.at - o.width / 2 < sorted[i - 1].at + sorted[i - 1].width / 2 - 1e-6) return "Two openings overlap.";
  }
  // marks along the centre line: evenly spaced pieces no longer than Smooth (8 to 128 of them), and the sides of every opening
  const smooth = Math.max(1, v.num("Smooth"));
  const n = Math.min(128, Math.max(8, Math.ceil(len / smooth)));
  const raw = [0, len];
  for (let i = 1; i < n; i++) raw.push((len * i) / n);
  for (const o of ops) raw.push(o.at - o.width / 2, o.at + o.width / 2);
  const clampd = raw.map((s) => Math.min(len, Math.max(0, s))).sort((a, b) => a - b);
  const marks: number[] = [];
  for (const s of clampd) if (!marks.length || s - marks[marks.length - 1] > 0.01) marks.push(s);
  if (marks[marks.length - 1] < len) marks.push(len);
  const intervals: Interval[] = [];
  for (let i = 0; i + 1 < marks.length; i++) {
    const [sa, sb] = [marks[i], marks[i + 1]];
    const mid = (sa + sb) / 2;
    const cut = ops.find((o) => mid > o.at - o.width / 2 && mid < o.at + o.width / 2) ?? null;
    intervals.push({ sa, sb, cut });
  }
  const thickness = layersThickness(layers);
  const side = v.bool("FlipSides") ? Math.sign(arc.sweep) : -Math.sign(arc.sweep);
  return { arc, len, layers, thickness, openings: ops, height, bottom: v.num("Bottom"), side, intervals };
}

/** The radius `u` mm across the wall from the first layer's face (u = 0); the centre line is at half the thickness. */
const radiusAt = (w: Ready, u: number): number => w.arc.r + w.side * (w.thickness / 2 - u);

/** The point at radius `r` on the arc `s` mm along the centre line from the start. */
function pointAt(w: Ready, r: number, s: number): Pt {
  const a = w.arc.a0 + (w.arc.sweep * s) / w.len;
  return pt(w.arc.c.x + r * Math.cos(a), w.arc.c.y + r * Math.sin(a));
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
      const ring = [pointAt(w, ro, iv.sa), pointAt(w, ro, iv.sb), pointAt(w, ri, iv.sb), pointAt(w, ri, iv.sa)];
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
      const ring = [...marks.map((s) => pointAt(w, ro, s)), ...[...marks].reverse().map((s) => pointAt(w, ri, s))];
      plan.push(planPoly(ring, true, ink));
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
  blurb: "A wall that follows an arc through three points, in layers, with doors and windows cut through every layer",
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

registerBuilding(curvedWall);
