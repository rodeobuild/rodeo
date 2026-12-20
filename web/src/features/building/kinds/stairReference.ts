// A frozen copy of the Stair kind as main had it at 8a81afc33, before its geometry moved to @rodeo.build/building (stairShapes.ts).
// Not registered and not imported by the editor: stair.check.ts builds it beside the kind to check the move changed nothing to the bit.
// Do not edit; it is the reference.
// Stair: a real 3D stair in one of six layouts (straight, straight with a landing, L or U turning
// left or right), with treads, risers, strings (closed or cut, a central spine, or a solid waist),
// handrails up each flight to a newel at the landing's back edge, level along the landing and round each turn at newels,
// glass, bars or spindles, and a plan drawn the way an architect draws one (cut at a height, the part
// above dashed, a break line, an arrow up). Its origin is the middle of the foot of the first riser;
// the first flight runs along +x and y is across it, left of travel being +y. A "Right" turn is the
// "Left" one mirrored in y. The geometry is built unmirrored and mirrored once when it is put in place.

import type { Pt } from "@rodeo.build/vwx";
import { bool, choice, info, integer, length, material, text, type BuildingKind, type Values } from "../kind.ts";
import { bar, mirroredY, planArrow, planDashes, planPoly, planText, prism, rectRing, slopedPrism, type Built, type Face, type PlanItem, type SolidPart } from "../kit.ts";

type Ctx = Parameters<BuildingKind["build"]>[1];
/** A 3D point: x, y and z in millimetres, unmirrored. */
type P3 = [number, number, number];

/** A flight's frame: its origin and its direction of travel `d`, with `n` the left of `d`. Local (s, u) is (along, left). */
interface Frame {
  readonly o: Pt;
  readonly d: Pt;
  readonly n: Pt;
}
/** One flight: global risers first..last, the local along-position of each riser's back, and the floor it starts on. */
interface Flight {
  readonly frame: Frame;
  readonly first: number;
  readonly last: number;
  readonly back: readonly number[];
  readonly base: number;
}
/** A piece of a handrail: a run up a flight (along-positions sa..sb at side offset u) or a level run across the landing. */
interface Seg {
  readonly a: P3;
  readonly b: P3;
  readonly flight?: { readonly f: Flight; readonly sa: number; readonly sb: number; readonly u: number };
}
/** A newel standing at a plan point, from `base` up to its rails' tops. */
interface Newel {
  readonly p: Pt;
  readonly base: number;
  readonly tag: string;
}
/** One rail side: its runs (each a continuous rail, cut where it stops or steps to another height) and its newels. */
interface Side {
  readonly runs: readonly (readonly Seg[])[];
  readonly newels: readonly Newel[];
  readonly label: "left" | "right";
  readonly on: boolean;
}
/** How close (mm, plan) a rail's end must be to a newel's centre to meet it. */
const AT_NEWEL = 15;

/** What a built stair holds, for its checks: rails and newels (unmirrored), the landing, bays and string ends. */
export interface StairLayout {
  /** Each rail run: its points, and for each point the flight it lies on (an index into flights), or -1 on the landing. */
  readonly rails: readonly { readonly side: "left" | "right"; readonly pts: readonly P3[]; readonly flight: readonly number[] }[];
  readonly flights: readonly { readonly o: Pt; readonly d: Pt; readonly first: number; readonly back0: number }[];
  readonly riser: number;
  readonly going: number;
  readonly nosing: number;
  readonly newels: readonly { readonly tag: string; readonly p: P3 }[];
  readonly landingZ: number | null;
  readonly landing: { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number } | null;
  readonly bays: number;
  readonly glassPanels: number;
  readonly stringEnds: readonly { readonly flight: number; readonly end: "landing" | "floor"; readonly z: number }[];
  readonly spindleSpacing: number;
}

const FRAME0: Frame = { o: { x: 0, y: 0 }, d: { x: 1, y: 0 }, n: { x: 0, y: 1 } };
const SPINDLE = 20;
const EDGE = 30;
const POST = 90;
/** A closed string's top edge stands this far above the nosing line. */
const SO = 20;
const GLASS = 10;
const GLASS_GAP = 50;

/** Local (s, u, z) faces put into the world by a flight's frame (a rotation, so faces keep facing out). */
function toWorld(faces: readonly Face[], f: Frame): Face[] {
  return faces.map((face) => {
    const out: number[] = [];
    for (let i = 0; i < face.length; i += 3) {
      const [s, u] = [face[i], face[i + 1]];
      out.push(f.o.x + f.d.x * s + f.n.x * u, f.o.y + f.d.y * s + f.n.y * u, face[i + 2]);
    }
    return out;
  });
}

/** A ring's corners, turned counter-clockwise if they run clockwise. */
function ccw(ring: Pt[]): Pt[] {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area < 0 ? [...ring].reverse() : ring;
}

