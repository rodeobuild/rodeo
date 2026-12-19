// A spiral stair's solids and plan from its worked-out numbers: the column, the wedge treads (and the top landing), the riser plates
// (when the risers are closed), the helical handrail, and the spindles (or the brackets when there are none), with the plan of the
// steps, the outer edge, the arrow up the walking line, and the stair mirrored in x for Clockwise. The editor's spiral stair kind
// (features/building/kinds/spiralStair.ts) reads its Values, works out the numbers, sets the materials and the info.
// building.wasm's op 2901 (rust/src/spiral_stair.rs, module 29) builds a whole stair in one call; the TypeScript below is what runs
// when the module is not in use or hands the stair over.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { arcPoints, circleRing, cylinder, mirroredY, planDashes, planLine, planPoly, prism, pt, rectRing, roundBar, type Face, type P3, type PlanItem } from "./kit.ts";
import { wasm } from "./wasm.ts";

/** degrees each tread runs on past the next one's front edge */
export const SPIRAL_OVERLAP = 3;
/** a stair of more than this many risers is refused (by both bodies: the module hands it over) */
export const SPIRAL_MAX_RISERS = 1000;
export const SPIRAL_RISERS_REFUSAL = `A spiral stair has at most ${SPIRAL_MAX_RISERS} risers.`;

/** The stair's worked-out numbers (mm and degrees), the switches, and the plan scale. */
export interface SpiralInput {
  /** the outer radius, the column's radius, the height, the number of risers, the riser height, the tread angle */
  readonly R: number;
  readonly colR: number;
  readonly H: number;
  readonly n: number;
  readonly rh: number;
  readonly TA: number;
  /** the rail height above the treads, the spindles' and rail's centre radius, the top of the step where the rail goes level */
  readonly RR: number;
  readonly RS: number;
  readonly aN: number;
  readonly turnEnd: number;
  /** the walking line's radius */
  readonly rw: number;
  readonly landing: boolean;
  readonly clockwise: boolean;
  readonly openRisers: boolean;
  readonly treadThk: number;
  /** spindles per tread (a whole number, 0 or more) */
  readonly spindles: number;
  readonly spindleSize: number;
  readonly railSize: number;
  readonly cutHeight: number;
  readonly showArrow: boolean;
  readonly scale: number;
}

/** A part's role, as the editor names it: a tread (and the landing) of treadMat, the riser plates too, the rail and its spindles or brackets of railMat. */
export type SpiralPart = "Column" | "Tread" | "Landing" | "Riser" | "Handrail" | "Spindle" | "Bracket";

/** The solids, in the order the editor adds them, and the plan. */
export interface SpiralGeometry {
  readonly parts: { readonly part: SpiralPart; readonly faces: Face[] }[];
  readonly plan: PlanItem[];
  /** where the "UP" text sits, when the arrow is drawn */
  readonly upAt: Pt | null;
}

/** The part codes the module returns, in the same order as the TypeScript's SpiralPart names. */
const PART_NAMES: readonly SpiralPart[] = ["Column", "Tread", "Landing", "Riser", "Handrail", "Spindle", "Bracket"];

