// Check-only: main's moonPath.ts sky mapping (radial, and the compass turn each point took in build()'s at), frozen here so
// moonPathWasm.check.ts can compare the routed points with the code as it was before the module. Nothing in the editor
// imports this.

import type { Pt } from "@rodeo.build/vwx";
import { polar, pt } from "../draw.ts";

function radialMain(altitude: number): number {
  const a = Math.max(0, Math.min(90, altitude));
  return Math.tan((((90 - a) / 2) * Math.PI) / 180);
}

/** main's at(altitude, azimuth) for a drawing of radius R turned by north, on the centre (0, 0). */
export function atMain(R: number, north: number, altitude: number, azimuth: number): Pt {
  const c = pt(0, 0);
  return polar(c, R * radialMain(altitude), 90 - azimuth + north);
}
