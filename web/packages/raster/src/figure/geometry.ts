// A person's outline drawn from code, for designing clothes on: an adult in everyday proportions,
// seven and a half heads tall, as clean lines in head units. x = 0 is the figure's centre line,
// y = 0 the top of the head (y down), the soles at y = 7.5. Each outline is a few key points run
// through a Catmull-Rom curve and sampled densely, and what an arm or the nearer leg covers is left
// out, so the drawing is plain geometry: no image, no copied artwork. Pure (no DOM): the node check
// runs it.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { FigureBody, FigurePose, FigureView } from "./types.ts";

/** A line of the figure: a closed one ends where it starts; a "guide" is drawn dashed. */
export interface FigurePath {
  readonly points: { x: number; y: number }[];
  readonly closed: boolean;
  readonly kind: "line" | "guide";
}

export interface FigureGeometry {
  readonly paths: FigurePath[];
  readonly landmarks: Record<string, { x: number; y: number }>;
}

type P = { x: number; y: number };

/** the sample spacing along a curve, in head units */
const STEP = 0.02;
/** the soles' height: the figure is this many heads tall */
export const SOLE = 7.5;

/**
 * One build seen from the front, its right side (x > 0; the left mirrors it), standing. A limb is its
 * centre line's key points with the half widths out (+x) and in (−x) at each.
 */
interface Build {
  /** the neck's half width, and where it leaves the jaw */
  readonly neck: number;
  readonly jawY: number;
  /** the slope from the neck to the shoulder's tip (the acromion, its last point) */
  readonly trap: readonly P[];
  /** the torso's side from the armpit down to the hip's widest */
  readonly torso: readonly P[];
  readonly bustY: number;
  readonly waist: P;
  readonly hip: P;
  readonly crotchY: number;
  /** shoulder joint, upper arm, elbow, forearm, wrist, palm, fingers, fingertips */
  readonly arm: readonly P[];
  readonly armOut: readonly number[];
  readonly armIn: readonly number[];
  /** hip joint, thigh ×3, knee, below the knee, calf, shin, ankle */
  readonly leg: readonly P[];
  readonly legOut: readonly number[];
  readonly legIn: readonly number[];
  /** the foot's size, times a woman's */
  readonly foot: number;
  /** how much wider the jaw is than a woman's */
  readonly jaw: number;
}

const ARM_ELBOW = 2;
const ARM_WRIST = 4;
const LEG_KNEE = 4;
const LEG_ANKLE = 8;

const BUILDS: Record<FigureBody, Build> = {
  woman: {
    neck: 0.19,
    jawY: 0.86,
    trap: [
      { x: 0.19, y: 1.12 },
      { x: 0.42, y: 1.31 },
      { x: 0.76, y: 1.42 },
    ],
    torso: [
      { x: 0.6, y: 1.88 },
      { x: 0.62, y: 2.08 },
      { x: 0.57, y: 2.45 },
      { x: 0.5, y: 2.75 },
      { x: 0.6, y: 3.15 },
      { x: 0.79, y: 3.6 },
    ],
    bustY: 2.05,
    waist: { x: 0.5, y: 2.75 },
    hip: { x: 0.79, y: 3.6 },
    crotchY: 3.78,
    arm: [
      { x: 0.74, y: 1.6 },
      { x: 0.76, y: 2.2 },
      { x: 0.78, y: 2.78 },
      { x: 0.82, y: 3.1 },
      { x: 0.88, y: 3.68 },
      { x: 0.91, y: 3.95 },
      { x: 0.92, y: 4.25 },
      { x: 0.92, y: 4.42 },
    ],
    armOut: [0.17, 0.165, 0.13, 0.155, 0.1, 0.13, 0.1, 0.07],
    armIn: [0.17, 0.16, 0.13, 0.14, 0.1, 0.13, 0.1, 0.07],
    leg: [
      { x: 0.4, y: 3.55 },
      { x: 0.39, y: 3.9 },
      { x: 0.35, y: 4.5 },
      { x: 0.3, y: 5.1 },
      { x: 0.28, y: 5.45 },
      { x: 0.27, y: 5.75 },
      { x: 0.26, y: 6.05 },
      { x: 0.24, y: 6.6 },
      { x: 0.22, y: 7.05 },
    ],
    legOut: [0.39, 0.4, 0.36, 0.26, 0.21, 0.22, 0.25, 0.2, 0.11],
    legIn: [0.4, 0.36, 0.29, 0.23, 0.2, 0.2, 0.21, 0.15, 0.09],
    foot: 1,
    jaw: 0,
  },
  man: {
    neck: 0.26,
    jawY: 0.88,
    trap: [
      { x: 0.26, y: 1.15 },
      { x: 0.55, y: 1.32 },
      { x: 0.93, y: 1.42 },
    ],
    torso: [
      { x: 0.74, y: 1.95 },
      { x: 0.75, y: 2.15 },
      { x: 0.68, y: 2.55 },
      { x: 0.6, y: 2.9 },
      { x: 0.64, y: 3.25 },
      { x: 0.72, y: 3.62 },
    ],
    bustY: 2.0,
    waist: { x: 0.6, y: 2.9 },
    hip: { x: 0.72, y: 3.62 },
    crotchY: 3.85,
    arm: [
      { x: 0.9, y: 1.62 },
      { x: 0.92, y: 2.2 },
      { x: 0.92, y: 2.85 },
      { x: 0.95, y: 3.15 },
      { x: 0.98, y: 3.75 },
      { x: 1.0, y: 4.0 },
      { x: 1.01, y: 4.3 },
      { x: 1.01, y: 4.5 },
    ],
    armOut: [0.21, 0.2, 0.15, 0.18, 0.12, 0.15, 0.12, 0.08],
    armIn: [0.21, 0.19, 0.15, 0.16, 0.11, 0.15, 0.12, 0.08],
    leg: [
      { x: 0.38, y: 3.6 },
      { x: 0.38, y: 3.95 },
      { x: 0.35, y: 4.55 },
      { x: 0.31, y: 5.15 },
      { x: 0.29, y: 5.45 },
      { x: 0.28, y: 5.75 },
      { x: 0.27, y: 6.05 },
      { x: 0.25, y: 6.6 },
      { x: 0.23, y: 7.05 },
    ],
    legOut: [0.34, 0.38, 0.36, 0.28, 0.24, 0.25, 0.28, 0.22, 0.12],
    legIn: [0.38, 0.36, 0.3, 0.25, 0.22, 0.22, 0.23, 0.17, 0.1],
    foot: 1.1,
    jaw: 0.03,
  },
};