const warn = (v: Values): string | null => (v.num("Width") < 400 ? "A stair's Width can't be under 400 mm." : v.num("Height") < 300 ? "A stair's Height can't be under 300 mm." : v.num("Going") < 100 ? "A stair's Going can't be under 100 mm." : null);

export const stair: BuildingKind = {
  name: "Rodeo Stair",
  label: "Stair",
  blurb: "A stair in plan and 3D: straight, with a landing, or turning",
  place: "point",
  fields: [
    choice("Config", "Configuration", "Straight", ["Straight", "Straight with Landing", "L Left", "L Right", "U Left", "U Right"]),
    length("Height", "Height", 2700),
    length("Width", "Width", 900),
    length("RiserMax", "Maximum Riser", 190),
    length("Going", "Going", 250),
    length("Nosing", "Nosing", 25),
    length("TreadThk", "Tread Thickness", 40),
    length("RiserThk", "Riser Thickness", 20),
    bool("OpenRisers", "Open Risers", false),
    integer("LandingAfter", "Risers Before Landing", 0, { when: (v) => v.text("Config") !== "Straight" }),
    length("LandingDepth", "Landing Depth", 0, { when: (v) => v.text("Config") !== "Straight" }),
    length("FlightGap", "Gap Between Flights", 100, { when: (v) => v.text("Config").startsWith("U") }),
    choice("Structure", "Structure", "Closed Strings", ["Closed Strings", "Cut Strings", "Central Spine", "Concrete"]),
    length("StringThk", "String Thickness", 32, { when: (v) => v.text("Structure") !== "Concrete" && v.text("Structure") !== "Central Spine" }),
    length("StringDepth", "String Depth", 275, { when: (v) => v.text("Structure") !== "Concrete" }),
    length("WaistThk", "Waist Thickness", 150, { when: (v) => v.text("Structure") === "Concrete" }),
    bool("RailLeft", "Left Handrail", true, { group: "Handrails" }),
    bool("RailRight", "Right Handrail", true, { group: "Handrails" }),
    length("RailHeight", "Handrail Height", 900, { group: "Handrails" }),
    length("RailSize", "Handrail Size", 45, { group: "Handrails" }),
    choice("Infill", "Infill", "Spindles", ["Spindles", "Glass", "Horizontal Bars", "None"], { group: "Handrails" }),
    length("SpindleGap", "Spindle Gap", 99, { group: "Handrails", when: (v) => v.text("Infill") === "Spindles" }),
    length("NewelSize", "Newel Size", 90, { group: "Handrails" }),
    material("TreadMat", "Tread Material", "Oak", { group: "Materials" }),
    material("RiserMat", "Riser Material", "Painted Timber White", { group: "Materials" }),
    material("StringMat", "String Material", "Painted Timber White", { group: "Materials" }),
    material("RailMat", "Handrail Material", "Oak", { group: "Materials" }),
    material("InfillMat", "Infill Material", "Painted Timber White", { group: "Materials" }),
    length("CutHeight", "Cut Height", 1200, { group: "Plan" }),
    bool("ShowArrow", "Show Arrow", true, { group: "Plan" }),
    bool("ShowNumbers", "Show Riser Numbers", false, { group: "Plan" }),
    text("Mark", "Mark"),
    info("Risers", "Risers", { group: "Sizes" }),
    info("RiserHeight", "Riser Height", { group: "Sizes" }),
    info("Treads", "Treads", { group: "Sizes" }),
    info("Pitch", "Pitch", { group: "Sizes" }),
    info("TwoRG", "2R + G", { group: "Sizes" }),
    info("TotalRun", "Total Run", { group: "Sizes" }),
    info("Rule", "Rule", { group: "Sizes" }),
  ],
  problem: warn,
  build(v, ctx): Built {
    return layoutOf(v, ctx).built;
  },
};

/** The layout the checks read: the same geometry the stair is built from. */
export function stairLayout(v: Values, ctx: Ctx): StairLayout {
  return layoutOf(v, ctx).layout;
}

