// The layer a drawing opens on, and the design layers its model is shown from while that is a sheet.

import type { LayerInfo, ViewportInfo } from "@rodeo.build/vwx/types";

/**
 * The layer a drawing opens on: the layer or sheet a Vectorworks file was saved on, when it shows
 * something, else the first visible design layer with objects, so a fresh document is editable.
 * A file can keep every design layer hidden (one saved on a sheet: a Vectorworks 2015 file in a
 * report had all 23 hidden, and opened on an empty one, showing nothing). The active layer is drawn
 * whatever its visibility, so a hidden layer that holds objects then comes before an empty one
 * that is shown.
 */
export function defaultLayer(layers: readonly LayerInfo[]): LayerInfo | undefined {
  const design = layers.filter((l) => l.kind === "design");
  // Vectorworks marks one layer; Rodeo used to copy the mark to every layer it made, and then it says nothing
  const marked = layers.filter((l) => l.active);
  const saved = marked.length === 1 ? marked[0] : undefined;
  // an empty design layer is still the one to open on when the layers shown around it hold the drawing
  if (saved && (saved.objectCount > 0 || (saved.kind === "design" && design.some((l) => l.visibility !== "hidden" && l.objectCount > 0)))) return saved;
  return (
    design.find((l) => l.visibility === "visible" && l.objectCount > 0) ??
    design.find((l) => l.visibility !== "hidden" && l.objectCount > 0) ??
    design.find((l) => l.objectCount > 0) ??
    design.find((l) => l.visibility !== "hidden") ??
    design[0] ??
    layers[0]
  );
}

/**
 * The design layers shown in 3D while a sheet is the active layer: every shown one, or, when none of those holds an
 * object, the ones the sheet's viewports show. Where those hold no model (`models`: the layers that do), every layer
 * that holds one is shown.
 */
export function modelLayersOnSheet(layers: readonly LayerInfo[], viewports: () => readonly Pick<ViewportInfo, "layers">[], models: () => ReadonlySet<string>): Set<string> {
  const full = layers.filter((l) => l.kind === "design" && l.objectCount > 0);
  const shown = full.filter((l) => l.visibility !== "hidden");
  if (shown.length) return new Set(shown.map((l) => l.id));
  const solid = models();
  const seen = new Set(viewports().flatMap((v) => v.layers.filter((l) => l.visibility !== "hidden").map((l) => l.id)));
  return [...seen].some((id) => solid.has(id)) ? seen : new Set(solid);
}
