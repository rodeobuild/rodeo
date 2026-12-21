// The polyline a Convert Arc to Radius Polyline makes of a polyline's arc (fillet) vertices: each fillet as drawn
// (filletArcs) becomes a corner where it leaves the edge before, a radius vertex half way round it and a corner where
// it meets the edge after; arcs meeting on one circle become one radius vertex where they meet, as Vectorworks'
// example shows. The pure maths lives here (radiusVertices, op 1464 in vwx/rust/src/radius_polyline.rs); the editor's
// radiusPolyline.ts keeps the command and the selection.

import { NO_WASM } from "@rodeo.build/format";
import { type FilletArc, filletArcs } from "./geometry.ts";
import type { NewShape, Pt, VertexKind } from "./types.ts";
import { wasm } from "./wasm.ts";

interface Item {
  p: Pt;
  kind: VertexKind;
  radius: number;
  /** a radius vertex's arc, from the vertex before it to the one after */
  arc?: FilletArc;
}

const near = (a: Pt, b: Pt, tol: number): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= tol;

/** Two arcs on one circle, turning the same way. */
function sameCircle(a: FilletArc, b: FilletArc): boolean {
  const tol = 1e-7 * Math.max(a.r, b.r);
  return near(a.centre, b.centre, tol) && Math.abs(a.r - b.r) <= tol && Math.sign(a.sweep) === Math.sign(b.sweep);
}

/** The polyline these vertices make with its fillets as radius vertices, or null when none is drawn. */
export function radiusVertices(vertices: readonly { p: Pt; kind: VertexKind; radius?: number }[], closed: boolean): NewShape | null {
  // one call per command: the vertices cross as objects, the polyline comes back as one (op 1464)
  const out = wasm.call(1464, [vertices, closed]);
  return out === NO_WASM ? radiusVerticesTs(vertices, closed) : (out as NewShape | null);
}

/** radiusVertices's TypeScript body (the fallback when the module is not in use). */
export function radiusVerticesTs(vertices: readonly { p: Pt; kind: VertexKind; radius?: number }[], closed: boolean): NewShape | null {
  const arcs = filletArcs(vertices, closed);
  if (!arcs.some(Boolean)) return null;
  const xs = vertices.map((v) => v.p.x);
  const ys = vertices.map((v) => v.p.y);
  const tol = 1e-9 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
  const items: Item[] = [];
  // a vertex where the last one is stands for both, as the one that isn't a corner
  const push = (it: Item): void => {
    const last = items[items.length - 1];
    if (last && near(last.p, it.p, tol)) {
      if (it.kind !== "corner") items[items.length - 1] = it;
      return;
    }
    items.push(it);
  };
  vertices.forEach((v, i) => {
    const f = arcs[i];
    // an arc vertex that isn't drawn bent is a corner
    if (!f) return push({ p: v.p, kind: v.kind === "arc" ? "corner" : v.kind, radius: v.kind === "arc" ? 0 : (v.radius ?? 0) });
    const mid = Math.atan2(f.from.y - f.centre.y, f.from.x - f.centre.x) + f.sweep / 2;
    push({ p: f.from, kind: "corner", radius: 0 });
    push({ p: { x: f.centre.x + f.r * Math.cos(mid), y: f.centre.y + f.r * Math.sin(mid) }, kind: "through", radius: f.r, arc: f });
    push({ p: f.to, kind: "corner", radius: 0 });
  });
  if (closed && items.length > 1 && near(items[items.length - 1].p, items[0].p, tol)) {
    const last = items.pop()!;
    if (last.kind !== "corner") items[0] = last;
  }
  // where two arcs on one circle meet: what is left of a whole turn when they are joined
  const joint = (k: number): boolean => {
    const n = items.length;
    const a = items[(k - 1 + n) % n].arc;
    const b = items[(k + 1) % n].arc;
    return items[k].kind === "corner" && !!a && !!b && sameCircle(a, b);
  };
  // a closed polyline starts at a corner that isn't such a joint, so each joint is inside the list
  if (closed) {
    const start = items.findIndex((it, k) => it.kind === "corner" && !joint(k));
    if (start > 0) items.push(...items.splice(0, start));
  }
  for (let k = 1; k + 1 < items.length; ) {
    const a = items[k - 1].arc;
    const b = items[k + 1].arc;
    if (joint(k) && a && b && Math.abs(a.sweep + b.sweep) < 2 * Math.PI - 1e-6) {
      const arc = { ...a, to: b.to, sweep: a.sweep + b.sweep };
      items.splice(k - 1, 3, { p: items[k].p, kind: "through", radius: a.r, arc });
    } else {
      k++;
    }
  }
  return {
    kind: "polyline",
    points: items.map((it) => it.p),
    closed,
    vertices: items.map((it) => it.kind),
    radii: items.map((it) => it.radius),
  };
}