/** The solids and plan of a spiral stair in TypeScript (the body building.wasm's op 2901 ports). */
export function spiralStairGeometryTs(i: SpiralInput): SpiralGeometry {
  if (i.n > SPIRAL_MAX_RISERS) throw new Error(SPIRAL_RISERS_REFUSAL);
  const at =(r: number, deg: number): Pt => {
    const t = (deg * Math.PI) / 180;
    return { x: r * Math.cos(t), y: r * Math.sin(t) };
  };
  const railZ = (deg: number): number => (deg >= i.aN ? i.H + i.RR : i.rh * (deg / i.TA + 1) + i.RR);
  const topOf = (k: number): number => k * i.rh;
  const sector = (a0: number, a1: number): Pt[] => [
    ...arcPoints({ x: 0, y: 0 }, i.R, a0, a1, Math.max(4, Math.ceil((a1 - a0) / 5))),
    at(i.colR, a1),
    at(i.colR, a0),
  ];
  const radialBar = (deg: number, r0: number, r1: number, thick: number, z0: number, z1: number): Face[] => {
    const u = at(1, deg);
    const s = { x: -u.y, y: u.x };
    const h = thick / 2;
    const p = (r: number, o: number): Pt => ({ x: u.x * r + s.x * o, y: u.y * r + s.y * o });
    return prism([p(r0, h), p(r1, h), p(r1, -h), p(r0, -h)], z0, z1);
  };
  const plate = (deg: number, z0: number, z1: number): Face[] => radialBar(deg, i.colR, i.R, 6, z0, z1);
  const wedges = i.landing ? i.n - 1 : i.n;
  const railR = i.railSize / 2;

  // ---- solids, counter-clockwise; mirrored at the end for Clockwise ----
  const parts: { part: SpiralPart; faces: Face[] }[] = [];
  parts.push({ part: "Column", faces: cylinder({ x: 0, y: 0 }, i.colR, 0, i.H + i.RR, 24) });
  for (let k = 1; k <= wedges; k++) {
    const a0 = (k - 1) * i.TA;
    parts.push({ part: "Tread", faces: prism(sector(a0, a0 + i.TA + SPIRAL_OVERLAP), topOf(k) - i.treadThk, topOf(k)) });
  }
  if (i.landing) parts.push({ part: "Landing", faces: prism(sector(i.aN, i.aN + 90), i.H - i.treadThk, i.H) });
  if (!i.openRisers) {
    const faces: Face[] = [];
    for (let k = 1; k <= i.n; k++) {
      const z0 = (k - 1) * i.rh;
      const z1 = topOf(k) - i.treadThk;
      if (z1 > z0) faces.push(...plate((k - 1) * i.TA, z0, z1));
    }
    if (faces.length) parts.push({ part: "Riser", faces });
  }
  // the handrail: a helix on the outer edge, sampled every 5 degrees and at the level top
  const steps = Math.max(2, Math.ceil(i.turnEnd / 5));
  const path: P3[] = Array.from({ length: steps + 1 }, (_, k) => {
    const deg = (k / steps) * i.turnEnd;
    const p = at(i.RS, deg);
    return [p.x, p.y, railZ(deg)] as const;
  });
  parts.push({ part: "Handrail", faces: roundBar(path, i.railSize / 2, 10) });
  if (i.spindles > 0) {
    const faces: Face[] = [];
    for (let k = 1; k <= wedges; k++) {
      for (let j = 0; j < i.spindles; j++) {
        const deg = (k - 1) * i.TA + (i.TA * (j + 1)) / (i.spindles + 1);
        const p = at(i.RS, deg);
        const z0 = topOf(k);
        const z1 = railZ(deg);
        if (z1 > z0) faces.push(...prism(rectRing(p.x - i.spindleSize / 2, p.y - i.spindleSize / 2, p.x + i.spindleSize / 2, p.y + i.spindleSize / 2), z0, z1));
      }
    }
    if (faces.length) parts.push({ part: "Spindle", faces });
  } else {
    // with no spindles the handrail is carried on brackets out from the column, one per tread
    const faces: Face[] = [];
    for (let k = 1; k <= wedges; k++) {
      const deg = (k - 1) * i.TA + i.TA / 2;
      const zr = railZ(deg);
      // from the column to the rail's centre: its underside, 30 mm deep, up into the rail
      faces.push(...radialBar(deg, i.colR, i.RS, 30, zr - railR, zr - railR + 30));
    }
    if (faces.length) parts.push({ part: "Bracket", faces });
  }
  const finalParts = i.clockwise ? parts.map((p) => ({ part: p.part, faces: mirroredY(p.faces) })) : parts;

  // ---- plan, in the same counter-clockwise frame, mirrored for Clockwise ----
  const mp = (p: Pt): Pt => (i.clockwise ? { x: p.x, y: -p.y } : p);
  const dashOn = 3 * i.scale;
  const dashOff = 1.5 * i.scale;
  const plan: PlanItem[] = [];
  plan.push(planPoly(circleRing({ x: 0, y: 0 }, i.colR, 24).map(mp), true, { weight: 0.35, fill: "#d6d9dc" }));
  // each step's front edge as a radial line, and its outer edge as an arc, dashed above the cut
  for (let k = 1; k <= i.n; k++) {
    const deg = (k - 1) * i.TA;
    const above = topOf(k) > i.cutHeight;
    const pts = [mp(at(i.colR, deg)), mp(at(i.R, deg))];
    plan.push(above ? planDashes(pts, dashOn, dashOff, { weight: 0.18 }) : planLine(pts[0], pts[1], { weight: 0.18 }));
    const isLanding = k === i.n && i.landing;
    const a1 = isLanding ? i.aN + 90 : deg + i.TA;
    const edge = arcPoints({ x: 0, y: 0 }, i.R, deg, a1, Math.max(4, Math.ceil((a1 - deg) / 3))).map(mp);
    plan.push(above ? planDashes(edge, dashOn, dashOff, { weight: 0.18 }) : planPoly(edge, false, { weight: 0.18 }));
  }
  const endEdge = [mp(at(i.colR, i.turnEnd)), mp(at(i.R, i.turnEnd))];
  plan.push(i.H > i.cutHeight ? planDashes(endEdge, dashOn, dashOff, { weight: 0.18 }) : planLine(endEdge[0], endEdge[1], { weight: 0.18 }));
  // the arrow up the walking line, with UP at its foot
  let upAt: Pt | null = null;
  if (i.showArrow) {
    const s0 = 0.5 * i.TA;
    const s1 = s0 + 2 * i.TA;
    const headLen = 3 * i.scale;
    const headHalf = 1.2 * i.scale;
    const headDeg = (headLen / i.rw) * (180 / Math.PI);
    const shaft = arcPoints({ x: 0, y: 0 }, i.rw, s0, s1 - headDeg, 16).map(mp);
    const tip = mp(at(i.rw, s1));
    const base = at(i.rw, s1 - headDeg);
    const radial = at(1, s1 - headDeg);
    plan.push(planPoly(shaft, false, { weight: 0.25 }));
    plan.push(planPoly([tip, mp({ x: base.x + radial.x * headHalf, y: base.y + radial.y * headHalf }), mp({ x: base.x - radial.x * headHalf, y: base.y - radial.y * headHalf })], true, { pen: "#000000", weight: 0.18, fill: "#000000" }));
    upAt = mp(at(i.rw + 0.25 * i.R, s0));
  }
  return { parts: finalParts, plan, upAt };
}

