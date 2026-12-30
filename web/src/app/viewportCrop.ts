// A sheet viewport's crop in the editor: what Edit Crop opens with (beginCropEdit) and what leaving it keeps as the
// crop (finishCrop), and what the Clip tool does to a viewport (clipViewportCrop). A crop is one closed shape, kept in
// the viewport's crop object; Vectorworks' Clip on a viewport reshapes that crop, so clipping keeps what lies inside
// the cutter. Each change is one undo step.

import type { Affine, BBox, EditSession, Pt, ViewportInfo, VwxDocument } from "@rodeo.build/vwx/types";
import { planLinesBox } from "@rodeo.build/vwx";
import type { CropBegin } from "./state.ts";
import { closedOutline, intersectionOf } from "./outlines.ts";

/**
 * Opens a viewport's crop for Edit Crop. A viewport with nothing in its crop object is cropped to its box, so the box
 * goes in as a rectangle to reshape, as a step of its own; leaving it as it is takes that step back (finishCrop).
 */
export function beginCropEdit(s: EditSession, vp: string): CropBegin {
  const begin: CropBegin = { depth: s.undoDepth, redo: s.redoSteps(), made: null };
  const info = s.doc.viewport(vp);
  if (!info || cropShapes(s, vp).length) return begin;
  s.setViewportCrop(vp, cropRing(info));
  return { ...begin, made: cropShapes(s, vp)[0] ?? null };
}

/** The ids of what a viewport's crop object holds, which is left closed. */
function cropShapes(s: EditSession, vp: string): string[] {
  const crop = s.doc.openCrop(vp);
  const ids = crop ? s.doc.objects(crop).map((o) => o.id) : [];
  s.doc.openCrop(null);
  return ids;
}

/**
 * Leaves Edit Crop on viewport `vp`, whose crop object is open: one closed shape stays as the crop, and everything
 * else there is removed. When there are several, the last one drawn stays: a crop already set is still in the object
 * when a new one is drawn over it, and the new one is what the user means. With nothing left there the viewport is
 * uncropped, and shows all of its drawing (`whole`, sheet points, when that is known). The edit's steps become one.
 * Returns the one short line to tell the user about, or null when nothing needs saying.
 */
export function finishCrop(s: EditSession, vp: string, begin?: CropBegin, whole?: () => BBox | null): string | null {
  const crop = s.doc.openCrop(vp);
  // nothing changed, or everything the edit did (and more) was undone
  if (!crop || (begin && s.undoDepth <= begin.depth)) return null;
  const objects = s.doc.objects(crop);
  if (begin?.made && s.undoDepth === begin.depth + 1 && objects.some((o) => o.id === begin.made)) {
    // the rectangle Edit Crop put there is as it was: the drawing goes back to how it was before the edit
    s.doc.openCrop(null);
    s.revertTo(begin.depth, begin.redo);
    return null;
  }
  const keep = objects.filter((o) => o.shape && closedOutline(o.shape)).at(-1);
  const gone = objects.filter((o) => o.id !== keep?.id).map((o) => o.id);
  if (gone.length) s.deleteObjects(gone);
  if (keep) {
    // a circle or an oval doesn't crop by itself: its outline does
    const outline = s.doc.viewport(vp)?.crop ? null : closedOutline(keep.shape!);
    const scale = s.doc.viewport(vp)?.scale;
    if (outline && scale) s.setViewportCrop(vp, outline.map((p) => ({ x: p.x / scale, y: p.y / scale })));
  } else {
    const box = whole?.();
    if (box && box.x1 > box.x0 && box.y1 > box.y0) s.setViewportBox(vp, box);
  }
  if (begin) s.joinSince(begin.depth);
  const drawn = gone.filter((id) => id !== begin?.made);
  if (!drawn.length) return null;
  return keep ? "A crop is one shape: the last closed one drawn is kept." : "Only one closed shape crops: the other objects were removed.";
}

/** The outline of a viewport's crop, or its box when it has none (sheet points). */
export function cropRing(info: ViewportInfo): Pt[] {
  if (info.crop) return [...info.crop];
  const { x0, y0, x1, y1 } = info.box;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/** The bounds, on its sheet, of all that plan viewport `vp` can show: its layers' drawings in the classes it shows; null when it shows nothing. */
export function viewportDrawing(doc: VwxDocument, sheetId: string, vp: string): BBox | null {
  const view = doc.viewports(sheetId).find((v) => v.id === vp);
  if (!view) return null;
  const hidden = new Set(doc.classes().filter((c) => c.visibility === "hidden").map((c) => c.index));
  let box: BBox | null = null;
  const take = (p: Pt): void => {
    box = box ? { x0: Math.min(box.x0, p.x), y0: Math.min(box.y0, p.y), x1: Math.max(box.x1, p.x), y1: Math.max(box.y1, p.y) } : { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  };
  const at = (m: Affine, x: number, y: number): Pt => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });
  for (const layer of view.layers) {
    if (layer.visibility === "hidden") continue;
    const classes = layer.via?.classes ?? view.classes;
    for (const o of doc.objects(layer.id)) {
      const b = o.shape?.kind === "locus" || o.shape?.kind === "light" ? null : (o.shape?.bbox ?? (o.planLines ? (o.bounds ?? planLinesBox(o)) : null));
      const shown = classes.get(o.classIndex);
      if (!b || (shown ? shown === "hidden" : hidden.has(o.classIndex))) continue;
      for (const [x, y] of [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]] as const) {
        const p = layer.via ? at(layer.via.m, x, y) : { x, y };
        take(at(view.m, p.x, p.y));
      }
    }
  }
  return box;
}

/**
 * Clip on a viewport, keep inside: its crop becomes the part of it inside `cutter` (sheet points). Where the
 * part comes in pieces, the largest is kept and the reply says so. Returns the line to tell the user about, or
 * null when it was done; the viewport is left as it was when the cutter doesn't cross its crop.
 */
export function clipViewportCrop(s: EditSession, vp: string, cutter: readonly Pt[]): { changed: boolean; note: string | null } {
  const info = s.doc.viewport(vp);
  if (!info) return { changed: false, note: null };
  const ring = cropRing(info);
  const pieces = intersectionOf([ring, [...cutter]]).map((polygon) => {
    const outer = (polygon[0] ?? []).map(([x, y]): Pt => ({ x, y }));
    // polygon-clipping repeats the first point at the end of a ring
    if (outer.length > 1 && outer[0].x === outer.at(-1)!.x && outer[0].y === outer.at(-1)!.y) outer.pop();
    return outer;
  }).filter((r) => r.length >= 3);
  if (pieces.length === 0) return { changed: false, note: "The rectangle doesn't cross the viewport's crop." };
  const largest = pieces.reduce((best, r) => (area(r) > area(best) ? r : best));
  s.setViewportCrop(vp, largest);
  return { changed: true, note: pieces.length > 1 ? "A crop is one shape: kept the largest piece." : null };
}

/** Area of a ring (shoelace, positive either way). */
function area(ring: readonly Pt[]): number {
  let twice = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2;
}
