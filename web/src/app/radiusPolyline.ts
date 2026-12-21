// The object context menu's Convert Arc to Radius Polyline: a polyline's arc (fillet) vertices
// made radius vertices, which lie on the curve, so it is reshaped by dragging a point of it. Each
// fillet as drawn (filletArcs) becomes a corner where it leaves the edge before, a radius vertex
// half way round it and a corner where it meets the edge after; arcs meeting on one circle become
// one radius vertex where they meet, as Vectorworks' example shows. The curve stays as it was. The
// polyline keeps its place, class and attributes, in one undo step. Modify > Poly Smoothing >
// Radius Smoothing is Arc Smoothing made so (compose.ts). The maths is radiusVertices in the vwx package.

import { type NewShape, radiusVertices } from "@rodeo.build/vwx";
import { attempt, setSelection } from "./commands.ts";
import { store } from "./state.ts";

/** The radius polyline the polyline `id` becomes, or null when it isn't one with an arc vertex drawn. */
function converted(id: string): NewShape | null {
  const s = store.session?.doc.object(id)?.shape;
  if (s?.kind !== "polyline" || !s.vertices?.some((v) => v.kind === "arc")) return null;
  return radiusVertices(s.vertices, s.closed);
}

export function canConvertArc(id: string): boolean {
  return converted(id) !== null;
}

/** Convert Arc to Radius Polyline: the polyline `id` with its arc vertices made radius vertices, selected. */
export function convertArcToRadiusPolyline(id: string): void {
  const shape = converted(id);
  if (!shape) return;
  const r = attempt("Convert Arc to Radius Polyline", (session) => session.replaceObjects([id], [shape]));
  if (r) setSelection(r.value);
}
