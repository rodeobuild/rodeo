// Places a PDF page in a DXF or DWG drawing at a PDF underlay's frame (dxf.ts DxfUnderlayFrame). The rule,
// as AutoCAD writes it: the page's lower left corner is the insertion point; one underlay unit is 72 PDF
// points, so a page of 504 by 648 points is 7 by 9 units, which is the size the sample's clip boundary
// gives (AC1018/Underlay.dxf, an unclipped page's clip covers 0 to 7 by 0 to 9); the scales are along the
// underlay's own x and y, and the turn is about the insertion point. What is not known from the files is
// the points-to-units rule itself: it is this one, and it is not confirmed against AutoCAD. Pure geometry,
// so it runs in Node (underlayPlace.check.ts).

import type { Pt } from "@rodeo.build/vwx/types";
import type { PdfPage } from "@rodeo.build/pdf/read";
import type { DxfUnderlayFrame } from "@rodeo.build/dxf/read";
import { pageShapes, type PageShapes } from "./pdfPage.ts";

/** PDF points in one underlay unit. */
export const POINTS_PER_UNIT = 72;

/** Page points (y up, as the PDF reader gives them) to world units (millimetres): the frame's origin, x and y axes. */
export function pageWorld(frame: DxfUnderlayFrame, mmPerUnit: number): (p: Pt) => Pt {
  return (p: Pt): Pt => {
    const u = p.x / POINTS_PER_UNIT;
    const v = p.y / POINTS_PER_UNIT;
    return {
      x: (frame.origin.x + u * frame.ex.x + v * frame.ey.x) * mmPerUnit,
      y: (frame.origin.y + u * frame.ex.y + v * frame.ey.y) * mmPerUnit,
    };
  };
}

/** The clip boundary in world units (millimetres), or null when the underlay is not clipped. */
export function clipWorld(frame: DxfUnderlayFrame, mmPerUnit: number): Pt[] | null {
  if (!frame.clip) return null;
  return frame.clip.map((p) => ({
    x: (frame.origin.x + p.x * frame.ex.x + p.y * frame.ey.x) * mmPerUnit,
    y: (frame.origin.y + p.x * frame.ex.y + p.y * frame.ey.y) * mmPerUnit,
  }));
}

/** World millimetres per page point, averaged over the two axes: the scale a text's height takes. */
export function pointScale(frame: DxfUnderlayFrame, mmPerUnit: number): number {
  const lx = Math.hypot(frame.ex.x, frame.ex.y);
  const ly = Math.hypot(frame.ey.x, frame.ey.y);
  return ((lx + ly) / 2 / POINTS_PER_UNIT) * mmPerUnit;
}

/**
 * Whether the page's pictures can be placed by their boxes: the page lies square to the axes and is not mirrored
 * (a turned or mirrored picture would need its pixels drawn at an angle, which is not done here).
 */
export function picturesFit(frame: DxfUnderlayFrame): boolean {
  return Math.abs(frame.ex.y) < 1e-9 && Math.abs(frame.ey.x) < 1e-9 && frame.ex.x > 0 && frame.ey.y > 0;
}

/** The fade multiplier of a frame: 80 is the most a page fades, to 20 per cent of its opacity. */
export function fadeOpacity(frame: DxfUnderlayFrame): number {
  return Math.max(0, Math.min(100, 100 - frame.fade)) / 100;
}

/**
 * The shapes of `page` placed at `frame`, in world millimetres and cut to the frame's clip boundary. `fillRings` is
 * the PDF import's fillShapes (it joins holes). The page's pictures are placed when the page is square to the axes.
 */
export async function framePageShapes(
  page: PdfPage,
  frame: DxfUnderlayFrame,
  mmPerUnit: number,
  fillRings: Parameters<typeof pageShapes>[1]["fillRings"],
  options: { lines: boolean; text: boolean; pictures: boolean },
): Promise<PageShapes> {
  const clip = clipWorld(frame, mmPerUnit);
  return pageShapes(page, {
    world: pageWorld(frame, mmPerUnit),
    k: pointScale(frame, mmPerUnit),
    lines: options.lines,
    text: options.text,
    pictures: options.lines && options.pictures && picturesFit(frame),
    fade: fadeOpacity(frame),
    ...(clip ? { clip } : {}),
    fillRings,
  });
}
