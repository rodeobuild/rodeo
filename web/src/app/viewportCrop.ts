// A sheet viewport's crop in the editor: what leaving Edit Crop keeps as the crop (finishCrop), and what the
// Clip tool does to a viewport (clipViewportCrop). A crop is one closed rectangle, polygon or closed polyline,
// kept in the viewport's crop object; Vectorworks' Clip on a viewport reshapes that crop, so clipping keeps
// what lies inside the cutter. Each change is one undo step.

import type { EditSession, Pt } from "@rodeo.build/vwx/types";
import type { CropBegin } from "./state.ts";
import { closedOutline, intersectionOf } from "./outlines.ts";

/** The shape kinds a crop can be (what vwx setViewportCrop writes, and a closed polyline a Vectorworks crop can be). */
const CROP_KINDS = new Set(["rect", "polygon", "polyline"]);

/**
 * Leaves Edit Crop on viewport `vp`, whose crop object is open: one closed rectangle, polygon or polyline stays as the
 * crop, and everything else there is removed in one step. When there are several, the last one drawn stays: a crop
 * already set is still in the object when a new one is drawn over it, and the new one is what the user means.
 * Returns the one short line to tell the user about, or null when nothing needs saying.
 */
export function finishCrop(s: EditSession, vp: string, begin?: CropBegin): string | null {
  const crop = s.doc.openCrop(vp);
  if (!crop) return null;
  const objects = s.doc.objects(crop);
  // nothing drawn in a crop object that Edit Crop made: the drawing goes back to how it was before the edit
  if (objects.length === 0 && begin?.made) {
    s.doc.openCrop(null);
    s.revertTo(begin.depth, begin.redo);
    return null;
  }
  const closed = objects.filter((o) => o.shape && closedOutline(o.shape));
  const keep = closed.filter((o) => CROP_KINDS.has(o.kind)).at(-1);
  const gone = objects.filter((o) => o.id !== keep?.id).map((o) => o.id);
  if (gone.length) s.deleteObjects(gone);
  if (!keep && closed.length) return "A crop can be a rectangle, a polygon or a closed polyline.";
  if (closed.length > 1) return "A crop is one shape: the last closed one drawn is kept.";
  if (gone.length) return "Only one closed shape crops: the other objects were removed.";
  return null;
}

/**
 * Opens a viewport's crop for Edit Crop. A viewport with no crop object gets an empty one as a step of its own;
 * leaving with nothing drawn takes that step back (finishCrop).
 */
export function beginCropEdit(s: EditSession, vp: string): CropBegin {
  const begin: CropBegin = { depth: s.undoDepth, redo: s.redoSteps(), made: false };
  const had = s.doc.openCrop(vp) !== null;
  s.doc.openCrop(null);
  if (!had) {
    s.ensureViewportCrop(vp);
    return { ...begin, made: true };
  }
  return begin;
}

/** The outline of a viewport's crop, or its box when it has none (sheet points). */
function cropRing(s: EditSession, vp: string): Pt[] | null {
  const info = s.doc.viewport(vp);
  if (!info) return null;
  if (info.crop) return [...info.crop];
  const { x0, y0, x1, y1 } = info.box;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/**
 * Clip on a viewport, keep inside: its crop becomes the part of it inside `cutter` (sheet points). Where the
 * part comes in pieces, the largest is kept and the reply says so. Returns the line to tell the user about, or
 * null when it was done; the viewport is left as it was when the cutter doesn't cross its crop.
 */
export function clipViewportCrop(s: EditSession, vp: string, cutter: readonly Pt[]): { changed: boolean; note: string | null } {
  const ring = cropRing(s, vp);
  if (!ring) return { changed: false, note: null };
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
