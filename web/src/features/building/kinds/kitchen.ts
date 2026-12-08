// Kitchen Units: a run of base units (with wall units above them, or on their own as an island, or
// as a run of tall units), each unit a carcass with its fronts, handles and plinth, and a worktop
// with an upstand, a sink and a hob set in it. The origin is the back left corner of the run at the
// floor; the run goes along +x against the wall (y = 0), and the fronts face −y. An island is the
// same units with fronts on its −y side only, a finished back, and a worktop that overhangs on all four
// sides, centred on y.

import type { Pt, RecordValue } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, length, material, text, type BuildingKind, type Gesture, type Values } from "../kind.ts";
import { box, cylinder, planArc, planDashes, planLine, planPoly, planText, prism, pt, rectRing, roundBar, type Built, type Face, type P3, type PlanItem, type SolidPart } from "../kit.ts";
import { materialOf } from "../materials.ts";

const BASE = "Base Units";
const WALL = "Base and Wall Units";
const TALL_UNITS = "Tall Units";
const ISLAND = "Island";

const FRONT = 18; // a front's thickness
const INSET = 1.5; // each side of a front, so two side by side stand 3 mm apart
const SHADOW = 20; // a handleless front's top is set down this far
const STANDOFF = 30; // a bar handle stands off its front this far
const HANDLE = 160; // a bar handle's length
const HANDLE_R = 6; // a bar handle is 12 mm across
const POST_R = 5;
const KNOB_R = 15;
const KNOB_LEN = 22;
const UPSTAND_T = 20;
const PLINTH_SET_BACK = 50;
const TALL_HEIGHT = 2100;
const TAP_H = 300;
const HOB_W = 580;
const HOB_D = 510;
const HOB_PLATE = 5;
const HOB_RING_R = 70;
const HOB_CENTRE_R = 55;

/** A sink's rim size and its bowls, as [x0, y0, x1, y1] about its centre. */
interface Sink {
  readonly w: number;
  readonly d: number;
  readonly bowls: readonly (readonly [number, number, number, number])[];
}
const SINKS = new Map<string, Sink>([
  ["Single Bowl", { w: 500, d: 400, bowls: [[-230, -180, 230, 180]] }],
  [
    "Bowl and a Half",
    {
      w: 760,
      d: 440,
      bowls: [
        [-360, -200, 110, 200],
        [130, -200, 360, 200],
      ],
    },
  ],
  [
    "Double Bowl",
    {
      w: 800,
      d: 440,
      bowls: [
        [-370, -200, -10, 200],
        [10, -200, 370, 200],
      ],
    },
  ],
]);

const hasBase = (v: Values): boolean => v.text("Layout") !== TALL_UNITS;
const wallOn = (v: Values): boolean => v.text("Layout") === WALL;
const islandOn = (v: Values): boolean => v.text("Layout") === ISLAND;
const worktopOn = (v: Values): boolean => hasBase(v) && v.bool("Worktop");
const upstandOn = (v: Values): boolean => worktopOn(v) && !islandOn(v) && v.num("Upstand") > 0;
const sinkOn = (v: Values): boolean => worktopOn(v) && SINKS.has(v.text("Sink"));
const hobOn = (v: Values): boolean => worktopOn(v) && (v.text("Hob") === "4 Ring" || v.text("Hob") === "5 Ring");

/** The worktop's outline in plan: overhangs at the front and ends, and on all four sides for an island. */
function worktopOf(v: Values): { x0: number; y0: number; x1: number; y1: number } {
  const D = v.num("Depth");
  const ov = v.num("WorktopOverhang");
  const island = islandOn(v);
  const yF = island ? -D / 2 : -D;
  const yB = island ? D / 2 : 0;
  return { x0: -ov, y0: yF - ov, x1: v.num("Length") + ov, y1: yB + (island ? ov : 0) };
}

/**
 * A flat frame: the outer rectangle with the bowls (all in one band across the rim, side by side) left
 * open, as closed boxes from z0 to z1.
 */
