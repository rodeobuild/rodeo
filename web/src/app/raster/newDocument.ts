// File › New in a look that starts documents on a canvas (Photoshop: looks/types.ts newCanvas): the
// blank drawing with a white picture on its design layer, the canvas the bitmap tools paint on and
// the Layers panel lists as Background. The picture is written into the file before it opens, so the
// new drawing starts unchanged, with nothing to undo and no recovery copy to keep.

import { openVwx } from "@rodeo.build/vwx";
import type { NewCanvas } from "../looks/types.ts";
import { pngOf } from "./pixels.ts";
import { newRaster } from "@rodeo.build/raster/types";

/** `blank` with a white `canvas` centred on the origin of its first design layer, at the canvas's resolution on that layer's paper. */
export async function withNewCanvas(blank: Uint8Array, canvas: NewCanvas): Promise<Uint8Array> {
  const session = openVwx(blank);
  const layer = session.doc.layers().find((l) => l.kind === "design");
  if (!layer) return blank;
  const w = Math.max(1, Math.round(canvas.width));
  const h = Math.max(1, Math.round(canvas.height));
  const r = newRaster(w, h);
  r.data.fill(255);
  const bytes = await pngOf(r);
  // pixels per inch of paper, the layer's scale taking paper to the drawing (pixels.ts mmPerPixel)
  const mm = (25.4 / canvas.ppi) * (layer.scale > 0 ? layer.scale : 1);
  const hw = (w * mm) / 2;
  const hh = (h * mm) / 2;
  session.addObject(layer.id, { kind: "image", x0: -hw, y0: -hh, x1: hw, y1: hh, bytes, mime: "image/png", width: w, height: h });
  return session.doc.toBytes();
}
