// A chimney's geometry from plain numbers and labels: the stack (one to four flues, its front recess for a fireplace), its cap
// (corbelled courses, a flat slab or none), the clay pots on the flues, the lead-coloured flashing where a roof meets it, and
// the fireplace's hearth; the plan (the stack's outline, each flue, the recess and hearth dashed). The editor's chimney kind
// (features/building/kinds/chimney.ts) reads its Values, sets the volume and the problems, and sets the mark's words.
// building.wasm's op 3801 (rust/src/chimney.rs) gives the same values to the bit, one call per redraw, and the TypeScript
// below is what runs when the module is not in use or hands the chimney over.
//
// The origin is the centre of the stack at its foot; the stack runs along x (its width) and y (its depth), and z up.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { box, circleRing, planDashes, planPoly, planText, pt, prism, rectRing, slopedPrism, type Face, type PlanItem, type SolidPart } from "./kit.ts";
import { wasm } from "./wasm.ts";

export const CHIMNEY_CAPS = ["Corbelled", "Flat Slab", "None"] as const;
export const CHIMNEY_POTS = ["Round", "Square", "None"] as const;
/** the roles of the parts, in the order the module numbers them */
export const CHIMNEY_ROLES = ["Stack", "Lintel", "Corbel", "Slab", "Pot", "Flashing", "Hearth"] as const;

const CORBEL = "Corbelled";
const FLAT = "Flat Slab";
const NONE = "None";
const ROUND = "Round";
const TOP_HOLLOW = 600; // the top of the stack, hollow down each flue
const COURSE = 75; // a corbelled course, and the flat slab, high
const CORBEL_OUT = 40; // each course steps out this far
const SLAB_OUT = 50;
const POT_OUT_FOOT = 125; // a pot's outside, half its width, at the foot and at the top
const POT_OUT_TOP = 100;
const POT_WALL = 20;
const POT_SIDES = 16;
const RECESS = 350; // the fireplace opening, into the front
const HEARTH = { w: 1100, d: 450, t: 100 };
const LINTEL = 100;
const FLASH_HIGH = 150;
const FLASH_PROUD = 3;
/** the labels of the materials the module numbers 2 to 4 (0 the stack's, 1 the cap's) */
const POT_MAT = "Terracotta Tile";
const FLASH_MAT = "Zinc";
const HEARTH_MAT = "Stone";

/** The settings the geometry reads. The opening sizes are 0 without a fireplace, the roof's pitch and height are read only with flashing. */
export interface ChimneyInput {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  readonly bottom: number;
  /** the flues, from 1 */
  readonly flues: number;
  readonly flueSize: number;
  /** "Corbelled", "Flat Slab" or "None" */
  readonly cap: string;
  /** "Round", "Square" or "None" */
  readonly pots: string;
  readonly potHeight: number;
  readonly flashing: boolean;
  readonly roofPitch: number;
  readonly roofAt: number;
  readonly fireplace: boolean;
  readonly openingWidth: number;
  readonly openingHeight: number;
  /** the stack's material label, and its tint (the outline's fill), the cap's material label */
  readonly material: string;
  readonly tint: string;
  readonly capMat: string;
  readonly mark: string;
  readonly scale: number;
}

export interface ChimneyGeometry {
  readonly plan: PlanItem[];
  readonly solids: SolidPart[];
}

/** A part as the geometry builds it: its role code, its material code (0 the stack's, 1 the cap's, 2 terracotta, 3 zinc, 4 stone) and its faces. */
interface Part {
  readonly role: number;
  readonly mat: number;
  readonly faces: Face[];
}

/** The centres of the flues, side by side along x, each in its own bay of the stack's width. */
function flueCentres(W: number, flues: number): Pt[] {
  const pitch = W / flues;
  return Array.from({ length: flues }, (_, i) => pt(-W / 2 + pitch * (i + 0.5), 0));
}

