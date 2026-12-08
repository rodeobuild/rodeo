// A model file's lights (MeshFile.lights: a Rhino file's, and the formats that follow) placed as Rodeo light objects,
// moved, turned and scaled as the model's parts are. Shared by both of meshImport.ts's ways of placing a model.

import type { EditSession } from "@rodeo.build/vwx";
import type { MeshLight } from "@rodeo.build/format";

/**
 * Places each light on `layerId` in its class (`classOf` its tag): `place` takes a point from the file to the drawing
 * (millimetres, z up) and `turn` a direction. Its name, whether it is on, its colour, brightness and cone are set. A light
 * that can't be made is counted in `skipped`. Returns the ids made.
 */
export function placeMeshLights(
  s: EditSession,
  layerId: string,
  lights: readonly MeshLight[],
  place: (p: readonly [number, number, number]) => [number, number, number],
  turn: (d: readonly [number, number, number]) => [number, number, number],
  classOf: (tag: string | undefined) => number,
  skipped: Record<string, number>,
): string[] {
  const out: string[] = [];
  for (const l of lights) {
    const at = place(l.at);
    const dir = l.direction ? turn(l.direction) : null;
    if (l.kind !== "point" && (!dir || Math.hypot(...dir) === 0)) {
      skipped["light with no direction"] = (skipped["light with no direction"] ?? 0) + 1;
      continue;
    }
    try {
      const id = s.addObject(layerId, { kind: "light", at: { x: at[0], y: at[1] }, z: at[2], light: l.kind, ...(dir && l.kind !== "point" ? { direction: dir } : {}) }, classOf(l.tag));
      const hex = l.color ? `#${[l.color.r, l.color.g, l.color.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}` : undefined;
      s.setLight(id, {
        on: l.on,
        brightness: l.brightness > 0 ? l.brightness : 1,
        ...(hex ? { color: hex } : {}),
        ...(l.kind === "spot" && l.spread !== undefined ? { spread: l.spread, beam: Math.min(l.beam ?? l.spread, l.spread) } : {}),
      });
      if (l.name) {
        try {
          s.setObjectName(id, l.name);
        } catch {
          // a name taken elsewhere in the drawing leaves the light unnamed
        }
      }
      out.push(id);
    } catch {
      skipped.light = (skipped.light ?? 0) + 1;
    }
  }
  return out;
}