// ---- curves and shapes ----------------------------------------------------------------

/** Sample a Catmull-Rom curve through `pts` (open: ends at the last point; closed: loops back to the first). */
export function curve(pts: readonly P[], closed: boolean): P[] {
  // one call to the module for the whole curve (rust/src/figure.rs, op 1502), for finite points
  if (pts.length >= 2 && pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
    const flat = new Float64Array(pts.length * 2);
    pts.forEach((p, i) => {
      flat[i * 2] = p.x;
      flat[i * 2 + 1] = p.y;
    });
    const out = wasm.call(1502, [flat, closed ? 1 : 0]);
    if (out !== NO_WASM) {
      const f = out as Float64Array;
      const res: P[] = [];
      for (let i = 0; i < f.length; i += 2) res.push({ x: f[i], y: f[i + 1] });
      return res;
    }
  }
  return curveTs(pts, closed);
}

/** curve's TypeScript body. */
export function curveTs(pts: readonly P[], closed: boolean): P[] {
  const n = pts.length;
  if (n < 2) return pts.map((p) => ({ ...p }));
  const at = (i: number): P => (closed ? pts[((i % n) + n) % n] : pts[Math.min(n - 1, Math.max(0, i))]);
  const out: P[] = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const k = Math.max(1, Math.ceil(len / STEP));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push({
        x: 0.5 * (2 * p1.x + (p2.x - p0.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (3 * p1.x - p0.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (p2.y - p0.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (3 * p1.y - p0.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  out.push(closed ? { ...out[0] } : { ...pts[n - 1] });
  return out;
}

/** A half circle from `a` to `b`, turning clockwise on screen (y down): a limb's rounded end. */
function cap(a: P, b: P): P[] {
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  const r = Math.hypot(b.x - a.x, b.y - a.y) / 2;
  const a0 = Math.atan2(a.y - cy, a.x - cx);
  const out: P[] = [];
  for (let i = 1; i < 12; i++) {
    const t = a0 + (Math.PI * i) / 12;
    out.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
  }
  return out;
}

/**
 * A limb as one closed outline: down its +x side, round its end, up its −x side and round its top.
 * `c` runs down the limb (y growing); `wp` and `wm` are the half widths to +x and −x at each point.
 */
function limb(c: readonly P[], wp: readonly number[], wm: readonly number[]): P[] {
  const { plus, end, minus } = limbSides(c, wp, wm);
  const loop = [...plus, ...end, ...minus, ...cap(minus[minus.length - 1], plus[0])];
  loop.push({ ...loop[0] });
  return loop;
}

/** A limb's +x side (top to bottom), its rounded end, and its −x side (bottom to top). */
function limbSides(c: readonly P[], wp: readonly number[], wm: readonly number[]): { plus: P[]; end: P[]; minus: P[] } {
  const plus = curve(
    c.map((p, i) => ({ x: p.x + wp[i], y: p.y })),
    false,
  );
  const minus = curve(
    c.map((p, i) => ({ x: p.x - wm[i], y: p.y })),
    false,
  ).reverse();
  return { plus, end: cap(plus[plus.length - 1], minus[0]), minus };
}

/** Whether a point lies inside a closed polygon (ray casting). */
function inside(p: P, poly: readonly P[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** The parts of a dense line outside every one of `covers`: what lies behind them is left out. */
export function visible(pts: readonly P[], covers: readonly (readonly P[])[]): P[][] {
  // one call to the module for the whole line and its covers (rust/src/figure.rs, op 1501), for finite points
  const finite = (p: P): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);
  if (pts.every(finite) && covers.every((s) => s.every(finite))) {
    const flatCovers = new Float64Array(covers.reduce((n, s) => n + s.length, 0) * 2);
    const lens = new Float64Array(covers.length);
    let at = 0;
    covers.forEach((s, c) => {
      lens[c] = s.length;
      for (const p of s) {
        flatCovers[at++] = p.x;
        flatCovers[at++] = p.y;
      }
    });
    const flatPts = new Float64Array(pts.length * 2);
    pts.forEach((p, i) => {
      flatPts[i * 2] = p.x;
      flatPts[i * 2 + 1] = p.y;
    });
    const out = wasm.call(1501, [flatPts, flatCovers, lens]);
    if (out !== NO_WASM) {
      const f = out as Float64Array;
      const count = f[0];
      const runs: P[][] = [];
      let point = 1 + count;
      for (let r = 0; r < count; r++) {
        const run: P[] = [];
        for (let k = 0; k < f[1 + r]; k++, point += 2) run.push({ x: f[point], y: f[point + 1] });
        runs.push(run);
      }
      return runs;
    }
  }
  return visibleTs(pts, covers);
}

/** visible's TypeScript body. */
export function visibleTs(pts: readonly P[], covers: readonly (readonly P[])[]): P[][] {
  const runs: P[][] = [];
  let cur: P[] = [];
  for (const p of pts) {
    if (covers.some((s) => inside(p, s))) {
      if (cur.length > 1) runs.push(cur);
      cur = [];
    } else cur.push(p);
  }
  if (cur.length > 1) runs.push(cur);
  return runs;
}

// ---- the front and the back ------------------------------------------------------------

/** How a pose moves the standing figure. */
interface Pose {
  /** the shift down of a point at height y on side s (the hips and shoulders tilt) */
  dy(s: 1 | -1, y: number): number;
  /** the shift right at height y (the pelvis swings over the standing leg) */
  dx(y: number): number;
  /** side s's leg centre line, in place of the build's */
  leg(s: 1 | -1, B: Build): P[];
}

const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));

const STANDING: Pose = {
  dy: () => 0,
  dx: () => 0,
  leg: (s, B) => B.leg.map((p) => ({ x: s * p.x, y: p.y })),
};

/**
 * Mid-stride on a runway, weight on the picture's left leg: that hip rises and swings out over the
 * foot, the shoulders tilt the other way, and the right leg steps forward and in, its foot landing in
 * front of the other (lower in the picture, as it is nearer).
 */
const WALKING: Pose = {
  dy: (s, y) => {
    const shoulder = s * -0.06;
    const hip = s * 0.08;
    return shoulder + (hip - shoulder) * clamp01((y - 1.6) / (3.4 - 1.6));
  },
  dx: (y) => -0.1 * clamp01((y - 1.6) / (3.4 - 1.6)),
  leg: (s, B) => {
    const first = B.leg[0];
    const knee = B.leg[LEG_KNEE];
    const ankle = B.leg[LEG_ANKLE];
    const top = { x: s * first.x - 0.1, y: first.y + s * 0.08 };
    if (s < 0) {
      // the standing leg: nearly straight from the hip to an ankle under the neck
      const end = { x: -0.05, y: ankle.y };
      return B.leg.map((p) => {
        const t = (p.y - first.y) / (ankle.y - first.y);
        return { x: top.x + (end.x - top.x) * t - 0.02 * Math.sin(Math.PI * t), y: top.y + (end.y - top.y) * t };
      });
    }
    // the stepping leg: its knee forward and in, its foot crossing to the centre line
    const kneeAt = { x: 0.13, y: knee.y + 0.1 };
    const end = { x: 0.07, y: ankle.y + 0.07 };
    return B.leg.map((p, i) => {
      if (i <= LEG_KNEE) {
        const t = (p.y - first.y) / (knee.y - first.y);
        return { x: top.x + (kneeAt.x - top.x) * t, y: top.y + (kneeAt.y - top.y) * t };
      }
      const t = (p.y - knee.y) / (ankle.y - knee.y);
      return { x: kneeAt.x + (end.x - kneeAt.x) * t, y: kneeAt.y + (end.y - kneeAt.y) * t };
    });
  },
};

/** The head from the front: an oval narrowing to the jaw and chin, closed. */
function headFront(B: Build): P[] {
  const j = B.jaw;
  const half: P[] = [
    { x: 0.2, y: 0.04 },
    { x: 0.31, y: 0.18 },
    { x: 0.35, y: 0.4 },
    { x: 0.34, y: 0.6 },
    { x: 0.3 + j, y: 0.75 },
    { x: 0.22 + j, y: 0.88 },
    { x: 0.12 + j * 0.6, y: 0.97 },
  ];
  return [{ x: 0, y: 0 }, ...half, { x: 0, y: 1.0 }, ...half.slice().reverse().map((p) => ({ x: -p.x, y: p.y }))];
}

/** One foot from the front below its ankle centre `a`, toes a little out: open, outside ankle to inside. */
function footFront(s: 1 | -1, a: P, k: number): P[] {
  const sole = a.y + 0.45;
  return [
    { x: a.x + s * 0.11 * k, y: a.y },
    { x: a.x + s * 0.12 * k, y: a.y + 0.12 },
    { x: a.x + s * 0.17 * k, y: a.y + 0.33 },
    { x: a.x + s * 0.17 * k, y: sole - 0.04 },
    { x: a.x + s * 0.12 * k, y: sole },
    { x: a.x - s * 0.06 * k, y: sole },
    { x: a.x - s * 0.12 * k, y: sole - 0.05 },
    { x: a.x - s * 0.12 * k, y: a.y + 0.28 },
    { x: a.x - s * 0.1 * k, y: a.y + 0.1 },
    { x: a.x - s * 0.09 * k, y: a.y },
  ];
}

function frontFigure(view: "front" | "back", pose: FigurePose, body: FigureBody, guides: boolean): FigureGeometry {
  const B = BUILDS[body];
  const T = pose === "walking" ? WALKING : STANDING;
  const back = view === "back";
  const at = (s: 1 | -1, p: P): P => ({ x: s * p.x + T.dx(p.y), y: p.y + T.dy(s, p.y) });
  const paths: FigurePath[] = [];
  const add = (pts: P[], closed: boolean, kind: "line" | "guide"): void => {
    if (pts.length > 1) paths.push({ points: pts, closed, kind });
  };

  const head = curve(headFront(B), true);
  add(head, true, "line");

  // the arms hang from the shoulders, which tilt with the pose
  const arms = new Map<1 | -1, P[]>();
  const armC = new Map<1 | -1, P[]>();
  for (const s of [1, -1] as const) {
    const lift = T.dy(s, 1.5);
    const c = B.arm.map((p) => ({ x: s * p.x, y: p.y + lift }));
    arms.set(s, s > 0 ? limb(c, B.armOut, B.armIn) : limb(c, B.armIn, B.armOut));
    armC.set(s, c);
  }

  // the legs: each a closed shape too, so the nearer one can hide the other
  const crotch = { x: T.dx(B.crotchY), y: B.crotchY };
  const legC = new Map<1 | -1, P[]>();
  const legShape = new Map<1 | -1, P[]>();
  const legOuter = new Map<1 | -1, P[]>();
  const legInner = new Map<1 | -1, P[]>();
  const feet = new Map<1 | -1, P[]>();
  for (const s of [1, -1] as const) {
    const c = T.leg(s, B);
    legC.set(s, c);
    const outer = c.map((p, i) => ({ x: p.x + s * B.legOut[i], y: p.y }));
    const inner = [crotch, ...c.slice(1).map((p, i) => ({ x: p.x - s * B.legIn[i + 1], y: p.y }))];
    const foot = footFront(s, c[LEG_ANKLE], B.foot);
    legOuter.set(s, outer);
    legInner.set(s, inner);
    feet.set(s, foot);
    legShape.set(s, curve([...outer.slice(1), ...foot.slice(1, -1), ...inner.slice().reverse()], true));
  }
  // walking, the stepping leg is the nearer from the front, the standing one from behind
  const near: 1 | -1 | null = pose === "walking" ? (back ? -1 : 1) : null;
  const covers = (s: 1 | -1, isLeg: boolean): P[][] => {
    const out = [arms.get(1)!, arms.get(-1)!];
    if (isLeg && near !== null && s !== near) out.push(legShape.get(near)!);
    return out;
  };

  for (const s of [1, -1] as const) {
    // the neck and its slope to the shoulder
    const c0 = armC.get(s)![0];
    const deltoid = { x: c0.x + s * B.armOut[0], y: c0.y };
    const tip = at(s, B.trap[B.trap.length - 1]);
    const neck = [
      { x: s * B.neck, y: B.jawY },
      ...B.trap.map((p) => at(s, p)),
      { x: tip.x + (deltoid.x - tip.x) * 0.75, y: tip.y + (deltoid.y - tip.y) * 0.4 },
      deltoid,
    ];
    for (const run of visible(curve(neck, false), [head])) add(run, false, "line");
    // the torso's side, on down the outside of the leg; the inside of the leg; the foot
    const side = [...B.torso.map((p) => at(s, p)), ...legOuter.get(s)!.slice(1)];
    for (const run of visible(curve(side, false), covers(s, true))) add(run, false, "line");
    for (const run of visible(curve(legInner.get(s)!, false), covers(s, true))) add(run, false, "line");
    for (const run of visible(curve(feet.get(s)!, false), covers(s, true))) add(run, false, "line");
  }
  // the arms over all of it: the outside from the shoulder down, round the hand and up the inside to
  // the armpit, each with its thumb on the inside of the hand
  for (const s of [1, -1] as const) {
    const c = armC.get(s)!;
    const { plus, end, minus } = s > 0 ? limbSides(c, B.armOut, B.armIn) : limbSides(c, B.armIn, B.armOut);
    const outside = s > 0 ? plus : minus.slice().reverse();
    const inner = s > 0 ? minus : plus.slice().reverse();
    const pit = B.torso[0].y + T.dy(s, B.torso[0].y);
    const out = outside.filter((p) => p.y >= c[0].y);
    const inn = inner.filter((p) => p.y >= pit);
    add(s > 0 ? [...out, ...end, ...inn] : [...inn.slice().reverse(), ...end, ...out.slice().reverse()], false, "line");
    const w = armC.get(s)![ARM_WRIST];
    const k = s > 0 ? -1 : 1;
    add(
      curve(
        [
          { x: w.x + k * 0.06, y: w.y + 0.12 },
          { x: w.x + k * 0.04, y: w.y + 0.3 },
          { x: w.x + k * 0.01, y: w.y + 0.42 },
        ],
        false,
      ),
      false,
      "line",
    );
  }

  const torso = curve(B.torso, false);
  const torsoAt = (y: number): P => torso.reduce((best, p) => (Math.abs(p.y - y) < Math.abs(best.y - y) ? p : best));
  const L: Record<string, P> = {
    head_top: { x: 0, y: 0 },
    chin: { x: 0, y: 1.0 },
    neck_base: { x: 0, y: 1.25 },
    crotch,
  };
  for (const [name, s] of [
    ["left", -1],
    ["right", 1],
  ] as const) {
    L[`shoulder_${name}`] = at(s, B.trap[B.trap.length - 1]);
    L[`bust_${name}`] = at(s, torsoAt(B.bustY));
    L[`waist_${name}`] = at(s, B.waist);
    L[`hip_${name}`] = at(s, B.hip);
    L[`knee_${name}`] = legC.get(s)![LEG_KNEE];
    L[`ankle_${name}`] = legC.get(s)![LEG_ANKLE];
    L[`elbow_${name}`] = armC.get(s)![ARM_ELBOW];
    L[`wrist_${name}`] = armC.get(s)![ARM_WRIST];
  }
  L.center_waist = { x: (L.waist_left.x + L.waist_right.x) / 2, y: (L.waist_left.y + L.waist_right.y) / 2 };

  if (guides) {
    const armsOnly = [arms.get(1)!, arms.get(-1)!];
    const guide = (pts: P[]): void => {
      for (const run of visible(curve(pts, false), armsOnly)) add(run, false, "guide");
    };
    guide([L.neck_base, L.center_waist, L.crotch]);
    if (!back) guide([L.bust_left, L.bust_right]);
    guide([L.waist_left, L.waist_right]);
    guide([L.hip_left, L.hip_right]);
    if (back) for (const s of [1, -1] as const) guide([at(s, { x: 0.2, y: 1.72 }), at(s, { x: 0.4, y: 1.86 }), at(s, { x: 0.46, y: 2.25 })]);
  }
  return { paths, landmarks: L };
}

// ---- the side ----------------------------------------------------------------------

/** The side view, facing right (x: negative is the back, positive the front), per build. */
interface Profile {
  /** the back, from the base of the skull down to the heel */
  readonly back: readonly P[];
  /** the sole's front and the top of the foot, toes to instep */
  readonly foot: readonly P[];
  /** the front, from the ankle up to under the jaw */
  readonly front: readonly P[];
  /** the landmarks' depths: back and front of the shoulders, bust, waist, hips, knees and ankles */
  readonly D: Readonly<Record<string, P>>;
  /** the hanging arm's centre line, shoulder to fingertips, and its half widths */
  readonly arm: readonly P[];
  readonly armW: readonly number[];
}

const PROFILES: Record<FigureBody, Profile> = {
  woman: {
    back: [
      { x: -0.28, y: 0.86 },
      { x: -0.2, y: 1.1 },
      { x: -0.3, y: 1.42 },
      { x: -0.46, y: 1.85 },
      { x: -0.44, y: 2.3 },
      { x: -0.38, y: 2.75 },
      { x: -0.46, y: 3.1 },
      { x: -0.6, y: 3.55 },
      { x: -0.5, y: 3.95 },
      { x: -0.4, y: 4.6 },
      { x: -0.29, y: 5.2 },
      { x: -0.21, y: 5.45 },
      { x: -0.32, y: 5.95 },
      { x: -0.24, y: 6.5 },
      { x: -0.13, y: 7.0 },
      { x: -0.2, y: 7.36 },
      { x: -0.14, y: 7.5 },
    ],
    foot: [
      { x: 0.6, y: 7.5 },
      { x: 0.72, y: 7.47 },
      { x: 0.66, y: 7.38 },
      { x: 0.34, y: 7.2 },
    ],
    front: [
      { x: 0.13, y: 7.0 },
      { x: 0.15, y: 6.4 },
      { x: 0.19, y: 5.9 },
      { x: 0.25, y: 5.45 },
      { x: 0.29, y: 5.1 },
      { x: 0.38, y: 4.5 },
      { x: 0.42, y: 4.0 },
      { x: 0.4, y: 3.6 },
      { x: 0.43, y: 3.2 },
      { x: 0.38, y: 2.75 },
      { x: 0.42, y: 2.35 },
      { x: 0.6, y: 2.05 },
      { x: 0.44, y: 1.72 },
      { x: 0.25, y: 1.42 },
      { x: 0.18, y: 1.2 },
      { x: 0.22, y: 0.98 },
    ],
    D: {
      shB: { x: -0.3, y: 1.45 },
      shF: { x: 0.26, y: 1.45 },
      buB: { x: -0.46, y: 2.0 },
      buF: { x: 0.6, y: 2.05 },
      waB: { x: -0.38, y: 2.75 },
      waF: { x: 0.38, y: 2.75 },
      hiB: { x: -0.6, y: 3.55 },
      hiF: { x: 0.4, y: 3.6 },
      knB: { x: -0.21, y: 5.45 },
      knF: { x: 0.25, y: 5.45 },
      anB: { x: -0.13, y: 7.0 },
      anF: { x: 0.13, y: 7.0 },
    },
    arm: [
      { x: -0.04, y: 1.6 },
      { x: -0.08, y: 2.2 },
      { x: -0.08, y: 2.75 },
      { x: -0.02, y: 3.2 },
      { x: 0.04, y: 3.68 },
      { x: 0.07, y: 3.95 },
      { x: 0.08, y: 4.25 },
      { x: 0.08, y: 4.42 },
    ],
    armW: [0.2, 0.16, 0.12, 0.13, 0.085, 0.11, 0.08, 0.06],
  },
  man: {
    back: [
      { x: -0.28, y: 0.88 },
      { x: -0.22, y: 1.1 },
      { x: -0.38, y: 1.48 },
      { x: -0.5, y: 1.9 },
      { x: -0.47, y: 2.4 },
      { x: -0.42, y: 2.9 },
      { x: -0.46, y: 3.3 },
      { x: -0.54, y: 3.6 },
      { x: -0.48, y: 3.95 },
      { x: -0.42, y: 4.6 },
      { x: -0.32, y: 5.2 },
      { x: -0.23, y: 5.45 },
      { x: -0.36, y: 5.95 },
      { x: -0.27, y: 6.5 },
      { x: -0.14, y: 7.0 },
      { x: -0.22, y: 7.36 },
      { x: -0.15, y: 7.5 },
    ],
    foot: [
      { x: 0.68, y: 7.5 },
      { x: 0.8, y: 7.47 },
      { x: 0.73, y: 7.37 },
      { x: 0.37, y: 7.18 },
    ],
    front: [
      { x: 0.14, y: 7.0 },
      { x: 0.17, y: 6.4 },
      { x: 0.21, y: 5.9 },
      { x: 0.27, y: 5.45 },
      { x: 0.3, y: 5.1 },
      { x: 0.42, y: 4.5 },
      { x: 0.45, y: 4.0 },
      { x: 0.42, y: 3.6 },
      { x: 0.45, y: 3.2 },
      { x: 0.44, y: 2.9 },
      { x: 0.5, y: 2.4 },
      { x: 0.58, y: 2.0 },
      { x: 0.5, y: 1.7 },
      { x: 0.3, y: 1.42 },
      { x: 0.22, y: 1.2 },
      { x: 0.25, y: 0.98 },
    ],
    D: {
      shB: { x: -0.36, y: 1.45 },
      shF: { x: 0.3, y: 1.45 },
      buB: { x: -0.5, y: 1.95 },
      buF: { x: 0.58, y: 2.0 },
      waB: { x: -0.42, y: 2.9 },
      waF: { x: 0.44, y: 2.9 },
      hiB: { x: -0.54, y: 3.6 },
      hiF: { x: 0.42, y: 3.6 },
      knB: { x: -0.23, y: 5.45 },
      knF: { x: 0.27, y: 5.45 },
      anB: { x: -0.14, y: 7.0 },
      anF: { x: 0.14, y: 7.0 },
    },
    arm: [
      { x: -0.05, y: 1.62 },
      { x: -0.09, y: 2.2 },
      { x: -0.09, y: 2.85 },
      { x: -0.03, y: 3.25 },
      { x: 0.03, y: 3.75 },
      { x: 0.06, y: 4.0 },
      { x: 0.07, y: 4.3 },
      { x: 0.07, y: 4.5 },
    ],
    armW: [0.24, 0.19, 0.14, 0.15, 0.1, 0.13, 0.1, 0.07],
  },
};

/** The side head: an egg tilted forward, with a nose and chin, closed. */
function headSide(): P[] {
  return [
    { x: -0.05, y: 0 },
    { x: 0.18, y: 0.08 },
    { x: 0.3, y: 0.28 },
    { x: 0.35, y: 0.46 },
    { x: 0.41, y: 0.62 },
    { x: 0.34, y: 0.7 },
    { x: 0.32, y: 0.8 },
    { x: 0.28, y: 0.92 },
    { x: 0.22, y: 1.0 },
    { x: 0.06, y: 1.02 },
    { x: -0.08, y: 0.96 },
    { x: -0.3, y: 0.82 },
    { x: -0.42, y: 0.55 },
    { x: -0.4, y: 0.25 },
    { x: -0.25, y: 0.05 },
  ];
}

function sideFigure(body: FigureBody, guides: boolean): FigureGeometry {
  const F = PROFILES[body];
  const D = F.D;
  const paths: FigurePath[] = [];
  const add = (pts: P[], closed: boolean, kind: "line" | "guide"): void => {
    if (pts.length > 1) paths.push({ points: pts, closed, kind });
  };
  const head = curve(headSide(), true);
  add(head, true, "line");
  // the near arm hangs in front of the body: the body's lines stop where it covers them
  const arm = limb(F.arm, F.armW, F.armW);
  const heel = F.back[F.back.length - 1];
  const outline = [...F.back, { x: heel.x + 0.14, y: SOLE }, ...F.foot, ...F.front];
  for (const run of visible(curve(outline, false), [head, arm])) add(run, false, "line");
  // drawn open: from the top of the shoulder down its back, round the hand, and up its front to the
  // armpit, where it runs into the chest
  const { plus, end, minus } = limbSides(F.arm, F.armW, F.armW);
  const top = cap(minus[minus.length - 1], plus[0]);
  const shoulder = top.slice(0, Math.ceil(top.length / 2)).reverse();
  const pit = F.D.buB.y - 0.1;
  add([...shoulder, ...minus.slice().reverse(), ...end.slice().reverse(), ...plus.slice().reverse().filter((p) => p.y >= pit)], false, "line");
  const mid = (a: P, b: P): P => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  if (guides) {
    // the side seam from the armpit to the ankle, and the bust, waist and hip lines across
    const guide = (pts: P[]): void => {
      for (const run of visible(curve(pts, false), [arm])) add(run, false, "guide");
    };
    guide([{ x: -0.06, y: 1.95 }, mid(D.waB, D.waF), mid(D.hiB, D.hiF), mid(D.knB, D.knF), mid(D.anB, D.anF)]);
    guide([D.buB, D.buF]);
    guide([D.waB, D.waF]);
    guide([D.hiB, D.hiF]);
  }
  const w = (i: number): number => F.armW[i];
  return {
    paths,
    landmarks: {
      head_top: { x: -0.05, y: 0 },
      chin: { x: 0.22, y: 1.0 },
      neck_base: { x: 0, y: 1.25 },
      crotch: { x: 0, y: BUILDS[body].crotchY },
      center_waist: mid(D.waB, D.waF),
      shoulder_left: D.shB,
      shoulder_right: D.shF,
      bust_left: D.buB,
      bust_right: D.buF,
      waist_left: D.waB,
      waist_right: D.waF,
      hip_left: D.hiB,
      hip_right: D.hiF,
      knee_left: D.knB,
      knee_right: D.knF,
      ankle_left: D.anB,
      ankle_right: D.anF,
      elbow_left: { x: F.arm[ARM_ELBOW].x - w(ARM_ELBOW), y: F.arm[ARM_ELBOW].y },
      elbow_right: { x: F.arm[ARM_ELBOW].x + w(ARM_ELBOW), y: F.arm[ARM_ELBOW].y },
      wrist_left: { x: F.arm[ARM_WRIST].x - w(ARM_WRIST), y: F.arm[ARM_WRIST].y },
      wrist_right: { x: F.arm[ARM_WRIST].x + w(ARM_WRIST), y: F.arm[ARM_WRIST].y },
      bust_front: D.buF,
      bust_back: D.buB,
      waist_front: D.waF,
      waist_back: D.waB,
      hip_front: D.hiF,
      hip_back: D.hiB,
    },
  };
}

/** The codes figureGeometry's module call takes (rust/src/figure_outline.rs, op 1701). */
const VIEW_CODE: Readonly<Record<FigureView, number>> = { front: 0, back: 1, side: 2 };
const POSE_CODE: Readonly<Record<FigurePose, number>> = { standing: 0, walking: 1 };
const BODY_CODE: Readonly<Record<FigureBody, number>> = { woman: 0, man: 1 };

/** The landmarks' names in the order the module answers them: the front and back views, then the side view. */
const FRONT_LANDMARKS = [
  "head_top", "chin", "neck_base", "crotch",
  "shoulder_left", "bust_left", "waist_left", "hip_left", "knee_left", "ankle_left", "elbow_left", "wrist_left",
  "shoulder_right", "bust_right", "waist_right", "hip_right", "knee_right", "ankle_right", "elbow_right", "wrist_right",
  "center_waist",
] as const;
const SIDE_LANDMARKS = [
  "head_top", "chin", "neck_base", "crotch", "center_waist",
  "shoulder_left", "shoulder_right", "bust_left", "bust_right", "waist_left", "waist_right", "hip_left", "hip_right",
  "knee_left", "knee_right", "ankle_left", "ankle_right", "elbow_left", "elbow_right", "wrist_left", "wrist_right",
  "bust_front", "bust_back", "waist_front", "waist_back", "hip_front", "hip_back",
] as const;

/**
 * The figure's lines (`paths`) and its named points (`landmarks`), in head units: from the front or
 * the back, standing or walking, or in profile (which stands).
 */
export function figureGeometry(view: FigureView, pose: FigurePose, body: FigureBody, guides: boolean): FigureGeometry {
  const v = VIEW_CODE[view];
  const p = POSE_CODE[pose];
  const b = BODY_CODE[body];
  // the whole figure in one call to the module (rust/src/figure_outline.rs, op 1701)
  if (v !== undefined && p !== undefined && b !== undefined) {
    const out = wasm.call(1701, [v, p, b, guides ? 1 : 0]);
    if (out !== NO_WASM) return decodeFigure(out as Float64Array, view);
  }
  return figureGeometryTs(view, pose, body, guides);
}

/** Rebuild a figure from the module's flat answer: the path count; per path closed, kind, point count; the points; the landmarks. */
function decodeFigure(f: Float64Array, view: FigureView): FigureGeometry {
  const count = f[0];
  const paths: FigurePath[] = [];
  let at = 1 + count * 3;
  for (let r = 0; r < count; r++) {
    const head = 1 + r * 3;
    const points: P[] = [];
    for (let k = 0; k < f[head + 2]; k++, at += 2) points.push({ x: f[at], y: f[at + 1] });
    paths.push({ points, closed: f[head] !== 0, kind: f[head + 1] !== 0 ? "guide" : "line" });
  }
  const names: readonly string[] = view === "side" ? SIDE_LANDMARKS : FRONT_LANDMARKS;
  const landmarks: Record<string, P> = {};
  names.forEach((name, i) => {
    landmarks[name] = { x: f[at + 2 * i], y: f[at + 2 * i + 1] };
  });
  return { paths, landmarks };
}

/** figureGeometry's TypeScript body. */
export function figureGeometryTs(view: FigureView, pose: FigurePose, body: FigureBody, guides: boolean): FigureGeometry {
  return view === "side" ? sideFigure(body, guides) : frontFigure(view, pose, body, guides);
}