/** The stack's outline in plan, with the fireplace's recess (of width `ow`) cut into its front when it has one. */
function stackOutline(W: number, D: number, recess: number | null): Pt[] {
  if (recess === null) return rectRing(-W / 2, -D / 2, W / 2, D / 2);
  const hw = recess / 2;
  return [pt(-W / 2, -D / 2), pt(-hw, -D / 2), pt(-hw, -D / 2 + RECESS), pt(hw, -D / 2 + RECESS), pt(hw, -D / 2), pt(W / 2, -D / 2), pt(W / 2, D / 2), pt(-W / 2, D / 2)];
}

/** A flue's square opening. */
const flueRing = (c: Pt, size: number): Pt[] => rectRing(c.x - size / 2, c.y - size / 2, c.x + size / 2, c.y + size / 2);

/** A pot's ring at a level: round (16 sides) or square, `half` out from its centre. */
const potRing = (c: Pt, round: boolean, half: number): Pt[] => (round ? circleRing(c, half, POT_SIDES) : rectRing(c.x - half, c.y - half, c.x + half, c.y + half));

/**
 * A pot: a hollow tapering tube from z0 up to z1, outside POT_OUT_FOOT at the foot and POT_OUT_TOP at the top, POT_WALL thick,
 * open at both ends. Its walls and its two annular ends, faces out.
 */
function potFaces(c: Pt, round: boolean, z0: number, z1: number): Face[] {
  const o0 = potRing(c, round, POT_OUT_FOOT);
  const o1 = potRing(c, round, POT_OUT_TOP);
  const i0 = potRing(c, round, POT_OUT_FOOT - POT_WALL);
  const i1 = potRing(c, round, POT_OUT_TOP - POT_WALL);
  const n = o0.length;
  const f = (p: Pt, z: number): number[] => [p.x, p.y, z];
  const faces: Face[] = [];
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n;
    faces.push([...f(o0[k], z0), ...f(o0[m], z0), ...f(o1[m], z1), ...f(o1[k], z1)]); // outside
    faces.push([...f(i0[m], z0), ...f(i0[k], z0), ...f(i1[k], z1), ...f(i1[m], z1)]); // bore, facing in
    faces.push([...f(o1[k], z1), ...f(o1[m], z1), ...f(i1[m], z1), ...f(i1[k], z1)]); // top end
    faces.push([...f(o0[k], z0), ...f(i0[k], z0), ...f(i0[m], z0), ...f(o0[m], z0)]); // foot end
  }
  return faces;
}

const outlineInk = (tint: string) => ({ weight: 0.35, fill: tint, opacity: 0.2 });
const HOLE_INK = { weight: 0.18 };
const DASH_INK = { weight: 0.13 };

