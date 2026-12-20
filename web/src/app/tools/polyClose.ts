// The pure parts of closing a polygon or polyline on its first vertex (poly.ts uses them): when the
// first vertex is offered as a snap, when a click closes the shape, and the polyline that is committed.
// They live here, with no UI imports, so a Node check can load them.

import { dist } from "@rodeo.build/geom/geom";
import type { Pt, VertexKind } from "@rodeo.build/vwx";

/**
 * Vertices placed before the first one is a snap point: three, when a click on it closes the shape. With
 * two, a click there would make a shape that runs out and back along one line.
 */
export const SNAP_MIN_VERTICES = 3;
/** Vertices placed before a click on the first one closes the shape: a closed polyline needs three. */
export const CLOSE_MIN_VERTICES = 3;
/** How near, in CSS px, a point must be to the first vertex to count as on it. */
const ON_VERTEX_PX = 0.5;

/**
 * Whether the first vertex is offered as a snap for the cursor: enough vertices are placed and the
 * cursor is within the snap radius of it. An object snap nearer the cursor keeps its point, so
 * `objectPx` is the object snap's point in CSS px, or null when the snapper found none.
 */
export function snapsToFirst(placed: number, cursorPx: Pt, firstPx: Pt, radiusPx: number, objectPx: Pt | null): boolean {
  if (placed < SNAP_MIN_VERTICES) return false;
  const d = dist(cursorPx, firstPx);
  if (d > radiusPx) return false;
  return objectPx === null || dist(cursorPx, objectPx) >= d;
}

/** Whether a click whose snapped point is `snappedPx` closes the shape: that point is the first vertex and enough are placed. */
export function clickCloses(placed: number, snappedPx: Pt, firstPx: Pt): boolean {
  return placed >= CLOSE_MIN_VERTICES && dist(snappedPx, firstPx) <= ON_VERTEX_PX;
}

/** The polyline that commit adds: the points as placed, closed or open, with each vertex's kind only when one is curved. */
export function polylineArgs(points: readonly Pt[], kinds: readonly VertexKind[], closed: boolean) {
  const curved = kinds.some((k) => k !== "corner");
  return { kind: "polyline" as const, points: [...points], closed, ...(curved ? { vertices: [...kinds] } : {}) };
}