function sinkFrame(outer: readonly Pt[], bowls: readonly (readonly [number, number, number, number])[], z0: number, z1: number): Face[] {
  const [ox0, oy0] = [outer[0].x, outer[0].y];
  const [ox1, oy1] = [outer[2].x, outer[2].y];
  const [by0, by1] = [bowls[0][1], bowls[0][3]];
  const out: Face[] = [...box(ox0, oy0, z0, ox1, by0, z1), ...box(ox0, by1, z0, ox1, oy1, z1)];
  let x = ox0;
  for (const b of [...bowls].sort((p, q) => p[0] - q[0])) {
    out.push(...box(x, by0, z0, b[0], by1, z1));
    x = b[2];
  }
  out.push(...box(x, by0, z0, ox1, by1, z1));
  return out;
}

/** The sink's centre: the middle of the worktop's depth. */
const sinkY = (w: { y0: number; y1: number }): number => (w.y0 + w.y1) / 2;

/** A bar, a knob or nothing, standing off a front whose outer face is at `yFront`, centred at (x, z). */
function hardware(out: Face[], style: string, upright: boolean, x: number, z: number, yFront: number): void {
  if (style === "Knob") {
    out.push(...roundBar([[x, yFront, z], [x, yFront - KNOB_LEN, z]], KNOB_R, 16));
    return;
  }
  if (style !== "Bar") return;
  const h = HANDLE / 2;
  const yBar = yFront - STANDOFF;
  const ends: P3[] = upright
    ? [
        [x, yBar, z - h],
        [x, yBar, z + h],
      ]
    : [
        [x - h, yBar, z],
        [x + h, yBar, z],
      ];
  out.push(...roundBar(ends, HANDLE_R, 12));
  for (const e of ends) out.push(...roundBar([[e[0], yFront, e[2]], e], POST_R, 8));
}

