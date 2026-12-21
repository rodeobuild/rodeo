// Check-only: main's simple beam calculator maths, frozen from web/src/app/simpleBeam.ts at HEAD (before the move to geom).
// The check compares geom.wasm and simpleBeam.ts with these. Never imported by the app.

export type End = "pinned" | "fixed" | "free";
export type Load = "uniform" | "center" | "point" | "two" | "end";

export interface BeamCase {
  readonly key: string;
  readonly label: string;
  readonly left: End;
  readonly right: End;
  readonly load: Load;
}

export const BEAM_CASES: readonly BeamCase[] = [
  { key: "simple-uniform", label: "Simple: uniform load", left: "pinned", right: "pinned", load: "uniform" },
  { key: "simple-center", label: "Simple: load at center", left: "pinned", right: "pinned", load: "center" },
  { key: "simple-point", label: "Simple: load at any point", left: "pinned", right: "pinned", load: "point" },
  { key: "simple-two", label: "Simple: two equal loads", left: "pinned", right: "pinned", load: "two" },
  { key: "fixed-uniform", label: "Fixed both ends: uniform load", left: "fixed", right: "fixed", load: "uniform" },
  { key: "fixed-center", label: "Fixed both ends: load at center", left: "fixed", right: "fixed", load: "center" },
  { key: "fixed-point", label: "Fixed both ends: load at any point", left: "fixed", right: "fixed", load: "point" },
  { key: "propped-uniform", label: "Propped cantilever: uniform load", left: "fixed", right: "pinned", load: "uniform" },
  { key: "propped-center", label: "Propped cantilever: load at center", left: "fixed", right: "pinned", load: "center" },
  { key: "cantilever-uniform", label: "Cantilever: uniform load", left: "fixed", right: "free", load: "uniform" },
  { key: "cantilever-end", label: "Cantilever: load at free end", left: "fixed", right: "free", load: "end" },
  { key: "cantilever-point", label: "Cantilever: load at any point", left: "fixed", right: "free", load: "point" },
];

/** A beam and its load in SI units: m, N, N/m, Pa, m⁴, m³; `a` from the left end. */
export interface BeamInput {
  readonly L: number;
  readonly P: number;
  readonly a: number;
  readonly w: number;
  readonly E: number;
  readonly I: number;
  readonly S: number;
}

/** The answers, SI: reactions and shear in N, moments in N·m (end moments as magnitudes), stress in Pa, deflection in m (downward positive) at `at` m from the left end. */
export interface BeamResult {
  readonly rL: number;
  readonly rR: number;
  readonly mL: number;
  readonly mR: number;
  readonly vMax: number;
  readonly mMax: number;
  readonly stress: number;
  readonly deflection: number;
  readonly at: number;
}

/** points along the beam the shape is integrated over */
const STEPS = 20000;

/** The loads on the beam: point loads (N at m from the left) and a uniform load (N/m). */
export function loadsOf(c: BeamCase, b: BeamInput): { points: { x: number; P: number }[]; w: number } {
  const { L, P, a, w } = b;
  switch (c.load) {
    case "uniform":
      return { points: [], w };
    case "center":
      return { points: [{ x: L / 2, P }], w: 0 };
    case "end":
      return { points: [{ x: L, P }], w: 0 };
    case "point":
      return { points: [{ x: a, P }], w: 0 };
    case "two":
      return {
        points: [
          { x: a, P },
          { x: L - a, P },
        ],
        w: 0,
      };
  }
}

