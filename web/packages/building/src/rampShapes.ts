// A ramp's solids and plan outline from plain numbers: the sloping slab, the landings, the kerbs along both sides, the posts and the
// handrails, and the plan's outline with its landing and kerb lines. The editor's ramp kind (features/building/kinds/ramp.ts) reads
// its Values, sets the materials, and adds the arrow, the texts and the worked-out values. building.wasm's op 3001 (rust/src/ramp.rs,
// module 30) builds a whole ramp in one call; the TypeScript below is what runs when the module is not in use or hands it over.

import { NO_WASM } from "@rodeo.build/format";
import { bar, box, planLine, planPoly, rectRing, slopedPrism, type Face, type P3, type PlanItem } from "./kit.ts";
import { wasm } from "./wasm.ts";

/** The post's size across, mm. */
const POST = 50;

/** The ramp's settings in millimetres: the sloping length, the rise, the width and the slab's thickness, the landings, the kerbs and the rails. */
export interface RampInput {
  readonly length: number;
  readonly rise: number;
  readonly width: number;
  readonly thickness: number;
  readonly solid: boolean;
  readonly landingBottom: number;
  readonly landingTop: number;
  readonly kerb: number;
  readonly kerbWidth: number;
  readonly railLeft: boolean;
  readonly railRight: boolean;
  readonly railHeight: number;
  readonly railSize: number;
  readonly postSpacing: number;
  readonly lowRail: boolean;
}

/** A part's role, as the editor names it: the ramp, a landing, a kerb, the posts, the handrail. */
export type RampPart = "Ramp" | "Landing" | "Kerb" | "Post" | "Handrail";

export interface RampGeometry {
  readonly parts: { readonly part: RampPart; readonly faces: Face[] }[];
  readonly plan: PlanItem[];
}

const PART_NAMES: readonly RampPart[] = ["Ramp", "Landing", "Kerb", "Post", "Handrail"];

/** The ramp's solids and plan outline in TypeScript (the body building.wasm's op 3001 ports). */
export function rampGeometryTs(i: RampInput): RampGeometry {
  const half = i.width / 2;
  const hasKerb = i.kerb > 0;
  const x0 = -i.landingBottom;
  const x1 = i.length + i.landingTop;
  const surf = (x: number): number => (x <= 0 ? 0 : x >= i.length ? i.rise : (i.rise * x) / i.length);

  const parts: { part: RampPart; faces: Face[] }[] = [];
  const slopeRing = rectRing(0, -half, i.length, half);
  const slope = i.solid ? slopedPrism(slopeRing, () => 0, (p) => surf(p.x)) : slopedPrism(slopeRing, (p) => surf(p.x) - i.thickness, (p) => surf(p.x));
  if (slope.length) parts.push({ part: "Ramp", faces: slope });
  // landings: the bottom one sits on the ground, the top one is filled down to it when Solid
  if (i.landingBottom > 0) parts.push({ part: "Landing", faces: box(-i.landingBottom, -half, -i.thickness, 0, half, 0) });
  if (i.landingTop > 0)
    parts.push({
      part: "Landing",
      faces: i.solid ? box(i.length, -half, 0, i.length + i.landingTop, half, i.rise) : box(i.length, -half, i.rise - i.thickness, i.length + i.landingTop, half, i.rise),
    });
  // kerbs: upstands along both sides of the walking surface
  if (hasKerb) {
    const inner = half - i.kerbWidth;
    for (const [a, b] of [
      [inner, half],
      [-half, -inner],
    ] as const) {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const kerbSlope = slopedPrism(rectRing(0, lo, i.length, hi), (p) => surf(p.x), (p) => surf(p.x) + i.kerb);
      if (kerbSlope.length) parts.push({ part: "Kerb", faces: kerbSlope });
      if (i.landingBottom > 0) parts.push({ part: "Kerb", faces: box(-i.landingBottom, lo, 0, 0, hi, i.kerb) });
      if (i.landingTop > 0) parts.push({ part: "Kerb", faces: box(i.length, lo, i.rise, i.length + i.landingTop, hi, i.rise + i.kerb) });
    }
  }
  // handrails on posts, level over the landings and following the slope, at RailHeight above the surface
  const postY = half - (hasKerb ? i.kerbWidth / 2 : 50);
  const base = (x: number): number => surf(x) + (hasKerb ? i.kerb : 0);
  const n = Math.max(1, Math.ceil((x1 - x0) / Math.max(100, i.postSpacing)));
  const xs = Array.from({ length: n + 1 }, (_, k) => x0 + ((x1 - x0) * k) / n);
  const railCentre = (x: number, h: number): number => surf(x) + h - i.railSize / 2;
  const sides: number[] = [];
  if (i.railLeft) sides.push(1);
  if (i.railRight) sides.push(-1);
  const breaks = [x0, 0, i.length, x1].filter((x, k, a) => a.indexOf(x) === k).sort((a, b) => a - b);
  const railPath = (side: number, h: number): P3[] => breaks.map((x) => [x, side * postY, railCentre(x, h)] as const);
  const postFaces: Face[] = [];
  const railFaces: Face[] = [];
  for (const side of sides) {
    railFaces.push(...bar(railPath(side, i.railHeight), i.railSize, i.railSize));
    if (i.lowRail && i.railHeight > 600 + i.railSize) railFaces.push(...bar(railPath(side, 600), i.railSize, i.railSize));
    for (const x of xs) {
      const b = base(x);
      const top = railCentre(x, i.railHeight) + i.railSize / 2;
      if (top > b) postFaces.push(...box(x - POST / 2, side * postY - POST / 2, b, x + POST / 2, side * postY + POST / 2, top));
    }
  }
  if (postFaces.length) parts.push({ part: "Post", faces: postFaces });
  if (railFaces.length) parts.push({ part: "Handrail", faces: railFaces });

  // ---- plan outline: the walking surface, its landings' edges and its kerbs' lines ----
  const half2 = half;
  const plan: PlanItem[] = [];
  plan.push(planPoly([{ x: x0, y: -half2 }, { x: x1, y: -half2 }, { x: x1, y: half2 }, { x: x0, y: half2 }], true, { weight: 0.18 }));
  if (i.landingBottom > 0) plan.push(planLine({ x: 0, y: -half2 }, { x: 0, y: half2 }, { weight: 0.13 }));
  if (i.landingTop > 0) plan.push(planLine({ x: i.length, y: -half2 }, { x: i.length, y: half2 }, { weight: 0.13 }));
  if (hasKerb) {
    const inner = half2 - i.kerbWidth;
    plan.push(planLine({ x: x0, y: inner }, { x: x1, y: inner }, { weight: 0.13 }));
    plan.push(planLine({ x: x0, y: -inner }, { x: x1, y: -inner }, { weight: 0.13 }));
  }
  return { parts, plan };
}

