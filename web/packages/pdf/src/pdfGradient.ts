// A PDF gradient fill (pdf.ts's PdfGradient, in page points) as the drawing takes it: its stops as CSS colours
// and its mapping in the drawing's coordinates, and the gradient made on the drawing for each set of stops. The
// app's PDF import (app/pdfImport.ts) and the converter's PDF page (convert/place.ts) both use these, so neither
// needs the other. Nothing here reads a PDF.
import type { EditSession, FillMapping, GradientStop, Pt } from "@rodeo.build/vwx";
import type { PdfColor, PdfGradient } from "./read.ts";

/** A gradient fill waiting for its drawing: the stops and the mapping, in the drawing's coordinates. */
export interface PendingGradient {
  stops: GradientStop[];
  map: FillMapping;
}

/** "#rrggbb" for a PDF colour (channels 0..1). */
function cssOf(c: PdfColor): string {
  return "#" + [c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
}

/** A PDF gradient as the drawing takes it: `world` maps page points into the drawing. Stops are blended in a straight line, so their midpoint is even. */
export function pendingGradient(g: PdfGradient, world: (p: Pt) => Pt): PendingGradient {
  return {
    stops: g.stops.map((st) => ({ at: st.at, color: cssOf(st.color), opacity: 1, midpoint: 0.5 })),
    map: { shape: g.shape, origin: world(g.origin), u: world(g.u), v: world(g.v) },
  };
}

/**
 * Gives each shape in `ids` that has a gradient (`grads` by place, undefined for a solid one) its gradient fill: one
 * gradient made per set of stops, named "PDF gradient" (" 2" and on where the drawing has that name), the shape filled
 * with it and laid by its mapping. A shape whose gradient can't be made or whose mapping can't be set keeps the solid
 * middle colour it was given.
 */
export function gradientFills(s: EditSession, ids: readonly string[], grads: readonly (PendingGradient | undefined)[]): void {
  const made = new Map<string, number>();
  ids.forEach((id, k) => {
    const g = grads[k];
    if (!g) return;
    const key = JSON.stringify(g.stops);
    let index = made.get(key);
    if (index === undefined) {
      let name = `PDF gradient ${made.size + 1}`;
      for (let n = 2; s.doc.resources().some((r) => r.name === name); n++) name = `PDF gradient ${made.size + 1} ${n}`;
      try {
        index = s.createGradient(name, g.stops, new Map());
      } catch {
        // the shape keeps its solid middle colour
        return;
      }
      made.set(key, index);
    }
    s.setAttributes([id], { fillPattern: -index });
    try {
      s.setFillMapping(id, g.map);
    } catch {
      s.setAttributes([id], { fillPattern: 1 });
    }
  });
}
