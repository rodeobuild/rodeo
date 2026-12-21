// Check-only: main's Scale Objects maths (ScaleBy, isFactor, distanceFactor, scaleAbout), frozen from web/src/app/scaleObjectsMath.ts
// at HEAD (before the move to geom). The check compares geom.wasm and scaleObjects.ts with these. Never imported by the app.

import type { Affine, Pt } from "@rodeo.build/vwx";

/** Which of the dialog's three ways of giving the scale is in use. */
export type ScaleBy = "factor" | "axes" | "distance";

/**
 * A scale factor is a positive, finite number. Zero would flatten what it scales into a line or a
 * point, and a negative one would turn it inside out, so the dialog refuses both.
 */
export function isFactor(f: number): boolean {
  return Number.isFinite(f) && f > 0;
}

/**
 * Symmetric by Distance's factor: the New Distance over the Current Distance. Null when either
 * distance isn't more than 0, which leaves no factor to scale by.
 */
export function distanceFactor(current: number, next: number): number | null {
  if (!(current > 0) || !(next > 0)) return null;
  const f = next / current;
  return isFactor(f) ? f : null;
}

/**
 * The affine that scales by fx along x and fy along y about `centre`. The centre stays where it
 * is and every other point moves away from it (or in), as Vectorworks scales about the middle of
 * what is selected.
 */
export function scaleAbout(fx: number, fy: number, centre: Pt): Affine {
  return { a: fx, b: 0, c: 0, d: fy, e: centre.x * (1 - fx), f: centre.y * (1 - fy) };
}

