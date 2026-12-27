// How far a click reaches from a line's centre line: the pick reach, or half the width the line is drawn at where that is
// more, so a thick line is picked on its visible edge. Free of the page, so lineReach.check.ts runs without it.

/**
 * The reach in world units. `weight` is the line's weight in mils, `scale` the view's pixels per unit, `layerScale` the drawing
 * units of its layer's scale. Its width is the renderer's (renderer.ts): its weight as paper size (a hairline is 1 px), or with
 * Zoom Line Thickness its weight in drawing units of the layer's scale, never less than a pixel.
 */
export function lineReach(weight: number, scale: number, zoomThickness: boolean, layerScale: number, tol: number): number {
  const width = zoomThickness ? Math.max(1 / scale, weight * 0.0254 * layerScale) : Math.max(1, weight * 0.072) / scale;
  return Math.max(tol, width / 2);
}
