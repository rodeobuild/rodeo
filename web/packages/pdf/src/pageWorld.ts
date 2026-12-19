// The maths that places a PDF page's points in a drawing: the page-to-world map of an underlay frame (underlayFrame.ts's
// pageWorld) and the tidy of a placed path (pdfPage.ts's tidy). Pure: no DOM, no Node, so it runs in the package. The
// routed form of the placing and tidying of a whole page is the module's operation 164 (rust/src/page.rs), which must
// give the same points to the bit.

import type { Pt } from "@rodeo.build/vwx/types";

/** PDF points in one underlay unit. */
export const POINTS_PER_UNIT = 72;

/** An underlay frame's insertion point and axes (dxf.ts's DxfUnderlayFrame has these, with more besides). */
export interface PageFrame {
  readonly origin: Pt;
  readonly ex: Pt;
  readonly ey: Pt;
}

/** Page points (y up, as the PDF reader gives them) to world units (millimetres): the frame's origin, x and y axes. */
export function pageWorld(frame: PageFrame, mmPerUnit: number): (p: Pt) => Pt {
  return (p: Pt): Pt => {
    const u = p.x / POINTS_PER_UNIT;
    const v = p.y / POINTS_PER_UNIT;
    return {
      x: (frame.origin.x + u * frame.ex.x + v * frame.ey.x) * mmPerUnit,
      y: (frame.origin.y + u * frame.ex.y + v * frame.ey.y) * mmPerUnit,
    };
  };
}

/** The points without repeats, and without the closing point a closed ring repeats. */
export function tidy(pts: readonly Pt[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q.x - p.x) > 1e-9 || Math.abs(q.y - p.y) > 1e-9) out.push(p);
  }
  if (closed && out.length > 2) {
    const a = out[0];
    const z = out[out.length - 1];
    if (Math.abs(a.x - z.x) < 1e-9 && Math.abs(a.y - z.y) < 1e-9) out.pop();
  }
  return out;
}