/** The parts and the plan (without the mark's words), built in TypeScript. */
function partsTs(i: ChimneyInput): { parts: Part[]; plan: PlanItem[] } {
  const W = i.width;
  const D = i.depth;
  const H = i.height;
  const B = i.bottom;
  const fs = i.flueSize;
  const flues = Math.max(1, Math.round(i.flues));
  const fire = i.fireplace;
  const ow = fire ? i.openingWidth : 0;
  const oh = fire ? i.openingHeight : 0;
  const cap = i.cap;
  const round = i.pots === ROUND;
  const parts: Part[] = [];
  const part = (role: number, mat: number, faces: Face[]): void => {
    if (faces.length) parts.push({ role, mat, faces });
  };
  const centres = flueCentres(W, flues);
  const holes = centres.map((c) => flueRing(c, fs));
  const full = rectRing(-W / 2, -D / 2, W / 2, D / 2);
  const outline = stackOutline(W, D, fire ? ow : null);
  const topAt = B + H;
  const hollowAt = topAt - TOP_HOLLOW;

  // the body: the front recess (if any) up to the opening's head, a lintel over it, then the full stack
  if (fire) {
    part(0, 0, prism(outline, B, B + oh));
    part(1, 0, prism(full, B + oh, B + oh + LINTEL));
    part(0, 0, prism(full, B + oh + LINTEL, hollowAt));
  } else {
    part(0, 0, prism(full, B, hollowAt));
  }
  // the top, hollow down each flue; under a flat slab it stops short of the slab
  const tubeTop = cap === FLAT ? topAt - COURSE : topAt;
  part(0, 0, prism(full, hollowAt, tubeTop, holes));

  // the cap
  if (cap === CORBEL) {
    const c1 = CORBEL_OUT;
    const c2 = 2 * CORBEL_OUT;
    part(2, 1, [
      ...prism(rectRing(-W / 2 - c1, -D / 2 - c1, W / 2 + c1, D / 2 + c1), topAt - 2 * COURSE, topAt - COURSE, [full]),
      ...prism(rectRing(-W / 2 - c2, -D / 2 - c2, W / 2 + c2, D / 2 + c2), topAt - COURSE, topAt, [full]),
    ]);
  } else if (cap === FLAT) {
    part(3, 1, prism(rectRing(-W / 2 - SLAB_OUT, -D / 2 - SLAB_OUT, W / 2 + SLAB_OUT, D / 2 + SLAB_OUT), topAt - COURSE, topAt, holes));
  }

  // the pots, one to each flue, standing on the cap
  if (i.pots !== NONE) {
    for (const c of centres) part(4, 2, potFaces(c, round, topAt, topAt + i.potHeight));
  }

  // lead flashing: four plates proud of the faces, following a roof that slopes along x and meets the stack
  if (i.flashing) {
    const slope = Math.tan((i.roofPitch * Math.PI) / 180);
    const roofAt = (x: number): number => B + i.roofAt + slope * x;
    const up = (p: Pt): number => roofAt(p.x);
    const top = (p: Pt): number => roofAt(p.x) + FLASH_HIGH;
    const pr = FLASH_PROUD;
    const plates = [
      rectRing(-W / 2 - pr, -D / 2 - pr, W / 2 + pr, -D / 2),
      rectRing(-W / 2 - pr, D / 2, W / 2 + pr, D / 2 + pr),
      rectRing(-W / 2 - pr, -D / 2, -W / 2, D / 2),
      rectRing(W / 2, -D / 2, W / 2 + pr, D / 2),
    ];
    part(5, 3, plates.flatMap((r) => slopedPrism(r, up, top)));
  }

  // the fireplace's hearth, a stone slab in front of the opening
  if (fire) part(6, 4, box(-HEARTH.w / 2, -D / 2 - HEARTH.d, B, HEARTH.w / 2, -D / 2, B + HEARTH.t));

  // the plan: the stack's outline cut heavy, each flue as an inner square, the hearth and opening light
  const plan: PlanItem[] = [];
  plan.push(planPoly(outline, true, outlineInk(i.tint)));
  for (const h of holes) plan.push(planPoly(h, true, HOLE_INK));
  if (fire) {
    const hw = ow / 2;
    plan.push(planDashes([pt(-hw, -D / 2 + RECESS), pt(hw, -D / 2 + RECESS)], 3 * i.scale, 1.5 * i.scale, DASH_INK));
    const hr = rectRing(-HEARTH.w / 2, -D / 2 - HEARTH.d, HEARTH.w / 2, -D / 2);
    plan.push(planDashes([...hr, hr[0]], 3 * i.scale, 1.5 * i.scale, DASH_INK));
  }
  return { parts, plan };
}

/** The chimney's solids and plan with the mark's words, from its parts and plan and the material labels. */
function finish(i: ChimneyInput, parts: readonly Part[], plan: PlanItem[]): ChimneyGeometry {
  const mats = [i.material, i.capMat, POT_MAT, FLASH_MAT, HEARTH_MAT];
  const solids: SolidPart[] = parts.map((p) => ({ role: CHIMNEY_ROLES[p.role], material: mats[p.mat], faces: p.faces }));
  const items = [...plan];
  const mark = i.mark.trim();
  if (mark) items.push(textOf(i, mark));
  return { plan: items, solids };
}

