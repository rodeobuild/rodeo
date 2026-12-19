// A run of kitchen units from plain numbers and labels: the carcasses, fronts, handles, plinth, worktop with its upstand,
// the sink and the hob, and the plan. The editor's kitchen kind (features/building/kinds/kitchen.ts) reads its Values, sets the
// info and the problems. building.wasm's op 2501 (rust/src/kitchen.rs, module 25) builds a whole run in one call; the
// TypeScript below is what runs when the module is not in use or hands the run over. The origin is the back left corner of
// the run at the floor; the run goes along +x against the wall (y = 0), and the fronts face -y.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { box, cylinder, planArc, planDashes, planLine, planPoly, planText, prism, pt, rectRing, roundBar, type Face, type P3, type PlanItem, type SolidPart } from "./kit.ts";
import { wasm } from "./wasm.ts";

export const KITCHEN_LAYOUTS = ["Base Units", "Base and Wall Units", "Tall Units", "Island"];
export const KITCHEN_HANDLES = ["Bar", "Knob", "Handleless"];
export const KITCHEN_DOORS = ["Doors", "Drawers", "Mixed"];
export const KITCHEN_SINKS = ["None", "Single Bowl", "Bowl and a Half", "Double Bowl"];
export const KITCHEN_HOBS = ["None", "4 Ring", "5 Ring"];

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
/** a hob's size (mm) */
export const KITCHEN_HOB_W = 580;
export const KITCHEN_HOB_D = 510;
const HOB_PLATE = 5;
const HOB_RING_R = 70;
const HOB_CENTRE_R = 55;

