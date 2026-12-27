// The layer a drawing opens on.

import type { LayerInfo } from "@rodeo.build/vwx/types";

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
