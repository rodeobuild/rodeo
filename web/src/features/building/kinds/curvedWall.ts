// Curved Wall: a wall that runs along the arc through three points: its start (the origin), a point it
// passes through, and its end. Its layers are bands between two radii, stood from the same build-ups as
// a straight wall, and its openings are cut through every layer. The first layer is on the left of the
// way the wall runs (outside, when it is drawn clockwise round a building); FlipSides puts it on the right.
// The solids and the plan are built by @rodeo.build/building/curvedWallShapes (building.wasm's op 2801 when in use).

import type { Pt, RecordValue } from "@rodeo.build/vwx";
import { paler } from "@rodeo.build/vwx/wallLayers";
import { registerBuilding } from "../engine.ts";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { bool, choice, hidden, info, length, text, type BuildingKind, type Values } from "../kind.ts";
import { dist, pt, volume, type Built, type SolidPart } from "../kit.ts";
import { layersThickness, parseLayers, type Layer } from "../layers.ts";
import { materialOf } from "../materials.ts";
import { WALL_BUILD_UPS } from "../wallBuildUps.ts";
import { curvedMarks, curvedWallGeometry, type CurvedInterval, type CurvedOpening } from "@rodeo.build/building/curvedWallShapes";

const CUSTOM = "Custom";
const TAU = 2 * Math.PI;
const mod = (x: number): number => ((x % TAU) + TAU) % TAU;

/** The centre line's arc: its centre and radius, the angle it starts at, and the angle it sweeps (negative: clockwise seen from above). */
interface Arc {
  readonly c: Pt;
  readonly r: number;
  readonly a0: number;
  readonly sweep: number;
}

/** A wall's settings worked out for drawing. */
interface Ready {
  readonly arc: Arc;
  /** the centre line's length, mm */
  readonly len: number;
  readonly layers: readonly Layer[];
  readonly thickness: number;
  readonly openings: readonly CurvedOpening[];
  readonly height: number;
  readonly bottom: number;
  /** +1 when the first layer is on the outside of the arc, -1 when it is on the inside */
  readonly side: number;
  readonly intervals: readonly CurvedInterval[];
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
function openingsOf(source: string): CurvedOpening[] | string {
  const out: CurvedOpening[] = [];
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
  const intervals = curvedMarks(len, Math.max(1, v.num("Smooth")), ops);
  const thickness = layersThickness(layers);
  const side = v.bool("FlipSides") ? Math.sign(arc.sweep) : -Math.sign(arc.sweep);
  return { arc, len, layers, thickness, openings: ops, height, bottom: v.num("Bottom"), side, intervals };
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
    startBuildingWasm();
    const ready = readyOf(v);
    if (typeof ready === "string") throw new Error(ready);
    const g = curvedWallGeometry({
      c: ready.arc.c,
      r: ready.arc.r,
      a0: ready.arc.a0,
      sweep: ready.arc.sweep,
      len: ready.len,
      thickness: ready.thickness,
      height: ready.height,
      bottom: ready.bottom,
      side: ready.side,
      layers: ready.layers.map((l) => ({ name: l.name, material: l.material, fill: paler(materialOf(l.material).color), thickness: l.thickness, topOffset: l.topOffset, bottomOffset: l.bottomOffset })),
      openings: ready.openings,
      intervals: ready.intervals,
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
