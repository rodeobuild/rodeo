// The merged picture of a Photoshop document when a file is written without one: its layers laid
// over each other, bottom first, honouring hidden layers, opacity, fill, blend modes, pass-through
// and clipping (a clipped layer shows only where the layer below it is opaque). Pure: no DOM here.

import { compositeRaster } from "../../../app/raster/blend.ts";
import { newRaster, type Raster } from "../../../app/raster/types.ts";
import type { PsdLayer } from "./types.ts";

/** The layers (top first) flattened over a clear picture `width` × `height`, straight RGBA. */
export function compositeLayers(width: number, height: number, layers: readonly PsdLayer[]): Uint8ClampedArray {
  const dst = newRaster(width, height);
  drawLayers(dst, layers);
  return dst.data;
}

/** The alpha of `r` as one byte per pixel. */
function alphaOf(r: Raster): Uint8ClampedArray {
  const out = new Uint8ClampedArray(r.width * r.height);
  for (let i = 0; i < out.length; i++) out[i] = r.data[i * 4 + 3];
  return out;
}

/** Draws `layers` (top first) onto `dst`, bottom first. */
function drawLayers(dst: Raster, layers: readonly PsdLayer[]): void {
  const w = dst.width;
  const h = dst.height;
  // the alpha of the last layer below that is not clipped: what the clipped layers above it are cut to
  let base: Uint8ClampedArray | null = null;
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (l.hidden) continue;
    const opacity = l.opacity / 255;
    if (l.kind === "group") {
      if (l.passThrough) {
        drawLayers(dst, l.children);
        base = null;
        continue;
      }
      const g = newRaster(w, h);
      drawLayers(g, l.children);
      compositeRaster(dst, g, l.blend, opacity);
      if (!l.clipped) base = alphaOf(g);
      continue;
    }
    if (l.width <= 0 || l.height <= 0) continue;
    const src: Raster = { width: l.width, height: l.height, data: new Uint8ClampedArray(l.rgba) };
    const fill = l.fill / 255;
    for (let y = 0; y < l.height; y++) {
      for (let x = 0; x < l.width; x++) {
        const o = (y * l.width + x) * 4 + 3;
        let a = src.data[o] * fill;
        if (l.clipped && base) {
          const bx = l.left + x;
          const by = l.top + y;
          const inside = bx >= 0 && by >= 0 && bx < w && by < h;
          a *= inside ? base[by * w + bx] / 255 : 0;
        }
        src.data[o] = a;
      }
    }
    compositeRaster(dst, src, l.blend, opacity, l.left, l.top);
    if (!l.clipped) {
      const layerAlpha = new Uint8ClampedArray(w * h);
      for (let y = 0; y < l.height; y++) {
        const by = l.top + y;
        if (by < 0 || by >= h) continue;
        for (let x = 0; x < l.width; x++) {
          const bx = l.left + x;
          if (bx < 0 || bx >= w) continue;
          layerAlpha[by * w + bx] = src.data[(y * l.width + x) * 4 + 3];
        }
      }
      base = layerAlpha;
    }
  }
}
