// The pool ellipses of a focus card's plan (the editor's focusCardHtml.ts, planSvg): the field and the beam of an instrument
// on the plan, each a tilted ellipse with its half extents across and up and its major and minor axes. From qr.wasm when it
// is in use (operation 3, in ../rust/src/focus_pools.rs), else the TypeScript body here, which gives the same numbers.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const DEG = Math.PI / 180;

/** One pool: its half extents across and up on the plan, and its major and minor axes (mm). */
export interface Pool {
  readonly ex: number;
  readonly ey: number;
  readonly major: number;
  readonly minor: number;
}

/** A focus's pools for the field and the beam, or none when the beam is level (sin of its elevation not above 0.02). */
export function focusPools(hang: { across: number; up: number }, focus: { across: number; up: number }, elevationDeg: number, fieldMm: number, beamMm: number): Pool[] {
  const out = wasm.call(3, [Float64Array.of(hang.across, hang.up, focus.across, focus.up, elevationDeg, fieldMm, beamMm)]);
  if (out === NO_WASM) return focusPoolsTs(hang, focus, elevationDeg, fieldMm, beamMm);
  const f = out as Float64Array;
  const pools: Pool[] = [];
  for (let k = 0; k < f.length; k += 4) pools.push({ ex: f[k]!, ey: f[k + 1]!, major: f[k + 2]!, minor: f[k + 3]! });
  return pools;
}

/** focusPools' TypeScript body (the one that runs without qr.wasm). */
export function focusPoolsTs(hang: { across: number; up: number }, focus: { across: number; up: number }, elevationDeg: number, fieldMm: number, beamMm: number): Pool[] {
  const dx = focus.across - hang.across;
  const du = focus.up - hang.up;
  const len = Math.hypot(dx, du) || 1;
  const ux = dx / len;
  const uy = du / len;
  const sinE = Math.sin(Math.max(elevationDeg, 0) * DEG);
  if (!(sinE > 0.02)) return [];
  return [fieldMm, beamMm].map((diameter) => {
    const minor = diameter / 2;
    const major = minor / sinE;
    return { ex: Math.hypot(major * ux, minor * uy), ey: Math.hypot(major * uy, minor * ux), major, minor };
  });
}