function textOf(i: ChimneyInput, mark: string): PlanItem {
  return planText(pt(i.width / 2 + 2.5 * i.scale, 0), mark, 2.5 * i.scale, { align: "left" });
}

/** The chimney's geometry, built in TypeScript. The module (op 3801) gives the same values to the bit. */
export function chimneyGeometryTs(i: ChimneyInput): ChimneyGeometry {
  const { parts, plan } = partsTs(i);
  return finish(i, parts, plan);
}

/** The numbers the module reads (the cap and the pots as codes, the flashing and the fireplace as 1 or 0, the scale last). */
export function chimneyNumbers(i: ChimneyInput): Float64Array {
  const cap = i.cap === CORBEL ? 0 : i.cap === FLAT ? 1 : 2;
  const pots = i.pots === NONE ? 2 : i.pots === ROUND ? 0 : 1;
  const fire = i.fireplace;
  return Float64Array.from([
    i.width,
    i.depth,
    i.height,
    i.bottom,
    Math.max(1, Math.round(i.flues)),
    i.flueSize,
    cap,
    pots,
    i.potHeight,
    i.flashing ? 1 : 0,
    i.roofPitch,
    i.roofAt,
    fire ? 1 : 0,
    fire ? i.openingWidth : 0,
    fire ? i.openingHeight : 0,
    i.scale,
  ]);
}

/** The module's answer (op 3801), as the wire gives it. */
interface WireChimney {
  readonly parts: ArrayLike<number>;
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  readonly plan: readonly WirePlanOp[];
}
/** a plan item the module gives: 1 the outline, 2 a flue's hole, 3 a dashed run with its gaps hidden */
interface WirePlanOp {
  readonly op: number;
  readonly pts: ArrayLike<number>;
  readonly hidden?: ArrayLike<number>;
}

/** The chimney's geometry from the module's answer. */
function chimneyFromWire(w: WireChimney, i: ChimneyInput): ChimneyGeometry {
  const coords = Float64Array.from(w.coords);
  const lens = Float64Array.from(w.faceLens);
  const parts: Part[] = [];
  let face = 0;
  let at = 0;
  for (let k = 0; k < w.parts.length; k += 3) {
    const faces: Face[] = [];
    for (let j = 0; j < w.parts[k + 2]; j++) {
      const len = lens[face++];
      faces.push(Array.from(coords.subarray(at, at + len)));
      at += len;
    }
    parts.push({ role: w.parts[k], mat: w.parts[k + 1], faces });
  }
  const plan: PlanItem[] = w.plan.map((o) => {
    const a = Float64Array.from(o.pts);
    const points: Pt[] = [];
    for (let k = 0; k < a.length; k += 2) points.push({ x: a[k], y: a[k + 1] });
    if (o.op === 1) return planPoly(points, true, outlineInk(i.tint));
    if (o.op === 2) return planPoly(points, true, HOLE_INK);
    // a dashed run: planDashes' item, its hidden gaps as the module gives them
    return { shape: { kind: "polyline", points, closed: false, hidden: Array.from(Float64Array.from(o.hidden!)) }, weight: DASH_INK.weight, fill: null };
  });
  return finish(i, parts, plan);
}

/** A chimney's geometry: building.wasm's op 3801 when it is in use, else (or when it hands the chimney over) chimneyGeometryTs. */
export function chimneyGeometry(i: ChimneyInput): ChimneyGeometry {
  if (!wasm.inUse()) return chimneyGeometryTs(i);
  const out = wasm.call(3801, [chimneyNumbers(i)]);
  if (out === NO_WASM) return chimneyGeometryTs(i);
  return chimneyFromWire(out as WireChimney, i);
}

/** The module's chimney, strictly: throws where the module would hand the chimney to the TypeScript (for the check). */
export function chimneyGeometryWasm(i: ChimneyInput): ChimneyGeometry {
  return chimneyFromWire(wasm.strict(3801, [chimneyNumbers(i)]) as WireChimney, i);
}
