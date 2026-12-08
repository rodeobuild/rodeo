// A light object as the DXF LIGHT entity (AutoCAD 2007 on, class AcDbLight) takes it. The fields come from the
// drawing's own light (Light3D, from lights3d()): its kind, name, on or off, position, the direction it shines
// along, its colour, its brightness and a spot's cone. The writer (dxf.ts) puts the header and the subclass in
// front of these pairs; this file only says what each group holds, so a check can read it without a file.
//
// The reader (import/dxf.ts `light`) takes the intensity (40) as the brightness when it is above 0 and at most 10,
// and as 100 % otherwise, so the brightness is written as the intensity exactly when the reader can take it back.
// A spot's hot-spot angle (50) is its full beam, the cone at full brightness, and its fall-off angle (51) is its
// full spread, where the light has fallen to nothing. Both are in degrees.

import type { Light3D, Vec3 } from "@rodeo.build/vwx/types";
import { preciseNum } from "./dxfBlocks.ts";

/** What the export's report counts a light under when the file can't hold it: before AutoCAD 2007, there is no LIGHT. */
export const LIGHT_TOO_OLD = "light (no light entity before AutoCAD 2007)";
/** ...and a light the drawing doesn't place itself (in a symbol, a group or a plug-in object), which isn't written yet. */
export const LIGHT_NOT_PLACED = "light in a symbol or a group (left out)";

/** The LIGHT's type (70): 1 distant (a directional light), 2 point, 3 spot. */
export type DxfLightType = 1 | 2 | 3;

/** Where a spot or distant light's target is written: this many millimetres along its direction from the light. */
export const TARGET_DISTANCE = 1000;
/** The largest brightness the reader takes as an intensity; a larger one is read as 100 %, so it is written as this. */
export const MAX_INTENSITY = 10;
/** The smallest intensity written: a light at 0 % is written as this, which the reader takes as a brightness above 0. */
export const MIN_INTENSITY = 1e-9;

/** The fields one LIGHT is written with, and what could not be written exactly (named in `notes`). */
export interface DxfLightFields {
  type: DxfLightType;
  name: string;
  on: boolean;
  /** where the light is, in world millimetres (z up) */
  at: Vec3;
  /** a spot's or distant light's target: TARGET_DISTANCE along its direction; absent for a point light */
  target?: Vec3;
  /** the colour as 0xRRGGBB */
  rgb: number;
  /** the intensity (40), the brightness as the reader takes it back */
  intensity: number;
  /** a spot's hot-spot angle (50), its full beam in degrees */
  hotspot?: number;
  /** a spot's fall-off angle (51), its full spread in degrees */
  falloff?: number;
  notes: string[];
}

/** The fields of a drawing's light, as the LIGHT entity writes them. A colour that is not #rrggbb is written as black. */
export function dxfLightOf(l: Light3D): DxfLightFields {
  const notes: string[] = [];
  const type: DxfLightType = l.kind === "point" ? 2 : l.kind === "spot" ? 3 : 1;
  const hex = /^#([0-9a-fA-F]{6})$/.exec(l.color);
  const rgb = hex ? parseInt(hex[1], 16) : 0;
  if (!hex) notes.push("light colour not #rrggbb (written as black)");

  let intensity = l.brightness;
  if (!(intensity > 0)) {
    intensity = MIN_INTENSITY;
    notes.push("light at 0 % brightness (written as a tiny intensity: the reader would read 0 as 100 %)");
  } else if (intensity > MAX_INTENSITY) {
    intensity = MAX_INTENSITY;
    notes.push(`light brightness over ${MAX_INTENSITY * 100} % (written as ${MAX_INTENSITY * 100} %: a LIGHT reads only up to that)`);
  }

  // a point light has no direction; a spot or distant light shines along its unit direction, its target that far on
  const d = l.direction;
  const len = Math.hypot(d[0], d[1], d[2]);
  const unit: Vec3 = len > 0 ? [d[0] / len, d[1] / len, d[2] / len] : [0, 0, -1];
  const at: Vec3 = [l.position[0], l.position[1], l.position[2]];
  const out: DxfLightFields = {
    type,
    name: l.name ?? "",
    on: l.on,
    at,
    rgb,
    intensity,
    notes,
  };
  if (type !== 2) {
    out.target = [at[0] + unit[0] * TARGET_DISTANCE, at[1] + unit[1] * TARGET_DISTANCE, at[2] + unit[2] * TARGET_DISTANCE];
  }
  if (type === 3) {
    out.hotspot = (l.beam * 180) / Math.PI;
    out.falloff = (l.spread * 180) / Math.PI;
  }
  return out;
}

/**
 * The LIGHT's group pairs after its entity header and its subclass marker, in AutoCAD's order. `index` is the
 * nearest index colour (63) and `rgb` the true colour (421). Groups the drawing has no value for take the values
 * AutoCAD writes for a light it makes: no attenuation, shadows cast with a 256 shadow map and softness 1.
 */
export function lightPairs(f: DxfLightFields, index: number): [number, string][] {
  const pairs: [number, string][] = [
    [90, "1"],
    [1, f.name],
    [70, String(f.type)],
    [290, f.on ? "1" : "0"],
    [63, String(index)],
    [421, String(f.rgb)],
    [291, "0"],
    [40, preciseNum(f.intensity)],
    [10, preciseNum(f.at[0])],
    [20, preciseNum(f.at[1])],
    [30, preciseNum(f.at[2])],
  ];
  if (f.target) pairs.push([11, preciseNum(f.target[0])], [21, preciseNum(f.target[1])], [31, preciseNum(f.target[2])]);
  pairs.push([72, "0"], [292, "0"], [41, "1"], [42, "10"]);
  if (f.hotspot !== undefined && f.falloff !== undefined) {
    pairs.push([50, preciseNum(f.hotspot)], [51, preciseNum(f.falloff)]);
  }
  pairs.push([293, "1"], [73, "0"], [91, "256"], [280, "1"]);
  return pairs;
}
