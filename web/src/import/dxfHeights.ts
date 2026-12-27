// The points and 3D polylines of a DXF or DWG drawing that stand at a height (a survey's), placed as 3D loci and 3D
// polygons at it, so a site model can be made of them. A point or line at height 0 is left to be the 2D object it always
// was. app/dxfImport.ts and convert/place.ts both place them through here.

import type { Attributes, EditSession } from "@rodeo.build/vwx";
import type { DxfDrawing } from "@rodeo.build/dxf/read";

/** The heights of a drawing's entity in its own units, one for each of its points, or null when it lies flat on the ground. */
export function entityHeights(drawing: DxfDrawing, entity: number): readonly number[] | null {
  const s = drawing.entities[entity]?.shape;
  if (s?.kind === "point") return s.z !== undefined && s.z !== 0 && Number.isFinite(s.z) ? [s.z] : null;
  if (s?.kind !== "polyline" || !s.z || s.points.length < 2 || s.z.length !== s.points.length) return null;
  return s.z.some((z) => z !== 0) && s.z.every(Number.isFinite) ? s.z : null;
}

/** One entity to place at its heights: its place in the drawing's entities, its class and its look. */
export interface Raised {
  readonly entity: number;
  readonly heights: readonly number[];
  readonly cls: number | undefined;
  readonly attrs: Partial<Attributes>;
}

/**
 * Places `items` on `layerId`, in millimetres at `mm` to a file unit, all of them in one change, and gives the id made for
 * each (undefined for one the drawing can't hold). When the change is refused its two halves go in apart, down to the one
 * object it can't hold, as the plan objects do.
 */
export function placeRaised(s: EditSession, layerId: string, drawing: DxfDrawing, items: readonly Raised[], mm: number): (string | undefined)[] {
  const ids: (string | undefined)[] = items.map(() => undefined);
  const place = (from: number, to: number): void => {
    if (from >= to) return;
    // addMeshModel makes a node's lines before its loci, each in the order given
    const lines: { points: number[]; closed: false; classIndex?: number; attrs: Partial<Attributes> }[] = [];
    const loci: { at: number[]; classIndex?: number; attrs: Partial<Attributes> }[] = [];
    const lineAt: number[] = [];
    const locusAt: number[] = [];
    for (let i = from; i < to; i++) {
      const { entity, heights, cls, attrs } = items[i]!;
      const shape = drawing.entities[entity]!.shape;
      const given = { ...(cls !== undefined ? { classIndex: cls } : {}), attrs };
      if (shape.kind === "point") {
        loci.push({ at: [shape.at.x * mm, shape.at.y * mm, heights[0]! * mm], ...given });
        locusAt.push(i);
      } else if (shape.kind === "polyline") {
        const points = shape.points.flatMap((p, k) => [p.x * mm, p.y * mm, heights[k]! * mm]);
        // a closed 3D polygon has a face, and a closed 3D polyline is only a line (a contour): it goes in as a line that
        // ends where it starts, which the DXF writer closes again
        lines.push({ points: shape.closed ? [...points, ...points.slice(0, 3)] : points, closed: false, ...given });
        lineAt.push(i);
      }
    }
    try {
      const made = s.addMeshModel(layerId, { symbols: [], top: { lines, loci } }, undefined, { loose: true });
      const order = [...lineAt, ...locusAt];
      if (made.ids.length !== order.length) throw new Error("not every object was made");
      order.forEach((i, k) => (ids[i] = made.ids[k]));
    } catch {
      if (to - from < 2) return;
      const half = (from + to) >> 1;
      place(from, half);
      place(half, to);
    }
  };
  place(0, items.length);
  return ids;
}