function layoutOf(v: Values, ctx: Ctx): { built: Built; layout: StairLayout } {
  const W = v.num("Width"), H = v.num("Height"), G = v.num("Going"), N = v.num("Nosing");
  const TT = v.num("TreadThk"), RT = v.num("RiserThk"), S = v.num("StringThk"), SD = v.num("StringDepth");
  const RH = v.num("RailHeight"), RS = v.num("RailSize"), NS = v.num("NewelSize"), CUT = v.num("CutHeight");
  const n = Math.max(1, Math.ceil(H / v.num("RiserMax")));
  const r = H / n;
  const config = v.text("Config"), structure = v.text("Structure"), infill = v.text("Infill");
  const landing = config !== "Straight" && n >= 2;
  const isU = config.startsWith("U");
  const isL = config.startsWith("L");
  const SG = config.endsWith("Right") ? -1 : 1;
  const m = landing ? Math.min(n - 1, Math.max(1, v.num("LandingAfter") > 0 ? Math.round(v.num("LandingAfter")) : Math.floor(n / 2))) : n;
  const D = config.startsWith("L") || isU ? Math.max(v.num("LandingDepth") || W, W) : v.num("LandingDepth") || W;
  const FG = v.num("FlightGap");
  const tL = (m - 1) * G;
  const closed = structure === "Closed Strings";
  const cut = structure === "Cut Strings";
  const spine = structure === "Central Spine";
  const concrete = structure === "Concrete";
  const strung = closed || cut;
  const open = v.bool("OpenRisers") || cut;
  // an L's landing runs out to the upper flight's first riser: the flight starts on that line, clear of the corner newel
  const yMax = isU && landing ? (3 * W) / 2 + FG : isL && landing ? W / 2 - RS / 2 + NS / 2 : W / 2;
  /** The rails sit this far in from the side of the stair, on the flights and the landing. */
  const uR = W / 2 - EDGE;
  /** A turning stair's rails run half a rail in from the side, so the landing's guard sits on its edge line and the flight's rail meets it without a step. */
  const uT = landing ? W / 2 - RS / 2 : uR;
  /** Closed strings house the treads and risers between them; the rest run the full width. */
  const treadHalf = closed ? W / 2 - S : W / 2;
  const riserHalf = closed ? W / 2 - S : W / 2;
  /** Height of the landing's handrail (rail centre) when there is a landing. */
  const zl = m * r + RH;

  // flights
  const flights: Flight[] = [{ frame: FRAME0, first: 1, last: m, back: Array.from({ length: m }, (_, i) => i * G), base: 0 }];
  if (landing) {
    const count = n - m;
    let frame: Frame;
    let back: number[];
    if (isL) {
      // the upper flight starts just past the landing's far edge line, clear of the corner newel (its centre EDGE in from the edge, half NewelSize wide)
      frame = { o: { x: tL + D - W / 2, y: yMax }, d: { x: 0, y: 1 }, n: { x: -1, y: 0 } };
      back = Array.from({ length: count }, (_, i) => i * G);
    } else if (isU) {
      frame = { o: { x: tL + N, y: W + FG }, d: { x: -1, y: 0 }, n: { x: 0, y: -1 } };
      back = Array.from({ length: count }, (_, i) => N + i * G);
    } else {
      frame = FRAME0;
      // the upper flight's first riser stands on the landing's far edge, so its first tread starts there too
      back = Array.from({ length: count }, (_, i) => (m + i) * G + (D - G) + N);
    }
    flights.push({ frame, first: m + 1, last: n, back, base: m * r });
  }
  const F1 = flights[0];
  const F2 = flights[1];
  const last = flights[flights.length - 1];

  const pitchOf = (f: Flight, s: number): number => f.first * r + (r * (s - f.back[0] - G - N)) / G;
  /** The along-position where a flight's pitch line reaches height z. */
  const sAtZ = (f: Flight, z: number): number => f.back[0] + G + N + ((z - f.first * r) * G) / r;
  /** The along-position where a flight's rail reaches the upper floor (or its last riser, if that is further). */
  const topS = (f: Flight): number => Math.max(f.back[f.back.length - 1], sAtZ(f, H));
  const pt = (f: Flight, s: number, u: number, z: number): P3 => [f.frame.o.x + f.frame.d.x * s + f.frame.n.x * u, f.frame.o.y + f.frame.d.y * s + f.frame.n.y * u, z];
  const fseg = (f: Flight, sa: number, sb: number, u: number): Seg => ({ a: pt(f, sa, u, pitchOf(f, sa) + RH), b: pt(f, sb, u, pitchOf(f, sb) + RH), flight: { f, sa, sb, u } });
  const lseg = (a: P3, b: P3): Seg => ({ a, b });

  /**
   * The rail of one side (u = uS; the left side, uS > 0, is the inner side of a turn), in the unmirrored frame.
   * A flight's rail ends at a newel on the landing's back edge at its own height: a flight rail is measured above
   * its pitch line, so it cannot also be at the landing's height there. The landing's rail is level at landing +
   * RailHeight and starts at that newel, so no rail runs over the landing below guard height and none doubles back.
   */
  const railOf = (uS: number): { runs: Seg[][]; newels: Newel[] } => {
    const inner = uS > 0;
    const flat = landing ? m * r - TT : 0;
    const bottom: Newel = { p: { x: 0, y: uS }, base: 0, tag: "end" };
    if (!landing) {
      const run = [fseg(F1, F1.back[0], topS(F1), uS)];
      return { runs: [run], newels: [bottom, { p: planOf(run[0].b), base: H - 250, tag: "end" }] };
    }
    const s2 = sAtZ(F2, m * r);
    const J2 = pt(F2, s2, uS, zl);
    const up = fseg(F2, s2, topS(F2), uS);
    const top: Newel = { p: planOf(up.b), base: H - 250, tag: "end" };
    const at = (p: P3, tag: string): Newel => ({ p: planOf(p), base: flat, tag });
    if (config === "Straight with Landing") {
      // the back newel sits a rail's depth in from the landing's back edge, the far one where the upper flight starts
      const sJ = tL + EDGE;
      const run1 = [fseg(F1, F1.back[0], sJ, uS)];
      // the far newel stands on the landing, half its width in from the edge, so it clears the upper flight's first riser
      const P: P3 = pt(F1, tL + D + N - NS / 2, uS, zl);
      const run2 = [lseg(pt(F1, sJ, uS, zl), P), lseg(P, J2), up];
      return { runs: [run1, run2], newels: [bottom, at(run1[0].b, "landing"), at(P, "landing"), top] };
    }
    if (isL) {
      // both rails of an L turn at the back of the landing: the inner one at the inner corner, where the upper flight's inner rail starts
      /** The inner corner: where the upper flight's inner rail line (u = uT, from its frame origin) crosses the lower flight's rail. */
      const xC = tL + D - W / 2 - uT;
      if (inner) {
        // the corner newel stands on the flight's rail end; the upper flight's rail runs level from it to where that flight rises
        const run1 = [fseg(F1, F1.back[0], xC, uS)];
        const P: P3 = [xC, pt(F1, xC, uS, zl)[1], zl];
        return { runs: [run1, [lseg(P, J2), up]], newels: [bottom, at(P, "inner corner"), top] };
      }
      // the outer rail runs along the landing's far edge line (half a rail in), turns back onto the upper flight's outer rail, with a newel at each corner
      const xE = tL + D + N - RS / 2;
      const A = pt(F1, xC, uS, zl), O1: P3 = [xE, A[1], zl], O2: P3 = [xE, yMax - NS / 2, zl], C: P3 = [J2[0], yMax - NS / 2, zl];
      const run1 = [fseg(F1, F1.back[0], xC, uS)];
      return { runs: [run1, [lseg(A, O1), lseg(O1, O2), lseg(O2, C), lseg(C, J2), up]], newels: [bottom, at(run1[0].b, "outer back"), at(O1, "outer corner"), at(O2, "outer corner"), top] };
    }
    if (inner) {
      // the well of a U: each flight's inner rail ends at its own newel, and nothing crosses the landing's walking area
      const sJ = tL + NS / 2;
      const run1 = [fseg(F1, F1.back[0], sJ, uS)];
      const P = pt(F2, N - NS / 2, uS, zl);
      return { runs: [run1, [lseg(P, J2), up]], newels: [bottom, at(run1[0].b, "inner back"), at(P, "inner far"), top] };
    }
    // the outer rail goes round the landing's far edge with a newel at each corner, and back to its own newel at the back
    const sJ = tL + EDGE;
    const run1 = [fseg(F1, F1.back[0], sJ, uS)];
    // the guard runs on the landing's far edge line (half a rail in) and the side edges' rail lines, with a newel at each corner
    const xE = tL + D + N - RS / 2;
    const A = pt(F1, sJ, uS, zl), O1: P3 = [xE, A[1], zl], O2: P3 = [xE, J2[1], zl];
    return { runs: [run1, [lseg(A, O1), lseg(O1, O2), lseg(O2, J2), up]], newels: [bottom, at(run1[0].b, "outer back"), at(O1, "outer corner"), at(O2, "outer corner"), top] };
  };

  const sides: Side[] = [];
  {
    const l = railOf(uT);
    sides.push({ runs: l.runs, newels: l.newels, label: "left", on: v.bool("RailLeft") });
    const rr = railOf(-uT);
    sides.push({ runs: rr.runs, newels: rr.newels, label: "right", on: v.bool("RailRight") });
  }
  /** The plan point of a 3D point. */
  function planOf(p: P3): Pt {
    return { x: p[0], y: p[1] };
  }
  /** Whether a plan point stands at a newel. */
  const newelAt = (nw: readonly Newel[], p: Pt): Newel | undefined => nw.find((q) => Math.hypot(q.p.x - p.x, q.p.y - p.y) <= AT_NEWEL);
  /** A newel's top: the highest rail end that meets it, plus half the rail, so the newel stands above its rails. */
  const newelTop = (sd: Side, nw: Newel): number => {
    let top = -Infinity;
    for (const run of sd.runs) for (const g of run) for (const q of [g.a, g.b]) if (Math.hypot(q[0] - nw.p.x, q[1] - nw.p.y) <= AT_NEWEL) top = Math.max(top, q[2]);
    if (!Number.isFinite(top)) throw new Error("a newel stands where no rail meets it");
    return top;
  };

  const solids = new Map<string, SolidPart>();
  const put = (role: string, material: string, faces: readonly Face[]): void => {
    if (!faces.length) return;
    const mirrored = SG < 0 ? mirroredY(faces) : [...faces];
    const key = `${role}|${material}`;
    const cur = solids.get(key);
    if (cur) cur.faces.push(...mirrored);
    else solids.set(key, { role, material, faces: mirrored });
  };
  const plan: PlanItem[] = [];
  const outline = (ring: Pt[], solid: boolean): PlanItem[] => (solid ? [planPoly(ring, true, { weight: 0.18 })] : [planDashes([...ring, ring[0]], 60, 40, { weight: 0.13 })]);
  /** Plan point (mirrored like the drawing), from a flight's local (s, u). */
  const at = (f: Frame, s: number, u: number): Pt => ({ x: f.o.x + f.d.x * s + f.n.x * u, y: SG * (f.o.y + f.d.y * s + f.n.y * u) });

  // treads and risers
  for (const f of flights) {
    for (let k = f.first; k <= f.last; k++) {
      const s = f.back[k - f.first];
      const isLanding = landing && k === m;
      if (k < n && !isLanding) {
        put("Tread", v.text("TreadMat"), toWorld(prism(rectRing(s, -treadHalf, s + G + N, treadHalf), k * r - TT, k * r), f.frame));
        const ring = [at(f.frame, s, -W / 2), at(f.frame, s + G + N, -W / 2), at(f.frame, s + G + N, W / 2), at(f.frame, s, W / 2)];
        plan.push(...outline(ring, k * r <= CUT));
        if (v.bool("ShowNumbers")) plan.push(planText(at(f.frame, s + G / 2, 0), String(k), 2.5 * ctx.scale));
      }
      const kept = !open || k === 1 || (landing && (k === m || k === m + 1)) || k === n;
      if (k === n) put("Riser", v.text("RiserMat"), toWorld(prism(rectRing(s, -riserHalf, s + RT, riserHalf), (n - 1) * r, H), f.frame));
      else if (kept) put("Riser", v.text("RiserMat"), toWorld(prism(rectRing(s, -riserHalf, s + RT, riserHalf), (k - 1) * r, k * r - TT), f.frame));
    }
  }
  if (landing) {
    put("Landing", v.text("TreadMat"), prism(rectRing(tL, -W / 2, tL + D + N, yMax), m * r - TT, m * r));
    const ring = [at(FRAME0, tL, -W / 2), at(FRAME0, tL + D + N, -W / 2), at(FRAME0, tL + D + N, yMax), at(FRAME0, tL, yMax)];
    plan.push(...outline(ring, m * r <= CUT));
  }

  // structure
  /** A closed string: its top edge SO above the nosing line, its bottom SD below the top, flat at the floor. */
  const closedBody = (f: Flight, sA: number, sB: number, u0: number, u1: number): Face[] => {
    const top = (p: Pt): number => pitchOf(f, p.x) + SO;
    const sF = Math.min(sB, Math.max(sA, sAtZ(f, f.base + SD - SO)));
    const out: Face[] = [];
    if (sF > sA) out.push(...slopedPrism(rectRing(sA, u0, sF, u1), () => f.base, top));
    if (sB > sF) out.push(...slopedPrism(rectRing(sF, u0, sB, u1), (p) => top(p) - SD, top));
    return out;
  };
  /** A cut string: a sawtooth top, one step per tread (flat under the tread, its riser back at the next step), and a bottom edge that runs parallel to the pitch line SD - 2 x TreadThk below it. The treads sit on its teeth, so the board comes out lighter than a closed string SD deep. */
  const cutBlocks = (f: Flight, sA: number, sB: number, u0: number, u1: number): Face[] => {
    const out: Face[] = [];
    for (let j = f.first; j < f.last; j++) {
      const idx = j - f.first;
      const s0 = Math.max(sA, f.back[idx]), s1 = Math.min(sB, f.back[idx] + G);
      if (s1 <= s0) continue;
      const topZ = j * r - TT;
      out.push(...slopedPrism(rectRing(s0, u0, s1, u1), (p) => Math.max(f.base, pitchOf(f, p.x) - SD + 2 * TT), () => topZ));
    }
    return out;
  };
  /** The old solid waist and spine (flat ends, top under the treads). */
  const sideFaces = (f: Flight, u0: number, u1: number, depth: number): Face[] => {
    const b0 = f.back[0];
    const s1 = f.back[f.back.length - 1] + RT;
    const s0 = b0 + G + N + ((f.base + TT - f.first * r) * G) / r;
    const sF = b0 + G + N + ((f.base + TT + depth - f.first * r) * G) / r;
    const top = (p: Pt): number => pitchOf(f, p.x) - TT;
    const faces: Face[] = [];
    if (s1 <= s0) return faces;
    const flatEnd = Math.min(sF, s1);
    if (flatEnd > s0) faces.push(...slopedPrism(rectRing(s0, u0, flatEnd, u1), () => f.base, top));
    if (sF < s1) faces.push(...slopedPrism(rectRing(Math.max(sF, s0), u0, s1, u1), (p) => top(p) - depth, top));
    return faces;
  };

  /** The underside of a string's body at along-position s: where its end block starts. */
  const endBottom = (f: Flight, s: number): number => Math.max(f.base, pitchOf(f, s) - SD + (closed ? SO : 2 * TT));
  const outerEdge = cut ? W / 2 - N : W / 2;
  for (const f of flights) {
    if (strung) {
      const sA = f.back[0];
      const endsOnLanding = landing && f === F1;
      const sB = endsOnLanding ? tL : f.back[f.back.length - 1];
      for (const sg of [1, -1]) {
        const inner = outerEdge - S;
        const u0 = sg > 0 ? inner : -outerEdge;
        const u1 = sg > 0 ? outerEdge : -inner;
        const body = closed ? closedBody(f, sA, sB, u0, u1) : cutBlocks(f, sA, sB, u0, u1);
        put("String", v.text("StringMat"), toWorld(body, f.frame));
        // the end block: plumb at the face of the top riser, up to the landing or the upper floor
        // the end block starts where the string's own body is at that riser, so it never runs down to the floor
        if (endsOnLanding) put("String", v.text("StringMat"), toWorld(prism(rectRing(tL, u0, tL + RT, u1), endBottom(f, tL), m * r), f.frame));
        else if (f === last) put("String", v.text("StringMat"), toWorld(prism(rectRing(sB, u0, sB + RT, u1), endBottom(f, sB), H), f.frame));
      }
    } else if (spine) {
      put("String", v.text("StringMat"), toWorld(sideFaces(f, -S / 2, S / 2, SD), f.frame));
    } else {
      put("Waist", "Concrete", toWorld(sideFaces(f, -W / 2, W / 2, v.num("WaistThk")), f.frame));
    }
    if (strung) {
      const inner = outerEdge - S;
      plan.push(planPoly([at(f.frame, f.back[0], inner), at(f.frame, f.back[f.back.length - 1] + G, inner)], false, { weight: 0.18 }));
    }
  }

  // the landing's frame: a trimmer under each free edge, and posts to the floor under an L or U landing's corners
  const Lx0 = tL, Lx1 = tL + D + N, Ly0 = -W / 2, Ly1 = yMax;
  const deckBottom = m * r - TT;
  if (landing && !concrete) {
    const band = (ring: Pt[]): void => put("Landing Frame", v.text("StringMat"), prism(ccw(ring), deckBottom - SD, deckBottom));
    band(rectRing(Lx0, Ly0, Lx1, Ly0 + S));
    if (!isL) band(rectRing(Lx0, Ly1 - S, Lx1, Ly1));
    if (isL || isU) band(rectRing(Lx1 - S, Ly0, Lx1, Ly1));
    if (isL || isU) {
      const corners: [number, number, number, number][] = [[Lx0, Ly0, 1, 1], [Lx1, Ly0, -1, 1], [Lx1, Ly1, -1, -1], [Lx0, Ly1, 1, -1]];
      for (const [cx, cy, sx, sy] of corners) {
        const px = cx + sx * (POST / 2), py = cy + sy * (POST / 2);
        put("Landing Frame", v.text("StringMat"), prism(rectRing(px - POST / 2, py - POST / 2, px + POST / 2, py + POST / 2), 0, deckBottom));
      }
    }
  }

  // handrails, newels, infill, and their plan
  const newelsOut: { tag: string; p: P3 }[] = [];
  const rails: { side: "left" | "right"; pts: P3[]; flight: number[] }[] = [];
  /** The flight a rail point lies on: the one of the segment that leads to it (-1 on the landing). */
  const flightOf = (segs: readonly Seg[], k: number): number => {
    const g = k > 0 ? segs[k - 1] : segs[0];
    return g.flight ? flights.indexOf(g.flight.f) : -1;
  };
  let bays = 0;
  let glassPanels = 0;
  let spindleSpacing = 0;
  for (const sd of sides) {
    if (!sd.on) continue;
    const runs = sd.runs.map((run) => ({ segs: run, verts: [run[0].a, ...run.map((g) => g.b)] }));
    for (const rn of runs) {
      rails.push({ side: sd.label, pts: rn.verts, flight: rn.verts.map((_, k) => flightOf(rn.segs, k)) });
      put("Handrail", v.text("RailMat"), bar(rn.verts, RS, RS));
      plan.push(planPoly(rn.verts.map((p) => ({ x: p[0], y: SG * p[1] })), false, { weight: 0.13 }));
    }
    const glassBays = new Set<string>();
    for (const nw of sd.newels) {
      const top = newelTop(sd, nw);
      put("Newel", v.text("RailMat"), prism(rectRing(nw.p.x - NS / 2, nw.p.y - NS / 2, nw.p.x + NS / 2, nw.p.y + NS / 2), nw.base, top + RS / 2));
      newelsOut.push({ tag: nw.tag, p: [nw.p.x, nw.p.y, top] });
    }
    const uSide = sd.label === "left" ? uT : -uT;
    const sg = Math.sign(uSide);
    runs.forEach((rn, ri) => {
      // the vertices of a run that stand at a newel; a bay runs between two of them
      const atV = rn.verts.map((p) => newelAt(sd.newels, planOf(p)) !== undefined);
      bays += Math.max(0, atV.filter(Boolean).length - 1);
      // a bay's glass is one panel however many runs cross it
      const bayOf = (j: number): string => `${ri}:${atV.slice(0, j + 1).filter(Boolean).length}`;
      rn.segs.forEach((seg, j) => {
      // a bay stops half a newel short of each newel it meets; on a turning stair, half a spindle more, so a spindle at its end clears the newel's face
      const cl = landing ? SPINDLE / 2 : 0;
      const tA = atV[j] ? NS / 2 + cl : 0;
      const tB = atV[j + 1] ? NS / 2 + cl : 0;
      if (seg.flight) {
        const { f, sa, sb, u } = seg.flight;
        const a = sa + tA, b = sb - tB;
        if (b <= a) return;
        if (infill === "Glass") {
          const bottom = (p: Pt): number => pitchOf(f, p.x) + GLASS_GAP;
          const top = (p: Pt): number => pitchOf(f, p.x) + RH - RS / 2 - GLASS_GAP;
          put("Glass", "Glass", toWorld(slopedPrism(rectRing(a, u - GLASS / 2, b, u + GLASS / 2), bottom, top), f.frame));
          glassBays.add(bayOf(j));
        } else if (infill === "Horizontal Bars") {
          for (const fr of [0.3, 0.6]) put("Infill Bar", v.text("InfillMat"), bar([pt(f, a, u, pitchOf(f, a) + RH * fr), pt(f, b, u, pitchOf(f, b) + RH * fr)], SPINDLE, SPINDLE));
        } else if (infill === "Spindles" && closed) {
          const len = b - a;
          const count = Math.ceil(len / v.num("SpindleGap")) + 1;
          spindleSpacing = Math.max(spindleSpacing, len / (count - 1));
          // past the top riser the rail runs on over the upper floor: its spindles stand on that floor
          const runOn = f === last ? f.back[f.back.length - 1] + RT : Infinity;
          for (let k = 0; k < count; k++) {
            const s = a + (len * k) / (count - 1);
            const uc = sg * (W / 2 - S / 2);
            const base = s > runOn ? H : pitchOf(f, s) + SO, top = pitchOf(f, s) + RH - RS / 2;
            put("Spindle", v.text("InfillMat"), toWorld(prism(rectRing(s - SPINDLE / 2, uc - SPINDLE / 2, s + SPINDLE / 2, uc + SPINDLE / 2), base, top), f.frame));
          }
        } else if (infill === "Spindles") {
          // two per tread (one on each rail side), standing on the tread
          for (let j = f.first; j < f.last; j++) {
            const sc = f.back[j - f.first] + (G + N) / 2;
            if (sc < a || sc > b) continue;
            const base = j * r, top = pitchOf(f, sc) + RH - RS / 2;
            put("Spindle", v.text("InfillMat"), toWorld(prism(rectRing(sc - SPINDLE / 2, u - SPINDLE / 2, sc + SPINDLE / 2, u + SPINDLE / 2), base, top), f.frame));
          }
          // the head run-on: spindles stand on the upper floor (z = Height) up to the rail
          if (f === last) {
            const from = Math.max(a, f.back[f.back.length - 1] + RT);
            const len2 = b - from;
            if (len2 > 0) {
              const count2 = Math.ceil(len2 / v.num("SpindleGap")) + 1;
              for (let k = 0; k < count2; k++) {
                const s = from + (len2 * k) / (count2 - 1);
                put("Spindle", v.text("InfillMat"), toWorld(prism(rectRing(s - SPINDLE / 2, u - SPINDLE / 2, s + SPINDLE / 2, u + SPINDLE / 2), H, pitchOf(f, s) + RH - RS / 2), f.frame));
              }
            }
          }
        }
        return;
      }
      // a level run across the landing
      const A = seg.a, B = seg.b;
      const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
      if (len <= tA + tB) return;
      const e = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
      const a0 = [A[0] + e[0] * tA, A[1] + e[1] * tA] as const;
      const b0 = [B[0] - e[0] * tB, B[1] - e[1] * tB] as const;
      const lenT = len - tA - tB;
      if (infill === "Glass") {
        const nrm = [-e[1] * (GLASS / 2), e[0] * (GLASS / 2)];
        const ring: Pt[] = [
          { x: a0[0] + nrm[0], y: a0[1] + nrm[1] },
          { x: b0[0] + nrm[0], y: b0[1] + nrm[1] },
          { x: b0[0] - nrm[0], y: b0[1] - nrm[1] },
          { x: a0[0] - nrm[0], y: a0[1] - nrm[1] },
        ];
        put("Glass", "Glass", prism(ccw(ring), m * r + GLASS_GAP, zl - RS / 2 - GLASS_GAP));
        glassBays.add(bayOf(j));
      } else if (infill === "Horizontal Bars") {
        for (const fr of [0.3, 0.6]) put("Infill Bar", v.text("InfillMat"), bar([[a0[0], a0[1], m * r + RH * fr], [b0[0], b0[1], m * r + RH * fr]], SPINDLE, SPINDLE));
      } else if (infill === "Spindles") {
        const count = Math.ceil(lenT / v.num("SpindleGap")) + 1;
        spindleSpacing = Math.max(spindleSpacing, lenT / (count - 1));
        for (let k = 0; k < count; k++) {
          const x = a0[0] + ((b0[0] - a0[0]) * k) / (count - 1), y = a0[1] + ((b0[1] - a0[1]) * k) / (count - 1);
          // a spindle stands on the landing's top only: past its edge the link runs over a flight's treads, which are higher, so it has no spindle there
          if (landing && (x < Lx0 + SPINDLE / 2 || x > Lx1 - SPINDLE / 2 || y < Ly0 + SPINDLE / 2 || y > Ly1 - SPINDLE / 2)) continue;
          put("Spindle", v.text("InfillMat"), prism(rectRing(x - SPINDLE / 2, y - SPINDLE / 2, x + SPINDLE / 2, y + SPINDLE / 2), m * r, zl - RS / 2));
        }
      }
      });
    });
    glassPanels += glassBays.size;
  }

  // the plan: the cut, the break line, the arrow, the mark
  const kc = Array.from({ length: n - 1 }, (_, i) => i + 1).find((k) => k * r > CUT);
  if (kc !== undefined && kc > 1) {
    const f = flights.find((x) => kc >= x.first && kc <= x.last);
    if (f) {
      const sb = f.back[kc - f.first];
      const zig = Array.from({ length: 7 }, (_, i) => at(f.frame, sb + (i % 2 === 0 ? -40 : 40), -W / 2 + (W * i) / 6));
      plan.push(planPoly(zig, false, { weight: 0.18 }));
    }
  }
  if (v.bool("ShowArrow")) {
    const endS = last.back[last.back.length - 1];
    const C = tL + D / 2;
    const pts: Pt[] = [at(FRAME0, 0, 0)];
    if (landing && isL) pts.push(at(FRAME0, C, 0), at(F2.frame, 0, 0));
    else if (landing && isU) pts.push(at(FRAME0, C, 0), at(F2.frame, D / 2, 0));
    pts.push(at(last.frame, endS, 0));
    plan.push(planPoly(pts, false, { weight: 0.18 }), ...planArrow(pts[pts.length - 2], pts[pts.length - 1], 150).slice(1));
    plan.push(planText(at(FRAME0, -250, 0), "UP", 2.5 * ctx.scale));
  }
  const mark = v.text("Mark").trim();
  if (mark) plan.push(planText(at(FRAME0, -250, -W / 2 - 200), mark, 2.5 * ctx.scale));

  // what the settings come to
  const pitch = (Math.atan2(r, G) * 180) / Math.PI;
  const twoRG = 2 * r + G;
  const issues: string[] = [];
  if (r > 220) issues.push("a riser over 220 mm");
  if (G < 220) issues.push("a going under 220 mm");
  if (pitch > 42) issues.push("a pitch over 42°");
  if (twoRG < 550 || twoRG > 700) issues.push("2R + G outside 550 to 700 mm");
  const run = landing ? (n - 2) * G + D : (n - 1) * G;

  const stringEnds: { flight: number; end: "landing" | "floor"; z: number }[] = [];
  if (strung) {
    for (let k = 0; k < 2; k++) {
      if (landing) stringEnds.push({ flight: 1, end: "landing", z: m * r });
      stringEnds.push({ flight: flights.length, end: "floor", z: H });
    }
  }

  return {
    built: {
      plan,
      solids: [...solids.values()],
      data: {
        Risers: String(n),
        RiserHeight: ctx.len(r),
        Treads: String(n - 1),
        Pitch: `${pitch.toFixed(1)}°`,
        TwoRG: ctx.len(twoRG),
        TotalRun: ctx.len(run),
        Rule: issues.length ? `Doesn't meet the usual house rules: ${issues.join(", ")}.` : "Meets the usual house rules",
      },
    },
    layout: {
      rails,
      flights: flights.map((fl) => ({ o: fl.frame.o, d: fl.frame.d, first: fl.first, back0: fl.back[0] })),
      riser: r,
      going: G,
      nosing: N,
      newels: newelsOut,
      landingZ: landing ? m * r : null,
      landing: landing ? { x0: Lx0, x1: Lx1, y0: Ly0, y1: Ly1 } : null,
      bays,
      glassPanels,
      stringEnds,
      spindleSpacing,
    },
  };
}

