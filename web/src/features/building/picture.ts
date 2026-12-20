// Pictures of what a builder made, as SVG text, for looking at a building object without the editor:
// its plan as the drawing would show it, and its solids seen from a corner, the front or the side. The
// SVG is built in @rodeo.build/building (pictureSvg.ts); this file looks each part's material up.

import type { Built } from "./kit.ts";
import { materialOf } from "./materials.ts";
import { planSvg, solidsSvg as solidsOf, type ViewName } from "@rodeo.build/building/pictureSvg";

export { planSvg };
export type { ViewName };

/** The solids seen from `view`, as SVG, each part in its material's colour. */
export function solidsSvg(built: Pick<Built, "solids">, view: ViewName = "corner", width = 900): string {
  return solidsOf(
    built.solids.map((part) => {
      const m = materialOf(part.material);
      return { color: m.color, opacity: m.opacity, faces: part.faces };
    }),
    view,
    width,
  );
}
