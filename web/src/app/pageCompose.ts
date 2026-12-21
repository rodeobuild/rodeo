// Page layout of design layers, as Vectorworks laid them out before Unified View (files up to about
// 2010). Each design layer has its own scale, and its objects are in real millimetres: a point p on a
// layer of scale s sits on the paper at p / s. Unified View overlays every layer in world coordinates
// instead, so a drawing that composes by page is shown with the active layer as the reference: every
// other design layer is drawn scaled by activeScale / layerScale, which puts it where the page has it
// relative to the active layer. The active layer itself is drawn as it is.

import type { BBox, VwxDocument } from "@rodeo.build/vwx";

/** Whether a drawing's design layers are laid out by page: Vectorworks 2008 and 2010 files for now; widen here. */
export function composesByPage(doc: VwxDocument | null | undefined): boolean {
  return doc?.info.converted === "2010" || doc?.info.converted === "2008";
}

/**
 * The factor a design layer of scale `layerScale` is drawn at while `activeScale` is the reference:
 * activeScale / layerScale, so the layer's points land where its paper position puts them. 1 when either
 * scale is not a positive number, so a layer with a missing scale is drawn as it always was.
 */
export function pageFactor(activeScale: number, layerScale: number): number {
  if (!(activeScale > 0) || !(layerScale > 0)) return 1;
  return activeScale / layerScale;
}

/** A box scaled about the world origin by `k`, as a layer drawn at factor k sits. */
export function scaledBox(b: BBox, k: number): BBox {
  return { x0: b.x0 * k, y0: b.y0 * k, x1: b.x1 * k, y1: b.y1 * k };
}