/** The numbers the module reads (see rust/src/spiral_stair.rs). */
export function spiralStairNumbers(i: SpiralInput): Float64Array {
  return Float64Array.from([
    i.R,
    i.colR,
    i.H,
    i.n,
    i.rh,
    i.TA,
    i.RR,
    i.RS,
    i.aN,
    i.turnEnd,
    i.rw,
    i.landing ? 1 : 0,
    i.clockwise ? 1 : 0,
    i.openRisers ? 1 : 0,
    i.treadThk,
    i.spindles,
    i.spindleSize,
    i.railSize,
    i.cutHeight,
    i.showArrow ? 1 : 0,
    i.scale,
  ]);
}

/** The module's answer (op 2901), as the wire gives it. */
interface WireSpiral {
  readonly partCodes: ArrayLike<number>;
  readonly partCounts: ArrayLike<number>;
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  readonly plan: readonly {
    readonly op: number;
    readonly pts?: ArrayLike<number>;
    readonly closed?: boolean;
    readonly weight?: number;
    readonly fill?: number;
    readonly pen?: boolean;
  }[];
  readonly upAt: ArrayLike<number>;
}

/** The spiral stair's solids and plan from the module's answer. */
function spiralFromWire(w: WireSpiral, i: SpiralInput): SpiralGeometry {
  const coords = Float64Array.from(w.coords);
  const lens = Float64Array.from(w.faceLens);
  const parts: { part: SpiralPart; faces: Face[] }[] = [];
  let face = 0;
  let at = 0;
  for (let k = 0; k < w.partCodes.length; k++) {
    const faces: Face[] = [];
    for (let j = 0; j < w.partCounts[k]; j++) {
      const len = lens[face++];
      faces.push(Array.from(coords.subarray(at, at + len)));
      at += len;
    }
    parts.push({ part: PART_NAMES[w.partCodes[k]], faces });
  }
  const plan: PlanItem[] = [];
  for (const o of w.plan) {
    const p: Pt[] = [];
    if (o.pts) for (let k = 0; k < o.pts.length; k += 2) p.push({ x: o.pts[k], y: o.pts[k + 1] });
    if (o.op === 0) {
      if (o.fill === 1) plan.push(planPoly(p, o.closed!, { pen: "#000000", weight: o.weight!, fill: "#000000" }));
      else if (o.fill === 0) plan.push(planPoly(p, o.closed!, { weight: o.weight!, fill: "#d6d9dc" }));
      else plan.push(planPoly(p, o.closed!, { weight: o.weight! }));
    } else if (o.op === 1) {
      plan.push(planLine(p[0], p[1], { weight: o.weight! }));
    } else {
      plan.push(planDashes(p, 3 * i.scale, 1.5 * i.scale, { weight: o.weight! }));
    }
  }
  return { parts, plan, upAt: w.upAt.length ? pt(w.upAt[0], w.upAt[1]) : null };
}

/** A spiral stair's geometry: building.wasm's op 2901 when it is in use, else (or when it hands the stair over) spiralStairGeometryTs. */
export function spiralStairGeometry(i: SpiralInput): SpiralGeometry {
  const out = wasm.call(2901, [spiralStairNumbers(i)]);
  if (out === NO_WASM) return spiralStairGeometryTs(i);
  return spiralFromWire(out as WireSpiral, i);
}

/** The module's stair, strictly: throws where the module would hand the stair to the TypeScript (for the check). */
export function spiralStairGeometryWasm(i: SpiralInput): SpiralGeometry {
  return spiralFromWire(wasm.strict(2901, [spiralStairNumbers(i)]) as WireSpiral, i);
}
