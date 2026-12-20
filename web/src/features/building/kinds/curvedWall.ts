// Curved Wall: a wall that runs along the arc through three points: its start (the origin), a point it
// passes through, and its end. Its layers are bands between two radii, stood from the same build-ups as
// a straight wall, and its openings are cut through every layer. The first layer is on the left of the
// way the wall runs (outside, when it is drawn clockwise round a building); FlipSides puts it on the right.
// The cuts across the ends, the solids and the plan are built by @rodeo.build/building/curvedWallShapes (building.wasm's ops
// 2802 and 2801 when in use).

import type { Pt, RecordValue } from "@rodeo.build/vwx";
import { paler } from "@rodeo.build/vwx/wallLayers";
import { curvedArcPoint, curvedCutsOf, curvedWallGeometry } from "@rodeo.build/building/curvedWallShapes";
import { registerBuilding } from "../engine.ts";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { bool, choice, hidden, info, length, text, type BuildingKind, type Values } from "../kind.ts";
import { dist, pt, volume, type Built, type SolidPart } from "../kit.ts";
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
  const cuts = curvedCutsOf(arc, len, thickness, side, parseCut(v.text("StartCut")), parseCut(v.text("EndCut")));
  const sorted = [...ops].sort((a, b) => a.at - b.at);
  for (let i = 0; i < sorted.length; i++) {
    const o = sorted[i];
    if (o.at - o.width / 2 < cuts.startS - 1e-6 || o.at + o.width / 2 > cuts.endS + 1e-6) return "An opening reaches past an end of the wall.";
    // an opening keeps its width and 100 mm more from a cut end, as a door keeps its jamb from a corner
    if (cuts.end && cuts.endS - o.at < o.width + 100) return "An opening is too close to a cut end of the wall.";
    if (cuts.start && o.at - cuts.startS < o.width + 100) return "An opening is too close to a cut end of the wall.";
    if (i && o.at - o.width / 2 < sorted[i - 1].at + sorted[i - 1].width / 2 - 1e-6) return "Two openings overlap.";
  }
  return { arc, len, layers, thickness, openings: ops, height, bottom: v.num("Bottom"), side, cuts };
}

export function pointAt(w: Ready, r: number, s: number): Pt {
  return curvedArcPoint(w.arc, w.len, r, s);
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
    startBuildingWasm();
    const ready = readyOf(v);
    if (typeof ready === "string") throw new Error(ready);
    const g = curvedWallGeometry({
      arc: ready.arc,
      len: ready.len,
      thickness: ready.thickness,
      height: ready.height,
      bottom: ready.bottom,
      side: ready.side,
      layers: ready.layers.map((l) => ({ thickness: l.thickness, topOffset: l.topOffset, bottomOffset: l.bottomOffset, fill: paler(materialOf(l.material).color) })),
      openings: ready.openings,
      cuts: ready.cuts,
      smooth: Math.max(1, v.num("Smooth")),
      scale: ctx.scale,
      mark: v.text("Mark").trim(),
    });
    const solids: SolidPart[] = ready.layers.map((layer, li) => ({ role: layer.name, material: layer.material, faces: g.solids[li] }));
    const openingArea = ready.openings.reduce((sum, o) => sum + o.width * Math.max(0, Math.min(o.sill + o.height, ready.height) - o.sill), 0);
    const total = solids.reduce((sum, p) => sum + volume(p.faces), 0);
    return {
      plan: g.plan,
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
