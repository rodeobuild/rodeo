// The polyline a Convert Arc to Radius Polyline makes of a polyline's arc (fillet) vertices: each fillet as drawn
// (filletArcs) becomes a corner where it leaves the edge before, a radius vertex half way round it and a corner where
// it meets the edge after; arcs meeting on one circle become one radius vertex where they meet, as Vectorworks'
// example shows. The pure maths lives here (radiusVertices, op 1464 in vwx/rust/src/radius_polyline.rs); the editor's
// radiusPolyline.ts keeps the command and the selection.

import { NO_WASM } from "@rodeo.build/format";
import { type FilletArc, filletArcs, VERTEX_CODE } from "./geometry.ts";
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
  // one call per command: the fast lane (op 1464) takes the vertices as numbers in a kept buffer and answers flat; a
  // vertex it can't take as numbers (an unknown kind, a point or radius of another kind) goes the general call, which
  // takes the objects (its answer is the same polyline)
  const n = vertices.length;
  if (RADIUS_IN.length < 2 + 4 * n) RADIUS_IN = new Float64Array(2 + 4 * n);
  const inp = RADIUS_IN;
  inp[0] = closed ? 1 : 0;
  inp[1] = n;
  let flat = true;
  for (let i = 0; i < n; i++) {
    const v = vertices[i];
    const code = VERTEX_CODE[v.kind];
    const r = v.radius;
    if (code === undefined || typeof v.p.x !== "number" || typeof v.p.y !== "number" || (r !== undefined && typeof r !== "number")) {
      flat = false;
      break;
    }
    const b = 2 + 4 * i;
    inp[b] = v.p.x;
    inp[b + 1] = v.p.y;
    inp[b + 2] = code;
    inp[b + 3] = r ?? 0;
  }
  if (flat) {
    const sub = inp.subarray(0, 2 + 4 * n);
    let len = wasm.fastInto(1464, sub, RADIUS_OUT);
    if (len > RADIUS_OUT.length) {
      RADIUS_OUT = new Float64Array(len);
      len = wasm.fastInto(1464, sub, RADIUS_OUT);
    }
    if (len >= 0) return radiusFlatAnswer(RADIUS_OUT, closed);
  }
  const out = wasm.call(1464, [vertices, closed]);
  return out === NO_WASM ? radiusVerticesTs(vertices, closed) : (out as NewShape | null);
}

// the fast lane's buffers (kept, grown between calls) and the kinds by their codes
let RADIUS_IN = new Float64Array(64);
let RADIUS_OUT = new Float64Array(64);
const KIND_NAMES: readonly VertexKind[] = ["corner", "bezier", "cubic", "arc", "through"];

/** The polyline from the fast lane's answer: the point count (-1 for none), then per point x, y, kind code and radius. */
function radiusFlatAnswer(f: Float64Array, closed: boolean): NewShape | null {
  const n = f[0]!;
  if (n < 0) return null;
  const points: Pt[] = new Array(n);
  const vertices: VertexKind[] = new Array(n);
  const radii: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const b = 1 + 4 * i;
    points[i] = { x: f[b]!, y: f[b + 1]! };
    vertices[i] = KIND_NAMES[f[b + 2]!]!;
    radii[i] = f[b + 3]!;
  }
  return { kind: "polyline", points, closed, vertices, radii };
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
