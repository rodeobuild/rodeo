// The grips of a selected sheet viewport, which crop it on its sheet without opening Edit Crop: a corner and a side
// each on a rectangle, a vertex each on a polygon, with its edges' midpoints adding one. A viewport with no crop of
// its own shows what its box holds, so its box has the grips, and dragging one makes its crop. The Select tool drags
// them (tools/select.ts) and the renderer draws them.

import type { Clip, Pt } from "@rodeo.build/vwx/types";
import type { Scene } from "./scene.ts";
import { store } from "./state.ts";
import { cropRing } from "./viewportCrop.ts";
import { markOf, type DrawingMark } from "./perDrawing.ts";

/** A crop with more points than this (a circle's, a traced outline's) has no grips: Edit Crop is for those. */
const MAX_POINTS = 40;
/** A crop smaller than this on screen has no grips, which would leave nowhere to take hold of the viewport and move it. */
const MIN_PX = 48;

export interface CropGrip {
  readonly at: Pt;
  readonly kind: "corner" | "side" | "vertex" | "edge";
  /** the corner or vertex it is on, or the one its side or edge runs from */
  readonly index: number;
}

export interface CropGrips {
  /** the viewport */
  readonly id: string;
  /** its crop's outline, sheet points */
  readonly ring: readonly Pt[];
  readonly list: readonly CropGrip[];
}

function rectRing(x0: number, y0: number, x1: number, y1: number): Pt[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/** What a viewport cropped to `ring` shows. */
export function clipOf(ring: readonly Pt[]): Clip {
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), outline: ring };
}

/** The outline as a level rectangle from its bottom left corner, or null when it isn't one. */
function levelRect(ring: readonly Pt[]): Pt[] | null {
  if (ring.length !== 4) return null;
  const b = clipOf(ring);
  const eps = 1e-6 * Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const on = (v: number, a: number, c: number): boolean => Math.abs(v - a) <= eps || Math.abs(v - c) <= eps;
  const corners = ring.every((p) => on(p.x, b.x0, b.x1) && on(p.y, b.y0, b.y1));
  // each side runs level or upright, so it isn't a bow tie
  const sides = ring.every((p, i) => Math.abs(p.x - ring[(i + 1) % 4].x) <= eps !== Math.abs(p.y - ring[(i + 1) % 4].y) <= eps);
  return corners && sides ? rectRing(b.x0, b.y0, b.x1, b.y1) : null;
}

const between = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** The grips of a crop outline. */
export function gripsOf(ring: readonly Pt[]): CropGrip[] {
  const rect = levelRect(ring);
  const pts = rect ?? ring;
  if (pts.length < 3 || pts.length > MAX_POINTS) return [];
  return [
    ...pts.map((at, index): CropGrip => ({ at, kind: rect ? "corner" : "vertex", index })),
    ...pts.map((p, index): CropGrip => ({ at: between(p, pts[(index + 1) % pts.length]), kind: rect ? "side" : "edge", index })),
  ];
}

/** The outline with `grip` dragged to `to`, or null when that would leave nothing. */
export function dragGrip(ring: readonly Pt[], grip: CropGrip, to: Pt): Pt[] | null {
  const { index, kind } = grip;
  if (kind === "vertex") return ring.map((p, i) => (i === index ? to : p));
  if (kind === "edge") return [...ring.slice(0, index + 1), to, ...ring.slice(index + 1)];
  const rect = levelRect(ring);
  if (!rect) return null;
  // the corner across from the one dragged stays; a side takes the coordinate it is on, bottom, right, top, left
  const far = kind === "corner" ? rect[(index + 2) % 4] : rect[(index + 3) % 4];
  const near = kind === "corner" ? to : index % 2 === 0 ? { x: rect[(index + 1) % 4].x, y: to.y } : { x: to.x, y: rect[(index + 1) % 4].y };
  const x0 = Math.min(far.x, near.x);
  const x1 = Math.max(far.x, near.x);
  const y0 = Math.min(far.y, near.y);
  const y1 = Math.max(far.y, near.y);
  return x1 > x0 && y1 > y0 ? rectRing(x0, y0, x1, y1) : null;
}

/** The outline without the vertex `grip` is on, or null when it isn't a vertex or three points wouldn't be left. */
export function withoutVertex(ring: readonly Pt[], grip: CropGrip): Pt[] | null {
  return grip.kind === "vertex" && ring.length > 3 ? ring.filter((_, i) => i !== grip.index) : null;
}

let last: { doc: DrawingMark; rev: number; id: string; grips: CropGrips | null } | null = null;

/**
 * The grips of the one sheet viewport that is selected, when it can be changed, at `scale` pixels to a sheet unit;
 * null for any other selection.
 */
export function selectedCropGrips(scene: Scene, scale: number): CropGrips | null {
  const doc = scene.document;
  if (!doc || store.selection.size !== 1 || store.symbolEdit || store.editGroupId) return null;
  const [id] = store.selection;
  const obj = doc.object(id);
  if (!obj || obj.shape || scene.isLocked(obj)) return null;
  const rev = doc.revision();
  if (!last?.doc.is(doc) || last.rev !== rev || last.id !== id) {
    const info = doc.viewport(id);
    const ring = info && cropRing(info);
    const list = ring ? gripsOf(ring) : [];
    last = { doc: markOf(doc), rev, id, grips: ring && list.length ? { id, ring: levelRect(ring) ?? ring, list } : null };
  }
  if (!last.grips) return null;
  const { x0, y0, x1, y1 } = clipOf(last.grips.ring);
  return Math.min(x1 - x0, y1 - y0) * scale >= MIN_PX ? last.grips : null;
}
