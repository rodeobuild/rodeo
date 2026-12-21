// Check-only: main's Align by Increment maths (the nearest multiple, and each object's move along the axes ticked), frozen from
// web/src/app/alignIncrement.ts at HEAD (before the move to geom). The check compares geom.wasm and alignIncrement.ts with
// these. Never imported by the app.

export interface Row {
  readonly atX: number;
  readonly atY: number;
  readonly z: number | null;
}

export interface Axes {
  readonly x: boolean;
  readonly y: boolean;
  readonly z: boolean;
  readonly plan: number;
  readonly step: number;
}

/** The nearest multiple of `step` to `v`. */
const nearest = (v: number, step: number): number => Math.round(v / step) * step;

/** The moves as incrementMoves in alignIncrement.ts computes them, from the points and heights it reads off the drawing. */
export function incrementMoves(rows: readonly Row[], s: Axes): { dx: number; dy: number; dz: number }[] {
  const plan = s.plan;
  return rows.map((r) => {
    const at = { x: r.atX, y: r.atY };
    const z = r.z;
    return {
      dx: s.x ? nearest(at.x, plan) - at.x : 0,
      dy: s.y ? nearest(at.y, plan) - at.y : 0,
      dz: s.z && z !== null ? nearest(z, s.step) - z : 0,
    };
  });
}