/** The numbers the module reads (see rust/src/ramp.rs). */
export function rampNumbers(i: RampInput): Float64Array {
  return Float64Array.from([
    i.length,
    i.rise,
    i.width,
    i.thickness,
    i.solid ? 1 : 0,
    i.landingBottom,
    i.landingTop,
    i.kerb,
    i.kerbWidth,
    i.railLeft ? 1 : 0,
    i.railRight ? 1 : 0,
    i.railHeight,
    i.railSize,
    i.postSpacing,
    i.lowRail ? 1 : 0,
  ]);
}

/** The module's answer (op 3001), as the wire gives it. */
interface WireRamp {
  readonly partCodes: ArrayLike<number>;
  readonly partCounts: ArrayLike<number>;
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  readonly plan: readonly { readonly op: number; readonly pts?: ArrayLike<number>; readonly closed?: boolean; readonly weight?: number }[];
}

/** The ramp's solids and plan outline from the module's answer. */
function rampFromWire(w: WireRamp): RampGeometry {
  const coords = Float64Array.from(w.coords);
  const lens = Float64Array.from(w.faceLens);
  const parts: { part: RampPart; faces: Face[] }[] = [];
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
    const p: { x: number; y: number }[] = [];
    if (o.pts) for (let k = 0; k < o.pts.length; k += 2) p.push({ x: o.pts[k], y: o.pts[k + 1] });
    if (o.op === 0) plan.push(planPoly(p, o.closed!, { weight: o.weight! }));
    else plan.push(planLine(p[0], p[1], { weight: o.weight! }));
  }
  return { parts, plan };
}

/** A ramp's geometry: building.wasm's op 3001 when it is in use, else (or when it hands the ramp over) rampGeometryTs. */
export function rampGeometry(i: RampInput): RampGeometry {
  const out = wasm.call(3001, [rampNumbers(i)]);
  if (out === NO_WASM) return rampGeometryTs(i);
  return rampFromWire(out as WireRamp);
}

/** The module's ramp, strictly: throws where the module would hand the ramp to the TypeScript (for the check). */
export function rampGeometryWasm(i: RampInput): RampGeometry {
  return rampFromWire(wasm.strict(3001, [rampNumbers(i)]) as WireRamp);
}