/** A sink's rim size and its bowls, as [x0, y0, x1, y1] about its centre. */
export interface KitchenSink {
  readonly w: number;
  readonly d: number;
  readonly bowls: readonly (readonly [number, number, number, number])[];
}
/** The sinks by their label (the kitchen kind's Sink choices other than None). */
export const KITCHEN_SINK_SIZES: ReadonlyMap<string, KitchenSink> = new Map<string, KitchenSink>([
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

/** The worktop's outline in plan: overhangs at the front and ends, and on all four sides for an island. */
export function kitchenWorktop(length: number, depth: number, overhang: number, island: boolean): { x0: number; y0: number; x1: number; y1: number } {
  const yF = island ? -depth / 2 : -depth;
  const yB = island ? depth / 2 : 0;
  return { x0: -overhang, y0: yF - overhang, x1: length + overhang, y1: yB + (island ? overhang : 0) };
}

/** A run's settings: the labels the kind reads, the numbers, and the colour of the worktop in plan. */
export interface KitchenInput {
  readonly layout: string;
  readonly handles: string;
  readonly doors: string;
  readonly sink: string;
  readonly hob: string;
  readonly length: number;
  readonly depth: number;
  readonly plinth: number;
  readonly baseHeight: number;
  readonly unitWidth: number;
  readonly worktop: boolean;
  readonly worktopThk: number;
  readonly worktopOverhang: number;
  readonly upstand: number;
  readonly sinkAt: number;
  readonly hobAt: number;
  readonly wallHeight: number;
  readonly wallDepth: number;
  readonly wallBottom: number;
  readonly carcassMat: string;
  readonly frontMat: string;
  readonly worktopMat: string;
  readonly handleMat: string;
  /** the worktop material's colour (#rrggbb) for its fill in plan */
  readonly worktopColor: string;
  readonly mark: string;
  readonly scale: number;
}

/** A run's geometry: its parts, its plan, its unit count and worktop area, and the height of its mark. */
export interface KitchenGeometry {
  readonly parts: SolidPart[];
  readonly plan: PlanItem[];
  readonly units: number;
  readonly worktopArea: number;
  /** the y of the mark's text (its x is the middle of the run) */
  readonly markY: number;
}

/** What a run with no unit width is refused with (the module hands such a run over, so the TypeScript says it). */
export const KITCHEN_UNIT_REFUSAL = "A unit is at least 1 mm wide.";
/** The most units a run may have, and what a longer run is refused with. */
export const KITCHEN_MAX_UNITS = 10000;
export const KITCHEN_UNITS_REFUSAL = `A run has at most ${KITCHEN_MAX_UNITS} units.`;

/** The flags the layouts and the worktop turn on, from the settings. */
interface Flags {
  readonly hasBase: boolean;
  readonly wall: boolean;
  readonly island: boolean;
  readonly worktop: boolean;
  readonly upstand: boolean;
  readonly sink: boolean;
  readonly hob: boolean;
}
function flagsOf(i: KitchenInput): Flags {
  const hasBase = i.layout !== KITCHEN_LAYOUTS[2];
  const island = i.layout === KITCHEN_LAYOUTS[3];
  const worktop = hasBase && i.worktop;
  return {
    hasBase,
    wall: i.layout === KITCHEN_LAYOUTS[1],
    island,
    worktop,
    upstand: worktop && !island && i.upstand > 0,
    sink: worktop && KITCHEN_SINK_SIZES.has(i.sink),
    hob: worktop && (i.hob === KITCHEN_HOBS[1] || i.hob === KITCHEN_HOBS[2]),
  };
}

/** A sink's bowls: the frame's outline with the bowls left open, as closed boxes from z0 to z1. */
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

/** A bar, a knob or nothing, standing off a front whose outer face is at `yFront`, centred at (x, z). */
function hardware(out: Face[], style: string, upright: boolean, x: number, z: number, yFront: number): void {
  if (style === KITCHEN_HANDLES[1]) {
    out.push(...roundBar([[x, yFront, z], [x, yFront - KNOB_LEN, z]], KNOB_R, 16));
    return;
  }
  if (style !== KITCHEN_HANDLES[0]) return;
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

/** A run's parts and plan, built in TypeScript. The module (op 2501) gives the same values to the bit. */
export function kitchenGeometryTs(i: KitchenInput): KitchenGeometry {
  // a unit must have a width: with none the run would have infinitely many units (both bodies refuse it)
  if (!(i.unitWidth > 0)) throw new Error(KITCHEN_UNIT_REFUSAL);
  const f = flagsOf(i);
  const L = i.length;
  const D = i.depth;
  const P = Math.max(0, i.plinth);
  const H = i.baseHeight;
  const style = i.handles;
  const handleless = style === KITCHEN_HANDLES[2];
  const yF = f.island ? -D / 2 : -D; // the fronts' outer face
  const yB = f.island ? D / 2 : 0; // the carcass's back
  const N = Math.max(1, Math.ceil(L / i.unitWidth - 1e-9));
  // a run past KITCHEN_MAX_UNITS units would take too long (both bodies refuse it)
  if (!(N <= KITCHEN_MAX_UNITS)) throw new Error(KITCHEN_UNITS_REFUSAL);
  const uw = L / N;
  const WB = i.wallBottom;
  const WH = i.wallHeight;
  const WD = i.wallDepth;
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

  // base units (every layout but tall units; a wall run and an island have base units too)
  if (f.hasBase) {
    const z0 = P + INSET;
    const z1 = H - (handleless ? SHADOW : INSET);
    for (let k = 0; k < N; k++) {
      const x0 = k * uw;
      const x1 = (k + 1) * uw;
      const xm = (x0 + x1) / 2;
      carcass.push(...box(x0, yF + FRONT, P, x1, yB, H));
      const isDrawerUnit = i.doors === KITCHEN_DOORS[1] || (i.doors === KITCHEN_DOORS[2] && k % 3 === 2);
      if (isDrawerUnit) {
        // three drawers, equal, 3 mm apart
        const h = (z1 - z0 - 6) / 3;
        for (let j = 0; j < 3; j++) {
          const za = z0 + j * (h + 3);
          const zb = za + h;
          front(drawers, x0 + INSET, x1 - INSET, za, zb, yF);
          hardware(handles, style, false, xm, zb - 45, yF);
        }
      } else {
        doorsAcross(x0, x1, z0, z1, yF, uw > 450);
      }
    }
  }

  if (f.wall) {
    for (let k = 0; k < N; k++) {
      const x0 = k * uw;
      const x1 = (k + 1) * uw;
      carcass.push(...box(x0, yWF + FRONT, WB, x1, 0, WB + WH));
      doorsAcross(x0, x1, WB + INSET, WB + WH - (handleless ? SHADOW : INSET), yWF, uw > 450);
    }
  }

  if (i.layout === KITCHEN_LAYOUTS[2]) {
    const zm = (P + TALL_HEIGHT) / 2;
    for (let k = 0; k < N; k++) {
      const x0 = k * uw;
      const x1 = (k + 1) * uw;
      carcass.push(...box(x0, yF + FRONT, P, x1, yB, TALL_HEIGHT));
      // two doors, one above the other
      doorsAcross(x0, x1, P + INSET, zm - INSET, yF, false);
      doorsAcross(x0, x1, zm + INSET, TALL_HEIGHT - (handleless ? SHADOW : INSET), yF, false);
    }
  }

  // the worktop, its upstand, and the sink and hob set in it
  const worktop: Face[] = [];
  const upstand: Face[] = [];
  const sinkRim: Face[] = [];
  const sinkBowls: Face[] = [];
  const tap: Face[] = [];
  const hob: Face[] = [];
  const rings: Face[] = [];
  const plan: PlanItem[] = [];
  const w = kitchenWorktop(L, D, i.worktopOverhang, f.island);
  const TOP = H + i.worktopThk;
  const outline = f.worktop ? rectRing(w.x0, w.y0, w.x1, w.y1) : rectRing(0, yF, L, yB);
  const yMid = (outline[0].y + outline[2].y) / 2;

  if (f.worktop) {
    worktop.push(...prism(rectRing(w.x0, w.y0, w.x1, w.y1), H, TOP));
    if (f.upstand) upstand.push(...box(w.x0, -UPSTAND_T, TOP, w.x1, 0, TOP + i.upstand));
  }

  const sink = KITCHEN_SINK_SIZES.get(i.sink);
  if (f.sink && sink) {
    const sx = i.sinkAt;
    const sy = (w.y0 + w.y1) / 2;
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

  if (f.hob) {
    const hx = i.hobAt;
    const hy = (w.y0 + w.y1) / 2;
    hob.push(...prism(rectRing(hx - KITCHEN_HOB_W / 2, hy - KITCHEN_HOB_D / 2, hx + KITCHEN_HOB_W / 2, hy + KITCHEN_HOB_D / 2), TOP, TOP + HOB_PLATE));
    const centres: { x: number; y: number; r: number }[] = [
      { x: -140, y: -95, r: HOB_RING_R },
      { x: 140, y: -95, r: HOB_RING_R },
      { x: -140, y: 95, r: HOB_RING_R },
      { x: 140, y: 95, r: HOB_RING_R },
    ];
    if (i.hob === KITCHEN_HOBS[2]) centres.push({ x: 0, y: 0, r: HOB_CENTRE_R });
    for (const c of centres) {
      const centre = pt(hx + c.x, hy + c.y);
      rings.push(...cylinder(centre, c.r, TOP + HOB_PLATE, TOP + HOB_PLATE + 1, 24));
      plan.push(planArc(centre, c.r, 0, 360, { weight: 0.13 }));
    }
    plan.push(planPoly(rectRing(hx - KITCHEN_HOB_W / 2, hy - KITCHEN_HOB_D / 2, hx + KITCHEN_HOB_W / 2, hy + KITCHEN_HOB_D / 2), true, { weight: 0.18 }));
  }

  // the plan: the outline, unit divisions, and the wall units above the cut as dashes
  plan.push(planPoly(outline, true, f.worktop ? { weight: 0.25, fill: i.worktopColor, opacity: 0.12 } : { weight: 0.25 }));
  for (let k = 1; k < N; k++) {
    const x = k * uw;
    plan.push(planLine(pt(x, outline[0].y), pt(x, outline[2].y), { weight: 0.13 }));
    if (f.wall) plan.push(planDashes([pt(x, yWF), pt(x, 0)], 3 * i.scale, 1.5 * i.scale, { weight: 0.13 }));
  }
  if (f.wall) plan.push(planDashes([pt(0, yWF), pt(L, yWF)], 3 * i.scale, 1.5 * i.scale, { weight: 0.18 }));
  if (f.upstand) plan.push(planLine(pt(w.x0, -UPSTAND_T), pt(w.x1, -UPSTAND_T), { weight: 0.13 }));
  const mark = i.mark.trim();
  if (mark) plan.push(planText(pt(L / 2, yMid), mark, 2.5 * i.scale));

  const solids: SolidPart[] = [];
  const add = (role: string, material: string, faces: Face[]): void => {
    if (faces.length) solids.push({ role, material, faces });
  };
  add("Carcass", i.carcassMat, carcass);
  add("Plinth", i.carcassMat, plinth);
  add("Door", i.frontMat, doors);
  add("Drawer Front", i.frontMat, drawers);
  add("Worktop", i.worktopMat, worktop);
  add("Upstand", i.worktopMat, upstand);
  add("Sink", "Stainless Steel", sinkRim);
  add("Sink Bowl", "Aluminium Black", sinkBowls);
  add("Tap", i.handleMat, tap);
  add("Hob", "Aluminium Black", hob);
  add("Hob Ring", "Steel", rings);
  add("Handle", i.handleMat, handles);

  const area = f.worktop ? (w.x1 - w.x0) * (w.y1 - w.y0) : 0;
  return { parts: solids, plan, units: N, worktopArea: area, markY: yMid };
}

/** The numbers the module reads: the sizes, the choices as indexes into the lists above, and the flags. */
export function kitchenNumbers(i: KitchenInput): Float64Array {
  const index = (list: readonly string[], x: string): number => Math.max(0, list.indexOf(x));
  return Float64Array.from([
    i.length,
    i.depth,
    i.plinth,
    i.baseHeight,
    index(KITCHEN_LAYOUTS, i.layout),
    index(KITCHEN_HANDLES, i.handles),
    index(KITCHEN_DOORS, i.doors),
    i.worktop ? 1 : 0,
    i.worktopThk,
    i.worktopOverhang,
    i.upstand,
    index(KITCHEN_SINKS, i.sink),
    i.sinkAt,
    index(KITCHEN_HOBS, i.hob),
    i.hobAt,
    i.wallHeight,
    i.wallDepth,
    i.wallBottom,
    i.unitWidth,
    i.scale,
  ]);
}

/** The material labels the module's answer numbers: 0 the carcass, 1 the front, 2 the worktop, 3 the handle, then the fixed ones. */
function materialLabels(i: KitchenInput): string[] {
  return [i.carcassMat, i.frontMat, i.worktopMat, i.handleMat, "Stainless Steel", "Aluminium Black", "Steel"];
}

/** The module's answer (op 2501), as the wire gives it. */
interface WireKitchen {
  readonly parts: ArrayLike<number>;
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  readonly plan: readonly {
    readonly op: number;
    readonly pts?: ArrayLike<number>;
    readonly closed?: boolean;
    readonly hidden?: ArrayLike<number>;
    readonly weight?: number;
    readonly fill?: number;
    readonly opacity?: number;
    readonly radius?: number;
  }[];
  readonly units: number;
  readonly worktopArea: number;
  readonly markY: number;
}

/** A run's geometry from the module's answer. */
function kitchenFromWire(w: WireKitchen, i: KitchenInput): KitchenGeometry {
  const mats = materialLabels(i);
  const coords = Float64Array.from(w.coords);
  const lens = Float64Array.from(w.faceLens);
  const roles = ["Carcass", "Plinth", "Door", "Drawer Front", "Worktop", "Upstand", "Sink", "Sink Bowl", "Tap", "Hob", "Hob Ring", "Handle"];
  const parts: SolidPart[] = [];
  let face = 0;
  let at = 0;
  for (let k = 0; k < w.parts.length; k += 3) {
    const faces: Face[] = [];
    for (let j = 0; j < w.parts[k + 2]; j++) {
      const len = lens[face++];
      faces.push(Array.from(coords.subarray(at, at + len)));
      at += len;
    }
    parts.push({ role: roles[w.parts[k]], material: mats[w.parts[k + 1]], faces });
  }
  const plan: PlanItem[] = [];
  for (const o of w.plan) {
    const p: Pt[] = [];
    if (o.pts) for (let k = 0; k < o.pts.length; k += 2) p.push({ x: o.pts[k], y: o.pts[k + 1] });
    if (o.op === 0) {
      const ink = o.fill === undefined || o.fill < 0 ? {} : { fill: i.worktopColor, opacity: o.opacity! };
      plan.push(planPoly(p, o.closed!, { weight: o.weight!, ...ink }));
    } else if (o.op === 1) {
      plan.push(planLine(p[0], p[1], { weight: o.weight! }));
    } else if (o.op === 2) {
      plan.push({ shape: { kind: "polyline", points: p, closed: false, hidden: Array.from(o.hidden!) }, weight: o.weight!, fill: null });
    } else {
      plan.push(planArc(p[0], o.radius!, 0, 360, { weight: o.weight! }));
    }
  }
  if (i.mark.trim()) plan.push(planText(pt(i.length / 2, w.markY), i.mark.trim(), 2.5 * i.scale));
  return { parts, plan, units: w.units, worktopArea: w.worktopArea, markY: w.markY };
}

/** A run's geometry: building.wasm's op 2501 when it is in use, else (or when it hands the run over) kitchenGeometryTs. */
export function kitchenGeometry(i: KitchenInput): KitchenGeometry {
  const out = wasm.call(2501, [kitchenNumbers(i)]);
  if (out === NO_WASM) return kitchenGeometryTs(i);
  return kitchenFromWire(out as WireKitchen, i);
}

/** The module's run, strictly: throws where the module would hand the run to the TypeScript (for the check). */
export function kitchenGeometryWasm(i: KitchenInput): KitchenGeometry {
  return kitchenFromWire(wasm.strict(2501, [kitchenNumbers(i)]) as WireKitchen, i);
}
