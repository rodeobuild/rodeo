// Edit Design Layer on a sheet viewport: the design layer the viewport shows is the active layer, with the viewport's
// own layer and class visibilities while it is edited, and the view and selection to go back to. These visibilities
// are the editor's view only (store.viewportDesign), never the drawing's: entering and leaving changes no object,
// no undo step, and nothing is unsaved.

import type { Affine, BBox, LayerInfo, ViewportInfo, Visibility } from "@rodeo.build/vwx/types";

/** How a sheet viewport shows its design layers and classes, for the drawing area while they are edited. */
export interface ViewedVisibility {
  readonly layers: ReadonlyMap<string, Visibility>;
  readonly classes: ReadonlyMap<number, Visibility>;
}

/** The viewport's layer and class visibilities, as the view of its design layer applies them. */
export function viewedVisibility(info: ViewportInfo): ViewedVisibility {
  return {
    layers: new Map(info.layers.map((l): [string, Visibility] => [l.id, l.visibility])),
    classes: new Map(info.classes.map((c): [number, Visibility] => [c.index, c.visibility])),
  };
}

/** The design layer a viewport shows first in stacking order (the first one it doesn't hide), or null when it shows none. */
export function firstShownLayer(info: ViewportInfo): { id: string; name: string } | null {
  const shown = info.layers.find((l) => l.visibility !== "hidden");
  return shown ? { id: shown.id, name: shown.name } : null;
}

/**
 * The part of a design layer a viewport shows: its box on the sheet taken back through the viewport's matrix
 * `m` (design -> sheet, as ViewportView gives it), so the editor can fit the view to it.
 */
export function designRegion(m: Affine, box: BBox): BBox {
  const det = m.a * m.d - m.b * m.c;
  if (!(Math.abs(det) > 1e-12)) return box;
  const back = (x: number, y: number): [number, number] => {
    const dx = x - m.e;
    const dy = y - m.f;
    return [(m.d * dx - m.c * dy) / det, (-m.b * dx + m.a * dy) / det];
  };
  const corners = [back(box.x0, box.y0), back(box.x1, box.y0), back(box.x1, box.y1), back(box.x0, box.y1)];
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

let memo: { list: readonly LayerInfo[]; over: ReadonlyMap<string, Visibility>; out: readonly LayerInfo[] } | null = null;

/** The layers with the viewport's visibility for each design layer it lists (the others keep the drawing's). Memoised per list. */
export function viewedLayers(list: readonly LayerInfo[], over: ReadonlyMap<string, Visibility>): readonly LayerInfo[] {
  if (memo && memo.list === list && memo.over === over) return memo.out;
  const out = list.map((l) => {
    const v = l.kind === "design" ? over.get(l.id) : undefined;
    return v === undefined || v === l.visibility ? l : { ...l, visibility: v };
  });
  memo = { list, over, out };
  return out;
}