/** The left reaction and the hogging moments at the ends, by the beam diagrams' formulas. */
export function supportsOf(c: BeamCase, b: BeamInput): { rL: number; mL: number; mR: number } {
  const { L, P, w } = b;
  const a = c.load === "center" ? L / 2 : b.a;
  const r = L - a;
  switch (c.key) {
    case "simple-uniform":
      return { rL: (w * L) / 2, mL: 0, mR: 0 };
    case "simple-center":
    case "simple-point":
      return { rL: (P * r) / L, mL: 0, mR: 0 };
    case "simple-two":
      return { rL: P, mL: 0, mR: 0 };
    case "fixed-uniform":
      return { rL: (w * L) / 2, mL: (w * L * L) / 12, mR: (w * L * L) / 12 };
    case "fixed-center":
    case "fixed-point":
      return { rL: (P * r * r * (3 * a + r)) / L ** 3, mL: (P * a * r * r) / (L * L), mR: (P * a * a * r) / (L * L) };
    case "propped-uniform":
      return { rL: (5 * w * L) / 8, mL: (w * L * L) / 8, mR: 0 };
    case "propped-center":
      return { rL: (11 * P) / 16, mL: (3 * P * L) / 16, mR: 0 };
    case "cantilever-uniform":
      return { rL: w * L, mL: (w * L * L) / 2, mR: 0 };
    default:
      // a cantilever's load at its end or a point along it
      return { rL: P, mL: P * (c.load === "end" ? L : a), mR: 0 };
  }
}

/** Why the values can't make this beam, or null. */
export function beamProblem(c: BeamCase, b: BeamInput): string | null {
  if (!(b.L > 0)) return "Beam Length: enter a length above nought.";
  if (c.load === "uniform" ? !(b.w > 0) : !(b.P > 0)) return c.load === "uniform" ? "Distributed Load: enter a load above nought." : "Concentrated Load: enter a load above nought.";
  if (c.load === "point" && !(b.a > 0 && b.a < b.L)) return "Dist. from end of beam: the load must lie on the beam, between its ends.";
  if (c.load === "two" && !(b.a > 0 && b.a <= b.L / 2)) return "Dist. from end of beam must be at most half the beam's length.";
  if (!(b.E > 0) || !(b.I > 0) || !(b.S > 0)) return "Enter the beam's modulus of elasticity, moment of inertia and section modulus.";
  return null;
}

/** The beam solved: its supports by formula, its shear, moment and deflected shape along it. */
export function solveBeam(c: BeamCase, b: BeamInput): BeamResult {
  const { L, E, I, S } = b;
  const { points, w } = loadsOf(c, b);
  const { rL, mL, mR } = supportsOf(c, b);
  const total = w * L + points.reduce((s, p) => s + p.P, 0);
  const rR = c.right === "free" ? 0 : total - rL;
  // bending moment (sagging positive) and shear along the beam
  const moment = (x: number): number => -mL + rL * x - (w * x * x) / 2 - points.reduce((s, p) => s + (x > p.x ? p.P * (x - p.x) : 0), 0);
  const shear = (x: number): number => rL - w * x - points.reduce((s, p) => s + (x > p.x ? p.P : 0), 0);
  let mMax = Math.max(Math.abs(moment(0)), Math.abs(moment(L)), ...points.map((p) => Math.abs(moment(p.x))));
  let vMax = Math.max(Math.abs(shear(0)), Math.abs(shear(L)), Math.abs(rR));
  // the slope and deflection, the moment over EI integrated twice (trapezoids); a pinned left end turns
  const h = L / STEPS;
  const slope = new Float64Array(STEPS + 1);
  const y = new Float64Array(STEPS + 1);
  let prev = moment(0);
  for (let i = 1; i <= STEPS; i++) {
    const m = moment(i * h);
    mMax = Math.max(mMax, Math.abs(m));
    vMax = Math.max(vMax, Math.abs(shear(i * h)));
    slope[i] = slope[i - 1] + ((prev + m) / 2) * h;
    y[i] = y[i - 1] + ((slope[i - 1] + slope[i]) / 2) * h;
    prev = m;
  }
  // a pinned left end: the turn there that brings the right end back onto its support
  const turn = c.left === "pinned" ? -y[STEPS] / L : 0;
  let deflection = 0;
  let at = 0;
  for (let i = 0; i <= STEPS; i++) {
    const d = -(y[i] + turn * i * h) / (E * I);
    if (d > deflection) [deflection, at] = [d, i * h];
  }
  return { rL, rR, mL, mR, vMax, mMax, stress: mMax / S, deflection, at };
}