export const kitchen: BuildingKind = {
  name: "Rodeo Kitchen Units",
  label: "Kitchen Units",
  blurb: "A run of base, wall or tall kitchen units, or an island, with fronts, handles, a worktop, a sink and a hob",
  place: "linear",
  fields: [
    text("Mark", "Mark"),
    choice("Layout", "Layout", BASE, [BASE, WALL, TALL_UNITS, ISLAND]),
    length("Length", "Length", 3000, { group: "Size" }),
    length("Depth", "Depth", 600, { group: "Size" }),
    length("BaseHeight", "Base Height", 870, { group: "Size", when: hasBase }),
    length("Plinth", "Plinth", 150, { group: "Size" }),
    length("UnitWidth", "Unit Width", 600, { group: "Size", min: 100 }),
    choice("Doors", "Doors", "Doors", ["Doors", "Drawers", "Mixed"], { group: "Fronts", when: hasBase }),
    choice("Handles", "Handles", "Bar", ["Bar", "Knob", "Handleless"], { group: "Fronts" }),
    bool("Worktop", "Worktop", true, { group: "Worktop", when: hasBase }),
    length("WorktopThk", "Worktop Thickness", 40, { group: "Worktop", when: worktopOn }),
    length("WorktopOverhang", "Worktop Overhang", 20, { group: "Worktop", when: worktopOn }),
    length("Upstand", "Upstand", 100, { group: "Worktop", when: (v) => worktopOn(v) && !islandOn(v) }),
    choice("Sink", "Sink", "None", ["None", "Single Bowl", "Bowl and a Half", "Double Bowl"], { group: "Sink", when: worktopOn }),
    length("SinkAt", "Sink Position", 900, { group: "Sink", when: sinkOn }),
    choice("Hob", "Hob", "None", ["None", "4 Ring", "5 Ring"], { group: "Hob", when: worktopOn }),
    length("HobAt", "Hob Position", 2100, { group: "Hob", when: hobOn }),
    length("WallHeight", "Wall Unit Height", 720, { group: "Wall Units", when: wallOn }),
    length("WallDepth", "Wall Unit Depth", 320, { group: "Wall Units", when: wallOn }),
    length("WallBottom", "Wall Unit Bottom", 1400, { group: "Wall Units", when: wallOn, min: 0 }),
    material("CarcassMat", "Carcass Material", "Painted Timber White", { group: "Materials" }),
    material("FrontMat", "Front Material", "Painted Timber White", { group: "Materials" }),
    material("WorktopMat", "Worktop Material", "Oak", { group: "Materials" }),
    material("HandleMat", "Handle Material", "Stainless Steel", { group: "Materials" }),
    info("Units", "Units", { group: "Totals" }),
    info("WorktopArea", "Worktop Area", { group: "Totals" }),
  ],
  from(g: Gesture): Record<string, RecordValue> {
    // a drag along the run sets its length when it is more than 300 mm
    if (g.kind !== "linear" || g.length <= 300) return {};
    return { Length: Math.round(g.length) };
  },
  problem(v) {
    const L = v.num("Length");
    if (L < 300) return "A run of units is at least 300 mm long.";
    if (v.num("Depth") < 300) return "Units are at least 300 mm deep.";
    if (hasBase(v) && v.num("BaseHeight") - v.num("Plinth") < 200) return "The units are too short for their plinth.";
    if (wallOn(v) && (v.num("WallDepth") < 100 || v.num("WallHeight") < 200)) return "A wall unit is at least 100 mm deep and 200 mm high.";
    if (worktopOn(v)) {
      const w = worktopOf(v);
      const sink = SINKS.get(v.text("Sink"));
      if (sink) {
        const at = v.num("SinkAt");
        if (at < 0 || at > L) return "The sink's centre is off the run.";
        if (at - sink.w / 2 < w.x0 || at + sink.w / 2 > w.x1) return "The sink hangs past the end of the worktop.";
        if (w.y1 - w.y0 < sink.d + 40) return "The worktop is too shallow for the sink.";
      }
      if (hobOn(v)) {
        const at = v.num("HobAt");
        if (at < 0 || at > L) return "The hob's centre is off the run.";
        if (at - HOB_W / 2 < w.x0 || at + HOB_W / 2 > w.x1) return "The hob hangs past the end of the worktop.";
        if (w.y1 - w.y0 < HOB_D + 40) return "The worktop is too shallow for the hob.";
      }
      if (sink && hobOn(v) && Math.abs(v.num("SinkAt") - v.num("HobAt")) < (sink.w + HOB_W) / 2) return "The sink and the hob overlap.";
    }
    return null;
  },
  build(v, ctx): Built {
    const L = v.num("Length");
    const D = v.num("Depth");
    const P = Math.max(0, v.num("Plinth"));
    const H = v.num("BaseHeight");
    const style = v.text("Handles");
    const handleless = style === "Handleless";
    const island = islandOn(v);
    const tall = v.text("Layout") === TALL_UNITS;
    const wall = wallOn(v);
    const yF = island ? -D / 2 : -D; // the fronts' outer face
    const yB = island ? D / 2 : 0; // the carcass's back
    const N = Math.max(1, Math.ceil(L / v.num("UnitWidth") - 1e-9));
    const uw = L / N;
    const WB = v.num("WallBottom");
    const WH = v.num("WallHeight");
    const WD = v.num("WallDepth");
    const yWF = -WD;

    const carcass: Face[] = [];
    const doors: Face[] = [];
    const drawers: Face[] = [];
    const handles: Face[] = [];
    const plinth: Face[] = [];

    const front = (out: Face[], xa: number, xb: number, za: number, zb: number, yOuter: number): void => {
      out.push(...box(xa, yOuter, za, xb, yOuter + FRONT, zb));
    };
    /** One door, or two side by side (when `pair`), each with its bar or knob near its opening edge. */
    const doorsAcross = (x0: number, x1: number, z0: number, z1: number, yOuter: number, pair: boolean): void => {
      const zh = z1 - 120;
      if (pair) {
        const xm = (x0 + x1) / 2;
        front(doors, x0 + INSET, xm - INSET, z0, z1, yOuter);
        front(doors, xm + INSET, x1 - INSET, z0, z1, yOuter);
        hardware(handles, style, true, xm - INSET - 40, zh, yOuter);
        hardware(handles, style, true, xm + INSET + 40, zh, yOuter);
      } else {
        front(doors, x0 + INSET, x1 - INSET, z0, z1, yOuter);
        hardware(handles, style, true, x1 - INSET - 40, zh, yOuter);
      }
    };

    // the plinth: recessed 50 mm behind the fronts, under the base carcasses
    if (P > 0) plinth.push(...box(0, yF + PLINTH_SET_BACK, 0, L, yB - PLINTH_SET_BACK, P));

    if (!tall) {
      const z0 = P + INSET;
      const z1 = H - (handleless ? SHADOW : INSET);
      const drawerStyle = v.text("Doors");
      for (let i = 0; i < N; i++) {
        const x0 = i * uw;
        const x1 = (i + 1) * uw;
        const xm = (x0 + x1) / 2;
        carcass.push(...box(x0, yF + FRONT, P, x1, yB, H));
        const isDrawerUnit = drawerStyle === "Drawers" || (drawerStyle === "Mixed" && i % 3 === 2);
        if (isDrawerUnit) {
          // three drawers, equal, 3 mm apart
          const h = (z1 - z0 - 6) / 3;
          for (let k = 0; k < 3; k++) {
            const za = z0 + k * (h + 3);
            const zb = za + h;
            front(drawers, x0 + INSET, x1 - INSET, za, zb, yF);
            hardware(handles, style, false, xm, zb - 45, yF);
          }
        } else {
          doorsAcross(x0, x1, z0, z1, yF, uw > 450);
        }
      }
    }

    if (wall) {
      for (let i = 0; i < N; i++) {
        const x0 = i * uw;
        const x1 = (i + 1) * uw;
        carcass.push(...box(x0, yWF + FRONT, WB, x1, 0, WB + WH));
        doorsAcross(x0, x1, WB + INSET, WB + WH - (handleless ? SHADOW : INSET), yWF, uw > 450);
      }
    }

    if (tall) {
      const zm = (P + TALL_HEIGHT) / 2;
      for (let i = 0; i < N; i++) {
        const x0 = i * uw;
        const x1 = (i + 1) * uw;
        carcass.push(...box(x0, yF + FRONT, P, x1, yB, TALL_HEIGHT));
        // two doors, one above the other
        doorsAcross(x0, x1, P + INSET, zm - INSET, yF, false);
        doorsAcross(x0, x1, zm + INSET, TALL_HEIGHT - (handleless ? SHADOW : INSET), yF, false);
      }
    }

    // the worktop, its upstand, and the sink and hob set in it
    const solids: SolidPart[] = [];
    const worktop: Face[] = [];
    const upstand: Face[] = [];
    const sinkRim: Face[] = [];
    const sinkBowls: Face[] = [];
    const tap: Face[] = [];
    const hob: Face[] = [];
    const rings: Face[] = [];
    const plan: PlanItem[] = [];
    const hasWorktop = worktopOn(v);
    const w = worktopOf(v);
    const TOP = H + v.num("WorktopThk");
    const outline = hasWorktop ? rectRing(w.x0, w.y0, w.x1, w.y1) : rectRing(0, yF, L, yB);
    const yMid = (outline[0].y + outline[2].y) / 2;

    if (hasWorktop) {
      worktop.push(...prism(rectRing(w.x0, w.y0, w.x1, w.y1), H, TOP));
      if (upstandOn(v)) upstand.push(...box(w.x0, -UPSTAND_T, TOP, w.x1, 0, TOP + v.num("Upstand")));
    }

    const sink = SINKS.get(v.text("Sink"));
    if (hasWorktop && sink && sinkOn(v)) {
      const sx = v.num("SinkAt");
      const sy = sinkY(w);
      const outer = rectRing(sx - sink.w / 2, sy - sink.d / 2, sx + sink.w / 2, sy + sink.d / 2);
      const bowls = sink.bowls.map((b) => [sx + b[0], sy + b[1], sx + b[2], sy + b[3]] as const);
      // the rim: a stainless frame 2 mm proud of the worktop, its bowls open through it (built of boxes,
      // since the bowls sit side by side in one band)
      sinkRim.push(...sinkFrame(outer, bowls, TOP, TOP + 2));
      // a dark bowl 1 mm inside each opening, so it reads as a recess
      for (const b of bowls) sinkBowls.push(...box(b[0] + 1, b[1] + 1, TOP, b[2] - 1, b[3] - 1, TOP + 1));
      // the tap stands on the worktop behind the bowls, its spout toward the front
      const tapY = sy + sink.d / 2 + 40;
      tap.push(...roundBar([[sx, tapY, TOP], [sx, tapY, TOP + TAP_H]], 12, 12));
      tap.push(...roundBar([[sx, tapY, TOP + TAP_H], [sx, tapY - 110, TOP + TAP_H]], 9, 12));
      plan.push(planPoly(outer, true, { weight: 0.18 }));
      for (const b of bowls) plan.push(planPoly(rectRing(b[0], b[1], b[2], b[3]), true, { weight: 0.13 }));
      plan.push(planArc(pt(sx, tapY), 12, 0, 360, { weight: 0.18 }));
    }

    if (hasWorktop && hobOn(v)) {
      const hx = v.num("HobAt");
      const hy = sinkY(w);
      hob.push(...prism(rectRing(hx - HOB_W / 2, hy - HOB_D / 2, hx + HOB_W / 2, hy + HOB_D / 2), TOP, TOP + HOB_PLATE));
      const centres: { x: number; y: number; r: number }[] = [
        { x: -140, y: -95, r: HOB_RING_R },
        { x: 140, y: -95, r: HOB_RING_R },
        { x: -140, y: 95, r: HOB_RING_R },
        { x: 140, y: 95, r: HOB_RING_R },
      ];
      if (v.text("Hob") === "5 Ring") centres.push({ x: 0, y: 0, r: HOB_CENTRE_R });
      for (const c of centres) {
        const centre = pt(hx + c.x, hy + c.y);
        rings.push(...cylinder(centre, c.r, TOP + HOB_PLATE, TOP + HOB_PLATE + 1, 24));
        plan.push(planArc(centre, c.r, 0, 360, { weight: 0.13 }));
      }
      plan.push(planPoly(rectRing(hx - HOB_W / 2, hy - HOB_D / 2, hx + HOB_W / 2, hy + HOB_D / 2), true, { weight: 0.18 }));
    }

    // the plan: the outline, unit divisions, and the wall units above the cut as dashes
    plan.push(planPoly(outline, true, hasWorktop ? { weight: 0.25, fill: materialOf(v.text("WorktopMat")).color, opacity: 0.12 } : { weight: 0.25 }));
    for (let i = 1; i < N; i++) {
      const x = i * uw;
      plan.push(planLine(pt(x, outline[0].y), pt(x, outline[2].y), { weight: 0.13 }));
      if (wall) plan.push(planDashes([pt(x, yWF), pt(x, 0)], 3 * ctx.scale, 1.5 * ctx.scale, { weight: 0.13 }));
    }
    if (wall) plan.push(planDashes([pt(0, yWF), pt(L, yWF)], 3 * ctx.scale, 1.5 * ctx.scale, { weight: 0.18 }));
    if (upstandOn(v)) plan.push(planLine(pt(w.x0, -UPSTAND_T), pt(w.x1, -UPSTAND_T), { weight: 0.13 }));
    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText(pt(L / 2, yMid), mark, 2.5 * ctx.scale));

    const add = (role: string, material: string, faces: Face[]): void => {
      if (faces.length) solids.push({ role, material, faces });
    };
    add("Carcass", v.text("CarcassMat"), carcass);
    add("Plinth", v.text("CarcassMat"), plinth);
    add("Door", v.text("FrontMat"), doors);
    add("Drawer Front", v.text("FrontMat"), drawers);
    add("Worktop", v.text("WorktopMat"), worktop);
    add("Upstand", v.text("WorktopMat"), upstand);
    add("Sink", "Stainless Steel", sinkRim);
    add("Sink Bowl", "Aluminium Black", sinkBowls);
    add("Tap", v.text("HandleMat"), tap);
    add("Hob", "Aluminium Black", hob);
    add("Hob Ring", "Steel", rings);
    add("Handle", v.text("HandleMat"), handles);

    const area = hasWorktop ? (w.x1 - w.x0) * (w.y1 - w.y0) : 0;
    return { plan, solids, data: { Units: String(N), WorktopArea: ctx.area(area) } };
  },
};

registerBuilding(kitchen);
